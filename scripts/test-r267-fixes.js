'use strict';
/* R267 夜间审查的修复回归：
 *   1. 二维码识别解码在引擎加载等待前后按轮次与离页守卫，换图/离页后旧图不写结果不弹跨页提示；两处加载失败监听忽略旧图，剪贴板失败提示只属于当前轮次且页面仍在。
 *   2. Hosts 编辑保存/备份/还原防重入并在每个 await 返回后按页面存活守卫，离页后不弹跨页提示、不把选择框/确认框/还原操作带到别的页面。
 *   3. PDF 工具集合并/提取/旋转与图片转 PDF 在保存框前后都检查页面存活，离页不弹保存框也不写盘。
 *   4. 软件库检测失败、反馈另存为与磁盘/空目录选择目录的迟到回调加离页提示守卫；节日保存失败与删除提示同样不跨页。
 * 源码统一用 readTree 读取，不增加 readSrc 计数。
 */
const assert = require('assert');
const { t, done, readTree } = require('./lib/harness');

const TOOLS = readTree('js/tools', { keepT: true });

t('R267-01 二维码解码按轮次与离页守卫，旧图不写结果不弹跨页提示', () => {
  /* 锁的是：decodeImage 入口绑定本轮序号与页面存活，旧图/隐藏页不再写识别结果。 */
  assert.ok(/async function decodeImage\(img, my\) \{\s+const alive = \(\) => my === loadSeq && page\.isConnected !== false;\s+if \(!alive\(\)\)\s*return;/.test(TOOLS),
    '二维码解码未绑定本轮序号与页面存活');
  /* 锁的是：两处 load 事件都把本轮 my 传给 decodeImage。 */
  assert.ok((TOOLS.match(/decodeImage\(img, my\)/g) || []).length >= 2, '二维码加载回调没有传入本轮序号');
  /* 锁的是：jsQR 引擎加载失败与返回后都按 alive 守卫，换图/离页后不再写结果或弹提示。 */
  assert.ok(/catch \(e\) \{\s+if \(!alive\(\)\)\s*return(?: false)?;\s+result\.value = '';\s+toast\(T\('二维码识别引擎加载失败：'/.test(TOOLS),
    '二维码引擎加载失败分支缺少存活守卫');
  assert.ok(/if \(!alive\(\)\)\s*return;\s+const code = window\.jsQR \? window\.jsQR/.test(TOOLS),
    '二维码引擎加载返回后缺少存活守卫');
  /* 锁的是：两处图片加载失败监听先比对轮次，只清当前轮预览，提示再看页面存活。 */
  assert.ok((TOOLS.match(/img\.addEventListener\('error', \(\) => \{\s+if \(my !== loadSeq\)\s+return; preview\.innerHTML = ''; result\.value = ''; if \(page\.isConnected !== false\)\s+toast\(/g) || []).length >= 2,
    '二维码加载失败监听仍可能被旧图清空新预览或跨页提示');
  /* 锁的是：剪贴板读图失败只在界面仍在且仍是本轮时提示。 */
  assert.ok(/\}\s*catch \(e\) \{\s*if \(my === loadSeq && page\.isConnected !== false\)\s+toast\(window\.api\.errText\(e\), 'error'\);\s*\}/.test(TOOLS),
    '二维码剪贴板失败分支缺少轮次/离页守卫');
});

t('R267-02 Hosts 编辑保存/备份/还原防重入并离页守卫', () => {
  /* 锁的是：Hosts 页先定义页面存活判断，供读取与写入收尾使用。 */
  assert.ok(/const alive = \(\) => page\.isConnected !== false;\s+const ta = h\('textarea'/.test(TOOLS),
    'Hosts 编辑页缺少 alive 辅助');
  /* 锁的是：读取返回与失败只在页面仍在时写控件/提示。 */
  assert.ok(/const r = await invoke\(Channels\.CHANNELS\.HOSTS\.READ\);\s+if \(my !== loadSeq \|\| !alive\(\)\)\s+return;\s+ta\.value = r\.content;/.test(TOOLS),
    'Hosts 读取返回后未检查页面存活/轮次');
  /* 锁的是：保存按钮连点防重入并禁用按钮，写盘返回后才写状态，离页不弹提示。 */
  assert.ok(/if \(saving\)\s+return;\s+saving = true;\s+saveBtn\.disabled = true;\s+try \{\s+await invoke\(Channels\.CHANNELS\.HOSTS\.WRITE, ta\.value\);\s+if \(!alive\(\)\)\s+return;/.test(TOOLS),
    'Hosts 保存未防重入或写盘后缺少存活守卫');
  /* 锁的是：保存/备份/还原无论哪个出口都经 finally 复位忙标志与按钮。 */
  assert.ok(/finally \{\s+saving = false;\s+saveBtn\.disabled = false;\s+\}/.test(TOOLS) &&
    /finally \{\s+backing = false;\s+bakBtn\.disabled = false;\s+\}/.test(TOOLS) &&
    /finally \{\s+restoring = false;\s+restoreBtn\.disabled = false;\s+\}/.test(TOOLS),
    'Hosts 操作收尾没有复位防重入锁');
  /* 锁的是：还原在备份列表、文件选择框、确认框、RESTORE 返回后都按存活守卫。 */
  assert.ok(/const list = await invoke\(Channels\.CHANNELS\.HOSTS\.BACKUPS\);\s+if \(!alive\(\)\)\s+return;/.test(TOOLS) &&
    /if \(!alive\(\) \|\| !p \|\| !p\[0\]\)\s+return;/.test(TOOLS) &&
    /if \(!alive\(\)\)\s+return;\s+await invoke\(Channels\.CHANNELS\.HOSTS\.RESTORE, p\[0\]\);\s+if \(!alive\(\)\)\s+return;/.test(TOOLS),
    'Hosts 还原异步步骤缺少存活守卫');
});

t('R267-03 PDF 工具集保存框前后按页面存活收口', () => {
  /* 锁的是：合并/提取/旋转/图片转 PDF 在组装完成后先查存活再弹保存框。 */
  assert.ok((TOOLS.match(/if \(!alive\(\)\)\s+return;\s+const outPath = await invoke\(Channels\.CHANNELS\.DIALOG\.SAVE/g) || []).length >= 4,
    'PDF 保存框前缺少存活守卫');
  /* 锁的是：保存框返回后再次检查页面存活，离页不把文件写到用户没确认的位置。 */
  assert.ok((TOOLS.match(/if \(!outPath \|\| !alive\(\)\)\s+return;/g) || []).length >= 4,
    'PDF 保存框返回后缺少存活守卫');
});

t('R267-04 其余页面迟到提示与目录选择回调不跨页', () => {
  /* 锁的是：软件库检测失败提示只在页面仍在时弹。 */
  assert.ok(/if \(page\.isConnected !== false\)\s+toast\(T\('检测失败：'\)/.test(TOOLS),
    '软件库检测失败提示缺少离页守卫');
  /* 锁的是：反馈另存为在保存框返回/写盘完成后按页面存活决定继续与提示。 */
  assert.ok(/if \(!p \|\| page\.isConnected === false\)\s+return;\s+await invoke\(Channels\.CHANNELS\.FS\.WRITE_TEXT, p, preview\.textContent \|\| ''\);\s+if \(page\.isConnected !== false\)\s+toast\(T\('已保存：\{p\}'/.test(TOOLS),
    '反馈另存为缺少离页守卫');
  /* 锁的是：磁盘分析与空目录清理的选择目录框返回时页面已离开，不再改控件或启动扫描。 */
  assert.ok((TOOLS.match(/if \(d && d\[0\] && page\.isConnected !== false\)/g) || []).length >= 2,
    '选择目录回调缺少离页守卫');
  /* 锁的是：节日页保存失败与删除提示只在页面仍在时弹。 */
  assert.ok(/const alive = \(\) => page\.isConnected !== false;/.test(TOOLS) &&
    (TOOLS.match(/if \(alive\(\)\)\s+toast\(T\('保存失败：\{e\}'/g) || []).length >= 2 &&
    /if \(ok && alive\(\)\)\s+toast\(T\('已删除'\)/.test(TOOLS),
    '节日页异步提示缺少离页守卫');
});

done();