'use strict';
/* R265 夜间审查的修复回归：
 *   1. 批量改后缀扫描期间防重入并禁用扫描/执行按钮，双点不再并发两趟 walk 共用 plan。
 *   2. 扫描结果先写局部 nextPlan，离页/异常作废时清空 plan 与预览，保活返回后不能执行半份未预览计划。
 *   3. 执行前校验目录/规则快照，扫描后改了输入必须重新扫描，避免拿旧计划改错文件。
 *   4. 执行改名期间同时禁用扫描按钮，避免边改名边重扫。
 * 源码统一用 readTree 读取，不增加 readSrc 计数。
 */
const assert = require('assert');
const { t, done, readTree } = require('./lib/harness');

const TOOLS = readTree('js/tools');

t('R265-01 批量改后缀扫描防重入并禁用两按钮', () => {
  /* 锁的是：扫描入口先判 scanBusy，开始后同时禁用 scanBtn/applyBtn，finally 复位。 */
  assert.ok(/let plan = \[\], scanBusy = false[\s\S]{0,500}if \(scanBusy\) return;[\s\S]{0,1400}scanBusy = true; scanBtn\.disabled = true; applyBtn\.disabled = true;/.test(TOOLS),
    '批量改后缀扫描缺少防重入锁或未禁用执行按钮');
});

t('R265-02 批量改后缀扫描用局部计划且离页清空未完成计划', () => {
  /* 锁的是：walk 写入局部 nextPlan，全部完成且 alive 才赋给 plan，离页分支直接丢弃。 */
  assert.ok(/const nextPlan = \[\];\s+const alive = \(\) => page\.isConnected !== false && runToken === scanSeq;[\s\S]{0,1500}nextPlan\.push\([\s\S]{0,700}if \(!alive\(\)\) return;\s+plan = nextPlan;/.test(TOOLS),
    '批量改后缀仍在扫描中途直接写全局 plan');
  /* 锁的是：离页终止后 finally 清空 plan/scanSnap/previewBox，返回页面看不到半份计划。 */
  assert.ok(/if \(runToken === scanSeq\) \{ scanBusy = false; scanBtn\.disabled = false; applyBtn\.disabled = false; if \(page\.isConnected === false\) \{ plan = \[\]; scanSnap = null; previewBox\.innerHTML = ''; \} \}/.test(TOOLS),
    '批量改后缀离页终止后未清空半份计划与预览');
});

t('R265-03 批量改后缀执行前校验扫描快照', () => {
  /* 锁的是：执行前比对目录/原后缀/新后缀/递归开关与 scanSnap，变更后提示重新扫描而不执行旧计划。 */
  assert.ok(/if \(!scanSnap \|\| scanSnap\.dir !== curDir \|\| scanSnap\.from !== curFrom\s+\|\| scanSnap\.to !== curTo \|\| scanSnap\.rec !== recursive\.checked\) \{\s+return toast\('目录或规则已变更，请重新扫描预览后再执行', 'warn'\);/.test(TOOLS),
    '批量改后缀执行前未校验扫描输入快照');
});

t('R265-04 批量改后缀执行期间禁用扫描按钮', () => {
  /* 锁的是：确认执行后同时禁用 applyBtn/scanBtn，finally 一并恢复。 */
  assert.ok(/applyBtn\.disabled = true;\s+scanBtn\.disabled = true;[\s\S]{0,1200}finally \{\s+applyBtn\.disabled = false;\s+scanBtn\.disabled = false;\s+\}/.test(TOOLS),
    '批量改后缀执行改名期间未禁用扫描按钮');
});

done();