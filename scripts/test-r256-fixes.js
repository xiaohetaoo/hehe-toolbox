'use strict';
/* R256 夜间审查的修复回归：
 *   1. 全局搜索 doSearch 会作废在飞的快速扫描代次，页面离页/回页作废在飞 ES/QUERY 搜索结果。
 *   2. 链接体检的扫描/清理/浏览对话框返回后按页面存活守卫，离页不写旧 DOM、不弹跨页提示。
 *   3. 定时备份页删除/新增计划在确认框与 IPC 返回后按 disposed 守卫。
 *   4. PDF 页面另存、PDF 水印/瘦身/提取文字在写盘返回后补离页守卫。
 * 源码统一用 readTree 读取，不增加 readSrc 计数。
 */
const assert = require('assert');
const { t, done, readTree } = require('./lib/harness');

const TOOLS = readTree('js/tools');

t('R256-01 全局搜索离页/新搜索会作废在飞快速扫描与搜索结果', () => {
  /* 锁的是：doSearch 只递增 seq 不递增 quickRunSeq，快速扫描 invoke 返回后会挂成无订阅孤儿任务。 */
  assert.ok(/const mySeq = \+\+seq;\s+quickRunSeq\+\+;\s+stopQuick\(\);/.test(TOOLS),
    'doSearch 未作废在飞的快速扫描代次');
  /* 锁的是：页面生命周期 onLeave/onEnter 只清理 quickRunSeq，旧 ES/QUERY 搜索结果仍会写回保活页面。 */
  assert.ok(TOOLS.includes('onLeave() {\n            quickRunSeq++; seq++;') ||
    /onLeave\(\) \{\s+quickRunSeq\+\+;\s+seq\+\+;/.test(TOOLS),
    '全局搜索离页未作废在飞搜索代次');
  /* 锁的是：回页/兜底清理的序号推进不足，旧 ES/QUERY 搜索结果仍可能写回保活页面。 */
  assert.ok((TOOLS.match(/quickRunSeq\+\+;\s+seq\+\+;/g) || []).length >= 4,
    '全局搜索回页/兜底清理未作废在飞搜索代次');
});

t('R256-02 链接体检离页后不写旧结果/不弹跨页 toast', () => {
  /* 锁的是：扫描返回与失败分支仍无条件写 resultBox。 */
  assert.ok(/const r = await invoke\(Channels\.CHANNELS\.ACL_LINKS\.LINK_SCAN, root\);\s+if \(!alive\(\)\)\s*return;/.test(TOOLS),
    '链接体检扫描返回后缺少页面存活守卫');
  assert.ok(/catch \(e\) \{\s+if \(!alive\(\)\)\s*return;\s+resultBox\.innerHTML = '';/.test(TOOLS),
    '链接体检扫描失败分支缺少页面存活守卫');
  /* 锁的是：清理确认/删除返回后仍弹 toast 或重新扫描旧页面。 */
  assert.ok(TOOLS.includes('if (!ok || !alive()) return;') &&
    TOOLS.includes("const res = await invoke(Channels.CHANNELS.ACL_LINKS.LINK_REMOVE, deads.map((x) => x.path));\n              if (!alive()) return;") ||
    /LINK_REMOVE, deads\.map\(\(x\) => x\.path\)\);\s+if \(!alive\(\)\)\s*return;/.test(TOOLS),
    '链接体检清理返回后缺少页面存活守卫');
  /* 锁的是：浏览目录对话框返回/失败在离页后仍写输入框或弹 toast。 */
  assert.ok(/if \(r && r\[0\] && alive\(\)\) \{\s*dirInput\.value = r\[0\];\s*doScan\(\);\s*\}/.test(TOOLS) &&
    /catch \(e\) \{\s*if \(alive\(\)\)\s*toast\(window\.api\.errText\(e\), 'error'\);\s*\}/.test(TOOLS),
    '链接体检浏览目录缺少页面存活守卫');
});

t('R256-03 定时备份页增删计划在异步返回后遵守 disposed 守卫', () => {
  /* 锁的是：删除计划确认框/IPC 返回后在已离页的旧 DOM 上弹 toast 并刷新列表。 */
  assert.ok(/await invoke\(Channels\.CHANNELS\.SCHED\.REMOVE, s\.id\);\s+if \(disposed\)\s+return;\s+toast\(T\('已删除', 'Deleted'\), 'success'\);\s+loadSchedules\(\);/.test(TOOLS),
    '定时备份删除计划返回后缺少 disposed 守卫');
  /* 锁的是：删除计划的确认框与 IPC 失败在离页后仍弹全局提示。 */
  assert.ok(/catch \(e\) \{\s+if \(!disposed\)\s+toast\(window\.api\.errText\(e\), 'error'\);\s+\}/.test(TOOLS),
    '定时备份删除计划失败分支缺少 disposed 守卫');
  /* 锁的是：新增计划返回后仍写旧状态/弹 toast，失败也弹到别的页面。 */
  assert.ok(/await invoke\(Channels\.CHANNELS\.SCHED\.ADD, \{[\s\S]{0,180}\}\);\s+if \(disposed\)\s+return;\s+toast\(T\('定时备份已保存/.test(TOOLS),
    '定时备份新增计划返回后缺少 disposed 守卫');
  assert.ok(/catch \(e\) \{\s+if \(!disposed\) \{\s+schedStatus\.textContent = '';\s+toast\(window\.api\.errText\(e\), 'error'\);\s+\}\s+\}/.test(TOOLS),
    '定时备份新增计划失败分支缺少 disposed 守卫');
});

t('R256-04 PDF 另存/水印/瘦身/提取文字写盘返回后补离页守卫', () => {
  /* 锁的是：PDF 页面另存写盘期间离页仍写旧状态行并弹已保存 toast。 */
  assert.ok(/WRITE_FILE_B64, outPath, arrayB64\(bytes\)\);\s+if \(runToken !== pagesRunSeq\)\s+return;/.test(TOOLS),
    'PDF 另存写盘后缺少离页守卫');
  /* 锁的是：PDF 水印/瘦身写盘期间离页仍写旧状态并弹成功提示。 */
  assert.ok(/WRITE_FILE_B64, outPath, arrayB64\(bytes\)\);\s+if \(runToken !== wmRunSeq\)\s+return;\s+const before = r\.b64\.length/.test(TOOLS) &&
    /WRITE_FILE_B64, outPath, arrayB64\(bytes\)\);\s+if \(runToken !== slimRunSeq\)\s+return;\s+S\.set\(status, 'done', '完成：' \+ outPath\);/.test(TOOLS),
    'PDF 水印/瘦身写盘后缺少离页守卫');
  /* 锁的是：提取文字另存为在保存框/写文本返回后离页仍弹 toast。 */
  assert.ok(/if \(!p \|\| !alive\(\)\)\s+return;[\s\S]{0,160}if \(!alive\(\)\)\s+return;/.test(TOOLS) &&
    /if \(alive\(\)\) \{\s+toast\('保存失败：' \+ window\.api\.errText\(e\), 'error'\);\s+window\.ResultActions\?\.failure\(page, \{ error: window\.api\.errText\(e\) \}\);\s+\}/.test(TOOLS),
    'PDF 提取文字另存缺少页面存活守卫');
});

done();