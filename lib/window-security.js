'use strict';
/* 窗口来源校验：判断某个 IPC 调用是否来自本应用自己的页面。
 *
 * ============ 2026-12-08 修复：MSIX 商店版的 UNTRUSTED_SENDER ============
 *
 * 【现象】从微软商店安装的版本，进「设置 → 关于」显示：
 *     读取版本信息失败：拒绝非应用页面调用桌面功能
 * 而 main.js 的 handle 是所有 IPC 的统一入口 —— 一旦这里判错，
 * **全部 200 个通道都被拒**，应用基本不可用。
 * 开发版完全正常，所以本地测试和 CI 都发现不了。
 *
 * ============ 根因（2026-12-08 在真实商店版进程里 hook 出来的） ============
 *
 * 用 --inspect 连上商店版主进程，hook 掉 isTrustedSender，捕获到的真实入参：
 *
 *     senderUrl: file:///C:/Program%20Files/WindowsApps/<包名>/app/resources/app.asar/index.html
 *     root:      D:\WindowsApps\<包名>\app\resources\app.asar
 *     result:    false
 *
 * **盘符不同（C: 对 D:），而且层级也不同：**
 *
 *     URL 路径（8 段）: c: / program files / windowsapps / <包名> / app / resources / app.asar / index.html
 *     appRoot （6 段）: d: /                    windowsapps / <包名> / app / resources / app.asar
 *
 * 原因：MSIX 的安装目录是个**跨盘 junction**（实测 `Attributes: Directory, ReparsePoint`）：
 *     C:\Program Files\WindowsApps\<包名>  →  D:\WindowsApps\<包名>
 *
 * 于是 Electron 加载页面时用**用户可见路径**（C:，多一层 `program files`），
 * 而 `__dirname` 是**解析后的真实路径**（D:）。两者指向同一文件，`===` 必然失败。
 *
 * ============ 修法：去盘符后比对目录 ============
 *
 *   1. 从 URL 路径里剥掉页面名，得到它所在的目录
 *   2. 两边都去掉盘符（`c:/` `d:/`）
 *   3. 目录**完全相同** → 可信
 *   4. 不同时，只认 MSIX junction 那一种形状：两边都带 windowsapps 段，
 *      且较长的一边正好是「Program Files（或 8.3 短名）+ 较短的一边」
 *   5. 页面名必须**正好**是 PAGES 里的某个（不能是子目录里的同名文件）
 *
 * 【为什么第 4 步要这么严】最初写的是「较短的是较长的后缀」双向匹配，
 * 它把祖先目录里同名结尾的页面也判成可信（appRoot=D:\zcode\hehe 时，
 * D:\hehe\index.html 会被信任）。详见 isPageUnder 里的注释。
 *
 * 【为什么这样就安全】关键是第 1 步与第 5 步的组合：
 *   · 先剥掉**最后一层**页面名，剩下的是目录
 *   · 再用目录做相等比对 —— 这保证了「页面直接位于 appRoot 下」
 *   · 如果是 `appRoot/sub/index.html`，剥掉 index.html 后目录是
 *     `.../app.asar/sub`，它与 `.../app.asar` 既不相等、也不是已知前缀关系，被拒
 *
 * 实测验证的场景（见 scripts/test-window-security-msix.js）：
 *   ✓ 商店版真实入参（C: URL + D: root）→ 通过
 *   ✓ 反向错配（D: URL + C: root）→ 通过
 *   ✓ 8.3 短名（PROGRA~1）→ 通过
 *   ✓ 开发版 → 通过
 *   ✗ 子目录同名页面（开发版 / 商店版）→ 拒
 *   ✗ 祖先目录同名结尾（D:\hehe vs D:\zcode\hehe）→ 拒
 *   ✗ 外部文件（calc.exe）→ 拒
 *   ✗ 相似但版本号不同的包名 → 拒
 *   ✗ 非 PAGES 的页面名（admin.html）→ 拒
 *
 * 【为什么不用 realpath】app.asar 是 Electron 的虚拟文件系统，
 * 其内部文件在磁盘上不存在（实测 Test-Path 返回 False），
 * 所以 fs.realpathSync.native 对 `...\app.asar\index.html` 必然失败。
 * 这条路已实测排除。
 */
const { fileURLToPath, URL } = require('url');

const PAGES = ['index.html', 'index.bundled.html', 'splash.html', 'ruler.html', 'pin.html', 'snip.html'];
const PAGE_SET = new Set(PAGES.map((p) => p.toLowerCase()));

/**
 * 路径归一化：统一分隔符、合并重复、去末尾分隔符、转小写。
 * 【为什么不直接用 path.resolve】URL 转出来的可能带前导斜杠（`/C:/...`），
 * 与 `path.resolve` 的格式不一致。这里统一成「正斜杠 + 小写 + 无前导斜杠」。
 */
function norm(p) {
  let s = String(p).replace(/\\/g, '/');
  s = s.replace(/\/+/g, '/');
  s = s.replace(/^\/([a-z]):/i, '$1:');   /* /c:/x → c:/x */
  s = s.replace(/\/$/, '');
  return s.toLowerCase();
}

/** 去掉盘符前缀（`c:/` 或 `d:/`）—— 这是绕过 MSIX junction 盘符差异的关键 */
function stripDrive(s) {
  return s.replace(/^[a-z]:\//i, '');
}

/**
 * MSIX 跨盘 junction 下，URL 侧可能比 appRoot 多出来的那一层目录。
 * 只有 WindowsApps 的父目录会出现在这里；8.3 短名形式也要认。
 * （norm() 已经把路径转成小写 + 正斜杠，所以这里直接写小写。）
 */
const JUNCTION_PREFIXES = ['program files', 'program files (x86)', 'progra~1', 'progra~2'];

/** 路径里是否带 windowsapps 段（按段比对，避免 `mywindowsapps` 误命中）。 */
function hasWindowsApps(s) {
  return String(s).split('/').includes('windowsapps');
}

/**
 * 判断 filePath 是否位于 appRoot 之下、且正好是某个可信页面。
 *
 * @param {string} filePath  frame.url 转出来的文件路径
 * @param {string} appRoot   应用根目录（main.js 传 __dirname）
 * @returns {boolean}
 */
function isPageUnder(filePath, appRoot) {
  const f = norm(filePath);
  const r = norm(appRoot);
  if (!f || !r || f === r) return false;

  /* ① 找出这是哪个页面：必须**正好**以 `/<页面名>` 结尾 */
  let page = null;
  for (const p of PAGES) {
    if (f.endsWith('/' + p)) { page = p; break; }
  }
  if (!page) return false;

  /* ② 剥掉页面名，得到它所在的目录 */
  const fileDir = f.slice(0, -(page.length + 1));

  /* ③ 两边去掉盘符 */
  const dirNoDrive = stripDrive(fileDir);
  const rootNoDrive = stripDrive(r);
  if (!dirNoDrive || !rootNoDrive) return false;

  /* ④ 完全相同 → 就是应用自己的页面 */
  if (dirNoDrive === rootNoDrive) return true;

  /* ⑤ 只在 MSIX 跨盘 junction 这一种情况下允许「多一层」。
   *
   * 【为什么不能像以前那样做双向后缀匹配】
   * 旧实现是「较短的是较长的后缀」，两个方向都放行。实测它会把
   * **祖先目录里同名结尾的页面**判成可信：
   *   appRoot = D:\zcode\hehe，页面在 D:\hehe\index.html
   *   → dirNoDrive = "hehe"，rootNoDrive = "zcode/hehe"
   *   → "zcode/hehe".endsWith("/hehe") 成立 → 误判为应用页面
   * 同理 appRoot = C:\Program Files\HeHe\app 时，C:\app\index.html 会被信任。
   * 只要有人能让一个窗口加载到这类路径，就能调用全部 200 个 IPC 通道
   * （含危险操作）。
   *
   * 【MSIX 真正需要的只有这一种形状】
   *   URL 目录 = program files / windowsapps / <包名> / …
   *   appRoot  =              windowsapps / <包名> / …
   * 多出来的那一层**只会是 WindowsApps 的父目录**（Program Files 或它的 8.3 短名），
   * 而且两边都必然带着 windowsapps 段。所以判据收紧成：
   *   · 两边都有 windowsapps 段（否则一律要求完全相等）
   *   · 且较长的一边正好等于「已知前缀 + '/' + 较短的一边」
   * 少一层、多一层、前缀不是 Program Files —— 全部拒绝。 */
  if (!hasWindowsApps(dirNoDrive) || !hasWindowsApps(rootNoDrive)) return false;
  const withPrefix = (long, short) => JUNCTION_PREFIXES.some((p) => long === p + '/' + short);
  return withPrefix(dirNoDrive, rootNoDrive) || withPrefix(rootNoDrive, dirNoDrive);
}

function isTrustedPage(url, appRoot) {
  try {
    const parsed = new URL(url);
    /* 只接受无 host 的 file: —— file://evil.com/x 这类要拒掉 */
    if (parsed.protocol !== 'file:' || parsed.host) return false;

    const filePath = fileURLToPath(parsed);
    return isPageUnder(filePath, appRoot);
  } catch (e) { return false; }
}

function isTrustedSender(event, appRoot) {
  try {
    const frame = event && event.senderFrame;
    return !!frame && frame === event.sender.mainFrame && isTrustedPage(frame.url, appRoot);
  } catch (e) { return false; }
}

/* ================= 权限 / 截图矩形的统一安全判定 =================
 * 放在这里而不是 main.js：hardenWindow 的行数受维护性棘轮约束，而且
 * 这两条规则（谁能拿权限、矩形夹到哪）需要能被单测直接喂入参验证。 */
const PERMISSION_ALLOWED = Object.freeze(['media', 'notifications', 'fullscreen']);
const PERMISSION_SET = new Set(PERMISSION_ALLOWED);

function isMainAppPage(u, appRoot) {
  if (!u || !isTrustedPage(u, appRoot)) return false;
  try { const p = new URL(String(u)).pathname.toLowerCase(); return p.endsWith('/index.html') || p.endsWith('/index.bundled.html'); } catch (e) { return false; }
}

/* 三重最小授权：权限类型白名单 + 当前页/请求页都必须是主 index.html +
 * media 只允许 video（录屏页摄像头预览），音频与辅助窗一律拒绝。 */
function permissionAllowed(wc, permission, requestingUrl, mediaTypes, appRoot) {
  if (!wc || typeof wc.getURL !== 'function') return false;
  if (!PERMISSION_SET.has(permission)) return false;
  const pageUrl = wc.getURL();
  if (!isMainAppPage(pageUrl, appRoot)) return false;
  if (requestingUrl && !isMainAppPage(requestingUrl, appRoot)) return false;
  if (permission === 'media' && Array.isArray(mediaTypes) && mediaTypes.length) {
    if (mediaTypes.some((t) => String(t).toLowerCase() !== 'video')) return false;
  }
  return true;
}

function bindSessionPermissions(ses, appRoot) {
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    const d = details || {};
    const requestingUrl = typeof d.requestingUrl === 'string' ? d.requestingUrl : '';
    const mediaTypes = Array.isArray(d.mediaTypes) ? d.mediaTypes : [];
    const granted = permissionAllowed(wc, permission, requestingUrl, mediaTypes, appRoot);
    if (!granted) console.warn('[security] 拒绝权限请求：', permission, requestingUrl || (wc && wc.getURL && wc.getURL()));
    callback(granted);
  });
  /* checkHandler 与 requestHandler 口径必须一致：Chromium 有些路径先问
   * check 再决定是否发 request，只装一边会出现「拒绝但检查通过」。 */
  ses.setPermissionCheckHandler((wc, permission, requestingOrigin, details) => {
    const d = details || {};
    const requestingUrl = (typeof d.requestingUrl === 'string' && d.requestingUrl) ? d.requestingUrl : '';
    const mediaTypes = Array.isArray(d.mediaTypes) ? d.mediaTypes : [];
    return permissionAllowed(wc, permission, requestingUrl, mediaTypes, appRoot);
  });
}

/* WIN.THUMBNAIL 的 rect 来自渲染层，不可信：负坐标 / NaN / 越界宽高都可能让
 * capturePage 抛错或分配异常大的位图。只接受有限数值并夹到内容区 DIP 范围；
 * 夹完为空返回 { invalid:true }，调用方直接返回 null（不能退化成整窗截图）。 */
function clampCaptureRect(contentSize, rect) {
  if (!rect) return { opts: undefined };
  const rx = Number(rect.x), ry = Number(rect.y), rw = Number(rect.width), rh = Number(rect.height);
  if (![rx, ry, rw, rh].every(Number.isFinite)) return { invalid: true };
  const cw = Math.max(0, Math.floor(Number(contentSize && contentSize[0]) || 0));
  const ch = Math.max(0, Math.floor(Number(contentSize && contentSize[1]) || 0));
  if (cw <= 0 || ch <= 0) return { invalid: true };
  const fx = Math.floor(rx), fy = Math.floor(ry), fw = Math.floor(rw), fh = Math.floor(rh);
  if (fx >= cw || fy >= ch || fx + fw <= 0 || fy + fh <= 0) return { invalid: true };
  const x = Math.max(0, Math.min(cw - 1, fx));
  const y = Math.max(0, Math.min(ch - 1, fy));
  const width = Math.min(cw - x, fw);
  const height = Math.min(ch - y, fh);
  if (!(width > 0) || !(height > 0)) return { invalid: true };
  return { opts: { x, y, width, height } };
}

module.exports = {
  isTrustedPage, isTrustedSender, PAGES, isPageUnder, PAGE_SET,
  PERMISSION_ALLOWED, isMainAppPage, permissionAllowed, bindSessionPermissions, clampCaptureRect,
};
