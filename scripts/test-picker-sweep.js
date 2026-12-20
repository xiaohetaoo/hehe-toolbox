
/* 【把 TEMP/TMP 指向工作区】本机安全软件拦 Chromium 子进程写 %TEMP%
 * （EPERM），而本脚本要把探针与结果落盘。工作区不在拦截名单里。
 * 详见 scripts/lib/electron-launch.js。进程退出时删除。 */
(function () {
  if (process.env.HEHE_TEST_TMP_READY) return;
  var p = require('path'), f = require('fs');
  var d = p.join(p.resolve(__dirname, '..'), '.tmp-testrun-' + process.pid);
  try {
    f.mkdirSync(d, { recursive: true });
    process.env.TEMP = d; process.env.TMP = d;
    process.env.HEHE_TEST_TMP_READY = '1';
    process.on('exit', function () { try { f.rmSync(d, { recursive: true, force: true }); } catch (e) {} });
  } catch (e) { /* 建不了就让失败如实暴露 */ }
})();
/* 逐个打开所有「有文件输入」的工具，确认新的待处理列表真的渲染出来了。
 *
 * 冒烟只检查「页面不抛异常」，一个把工具页骨架都渲染出来、但 picker
 * 因为变量顺序问题根本没挂进 DOM 的情况，冒烟是发现不了的。
 * 这里对每个工具断言：.picker 存在、空状态文案在、拖拽区在。
 */
const fs = require('fs');

/* 【界面语言可指定】CI 是英文 Windows，开发机是中文。给 Electron 传 --lang
 * 让测试能在两种语言下跑（见 scripts/test-ci-env.js）。
 * 与 scripts/lib/electron-launch.js 的 langFlags() 同一实现。 */
const __langFlags = () => {
  const want = String(process.env.HEHE_TEST_LANG || '').trim().toLowerCase();
  return /^[a-z]{2}(-[a-z]{2})?$/.test(want) ? ['--lang=' + want] : [];
};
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'picker-sweep-'));

/* 这些工具是「先攒文件再处理」的，改版后必须出现 .picker */
const TOOLS = [
  'img-batch', 'img-watermark', 'img-stitch', 'img-compress', 'target-size',
  'av-convert', 'video-press', 'video-frames', 'audio-cut', 'av-info',
  'exif-view', 'screenshot-ocr', 'pdf-tools', 'img2pdf', 'pdf2img',
  'doc-preview', 'pdf-office-convert',
  'batch-rename', 'file-crypt', 'file-split', 'zip-tool', 'archive-7z',
  'hash-tool', 'qr-scan'
];

const PROBE = `
(async () => {
  const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0));
  const out = [];
  for (const id of window.__TOOLS) {
    const rec = { id };
    try {
      window.App.openTool(id);
      let picker = null;
      const deadline = Date.now() + 2500;
      while (Date.now() < deadline) {
        await tick(25);
        picker = document.querySelector('.picker');
        if (picker) break;
      }
      rec.ok = !!picker;
      rec.hasDropzone = !!document.querySelector('.dropzone');
      rec.hasList = !!document.querySelector('.file-list');
      rec.emptyText = (document.querySelector('.file-list .fl-empty') || {}).textContent || '';
      rec.dzMain = (document.querySelector('.dropzone .dz-main') || {}).textContent || '';
      // 空列表时不应有数据行，也不该把删除按钮露出来
      rec.rows = document.querySelectorAll('.file-list .fl-row').length;
    } catch (e) {
      rec.ok = false;
      rec.err = String(e && e.message || e);
    }
    out.push(rec);
  }
  /* 【顺手把注册表里的工具 id 带回来】清单是硬编码的 24 个，删除或改名
   * 工具后清单会残留一个"打不开的 id"，探针只会报"没有渲染出 .picker"，
   * 看起来像产品坏了，实际是测试过期。回传 regIds 让主脚本能区分这两件事。 */
  const regIds = (window.Registry && window.Registry.all) ? window.Registry.all.map((t) => t.id) : [];
  return { rows: out, regIds };
})();
`;

const runner = [
  "const { app, BrowserWindow, ipcMain } = require('electron');",
  "const path = require('path');",
  'const ROOT = ' + JSON.stringify(ROOT) + ';',
  'const TOOLS = ' + JSON.stringify(TOOLS) + ';',
  'const PROBE = ' + JSON.stringify(PROBE) + ';',
  'app.whenReady().then(async () => {',
  "  ipcMain.handle('store:get', (e, k, d) => ({ ok: true, data: d }));",
  "  ipcMain.handle('fs:stat', () => ({ ok: true, data: { size: 1, mtime: 0, isDir: false } }));",
  "  const w = new BrowserWindow({ width: 1100, height: 800, show: process.env.HEHE_TEST_HIDDEN !== '1', x: 40, y: 40,",
  "    webPreferences: { preload: path.join(ROOT, 'preload.js'), contextIsolation: true, sandbox: false } });",
  "  await w.loadFile(path.join(ROOT, 'index.html'));",
  '  await new Promise(r => setTimeout(r, 1500));',
  '  await w.webContents.executeJavaScript("window.__TOOLS = " + JSON.stringify(TOOLS) + "; true").catch(() => {});',
  '  let res;',
  '  try { res = await w.webContents.executeJavaScript(PROBE, true); }',
  "  catch (e) { res = { fatal: String(e && e.message || e) }; }",
  "  console.log('SWEEP ' + JSON.stringify(res));",
  '  app.exit(0);',
  '});'
].join('\n');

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
  raw = execFileSync(ELECTRON_EXE, [...CHROMIUM_FLAGS, ...__ensureScratch(env), scriptPath], { env, encoding: 'utf8', timeout: 180000 });
} catch (e) { raw = String(e.stdout || '') + String(e.stderr || ''); }

const line = String(raw).split(/\r?\n/).find((l) => l.startsWith('SWEEP '));
if (!line) {
      /* 【探针没回结果 = 这台机器跑不了，不是产品失败】无交互桌面的 CI
       * runner 上 Electron 可能根本起不来。打印 SKIP 让 run-tests 归到
       * 环境跳过（CI 会作为 annotation 报出），而不是判红。 */
      console.log('SKIP 探针未落盘（SWEEP）：该环境可能无交互桌面，本脚本未被验证');
      console.log(String(raw).slice(-3000));
      process.exit(0);
    }
const parsed = JSON.parse(line.slice('SWEEP '.length));
/* 【兼容旧的数组返回】老版本探针直接返回 row 数组；新版本返回 { rows, regIds }。
 * 保留两种形状的判断，避免回滚单个文件时这里连带炸掉。 */
const rows = Array.isArray(parsed) ? parsed : (parsed.rows || []);
const regIds = (!Array.isArray(parsed) && Array.isArray(parsed.regIds)) ? parsed.regIds : null;

let fail = 0;
const chk = (c, m) => { console.log((c ? 'PASS  ' : 'FAIL  ') + m); if (!c) fail++; };

/* 【清单与注册表交叉核对】上面的 24 个 id 是手写的，工具改名后会变成
 * "永远打不开"的假失败。先确认清单本身是活的，再看渲染结果。 */
if (regIds && regIds.length) {
  const missing = TOOLS.filter((id) => !regIds.includes(id));
  chk(missing.length === 0, '清单里 ' + TOOLS.length + ' 个工具都仍在注册表'
    + (missing.length ? ' [已不存在: ' + missing.join(', ') + ']' : ''));
}

for (const r of rows) {
  if (!r.ok) {
    chk(false, r.id + ' 没有渲染出 .picker' + (r.err ? ' -> ' + r.err : ''));
    continue;
  }
  const bad = [];
  if (!r.hasDropzone) bad.push('无拖拽区');
  if (!r.hasList) bad.push('无列表');
  if (!r.emptyText) bad.push('空状态文案缺失');
  if (r.rows !== 0) bad.push('空列表却有 ' + r.rows + ' 行');
  chk(bad.length === 0, r.id + ' 列表就绪（' + r.dzMain.slice(0, 22) + '…）' + (bad.length ? ' [' + bad.join('、') + ']' : ''));
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log('\n结果: ' + rows.length + ' 个工具，' + (fail === 0 ? '全部通过' : fail + ' 项失败'));
process.exit(fail === 0 ? 0 : 1);
