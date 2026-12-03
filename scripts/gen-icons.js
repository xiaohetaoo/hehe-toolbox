'use strict';
/* 用 Electron 把图标 SVG 渲染成各种尺寸的 PNG。
 *
 * 【为什么用 Electron】
 * 本机没有 magick / inkscape / rsvg，也没有 sharp/canvas。
 * 但 Electron 自带 Chromium —— 它能渲染 SVG、能用系统已装的鸿蒙字体、
 * 还能精确截指定尺寸的图。这是这里唯一可靠的路径。
 *
 * 【关键：字必须转成路径】
 * 如果保留 <text>，用户机器上没有鸿蒙字体时会回退成别的字体（甚至方块）。
 * 所以先用 Chromium 把字栅格化、再反查轮廓太麻烦 —— 
 * 改用另一条稳妥路线：**直接把渲染结果转成 PNG 位图**（图标本来就是位图）。
 * 每个尺寸都单独渲染，保证该尺寸下清晰，而不是缩放糊掉。
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, '.tmp-icon');
const ELECTRON = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');

/* ---- 尺寸表（微软 AppxManifest 要求 + 常见缩放） ---- */
const SIZES = [
  /* 应用图标 */
  { name: 'Square44x44Logo', px: 44 },
  { name: 'Square44x44Logo.scale-200', px: 88 },
  { name: 'Square44x44Logo.scale-400', px: 176 },
  { name: 'Square150x150Logo', px: 150 },
  { name: 'Square150x150Logo.scale-200', px: 300 },
  { name: 'Square150x150Logo.scale-400', px: 600 },
  { name: 'Square310x310Logo', px: 310 },
  { name: 'Square310x310Logo.scale-200', px: 620 },
  { name: 'Wide310x150Logo', w: 310, px: 150 },
  { name: 'Wide310x150Logo.scale-200', w: 620, px: 300 },
  { name: 'SmallTile', px: 71 },
  { name: 'SmallTile.scale-200', px: 142 },
  { name: 'LargeTile', px: 310 },
  { name: 'LargeTile.scale-200', px: 620 },
  { name: 'StoreLogo', px: 50 },
  { name: 'StoreLogo.scale-200', px: 100 },
  { name: 'LockScreenLogo', px: 24 },
  { name: 'LockScreenLogo.scale-200', px: 48 },
  { name: 'SplashScreen', w: 620, px: 300 },
  /* Windows ico 需要的尺寸 */
  { name: 'ico-16', px: 16 },
  { name: 'ico-24', px: 24 },
  { name: 'ico-32', px: 32 },
  { name: 'ico-48', px: 48 },
  { name: 'ico-64', px: 64 },
  { name: 'ico-128', px: 128 },
  { name: 'ico-256', px: 256 },
];


/* ---- 渲染器 ---- */
const PAGE = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  html,body{margin:0;padding:0;background:transparent}
  #c{display:block}
</style></head><body><canvas id="c"></canvas>
<script>
const { ipcRenderer } = require('electron');

window.render = async (svgText, w, h) => {
  const c = document.getElementById('c');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, w, h);

  const img = new Image();
  const blob = new Blob([svgText], { type: 'image/svg+xml' });
  const url = URL.createObjectURL(blob);

  await new Promise((res, rej) => {
    img.onload = res;
    img.onerror = () => rej(new Error('svg load fail'));
    img.src = url;
  });
  ctx.drawImage(img, 0, 0, w, h);
  URL.revokeObjectURL(url);

  return c.toDataURL('image/png');
};
</script></body></html>`;

const RUNNER = `
'use strict';
const fs = require('fs');
const path = require('path');
const { app, BrowserWindow } = require('electron');

const PAGE = ${JSON.stringify(PAGE)};
const SIZES = ${JSON.stringify(SIZES)};
const OUT = ${JSON.stringify(OUT)};

function svgFor(w, h) {
  const rx = Math.round(Math.min(w, h) * 0.2);
  const fs2 = Math.round(Math.min(w, h) * 0.672);
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h +
    '" viewBox="0 0 ' + w + ' ' + h + '">' +
    '<defs><linearGradient id="g" x1="0" y1="0" x2="0.35" y2="1">' +
    '<stop offset="0" stop-color="#3879FF"/><stop offset="0.55" stop-color="#1A60FF"/>' +
    '<stop offset="1" stop-color="#0B3FD9"/></linearGradient></defs>' +
    '<rect width="' + w + '" height="' + h + '" rx="' + rx + '" fill="url(#g)"/>' +
    '<text x="' + (w / 2) + '" y="' + (h / 2) + '" text-anchor="middle" ' +
    'dominant-baseline="central" font-family="HarmonyOS Sans SC, HarmonyOS Sans, ' +
    'Microsoft YaHei, sans-serif" font-weight="700" font-size="' + fs2 + '" ' +
    'fill="#FFFFFF">核</text></svg>';
}

app.on('ready', async () => {
  const win = new BrowserWindow({
    width: 800, height: 800, show: false,
    webPreferences: { nodeIntegration: true, contextIsolation: false, offscreen: true },
  });

  const htmlPath = path.join(OUT, 'renderer.html');
  fs.writeFileSync(htmlPath, PAGE, 'utf8');
  await win.loadFile(htmlPath);
  await new Promise((r) => setTimeout(r, 400));

  const results = [];
  for (const s of SIZES) {
    const w = s.w || s.px;
    const h = s.px;
    const svg = svgFor(w, h);
    try {
      const dataUrl = await win.webContents.executeJavaScript(
        'window.render(' + JSON.stringify(svg) + ',' + w + ',' + h + ')', true);
      const b64 = dataUrl.split(',')[1];
      const file = path.join(OUT, s.name + '.png');
      fs.writeFileSync(file, Buffer.from(b64, 'base64'));
      results.push({ name: s.name, w, h, bytes: fs.statSync(file).size });
    } catch (e) {
      results.push({ name: s.name, w, h, err: String(e.message || e).slice(0, 80) });
    }
  }

  fs.writeFileSync(path.join(OUT, 'render-result.json'), JSON.stringify(results, null, 1), 'utf8');
  app.quit();
});
`;

fs.writeFileSync(path.join(OUT, '.tmp-render-runner.js'), RUNNER, 'utf8');

/* runner 必须放项目根（Electron 把 app path 当根） */
const runnerPath = path.join(ROOT, '.tmp-render-runner.js');
fs.copyFileSync(path.join(OUT, '.tmp-render-runner.js'), runnerPath);
fs.unlinkSync(path.join(OUT, '.tmp-render-runner.js'));

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
env.HEHE_NOSPLASH = '1';

console.log('=== 渲染 ' + SIZES.length + ' 个尺寸 ===\n');

try {
  execFileSync(ELECTRON, ['--no-sandbox', '--disable-gpu', runnerPath], {
    encoding: 'utf8', timeout: 180000, env, cwd: ROOT, stdio: 'pipe',
  });
} catch (e) {
  console.log('  渲染进程退出：' + String(e.status || e.message));
}

const rep = path.join(OUT, 'render-result.json');
if (fs.existsSync(rep)) {
  const rows = JSON.parse(fs.readFileSync(rep, 'utf8'));
  let ok = 0, bad = 0;
  for (const r of rows) {
    if (r.err) { console.log('  ✗ ' + r.name + '  ' + r.err); bad++; }
    else { console.log('  ✓ ' + r.name.padEnd(32) + r.w + 'x' + r.h
      + '  ' + (r.bytes / 1024).toFixed(1) + ' KB'); ok++; }
  }
  console.log('\n  成功 ' + ok + ' / 失败 ' + bad);
} else {
  console.log('  未产出结果');
}

fs.unlinkSync(runnerPath);
