'use strict';
/* 标签栏键盘语义（js/tab-keys.js）的行为测试。
 *
 * 锁的是四条真实会坏的行为：
 *   ① 只有当前标签进 Tab 序列，其余 -1（否则开 N 个标签要多按 N 次 Tab）；
 *   ② ←/→ 按 DOM 现算邻居并激活（标签会随开合重排，闭包索引会指错）；
 *   ③ Delete 关闭当前标签且不激活别人；
 *   ④ 标签内部（关闭按钮）的按键不被这里吃掉。
 */
const { t, done, assert } = require('./lib/harness');

/** 极简 DOM 替身：只需要 setAttribute / addEventListener / dataset / focus。 */
function makeEl(id) {
  const attrs = {};
  const handlers = {};
  return {
    dataset: { toolId: id },
    tabIndex: -9,
    attrs, handlers, focused: 0,
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute(k) { return attrs[k]; },
    addEventListener(type, fn) { (handlers[type] = handlers[type] || []).push(fn); },
    focus() { this.focused++; },
    fire(type, ev) { for (const fn of handlers[type] || []) fn(ev); },
  };
}

function loadTabKeys() {
  const prev = global.window;
  global.window = {};
  try {
    delete require.cache[require.resolve('../js/tab-keys.js')];
    require('../js/tab-keys.js');
    return global.window.TabKeys;
  } finally {
    if (prev === undefined) delete global.window; else global.window = prev;
  }
}

t('当前标签 tabindex=0 且 aria-selected=true，其余 -1', () => {
  const TabKeys = loadTabKeys();
  const a = makeEl('a'), b = makeEl('b');
  const bar = { querySelectorAll: () => [a, b] };
  TabKeys.bind(a, bar, false, () => {}, () => {});
  TabKeys.bind(b, bar, true, () => {}, () => {});
  assert.strictEqual(a.getAttribute('role'), 'tab');
  assert.strictEqual(a.getAttribute('aria-selected'), 'false');
  assert.strictEqual(a.tabIndex, -1);
  assert.strictEqual(b.getAttribute('aria-selected'), 'true');
  assert.strictEqual(b.tabIndex, 0);
});

t('←/→ Home/End 按 DOM 现算邻居并激活、并移动焦点', () => {
  const TabKeys = loadTabKeys();
  const a = makeEl('a'), b = makeEl('b'), c = makeEl('c');
  const bar = { querySelectorAll: () => [a, b, c] };
  const opened = [];
  for (const el of [a, b, c]) TabKeys.bind(el, bar, el === a, (id) => opened.push(id), () => {});
  let prevented = 0;
  const ev = (key) => ({ key, target: b, preventDefault() { prevented++; } });
  b.fire('keydown', ev('ArrowRight'));
  b.fire('keydown', ev('ArrowLeft'));
  b.fire('keydown', ev('ArrowLeft'));   // 从首个往左应回绕到末尾
  a.fire('keydown', { key: 'End', target: a, preventDefault() {} });
  /* 从首个往左回绕到末尾单独验证一次：索引 0 按 ← 必须是最后一个。 */
  a.fire('keydown', { key: 'ArrowLeft', target: a, preventDefault() {} });
  assert.deepStrictEqual(opened, ['c', 'a', 'a', 'c', 'c']);
  assert.strictEqual(prevented, 3, '方向键必须 preventDefault（避免页面滚动）');
  assert.strictEqual(c.focused, 3, '激活后焦点必须跟到目标标签（3 次落在 c 上）');
  assert.strictEqual(a.focused, 2, '从 b 往左两次都落在 a 上（首尾回绕只发生在索引 0 往左）');
});

t('Delete 关闭当前标签，不激活别人', () => {
  const TabKeys = loadTabKeys();
  const a = makeEl('a');
  const bar = { querySelectorAll: () => [a] };
  let closed = 0; const opened = [];
  TabKeys.bind(a, bar, true, (id) => opened.push(id), () => { closed++; });
  a.fire('keydown', { key: 'Delete', target: a, preventDefault() {} });
  assert.strictEqual(closed, 1);
  assert.deepStrictEqual(opened, []);
});

t('标签内部元素（关闭按钮）的按键不被这里处理', () => {
  const TabKeys = loadTabKeys();
  const a = makeEl('a'), b = makeEl('b');
  const bar = { querySelectorAll: () => [a, b] };
  const opened = [];
  TabKeys.bind(a, bar, true, (id) => opened.push(id), () => {});
  a.fire('keydown', { key: 'ArrowRight', target: { id: 'close-btn' }, preventDefault() {} });
  assert.deepStrictEqual(opened, []);
});

t('激活会重画标签栏：焦点必须落到重画后的新节点，不能留在被摘掉的旧节点上', () => {
  /* 锁的是：renderTabs 每次激活都 innerHTML='' 重建整栏 —— 旧代码对闭包里的
   * 旧节点调 focus()，节点已脱离文档、聚焦无效，焦点掉回 body。 */
  const TabKeys = loadTabKeys();
  const oldA = makeEl('a'), oldB = makeEl('b');
  let live = [oldA, oldB];
  const bar = { querySelectorAll: () => live };
  TabKeys.bind(oldA, bar, true, (id) => {
    /* 模拟 showView → renderTabs：旧节点作废，整栏换成新节点 */
    oldA.isConnected = false; oldB.isConnected = false;
    const nA = makeEl('a'), nB = makeEl('b');
    live = [nA, nB];
    TabKeys.bind(nA, bar, id === 'a', () => {}, () => {});
    TabKeys.bind(nB, bar, id === 'b', () => {}, () => {});
  }, () => {});
  oldA.fire('keydown', { key: 'ArrowRight', target: oldA, preventDefault() {} });
  assert.strictEqual(live[1].focused, 1, '焦点没有跟到重画后的 b 标签');
  assert.strictEqual(oldB.focused, 0, '焦点不应落在已摘除的旧节点上');
});

t('Delete 关闭后焦点回到当前标签（重画后的 active 标签）', () => {
  const TabKeys = loadTabKeys();
  const a = makeEl('a'), b = makeEl('b');
  let live = [a, b];
  const bar = { querySelectorAll: () => live };
  let closed = 0;
  TabKeys.bind(a, bar, true, () => {}, () => {
    closed++;
    /* 关掉 a：重画后 b 成为当前标签（tabIndex=0） */
    const nB = makeEl('b'); nB.tabIndex = 0;
    live = [nB];
  });
  a.fire('keydown', { key: 'Delete', target: a, preventDefault() {} });
  assert.strictEqual(closed, 1);
  assert.strictEqual(live[0].focused, 1, '关闭后焦点没有交给新的当前标签');
});

done();