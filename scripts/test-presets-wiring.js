'use strict';
/* 参数方案的接线检查。
 * 增删改与套用逻辑由 test-presets.js（23 条）覆盖；这里锁的是
 * 「工具页真的把 UI 接上了」——否则库写得再好用户也看不到入口。 */
const fs = require('fs');
const path = require('path');
const { srcText } = require('./lib/harness');
const assert = require('assert');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

/* 【index.html 不能用 readSrc 读】
 * readSrc 是给 JS 用的：它会剥掉 // 注释，而 HTML 里 <script> 内的内容
 * 在剥离算法眼里可能整段被当成注释吃掉了（实测 srcText('index.html')
 * 只剩 3.4KB，原始 8KB+）。HTML 没有 JS 注释，直接读原文才对。 */
const ROOT = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const vp = srcText('js/tools/media/video-press.js');

t('V1 lib/presets.js 已由 ToolLoader 按需加载且 video-press 已登记懒加载', () => {
  /* 锁的是：模块没接进按需加载 —— 工具页调 window.Presets 得到 undefined，
   * 点「存为方案」只弹一句"方案模块未就绪"。首屏核心包不再同步加载它。 */
  assert.ok(!html.includes('<script src="lib/presets.js">'), 'presets.js 不应留在首屏同步脚本里');
  const tl = require('./lib/tool-manifest-helper').loadToolLoader();
  assert.ok(tl.depsFor('js/tools/media/video-press.js').includes('lib/presets.js'),
    'ToolLoader 缺 video-press → lib/presets.js 依赖');
  assert.ok(require('./lib/tool-manifest-helper').hasFile('js/tools/media/video-press.js'), 'tool-manifest 需登记 video-press.js');
});

t('V2 工具页声明了字段白名单（防止把无关字段存进方案）', () => {
  /* 锁的是：什么都往方案里塞 —— 旧方案会带着已废弃字段一起套用。 */
  assert.ok(/PRESET_FIELDS\s*=/.test(vp), '没有字段白名单');
  assert.ok(/presetKey\s*=/.test(vp), '没有 store 键');
});

t('V3 存档走 store，不是内存（跨重启保留）', () => {
  /* 锁的是：只存在页面变量里 —— 切页或重启后方案全没了。 */
  assert.ok(/STORE\.GET[\s\S]{0,120}presetKey/.test(vp), '没有从 store 读');
  assert.ok(/STORE\.SET[\s\S]{0,160}presetKey/.test(vp), '没有向 store 写');
});

t('V4 套用时只写方案里有的字段（没存的别动）', () => {
  /* 锁的是：套用把没存的字段也重置 —— 用户改了的其它参数被悄悄冲掉。 */
  assert.ok(/valuesToApply/.test(vp), '没有用 valuesToApply');
  const w = vp.slice(vp.indexOf('function writeParams'), vp.indexOf('function writeParams') + 1400);
  /* 锁的是：套用时把「没存的字段」也写成 undefined —— 用户手调的其它参数
   * 被悄悄冲掉，而他只点了一次「套用」。只能源码断言：要验的是写入语句的
   * 形态（每字段一个 in 判断），真实触发要跑 Electron 点按钮并读回界面。 */
  assert.ok(/'preset' in values/.test(w), 'preset 没有条件写入');
  /* 锁的是：crf 这类可选数字字段被漏掉 in 判断 —— 套用没存 crf 的方案时
   * 会把用户手填的 CRF 值清空（或写成 undefined 导致编码参数非法）。
   * 只能源码断言：要验的是每个字段都各自带 in 判断这一形态。 */
  assert.ok(/'crf' in values/.test(w), 'crf 没有条件写入');
});

t('V5 读取时过滤坏项（旧数据/手改 store）', () => {
  /* 锁的是：直接把 store 里的东西当方案列表用 —— 混入 null 会让界面
   * 多出一行空白，点击时抛错。 */
  assert.ok(/sanitizeList/.test(vp), '没有 sanitizeList');
});

t('V6 三类错误都有明确提示（不静默失败）', () => {
  /* 锁的是：保存失败什么都不说 —— 用户以为存上了。 */
  assert.ok(/name-empty|方案名不能为空/.test(vp), '缺空名提示');
  assert.ok(/too-many|方案太多/.test(vp), '缺上限提示');
  assert.ok(/保存失败/.test(vp), '缺保存失败提示');
});

t('V7 界面上有三个入口（套用/保存/删除）', () => {
  /* 锁的是：只能存不能删 —— 存错一次就永远留着。 */
  assert.ok(/applyPresetBtn/.test(vp), '缺套用按钮');
  assert.ok(/savePresetBtn/.test(vp), '缺保存按钮');
  assert.ok(/delPresetBtn/.test(vp), '缺删除按钮');
});

t('V8 页面加载时读取已存方案', () => {
  /* 锁的是：loadPresets 没被调用 —— 存上的方案下次打开看不到。 */
  assert.ok(/loadPresets\(\)/.test(vp), '没有调用 loadPresets');
});

t('V9 写盘失败时方案列表要回滚（界面不能比磁盘多/少一条）', () => {
  /* 锁的是：先改内存列表、再 await STORE.SET —— 失败时只弹一句
   * "保存失败/删除失败"，下拉框却已经变成写盘后的样子。用户以为存上了，
   * 重启后消失；删除失败则表现为"删了又回来"。 */
  assert.ok(/const prevList = presetList/.test(vp), '保存/删除前没有留旧列表快照');
  /* 锁的是：失败分支没有把内存列表恢复成写盘前的快照。 */
  assert.ok(/presetList = prevList/.test(vp), '失败时没有把 presetList 回滚');
  const saveAt = vp.indexOf('const savePresetBtn');
  const delAt = vp.indexOf('const delPresetBtn');
  const saveBody = vp.slice(saveAt, delAt);
  const delBody = vp.slice(delAt, vp.indexOf('page.appendChild', delAt));
  /* 锁的是：保存失败后界面仍显示已保存的方案（磁盘上没有）。 */
  assert.ok(/catch \(e\) \{[\s\S]{0,160}presetList = prevList/.test(saveBody), '保存失败分支没有回滚');
  /* 锁的是：删除失败后方案从下拉框消失，重启又出现。 */
  assert.ok(/catch \(e\) \{[\s\S]{0,160}presetList = prevList/.test(delBody), '删除失败分支没有回滚');
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
