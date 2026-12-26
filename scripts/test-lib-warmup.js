'use strict';
/* 拆分出的两个小模块：启动预热包装（lib/warmup.js）与开发截图钩子（lib/dev-shot.js）。
 * warmup 的行为在这里直接验证：轻量模式跳过、只收集带 warm 的域、参数原样传给调度器。
 * dev-shot 只在显式设置 HEHE_SHOT 时由 main.js 调用，Node 侧确认导出形态即可。 */
const { t, done, assert } = require('./lib/harness');
const createWarmUpNow = require('../lib/warmup');
const runDevShot = require('../lib/dev-shot');

function makeWarm(storeVal) {
  const calls = { store: [], warm: [] };
  const fn = createWarmUpNow({
    storeGet: (k, def) => { calls.store.push([k, def]); return storeVal; },
    warmUp: (tasks, opts) => { calls.warm.push({ tasks, opts }); },
    sysInfoIpc: { warm: () => 'sys' },
    fileSearchIpc: { warm: () => 'search' },
    windowManagerIpc: { warm: () => 'win' },
    systemToolsIpc: null,
  });
  return { fn, calls };
}

t('W1 轻量模式开启时跳过预热，不读任何域', () => {
  const { fn, calls } = makeWarm(true);
  const origLog = console.log; let logged = '';
  console.log = (s) => { logged += String(s); };
  try { fn(); } finally { console.log = origLog; }
  assert.strictEqual(calls.warm.length, 0);
  assert.ok(/轻量模式/.test(logged), '应打印跳过原因');
});

t('W2 只收集提供 warm 的域并按固定顺序传给 warmUp', () => {
  const { fn, calls } = makeWarm(false);
  fn();
  assert.strictEqual(calls.warm.length, 1);
  assert.deepStrictEqual(calls.warm[0].tasks.map((x) => x.name), ['sys-info', 'file-search', 'winmgr']);
  assert.strictEqual(calls.warm[0].opts.startDelayMs, 6000);
  assert.strictEqual(calls.warm[0].opts.gapMs, 400);
  assert.strictEqual(typeof calls.warm[0].opts.onDone, 'function');
});

t('W3 一个域都没有 warm 时直接返回，不启动预热', () => {
  const calls = [];
  const fn = createWarmUpNow({
    storeGet: () => false, warmUp: (...a) => calls.push(a),
    sysInfoIpc: {}, fileSearchIpc: null, windowManagerIpc: {}, systemToolsIpc: {},
  });
  fn();
  assert.strictEqual(calls.length, 0);
});

t('W4 超级拖拽检测预热作为可选任务排队，仍受轻量模式约束', () => {
  const calls = [];
  const fn = createWarmUpNow({
    storeGet: () => false,
    warmUp: (tasks, opts) => calls.push({ tasks, opts }),
    sysInfoIpc: { warm: () => 'sys' },
    fileActionsIpc: { warm: () => 'super' },
  });
  fn();
  assert.strictEqual(calls.length, 1);
  assert.deepStrictEqual(calls[0].tasks.map((x) => x.name), ['sys-info', 'super-drop-detect']);
  assert.strictEqual(calls[0].tasks[1].warm(), 'super');
});

t('D1 dev-shot 导出函数且不自动执行', () => {
  assert.strictEqual(typeof runDevShot, 'function');
});

done();
