'use strict';
/* 校验 .appx / .msix 里的磁贴图标 —— 防止再次把 Electron 默认示例图提交到商店。
 *
 * ============ 为什么要有这个检查 ============
 * 商店认证失败过一次，编号 10.1.1.11 Inaccurate Representation - Icon。
 * 报告里的截图是 electron-builder 自带的 SampleAppx 原子符号，原因是
 * 当时的 icon.ico 只有 16/32/48/64/128/256，缺少 MSIX 要求的 44/150/310，
 * electron-builder 就回退到了它的示例图（AppxTarget.js 里的
 * vendorAssetsForDefaultAssets）。
 *
 * 这个问题在构建时**完全不报错** —— 包能正常生成，只有审核时才发现。
 * 所以必须有独立检查。
 *
 * 用法:
 *     node scripts/verify-appx-icons.js                 # 自动找 dist 里的包
 *     node scripts/verify-appx-icons.js <path-to-appx>
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');

/* ---- 找包 ---- */
function findPackage() {
  const arg = process.argv[2];
  if (arg) {
    const p = path.isAbsolute(arg) ? arg : path.join(ROOT, arg);
    if (!fs.existsSync(p)) { console.log('✗ 文件不存在: ' + p); process.exit(1); }
    return p;
  }
  const dist = path.join(ROOT, 'dist');
  if (!fs.existsSync(dist)) { console.log('✗ dist 不存在'); process.exit(1); }
  const cand = fs.readdirSync(dist).filter((f) => /\.(appx|msix)$/i.test(f));
  if (!cand.length) { console.log('✗ dist 里没有 .appx / .msix'); process.exit(1); }
  /* dist 里会同时留着上一版的包（旧包还要上传商店，不能删）。
   * 以前直接取 cand[0]，结果拿旧包校验、报出「新版本不匹配」的假失败。
   * 按当前 package.json 的版本号挑。 */
  const want = require(path.join(ROOT, 'package.json')).version;
  const hit = cand.find((f) => f.includes(want));
  if (!hit) {
    console.log('✗ dist 里没有 ' + want + ' 的包（现有：' + cand.join('、') + '）');
    process.exit(1);
  }
  return path.join(dist, hit);
}

const pkg = findPackage();
console.log('包: ' + path.basename(pkg) + '  ' + (fs.statSync(pkg).size / 1048576).toFixed(2) + ' MB\n');

/* ---- 解包到 %TEMP%（必须在系统盘，见 scripts/build-appx.js 的说明） ---- */
const OUT = path.join(os.tmpdir(), 'hehe-appx-verify');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

try {
  /* appx 就是 zip。用 .NET 解，文件名里的中文和空格不会出问题。 */
  const ps = `Add-Type -AssemblyName System.IO.Compression.FileSystem; `
    + `[System.IO.Compression.ZipFile]::ExtractToDirectory('${pkg.replace(/'/g, "''")}', `
    + `'${OUT.replace(/'/g, "''")}')`;
  /* PATH 里不一定有 powershell：打包/校验进程可能从只带 node 的运行时启动，
   * 直接写 'powershell' 会报 spawnSync ENOENT。优先用系统绝对路径。 */
  const sysRoot = process.env.SystemRoot || 'C:\\Windows';
  const psExe = path.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  execFileSync(fs.existsSync(psExe) ? psExe : 'powershell',
    ['-NoProfile', '-NonInteractive', '-Command', ps],
    { stdio: 'pipe', timeout: 300000 });
} catch (e) {
  console.log('✗ 解包失败: ' + String(e.stderr || e.message).slice(0, 200));
  process.exit(1);
}

let fails = 0;
const bad = (msg) => { console.log('  ✗ ' + msg); fails++; };
const good = (msg) => console.log('  ✓ ' + msg);

/* ---- ① 不能有 SampleAppx ---- */
console.log('【1】默认示例图检查');
const assetsDir = path.join(OUT, 'assets');
if (!fs.existsSync(assetsDir)) {
  bad('包里没有 assets/ 目录 —— 磁贴图标会全部失效');
} else {
  const all = fs.readdirSync(assetsDir);
  const sample = all.filter((f) => /SampleAppx/i.test(f));
  if (sample.length) bad('含 ' + sample.length + ' 个 electron-builder 默认示例图：' + sample.join(', '));
  else good('无 SampleAppx.*（' + all.filter((f) => f.toLowerCase().endsWith('.png')).length + ' 个图标）');
}

/* ---- ② MSIX 必需的四个磁贴都在 ---- */
console.log('\n【2】MSIX 必需尺寸');
const REQUIRED = {
  'StoreLogo.png': [50, 50],
  'Square44x44Logo.png': [44, 44],
  'Square150x150Logo.png': [150, 150],
  'Wide310x150Logo.png': [310, 150],
};
for (const [name, [ew, eh]] of Object.entries(REQUIRED)) {
  const p = path.join(assetsDir, name);
  if (!fs.existsSync(p)) { bad('缺 ' + name + '（' + ew + 'x' + eh + '）'); continue; }
  const b = fs.readFileSync(p);
  const w = b.readUInt32BE(16), h = b.readUInt32BE(20);
  if (w === ew && h === eh) good(name + '  ' + w + 'x' + h);
  else bad(name + ' 尺寸是 ' + w + 'x' + h + '，应为 ' + ew + 'x' + eh);
}

/* ---- ③ Manifest 里的引用都真实存在 ---- */
console.log('\n【3】Manifest 图标引用');
const mf = path.join(OUT, 'AppxManifest.xml');
if (!fs.existsSync(mf)) {
  bad('缺 AppxManifest.xml');
} else {
  const s = fs.readFileSync(mf, 'utf8');
  const re = /(?:<Logo>([^<]+)<\/Logo>|(?:Square44x44Logo|Square150x150Logo|Square310x310Logo|Wide310x150Logo|StoreLogo|SmallTile|LargeTile|LockScreenLogo|SplashScreen)="([^"]+)")/g;
  const refs = [...new Set([...s.matchAll(re)].map((m) => (m[1] || m[2]).trim()))];
  let okCount = 0;
  for (const r of refs) {
    const p = path.join(OUT, r.replace(/\\/g, '/'));
    if (fs.existsSync(p)) okCount++;
    else bad('引用失效: ' + r);
  }
  if (okCount === refs.length) good(refs.length + ' 处引用全部有效');

  /* Identity 必须与 package.json 一致 */
  const idm = /<Identity[^>]*>/i.exec(s);
  if (idm) {
    const g = (k) => {
      const m = new RegExp(k + '="([^"]+)"', 'i').exec(idm[0]);
      return m ? m[1] : '';
    };
    const pj = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    const want = (pj.build && pj.build.appx) || {};
    console.log('\n【4】Identity 与 package.json 一致性');
    const checks = [
      ['identityName', g('Name'), want.identityName],
      ['publisher', g('Publisher'), want.publisher],
    ];
    for (const [label, got, expect] of checks) {
      if (!expect) { console.log('  · ' + label + ' 未在 package.json 配置，跳过'); continue; }
      if (got === expect) good(label + ' = ' + got);
      else bad(label + ' 不匹配：包内 "' + got + '"，package.json "' + expect + '"');
    }
    const v = g('Version');
    if (v === pj.version + '.0') good('version = ' + v);
    else bad('version 不匹配：包内 ' + v + '，期望 ' + pj.version + '.0');
  }
}

/* ---- ④ resources.pri 存在（少了会导致磁贴文本不显示） ---- */
console.log('\n【5】resources.pri');
const pris = fs.readdirSync(OUT).filter((f) => f.toLowerCase().endsWith('.pri'));
if (pris.length) good(pris.join(', '));
else bad('缺 resources.pri —— 磁贴上的文字资源不会显示');

/* ---- 汇总 ---- */
console.log('\n' + '='.repeat(56));
if (fails === 0) {
  console.log('✓ 全部通过 —— 这个包可以提交商店');
  console.log('  解包位置: ' + OUT);
  process.exit(0);
} else {
  console.log('✗ ' + fails + ' 项失败，不要提交这个包');
  process.exit(1);
}
