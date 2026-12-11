'use strict';
/* 窗口来源校验的完整测试 —— 含 MSIX 商店版的跨盘 junction 场景。
 *
 * ============ 为什么要单独一个测试文件 ============
 * 2026-12-08 出了一次严重的线上问题：从微软商店安装的版本，
 * 一进「设置 → 关于」就报「拒绝非应用页面调用桌面功能」，
 * 而 `handle` 是全部 200 个 IPC 通道的统一入口 —— 整个应用不可用。
 *
 * 原因：MSIX 的安装目录是**跨盘 junction**：
 *     C:\Program Files\WindowsApps\<包名>  →  D:\WindowsApps\<包名>
 *
 * Electron 加载页面用用户可见路径（C:，多一层 `program files`），
 * 而 `__dirname` 是解析后的真实路径（D:）。两者指向同一文件，
 * 但 `===` 必然失败。开发版完全正常，所以本地测试和 CI 都发现不了。
 *
 * 这个文件把那一组真实入参固化成测试 —— 以后谁改了 isTrustedPage，
 * 只要破坏 MSIX 兼容性就会立刻红。
 *
 * 【真实入参的来源】
 * 2026-12-08 用 --inspect 连上商店版主进程，hook 掉 isTrustedSender，
 * 捕获到的实际值（不是推测）：
 *     senderUrl: file:///C:/Program%20Files/WindowsApps/<包名>/app/resources/app.asar/index.html
 *     root:      D:\WindowsApps\<包名>\app\resources\app.asar
 *     result:    false        ← 这就是 bug
 */
const assert = require('assert');
const path = require('path');
const { pathToFileURL } = require('url');

const security = require('../lib/window-security');

const ROOT = path.resolve(__dirname, '..');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

/* ============ 真实捕获的 MSIX 入参 ============ */
const PKG = '0E3B96CF.609877AA4824A_0.10.4.0_x64__7hd8jtxp6zvpr';
const MSIX_URL = 'file:///C:/Program%20Files/WindowsApps/' + PKG + '/app/resources/app.asar/index.html';
const MSIX_ROOT = 'D:\\WindowsApps\\' + PKG + '\\app\\resources\\app.asar';
/* 用户可见路径（C:，多一层 program files） */
const MSIX_C_DIR = 'C:\\Program Files\\WindowsApps\\' + PKG + '\\app\\resources\\app.asar';

console.log('=== WS1 MSIX 商店版：跨盘 junction（2026-12-08 的线上 bug）===\n');

t('WS1-1 真实捕获的入参必须通过（C: 的 URL + D: 的 root）', () => {
  /* 锁的是：2026-12-08 商店版完全不可用的那个 bug。
   * 这两个值是从真实进程里 hook 出来的，不是构造的。 */
  assert.strictEqual(security.isTrustedPage(MSIX_URL, MSIX_ROOT), true,
    '真实入参被判不可信 —— 商店版又会全部 IPC 失败');
});

t('WS1-2 反向错配也要通过（D: 的 URL + C: 的 root）', () => {
  /* 锁的是：只处理一个方向的盘符差异。MSIX junction 让两边层级都可能不同，
   * 所以必须双向兼容。 */
  const urlD = 'file:///D:/WindowsApps/' + PKG + '/app/resources/app.asar/index.html';
  assert.strictEqual(security.isTrustedPage(urlD, MSIX_C_DIR), true);
});

t('WS1-3 五个页面全部都通过', () => {
  /* 锁的是：只修了 index.html 一个页面 —— splash/ruler/pin/snip 仍会失败。
   * splash.html 在启动时就要用，它失败应用会卡在启动画面。 */
  for (const p of security.PAGES) {
    const url = 'file:///C:/Program%20Files/WindowsApps/' + PKG + '/app/resources/app.asar/' + p;
    assert.strictEqual(security.isTrustedPage(url, MSIX_ROOT), true, p + ' 被判不可信');
  }
});

t('WS1-4 带 query 的 URL（loadFile 会带 query）', () => {
  /* 锁的是：工具独立窗口用 loadFile(page, { query }) 打开，
   * query 会让 URL 变成 `...index.html?tool=hash`。
   * 如果路径解析没去掉 query，这些窗口的 IPC 全会失败。 */
  assert.strictEqual(security.isTrustedPage(MSIX_URL + '?tool=hash', MSIX_ROOT), true);
  assert.strictEqual(security.isTrustedPage(MSIX_URL + '?tool=x#y', MSIX_ROOT), true);
});

t('WS1-5 8.3 短名形式', () => {
  /* 锁的是：WindowsApps 相关路径在某些上下文里会以 8.3 短名出现
   * （C:\PROGRA~1）。 */
  const shortUrl = 'file:///C:/PROGRA~1/WindowsApps/' + PKG + '/app/resources/app.asar/index.html';
  assert.strictEqual(security.isTrustedPage(shortUrl, MSIX_ROOT), true);
});

console.log('\n=== WS2 开发版回归 ===\n');

t('WS2-1 开发版所有页面', () => {
  for (const p of security.PAGES) {
    assert.strictEqual(security.isTrustedPage(pathToFileURL(path.join(ROOT, p)).href, ROOT),
      true, p + ' 失败');
  }
});

t('WS2-2 开发版带 query / hash', () => {
  const url = pathToFileURL(path.join(ROOT, 'index.html')).href;
  assert.strictEqual(security.isTrustedPage(url + '?tool=json-regex', ROOT), true);
  assert.strictEqual(security.isTrustedPage(url + '#section', ROOT), true);
});

t('WS2-3 大小写不敏感（Windows 路径特性）', () => {
  const url = pathToFileURL(path.join(ROOT, 'index.html')).href;
  assert.strictEqual(security.isTrustedPage(url.toUpperCase().replace('FILE:///', 'file:///'), ROOT), true);
});

console.log('\n=== WS3 安全底线：这些一条都不能放松 ===\n');

t('WS3-1 外部文件必须被拒', () => {
  /* 锁的是：把判据放宽成「以 appRoot 开头就行」之后，任意路径都被放行。 */
  const cases = [
    'file:///C:/Windows/System32/calc.exe',
    'file:///C:/Windows/System32/notepad.exe',
    'file:///D:/other/index.html',
    'file:///D:/WindowsApps/other-app/app/resources/app.asar/index.html',
  ];
  for (const u of cases) {
    assert.strictEqual(security.isTrustedPage(u, ROOT), false, '外部文件被信任：' + u);
    assert.strictEqual(security.isTrustedPage(u, MSIX_ROOT), false, '外部文件被信任（MSIX）：' + u);
  }
});

t('WS3-2 子目录里的同名页面必须被拒（最关键的攻击面）', () => {
  /* 锁的是：PAGES 里都是通用文件名（index.html）。
   * 如果只判断「路径以 appRoot 结尾」或「文件名在 PAGES 里」，
   * 攻击者只要在应用目录下任意子目录放一个 index.html 就能调用全部 IPC。
   *
   * 正确判据：页面必须**直接**位于 appRoot 下，不能隔着子目录。 */
  const devCases = ['docs/index.html', 'node_modules/x/index.html', 'lib/index.html', 'a/b/index.html'];
  for (const c of devCases) {
    assert.strictEqual(security.isTrustedPage(pathToFileURL(path.join(ROOT, c)).href, ROOT),
      false, '子目录被信任：' + c);
  }
  /* 商店版场景 */
  const msixSub = MSIX_URL.replace('/index.html', '/sub/index.html');
  assert.strictEqual(security.isTrustedPage(msixSub, MSIX_ROOT), false, 'MSIX 子目录被信任');
});

t('WS3-3 相似但不同的包名必须被拒', () => {
  /* 锁的是：路径比对太宽松 —— 只差版本号的另一个包被当成自己。 */
  const fake = 'file:///C:/Program%20Files/WindowsApps/0E3B96CF.609877AA4824A_0.10.5.0_x64__7hd8jtxp6zvpr/app/resources/app.asar/index.html';
  assert.strictEqual(security.isTrustedPage(fake, MSIX_ROOT), false, '版本号不同的包被信任');
});

t('WS3-4 非 file 协议必须被拒', () => {
  const cases = ['https://evil.com/index.html', 'http://localhost/x', 'javascript:alert(1)',
    'data:text/html,x', 'blob:file:///x', 'ftp://x/index.html', 'ws://x/index.html'];
  for (const u of cases) {
    assert.strictEqual(security.isTrustedPage(u, ROOT), false, '危险协议被信任：' + u);
  }
});

t('WS3-5 带 host 的 file: 必须被拒', () => {
  /* file://evil.com/x 里的 evil.com 是 host —— 它指向的是远程资源。 */
  for (const u of ['file://evil.com/index.html', 'file://127.0.0.1/index.html',
    'file://localhost/index.html']) {
    assert.strictEqual(security.isTrustedPage(u, ROOT), false, '带 host 被信任：' + u);
  }
});

t('WS3-6 不在 PAGES 里的页面名必须被拒', () => {
  /* 锁的是：判据只看「在 appRoot 下」而不看页面名 ——
   * 应用目录里任何 html 都能调 IPC。 */
  for (const bad of ['admin.html', 'debug.html', 'test.html', 'x.html']) {
    const url = MSIX_URL.replace('index.html', bad);
    assert.strictEqual(security.isTrustedPage(url, MSIX_ROOT), false, bad + ' 被信任');
  }
});

t('WS3-7 appRoot 是子目录时也不能放行父目录的页面', () => {
  /* 锁的是：双向后缀匹配做错了方向 —— 让「URL 在 appRoot 的父目录」被信任。 */
  assert.strictEqual(
    security.isTrustedPage(pathToFileURL(path.join(ROOT, 'index.html')).href, path.join(ROOT, 'docs')),
    false, '父目录的页面被信任');
});

t('WS3-10 祖先目录里「同名结尾」的页面必须被拒（2026-12-10 收紧）', () => {
  /* 锁的是：旧实现用「较短的是较长的后缀」双向匹配，于是
   *   appRoot = D:\zcode\hehe  +  页面在 D:\hehe\index.html
   *   → "zcode/hehe".endsWith("/hehe") 成立 → 误判为应用页面。
   * 只要能让某个窗口加载到这类路径，就能调用全部 IPC（含危险操作）。 */
  const cases = [
    ['file:///D:/hehe/index.html', 'D:\\zcode\\hehe'],
    ['file:///C:/app/index.html', 'C:\\Program Files\\HeHe\\app'],
    ['file:///C:/hehe/index.html', 'C:\\Program Files\\hehe'],
    /* 前缀形状对了（program files + 完整 root），但没有 windowsapps 段 */
    ['file:///D:/Program%20Files/zcode/hehe/index.html', 'D:\\zcode\\hehe'],
  ];
  for (const [url, root] of cases) {
    assert.strictEqual(security.isTrustedPage(url, root), false, '祖先目录被信任：' + url + ' / ' + root);
  }
});

t('WS1-6 MSIX 的那一层前缀必须正好是 Program Files', () => {
  /* 锁的是：只要两边都有 windowsapps 就放行 —— 换成任意前缀也能过。 */
  const cases = [
    'file:///C:/Users/evil/WindowsApps/' + PKG + '/app/resources/app.asar/index.html',
    'file:///C:/WindowsApps/WindowsApps/' + PKG + '/app/resources/app.asar/index.html',
    'file:///C:/Program%20Files/Extra/WindowsApps/' + PKG + '/app/resources/app.asar/index.html',
  ];
  for (const u of cases) {
    assert.strictEqual(security.isTrustedPage(u, MSIX_ROOT), false, '非 Program Files 前缀被信任：' + u);
  }
});

t('WS3-8 空 / 异常输入不崩', () => {
  for (const u of ['', '   ', 'not-a-url', 'file:', 'file://', null, undefined, 123, {}, []]) {
    let threw = false;
    try { security.isTrustedPage(u, ROOT); } catch (e) { threw = true; }
    assert.strictEqual(threw, false, 'isTrustedPage 对 ' + JSON.stringify(u) + ' 抛异常了');
  }
  for (const r of ['', null, undefined, 123]) {
    let threw = false;
    try { security.isTrustedPage(pathToFileURL(path.join(ROOT, 'index.html')).href, r); }
    catch (e) { threw = true; }
    assert.strictEqual(threw, false, 'appRoot=' + JSON.stringify(r) + ' 时抛异常');
  }
});

t('WS3-9 相对路径不能绕过', () => {
  /* `..` 在 URL 里会被规范化，但要确认不会因为规范化而「意外匹配上」。 */
  const cases = [
    'file://' + ROOT.replace(/\\/g, '/') + '/../index.html',
    'file://' + ROOT.replace(/\\/g, '/') + '/docs/../index.html',
  ];
  for (const u of cases) {
    /* docs/../index.html 规范化后确实等于 index.html，这是文件系统语义 ——
     * 它可以被信任（指向的就是同一个文件）。
     * 但 ../index.html 会跑到父目录，必须拒。 */
    const trusted = security.isTrustedPage(u, ROOT);
    if (u.includes('/../index.html') && !u.includes('/docs/../')) {
      assert.strictEqual(trusted, false, '父目录的 index.html 被信任：' + u);
    }
  }
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
