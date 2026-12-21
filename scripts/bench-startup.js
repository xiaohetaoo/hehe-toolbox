#!/usr/bin/env node
'use strict';
/* 冷启动基准：用真实的 Electron 主进程启动应用，读取 HEHE_BOOTTIME 打点，
 * 输出中位数与 P90，供启动优化前后对比与发版预算检查使用。
 *
 * 用法：
 *   node scripts/bench-startup.js [--runs=5] [--json] [--out=file.json]
 *
 * 每轮使用全新的 HEHE_TEST_DATA 临时目录（模拟首次冷启动的数据状态），
 * 以 HEHE_SMOKE=1 启动并在冒烟完成后自动退出；所有临时目录跑完即删。
 * 不修改真实用户数据，也不显示窗口（HEHE_TEST_HIDDEN=1）。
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
const OUT = getArg('out', '');

function loadBudget() {
  const file = path.resolve(ROOT, getArg('budget', 'scripts/perf-budget.json'));
  if (!fs.existsSync(file)) {
    console.error('[bench] 找不到预算文件：' + file);
    process.exit(2);
  }
  return require(file);
}

function checkGate(summary) {
  const budget = loadBudget();
  const startup = (budget && budget.startupMs) || {};
  const violations = [];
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
  ['home-rendered', '首页首次渲染'],
  ['home-interactive', '首页异步收尾完成'],
];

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
    HEHE_SMOKE: '1',
    HEHE_NOSPLASH: '1',
    HEHE_TEST_HIDDEN: '1',
  };
  try {
    const r = spawnSync(EXE, ['--no-sandbox', '--disable-gpu', ROOT], {
      env, encoding: 'utf8', timeout: 90000, windowsHide: true,
    });
    const marks = parseBootFile(bootFile);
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
  for (const [name] of METRICS) {
    const vals = okRuns.map((r) => r.marks[name]).filter((v) => typeof v === 'number').sort((a, b) => a - b);
    summary[name] = { median: nearestRank(vals, 0.5), p90: nearestRank(vals, 0.9), n: vals.length };
  }
  const result = {
    version: require(path.join(ROOT, 'package.json')).version,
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
    for (const [name, desc] of METRICS) {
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

main();