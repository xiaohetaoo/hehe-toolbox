'use strict';
/* R258 夜间审查的修复回归：
 *   1. 任务中心刷新后回收已消失任务的进度缓存，避免快速结束任务的 id 在 Map 里无限累积。
 *   2. 日历与农历的公农历互转、详情失败提示按页面存活守卫；便签加载加代数防旧结果覆盖、
 *      保存失败提示按页面存活守卫；屏幕标尺打开失败提示按页面存活守卫。
 *   3. 剪贴板历史的敏感自动清理/图片保存失败提示按页面存活守卫。
 * 源码统一用 readTree 读取，不增加 readSrc 计数。
 */
const assert = require('assert');
const { t, done, readTree } = require('./lib/harness');

const JS_ROOT = readTree('js');
const TOOLS = readTree('js/tools');

t('R258-01 任务中心回收已消失任务的进度缓存', () => {
  /* 锁的是：progressById 只增不删，快速完成/取消的任务 id 会永久留在 Map 中。 */
  assert.ok(/const liveIds = new Set\(next\.map\(\(x\) => x\.id\)\);\s+for \(const id of \[\.\.\.progressById\.keys\(\)\]\)\s*\{?\s*if \(!liveIds\.has\(id\)\)\s*\{?\s*progressById\.delete\(id\);?/.test(JS_ROOT),
    '任务中心刷新后未回收消失任务的进度缓存');
});

t('R258-02 日历农历/便签/标尺的异步提示与加载加存活和代数守卫', () => {
  /* 锁的是：日历与农历页面缺少页面存活判断，公农历互转返回后仍写旧界面。 */
  assert.ok(/const alive = \(\) => page\.isConnected !== false;\s+let today = new Date\(\);/.test(TOOLS),
    '日历与农历缺少页面存活判断');
  assert.ok(/LUNAR\.S2L, y, m, d\);\s+if \(!alive\(\)\)\s+return;/.test(TOOLS),
    '日历公历转农历返回后缺少离页守卫');
  /* 锁的是：农历转公历返回后仍写已离页的结果文本。 */
  assert.ok(/LUNAR\.L2S, parseInt\(lY\.value\), parseInt\(lM\.value\), parseInt\(lD\.value\), lLeap\.checked\);\s+if \(!alive\(\)\)\s+return;/.test(TOOLS),
    '日历农历转公历返回后缺少离页守卫');
  /* 锁的是：农历详情失败提示与互转失败提示会弹到别的页面。 */
  assert.ok(/if \(token === infoSeq && alive\(\)\)\s+toast\(window\.api\.errText\(e\), 'error'\);/.test(TOOLS) && /catch \(e\) \{\s+if \(alive\(\)\)\s+toast\(window\.api\.errText\(e\), 'error'\);\s+\}/.test(TOOLS),
    '日历与农历失败提示缺少离页守卫');
  /* 锁的是：便签页面缺少页面存活判断，保存失败 toast 会弹到别的页面。 */
  assert.ok(/const alive = \(\) => page\.isConnected !== false;\s+const list = div\(''\);\s+const input = h\('input', \{ class: 'input', placeholder: '记录一条待办/.test(TOOLS) &&
    /if \(alive\(\)\)\s+toast\('便签保存失败：' \+ msg, 'error', 5000\);/.test(TOOLS),
    '便签缺少页面存活判断或保存失败守卫');
  /* 锁的是：便签初次加载晚到会覆盖之后的加载结果，且离页后仍重绘旧列表。 */
  assert.ok(/let loadSeq = 0;\s+function mutate\(fn\)/.test(TOOLS) &&
    /const loadToken = \+\+loadSeq;\s+let items;\s+try \{\s+items = asNotes\(await invoke\(Channels\.CHANNELS\.STORE\.GET, 'notes', \[\]\)\);\s+\}\s+catch \(e\) \{[\s\S]{0,600}?\}\s+if \(loadToken !== loadSeq \|\| !alive\(\)\)\s+return;/.test(TOOLS) &&
    /registerPageLifecycle\('notes', \{ onEnter\(\) \{ load\(\); \} \}\)/.test(TOOLS),
    '便签加载缺少代数与离页守卫');
  /* 锁的是：屏幕标尺打开失败时离页仍弹全局错误 toast。 */
  assert.ok(/async function openRuler\(dir\)[\s\S]{0,260}if \(page\.isConnected !== false\)\s+toast\(window\.api\.errText\(e\), 'error'\);/.test(TOOLS),
    '屏幕标尺失败提示缺少离页守卫');
});

t('R258-03 剪贴板历史敏感清理与图片保存失败提示按页面存活守卫', () => {
  /* 锁的是：敏感清理/图片保存失败提示会在离页后弹到别的页面。 */
  assert.ok(/if \(alive\(\)\)\s+toast\('已自动清理 ' \+ r\.drop\.length \+ ' 条敏感记录（超过 ' \+ sensitiveTtl \+ ' 分钟）', 'info', 3000\);/.test(TOOLS),
    '剪贴板敏感清理提示缺少离页守卫');
  assert.ok(/if \(alive\(\)\)\s+toast\('剪贴板图片保存失败，本条未记录', 'warn', 4000\);/.test(TOOLS),
    '剪贴板图片保存失败提示缺少离页守卫');
});

done();