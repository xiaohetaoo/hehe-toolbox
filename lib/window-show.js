"use strict";
/* 主窗口显示策略：窗口对象全部由调用方注入，不持有单例。 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.shouldHideTestWindows = shouldHideTestWindows;
exports.shouldShowImmediately = shouldShowImmediately;
exports.createShowWindowAfterSplash = createShowWindowAfterSplash;
exports.showMainWindow = showMainWindow;
exports.waitForPageReady = waitForPageReady;
exports.showWhenReady = showWhenReady;
function shouldHideTestWindows() {
    return process.env.HEHE_TEST_HIDDEN === '1';
}
function shouldShowImmediately(opts) {
    const o = opts || {};
    return !o.hideTest && !o.splash;
}
function createShowWindowAfterSplash(deps) {
    return function showWindowAfterSplash() {
        if (deps.isMainShown())
            return;
        deps.setMainShown(true);
        const win = deps.getWin();
        if (!win || win.isDestroyed()) {
            deps.destroySplash();
            return;
        }
        if (shouldHideTestWindows()) {
            deps.destroySplash();
            deps.bootMark('window-hidden-for-test');
            return;
        }
        try {
            win.show();
        }
        catch (e) { /* 窗口可能已在关闭流程中 */ }
        deps.bootMark('window-shown');
        const splash = deps.getSplashWin();
        if (!deps.isSplashVisible() || !splash || splash.isDestroyed()) {
            deps.destroySplash();
            return;
        }
        deps.splashSend('splash:done', {});
        setTimeout(deps.destroySplash, 200);
    };
}
function showMainWindow(win, createWindow) {
    if (!win) {
        createWindow();
        return;
    }
    if (win.isMinimized && win.isMinimized() && win.restore)
        win.restore();
    if (shouldHideTestWindows())
        return;
    win.show();
    if (win.focus)
        win.focus();
}
function waitForPageReady(win, isReady, timeoutMs = 8000) {
    let destroyed = true;
    try {
        destroyed = !win || win.isDestroyed();
    }
    catch (e) {
        destroyed = true;
    }
    if (destroyed || !win)
        return Promise.resolve(false);
    try {
        if (typeof isReady === 'function' && isReady())
            return Promise.resolve(true);
    }
    catch (e) { /* 继续等事件 */ }
    return new Promise((resolve) => {
        let done = false;
        let timer = null;
        const finish = (ok) => {
            if (done)
                return;
            done = true;
            if (timer)
                clearTimeout(timer);
            try {
                win.removeListener('closed', onClosed);
            }
            catch (e) { /* 已销毁 */ }
            try {
                if (win.webContents)
                    win.webContents.removeListener('did-finish-load', onLoaded);
            }
            catch (e) { /* 已销毁 */ }
            resolve(ok);
        };
        const onClosed = () => finish(false);
        const onLoaded = () => finish(true);
        try {
            if (!win.webContents) {
                finish(false);
                return;
            }
            win.webContents.once('did-finish-load', onLoaded);
            win.once('closed', onClosed);
            const ms = Number(timeoutMs);
            timer = setTimeout(() => finish(false), ms > 0 ? ms : 8000);
        }
        catch (e) {
            finish(false);
        }
    });
}
function showWhenReady(w) {
    w.once('ready-to-show', () => {
        if (shouldHideTestWindows())
            return;
        try {
            w.show();
        }
        catch (e) { /* 窗口可能已销毁 */ }
    });
}
