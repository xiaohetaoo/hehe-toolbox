#!/usr/bin/env node
'use strict';
/* 冷启动基准：用真实的 Electron 主进程启动应用，读取 HEHE_BOOTTIME 打点，
 * 输出中位数与 P90，供启动优化前后对比与发版预算检查使用。
 *
 * 用法：
 *   node scripts/bench-startup.js [--runs=5] [--json] [--out=file.json] [--visible] [--gate]
 *
 * 每轮使用全新的 HEHE_TEST_DATA 临时目录（模拟首次冷启动的数据状态），
 * 以 HEHE_BENCH=1 启动：不跑全量冒烟，首页可交互后自动退出；所有临时目录跑完即删。
 * 默认隐藏窗口（避免打扰桌面）；加 --visible 测量真实可见窗口的启动耗时。
 * 不修改真实用户数据，输出含各阶段中位数/P90 与细分阶段差值。
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const EXE = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const args = process.argv.slice(2);
const getArg = (name, def) => {
  const hit = args.find((a) => a.startsWith('--' + name + '='));
  return hit ? hit.slice(name.length + 3) : def;
};
const RUNS = Math.max(1, Math.min(20, Number(getArg('runs', '5')) || 5));
const AS_JSON = args.includes('--json');
const GATE = args.includes('--gate');
const VISIBLE = args.includes('--visible');
const OUT = getArg('out', '');

function loadBudget() {
  const file = path.resolve(ROOT, getArg('budget', 'scripts/perf-budget.json'));
  if (!fs.existsSync(file)) {
    console.error('[bench] 找不到预算文件：' + file);
    process.exit(2);
  }
  return require(file);
}

function checkGate(summary, budgetOverride) {
  const budget = budgetOverride || loadBudget();
  const startup = (budget && budget.startupMs) || {};
  const violations = [];
  /* 优先按「基线 + 噪声容差」判定（正常态）；全新环境尚无基线时退回绝对预算兜底。 */
  const b = budget && budget.baseline;
  if (b && b.startupP50Ms && typeof b.startupP50Ms === 'object') {
    const tol = Number(b.noiseTolerancePct);
    const noise = (Number.isFinite(tol) && tol >= 0) ? tol : 10;
    const p90Base = b.startupP90Ms || {};
    for (const [name, base] of Object.entries(b.startupP50Ms)) {
      if (typeof base !== 'number') continue;
      const s = summary[name];
      if (!s || s.median == null) { violations.push(name + ' 缺少有效样本'); continue; }
      const limit = Math.ceil(base * (1 + noise / 100));
      if (s.median > limit) violations.push(name + ' median=' + s.median + 'ms 超过基线+噪声上限 ' + limit + 'ms（基线 ' + base + 'ms，容差 ' + noise + '%）');
      if (typeof p90Base[name] === 'number' && s.p90 != null) {
        const p90Limit = Math.ceil(p90Base[name] * (1 + noise / 100));
        if (s.p90 > p90Limit) violations.push(name + ' p90=' + s.p90 + 'ms 超过基线+噪声上限 ' + p90Limit + 'ms（基线 ' + p90Base[name] + 'ms，容差 ' + noise + '%）');
      }
    }
    return violations;
  }
  for (const [name, rule] of Object.entries(startup)) {
    const s = summary[name];
    if (!s || s.median == null) {
      violations.push(name + ' 缺少有效样本');
      continue;
    }
    if (typeof rule.median === 'number' && s.median > rule.median) {
      violations.push(name + ' median=' + s.median + 'ms 超过预算 ' + rule.median + 'ms');
    }
    if (typeof rule.p90 === 'number' && s.p90 != null && s.p90 > rule.p90) {
      violations.push(name + ' p90=' + s.p90 + 'ms 超过预算 ' + rule.p90 + 'ms');
    }
  }
  return violations;
}

const METRICS = [
  ['electron-loaded', '主进程 require(electron) 完成'],
  ['deps-loaded', '主进程模块依赖加载完成'],
  ['app-ready', 'Electron app ready'],
  ['store-loaded', '配置读取完成'],
  ['ready-to-show', '主窗首帧就绪'],
  ['renderer-loaded', '渲染层 did-finish-load'],
  ['core-eval-end', '渲染层核心脚本执行完成'],
  ['dom-content-loaded', '渲染层 DOMContentLoaded 开始处理'],
  ['shell-built', '应用外壳构建完成'],
  ['snapshot-resolved', '启动快照解析完成'],
  ['home-rendered', '首页首次渲染'],
  ['home-interactive', '首页异步收尾完成'],
];

/* 由打点差值得到的细分阶段耗时，便于定位启动瓶颈；不写入原始打点文件。 */
const DERIVED = [
  ['window-to-ready', 'window-created', 'ready-to-show', '建窗到首帧就绪'],
  ['window-to-core', 'window-created', 'core-eval-end', '建窗到核心脚本执行完成'],
  ['core-to-dcl', 'core-eval-end', 'dom-content-loaded', '核心脚本到 DOM 就绪'],
  ['dcl-to-shell', 'dom-content-loaded', 'shell-built', 'DOM 就绪到外壳构建完成'],
  ['shell-to-snapshot', 'shell-built', 'snapshot-resolved', '外壳到启动快照落地'],
  ['snapshot-to-rendered', 'snapshot-resolved', 'home-rendered', '快照落地到首页渲染'],
  ['ready-to-home', 'ready-to-show', 'home-rendered', '首帧到首页渲染'],
  ['home-to-interactive', 'home-rendered', 'home-interactive', '渲染到可交互收尾'],
  ['total-to-interactive', 'main-start', 'home-interactive', '主进程起到首页可交互'],
];

function deriveMarks(marks) {
  const out = Object.assign({}, marks);
  for (const [name, from, to] of DERIVED) {
    if (typeof marks[from] === 'number' && typeof marks[to] === 'number') out[name] = Math.max(0, marks[to] - marks[from]);
  }
  return out;
}

function parseBootFile(file) {
  const marks = {};
  if (!fs.existsSync(file)) return marks;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const [name, ms] = line.split('\t');
    if (name && ms != null && !(name in marks)) marks[name] = Number(ms);
  }
  return marks;
}

function nearestRank(sorted, p) {
  if (!sorted.length) return null;
  const idx = Math.max(0, Math.ceil(p * sorted.length) - 1);
  return sorted[Math.min(sorted.length - 1, idx)];
}

function runOnce(i) {
  const scratch = path.join(ROOT, '.tmp-bench-' + Date.now().toString(36) + '-' + i + '-' + Math.random().toString(36).slice(2, 6));
  const ud = path.join(scratch, 'ud');
  const bootFile = path.join(scratch, 'boot.tsv');
  fs.mkdirSync(ud, { recursive: true });
  const env = {
    ...process.env,
    TEMP: scratch,
    TMP: scratch,
    HEHE_TEST_DATA: ud,
    HEHE_BOOTTIME: bootFile,
    HEHE_BENCH: '1',
    HEHE_NOSPLASH: '1',
    ...(VISIBLE ? {} : { HEHE_TEST_HIDDEN: '1' }),
  };
  try {
    const r = spawnSync(EXE, ['--no-sandbox', '--disable-gpu', ROOT], {
      env, encoding: 'utf8', timeout: 90000, windowsHide: true,
    });
    const marks = deriveMarks(parseBootFile(bootFile));
    if (r.status !== 0) {
      return { ok: false, status: r.status, error: String(r.stderr || r.stdout || '').slice(-400), marks };
    }
    return { ok: true, marks };
  } finally {
    try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) {}
  }
}

function main() {
  if (!fs.existsSync(EXE)) {
    console.error('未找到 electron.exe：' + EXE);
    process.exit(2);
  }
  const runs = [];
  let failed = 0;
  for (let i = 0; i < RUNS; i++) {
    const r = runOnce(i);
    runs.push(r);
    if (!r.ok) {
      failed++;
      console.error('[bench] 第 ' + (i + 1) + ' 轮失败：status=' + r.status + ' ' + r.error);
    }
  }
  const okRuns = runs.filter((r) => r.ok);
  const summary = {};
  for (const [name] of METRICS.concat(DERIVED.map((d) => [d[0], d[3]]))) {
    const vals = okRuns.map((r) => r.marks[name]).filter((v) => typeof v === 'number').sort((a, b) => a - b);
    summary[name] = { median: nearestRank(vals, 0.5), p90: nearestRank(vals, 0.9), n: vals.length };
  }
  const result = {
    version: require(path.join(ROOT, 'package.json')).version,
    mode: VISIBLE ? 'visible' : 'hidden',
    runs: RUNS,
    ok: okRuns.length,
    failed,
    summary,
    samples: okRuns.map((r) => r.marks),
  };
  if (OUT) {
    fs.writeFileSync(path.resolve(ROOT, OUT), JSON.stringify(result, null, 2) + '\n');
  }
  if (AS_JSON) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log('启动基准 v' + result.version + '：' + result.ok + '/' + result.runs + ' 轮成功');
    for (const [name, desc] of METRICS.concat(DERIVED.map((d) => [d[0], d[3]]))) {
      const s = summary[name];
      if (s.median == null) continue;
      console.log('  ' + String(s.median).padStart(5) + ' ms (P90 ' + String(s.p90).padStart(5) + ')  ' + name + '  ' + desc);
    }
  }
  if (GATE) {
    if (failed) {
      console.error('[bench] 存在失败轮次，无法通过性能预算门禁');
    } else {
      const violations = checkGate(summary);
      if (violations.length) {
        for (const v of violations) console.error('[bench] 预算超标：' + v);
        failed += violations.length;
      } else {
        console.log('[bench] 性能预算门禁通过（' + Object.keys((loadBudget().startupMs) || {}).length + ' 项）');
      }
    }
  }
  process.exit(failed ? 1 : 0);
}

if (require.main === module) main();
module.exports = { METRICS, DERIVED, deriveMarks, parseBootFile, nearestRank, checkGate };