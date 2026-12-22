/* 主窗口显示策略：窗口对象全部由调用方注入，不持有单例。 */

interface WinLike {
  isDestroyed(): boolean;
  show(): void;
  isMinimized?(): boolean;
  restore?(): void;
  focus?(): void;
  once(event: string, cb: () => void): void;
  removeListener(event: string, cb: () => void): void;
  webContents?: {
    once(event: string, cb: () => void): void;
    removeListener(event: string, cb: () => void): void;
  };
}

export function shouldHideTestWindows(): boolean {
  return process.env.HEHE_TEST_HIDDEN === '1';
}

export function shouldShowImmediately(opts?: { hideTest?: boolean; splash?: boolean }): boolean {
  const o = opts || {};
  return !o.hideTest && !o.splash;
}

export interface ShowAfterSplashDeps {
  isMainShown(): boolean;
  setMainShown(v: boolean): void;
  getWin(): WinLike | null;
  isSplashVisible(): boolean;
  getSplashWin(): WinLike | null;
  destroySplash(): void;
  splashSend(ev: string, data: unknown): void;
  bootMark(name: string): void;
}

export function createShowWindowAfterSplash(deps: ShowAfterSplashDeps): () => void {
  return function showWindowAfterSplash(): void {
    if (deps.isMainShown()) return;
    deps.setMainShown(true);
    const win = deps.getWin();
    if (!win || win.isDestroyed()) { deps.destroySplash(); return; }

    if (shouldHideTestWindows()) {
      deps.destroySplash();
      deps.bootMark('window-hidden-for-test');
      return;
    }

    try { win.show(); } catch (e) { /* 窗口可能已在关闭流程中 */ }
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

export function showMainWindow(win: WinLike | null, createWindow: () => void): void {
  if (!win) { createWindow(); return; }
  if (win.isMinimized && win.isMinimized() && win.restore) win.restore();
  if (shouldHideTestWindows()) return;
  win.show();
  if (win.focus) win.focus();
}

export function waitForPageReady(win: WinLike | null | undefined, isReady: () => boolean, timeoutMs = 8000): Promise<boolean> {
  let destroyed = true;
  try { destroyed = !win || win.isDestroyed(); } catch (e) { destroyed = true; }
  if (destroyed || !win) return Promise.resolve(false);
  try { if (typeof isReady === 'function' && isReady()) return Promise.resolve(true); } catch (e) { /* 继续等事件 */ }
  return new Promise((resolve) => {
    let done = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = (ok: boolean): void => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      try { win.removeListener('closed', onClosed); } catch (e) { /* 已销毁 */ }
      try { if (win.webContents) win.webContents.removeListener('did-finish-load', onLoaded); } catch (e) { /* 已销毁 */ }
      resolve(ok);
    };
    const onClosed = (): void => finish(false);
    const onLoaded = (): void => finish(true);
    try {
      if (!win.webContents) { finish(false); return; }
      win.webContents.once('did-finish-load', onLoaded);
      win.once('closed', onClosed);
      const ms = Number(timeoutMs);
      timer = setTimeout(() => finish(false), ms > 0 ? ms : 8000);
    } catch (e) { finish(false); }
  });
}

export function showWhenReady(w: WinLike): void {
  w.once('ready-to-show', () => {
    if (shouldHideTestWindows()) return;
    try { w.show(); } catch (e) { /* 窗口可能已销毁 */ }
  });
}