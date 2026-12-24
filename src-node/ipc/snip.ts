/* 截图域：区域截图 + 标注（全屏覆盖窗 snip.html）。
 *
 * 【为什么用独立的全屏覆盖窗】用户要框选屏幕上的任意区域，**包括本应用
 * 自己的窗口**。在主窗口里做覆盖层做不到 —— 截出来的图会缺少被覆盖的那块。
 * 所以开一个透明的全屏 BrowserWindow 跑 snip.html，用户在它上面拖框，
 * 选完把矩形坐标交给主进程去截屏。
 *
 * 【域边界是怎么定的】用 espree 解析 main.js 的 AST，按「CH.SNIP.* 的
 * handle + 只被本域引用的函数」确定语句集合，再取字符区间。
 * 之前四次靠块注释/特征词猜边界都失败了 —— 因为已拆域的注册调用交错
 * 夹在未拆域之间，"下一个块注释"不等于"本域的结束"。
 *
 * 【snipWinRef.get() 为什么由 main.js 持有】三处要读它：
 *   · 辅助窗口广播 —— 换主色/语言时通知覆盖窗
 *   · 退出清理 —— 不关会残留在屏幕上（用户以为程序卡住了）
 *   · 贴图功能 —— 判断当前是否处在截图流程中
 * 本模块通过 snipWinRef 读写同一份；直接传值只是快照。
 */

import path = require('path');
import fs = require('fs');
import fsp = require('fs/promises');

interface ChannelsLike {
  SNIP: { START: string; FINISH: string; PIN_CLIPBOARD: string };
}
const CH = require('../lib/channels').CHANNELS as ChannelsLike;
const { app, BrowserWindow, desktopCapturer, screen, clipboard, nativeImage, dialog } = require('electron') as {
  app: { getPath(name: string): string; isPackaged?: boolean };
  BrowserWindow: new (opts: Record<string, unknown>) => SnipWindowLike;
  desktopCapturer: { getSources(opts: { types: string[]; thumbnailSize: { width: number; height: number } }): Promise<CaptureSource[]> };
  screen: {
    getPrimaryDisplay(): DisplayLike;
    getCursorScreenPoint(): { x: number; y: number };
    getDisplayNearestPoint(p: { x: number; y: number }): DisplayLike;
  };
  clipboard: { writeImage(img: NativeImageLike): void; readImage(): NativeImageLike };
  nativeImage: { createFromDataURL(url: string): NativeImageLike };
  dialog: { showSaveDialog(win: unknown, opts: Record<string, unknown>): Promise<{ canceled: boolean; filePath?: string }> };
};
const tempNames = require('../lib/temp-names') as { snipTmp(opts: { tempDir: string }): string };

interface Rect { x: number; y: number; width: number; height: number }
interface DisplayLike { id: number; scaleFactor: number; bounds: Rect; size: { width: number; height: number } }
interface NativeImageLike { isEmpty(): boolean; toPNG(): Buffer }
interface CaptureSource { display_id?: string; thumbnail?: NativeImageLike }
interface SnipWindowLike {
  isDestroyed(): boolean;
  close(): void;
  destroy(): void;
  on(event: string, cb: () => void): unknown;
  loadFile(file: string, opts?: { query?: Record<string, string> }): Promise<void>;
  show(): void;
  setAlwaysOnTop(flag: boolean, level?: string): void;
  setContentBounds?(rect: Rect): void;
  setBounds(rect: Rect): void;
}
interface SnipCtx {
  handle: <A extends unknown[]>(channel: string, fn: (e: unknown, ...args: A) => unknown) => void;
  send: (event: string, data?: unknown) => void;
  createPinWindow: (file: string) => Promise<Record<string, unknown>>;
  hardenWindow: <T>(win: T) => T;
  snipWinRef: { get(): SnipWindowLike | null; set(v: SnipWindowLike | null): void };
  winRef: { get(): unknown };
  snipSrcFileRef: { get(): string | null; set(v: string | null): void };
  currentAccent: () => string;
  uiLang: () => string;
}
interface SnipFinishPayload { action?: unknown; dataUrl?: unknown; rect?: unknown }

export = function register(ctx: SnipCtx) {
  const {
    handle, send, createPinWindow, hardenWindow,
    winRef,
    snipWinRef, snipSrcFileRef, currentAccent, uiLang,
  } = ctx;

  /* ================= IPC: 区域截图 + 标注（snip.html 全屏覆盖窗） ================= */

  /* 当前截图窗用的临时 PNG（全屏原图，4K 屏约 5~15MB）。 */
  const snipTmp = (): string => tempNames.snipTmp({ tempDir: app.getPath('temp') });
  async function dropSnipSrc(): Promise<void> {
    const f = snipSrcFileRef.get();
    snipSrcFileRef.set(null);
    if (!f) return;
    try { await fsp.rm(f, { force: true }); } catch (e) { /* 被占用就留给启动清扫 */ }
  }
  async function captureDisplay(display: DisplayLike): Promise<NativeImageLike> {
    const size = { width: Math.round(display.size.width * display.scaleFactor), height: Math.round(display.size.height * display.scaleFactor) };
    let lastErr: unknown = null;
    for (let i = 0; i < 2; i++) {
      try {
        // getSources 在连续调用时可能偶发挂起，加超时保护
        const sources = await Promise.race<CaptureSource[]>([
          desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size }),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error('屏幕捕获超时')), 8000)),
        ]);
        /* 【找不到匹配 display_id 时不能默认拿 sources[0]】 */
        const matched = sources.find(s => s.display_id === String(display.id));
        let src = matched;
        if (!src) {
          /* 拿不到 id 时只有两种情况可以兜底：整机只有一块屏，或者截的
           * 就是主屏（desktopCapturer 的第一个源通常就是主屏）。副屏上
           * 再兜底就一定会拿错画面。 */
          const primary = screen.getPrimaryDisplay();
          if (sources.length === 1 || String(primary.id) === String(display.id)) src = sources[0];
        }
        if (src) {
          /* 取到 source 不等于取到画面：录屏权限被系统拒绝、HDR/远程桌面
           * 某些驱动下 thumbnail 会是空的。 */
          if (!src.thumbnail || src.thumbnail.isEmpty()) {
            lastErr = new Error('屏幕捕获返回空画面（可能被系统录屏权限拦截）');
            continue;
          }
          return src.thumbnail;
        }
        lastErr = new Error('无法定位当前显示器的画面（多屏时 display_id 不匹配），请把鼠标移到主屏后重试');
      } catch (err) { lastErr = err; }
    }
    throw lastErr || new Error('屏幕捕获失败');
  }
  async function snipStartOnce(mode: unknown): Promise<{ ok: boolean }> {
    const oldWin = snipWinRef.get();
    if (oldWin && !oldWin.isDestroyed()) { oldWin.close(); snipWinRef.set(null); }
    await dropSnipSrc();   // 上一张没清掉的，先收口
    const pt = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(pt);
    const img = await captureDisplay(display);
    const file = snipTmp();
    await fsp.writeFile(file, img.toPNG());
    snipSrcFileRef.set(file);
    /* 【窗口必须精确覆盖屏幕，且不要再 setFullScreen】 */
    const bounds = {
      x: Math.round(display.bounds.x), y: Math.round(display.bounds.y),
      width: Math.round(display.bounds.width), height: Math.round(display.bounds.height),
    };
    let win: SnipWindowLike | null = null;
    try {
    win = new BrowserWindow({
      x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height,
      frame: false, transparent: true, alwaysOnTop: true, resizable: false, skipTaskbar: true, hasShadow: false,
      useContentSize: true, show: false,
      webPreferences: { preload: path.join(__dirname, '..', 'preload.bundle.js'), contextIsolation: true, sandbox: true,
        additionalArguments: ['--hehe-packaged=' + (app.isPackaged ? '1' : '0')] },
    });
    snipWinRef.set(win);
    hardenWindow(win);
    win.setAlwaysOnTop(true, 'screen-saver');
    /* 用 setContentBounds 而不是 setBounds：用户看的是内容区 */
    try {
      if (typeof win.setContentBounds === 'function') win.setContentBounds(bounds);
      else win.setBounds(bounds);
    } catch (e) { /* 某些平台在 ready 前不可设，忽略 */ }
    /* 关窗即清临时图。走到这里说明截图源图已经没用了
     * （pin/save/ocr 分支会各自另存一份新文件，不复用这张）。 */
    win.on('closed', () => {
      /* 旧覆盖窗的 closed 可能晚于下一张截图的建窗：只有当前登记的
       * 仍是这扇窗/这张图时才清，否则会把新截图或新窗口一起收掉。 */
      if (snipWinRef.get() === win) snipWinRef.set(null);
      if (snipSrcFileRef.get() === file) dropSnipSrc();
    });
    await win.loadFile('snip.html', { query: {
      src: file, mode: mode === 'region' ? 'region' : 'annotate',
      dx: String(display.bounds.x), dy: String(display.bounds.y),
      scale: String(display.scaleFactor), w: String(display.bounds.width), h: String(display.bounds.height),
      accent: currentAccent(), lang: uiLang(),
    } });
    win.show();
    return { ok: true };
    } catch (e) {
      /* 建窗/加载覆盖页失败时，刚写的全屏临时图不能留在 %TEMP%；
       * 窗口若已建出来也要销毁，否则会留下一个看不见的全屏窗口。 */
      try { if (win && !win.isDestroyed()) win.destroy(); } catch (e2) { /* 已销毁 */ }
      if (snipWinRef.get() === win) snipWinRef.set(null);
      if (snipSrcFileRef.get() === file) await dropSnipSrc();
      throw e;
    }
  }
  /* 快捷键按住不放 / 按钮连点会在第一次截屏尚未完成时再进来一次：
   * 用同一个 Promise 闸住，重复调用直接返回 busy。 */
  let snipPending: Promise<{ ok: boolean; busy?: boolean }> | null = null;
  function snipStart(mode: unknown): Promise<{ ok: boolean; busy?: boolean }> {
    if (snipPending) return Promise.resolve({ ok: false, busy: true });
    snipPending = snipStartOnce(mode).finally(() => { snipPending = null; });
    return snipPending;
  }
  handle(CH.SNIP.START, (e, mode: unknown) => snipStart(mode));

  function normalizeSnipDataUrl(dataUrl: unknown): unknown {
    /* 其他图片格式先解码并统一转 PNG，失败则保持原样交给严格 PNG 校验拒绝。 */
    if (typeof dataUrl !== 'string' || !/^data:image\/(?:jpe?g|gif|webp|bmp);base64,/i.test(dataUrl.trim())) return dataUrl;
    const im = nativeImage.createFromDataURL(dataUrl);
    if (im && !im.isEmpty()) return 'data:image/png;base64,' + im.toPNG().toString('base64');
    return dataUrl;
  }

  function decodeSnipPng(dataUrl: unknown): Buffer {
    const normalized = normalizeSnipDataUrl(dataUrl);
    const m = typeof normalized === 'string'
      ? /^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/i.exec(normalized.trim())
      : null;
    if (!m) throw new Error('截图数据格式不合法（仅支持 PNG data URL）');
    const buf = Buffer.from(m[1].replace(/\s+/g, ''), 'base64');
    if (buf.length < 8 || buf.length > 32 * 1024 * 1024 ||
        !buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
      throw new Error('截图数据为空、超过 32MB 或不是有效 PNG');
    }
    return buf;
  }

  function copySnipToClipboard(dataUrl: unknown): { ok: boolean } {
    /* 与 CLIP.WRITE_IMAGE 同一条边界：坏 dataUrl 解析成空图时必须拒绝。 */
    const img = nativeImage.createFromDataURL(String(dataUrl));
    if (img.isEmpty()) throw new Error('截图数据无效，未能复制到剪贴板');
    clipboard.writeImage(img);
    return { ok: true };
  }

  async function pinSnipFile(file: string): Promise<{ ok: boolean; path: string }> {
    await new Promise(r => setTimeout(r, 120));
    try {
      await createPinWindow(file);
    } catch (e) {
      /* 建贴图窗失败时这张标注图没人引用，不能留在 %TEMP%。 */
      try { await fsp.rm(file, { force: true }); } catch (e2) { /* 清理失败忽略 */ }
      throw e;
    }
    return { ok: true, path: file };
  }

  async function saveSnipFile(file: string): Promise<{ ok: boolean; path?: string }> {
    const p = await dialog.showSaveDialog(winRef.get() || null, { defaultPath: '截图-' + Date.now() + '.png', filters: [{ name: 'PNG', extensions: ['png'] }] });
    try {
      if (!p.canceled && p.filePath) {
        await fsp.copyFile(file, p.filePath);
        return { ok: true, path: p.filePath };
      }
      return { ok: false };
    } finally {
      /* 「另存为」的临时文件在保存/取消后都必须清掉。 */
      try { fs.rmSync(file, { force: true }); } catch (e) { /* 清理失败忽略 */ }
    }
  }

  handle(CH.SNIP.FINISH, async (e, payload: SnipFinishPayload) => {
    const { action, dataUrl, rect } = payload;
    const winToClose = snipWinRef.get();
    snipWinRef.set(null);
    try { if (winToClose && !winToClose.isDestroyed()) winToClose.close(); } catch (err) { /* 已销毁 */ }
    /* 取消也必须回一条 snip:region（null），否则区域选择调用方会干等到超时。 */
    if (action === 'cancel' || action === 'region') {
      if (action === 'region' && rect) send('snip:region', rect);
      else send('snip:region', null);
      return { ok: true };
    }
    if (!dataUrl) return { ok: false };
    if (action === 'copy') return copySnipToClipboard(dataUrl);
    const file = snipTmp();
    const buf = decodeSnipPng(dataUrl);
    /* 异步写盘，避免 4K 标注图同步阻塞主进程 IPC。 */
    await fsp.writeFile(file, buf);
    if (action === 'pin') return pinSnipFile(file);
    if (action === 'ocr') { send('snip:ocr', file); return { ok: true, path: file }; }
    if (action === 'save') return saveSnipFile(file);
    /* 走到这里说明 action 不认识：刚写的临时文件同样要清掉。 */
    try { fs.rmSync(file, { force: true }); } catch (e) { /* 清理失败忽略 */ }
    return { ok: false };
  });
  // 贴剪贴板图片（托盘/工具用）
  async function pinClipboardImage(): Promise<Record<string, unknown>> {
    const img = clipboard.readImage();
    if (img.isEmpty()) throw new Error('剪贴板中没有图片');
    const file = snipTmp();
    /* 异步写（同 SNIP.FINISH 的理由）；写失败或建窗失败都把临时图清掉，
     * 否则每次失败都在 %TEMP% 留一张全屏 PNG。 */
    try {
      await fsp.writeFile(file, img.toPNG());
      const r = await createPinWindow(file);
      return { ok: true, ...r };
    } catch (e) {
      try { await fsp.rm(file, { force: true }); } catch (err) { /* 清理失败忽略 */ }
      throw e;
    }
  }
  handle(CH.SNIP.PIN_CLIPBOARD, () => pinClipboardImage());

  /* 【反向导出】三处被别的域使用：
   *   snipStart        —— 快捷键与托盘的截图入口
   *   pinClipboardImage—— 贴图功能（把剪贴板图片钉在桌面）
   *   snipTmp          —— 启动清扫要清掉崩溃残留的临时 PNG */
  return { snipStart, pinClipboardImage, snipTmp };
};