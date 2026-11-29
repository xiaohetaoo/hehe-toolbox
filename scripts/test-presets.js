'use strict';
/* lib/presets.js 的行为测试。纯逻辑，穷举边界。 */
const assert = require('assert');
const P = require('../lib/presets');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

const ALLOWED = ['crf', 'preset', 'resolution', 'fps', 'audioBitrate'];

/* ---- 1. 名字规范化 ---- */
t('R1 名字去空白、合并空格、限长', () => {
  assert.strictEqual(P.normalizeName('  高清  压制  '), '高清 压制');
  assert.strictEqual(P.normalizeName('x'.repeat(100)).length, P.MAX_NAME_LEN);
});

t('R2 空名字用兜底值', () => {
  assert.strictEqual(P.normalizeName('', '方案 1'), '方案 1');
  assert.strictEqual(P.normalizeName('   ', '默认'), '默认');
  assert.strictEqual(P.normalizeName(null, 'x'), 'x');
});

/* ---- 2. 值清洗 ---- */
t('R3 只保留已知字段，未知字段被丢弃并报告', () => {
  const r = P.cleanValues({ crf: 23, preset: 'slow', bogus: 1, another: 2 }, ALLOWED);
  assert.deepStrictEqual(Object.keys(r.clean).sort(), ['crf', 'preset']);
  assert.deepStrictEqual(r.dropped.sort(), ['another', 'bogus']);
});

t('R4 对象/数组值被丢弃（套用时还原不了）', () => {
  const r = P.cleanValues({ crf: 23, preset: { x: 1 }, resolution: [1, 2] }, ALLOWED);
  assert.deepStrictEqual(Object.keys(r.clean), ['crf']);
  assert.ok(r.dropped.includes('preset') && r.dropped.includes('resolution'));
});

t('R5 null/undefined 值被跳过（不是丢弃报告）', () => {
  const r = P.cleanValues({ crf: 23, preset: null, fps: undefined }, ALLOWED);
  assert.deepStrictEqual(Object.keys(r.clean), ['crf']);
  assert.deepStrictEqual(r.dropped, [], 'null 不该算"未知字段"');
});

t('R6 超长字符串被截断', () => {
  const long = 'a'.repeat(800);
  const r = P.cleanValues({ crf: long }, ALLOWED);
  assert.strictEqual(r.clean.crf.length, 500);
});

t('R7 畸形 values 输入不抛', () => {
  for (const bad of [null, undefined, 'str', 42, [], true]) {
    assert.doesNotThrow(() => P.cleanValues(bad, ALLOWED), '输入 ' + JSON.stringify(bad));
  }
});

/* ---- 3. 增改 ---- */
t('R8 新增一套', () => {
  const r = P.upsert([], '高清', { crf: 20, preset: 'slow' }, ALLOWED);
  assert.strictEqual(r.error, '');
  assert.strictEqual(r.list.length, 1);
  assert.strictEqual(r.list[0].name, '高清');
  assert.deepStrictEqual(r.list[0].values, { crf: 20, preset: 'slow' });
});

t('R9 同名视为覆盖，不产生第二条', () => {
  let r = P.upsert([], '高清', { crf: 20 }, ALLOWED);
  r = P.upsert(r.list, '高清', { crf: 18 }, ALLOWED);
  assert.strictEqual(r.list.length, 1, '产生了重复方案');
  assert.strictEqual(r.list[0].values.crf, 18, '没更新成新值');
});

t('R10 名字有空白差异时仍视为同名（避免存出"高清"和"高清 "两条）', () => {
  let r = P.upsert([], '高清', { crf: 20 }, ALLOWED);
  r = P.upsert(r.list, '  高清 ', { crf: 18 }, ALLOWED);
  assert.strictEqual(r.list.length, 1, '空白差异被当成两个方案');
});

t('R11 空名字被拒（否则界面上出现一行无名的方案）', () => {
  const r = P.upsert([], '   ', { crf: 20 }, ALLOWED);
  assert.strictEqual(r.error, 'name-empty');
  assert.strictEqual(r.list.length, 0);
});

t('R12 没有任何有效值时被拒', () => {
  const r = P.upsert([], '空', { bogus: 1 }, ALLOWED);
  assert.strictEqual(r.error, 'no-values');
});

t('R13 超过上限被拒（防止塞满 store 与界面）', () => {
  let list = [];
  for (let i = 0; i < P.MAX_PRESETS; i++) {
    list = P.upsert(list, 'p' + i, { crf: i }, ALLOWED).list;
  }
  const r = P.upsert(list, 'overflow', { crf: 1 }, ALLOWED);
  assert.strictEqual(r.error, 'too-many');
  assert.strictEqual(r.list.length, P.MAX_PRESETS);
});

t('R14 覆盖已有方案不受上限影响', () => {
  let list = [];
  for (let i = 0; i < P.MAX_PRESETS; i++) {
    list = P.upsert(list, 'p' + i, { crf: i }, ALLOWED).list;
  }
  const r = P.upsert(list, 'p0', { crf: 99 }, ALLOWED);
  assert.strictEqual(r.error, '', '覆盖被上限误拦');
  assert.strictEqual(r.list.length, P.MAX_PRESETS);
});

/* ---- 4. 删除 ---- */
t('R15 按名字删除，其余保留', () => {
  let list = P.upsert([], 'a', { crf: 1 }, ALLOWED).list;
  list = P.upsert(list, 'b', { crf: 2 }, ALLOWED).list;
  const r = P.remove(list, 'a');
  assert.strictEqual(r.length, 1);
  assert.strictEqual(r[0].name, 'b');
});

t('R16 删除不存在的名字不报错', () => {
  const list = P.upsert([], 'a', { crf: 1 }, ALLOWED).list;
  assert.strictEqual(P.remove(list, 'nope').length, 1);
});

/* ---- 5. 套用 ---- */
t('R17 valuesToApply 只返回方案里有的字段（没存的别动）', () => {
  const preset = { name: 'x', values: { crf: 20 } };
  const v = P.valuesToApply(preset, ALLOWED);
  assert.deepStrictEqual(v, { crf: 20 });
  assert.ok(!('preset' in v), '方案里没有的字段被填了');
});

t('R18 套用时也会丢弃未知字段（旧方案残留）', () => {
  const preset = { name: 'x', values: { crf: 20, removedField: 1 } };
  const v = P.valuesToApply(preset, ALLOWED);
  assert.deepStrictEqual(v, { crf: 20 });
});

t('R19 空/畸形方案返回空对象', () => {
  for (const bad of [null, undefined, {}, { values: null }, { values: 'x' }]) {
    assert.deepStrictEqual(P.valuesToApply(bad, ALLOWED), {});
  }
});

/* ---- 6. 读取兜底 ---- */
t('R20 sanitizeList 过滤坏项（null/字符串/缺 values/空名）', () => {
  const raw = [
    null,
    'garbage',
    42,
    { name: 'ok', values: { crf: 20 } },
    { name: '', values: { crf: 1 } },
    { name: 'no-values' },
    { name: 'bad-values', values: {} },
    { name: 'only-unknown', values: { bogus: 1 } },
  ];
  const r = P.sanitizeList(raw, ALLOWED);
  assert.strictEqual(r.length, 1, '应只留下 1 条，实际 ' + r.length + '：' + JSON.stringify(r));
  assert.strictEqual(r[0].name, 'ok');
});

t('R21 sanitizeList 对非数组返回空', () => {
  for (const bad of [null, undefined, {}, 'str', 42]) {
    assert.deepStrictEqual(P.sanitizeList(bad, ALLOWED), []);
  }
});

t('R22 sanitizeList 也遵守上限', () => {
  const raw = [];
  for (let i = 0; i < 50; i++) raw.push({ name: 'p' + i, values: { crf: i } });
  assert.strictEqual(P.sanitizeList(raw, ALLOWED).length, P.MAX_PRESETS);
});

/* ---- 7. 往返 ---- */
t('R23 存 → 读 → 套用 全程一致', () => {
  const values = { crf: 22, preset: 'medium', resolution: '1080p' };
  const r1 = P.upsert([], '测试方案', values, ALLOWED);
  const r2 = P.sanitizeList(JSON.parse(JSON.stringify(r1.list)), ALLOWED);
  const applied = P.valuesToApply(r2[0], ALLOWED);
  assert.deepStrictEqual(applied, values);
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
