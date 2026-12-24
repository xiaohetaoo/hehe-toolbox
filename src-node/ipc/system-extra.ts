/* 系统杂项域：笔记导出 PDF / 剪贴板图片落盘 / Win11 经典右键菜单。
 *
 * 这些通道互不依赖，但都只用到少量主进程能力；统一由调用方注入，
 * 模块不 require main.js。高危门禁仍在 main.js 的 handle 包装层。
 */
import path = require('path');

interface ChannelsLike {
  NOTES: { PDF: string };
  CLIP: { SAVE_IMAGE: string; READ_THUMB: string; REMOVE_IMAGES: string };
  CTXMENU: { CLASSIC: string; CLASSIC_STATUS: string };
}
const CH = require('../lib/channels').CHANNELS as ChannelsLike;
interface ClipThumbsLike {
  ensureThumb(opts: { nativeImage: unknown; fsp: unknown; clipImgDir: string; file: string }): Promise<string>;
  mimeOfExt(p: string): string;
  removeThumb(fsp: unknown, clipImgDir: string, file: string): Promise<unknown>;
}
const ClipThumbs = require('../lib/clip-thumbs') as ClipThumbsLike;
interface PathGuardLike {
  checkOverwritable(p: string): { code: string; reason: string } | null;
  err(code: string, reason: string, advice?: string): Error;
}

interface AppLike { getPath(name: string): string }
interface WebContentsLike {
  executeJavaScript(code: string): Promise<unknown>;
  printToPDF(opts: Record<string, unknown>): Promise<Buffer>;
}
interface BrowserWindowLike {
  webContents: WebContentsLike;
  loadURL(url: string): Promise<void>;
  destroy(): void;
}
type BrowserWindowCtor = new (opts: Record<string, unknown>) => BrowserWindowLike;
interface DialogResult { canceled: boolean; filePath?: string }
interface DialogLike { showSaveDialog(win: unknown, opts: Record<string, unknown>): Promise<DialogResult> }
interface FsLike { existsSync(p: string): boolean }
interface FspLike {
  mkdir(p: string, opts: { recursive: boolean }): Promise<unknown>;
  writeFile(p: string, data: Buffer): Promise<unknown>;
  readFile(p: string): Promise<Buffer>;
  unlink(p: string): Promise<unknown>;
}
interface RunCmdResult { code: number; stdout: string; stderr: string }
interface RunCmdOpts { timeout?: number; encoding?: string; allowNonZero?: boolean }
interface SystemExtraDeps {
  handle: <A extends unknown[]>(channel: string, fn: (e: unknown, ...args: A) => unknown) => void;
  app: AppLike;
  BrowserWindow: BrowserWindowCtor;
  dialog: DialogLike;
  hardenWindow: <T>(win: T) => T;
  senderWindow: () => unknown;
  pathGuard: PathGuardLike;
  fs: FsLike;
  fsp: FspLike;
  path: typeof path;
  writeFileAtomic: (file: string, data: Buffer | string) => Promise<unknown>;
  runCmd: (cmd: string, args: string[], opts?: RunCmdOpts) => Promise<RunCmdResult>;
  spawnDetached: (cmd: string, args: string[], opts?: Record<string, unknown>) => unknown;
  nativeImage: unknown;
}
interface PdfPayload { title?: unknown; html?: unknown; outPath?: unknown }
interface ErrWithCode { code?: unknown }

function errorCode(err: unknown): unknown {
  return err && typeof err === 'object' && 'code' in err ? (err as ErrWithCode).code : undefined;
}

function sanitizeNoteHtml(html: unknown): string {
  let s = String(html == null ? '' : html);
  /* 剥 script/style/iframe/object 整块（style 里可能有 expression() 之类的老 IE 手法，
   * 现代 Chromium 不认，但剥掉更省心；保留 style 的属性写法不影响排版）。
   * 同时剥掉未闭合的开头标签，避免半截标签把后面的正文吞进脚本/样式上下文。 */
  s = s.replace(/<(script|style|iframe|object)\b[\s\S]*?<\/\1\s*>/gi, '');
  s = s.replace(/<(?:script|style|iframe|object|embed)\b[^>]*\/?>/gi, '');
  /* 只在真正的标签内部处理属性：跳过带引号的属性值，避免把
   * title="a > b" 或 URL 里的 /online=1 当作属性截断。 */
  s = s.replace(/<(?:[^>"']|"[^"]*"|'[^']*')*>/g, function (tag) {
    let out = tag;
    /* 事件属性：onclick / onerror / onload …（引号可以是单/双/无）。
     * 分隔符除空格外还包含 `/`：`<svg/onload=...>` 这种写法同样要剥掉。
     * 前面的引号分支用于整段跳过普通带引号的值，不让其中的文本被误删。 */
    out = out.replace(/"[^"]*"|'[^']*'|((?:\s|\/)on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))/gi,
      (m, hit) => (hit ? '' : m));
    /* javascript: / vbscript: / data:text/html 协议。
     * 回调从命中片段里切属性值；先按 HTML 实体还原并去掉控制/空白字符，
     * 防止 `java&#x73;cript:`、`java\tscript:` 这类绕过。
     * 同样先用引号分支跳过其他带引号文本。 */
    out = out.replace(/"[^"]*"|'[^']*'|(\b(?:href|src|action)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))/gi, function (whole, hit) {
      if (!hit) return whole;
      const eq = hit.indexOf('=');
      const raw = eq >= 0 ? hit.slice(eq + 1) : '';
      let v = raw.replace(/^["']|["']$/g, '');
      v = v
        .replace(/&#x([0-9a-f]+);?/gi, (m: string, h: string) => {
          const cp = parseInt(h, 16);
          return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
        })
        .replace(/&#(\d+);?/g, (m: string, d: string) => {
          const cp = parseInt(d, 10);
          return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
        })
        .replace(/&colon;/gi, ':')
        .replace(/&(?:tab|newline);/gi, '');
      v = v.replace(/[\u0000-\u0020\u007f]+/g, '').toLowerCase();
      if (/^(?:javascript|vbscript):/.test(v) || /^data:text\/html/.test(v)) {
        return hit.slice(0, eq + 1) + '"#"';
      }
      return hit;
    });
    return out;
  });
  return s;
}

export = function register(deps: SystemExtraDeps) {
  const {
    handle, app, BrowserWindow, dialog, hardenWindow, senderWindow,
    pathGuard, fs, fsp, path, writeFileAtomic, runCmd, spawnDetached, nativeImage,
  } = deps;



handle(CH.NOTES.PDF, async (e, payload: PdfPayload) => {
  const { title, html, outPath } = payload;
  let outFile: unknown = outPath || '';
  let fromDialog = false;
  if (!outFile) {
    /* 【必须归属发起调用的那个窗口】与 DIALOG.OPEN/SAVE 同一类问题（那段已修）：
     * 独立工具窗口里导出笔记时，对话框若挂在主窗上，既不居中于发起它的窗口、
     * 也不是它的模态子窗口，用户还能继续点独立窗、连点出好几个对话框。 */
    const out = await dialog.showSaveDialog(senderWindow(), { defaultPath: (title || '笔记') + '.pdf', filters: [{ name: 'PDF', extensions: ['pdf'] }] });
    if (out.canceled || !out.filePath) return null;
    outFile = out.filePath;
    fromDialog = true;
  }
  /* 正常路径由保存对话框负责覆盖确认；但 IPC 通道本身可被直接调用，
   * 不能让 notes:pdf 变成一个「把任意目标文件改写成 PDF」的写入原语。
   * 受保护位置一律拒绝；绕过对话框直接传的已有文件也拒绝。 */
  if (typeof outFile !== 'string' || !outFile.trim()) throw new Error('PDF 输出路径无效');
  const pdfBad = pathGuard.checkOverwritable(outFile);
  if (pdfBad) throw pathGuard.err(pdfBad.code, pdfBad.reason, '请换一个保存路径');
  if (!fromDialog && fs.existsSync(outFile)) throw new Error('目标文件已存在，为避免覆盖已拒绝：' + outFile);
  /* sandbox:true + javascript:false + 无 preload —— 这个窗口只是排版器，
   * 不需要任何脚本能力。加上之后即使净化漏掉一处，也没有执行面。 */
  const bw = hardenWindow(new BrowserWindow({
    show: false,
    webPreferences: { offscreen: true, javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false },
  }));
  try {
    const safeHtml = sanitizeNoteHtml(html);
    const safeTitle = String(title || '').replace(/[<>]/g, '');
    await bw.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${safeTitle}</title></head>` +
      `<body style="max-width:720px;margin:32px auto;font-family:'Microsoft YaHei',sans-serif;line-height:1.75;font-size:14px;color:#222">` +
      `${safeHtml}</body></html>`));
    /* 【等图片解码完，不要睡 300ms】
     * javascript:false 之后 executeJavaScript 还能不能用？
     * 能 —— 关的是页面自己的脚本，主进程通过调试协议注入仍然有效。
     * 这里注入的是一段"等所有图 decode() 完成"的 Promise，最多等 8 秒；
     * 失败/超时都不阻断导出（宁可少一张图，也不要整次导出失败）。 */
    await bw.webContents.executeJavaScript(
      `Promise.race([
        Promise.all(Array.from(document.images).map(function (i) {
          return i.decode ? i.decode().catch(function () {}) : Promise.resolve();
        })),
        new Promise(function (r) { setTimeout(r, 8000); })
      ]).then(function () { return true; })`
    ).catch(() => {});
    /* 再等一帧让布局稳定（比固定 300ms 短得多，而且有确定依据） */
    await new Promise(r => setTimeout(r, 80));
    const buf = await bw.webContents.printToPDF({ printBackground: true, margins: { marginType: 'default' } });
    // 用原子写：writeFileSync 是 O_TRUNC 覆盖，导出中途磁盘满/进程被杀
    // 会把用户原有的那份 PDF 截断成半截甚至空文件。
    await writeFileAtomic(outFile, buf);
    return { out: outFile, size: buf.length };
  } finally { bw.destroy(); }
});

/* ================= IPC: 剪贴板图片转文件（防 store JSON 膨胀） ================= */
let clipImgSeq = 0;
handle(CH.CLIP.SAVE_IMAGE, async (e, dataUrl) => {
  /* dataUrl 来自渲染层剪贴板，旧实现只 split(',')[1]，畸形/超大内容会直接
   * 落盘成不可读的 .png 并撑爆内存（R24-17）。 */
  const raw = (typeof dataUrl === 'string') ? dataUrl.trim() : '';
  const m = /^data:image\/(?:png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/i.exec(raw);
  if (!m) throw new Error('剪贴板图片格式不合法（仅支持 png/jpeg/webp/gif 的 data URL）');
  const buf = Buffer.from(m[1].replace(/\s+/g, ''), 'base64');
  if (!buf.length || buf.length > 32 * 1024 * 1024) throw new Error('剪贴板图片为空或超过 32MB');
  /* 按声明的 MIME 选扩展名：jpeg/webp/gif 的字节流不能套 .png 后缀，
   * 否则外部程序按扩展名打开/工具按扩展名分流时会错判格式。 */
  const mime = (/^data:image\/([a-z0-9]+)/i.exec(raw) as RegExpExecArray)[1].toLowerCase();
  const ext = mime === 'jpeg' ? 'jpg' : mime;
  const dir = path.join(app.getPath('userData'), 'clip-img');
  await fsp.mkdir(dir, { recursive: true });
  const name = 'clip-' + Date.now() + '-' + (++clipImgSeq) + '.' + ext;
  const fullPath = path.join(dir, name);
  await fsp.writeFile(fullPath, buf);
  /* 顺手生成列表用缩略图；失败不影响原图保存，读取时会懒生成兜底 */
  try { await ClipThumbs.ensureThumb({ nativeImage, fsp, clipImgDir: dir, file: fullPath }); } catch (e) { /* 缩略图失败不阻断保存 */ }
  return { path: fullPath };
});
// 删除剪贴板历史图片文件。只允许删 clip-img 目录内的文件，防止越权删除任意路径
const clipImgDir = (): string => path.join(app.getPath('userData'), 'clip-img');
function isClipImgPath(p: unknown): boolean {
  if (typeof p !== 'string') return false;
  try {
    const abs = path.resolve(p).toLowerCase(), dir = path.resolve(clipImgDir()).toLowerCase(); // Windows 路径不区分大小写，前缀比较不能因大小写误判越权
    return abs.startsWith(dir + path.sep) && /\.(?:png|jpe?g|webp|gif)$/i.test(abs);
  } catch (e) { return false; }
}
/* 列表显示用：优先返回 clip-img/thumbs 下的小缩略图；旧数据首次读取时懒生成。
 * 生成失败（旧格式/不支持解码）退回原图，保证历史列表仍能显示。 */
handle(CH.CLIP.READ_THUMB, async (e, p) => {
  if (typeof p !== 'string' || !isClipImgPath(p)) throw new Error('只允许读取剪贴板图片目录内的图片');
  const dir = clipImgDir();
  try {
    const tp = await ClipThumbs.ensureThumb({ nativeImage, fsp, clipImgDir: dir, file: p });
    const buf = await fsp.readFile(tp);
    return 'data:' + ClipThumbs.mimeOfExt(tp) + ';base64,' + buf.toString('base64');
  } catch (err) {
    const buf = await fsp.readFile(p);
    return 'data:' + ClipThumbs.mimeOfExt(p) + ';base64,' + buf.toString('base64');
  }
});

handle(CH.CLIP.REMOVE_IMAGES, async (e, files) => {
  let removed = 0, failed = 0;
  const list: unknown[] = Array.isArray(files) ? files : [files];
  for (const f of list) {
    if (!f || !isClipImgPath(f)) { failed++; continue; }
    const filePath = f as string;
    try { await fsp.unlink(filePath); removed++; } catch (err) { if (errorCode(err) !== 'ENOENT') failed++; }
    /* 原图删除时同步回收缩略图，避免 thumbs 目录无限堆积 */
    await ClipThumbs.removeThumb(fsp, clipImgDir(), filePath);
  }
  return { removed, failed };
});
// 孤儿图片清扫：store 里已无引用的 clip-img 文件（崩溃/旧版本遗留）
/* clip:gc-images 通道已移除：全项目无调用方 —— 孤图清扫在启动时由
 * sweepClipImages()（lifecycle 里调用）执行，那条路径有同样的两道保护，
 * 没必要再对外保留一个「删剪贴板图片」的可达入口。 */

/* ================= IPC: Win11 经典右键菜单切换 ================= */
// Win11 的右键菜单由 CLSID {86ca1aa0-34aa-4e8b-a509-50c905bae2a2} 这个 COM 处理器负责。
// 在 HKCU 里为它建一个空的 InprocServer32 子键（默认值留空），COM 激活时找不到实现，
// 资源管理器就回落到 Win10 经典菜单。这是社区验证过的唯一有效做法。
// 早前写成 \InnoServerSetup —— 那个子键名不存在于任何已知做法，对 COM 激活毫无影响，
// 于是写了个废键、UI 却报“已切换”，状态检测又只查父键是否存在，三处全是假阳性。
// reg.exe **支持** HKCU\ 简写（实测 add/query/delete 都正常），
// 这里用全称只是为了输出可读、与 HKCR 那套解析保持一致。
// 曾经误判成「reg 不认简写」—— 那是因为当时查的键正好不存在，
// 把 "系统找不到指定的注册表项" 误读成了 "Invalid key name"。
const WIN11_CTX_KEY = 'HKEY_CURRENT_USER\\Software\\Classes\\CLSID\\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}';
const WIN11_CTX_HANDLER = WIN11_CTX_KEY + '\\InprocServer32';
handle(CH.CTXMENU.CLASSIC, async (e, on, restart) => {
  if (on) {
    // /ve /d "" /f：建 InprocServer32 并把默认值显式置为空字符串（不置空则可能继承旧值）
    await runCmd('reg', ['add', WIN11_CTX_HANDLER, '/ve', '/t', 'REG_SZ', '/d', '', '/f'], { timeout: 10000 });
  } else {
    // 只删我们建的处理器子键，保留系统原始的 CLSID 键
    await runCmd('reg', ['delete', WIN11_CTX_HANDLER, '/f'], { timeout: 10000 }).catch(() => {});
  }
  if (restart) {
    spawnDetached('taskkill', ['/f', '/im', 'explorer.exe']);
    /* 【不能只靠 try/catch】explorer.exe 找不到时 spawn 是**异步** emit 'error'，
     * 外面这层 try/catch 接不到 —— 一次「恢复右键菜单」的收尾动作会把主进程带崩。
     * opts 里的 detached 保留（explorer 要脱离本进程存活）。 */
    setTimeout(() => { spawnDetached('explorer.exe', [], { detached: true }); }, 800);
  }
  return { on: await ctxClassicState() };
});
// 真正的判据是 InprocServer32 存在且默认值为空——只看父键存在会把
// 系统自带的那个 CLSID 也算成“经典模式”，永远显示已开启。
//
// 解码注意：reg.exe 按系统 ANSI 代码页输出，中文环境下 (默认) 那一行必须按 gbk 解，
// 用 utf8 解会得到乱码（但 REG_SZ 关键字仍可匹配，容易让人以为没问题）。
async function ctxClassicState(): Promise<boolean> {
  try {
    const r = await runCmd('reg', ['query', WIN11_CTX_HANDLER, '/ve'], { timeout: 8000, encoding: 'gbk', allowNonZero: true });
    if (r.code !== 0) return false;
    // 输出形如：    (默认)    REG_SZ    <值>
    // 值为空时该行末尾没有内容，视为“已禁用 COM 处理器” = 经典菜单
    const line = String(r.stdout || '').split(/\r?\n/).find(l => /REG_SZ/i.test(l));
    if (!line) return false;
    return line.replace(/.*REG_SZ\s*/i, '').trim() === '';
  } catch (e) { return false; }
}
handle(CH.CTXMENU.CLASSIC_STATUS, async () => ({ on: await ctxClassicState() }));

};