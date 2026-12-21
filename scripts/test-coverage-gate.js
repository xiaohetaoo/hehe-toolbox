'use strict';
/* 覆盖率门禁纯函数测试：不跑全量测试，只验证判定规则。 */
const assert = require('assert');
const { t, done } = require('./lib/harness');
const { evaluateGate } = require('./coverage-report');

function summary(overallPct, files, uncovered) {
  return {
    overallPct,
    byFile: files || [
      { rel: 'lib/path-guard.js', pct: 90 },
      { rel: 'lib/archive-guard.js', pct: 80 },
    ],
    uncoveredFiles: uncovered || [],
  };
}

t('CG1 达到基线且受保护模块达标时通过', () => {
  const baseline = { overallMinPct: 55, protected: { 'lib/path-guard.js': 85, 'lib/archive-guard.js': 75 }, maxUncoveredFiles: 1 };
  const r = evaluateGate(summary(55.2), baseline);
  assert.strictEqual(r.ok, true, JSON.stringify(r.errors));
});

t('CG2 整体覆盖率低于基线必须失败', () => {
  const r = evaluateGate(summary(54.9), { overallMinPct: 55 });
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors[0].includes('低于基线'));
});

t('CG3 受保护模块低于下限或缺失必须失败', () => {
  const baseline = { overallMinPct: 50, protected: { 'lib/archive-guard.js': 85, 'lib/missing.js': 50 } };
  const r = evaluateGate(summary(60), baseline);
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('lib/archive-guard.js') && e.includes('回退')));
  assert.ok(r.errors.some((e) => e.includes('lib/missing.js') && e.includes('未出现')));
});

t('CG4 单文件下限、零覆盖上限与非法基线均会被拦住', () => {
  const r1 = evaluateGate(summary(60, [{ rel: 'a.js', pct: 10 }]), { overallMinPct: 50, filesMinPct: 20 });
  assert.strictEqual(r1.ok, false);
  assert.ok(r1.errors[0].includes('单文件下限'));
  const r2 = evaluateGate(summary(60, [{ rel: 'a.js', pct: 90 }], ['x.js', 'y.js']), { overallMinPct: 50, maxUncoveredFiles: 1 });
  assert.strictEqual(r2.ok, false);
  assert.ok(r2.errors[0].includes('零覆盖文件数'));
  assert.strictEqual(evaluateGate(summary(60), null).ok, false);
  assert.strictEqual(evaluateGate(summary(60), { overallMinPct: 'abc' }).ok, false);
});

done();