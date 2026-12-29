'use strict';
/* R269 夜间扩大审查的修复回归：
 *   1. 自动更新状态机漏掉 checking 起步，导致 available/downloading/downloaded 全被 canTransition 拒绝；补 checking 并按返回值单飞。
 *   2. 批量重命名预览并发旧结果覆盖新结果/离页写界面，预览导出 CSV 也补离页守卫。
 *   3. 快捷启动与命令收藏的添加/删除/打开迟到回调按页面存活守卫；命令删除补确认与失败提示，与快捷启动一致。
 *   4. 定时备份历史列表读取返回与失败分支补 disposed 守卫，离页后不再写旧页面。
 * 源码统一用 readTree 读取，不增加 readSrc 计数。
 */
const assert = require('assert');
const { t, done, readTree } = require('./lib/harness');
const A = require('../lib/auto-update');

const TOOLS = readTree('js/tools');
const IPC = readTree('ipc');

t('R269-01 自动更新按合法状态机推进并按 checking 单飞', () => {
  const start = IPC.indexOf('async function autoUpdateMaybeDownload');
  const end = IPC.indexOf('handle(CH.UPDATE.AUTO_STATE', start);
  const fn = IPC.slice(start, end > start ? end : start + 6000);
  const pushFn = IPC.slice(IPC.indexOf('function pushAutoUpdateState'), IPC.indexOf('function autoUpdateEnv'));
  /* 锁的是：pushAutoUpdateState 对非法转移返回 false、成功返回 true，调用方才能拿它当单飞闸。 */
  assert.ok(/if \(!autoUpdate\.shouldApplyUpdateState\(autoUpdateState, next\)\) \{[\s\S]{0,220}return false;\s+\}/.test(pushFn)
    && /return true;\s+\}/.test(pushFn),
    'pushAutoUpdateState 没有返回状态转移是否成功');
  /* 锁的是：自动下载入口先领 checking 再 bind/check，重复调用时 checking 被拒直接返回。 */
  assert.ok(/if \(!au\)\s+return;[\s\S]{0,500}?if \(!pushAutoUpdateState\('checking', \{ version: info && info\.latest \}\)\)\s+return;\s+try \{/.test(fn),
    '自动更新没有先领 checking 或没有按返回值单飞');
  /* 锁的是：状态推进顺序必须是 checking → checkForUpdates → available → downloading，available 不能在查之前推。 */
  const iCheck = fn.indexOf("pushAutoUpdateState('checking'");
  const iCheckFor = fn.indexOf('await au.checkForUpdates()');
  const iAvail = fn.indexOf("pushAutoUpdateState('available'", iCheckFor);
  const iDown = fn.indexOf("pushAutoUpdateState('downloading'", iAvail);
  assert.ok(iCheck >= 0 && iCheckFor > iCheck && iAvail > iCheckFor && iDown > iAvail,
    '自动更新状态顺序不对：' + [iCheck, iCheckFor, iAvail, iDown].join(','));
  /* 锁的是：查更新之前不能提前把 available 推出去（旧实现在这里被状态机拒绝）。 */
  assert.strictEqual(fn.slice(0, iCheckFor).indexOf("pushAutoUpdateState('available'"), -1,
    'checkForUpdates 之前不应推 available');
  /* 锁的是：纯状态机本身支持 idle→checking→available→downloading→downloaded 整条链。 */
  let state = 'idle';
  for (const next of ['checking', 'available', 'downloading', 'downloaded']) {
    assert.ok(A.canTransition(state, next), state + '→' + next + ' 被状态机拒绝');
    state = next;
  }
  assert.ok(!A.canTransition('idle', 'available'), '状态机不应允许 idle 直达 available');
});

t('R269-02 批量重命名预览按轮次作废旧结果并补 CSV 导出离页守卫', () => {
  /* 锁的是：预览有独立轮次序号，入口先领号；EXIF 与冲突检测返回后按序号/存活丢弃旧结果。 */
  assert.ok(/let conflictIdx = new Set\(\), previewSeq = 0;/.test(TOOLS) &&
    /const myPrev = \+\+previewSeq;\s+previewBox\.innerHTML = '';/.test(TOOLS) &&
    /await ensureExifTimes\(\);\s+if \(myPrev !== previewSeq \|\| (?:pageGone\(page\)|page\.isConnected === false)\)\s+return;\s+previewBox\.innerHTML = '';/.test(TOOLS) &&
    /const nextConflict = await detectConflicts\(files\);\s+if \(myPrev !== previewSeq \|\| (?:pageGone\(page\)|page\.isConnected === false)\)\s+return;\s+conflictIdx = nextConflict;/.test(TOOLS),
    '批量重命名预览缺少轮次序号或离页守卫');
  /* 锁的是：预览失败提示与导出 CSV 的保存框返回/写盘/失败提示都按页面存活守卫。 */
  assert.ok(/if \(pageAlive\(page\)\)\s+toast\('预览失败：'/.test(TOOLS) &&
    /if \(!out \|\| (?:pageGone\(page\)|page\.isConnected === false)\)\s+return;\s+await invoke\(Channels\.CHANNELS\.FS\.WRITE_TEXT, out, csv\);\s+if \(pageAlive\(page\)\) \{\s+toast\('已导出：' \+ out, 'success'\);\s+window\.ResultActions\?\.success\(page, \{ outputs: \[out\] \}\);\s+\}/.test(TOOLS),
    '批量重命名预览/导出缺少离页守卫');
});

t('R269-03 快捷启动与命令收藏的迟到回调守卫并补命令删除确认', () => {
  /* 锁的是：两个页面都声明了页面存活判据。 */
  assert.ok((TOOLS.match(/const alive = \(\) => page\.isConnected !== false;/g) || []).length >= 2,
    '快捷启动/命令收藏缺少页面存活判据');
  /* 锁的是：快捷启动添加流程每个弹窗/读 store 返回后都判空或判存活，离页后不再写 store。 */
  assert.ok(/if \(!type \|\| !alive\(\)\)\s+return;/.test(TOOLS)
    && /const name = await promptBox\(\{ title: '命名'[\s\S]{0,180}?if \(!name \|\| !alive\(\)\)\s+return;[\s\S]{0,120}?if \(!\(await persistLaunchItem\(name, target, type\)\)\)\s+return;/.test(TOOLS)
    && /async function persistLaunchItem\(name, target, type\) \{\s+const rawItems = await invoke\(Channels\.CHANNELS\.STORE\.GET, 'quicklaunch', \[\]\);\s+if \(!alive\(\)\)\s+return false;/.test(TOOLS),
    '快捷启动添加流程缺少离页守卫');
  /* 锁的是：快捷启动打开与添加的提示只在页面仍在时弹出。 */
  assert.ok(/if \(alive\(\)\)\s+toast\('已打开：'/.test(TOOLS) &&
    /if \(alive\(\)\)\s+toast\('添加失败：'/.test(TOOLS),
    '快捷启动提示缺少离页守卫');
  /* 锁的是：快捷项删除的 STORE.SET 失败被静默吞掉（未处理 rejection），
   * 用户点删除看起来毫无反应，重启后条目又回来。 */
  assert.ok(/toast\('删除失败：' \+ window\.api\.errText\(e\), 'error'\)/.test(TOOLS),
    '快捷启动删除缺少失败提示');
  /* 锁的是：命令收藏添加流程每个弹窗返回后都判存活，读 store 后再判一次再写。 */
  assert.ok(/if \(!shell\)\s+return;[\s\S]{0,90}?if \(!alive\(\)\)\s+return;\s+const rawItems = await invoke\(Channels\.CHANNELS\.STORE\.GET, 'commands', \[\]\);\s+if \(!alive\(\)\)\s+return;/.test(TOOLS) &&
    /if \(alive\(\)\)\s+toast\('收藏失败：'/.test(TOOLS),
    '命令收藏添加流程缺少离页守卫');
  /* 锁的是：命令删除补确认框（danger）与失败兜底提示，和快捷项删除一致。 */
  assert.ok(/title: '删除命令', message: '删除「\{v0\}」？', danger: true, okText: '删除'/.test(TOOLS) &&
    /if \(alive\(\)\)\s+toast\('删除命令失败：'/.test(TOOLS),
    '命令删除缺少确认框或失败提示');
});

t('R269-04 定时备份历史列表读取返回后按 disposed 守卫', () => {
  /* 锁的是：历史目录读取返回时页面已释放则丢弃，不写旧 DOM。 */
  assert.ok(/await invoke\(Channels\.CHANNELS\.FS\.LIST, dest\);\s+if \(seq !== histSeq\)\s+return;[^\n]*\n\s+if \(disposed\)\s+return;\s+histBox\.innerHTML = '';/.test(TOOLS),
    '定时备份历史读取返回缺少 disposed 守卫');
  /* 锁的是：历史目录读取失败时页面已释放也不再写错误块。 */
  assert.ok(/catch \(e\) \{\s+if \(seq !== histSeq\)\s+return;\s+if \(disposed\)\s+return;\s+histBox\.innerHTML = '';\s+histBox\.appendChild\(div\('field-err'/.test(TOOLS),
    '定时备份历史读取失败分支缺少 disposed 守卫');
});

done();
