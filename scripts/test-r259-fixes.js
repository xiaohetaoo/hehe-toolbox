'use strict';
/* R259 夜间审查的修复回归：
 *   1. 截图 OCR 本轮结束后递增序号，超时/失败后迟到的 logger 回调不再把错误状态覆盖成进度。
 *   2. 截图 OCR 与批量 OCR 在按需加载引擎期间离页或换图后，晚到返回不再继续起 worker/开跑批次。
 *   3. 输入中转站「收集剪贴板」在面板关闭/重开后不再写旧列表或弹跨页提示。
 * 源码统一用 readTree 读取，不增加 readSrc 计数。
 */
const assert = require('assert');
const { t, done, readTree } = require('./lib/harness');

const JS_ROOT = readTree('js');
const MEDIA = readTree('js/tools/media');

t('R259-01 截图 OCR 结束后作废本轮回调', () => {
  /* 锁的是：超时/失败后 ocrRunSeq 未递增，terminateWorker 异步期间迟到 logger 仍回写进度覆盖错误状态。 */
  assert.ok(/if \(myOcr === ocrRunSeq\) \{\s*ocrBusy = false;\s*ocrRunSeq\+\+;\s*\}/.test(MEDIA),
    '截图 OCR 结束时未递增 ocrRunSeq 作废迟到回调');
});

t('R259-02 OCR 引擎按需加载期间离页或换图后中止启动', () => {
  /* 锁的是：截图 OCR 在 await Vendor.ensure 期间离页，返回后仍继续起 worker 写旧页面。 */
  assert.ok(MEDIA.includes('async function ensureOcrEngine(startGen)')
    && /if \(pageGone \|\| startGen !== ocrRunSeq\)\s+return false;/.test(MEDIA)
    && MEDIA.includes('const startGen = ocrRunSeq;')
    && /if \(!\(await ensureOcrEngine\(startGen\)\)\)\s+return;/.test(MEDIA),
    '截图 OCR 引擎加载后缺少换图/离页守卫');
  /* 锁的是：批量 OCR 在 await Vendor.ensure 期间离页，返回后仍开始遍历识别并写旧页面。 */
  assert.ok(MEDIA.includes('async function ensureOcrEngine(startSeq)')
    && /if \(startSeq !== ocrSeq\)\s+return false;/.test(MEDIA)
    && MEDIA.includes('const startSeq = ocrSeq;')
    && /if \(!\(await ensureOcrEngine\(startSeq\)\)\)\s+return;/.test(MEDIA),
    '批量 OCR 引擎加载后缺少离页守卫');
});

t('R259-03 输入中转站收集剪贴板按面板代数守卫', () => {
  /* 锁的是：收集剪贴板等待读取期间关闭/重开面板，晚到结果仍写入旧列表或弹空剪贴板提示。 */
  assert.ok(/const myGen = hubGen;\s+try \{\s+const clip = await CA\.readClipboard\(\);\s+if \(myGen !== hubGen\)\s+return;/.test(JS_ROOT),
    '输入中转站收集剪贴板缺少面板代数守卫');
});

done();