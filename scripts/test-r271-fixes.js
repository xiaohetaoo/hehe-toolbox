'use strict';
/* R271 夜间扩大审查的修复回归：
 *   1. 便签写盘串行链在上一轮失败后仍必须执行下一次操作，不能静默跳过。
 *   2. 图片混淆停止后立即解锁选择器/隐藏进度，且识别到停止后不再写入当前图。
 *   3. 端口占用查询并发与输入快照，旧结果不得向新结果里追加/覆盖。
 *   4. 端口连通测试并发按轮次只显示最后一次结果。
 *   5. 文件加密保存框取消/离页后不再写盘，并快照源路径与密码。
 *   6. 输入中转站 STAT_MULTI 失败返回后按代次丢弃已关闭面板的结果。
 * 源码统一用 readTree 读取，不增加 readSrc 计数。
 */
const assert = require('assert');
const { t, done, readTree } = require('./lib/harness');

const TOOLS = readTree('js/tools');
const MEDIA = readTree('js/tools/media');
const JS = readTree('js');
const LIBS = readTree('lib');

t('R271-01 便签写盘队列失败后继续执行下一笔', () => {
  /* 锁的是：队列自身吞掉上一轮失败，但本轮结果仍交给调用方判成败。 */
  assert.ok(/const run = writeChain\.then\(runTask, runTask\);\s+writeChain = run\.then\(\(\) => \{\s*\}, \(\) => \{\s*\}\);\s+return run;/.test(TOOLS),
    '便签写盘队列仍用 .then(fn, 空函数)，上一次失败会跳过之后的 mutate');
  /* 锁的是：旧的跳过式链式写法必须已删除。 */
  assert.ok(!/writeChain = writeChain\.then\(async \(\) => \{/.test(TOOLS),
    '便签写盘队列还残留旧写法');
  /* 锁的是：写盘失败仍要提示并继续向调用方抛出。 */
  assert.ok(/if \(alive\(\)\)\s+toast\('便签保存失败：' \+ msg, 'error', 5000\);/.test(TOOLS),
    '便签写盘失败提示缺失');
});

t('R271-02 图片混淆停止后可继续操作且不再写当前图', () => {
  /* 锁的是：停止按钮在作废本轮的同时必须立刻解锁选择器并隐藏进度条。 */
  assert.ok(/try \{\s+prog\.set\(0\);\s+prog\.hide\(\);\s+picker\.setLocked\(false\);\s*\}\s*catch \(e\) \{\s*\}/.test(MEDIA),
    '图片混淆停止按钮没有复位进度条/选择器');
  /* 锁的是：写盘前（UNIQUE_PATH 返回后）必须按本轮 token 复查，停止或离页后不写当前图。 */
  assert.ok(/async function processOne\(path, img, perm, inverse, outDir, token\)/.test(MEDIA) &&
    /const outPath = await invoke\(Channels\.CHANNELS\.FS\.UNIQUE_PATH[\s\S]{0,160}?if \(token !== scrambleRunSeq\)\s+return '';/.test(MEDIA),
    '图片混淆 processOne 写盘前缺少停止/离页复查');
  /* 锁的是：调用 processOne 时传入本轮 token。 */
  assert.ok(/await processOne\(files\[i\], img, perm, inverse, outDir(?:\[0\])?, runToken\)/.test(MEDIA),
    '图片混淆没有把本轮 token 传给 processOne');
});

t('R271-03 端口占用查询并发与输入快照', () => {
  const i = TOOLS.indexOf("id: 'port-occupy'");
  const block = TOOLS.slice(i, i + 4200);
  /* 锁的是：每次查询领序号并快照端口输入，旧查询迟到的结果不能覆盖/追加到新界面。 */
  assert.ok(block.includes('let querySeq = 0;')
    && block.includes('function queryStale(my) { return my !== querySeq || page.isConnected === false; }')
    && /async function query\(\) \{\s+const my = \+\+querySeq;\s+const wantPort = portIn\.value\.trim\(\);/.test(block),
    '端口占用查询缺少序号与端口快照');
  /* 锁的是：netstat 与进程列表两个 await 返回后都检查序号与页面存活。 */
  assert.ok(/EXEC\.RUN,[\s\S]{0,180}?if \(queryStale\(my\)\)\s+return;/.test(block) &&
    /PROC\.LIST\)\.catch\(\(\) => \[\]\);\s+if \(queryStale\(my\)\)\s+return null;/.test(block),
    '端口占用查询 await 后缺少序号/存活守卫');
  /* 锁的是：过滤条件使用快照端口而不是 await 期间可能被改动的输入框。 */
  assert.ok(/if \(wantPort && port !== wantPort\)\s+continue;\s+if \(!wantPort && state !== 'LISTENING'\)\s+continue;/.test(block),
    '端口占用过滤仍在读取实时输入框');
});

t('R271-04 端口连通测试并发只保留最后一次', () => {
  const i = TOOLS.indexOf("id: 'port-test'");
  const block = TOOLS.slice(i, i + 2400);
  /* 锁的是：每次测试领序号并快照 host/port，旧测试成功/失败都不能覆盖新结果。 */
  assert.ok(/let testSeq = 0;\s+async function test\(\) \{\s+const my = \+\+testSeq;\s+const host = hostIn\.value\.trim\(\), port = parseInt\(portIn\.value\);/.test(block),
    '端口测试缺少序号与目标快照');
  /* 锁的是：TCP_TEST 成功与失败返回后都按序号/存活守卫。 */
  assert.ok(/TCP_TEST, host, port, 5000\);\s+if \(my !== testSeq \|\| page\.isConnected === false\)\s+return;/.test(block) &&
    /catch \(e\) \{\s+if \(my !== testSeq \|\| page\.isConnected === false\)\s+return;/.test(block),
    '端口测试 await 后缺少序号/存活守卫');
});

t('R271-05 文件加密保存框离页拦截与输入快照', () => {
  /* 锁的是：运行开始时快照源文件与密码，保存框返回空白或页面已离开时不再写盘。 */
  assert.ok(/const srcPath = filePath, pwd = pwdIn\.value;\s+const outDefault = mode === 'encrypt' \? srcPath \+ '\.hehe' : srcPath\.replace\(\/\\\.hehe\$\/, ''\) \+ '\.dec';/.test(TOOLS),
    '文件加密没有快照源路径/密码');
  /* 锁的是：保存路径取消或离页后直接返回，避免在别的页面期间继续加密写文件。 */
  /* 锁的是：canWriteOnPage 抽到 lib/file-tools-util.js（UMD）后仍由 file-tools 取用；
   * 按行为 + 源码双重确认离页返回后不再继续写盘。 */
  /* 锁的是：统一 canWriteOnPage 判定必须是 page.isConnected !== false。 */
  assert.ok(/(?:out\.canWriteOnPage = \(pg, v\) => v && pg\.isConnected !== false;|function canWriteOnPage\(pg, v\) \{\s*return v && pg\.isConnected !== false;)/.test(LIBS),
    '文件工具助手缺少 canWriteOnPage');
  /* 锁的是：文件加密保存框返回后必须用 canWriteOnPage(page, out) 拦截离页写盘。 */
  assert.ok(/if \(!out \|\| !canWriteOnPage\(page, out\)\)\s+return;\s+prog\.show\(\);/.test(TOOLS),
    '文件加密保存框返回后缺少离页拦截');
  /* 锁的是：进度过滤与加密调用都使用快照源路径与密码。 */
  assert.ok(/d\.kind === 'crypt' && d\.file === srcPath/.test(TOOLS) &&
    /const r = await invoke\(ch, srcPath, out, pwd\);/.test(TOOLS),
    '文件加密仍在使用可变 filePath/pwdIn');
});

t('R271-06 输入中转站 stat 失败也按代次丢弃旧结果', () => {
  const i = JS.indexOf('const filesOnly = paths.filter');
  const before = i >= 0 ? JS.slice(Math.max(0, i - 600), i) : '';
  /* 锁的是：STAT_MULTI 的 catch 之后必须复查 hubGen，弹框关闭期间失败返回不能改写当前输入。 */
  assert.ok(i >= 0 && before.includes('STAT_MULTI') && /if \(myGen !== hubGen\)\s+return;\s*$/.test(before),
    '输入中转站 STAT_MULTI 失败路径缺少代次守卫');
});

done();