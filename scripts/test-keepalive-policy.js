'use strict';
/* 保活策略纯逻辑测试：只测边界，不碰 DOM / Electron。 */
const assert = require('assert');
const { t, done } = require('./lib/harness');
const P = require('../lib/keepalive-policy');

t('KP1 上限夹取：非法值回退，低于/高于区间夹紧', () => {
  assert.strictEqual(P.clampLimit(6, { min: 1, max: 10, fallback: 6 }), 6);
  assert.strictEqual(P.clampLimit(0, { min: 1, max: 10, fallback: 6 }), 1);
  assert.strictEqual(P.clampLimit(99, { min: 1, max: 10, fallback: 6 }), 10);
  assert.strictEqual(P.clampLimit('abc', { min: 1, max: 10, fallback: 6 }), 6);
  assert.strictEqual(P.clampLimit(null, { min: 1, max: 10, fallback: 4 }), 4);
  assert.strictEqual(P.clampLimit(3.6, { min: 1, max: 10, fallback: 6 }), 4);
});

t('KP2 LRU 选择：stamp 最小者优先，空表返回 null', () => {
  const m = new Map([
    ['a', { stamp: 30 }],
    ['b', { stamp: 10 }],
    ['c', { stamp: 20 }],
  ]);
  assert.strictEqual(P.oldestKey(m), 'b');
  assert.strictEqual(P.oldestKey(new Map()), null);
  assert.strictEqual(P.oldestKey({ a: { stamp: 1 }, b: { stamp: 2 } }), 'a');
});

t('KP3 相同 stamp 时保持插入顺序，先打开的先淘汰', () => {
  const m = new Map([
    ['first', { stamp: 5 }],
    ['second', { stamp: 5 }],
  ]);
  assert.strictEqual(P.oldestKey(m), 'first');
});

t('KP4 只有工具页保活，展示页/空视图不保活', () => {
  assert.strictEqual(P.shouldKeepAlive({ type: 'tool', toolId: 'json' }), true);
  assert.strictEqual(P.shouldKeepAlive({ type: 'tool' }), false);
  assert.strictEqual(P.shouldKeepAlive({ type: 'home' }), false);
  assert.strictEqual(P.shouldKeepAlive(null), false);
});

done();
