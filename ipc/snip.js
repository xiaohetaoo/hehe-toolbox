'use strict';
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

const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');
const CH = require('../lib/channels').CHANNELS;
const { app, BrowserWindow, desktopCapturer, screen, clipboard, nativeImage, dialog } = require('electron');
const tempNames = require('../lib/temp-names');

/**
 * @param {{handle: Function, send: Function,
 *          createPinWindow: Function, hardenWindow: Function,
 *          snipWinRef: {get: () => any, set: (v: any) => void},
 *          winRef: {get: () => any},
 *          snipSrcFileRef: {get: () => any, set: (v: any) => void},
 *          currentAccent: () => string, uiLang: () => string}} ctx
 *
 * 【为什么这些要注入】
 * · handle          —— CAP_GATED_CHANNELS 门禁只在 main.js 包装层
 * · createPinWindow —— 贴图窗口的创建在别处（与本域的截图窗是两种窗）
 * · hardenWindow    —— 窗口安全加固的统一入口
 * · snipWinRef      —— 跨域共享状态，见头注释
 * · snipSrcFileRef  —— 当前截图的源文件路径（启动清扫要读它去删）
 * · currentAccent / uiLang —— 传给覆盖窗的初始主题与语言
 */
module.exports = function register(ctx) {
  const {
    handle, send, createPinWindow, hardenWindow,
    winRef,
    snipWinRef, snipSrcFileRef, currentAccent, uiLang,
  } = ctx;

  /* ================= IPC: 区域截图 + 标注（snip.html 全屏覆盖窗） ================= */

  /* 当前截图窗用的临时 PNG（全屏原图，4K 屏约 5~15MB）。
   * 【必须记下来并在窗口关闭时删掉】
   * 原实现只把路径塞进 URL query，之后再也不管：`snip:finish` 的 cancel 分支
   * 直接 return，`snipWinRef.get().on('closed')` 只把变量置空。于是按一次快捷键、
   * 随手按 Esc 取消，就在 %TEMP% 留下一张全屏 PNG；用户一天截几十次就是几百 MB。
   * 启动清扫虽然会按 24 小时清理，但前提是「下次启动」，且期间一直占着盘。
   * 这里在窗口关闭时统一收口 —— 无论用户是取消、完成、还是直接点窗口关闭。 */

  const snipTmp = () => tempNames.snipTmp({ tempDir: app.getPath('temp') });
  async function dropSnipSrc() {
    const f = snipSrcFileRef.get();
    snipSrcFileRef.set(null);
    if (!f) return;
    try { await fsp.rm(f, { force: true }); } catch (e) { /* 被占用就留给启动清扫 */ }
  }
  async function captureDisplay(display) {
    const size = { width: Math.round(display.size.width * display.scaleFactor), height: Math.round(display.size.height * display.scaleFactor) };
    let lastErr = null;
    for (let i = 0; i < 2; i++) {
      try {
        // getSources 在连续调用时可能偶发挂起，加超时保护
        const sources = await Promise.race([
          desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size }),
          new Promise((_, rej) => setTimeout(() => rej(new Error('屏幕捕获超时')), 8000))
        ]);
        const src = sources.find(s => s.display_id === String(display.id)) || sources[0];
        if (src) return src.thumbnail;
        lastErr = new Error('屏幕捕获失败');
      } catch (err) { lastErr = err; }
    }
    throw lastErr || new Error('屏幕捕获失败');
  }
  async function snipStart(mode) {
    if (snipWinRef.get() && !snipWinRef.get().isDestroyed()) { snipWinRef.get().close(); snipWinRef.set(null); }
    await dropSnipSrc();   // 上一张没清掉的，先收口
    const pt = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(pt);
    const img = await captureDisplay(display);
    const file = snipTmp();
    await fsp.writeFile(file, img.toPNG());
    snipSrcFileRef.set(file);
    /* 【窗口必须精确覆盖屏幕，且不要再 setFullScreen】
     * 实测（187.5% 缩放、逻辑 1366×854 的机器）：
     *   · 按 display.bounds 建窗 → getBounds() 返回 1369×818（不是 1366×854）
     *   · 再调 setFullScreen(true) → 变成 1367×855，而 isFullScreen() 仍返回 false
     * 也就是说 setFullScreen 在这个"已经精确定位到屏幕区域"的 frameless 窗口上
     * 既不生效、又把尺寸改坏。窗口比屏幕大一点点时，截图会露出黑边/错位，
     * 用户看到的就是"屏幕变形"。
     *
     * 【实测：DPI 取整会让窗口永远差 1px，这是系统级限制】
     * 在 187.5% 缩放的机器上（逻辑 1366×854），无论用不用 useContentSize、
     * 无论怎么 setBounds，getBounds() 都稳定返回 **1367×855**（多 1px），
     * getContentSize() 返回 1365×854（少 1px）：
     *   1366 × 1.875 = 2561.25 物理像素 → Windows 取整成 2561 或 2562，
     *   再除回 1.875 就不等于 1366。这个误差无法通过参数消除。
     *
     * 所以策略是"宁可多不能少"：
     *   · 多出的 1px 在屏幕外，被系统裁掉，用户看不到；
     *   · 少 1px 则会在边缘露出一条没被覆盖的旧画面（正是"变形"的观感）。
     * 配合 setContentBounds 让**内容区**尽量贴近屏幕（内容区才是用户看的东西）。 */
    const bounds = {
      x: Math.round(display.bounds.x), y: Math.round(display.bounds.y),
      width: Math.round(display.bounds.width), height: Math.round(display.bounds.height),
    };
    snipWinRef.set(new BrowserWindow({
      x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height,
      frame: false, transparent: true, alwaysOnTop: true, resizable: false, skipTaskbar: true, hasShadow: false,
      useContentSize: true, show: false,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: false,
        additionalArguments: ['--hehe-packaged=' + (app.isPackaged ? '1' : '0')] }
    }));
    hardenWindow(snipWinRef.get());
    snipWinRef.get().setAlwaysOnTop(true, 'screen-saver');
    /* 用 setContentBounds 而不是 setBounds：用户看的是内容区，
     * 而 setBounds 管的是"含边框的外框"——frame:false 时两者理论上相等，
     * 但 DPI 取整会让它们各差 1px（见上）。直接约束内容区更贴近意图。 */
    try {
      if (typeof snipWinRef.get().setContentBounds === 'function') snipWinRef.get().setContentBounds(bounds);
      else snipWinRef.get().setBounds(bounds);
    } catch (e) { /* 某些平台在 ready 前不可设，忽略 */ }
    /* 保留原来的语义说明：这里**刻意不调 setFullScreen**（见上方实测）。 */
    /* 关窗即清临时图。走到这里说明截图源图已经没用了
     * （pin/save/ocr 分支会各自另存一份新文件，不复用这张）。 */
    snipWinRef.get().on('closed', () => { snipWinRef.set(null); dropSnipSrc(); });
    await snipWinRef.get().loadFile('snip.html', { query: {
      src: file, mode: mode === 'region' ? 'region' : 'annotate',
      dx: String(display.bounds.x), dy: String(display.bounds.y),
      scale: String(display.scaleFactor), w: String(display.bounds.width), h: String(display.bounds.height),
      accent: currentAccent(), lang: uiLang()
    } });
    snipWinRef.get().show();
    return { ok: true };
  }
  handle(CH.SNIP.START, (e, mode) => snipStart(mode));
  handle(CH.SNIP.FINISH, async (e, { action, dataUrl, rect }) => {
    const winToClose = snipWinRef.get();
    snipWinRef.set(null);
    try { if (winToClose && !winToClose.isDestroyed()) winToClose.close(); } catch (err) {}
    /* 【取消也必须回一条 snip:region，否则调用方会干等到超时】
     * 渲染层（screen-rec 的 pickRegion）用 Promise 等两个出口之一：
     *   · 'snip:region' 事件
     *   · 120 秒定时器
     * 而 cancel 分支原来直接 return，一个事件都不发 ——
     * 用户按 Esc 取消后，状态行会停在「请在屏幕上框选录制区域…」整整两分钟，
     * 那期间订阅与定时器都不释放，切页也不会清（App.onCleanup 没登记它们）。
     * 现在：cancel 也发一条 snip:region 且载荷为 null，
     * 让调用方立刻按「未选择区域」收尾。 */
    if (action === 'cancel' || action === 'region') {
      /* rect 只有在真框选了区域时才存在；取消时传 null，语义是"用户放弃了" */
      if (action === 'region' && rect) send('snip:region', rect); // 区域录制等用途
      else send('snip:region', null);
      return { ok: true };
    }
    if (!dataUrl) return { ok: false };
    if (action === 'copy') {
      clipboard.writeImage(nativeImage.createFromDataURL(dataUrl));
      return { ok: true };
    }
    const file = snipTmp();
    fs.writeFileSync(file, Buffer.from(dataUrl.split(',')[1] || '', 'base64'));
    if (action === 'pin') {
      await new Promise(r => setTimeout(r, 120));
      await createPinWindow(file);
      return { ok: true, path: file };
    }
    if (action === 'ocr') { send('snip:ocr', file); return { ok: true, path: file }; }
    if (action === 'save') {
      const p = await dialog.showSaveDialog(winRef.get() || null, { defaultPath: '截图-' + Date.now() + '.png', filters: [{ name: 'PNG', extensions: ['png'] }] });
      try {
        if (!p.canceled && p.filePath) {
          fs.copyFileSync(file, p.filePath);
          return { ok: true, path: p.filePath };
        }
        return { ok: false };
      } finally {
        /* 【"另存为"这条路必须自己收尾】
         * 上面那张 file 是为「落盘」临时写的；用户点了保存/取消之后它就没用了。
         * 原实现不删，于是每执行一次「保存截图」都在 %TEMP% 留一张：
         * 保存成功留一张（和用户要的那份重复）、取消也留一张（纯垃圾）。 */
        try { fs.rmSync(file, { force: true }); } catch (e) {}
      }
    }
    /* 走到这里说明 action 不认识：刚写的临时文件同样要清掉 */
    try { fs.rmSync(file, { force: true }); } catch (e) {}
    return { ok: false };
  });
  // 贴剪贴板图片（托盘/工具用）
  async function pinClipboardImage() {
    const img = clipboard.readImage();
    if (img.isEmpty()) throw new Error('剪贴板中没有图片');
    const file = snipTmp();
    fs.writeFileSync(file, img.toPNG());
    const r = await createPinWindow(file);
    return { ok: true, ...r };
  }
  handle(CH.SNIP.PIN_CLIPBOARD, () => pinClipboardImage());

  /* 【反向导出】三处被别的域使用：
   *   snipStart        —— 快捷键与托盘的截图入口
   *   pinClipboardImage—— 贴图功能（把剪贴板图片钉在桌面）
   *   snipTmp          —— 启动清扫要清掉崩溃残留的临时 PNG */
  return { snipStart, pinClipboardImage, snipTmp };
};
