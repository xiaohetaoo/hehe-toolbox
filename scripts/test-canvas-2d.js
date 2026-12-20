'use strict';
const { t, done, assert } = require('./lib/harness');
const Canvas2d = require('../lib/canvas-2d');
t('C2D-1 正常画布返回 2D 上下文', () => {
  const ctx = { fillRect() {} };
  assert.strictEqual(Canvas2d.get({ getContext: (k) => (k === '2d' ? ctx : null) }), ctx);
});
t('C2D-2 空对象/无 getContext/返回 null/抛异常 都给出可读错误而不是 TypeError', () => {
  for (const bad of [null, {}, { getContext: () => null }, { getContext: () => { throw new Error('oom'); } }]) {
    assert.throws(() => Canvas2d.get(bad), /画布|不支持/, '应抛出中文可读错误');
  }
});
done();
