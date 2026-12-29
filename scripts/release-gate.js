'use strict';
/* 发版重门禁（本地一键跑完 CI 曾经连续拦下的几道关）。
 *
 * 背景（2026-12-29 v0.15.2 发版复盘）：
 *   本地 release:preflight 只覆盖静态检查与产物就绪，不跑覆盖率、变异和可复现构建；
 *   结果同一次发版连续 3 次推送才暴露：
 *     1) test-ui-display-matrix 在 CI 小屏桌面下的 DPI 断言误报；
 *     2) TypeScript 编译展开后覆盖率口径未校准，lib/ocr-guard.js 差 0.4%；
 *     3) 变异体 G200 存活。
 *   每轮都要等 GitHub CI 约 27 分钟，三轮下来把发版拖成数小时。
 *
 * 现在把「CI 独有的重门禁」前置到本地：preflight / coverage / mutation 并行跑，
 * 最后跑可复现构建（它会重建 dist-renderer，不能与 preflight 的产物新鲜度检查并发）。
 * 默认不含完整 npm test（UI 像素基线在 CPU 争抢下可能抖动），需要时加 --with-tests。
 *
 * 用法：
 *   node scripts/release-gate.js                 # 约 13~17 分钟（本机实测，取决于硬件；变异占大头）
 *   node scripts/release-gate.js --with-tests    # 再串行跑一遍完整 npm test
 *   node scripts/release-gate.js --no-preflight  # 只跑覆盖率 + 变异 + 可复现
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { readText } = require('./lib/harness');

const ROOT = path.resolve(__dirname, '..');
const REPORT_TEMP = [
  'reports/coverage-summary.json',
  'reports/coverage-summary.txt',
  'reports/coverage-unit-run.log',
];
const RAW_TEMP = '.tmp-coverage-raw';

function buildPlan(opts) {
  const o = opts || {};
  const parallel = [];
  if (!o.noPreflight) {
    parallel.push({ id: 'preflight', label: '发版预检（静态门禁 / 产物 / 商店就绪）', script: 'scripts/release-preflight.js', args: [] });
  }
  parallel.push({ id: 'coverage', label: '覆盖率门禁（unit + V8）', script: 'scripts/coverage-report.js', args: ['--gate'] });
  parallel.push({ id: 'mutation', label: '变异门禁（全量安全变异体）', script: 'scripts/mutation-test.js', args: [] });
  const serial = [{ id: 'reproducible', label: '可复现构建校验', script: 'scripts/verify-reproducible.js', args: [] }];
  if (o.withTests) {
    serial.unshift({ id: 'tests', label: '完整回归测试（npm test）', script: 'scripts/run-tests.js', args: [] });
  }
  return { parallel, serial };
}

function runStep(step) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn(process.execPath, [path.join(ROOT, step.script)].concat(step.args || []), {
      cwd: ROOT,
      env: Object.assign({}, process.env, { FORCE_COLOR: '0' }),
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d.toString(); });
    child.stderr.on('data', (d) => { err += d.toString(); });
    child.on('error', (e) => {
      resolve({ step, ok: false, code: -1, sec: (Date.now() - t0) / 1000, output: String(e.message || e) });
    });
    child.on('close', (code) => {
      resolve({ step, ok: code === 0, code, sec: (Date.now() - t0) / 1000, output: (out + err).trim() });
    });
  });
}

function tailLines(text, n) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trimEnd()).filter(Boolean);
  return lines.slice(-n).join('\n');
}

function cleanGeneratedReports() {
  for (const rel of REPORT_TEMP) {
    try { fs.rmSync(path.join(ROOT, rel), { force: true }); } catch (e) { /* 清理失败不影响门禁结论 */ }
  }
  try { fs.rmSync(path.join(ROOT, RAW_TEMP), { recursive: true, force: true }); } catch (e) { /* 同上 */ }
}

function reportResult(r) {
  console.log((r.ok ? '  ✓ ' : '  ✗ ') + r.step.label + '  ' + r.sec.toFixed(1) + 's' + (r.ok ? '' : '  (exit ' + r.code + ')'));
  if (!r.ok) {
    const tail = tailLines(r.output, 25);
    if (tail) console.log(tail.split('\n').map((l) => '      ' + l).join('\n'));
    if (r.step.id === 'coverage') {
      try {
        const log = readText(path.join(ROOT, 'reports', 'coverage-unit-run.log'));
        const fails = log.split(/\r?\n/).filter((l) => /^\s*(FAIL|✗)\s/.test(l)).slice(-12);
        if (fails.length) console.log(fails.map((l) => '      ' + l.trim()).join('\n'));
      } catch (e) { /* 没有日志时忽略 */ }
    }
  }
}

async function runGate(opts) {
  const plan = buildPlan(opts);
  const t0 = Date.now();
  console.log('=== 发版重门禁 ===\n');
  console.log('阶段一（并行）：' + plan.parallel.map((s) => s.id).join('、'));
  for (const s of plan.parallel) console.log('  … ' + s.label);
  const par = await Promise.all(plan.parallel.map(runStep));
  for (const r of par) reportResult(r);

  const results = par.slice();
  if (plan.serial.length) {
    console.log('\n阶段二（串行，避免与产物检查/UI 像素基线并发）：' + plan.serial.map((s) => s.id).join('、'));
    for (const s of plan.serial) {
      console.log('  … ' + s.label);
      const r = await runStep(s);
      reportResult(r);
      results.push(r);
      if (!r.ok && s.id === 'tests') {
        console.log('\n完整回归未通过，跳过后续产物门禁。');
        break;
      }
    }
  }

  const bad = results.filter((r) => !r.ok);
  console.log('\n' + '='.repeat(56));
  console.log('发版重门禁：' + (results.length - bad.length) + ' / ' + results.length + ' 通过，用时 ' + ((Date.now() - t0) / 1000).toFixed(1) + 's');
  if (bad.length) {
    console.log('未通过：' + bad.map((r) => r.step.id).join('、'));
    console.log('诊断日志暂留在 reports/coverage-summary.* 与 reports/coverage-unit-run.log，排查后可删除。');
    return 1;
  }
  cleanGeneratedReports();
  console.log('✓ 重门禁全过，可以按 release:tag 走打标签与发布。');
  return 0;
}

async function main(argv) {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log('用法：node scripts/release-gate.js [--with-tests] [--no-preflight]');
    console.log('  --with-tests     额外串行跑完整 npm test（约 +18 分钟；UI 像素基线不与重门禁并发）');
    console.log('  --no-preflight   跳过 release-preflight（只跑覆盖率 / 变异 / 可复现构建）');
    return 0;
  }
  return runGate({ withTests: argv.includes('--with-tests'), noPreflight: argv.includes('--no-preflight') });
}

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => process.exit(code)).catch((e) => {
    console.error('发版重门禁异常：' + (e && e.message ? e.message : e));
    process.exit(1);
  });
}

module.exports = { buildPlan, runStep, cleanGeneratedReports, tailLines };