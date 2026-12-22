/* 主进程桌面集成：托盘与语言、全局快捷键、CPU/内存状态采样。 */

interface TrayLike { destroy(): void }
interface WindowLike {
  isDestroyed?: () => boolean;
  isVisible?: () => boolean;
  isMinimized?: () => boolean;
}
interface CpuTimes { user: number; nice: number; sys: number; idle: number; irq: number }
interface CpuInfo { times: CpuTimes }
interface TrayMenuLike {
  create(opts: Record<string, unknown>): TrayLike;
  errorHandler(show: () => unknown, send: (channel: string, payload?: unknown) => void): (err: { message?: unknown }) => void;
}
interface GlobalShortcutLike {
  register(acc: string, cb: () => void): boolean;
  unregister(acc: string): void;
}
interface DesktopDeps {
  app: { quit(): void };
  Tray: unknown;
  Menu: unknown;
  globalShortcut: GlobalShortcutLike;
  clipboard: unknown;
  os: { cpus(): CpuInfo[]; totalmem(): number; freemem(): number };
  path: { join(...parts: string[]): string };
  appDir: string;
  CH: { APP: { SET_LANG: string; SET_TRAY_ACTIONS: string } };
  TrayActions: { normalize(ids: unknown): unknown };
  TrayMenu: TrayMenuLike;
  handle: (channel: string, listener: (...args: unknown[]) => unknown) => void;
  fsp: unknown;
  storeGet: (key: string, def: unknown) => unknown;
  storeSet: (key: string, val: unknown) => void;
  send: (channel: string, payload?: unknown) => void;
  broadcastUiPrefs: () => void;
  showMainWindow: () => unknown;
  snipStart: (mode: string) => Promise<unknown>;
  pinClipboardImage: (...args: unknown[]) => unknown;
  snipTmp: unknown;
  getWin: () => WindowLike | null | undefined;
}
interface TrayPack { tooltip: string; show: string; quit: string; noClipImg: string }
type TrayKey = keyof TrayPack;

function isPromiseLike(v: unknown): v is Promise<unknown> {
  return !!v && (typeof v === 'object' || typeof v === 'function') && typeof (v as { then?: unknown }).then === 'function';
}

export = function createDesktop({
  app, Tray, Menu, globalShortcut, clipboard, os, path, appDir,
  CH, TrayActions, TrayMenu, handle, fsp, storeGet, storeSet, send, broadcastUiPrefs,
  showMainWindow, snipStart, pinClipboardImage, snipTmp, getWin,
}: DesktopDeps): Record<string, unknown> {
  let tray: TrayLike | null = null;
  let isQuitting = false;
  const TRAY_I18N: Record<'zh' | 'en', TrayPack> = {
    zh: { tooltip: '核核工具箱', show: '显示主界面', quit: '退出', noClipImg: '剪贴板中没有图片' },
    en: { tooltip: 'HeHe Toolbox', show: 'Show main window', quit: 'Quit', noClipImg: 'No image in clipboard' },
  };
  let uiLang: 'zh' | 'en' = 'zh';
  function trayText(key: TrayKey): string {
    const pack = TRAY_I18N[uiLang] || TRAY_I18N.zh;
    return pack[key] != null ? pack[key] : TRAY_I18N.zh[key];
  }

  const showThen = (cb: () => void): void => {
    let r: unknown;
    try { r = showMainWindow(); } catch (e) { return; }
    if (isPromiseLike(r)) {
      r.then((ok) => { if (ok !== false) cb(); }).catch(() => {});
    } else {
      cb();
    }
  };
  const trayError = TrayMenu.errorHandler(showMainWindow, send);
  function traySnip(): void { snipStart('annotate').catch((e: { message?: unknown }) => { showThen(() => send('tray:err', e.message)); }); }

  function createTray(): void {
    tray = TrayMenu.create({
      Tray, Menu,
      iconPath: path.join(appDir, 'assets', 'icon32.png'),
      tooltip: trayText('tooltip'),
      TrayActions, stored: storeGet('settings.trayActions', null), lang: uiLang,
      snipStart: traySnip, pinClipboardImage, showMainWindow, send,
      clipboard, fsp, snipTmp, noClipImg: trayText('noClipImg'), onError: trayError,
      showLabel: trayText('show'), quitLabel: trayText('quit'),
      quit: () => { isQuitting = true; app.quit(); },
    });
  }

  handle(CH.APP.SET_LANG, (_e: unknown, lang: unknown) => {
    const next: 'zh' | 'en' = lang === 'en' ? 'en' : 'zh';
    if (next === uiLang && tray) return true;
    uiLang = next;
    if (tray) {
      try { tray.destroy(); } catch (err) {}
      tray = null;
      createTray();
    }
    broadcastUiPrefs();
    return true;
  });

  handle(CH.APP.SET_TRAY_ACTIONS, (_e: unknown, ids: unknown) => {
    const clean = TrayActions.normalize(ids);
    storeSet('settings.trayActions', clean);
    if (tray) {
      try { tray.destroy(); } catch (err) {}
      tray = null;
      createTray();
    }
    return clean;
  });

  let currentHotkey: string | null = null;
  function applyHotkey(acc: unknown): boolean {
    if (!acc) {
      try { if (currentHotkey) globalShortcut.unregister(currentHotkey); } catch (e) {}
      currentHotkey = null;
      return true;
    }
    if (typeof acc !== 'string') return false;
    if (acc === currentHotkey) return true;
    let ok = false;
    try { ok = globalShortcut.register(acc, () => { showThen(() => send('hotkey:pressed', acc)); }); } catch (e) { ok = false; }
    if (!ok) return false;
    try { if (currentHotkey) globalShortcut.unregister(currentHotkey); } catch (e) {}
    currentHotkey = acc;
    return true;
  }

  let coreCountCache: number | null = null;
  let coreCountAt = 0;
  function cpuCoreCount(): number {
    if (coreCountCache && Date.now() - coreCountAt < 60000) return coreCountCache;
    try { coreCountCache = os.cpus().length || 1; } catch (e) { coreCountCache = coreCountCache || 1; }
    coreCountAt = Date.now();
    return coreCountCache;
  }

  function readCpuTimes(): { idle: number; total: number; cores: number } {
    const cpus = os.cpus();
    let idle = 0, total = 0;
    const cores = cpus.length;
    for (const c of cpus) {
      idle += c.times.idle;
      total += c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq;
    }
    return { idle, total, cores };
  }
  let lastCpuSample: { idle: number; total: number } | null = null;
  setInterval(() => {
    const win = getWin();
    if (!win || !win.isDestroyed || win.isDestroyed() || !win.isVisible || !win.isVisible() || (win.isMinimized && win.isMinimized())) { lastCpuSample = null; return; }
    const cur = readCpuTimes();
    let cpu = 0;
    if (lastCpuSample) {
      const idleD = cur.idle - lastCpuSample.idle, totalD = cur.total - lastCpuSample.total;
      cpu = totalD > 0 ? Math.min(100, Math.max(0, (1 - idleD / totalD) * 100)) : 0;
    }
    lastCpuSample = { idle: cur.idle, total: cur.total };
    const totalMem = os.totalmem(), freeMem = os.freemem();
    const memPct = totalMem > 0 ? Math.round((1 - freeMem / totalMem) * 1000) / 10 : 0;
    send('sys:stats', { cpu: Math.round(cpu * 10) / 10, memUsed: totalMem - freeMem, memTotal: totalMem, memPct });
  }, 1500);

  return {
    createTray, trayText, applyHotkey, cpuCoreCount,
    getTray: () => tray,
    getUiLang: () => uiLang,
    getQuitting: () => isQuitting,
    setQuitting: (v: unknown) => { isQuitting = !!v; },
  };
};