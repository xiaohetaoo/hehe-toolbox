'use strict';
/* R264 夜间审查的修复回归：
 *   1. PDF 转图片在首次加载 pdf.js 引擎前就占住防重入锁并记录起始序号，加载期间离页返回后不再继续建目录/渲染/写盘。
 *   2. PDF 转图片在读文件解析后、写每页前再判轮次，离页不建空目录、不写无人认领的页图。
 *   3. PDF 工具集「提取文字」加载引擎前记录起始序号，加载期间离页返回后放弃读盘，过期错误不跨页 toast。
 *   4. 文档预览 renderPdf 引擎加载失败与返回后按预览序号守卫，离页后不弹跨页错误、不继续读文件。
 * 源码统一用 readTree 读取，不增加 readSrc 计数。
 */
const assert = require('assert');
const { t, done, readTree } = require('./lib/harness');

const TOOLS = readTree('js/tools');

t('R264-01 PDF 转图片加载引擎前占锁并校验起始序号', () => {
  /* 锁的是：ensurePdfJs 之前先记 startSeq 并置 rendering/禁用按钮，加载返回后过期分支复位并离开，不再拿新序号继续渲染。 */
  assert.ok(/const startSeq = pdfImgRunSeq;\s+rendering = true;\s+renderBtn\.disabled = true;\s+const ready = await ensurePdfJsForRender\(startSeq, \(\) => pdfImgRunSeq, \(\) => \{\s*rendering = false;\s*renderBtn\.disabled = false;\s*\}\);\s+if \(!ready\)\s+return;/.test(TOOLS)
    && /async function ensurePdfJsForRender\(startSeq, getSeq, reset\) \{[\s\S]{0,500}if \(startSeq !== getSeq\(\)\) \{\s*reset\(\);\s*return false;\s*\}/.test(TOOLS),
    'PDF 转图片 ensurePdfJs 阶段未占锁或未按起始序号作废');
});

t('R264-02 PDF 转图片读盘/写页前补轮次校验', () => {
  /* 锁的是：getDocument 返回后、MKDIR 前判轮次，离页不建空输出目录；同时锁住
   * PDF 解析必须显式 isEvalSupported:false（恶意 PDF 禁 eval）。 */
  assert.ok(/pdf = await (?:window\.pdfjsLib|pdfjs)\.getDocument\(\{ data: bytes, isEvalSupported: false \}\)\.promise;\s+if \(runToken !== pdfImgRunSeq\)\s+return;[\s\S]{0,260}FS\.MKDIR/.test(TOOLS),
    'PDF 转图片解析完成到建目录之间缺少轮次校验或未关闭 eval');
  /* 锁的是：UNIQUE_PATH 返回后、WRITE_FILE_B64 前判轮次，离页不写页图。 */
  assert.ok(/FS\.UNIQUE_PATH, `\$\{outDir\}\/page-[\s\S]{0,160}if \(runToken !== getSeq\(\)\) \{\s*S\.set\(status, 'left', '[^']+'\);\s*return false;\s*\}\s+await invoke\(Channels\.CHANNELS\.FS\.WRITE_FILE_B64/.test(TOOLS),
    'PDF 转图片取唯一路径到写盘之间缺少轮次校验');
});

t('R264-03 PDF 提取文字加载引擎前记录起始序号并守卫', () => {
  /* 锁的是：ensurePdfJs 前记 startSeq，失败提示与返回后均按 startSeq 守卫，过期不读盘、不跨页提示。 */
  assert.ok(/const startSeq = txtRunSeq;\s+try \{\s+await ensurePdfJs\(\);\s*\}\s*catch \(e\) \{\s*if \(startSeq === txtRunSeq\)\s+toast\(window\.api\.errText\(e\), 'error'\);\s*return;\s*\}\s+if \(startSeq !== txtRunSeq\)\s+return;/.test(TOOLS),
    'PDF 提取文字 ensurePdfJs 阶段缺少起始序号守卫');
  /* 锁的是：起始序号校验通过后才递增 txtRunSeq 领取本轮序号并禁用按钮。 */
  assert.ok(/const pdfjs = window\.pdfjsLib;\s+if \(!pdfjs\) \{\s*if \(startSeq === txtRunSeq\)\s+toast\('pdf\.js 未加载', 'error'\);\s*return;\s*\}\s+S\.set\(status, 'running', '[^']+'\);\s+runBtn\.disabled = true;\s+const runToken = \+\+txtRunSeq;/.test(TOOLS),
    'PDF 提取文字未在领取新轮次前完成引擎加载校验');
});

t('R264-04 文档预览 renderPdf 引擎阶段按预览序号守卫', () => {
  /* 锁的是：renderPdf 的 ensurePdfJs 失败 toast 仅在当前预览轮次弹出，返回后过期直接退出。 */
  assert.ok(/async function preparePdfPreviewSource\(p, seqToken, getSeq\) \{[\s\S]{0,450}if \(!isPreviewStale\(getSeq\(\), seqToken\)\)\s+toast\(window\.api\.errText\(e\), 'error'\);[\s\S]{0,220}if \(isPreviewStale\(getSeq\(\), seqToken\)\)\s+return null;/.test(TOOLS)
    && /async function renderPdf\(p, seqToken\) \{\s+const src = await preparePdfPreviewSource\(p, seqToken, \(\) => previewSeq\);/.test(TOOLS),
    '文档预览 renderPdf 引擎加载阶段缺少预览序号守卫');
});

done();