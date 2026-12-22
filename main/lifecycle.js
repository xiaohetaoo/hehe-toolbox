"use strict";
/* 主进程生命周期：测试数据隔离、单实例锁、启动编排、退出清理与崩溃记录入口。 */
function isPromiseLike(v) {
    return !!v && (typeof v === 'object' || typeof v === 'function') && typeof v.then === 'function';
}
module.exports = function startLifecycle(ctx) {
    const { app, process, BrowserWindow, path, fs, appDir, nativeTheme, globalShortcut, crashLog, crashLogDir, recordCrash, runSmokeTest, bootMark, loadStore, storeGet, storeSet, flushStore, prefsGet, createSplash, splashSend, createWindow, destroySplash, hardenWindow, scheduleStartupSweeps, createTray, applyHotkey, armAllSchedules, armOnceAll, recoverPendingTx, updateCheckImpl, autoUpdateMaybeDownload, jobs, showMainWindow, send, getWin, setLastSessionCrashed, setQuitting, fmtErr, } = ctx;
    if (process.env.HEHE_TEST_DATA)
        app.setPath('userData', process.env.HEHE_TEST_DATA);
    const gotLock = app.requestSingleInstanceLock();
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
            bootMark('app-ready');
            markCrashSession();
            loadStore();
            bootMark('store-loaded');
            const bootTheme = storeGet('settings.theme', 'system');
            nativeTheme.themeSource = (bootTheme === 'light' || bootTheme === 'dark' || bootTheme === 'system') ? bootTheme : 'system';
            createSplash();
            splashSend('splash:step', { pct: 62, label: '读取配置…' });
            createWindow();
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
            afterPageLoad(() => {
                setTimeout(() => { createTray(); applyHotkey(storeGet('settings.hotkey', 'Alt+Shift+H')); }, 300);
                setTimeout(() => { try {
                    armStartupSchedules();
                }
                catch (e) { } }, 600);
                /* 文件事务日志恢复放到首屏之后异步执行，不阻塞建窗和首帧；失败只记日志并保留现场。 */
                setTimeout(() => {
                    if (typeof recoverPendingTx !== 'function')
                        return;
                    Promise.resolve().then(() => recoverPendingTx()).then((r) => {
                        if (r && (r.restored > 0 || !r.ok)) {
                            console.warn('[fs-tx] 启动恢复扫描：', r && r.ok ? '已还原 ' + r.restored + ' 项' : '仍有未解决事务，日志已保留');
                        }
                    }).catch((e) => { console.warn('[fs-tx] 启动恢复扫描失败：', fmtErr(e)); });
                }, 1200);
            });
            scheduleStartupUpdateCheck();
            if (process.env.HEHE_BENCH) {
                afterPageLoad(() => setTimeout(() => { try {
                    app.quit();
                }
                catch (e) { } }, 1500));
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
