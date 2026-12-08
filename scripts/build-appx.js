'use strict';
/* 构建商店用的 .appx —— 自动绕开 makepri 的两个坑。
 *
 * ============ 为什么需要这个脚本 ============
 * 直接跑 `npx electron-builder --win appx` 会失败，有两个独立的原因：
 *
 * 【坑 1】x64 版 makepri.exe 缺依赖
 *   错误: error PRI191: 0x8007007e (ERROR_MOD_NOT_FOUND)
 *   现象: 它把"找不到模块"误报成"Appx manifest not found or is invalid"
 *         —— 会让人以为是 manifest 写错了，白查半天。
 *   实测: 同一份 manifest、同一组参数，ia32 版 Successfully Completed，
 *         x64 版必失败。所以必须用 ia32 版。
 *
 * 【坑 2】makepri.exe 从 D: 盘运行会被拒绝
 *   错误: 0x80070005 (ERROR_ACCESS_DENIED)
 *   实测(同一份二进制，哈希相同):
 *     %LOCALAPPDATA%\...\ia32\makepri.exe      → ✓ 成功
 *     %LOCALAPPDATA%\hehe-win-kits\makepri.exe → ✓ 成功
 *     %TEMP%\hehe-kit\makepri.exe              → ✓ 成功
 *     D:\zcode\hehe\build\win-kits\makepri.exe → ✗ 拒绝访问
 *     D:\zcode\hehe\.tmp-kit\makepri.exe       → ✗ 拒绝访问
 *   把 kit 放在项目目录里没用，必须放系统盘的用户目录。
 *
 * ============ 解决办法 ============
 * electron-builder 支持 ELECTRON_BUILDER_WINDOWS_KITS_PATH 环境变量
 * （见 app-builder-lib/out/toolsets/windows.js 的 getWindowsKitsBundle）：
 * 设了就从这个目录取 makepri/makeappx/signtool。
 * 本脚本把 ia32 全套复制到 %LOCALAPPDATA%\hehe-win-kits 并设为该变量。
 *
 * 用法:
 *     node scripts/build-appx.js            # 构建
 *     node scripts/build-appx.js --check    # 只检查环境，不构建
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const KIT = path.join(os.homedir(), 'AppData', 'Local', 'hehe-win-kits');
const CHECK_ONLY = process.argv.includes('--check');

/* ---- ① 找 ia32 版工具 ---- */
function findIa32Source() {
  const CACHE = path.join(os.homedir(), 'AppData', 'Local', 'electron-builder', 'Cache', 'winCodeSign');
  const found = [];
  (function walk(d) {
    let ents;
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    for (const e of ents) {
      if (!e.isDirectory()) continue;
      const p = path.join(d, e.name);
      if (e.name === 'windows-10') { found.push(p); continue; }
      walk(p);
    }
  })(CACHE);

  return found
    .map((d) => path.join(d, 'ia32'))
    .find((d) => fs.existsSync(path.join(d, 'makepri.exe')));
}

/* 缓存里没有 winCodeSign 时，用 electron-builder 自己的下载器取一份。
 *
 * ============ 为什么必须自己下 ============
 * Release 流水线在**干净的 runner** 上构建 appx。没配签名证书时
 * electron-builder 会「跳过签名」，因此**根本不会去下载 winCodeSign**；
 * 而 makepri/makeappx 就在这个包里。结果是本地能构建、CI 上必然报
 * 「找不到 ia32 版构建工具」——2026-12-08 的 v0.10.6 发版第一次跑就栽在这里。
 *
 * getWindowsKitsBundle 是 electron-builder 内部用的同一个函数：
 * 传 winCodeSign:null 走 legacy 包（winCodeSign-2.6.0），返回解压后的
 * windows-10/ia32 目录。它自己带缓存与校验和，不用手写下载逻辑。 */
async function resolveIa32Source() {
  const found = findIa32Source();
  if (found) return found;
  console.log('缓存里没有 winCodeSign，正在用 electron-builder 的下载器获取…');
  try {
    const { getWindowsKitsBundle } = require('app-builder-lib/out/toolsets/windows');
    /* arch 必须是 builder-util 的 Arch 枚举值（ia32 = 0），不能传字符串：
     * 源码里写的是 Arch[arch]，传 'ia32' 会取出数字 0，path.resolve 直接抛
     * ERR_INVALID_ARG_TYPE。 */
    const { Arch } = require('builder-util');
    const r = await getWindowsKitsBundle({ winCodeSign: null, arch: Arch.ia32 });
    const dir = r && r.kit;
    if (dir && fs.existsSync(path.join(dir, 'makepri.exe'))) return dir;
    console.log('  下载后的目录里没有 makepri.exe：' + dir);
  } catch (e) {
    console.log('  下载失败：' + ((e && e.message) || e));
  }
  return null;
}

(async function main() {
const src = await resolveIa32Source();

/* 如果下载也失败，给出明确指引而不是静默失败。 */
if (!src) {
  console.log('✗ 找不到 ia32 版构建工具，且自动下载失败');
  console.log('  路径: %LOCALAPPDATA%\\electron-builder\\Cache\\winCodeSign\\*\\windows-10\\ia32\\');
  console.log('  原因: winCodeSign 缓存不存在，联网下载也没成功');
  console.log('  解决: 检查网络后重跑本脚本；或手动执行一次 `npx electron-builder --win appx` 触发下载');
  process.exit(1);
}

/* ---- ② 准备 kit ---- */
fs.mkdirSync(KIT, { recursive: true });
let n = 0;
for (const e of fs.readdirSync(src, { withFileTypes: true })) {
  if (!e.isFile()) continue;
  fs.copyFileSync(path.join(src, e.name), path.join(KIT, e.name));
  n++;
}

console.log('kit  : ' + KIT.replace(os.homedir(), '%USERPROFILE%'));
console.log('来源 : ' + src.replace(os.homedir(), '%USERPROFILE%'));
console.log('文件 : ' + n + ' 个');

for (const exe of ['makepri.exe', 'makeappx.exe', 'signtool.exe']) {
  const ok = fs.existsSync(path.join(KIT, exe));
  console.log('  ' + (ok ? '✓' : '✗') + ' ' + exe);
  if (!ok) { console.log('\n✗ kit 不完整'); process.exit(1); }
}

if (CHECK_ONLY) { console.log('\n✓ 环境就绪（--check 模式，未构建）'); process.exit(0); }

/* ---- ③ 构建 ---- */
console.log('\n=== 构建 appx ===\n');

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
env.ELECTRON_BUILDER_WINDOWS_KITS_PATH = KIT;

try {
  const out = execFileSync('npx', ['electron-builder', '--win', 'appx'], {
    cwd: ROOT, env, encoding: 'utf8', timeout: 900000, shell: true,
  });
  for (const line of out.split(/\r?\n/)) {
    if (/building|AppX|signed|signing/i.test(line)) console.log(line);
  }
} catch (e) {
  const all = String(e.stdout || '') + String(e.stderr || '');
  for (const line of all.split(/\r?\n/)) {
    if (/building|⨯|error|failed/i.test(line)) console.log(line);
  }
  console.log('\n✗ 构建失败');
  process.exit(1);
}

/* ---- ④ 验证产物 ---- */
const dist = path.join(ROOT, 'dist');
const out = fs.readdirSync(dist).filter((f) => /\.(appx|msix)$/i.test(f));

console.log('\n=== 产物 ===');
if (!out.length) { console.log('  ✗ 没有 .appx / .msix'); process.exit(1); }

for (const f of out) {
  const st = fs.statSync(path.join(dist, f));
  console.log('  ' + f + '  ' + (st.size / 1048576).toFixed(2) + ' MB');
}

/* ---- ⑤ 快速校验包内图标（防回归） ---- */
console.log('\n提示：运行 `node scripts/verify-appx-icons.js` 校验包内磁贴图标');
})().catch((e) => {
  console.log('\n✗ 构建脚本异常：' + ((e && e.stack) || e));
  process.exit(1);
});
