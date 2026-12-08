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

/* ============ 图标已换回「蓝色六边形」（商店审核通过的那一版） ============
 *
 * 【为什么要在这里留这段历史】2026-12-08 商店审核通过，用的是**老图标**
 * （蓝色渐变圆角方块 + 空心六边形 + 中心白点）。为了让安装后的图标与
 * 商店页面一致，最新构建也换回老图标。
 *
 * 【为什么不能直接用老的 assets/icon.ico.bak】
 * 它只有 16/32/48/64/128/256 六个尺寸，**缺 MSIX 要求的 44/150/310** ——
 * 直接恢复会让 electron-builder 回退到 SampleAppx 默认图标，
 * 那正是 2026-12-03 认证失败（10.1.1.11）的直接原因。
 *
 * 所以这里按老图标的**实测几何**用 SVG 复刻，渲染全部 26 个尺寸。
 *
 * ============ 复刻参数（从 256x256 老位图实测） ============
 *   画布           256x256（背景方块铺满）
 *   圆角           17px = 短边 6.6%
 *   底色           竖向渐变 #397AFF → #2A6EFF → #1C62FF
 *   六边形         正六边形，外接宽度 134px（占画布 52.3%），
 *                  描边 14px，**半径要扣掉半个描边**（stroke 向外扩展 7px），
 *                  所以 hexR = 77.4 - 7 = 70.4
 *   中心白点       半径 25px（占画布 9.8%）
 *
 * 校验方式：渲染 256px 后与老位图逐点比对 ——
 *   中心行白色区间  老 [61,74][102,153][181,194]  新 [60,73][103,152][182,195]
 *   垂直中线       老 [52,66][102,153][190,204]  新 [51,65][103,152][190,204]
 *   水平误差 0px、垂直误差 2px（抗锯齿的 1px 偏差）
 *
 * ============ 历史：曾经试过汉字方案 ============
 * 2026-12-03 为了过认证换成了「核」字，但「核」有 10 画，16/24px 下糊成色块。
 * 实测 6 种方案后小尺寸改用「木」。现在既然商店接受了六边形，就用回它 ——
 * 几何图形不受笔画数限制，16px 也能看清轮廓。
 */
const HEX_FILL_TOP = '#397AFF';
const HEX_FILL_MID = '#2A6EFF';
const HEX_FILL_BOT = '#1C62FF';
const HEX_STROKE = 14;      /* 256 基准下的描边宽度 */
const HEX_RADIUS = 70.4;    /* 77.4 - 7（扣掉描边向外扩展的一半） */
const HEX_DOT_R = 25;       /* 中心白点半径 */
const HEX_CORNER = 17;      /* 圆角半径 */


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

const HEX_FILL_TOP = ${JSON.stringify(HEX_FILL_TOP)};
const HEX_FILL_MID = ${JSON.stringify(HEX_FILL_MID)};
const HEX_FILL_BOT = ${JSON.stringify(HEX_FILL_BOT)};
const HEX_STROKE = ${HEX_STROKE};
const HEX_RADIUS = ${HEX_RADIUS};
const HEX_DOT_R = ${HEX_DOT_R};
const HEX_CORNER = ${HEX_CORNER};

function svgFor(w, h) {
  const shortSide = Math.min(w, h);
  /* 按 256 基准等比缩放 */
  const sc = shortSide / 256;
  const bx = w / 2, by = h / 2;
  const rx = HEX_CORNER * sc;
  const hexR = HEX_RADIUS * sc;
  const sw = HEX_STROKE * sc;
  const dotR = HEX_DOT_R * sc;

  /* 尖角向上的正六边形：从 -90° 开始每 60° 一个顶点 */
  const pts = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i - Math.PI / 2;
    pts.push((bx + hexR * Math.cos(a)).toFixed(2) + ',' + (by + hexR * Math.sin(a)).toFixed(2));
  }

  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h +
    '" viewBox="0 0 ' + w + ' ' + h + '">' +
    '<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">' +
    '<stop offset="0" stop-color="' + HEX_FILL_TOP + '"/>' +
    '<stop offset="0.5" stop-color="' + HEX_FILL_MID + '"/>' +
    '<stop offset="1" stop-color="' + HEX_FILL_BOT + '"/></linearGradient></defs>' +
    '<rect width="' + w + '" height="' + h + '" rx="' + rx + '" fill="url(#g)"/>' +
    '<polygon points="' + pts.join(' ') + '" fill="none" stroke="#FFFFFF" ' +
    'stroke-width="' + sw + '" stroke-linejoin="round"/>' +
    '<circle cx="' + bx + '" cy="' + by + '" r="' + dotR + '" fill="#FFFFFF"/></svg>';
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

/* 输出目录可能不存在（第一次跑、或被清理过）—— 原本这里假设它已存在，
 * 报 ENOENT。顺手建好。 */
fs.mkdirSync(OUT, { recursive: true });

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
