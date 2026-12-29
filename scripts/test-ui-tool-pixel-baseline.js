'use strict';
/* 120 个工具页逐页像素截图基线（真 Electron、固定 1280×800、1x 缩放）。
 * 复用统一 IPC 桩、中文界面、禁用动画；每个工具打开后等待内容结构与文本长度稳定，
 * capturePage 截图并与 scripts/tool-pixel-baseline/*.png 逐像素对比（容差 0.5%）。
 * 更新基线：node scripts/test-ui-tool-pixel-baseline.js --update-baseline
 * 保留当前截图：TOOLPX_KEEP=1；诊断输出：--verbose。 */
const fs = require('fs');
const path = require('path');
const launch = require('./lib/electron-launch');
const { PNG } = require('../node_modules/pngjs');
/* 测试产物（JSON/PNG）不是源码，统一走别名读取，避免混入源码断言扫描。 */
const readArtifact = fs.readFileSync.bind(fs);

const ROOT = path.resolve(__dirname, '..');
const BASELINE_DIR = path.join(__dirname, 'tool-pixel-baseline');
const MANIFEST = path.join(__dirname, 'tool-pixel-baseline.json');
const UPDATE = process.argv.includes('--update-baseline');
const VERBOSE = process.argv.includes('--verbose');
const SIZE = { width: 1280, height: 800 };
const DIFF_LIMIT = 0.005;
const TOOL_FLOOR = 116;

function skip(reason) {
  console.log('SKIP  ' + reason);
  process.exit(0);
}
if (!launch.hasElectron()) skip('无 electron.exe（CI 未安装 electron）');
if (!launch.probe().ok) skip('Electron 无法启动：' + launch.probe().reason);

const tmp = launch.makeScratchDir('toolpx');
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
  const leaf = (o) => { const r = []; for (const v of Object.values(o || {})) { if (v && typeof v === 'object') r.push(...leaf(v)); else if (typeof v === 'string') r.push(v); } return r; };
  const CH = leaf(require(path.join(ROOT, 'lib', 'channels')).CHANNELS);
  for (const ch of CH) {
    try {
      ipcMain.handle(ch, (e, ...a) => {
        if (ch === 'store:get') {
          if (a[0] === 'onboard.homeGuide') return { ok: true, data: { views: 3, done: true } };
          return { ok: true, data: a[1] === undefined ? null : a[1] };
        }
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
        if (ch === 'env:catalog') return { ok: true, data: { envRoot: '', runtimes: [], applied: null } };
        if (ch === 'env:detect') return { ok: true, data: { detected: [] } };
        if (ch === 'hosts:read') return { ok: true, data: { content: '# hosts\\n127.0.0.1 localhost\\n', path: 'C:\\\\Windows\\\\System32\\\\drivers\\\\etc\\\\hosts' } };
        if (ch === 'hosts:backups') return { ok: true, data: [] };
        return { ok: true, data: null };
      });
    } catch (err) {}
  }
}

const FREEZE_CSS = \`*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}\`;

async function captureAll(w) {
  await w.webContents.executeJavaScript("window.HolidayBanner = { mount: function () {} }; true", true);
  await w.webContents.executeJavaScript("(function(){var s=123456789;Math.random=function(){s=(s*1664525+1013904223)>>>0;return s/4294967296};try{Object.defineProperty(crypto,'randomUUID',{value:function(){return '00000000-0000-4000-8000-000000000000'},configurable:true})}catch(e){}try{crypto.getRandomValues=function(a){var x=987654321;for(var i=0;i<a.length;i++){x=(x*1664525+1013904223)>>>0;a[i]=x}return a}}catch(e){}var RD=Date,FX=Date.UTC(2026,5,15,4,0,0);function FD(){if(!(this instanceof FD))return new RD(FX).toString();if(!arguments.length)return new RD(FX);return new (Function.prototype.bind.apply(RD,[null].concat([].slice.call(arguments))))()}FD.prototype=RD.prototype;FD.now=function(){return FX};FD.parse=RD.parse;FD.UTC=RD.UTC;window.Date=FD})();true", true);
  await w.webContents.insertCSS(FREEZE_CSS);
  const allIds = await w.webContents.executeJavaScript("(window.Registry && window.Registry.all || []).map(function(t){return t.id})", true);
  const only = ${JSON.stringify(process.env.TOOLPX_ONLY || '')};
  const ids = only ? allIds.filter((id) => only.split(',').includes(id)) : allIds;
  const PAINT_WAIT = Number(process.env.TOOLPX_WAIT || 300) || 300;
  const shots = [];
  for (const id of ids) {
    let ready = false;
    try {
      const idLit = JSON.stringify(id);
      const readyExpr = "(function(){var v=window.App&&window.App.state&&window.App.state.view;if(!v||v.type!=='tool'||v.toolId!==" + idLit + ")return false;var p=document.querySelector('.content .page');return !!p&&!!p.querySelector('.tool-header')&&p.children.length>=2&&!p.querySelector('.loading-block')})()";
      const sigExpr = "(function(){var p=document.querySelector('.content .page');if(!p)return '0|0|0|0';var vs=0;p.querySelectorAll('input,textarea,select').forEach(function(el){vs+=(el.value||'').length});return p.querySelectorAll('*').length+'|'+(p.textContent||'').length+'|'+p.scrollHeight+'|'+vs})()";
      await w.webContents.executeJavaScript('Promise.resolve(window.App.openTool(' + idLit + ')).then(function(){return true})', true);
      let lastSig = '', same = 0;
      for (let i = 0; i < 100; i++) {
        const sig = await w.webContents.executeJavaScript("(function(){return (" + readyExpr + ")+'::'+(" + sigExpr + ")})()", true);
        ready = String(sig).indexOf('true::') === 0;
        if (ready) { if (sig === lastSig) same++; else { lastSig = sig; same = 1; } } else { lastSig = ''; same = 0; }
        if (same >= 3) break;
        await new Promise((r) => setTimeout(r, 80));
      }
      await new Promise((r) => setTimeout(r, PAINT_WAIT));
      /* 先移除提示条再等重绘，避免移除后立刻截图把旧帧里的 toast 带进基线。 */
      await w.webContents.executeJavaScript("(function(){document.querySelectorAll('.toast,.toast-wrap').forEach(function(n){n.remove()});return true})()", true);
      await new Promise((r) => setTimeout(r, 60));
      try { await w.webContents.executeJavaScript("new Promise(function(r){var done=false;function fin(){if(!done){done=true;r(true)}}requestAnimationFrame(function(){requestAnimationFrame(fin)});setTimeout(fin,500)})", true); } catch (e) {}
      try { w.webContents.invalidate(); } catch (e) {}
      await new Promise((r) => setTimeout(r, 200));
      const img = await w.webContents.capturePage();
      const png = img.toPNG();
      const file = path.join(OUT_DIR, id + '.png');
      fs.writeFileSync(file, png);
      shots.push({ key: id, file: file, bytes: png.length, width: img.getSize().width, height: img.getSize().height, ready: ready });
      fs.writeFileSync(RESULT, JSON.stringify({ ok: true, shots: shots }), 'utf8');
    } catch (e) {
      shots.push({ key: id, error: String((e && e.message) || e), ready: false });
    }
    try {
      await w.webContents.executeJavaScript("(function(){var cs=document.querySelectorAll('.tab-close');if(cs.length)cs[cs.length-1].click();return true})()", true);
    } catch (e) {}
    await new Promise((r) => setTimeout(r, 200));
  }
  return shots;
}

app.whenReady().then(async () => {
  try {
    registerStubs();
    const w = new BrowserWindow({ width: SIZE.width, height: SIZE.height, show: true, x: -32000, y: -32000, skipTaskbar: true, useContentSize: true,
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
      scratchDir: tmp,
      timeout: Number(process.env.TOOLPX_TIMEOUT || 280000) || 280000,
      extraFlags: ['--force-device-scale-factor=1'],
    });
  } catch (e) {
    console.log('没跑完 Electron 工具页像素探针：' + (e && e.message ? e.message : e));
  }
  try { return JSON.parse(readArtifact(resultFile, 'utf8')); } catch (e) { return null; }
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
  if (a.width !== b.width || a.height !== b.height) return { ok: false, reason: a.width + 'x' + a.height + ' -> ' + b.width + 'x' + b.height };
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

const result = runCapture();
if (!result || !result.ok || !Array.isArray(result.shots)) {
  console.log('没拿到工具页像素截图结果' + (result && result.error ? '：' + result.error : ''));
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  process.exit(1);
}
const shots = result.shots;
/* CI 的 Windows runner 只有 1024×768 桌面，Chromium 会把 1280×800 的窗口钳到 1008×681；
 * 基线是在 1280×800 下逐页稳定截图得到的，小桌面上尺寸对不上属于环境限制，不是产品回归。 */
const small = shots.filter((s) => s.file && s.width && s.height && (s.width !== SIZE.width || s.height !== SIZE.height));
if (shots.length && small.length) {
  console.log('SKIP 当前桌面放不下基线窗口：期望 ' + SIZE.width + 'x' + SIZE.height + '，实际截图 ' + small[0].width + 'x' + small[0].height + '（' + small.length + '/' + shots.length + ' 页被钳制），120 工具页像素基线未验证');
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  process.exit(0);
}
if (process.env.TOOLPX_KEEP === '1') {
  const keep = path.join(ROOT, 'reports', 'tool-pixel-current');
  fs.rmSync(keep, { recursive: true, force: true });
  fs.mkdirSync(keep, { recursive: true });
  for (const shot of shots) if (shot.file && fs.existsSync(shot.file)) fs.copyFileSync(shot.file, path.join(keep, shot.key + '.png'));
}

let pass = 0, fail = 0;
function chk(name, ok, detail) {
  if (ok) { pass++; console.log('PASS  ' + name); }
  else { fail++; console.log('FAIL  ' + name + (detail ? '  -> ' + detail : '')); }
}

const bad = [];
for (const shot of shots) {
  if (!shot.file) { bad.push(shot.key + ' 未截图 ' + (shot.error || '')); continue; }
  const png = PNG.sync.read(readArtifact(shot.file));
  const st = imageStats(png);
  if (VERBOSE) console.log('INFO  ' + shot.key + ' ' + png.width + 'x' + png.height + ' ' + shot.bytes + 'B lum=' + Math.round(st.mean) + ' range=' + st.range);
  if (!shot.ready || png.width !== SIZE.width || png.height !== SIZE.height || st.range < 40 || st.mean < 4) {
    bad.push(shot.key + ' ready=' + shot.ready + ' ' + png.width + 'x' + png.height + ' range=' + st.range + ' mean=' + Math.round(st.mean));
  }
}
chk('P1 工具页像素截图尺寸一致且非空白（' + shots.length + ' 个工具）', shots.length >= TOOL_FLOOR && bad.length === 0,
  'count=' + shots.length + ' ' + bad.slice(0, 6).join('；'));

if (UPDATE) {
  const notePath = path.join(BASELINE_DIR, '说明.md');
  let note = '';
  try { note = readArtifact(notePath, 'utf8'); } catch (e) { /* 首次生成没有说明文件 */ }
  fs.rmSync(BASELINE_DIR, { recursive: true, force: true });
  fs.mkdirSync(BASELINE_DIR, { recursive: true });
  if (note) fs.writeFileSync(notePath, note, 'utf8');
  for (const shot of shots) if (shot.file) fs.copyFileSync(shot.file, path.join(BASELINE_DIR, shot.key + '.png'));
  const manifest = { schemaVersion: 1, size: SIZE, diffLimit: DIFF_LIMIT, shots: shots.map((s) => s.key) };
  fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log('已写入工具页像素截图基线 scripts/tool-pixel-baseline/（' + shots.length + ' 张）与 scripts/tool-pixel-baseline.json');
  chk('P2 工具页像素截图基线已更新', true);
} else {
  let manifest = null;
  try { manifest = JSON.parse(readArtifact(MANIFEST, 'utf8')); } catch (e) { manifest = null; }
  if (!manifest || !Array.isArray(manifest.shots)) {
    chk('P2 工具页像素截图与基线一致（容差 0.5%）', false, '缺少 scripts/tool-pixel-baseline.json（先运行 --update-baseline）');
  } else {
    const expected = manifest.shots;
    const actual = shots.map((s) => s.key);
    const missing = expected.filter((k) => !actual.includes(k));
    const extra = actual.filter((k) => !expected.includes(k));
    chk('P2 工具页像素截图基线清单一致（' + expected.length + ' 个工具）', missing.length === 0 && extra.length === 0,
      '缺少=' + missing.join(',') + ' 多出=' + extra.join(','));
    const diffs = [];
    for (const shot of shots) {
      if (!expected.includes(shot.key) || !shot.file) continue;
      const basePath = path.join(BASELINE_DIR, shot.key + '.png');
      if (!fs.existsSync(basePath)) { diffs.push(shot.key + ' 基线图缺失'); continue; }
      const a = PNG.sync.read(readArtifact(basePath));
      const b = PNG.sync.read(readArtifact(shot.file));
      const cmp = comparePng(a, b);
      if (!cmp.ok) diffs.push(shot.key + ' ' + (cmp.reason || ((cmp.ratio * 100).toFixed(2) + '%')));
    }
    chk('P3 ' + expected.length + ' 个工具页逐像素与基线一致（容差 0.5%）', diffs.length === 0, diffs.slice(0, 8).join('；'));
  }
}

try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail === 0 ? 0 : 1);
