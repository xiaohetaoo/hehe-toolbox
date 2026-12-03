'use strict';
/* 把渲染出的 PNG 打包成 .ico，并准备 AppxAssets 目录。
 *
 * ICO 格式：头(6 字节) + N 个目录项(每个 16 字节) + 各 PNG 数据。
 * 现代 ICO 允许直接嵌 PNG（Vista+），不必转 BMP，体积更小。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, '.tmp-icon');

/* ---- ① 多尺寸 .ico ---- */
function buildIco(files) {
  const items = files.map((f) => {
    const data = fs.readFileSync(f.path);
    return { data, w: f.w, h: f.h };
  });

  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);          /* reserved */
  header.writeUInt16LE(1, 2);          /* type = icon */
  header.writeUInt16LE(items.length, 4);

  const dirs = Buffer.alloc(16 * items.length);
  let offset = 6 + 16 * items.length;

  items.forEach((it, i) => {
    const o = i * 16;
    dirs[o] = it.w >= 256 ? 0 : it.w;       /* 256 记作 0 */
    dirs[o + 1] = it.h >= 256 ? 0 : it.h;
    dirs[o + 2] = 0;                        /* 调色板数 */
    dirs[o + 3] = 0;                        /* reserved */
    dirs.writeUInt16LE(1, o + 4);           /* planes */
    dirs.writeUInt16LE(32, o + 6);          /* bpp */
    dirs.writeUInt32LE(it.data.length, o + 8);
    dirs.writeUInt32LE(offset, o + 12);
    offset += it.data.length;
  });

  return Buffer.concat([header, dirs, ...items.map((i) => i.data)]);
}

const icoFiles = [
  { path: path.join(OUT, 'ico-16.png'), w: 16, h: 16 },
  { path: path.join(OUT, 'ico-24.png'), w: 24, h: 24 },
  { path: path.join(OUT, 'ico-32.png'), w: 32, h: 32 },
  { path: path.join(OUT, 'ico-48.png'), w: 48, h: 48 },
  { path: path.join(OUT, 'ico-64.png'), w: 64, h: 64 },
  { path: path.join(OUT, 'ico-128.png'), w: 128, h: 128 },
  { path: path.join(OUT, 'ico-256.png'), w: 256, h: 256 },
];

const ico = buildIco(icoFiles);
const icoPath = path.join(OUT, 'icon.ico');
fs.writeFileSync(icoPath, ico);
console.log('✓ icon.ico  ' + icoFiles.length + ' 个尺寸  ' + (ico.length / 1024).toFixed(1) + ' KB');

/* ---- ② 主 PNG（256 与 1024） ---- */
fs.copyFileSync(path.join(OUT, 'ico-256.png'), path.join(OUT, 'icon.png'));
console.log('✓ icon.png   256x256');

/* 1024 主图（给以后用） */
fs.copyFileSync(path.join(OUT, 'Square310x310Logo.scale-200.png'), path.join(OUT, 'icon-620.png'));

/* ---- ③ 验证 ico 结构 ---- */
const b = fs.readFileSync(icoPath);
const cnt = b.readUInt16LE(4);
console.log('\n验证 .ico：');
console.log('  图标数: ' + cnt);
for (let i = 0; i < cnt; i++) {
  const o = 6 + i * 16;
  let w = b[o], h = b[o + 1];
  if (w === 0) w = 256;
  if (h === 0) h = 256;
  const size = b.readUInt32LE(o + 8);
  console.log('  ' + String(w).padStart(3) + 'x' + String(h).padStart(3)
    + '  ' + (size / 1024).toFixed(1).padStart(6) + ' KB');
}

/* ---- ④ 按 MSIX 命名整理 AppxAssets 目录 ---- */
const ASSETS = path.join(OUT, 'AppxAssets');
fs.mkdirSync(ASSETS, { recursive: true });

const NAMES = [
  'Square44x44Logo.png', 'Square44x44Logo.scale-200.png', 'Square44x44Logo.scale-400.png',
  'Square150x150Logo.png', 'Square150x150Logo.scale-200.png', 'Square150x150Logo.scale-400.png',
  'Square310x310Logo.png', 'Square310x310Logo.scale-200.png',
  'Wide310x150Logo.png', 'Wide310x150Logo.scale-200.png',
  'SmallTile.png', 'SmallTile.scale-200.png',
  'LargeTile.png', 'LargeTile.scale-200.png',
  'StoreLogo.png', 'StoreLogo.scale-200.png',
  'LockScreenLogo.png', 'LockScreenLogo.scale-200.png',
  'SplashScreen.png',
];

let copied = 0;
for (const n of NAMES) {
  const src = path.join(OUT, n);
  if (fs.existsSync(src)) { fs.copyFileSync(src, path.join(ASSETS, n)); copied++; }
}
console.log('\n✓ AppxAssets/  ' + copied + ' 个文件');

/* 记录清单 */
fs.writeFileSync(path.join(ASSETS, '说明.md'), [
  '# MSIX 磁贴图标（方案 D：汉字「核」）',
  '',
  '## 为什么有这一套',
  '',
  '微软商店认证失败，政策编号 **10.1.1.11 Inaccurate Representation - Icon**。',
  '报告里的截图是一个**灰色原子符号** —— 那是 Electron 的默认占位图标，',
  '因为原 `assets/icon.ico` 只有 16/32/48/64/128/256 七个尺寸，',
  '**缺少 MSIX 磁贴需要的 44 / 150 / 310 等尺寸**，打包时回退成了默认图标。',
  '',
  '同时政策原文还要求：图标必须能**唯一代表这个产品**、不能像商店里已有应用。',
  '原图标是「空心六边形 + 中心点」—— 科技类应用的通用符号，容易撞。',
  '',
  '## 这一套是什么',
  '',
  '- 图形：汉字「核」，白色，鸿蒙 HarmonyOS Sans SC Bold',
  '- 底色：`#3879FF → #1A60FF → #0B3FD9` 竖向渐变',
  '  （前两个色值是从原 `assets/icon.png` 里精确采样出来的）',
  '- 圆角：短边的 20%',
  '- 字高：短边的 67.2%（光学居中，不是几何居中）',
  '',
  '## 尺寸清单',
  '',
  '| 文件 | 尺寸 | 用途 |',
  '|---|---|---|',
  '| `Square44x44Logo.png` | 44×44 | 应用列表 |',
  '| `Square44x44Logo.scale-200.png` | 88×88 | 200% DPI |',
  '| `Square44x44Logo.scale-400.png` | 176×176 | 400% DPI |',
  '| `Square150x150Logo.png` | 150×150 | 中磁贴 |',
  '| `Square150x150Logo.scale-200.png` | 300×300 | — |',
  '| `Square150x150Logo.scale-400.png` | 600×600 | — |',
  '| `Square310x310Logo.png` | 310×310 | 大磁贴 |',
  '| `Square310x310Logo.scale-200.png` | 620×620 | — |',
  '| `Wide310x150Logo.png` | 310×150 | 宽磁贴 |',
  '| `Wide310x150Logo.scale-200.png` | 620×300 | — |',
  '| `SmallTile.png` | 71×71 | 小磁贴 |',
  '| `SmallTile.scale-200.png` | 142×142 | — |',
  '| `LargeTile.png` | 310×310 | 大磁贴（同 Square310） |',
  '| `LargeTile.scale-200.png` | 620×620 | — |',
  '| `StoreLogo.png` | 50×50 | 商店展示 |',
  '| `StoreLogo.scale-200.png` | 100×100 | — |',
  '| `LockScreenLogo.png` | 24×24 | 锁屏 |',
  '| `LockScreenLogo.scale-200.png` | 48×48 | — |',
  '| `SplashScreen.png` | 620×300 | 启动画面 |',
  '',
  '## 注意：16px 下的可读性',
  '',
  '汉字在 16×16 下笔画会糊在一起（实测能辨形状、但认不清字）。',
  'Windows 应用列表用 44px、任务栏用 32px，这两个尺寸是清楚的。',
  '如果以后发现 16px 场景确实难看，可以单独给 16px 做一个简化版',
  '（比如只留「核」的右半边「亥」，或用一个抽象符号）。',
  '',
  '## 怎么重新生成',
  '',
  '图标是用 Electron（Chromium）渲染的 —— 本机没有 magick / inkscape / sharp，',
  'Electron 是唯一能同时「渲染 SVG」+「用系统已装字体」+「精确截尺寸」的路径。',
  '每个尺寸单独渲染，不是缩放，所以小尺寸不会糊。',
].join('\n'), 'utf8');

console.log('✓ 说明.md');
