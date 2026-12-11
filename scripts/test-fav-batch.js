'use strict';
/* lib/fav-batch.js 的行为测试。
 *
 * 为什么这个模块值得单独测：批量操作的错误用户不会立刻发现 ——
 * 收藏是他自己攒的，删错一个很难记起来原来有哪些。
 * 而这里全是集合运算，边界比界面多。
 */
const assert = require('assert');

const FB = require('../lib/fav-batch');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

console.log('=== FB1 规范化 ===\n');

t('FB1-1 只留非空字符串', () => {
  const r = FB.normalizeFavorites(['a', 1, null, '', 'b', {}, undefined, 'c']);
  assert.deepStrictEqual(r, ['a', 'b', 'c']);
});

t('FB1-2 去重保留首次出现的位置', () => {
  /* 锁的是：store 被手改出重复 id 后，收藏页出现两张一样的卡、
   * 删一张另一张还在。去重必须保留**第一次**出现的位置 ——
   * 用户排好的顺序不能因为去重而变。 */
  assert.deepStrictEqual(FB.normalizeFavorites(['b', 'a', 'b', 'c', 'a']), ['b', 'a', 'c']);
});

t('FB1-3 非数组一律当空', () => {
  /* 锁的是：store 损坏成对象/字符串后收藏页直接崩。 */
  for (const bad of [null, undefined, 'abc', 123, {}, true]) {
    assert.deepStrictEqual(FB.normalizeFavorites(bad), []);
  }
});

console.log('\n=== FB2 批量移除 ===\n');

t('FB2-1 移除后剩余项相对顺序不变', () => {
  /* 锁的是：用 splice 循环删多个元素时索引前移导致漏删/错删。 */
  const before = ['a', 'b', 'c', 'd', 'e'];
  const after = FB.removeIds(before, ['b', 'd']);
  assert.deepStrictEqual(after, ['a', 'c', 'e']);
});

t('FB2-2 不改入参', () => {
  const before = ['a', 'b', 'c'];
  FB.removeIds(before, ['b']);
  assert.deepStrictEqual(before, ['a', 'b', 'c'], '入参被修改了');
});

t('FB2-3 移除不存在的 id 是安全的', () => {
  assert.deepStrictEqual(FB.removeIds(['a', 'b'], ['zzz']), ['a', 'b']);
});

t('FB2-4 移除全部 → 空数组', () => {
  assert.deepStrictEqual(FB.removeIds(['a', 'b'], ['a', 'b']), []);
});

t('FB2-5 空移除集合 → 原样（但仍规范化）', () => {
  assert.deepStrictEqual(FB.removeIds(['a', 'a', 'b'], []), ['a', 'b']);
});

console.log('\n=== FB3 撤销恢复 ===\n');

t('FB3-1 恢复到原位置，而不是插到最前面', () => {
  /* 锁的是：撤销后收藏顺序全乱。用户期望「恢复原样」。 */
  const snapshot = ['a', 'b', 'c', 'd', 'e'];
  const cur = FB.removeIds(snapshot, ['b', 'd']);   // ['a','c','e']
  const back = FB.restoreIds(cur, snapshot, ['b', 'd']);
  assert.deepStrictEqual(back, ['a', 'b', 'c', 'd', 'e'], '恢复后顺序不对');
});

t('FB3-2 只恢复指定的那些', () => {
  const snapshot = ['a', 'b', 'c'];
  const cur = [];
  assert.deepStrictEqual(FB.restoreIds(cur, snapshot, ['b']), ['b']);
});

t('FB3-3 操作后新增的收藏不能丢', () => {
  /* 锁的是：撤销把「撤销范围之外」的新增项也吃掉。 */
  const snapshot = ['a', 'b'];
  const cur = ['a', 'new'];
  const back = FB.restoreIds(cur, snapshot, ['b']);
  assert.deepStrictEqual(back, ['a', 'b', 'new']);
});

t('FB3-4 已在当前收藏里的不重复加', () => {
  const snapshot = ['a', 'b'];
  const back = FB.restoreIds(['a', 'b'], snapshot, ['a', 'b']);
  assert.deepStrictEqual(back, ['a', 'b']);
});

t('FB3-5 空快照不崩', () => {
  assert.deepStrictEqual(FB.restoreIds(['a'], null, ['a']), ['a']);
});

console.log('\n=== FB4 三态全选 ===\n');

t('FB4-1 空列表 → none', () => {
  assert.strictEqual(FB.selectionState([], ['a']), 'none');
});

t('FB4-2 全没选 → none', () => {
  assert.strictEqual(FB.selectionState(['a', 'b'], []), 'none');
});

t('FB4-3 选了一部分 → partial', () => {
  /* 锁的是：只判断「全都选了没有」，partial 显示成未选，
   * 用户点一下以为全选、实际变成全不选。 */
  assert.strictEqual(FB.selectionState(['a', 'b', 'c'], ['b']), 'partial');
});

t('FB4-4 全选 → all', () => {
  assert.strictEqual(FB.selectionState(['a', 'b'], ['b', 'a']), 'all');
});

t('FB4-5 选中集合里有不在列表里的 id，不影响判定', () => {
  assert.strictEqual(FB.selectionState(['a'], ['a', 'zzz']), 'all');
});

t('FB4-6 partial 时点全选 → 补齐成全选', () => {
  /* 锁的是：partial 时点「全选」反而清空（把三态当二态处理的典型 bug）。 */
  const r = FB.toggleSelectAll(['a', 'b', 'c'], ['b']);
  assert.deepStrictEqual(r, ['a', 'b', 'c']);
});

t('FB4-7 all 时点全选 → 清空', () => {
  assert.deepStrictEqual(FB.toggleSelectAll(['a', 'b'], ['a', 'b']), []);
});

t('FB4-8 none 时点全选 → 全选', () => {
  assert.deepStrictEqual(FB.toggleSelectAll(['a', 'b'], []), ['a', 'b']);
});

console.log('\n=== FB5 反选 ===\n');

t('FB5-1 反选只作用于可见范围', () => {
  /* 锁的是：反选把不在当前列表里的 id 也塞进来。 */
  assert.deepStrictEqual(FB.invertSelection(['a', 'b', 'c'], ['a', 'zzz']), ['b', 'c']);
});

t('FB5-2 全选后反选 → 空', () => {
  assert.deepStrictEqual(FB.invertSelection(['a', 'b'], ['a', 'b']), []);
});

t('FB5-3 空选后反选 → 全部', () => {
  assert.deepStrictEqual(FB.invertSelection(['a', 'b'], []), ['a', 'b']);
});

console.log('\n=== FB6 选中集合裁剪 ===\n');

t('FB6-1 不可见的 id 被清掉', () => {
  /* 锁的是：用户勾了几个 → 去设置里隐藏其中一个 → 回来点移除，
   * 把看不见的那个也删了，界面上毫无提示。 */
  assert.deepStrictEqual(FB.pruneSelection(['a', 'b', 'c'], ['a', 'c']), ['a', 'c']);
});

t('FB6-2 保持原顺序', () => {
  assert.deepStrictEqual(FB.pruneSelection(['c', 'a', 'b'], ['b', 'a', 'c']), ['c', 'a', 'b']);
});

t('FB6-3 去重', () => {
  assert.deepStrictEqual(FB.pruneSelection(['a', 'a', 'b'], ['a', 'b']), ['a', 'b']);
});

t('FB6-4 全不可见 → 空', () => {
  assert.deepStrictEqual(FB.pruneSelection(['x', 'y'], ['a']), []);
});

t('FB6-5 异常输入不崩', () => {
  assert.deepStrictEqual(FB.pruneSelection(null, ['a']), []);
  assert.deepStrictEqual(FB.pruneSelection(['a'], null), []);
});

console.log('\n=== FB7 综合场景 ===\n');

t('FB7-1 全选 → 移除 → 撤销，回到原样', () => {
  /* 这是用户最可能走的一条路：全选、删光、发现后悔了、点撤销。 */
  const snapshot = ['x', 'y', 'z'];
  const all = FB.toggleSelectAll(snapshot, []);
  const afterRemove = FB.removeIds(snapshot, all);
  assert.deepStrictEqual(afterRemove, []);
  const restored = FB.restoreIds(afterRemove, snapshot, all);
  assert.deepStrictEqual(restored, snapshot);
});

t('FB7-2 选一半 → 移除，剩下的顺序与原来一致', () => {
  const snapshot = ['a', 'b', 'c', 'd'];
  const sel = FB.pruneSelection(['b', 'd'], snapshot);
  const after = FB.removeIds(snapshot, sel);
  assert.deepStrictEqual(after, ['a', 'c']);
});

t('FB7-3 隐藏了一个之后全选，只能选到可见的', () => {
  /* visible 是 R.get 能取到且 toolVisible 通过的那些 */
  const visible = ['a', 'c'];
  const all = FB.toggleSelectAll(visible, []);
  assert.deepStrictEqual(all, ['a', 'c'], '全选不应包含隐藏项');
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
