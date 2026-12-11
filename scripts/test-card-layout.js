'use strict';
/* 卡片布局模型的行为测试（不读源码、不启 Electron）。
 *
 * 重点回归：隐藏卡片的槽位不能被一次「只拖可见项」的操作挤掉。
 */
const assert = require('assert');
const { t, done } = require('./lib/harness');
const Layout = require('../lib/card-layout');
const SortTools = require('../lib/sort-tools');

const tools = [
  { id: 'a', name: 'Alpha' },
  { id: 'b', name: 'Beta' },
  { id: 'c', name: 'Charlie' },
  { id: 'd', name: 'Delta' },
];
const opts = { sortTools: SortTools, nameOf: (x) => x.name };

t('CL1 全量排序保留隐藏项，可见排序只在渲染时过滤', () => {
  const custom = ['d', 'c', 'b', 'a'];
  const all = Layout.orderAll(tools, custom, opts).map((x) => x.id);
  assert.deepStrictEqual(all, ['d', 'c', 'b', 'a']);
  const visible = Layout.visibleOrder(tools, custom, (x) => x.id !== 'c', opts).map((x) => x.id);
  assert.deepStrictEqual(visible, ['d', 'b', 'a']);
});

t('CL2 拖拽可见项后，隐藏项仍占原槽位', () => {
  const full = ['a', 'b', 'c', 'd'];       // a 隐藏
  const visible = ['d', 'b', 'c'];        // 用户把 d 拖到最前
  assert.deepStrictEqual(Layout.mergeVisibleOrder(full, visible), ['a', 'd', 'b', 'c']);
});

t('CL3 多个隐藏项都保持原位，不会互相挤乱', () => {
  const full = ['a', 'b', 'c', 'd', 'e'];  // a、c 隐藏
  const visible = ['e', 'b', 'd'];
  assert.deepStrictEqual(Layout.mergeVisibleOrder(full, visible), ['a', 'e', 'c', 'b', 'd']);
});

t('CL4 拖拽期间新出现的可见项排到末尾，不会丢', () => {
  const full = ['a', 'b'];
  const visible = ['b', 'z'];
  assert.deepStrictEqual(Layout.mergeVisibleOrder(full, visible), ['a', 'b', 'z']);
});

t('CL5 id 去重、空值过滤，重复项不制造假槽位', () => {
  const full = ['a', 'a', '', null, 'b'];
  const visible = ['b', 'b', 'a'];
  assert.deepStrictEqual(Layout.mergeVisibleOrder(full, visible), ['b', 'a']);
});

t('CL6 没有排序模块时保持原数组顺序（启动降级）', () => {
  const saved = global.SortTools;
  try {
    delete global.SortTools;
    assert.deepStrictEqual(Layout.orderAll(tools, ['d'], {}).map((x) => x.id), ['a', 'b', 'c', 'd']);
    assert.deepStrictEqual(
      Layout.visibleOrder(tools, ['d'], (x) => x.id !== 'b', {}).map((x) => x.id),
      ['a', 'c', 'd']
    );
  } finally {
    global.SortTools = saved;
  }
});

t('CL7 非数组输入不崩，返回空数组', () => {
  assert.deepStrictEqual(Layout.orderAll(null, null, opts), []);
  assert.deepStrictEqual(Layout.visibleOrder(undefined, null, null, opts), []);
  assert.deepStrictEqual(Layout.mergeVisibleOrder(null, null), []);
});

t('CL8 默认排序在无自定义顺序时按名称走', () => {
  const shuffled = [tools[2], tools[0], tools[3], tools[1]];
  assert.deepStrictEqual(
    Layout.orderAll(shuffled, null, opts).map((x) => x.id),
    ['a', 'b', 'c', 'd']
  );
});

done();
