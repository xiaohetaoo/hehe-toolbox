'use strict';
const { t, done } = require('./lib/harness');

/* 【界面语言可指定】CI 是英文 Windows，开发机是中文。给 Electron 传 --lang
 * 让测试能在两种语言下跑（见 scripts/test-ci-env.js）。
 * 与 scripts/lib/electron-launch.js 的 langFlags() 同一实现。 */
const __langFlags = () => {
  const want = String(process.env.HEHE_TEST_LANG || '').trim().toLowerCase();
  return /^[a-z]{2}(-[a-z]{2})?$/.test(want) ? ['--lang=' + want] : [];
};
/* 任务 4 的端到端验证：英文模式下，已迁移的工具页**真的**变成英文了。
 *
 * 【为什么静态测试不够】
 * scripts/test-tool-i18n.js 验证的是 TT 函数本身与调用点覆盖率，
 * 但它证明不了「工具页渲染时取的确实是英文」—— 可能某个调用点写在
 * render 之外、模块加载时就求值了（那时语言还是默认 zh），
 * 也可能有文件漏引 TT 而走了别的路径。只有真起一个窗口、切语言、
 * 打开工具页读 DOM 才能确认。
 *
 * 【只测两个已迁移的工具，不测其余】
 * 其余工具页**故意**保持中文（任务 4 选的边界）。把它们写进"必须变英文"
 * 的断言里，等于逼下一轮把 100 个工具全翻了才能让 CI 绿 —— 那是把
 * 一个明确的、写进 README 的设计边界变成隐形债务。
 * 反过来，另有一条断言锁住「未迁移的工具页仍为中文」，
 * 防止有人误以为该全翻、或者漏配了导致半英半中。
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');
/* 【Chromium 兼容参数 —— 见 scripts/lib/electron-launch.js 的实测根因】
 * 本机 Chromium 进程级沙箱起不来：不带 --no-sandbox 时 electron.exe 直接以
 * 0x80000003 崩掉，stdout/stderr 全空，测试只能报「没拿到渲染层结果」。
 * --disable-gpu/--disable-dev-shm-usage 同理（远程会话的 GPU 进程、受限的 /dev/shm）。
 * 这些参数只影响测试探针，不影响产品打包后的启动参数。 */
const CHROMIUM_FLAGS = ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', ...__langFlags()];

/* 【把子进程的 TEMP/TMP 与 --user-data-dir 切到工作区内】
 * 本机 Chromium 子进程写 %TEMP% 会被安全软件拦（EPERM），而探针都要把结果
 * 落盘再读，于是全部卡在"写不了结果文件"。工作区不在拦截名单里。
 * 详见 scripts/lib/electron-launch.js。用完即删。 */
let __scratchDir = null;
function __ensureScratch(env) {
  if (!__scratchDir) {
    __scratchDir = path.join(path.resolve(__dirname, '..'), '.tmp-e2e-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6));
    try { require('fs').mkdirSync(__scratchDir, { recursive: true }); } catch (e) {}
    process.on('exit', () => { try { require('fs').rmSync(__scratchDir, { recursive: true, force: true }); } catch (e) {} });
  }
  env.TEMP = __scratchDir;
  env.TMP = __scratchDir;
  return ['--user-data-dir=' + path.join(__scratchDir, 'udd')];
}

const ROOT = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tool-i18n-'));

const PROBE = `
(async () => {
  const out = { steps: [], errors: [] };
  const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0));
  window.addEventListener('error', (e) => out.errors.push(String(e.message || e)));
  window.addEventListener('unhandledrejection', (e) => out.errors.push(String((e.reason && e.reason.message) || e.reason)));

  /* 抓一个工具页上所有可见文字（按钮/标签/卡片标题/占位符） */
  const snapTool = () => ({
    title: (document.querySelector('.tool-header h2') || {}).textContent,
    cardTitles: [...document.querySelectorAll('.card-title')].map((e) => e.textContent.trim()),
    buttons: [...document.querySelectorAll('.tool-header ~ * button, .card button')].map((e) => e.textContent.trim()),
    labels: [...document.querySelectorAll('.form-label')].map((e) => e.textContent.trim()),
    placeholders: [...document.querySelectorAll('textarea, input')].map((e) => e.placeholder).filter(Boolean),
  });

  /* ---- 中文基线 ---- */
  window.App.openTool('qr-generate');
  await tick(900);
  out.steps.push({ name: 'qr-zh', d: snapTool() });

  window.App.openTool('hash-tool');
  await tick(900);
  out.steps.push({ name: 'hash-zh', d: snapTool() });

  /* ---- 切英文 ---- */
  window.App.showView({ type: 'settings' });
  await tick(600);
  const sel = document.querySelector('.settings-body select');
  if (!sel) return { fatal: '设置页没有语言下拉' };
  sel.value = 'en';
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  await tick(1000);

  /* ---- 已迁移的两个工具页应该是英文 ---- */
  window.App.openTool('qr-generate');
  await tick(900);
  out.steps.push({ name: 'qr-en', d: snapTool() });

  window.App.openTool('hash-tool');
  await tick(900);
  out.steps.push({ name: 'hash-en', d: snapTool() });

  /* ---- 未迁移的工具页仍为中文（设计边界，写死） ---- */
  window.App.openTool('zip-tool');
  await tick(900);
  out.steps.push({ name: 'zip-en', d: snapTool() });

  return out;
})()
`;

const runner = `
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const ROOT = ${JSON.stringify(ROOT)};
const PROBE = ${JSON.stringify(PROBE)};
const store = { 'settings.lang': 'zh' };

app.whenReady().then(async () => {
  ipcMain.handle('store:get', (e, k, d) => ({ ok: true, data: k in store ? store[k] : d }));
  ipcMain.handle('store:set', (e, k, v) => { store[k] = v; return { ok: true, data: true }; });
  ipcMain.handle('dangerous:list', () => ({ ok: true, data: { enabled: [] } }));
  ipcMain.handle('dangerous:tool-caps', () => ({ ok: true, data: {} }));
  ipcMain.handle('app:get-info', () => ({ ok: true, data: {
    appVersion: '0.3.6', electron: '43.8.4', chrome: '150', userData: 'D:/x', username: 'u', hostname: 'h' } }));
  ipcMain.handle('app:get-autostart', () => ({ ok: true, data: false }));
  ipcMain.handle('fs:list', () => ({ ok: true, data: [] }));
  ipcMain.handle('fs:stat-multi', () => ({ ok: true, data: [] }));

  const w = new BrowserWindow({
    width: 1200, height: 880, show: process.env.HEHE_TEST_HIDDEN !== '1', x: 30, y: 30,
    webPreferences: { preload: path.join(ROOT, 'preload.js'), contextIsolation: true, sandbox: false }
  });
  await w.loadFile(path.join(ROOT, 'index.html'));
  await new Promise((r) => setTimeout(r, 1700));
  let res;
  try { res = await w.webContents.executeJavaScript(PROBE, true); }
  catch (e) { res = { fatal: String((e && e.message) || e) }; }
  console.log('TI18N ' + JSON.stringify(res));
  app.exit(0);
});
`;

const scriptPath = path.join(tmp, 'run.js');
fs.writeFileSync(scriptPath, runner, 'utf8');

const ELECTRON_EXE = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
if (!fs.existsSync(ELECTRON_EXE)) { console.log('SKIP 无 electron.exe'); process.exit(0); }

const env = Object.assign({}, process.env);
delete env.ELECTRON_RUN_AS_NODE;
env.HEHE_TEST_DATA = path.join(tmp, 'ud');
env.HEHE_NOSPLASH = '1';

let raw = '';
try {
  raw = execFileSync(ELECTRON_EXE, [...CHROMIUM_FLAGS, ...__ensureScratch(env), scriptPath], { env, encoding: 'utf8', timeout: 150000 });
} catch (e) { raw = String(e.stdout || '') + String(e.stderr || ''); }

const line = String(raw).split(/\r?\n/).find((l) => l.startsWith('TI18N '));
if (!line) {
  /* 【探针没落盘时不能静默通过】
   * 原实现是 `done(); return;` —— 但这行之前一条 t() 都还没注册，
   * 于是 harness 打印「0 通过 / 0 失败」并 exit 0，CI 全绿。
   * 而下面那 4 条真断言（二维码页全英文、哈希页全英文、
   * 未迁移的 zip-tool 仍为中文、无未捕获错误）就此凭空消失。
   *
   * 这个形态在 CI 上很常见：windows-latest 的 electron.exe 存在，
   * 但缺 display/GPU/sandbox 起不来，execFileSync 被 catch 吞掉、
   * raw 里没有 TI18N 行 —— 日志只有一行「未拿到 TI18N」，
   * 没人会认为 4 条断言没跑。
   *
   * 改成显式 SKIP：CI 的 `grep -E '^(FAIL|SKIP) '` 会把它当 annotation
   * 报出来，人能看见「这一轮没测到」；exit 0 保持「环境不满足不算失败」
   * 的语义（与其它 E2E 脚本一致）。 */
  console.log('SKIP 探针未落盘，英文模式相关断言未执行（该环境启动真实应用受限）');
  console.log(raw.slice(-2500));
  process.exit(0);
}
const R = JSON.parse(line.slice('TI18N '.length));

const CJK = /[\u4e00-\u9fff]/;
function all(d) {
  return [].concat(d.cardTitles || [], d.buttons || [], d.labels || [], d.placeholders || []);
}

t('已迁移的二维码工具：英文模式下文案全部变英文', () => {
  if (R.fatal) throw new Error(R.fatal);
  const by = {};
  for (const s of R.steps) by[s.name] = s.d;
  const zh = by['qr-zh'], en = by['qr-en'];
  if (!zh || !en) throw new Error('没有拿到二维码页的两份快照');
  // 中文基线必须是中文（否则说明基线本身就没渲染出来）
  if (!all(zh).some((s) => CJK.test(s))) throw new Error('中文基线上没有中文，页面可能没渲染：' + JSON.stringify(all(zh).slice(0, 5)));
  const zhLeft = all(en).filter((s) => CJK.test(s));
  /* 允许残留：图标 emoji、以及邮箱/网址类不含汉字的原文。
   * 汉字残留说明有调用点漏迁（这正是要抓的）。 */
  if (zhLeft.length) throw new Error('二维码页英文模式下仍有中文：' + JSON.stringify(zhLeft));
  const BTN = en.buttons;
  if (!BTN.includes('Save PNG')) throw new Error('保存按钮没变英文：' + JSON.stringify(BTN));
  if (!en.placeholders.some((p) => /Enter text/.test(p))) throw new Error('输入框 placeholder 没变英文：' + JSON.stringify(en.placeholders));
});

t('已迁移的哈希工具：英文模式下文案全部变英文', () => {
  const by = {};
  for (const s of R.steps) by[s.name] = s.d;
  const en = by['hash-en'];
  if (!en) throw new Error('没有拿到哈希页快照');
  const zhLeft = all(en).filter((s) => CJK.test(s));
  if (zhLeft.length) throw new Error('哈希页英文模式下仍有中文：' + JSON.stringify(zhLeft));
  if (!en.buttons.includes('File') || !en.buttons.includes('Text')) {
    throw new Error('模式切换按钮没变英文：' + JSON.stringify(en.buttons));
  }
});

/* 【前提变了：v0.4.2 起工具标题也双语了】
 * v0.4.1 之前这条断言是「未迁移工具的标题仍是中文，写死防误改」——
 * 那时 102 个工具的 name 字段没有任何英文，英文界面下标题是中文。
 * v0.4.2 给所有工具补了 nameEn/descEn，标题和副标题在英文模式下**应该**变英文。
 * 所以那条断言的前提已经不成立，留着它等于要求一个已修好的缺陷保持原样。
 *
 * 现在要守的边界是**正文**：外壳 + 标题已双语，但工具页内部的实现文案
 * 只有 3 个工具迁了 TT()，其余仍是中文 —— 这个边界必须写死，
 * 否则很容易有人在某轮里「顺手把标题翻译了，以为 i18n 做完了」，
 * 而设置页那句「正文暂仅支持中文」的说明就成了谎言。 */
t('未翻译正文的工具页：标题已英文，正文仍是中文（边界写死防误改）', () => {
  const by = {};
  for (const s of R.steps) by[s.name] = s.d;
  const en = by['zip-en'];
  if (!en) throw new Error('没有拿到 ZIP 页快照');

  /* 标题应当是英文 —— 这是 v0.4.2 该有的样子 */
  if (CJK.test(en.title || '')) throw new Error('ZIP 页标题应已变英文，实际：' + en.title);

  /* 正文里必须还有中文：证明「正文未翻译」这条边界仍然存在。
   * 如果哪天 ZIP 页真的全英文了，说明有人把正文也翻了 ——
   * 那是好事，但必须同步改掉设置页的说明与本节断言，不能让它静默失真。 */
  const visible = all(en);
  if (!visible.some((s) => CJK.test(s))) {
    throw new Error('ZIP 页正文已全英文 —— 正文 i18n 有进展了，请同步更新设置页说明与本断言');
  }
});

t('切换语言与打开工具页的全过程无未捕获错误', () => {
  if (R.errors && R.errors.length) throw new Error('出现未捕获错误：' + JSON.stringify(R.errors.slice(0, 3)));
});

fs.rmSync(tmp, { recursive: true, force: true });
done();
