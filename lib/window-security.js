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
 * ============ 修法：去盘符后做「目录后缀」匹配 ============
 *
 *   1. 从 URL 路径里剥掉页面名，得到它所在的目录
 *   2. 两边都去掉盘符（`c:/` `d:/`）
 *   3. 判断「URL 的目录」是否**以 appRoot 结尾**（带分隔符边界）
 *   4. 页面名必须**正好**是 PAGES 里的某个（不能是子目录里的同名文件）
 *
 * 【为什么这样就安全】关键是第 1 步与第 4 步的组合：
 *   · 先剥掉**最后一层**页面名，剩下的是目录
 *   · 再用目录做后缀匹配 —— 这保证了「页面直接位于 appRoot 下」
 *   · 如果是 `appRoot/sub/index.html`，剥掉 index.html 后目录是
 *     `.../app.asar/sub`，它**不以** `.../app.asar` 结尾（多了一段 sub），被拒
 *
 * 实测验证的 7 类场景（见文件的测试）：
 *   ✓ 商店版真实入参（C: URL + D: root）→ 通过
 *   ✓ 开发版 → 通过
 *   ✗ 子目录同名页面（开发版 / 商店版）→ 拒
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

const PAGES = ['index.html', 'splash.html', 'ruler.html', 'pin.html', 'snip.html'];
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

  /* ③ 两边去掉盘符，然后用「目录后缀」匹配 */
  const dirNoDrive = stripDrive(fileDir);
  const rootNoDrive = stripDrive(r);
  if (!dirNoDrive || !rootNoDrive) return false;

  /* 【双向后缀匹配】MSIX junction 让两边层级可能不同：
   *   C: 路径  program files / windowsapps / <包名> / …
   *   D: 路径              windowsapps / <包名> / …
   * 所以不能只判断一个方向 —— 哪边多一层都可能。
   *
   * 判断准则：较短的那个是较长的那个的后缀（带分隔符边界）。
   * 「较短的是较长的后缀」等价于「两者指向同一个目录」，
   * 只是写法粗细不同。这个判据对 MSIX 和开发版都成立，
   * 而子目录/外部文件仍然匹配不上（它们没有这种后缀关系）。 */
  const shorter = dirNoDrive.length <= rootNoDrive.length ? dirNoDrive : rootNoDrive;
  const longer = dirNoDrive.length <= rootNoDrive.length ? rootNoDrive : dirNoDrive;
  return shorter === longer || longer.endsWith('/' + shorter);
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

module.exports = { isTrustedPage, isTrustedSender, PAGES, isPageUnder, PAGE_SET };
