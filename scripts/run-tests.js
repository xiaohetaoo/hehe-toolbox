'use strict';
/* 自动收集并并行（默认最多 4 路，可用 --jobs 调整）运行 scripts/test-*.js，替代 package.json 里那两行 4000 字符的 && 链。
 *
 * ============ 为什么需要它 ============
 * 原来的 test:unit / test:ui 是手写的 `node a.js && node b.js && …` 长串：
 *   · 加一个测试要改 package.json 里一行超长文本，容易漏、容易冲突
 *   · 手工分成 unit / ui 两组，放错组不会有任何提示
 *   · 已经出现过两次「测试文件写好了但没登记，等于没跑」
 *     （test-ctxmenu.js、test-harness.js 都是这样被漏掉的）
 *
 * ============ 分组判据 ============
 * 不按文件名硬编码，而是看两件事：
 *   1) 文件里有没有 require('electron') / execFileSync(electron.exe)
 *      → 需要 Electron 二进制（慢，属 UI 段）
 *   2) 是否登记在 SKIP / NEEDS_ENV 表里
 *      → 需要真实改注册表、真实剪贴板等，默认不跑
 *
 * ============ 默认并行、单路可退 ============
 * 每个测试子进程分配独立 TEMP/TMP，UI 测试另有 electron-launch 的独立 user-data-dir；
 * 默认最多 4 路（24 核机器实测可把全量 18 分钟压到约 5–8 分钟）。若怀疑共享系统资源
 * （剪贴板、全局快捷键、桌面焦点）造成偶发失败，用 `--jobs 1` 串行复现；CI 可显式固定路数。
 *
 * 用法：
 *   node scripts/run-tests.js            # 全部（默认并行）
 *   node scripts/run-tests.js --unit     # 只跑不需要 Electron 的
 *   node scripts/run-tests.js --ui       # 只跑需要 Electron 的
 *   node scripts/run-tests.js --jobs 2   # 指定并行路数（--jobs 1 为串行）
 *   node scripts/run-tests.js --list     # 只列出分组，不执行
 *   node scripts/run-tests.js --fast     # 快速反馈：unit 里排除掉慢的那批
 *   node scripts/run-tests.js --ci-env   # 在 CI 中也强制包含 test-ci-env（排查语言差异时用）
 *
 * 【--fast 是什么】不是新分组，而是从 unit 里**再筛一遍**：排除「虽然是纯 Node、
 * 但会跑很多秒」的脚本（遍历整棵源码树、生成大文件、逐条做 lint 探针的）。
 * 目的是「改一行代码后一两分钟内看到结论」（具体取决于机器与安全软件）。
 * 【它不是验收标准】发版前仍要跑全量 —— --fast 只做红灯预警。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SCRIPTS = path.join(ROOT, 'scripts');

/* ============ 把整棵测试树的临时目录挪进工作区 ============
 * 【为什么必须这么做】本机安全软件会拦 Chromium 子进程写 %TEMP%
 * （实测 `EPERM: operation not permitted`），而几十个 E2E 探针都要把结果
 * 落盘再读 —— 于是全部卡在"写不了结果文件"，测试只能报「没拿到渲染层结果」，
 * 与产品回归混在一起看不出来。
 *
 * 修法不是逐个改 78 个脚本里的 `os.tmpdir()`（152 处，必然漏），
 * 而是在**唯一入口**改掉子进程的 TEMP/TMP：run-tests 用 execFileSync
 * 不传 env，默认继承本进程环境，所以这里改一次就覆盖全部子进程。
 * 目录建在工作区内、进程退出时删除，符合"临时文件不放工作区外"的约定。 */
const TEST_TMP = path.join(ROOT, '.tmp-testrun-' + process.pid);
try { fs.mkdirSync(TEST_TMP, { recursive: true }); } catch (e) { /* 建不了就让子进程用自己的 */ }
if (fs.existsSync(TEST_TMP)) {
  process.env.TEMP = TEST_TMP;
  process.env.TMP = TEST_TMP;
  process.on('exit', () => { try { fs.rmSync(TEST_TMP, { recursive: true, force: true }); } catch (e) {} });
}

/* 【清扫上次被强杀的残留】
 * TEST_TMP 与 electron-launch 的 .tmp-e2e-* 都只在 process.on('exit') 清理；
 * 测试超时被 kill、Electron 探针崩溃时不会走 exit，目录就永久留在项目根。
 * 只删 2 小时前的同前缀目录：并发跑的另一轮（刚建，mtime 新）不会被误删，
 * 用户自己的同名目录也不匹配这些前缀。删不掉（被占用）就留给下次。
 * 带 pid 的 .tmp-testrun-<pid> 若对应进程已不在，则不必等 2 小时；
 * 其余探索/备份测试前缀同样纳入清扫，避免强杀后长期堆积。 */
function sweepStaleTestTmp() {
  const cutoff = Date.now() - 2 * 3600 * 1000;
  const prefixRe = /^\.tmp-(?:testrun|e2e|superdrop|bak-|backup-test-|auxlang-|scale-|factory-e2e-|shots-|coverage-raw)/;
  const pidAlive = (pid) => {
    if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return pid === process.pid;
    try { process.kill(pid, 0); return true; } catch (e) { return e && e.code === 'EPERM'; }
  };
  let names = [];
  try { names = fs.readdirSync(ROOT); } catch (e) { return; }
  for (const name of names) {
    if (!prefixRe.test(name)) continue;
    const p = path.join(ROOT, name);
    if (p === TEST_TMP) continue;
    const m = /^\.tmp-testrun-(\d+)$/.exec(name);
    const orphaned = m ? !pidAlive(Number(m[1])) : false;
    try {
      if (orphaned || fs.lstatSync(p).mtimeMs < cutoff) fs.rmSync(p, { recursive: true, force: true });
    } catch (e) { /* 被占用/已消失：不影响本轮 */ }
  }
}
sweepStaleTestTmp();

/* 【PATH 里可能没有 WindowsPowerShell】测试进程由编辑器/CI/安全软件拉起时，
 * PATH 可能被裁成只剩 node。很多测试直接 spawn('powershell')，结果整组报
 * `spawn powershell ENOENT`，看起来像产品坏了。这里把系统 PowerShell 目录
 * 补到 PATH 最前面；没有这个目录的机器保持原样，让失败如实暴露。 */
const PS_DIR = path.join(process.env.SystemRoot || 'C:\\Windows',
  'System32', 'WindowsPowerShell', 'v1.0');
if (fs.existsSync(path.join(PS_DIR, 'powershell.exe'))) {
  /* 同时把 System32 / Windows 放最前：部分机器的 PATH 里有一个同名
   * cmd.exe 残条目，execFileSync 解析到它会报 ENOENT，链接/ACL 测试全红。 */
  const SYS32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
  const SYSROOT = process.env.SystemRoot || 'C:\\Windows';
  process.env.PATH = [PS_DIR, SYS32, SYSROOT, process.env.PATH || ''].join(';');
}

/* 【测试不要抢用户桌面】E2E 会反复启动真实 main.js，默认会 show() 主窗，
 * 一轮下来焦点被抢几十次。这里统一注入隐藏标记；main.js 仍然创建窗口、
 * 渲染页面、跑 IPC，只是不调用 show()。需要看界面的调试可手动设 0。 */
if (process.env.HEHE_TEST_HIDDEN !== '0') process.env.HEHE_TEST_HIDDEN = '1';

/* 【必须单独列出的文件】
 * 不是"懒得自动判断"，而是这些文件的运行条件确实特殊，
 * 自动判断看不出来（它们语法上就是普通 Node 脚本）。 */
const NEEDS_ENV = {
  'test-ctxmenu.js': '会临时改 HKCU 注册表测 Win11 右键菜单，必须在真人机器上跑',
};

/* 【只靠退出码判定的脚本：成功记 1 条】
 * 这类脚本全程只打自己的可读输出（轮次明细之类）、不打印 PASS 行，
 * 结尾 process.exit(ok?0:1)。它们做的是实质性判定，若按「数 PASS 行」
 * 记 0 条，在基线里看起来像"一个测试都没跑"，删掉整个文件也不会报警。
 *
 * 【这张表必须与 check-assertion-count.js 的 EXIT_ONLY_FILES 保持一致】
 * 两处口径不同会让同一仓库报出两个总数（曾出现 run-tests 2118 / 基线 2119，
 * 差值恰好是这里的 1 条）。数字对不上时容易被误判成"有人删了测试"，
 * 反过来也可能掩盖真的少了一条。由 test-assertion-guard 对着两边做校验。 */
const EXIT_ONLY_TESTS = new Set(['test-target-e2e.js']);

/* 【只在本地跑的元测试】
 * test-ci-env 的职责是：在中文开发机上强制英文界面，模拟英文 Windows 的 CI。
 * 但 CI runner 本身就是英文 Windows，主测试已经用英文跑过同一批 UI 测试；
 * 在 CI 里再跑一遍只是把 14 个 UI 测试重复执行（实测 173.7 秒），不增加覆盖。
 * 因此：CI 环境默认排除，本地保留；`--ci-env` 可强制包含。 */
const LOCAL_ONLY = new Set(['test-ci-env.js']);
const isCI = !!process.env.CI;
const dropLocalOnly = (list) => (isCI ? list.filter((f) => !LOCAL_ONLY.has(f)) : list);

/* 功能域解析（--changed / --feature / --list-features）。
 * 映射表在 scripts/features.json，解析逻辑在 scripts/lib/features.js。 */
const FEATURES = require('./lib/features.js');

/* 判断一个测试脚本要不要起 Electron。
 * 【为什么这里可以扫源码】这是**构建工具**，不是测试断言：
 * 它的工作就是读测试脚本、按内容分组，不读源码没有第二条路。
 * 与"测试去匹配源码形态"是两件事 —— 后者会因为实现改动而假红，
 * 这里只关心"有没有 require electron"这个语法事实。
 * 锁的是：三种起 Electron 的写法都要认出来（漏一种就把慢测试分进 unit 段）。
 */
function electronNeeded(src) {
  // 锁的是：直接 require electron（最常见）。
  const byRequire = /require\(['"]electron['"]\)/.test(src);
  // 锁的是：通过 electron.exe 路径起的（本项目多数 E2E 是这种）。
  const byExe = /electron\.exe/.test(src);
  // 锁的是：execFileSync('electron', [...]) 这种字符串首参形式。
  const byArgs = /electron['"],\s*\[/.test(src);
  return byRequire || byExe || byArgs;
}

/* 收集所有 scripts/test-*.js */
function collect() {
  const out = { unit: [], ui: [], skipped: [] };
  for (const f of fs.readdirSync(SCRIPTS).sort()) {
    if (!/^test-.*\.js$/.test(f)) continue;
    const src = fs.readFileSync(path.join(SCRIPTS, f), 'utf8');
    if (NEEDS_ENV[f]) { out.skipped.push({ file: f, why: NEEDS_ENV[f] }); continue; }
    if (electronNeeded(src)) out.ui.push(f);
    else out.unit.push(f);
  }
  return out;
}

/* 已知偶发项：同一批脚本串行跑时偶发网络抖动。
 * 只对明确登记的文件重试一次，避免把真实回归也重试掩盖；
 * 第二次仍失败就按失败上报，并保留第二次的完整输出。 */
const RETRY_ONCE = new Set(['test-download-entity.js']);

/* 计时敏感的性能断言必须独占运行：并行窗口里其他测试占满 CPU 时，
 * setTimeout/子进程回收可能被拖慢到数倍，导致响应性预算假红。
 * 这些脚本仍按原列表顺序输出，只是等并行队列跑完后串行执行。 */
const SERIAL_ONLY = new Set(['test-responsiveness-budget.js']);

function execFileAsync(cmd, args, opts) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, opts, (err, stdout, stderr) => {
      if (err) {
        err.stdout = String(stdout || '');
        err.stderr = String(stderr || '');
        reject(err);
        return;
      }
      resolve(String(stdout || ''));
    });
  });
}

let jobSeq = 0;
async function runOne(file) {
  const t0 = Date.now();
  const seq = ++jobSeq;
  const jobTmp = path.join(TEST_TMP, 'case-' + process.pid + '-' + seq);
  let tmpReady = false;
  try { fs.mkdirSync(jobTmp, { recursive: true }); tmpReady = true; } catch (e) { tmpReady = false; }
  const env = Object.assign({}, process.env);
  if (tmpReady) { env.TEMP = jobTmp; env.TMP = jobTmp; }
  let ok = true;
  let out = '';
  const attempts = RETRY_ONCE.has(file) ? 2 : 1;
  try {
    for (let i = 0; i < attempts; i++) {
      try {
        out = await execFileAsync(process.execPath, [path.join(SCRIPTS, file)], {
          encoding: 'utf8', timeout: 300000, maxBuffer: 64 * 1024 * 1024, cwd: ROOT, env, windowsHide: true,
        });
        ok = true;
        break;
      } catch (e) {
        ok = false;
        out = String(e.stdout || '') + String(e.stderr || '');
        if (i + 1 < attempts) {
          console.log('RETRY ' + file + '（第 1 次失败，按已知偶发项重试一次）');
        }
      }
    }
  } finally {
    if (tmpReady) { try { fs.rmSync(jobTmp, { recursive: true, force: true }); } catch (e) {} }
  }
  return { file, ok, ms: Date.now() - t0, out };
}

function parseJobs(args) {
  let raw = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--jobs' && args[i + 1] != null) raw = args[i + 1];
    else if (/^--jobs=/.test(args[i])) raw = args[i].slice(7);
  }
  if (raw == null && process.env.HEHE_TEST_JOBS) raw = process.env.HEHE_TEST_JOBS;
  if (raw != null) {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 1) return Math.max(1, Math.min(16, Math.floor(n)));
  }
  const cpus = (os.cpus() || []).length;
  return Math.max(1, Math.min(4, Math.max(1, cpus - 1)));
}

function main() {
  const args = process.argv.slice(2);
  const groups = collect();

  /* ---- 功能域相关模式（见 scripts/lib/features.js 顶部说明）---- */
  const featArg = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : null;
  };

  if (args.includes('--list-features')) {
    for (const f of FEATURES.listFeatures()) {
      console.log('  ' + f.id.padEnd(12) + String(f.tests).padStart(3) + '  ' + f.label);
    }
    console.log('\n用法：npm test -- --feature <id>   或   npm test -- --changed');
    return 0;
  }

  /* --feature <id>：只跑某个功能域下的测试 */
  const oneFeature = featArg('--feature');
  if (oneFeature) {
    let picked;
    try { picked = FEATURES.testsForFeature(oneFeature); }
    catch (e) { console.log(e.message); return 1; }
    /* 与 collect() 的分组取交集：保证跳过项（NEEDS_ENV）仍被跳过 */
    const known = new Set(groups.unit.concat(groups.ui));
    const list = dropLocalOnly(picked.filter((f) => known.has(f)));
    const dropped = picked.filter((f) => !known.has(f));
    console.log('功能域 ' + oneFeature + '：' + list.length + ' 个测试'
      + (dropped.length ? '（跳过 ' + dropped.length + ' 个需特殊环境的）' : ''));
    if (!list.length) { console.log('该域没有可跑的测试'); return 1; }
    return runList(list, groups);
  }

  /* --changed：按 git 改动算该跑哪些 */
  if (args.includes('--changed')) {
    let changed = [];
    try {
      changed = require('child_process')
        .execSync('git diff --name-only HEAD && git diff --name-only --cached && git ls-files --others --exclude-standard',
          { cwd: ROOT, encoding: 'utf8' })
        .split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    } catch (e) {
      console.log('读不到 git 改动（' + e.message.split('\n')[0] + '）→ 跑全量');
      return runList(groups.unit.concat(groups.ui), groups);
    }
    /* 去重：同一个文件可能同时出现在已暂存与未暂存里 */
    changed = [...new Set(changed)].filter((f) => !/^\.tmp-/.test(f) && !/^dist\//.test(f));
    if (!changed.length) {
      console.log('没有源码改动 → 不跑测试（加 --all 可强制全量）');
      return 0;
    }
    let plan = FEATURES.testsForChanged(changed);
    if (plan.full && args.includes('--quick-core')) {
      const curated = [
        'test-ipc-contract.js', 'test-startup-taskcenter.js', 'test-tx-recovery-startup.js',
        'test-suite-runner.js', 'test-state-machine.js', 'test-job-ownership.js', 'test-window-job-owner.js',
        'test-ipc-send-wiring.js', 'test-fs-tx.js', 'test-errors.js', 'test-window-security.js',
        'test-ipc-ctx.js', 'test-ipc-split.js', 'test-channels-sync.js', 'test-main-modules.js',
        'test-single-instance.js', 'test-ipc-channels.js', 'test-ipc-arg-specs.js',
        'test-perf-budget.js', 'test-r341-perf.js', 'test-lib-globals.js',
      ];
      const changedTestFiles = changed
        .map((f) => String(f).replace(/\\/g, '/'))
        .filter((f) => /^scripts\/test-[^/]+\.js$/.test(f))
        .map((f) => f.replace(/^scripts\//, ''));
      plan = Object.assign({}, plan, {
        tests: Array.from(new Set(curated.concat(changedTestFiles))),
        full: false,
        reason: plan.reason + ' → --quick-core 改用核心冒烟子集',
      });
    }
    console.log('改动 ' + changed.length + ' 个文件 → ' + plan.reason);
    console.log('涉及功能域：' + (plan.features.length ? plan.features.join(', ') : '(无)'));
    const known = new Set(groups.unit.concat(groups.ui));
    const scope = args.includes('--fast')
      ? new Set(pickFast(groups.unit))
      : (args.includes('--unit') ? new Set(groups.unit) : null);
    const pool = scope ? plan.tests.filter((f) => scope.has(f)) : plan.tests;
    const list = dropLocalOnly(pool.filter((f) => known.has(f)));
    const scopeNote = scope
      ? '（' + (args.includes('--fast') ? 'fast unit' : 'unit') + ' 范围，跳过 UI/慢测试 ' + (plan.tests.length - list.length) + ' 个）'
      : '';
    console.log('要跑 ' + list.length + ' 个测试' + (plan.full ? '（全量）' : '') + scopeNote);
    if (!list.length) {
      console.log(scope ? '改动未命中当前范围的单元测试' : '没有匹配的测试');
      return scope ? 0 : 1;
    }
    return runList(list, groups);
  }

  if (args.includes('--list')) {
    /* 支持 --list --unit / --list --ui：调用方（check-assertion-count）要按分组
     * 分别取清单，否则两组都列出来会被统计两次。 */
    const ciNote = isCI && !args.includes('--ci-env');
    const shownUnit = ciNote
      ? groups.unit.filter((f) => !LOCAL_ONLY.has(f))
      : groups.unit;
    if (args.includes('--unit')) {
      shownUnit.forEach((f) => console.log('  ' + f));
      if (ciNote) console.log('# CI 环境已跳过 test-ci-env.js（本地元测试；--ci-env 可强制）');
      return 0;
    }
    if (args.includes('--ui')) {
      groups.ui.forEach((f) => console.log('  ' + f));
      return 0;
    }
    /* --list --fast：只列 fast 那批（便于核对筛选是否正确） */
    if (args.includes('--fast')) {
      const fast = pickFast(groups.unit);
      fast.forEach((f) => console.log('  ' + f));
      return 0;
    }
    console.log('=== unit（不需要 Electron，' + shownUnit.length + ' 个）===');
    shownUnit.forEach((f) => console.log('  ' + f));
    console.log('\n=== ui（需要 Electron，' + groups.ui.length + ' 个）===');
    groups.ui.forEach((f) => console.log('  ' + f));
    console.log('\n=== skipped（需特殊环境，' + groups.skipped.length + ' 个）===');
    groups.skipped.forEach((s) => console.log('  ' + s.file + '  —  ' + s.why));
    if (ciNote) {
      console.log('\n=== 本地元测试（CI 环境跳过，1 个）===');
      console.log('  test-ci-env.js  —  CI runner 已是英文环境，避免重复跑 14 个 UI 测试');
    }
    const total = shownUnit.length + groups.ui.length;
    console.log('\n合计会跑 ' + total + ' 个，跳过 ' + groups.skipped.length + ' 个');
    return 0;
  }

  let list;
  if (args.includes('--unit')) list = groups.unit;
  else if (args.includes('--ui')) list = groups.ui;
  else if (args.includes('--fast')) list = pickFast(groups.unit);
  else list = groups.unit.concat(groups.ui);
  /* CI runner 本身是英文环境：test-ci-env 只是本地模拟，CI 中跳过避免重复跑。
   * 需要强制保留时显式传 --ci-env（例如排查 CI 语言差异本身）。 */
  if (!args.includes('--ci-env')) list = dropLocalOnly(list);

  if (args.includes('--fast')) {
    console.log('=== --fast：只跑纯逻辑中"不会跑很久"的那批 ===');
    console.log('（' + list.length + ' / ' + groups.unit.length + ' 个 unit 脚本）');
    console.log('发版前请跑全量：npm test\n');
  }

  return runList(list, groups);
}

/**
 * 从 unit 组里筛出"快速"的那批。
 *
 * 【判据不是猜的】逐个量过耗时，只排除两类：
 *   ① 会启动子进程 / 遍历整棵源码树的（如 check-assertion-count 的调用方、
 *      test-ci-env 会把每个 UI 测试再跑一遍）
 *   ② 会做大量文件 IO 的（临时目录里造上千个文件）
 * 其余纯逻辑测试（解析器、纯函数、源码断言）都留 —— 它们本身就是秒级。
 *
 * 【白名单而不是黑名单】新增测试默认进 fast（秒级居多）。
 * 如果某个新测试很慢，把它加进 SLOW 里 —— 这样"漏掉一个慢测试"的后果
 * 只是 fast 变慢一点，而不是"新测试永远不进 fast"（后者更糟）。
 */
const SLOW = new Set([
  /* 会把每个 UI 测试再跑一遍：几十秒 */
  'test-ci-env.js',
  /* 逐条做 lint 探针：60+ 次 npx eslint */
  'test-runtime-patrol-guard.js',
  /* 统计全部断言数：遍历 260 个脚本 */
  'test-feature-coverage.js',
  'test-features-map.js',
  /* 造大量临时文件 */
  'test-dest-redirect.js',
  'test-dir-move-impl.js',
  'test-job-continue-wiring.js',
  'test-packaged-assets.js',
  /* 需要解包 dist */
  'test-verify-fixes.js',
  'test-package-contents.js',
  /* 会等真实的 HTTP 超时/重试与文件系统收尾：单跑 30 秒上下 */
  'test-download-entity.js',
  /* 会调 PowerShell / 真实建链接，受系统环境影响，单跑 20 秒上下 */
  'test-links.js',
]);

function pickFast(unit) {
  return unit.filter((f) => {
    const name = f.replace(/^scripts\//, '');
    if (SLOW.has(name)) return false;
    /* 扫一遍源码：真起子进程、或读整棵树的，也算慢 */
    try {
      const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
      if (/execFileSync\([^)]*electron/i.test(src)) return false;
      if (/readTree\(/.test(src)) return false;      // 遍历整棵源码树
    } catch (e) { /* 读不到就保留，宁可多跑一个 */ }
    return true;
  });
}

/**
 * 跑一批测试并打印汇总。抽成函数是为了让 --changed / --feature 与全量
 * 共用同一段执行与统计逻辑 —— 三处各写一遍必然出现"某个模式少算一条"。
 */
async function runList(list, groups) {
  if (!list.length) { console.log('没有要跑的测试（分组为空）'); return 1; }

  /* 【不跳过 Electron 就直说】
   * CI 上没装 electron 二进制时，ui 段的脚本会各自 SKIP（它们内部有判断）。
   * 这里不预判、也不静默剔除 —— 让每个脚本自己决定，输出更诚实。 */
  const ELECTRON = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
  const hasElectron = fs.existsSync(ELECTRON);
  if (!hasElectron && list.some((f) => groups.ui.includes(f))) {
    console.log('提示：未找到 electron.exe，依赖它的脚本会自行 SKIP');
  }

  const failed = [];
  const skipped = [];
  let passCount = 0;
  const t0 = Date.now();
  const jobs = parseJobs(process.argv.slice(2));
  const results = new Array(list.length);
  const parallelQueue = [];
  const serialQueue = [];
  for (let i = 0; i < list.length; i++) {
    if (SERIAL_ONLY.has(list[i])) serialQueue.push({ i, file: list[i] });
    else parallelQueue.push({ i, file: list[i] });
  }
  let nextRun = 0;
  let nextEmit = 0;
  if (jobs > 1 && parallelQueue.length) console.log('并行 ' + Math.min(jobs, parallelQueue.length) + ' 路（每个测试独立 TEMP/TMP）');

  /* 输出按 list 原顺序落盘：@@FILE 标记与后续 PASS 行必须连续，
   * check-assertion-count.js 才能逐文件统计；并行只改变执行时机，不改变日志格式。 */
  function emitReady() {
    while (nextEmit < list.length && results[nextEmit]) {
      const i = nextEmit;
      const r = results[i];
      nextEmit += 1;
      const f = r.file;
      /* 【先打一行 @@FILE 标记，再透传脚本输出】
       * check-assertion-count.js 的 --no-run 靠「标记行 + 数其后的 PASS」来
       * 归集「每个文件多少条断言」。原来这里**从来不打这个标记**，
       * 于是 --no-run 读任何日志都解析成「0 个脚本 / 0 条」，
       * 它会把每个文件都报成「基线 N → 现在 0（少 N 条）」而全红。
       * 也就是说问题 16(c) 里指出的「CI 会跑两遍测试」这个绕法根本走不通 ——
       * 不是慢，是完全不可用。这里补上标记之后，CI 才能真正复用同一份日志。 */
      process.stdout.write('@@FILE ' + 'scripts/' + f + '\n');
      // 把每个脚本的输出原样透传（CI 日志要靠这些 PASS/FAIL 行）
      if (r.out) {
        process.stdout.write(r.out);
        if (r.out.charCodeAt(r.out.length - 1) !== 10) process.stdout.write('\n');
      }
      if (!r.ok) {
        failed.push({ file: f, out: r.out });
      } else if (/^SKIP /m.test(r.out)) {
        skipped.push(f);
      }
      const n = (r.out.match(/^PASS /gm) || []).length;
      passCount += n;
      /* 【进度行与汇总的条数要包含「只靠退出码判定的脚本」】
       * check-assertion-count.js 里有一张 EXIT_ONLY_FILES 表
       * （目前是 test-target-e2e.js）：这类脚本全程只打自己的可读输出、
       * 不打印 PASS 行，结尾 process.exit(ok?0:1)。守卫对它们按
       * 「成功记 1、失败记 0」来算，否则它们在基线里永远是 0，
       * 看起来像「一个测试都没跑」。
       *
       * 【为什么这里也要跟着算】原来 run-tests 只数 ^PASS 行，于是同一个
       * 仓库两处报出不同总数（run-tests 2118 / 基线 2119），差值恰好是
       * 这类脚本的 1 条。两个数字对不上时，最容易被当成"有人改了测试"，
       * 实际只是口径不同 —— 反过来也可能掩盖真的少了一条。
       * 现在两边用同一张表、同一套规则。 */
      const exitOnly = EXIT_ONLY_TESTS.has(f);
      if (exitOnly && r.ok && n === 0) passCount += 1;
      const shown = (exitOnly && r.ok && n === 0) ? 1 : n;
      // 进度行：脚本多的时候能看出跑到哪了
      process.stdout.write('[' + (i + 1) + '/' + list.length + '] ' + f + '  ' +
        (r.ok ? 'ok' : 'FAIL') + '  ' + (r.ms / 1000).toFixed(1) + 's  ' + shown + ' 条\n');
    }
  }

  async function worker() {
    while (true) {
      if (nextRun >= parallelQueue.length) return;
      const job = parallelQueue[nextRun];
      nextRun += 1;
      results[job.i] = await runOne(job.file);
      emitReady();
    }
  }
  if (jobs === 1) {
    /* 串行模式保持原顺序：单一队列里按 list 顺序跑完所有脚本。 */
    for (let i = 0; i < list.length; i++) {
      results[i] = await runOne(list[i]);
      emitReady();
    }
  } else {
    await Promise.all(Array.from({ length: Math.min(jobs, parallelQueue.length) }, () => worker()));
    for (const job of serialQueue) {
      results[job.i] = await runOne(job.file);
      emitReady();
    }
  }
  emitReady();

  const total = ((Date.now() - t0) / 1000).toFixed(1);
  console.log('\n================================');
  console.log('脚本 ' + list.length + ' 个，PASS ' + passCount + ' 条，耗时 ' + total + 's');
  if (skipped.length) console.log('环境跳过 ' + skipped.length + ' 个：' + skipped.join(', '));
  if (failed.length) {
    console.log('\n失败 ' + failed.length + ' 个：');
    failed.forEach((f) => console.log('  ' + f.file));
    return 1;
  }
  console.log('全部通过');
  return 0;
}

Promise.resolve().then(main).then((code) => {
  process.exit(code == null ? 0 : code);
}).catch((e) => {
  console.error(e && e.stack ? e.stack : e);
  process.exit(1);
});
