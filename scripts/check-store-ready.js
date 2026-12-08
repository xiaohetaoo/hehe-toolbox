'use strict';
/* 商店认证预检 —— 提交前把能自动查的问题全查一遍。
 *
 * ============ 为什么要这个 ============
 * 已经因为 10.1.1.11（图标用的 electron-builder 默认示例图）失败过一次。
 * 那次构建**完全不报错**，只有审核员看到截图才发现 —— 白等一轮认证。
 *
 * 这个脚本把「审核会看、但构建不报」的项目显式检查出来。
 *
 * ============ 一个真实的坑：解包工具会误导人 ============
 * 用 PowerShell 的 Expand-Archive 或 .NET 的 ZipFile 解 appx 时，
 * 中文文件名会显示成 URL 编码（%E6%A0%B8%E6%A0%B8...）。看起来
 * 像「Manifest 引用 核核工具箱.exe，但包里是编码名」，很像是 bug。
 *
 * 实测用 makeappx unpack 解出来确认：文件名就是中文原名，完全正常。
 * 所以**必须用官方的 makeappx 解包来检查**，不能用通用 zip 工具 ——
 * 否则会误判成「主程序缺失」，白查半天（本脚本第一版就踩了这个坑）。
 *
 * 用法:
 *     node scripts/check-store-ready.js
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');

let fails = 0, warns = 0;
const bad = (m) => { console.log('  ✗ ' + m); fails++; };
const warn = (m) => { console.log('  ⚠ ' + m); warns++; };
const good = (m) => console.log('  ✓ ' + m);

/* ---- 找包 ---- */
const dist = path.join(ROOT, 'dist');
if (!fs.existsSync(dist)) { console.log('✗ dist 不存在'); process.exit(1); }
const cand = fs.readdirSync(dist).filter((f) => /\.(appx|msix)$/i.test(f));
if (!cand.length) { console.log('✗ dist 里没有 .appx / .msix，先跑 npm run build:appx'); process.exit(1); }
/* dist 里会同时留着上一版的包，取第一个会校验错对象（报假失败）。
 * 按当前 package.json 的版本号挑。 */
const wantVer = require(path.join(ROOT, 'package.json')).version;
const picked = cand.find((f) => f.includes(wantVer));
if (!picked) {
  console.log('✗ dist 里没有 ' + wantVer + ' 的包（现有：' + cand.join('、') + '）');
  process.exit(1);
}
const pkgName = picked;
const pkgPath = path.join(dist, pkgName);

console.log('包: ' + pkgName + '  ' + (fs.statSync(pkgPath).size / 1048576).toFixed(2) + ' MB\n');


function findTool(names) {
  /* 先看 build-appx 复制好的 kit（%LOCALAPPDATA%\hehe-win-kits），
   * 再看 electron-builder 的缓存。缓存有两个位置：
   *   Cache\winCodeSign\...        —— 老版本解压后的布局
   *   Cache\winCodeSign-2.6.0\...  —— build-appx 自动下载时的布局（干净机器只有这个）
   * 原来只扫前者，CI 上新下载的包找不到，报「找不到 makeappx.exe」。 */
  const local = path.join(os.homedir(), 'AppData', 'Local');
  const bases = [path.join(local, 'hehe-win-kits')];
  const cacheRoot = path.join(local, 'electron-builder', 'Cache');
  let ents = [];
  try { ents = fs.readdirSync(cacheRoot, { withFileTypes: true }); } catch (e) { ents = []; }
  for (const e of ents) {
    if (e.isDirectory() && /^winCodeSign/i.test(e.name)) bases.push(path.join(cacheRoot, e.name));
  }
  const hits = [];
  for (const base of bases) {
    (function walk(d) {
      let list;
      try { list = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
      for (const e of list) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) { walk(p); continue; }
        if (names.includes(e.name)) hits.push(p);
      }
    })(base);
  }
  /* 优先 ia32（x64 版 makepri 在这台机器上缺依赖，见 build-appx.js） */
  return hits.sort((a, b) => (a.includes('ia32') ? -1 : 1) - (b.includes('ia32') ? -1 : 1))[0];
}

const makeappx = findTool(['makeappx.exe']);
if (!makeappx) cp_fail('找不到 makeappx.exe');
function cp_fail(m) { console.log('✗ ' + m); process.exit(1); }

const OUT = path.join(os.tmpdir(), 'hehe-store-check');
fs.rmSync(OUT, { recursive: true, force: true });

console.log('【解包】用官方 makeappx（通用 zip 工具会把中文名显示成 URL 编码，会误判）');
try {
  execFileSync(makeappx, ['unpack', '/p', pkgPath, '/d', OUT, '/o'],
    { encoding: 'utf8', timeout: 300000, windowsHide: true });
  good('解包成功');
} catch (e) {
  bad('解包失败: ' + String(e.stderr || e.message).slice(0, 150));
}
console.log('');

if (!fs.existsSync(OUT)) { console.log('✗ 解包目录不存在'); process.exit(1); }

const mfPath = path.join(OUT, 'AppxManifest.xml');
const mf = fs.readFileSync(mfPath, 'utf8');
const pj = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

/* ============ 1. 图标（10.1.1.11 —— 上次失败的原因） ============ */
console.log('【1】图标 10.1.1.11');
const A = path.join(OUT, 'assets');
if (!fs.existsSync(A)) {
  bad('没有 assets/ 目录 —— 磁贴图标会全部失效');
} else {
  const all = fs.readdirSync(A);
  const sample = all.filter((f) => /SampleAppx/i.test(f));
  if (sample.length) bad('含 electron-builder 默认示例图：' + sample.join(', '));
  else good('无 SampleAppx.*（' + all.length + ' 个图标）');

  for (const [n, ew, eh] of [
    ['StoreLogo.png', 50, 50],
    ['Square44x44Logo.png', 44, 44],
    ['Square150x150Logo.png', 150, 150],
    ['Wide310x150Logo.png', 310, 150],
  ]) {
    const p = path.join(A, n);
    if (!fs.existsSync(p)) { bad('缺 ' + n + '（' + ew + 'x' + eh + '）'); continue; }
    const b = fs.readFileSync(p);
    const w = b.readUInt32BE(16), h = b.readUInt32BE(20);
    if (w === ew && h === eh) good(n + ' ' + w + 'x' + h);
    else bad(n + ' 是 ' + w + 'x' + h + '，应为 ' + ew + 'x' + eh);
  }
}

/* ============ 2. 主程序存在（10.3 可测试） ============ */
console.log('\n【2】可测试性 10.3');
const exeRef = (/<Application[^>]*Executable="([^"]+)"/.exec(mf) || [])[1] || '';
console.log('    Manifest Executable: ' + exeRef);
/* 官方解包后文件名是正确的，直接查即可 */
const exeAbs = path.join(OUT, exeRef.replace(/\\/g, '/'));
if (fs.existsSync(exeAbs)) {
  good('主程序存在（' + (fs.statSync(exeAbs).size / 1048576).toFixed(1) + ' MB）');
} else {
  bad('主程序缺失：' + exeRef);
  /* 帮忙列一下实际有哪些 exe，方便排查 */
  const appDir = path.join(OUT, 'app');
  if (fs.existsSync(appDir)) {
    const exes = fs.readdirSync(appDir).filter((f) => f.toLowerCase().endsWith('.exe'));
    console.log('      包内实际 exe: ' + exes.join(', '));
  }
}
const asarPath = path.join(OUT, 'app', 'resources', 'app.asar');
if (fs.existsSync(asarPath)) good('app.asar 存在（' + (fs.statSync(asarPath).size / 1048576).toFixed(1) + ' MB）');
else warn('没找到 app.asar');

/* ============ 3. Identity 一致性 ============ */
console.log('\n【3】Identity 一致性');
const idm = /<Identity[^>]*>/i.exec(mf);
if (idm) {
  const g = (k) => {
    const m = new RegExp(k + '="([^"]+)"', 'i').exec(idm[0]);
    return m ? m[1] : '';
  };
  const want = (pj.build && pj.build.appx) || {};
  const pairs = [
    ['identityName', g('Name'), want.identityName],
    ['publisher', g('Publisher'), want.publisher],
    ['version', g('Version'), pj.version + '.0'],
  ];
  for (const [label, got, expect] of pairs) {
    if (!expect) { warn(label + ' 未在 package.json 配置'); continue; }
    if (got === expect) good(label + ' = ' + got);
    else bad(label + ' 不匹配：包内 "' + got + '"，期望 "' + expect + '"');
  }
} else bad('Manifest 里没有 Identity');

/* ============ 4. 能力声明 ============ */
console.log('\n【4】能力声明 10.6');
const caps = [...mf.matchAll(/<(?:\w+:)?Capability\s+Name="([^"]+)"/g)].map((m) => m[1]);
console.log('    声明: ' + (caps.length ? caps.join(', ') : '(无)'));
/* runFullTrust 是 Electron 应用必需的，不是问题 */
if (caps.includes('runFullTrust')) good('runFullTrust —— Electron 应用必需，正常');
else warn('没有 runFullTrust，Electron 应用可能无法启动');

/* ============ 5. 产品名 ============ */
console.log('\n【5】产品名 10.1.1.1');
const disp = (/<DisplayName>([^<]*)<\/DisplayName>/.exec(mf) || [])[1] || '';
console.log('    DisplayName: ' + disp);
const TRADEMARKS = ['Windows', 'Microsoft', 'Office', 'Chrome', 'Google', 'Adobe',
  'Photoshop', 'WinRAR', '7-Zip', 'VLC', 'Firefox', 'Apple', '微信', 'QQ', 'WPS'];
const hit = TRADEMARKS.filter((t) => disp.includes(t));
if (hit.length) warn('含可能被认定为他人商标的词：' + hit.join(', '));
else good('未含他人商标词');

/* ============ 6. resources.pri ============ */
console.log('\n【6】resources.pri');
const pris = fs.readdirSync(OUT).filter((f) => f.toLowerCase().endsWith('.pri'));
if (pris.length) good(pris.join(', '));
else bad('缺 resources.pri —— 磁贴文本资源不会显示');

/* ============ 7. 调试参数 ============ */
console.log('\n【7】调试参数');
let dbg = [];
for (const f of fs.readdirSync(OUT).filter((x) => x.endsWith('.xml'))) {
  const s = fs.readFileSync(path.join(OUT, f), 'utf8');
  for (const k of ['--remote-debugging', '--inspect', '--disable-web-security']) {
    if (s.includes(k)) dbg.push(f + ' 含 ' + k);
  }
}
if (dbg.length) warn(dbg.join('; '));
else good('未发现调试参数');

/* ============ 8. 语言声明（商店列表跟的就是这里） ============ */
/* 商店「支持的语言」不读 Partner Center 的列表，读包内 AppxManifest 的
 * <Resources>。少了中文声明，商店页就只显示 English (United States)，
 * 而且构建、安装都不会报错 —— 只能在这里拦。 */
console.log('\n【8】语言声明');
const langs = [...mf.matchAll(/<Resource\s+Language="([^"]+)"/g)].map((m) => m[1]);
if (!langs.length) bad('Manifest 里没有 <Resource Language>');
else if (!langs.some((l) => /^zh(-Hans|-CN)?$/i.test(l))) bad('缺少中文语言声明（现有：' + langs.join('、') + '）');
else good('语言：' + langs.join('、'));

/* ============ 9. 截图（本地素材） ============ */
console.log('\n【9】商店截图 10.1.1.3');
const sd = path.join(ROOT, 'store-assets', 'screenshots');
if (fs.existsSync(sd)) {
  const shots = fs.readdirSync(sd).filter((f) => /\.(png|jpg)$/i.test(f));
  console.log('    store-assets/screenshots/ 共 ' + shots.length + ' 张');
  if (shots.length > 10) bad('超过商店上限 10 张');
  else good(shots.length + ' 张，未超上限');
  let small = [];
  for (const f of shots) {
    const b = fs.readFileSync(path.join(sd, f));
    if (b[0] === 0x89 && b[1] === 0x50) {
      const w = b.readUInt32BE(16), h = b.readUInt32BE(20);
      if (w < 1366 || h < 768) small.push(f + ' ' + w + 'x' + h);
    }
  }
  if (small.length) warn(small.length + ' 张小于 1366×768：' + small.slice(0, 3).join(', '));
  else good('尺寸都 ≥ 1366×768');
} else warn('找不到 store-assets/screenshots/');

/* ============ 汇总 ============ */
console.log('\n' + '='.repeat(60));
console.log('失败 ' + fails + ' 项 / 警告 ' + warns + ' 项');
if (fails === 0) {
  console.log('✓ 没有会直接导致认证失败的硬问题');
  console.log('\n仍需你手动确认（本地查不到）:');
  console.log('  · Partner Center 里的「隐私政策 URL」已填且可访问');
  console.log('  · 商店页截图是应用的真实截图（不是效果图）');
  console.log('  · 应用描述与实际功能相符');
} else {
  console.log('✗ 有 ' + fails + ' 项需要先修，不要提交');
}
fs.rmSync(OUT, { recursive: true, force: true });
process.exit(fails ? 1 : 0);
