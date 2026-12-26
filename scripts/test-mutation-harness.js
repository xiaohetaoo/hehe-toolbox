'use strict';
/* 变异测试基础设施自检：锚点必须能在当前源码里命中，且替换后语法合法。
 * 这样实现改动导致锚点漂移时，能在这里直接指出来，而不是让 CI 报「变异体异常」。
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { MUTANTS, CORE_MODULES, MIN_MUTANTS_PER_CORE, MIN_CORE_SCORE_PCT, summarizeByModule, checkCoreGate } = require('./mutation-test');
const { t, done, srcText } = require('./lib/harness');

const ROOT = path.resolve(__dirname, '..');
function readTarget(rel) {
  return srcText(rel, { raw: true, fileOnly: true });
}

t('MH-1 每个变异体目标与测试脚本都存在', () => {
  for (const m of MUTANTS) {
    assert.ok(fs.existsSync(path.join(ROOT, m.file)), m.id + ' 目标不存在：' + m.file);
    assert.ok(fs.existsSync(path.join(ROOT, m.test)), m.id + ' 测试不存在：' + m.test);
  }
});

t('MH-2 每个变异体锚点在源码中唯一命中', () => {
  for (const m of MUTANTS) {
    const src = readTarget(m.file);
    const first = src.indexOf(m.from);
    assert.ok(first >= 0, m.id + ' 锚点未命中：' + m.file);
    assert.strictEqual(src.indexOf(m.from, first + 1), -1, m.id + ' 锚点命中多次：' + m.file);
  }
});

t('MH-3 替换后的源码仍是合法 JavaScript', () => {
  for (const m of MUTANTS) {
    const src = readTarget(m.file);
    const mutated = src.split(m.from).join(m.to);
    assert.notStrictEqual(mutated, src, m.id + ' 替换没有产生变化');
    assert.doesNotThrow(() => new Function(mutated), m.id + ' 替换后语法错误');
  }
});

t('MH-4 变异体编号唯一且字段完整', () => {
  const ids = new Set();
  for (const m of MUTANTS) {
    assert.ok(m.id && m.desc && m.file && m.from && m.to && m.test, '变异体字段不完整');
    assert.ok(!ids.has(m.id), '编号重复：' + m.id);
    ids.add(m.id);
  }
  assert.ok(MUTANTS.length >= 240, '变异体数量过少：' + MUTANTS.length);
});

t('MH-5 每个核心模块至少 15 个变异体，模块击杀率不低于 70%', () => {
  const counts = {};
  for (const m of MUTANTS) counts[m.file] = (counts[m.file] || 0) + 1;
  for (const file of CORE_MODULES) {
    assert.ok((counts[file] || 0) >= MIN_MUTANTS_PER_CORE, file + ' 变异体不足：' + (counts[file] || 0));
  }
  assert.ok(CORE_MODULES.length >= 16, '核心模块清单不完整');
  /* 门禁纯函数：10/15 击杀（66.7%）不过，11/15（73.3%）过；少于 15 个也不过。 */
  const killed = Object.fromEntries(CORE_MODULES.map((f) => [f, {
    total: 15, killed: 11, survived: 4, errors: 0, scorePct: 73.3,
  }]));
  assert.deepStrictEqual(checkCoreGate(killed), []);
  const low = JSON.parse(JSON.stringify(killed));
  low['lib/archive-guard.js'] = { total: 15, killed: 10, survived: 5, errors: 0, scorePct: 66.7 };
  assert.ok(checkCoreGate(low).some((p) => p.includes('archive-guard')));
  const few = JSON.parse(JSON.stringify(killed));
  few['lib/path-guard.js'] = { total: 14, killed: 14, survived: 0, errors: 0, scorePct: 100 };
  assert.ok(checkCoreGate(few).some((p) => p.includes('变异体不足')));
  const rows = MUTANTS.slice(0, 3).map((m) => ({ id: m.id, status: 'killed' }));
  const summary = summarizeByModule(MUTANTS.slice(0, 3), rows);
  for (const m of MUTANTS.slice(0, 3)) assert.ok(summary[m.file].killed >= 1);
  assert.ok(MIN_CORE_SCORE_PCT === 70);
});

done();