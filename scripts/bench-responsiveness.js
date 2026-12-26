'use strict';
/* 首屏可交互后的响应性基准：真实 Electron 观测 5 秒长任务/TBT、主进程事件循环延迟
 * 与点击首个可见反馈耗时，并与 scripts/perf-budget.json 的 responsiveness 预算比对。
 * 用法：node scripts/bench-responsiveness.js [--runs 3] [--observe-ms 5500] [--json] [--gate] [--out path] */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const EXE = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const BUDGET = path.join(__dirname, 'perf-budget.json');
const argv = process.argv.slice(2);
const AS_JSON = argv.includes('--json');
const GATE = argv.includes('--gate');
const VISIBLE = !argv.includes('--hidden');
function argVal(name, def) {
  const i = argv.indexOf(name);
  if (i >= 0 && argv[i + 1]) return argv[i + 1];
  return def;
}
const RUNS = Math.max(1, Number(argVal('--runs', '3')) || 3);
const OBSERVE_MS = Math.max(1000, Number(argVal('--observe-ms', '5500')) || 5500);
const OUT = argVal('--out', '');

function percentile(values, p) {
  if (!values.length) return null;
  const s = values.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))];
}

function runOnce(i) {
  const scratch = path.join(ROOT, '.tmp-resp-' + Date.now().toString(36) + '-' + i + '-' + Math.random().toString(36).slice(2, 6));
  const ud = path.join(scratch, 'ud');
  const reportFile = path.join(scratch, 'report.json');
  fs.mkdirSync(ud, { recursive: true });
  const env = Object.assign({}, process.env, {
    TEMP: scratch, TMP: scratch, HEHE_TEST_DATA: ud, HEHE_BENCH: '1', HEHE_NOSPLASH: '1',
    HEHE_TEST_HIDDEN: VISIBLE ? '' : '1', HEHE_BENCH_OBSERVE_MS: String(OBSERVE_MS), HEHE_BENCH_REPORT: reportFile,
  });
  try {
    const r = spawnSync(EXE, ['--no-sandbox', '--disable-gpu', ROOT], {
      env, encoding: 'utf8', timeout: 90000, windowsHide: true,
    });
    if (r.status !== 0 || !fs.existsSync(reportFile)) {
      return { ok: false, error: 'exit=' + r.status + ' ' + String(r.stderr || r.stdout || '').slice(-300) };
    }
    const rep = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
    if (rep.error) return { ok: false, error: rep.error, report: rep };
    const snap = rep.renderer || {};
    const longTasks = Array.isArray(snap.longTasks) ? snap.longTasks : [];
    const tbt = longTasks.reduce((n, t) => n + Math.max(0, Number(t.dur || 0) - 50), 0);
    const maxLongTask = longTasks.reduce((m, t) => Math.max(m, Number(t.dur || 0)), 0);
    const over100 = longTasks.filter((t) => Number(t.dur || 0) > 100).length;
    const post = (rep.diagnostics && rep.diagnostics.postInteractive) || null;
    const clicks = Array.isArray(rep.clicks) ? rep.clicks.map(Number).filter(Number.isFinite) : [];
    return {
      ok: true,
      tbtMs: Math.round(tbt),
      maxLongTaskMs: Math.round(maxLongTask),
      longTasksOver100: over100,
      idleMaxLagMs: post ? Number(post.maxDelayMs) : null,
      idleAvgLagMs: post ? Number(post.avgLagMs) : null,
      postMaxTaskMs: post ? Number(post.maxTaskMs) : null,
      clicksMs: clicks,
      navigation: snap.navigation || null,
      post: post || null,
    };
  } finally {
    try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) {}
  }
}

function loadBudget() {
  try { return JSON.parse(fs.readFileSync(BUDGET, 'utf8')); } catch (e) { return {}; }
}

function evaluate(rows, budget, visible) {
  const b = (budget.responsiveness || {});
  const okRows = rows.filter((r) => r.ok);
  const clickAll = okRows.flatMap((r) => r.clicksMs || []);
  const summary = {
    runs: RUNS,
    ok: okRows.length,
    mode: visible === false ? 'hidden' : 'visible',
    tbtP90Ms: percentile(okRows.map((r) => r.tbtMs), 0.9),
    maxLongTaskMs: okRows.length ? Math.max(...okRows.map((r) => r.maxLongTaskMs)) : null,
    idleMaxLagMs: okRows.length ? Math.max(...okRows.map((r) => r.idleMaxLagMs || 0)) : null,
    clickP75Ms: percentile(clickAll, 0.75),
    clickP95Ms: percentile(clickAll, 0.95),
  };
  const violations = [];
  if (okRows.length !== RUNS) violations.push('观测轮次失败 ' + (RUNS - okRows.length) + '/' + RUNS);
  if (b.maxLongTaskMs != null && summary.maxLongTaskMs != null && summary.maxLongTaskMs > b.maxLongTaskMs) {
    violations.push('首屏后 5 秒内最长任务 ' + summary.maxLongTaskMs + 'ms 超过 ' + b.maxLongTaskMs + 'ms');
  }
  if (b.tbtP90Ms != null && summary.tbtP90Ms != null && summary.tbtP90Ms > b.tbtP90Ms) {
    violations.push('TBT P90 ' + summary.tbtP90Ms + 'ms 超过 ' + b.tbtP90Ms + 'ms');
  }
  if (b.idleEventLoopMaxMs != null && summary.idleMaxLagMs != null && summary.idleMaxLagMs > b.idleEventLoopMaxMs) {
    violations.push('首屏后事件循环最大延迟 ' + summary.idleMaxLagMs + 'ms 超过 ' + b.idleEventLoopMaxMs + 'ms');
  }
  if (visible !== false) {
    if (b.clickP75Ms != null && summary.clickP75Ms != null && summary.clickP75Ms > b.clickP75Ms) {
      violations.push('点击反馈 P75 ' + summary.clickP75Ms + 'ms 超过 ' + b.clickP75Ms + 'ms');
    }
    if (b.clickP95Ms != null && summary.clickP95Ms != null && summary.clickP95Ms > b.clickP95Ms) {
      violations.push('点击反馈 P95 ' + summary.clickP95Ms + 'ms 超过 ' + b.clickP95Ms + 'ms');
    }
  }
  return { summary, violations };
}

if (require.main === module) {
  if (!fs.existsSync(EXE)) {
    console.error('未找到 electron.exe：' + EXE);
    process.exit(2);
  }
  const rows = [];
  for (let i = 0; i < RUNS; i++) {
    const r = runOnce(i);
    rows.push(r);
    if (!r.ok) console.error('[resp] 第 ' + (i + 1) + ' 轮失败：' + r.error);
  }
  const budget = loadBudget();
  const { summary, violations } = evaluate(rows, budget, VISIBLE);
  const result = { version: require(path.join(ROOT, 'package.json')).version, mode: VISIBLE ? 'visible' : 'hidden', observeMs: OBSERVE_MS, summary, violations, rows };
  if (OUT) fs.writeFileSync(path.resolve(ROOT, OUT), JSON.stringify(result, null, 2) + '\n');
  if (AS_JSON) console.log(JSON.stringify(result, null, 2));
  else {
    console.log('响应性基准：' + summary.ok + '/' + summary.runs + ' 轮成功');
    console.log('  TBT P90=' + summary.tbtP90Ms + 'ms 最长任务=' + summary.maxLongTaskMs + 'ms 事件循环最大延迟=' + summary.idleMaxLagMs + 'ms');
    console.log('  点击反馈 P75=' + summary.clickP75Ms + 'ms P95=' + summary.clickP95Ms + 'ms');
  }
  if (GATE) {
    if (violations.length) {
      for (const v of violations) console.error('[resp] 预算超标：' + v);
      process.exit(1);
    }
    console.log('[resp] 响应性预算门禁通过');
  }
  if (summary.ok !== RUNS) process.exit(1);
}
module.exports = { runOnce, evaluate, percentile };