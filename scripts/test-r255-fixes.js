'use strict';
/* R255 夜间审查的修复回归：
 *   1. PDF 合并/提取/拆分/旋转/图片转 PDF 的离页后收尾不再写 detached DOM
 *      或把完成/失败 toast 弹到别的页面。
 *   2. 文件工具的批量改名/改后缀/加解密/分割合并/7z 压缩解压、ZIP 压缩解压
 *      在离页后不再弹全局提示或对旧 DOM 执行后续点击/扫描。
 *   3. 录屏区域框选在离页后不再继续等待/弹 toast，若截图遮罩已启动则主动取消。
 *   4. 目标体积对图片直达另存/候选写入/最终改名各阶段都补取消检查，
 *      取消时删掉已写出的临时或输出文件。
 * 源码统一用 readTree 读取，不增加 readSrc 计数。
 */
const assert = require('assert');
const { t, done, readTree } = require('./lib/harness');

const TOOLS = readTree('js/tools');
const MEDIA = readTree('js/tools/media');
const LIBS = readTree('lib');
const verifyFinishBatchOffPage = () => {
  const FU = require('../lib/file-tools-util');
  let called = 0;
  return FU.finishBatchOnPage({ isConnected: false }, 2, ['a'], () => { called++; }, () => { called++; }, (s) => s).then((r) => {
    assert.strictEqual(r, false, '离页后应跳过整批收尾');
    assert.strictEqual(called, 0, '离页后不应再弹窗或 toast');
  });
};

t('R255-01 PDF 工具长任务离页后不写旧状态、不弹跨页 toast', () => {
  /* 锁的是：PDF 合并/提取/拆分/旋转仍无条件 toast/写状态，离页后会弹到新页面。 */
  assert.ok(TOOLS.includes('const alive = () => page.isConnected !== false;'),
    'PDF 工具页缺少 page 存活判断');
  /* 锁的是：五个 PDF 操作的完成/失败提示仍缺少 alive 守卫（结果条与 toast 同块）。 */
  assert.ok((TOOLS.match(/if \(alive\(\)\) \{/g) || []).length >= 10,
    'PDF 长任务的存活守卫数量不足');
  /* 锁的是：合并失败分支仍会直接弹全局错误 toast / 结果条。 */
  assert.ok(/if \(alive\(\)\) \{\s+toast\('合并失败：' \+ window\.api\.errText\(e\), 'error'\);\s+window\.ResultActions\?\.failure\(page, \{ error: window\.api\.errText\(e\) \}\);\s+\}/.test(TOOLS),
    '合并失败分支缺少存活守卫');
  /* 锁的是：图片转 PDF 失败分支仍会直接弹全局错误 toast / 结果条。 */
  assert.ok(/if \(alive\(\)\) \{\s+toast\('转换失败：' \+ window\.api\.errText\(e\), 'error'\);\s+window\.ResultActions\?\.failure\(page, \{ error: window\.api\.errText\(e\) \}\);\s+\}/.test(TOOLS),
    '图片转 PDF 失败分支缺少存活守卫');
});

t('R255-02 批量改名/加解密/压缩解压离页后不再弹跨页 toast 或继续扫描', () => {
  /* 锁的是：批量改名失败弹窗与完成 toast 没有页面存活守卫，离页后会弹到别的页面。
   * R300 把 finishBatchOnPage 抽到 lib/file-tools-util.js，这里合并工具源码与 lib
   * 一起判，并按真实行为验证（离开的页面不调 report / toast）。 */
  /* 锁的是：批量收尾在 lib/file-tools-util.js 离页时要跳过，不弹跨页 toast。 */
  assert.ok(/(?:out\.finishBatchOnPage = async function|async function finishBatchOnPage)\(page, ok, failures, report, toast, T\) \{\s+if \(page\.isConnected === false\)\s+return false;/.test(LIBS),
    '批量操作收尾缺少离页守卫');
  /* 锁的是：两个批量改名回调绕过统一收尾函数各自弹窗/刷新，漏掉离页守卫。 */
  assert.ok(TOOLS.includes("await finishBatchOnPage(page, ok, failures, () => alertBox(buildFailText(ok, failures), '部分文件未能重命名')") &&
    TOOLS.includes("await finishBatchOnPage(page, ok, failures, () => alertBox(buildFailText(ok, failures), '部分文件未能修改')"),
    '批量改名回调未走统一离页收尾');
  /* 锁的是：改后缀预扫描离页后仍遍历目录并写旧预览（R265 起改为 alive() 同时校验离页与轮次，遍历与计划生成都接收 alive）。 */
  assert.ok(/const alive = \(\) => page\.isConnected !== false && runToken === scanSeq;[\s\S]{0,500}await collectFiles\(dir, rec, alive\);[\s\S]{0,300}const nextPlan = buildRenamePlan\(list, from, to, alive\);\s+if \(!nextPlan\)\s+return;/.test(TOOLS),
    '改后缀目录遍历缺少离页中止');
  /* 锁的是：加解密、分割、合并完成/失败提示与结果条仍会弹到新页面。 */
  assert.ok(/if \((?:page\.isConnected !== false|pageAlive\(page\))\) \{\s+toast\(mode === 'encrypt' \? '加密完成' : '解密完成', 'success'\);\s+window\.ResultActions\?\.success\(page, \{ outputs: \[r\.outPath\]/.test(TOOLS),
    '加解密完成提示缺少离页守卫');
  /* 锁的是：分割完成提示/结果条离页后仍会弹到新页面。 */
  assert.ok(/if \((?:page\.isConnected !== false|pageAlive\(page\))\) \{\s+toast\('分割完成', 'success'\);\s+window\.ResultActions\?\.success\(page, \{ outputs: \[r\.outDir\], outputIsDir: true/.test(TOOLS),
    '分割完成提示缺少离页守卫');
  /* 锁的是：合并完成提示/结果条离页后仍会弹到新页面。 */
  assert.ok(/if \((?:page\.isConnected !== false|pageAlive\(page\))\) \{\s+toast\('合并完成', 'success'\);\s+window\.ResultActions\?\.success\(page, \{ outputs: \[r\.outPath\]/.test(TOOLS),
    '合并完成提示缺少离页守卫');
  /* 锁的是：7z 解压完成提示离页后仍会弹到新页面。 */
  assert.ok(/if \(page\.isConnected !== false\)\s+toast\('已解压到：' \+ r\.outDir, 'success'\);/.test(TOOLS),
    '7z 解压完成提示缺少离页守卫');
  return verifyFinishBatchOffPage();
});

t('R255-03 ZIP 压缩解压离页后不弹跨页 toast', () => {
  /* 锁的是：ZIP 压缩完成/失败仍无条件 toast，离页后会弹到新页面。 */
  assert.ok(/if \(page\.isConnected !== false\)\s+toast\('压缩完成：' \+ fmtBytes\(r\.size\), 'success'\);/.test(TOOLS),
    'ZIP 压缩完成提示缺少离页守卫');
  /* 锁的是：ZIP 解压完成/失败仍无条件 toast，离页后会弹到新页面。 */
  assert.ok(/if \(page\.isConnected !== false\) \{\s+toast\('解压完成：' \+ dir, 'success'\);\s+if \(window\.ResultActions\)\s+window\.ResultActions\.success\(page, \{ outputs: \[dir\], outputIsDir: true, onAgain: \(\) => \{ zipUnPicker\.clear\(\); \} \}\);\s+\}/.test(TOOLS),
    'ZIP 解压完成提示缺少离页守卫');
  assert.ok(/if \(page\.isConnected !== false\) \{\s+toast\(window\.api\.errText\(e\), 'error'\);\s+if \(window\.ResultActions\)\s+window\.ResultActions\.failure\(page, \{ error: window\.api\.errText\(e\), outputDir: dir \}\);\s+\}\s+\}\s+finally \{\s+unzipDirs\.delete\(dir\);\s+\}/.test(TOOLS),
    'ZIP 解压失败分支缺少离页守卫');
});

t('R255-04 录屏区域框选离页后主动取消并停止写旧界面', () => {
  /* 锁的是：SNIP.START 返回前用户已离页，仍设置状态行并继续挂 120 秒监听。 */
  assert.ok(/SNIP\.START, 'region'\);\s+if \(disposed\) \{/.test(MEDIA),
    '区域框选启动返回后缺少离页守卫');
  /* 锁的是：离页时遮罩已启动却不取消，截图遮罩会留在屏幕上。 */
  assert.ok(MEDIA.includes("SNIP.FINISH, { action: 'cancel' }"),
    '区域框选离页后未取消主进程遮罩');
  /* 锁的是：等待 snip:region 返回后仍写旧状态/弹提示。 */
  assert.ok(/if \(disposed\)\s+return;\s+applyPickedRegion\(rect\);/.test(MEDIA)
    && /function applyPickedRegion\(rect\) \{[\s\S]{0,300}rect\.w >= 64 && rect\.h >= 64/.test(MEDIA)
    && /catch \(e\) \{\s+if \(!disposed\)\s+toast\(window\.api\.errText\(e\), 'error'\);\s+\}/.test(MEDIA),
    '区域框选等待返回后缺少离页守卫');
});

t('R255-05 目标体积图片压缩各 await 阶段取消都会清理已写文件', () => {
  /* 锁的是：UNIQUE_PATH 后未再检查取消，已取消仍继续写盘。 */
  assert.ok(TOOLS.includes('function canceledResult()') && TOOLS.includes('async function discardOutput(path)')
    && (TOOLS.match(/if \(canceled\)/g) || []).length >= 10
    && TOOLS.includes('return canceledResult()') && TOOLS.includes('return { canceled: true }'),
    '目标体积压缩缺少 UNIQUE_PATH 后的取消检查');
  /* 锁的是：候选/直达/最终改名后取消仍把文件留在输出目录。 */
  assert.ok(TOOLS.includes('OWN_DELETE, path') && TOOLS.includes('discardOutput(dst)') && TOOLS.includes('discardOutput(finalPath)') &&
    (TOOLS.match(/discardOutput\(cand\)/g) || []).length >= 2,
    '目标体积压缩取消时未清理已写出的文件');
  /* 锁的是：写入候选后、量体积后取消仍继续进入判定或提交。 */
  assert.ok((TOOLS.match(/if \(canceled\) \{/g) || []).length >= 5,
    '目标体积压缩写盘/改名后的取消收尾不足');
});

t('R255-06 file-tools-util 页面守卫、快照匹配与事务失败文案', () => {
  const FU = require('../lib/file-tools-util');
  assert.strictEqual(FU.canWriteOnPage({ isConnected: true }, 1), true);
  assert.strictEqual(FU.canWriteOnPage({ isConnected: true }, 0), 0);
  assert.strictEqual(FU.canWriteOnPage({ isConnected: false }, 1), false);
  assert.strictEqual(FU.canWriteOnPage({}, 'x'), true);
  assert.strictEqual(FU.snapMatches(null, 'd', 'a', 'b', false), false);
  assert.strictEqual(FU.snapMatches({ dir: 'd', from: 'a', to: 'b', rec: true }, 'd', 'a', 'b', true), true);
  assert.strictEqual(FU.snapMatches({ dir: 'x', from: 'a', to: 'b', rec: false }, 'd', 'a', 'b', false), false);
  const T = (s) => '[' + s + ']';
  assert.deepStrictEqual(FU.txFailures({}, T), []);
  assert.deepStrictEqual(FU.txFailures({
    failures: [
      { from: 'a', to: 'b', err: 'E1', phase: 'stage' },
      { from: 'c', to: 'd', err: 'E2', phase: 'commit' },
    ],
    rollbackFailures: [1, 2],
  }, T, 'first'), [
    { from: 'a', to: 'b', err: 'E1[（暂存阶段）]' },
    { from: 'c', to: 'd', err: 'E2[（提交阶段）]' },
    { from: 'first', to: '', err: '[回滚时有 ]2[ 个文件未能还原，请重新打开本工具尝试自动恢复]' },
  ]);
});

t('R255-07 collectFiles 有限并发、递归、跳过链接与取消', async () => {
  const FU = require('../lib/file-tools-util');
  const tree = {
    root: [{ name: 'a.txt', path: 'root/a.txt', size: 1 }],
    d1: [{ name: 'f1.txt', path: 'root/d1/f1.txt', size: 2 }],
    d2: [{ name: 'f2.txt', path: 'root/d2/f2.txt', size: 2 }],
    d3: [{ name: 'f3.txt', path: 'root/d3/f3.txt', size: 2 }],
    d4: [{ name: 'f4.txt', path: 'root/d4/f4.txt', size: 2 }],
  };
  for (const d of ['d1', 'd2', 'd3', 'd4']) {
    tree.root.push({ name: d, path: 'root/' + d, isDir: true });
  }
  tree.root.push({ name: 'link', path: 'root/link', isLink: true });
  let active = 0, peak = 0, calls = 0;
  const invoke = async (ch, dir) => {
    assert.strictEqual(ch, 'FS:LIST');
    assert.ok(tree[dir === 'root' ? 'root' : dir.slice(5)], 'unexpected dir ' + dir);
    calls++;
    active++;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 5));
    active--;
    return tree[dir === 'root' ? 'root' : dir.slice(5)];
  };
  const all = await FU.collectFiles(invoke, 'FS:LIST', 'root', true, () => true);
  assert.deepStrictEqual(all.map((x) => x.name), ['a.txt', 'f1.txt', 'f2.txt', 'f3.txt', 'f4.txt']);
  assert.strictEqual(calls, 5);
  assert.strictEqual(peak, 4);
  const flat = await FU.collectFiles(invoke, 'FS:LIST', 'root', false, () => true);
  assert.deepStrictEqual(flat.map((x) => x.name), ['a.txt']);
  const none = await FU.collectFiles(async () => { throw new Error('不应发出请求'); }, 'FS:LIST', 'root', true, () => false);
  assert.deepStrictEqual(none, []);
  const stopped = await FU.collectFiles(async (ch, dir) => {
    await new Promise((r) => setTimeout(r, 5));
    return tree[dir === 'root' ? 'root' : dir.slice(5)];
  }, 'FS:LIST', 'root', true, (() => { let n = 0; return () => ++n <= 1; })());
  assert.deepStrictEqual(stopped.map((x) => x.name), []);
  await assert.rejects(() => FU.collectFiles(async () => { throw new Error('LIST_FAIL'); }, 'FS:LIST', 'root', true, () => true),
    /LIST_FAIL/);
});

t('R255-08 runLimited 并发上限、停止条件与空列表', async () => {
  const FU = require('../lib/file-tools-util');
  const seen = [];
  let active = 0, peak = 0;
  await FU.runLimited([1, 2, 3, 4, 5], 2, async (x) => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 4));
    active--;
    seen.push(x);
  });
  assert.strictEqual(seen.length, 5);
  assert.strictEqual(peak, 2);
  const seen2 = [];
  await FU.runLimited([1, 2, 3], 1, async (x) => { seen2.push(x); }, () => seen2.length >= 1);
  assert.deepStrictEqual(seen2, [1]);
  let called = 0;
  await FU.runLimited([], 0, async () => { called++; });
  assert.strictEqual(called, 0);
  const seen3 = [];
  await FU.runLimited([1, 2], 0, async (x) => { seen3.push(x); });
  assert.deepStrictEqual(seen3, [1, 2]);
});

t('R255-09 buildRenamePlan 后缀过滤、无后缀与离页取消', () => {
  const FU = require('../lib/file-tools-util');
  const list = [
    { name: 'A.TXT', path: '/x/A.TXT', size: 10 },
    { name: 'noext', path: '/x/noext', size: 20 },
    { name: 'b.jpg', path: '/x/b.jpg', size: 30 },
    { name: 'dot.', path: '/x/dot.', size: 1 },
  ];
  assert.deepStrictEqual(FU.buildRenamePlan(list, 'txt', 'md', () => true), [
    { path: '/x/A.TXT', newPath: '/x/A.md', size: 10, noExt: false },
  ]);
  assert.deepStrictEqual(FU.buildRenamePlan(list, '', 'bin', () => true), [
    { path: '/x/A.TXT', newPath: '/x/A.bin', size: 10, noExt: false },
    { path: '/x/noext', newPath: '/x/noext.bin', size: 20, noExt: true },
    { path: '/x/b.jpg', newPath: '/x/b.bin', size: 30, noExt: false },
    { path: '/x/dot.', newPath: '/x/dot.bin', size: 1, noExt: false },
  ]);
  let n = 0;
  assert.strictEqual(FU.buildRenamePlan(list, '', 'bin', () => ++n <= 1), null);
});

t('R255-10 finishBatchOnPage 失败上报与成功提示', async () => {
  const FU = require('../lib/file-tools-util');
  const pg = { isConnected: true };
  let reported = 0;
  const r1 = await FU.finishBatchOnPage(pg, 2, ['bad'], async () => { reported++; },
    () => { throw new Error('不应 toast'); }, () => { throw new Error('不应翻译'); });
  assert.strictEqual(r1, true);
  assert.strictEqual(reported, 1);
  const toasts = [];
  const T = (s, vars) => s.replace('{v0}', String(vars.v0));
  const r2 = await FU.finishBatchOnPage(pg, 3, [], async () => { throw new Error('不应 report'); },
    (msg, kind) => toasts.push([msg, kind]), T);
  assert.strictEqual(r2, true);
  assert.deepStrictEqual(toasts, [['完成：成功 3 个', 'success']]);
  const r3 = await FU.finishBatchOnPage({ isConnected: false }, 3, [], async () => {
    throw new Error('离页不应 report');
  }, () => { throw new Error('离页不应 toast'); }, T);
  assert.strictEqual(r3, false);
});

done();
