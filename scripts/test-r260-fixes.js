'use strict';
/* R260 夜间审查的修复回归：
 *   1. 输入中转站选择文件/读取剪贴板/粘贴图片与文件在面板关闭或重开后晚到，不再写旧输入或弹跨页提示。
 *   2. 批量 OCR 导出文本写盘晚到时页面已切走，不再弹跨页导出成功/失败提示。
 *   3. 首页节日横幅「今天不再显示」写盘晚到时页面已切走，不再弹跨页提示。
 * 源码统一用 readTree 读取，不增加 readSrc 计数。
 */
const assert = require('assert');
const { t, done, readTree } = require('./lib/harness');

const JS_ROOT = readTree('js');
const MEDIA = readTree('js/tools/media');

t('R260-01 输入中转站异步选择与粘贴按面板代数守卫', () => {
  /* 锁的是：选文件对话框等待期间面板关闭，晚到结果仍写旧输入或弹提示。 */
  assert.ok(/async function chooseFiles\(\) \{\s+const myGen = hubGen;[\s\S]{0,260}if \(myGen !== hubGen\)\s+return;/.test(JS_ROOT),
    '输入中转站选择文件缺少面板代数守卫');
  /* 锁的是：粘贴图片读文件/探测尺寸期间面板关闭，晚到结果仍写旧输入或弹提示。 */
  assert.ok(/async function takePastedImage\(file\) \{\s+const myGen = hubGen;[\s\S]{0,420}if \(myGen !== hubGen\)\s+return;/.test(JS_ROOT),
    '输入中转站粘贴图片缺少面板代数守卫');
  /* 锁的是：拖入文件 stat 等待期间面板关闭，晚到 stat 继续写旧输入。 */
  assert.ok(/async function takeFiles\(files\) \{\s+const myGen = hubGen;[\s\S]{0,900}const stats = await window\.api\.invoke\(window\.Channels\.CHANNELS\.FS\.STAT_MULTI, paths\);\s+if \(myGen !== hubGen\)\s+return;/.test(JS_ROOT),
    '输入中转站拖入文件 stat 后缺少面板代数守卫');
});

t('R260-02 输入中转站手动读取剪贴板默认按当前面板代数守卫', () => {
  /* 锁的是：面板按钮调用 readClipboard 不传 gen 时直接绕过代数守卫，关闭面板后仍写旧输入/弹提示。 */
  assert.ok(/const myGen = \(opts && opts\.gen !== undefined\) \? opts\.gen : hubGen;[\s\S]{0,260}if \(myGen !== hubGen\)\s+return;/.test(JS_ROOT),
    '输入中转站读取剪贴板缺少默认面板代数守卫');
});

t('R260-03 批量 OCR 导出提示按页面存活守卫', () => {
  /* 锁的是：导出写盘返回时页面已切走，仍弹全局成功 toast。 */
  assert.ok(/FS\.WRITE_TEXT, p, out\.value\);\s+if \(out\.isConnected\)\s+toast\((?:T\('已导出：'\)|'已导出：') \+ p, 'success'\);/.test(MEDIA),
    '批量 OCR 导出成功提示缺少页面存活守卫');
  /* 锁的是：导出写盘失败时页面已切走，仍弹全局失败 toast。 */
  assert.ok(/catch \(e\) \{\s+if \(out\.isConnected\)\s+toast\((?:T\('导出失败：'\)|'导出失败：') \+ window\.api\.errText\(e\), 'error'\);\s+\}/.test(MEDIA),
    '批量 OCR 导出失败提示缺少页面存活守卫');
});

t('R260-04 节日横幅静音提示按页面存活守卫', () => {
  /* 锁的是：横幅静音写盘返回时已离开首页，仍弹全局提示。 */
  assert.ok(/const alive = \(\) => !page \|\| page\.isConnected !== false;[\s\S]{0,320}if \(alive\(\)\)\s+toast\('festival\.mutedToday', 'success', 2400\);/.test(JS_ROOT),
    '节日横幅静音提示缺少页面存活守卫');
});

t('R260-05 剪贴板面板路径属性等待 STAT 期间关闭后不再凭空弹出', () => {
  /* 锁的是：showPathProps 等 fs:stat 期间面板被 Esc/遮罩关闭，迟到返回仍弹出属性面板或顶掉当前面板。 */
  assert.ok(/const myOwner = ownerModal === undefined \? modalEl : ownerModal;[\s\S]{0,320}if \(modalEl !== myOwner\)\s+return;/.test(JS_ROOT),
    '剪贴板路径属性缺少面板归属守卫');
});

done();