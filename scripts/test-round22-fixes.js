'use strict';
/* R22：本轮新增回归的源码契约。行为测试优先，这里锁的是「旧数据/坏数据
 * 不能把整页渲染打断」这类在纯 Node 下没有 DOM 可跑的边界。 */

const { t, done, assert, srcText, readTree } = require('./lib/harness');

t('S1 快捷启动：null/缺 target 的旧项不能中断整页', () => {
  const s = srcText('js/tools/launch.js');
  /* 锁的是：quicklaunch 里若有 null 项或旧版没有 target 字段的项，
   * `it.target.length` 会在渲染第一张卡时抛，后面所有快捷项都不显示。
   * 必须先把非对象项过滤掉，再把 target 兜成空串——R23 把跳过改成
   * 先 filter 再判空状态，语义不变。 */
  /* 锁的是：S1 快捷启动：null/缺 target 的旧项不能中断整页 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/\.filter\(\(it\) => it && typeof it === 'object'\)/.test(s),
    '没有过滤 null/非对象快捷项');
  /* 锁的是：S1 快捷启动：null/缺 target 的旧项不能中断整页 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/String\(it\.target == null \? '' : it\.target\)/.test(s),
    'target 没有兜底成字符串');
});

t('S2 快捷启动卡片：长 URL/长名称不能横向溢出卡片', () => {
  const css = srcText('css/app.css');
  /* 锁的是：快捷启动卡片在 160px 窄格里显示 40 字符的 URL，URL 没有空格，
   * 默认不会换行，会顶出卡片、压到相邻卡片。name/target 都必须能任意断行。 */
  const name = /\.tool-card \.tc-name\s*\{[^}]*overflow-wrap:\s*anywhere/s.test(css);
  const desc = /\.tool-card \.tc-desc\s*\{[^}]*overflow-wrap:\s*anywhere/s.test(css);
  assert.ok(name, '.tc-name 缺少 overflow-wrap:anywhere');
  assert.ok(desc, '.tc-desc 缺少 overflow-wrap:anywhere');
});

t('S3 翻译结果：HTML 实体必须一次完整解码', () => {
  const s = srcText('js/tools/office-text.js');
  /* 锁的是：MyMemory 返回 &lt;/&gt;/&#x27; 时不能原样显示，
   * 也不能先解 &amp; 再解 &lt; 造成二次解码。 */
  assert.ok(/function decodeEntities\(/.test(s), '缺少 decodeEntities');
  assert.ok(/decodeEntities\(j\.responseData\.translatedText\)/.test(s), '翻译结果没有走完整解码');
  /* 锁的是：S3 翻译结果：HTML 实体必须一次完整解码 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(!/replace\(\/&#39;\/g/.test(s), '仍在使用只解三种实体的旧写法');
});

t('S4 文件列表：链接必须标出来，批量改名不能改链接本身', () => {
  /* FS.LIST 的条目拼装已抽到 lib/dir-entries.js（R242 并发 stat 改造），
   * 改用行为断言：Dirent 说是链接，返回行必须带 isLink。 */
  const { buildDirEntries } = require('../lib/dir-entries');
  const rows = buildDirEntries(
    [{ name: 'x', isDirectory: () => false, isSymbolicLink: () => true }],
    ['C:\\x'],
    new Map([['C:\\x', { size: 1, mtimeMs: 2 }]])
  );
  assert.strictEqual(rows[0].isLink, true, 'FS.LIST 没有暴露 isLink');
  const ft = srcText('js/tools/file-tools.js');
  /* 锁的是：S4 文件列表：链接必须标出来，批量改名不能改链接本身 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/!x\.isDir\s*&&\s*!x\.isLink/.test(ft), '批量重命名目录加载没有排除链接');
  /* 锁的是：批量改后缀若改了链接入口会改到链接目标本身。R30x 把目录遍历与计划生成抽到 lib/file-tools-util.js：collectFiles 跳链接，buildRenamePlan 算路径。 */
  assert.ok(/if \(item\.isLink\)\s*continue;/.test(readTree('lib')), '批量改后缀没有跳过链接');
  const ui = srcText('js/ui.js');
  assert.ok(/!it\.path \|\| it\.isLink/.test(ui), '拖拽展开没有跳过链接');
});

t('S5 文档预览：Office 转换临时目录本轮用完就删', () => {
  const s = srcText('js/tools/office.js');
  /* 锁的是：预览 Office 文档必须先把 PDF 落到 preview-tmp。以前固定目录
   * 会随着预览次数一直堆；现在每次预览独立子目录，finally 里整目录删除。
   *
   * 【2026-12-10】删除改走 FS.OWN_DELETE（不走高危门禁）——
   * 原来走 FS.DELETE，默认配置（高危开关关闭）下每次都静默失败，
   * preview-tmp 会一直堆到下次启动清扫。 */
  /* 锁的是：S5 文档预览：Office 转换临时目录本轮用完就删 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/previewTmpDir\s*=\s*tmpRoot/.test(s), '没有为每次预览建独立临时目录');
  /* 锁的是：S5 文档预览：Office 转换临时目录本轮用完就删 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/finally\s*\{[\s\S]{0,600}FS\.OWN_DELETE,\s*previewTmpDir/.test(s), '没有清理预览临时目录');
});

t('S6 时间戳转换：非法输入不能保留可复制的旧结果', () => {
  const s = srcText('js/tools/convert.js');
  /* 锁的是：S6 时间戳转换：非法输入不能保留可复制的旧结果 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/outGrid\.innerHTML\s*=\s*'';[\s\S]{0,240}dateOut\.value\s*=\s*'';/.test(s),
    'fireTs 在报错前没有清空结果框');
});

t('S7 JSON 压缩：解析失败不能保留上一次的压缩结果', () => {
  const s = srcText('js/tools/json-regex.js');
  /* 锁的是：S7 JSON 压缩：解析失败不能保留上一次的压缩结果 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/btn\('压缩[^']*'[\s\S]{0,1400}catch \(e\) \{\s*out\.value = '';/.test(s),
    '压缩失败时没有清空结果框');
});

t('S8 批量重命名：灾难性回溯正则不能在渲染线程跑', () => {
  const s = srcText('js/tools/file-tools.js');
  /* 锁的是：S8 批量重命名：灾难性回溯正则不能在渲染线程跑 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/RW\.audit\(findIn\.value\)\.length\)\s*return (?:null|path);/.test(s),
    'newName 没有用 RegexWorker.audit 拦住危险正则');
  /* 锁的是：S8 批量重命名：灾难性回溯正则不能在渲染线程跑 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/灾难性回溯/.test(s), '执行入口没有给用户明确提示');
  /* 锁的是：S8 批量重命名：灾难性回溯正则不能在渲染线程跑 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(/RW\.replaceMany\(findIn\.value, 'g', items/.test(s), '正则替换没有交给 Worker 批量执行');
});

done();
