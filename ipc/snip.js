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
        /* 【找不到匹配 display_id 时不能默认拿 sources[0]】
         * 某些驱动 / HDR / 远程桌面下所有 source 的 display_id 都是空串，
         * 原来的 `|| sources[0]` 会让副屏截图拿到**主屏**的画面：遮罩窗
         * 铺在副屏上，底图却是主屏，用户框选出来的内容是错的，而且界面
         * 一切正常、完全看不出问题。
         * 只有一块屏时 sources[0] 必然就是它，可以兜底；
         * 多屏且对不上号时宁可明确报错，让用户把鼠标移到主屏重试。 */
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
           * 某些驱动下 thumbnail 会是空的。原实现照样写出一张 0 字节 PNG，
           * 覆盖窗打开后只有遮罩、没有任何底图，用户以为截图坏了。 */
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
  async function snipStartOnce(mode) {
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
    let win = null;
    try {
    win = new BrowserWindow({
      x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height,
      frame: false, transparent: true, alwaysOnTop: true, resizable: false, skipTaskbar: true, hasShadow: false,
      useContentSize: true, show: false,
      webPreferences: { preload: path.join(__dirname, '..', 'preload.bundle.js'), contextIsolation: true, sandbox: true,
        additionalArguments: ['--hehe-packaged=' + (app.isPackaged ? '1' : '0')] }
    });
    snipWinRef.set(win);
    hardenWindow(win);
    win.setAlwaysOnTop(true, 'screen-saver');
    /* 用 setContentBounds 而不是 setBounds：用户看的是内容区，
     * 而 setBounds 管的是"含边框的外框"——frame:false 时两者理论上相等，
     * 但 DPI 取整会让它们各差 1px（见上）。直接约束内容区更贴近意图。 */
    try {
      if (typeof win.setContentBounds === 'function') win.setContentBounds(bounds);
      else win.setBounds(bounds);
    } catch (e) { /* 某些平台在 ready 前不可设，忽略 */ }
    /* 保留原来的语义说明：这里**刻意不调 setFullScreen**（见上方实测）。 */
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
      accent: currentAccent(), lang: uiLang()
    } });
    win.show();
    return { ok: true };
    } catch (e) {
      /* 建窗/加载覆盖页失败时，刚写的全屏临时图不能留在 %TEMP%；
       * 窗口若已建出来也要销毁，否则会留下一个看不见的全屏窗口。 */
      try { if (win && !win.isDestroyed()) win.destroy(); } catch (e2) {}
      if (snipWinRef.get() === win) snipWinRef.set(null);
      if (snipSrcFileRef.get() === file) await dropSnipSrc();
      throw e;
    }
  }
  /* 快捷键按住不放 / 按钮连点会在第一次截屏尚未完成时再进来一次：
   * 两次都看到「没有旧窗」，各自写一张临时图、各建一扇全屏窗，
   * 后一扇把前一扇顶掉，前一张临时图就没人回收了。
   * 用同一个 Promise 闸住，重复调用直接返回 busy。 */
  let snipPending = null;
  function snipStart(mode) {
    if (snipPending) return Promise.resolve({ ok: false, busy: true });
    snipPending = snipStartOnce(mode).finally(() => { snipPending = null; });
    return snipPending;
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
      /* 与 CLIP.WRITE_IMAGE 同一条边界：坏 dataUrl 解析成空图，
       * writeImage(空图) 会清掉用户原来的剪贴板却仍报 ok。 */
      const img = nativeImage.createFromDataURL(String(dataUrl));
      if (img.isEmpty()) throw new Error('截图数据无效，未能复制到剪贴板');
      clipboard.writeImage(img);
      return { ok: true };
    }
    const file = snipTmp();
    /* 其他图片格式（clip-actions 的贴图会直接把剪贴板里的 JPEG/GIF/WebP/BMP data URL 送进来）
     * 先用 nativeImage 解码并统一转成 PNG，再走下方同一道严格 PNG 校验；
     * 解码失败保持原样，由严格的 data URL 正则拒绝（不会写出坏文件）。 */
    let normalizedDataUrl = dataUrl;
    if (typeof dataUrl === 'string' && /^data:image\/(?:jpe?g|gif|webp|bmp);base64,/i.test(dataUrl.trim())) {
      const im = nativeImage.createFromDataURL(dataUrl);
      if (im && !im.isEmpty()) normalizedDataUrl = 'data:image/png;base64,' + im.toPNG().toString('base64');
    }
    const m = typeof normalizedDataUrl === 'string'
      ? /^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/i.exec(normalizedDataUrl.trim())
      : null;
    if (!m) throw new Error('截图数据格式不合法（仅支持 PNG data URL）');
    const buf = Buffer.from(m[1].replace(/\s+/g, ''), 'base64');
    if (buf.length < 8 || buf.length > 32 * 1024 * 1024 ||
        !buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
      throw new Error('截图数据为空、超过 32MB 或不是有效 PNG');
    }
    /* 用异步写：4K 标注后的 PNG 有十几 MB，writeFileSync 会在主进程上
     * 同步阻塞几十到上百毫秒 —— 那期间所有窗口的 IPC 都停住（进度条不动、
     * 取消按钮点不动）。上面 snipStart 存原图走的就是 fsp.writeFile，
     * 这里与它保持一致。 */
    await fsp.writeFile(file, buf);
    if (action === 'pin') {
      await new Promise(r => setTimeout(r, 120));
      try {
        await createPinWindow(file);
      } catch (e) {
        /* 建贴图窗失败时这张标注图没人引用，不能留在 %TEMP%。 */
        try { await fsp.rm(file, { force: true }); } catch (e2) {}
        throw e;
      }
      return { ok: true, path: file };
    }
    if (action === 'ocr') { send('snip:ocr', file); return { ok: true, path: file }; }
    if (action === 'save') {
      const p = await dialog.showSaveDialog(winRef.get() || null, { defaultPath: '截图-' + Date.now() + '.png', filters: [{ name: 'PNG', extensions: ['png'] }] });
      try {
        if (!p.canceled && p.filePath) {
          await fsp.copyFile(file, p.filePath);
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
    /* 异步写（同 SNIP.FINISH 的理由）；写失败或建窗失败都把临时图清掉，
     * 否则每次失败都在 %TEMP% 留一张全屏 PNG。 */
    try {
      await fsp.writeFile(file, img.toPNG());
      const r = await createPinWindow(file);
      return { ok: true, ...r };
    } catch (e) {
      try { await fsp.rm(file, { force: true }); } catch (err) {}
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
