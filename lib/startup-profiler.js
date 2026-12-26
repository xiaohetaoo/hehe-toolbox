"use strict";
/* 启动阶段可观测性与探测缓存：主进程模块加载耗时、首屏可交互后 5 秒事件循环延迟、
 * 带版本号与时间戳的探测缓存。只做轻量计时，不改变业务行为。 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createIdleScheduler = createIdleScheduler;
exports.installLoadProfiler = installLoadProfiler;
exports.createProbeCache = createProbeCache;
exports.createPostInteractiveMonitor = createPostInteractiveMonitor;
exports.monitorAfterInteractive = monitorAfterInteractive;
exports.notePostInteractiveTask = notePostInteractiveTask;
exports.getStartupDiagnostics = getStartupDiagnostics;
exports.resetStartupProfilerState = resetStartupProfilerState;
const Module = require("module");
/** 首屏可交互后的空闲切片调度：每次定时器只执行一个任务，异常隔离，支持取消与销毁。 */
function createIdleScheduler(opts = {}) {
    const setTimer = typeof opts.setTimer === 'function'
        ? opts.setTimer
        : (fn, ms) => setTimeout(fn, ms);
    const clearTimer = typeof opts.clearTimer === 'function'
        ? opts.clearTimer
        : (h) => { clearTimeout(h); };
    const now = typeof opts.now === 'function' ? opts.now : defaultNow;
    const sliceMs = Math.max(0, Number.isFinite(opts.sliceMs) ? Number(opts.sliceMs) : 0);
    const queue = [];
    let timer = null;
    let disposed = false;
    function arm() {
        if (timer !== null || disposed || !queue.length)
            return;
        timer = setTimer(() => {
            timer = null;
            runNext();
            arm();
        }, sliceMs);
    }
    function runNext() {
        if (disposed || !queue.length)
            return false;
        const item = queue.shift();
        const t0 = now();
        let errText;
        try {
            item.fn();
        }
        catch (e) {
            errText = e instanceof Error ? e.message : String(e);
        }
        if (typeof opts.onTask === 'function') {
            try {
                opts.onTask(item.id, Math.max(0, now() - t0), errText);
            }
            catch (e) { /* 观测回调不影响调度 */ }
        }
        return true;
    }
    function schedule(id, fn) {
        if (disposed)
            return false;
        const key = String(id);
        if (!key || typeof fn !== 'function')
            return false;
        if (queue.some((x) => x.id === key))
            return false;
        queue.push({ id: key, fn });
        arm();
        return true;
    }
    function cancel(id) {
        const key = String(id);
        const i = queue.findIndex((x) => x.id === key);
        if (i < 0)
            return false;
        queue.splice(i, 1);
        if (!queue.length && timer !== null) {
            clearTimer(timer);
            timer = null;
        }
        return true;
    }
    function dispose() {
        disposed = true;
        queue.length = 0;
        if (timer !== null) {
            clearTimer(timer);
            timer = null;
        }
    }
    return { schedule, cancel, runNext, pending: () => queue.length, dispose };
}
function round2(n) { return Math.round(n * 100) / 100; }
function defaultNow() { return Date.now(); }
function emptySummary() {
    return { installed: false, count: 0, totalMs: 0, slowOver50ms: 0, slowest: [] };
}
function moduleRequestId(request, parent) {
    const req = String(request);
    const p = parent;
    const base = p && typeof p.filename === 'string' ? p.filename.replace(/^.*[\\/]/, '') : '';
    return base ? base + ' -> ' + req : req;
}
function isRelativeRequest(request) {
    const req = String(request || '');
    return req.startsWith('.') || req.startsWith('/') || req.includes('\\');
}
function summarizeRecords(records, count, totalMs, over50, limit) {
    const max = limit > 0 ? limit : 10;
    const slowest = records.slice().sort((a, b) => b.ms - a.ms).slice(0, max);
    return { installed: true, count, totalMs: round2(totalMs), slowOver50ms: over50, slowest };
}
let activeProfiler = null;
let lastLoadSummary = emptySummary();
/** 在主进程最早阶段包一层 Module._load，记录首次加载的相对模块耗时；
 * 只累计不阻断，任何异常都不影响模块加载。 */
function installLoadProfiler(opts = {}) {
    if (activeProfiler)
        return activeProfiler;
    const now = typeof opts.now === 'function' ? opts.now : defaultNow;
    const mod = (opts.moduleApi || Module);
    const original = mod._load;
    const records = [];
    let totalMs = 0;
    let count = 0;
    let over50 = 0;
    const maxRecords = 600;
    const wrapped = function (request, parent, isMain) {
        const t0 = now();
        try {
            return original.call(this, request, parent, isMain);
        }
        finally {
            if (isRelativeRequest(request)) {
                const ms = Math.max(0, now() - t0);
                count += 1;
                totalMs += ms;
                if (ms >= 50)
                    over50 += 1;
                if (records.length < maxRecords || ms >= 1) {
                    records.push({ id: moduleRequestId(request, parent), ms: round2(ms), at: Date.now() });
                    if (records.length > maxRecords)
                        records.shift();
                }
            }
        }
    };
    mod._load = wrapped;
    const handle = {
        snapshot(limit = 10) {
            lastLoadSummary = summarizeRecords(records, count, totalMs, over50, limit);
            return lastLoadSummary;
        },
        restore() {
            mod._load = original;
            if (activeProfiler === handle)
                activeProfiler = null;
            lastLoadSummary = summarizeRecords(records, count, totalMs, over50, opts.limit || 10);
        },
    };
    activeProfiler = handle;
    return handle;
}
/** 带版本号与时间戳的探测缓存：版本变化或超过 TTL 都视为失效。 */
function createProbeCache(opts) {
    const versionOf = () => String((typeof opts.version === 'function' ? opts.version() : opts.version) || '0');
    const ttlMs = Number.isFinite(opts.ttlMs) ? Number(opts.ttlMs) : 60000;
    const maxEntries = Math.max(1, Math.min(500, Number(opts.maxEntries) || 64));
    const now = typeof opts.now === 'function' ? opts.now : defaultNow;
    const entries = new Map();
    let hits = 0, misses = 0, expired = 0, versionMiss = 0;
    function getRecord(key) {
        const k = String(key);
        const rec = entries.get(k);
        if (!rec) {
            misses += 1;
            return null;
        }
        if (rec.version !== versionOf()) {
            versionMiss += 1;
            misses += 1;
            entries.delete(k);
            return null;
        }
        if (now() - rec.checkedAt > ttlMs) {
            expired += 1;
            misses += 1;
            entries.delete(k);
            return null;
        }
        hits += 1;
        return rec;
    }
    function set(key, value) {
        const k = String(key);
        entries.delete(k);
        entries.set(k, { value, version: versionOf(), checkedAt: now() });
        while (entries.size > maxEntries) {
            const first = entries.keys().next();
            if (first.done)
                break;
            entries.delete(first.value);
        }
    }
    return {
        getRecord,
        getValue(key) {
            const rec = getRecord(key);
            return rec ? rec.value : undefined;
        },
        set,
        clear() { entries.clear(); },
        stats() {
            return { version: versionOf(), size: entries.size, hits, misses, expired, versionMiss, ttlMs };
        },
    };
}
/** 监测首屏可交互后事件循环延迟：固定间隔定时器与实际触发时间的偏移即卡顿时间。 */
function createPostInteractiveMonitor(opts = {}) {
    const durationMs = Math.max(1, Number(opts.durationMs) || 5000);
    const intervalMs = Math.max(1, Number(opts.intervalMs) || 500);
    const now = typeof opts.now === 'function' ? opts.now : defaultNow;
    const setTimer = typeof opts.setTimer === 'function' ? opts.setTimer : (fn, ms) => setInterval(fn, ms);
    const clearTimer = typeof opts.clearTimer === 'function' ? opts.clearTimer : (h) => clearInterval(h);
    const startedAt = now();
    /* 按“本次 tick 与上次 tick 的实际间隔超出 intervalMs 的部分”计延迟；
     * 旧实现用 elapsed - (tick 序号 * intervalMs) 会累积计时器相位漂移（每 500ms 慢 10ms，
     * 十秒后会被误报成 200ms 卡顿），把正常调度漂移当成长任务阻塞。 */
    let lastTickAt = startedAt;
    let ticks = 0;
    let maxDelayMs = 0;
    let totalLagMs = 0;
    let maxTaskMs = 0;
    let taskCount = 0;
    let slowTaskRecords = [];
    let done = false;
    let handle = null;
    function buildSummary() {
        return {
            durationMs: round2(Math.max(0, now() - startedAt)),
            intervalMs,
            ticks,
            maxDelayMs: round2(maxDelayMs),
            avgLagMs: ticks > 0 ? round2(totalLagMs / ticks) : 0,
            maxTaskMs: round2(maxTaskMs),
            taskCount,
            slowTasks: slowTaskRecords.slice(),
        };
    }
    function recordTask(id, ms, error) {
        if (done)
            return;
        const safeMs = Number.isFinite(ms) ? Math.max(0, Number(ms)) : 0;
        const taskId = String(id || 'task');
        taskCount += 1;
        if (safeMs > maxTaskMs)
            maxTaskMs = safeMs;
        if (safeMs >= 50 || error) {
            const rec = { id: taskId, ms: round2(safeMs), at: round2(Math.max(0, now() - startedAt)) };
            if (error)
                rec.error = String(error);
            slowTaskRecords.push(rec);
            slowTaskRecords.sort((a, b) => b.ms - a.ms);
            if (slowTaskRecords.length > 10)
                slowTaskRecords = slowTaskRecords.slice(0, 10);
        }
    }
    function finish() {
        if (done)
            return;
        done = true;
        if (handle !== null)
            clearTimer(handle);
        if (typeof opts.onDone === 'function')
            opts.onDone(buildSummary());
    }
    handle = setTimer(() => {
        const nowMs = now();
        const lag = Math.max(0, (nowMs - lastTickAt) - intervalMs);
        lastTickAt = nowMs;
        ticks += 1;
        if (lag > maxDelayMs)
            maxDelayMs = lag;
        totalLagMs += lag;
        if (nowMs - startedAt >= durationMs)
            finish();
    }, intervalMs);
    const h = handle;
    if (h && typeof h.unref === 'function')
        h.unref();
    return {
        stop() {
            if (done)
                return null;
            done = true;
            if (handle !== null)
                clearTimer(handle);
            return buildSummary();
        },
        isRunning() { return !done; },
        recordTask,
    };
}
let postInteractiveSummary = null;
let activePostMonitor = null;
function monitorAfterInteractive(durationMs = 5000) {
    if (activePostMonitor && activePostMonitor.isRunning())
        return activePostMonitor;
    activePostMonitor = createPostInteractiveMonitor({
        durationMs,
        onDone: (summary) => {
            postInteractiveSummary = summary;
            activePostMonitor = null;
        },
    });
    return activePostMonitor;
}
/** 记录首屏可交互后 5 秒窗口内的任务耗时（空闲切片、启动任务等）。 */
function notePostInteractiveTask(id, ms, error) {
    if (!activePostMonitor || !activePostMonitor.isRunning())
        return;
    try {
        activePostMonitor.recordTask(id, ms, error);
    }
    catch (e) { /* 观测失败不影响任务 */ }
}
function getStartupDiagnostics() {
    const moduleLoads = activeProfiler ? activeProfiler.snapshot(10) : lastLoadSummary;
    return { moduleLoads, postInteractive: postInteractiveSummary };
}
function resetStartupProfilerState() {
    if (activeProfiler)
        activeProfiler.restore();
    activeProfiler = null;
    lastLoadSummary = emptySummary();
    if (activePostMonitor)
        activePostMonitor.stop();
    activePostMonitor = null;
    postInteractiveSummary = null;
}
