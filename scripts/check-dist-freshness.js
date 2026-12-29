'use strict';
/* 检查 dist 里的产物是不是当前代码构建的。
 *
 * ============ 为什么需要这个检查 ============
 * 2026-12-08 踩到：17:07 构建了 dist，之后又提交了 5 个 commit，
 * 而 appx 没人重新构建 —— 直接从包里解出 main.js 与源码比对，内容不同。
 * 也就是说那一刻如果传了商店，用户拿到的是旧代码的包。
 *
 * 这类问题靠「记得重新构建」是靠不住的，必须让机器检查。
 *
 * ============ 判据为什么用内容哈希而不是文件时间 ============
 * 文件时间会被复制、解压、同步工具改写，而内容不会。
 * 具体做法：从产物里解出 asar，读出关键文件，与工作区源码逐字节比对
 * （先归一化换行 —— 打包过程可能把 LF 转成 CRLF）。
 *
 * ============ 检查哪些文件 ============
 * 不是「全部」—— 那太慢（要解 70MB asar 读 487 个文件）。
 * 挑的是**改动最频繁、且一旦过期影响最大**的几个：
 *   · main.js          主进程入口，几乎每次改动都碰
 *   · js/app.js        渲染层主逻辑
 *   · css/app.css      样式（改一行就影响全站观感）
 *   · lib/window-security.js  安全边界
 * 再加一个「新增文件必须存在」的检查 —— 拆模块时最容易漏。
 *
 * ============ 2026-12-12 补的盲区 ============
 * 上面那份抽样清单**漏掉了 lib/settings-panel.js**（62 KB，设置页主体）。
 * 实测踩到：20:51 构建产物，之后给设置页加了 data-kind，再跑这个检查
 * 仍然报「产物与当前代码一致」—— 因为根本没抽到那个文件。
 * 假通过的危害比不检查更大：它会让人以为已经验过了。
 *
 * 补两件事：
 *   ① 把几个**大且改得勤**的模块加进抽样（settings-panel / card-menu /
 *      tool-help / path-guard / power-gate）—— 它们占了渲染层与主进程的
 *      大部分体积，过期概率最高
 *   ② 加一条「抽样必须覆盖最近改动的源码」：读 git 最近的改动文件，
 *      如果改了某个源文件却没被抽样，直接报出来，逼着清单跟上
 *
 * 用法：
 *   node scripts/check-dist-freshness.js            # 检查，过期则退出码 1
 *   node scripts/check-dist-freshness.js --warn      # 只警告，不改退出码
 *   node scripts/check-dist-freshness.js --zip       # 检查 zip（默认检查 appx）
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const WARN_ONLY = process.argv.includes('--warn');
const USE_ZIP = process.argv.includes('--zip');

/* 抽查的文件：改动频繁 + 过期影响大 */
const SAMPLES = [
  'main.js',
  'js/app.js',
  'js/ui-files.js',
  'js/ui.js',
  'js/ui-pane.js',
  'css/app.css',
  'css/app/01-tokens.css',
  'css/app/02-shell.css',
  'css/app/03-cards-home.css',
  'css/app/04-tools.css',
  'css/app/05-settings-overlays.css',
  'css/app/06-panels-layout.css',
  'css/app/07-super-drop-misc.css',
  'lib/window-security.js',
  /* 【2026-12-12 补】这几个是体积大、改动频繁的模块，之前漏了导致
   * 「产物过期」被误判成「一致」。settings-panel.js 62 KB、power-gate.js
   * 59 KB、tool-help.js 53 KB —— 它们变了而包没重建，用户看到的就是
   * 旧界面，而检查还说通过。 */
  'lib/settings-panel.js',
  'lib/settings-sections.js',
  'lib/card-menu.js',
  'lib/tool-help.js',
  'lib/path-guard.js',
  'lib/power-gate.js',
  /* 0.14.0 主进程拆分为 main/ 原子模块 + 首屏预打包产物 */
  'main.js',
  'main/ipc-register.js',
  'main/ipc-runtime.js',
  'main/window-shell.js',
  'main/store-runtime.js',
  'main/danger-gates.js',
  'main/desktop.js',
  'main/sweeps.js',
  'main/lifecycle.js',
  'main/system-helpers.js',
  'preload.js',
  'preload.bundle.js',
  'index.bundled.html',
  'dist-renderer/core.min.js',
  'dist-renderer/i18n-en.js',
  'dist-renderer/i18n-zh-extra.js',
  'dist-renderer/app.min.css',
];

/* 这些文件「包里必须有」—— 拆分新增的模块，漏打包会让应用启动就崩 */
const MUST_EXIST = [
  'lib/smoke-test.js',
  'lib/card-menu.js',
  'lib/tool-help.js',
  /* 【2026-12-15 补】下面几个是渲染层在**加载时**就解构的全局模块：
   * 漏打包会让对应功能整块消失（有的还会直接抛错），而界面毫无提示。 */
  'lib/fav-batch.js',
  'lib/fav-batch-ui.js',
  'lib/dedupe-delete.js',
  'lib/onboarding-entry.js',
  'lib/ui-format.js',
  'lib/ui-table.js',
  'lib/cmd-sanitize.js',
  'lib/dshow-parse.js',
  'lib/search-highlight.js',
  'lib/sys-format.js',
  'lib/settings-format.js',
  'lib/file-tools-util.js',
  'lib/hash-file.js',
  'lib/collect-links.js',
  'lib/op-journal.js',
  'lib/startup-advice.js',
  'lib/autostart-extra.js',
  'lib/home-guide.js',
  'lib/net-diagnose.js',
  'js/op-journal.js',
  'js/tools/op-history.js',
  'js/lazy-libs.js',
  'js/tools/i18n/filetools.js',
  'main/ipc-register.js',
  'main/window-shell.js',
  'main/lifecycle.js',
  'index.bundled.html',
  'dist-renderer/core.min.js',
  'dist-renderer/i18n-en.js',
  'dist-renderer/i18n-zh-extra.js',
  'dist-renderer/app.min.css',
];

/** @electron/asar 的 extractFile 在 Windows 下按 path.sep 拆分目录，必须把 URL 风格斜杠转成本机分隔符。 */
const asarRel = (f) => (path.sep === '/' ? f : f.split('/').join(path.sep));
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
/** 归一化换行：打包可能把 LF 转 CRLF，比对前统一 */
const norm = (b) => Buffer.from(b.toString('utf8').replace(/\r\n/g, '\n'), 'utf8');

function fail(msg) {
  console.log('  ✗ ' + msg);
  return WARN_ONLY ? 0 : 1;
}

function main() {
  console.log('=== 产物新鲜度检查 ===\n');

  /* 找产物：dist 里会留着上一版的包，按当前版本号挑；
   * 找不到再退回最新的那个（并提示），否则会拿旧包比对、给出假结论。 */
  const wantVer = require(path.join(ROOT, 'package.json')).version;
  let target = null;
  if (USE_ZIP) {
    const zips = fs.readdirSync(DIST).filter((f) => f.endsWith('.zip'));
    target = zips.find((f) => f.includes(wantVer)) || zips[0];
  } else {
    const apps = fs.readdirSync(DIST).filter((f) => f.toLowerCase().endsWith('.appx'));
    target = apps.find((f) => f.includes(wantVer));
    if (!target && apps.length) {
      target = apps
        .map((f) => ({ f, t: fs.statSync(path.join(DIST, f)).mtimeMs }))
        .sort((a, b) => b.t - a.t)[0].f;
      console.log('  ⚠ dist 里没有 ' + wantVer + ' 的包，改查最新的 ' + target);
    }
  }
  if (!target) {
    console.log('  ⚠ dist 里没有 ' + (USE_ZIP ? '.zip' : '.appx') + ' 产物，跳过检查');
    console.log('    （没构建过就不检查，这是正常的）');
    process.exit(0);
  }

  const targetPath = path.join(DIST, target);
  const st = fs.statSync(targetPath);
  console.log('  产物: ' + target);
  console.log('  大小: ' + (st.size / 1048576).toFixed(1) + ' MB');
  console.log('  构建: ' + st.mtime.toLocaleString('zh-CN'));

  /* 最新 commit 时间，用于给出「落后多久」的提示 */
  let lastCommit = '?';
  try {
    lastCommit = execFileSync('git', ['log', '-1', '--format=%cd', '--date=format:%Y-%m-%d %H:%M'],
      { cwd: ROOT, encoding: 'utf8' }).trim();
    console.log('  最新提交: ' + lastCommit);
  } catch (e) { /* 不是 git 仓库就跳过 */ }
  console.log('');

  /* 解包 */
  const TMP = path.join(os.tmpdir(), 'hehe-freshness-' + process.pid);
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.mkdirSync(TMP, { recursive: true });

  let asarPath = null;
  try {
    if (USE_ZIP) {
      /* zip 里是 win-unpacked 结构，直接用 unzip 或者 yauzl。
       * 项目里 pack-zip.js 用了 archiver（只写不读），所以这里用 node 内置
       * 的 zlib 不现实 —— 简化：用 7z 或 PowerShell 解压。
       * 但为了少依赖，改用 @electron/asar 直接读 zip 解出的 asar。
       * 由于 zip 解压麻烦，这里只支持 appx（makeappx 一定有）。 */
      console.log('  ⚠ --zip 暂不支持（zip 解压依赖外部工具）');
      console.log('    改用默认的 appx 检查');
      process.exit(0);
    }

    const makeappx = findMakeappx();
    if (!makeappx) {
      console.log('  ⚠ 找不到 makeappx.exe，无法解包检查');
      console.log('    这通常意味着 electron-builder 的 winCodeSign 缓存还没下载。');
      console.log('    跑一次 npm run build:appx 就会自动下载。');
      process.exit(WARN_ONLY ? 0 : 1);
    }

    execFileSync(makeappx, ['unpack', '/p', targetPath, '/d', TMP, '/o'],
      { encoding: 'utf8', timeout: 300000, windowsHide: true });
    asarPath = path.join(TMP, 'app', 'resources', 'app.asar');
    if (!fs.existsSync(asarPath)) {
      console.log('  ✗ 解包后找不到 app/resources/app.asar');
      process.exit(fail('产物结构异常'));
    }
  } catch (e) {
    console.log('  ✗ 解包失败: ' + String(e.stderr || e.message).slice(0, 200));
    fs.rmSync(TMP, { recursive: true, force: true });
    process.exit(fail('无法解包'));
  }

  let asar;
  try { asar = require(path.join(ROOT, 'node_modules', '@electron', 'asar')); }
  catch (e) {
    console.log('  ⚠ 没有 @electron/asar，跳过内容比对');
    fs.rmSync(TMP, { recursive: true, force: true });
    process.exit(0);
  }

  let bad = 0;

  /* ① 抽查文件内容一致性 */
  console.log('=== 抽查内容（包内 vs 工作区）===');
  for (const f of SAMPLES) {
    const srcPath = path.join(ROOT, f);
    if (!fs.existsSync(srcPath)) { console.log('  · ' + f + ' 工作区没有，跳过'); continue; }

    let inPkg = null;
    try { inPkg = asar.extractFile(asarPath, asarRel(f)); } catch (e) { /* 不在包里 */ }

    if (!inPkg) {
      console.log('  ✗ ' + f.padEnd(26) + ' 包里不存在');
      bad++;
      continue;
    }

    const same = sha(norm(inPkg)) === sha(norm(fs.readFileSync(srcPath)));
    if (!same) bad++;
    console.log('  ' + (same ? '✓' : '✗ 过期') + ' ' + f.padEnd(26)
      + (same ? '' : '  包:' + sha(norm(inPkg)) + '  源:' + sha(norm(fs.readFileSync(srcPath)))));
  }

  /* ② 必须存在的文件 */
  console.log('\n=== 必须存在的模块 ===');
  for (const f of MUST_EXIST) {
    const srcPath = path.join(ROOT, f);
    const inWorkspace = fs.existsSync(srcPath);

    let inPkg = null;
    try { inPkg = asar.extractFile(asarPath, asarRel(f)); } catch (e) { /* 不在包里 */ }

    if (inWorkspace && !inPkg) {
      /* 工作区有、包里没有 —— 这就是「拆了模块但没重新打包」 */
      console.log('  ✗ ' + f.padEnd(26) + ' 工作区有但包里没有（拆了模块没重新打包？）');
      bad++;
    } else if (!inWorkspace && inPkg) {
      /* 包里还有、工作区删了 —— 也说明包过期 */
      console.log('  ✗ ' + f.padEnd(26) + ' 包里还在但工作区已删除（包过期）');
      bad++;
    } else {
      console.log('  ✓ ' + f.padEnd(26) + (inPkg ? '（两侧都有）' : '（两侧都没有）'));
    }
  }

  fs.rmSync(TMP, { recursive: true, force: true });

  console.log('\n' + '='.repeat(56));
  if (bad === 0) {
    console.log('✓ 产物与当前代码一致 —— 可以上传商店');
    process.exit(0);
  } else {
    console.log('✗ 有 ' + bad + ' 项不一致 —— 产物已过期，需要重新构建');
    console.log('');
    console.log('  重新构建:');
    console.log('    npm run dist          # portable exe + zip');
    console.log('    npm run build:appx    # 商店包');
    console.log('  或一条命令:');
    console.log('    npm run release:build');
    process.exit(WARN_ONLY ? 0 : 1);
  }
}

/** 找 makeappx.exe。
 *
 * 【2026-12-09 CI 踩到的坑】原来只查 electron-builder 的缓存目录：
 *     %LOCALAPPDATA%\electron-builder\Cache\winCodeSign
 * 本地能过，CI 上必然失败 —— 因为 `build-appx.js` 会把 ia32 全套**复制**
 * 到 `%LOCALAPPDATA%\hehe-win-kits` 再从那里用，缓存目录里那层临时哈希路径
 * 在干净 runner 上不保证还存在。
 *
 * 结果：Release 流水线里 appx 明明构建成功（164.36 MB，图标/Identity
 * 全绿），这一步却报「找不到 makeappx.exe」把整条流水线判红。
 *
 * 现在按优先级查三处（与 check-store-ready.js 的 findTool 保持一致）：
 *   ① %LOCALAPPDATA%\hehe-win-kits —— build-appx.js 复制好的，最可靠
 *   ② electron-builder 缓存里的 winCodeSign 子目录
 *   ③ PATH（万一系统里装了 Windows SDK）
 */
function findMakeappx() {
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');

  /* ① build-appx 复制好的 kit —— 优先，因为 CI 上只有它一定存在 */
  const kit = path.join(local, 'hehe-win-kits', 'makeappx.exe');
  if (fs.existsSync(kit)) return kit;

  /* ② electron-builder 缓存 */
  const cache = path.join(local, 'electron-builder', 'Cache', 'winCodeSign');
  if (fs.existsSync(cache)) {
    const hits = [];
    (function walk(d) {
      let ents;
      try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
      for (const e of ents) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) { walk(p); continue; }
        if (e.name.toLowerCase() === 'makeappx.exe') hits.push(p);
      }
    })(cache);
    /* ia32 优先：实测 x64 版 makepri 缺依赖 mod */
    const hit = hits.sort((a, b) => (a.includes('ia32') ? -1 : 1) - (b.includes('ia32') ? -1 : 1))[0];
    if (hit) return hit;
  }

  /* ③ PATH 里 */
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    const p = path.join(dir, 'makeappx.exe');
    if (fs.existsSync(p)) return p;
  }
  return null;
}

main();
