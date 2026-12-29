'use strict';
/* 测试体系分层入口：
 *   lite（轻量，目标 20 秒内）—— 只跑改动模块对应的 fast unit，不跑静态门禁、不启动 Electron；
 *   quick（默认，目标 3 分钟内）—— 静态门禁 + 类型检查 + IPC 契约 + 改动模块单元测试 + 启动/任务中心定向测试；
 *   full（完整集）—— 并行跑全量回归、覆盖率、性能预算、R341 性能基线，结束后串行验证打包一致性
 *   （可复现构建会重写渲染层产物，不能与全量回归并发抢同一批文件）；
 *   长时间浸泡不再默认随 full 启动：发版浸泡显式传 --soak-minutes <分钟>，或用 npm run test:soak。
 * 用法：
 *   node scripts/run-test-suite.js lite
 *   node scripts/run-test-suite.js quick
 *   node scripts/run-test-suite.js full [--soak-minutes 480]
 *   node scripts/run-test-suite.js quick --dry-run
 *   node scripts/run-test-suite.js full --dry-run --json
 */
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SCRIPTS = path.join(__dirname);

function nodeTask(id, label, script, args) {
  return {
    id, label,
    cmd: process.execPath,
    args: [path.join(SCRIPTS, script)].concat(args || []),
  };
}

function npmRunTask(id, label, scriptName) {
  if (process.platform === 'win32') {
    return {
      id, label,
      cmd: process.env.ComSpec || 'cmd.exe',
      args: ['/d', '/s', '/c', 'npm run ' + scriptName],
    };
  }
  return { id, label, cmd: 'npm', args: ['run', scriptName] };
}

function tasksFor(mode, opts) {
  const o = opts || {};
  if (mode === 'lite') {
    return {
      parallel: [],
      serial: [
        nodeTask('changed-unit', '改动模块轻量单元测试（fast unit）', 'run-tests.js', ['--changed', '--unit', '--fast', '--quick-core']),
      ],
      post: [],
    };
  }
  if (mode === 'quick') {
    return {
      parallel: [],
      serial: [
        npmRunTask('static-gates', '类型检查与静态门禁', 'release:verify'),
        nodeTask('ipc-contract', 'IPC 端到端契约测试', 'test-ipc-contract.js'),
        nodeTask('changed-unit', '改动模块单元测试（fast unit）', 'run-tests.js', ['--changed', '--unit', '--fast', '--quick-core']),
        nodeTask('startup-taskcenter', '启动剖析与任务中心定向测试', 'test-startup-taskcenter.js'),
      ],
      post: [],
    };
  }
  if (mode === 'full') {
    const soakMinutes = Number.isFinite(Number(o.soakMinutes)) && Number(o.soakMinutes) > 0
      ? Number(o.soakMinutes) : 0;
    const parallel = [
      nodeTask('all-regression', '全量回归', 'run-tests.js', []),
      nodeTask('coverage', '覆盖率报告与门禁', 'coverage-report.js', []),
      nodeTask('perf-budget', '性能预算', 'test-perf-budget.js', []),
      nodeTask('r341-perf', 'R341 性能基线', 'test-r341-perf.js', []),
    ];
    if (soakMinutes > 0) {
      parallel.push(nodeTask('soak', '连续浸泡', 'soak-test.js', [
        '--minutes', String(soakMinutes),
        '--out', path.join(ROOT, 'reports', 'soak-last.json'),
      ]));
    }
    return {
      parallel,
      serial: [],
      post: [
        nodeTask('package-consistency', '打包一致性（可复现构建与 SBOM）', 'verify-reproducible.js', []),
      ],
    };
  }
  throw new Error('未知测试集：' + mode + '（支持 lite / quick / full）');
}

function runTask(task) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    console.log('\n[suite] ▶ ' + task.label + ' (' + task.id + ')');
    let child;
    try {
      child = spawn(task.cmd, task.args, { cwd: ROOT, stdio: 'inherit', env: process.env });
    } catch (e) {
      resolve({ id: task.id, label: task.label, ok: false, code: -1, ms: 0, error: String(e && e.message || e) });
      return;
    }
    let settled = false;
    const finish = (code, error) => {
      if (settled) return;
      settled = true;
      const ms = Date.now() - startedAt;
      const ok = code === 0 && !error;
      console.log('[suite] ' + (ok ? '✔' : '✘') + ' ' + task.label + '（' + Math.round(ms / 100) / 10 + 's' + (ok ? '' : '，退出码 ' + code) + '）');
      resolve({ id: task.id, label: task.label, ok, code: code == null ? -1 : code, ms, error: error ? String(error.message || error) : undefined });
    };
    child.on('error', (err) => finish(-1, err));
    child.on('close', (code) => finish(code == null ? -1 : code));
  });
}

async function runSuite(mode, opts) {
  const plan = tasksFor(mode, opts);
  const results = [];
  const runList = async (tasks) => {
    for (const task of tasks) results.push(await runTask(task));
  };
  if (plan.parallel.length) {
    const parallelResults = await Promise.all(plan.parallel.map(runTask));
    results.push(...parallelResults);
  }
  await runList(plan.serial);
  await runList(plan.post);
  const failed = results.filter((r) => !r.ok);
  const totalMs = results.reduce((n, r) => n + r.ms, 0);
  console.log('\n=== ' + (mode === 'lite' ? '轻量集' : mode === 'quick' ? '快速集' : '完整集') + '汇总 ===');
  for (const r of results) {
    console.log('  ' + (r.ok ? 'PASS' : 'FAIL') + '  ' + r.label + '  ' + Math.round(r.ms / 100) / 10 + 's');
  }
  console.log('共 ' + results.length + ' 项：' + (results.length - failed.length) + ' 通过 / ' + failed.length + ' 失败（累计 ' + Math.round(totalMs / 100) / 10 + 's）');
  if (failed.length) console.log('失败项：' + failed.map((r) => r.label).join('、'));
  return { ok: failed.length === 0, results, plan };
}

function main() {
  const args = process.argv.slice(2);
  const mode = args.find((a) => a === 'lite' || a === 'quick' || a === 'full') || 'quick';
  const dryRun = args.includes('--dry-run');
  const asJson = args.includes('--json');
  const i = args.indexOf('--soak-minutes');
  const opts = { soakMinutes: i >= 0 ? Number(args[i + 1]) : undefined };
  let plan;
  try { plan = tasksFor(mode, opts); }
  catch (e) { console.error(e.message); return 1; }
  if (dryRun) {
    const flat = plan.parallel.concat(plan.serial, plan.post);
    if (asJson) console.log(JSON.stringify({ mode, plan }, null, 2));
    else {
      console.log('测试集：' + mode + '（' + flat.length + ' 项）');
      for (const t of plan.parallel) console.log('  [parallel] ' + t.id + ' — ' + t.label + ' :: ' + t.cmd + ' ' + t.args.join(' '));
      for (const t of plan.serial) console.log('  [serial]   ' + t.id + ' — ' + t.label + ' :: ' + t.cmd + ' ' + t.args.join(' '));
      for (const t of plan.post) console.log('  [post]     ' + t.id + ' — ' + t.label + ' :: ' + t.cmd + ' ' + t.args.join(' '));
    }
    return 0;
  }
  const startedAt = Date.now();
  runSuite(mode, opts).then((r) => {
    console.log('总耗时 ' + Math.round((Date.now() - startedAt) / 100) / 10 + 's');
    process.exit(r.ok ? 0 : 1);
  }).catch((e) => { console.error(e); process.exit(1); });
  return null;
}

if (require.main === module) {
  const code = main();
  if (code != null) process.exit(code);
}
module.exports = { tasksFor, runTask, runSuite, main };