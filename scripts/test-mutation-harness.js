'use strict';
/* 变异测试基础设施自检：锚点必须能在当前源码里命中，且替换后语法合法。
 * 这样实现改动导致锚点漂移时，能在这里直接指出来，而不是让 CI 报「变异体异常」。
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { MUTANTS } = require('./mutation-test');
const { t, done, readText } = require('./lib/harness');

const ROOT = path.resolve(__dirname, '..');

t('MH-1 每个变异体目标与测试脚本都存在', () => {
  for (const m of MUTANTS) {
    assert.ok(fs.existsSync(path.join(ROOT, m.file)), m.id + ' 目标不存在：' + m.file);
    assert.ok(fs.existsSync(path.join(ROOT, m.test)), m.id + ' 测试不存在：' + m.test);
  }
});

t('MH-2 每个变异体锚点在源码中唯一命中', () => {
  for (const m of MUTANTS) {
    const src = readText(m.file);
    const first = src.indexOf(m.from);
    assert.ok(first >= 0, m.id + ' 锚点未命中：' + m.file);
    assert.strictEqual(src.indexOf(m.from, first + 1), -1, m.id + ' 锚点命中多次：' + m.file);
  }
});

t('MH-3 替换后的源码仍是合法 JavaScript', () => {
  for (const m of MUTANTS) {
    const src = readText(m.file);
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
  assert.ok(MUTANTS.length >= 5, '变异体数量过少');
});

done();