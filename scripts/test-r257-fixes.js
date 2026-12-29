'use strict';
/* R257 夜间审查的修复回归：
 *   1. 三栏对比的读文件/保存文件在对话框、读写文本返回后按页面存活守卫，
 *      离页不写旧文本框、不弹跨页提示。
 *   2. 乱码修复的编码探测与无损转码检查在 await 返回后按页面存活守卫。
 *   3. 截图标注的启动截图/贴剪贴板图在 await 返回后按页面存活守卫。
 *   4. 剪贴板历史的置顶/复制/删除/清空在确认框与写盘返回后按页面存活守卫。
 * 源码统一用 readTree 读取，不增加 readSrc 计数。
 */
const assert = require('assert');
const { t, done, readTree } = require('./lib/harness');

const TOOLS = readTree('js/tools');
const MEDIA = readTree('js/tools/media');

t('R257-01 三栏对比读文件/保存文件离页后不写旧文本框、不弹跨页提示', () => {
  /* 锁的是：三栏对比渲染没有页面存活判断，异步读/写返回后仍操作旧页面。 */
  assert.ok(/const alive = \(\) => page\.isConnected !== false;\s+const mk = \(ph\)/.test(TOOLS),
    '三栏对比缺少页面存活判断');
  /* 锁的是：打开文件对话框/读文本返回后仍写已离页的 textarea 或弹读取失败。 */
  assert.ok(/if \(!p \|\| !p\[0\] \|\| !alive\(\)\)\s+return;[\s\S]{0,160}?if \(!alive\(\)\)\s+return;\s+ta\.value = r\.content;/.test(TOOLS) &&
    /catch \(e\) \{\s+if \(alive\(\)\)\s+toast\('读取失败：\{e\}', 'error'\);\s+\}/.test(TOOLS),
    '三栏对比读文件缺少离页守卫');
  /* 锁的是：保存框/写文本返回后仍弹已保存或保存失败 toast（含统一结果条）。 */
  assert.ok(/if \(!p \|\| !alive\(\)\)\s+return;[\s\S]{0,160}?if \(!alive\(\)\)\s+return;\s+toast\('已保存：\{p\}', 'success'\);\s+if \(window\.ResultActions\)\s+window\.ResultActions\.success\(page, \{ outputs: \[p\] \}\)/.test(TOOLS) &&
    /if \(alive\(\)\) \{\s+toast\('保存失败：\{e\}', 'error'\);\s+if \(window\.ResultActions\)\s+window\.ResultActions\.failure\(page, \{ error: window\.api\.errText\(e\) \}\);\s+\}/.test(TOOLS),
    '三栏对比保存文件缺少离页守卫');
});

t('R257-02 乱码修复编码探测/无损转码检查离页后不写旧界面', () => {
  /* 锁的是：乱码修复渲染没有页面存活判断，慢分析返回后写已离页的结果区。 */
  assert.ok(/const alive = \(\) => page\.isConnected !== false;\s+const state = \{ result: null, file: null \};/.test(TOOLS),
    '乱码修复缺少页面存活判断');
  /* 锁的是：DETECT_ENCODING 返回/失败后仍写旧 resultBox 或渲染旧结果。 */
  assert.ok(/TEXT\.DETECT_ENCODING, text, \{\}\);\s+if \(!alive\(\)\)\s+return;\s+state\.result = r;/.test(TOOLS) &&
    /resultBox\.appendChild\(div\('card', div\('card-title', '分析失败'\)/.test(TOOLS.replace(/\s+/g, ' ')),
    '乱码修复探测返回缺少离页守卫');
  /* 锁的是：CAN_REENCODE 返回/失败后仍弹跨页 toast。 */
  assert.ok(/CAN_REENCODE, best\.text, encSel\.value\);\s+if \(alive\(\)\)\s+toast\(info\.note/.test(TOOLS),
    '乱码修复转码检查缺少离页守卫');
  /* 锁的是：分析失败分支未按存活判断提前返回。 */
  assert.ok(TOOLS.includes("if (!alive()) return;\n          resultBox.innerHTML = '';") ||
    /catch \(e\) \{\s+if \(!alive\(\)\)\s*return;\s+resultBox\.innerHTML = '';/.test(TOOLS),
    '乱码修复失败分支缺少离页守卫');
});

t('R257-03 截图标注启动/贴图在 await 返回后不再写旧状态或弹跨页提示', () => {
  /* 锁的是：截图标注渲染没有页面存活判断。 */
  assert.ok(/const alive = \(\) => page\.isConnected !== false;\s+const status = h\('div', \{ class: 'field-hint' \}, ''\);/.test(MEDIA),
    '截图标注缺少页面存活判断');
  /* 锁的是：SNIP.START 返回后仍写已离页的状态行或弹错误 toast。 */
  const mediaFlat = MEDIA.replace(/\s+/g, ' ');
  assert.ok(/SNIP\.START, 'annotate'\);\s+if \(!alive\(\)\)\s+return;/.test(MEDIA) &&
    mediaFlat.includes("catch (e) { if (!alive()) return; status.textContent = '✗ ' + window.api.errText(e); toast(window.api.errText(e), 'error'); }"),
    '截图标注启动返回缺少离页守卫');
  /* 锁的是：贴剪贴板图返回/失败后仍弹跨页 toast。 */
  assert.ok(/try \{\s+await invoke\(Channels\.CHANNELS\.SNIP\.PIN_CLIPBOARD\);\s+if \(alive\(\)\)\s+toast\('已贴图', 'success'\);\s+\}/.test(MEDIA) &&
    mediaFlat.includes("catch (e) { if (alive()) toast(window.api.errText(e), 'error'); }"),
    '截图标注贴图缺少离页守卫');
});

t('R257-04 剪贴板历史操作在异步返回后保留离页守卫', () => {
  /* 锁的是：剪贴板历史渲染没有页面存活判断，置顶/删除/复制晚到后操作旧列表。 */
  assert.ok(/const alive = \(\) => page\.isConnected !== false;\s+const list = div\(''\);/.test(TOOLS),
    '剪贴板历史缺少页面存活判断');
  /* 锁的是：置顶失败/成功返回后仍弹跨页 toast 或重绘旧列表。 */
  assert.ok(/if \(!alive\(\)\)\s+return;\s+toast\('保存失败：' \+ window\.api\.errText\(e\), 'error'\);/.test(TOOLS) &&
    /if \(alive\(\)\)\s+render\(\);\s+\}\);/.test(TOOLS),
    '剪贴板历史置顶缺少离页守卫');
  /* 锁的是：删除/清空/复制返回后仍弹跨页提示或重绘旧列表。 */
  assert.ok(/await dropImages\(\[item\]\);\s+if \(alive\(\)\)\s+render\(\);/.test(TOOLS) &&
    /if \(!du\) \{\s+if \(alive\(\)\)\s+toast\('图片文件已不存在，无法复制', 'warn'\);\s+return;\s+\}/.test(TOOLS) &&
    /catch \(e\) \{\s+if \(alive\(\)\)\s+toast\('清空失败：' \+ window\.api\.errText\(e\), 'error'\);\s+return;\s+\}/.test(TOOLS) &&
    /await dropImages\(old\);\s+if \(alive\(\)\)\s+render\(\);/.test(TOOLS),
    '剪贴板历史删除/复制/清空缺少离页守卫');
  /* 锁的是：清空确认框返回时页面已离开仍继续写空历史。 */
  assert.ok(/if \(!alive\(\)\)\s+return;\s+const old = history\.slice\(\);/.test(TOOLS),
    '剪贴板历史清空确认后缺少离页守卫');
});

done();