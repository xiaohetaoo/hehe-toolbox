'use strict';
/* 第 34 轮回归：任务指示器（顶栏「N 个任务进行中」）的两处。
 *
 * 这个文件是 v0.6.x 之后新增的，之前几轮都没审过；f841c3f 修的是
 * 「index.html 漏加载 lib/job-queue.js」，让它的分级文案终于能显示。
 * 本轮补的是它自己的两个缺陷：面板监听的解绑、跨窗口取消的静默失败。
 */
const assert = require('assert');
const { t, readSrc } = require('./lib/harness');

t('R34-01 任务面板关闭时必须解绑 document 监听', () => {
  const src = readSrc('js/job-indicator.js', { keepT: true });
  /* 锁的是：原来只有「点面板外面」会解绑；面板被 render() 关掉时监听留在 document 上，回调因 panelEl 为 null 直接 return，永远解不掉。只能看源码：复现要先造 DOM 再等轮询把任务清零。 */
  assert.ok(/let panelDocHandler = null;/.test(src), '监听句柄没有提成模块级变量，closePanel 就够不着它');
  /* 锁的是：解绑必须收在 closePanel 里 —— 那是面板唯一的关闭出口。 */
  assert.ok(/function closePanel\(\) \{[\s\S]{0,400}?document\.removeEventListener\('mousedown', panelDocHandler, true\);[\s\S]{0,120}?panelDocHandler = null;/
    .test(src), 'closePanel 没有解绑 document 监听');
  /* 锁的是：回调里不许再自己解绑，否则「点外面」与「任务清零」两条路径
   * 各写一份解绑，迟早漏一条（这正是原来的缺陷）。 */
  assert.ok(!/onDoc/.test(src), '旧的局部 onDoc 写法还在，解绑会重新分叉');
});

t('R34-02 跨窗口任务的取消失败必须说出来', () => {
  const src = readSrc('js/job-indicator.js', { keepT: true });
  /* 锁的是：JOB.LIST 报的是全部窗口的任务，JOB.KILL 走 cancelIfOwnedBy 会拒绝非本窗口的任务（ok:false / not-owner）；原来只 await 不看返回值 → 点取消毫无反应。行为测试要两个真实窗口 + 主进程归属校验。 */
  assert.ok(/const res = await invoke\(Channels\.CHANNELS\.JOB\.KILL, it\.id\);/.test(src),
    '取消时没有接住 JOB.KILL 的返回值');
  /* 锁的是：失败分支必须区分 not-owner 并给出「去那个窗口取消」的指引，
   * 只弹一句「取消失败」用户仍然不知道该去哪。
   * （R35 起文案改走 i18n：'jobs.notOwner' 的中文原文就是这句指引，
   *  所以断言从"源码里出现中文"改成"取了这条词条"。） */
  /* 锁的是：not-owner 分支必须给出可执行的指引（原来只弹「取消失败」）。 */
  assert.ok(/res\.ok === false[\s\S]{0,300}?res\.reason === 'not-owner'[\s\S]{0,120}?T\('jobs\.notOwner'\)/
    .test(src), '没有按 not-owner 给出可执行的提示');
});

require('./lib/harness').done();
