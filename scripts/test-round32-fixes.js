'use strict';
/* 第 32 轮回归：页面生命周期迁移（v0.10.0/v0.10.1）之后补查出来的几处。
 *
 * 迁移本身是"只换注册方式、不动页面自己的清理逻辑"，所以这几处都属于
 * 迁移时把某条逻辑落在了 if/else 的死分支里，或迁移没覆盖到的角落。
 * 另外一处是 lib/page-lifecycle 自身的 killJobs 作用域写错了。
 */
const assert = require('assert');
const { t, srcText } = require('./lib/harness');
const L = require('../lib/page-lifecycle');

t('R32-01 图片压缩：onEnter 逻辑在真生命周期下也要执行', () => {
  const src = srcText('js/tools/media/img-compress.js');
  /* 锁的是：if (lc) / else 互斥时 lc 分支只调 lc.enter()，而 create()
   * 没传 onEnter —— 复用回来清「已离开页面」只在模块未加载分支生效。 */
  assert.ok(/PageLifecycle\.create\('img-compress', \{[\s\S]{0,300}?onEnter\(\) \{/
    .test(src), 'create() 的 opts 里没有 onEnter —— 真生命周期下回页不复位');
  /* 锁的是：正常路径离开再回来，状态行一直停在「已离开页面，压缩已停止」。 */
  assert.ok(/onEnter\(\) \{[\s\S]{0,420}?S\.get\(status\) === 'left'[\s\S]{0,100}?S\.clear\(status\);/
    .test(src), 'onEnter 没有清掉「已离开页面」临时文案');
});

t('R32-02 killJobs 只摘本轮任务，不能把别的轮也摘掉', () => {
  /* 锁的是：同一页面两轮并存（用户「停止」后立刻再开一轮）时，
   * 前一轮的 killJobs 把新一轮登记在案的 id 从 liveJobs 里抹掉，
   * 于是页面离开时新一轮的后台任务没人杀。 */
  const killed = [];
  const page = L.create('r32', { killJob: (id) => killed.push(id) });
  const r1 = page.beginRun();
  r1.trackJob('a');
  const r2 = page.beginRun();
  r2.trackJob('b');
  r1.killJobs();
  assert.deepStrictEqual(killed, ['a'], 'killJobs 杀了不属于本轮的 id');
  assert.strictEqual(page.pending(), 1, 'killJobs 把另一轮的任务也从登记表摘掉了');
  page.leave();
  assert.deepStrictEqual(killed.sort(), ['a', 'b'], '离页时另一轮的任务没被 kill');
});

t('R32-03 音视频信息：探测中离页要把占位收掉', () => {
  const src = srcText('js/tools/media/av-info.js');
  /* 锁的是：probe() 先把结果区换成「读取媒体信息…」再 await，
   * 离开时只递增序号，那块 loading 没人收 —— 回来是永久转圈。 */
  assert.ok(/let loading = false;/.test(src), '没有记录探测中状态');
  /* 锁的是：离页时 loading 占位必须换成中断提示。判据兼容 i18n 迁移：
   * 常量可以是字面量或 T(字面量)，两者都要求名字是 LEAVE_TIP。 */
  assert.ok(/const LEAVE_TIP = (T\()?'已离开页面，读取已中断'\)?;/.test(src),
    '中断文案常量没有定义');
  /* 锁的是：占位替换写在 onLeave 里，且只在 loading 为真时动手。 */
  assert.ok(/onLeave\(\) \{[\s\S]{0,300}?if \(!loading\)\s*return;[\s\S]{0,240}?field-hint">' \+ LEAVE_TIP/
    .test(src), '离页没有收掉 loading 占位');
  /* 锁的是：回来看到「读取已中断」要继续停在中断态，用户不知道能重选文件。 */
  assert.ok(/onEnter\(\) \{[\s\S]{0,200}?S\.get\(result\) === 'left'[\s\S]{0,80}?result\.innerHTML = '';/
    .test(src), '回页没有把中断提示收成空态');
});

t('R32-04 EXIF 查看：分析中离页不能只留一片空白', () => {
  const src = srcText('js/tools/media/exif-view.js', { keepT: true });
  /* 锁的是：没有「分析中」这个状态位，离页时就无从判断结果区该不该收。 */
  assert.ok(/let analyzing = false;/.test(src), '没有记录分析中状态');
  /* 锁的是：中断文案必须走 TT 词条，否则英文界面会突然冒出中文。 */
  assert.ok(/const LEAVE_TIP = T\('已离开页面，读取已中断'\);/.test(src), '中断文案常量没有定义');
  /* 锁的是：analyze() 先清空结果区再 await 读盘；离页只递增序号会让
   * 结果区停在空白，而 picker 仍显示已选照片，回来像是「选了但没反应」。 */
  assert.ok(/onLeave\(\) \{[\s\S]{0,300}?if \(!analyzing\)\s*return;[\s\S]{0,240}?field-hint">' \+ LEAVE_TIP/
    .test(src), '离页没有给出中断提示（回来是空白，像没反应）');
  /* 锁的是：回页后中断提示不清掉，用户会误以为照片读坏了而不是可重试。 */
  assert.ok(/onEnter\(\) \{[\s\S]{0,200}?S\.get\(result\) === 'left'[\s\S]{0,80}?result\.innerHTML = '';/
    .test(src), '回页没有把中断提示收成空态');
});

t('R32-05 文本朗读：也走统一生命周期，不再裸注册', () => {
  const src = srcText('js/tools/text-tools.js');
  /* 锁的是：迁移声称 js/tools 下已无裸 App.onCleanup，朗读这块是漏网的。 */
  assert.ok(/registerPageLifecycle\('text-speak', \{[\s\S]{0,200}?onLeave\(\) \{ doStop\(true\); \}/.test(src),
    '朗读没有接入 registerPageLifecycle');
  /* 锁的是：接入新机制时把「模块缺失也要停朗读」的回退分支丢了。 */
  assert.ok(/if \(!lcSpeak\)\s*window\.App\.onCleanup\(\(\) => \{ doStop\(true\); \}\);/.test(src),
    '缺模块时的回退清理丢了');
});

require('./lib/harness').done();
