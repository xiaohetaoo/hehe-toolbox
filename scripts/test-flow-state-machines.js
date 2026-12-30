/*
 * 五条高风险链路的显式状态转移：合法路径、非法转移拒绝并记录、运行表与规格防漂移。
 * 链路：卡片拖拽 / 文件事务 / 目录搬家 / 归档解压 / 自动更新。
 */
'use strict';
const assert = require('assert');
const vm = require('vm');
const path = require('path');
const { t, done, readText } = require('./lib/harness');
const { FLOW_SPECS, createFlow, withFlow, transitionMap } = require('../lib/flow-state.js');
const { createStateMachine } = require('../lib/state-machine.js');
const fsTx = require('../lib/fs-tx.js');
const autoUpdate = require('../lib/auto-update.js');

function sortedMap(obj) {
  const out = {};
  for (const k of Object.keys(obj).sort()) out[k] = obj[k].slice().sort();
  return out;
}

t('FSM1 卡片拖拽：合法拖放/取消路径收敛，重复 press 与空闲 drop 被拒绝并记录', () => {
  const lines = [];
  const m = createFlow('card-drag', { logger: (l) => lines.push(l) });
  assert.strictEqual(m.current(), 'idle');
  assert.strictEqual(m.dispatch('press').ok, true);
  assert.strictEqual(m.current(), 'pressing');
  assert.strictEqual(m.dispatch('press').ok, false, 'pressing 中重复 press 必须拒绝');
  assert.strictEqual(m.current(), 'pressing', '拒绝后状态不能变');
  assert.strictEqual(m.dispatch('start').ok, true);
  assert.strictEqual(m.dispatch('drop').ok, true);
  assert.strictEqual(m.dispatch('drop').ok, false, 'dropped 后重复 drop 必须拒绝');
  assert.strictEqual(m.dispatch('settle').ok, true);
  assert.strictEqual(m.current(), 'idle');
  assert.strictEqual(m.dispatch('drop').ok, false, 'idle 直接 drop 必须拒绝');
  assert.ok(lines.some((l) => /\[flow:card-drag\] 拒绝非法状态转移/.test(l)), '非法转移必须记录日志');
  assert.strictEqual(m.violations().length, 3);
  assert.ok(m.violations().every((v) => v.code === 'ILLEGAL_TRANSITION' && v.flow === 'card-drag'));
});

t('FSM2 js/card-drag.js 真实状态机与 lib 规格一致，并实际拒绝乱序事件', () => {
  const src = readText('js/card-drag.js');
  const box = { console, setTimeout, clearTimeout, Math, Date };
  vm.runInNewContext(src, box, { filename: path.join(__dirname, '..', 'js', 'card-drag.js') });
  assert.ok(box.CardDrag && typeof box.CardDrag.createDragFlow === 'function', 'CardDrag 应导出 createDragFlow');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(box.CardDrag.DRAG_FLOW)), FLOW_SPECS['card-drag'], '内联拖拽表与 lib 规格漂移');
  const logs = [];
  const m = box.CardDrag.createDragFlow({ logger: (l) => logs.push(l) });
  assert.strictEqual(m.dispatch('start').ok, false, '未按下不能直接 start');
  assert.strictEqual(m.dispatch('drop').ok, false, '未拖起不能 drop');
  assert.strictEqual(m.dispatch('press').ok, true);
  assert.strictEqual(m.dispatch('start').ok, true);
  assert.strictEqual(m.dispatch('cancel').ok, true);
  assert.strictEqual(m.dispatch('settle').ok, true);
  assert.strictEqual(logs.length, 2);
  assert.ok(logs.every((l) => l.startsWith('[flow:card-drag]')));
});

t('FSM3 文件事务：运行表与规格一致；非法转移抛错并 console.warn 记录', () => {
  assert.deepStrictEqual(sortedMap(transitionMap('fs-tx')), sortedMap(fsTx.TX_TRANSITIONS), 'fs-tx 运行表与规格漂移');
  const rec = { state: 'pending' };
  assert.doesNotThrow(() => fsTx.transitionTx(rec, 'staging'));
  assert.strictEqual(rec.state, 'staging');
  const warns = [];
  const oldWarn = console.warn;
  console.warn = (...a) => warns.push(a.join(' '));
  try {
    assert.throws(() => fsTx.transitionTx(rec, 'committed'), (e) => e && e.code === 'FS_TX_BAD_TRANSITION');
  } finally { console.warn = oldWarn; }
  assert.strictEqual(rec.state, 'staging', '非法转移后状态不变');
  assert.ok(warns.some((w) => /\[fs-tx\] 拒绝非法状态转移/.test(w)), '非法转移必须记录');
});

t('FSM4 目录搬家：规划→搬运→回滚/完成，终态不可再出发；非法转移记录', () => {
  const logs = [];
  const m = createFlow('dir-move', { logger: (l) => logs.push(l) });
  assert.strictEqual(m.dispatch('complete').ok, false, 'idle 不能直接 complete');
  assert.strictEqual(m.dispatch('plan').ok, true);
  assert.strictEqual(m.dispatch('rollback').ok, false, 'planning 阶段还没搬运不能 rollback');
  assert.strictEqual(m.dispatch('move').ok, true);
  assert.strictEqual(m.dispatch('rollback').ok, true);
  assert.strictEqual(m.dispatch('fail').ok, true);
  assert.strictEqual(m.current(), 'failed');
  assert.strictEqual(m.dispatch('plan').ok, false, 'failed 终态不能再启动');
  assert.strictEqual(m.dispatch('complete').ok, false, 'failed 终态不能标记完成');
  assert.strictEqual(m.violations().length, 4);
  assert.strictEqual(logs.length, 4);
});

t('FSM5 归档解压：校验→解压→校验产物→完成，终态/乱序拒绝并记录', () => {
  const logs = [];
  const m = createFlow('archive-extract', { logger: (l) => logs.push(l) });
  assert.strictEqual(m.dispatch('extract').ok, false, '未校验不能解压');
  assert.strictEqual(m.dispatch('validate').ok, true);
  assert.strictEqual(m.dispatch('verify').ok, false, '未解压不能 verify');
  assert.strictEqual(m.dispatch('extract').ok, true);
  assert.strictEqual(m.dispatch('complete').ok, false, '解压后必须先 verify');
  assert.strictEqual(m.dispatch('verify').ok, true);
  assert.strictEqual(m.dispatch('complete').ok, true);
  assert.strictEqual(m.current(), 'done');
  assert.strictEqual(m.dispatch('validate').ok, false, 'done 后不能重新 validate');
  assert.strictEqual(m.dispatch('fail').ok, false, 'done 后不能 fail');
  assert.strictEqual(m.violations().length, 5);
  assert.strictEqual(logs.length, 5);
});

t('FSM6 自动更新：运行表与规格一致；非法转移被 canTransition/shouldApply 拒绝', () => {
  assert.deepStrictEqual(sortedMap(transitionMap('auto-update')), sortedMap(autoUpdate.TRANSITIONS), 'auto-update 运行表与规格漂移');
  assert.strictEqual(autoUpdate.canTransition('idle', 'downloaded'), false);
  assert.strictEqual(autoUpdate.shouldApplyUpdateState('idle', 'downloaded'), false);
  assert.strictEqual(autoUpdate.shouldApplyUpdateState('downloading', 'downloading'), true, '同状态重复上报应幂等放行');
  const logs = [];
  const m = createFlow('auto-update', { logger: (l) => logs.push(l) });
  assert.strictEqual(m.dispatch('checking').ok, true);
  assert.strictEqual(m.dispatch('downloaded').ok, false, 'checking 不能直达 downloaded');
  assert.strictEqual(m.dispatch('available').ok, true);
  assert.strictEqual(m.dispatch('downloading').ok, true);
  assert.strictEqual(m.dispatch('downloaded').ok, true);
  assert.strictEqual(m.current(), 'downloaded');
  assert.strictEqual(m.violations().length, 1);
  assert.ok(logs[0].includes('[flow:auto-update]'));
});

t('FSM7 未登记链路报错、未知运行表为空、默认/静默日志与 withFlow 成功/失败回填', async () => {
  assert.throws(() => createFlow('no-such-flow'), /未登记的状态机链路/);
  assert.deepStrictEqual(transitionMap('no-such-flow'), {});
  const warns = [];
  const oldWarn = console.warn;
  console.warn = (...a) => warns.push(a.join(' '));
  try {
    const m = createFlow('card-drag');
    assert.strictEqual(m.dispatch('drop').ok, false);
    assert.ok(warns.some((w) => /\[flow:card-drag\]/.test(w)), '默认应走 console.warn');
    const quiet = [];
    const q = createFlow('card-drag', { quiet: true, logger: (l) => quiet.push(l) });
    assert.strictEqual(q.dispatch('drop').ok, false);
    assert.deepStrictEqual(quiet, [], 'quiet 下不应输出日志');
  } finally { console.warn = oldWarn; }
  const ok = await withFlow('dir-move', async (f) => {
    f.dispatch('plan');
    f.dispatch('move');
    f.dispatch('complete');
    return f.current();
  });
  assert.strictEqual(ok, 'done');
  const boom = new Error('move-boom');
  const logs = [];
  let captured = null;
  await assert.rejects(() => withFlow('dir-move', async (f) => {
    captured = f;
    f.dispatch('plan');
    throw boom;
  }, { logger: (l) => logs.push(l) }), (e) => e === boom);
  assert.strictEqual(captured.current(), 'failed', '抛错后应自动补 fail');
  assert.deepStrictEqual(logs, [], '合法 fail 转移不应记为非法');
  await assert.rejects(() => withFlow('dir-move', async () => { throw boom; }));
});

t('FSM8 状态机引擎校验非法规格、回调异常隔离、reset 与 history 快照', () => {
  assert.throws(() => createStateMachine({}), /状态机缺少状态集合/);
  assert.throws(() => createStateMachine({ states: ['a'], initial: 'b', transitions: {} }), /初始状态未登记/);
  assert.throws(() => createStateMachine({ states: ['a'], initial: 'a', transitions: { a: { go: 'x' } } }), /转移目标未登记/);
  const silent = createStateMachine({ states: ['a', 'b'], initial: 'a', transitions: { a: { go: 'b' } } });
  assert.strictEqual(silent.can('stay'), false);
  assert.deepStrictEqual(silent.send('stay'), { ok: false, from: 'a', event: 'stay', code: 'ILLEGAL_TRANSITION' });
  const events = [];
  const engine = createStateMachine({
    states: ['a', 'b'], initial: 'a', transitions: { a: { go: 'b' }, b: { back: 'a' } },
    onIllegal: () => { events.push('illegal'); throw new Error('listener-boom'); },
    onTransition: (info) => { events.push('to:' + info.to); throw new Error('transition-boom'); },
  });
  assert.strictEqual(engine.send('back').ok, false);
  assert.strictEqual(engine.current(), 'a');
  assert.strictEqual(engine.send('go').ok, true);
  assert.strictEqual(engine.current(), 'b', '监听器抛错不能回滚状态');
  const h1 = engine.history();
  h1[0].to = 'tampered';
  assert.strictEqual(engine.history()[0].to, 'b', 'history 必须返回副本');
  engine.reset();
  assert.strictEqual(engine.current(), 'a');
  assert.deepStrictEqual(events, ['illegal', 'to:b']);
});

done();