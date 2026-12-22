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

done();