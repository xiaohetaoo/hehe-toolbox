'use strict';
/* R270 夜间扩大审查的修复回归：
 *   1. 批量 OCR 读取图片返回后复查停止/批次，不在停止或离页后继续启动识别。
 *   2. 视频裁剪探测失败分支按 loadSeq 丢弃过期错误，不覆盖新选视频的信息区。
 *   3. 二维码读取旧图片失败只在仍是当前轮次且页面存活时提示。
 *   4. 本地笔记打开/保存失败、覆盖确认、取消与写盘提示按导航序号与页面存活守卫。
 *   5. 批量重命名崩溃恢复弹框与结果提示按页面存活守卫。
 *   6. 纪念日添加、打开检查复制失败、环境管理打开官网失败提示补存活守卫。
 * 源码统一用 readTree 读取，不增加 readSrc 计数。
 */
const assert = require('assert');
const { t, done, readTree } = require('./lib/harness');

const TOOLS = readTree('js/tools');
const MEDIA = readTree('js/tools/media');

t('R270-01 批量 OCR 读图返回后复查停止与批次', () => {
  const iRec = MEDIA.indexOf('ocrWorker.recognize(imgDataUrl(p, r.b64)');
  const iRead = MEDIA.lastIndexOf('FS.READ_FILE_B64, p)', iRec);
  const iGuard = MEDIA.indexOf('if (cancelFlag || myRun !== ocrSeq)', iRead);
  /* 锁的是：读图返回后、启动识别前必须复查停止标记与批次，避免停止/离页后仍跑当前图。 */
  assert.ok(iRead >= 0 && iGuard > iRead && iRec > iGuard,
    '批量 OCR 读图后缺少停止/批次守卫或值守卫位于识别之后');
  /* 锁的是：源码里的守卫必须跟在 READ_FILE_B64 调用同一轮循环内。 */
  assert.ok(/const r = await invoke\(Channels\.CHANNELS\.FS\.READ_FILE_B64, p\);\s+if \(cancelFlag \|\| myRun !== ocrSeq\)\s+return 'break';/.test(MEDIA),
    '批量 OCR 读图后的停止守卫形态不对');
});

t('R270-02 视频裁剪探测失败按序号丢弃旧结果', () => {
  const iLoad = MEDIA.indexOf('async function loadVideo(p)');
  const block = MEDIA.slice(iLoad, iLoad + 2600);
  /* 锁的是：探测失败进入 catch 后先比对 loadSeq，旧文件迟到的失败不能覆盖新文件的信息区。 */
  assert.ok(/catch \(e\) \{\s+if \(my !== loadSeq\)\s*return;\s+videoInfo\.textContent = '读取失败：' \+ window\.api\.errText\(e\);\s+video\.style\.display = 'none';\s+\}/.test(block),
    '视频裁剪探测失败分支缺少 loadSeq 守卫');
});

t('R270-03 二维码旧图读取失败不再跨轮次提示', () => {
  /* 锁的是：读图调用包在 try/catch 中，失败只在仍是当前轮次且页面存活时提示。 */
  assert.ok(/let r;\s+try \{\s+r = await invoke\(Channels\.CHANNELS\.FS\.READ_FILE_B64, path\);\s*\}\s*catch \(e\) \{\s*if \(my === loadSeq && page\.isConnected !== false\)\s+toast\(window\.api\.errText\(e\), 'error'\);\s*return;\s*\}\s*if \(my !== loadSeq\)\s*return;/.test(TOOLS),
    '二维码读图失败缺少轮次/存活守卫');
});

t('R270-04 本地笔记打开与保存异步提示补轮次/存活守卫', () => {
  /* 锁的是：openNote 读盘失败只在仍是当前导航轮次且页面仍在时提示。 */
  assert.ok(/\}\s+catch \(e\) \{\s+if \(my === navSeq && page\.isConnected !== false\)\s+toast\(window\.api\.errText\(e\), 'error'\);\s+\}/.test(TOOLS),
    '笔记打开失败提示缺少轮次/存活守卫');
  /* 锁的是：查重失败提示与自动保存状态写回只在页面仍存活时更新。 */
  assert.ok(TOOLS.includes('function noteUiAlive() { return page.isConnected !== false; }')
    && /if \(!quiet && noteUiAlive\(\)\)\s+toast\(toastMsg, 'error', 5000\);/.test(TOOLS)
    && TOOLS.includes("'无法确认同名笔记是否存在，已取消保存：' + window.api.errText(e)"),
    '笔记查重失败提示缺少离页守卫');
  /* 锁的是：覆盖确认框前后都检查页面存活，离页后不再弹覆盖确认或继续写盘。 */
  assert.ok(/async function confirmNoteOverwrite\(name\) \{\s+if \(page\.isConnected === false\)\s+return false;\s+const ok = await window\.ui\.confirmBox\(\{[\s\S]{0,420}?\}\);\s+if \(page\.isConnected === false\)\s+return false;\s+if \(!ok\) \{\s+if \(noteUiAlive\(\)\)\s+toast\((?:T\()?'已取消保存（避免覆盖已有笔记）'\)?, 'warn'\);\s+return false;\s+\}\s+return true;/.test(TOOLS),
    '笔记覆盖确认流程缺少离页守卫');
  /* 锁的是：写盘失败提示只在页面仍存活时弹出。 */
  assert.ok(/if \(noteUiAlive\(\)\)\s+toast\((?:T\()?'保存失败：'\)? \+ window\.api\.errText\(e\), 'error'\);/.test(TOOLS),
    '笔记保存失败提示缺少离页守卫');
});

t('R270-05 批量重命名崩溃恢复走事务恢复通道并补离页守卫', () => {
  /* 锁的是：事务恢复调用后页面已离开则不再弹恢复提示。 */
  assert.ok(/const r = await invoke\(Channels\.CHANNELS\.FS\.TX_RENAME, null\);\s*if \(page\.isConnected === false\)\s+return;\s+if \(r && r\.restored\)\s+toast\(/.test(TOOLS),
    '崩溃恢复调用事务恢复后缺少离页守卫');
  /* 锁的是：恢复成功与失败提示都在页面存活时弹出。 */
  assert.ok(/if \(r && r\.restored\)\s+toast\(/.test(TOOLS) &&
    /if \(r && r\.failed && r\.failed\.length\)\s+toast\(/.test(TOOLS),
    '崩溃恢复结果提示文本或分支缺失');
});

t('R270-06 其余异步提示补离页守卫', () => {
  /* 锁的是：纪念日添加的重复/上限/成功提示都在页面存活时弹出。 */
  assert.ok(/if \(alive\(\)\)\s+toast\('这一条已经在列表里了', 'warn'\);/.test(TOOLS) &&
    /if \(alive\(\)\)\s+toast\('最多只能保存 40 条纪念日', 'warn'\);/.test(TOOLS) &&
    /if \(alive\(\)\)\s+toast\('已添加：\{name\}', 'success', 2200\);/.test(TOOLS),
    '纪念日添加提示缺少离页守卫');
  /* 锁的是：打开检查复制失败提示与软件库官网打开失败提示均按页面存活守卫。 */
  assert.ok(/if \(page\.isConnected !== false && window\.ui && window\.ui\.toast\) \{\s+toast\('复制失败：/.test(TOOLS) &&
    /invoke\(Channels\.CHANNELS\.SHELL\.OPEN_URL, url\)\.catch\(\(e\) => \{\s+if \(pageAlive\)\s+toast\(window\.api\.errText\(e\), 'error'\);\s+\}\);/.test(TOOLS),
    '打开检查/环境管理失败提示缺少离页守卫');
});

done();