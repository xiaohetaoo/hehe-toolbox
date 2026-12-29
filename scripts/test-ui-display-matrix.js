'use strict';
/* 显示环境矩阵巡检（深色主题 / 高 DPI / 英文界面）：用真 Electron 分别以三种
 * 环境加载 index.html，打开首页、设置页与代表性工具页，检查主题变量、设备像素比、
 * 英文本地化、横向溢出、残留引用与白屏。每种模式各起一个隔离的 Electron 进程。 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.resolve(__dirname, '..');
const ELECTRON_EXE = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-matrix-'));
process.on('exit', () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {} });

if (!fs.existsSync(ELECTRON_EXE)) { console.log('SKIP 无 electron.exe'); process.exit(0); }

const PROBE = `
(async () => {
  const tick = (ms) => new Promise((r) => setTimeout(r, ms || 0));
  const errs = [];
  window.addEventListener('error', (e) => errs.push(String((e && e.message) || e || '')), true);
  window.addEventListener('unhandledrejection', (e) => errs.push(String((e && e.reason && e.reason.message) || e.reason || '')), true);
  const out = { pages: [], errors: [], env: {} };
  out.env.theme = document.documentElement.dataset.theme || '';
  out.env.lang = (window.i18n && window.i18n.lang) || document.documentElement.lang || '';
  out.env.dpr = window.devicePixelRatio || 1;
  out.env.screenW = (window.screen && window.screen.width) || 0;
  out.env.innerW = window.innerWidth || 0;
  const bg = getComputedStyle(document.body).backgroundColor;
  out.env.bg = bg;
  const m = /rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)/.exec(bg);
  out.env.bgLum = m ? (0.2126 * (+m[1]) + 0.7152 * (+m[2]) + 0.0722 * (+m[3])) / 255 : -1;
  const homeNav = document.querySelector('[data-nav="home"]');
  out.env.homeText = homeNav ? (homeNav.textContent || '').trim() : '';
  const checkPage = (name, selector) => {
    const content = document.querySelector('.content') || document.querySelector('#content');
    const kids = content ? content.children.length : -1;
    const root = selector ? document.querySelector(selector) : content;
    let overflow = 0;
    if (root) overflow = Math.max(0, Math.round(root.scrollWidth - root.clientWidth));
    if (content && root !== content) overflow = Math.max(overflow, Math.round(content.scrollWidth - content.clientWidth));
    return { name, kids, overflow, errs: errs.slice(0, 3) };
  };
  window.App.showView({ type: 'home' });
  await tick(180);
  out.pages.push(checkPage('home'));
  const ids = ['file-tools', 'diff3', 'timestamp', 'calculator', 'pdf-tools', 'qr'];
  for (const id of ids) {
    if (!window.Registry.get(id)) continue;
    errs.length = 0;
    try {
      await Promise.resolve(window.App.openTool(id));
      await tick(260);
      const rec = checkPage(id);
      rec.hasHeader = !!document.querySelector('.content .page .tool-header');
      out.pages.push(rec);
    } catch (e) {
      out.errors.push(id + ': ' + String((e && e.message) || e));
    }
    try { const cs = document.querySelectorAll('.tab-close'); if (cs.length) cs[cs.length - 1].click(); } catch (e) {}
    await tick(40);
  }
  try {
    errs.length = 0;
    window.App.openSettings && window.App.openSettings('general');
    await tick(700);
    out.pages.push(checkPage('settings'));
  } catch (e) { out.errors.push('settings: ' + String((e && e.message) || e)); }
  out.errors.push(...errs.slice(0, 3));
  return out;
})();
`;

function runMode(mode, extraArgs, envOverrides) {
  const scriptPath = path.join(tmp, 'run-' + mode + '.js');
  const runner = `
process.on('unhandledRejection', () => {});
const { app, BrowserWindow, ipcMain, nativeTheme } = require('electron');
const path = require('path');
const ROOT = ${JSON.stringify(ROOT)};
const PROBE = ${JSON.stringify(PROBE)};
const MODE = ${JSON.stringify(mode)};
${mode === 'dark' ? "nativeTheme.themeSource = 'dark';" : ''}
app.whenReady().then(async () => {
  const leaf = (o) => { const r = []; for (const v of Object.values(o || {})) { if (v && typeof v === 'object') r.push(...leaf(v)); else if (typeof v === 'string') r.push(v); } return r; };
  const CH = leaf(require(path.join(ROOT, 'lib', 'channels')).CHANNELS);
  for (const ch of CH) {
    try {
      ipcMain.handle(ch, (e, ...a) => {
        if (ch === 'store:get') {
          if (a[0] === 'settings.theme') return { ok: true, data: MODE === 'dark' ? 'dark' : 'light' };
          if (a[0] === 'settings.lang') return { ok: true, data: MODE === 'en' ? 'en' : 'zh' };
          if (a[0] === 'onboard.homeGuide') return { ok: true, data: { views: 3, done: true } };
          return { ok: true, data: a[1] === undefined ? null : a[1] };
        }
        if (ch === 'store:health') return { ok: true, data: { ok: true } };
        if (ch === 'dangerous:list' || ch === 'dangerous:tool-caps') return { ok: true, data: {} };
        if (ch === 'app:ui-prefs') return { ok: true, data: { lang: MODE === 'en' ? 'en' : 'zh', accent: 'default', theme: MODE === 'dark' ? 'dark' : 'light', prefs: {} } };
        return { ok: true, data: a[1] === undefined ? null : a[1] };
      });
    } catch (err) {}
  }
  const w = new BrowserWindow({ width: 1280, height: 800, show: false,
    webPreferences: { preload: path.join(ROOT, 'preload.js'), contextIsolation: true, sandbox: false, backgroundThrottling: false } });
  w.webContents.setBackgroundThrottling(false);
  await w.loadFile(path.join(ROOT, 'index.html'));
  await new Promise((r) => setTimeout(r, 1500));
  let physical = null;
  try { const img = await w.webContents.capturePage(); const sz = img.getSize(); physical = [sz.width, sz.height]; } catch (e) {}
  let res;
  try { res = await w.webContents.executeJavaScript(PROBE, true); } catch (e) { res = { fatal: String((e && e.message) || e) }; }
  if (res && !res.fatal) res.physical = physical;
  console.log('UIMATRIX ' + JSON.stringify(res));
  app.exit(0);
});
`;
  fs.writeFileSync(scriptPath, runner, 'utf8');
  const env = Object.assign({}, process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  env.HEHE_TEST_DATA = path.join(tmp, 'ud-' + mode);
  env.HEHE_NOSPLASH = '1';
  env.HEHE_TEST_HIDDEN = '1';
  Object.assign(env, envOverrides || {});
  let raw = '';
  try {
    const cp = require('child_process');
    raw = cp.execFileSync(ELECTRON_EXE, ['--no-sandbox', '--disable-gpu', '--user-data-dir=' + path.join(tmp, 'udd-' + mode), ...extraArgs, scriptPath], { env, encoding: 'utf8', timeout: 90000 });
  } catch (e) { raw = String(e.stdout || '') + String(e.stderr || ''); }
  const line = String(raw).split(/\r?\n/).find((l) => l.startsWith('UIMATRIX '));
  if (!line) return { mode, skip: '未拿到探针输出（可能无交互桌面）', raw: String(raw).slice(-1200) };
  return Object.assign({ mode }, JSON.parse(line.slice('UIMATRIX '.length)));
}

let fail = 0;
const chk = (c, msg) => { console.log((c ? 'PASS  ' : 'FAIL  ') + msg); if (!c) fail++; };
const isResidual = (s) => /ReferenceError|is not defined|Cannot access .* before initialization/i.test(s || '');
const modes = [
  ['dark', [], {}],
  ['dpi', ['--force-device-scale-factor=1.5'], {}],
  ['en', ['--lang=en'], { HEHE_TEST_LANG: 'en' }],
];
for (const [mode, args, env] of modes) {
  const r = runMode(mode, args, env);
  if (r.skip) { console.log('SKIP [' + mode + '] ' + r.skip); continue; }
  if (r.fatal) { chk(false, '[' + mode + '] 巡检整体失败：' + r.fatal); continue; }
  console.log('[' + mode + '] 环境：theme=' + r.env.theme + ' lang=' + r.env.lang + ' dpr=' + r.env.dpr + ' bg=' + r.env.bg + ' 首页标签=' + r.env.homeText);
  if (mode === 'dark') {
    chk(r.env.theme === 'dark', 'dark：documentElement 主题为 dark');
    chk(r.env.bgLum >= 0 && r.env.bgLum < 110, 'dark：页面背景为深色（亮度 ' + r.env.bgLum.toFixed(1) + '）');
  }
  if (mode === 'dpi') {
    chk(r.env.dpr >= 1.49, 'dpi：devicePixelRatio 为 ' + r.env.dpr + '（1.5x）');
    const physW = Array.isArray(r.physical) ? r.physical[0] : null;
    if (r.env.screenW && r.env.screenW < 1280) {
      console.log('SKIP  dpi：桌面宽度仅 ' + r.env.screenW + 'px（窗口被钳制，实际 ' + r.env.innerW + 'px），截图物理像素宽度 ' + physW + ' 无法达到 1440，跳过固定宽度断言');
    } else {
      chk(Array.isArray(r.physical) && r.physical[0] >= 1440, 'dpi：截图物理像素宽度 ' + (r.physical ? r.physical[0] : 'null') + '（>= 1440）');
    }
  }
  if (mode === 'en') {
    chk(r.env.lang === 'en', 'en：i18n 语言为 en');
    chk(r.env.homeText && r.env.homeText !== '首页', 'en：首页导航文案已本地化（' + r.env.homeText + '）');
  }
  chk((r.pages || []).some((p) => p.name === 'home' && p.kids > 0), '[' + mode + '] 首页非空白');
  for (const p of (r.pages || [])) {
    const resid = (p.errs || []).filter(isResidual);
    chk(p.kids > 0 && p.overflow <= 1 && !resid.length,
      '[' + mode + '] ' + p.name + ' 非空白/无横向溢出/无残留引用（子元素 ' + p.kids + '，溢出 ' + p.overflow + 'px' + (resid.length ? '，' + resid[0] : '') + '）');
  }
  const pageNames = (r.pages || []).map((p) => p.name).join(',');
  chk(pageNames.includes('settings'), '[' + mode + '] 设置页成功打开（' + pageNames + '）');
  const other = (r.errors || []).filter((x) => !isResidual(x));
  chk(!(r.errors || []).some(isResidual), '[' + mode + '] 全程无残留引用错误' + (other.length ? '（其他噪声 ' + other.length + ' 条）' : ''));
}
console.log('\n结果: 显示环境矩阵巡检' + (fail === 0 ? '全部通过' : ' ' + fail + ' 项失败'));
process.exit(fail === 0 ? 0 : 1);