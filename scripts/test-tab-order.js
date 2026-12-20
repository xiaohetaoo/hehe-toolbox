'use strict';
/* lib/tab-order.js 的行为测试。
 *
 * ============ 锁的是什么 ============
 * 这段是从 js/app.js 抽出来的落点计算。它的价值全在「手感判据」：
 *   · 用中线而不是左边缘 —— 指针一过半就换位，跟手
 *   · 落点索引的边界（拖到最前 / 最后 / 空标签栏）
 *   · 指示线位置不压字也不留缝
 * 抽出来之后这些都能直接测，不用启动 Electron。
 */
const assert = require('assert');
const path = require('path');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

const T = require('../lib/tab-order');

/** 造一个标签矩形：宽 100，从 x 开始 */
const rect = (x, id) => ({ id: id || 'x', left: x, right: x + 100, width: 100 });

t('TO1 指针在第一个标签中线左侧 → 落点为 0', () => {
  /* 锁的是：拖到最前面时不生效（用户想把某个标签挪到第一位）。 */
  const rects = [rect(0), rect(100), rect(200)];
  assert.strictEqual(T.computeDropTarget(rects, 30, 0).index, 0);
});

t('TO2 判据是「中线」而不是「左边缘」', () => {
  /* 锁的是：用左边缘导致"指针停在标签左半边时还算在后面"，观感慢半拍。
   * 具体：第一个标签占 0~100、中线 50。
   *   · clientX=40（左半）→ 仍应插在它前面（index 0）
   *   · clientX=60（右半）→ 应插到它后面（index 1）
   * 如果判据是左边缘，40 也会被算成"已越过"（index 1），那就错了。 */
  const rects = [rect(0), rect(100)];
  assert.strictEqual(T.computeDropTarget(rects, 40, 0).index, 0, 'x=40 应插在第一个前面');
  assert.strictEqual(T.computeDropTarget(rects, 60, 0).index, 1, 'x=60 应插到第一个后面');
});

t('TO3 指针超过所有标签 → 落点为末尾', () => {
  const rects = [rect(0), rect(100), rect(200)];
  assert.strictEqual(T.computeDropTarget(rects, 999, 0).index, 3);
});

t('TO4 空标签栏 → 落点 0，指示线按 INSET 缩进', () => {
  /* 锁的是：空栏时 x 算成 NaN 或 0（贴死左边界，看不出有拖拽）。 */
  const out = T.computeDropTarget([], 500, 20);
  assert.strictEqual(out.index, 0);
  assert.strictEqual(out.x, 20 + T.EMPTY_INSET);
});

t('TO5 落点在中间时，指示线贴着下一个标签的左边缘', () => {
  /* 【边界语义要明确】判据是 `clientX < 中线`，所以指针**正好在中线上**时
   * 不算越过 —— 它会继续往后落。这是有意的：等于中线时留在原位更稳，
   * 避免手指/鼠标在边界上抖动导致落点来回跳。
   * rects: [0~100, 100~200, 200~300]，中线分别是 50 / 150 / 250。
   *   clientX=150（正好在第二个中线上）→ 前两个都没"严格小于"→ index=2
   *   clientX=149（略小于）→ 第二个没越过 → index=1 */
  const rects = [rect(0), rect(100), rect(200)];

  const onLine = T.computeDropTarget(rects, 150, 0);
  assert.strictEqual(onLine.index, 2, '正好在中线上应继续往后（不算越过）');

  const before = T.computeDropTarget(rects, 149, 0);
  assert.strictEqual(before.index, 1, '略小于中线应插在第二个前');
  assert.strictEqual(before.x, 100 + T.LINE_GAP_LEFT);
});

t('TO6 落点在末尾时，指示线贴着最后一个标签的右边缘', () => {
  const rects = [rect(0), rect(100)];
  const out = T.computeDropTarget(rects, 999, 0);
  assert.strictEqual(out.x, 200 + T.LINE_GAP_RIGHT);
});

t('TO7 applyDrop 把元素移到落点', () => {
  assert.deepStrictEqual(T.applyDrop(['a', 'b', 'c'], 'c', 0), ['c', 'a', 'b']);
  assert.deepStrictEqual(T.applyDrop(['a', 'b', 'c'], 'a', 2), ['b', 'c', 'a']);
});

t('TO8 applyDrop 落点越界时夹紧，不丢元素', () => {
  /* 锁的是：拖到末尾时索引等于原长度 → 元素插到数组外面。
   * 【注意】JS 的 splice 自己会把越界索引夹到 [0, length]，
   * 所以「显式夹紧」与「不夹紧」在当前实现下行为等价 ——
   * 做变异测试时发现这条抓不到 bug（不是测试的错，是这个变异不构成真实缺陷）。
   * 保留夹紧的价值在于：意图可读，且如果将来换成
   * arr.slice(0,to).concat([x], arr.slice(to)) 这类写法，不夹紧就会丢元素。 */
  const out1 = T.applyDrop(['a', 'b', 'c'], 'a', 99);
  assert.deepStrictEqual(out1, ['b', 'c', 'a']);
  assert.strictEqual(out1.length, 3);
  const out2 = T.applyDrop(['a', 'b'], 'b', -5);
  assert.deepStrictEqual(out2, ['b', 'a']);
  /* 负数与非数字也要安全 */
  assert.deepStrictEqual(T.applyDrop(['a', 'b'], 'b', NaN), ['b', 'a']);
  assert.deepStrictEqual(T.applyDrop(['a', 'b'], 'b', 'x'), ['b', 'a']);
});

t('TO9 applyDrop 对不存在的 id 返回原序', () => {
  assert.deepStrictEqual(T.applyDrop(['a', 'b'], 'zzz', 0), ['a', 'b']);
});

t('TO10 畸形输入不抛异常', () => {
  /* 锁的是：拖拽过程中标签被删（DOM 变化）导致 rects 里有 null → 整页崩。 */
  assert.doesNotThrow(() => T.computeDropTarget(null, 0, 0));
  assert.doesNotThrow(() => T.computeDropTarget([null, rect(0)], 50, 0));
  assert.doesNotThrow(() => T.applyDrop(null, 'a', 0));
  assert.doesNotThrow(() => T.applyDrop(['a'], null, 0));
});

t('TO11 浏览器环境下挂到 window.TabOrder（UMD）', () => {
  /* 锁的是：直接写 module.exports → 浏览器抛 "module is not defined"，整页白屏。 */
  const fs = require('fs');
  const vm = require('vm');
  /* 【这里必须读原文】TO11 要验证的是 UMD 包装在浏览器环境能否执行，
   * 剥掉注释会改变文件结构（注释就在包装函数内部），测的就不是真文件了。
   * 这是 SA-3 允许的例外：读的是「待执行的模块源码」，不是「拿来做字符串断言的源码」。 */
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'tab-order.js'), 'utf8');
  const sandbox = { console };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: 'tab-order.js' });
  assert.ok(sandbox.TabOrder, 'window.TabOrder 没挂上');
  assert.strictEqual(typeof sandbox.TabOrder.computeDropTarget, 'function');
});

t('TO12 index.html 引入了 lib/tab-order.js', () => {
  /* 锁的是：抽了模块但没引脚本 —— app.js 里 window.TabOrder 是 undefined，
   * 标签拖拽静默退回"永远放末尾"。
   * 【判据要用 script 标签本身】不能拿 indexOf('js/app.js') 比位置 ——
   * HTML 里 l48 行有一句注释提到 js/app.js，会匹配到那里去（实测红过一次）。 */
  const fs = require('fs');
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const tagOrder = html.indexOf('<script src="lib/tab-order.js">');
  const tagApp = html.indexOf('<script src="js/app.js">');
  assert.ok(tagOrder >= 0, 'index.html 没引入 tab-order.js');
  assert.ok(tagApp >= 0, 'index.html 没引入 app.js');
  assert.ok(tagOrder < tagApp, 'tab-order.js 的 <script> 必须早于 app.js 的');
});

t('TO13 app.js 的 computeDropTarget 确实在调 TabOrder', () => {
  /* 【这条要锁的是什么】抽了模块却没接线：app.js 里取不到 TabOrder，
   * 标签拖拽会静默退回"永远放末尾"—— 界面不报错，但功能已经废了。
   * 只能源码断言：这是"有没有接线"的结构事实，行为上完全看不出区别
   * （不接线时也有兜底返回值，不会抛错）。 */
  const harness = require('./lib/harness');
  const app = harness.src('js/app.js') + harness.src('js/tab-drag.js');
  /* 锁的是：抽了模块却没接线 —— app.js 里取不到 TabOrder 时，
   * 标签拖拽静默退回"永远放末尾"，界面不报错但功能已废。
   * 只能源码断言：不接线时代码有兜底返回值，行为上不抛错也难观察。 */
  assert.ok(/TabOrder/.test(app), 'app.js 没引用 TabOrder');
  const iFn = app.indexOf('function computeDropTarget(');
  assert.ok(iFn >= 0, '找不到 computeDropTarget 定义');
  const seg = app.slice(iFn, iFn + 1600);
  /* 锁的是：只取了 TabOrder 却没在 computeDropTarget 里用它 ——
   * 等于白引一个模块，落点仍按旧逻辑算。
   * 只能源码断言：取到没使用这件事，行为上与"没取"完全一样。 */
  assert.ok(/\.computeDropTarget\(/.test(seg), 'computeDropTarget 里没有委托给 TabOrder');
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
