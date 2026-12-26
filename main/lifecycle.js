"use strict";
/* 主进程生命周期：测试数据隔离、单实例锁、启动编排、退出清理与崩溃记录入口。 */
const startup_profiler_1 = require("../lib/startup-profiler");
function isPromiseLike(v) {
    return !!v && (typeof v === 'object' || typeof v === 'function') && typeof v.then === 'function';
}
module.exports = function startLifecycle(ctx) {
    const { app, process, BrowserWindow, path, fs, appDir, nativeTheme, globalShortcut, crashLog, crashLogDir, recordCrash, runSmokeTest, bootMark, loadStore, storeGet, storeSet, flushStore, prefsGet, createSplash, splashSend, createWindow, afterWindowCreated, destroySplash, hardenWindow, scheduleStartupSweeps, createTray, applyHotkey, armAllSchedules, armOnceAll, recoverPendingTx, updateCheckImpl, autoUpdateMaybeDownload, jobs, showMainWindow, send, getWin, setLastSessionCrashed, setQuitting, fmtErr, } = ctx;
    /* HEHE_TEST_DATA 的 userData 切换已在 main.js 引入 electron 后立即完成（避免 ready 前换路径重初始化 profile）。 */
    const gotLock = app.requestSingleInstanceLock();
    bootMark('lock-done');
    if (!gotLock) {
        app.quit();
    }
    else {
        /* 拿不到锁时 app.whenReady() 不会 resolve，所以 !gotLock 分支只退出，反馈交给主实例的 second-instance。 */
        const showThenNotify = () => {
            let r;
            try {
                r = showMainWindow();
            }
            catch (e) {
                return;
            }
            if (isPromiseLike(r)) {
                r.then((ok) => { if (ok !== false)
                    send('app:already-running', {}); }).catch(() => { });
            }
            else {
                send('app:already-running', {});
            }
        };
        const onSecondInstance = () => {
            if (app.isReady()) {
                showThenNotify();
            }
            else {
                app.whenReady().then(() => { showThenNotify(); }).catch(() => { });
            }
        };
        app.on('second-instance', onSecondInstance);
        function markCrashSession() {
            if (process.env.HEHE_SMOKE)
                return;
            try {
                const prev = crashLog.readMarker(crashLogDir());
                const lastSessionCrashed = !!prev;
                setLastSessionCrashed(lastSessionCrashed);
                if (lastSessionCrashed) {
                    recordCrash('previous-session-abnormal-exit', {
                        detail: '上次会话没有走完正常退出流程（可能是被系统终止、断电或崩溃）。' +
                            '上次启动时间：' + (prev && prev.startedAt ? prev.startedAt : '未知'),
                    });
                }
                crashLog.writeMarker(crashLogDir(), {
                    startedAt: new Date().toISOString(),
                    pid: process.pid,
                    version: app.getVersion(),
                    electron: process.versions.electron,
                });
            }
            catch (e) { /* 标记失败不能挡住启动 */ }
        }
        function armStartupSchedules() {
            const win = getWin();
            if (win && !win.webContents.isLoading()) {
                armAllSchedules();
            }
            else if (win) {
                win.webContents.once('did-finish-load', () => { try {
                    armAllSchedules();
                }
                catch (e) { } });
            }
            try {
                armOnceAll();
            }
            catch (e) {
                console.warn('[sched] 一次性定时恢复失败：', fmtErr(e));
            }
        }
        function scheduleStartupUpdateCheck() {
            if (prefsGet('updateCheckOnStart') !== true)
                return;
            setTimeout(() => {
                try {
                    updateCheckImpl({ force: false }).then((r) => {
                        if (r && r.hasUpdate)
                            send('update:available', r);
                        if (r && r.hasUpdate)
                            autoUpdateMaybeDownload(r);
                    }).catch((e) => { console.log('[update] 启动自动检查失败（静默）', e && e.message); });
                }
                catch (e) { /* 不阻塞启动 */ }
            }, 8000);
        }
        app.whenReady().then(() => {
            bootMark('when-ready-fired');
            bootMark('app-ready');
            markCrashSession();
            loadStore();
            bootMark('store-loaded');
            const bootTheme = storeGet('settings.theme', 'system');
            nativeTheme.themeSource = (bootTheme === 'light' || bootTheme === 'dark' || bootTheme === 'system') ? bootTheme : 'system';
            createSplash();
            splashSend('splash:step', { pct: 62, label: '读取配置…' });
            createWindow();
            /* 让 loadFile 先在同一轮事件循环里发起导航，再执行剩余的 IPC 装配；
             * 装配与渲染进程启动并行，不能挡在建窗/导航之前。 */
            if (typeof afterWindowCreated === 'function')
                setTimeout(afterWindowCreated, 0);
            splashSend('splash:step', { pct: 70, label: '加载界面…' });
            scheduleStartupSweeps();
            const bootWin = getWin();
            const afterPageLoad = (fn) => {
                if (bootWin && !bootWin.webContents.isLoading())
                    fn();
                else if (bootWin && bootWin.webContents.isLoading())
                    bootWin.webContents.once('did-finish-load', fn);
                else
                    fn();
            };
            const idleScheduler = (0, startup_profiler_1.createIdleScheduler)({
                sliceMs: 8,
                onTask: (id, ms, error) => {
                    (0, startup_profiler_1.notePostInteractiveTask)(id, ms, error);
                    if (ms > 50)
                        console.warn('[boot] 空闲切片任务过慢：' + id + ' ' + Math.round(ms) + 'ms');
                },
            });
            const scheduleIdle = (id, fn, fallbackDelay) => {
                if (typeof ctx.onHomeInteractiveReady === 'function') {
                    let fired = false;
                    const enqueue = () => {
                        if (fired)
                            return;
                        fired = true;
                        idleScheduler.schedule(id, fn);
                    };
                    const fallback = setTimeout(enqueue, fallbackDelay);
                    if (fallback && typeof fallback.unref === 'function')
                        fallback.unref();
                    ctx.onHomeInteractiveReady(() => { clearTimeout(fallback); enqueue(); });
                    return;
                }
                setTimeout(() => idleScheduler.schedule(id, fn), fallbackDelay);
            };
            afterPageLoad(() => {
                scheduleIdle('tray-hotkey', () => { /* createTray(); applyHotkey 在首个空闲切片执行 */ createTray(); applyHotkey(storeGet('settings.hotkey', 'Alt+Shift+H')); }, 300);
                scheduleIdle('startup-schedules', () => { try {
                    armStartupSchedules();
                }
                catch (e) { } }, 600);
                /* 文件事务日志恢复放到首屏之后的空闲切片异步执行，不阻塞建窗和首帧；失败只记日志并保留现场。 */
                if (typeof recoverPendingTx === 'function') {
                    scheduleIdle('tx-recovery', () => {
                        Promise.resolve().then(() => recoverPendingTx()).then((r) => {
                            if (r && (r.restored > 0 || !r.ok)) {
                                console.warn('[fs-tx] 启动恢复扫描：', r && r.ok ? '已还原 ' + r.restored + ' 项' : '仍有未解决事务，日志已保留');
                            }
                        }).catch((e) => { console.warn('[fs-tx] 启动恢复扫描失败：', fmtErr(e)); });
                    }, 1200);
                }
            });
            scheduleStartupUpdateCheck();
            if (process.env.HEHE_BENCH) {
                const observeMs = Number(process.env.HEHE_BENCH_OBSERVE_MS || 0);
                if (observeMs > 0) {
                    const startObserve = () => {
                        const observeStarted = Date.now();
                        setTimeout(() => {
                            const finish = (renderer, clicks, error) => {
                                const reportPath = process.env.HEHE_BENCH_REPORT;
                                if (reportPath) {
                                    const payload = {
                                        observeMs,
                                        wallMs: Date.now() - observeStarted,
                                        diagnostics: (0, startup_profiler_1.getStartupDiagnostics)(),
                                        renderer,
                                        clicks,
                                        error: error || null,
                                    };
                                    try {
                                        const fsMod = fs;
                                        fsMod.writeFileSync(reportPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
                                    }
                                    catch (e) {
                                        console.warn('[bench] 写观测报告失败：', fmtErr(e));
                                    }
                                }
                                try {
                                    app.quit();
                                }
                                catch (e) { }
                            };
                            const w = getWin();
                            const wc = w && w.webContents;
                            if (!wc || typeof wc.executeJavaScript !== 'function') {
                                finish(null, null, 'no-webcontents');
                                return;
                            }
                            Promise.resolve().then(async () => {
                                const renderer = await wc.executeJavaScript('window.PerfMetrics && window.PerfMetrics.snapshot()');
                                const clicks = await wc.executeJavaScript(`(async function () {
                  const ms = [];
                  const candidates = Array.from(document.querySelectorAll('.sidebar .nav-item, .sidebar button, button'));
                  const target = candidates.find(function (el) { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
                  for (let i = 0; i < 6; i++) {
                    const t0 = performance.now();
                    if (target) { try { target.click(); } catch (e) {} }
                    await new Promise(function (r) { requestAnimationFrame(function () { r(); }); });
                    ms.push(Math.round((performance.now() - t0) * 10) / 10);
                    await new Promise(function (r) { setTimeout(r, 30); });
                  }
                  return ms;
                })()`);
                                finish(renderer, clicks);
                            }).catch((e) => finish(null, null, fmtErr(e)));
                        }, observeMs);
                    };
                    if (typeof ctx.onHomeInteractiveReady === 'function')
                        ctx.onHomeInteractiveReady(startObserve);
                    else
                        afterPageLoad(startObserve);
                }
                else {
                    afterPageLoad(() => setTimeout(() => { try {
                        app.quit();
                    }
                    catch (e) { } }, 1500));
                }
            }
            else if (process.env.HEHE_SMOKE) {
                runSmokeTest({ win: getWin(), app, BrowserWindow, hardenWindow });
            }
            if (process.env.HEHE_SHOT) {
                const devShot = require('../lib/dev-shot');
                devShot({ win: getWin(), app, path, fs, __dirname: appDir });
            }
        });
        app.on('before-quit', () => { setQuitting(true); destroySplash(); });
        app.on('will-quit', () => {
            try {
                crashLog.clearMarker(crashLogDir());
            }
            catch (err) { }
            try {
                for (const [id, job] of Array.from(jobs.entries())) {
                    try {
                        if (job && typeof job.cancel === 'function')
                            job.cancel();
                    }
                    catch (err) { }
                    jobs.delete(id);
                }
            }
            catch (err) { }
            const clipExit = require('../lib/clip-exit');
            clipExit.clearHistoryOnExit({ storeGet, storeSet, fs, clipImgDir: path.join(app.getPath('userData'), 'clip-img') });
            flushStore();
            try {
                globalShortcut.unregisterAll();
            }
            catch (err) { }
        });
        app.on('window-all-closed', () => { app.quit(); });
    }
    process.on('uncaughtException', (err) => {
        recordCrash('uncaughtException', { err });
        console.error('uncaught', err);
    });
    process.on('unhandledRejection', (reason) => {
        recordCrash('unhandledRejection', { err: reason });
        console.error('unhandledRejection', reason);
    });
    return { gotLock };
};
