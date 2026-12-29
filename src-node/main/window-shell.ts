/* 主进程窗口壳：启动进度窗、主窗口创建/加固、崩溃自愈与显示时序。 */

import startupProfiler = require('../lib/startup-profiler');

interface PreventableEvent { preventDefault(): void }
interface GoneDetails { reason?: string; exitCode?: number }
interface SessionLike { __hehePermBound?: boolean }
interface WebContentsLike {
  id: number;
  session: SessionLike;
  isDestroyed(): boolean;
  send(ev: string, data?: unknown): void;
  reload(): void;
  setWindowOpenHandler(handler: (details: unknown) => { action: string }): void;
  on(event: string, listener: (...args: never[]) => void): void;
  once(event: string, listener: (...args: never[]) => void): void;
}
interface WinLike {
  webContents: WebContentsLike;
  isDestroyed(): boolean;
  destroy(): void;
  show(): void;
  hide(): void;
  getSize(): [number, number];
  setPosition(x: number, y: number): void;
  setAlwaysOnTop(flag: boolean, level?: string): void;
  showInactive(): void;
  loadFile(file: string, options?: { query?: Record<string, string> }): void;
  on(event: string, listener: (...args: never[]) => void): void;
  once(event: string, listener: (...args: never[]) => void): void;
}
interface BrowserWindowOptions { [key: string]: unknown }
interface BrowserWindowCtor { new (opts: BrowserWindowOptions): WinLike }
interface AppLike {
  isPackaged: boolean;
  getVersion(): string;
}
interface NativeThemeLike { shouldUseDarkColors: boolean }
interface DisplayLike { workArea: { x: number; y: number; width: number; height: number } }
interface ScreenLike { getPrimaryDisplay(): DisplayLike }
interface PathLike { join(...parts: string[]): string }
interface WindowSecurityLike { bindSessionPermissions(ses: unknown, appDir: string): void }
interface CrashLogLike { describeGone(reason: unknown, exitCode: unknown): string }
interface JobsLike { cancelOwnedBy(id: number): void }
interface CrashPayload { detail?: unknown; err?: unknown }
interface SplashStage { pct: number; label: string }
interface ShowAfterSplashDepsLike {
  isMainShown(): boolean;
  setMainShown(v: boolean): void;
  getWin(): WinLike | null;
  isSplashVisible(): boolean;
  getSplashWin(): WinLike | null;
  destroySplash(): void;
  splashSend(ev: string, data: unknown): void;
  bootMark(name: string): void;
}
interface WindowShowLike {
  createShowWindowAfterSplash(deps: ShowAfterSplashDepsLike): () => void;
  shouldShowImmediately(opts: { hideTest: boolean; splash: boolean }): boolean;
  shouldHideTestWindows(): boolean;
  showMainWindow(win: WinLike | null, createWindow: () => void): void;
  waitForPageReady(win: WinLike | null | undefined, isReady: () => boolean, timeoutMs?: number): Promise<boolean>;
}
interface WindowShellDeps {
  app: AppLike;
  BrowserWindow: BrowserWindowCtor;
  Menu: { setApplicationMenu(menu: null): void };
  nativeTheme: NativeThemeLike;
  screen: ScreenLike;
  path: PathLike;
  appDir: string;
  windowSecurity: WindowSecurityLike;
  WindowShow: WindowShowLike;
  crashLog: CrashLogLike;
  bootMark: (name: string) => void;
  send: (ev: string, data?: unknown) => void;
  fmtErr: (e: unknown) => unknown;
  recordCrash: (kind: string, payload: CrashPayload) => void;
  storeGet: (key: string, def: unknown) => unknown;
  getJobs: () => JobsLike;
  getTray: () => unknown;
  getQuitting: () => boolean;
  getUiLang: () => string;
  warmUpNow: () => void;
  onHomeInteractive?: () => void;
}

export = function buildWindowShell({
  app, BrowserWindow, Menu, nativeTheme, screen, path, appDir,
  windowSecurity, WindowShow, crashLog, bootMark, send, fmtErr, recordCrash,
  storeGet, getJobs, getTray, getQuitting, getUiLang, warmUpNow, onHomeInteractive,
}: WindowShellDeps) {
  let win: WinLike | null = null;
  let mainPageReady = false;
  /* ---------------- 启动进度窗 ---------------- */
  // 两条启动路径的耗时结构完全不同，所以启动窗只对慢的那条启用：
  //
  // 【便携版单 exe】双击 → NSIS 解压整个 Electron（实测 6~16s）→ 启动应用（~0.85s）→ 主窗
  //   解压阶段由打包时的 NSIS splashImage（assets/splash.bmp）显示；
  //   但它只覆盖到解压完成，portable.nsi 在 ExecWait 前就 BgImage::Destroy 了，
  //   之后到主窗出现还有 ~0.85s 什么都没画。本启动窗接管这一段，让全程都有反馈。
  //
  // 【zip 免安装目录版】双击 → 启动应用（~0.64s）→ 主窗
  //   快到弹启动窗只会「闪一下」，反而更难看，所以不弹。
  //
  // 判别依据：PORTABLE_EXECUTABLE_FILE 由 portable.nsi 在 ExecWait 前注入环境变量，
  // 只有单文件便携版才有。zip 解压出来的 exe 没有这个变量。
  //
  // 环境变量：HEHE_SPLASH=1 强制显示（调试用）；HEHE_NOSPLASH=1 关闭；自检（SMOKE/SHOT）一律关闭。
  let splashWin: WinLike | null = null;
  let splashVisible = false; // 启动窗是否真的显示过（没显示过就不需要等淡出）
  let mainShown = false;
  let splashStage: SplashStage = { pct: 8, label: '正在启动…' }; // 记住最新阶段：启动窗还没加载完时消息会丢，就绪后补发

  function splashEnabled(): boolean {
    if (process.env.HEHE_NOSPLASH || process.env.HEHE_SMOKE || process.env.HEHE_SHOT) return false;
    if (process.env.HEHE_SPLASH) return true;  // 调试：强制显示
    return !!process.env.PORTABLE_EXECUTABLE_FILE; // 只有单文件便携版慢到值得弹
  }
  /* 自动化测试不把窗口弹到用户桌面：策略在 lib/window-show.js，run-tests 统一注入 HEHE_TEST_HIDDEN=1。 */

  function splashSend(ev: string, data?: unknown): void {
    if (ev === 'splash:step' && data) splashStage = data as SplashStage;
    if (!splashWin || splashWin.isDestroyed()) return;
    try { splashWin.webContents.send(ev, data); } catch (e) { /* 窗口可能已销毁 */ }
  }

  function destroySplash(): void {
    if (!splashWin || splashWin.isDestroyed()) { splashWin = null; return; }
    const s = splashWin;
    splashWin = null;
    try { s.destroy(); } catch (e) { /* 窗口可能已销毁 */ }
  }

  // 启动窗位置：屏幕正中偏上，避免正好压住主窗将来的位置
  function centerSplash(self: WinLike): void {
    try {
      const d = screen.getPrimaryDisplay();
      const wa = d.workArea;
      const [w, h] = self.getSize();
      self.setPosition(
        Math.round(wa.x + (wa.width - w) / 2),
        Math.round(wa.y + (wa.height - h) / 2 - Math.round(wa.height * 0.06))
      );
    } catch (e) { /* 定位失败不影响启动 */ }
  }

  function createSplash(): void {
    if (!splashEnabled()) return;
    try {
      const sw = new BrowserWindow({
        width: 396, height: 188,
        frame: false, transparent: true, resizable: false, movable: true,
        minimizable: false, maximizable: false, fullscreenable: false,
        skipTaskbar: true, alwaysOnTop: true, hasShadow: false,
        show: false, backgroundColor: '#00000000',
        webPreferences: {
          preload: path.join(appDir, 'preload.bundle.js'),
          contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false,
          additionalArguments: ['--hehe-packaged=' + (app.isPackaged ? '1' : '0')]
        }
      });
      splashWin = sw;
      hardenWindow(sw);
      const self = sw;
      // 便携版：NSIS 在 ExecWait 前已经 BgImage::Destroy 拆掉了自己的解压画面，
      // 之后到主窗出现这一段是「什么都没画」的空档，所以启动窗要立刻显示，越早越好。
      // （zip 版不会走到这里，splashEnabled 已按 PORTABLE_EXECUTABLE_FILE 过滤）
      self.setAlwaysOnTop(true, 'screen-saver');
      centerSplash(self);
      self.on('closed', () => { if (splashWin === self) splashWin = null; });
      // 一有内容就显示（用 ready-to-show 而不是固定延时：延时短了会闪空白窗口，长了又拉大空档）
      self.once('ready-to-show', () => {
        if (mainShown || self.isDestroyed()) return;
        splashVisible = true;
        try { self.showInactive(); } catch (e) { try { self.show(); } catch (e2) { /* 窗口可能已销毁 */ } }
        splashSend('splash:step', splashStage); // 补发启动窗加载期间错过的阶段
      });
      const uiLang = getUiLang();
      self.loadFile('splash.html', {
        query: {
          accent: (storeGet('settings.accent', 'polar') || 'polar') as string,
          theme: nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
          lang: uiLang,
          v: app.getVersion()
        }
      });
      // 兜底：启动窗自身出问题也不允许拖住主界面。
      // 但只能在真实进度还没超过它时才发，否则会把已经跑到的 70% 阶段
      // 反向改写回 55% —— 渲染端 pct 有 Math.max 保护，label 却是无条件覆盖的。
      setTimeout(() => {
        if (mainShown || splashStage.pct >= 55) return;
        splashSend('splash:step', { pct: 55, label: '加载界面…' });
      }, 300);
      // 兜底：万一主窗 ready-to-show 一直不触发（渲染层崩溃等），启动窗也不能永远盖在最前面
      setTimeout(() => {
        if (mainShown) return;
        mainShown = true;
        try { if (win && !win.isDestroyed()) win.show(); } catch (e) { /* 窗口可能已销毁 */ }
        destroySplash();
      }, 30000);
    } catch (e) {
      console.error('splash failed', (e as { message?: unknown }).message);
      splashWin = null;
    }
  }

  // 主窗显示：先让主窗在启动窗**下面**画好，再让启动窗淡出。
  const showWindowAfterSplash = WindowShow.createShowWindowAfterSplash({
    isMainShown: () => mainShown,
    setMainShown: (v) => { mainShown = v; },
    getWin: () => win,
    isSplashVisible: () => splashVisible,
    getSplashWin: () => splashWin,
    destroySplash,
    splashSend,
    bootMark,
  });

  function hardenWindow(w: WinLike | null): WinLike | null {
    if (!w || w.isDestroyed()) return w;
    try {
      w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      // Only main-process loadFile/loadURL may replace a document. Local file://
      // links are untrusted too; a new document would inherit this window's preload.
      w.webContents.on('will-navigate', (ev: PreventableEvent) => ev.preventDefault());
      w.webContents.on('will-frame-navigate', (ev: PreventableEvent) => ev.preventDefault());
      const ses = w.webContents.session;
      /* session 是共享的：用标记位避免每个窗口重复装 handler。 */
      if (!ses.__hehePermBound) {
        ses.__hehePermBound = true;
        windowSecurity.bindSessionPermissions(ses, appDir);
      }
    } catch (e) {
      console.warn('[security] 窗口加固失败：', fmtErr(e));
    }
    return w;
  }

  const CRASH_LOOP_WINDOW_MS = 2 * 60 * 1000;
  const CRASH_LOOP_MAX = 3;
  let autoReloadTimes: number[] = [];
  let crashLoopReported = false;

  function createWindow(): void {
    bootMark('create-window-start');
    mainShown = false; // 窗口可能被销毁后重建（从托盘重新打开），需要重新走一次显示流程
    autoReloadTimes = [];
    crashLoopReported = false;
    const packagedArg = '--hehe-packaged=' + (app.isPackaged ? '1' : '0');
    /* 【R341 主窗即时显示】普通启动不弹启动窗时，先以 backgroundColor 显示空窗，
     * 紧接着静态壳 #boot-shell 与内联关键样式负责首帧，比等 ready-to-show 后再 show
     * 少一段「进程已起但桌面无反馈」的空档。测试隐藏与便携版启动窗仍走原显示时序，
     * 避免自动化测试弹窗、也避免启动窗下面提前露出一块主窗。 */
    const immediateShow = WindowShow.shouldShowImmediately({
      hideTest: WindowShow.shouldHideTestWindows(),
      splash: splashEnabled(),
    });
    const created = new BrowserWindow({
      width: 1000, height: 660, minWidth: 860, minHeight: 580,
      frame: false, show: immediateShow,
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#202020' : '#F2F3F5',
      icon: path.join(appDir, 'assets', 'icon.png'),
      title: '核核工具箱',
      webPreferences: {
        preload: path.join(appDir, 'preload.bundle.js'),
        contextIsolation: true, nodeIntegration: false, sandbox: true,
        additionalArguments: [packagedArg, '--hehe-main-window=1'],
        spellcheck: false,
        /* 隐藏窗口（冒烟/基准）会被后台定时器节流，逐页 tick 累积到超时；SMOKE 时关闭节流。 */
        backgroundThrottling: !(process.env.HEHE_SMOKE || process.env.HEHE_BENCH)
      }
    });
    win = created;
    const self = created;
    if (immediateShow) {
      /* 窗口已随构造显示：这里就把主窗标记为已显示并记 window-shown，
       * ready-to-show 回调只补记首帧就绪，不再重复 show 或走启动窗淡出。 */
      mainShown = true;
      bootMark('window-shown');
    }
    /* 【closed 里不能再访问 webContents】窗口触发 closed 时 webContents 已经销毁，
     * 读取 win.webContents.id 会抛错并被 catch 吞掉，结果 cancelOwnedBy 永远拿不到 id，
     * 主窗口上启动的任务无法在关窗时取消；同时 win 可能已被重建替换，必须只清自己。
     * 在创建时把 id 与窗口引用固定下来。 */
    const ownerId = self.webContents.id;
    mainPageReady = false;
    hardenWindow(self);
    Menu.setApplicationMenu(null);
    bootMark('window-created');
    self.loadFile('index.bundled.html');
    self.webContents.on('console-message', (...args: unknown[]) => {
      let level: unknown, message: unknown, source: unknown, line: unknown;
      if (typeof args[1] === 'number') { level = args[1]; message = args[2]; line = args[3]; source = args[4]; }
      else {
        const ev = args[0] as { level: unknown; message: unknown; sourceId: unknown; lineNumber: unknown };
        level = ev.level; message = ev.message; source = ev.sourceId; line = ev.lineNumber;
      }
      console.log(`[renderer:${String(level)}]`, message, `(${String(source)}:${String(line)})`);
      if (typeof message === 'string' && message.startsWith('[boot] ')) {
        const bootName = message.slice(7);
        if (bootName === 'core-eval-end' || bootName === 'dom-content-loaded' || bootName === 'shell-built' || bootName === 'snapshot-resolved' || bootName === 'home-rendered' || bootName === 'home-interactive') {
          bootMark(bootName);
          if (bootName === 'home-interactive') {
            try { startupProfiler.monitorAfterInteractive(); } catch (e) { /* 监测失败不影响界面 */ }
            try { if (typeof onHomeInteractive === 'function') onHomeInteractive(); } catch (e) { /* 回调失败不影响界面 */ }
          }
        }
      }
    });
    self.webContents.on('did-start-loading', () => { mainPageReady = false; });
    self.webContents.on('render-process-gone', (e: unknown, details?: GoneDetails) => {
      mainPageReady = false;
      const reason = details && details.reason;
      const exitCode = details && details.exitCode;
      recordCrash('render-process-gone', {
        detail: crashLog.describeGone(reason, exitCode),
        err: null
      });
      // 用户主动退出（isQuitting）时不重载，否则会拖住退出流程
      if (getQuitting()) return;
      // 'killed' 常常是用户在任务管理器里主动结束子进程，也不该自动复活
      if (reason === 'killed' || reason === 'clean-exit') return;
      const now = Date.now();
      autoReloadTimes = autoReloadTimes.filter((t) => now - t < CRASH_LOOP_WINDOW_MS);
      autoReloadTimes.push(now);
      if (autoReloadTimes.length > CRASH_LOOP_MAX) {
        /* 只记一次「触发保护」，不要每轮都写：日志本身也被刷屏就没法看了。 */
        if (!crashLoopReported) {
          crashLoopReported = true;
          recordCrash('renderer-crash-loop', {
            detail: '持续崩溃，已停止自动重载：' + autoReloadTimes.length + ' 次 / '
              + Math.round(CRASH_LOOP_WINDOW_MS / 60000) + ' 分钟'
          });
        }
        try { if (!self.isDestroyed()) self.destroy(); } catch (err) { /* 窗口可能已销毁 */ }
        return;
      }
      try {
        setTimeout(() => {
          try {
            if (win === self && !self.isDestroyed()) self.webContents.reload();
          } catch (err) { /* 窗口可能已销毁 */ }
        }, 1200);
      } catch (err) { /* 定时器失败不影响崩溃记录 */ }
    });
    self.once('ready-to-show', () => {
      if (win !== self || self.isDestroyed()) return;
      bootMark('ready-to-show'); showWindowAfterSplash();
    });
    self.webContents.once('dom-ready', () => {
      bootMark('dom-ready');
      splashSend('splash:step', { pct: 72, label: '准备界面…' });
    });
    self.webContents.once('did-finish-load', () => {
      mainPageReady = true;
      bootMark('renderer-loaded');
      warmUpNow();
    });
    /* once 只用于首次启动标记；重载/崩溃恢复后也要重新标记页面就绪。 */
    self.webContents.on('did-finish-load', () => { mainPageReady = true; });
    self.on('maximize', () => send('win:maximized', true));
    self.on('unmaximize', () => send('win:maximized', false));
    self.on('close', (e: PreventableEvent) => {
      if (win === self && !getQuitting() && storeGet('settings.closeToTray', true) && getTray()) {
        e.preventDefault(); self.hide();
      }
    });
    self.on('closed', () => {
      try { getJobs().cancelOwnedBy(ownerId); } catch (err) { /* 已销毁 */ }
      mainPageReady = false;
      if (win === self) win = null;
    });
  }

  const showMainWindow = (): Promise<boolean> => {
    const hadWin = !!(win && !win.isDestroyed());
    /* 已有但正在启动/重载的窗口也要等页面就绪；旧实现只在重建时等，
     * 启动期/崩溃恢复期的托盘事件仍可能早于 preload 监听器。 */
    try { WindowShow.showMainWindow(hadWin ? win : null, createWindow); }
    catch (e) { return Promise.resolve(false); }
    const w = win;
    if (!w || w.isDestroyed() || !w.webContents || w.webContents.isDestroyed()) return Promise.resolve(false);
    if (hadWin && mainPageReady) return Promise.resolve(true);
    /* 新窗、启动中、重载/崩溃恢复中的窗口：调用方（托盘 OCR/快捷工具）
     * 若立刻 send，事件会在 preload 注册监听器之前丢失，OCR 临时文件也会变孤儿。 */
    return WindowShow.waitForPageReady(w, () => mainPageReady, 8000);
  };

  return {
    createSplash, destroySplash, splashSend, splashEnabled,
    showWindowAfterSplash, hardenWindow, createWindow, showMainWindow,
    getWin: () => win,
  };
};