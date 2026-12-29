'use strict';
/* 收藏页批量管理的接线测试（源码断言部分）。
 *
 * 纯逻辑已由 test-fav-batch.js 覆盖（32 条），渲染层由 test-fav-batch-ui.js
 * 覆盖（21 条）。这里只锁**接线**：那个模块有没有真的被渲染层用上、
 * 关键分支有没有漏。
 *
 * 为什么必须单独锁接线：lib/fav-batch.js 写对了但没接上，界面上
 * 什么都不会出现 —— 而这类「模块正确、接线遗漏」正是本项目反复
 * 出现的问题（前面 lib/card-menu.js 就发生过引用已提交、文件未提交）。
 *
 * 【2026-12-10 补】lib/fav-batch-ui.js 写好、测过（当时 17 条全绿），
 * 却一直没被 index.html 引入 —— app.js 的降级分支把整块功能吞掉，
 * 收藏页看不到「批量管理」入口，而所有测试都绿。FM1-4 就是为它补的；
 * FM1-5 锁的是引入之后立刻暴露的 `const api` 全局重名 SyntaxError。
 *
 * 【为什么用 readSrc 而不是 fs.readFileSync】readSrc 会剥注释，
 * 源码断言必须建立在「没有注释干扰」的文本上（注释里出现代码片段会被误判）。
 * 【为什么每个文件只读一次】maintainability 棘轮 M1 数的是 readSrc 的调用次数，
 * 每条用例各自读一遍同一份文件会把计数白白抬高 11 次。
 */
const assert = require('assert');
const { srcText } = require('./lib/harness');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

/* CSS 与 HTML 不是 JS，stripComments 会把它们里的 `//` 当成行注释吃掉，
 * 所以这两份取原文；JS 源码一律走默认的剥注释版本。 */
const APP = srcText('js/app.js');
const I18N = srcText('js/i18n.js') + '\n' + srcText('js/i18n-dict.js');
const CSS = srcText('css/app.css', { raw: true });
const HTML = srcText('index.html', { raw: true });
const LIB = srcText('lib/fav-batch-ui.js');
const LOGIC = srcText('lib/fav-batch.js');
const LAZY = require('./lib/tool-manifest-helper').loadLazyLib();

console.log('=== FM1 模块加载与引用 ===\n');

t('FM1-1 index.html 加载了 lib/fav-batch.js', () => {
  /* 锁的是：模块文件存在但没被引入 —— 浏览器里 window.FavBatch 是 undefined，
   * 收藏页的批量入口整块不显示（因为代码做了 degrade），
   * 用户完全看不到这个功能，而所有测试都能过。 */
  assert.ok(HTML.includes('<script src="js/lazy-libs.js">'), 'index.html 没引入 js/lazy-libs.js');
  /* 锁的是：懒加载组漏掉 fav-batch（收藏页空态回归）。 */
  assert.ok(LAZY.GROUPS.favBatch.includes('lib/fav-batch.js')
    && LAZY.GROUPS.favBatch.indexOf('lib/fav-batch.js') < LAZY.GROUPS.favBatch.indexOf('lib/fav-batch-ui.js'),
    'favBatch 懒加载组应按序包含 fav-batch.js 与 fav-batch-ui.js');
  /* 锁的是：收藏页管理态拖拽依赖 CardDrag，card-drag 必须排在 fav-batch-ui 之前。 */
  assert.strictEqual(LAZY.GROUPS.favBatch.indexOf('js/card-drag.js'), 0,
    'favBatch 组首个应为 js/card-drag.js');
  /* 锁的是：删掉静态引入后又跑回首屏同步解析 2900 行，拖慢启动。 */
  assert.ok(!/src="lib\/fav-batch\.js"/.test(HTML), 'lib/fav-batch.js 应改为按需加载而非首屏静态引入');
});

t('FM1-2 fav-batch.js 同时支持两种环境导出', () => {
  /* 锁的是：只写了 module.exports —— 浏览器侧拿不到 window.FavBatch。 */
  assert.ok(/module\.exports\s*=/.test(LOGIC), '没有 module.exports');
  /* 锁的是：只写了 window.X —— Node 侧测试 require 不到。 */
  assert.ok(/globalThis/.test(LOGIC), '没有挂到 globalThis / window');
});

t('FM1-3 app.js 有降级：模块缺失时给空态而不是白屏', () => {
  /* 锁的是：硬依赖 —— lib 没加载时整页白屏。
   * 现在收藏页委托给 LazyLib.renderFavPage（内部先显示加载占位，失败/缺失时画空态卡）；
   * app.js 自身也保留 LazyLib 缺失或无 FavBatchUI 时的空态降级。 */
  assert.ok(/LazyLib\.renderFavPage\(page/.test(APP), 'app.js 没有把收藏页委托给 LazyLib');
  /* 锁的是：LazyLib 缺失时没有恢复到旧的 FavBatchUI 直调路径。 */
  assert.ok(/if \(U\)\s*U\.renderFavPage\(page/.test(APP), 'app.js 缺少直接委托 FavBatchUI 的路径');
  /* 锁的是：FavBatchUI 也不存在时收藏页空白（降级必须画空态卡而不是抛错）。 */
  assert.ok(/else\s*page\.appendChild\(div\('card'/.test(APP),
    'app.js 没有 FavBatchUI 缺失时的降级');
});

t('FM1-4 index.html 加载了 lib/fav-batch-ui.js（2026-12-10 补）', () => {
  /* 锁的是：渲染层文件写好、测过，却没被引入 —— 收藏页整块批量管理功能消失。
   * 现改为懒加载：favBatch 组必须先 fav-batch 后 fav-batch-ui，收藏页 ensure 该组。 */
  /* 锁的是：favBatch 组内顺序颠倒会导致 fav-batch-ui 找不到 FavBatch 逻辑模块。 */
  assert.strictEqual(LAZY.GROUPS.favBatch.indexOf('lib/fav-batch-ui.js'),
    LAZY.GROUPS.favBatch.indexOf('lib/fav-batch.js') + 1,
    'favBatch 组里 fav-batch-ui.js 应紧跟 fav-batch.js');
  /* 锁的是：收藏页渲染时不触发 ensure，懒加载组永远不被加载。 */
  assert.ok(/ensure\('favBatch'\)/.test(String(LAZY.renderFavPage)), '收藏页未按需加载 favBatch 组');
  /* 锁的是：又退回 index.html 静态引入，破坏按需加载。 */
  assert.ok(!/src="lib\/fav-batch-ui\.js"/.test(HTML), 'lib/fav-batch-ui.js 应改为按需加载');
});

t('FM1-5 两个 lib 都包在 IIFE 里（2026-12-10 实测的 SyntaxError）', () => {
  /* 锁的是：浏览器里所有 <script> 共享同一个全局词法作用域，两份文件都写
   * 顶层 `const api = {...}` 会抛 `Identifier 'api' has already been declared`，
   * 整个文件不执行 —— window.FavBatchUI 是 undefined、界面毫无反应，
   * 而 Node 侧的 require 测试全绿（模块作用域里不冲突）。
   * 与 card-menu / sort-tools / settings-panel / tab-order 一致。 */
  for (const [name, src] of [['lib/fav-batch.js', LOGIC], ['lib/fav-batch-ui.js', LIB]]) {
    /* 锁的是：整份文件被包进 IIFE，导出只走 module.exports / root.X。 */
    assert.ok(/^\s*'use strict';\s*\(function \(root[,)]/.test(src), name + ' 没有包 IIFE');
    /* 锁的是：IIFE 忘了闭合或忘了把 root 传进去 —— 挂不上全局。 */
    assert.ok(/\}\)\(typeof globalThis !== 'undefined' \? globalThis : this(?:\)|, function \([^)]*\) \{[\s\S]*\}\);)\s*$/.test(src.trim()),
      name + ' 的 IIFE 没有正确闭合');
  }
});

console.log('\n=== FM2 收藏页接线 ===\n');

t('FM2-1 renderFavPage 委托给 lib/fav-batch-ui.js', () => {
  /* 锁的是：加了模块但没做入口 —— 用户没有进入批量管理的路径。
   * 注意「批量态」（on / selected）已经挪到 lib 内部（BATCH 变量），
   * 不再放在 App.state 里：它是纯页面级 UI 状态，放进全局 state
   * 会让「谁负责重置」变成隐患。 */
  /* 锁的是：app.js 里连 window.FavBatchUI 都不取 —— 渲染层永远缺席。 */
  assert.ok(/window\.FavBatchUI/.test(APP), 'app.js 没有引用 FavBatchUI');
  /* 锁的是：只引用了名字却没调用 —— 收藏页仍然是旧渲染。 */
  assert.ok(/U\.renderFavPage\(page/.test(APP), 'renderFavPage 没有委托给 lib');
  /* 锁的是：批量态被搬回 app.js —— 切页后 selected 里留着上次的 id。 */
  assert.ok(/let BATCH = \{ on: false, selected: \[\] \}/.test(LIB), 'lib 里没有批量态');
  /* 锁的是：只有「进入管理」没有「退出管理」—— 用户被锁在编辑态里。 */
  assert.ok(/batch\.on = !batch\.on/.test(LIB), 'lib 里没有切换管理态');
});

t('FM2-2 选中集合每帧都裁剪到可见范围', () => {
  /* 锁的是：用户在别处隐藏了某个收藏，回来点「移除」把看不见的也删了。
   * 这是不变量②，必须每帧调 pruneSelection。 */
  assert.ok(/pruneSelection\(batchOf\(\)\.selected, visibleIds\)/.test(LIB),
    '没有在渲染时裁剪选中集合');
});

t('FM2-3 全选用 toggleSelectAll（三态语义）', () => {
  /* 锁的是：把三态当二态处理 —— partial 时点全选变成全不选。 */
  assert.ok(/B\.toggleSelectAll\(visibleIds, batch\.selected\)/.test(LIB),
    '全选没有用 toggleSelectAll');
  /* 锁的是：只算「全选/全不选」两态 —— 复选框永远显示成已全选。 */
  assert.ok(/B\.selectionState\(visibleIds, sel\)/.test(LIB), '没有计算三态');
});

t('FM2-4 批量移除走 confirmBox 确认', () => {
  /* 锁的是：一点就删，没有确认 —— 删掉 20 个收藏无法挽回。 */
  assert.ok(/confirmBox\(\{[\s\S]{0,200}?title: t\('fav\.removeConfirm'/.test(LIB),
    '批量移除没有确认框');
});

t('FM2-5 写盘失败要回滚 state', () => {
  /* 锁的是：界面显示已删、重启后又回来，用户以为「删不掉」。 */
  assert.ok(/st\.favorites = snapshot;/.test(LIB), '写盘失败没有回滚 favorites');
});

t('FM2-6 撤销按原位置恢复（restoreIds）', () => {
  /* 锁的是：撤销后收藏顺序全乱（全跑到最前面）。 */
  assert.ok(/B\.restoreIds\(st\.favorites, snapshot, ids\)/.test(LIB),
    '撤销没有用 restoreIds 保持原位置');
});

t('FM2-7 收藏页拖拽在非管理态仍然挂着', () => {
  /* 锁的是：把 renderFavPage 搬进 lib 时**漏掉了末尾那几行副作用** ——
   * 原来 app.js 里是 `if (CD && CD.attachFavorites) CD.attachFavorites(grid)`，
   * 搬走时忘了带，收藏页的拖拽排序就静默失效（界面正常、拖不动）。
   *
   * 拆模块最容易丢的就是这种「函数末尾的副作用」，所以单独锁一条。 */
  /* 锁的是：收藏页的拖拽排序在搬进 lib 后静默失效（界面正常、拖不动）。 */
  assert.ok(/CD\.attachFavorites\(grid\)/.test(LIB), 'lib 里没有挂 attachFavorites');
  /* 锁的是：管理态下还挂着拖拽 —— 勾选时卡片会被拖走。 */
  assert.ok(/!batchOf\(\)\.on\)\s+CD\.attachFavorites/.test(LIB), '没有在管理态跳过拖拽');
});

console.log('\n=== FM3 卡片选择态 ===\n');

t('FM3-1 toolCard 把选择态交给 lib 的 decorateCard', () => {
  /* 锁的是：selectMode 参数没接上 —— 管理态下卡片还是普通卡片。
   * 具体的选择态实现（selectable / checked 类）在 lib/fav-batch-ui.js，
   * 因为那 18 行留给 app.js 会撞棘轮。 */
  assert.ok(/selectMode = null/.test(APP), 'toolCard 没有 selectMode 参数');
  /* 锁的是：参数接了但没往下传 —— 卡片永远拿不到选择态。 */
  assert.ok(/FavBatchUI\.decorateCard\(card, t, TN, selectMode\)/.test(APP),
    'toolCard 没有把选择态交给 decorateCard');
  /* 锁的是：只加了类名的一半 —— 卡片可点但看不出选中。 */
  assert.ok(/card\.classList\.add\('selectable'\)/.test(LIB), 'lib 没加 selectable 类');
  /* 锁的是：checked 类缺失 —— 选中与未选中的卡片长得一样。 */
  assert.ok(/card\.classList\.add\('checked'\)/.test(LIB), 'lib 没加 checked 类');
});

t('FM3-2 选择态下点击是切换选中而不是打开工具', () => {
  /* 锁的是：点卡片还是打开工具 —— 那就没法多选了。
   * app.js 里 selectMode 走**早返回**，所以后面的
   * card.addEventListener('click', openTool) 不会被挂上。 */
  const m = APP.match(/if \(selectMode\)\s*return[^\n]*/);
  assert.ok(m, 'app.js 里没有 selectMode 早返回');
  const line = m[0];
  assert.ok(line.indexOf('decorateCard') > 0, '早返回没有调用 decorateCard');

  /* 锁的是：早返回了但没挂 onToggle —— 管理态下卡片点了没反应。 */
  assert.ok(/selectMode\.onToggle\(tool\.id\)/.test(LIB), 'lib 里点击没有走 onToggle');
});

t('FM3-3 选择态读屏名称带选中状态', () => {
  /* 锁的是：键盘用户勾了哪些全靠记忆 —— 视觉的边框/勾选对读屏无效。 */
  assert.ok(/t\(selectMode\.checked \? 'fav\.checked' : 'fav\.unchecked'\)/.test(LIB),
    '读屏名称没有区分选中/未选中');
});

t('FM3-4 管理态不显示星标（避免与勾选框重叠）', () => {
  /* 锁的是：管理态下星标与勾选框挤在卡片右上角同一个位置，互相压住。 */
  assert.ok(/showStar: !batch\.on/.test(LIB), '管理态没有隐藏星标');
});

console.log('\n=== FM4 文案完整性 ===\n');

t('FM4-1 新增的中文键都在', () => {
  const keys = ['fav.manage', 'fav.manageDone', 'fav.selectAll', 'fav.selected',
    'fav.selectedNone', 'fav.remove', 'fav.removeConfirm', 'fav.removeConfirmHint',
    'fav.removedToast', 'fav.removeUndo', 'fav.removeDone', 'fav.selectHint',
    'fav.selectNone', 'fav.checked', 'fav.unchecked'];
  const missing = keys.filter((k) => I18N.indexOf("'" + k + "'") < 0);
  assert.deepStrictEqual(missing, [], '缺中文键: ' + missing.join(', '));
});

t('FM4-2 英文键数与中文一致（每个新键都有英文）', () => {
  /* 锁的是：只加中文键 —— 英文界面显示成键名（fav.remove）而不是文案。
   * 判断方式：每个新键在文件里至少出现 2 次（中文段 + 英文段）。 */
  const keys = ['fav.manage', 'fav.selectAll', 'fav.remove', 'fav.removeConfirm',
    'fav.selectHint', 'fav.checked', 'fav.unchecked'];
  const bad = [];
  for (const k of keys) {
    const n = (I18N.split("'" + k + "'").length - 1);
    if (n < 2) bad.push(k + '（出现 ' + n + ' 次）');
  }
  assert.deepStrictEqual(bad, [], '只有一边: ' + bad.join(', '));
});

console.log('\n=== FM5 CSS 类都在 ===\n');

t('FM5-1 用到的 CSS 类都有样式', () => {
  /* 锁的是：类名打错或忘了写样式 —— 界面上一堆裸 div，功能能用但很难看。 */
  const classes = ['fav-batch-bar', 'fav-batch-checkbox', 'fav-batch-count',
    'fav-batch-spacer', 'fav-batch-label', 'tc-check', 'selectable', 'th-actions'];
  const missing = classes.filter((c) => CSS.indexOf('.' + c) < 0);
  assert.deepStrictEqual(missing, [], '缺样式: ' + missing.join(', '));
});

t('FM5-2 三态里的 partial 有独立样式', () => {
  /* 锁的是：partial 和 all 用同一个视觉 —— 用户看不出「已选一部分」。 */
  assert.ok(/\.fav-batch-checkbox\.partial/.test(CSS), 'partial 没有独立样式');
});

t('FM5-3 选择态卡片不位移', () => {
  /* 锁的是：悬停时卡片上浮 2px，点击时容易点偏。 */
  assert.ok(/\.tool-card\.selectable:hover \{ transform: none; \}/.test(CSS),
    '选择态没有取消位移');
});

t('FM5-4 复选框有键盘焦点样式', () => {
  /* 锁的是：Tab 到一个看不见的方框 —— 键盘用户不知道焦点在哪。 */
  assert.ok(/\.fav-batch-checkbox:focus-visible/.test(CSS), '没有 focus-visible 样式');
});

t('FM5-5 选择态的名称给勾选框让位（2026-12-10 补）', () => {
  /* 锁的是：管理态下 CardMenu.decorate 不跑，卡片拿不到 has-help 类，
   * .tc-name 的 padding-right: 52px 也就没有 —— 长名称一路铺到卡片右内边距，
   * 被 right:10px 的勾选框压住最后 12px，看起来像被截断却没有省略号。 */
  assert.ok(/\.tool-card\.selectable \.tc-name \{ padding-right: 30px; \}/.test(CSS),
    '选择态的名称没有给勾选框让位');
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
