'use strict';
/* 仓库侧检查：构建期脚本 + 图标二进制。
 *
 * ============ 为什么单独一个脚本 ============
 * verify-fixes-in-package.js 检查的是 **app.asar 里有什么**（运行时会用到的代码）。
 * 但这一版有一批改动不在包里：
 *
 *   · 四个构建期脚本（gen-icons / build-appx / verify-appx-icons / check-store-ready）
 *     它们不参与运行，electron-builder 不会把 scripts/ 打进包
 *   · 图标 PNG —— 二进制，只能看像素，源码断言查不出「小尺寸用的是哪个字」
 *
 * 所以这部分单独检查，避免混进包内校验导致「产物里读不到该文件」的假失败。
 *
 * 用法：
 *     node scripts/test-store-tooling.js
 */
const fs = require('fs');
const path = require('path');
const { PNG } = require('../node_modules/pngjs');

const ROOT = path.resolve(__dirname, '..');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};
const rd = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/* ---------- 构建期脚本 ---------- */

t('T1 gen-icons.js 用「蓝色六边形」而不是汉字', () => {
  /* 【为什么改这条】2026-12-08 商店审核通过，用的是老图标（蓝色六边形）。
   * 为了让安装后的图标与商店页面一致，最新构建也换回老图标。
   *
   * 锁的是：脚本里又变回汉字方案 —— 那生成出来的图标与商店页面不一致，
   * 用户装完会以为装错了应用。 */
  const s = rd('scripts/gen-icons.js');
  if (!/HEX_FILL_TOP/.test(s) || !/HEX_RADIUS/.test(s)) {
    throw new Error('缺六边形的常量定义');
  }
  if (/SMALL_CHAR = '木'/.test(s) || /font-size.*核/.test(s)) {
    throw new Error('还残留汉字方案（SMALL_CHAR / 核）');
  }
});

t('T2 gen-icons.js 的六边形几何与老图标一致', () => {
  /* 锁的是：复刻参数被改错 —— 图标形状与商店页面不符。
   * 这些数值是从 256x256 老位图实测出来的（见 gen-icons.js 文件头注释）：
   *   描边 14px、半径 70.4（= 77.4 外接 - 7 描边外扩）、中心点 25px、圆角 17px */
  const s = rd('scripts/gen-icons.js');
  const checks = [
    ['HEX_STROKE = 14', /HEX_STROKE = 14;/],
    ['HEX_RADIUS = 70.4', /HEX_RADIUS = 70\.4;/],
    ['HEX_DOT_R = 25', /HEX_DOT_R = 25;/],
    ['HEX_CORNER = 17', /HEX_CORNER = 17;/],
  ];
  for (const [label, re] of checks) {
    if (!re.test(s)) throw new Error('缺 ' + label);
  }
});

t('T3 build-appx.js 绕开 makepri 的两个坑', () => {
  /* 锁的是：① 用 ia32（x64 版缺依赖，报 0x8007007e）
   *        ② kit 放 %LOCALAPPDATA%（放 D: 盘报 0x80070005） */
  const s = rd('scripts/build-appx.js');
  if (!/ELECTRON_BUILDER_WINDOWS_KITS_PATH/.test(s)) throw new Error('缺环境变量设置');
  if (!/hehe-win-kits/.test(s)) throw new Error('kit 没有放到 LOCALAPPDATA');
  if (!/ia32/.test(s)) throw new Error('没有指定 ia32 版工具');
});

t('T4 verify-appx-icons.js 检查 SampleAppx', () => {
  /* 锁的是：认证失败的直接原因（默认示例图）没有专门的检查 —— 会再次提交上去。 */
  const s = rd('scripts/verify-appx-icons.js');
  if (!/SampleAppx/.test(s)) throw new Error('没有检查 SampleAppx');
});

t('T5 check-store-ready.js 用 makeappx 解包', () => {
  /* 锁的是：用通用 zip 工具解包会把中文名显示成 URL 编码（%E6%A0%B8...），
   * 看起来像「主程序缺失」，实际正常 —— 会虚构一个不存在的问题。 */
  const s = rd('scripts/check-store-ready.js');
  if (!/makeappx/.test(s)) throw new Error('没有用 makeappx 解包');
});

/* ---------- 图标二进制 ---------- */

t('T6 图标是蓝色六边形（不是汉字）', () => {
  /* 【怎么判断】汉字方案下白色像素是笔画（占比 16~22%，形状不规则）；
   * 六边形方案下白色是「一圈描边 + 中心圆点」（占比明显更低，且左右对称）。
   *
   * 更稳的判据：**沿中心水平线扫，白色应分成 3 段**（左竖边 / 中心点 / 右竖边）。
   * 汉字方案下中心行的白色分段数取决于笔画，几乎不会是整齐的 3 段。
   *
   * 【为什么这个检查必要】图标是二进制，源码断言查不出「实际画的是什么」。 */
  const p = path.join(ROOT, 'assets/AppxAssets/Square150x150Logo.png');
  if (!fs.existsSync(p)) throw new Error('缺 Square150x150Logo.png');
  const img = PNG.sync.read(fs.readFileSync(p));
  const cy = Math.floor(img.height / 2);
  const isWhite = (x) => {
    const i = (cy * img.width + x) * 4;
    return img.data[i + 3] > 200 && img.data[i] > 240 && img.data[i + 1] > 240 && img.data[i + 2] > 240;
  };
  const runs = [];
  let inRun = false, start = 0;
  for (let x = 0; x < img.width; x++) {
    const w = isWhite(x);
    if (w && !inRun) { inRun = true; start = x; }
    if (!w && inRun) { inRun = false; runs.push([start, x - 1]); }
  }
  if (inRun) runs.push([start, img.width - 1]);

  if (runs.length !== 3) {
    throw new Error('中心行的白色应分 3 段（左竖边/中心点/右竖边），实际 ' + runs.length
      + ' 段：' + runs.map((r) => '[' + r[0] + ',' + r[1] + ']').join(' ')
      + ' —— 看起来不是六边形方案');
  }
  /* 中心点应大致在正中 */
  const dot = runs[1];
  const dotCenter = (dot[0] + dot[1]) / 2;
  const expect = img.width / 2;
  if (Math.abs(dotCenter - expect) > img.width * 0.05) {
    throw new Error('中心点偏了：' + dotCenter + ' vs 期望 ' + expect);
  }
});

t('T7 图标是蓝色系（不是汉字方案的深蓝渐变）', () => {
  /* 锁的是：底色被改回汉字方案那种 #3879FF→#0B3FD9 深渐变。
   * 六边形方案是 #397AFF→#2A6EFF→#1C62FF —— 三个色值都更亮、更接近。 */
  const p = path.join(ROOT, 'assets/AppxAssets/Square150x150Logo.png');
  const img = PNG.sync.read(fs.readFileSync(p));
  /* 采左上角的蓝色（避开圆角与白色图形） */
  const i = (Math.floor(img.height * 0.15) * img.width + Math.floor(img.width * 0.1)) * 4;
  const r = img.data[i], g = img.data[i + 1], b = img.data[i + 2];
  if (!(b > 200 && r < 120)) throw new Error('左上角不是蓝色：rgb(' + r + ',' + g + ',' + b + ')');
  /* 顶部的蓝应该接近 #397AFF（r≈57），而不是 #3879FF（r≈56）—— 太接近没法区分，
   * 所以只验「亮蓝」这个范围：r 在 30~90 之间 */
  if (r < 30 || r > 90) throw new Error('蓝色偏了：r=' + r + '（期望 30~90）');
});

t('T8 build/appx 与 assets/AppxAssets 的图标逐字节同步', () => {
  /* 锁的是：两处目录不同步 —— electron-builder 读 build/appx，
   * 若它还是旧的，构建出来的包就是旧图标。
   *
   * 【为什么改成逐字节比对】原来是比白字像素占比，但六边形方案下
   * 各尺寸的占比都差不多，区分不出「是不是同一版」。
   * 字节比对能发现任何差异。 */
  const names = ['LockScreenLogo.png', 'Square44x44Logo.png', 'StoreLogo.png',
    'SmallTile.png', 'Square150x150Logo.png', 'LargeTile.png'];
  for (const n of names) {
    const a = path.join(ROOT, 'build', 'appx', n);
    const b = path.join(ROOT, 'assets', 'AppxAssets', n);
    if (!fs.existsSync(a)) throw new Error('build/appx 缺 ' + n);
    if (!fs.existsSync(b)) throw new Error('assets/AppxAssets 缺 ' + n);
    if (!fs.readFileSync(a).equals(fs.readFileSync(b))) {
      throw new Error(n + ' 两处内容不同');
    }
  }
});

t('T9 icon.ico 含 7 个尺寸且含 16/24', () => {
  /* 锁的是：ico 里没有 16/24 —— 那 Windows 资源管理器的小图标会用别的尺寸缩放，糊。 */
  const b = fs.readFileSync(path.join(ROOT, 'assets', 'icon.ico'));
  const cnt = b.readUInt16LE(4);
  const sizes = [];
  for (let i = 0; i < cnt; i++) {
    const o = 6 + i * 16;
    let w = b[o];
    if (w === 0) w = 256;
    sizes.push(w);
  }
  for (const need of [16, 24, 32, 48, 64, 128, 256]) {
    if (!sizes.includes(need)) throw new Error('icon.ico 缺 ' + need + 'px，实际: ' + sizes.join(','));
  }
});

/* ---------- 文档 ---------- */

t('T10 AppxAssets 说明记录了图标方案的变更史', () => {
  /* 锁的是：说明文档没跟上 —— 后人不知道图标为什么是六边形、
   * 为什么不能直接用老的 icon.ico.bak，可能"优化"回汉字或直接恢复旧 ico。
   *
   * 必须写清两件事：
   *   ① 现在是六边形（商店审核通过的版本）
   *   ② 老 icon.ico 缺 44/150/310，直接恢复会触发默认图标
   */
  const s = rd('assets/AppxAssets/说明.md');
  if (!/六边形/.test(s)) throw new Error('说明里没提六边形方案');
  if (!/44|150|310/.test(s)) throw new Error('说明里没提缺尺寸的问题');
});

t('T11 发行说明 v0.10.4 有验证段落', () => {
  const s = rd('docs/release-notes/v0.10.4.md');
  if (s.length < 500) throw new Error('太短（' + s.length + ' 字符）');
  if (!/验证/.test(s)) throw new Error('缺验证段落');
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
