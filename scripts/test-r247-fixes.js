'use strict';
/* R247：0.12.4 六项增强模块的收尾修复回归。
 *
 * 这些问题都出在纯 UI 胶水层（js/input-hub.js、js/job-indicator.js、
 * lib/settings-extra.js、js/app.js），没有纯函数边界可 require；
 * 行为验证要起真实 Electron 窗口并模拟剪贴板/任务，成本高且 CI 不可靠。
 * 所以这里锁源码结构；纯逻辑模块的行为断言放在各自测试里
 * （config-bundle 见 CB15/CB16，startup-report 见 SR8/SR9，app-health 见 EH7，
 *  CSS 色档与样式类见 test-ui-consistency.js 的 UC8）。
 * 源码用 readTree 整目录读，避免增加维护性棘轮的 readSrc 计数。
 */
const assert = require('assert');
const { t, done, readTree } = require('./lib/harness');

const JS = readTree('js', { keepT: true });
const LIB = readTree('lib', { keepT: true });

t('R247-01 输入中转站的多候选按钮直接打开所点工具，不再弹选择面板', () => {
  /* 锁的是：多候选时每个按钮都调 showPicker，点哪个都只弹选择面板，
   * 按钮标题失去意义。 */
  assert.ok(/DO\.openWithTool\(id, paths, r\)/.test(JS), '按钮没有直接打开所选工具');
  assert.ok(!/DropOpen\.showPicker\(paths, r\)/.test(JS), '还在调用 showPicker，按钮行为仍与标题不符');
});

t('R247-02 粘贴没有本地路径的图片会转成 dataUrl 当图片输入', () => {
  /* 锁的是：截图/网页图片 getPathForFile 为空时直接报「拿不到本地路径」，
   * 粘贴图片永远用不了。 */
  assert.ok(/function readFileDataUrl\(/.test(JS), '缺少 FileReader 转 dataUrl');
  assert.ok(/takePastedImage\(blobImages\[0\]\)/.test(JS), '无本地路径的图片没有走图片输入分支');
  /* 锁的是：只读 dt.files，不从 items 兜底，部分网页图片会直接漏掉。 */
  assert.ok(/typeof it\.getAsFile === 'function'/.test(JS), '没有从 clipboardData.items 兜底取文件');
  /* 锁的是：图片超限与读取失败必须给出提示，不能静默。 */
  assert.ok(/hub\.imageTooLarge/.test(JS) && /hub\.imageReadFail/.test(JS), '缺少图片超限/读取失败提示');
});

t('R247-03 收取剪贴板图片能暂存为图片结果并渲染缩略图', () => {
  /* 锁的是：clip.isImage 时传 text:''，pushResult 返回 false、界面毫无反馈。 */
  assert.ok(/pushResult\(\{ label: T\('hub\.clipboardResult'\), dataUrl: clip\.dataUrl/.test(JS),
    '图片剪贴板没有进入结果暂存');
  /* 锁的是：图片结果没有缩略图样式类，列表里只剩一块空白。 */
  assert.ok(/input-hub-result-thumb/.test(JS), '图片结果没有缩略图样式类');
  /* 锁的是：贴图置顶直接读系统剪贴板，拖入/中转站里不在剪贴板的图片会贴错。 */
  assert.ok(/SNIP\.FINISH, \{ action: 'pin', dataUrl: du \}/.test(JS), '贴图没有优先用面板里的 dataUrl');
});

t('R247-04 任务中心换宿主或面板脱离文档时不会卡死开关', () => {
  /* 锁的是：切语言整壳重建后旧 panelEl 仍非空且脱离文档，
   * 第一次点图标只执行 closePanel、什么都不显示。 */
  assert.ok(/closePanel\(\);\s*\n\s*if \(wrapEl && wrapEl\.parentElement\)\s*\{?\s*wrapEl\.remove\(\);?/.test(JS),
    'mount 换宿主前没有关闭旧面板');
  /* 锁的是：render 没有丢弃已脱离文档的面板。 */
  assert.ok(/if \(panelEl && !panelEl\.isConnected\)\s*\{?\s*closePanel\(\);?/.test(JS),
    'render 没有丢弃已脱离文档的面板');
});

t('R247-05 任务面板轮询时原地更新，不整块重建列表', () => {
  /* 锁的是：每 2 秒 innerHTML='' 重建全部进行中行，悬停/焦点丢失，
   * 按下和抬起之间按钮被换掉导致取消点空。 */
  assert.ok(/function updateActiveRow\(/.test(JS), '缺少原地更新函数');
  /* 锁的是：列表没有按结构签名复用行，仍在整块重建。 */
  assert.ok(/activeList\.dataset\.sig !== aSig/.test(JS) && /doneList\.dataset\.sig !== dSig/.test(JS),
    '列表没有按结构签名复用行');
});

t('R247-06 取消的任务在完成历史里标为已取消', () => {
  /* 锁的是：主动取消后任务消失，rememberCompleted 一律记成「已完成」。 */
  assert.ok(/cancelledIds\.add\(it\.id\)/.test(JS), '取消成功后没有记录标记');
  /* 锁的是：没有按 cancelled 区分真取消与自然结束。 */
  assert.ok(/res\.ok === true && res\.cancelled === true/.test(JS), '没有按 cancelled 区分真取消与自然结束');
  /* 锁的是：历史行没有「已取消」文案。 */
  assert.ok(/T\('jobs\.cancelled'\)/.test(JS), '历史行没有「已取消」文案');
});

t('R247-07 清空数据会回收剪贴板图片并丢弃保活的历史页', () => {
  /* 锁的是：只清 clipHistory 数组，clip-img 目录里的 png 因为启动清扫的
   * 防误删保护（无引用时跳过整个目录）永久残留。 */
  assert.ok(/CLIP\.REMOVE_IMAGES, oldImgs/.test(LIB), '清空数据没有删除剪贴板图片文件');
  /* 锁的是：保活页的旧数组会在清空后写回 store。 */
  assert.ok(/dropKeptPage\('clipboard-history'\)/.test(LIB), '清空数据后没有失效保活页');
  /* 锁的是：app.js 没有提供/导出 dropKeptPage，设置页调用落空。 */
  assert.ok(/function dropKeptPage\(/.test(JS) && /dropKeptPage,/.test(JS), 'app.js 没有提供/导出 dropKeptPage');
});

t('R247-08 设置页数据区：阶段名本地化、导出文案与空包导入都收口', () => {
  /* 锁的是：启动报告直接显示 main-start / dom-content-loaded 等英文阶段名。 */
  assert.ok(/STAGE_KEYS\[r\.name\]/.test(LIB), '阶段名没有走词条映射');
  /* 锁的是：启动报告分母不能用最后一行（可能为 0）。 */
  assert.ok(/SR\.totalMs\((?:marks(?:\s*\|\|\s*\[\])?|list)\)/.test(LIB), '启动报告分母没有改用 totalMs');
  /* 锁的是：导出超限仍复用「拒绝导入」文案。 */
  assert.ok(/migrate\.errExportLarge/.test(LIB) && !/toast\(T\('migrate\.errLarge'\), 'warn'/.test(LIB),
    '导出超限仍复用「拒绝导入」文案');
  /* 锁的是：applyImport 没有拦住空配置包，会走「导入成功」流程。 */
  assert.ok(/if \(!keys\.length\)/.test(LIB), 'applyImport 没有拦住空配置包');
  /* 锁的是：空配置包预览没有禁用导入按钮。 */
  assert.ok(/importBtn\.disabled = true/.test(LIB), '空配置包预览没有禁用导入按钮');
});

t('R247-09 本轮新增的中英词条两边齐全', () => {
  /* 锁的是：动态取词（STAGE_KEYS 的值）不会被 i18n 覆盖率扫描发现，
   * 漏了英文就会回退中文。这里按出现次数（中英各一次）核。 */
  const keys = [
    'migrate.errExportLarge', 'jobs.cancelled', 'hub.imageTooLarge', 'hub.imageReadFail',
    'startup.mark.mainStart', 'startup.mark.electronLoaded', 'startup.mark.depsLoaded',
    'startup.mark.createWindowStart', 'startup.mark.windowCreated', 'startup.mark.rendererLoaded',
    'startup.mark.readyToShow', 'startup.mark.appReady', 'startup.mark.storeLoaded',
    'startup.mark.domInteractive', 'startup.mark.domContentLoaded', 'startup.mark.pageLoad',
  ];
  for (const k of keys) {
    const re = new RegExp("'" + k.replace(/\./g, '\\.') + "'\\s*:", 'g');
    const n = (JS.match(re) || []).length;
    assert.strictEqual(n, 2, k + ' 在中英词条里出现 ' + n + ' 次（应为 2）');
  }
});

done();