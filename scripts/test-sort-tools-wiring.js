'use strict';
/* 卡片排序 + 拖拽的接线检查。
 * 逻辑由 test-sort-tools.js（20 条）覆盖；这里锁「真的接上了」：
 *   · 模块页用 orderedToolsOf 取顺序，不是直接用 R.byModule
 *   · 卡片有 data-tool-id（拖拽靠它认人）
 *   · 挂了 CardDrag 且在 onCleanup 里清理残留
 *   · 顺序能持久化到 store
 *   · 脚本加载顺序正确
 */
const fs = require('fs');
const path = require('path');
const { readSrc } = require('./lib/harness');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const app = readSrc('js/app.js');
const drag = readSrc('js/card-drag.js');
/* 【index.html 不能用 readSrc】readSrc 剥 // 注释会把 HTML 内容吃掉。 */
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

t('CD1 模块页用 orderedToolsOf 取顺序（不是直接用注册序）', () => {
  /* 锁的是：卡片仍按 R.byModule 的原始顺序渲染 —— 用户看不到拼音排序。 */
  assert.ok(/orderedToolsOf\(moduleId\)/.test(app), '模块页没有用 orderedToolsOf');
  assert.ok(/function orderedToolsOf/.test(app), '没有定义 orderedToolsOf');
});

t('CD2 默认排序真的走拼音（不是只写了函数没调用）', () => {
  /* 锁的是：orderedToolsOf 里没把 initialOf 传进去 —— 退化成不排序。 */
  const seg = app.slice(app.indexOf('function orderedToolsOf'), app.indexOf('function orderedToolsOf') + 700);
  assert.ok(/initialOf/.test(seg), '没传 initialOf，拼音排序不会生效');
  assert.ok(/Pinyin\.initialOf/.test(seg), '没从 window.Pinyin 取首字母');
  /* 锁的是：卡片排序/拖拽的接线断了一处 —— 要么顺序不生效，
   * 要么拖到一半切页留下浮空的卡片。只能源码断言：拖拽是
   * 指针事件流，行为测试要造真实 DOM 与 PointerEvent。 */
  assert.ok(/entityOf|applyCustomOrder/.test(seg), '没有调用 applyCustomOrder');
});

t('CD3 每个卡片都写了 data-tool-id', () => {
  /* 锁的是：拖拽时认不出是哪张卡 —— reorder 拿到一堆 null。 */
  assert.ok(/dataset\.toolId\s*=\s*t\.id/.test(app), '卡片没有写 data-tool-id');
});

t('CD4 模块页挂了 CardDrag', () => {
  /* 锁的是：卡片排序/拖拽的接线断了一处 —— 要么顺序不生效，
   * 要么拖到一半切页留下浮空的卡片。只能源码断言：拖拽是
   * 指针事件流，行为测试要造真实 DOM 与 PointerEvent。 */
  assert.ok(/attachCardDrag\(grid,\s*moduleId\)/.test(app), '没有调用 attachCardDrag');
});

t('CD5 拖拽顺序会持久化到 store，而且写的键就是启动时读的那个键', () => {
  /* 【这一条原来锁错了一半】旧版断言的是「用了 storeKeyOf」，而 storeKeyOf 给的是
   * 'toolOrder.<模块>'，启动时读的却是 'toolOrder' 整个对象：写进一个没人读的键，
   * 拖完重启顺序照样丢，测试却一直是绿的。现在锁真正的不变量：写的键 === 读的键。 */
  const seg = app.slice(app.indexOf('function attachCardDrag'), app.indexOf('function attachCardDrag') + 1200);
  /* 锁的是：只在内存里改了顺序 —— 切页或重启就丢。 */
  assert.ok(/STORE\.SET/.test(seg), '没有写 store');
  /* 锁的是：写 store 时用 'toolOrder' 这个键（loadUserData 读的就是它）；
   * 写成 'toolOrder.' + 模块名 会落到一个没人读的键上。 */
  assert.ok(/STORE\.SET,\s*'toolOrder',\s*state\.toolOrder/.test(seg),
    '拖拽顺序没有写回启动时读取的 toolOrder 对象');
  /* 锁的是：有人为了「各模块分开存」把键改回带模块名的写法 —— 那就又回到读不到的键上。 */
  assert.ok(!/STORE\.SET,\s*(key|S\.storeKeyOf)/.test(seg), '又写到了 storeKeyOf 那个没人读的键上');
});

t('CD6 切页会清掉拖拽残留', () => {
  /* 锁的是：拖到一半切页 —— 被拖的卡片已经 append 到 body 下，
   * 不清就永久浮在屏幕上。 */
  assert.ok(/tool-card-dragging/.test(app), '清理里没有移除 dragging 残留');
  assert.ok(/tool-card-placeholder/.test(app), '清理里没有移除占位块');
  /* 锁的是：卡片排序/拖拽的接线断了一处 —— 要么顺序不生效，
   * 要么拖到一半切页留下浮空的卡片。只能源码断言：拖拽是
   * 指针事件流，行为测试要造真实 DOM 与 PointerEvent。 */
  assert.ok(/onCleanup/.test(app.slice(app.indexOf('function attachCardDrag'), app.indexOf('function attachCardDrag') + 1600)),
    '没有登记 onCleanup');
});

t('CD7 拖拽用 Pointer Events（不是 HTML5 drag）', () => {
  /* 锁的是：用了 draggable 属性 —— 拖拽影像不可控、位置更新异步，
   * 做不出"其他卡片实时让位"的效果。 */
  assert.ok(/pointerdown/.test(drag), '没有用 pointerdown');
  assert.ok(/pointermove/.test(drag), '没有用 pointermove');
  /* 锁的是：卡片排序/拖拽的接线断了一处 —— 要么顺序不生效，
   * 要么拖到一半切页留下浮空的卡片。只能源码断言：拖拽是
   * 指针事件流，行为测试要造真实 DOM 与 PointerEvent。 */
  assert.ok(/pointerup/.test(drag), '没有用 pointerup');
});

t('CD8 有 FLIP 动画（让位平滑，不是瞬间跳）', () => {
  /* 锁的是：改了布局就让浏览器瞬间重排 —— 卡片"跳"过去，没有动感。 */
  assert.ok(/function flip/.test(drag), '没有 FLIP 实现');
  assert.ok(/getBoundingClientRect/.test(drag), '没有量位置');
  assert.ok(/translate\(/.test(drag), '没有用 transform（用 left/top 会触发布局）');
});

t('CD9 有拖拽阈值（区分点击和拖拽）', () => {
  /* 锁的是：手指一动就进入拖拽模式 —— 用户想点开工具却变成了拖动。 */
  assert.ok(/DRAG_THRESHOLD/.test(drag), '没有拖拽阈值');
  const seg = drag.slice(drag.indexOf('DRAG_THRESHOLD'), drag.indexOf('DRAG_THRESHOLD') + 40);
  assert.ok(/=\s*\d+/.test(seg), '阈值没有数值');
});

t('CD10 点收藏星星不会触发拖拽', () => {
  /* 锁的是：想点星星收藏，结果卡片被拖走了。 */
  assert.ok(/tc-star/.test(drag), '没有排除收藏按钮');
});

t('CD11 脚本加载顺序：sort-tools 与 card-drag 都早于 app.js', () => {
  /* 锁的是：app.js 执行时 window.SortTools / window.CardDrag 还没定义，
   * 排序和拖拽静默失效。 */
  const iSort = html.indexOf('<script src="lib/sort-tools.js">');
  const iDrag = html.indexOf('<script src="js/card-drag.js">');
  const iApp = html.indexOf('<script src="js/app.js">');
  assert.ok(iSort > 0, '没有加载 sort-tools.js');
  assert.ok(iDrag > 0, '没有加载 card-drag.js');
  assert.ok(iApp > 0, '找不到 app.js');
  assert.ok(iSort < iApp, 'sort-tools.js 必须早于 app.js');
  assert.ok(iDrag < iApp, 'card-drag.js 必须早于 app.js');
});

t('CD12 有拖拽的样式（占位块 + 拿起态）', () => {
  /* 锁的是：样式没写 —— 拖起来看不出变化，用户以为没生效。 */
  const css = readSrc('css/app.css');
  assert.ok(/\.tool-card-dragging/.test(css), '没有拖拽态样式');
  assert.ok(/\.tool-card-placeholder/.test(css), '没有占位块样式');
  /* 锁的是：卡片排序/拖拽的接线断了一处 —— 要么顺序不生效，
   * 要么拖到一半切页留下浮空的卡片。只能源码断言：拖拽是
   * 指针事件流，行为测试要造真实 DOM 与 PointerEvent。 */
  assert.ok(/box-shadow/.test(css.slice(css.indexOf('.tool-card-dragging'), css.indexOf('.tool-card-dragging') + 500)),
    '拖拽态没有阴影（看不出被"拿起"）');
});

t('CD13 state 里有 toolOrder 且启动时读取', () => {
  /* 锁的是：只写了不读 —— 用户上次拖的顺序下次进来就没了。 */
  assert.ok(/toolOrder:\s*\{\}/.test(app), 'state 里没有 toolOrder');
  assert.ok(/STORE\.GET,\s*'toolOrder'/.test(app), '启动时没有读取 toolOrder');
});

t('CD14 读取失败时退回默认排序（不让页面打不开）', () => {
  /* 锁的是：store 读挂了整个模块页白屏 —— 排序是锦上添花，不该拖垮页面。 */
  const seg = app.slice(app.indexOf("STORE.GET, 'toolOrder'"), app.indexOf("STORE.GET, 'toolOrder'") + 300);
  assert.ok(/catch/.test(seg), '没有兜底');
  assert.ok(/toolOrder\s*=\s*\{\}/.test(seg), '兜底没有把 toolOrder 置空');
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
