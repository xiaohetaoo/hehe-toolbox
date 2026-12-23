'use strict';
/* 纯状态机行为测试：合法转移、自转移、非法转移拒绝并记录、构造期校验与历史快照。 */
const { t, done, assert } = require('./lib/harness');
const { createStateMachine } = require('../lib/state-machine');

function dragMachine(events) {
  return createStateMachine({
    initial: 'idle',
    states: ['idle', 'dragging', 'settling', 'cancelled'],
    transitions: {
      idle: { down: 'dragging' },
      dragging: { move: 'dragging', drop: 'settling', blur: 'cancelled', cancel: 'cancelled' },
      settling: { done: 'idle' },
      cancelled: {},
    },
    onIllegal: (info) => events.push(info),
  });
}

t('SM1 合法转移按转移表推进并记录序号与历史', () => {
  const illegal = [];
  const m = dragMachine(illegal);
  assert.strictEqual(m.current(), 'idle');
  assert.strictEqual(m.can('down'), true);
  assert.strictEqual(m.can('drop'), false);
  let r = m.send('down');
  assert.deepStrictEqual(r, { ok: true, from: 'idle', to: 'dragging', event: 'down' });
  r = m.send('move');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(m.current(), 'dragging', '实现可定义自转移');
  r = m.send('drop');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(m.current(), 'settling');
  r = m.send('done');
  assert.strictEqual(m.current(), 'idle');
  assert.deepStrictEqual(illegal, [], '全程不应触发非法记录');
  const h = m.history();
  assert.strictEqual(h.length, 4);
  assert.deepStrictEqual(h.map((x) => x.seq), [1, 2, 3, 4]);
  h[0].to = 'cancelled';
  assert.strictEqual(m.history()[0].to, 'dragging', 'history 必须返回副本');
});

t('SM2 非法转移不改变状态、返回稳定错误码并触发 onIllegal', () => {
  const illegal = [];
  const m = dragMachine(illegal);
  const r = m.send('drop');
  assert.deepStrictEqual(r, { ok: false, from: 'idle', event: 'drop', code: 'ILLEGAL_TRANSITION' });
  assert.strictEqual(m.current(), 'idle');
  assert.deepStrictEqual(illegal, [{ from: 'idle', event: 'drop', code: 'ILLEGAL_TRANSITION' }]);
  assert.strictEqual(m.history().length, 0);
  m.send('down');
  m.send('cancel');
  assert.strictEqual(m.current(), 'cancelled');
  const after = m.send('down');
  assert.strictEqual(after.ok, false, '终态不应允许回到拖动');
  assert.strictEqual(m.current(), 'cancelled');
  assert.strictEqual(illegal.length, 2);
  m.reset();
  assert.strictEqual(m.current(), 'idle', 'reset 回到初始状态');
  assert.strictEqual(m.history().length, 2, 'reset 不抹掉历史，归位后仍可追踪');
});

t('SM3 构造期拒绝未登记初始状态与未登记转移目标，回调异常不影响状态', () => {
  assert.throws(() => createStateMachine({
    initial: 'ghost', states: ['idle'], transitions: {},
  }), /初始状态未登记/);
  assert.throws(() => createStateMachine({
    initial: 'idle', states: ['idle'], transitions: { idle: { go: 'missing' } },
  }), /转移目标未登记/);
  assert.throws(() => createStateMachine({ initial: 'idle', states: [], transitions: {} }), /缺少状态集合/);
  const m = createStateMachine({
    initial: 'a', states: ['a', 'b'],
    transitions: { a: { go: 'b' }, b: { go: 'a' } },
    onTransition: () => { throw new Error('listener boom'); },
  });
  const r = m.send('go');
  assert.strictEqual(r.ok, true, '监听器异常不能把已提交的转移改成失败');
  assert.strictEqual(m.current(), 'b');
});

t('SM4 fs-tx 事务状态表覆盖全部七态，非法转移明确为 false', () => {
  const tx = require('../lib/fs-tx');
  assert.deepStrictEqual(Object.keys(tx.TX_TRANSITIONS).sort(),
    ['blocked', 'committed', 'committing', 'pending', 'restored', 'staged', 'staging']);
  const legal = [
    ['pending', 'staging'], ['staging', 'staged'], ['staging', 'pending'],
    ['staged', 'committing'], ['staged', 'restored'], ['staged', 'blocked'],
    ['committing', 'committed'], ['committing', 'staged'],
    ['committed', 'restored'], ['committed', 'staged'],
    /* 上次回滚受阻的 blocked 项允许按磁盘实况归位重试（防丢恢复） */
    ['blocked', 'staged'], ['blocked', 'committed'],
  ];
  for (const [from, to] of legal) assert.strictEqual(tx.canTransitionTx(from, to), true, from + '→' + to + ' 应合法');
  const illegal = [
    ['pending', 'committed'], ['pending', 'restored'], ['staging', 'committing'],
    ['staged', 'pending'], ['committed', 'committing'], ['restored', 'staged'],
    ['restored', 'pending'], ['blocked', 'pending'], ['blocked', 'restored'], ['blocked', 'committing'],
  ];
  for (const [from, to] of illegal) assert.strictEqual(tx.canTransitionTx(from, to), false, from + '→' + to + ' 应非法');
});

t('SM5 transitionTx 拒绝非法转移并记录日志，合法转移原地更新并返回记录', () => {
  const tx = require('../lib/fs-tx');
  const rec = { from: 'a', to: 'b', tmp: 't', state: 'staged' };
  const warns = [];
  const oldWarn = console.warn;
  console.warn = (...args) => { warns.push(args.join(' ')); };
  let err = null;
  try { tx.transitionTx(rec, 'pending'); } catch (e) { err = e; } finally { console.warn = oldWarn; }
  assert.ok(err && err.code === 'FS_TX_BAD_TRANSITION', '非法转移必须抛出稳定错误码');
  assert.strictEqual(rec.state, 'staged', '非法转移不能改动原状态');
  assert.ok(warns.some((w) => w.includes('staged') && w.includes('pending')), '非法转移没有记录日志');
  const rec2 = { from: 'a', to: 'b', tmp: 't', state: 'staged' };
  const out = tx.transitionTx(rec2, 'committing');
  assert.strictEqual(out, rec2, '合法转移应原地更新并返回同一条记录');
  assert.strictEqual(rec2.state, 'committing');
});

done();