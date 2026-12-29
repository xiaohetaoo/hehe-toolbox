'use strict';
/* R273 夜间扩大审查的修复回归：
 *   1. 定时备份计划列表并发加载按序号/离页丢弃旧结果。
 *   2. 剪贴板轮询在落盘后若已关闭监听/离页，不再旧轮重绘。
 *   3. Hosts 页初始加载与还原后重载按轮次丢弃旧结果。
 *   4. 批量重命名/批量改后缀执行期间离页后停止继续改文件。
 * 源码统一用 readTree 读取，不增加 readSrc 计数。
 */
const assert = require('assert');
const { t, done, readTree } = require('./lib/harness');

const TOOLS = readTree('js/tools');

t('R273-01 定时备份计划列表加载按序号与离页守卫', () => {
  /* 锁的是：SCHED.LIST 返回与失败都在离页或新轮次开始后丢弃旧结果。 */
  assert.ok(/let disposed = false;\s+let schedSeq = 0;/.test(TOOLS) &&
    /async function loadSchedules\(\) \{\s+const my = \+\+schedSeq;\s+try \{\s+const list = await invoke\(Channels\.CHANNELS\.SCHED\.LIST\);\s+if \(disposed \|\| my !== schedSeq\)\s+return;/.test(TOOLS) &&
    /catch \(e\) \{\s+if \(disposed \|\| my !== schedSeq\)\s+return;\s+schedList\.innerHTML = '';/.test(TOOLS),
    '定时备份 loadSchedules 缺少轮次/离页守卫');
  /* 锁的是：两条离页清理路径都作废旧列表请求。 */
  assert.ok((TOOLS.match(/disposed = true;\s+schedSeq\+\+;\s+clearKeptTimer\(\);/g) || []).length >= 2,
    '定时备份离页未作废旧列表请求');
});

t('R273-02 剪贴板轮询落盘后按监听状态/轮次守卫重绘', () => {
  const i = TOOLS.indexOf("id: 'clipboard-history'");
  const j = TOOLS.indexOf("\n    id: '", i + 10);
  const block = i >= 0 ? TOOLS.slice(i, j === -1 ? i + 40000 : j) : '';
  /* 锁的是：trimHistory 可能已删图落盘，必须先完成 STORE.SET，再按监听状态丢弃旧轮重绘。 */
  const hits = block.match(/await finishPollEntry\(nextHistory, my, pollVersion\);/g) || [];
  assert.ok(/async function finishPollEntry\(nextHistory, my, pollVersion\) \{[\s\S]{0,360}await invoke\(Channels\.CHANNELS\.STORE\.SET, 'clipHistory', history\);\s+if \(!watching \|\| my !== watchGen\)\s+return;\s+render\(\);/.test(block)
    && hits.length >= 2, '剪贴板文本/图片分支缺少落盘后的轮次守卫');
});

t('R273-03 Hosts 加载按轮次隔离且失败提示不跨页', () => {
  /* 锁的是：初始读取与还原后重载并发时旧结果不覆盖新内容；失败只在当前轮与存活时提示。 */
  assert.ok(/let loadSeq = 0;\s+async function load\(\) \{\s+const my = \+\+loadSeq;\s+try \{\s+const r = await invoke\(Channels\.CHANNELS\.HOSTS\.READ\);\s+if \(my !== loadSeq \|\| !alive\(\)\)\s+return;/.test(TOOLS) &&
    /catch \(e\) \{\s+if \(my === loadSeq && alive\(\)\)\s+toast\(window\.api\.errText\(e\), 'error'\);\s+\}/.test(TOOLS),
    'Hosts load 缺少轮次守卫');
});

t('R273-04 批量重命名/改后缀离页后停止执行', () => {
  /* 锁的是：冲突检测、确认框等待期间离页后不再执行；循环内每步检查，离页即停。 */
  assert.ok(/const nowConflict = await detectConflicts\(files\);\s+if \(!canWriteOnPage\(page, true\)\)\s+return false;/.test(TOOLS) &&
    /if \(!\(await confirmBox\(\{ title: '执行重命名'[\s\S]{0,320}?\)\)\)\s+return;\s+if \(!canWriteOnPage\(page, true\)\)\s+return;/.test(TOOLS),
    '批量重命名执行前缺少离页拦截');
  /* 锁的是：改后缀执行前拦离页，执行改走事务通道（全有或全无）且返回后复查离页。 */
  assert.ok(/snapMatches[\s\S]{0,140}?!!\(s && s\.dir === d && s\.from === f && s\.to === t && s\.rec === r\)/.test(readTree('lib', { raw: true })) &&
    /if \(!\(await confirmBox\(\{ title: '批量改后缀'[\s\S]{0,320}?\)\)\)\s+return;\s+if \(!canWriteOnPage\(page, true\)\)\s+return;/.test(TOOLS) &&
    /await invoke\(Channels\.CHANNELS\.FS\.TX_RENAME, plan\.map\(/.test(TOOLS) &&
    /const r = await invoke\(Channels\.CHANNELS\.FS\.TX_RENAME, plan\.map\([\s\S]{0,120}?if \((?:pageGone\(page\)|page\.isConnected === false)\)\s+return;/.test(TOOLS),
    '批量改后缀执行缺少事务通道调用或离页拦截');
});

done();