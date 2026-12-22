'use strict';
/* 主窗口显示策略。
 *
 * 【为什么单独成模块】main.js 有「巨型文件只减不增」的棘轮。启动窗与主窗的
 * 显示顺序是一段有历史回归的独立逻辑（先 show 主窗、再淡出启动窗，避免中间
 * 空一帧），把它搬出来既能给 main.js 腾出空间，也能在不启动 Electron 的
 * 纯 Node 测试里锁住“测试模式绝不弹窗”的契约。
 *
 * 所有窗口状态都由调用方注入，模块不持有单例，也不 require main.js。
 */

/** 自动化测试是否要求窗口只创建、不显示。 */
function shouldHideTestWindows() {
  return process.env.HEHE_TEST_HIDDEN === '1';
}

/**
 * 主窗是否应在创建时立即显示（backgroundColor 先占位，静态壳随后画首帧）。
 * 测试隐藏与便携版启动窗两种场景必须保持原时序：前者不能弹窗，后者让启动窗先盖着。
 * @param {{ hideTest?: boolean, splash?: boolean }} [opts]
 * @returns {boolean}
 */
function shouldShowImmediately(opts) {
  const o = opts || {};
  return !o.hideTest && !o.splash;
}

/**
 * 生成「启动窗结束后显示主窗」的函数。
 * @param {object} deps
 * @param {() => boolean} deps.isMainShown
 * @param {(v:boolean) => void} deps.setMainShown
 * @param {() => any} deps.getWin
 * @param {() => boolean} deps.isSplashVisible
 * @param {() => any} deps.getSplashWin
 * @param {() => void} deps.destroySplash
 * @param {(ev:string, data:any) => void} deps.splashSend
 * @param {(name:string) => void} deps.bootMark
 * @returns {() => void}
 */
function createShowWindowAfterSplash(deps) {
  return function showWindowAfterSplash() {
    if (deps.isMainShown()) return;
    deps.setMainShown(true);
    const win = deps.getWin();
    if (!win || win.isDestroyed()) { deps.destroySplash(); return; }

    /* 测试模式：窗口已创建并完成首帧，但不显示到桌面，避免抢焦点。 */
    if (shouldHideTestWindows()) {
      deps.destroySplash();
      deps.bootMark('window-hidden-for-test');
      return;
    }

    try { win.show(); } catch (e) { /* 窗口可能已在关闭流程中 */ }
    deps.bootMark('window-shown');

    // 启动窗根本没显示过（启动太快）→ 没有淡出动画要等，直接销毁
    const splash = deps.getSplashWin();
    if (!deps.isSplashVisible() || !splash || splash.isDestroyed()) {
      deps.destroySplash();
      return;
    }

    deps.splashSend('splash:done', {});
    // splash.html 的淡出是 0.18s（transition），等它彻底透明再销毁；
    // 主窗此时已经在下面画好，所以这一帧切换是无缝的。
    setTimeout(deps.destroySplash, 200);
  };
}

/**
 * 托盘/热键/第二实例统一的「显示主窗」。
 * @param {any} win
 * @param {() => void} createWindow
 */
function showMainWindow(win, createWindow) {
  if (!win) { createWindow(); return; }
  if (win.isMinimized()) win.restore();
  if (shouldHideTestWindows()) return;
  win.show();
  win.focus();
}

/**
 * 等主窗页面加载完成；已就绪立即 true，加载中/重载/崩溃恢复等 did-finish-load。
 * 失败（窗口关闭/超时/webContents 不可用）返回 false，调用方据此丢弃事件。
 * @param {any} win
 * @param {() => boolean} isReady
 * @param {number} [timeoutMs]
 * @returns {Promise<boolean>}
 */
function waitForPageReady(win, isReady, timeoutMs = 8000) {
  let destroyed = true;
  try { destroyed = !win || win.isDestroyed(); } catch (e) { destroyed = true; }
  if (destroyed) return Promise.resolve(false);
  try { if (typeof isReady === 'function' && isReady()) return Promise.resolve(true); } catch (e) {}
  return new Promise((resolve) => {
    let done = false, timer = null;
    const finish = (ok) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      try { win.removeListener('closed', onClosed); } catch (e) {}
      try { if (win.webContents) win.webContents.removeListener('did-finish-load', onLoaded); } catch (e) {}
      resolve(ok);
    };
    const onClosed = () => finish(false);
    const onLoaded = () => finish(true);
    try {
      win.webContents.once('did-finish-load', onLoaded);
      win.once('closed', onClosed);
      const ms = Number(timeoutMs);
      timer = setTimeout(() => finish(false), ms > 0 ? ms : 8000);
    } catch (e) { finish(false); }
  });
}

/**
 * 独立工具窗的 ready-to-show：测试模式只渲染，不显示。
 * @param {any} w
 */
function showWhenReady(w) {
  w.once('ready-to-show', () => {
    if (shouldHideTestWindows()) return;
    try { w.show(); } catch (e) { /* 窗口可能已销毁 */ }
  });
}

module.exports = { shouldHideTestWindows, shouldShowImmediately, createShowWindowAfterSplash, showMainWindow, waitForPageReady, showWhenReady };
