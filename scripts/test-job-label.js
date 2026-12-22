'use strict';
/* lib/job-id.js 的 labelFor：任务 id 没有自带 label 时的兜底名称。 */
const assert = require('assert');
const J = require('../lib/job-id');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

t('JL1 已知前缀返回中文名称', () => {
  assert.ok(J.labelFor('dl12').length > 0, 'dl 没有名称');
  assert.ok(J.labelFor('prs3').length > 0, 'prs 没有名称');
  assert.ok(J.labelFor('bak7.1').length > 0, 'bak 没有名称');
});

t('JL2 未知前缀返回空串，不伪造名称', () => {
  assert.strictEqual(J.labelFor('unknown1'), '');
  assert.strictEqual(J.labelFor(''), '');
  assert.strictEqual(J.labelFor(null), '');
});

t('JL3 大小写不敏感', () => {
  assert.strictEqual(J.labelFor('DL9'), J.labelFor('dl9'));
});

t('JL4 belongsTo/claimJobId/acceptsEvent：非字符串与空前缀拒绝、已认领隔离、未认领按前缀认领', () => {
  assert.strictEqual(J.belongsTo(null, 'avc'), false);
  assert.strictEqual(J.belongsTo('', 'avc'), false);
  assert.strictEqual(J.belongsTo('avc12', null), false);
  assert.strictEqual(J.belongsTo('avc12', ''), false);
  assert.strictEqual(J.belongsTo('avc12', 'avc'), true);
  assert.strictEqual(J.belongsTo('avc12x', 'avc'), false);
  assert.deepStrictEqual(J.claimJobId({ current: 'avc1', incoming: 'avc1', prefix: 'avc' }), { id: 'avc1', claimed: false, belongs: true });
  assert.deepStrictEqual(J.claimJobId({ current: 'avc1', incoming: 'avc2', prefix: 'avc' }), { id: 'avc1', claimed: false, belongs: false });
  assert.deepStrictEqual(J.claimJobId({ current: null, incoming: 'bad', prefix: 'avc' }), { id: null, claimed: false, belongs: false });
  assert.deepStrictEqual(J.claimJobId({ current: null, incoming: 'avc7', prefix: 'avc' }), { id: 'avc7', claimed: true, belongs: true });
  assert.strictEqual(J.acceptsEvent({ current: 'avc1', incoming: 'avc1', prefix: 'avc' }), true);
  assert.strictEqual(J.acceptsEvent({ current: 'avc1', incoming: 'avc2', prefix: 'avc' }), false);
  assert.strictEqual(J.acceptsEvent({ current: null, incoming: 'avc3', prefix: 'avc' }), true);
  assert.strictEqual(J.acceptsEvent({ current: null, incoming: 'other', prefix: 'avc' }), false);
});

console.log('\n' + pass + ' passed, ' + fail + ' failed');
if (fail) process.exitCode = 1;