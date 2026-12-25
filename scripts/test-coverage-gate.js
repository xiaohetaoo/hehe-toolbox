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

t('CG5 受保护模块分支覆盖率低于阈值、缺分支数据或缺失必须失败', () => {
  const base = { overallMinPct: 50, branchProtected: { 'a.js': 80, 'b.js': 80 } };
  const ok = evaluateGate({ overallPct: 60, byFile: [{ rel: 'a.js', pct: 95, branchAll: 10, branchHit: 8, branchPct: 80 }, { rel: 'b.js', pct: 92, branchAll: 20, branchHit: 17, branchPct: 85 }] }, base);
  assert.strictEqual(ok.ok, true, JSON.stringify(ok.errors));
  const low = evaluateGate({ overallPct: 60, byFile: [{ rel: 'a.js', pct: 95, branchAll: 10, branchHit: 8, branchPct: 80 }, { rel: 'b.js', pct: 92, branchAll: 20, branchHit: 15, branchPct: 75 }] }, base);
  assert.strictEqual(low.ok, false);
  assert.ok(low.errors.some((e) => e.includes('b.js') && e.includes('分支覆盖率低于阈值')));
  const none = evaluateGate({ overallPct: 60, byFile: [{ rel: 'a.js', pct: 95, branchAll: 0, branchHit: 0, branchPct: 0 }, { rel: 'b.js', pct: 92, branchAll: 20, branchHit: 20, branchPct: 100 }] }, base);
  assert.ok(none.errors.some((e) => e.includes('a.js') && e.includes('没有可度量的分支')));
  const missing = evaluateGate({ overallPct: 60, byFile: [{ rel: 'a.js', pct: 95, branchAll: 10, branchHit: 8, branchPct: 80 }] }, base);
  assert.ok(missing.errors.some((e) => e.includes('b.js') && e.includes('分支覆盖率报告')));
});
done();