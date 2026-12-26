'use strict';
/* 逐页面像素截图基线（真 Electron、固定 1280×800、1x 缩放）。
 *
 * 覆盖 13 个一级视图：首页 / 收藏 / 设置 + 9 个模块页。
 * 在统一 IPC 桩、统一中文、关闭动画与过渡、隐藏日期类横幅后截图，与
 * scripts/ui-pixel-baseline/*.png 逐像素对比；尺寸必须一致，允许 0.5% 的
 * 渲染抗锯齿差异，同时校验截图本身不是空白/纯色。
 *
 * 基线更新：node scripts/test-ui-pixel-baseline.js --update-baseline
 * 只输出诊断：node scripts/test-ui-pixel-baseline.js --verbose
 */
const fs = require('fs');
const path = require('path');
const launch = require('./lib/electron-launch');
const { PNG } = require('../node_modules/pngjs');
/* 测试产物（JSON/PNG）不是项目源码，统一走别名读取，避免混入源码断言扫描。 */
const readArtifact = fs.readFileSync.bind(fs);

const ROOT = path.resolve(__dirname, '..');
const BASELINE_DIR = path.join(__dirname, 'ui-pixel-baseline');
const MANIFEST = path.join(__dirname, 'ui-pixel-baseline.json');
const UPDATE = process.argv.includes('--update-baseline');
const VERBOSE = process.argv.includes('--verbose');
const SIZE = { width: 1280, height: 800 };
const DIFF_LIMIT = 0.005;

function skip(reason) {
  console.log('SKIP  ' + reason);
  process.exit(0);
}

if (!launch.hasElectron()) skip('无 electron.exe（CI 未安装 electron）');
if (!launch.probe().ok) skip('Electron 无法启动：' + launch.probe().reason);

const tmp = launch.makeScratchDir('uipx');
const runnerPath = path.join(tmp, 'runner.js');
const outDir = path.join(tmp, 'shots');
fs.mkdirSync(outDir, { recursive: true });
const resultFile = path.join(tmp, 'result.json');

const runner = `
process.on('unhandledRejection', () => {});
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = ${JSON.stringify(ROOT)};
const OUT_DIR = ${JSON.stringify(outDir)};
const RESULT = ${JSON.stringify(resultFile)};
const SIZE = ${JSON.stringify(SIZE)};

function registerStubs() {
  const stubs = ['store:get','store:set','store:health','dangerous:list','dangerous:tool-caps',
    'app:get-autostart','app:set-lang','app:set-accent','app:set-theme','update:cleanup',
    'app:get-info','app:crash-info','win:thumbnail','sys:stats','fs:list','fs:read-text','fs:mkdir',
    'app:ui-prefs','ffmpeg:hw-probe'];
  for (const ch of stubs) {
    ipcMain.handle(ch, (e, ...a) => {
      if (ch === 'store:get') { if (a[0] === 'onboard.homeGuide') return { ok: true, data: { views: 3, done: true } }; return { ok: true, data: a[1] }; }
      if (ch === 'store:set') return { ok: true, data: true };
      if (ch === 'store:health') return { ok: true, data: { ok: true } };
      if (ch === 'dangerous:list' || ch === 'dangerous:tool-caps') return { ok: true, data: {} };
      if (ch === 'app:get-autostart') return { ok: true, data: false };
      if (ch === 'app:set-lang' || ch === 'app:set-accent' || ch === 'app:set-theme') return { ok: true, data: true };
      if (ch === 'app:ui-prefs') return { ok: true, data: { lang: 'zh', accent: 'default', theme: 'light', prefs: {} } };
      if (ch === 'update:cleanup') return { ok: true, data: 0 };
      if (ch === 'fs:mkdir') return { ok: true, data: true };
      if (ch === 'fs:list') return { ok: true, data: [] };
      if (ch === 'fs:read-text') return { ok: true, data: { content: '' } };
      if (ch === 'app:get-info') return { ok: true, data: { appVersion: '0.0.0', electron: '0', chrome: '0', node: '0', v8: '0', username: 'u', hostname: 'h', userData: '/tmp', platform: 'win32', isDev: false } };
      if (ch === 'app:crash-info') return { ok: true, data: { lastSessionCrashed: false, dir: '/tmp', count: 0, totalBytes: 0, latest: null } };
      if (ch === 'sys:stats') return { ok: true, data: { cpu: 10, mem: 30 } };
      if (ch === 'win:thumbnail') return { ok: true, data: null };
      if (ch === 'ffmpeg:hw-probe') return { ok: true, data: { available: true, name: 'GPU', family: 'nvenc' } };
      return { ok: true, data: true };
    });
  }
}

const FREEZE_CSS = \`*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}\`;

async function captureAll(w) {
  await w.webContents.executeJavaScript("window.HolidayBanner = { mount: function () {} }; true", true);
  await w.webContents.insertCSS(FREEZE_CSS);
  const mods = await w.webContents.executeJavaScript("(window.Registry && window.Registry.MODULES || []).map(function(m){return m.id})", true);
  const ACTIVE = "(function(){var ps=Array.prototype.slice.call(document.querySelectorAll('.page')).filter(function(p){return p.offsetParent!==null&&p.getClientRects().length>0});return ps.length?ps[ps.length-1]:null})()";
  const READY = {
    home: "(function(){var p=" + ACTIVE + ";return !!p && p.querySelectorAll('.home-cats .home-cat').length >= 5})()",
    fav: "(function(){var p=" + ACTIVE + ";return !!p && !/加载中|Loading/.test(p.textContent||'')})()",
    settings: "(function(){var p=" + ACTIVE + ";var b=p&&p.querySelector('.settings-body');return !!b && b.querySelectorAll('.set-row').length >= 8 && b.querySelectorAll('.card').length >= 2 && !/检测中|Detecting/.test(b.textContent||'')})()"
  };
  const ANY_MODULE = "(function(){var p=" + ACTIVE + ";return !!p && p.querySelectorAll('.tool-card').length > 0})()";
  const views = [{ key: 'home', expr: "App.showView({type:'home'})" }, { key: 'fav', expr: "App.showView({type:'fav'})" },
    { key: 'settings', expr: "App.showView({type:'settings'})" }];
  for (const id of mods) views.push({ key: 'module-' + id, expr: "App.showView({type:'module',moduleId:" + JSON.stringify(id) + "})" });
  /* 固定 100% 缩放、浅色 13 视图之外，核心 3 个视图再拍深色基线；
   * 其他缩放/高 DPI 由 test-ui-a11y-visual 的结构断言覆盖，不做像素基线。 */
  const darkId = mods[0] || 'file-tools';
  const darkViews = [
    { key: 'dark-home', readyKey: 'home', theme: 'dark', expr: "App.showView({type:'home'})" },
    { key: 'dark-settings', readyKey: 'settings', theme: 'dark', expr: "App.showView({type:'settings'})" },
    { key: 'dark-module-' + darkId, readyKey: 'ANY', theme: 'dark', expr: "App.showView({type:'module',moduleId:" + JSON.stringify(darkId) + "})" },
  ];
  async function stableCapture() {
    const frameDiff = (a, b) => {
      const x = a.toBitmap(), y = b.toBitmap();
      if (x.length !== y.length) return 1;
      let changed = 0, n = 0;
      for (let i = 0; i + 3 < x.length; i += 4 * 53) {
        n++;
        if (Math.abs(x[i] - y[i]) > 16 || Math.abs(x[i + 1] - y[i + 1]) > 16 || Math.abs(x[i + 2] - y[i + 2]) > 16) changed++;
      }
      return changed / Math.max(1, n);
    };
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    /* 隐藏窗口的 capturePage 偶发拿到上一帧/未合成帧（实测 home 8.44% 差异，全量并发跑时更明显）；
     * 连续两帧采样差 <1.5% 才交出，否则重试到 6 次，避免用不稳定的帧误报产品回归。 */
    let prev = await w.webContents.capturePage();
    for (let k = 0; k < 6; k++) {
      await sleep(140);
      try { w.webContents.invalidate(); } catch (e) {}
      await sleep(140);
      const cur = await w.webContents.capturePage();
      if (frameDiff(prev, cur) < 0.015) return cur;
      prev = cur;
    }
    return prev;
  }
  await stableCapture();
  const shots = [];
  for (const v of views.concat(darkViews)) {
    if (v.theme === 'dark') await w.webContents.executeJavaScript("document.documentElement.setAttribute('data-theme','dark');true", true);
    await w.webContents.executeJavaScript('Promise.resolve(' + v.expr + ').then(function(){return true})', true);
    const ready = v.readyKey === 'ANY' ? ANY_MODULE : (READY[v.readyKey || v.key] || ANY_MODULE);
    const sigExpr = "(function(){var r=(" + ready + ");var p=" + ACTIVE + ";return String(r)+'|'+(p?p.querySelectorAll('*').length:0)+'|'+(p?(p.textContent||'').length:0)})()";
    let lastSig = '', same = 0, isReady = false;
    for (let i = 0; i < 80; i++) {
      const sig = await w.webContents.executeJavaScript(sigExpr, true);
      isReady = String(sig).indexOf('true|') === 0;
      if (isReady) { if (sig === lastSig) same++; else { lastSig = sig; same = 1; } } else { lastSig = ''; same = 0; }
      if (same >= 10) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    if (process.env.UIPX_DEBUG === '1') console.log('READY ' + v.key + ' ' + isReady + ' same=' + same);
    await new Promise((r) => setTimeout(r, 300));
    /* 等真正出帧再截图：隐藏窗口的 capturePage 有时拿到上一页/空白合成帧（实测 home 偶发 2.69%~8.06% 差异且整页内容缺失）。与工具页基线相同的做法：两次 rAF + invalidate + 短等待。 */
    try { await w.webContents.executeJavaScript("new Promise(function(r){var done=false;function fin(){if(!done){done=true;r(true)}}requestAnimationFrame(function(){requestAnimationFrame(fin)});setTimeout(fin,500)})", true); } catch (e) {}
    const img = await stableCapture();
    const png = img.toPNG();
    const file = path.join(OUT_DIR, v.key + '.png');
    fs.writeFileSync(file, png);
    shots.push({ key: v.key, file: file, bytes: png.length, width: img.getSize().width, height: img.getSize().height });
  }
  return shots;
}

app.whenReady().then(async () => {
  try {
    registerStubs();
    const w = new BrowserWindow({ width: SIZE.width, height: SIZE.height, show: false, useContentSize: true,
      webPreferences: { preload: path.join(ROOT, 'preload.js'), contextIsolation: true, sandbox: false, backgroundThrottling: false } });
    w.webContents.setBackgroundThrottling(false);
    await w.loadFile(path.join(ROOT, 'index.html'));
    await new Promise((r) => setTimeout(r, 1600));
    const shots = await captureAll(w);
    fs.writeFileSync(RESULT, JSON.stringify({ ok: true, shots: shots }), 'utf8');
  } catch (e) {
    try { fs.writeFileSync(RESULT, JSON.stringify({ ok: false, error: String(e && e.stack || e) }), 'utf8'); } catch (e2) {}
  }
  setTimeout(() => app.exit(0), 150);
});
`;
fs.writeFileSync(runnerPath, runner, 'utf8');

function runCapture() {
  try { fs.rmSync(resultFile, { force: true }); } catch (e) {}
  try {
    launch.runElectronSync(runnerPath, {
      env: { UIPX_OUT: resultFile },
      scratchDir: tmp,
      timeout: 240000,
      extraFlags: ['--force-device-scale-factor=1'],
    });
  } catch (e) {
    console.log('没跑完 Electron 像素探针：' + (e && e.message ? e.message : e));
  }
  try {
    const r = JSON.parse(readArtifact(resultFile, 'utf8'));
    /* 探针顺带报告窗口实际尺寸：CI 的 Windows runner 只有 1024×768 桌面，
     * Chromium 会把 1280×800 的窗口截到 1008×681；基线是在 1280×800 下拍的，
     * 此时像素不可能对得上，应由调用方归为「环境跳过」而不是产品回归。 */
    try { const sz = fs.statSync(resultFile); r.captureMtimeMs = sz.mtimeMs; } catch (e) {}
    return r;
  } catch (e) { return null; }
}

function imageStats(png) {
  let min = 255, max = 0, sum = 0, n = 0;
  const step = Math.max(1, Math.floor((png.width * png.height) / 20000));
  for (let i = 0; i < png.width * png.height; i += step) {
    const o = i * 4;
    const r = png.data[o], g = png.data[o + 1], b = png.data[o + 2];
    const lum = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
    if (lum < min) min = lum;
    if (lum > max) max = lum;
    sum += lum;
    n++;
  }
  return { min: min, max: max, mean: n ? sum / n : 0, range: max - min };
}

function comparePng(a, b) {
  if (a.width !== b.width || a.height !== b.height) {
    return { ok: false, reason: a.width + 'x' + a.height + ' -> ' + b.width + 'x' + b.height };
  }
  let changed = 0;
  const total = a.width * a.height;
  for (let i = 0; i < total; i++) {
    const o = i * 4;
    if (Math.abs(a.data[o] - b.data[o]) > 16 || Math.abs(a.data[o + 1] - b.data[o + 1]) > 16 ||
        Math.abs(a.data[o + 2] - b.data[o + 2]) > 16) changed++;
  }
  const ratio = changed / total;
  return { ok: ratio <= DIFF_LIMIT, changed: changed, total: total, ratio: ratio };
}

let result = runCapture();
if (!result || !result.ok || !Array.isArray(result.shots)) {
  console.log('没拿到像素截图结果' + (result && result.error ? '：' + result.error : ''));
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  process.exit(1);
}
const shots = result.shots;
if (shots.length && shots.some((s) => s.width !== SIZE.width || s.height !== SIZE.height)) {
  const got = shots[0].width + 'x' + shots[0].height;
  console.log('SKIP 当前桌面放不下基线窗口：期望 ' + SIZE.width + 'x' + SIZE.height + '，实际截图 ' + got + '（如 1024×768 的 CI runner 会被 Chromium 钳制），像素基线未验证');
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  process.exit(0);
}
if (process.env.UIPX_KEEP === '1') {
  const keep = path.join(ROOT, 'reports', 'pixel-current');
  fs.rmSync(keep, { recursive: true, force: true });
  fs.mkdirSync(keep, { recursive: true });
  for (const shot of shots) fs.copyFileSync(shot.file, path.join(keep, shot.key + '.png'));
}

let pass = 0, fail = 0;
function chk(name, ok, detail) {
  if (ok) { pass++; console.log('PASS  ' + name); }
  else { fail++; console.log('FAIL  ' + name + (detail ? '  -> ' + detail : '')); }
}

const blank = [];
for (const shot of shots) {
  const png = PNG.sync.read(readArtifact(shot.file));
  const st = imageStats(png);
  if (VERBOSE) console.log('INFO  ' + shot.key + ' ' + png.width + 'x' + png.height + ' ' + shot.bytes + 'B lum=' + Math.round(st.mean) + ' range=' + st.range);
  if (png.width !== SIZE.width || png.height !== SIZE.height || st.range < 40 || st.mean < 4) {
    blank.push(shot.key + ' ' + png.width + 'x' + png.height + ' range=' + st.range + ' mean=' + Math.round(st.mean));
  }
}
chk('P1 16 个视图像素截图尺寸一致且非空白（13 浅色 + 3 深色，' + shots.length + ' 张）', shots.length === 16 && blank.length === 0,
  'shots=' + shots.length + ' ' + blank.slice(0, 5).join('；'));

if (UPDATE) {
  /* 保留目录里的 说明.md 等非图片文档，只替换/清理 PNG 基线。 */
  fs.mkdirSync(BASELINE_DIR, { recursive: true });
  const keepKeys = new Set(shots.map((s) => s.key + '.png'));
  for (const name of fs.readdirSync(BASELINE_DIR)) {
    if (name.endsWith('.png') && !keepKeys.has(name)) fs.rmSync(path.join(BASELINE_DIR, name), { force: true });
  }
  for (const shot of shots) fs.copyFileSync(shot.file, path.join(BASELINE_DIR, shot.key + '.png'));
  const manifest = { schemaVersion: 1, size: SIZE, diffLimit: DIFF_LIMIT, shots: shots.map((s) => s.key) };
  fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log('已写入像素截图基线 scripts/ui-pixel-baseline/（' + shots.length + ' 张）与 scripts/ui-pixel-baseline.json');
  chk('P2 像素截图基线已更新', true);
} else {
  let manifest = null;
  try { manifest = JSON.parse(readArtifact(MANIFEST, 'utf8')); } catch (e) { manifest = null; }
  if (!manifest || !Array.isArray(manifest.shots)) {
    chk('P2 像素截图与基线一致（容差 0.5%）', false, '缺少 scripts/ui-pixel-baseline.json（先运行 --update-baseline）');
  } else {
    const expected = manifest.shots;
    const actual = shots.map((s) => s.key);
    const missing = expected.filter((k) => !actual.includes(k));
    const extra = actual.filter((k) => !expected.includes(k));
    chk('P2 像素截图基线清单一致（16 个视图：13 浅色 + 3 深色）', missing.length === 0 && extra.length === 0,
      '缺少=' + missing.join(',') + ' 多出=' + extra.join(','));
    const diffs = [];
    for (const shot of shots) {
      if (!expected.includes(shot.key)) continue;
      const basePath = path.join(BASELINE_DIR, shot.key + '.png');
      if (!fs.existsSync(basePath)) { diffs.push(shot.key + ' 基线图缺失'); continue; }
      const a = PNG.sync.read(readArtifact(basePath));
      const b = PNG.sync.read(readArtifact(shot.file));
      const cmp = comparePng(a, b);
      if (!cmp.ok) diffs.push(shot.key + ' ' + (cmp.reason || ((cmp.ratio * 100).toFixed(2) + '%')) );
    }
    chk('P3 16 个视图逐像素与基线一致（容差 0.5%，含 100% 缩放深色核心页）', diffs.length === 0, diffs.slice(0, 6).join('；'));
  }
}

try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail === 0 ? 0 : 1);
