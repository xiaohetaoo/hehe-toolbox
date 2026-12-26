/* 启动阶段可观测性与探测缓存：主进程模块加载耗时、首屏可交互后 5 秒事件循环延迟、
 * 带版本号与时间戳的探测缓存。只做轻量计时，不改变业务行为。 */

import Module = require('module');

export interface LoadRecord { id: string; ms: number; at: number }
export interface ModuleLoadSummary {
  installed: boolean;
  count: number;
  totalMs: number;
  slowOver50ms: number;
  slowest: LoadRecord[];
}
export interface LoaderModuleLike {
  _load(request: string, parent: unknown, isMain?: boolean): unknown;
}
export interface LoadProfilerOptions {
  now?: () => number;
  moduleApi?: unknown;
  limit?: number;
}
export interface LoadProfilerHandle {
  snapshot(limit?: number): ModuleLoadSummary;
  restore(): void;
}

export interface ProbeCacheOptions {
  version: string | (() => string);
  ttlMs?: number;
  maxEntries?: number;
  now?: () => number;
}
export interface ProbeRecord<T> { value: T; version: string; checkedAt: number }
export interface ProbeCacheStats {
  version: string;
  size: number;
  hits: number;
  misses: number;
  expired: number;
  versionMiss: number;
  ttlMs: number;
}
export interface ProbeCache<T> {
  getRecord(key: string): ProbeRecord<T> | null;
  getValue(key: string): T | undefined;
  set(key: string, value: T): void;
  clear(): void;
  stats(): ProbeCacheStats;
}

export interface PostInteractiveTaskRecord {
  id: string;
  ms: number;
  at: number;
  error?: string;
}
export interface PostInteractiveSummary {
  durationMs: number;
  intervalMs: number;
  ticks: number;
  maxDelayMs: number;
  avgLagMs: number;
  maxTaskMs: number;
  taskCount: number;
  slowTasks: PostInteractiveTaskRecord[];
}
export interface PostInteractiveOptions {
  durationMs?: number;
  intervalMs?: number;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  onDone?: (summary: PostInteractiveSummary) => void;
}
export interface PostInteractiveMonitor {
  stop(): PostInteractiveSummary | null;
  isRunning(): boolean;
  recordTask(id: string, ms: number, error?: string): void;
}

export interface IdleSchedulerOptions {
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  now?: () => number;
  sliceMs?: number;
  onTask?: (id: string, ms: number, error?: string) => void;
}
export interface IdleScheduler {
  schedule(id: string, fn: () => void): boolean;
  cancel(id: string): boolean;
  runNext(): boolean;
  pending(): number;
  dispose(): void;
}

/** 首屏可交互后的空闲切片调度：每次定时器只执行一个任务，异常隔离，支持取消与销毁。 */
export function createIdleScheduler(opts: IdleSchedulerOptions = {}): IdleScheduler {
  const setTimer = typeof opts.setTimer === 'function'
    ? opts.setTimer
    : (fn: () => void, ms: number): unknown => setTimeout(fn, ms);
  const clearTimer = typeof opts.clearTimer === 'function'
    ? opts.clearTimer
    : (h: unknown): void => { clearTimeout(h as ReturnType<typeof setTimeout>); };
  const now = typeof opts.now === 'function' ? opts.now : defaultNow;
  const sliceMs = Math.max(0, Number.isFinite(opts.sliceMs) ? Number(opts.sliceMs) : 0);
  const queue: Array<{ id: string; fn: () => void }> = [];
  let timer: unknown = null;
  let disposed = false;

  function arm(): void {
    if (timer !== null || disposed || !queue.length) return;
    timer = setTimer(() => {
      timer = null;
      runNext();
      arm();
    }, sliceMs);
  }

  function runNext(): boolean {
    if (disposed || !queue.length) return false;
    const item = queue.shift() as { id: string; fn: () => void };
    const t0 = now();
    let errText: string | undefined;
    try {
      item.fn();
    } catch (e) {
      errText = e instanceof Error ? e.message : String(e);
    }
    if (typeof opts.onTask === 'function') {
      try { opts.onTask(item.id, Math.max(0, now() - t0), errText); } catch (e) { /* 观测回调不影响调度 */ }
    }
    return true;
  }

  function schedule(id: string, fn: () => void): boolean {
    if (disposed) return false;
    const key = String(id);
    if (!key || typeof fn !== 'function') return false;
    if (queue.some((x) => x.id === key)) return false;
    queue.push({ id: key, fn });
    arm();
    return true;
  }

  function cancel(id: string): boolean {
    const key = String(id);
    const i = queue.findIndex((x) => x.id === key);
    if (i < 0) return false;
    queue.splice(i, 1);
    if (!queue.length && timer !== null) { clearTimer(timer); timer = null; }
    return true;
  }

  function dispose(): void {
    disposed = true;
    queue.length = 0;
    if (timer !== null) { clearTimer(timer); timer = null; }
  }

  return { schedule, cancel, runNext, pending: () => queue.length, dispose };
}

function round2(n: number): number { return Math.round(n * 100) / 100; }
function defaultNow(): number { return Date.now(); }

function emptySummary(): ModuleLoadSummary {
  return { installed: false, count: 0, totalMs: 0, slowOver50ms: 0, slowest: [] };
}

function moduleRequestId(request: unknown, parent: unknown): string {
  const req = String(request);
  const p = parent as { filename?: unknown } | null | undefined;
  const base = p && typeof p.filename === 'string' ? p.filename.replace(/^.*[\\/]/, '') : '';
  return base ? base + ' -> ' + req : req;
}

function isRelativeRequest(request: unknown): boolean {
  const req = String(request || '');
  return req.startsWith('.') || req.startsWith('/') || req.includes('\\');
}

function summarizeRecords(records: LoadRecord[], count: number, totalMs: number, over50: number, limit: number): ModuleLoadSummary {
  const max = limit > 0 ? limit : 10;
  const slowest = records.slice().sort((a, b) => b.ms - a.ms).slice(0, max);
  return { installed: true, count, totalMs: round2(totalMs), slowOver50ms: over50, slowest };
}

let activeProfiler: LoadProfilerHandle | null = null;
let lastLoadSummary: ModuleLoadSummary = emptySummary();

/** 在主进程最早阶段包一层 Module._load，记录首次加载的相对模块耗时；
 * 只累计不阻断，任何异常都不影响模块加载。 */
export function installLoadProfiler(opts: LoadProfilerOptions = {}): LoadProfilerHandle {
  if (activeProfiler) return activeProfiler;
  const now = typeof opts.now === 'function' ? opts.now : defaultNow;
  const mod = (opts.moduleApi || Module) as unknown as LoaderModuleLike;
  const original = mod._load;
  const records: LoadRecord[] = [];
  let totalMs = 0;
  let count = 0;
  let over50 = 0;
  const maxRecords = 600;

  const wrapped = function (this: LoaderModuleLike, request: string, parent: unknown, isMain?: boolean): unknown {
    const t0 = now();
    try {
      return original.call(this, request, parent, isMain);
    } finally {
      if (isRelativeRequest(request)) {
        const ms = Math.max(0, now() - t0);
        count += 1;
        totalMs += ms;
        if (ms >= 50) over50 += 1;
        if (records.length < maxRecords || ms >= 1) {
          records.push({ id: moduleRequestId(request, parent), ms: round2(ms), at: Date.now() });
          if (records.length > maxRecords) records.shift();
        }
      }
    }
  };
  mod._load = wrapped;

  const handle: LoadProfilerHandle = {
    snapshot(limit = 10): ModuleLoadSummary {
      lastLoadSummary = summarizeRecords(records, count, totalMs, over50, limit);
      return lastLoadSummary;
    },
    restore(): void {
      mod._load = original;
      if (activeProfiler === handle) activeProfiler = null;
      lastLoadSummary = summarizeRecords(records, count, totalMs, over50, opts.limit || 10);
    },
  };
  activeProfiler = handle;
  return handle;
}

/** 带版本号与时间戳的探测缓存：版本变化或超过 TTL 都视为失效。 */
export function createProbeCache<T>(opts: ProbeCacheOptions): ProbeCache<T> {
  const versionOf = (): string => String((typeof opts.version === 'function' ? opts.version() : opts.version) || '0');
  const ttlMs = Number.isFinite(opts.ttlMs) ? Number(opts.ttlMs) : 60000;
  const maxEntries = Math.max(1, Math.min(500, Number(opts.maxEntries) || 64));
  const now = typeof opts.now === 'function' ? opts.now : defaultNow;
  const entries = new Map<string, ProbeRecord<T>>();
  let hits = 0, misses = 0, expired = 0, versionMiss = 0;

  function getRecord(key: string): ProbeRecord<T> | null {
    const k = String(key);
    const rec = entries.get(k);
    if (!rec) { misses += 1; return null; }
    if (rec.version !== versionOf()) { versionMiss += 1; misses += 1; entries.delete(k); return null; }
    if (now() - rec.checkedAt > ttlMs) { expired += 1; misses += 1; entries.delete(k); return null; }
    hits += 1;
    return rec;
  }

  function set(key: string, value: T): void {
    const k = String(key);
    entries.delete(k);
    entries.set(k, { value, version: versionOf(), checkedAt: now() });
    while (entries.size > maxEntries) {
      const first = entries.keys().next();
      if (first.done) break;
      entries.delete(first.value);
    }
  }

  return {
    getRecord,
    getValue(key: string): T | undefined {
      const rec = getRecord(key);
      return rec ? rec.value : undefined;
    },
    set,
    clear(): void { entries.clear(); },
    stats(): ProbeCacheStats {
      return { version: versionOf(), size: entries.size, hits, misses, expired, versionMiss, ttlMs };
    },
  };
}

/** 监测首屏可交互后事件循环延迟：固定间隔定时器与实际触发时间的偏移即卡顿时间。 */
export function createPostInteractiveMonitor(opts: PostInteractiveOptions = {}): PostInteractiveMonitor {
  const durationMs = Math.max(1, Number(opts.durationMs) || 5000);
  const intervalMs = Math.max(1, Number(opts.intervalMs) || 500);
  const now = typeof opts.now === 'function' ? opts.now : defaultNow;
  const setTimer = typeof opts.setTimer === 'function' ? opts.setTimer : (fn: () => void, ms: number) => setInterval(fn, ms);
  const clearTimer = typeof opts.clearTimer === 'function' ? opts.clearTimer : (h: unknown) => clearInterval(h as NodeJS.Timeout);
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
  let slowTaskRecords: PostInteractiveTaskRecord[] = [];
  let done = false;
  let handle: unknown = null;

  function buildSummary(): PostInteractiveSummary {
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

  function recordTask(id: string, ms: number, error?: string): void {
    if (done) return;
    const safeMs = Number.isFinite(ms) ? Math.max(0, Number(ms)) : 0;
    const taskId = String(id || 'task');
    taskCount += 1;
    if (safeMs > maxTaskMs) maxTaskMs = safeMs;
    if (safeMs >= 50 || error) {
      const rec: PostInteractiveTaskRecord = { id: taskId, ms: round2(safeMs), at: round2(Math.max(0, now() - startedAt)) };
      if (error) rec.error = String(error);
      slowTaskRecords.push(rec);
      slowTaskRecords.sort((a, b) => b.ms - a.ms);
      if (slowTaskRecords.length > 10) slowTaskRecords = slowTaskRecords.slice(0, 10);
    }
  }

  function finish(): void {
    if (done) return;
    done = true;
    if (handle !== null) clearTimer(handle);
    if (typeof opts.onDone === 'function') opts.onDone(buildSummary());
  }

  handle = setTimer(() => {
    const nowMs = now();
    const lag = Math.max(0, (nowMs - lastTickAt) - intervalMs);
    lastTickAt = nowMs;
    ticks += 1;
    if (lag > maxDelayMs) maxDelayMs = lag;
    totalLagMs += lag;
    if (nowMs - startedAt >= durationMs) finish();
  }, intervalMs);
  const h = handle as { unref?: () => void } | null;
  if (h && typeof h.unref === 'function') h.unref();

  return {
    stop(): PostInteractiveSummary | null {
      if (done) return null;
      done = true;
      if (handle !== null) clearTimer(handle);
      return buildSummary();
    },
    isRunning(): boolean { return !done; },
    recordTask,
  };
}

let postInteractiveSummary: PostInteractiveSummary | null = null;
let activePostMonitor: PostInteractiveMonitor | null = null;

export function monitorAfterInteractive(durationMs = 5000): PostInteractiveMonitor {
  if (activePostMonitor && activePostMonitor.isRunning()) return activePostMonitor;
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
export function notePostInteractiveTask(id: string, ms: number, error?: string): void {
  if (!activePostMonitor || !activePostMonitor.isRunning()) return;
  try { activePostMonitor.recordTask(id, ms, error); } catch (e) { /* 观测失败不影响任务 */ }
}

export function getStartupDiagnostics(): { moduleLoads: ModuleLoadSummary; postInteractive: PostInteractiveSummary | null } {
  const moduleLoads = activeProfiler ? activeProfiler.snapshot(10) : lastLoadSummary;
  return { moduleLoads, postInteractive: postInteractiveSummary };
}

export function resetStartupProfilerState(): void {
  if (activeProfiler) activeProfiler.restore();
  activeProfiler = null;
  lastLoadSummary = emptySummary();
  if (activePostMonitor) activePostMonitor.stop();
  activePostMonitor = null;
  postInteractiveSummary = null;
}