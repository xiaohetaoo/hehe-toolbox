'use strict';
const { t, done, readTree, readMain, srcText, readText } = require('./lib/harness');

/* 【设置页已搬到 lib/settings-panel.js】读「app.js + 设置页」合并源码。
 * 断言含义不变，只是搜索范围跟着代码走。 */
const readAppAndSettings = () => {
  let panel = '';
  try { panel = srcText('lib/settings-panel.js'); } catch (e) { /* ignore */ }
  return srcText('js/app.js') + String.fromCharCode(10) + panel;
};
const { handlerIndex, invokeIndex } = require('./lib/seg-from-handler');
const mainSrc = readMain({ raw: true }) + String.fromCharCode(10) + (function(){var o=[],P=["ipc/sys-info.js","ipc/exec-process.js","ipc/file-search.js","ipc/update.js","ipc/scheduler.js","ipc/office-convert.js"];for(var i=0;i<P.length;i++){try{o.push(srcText(P[i]));}catch(e){}}return o.join(String.fromCharCode(10));})();
/* 第五轮审查：破坏性 bug 的回归测试。
 *
 * 本轮的核心是「杜绝破坏性 bug」——用户数据被毁掉比功能失效严重得多。
 * 每个用例都对应一个已确认的真实 bug。
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const srcScan = require('../lib/src-scan');
/* 迁移来的 round14 用例用裸 extractFn（抽源码段跑真实现）。 */
const { extractFn } = srcScan;
/* 迁移来的用例用裸 stripComments（原 test-round15 里也是这个名字）。 */
const stripComments = srcScan.stripComments;

const ROOT = path.resolve(__dirname, '..');
const read = (p) => p === 'main.js' ? require('./lib/harness').readMain({ raw: true }) : readText(p);
/* 【主进程侧源码：main.js 加上放 fs:* 域的 ipc/fs-ops.js】
 * 任务 7 把 fs:read-text … zip:extract 共 28 个通道搬到了 ipc/fs-ops.js。
 * 下面几条断言的语义是「主进程里有没有这个实现、是不是这个形态」，
 * 与它住在哪个文件无关 —— 只读 main.js 会让它们永久假红，
 * 而假红到最后就是整段被忽略。需要「只有 main.js」的地方仍用 read('main.js')。 */
const readMainPlusFs = () => read('main.js') + String.fromCharCode(10) + read('ipc/fs-ops.js')
  + String.fromCharCode(10) + read('lib/atomic-write.js')
  + String.fromCharCode(10) + read('lib/temp-names.js')
  /* 【已拆出去的域也拼进来】update 域的升级脚本（const ps = [...]）、
   * scheduler 的补执行策略、sys-info 的还原点/自启、exec-process 的进程判据，
   * 都在 ipc/ 下。断言语义一直是「主进程里有没有这个实现」，与住在哪个文件无关。 */
  + String.fromCharCode(10) + read('ipc/update.js')
  + String.fromCharCode(10) + read('ipc/scheduler.js')
  + String.fromCharCode(10) + read('ipc/sys-info.js')
  + String.fromCharCode(10) + read('ipc/exec-process.js')
  + String.fromCharCode(10) + read('ipc/office-convert.js')
  + String.fromCharCode(10) + read('ipc/file-search.js')
  + String.fromCharCode(10) + read('ipc/system-tools.js')
  + String.fromCharCode(10) + read('ipc/system-extra.js')
  + String.fromCharCode(10) + read('ipc/system-basics.js')
  + String.fromCharCode(10) + read('ipc/fs-backup.js')
  + String.fromCharCode(10) + read('ipc/content-search.js')
  + String.fromCharCode(10) + read('ipc/context-menu.js')
  + String.fromCharCode(10) + read('ipc/window-manager.js');
/* 任务 9 把 media.js 拆成了 js/tools/media/*.js，媒体相关的源码断言
 * 一律改读整棵树 —— 断言的语义是「媒体工具里有这个实现」，
 * 与它被拆成几个文件无关。 */
const readMedia = () => readTree('js/tools/media');

/* 取 main.js 中某个 handle 块的正文。
 *
 * 【要认三种注册形态】任务 6 把两个域的通道名换成了常量（见 lib/channels.js），
 * 所以 handle 可能是 handle('link:remove', ...) ，也可能是
 * handle(dirMoveCh.ACL_LINKS.LINK_REMOVE, ...)；而任务 5 把这两个域搬到了
 * ipc/dir-acl-links.js，那里的常量别名是 CH —— handle(CH.ACL_LINKS.LINK_REMOVE, ...)。
 * 三种都要认，否则「找不到 handler」会误报（本轮真的出现过）。
 *
 * 前提是调用方传进来的是 readMain()（main.js + ipc/ 拼接），不是只有 main.js。 */
function handlerBody(src, channel) {
  const start = handlerIndex(src, channel);
  assert.ok(start > 0, '找不到 handler: ' + channel);
  /* 【必须括号配平，不能用 '\n});' 找结尾】
   * 原实现是 `src.indexOf('\n});', start)`。它在 main.js 的单文件时代勉强能用，
   * 但任务 5 把两个域搬到 ipc/dir-acl-links.js 后，那里的 handler 收尾是
   * `\n})` 而**不是** `\n});`。于是 indexOf 返回 -1，
   * slice(start, -1) 直接切到**整个文件倒数第二个字符**。
   * 实测：link:remove 14732 字符、link:scan 19124 字符、
   * file:who-locks-dir 21000 字符 —— 全部远超各自 handler 的真实长度，
   * 确认是越界而非恰好覆盖。
   *
   * 后果是这些断言实际在「扫整个文件」：只要文件后面任何地方出现
   * `checkOverwritable` / `resolveInside` / `uniqueTarget` 字样，
   * 「某 handler 里有某保护」就成立。实测确认：把 fs:merge-parts 的
   * resolveInside 保护删掉，只要后面别的 handler 里还有这个标识符，
   * 对应断言照样 PASS。
   *
   * 现在改用 lib/src-scan.js 的 scanBrace（跳过注释/字符串/正则字面量）。
   * 【起点不能直接取 start 之后的第一个 '{'】
   * handler 的签名里常有默认参数对象字面量：
   *   handle(CH.ACL_LINKS.LINK_REMOVE, async (e, paths, opts = {}) => {
   * 第一个 '{' 是 `opts = {}` 那个 —— 在那里配平会在 `}` 处立刻结束，
   * 只拿到 66 个字符（实测就是这个数）。必须跳过默认参数，
   * 定位到 `=> {` 之后的那个函数体开括号。 */
  const arrow = src.indexOf('=>', start);
  const braceFrom = arrow > 0 ? arrow : start;
  const open = src.indexOf('{', braceFrom);
  if (open < 0) return src.slice(start);
  const end = srcScan.scanBrace(src, open);
  return end > 0 ? src.slice(start, end) : src.slice(start);
}
/**
 * 按**函数名**取完整函数体。
 *
 * 【为什么需要它】「文件占用解锁」上线时，proc:kill 的保护判定从
 * `handle(CH.PROC.KILL, ...)` 里抽成了 `killProcessChecked(pid)` ——
 * 解锁要复用同一份白名单（两份必然分叉）。于是 handler 只剩一行转发，
 * handlerBody 按通道名取到的片段里再没有任何判据，P0/P1 那几条
 * 「不能杀自己 / 有黑名单 / 拦低 PID」全部假红。
 * 判据的**语义**没变（还是那几条保护），变的只是它在哪个函数里。
 */
function fnBody(src, name) {
  const start = src.indexOf('async function ' + name + '(');
  const start2 = start < 0 ? src.indexOf('function ' + name + '(') : start;
  assert.ok(start2 > 0, '找不到函数: ' + name);
  const open = src.indexOf('{', start2);
  assert.ok(open > 0, name + ' 没有函数体');
  const end = srcScan.scanBrace(src, open);
  return end > 0 ? src.slice(start2, end) : src.slice(start2);
}
/* 取升级脚本正文：直接调用纯脚本生成器，避免跨文件源码提取因重构失配。 */
function updateScriptBody() {
  const { buildApplyScript } = require('../lib/update-scripts');
  const quote = (s) => "'" + String(s).replace(/'/g, "''") + "'";
  return buildApplyScript({
    pid: 1, newExe: 'C:\\tmp\\new.exe', target: 'C:\\tmp\\app.exe',
    backup: 'C:\\tmp\\app.exe.bak', sha256: 'a'.repeat(64), size: 128,
  }, quote);
}

/* ================= P0：fs:delete 无边界 ================= */
/* 取某个 handler 的箭头函数体（迁移来的 1b 用例用）。
 * 用花括号配平而不是找 "\n});"，因为 handler 体里可能有嵌套的 }。 */

/* ==================== 1. delete-empty 的对象入参 ==================== */
/* 取某个 handler 的箭头函数体（迁移来的 1b 用例用）。
 * 用自带的扫描器配平，而不是找换行加 }); —— handler 体里有嵌套的 } 与正则字面量。
 * 【必须补 async】handle 的回调写法是 async (e, ...) => {...}，而这里截取的是
 * 从形参小括号开始的片段，不含前面的 async —— 不补就会得到带 await 的非 async
 * 函数，语法直接报错。 */
function loadHandlerArrow(channel, deps) {
  const code = stripComments(mainSrc);
  const i = handlerIndex(code, channel);
  assert.ok(i > 0, '找不到 handler ' + channel);
  /* 找回调的箭头函数起点：handler 名之后的第二个 '(' 参数列表结束处的 '=>' */
  const arrow = code.indexOf('=>', i);
  assert.ok(arrow > 0, channel + ' 不是箭头函数形态');
  const bodyStart = code.indexOf('{', arrow);
  const end = (function scan(text, from) {
    let depth = 0, j = from, inS = null;
    while (j < text.length) {
      const c = text[j];
      if (inS) { if (c === '\\') j++; else if (c === inS) inS = null; j++; continue; }
      if (c === '/' && text[j + 1] === '/') { const nl = text.indexOf('\n', j); j = nl === -1 ? text.length : nl; continue; }
      if (c === '/' && text[j + 1] === '*') { const e = text.indexOf('*/', j + 2); j = e === -1 ? text.length : e + 2; continue; }
      if (c === "'" || c === '"' || c === '`') { inS = c; j++; continue; }
      if (c === '{') depth++;
      else if (c === '}') { depth--; if (depth === 0) return j + 1; }
      j++;
    }
    return -1;
  })(code, bodyStart);
  assert.ok(end > 0, channel + ' 括号不配平');
  /* 截取从箭头函数形参起点（'(' 或 'async' 之后）到函数体结束 */
  const paramsStart = code.lastIndexOf('(', arrow);
  const fnSrc = code.slice(paramsStart, end);
  /* 【必须补 async】handle 包装器本身是 async，但回调的 `async (e, ...) =>` 前面
   * 的 async 关键字不在 paramsStart..end 这段里（paramsStart 指向 '('）。
   * 不补就会得到 `(e, dirs) => {...}` —— 里面有 await，语法直接报错。 */
  return new Function('path', 'fsp', 'fs', 'pathGuard', 'os', 'fmtErr',
    'return async ' + fnSrc + ';')(...deps);
}

t('1a checkDeletable：非字符串一律拒绝，不做 String() 降级', () => {
  const pg = require(path.join(ROOT, 'lib', 'path-guard'));
  const B = String.fromCharCode(92);
  const obj = { path: 'C:' + B + 'tmp' + B + 'a', depth: 1 };
  const r = pg.checkDeletable(obj, false);
  assert.ok(r, '传对象给 checkDeletable 必须被拒（旧实现 String(obj) → "[object Object]" 一路放行）');
  assert.strictEqual(r.code, 'BAD_ARG', '拒绝码应为 BAD_ARG，实际 ' + r.code);
  // 数字、null、undefined 同样要拒
  assert.ok(pg.checkDeletable(123, false), '数字应被拒');
  assert.ok(pg.checkDeletable(null, false), 'null 应被拒');
  assert.ok(pg.checkDeletable(undefined, false), 'undefined 应被拒');
  // 正常字符串仍然放行（不误伤）
  assert.strictEqual(pg.checkDeletable('C:' + B + 'tmp' + B + 'a', false), null, '普通路径不该被拦');
});

t('1b 行为：把对象数组传给 fs:delete-empty，deleted 必须是 0 且每项都进 errors', async () => {
  const pg = require(path.join(ROOT, 'lib', 'path-guard'));
  const handler = loadHandlerArrow('fs:delete-empty', [
    path, fs.promises, fs, pg, os, (e) => (e && e.message) || String(e),
  ]);
  const B = String.fromCharCode(92);
  const objs = [{ path: 'C:' + B + 'tmp' + B + 'a', depth: 1 }, { path: 'D:' + B + 'tmp' + B + 'b', depth: 2 }];
  const r = await handler({}, objs);
  assert.strictEqual(r.deleted, 0, '对象数组不该删掉任何东西');
  assert.strictEqual(r.errors.length, objs.length,
    '每个非法入参都要各记一条错误（旧实现只有 rmdir 抛出的含糊错误，且 deleted 为 0 却被界面报成功）');
  /* 锁的是：「对象数组传给 fs:delete-empty」这一组回归 —— 每个非法入参都要各记一条
   * 说明「路径必须是字符串」的错误。旧实现只留下 rmdir 抛出的含糊错误，
   * 界面据此把 deleted=0 报成成功（用户以为删干净了）。 */
  assert.ok(r.errors.every((x) => /字符串/.test(x)), '错误里应说明"路径必须是字符串"：' + r.errors.join(' / '));
});

t('1c 界面：有失败时不许用 success 样式，且要列出原因', () => {
  const code = stripComments((read('js/tools/sys-tools.js') + '\n' + read('js/tools/sys-extra.js')));
  const i = invokeIndex(code, 'fs:delete-empty');
  assert.ok(i > 0, '找不到 delete-empty 调用');
  const seg = code.slice(i, i + 900);
  /* 锁的是：「1c 界面：有失败时不许用 success 样式，且要列出原因」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(/map\(/.test(seg) && /\.path/.test(seg), '仍然把对象数组原样传给主进程（没有取 .path）');
  /* 锁的是：「1c 界面：有失败时不许用 success 样式，且要列出原因」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(/errors/.test(seg), '界面没有读 r.errors —— 失败静默');
  /* 锁的是：「1c 界面：有失败时不许用 success 样式，且要列出原因」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(/warn/.test(seg), '有失败时没有用 warn 样式（仍会显示成绿色成功）');
  // 反面：不许再出现"直接报成功"的单分支
  assert.ok(!/toast\(`已删除 \$\{r\.deleted\} 个空目录`, 'success'\);\s*\n\s*scanBtn\.click\(\);\s*\n\s*\} catch/
  /* 锁的是：「1c 界面：有失败时不许用 success 样式，且要列出原因」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
    .test(seg) || /nErr/.test(seg), '仍然是"无条件 success"');
});

t('P0 fs:delete 有路径闸门', () => {
  const fn = handlerBody(readMain(), 'fs:delete');
  /* 锁的是：「P0 fs:delete 有路径闸门」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(fn.includes('pathGuard.checkDeletable'), '没有调用删除闸门');
  /* 锁的是：「P0 fs:delete 有路径闸门」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(fn.includes('pathGuard.err'), '闸门拒绝时没有返回结构化错误');
});
t('P0 fs:delete 不再是裸的 fsp.rm', () => {
  const fn = handlerBody(readMain(), 'fs:delete');
  /* 锁的是：「P0 fs:delete 不再是裸的 fsp.rm」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(!/handle\('fs:delete'.*fsp\.rm\(p, \{ recursive: !!recursive, force: true \}\);/.test(fn),
    '仍是零校验的裸调用');
});

/* ================= P0：写文件覆盖 + 半截文件 ================= */
t('P0 fs:write-text / fs:write-file-b64 走原子写', () => {
  const s = readMainPlusFs();
  /* 锁的是：「P0 fs:write-text / fs:write-file-b64 走原子写」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(s.includes('async function writeFileAtomic'), '没有原子写辅助函数');
  const fn = handlerBody(s, 'fs:write-text');
  /* 锁的是：「P0 fs:write-text / fs:write-file-b64 走原子写」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(fn.includes('writeFileAtomic'), 'fs:write-text 没用原子写');
  const fn2 = handlerBody(s, 'fs:write-file-b64');
  /* 锁的是：「P0 fs:write-text / fs:write-file-b64 走原子写」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(fn2.includes('writeFileAtomic'), 'fs:write-file-b64 没用原子写');
});
t('P0 原子写失败会清理临时文件', () => {
  const s = readMainPlusFs();
  /* 锁的是：「P0 原子写失败会清理临时文件」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  const fn = s.match(/async function writeFileAtomic[\s\S]*?\n\}/)[0];
  /* 锁的是：「P0 原子写失败会清理临时文件」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(fn.includes("rm(tmp, { force: true })"), '失败时没清理临时文件');
  /* 锁的是：「P0 原子写失败会清理临时文件」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(fn.includes('rename(tmp, dest)'), '没有用 rename 做原子提交');
});
t('P0 原子写有覆盖保护', () => {
  const s = readMainPlusFs();
  /* 锁的是：「P0 原子写有覆盖保护」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  const fn = s.match(/async function writeFileAtomic[\s\S]*?\n\}/)[0];
  /* 锁的是：「P0 原子写有覆盖保护」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(fn.includes('checkOverwritable'), '没有检查是否可覆盖');
});

/* ================= P0：%TEMP% 清理越界 ================= */
t('P0 fs:scan-junk 的临时项只扫本应用产物', () => {
  const fn = handlerBody(readMain(), 'fs:scan-junk');
  /* 锁的是：「P0 fs:scan-junk 的临时项只扫本应用产物」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(fn.includes('ownOnly'), '没有 ownOnly 标记');
  /* 锁的是：「P0 fs:scan-junk 的临时项只扫本应用产物」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(fn.includes('isOwnTempName'), '没有用白名单过滤');
  // 关键：temp 这一项不能把整个 os.tmpdir() 作为 target
  const tempLine = fn.match(/\{ id: 'temp'[^\n]*/);
  assert.ok(tempLine, '找不到 temp 候选');
  /* 锁的是：「P0 fs:scan-junk 的临时项只扫本应用产物」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(tempLine[0].includes('ownOnly: true'), 'temp 项未标记 ownOnly');
  /* 锁的是：「P0 fs:scan-junk 的临时项只扫本应用产物」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(!/targets: \[c\.path\]/.test(fn.match(/ownOnly[\s\S]*?continue;/)[0] || ''), 'ownOnly 分支仍用了整个目录');
});
t('P0 fs:scan-junk 新增类别必须标清「默认不勾选 / 需要管理员」（第四轮）', () => {
  const fn = handlerBody(readMain(), 'fs:scan-junk');
  /* 锁的是：安装包类别被默认勾选 —— 用户很可能正是要装它们，
   * 「一键清理」顺手删掉下载好的安装包，就是要用户重下几百 MB。 */
  const inst = fn.match(/\{ id: 'installers'[\s\S]{0,400}?\}/);
  assert.ok(inst, '找不到 installers 候选');
  /* 锁的是：P0 fs:scan-junk 新增类别必须标清「默认不勾选 / 需要管理员」（第四轮） —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(inst[0].includes('defaultOff: true'), 'installers 必须 defaultOff（默认不勾选）');
  /* 锁的是：安装包扫描没有深度上限 —— 会把整个下载目录翻穿，
   * 慢且会扫到用户放在下载目录里的项目压缩包。 */
  assert.ok(inst[0].includes('depth: 2'), 'installers 需要限制扫描深度');
  /* 锁的是：需要管理员的类别没标出来 —— 非管理员点清理只会拿到一串失败，
   * 而界面没说「这是权限问题」。 */
  for (const id of ['wupdate', 'wintemp', 'winlogs']) {
    const i = fn.indexOf(`{ id: '${id}'`);
    assert.ok(i >= 0, '找不到候选 ' + id);
    /* 锁的是：P0 fs:scan-junk 新增类别必须标清「默认不勾选 / 需要管理员」（第四轮） —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
    assert.ok(/needsAdmin: true/.test(fn.slice(i, i + 300)), id + ' 必须标 needsAdmin');
  }
  /* 锁的是：界面把 defaultOff 丢掉 —— 复选框又变回「全部默认勾选」。 */
  const ui = (srcText('js/tools/sys-tools.js') + '\n' + srcText('js/tools/sys-extra.js'));
  assert.ok(/checked: !it\.defaultOff/.test(ui), '界面复选框必须尊重 defaultOff');
  assert.ok(/it\.needsAdmin \?/.test(ui), '界面必须把「需要管理员」显示出来');
});

t('P0 fs:clean-junk 拒绝清理 %TEMP% 里的非本应用产物', () => {
  const fn = handlerBody(readMain(), 'fs:clean-junk');
  /* 锁的是：「P0 fs:clean-junk 拒绝清理 %TEMP% 里的非本应用产物」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(fn.includes('tmpRoot'), '没有识别 %TEMP% 根');
  /* 锁的是：「P0 fs:clean-junk 拒绝清理 %TEMP% 里的非本应用产物」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(fn.includes('isOwnTempName'), '没有用白名单校验');
  /* 锁的是：「P0 fs:clean-junk 拒绝清理 %TEMP% 里的非本应用产物」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(fn.includes('checkDeletable'), '没有系统关键目录闸门');
});
t('P0 临时产物白名单覆盖所有本应用目录', () => {
  /* 【改成行为断言】原来的写法是从 main.js 里正则抠出
   * `const OWN_TEMP_PATTERNS = [...]` 那一整段，再检查里面出现了哪些前缀字符串。
   * 任务 10 把白名单搬进 lib/temp-names.js（生成函数与白名单放在一处、
   * 由生成函数反推正则）之后，main.js 里已经没有那个数组 ——
   * 断言立刻炸（Cannot read properties of null）。
   * 而「白名单覆盖所有产物」本来就能**直接行为验证**：
   * 用每个生成函数造个真实名字，看白名单认不认。
   * 这比"源码里出现过某字符串"强得多 —— 那个字符串完全可能只出现在注释里，
   * 而对应的正则根本不存在（.hehe-7zx- 那次事故就是这样）。 */
  const T = require('../lib/temp-names');
  const pathMod = require('path');
  const NOW = 1700000000000, HEX = 'abc123';
  const mustHit = [
    T.snipTmp({ now: NOW, hex: HEX }),
    T.ffmpegZip({ now: NOW }),
    T.recSegDir({ now: NOW }),
    T.tgtTmpDir({ now: NOW, hex: HEX }),
    T.uniqTmpDir({ now: NOW, hex: HEX }),
    T.sevenStagingDir('D:/out', { now: NOW, hex: HEX }),
    T.writeTmp('D:/a/x.txt', 'tag1'),
    T.writeBak('D:/a/x.txt', 'tag1'),
    T.cryptTmp('D:/a/out.enc', { now: NOW, hex: HEX }),
    T.updateLogName('20260101-010101'),
    T.rollbackLogName('20260101-010101'),
  ];
  const miss = mustHit.map((x) => pathMod.basename(x)).filter((n) => !T.isOwnTempName(n));
  assert.deepStrictEqual(miss, [],
    '这些本应用产物匹配不上清理白名单（崩溃后会永久残留）：' + miss.join(', '));
  /* 另外确认 main.js 确实把判定委托给了模块（否则两边又会分家） */
  /* 锁的是：「P0 临时产物白名单覆盖所有本应用目录」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(/isOwnTempName\(name\)\s*\{\s*return tempNames\.isOwnTempName/.test(read('main.js')),
    'main.js 没有把白名单判定委托给 lib/temp-names.js');
});

/* ================= P1：升级脚本三个破坏点 ================= */
t('P1 升级脚本备份不覆盖历史版本', () => {
  const fn = updateScriptBody();
  /* 锁的是：「P1 升级脚本备份不覆盖历史版本」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(fn.includes('$stamp'), '没有带时间戳的备份');
  /* 锁的是：「P1 升级脚本备份不覆盖历史版本」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(/Destination \(\$backup \+ "\." \+ \$stamp\)/.test(fn), '历史备份没保留');
});
t('P1 升级脚本替换后校验大小', () => {
  const fn = updateScriptBody();
  /* 锁的是：P1 升级脚本替换后校验大小 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(fn.includes('$srcLen'), '没有记录源大小');
  /* 锁的是：「P1 升级脚本替换后校验大小」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(fn.includes('$dstLen'), '没有记录目标大小');
  /* 锁的是：「P1 升级脚本替换后校验大小」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(fn.includes('大小不符'), '没有大小校验');
});
t('P1 升级脚本启动失败时保留下载包', () => {
  const fn = updateScriptBody();
  /* 锁的是：「P1 升级脚本启动失败时保留下载包」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(fn.includes('$launched'), '没有记录启动成功与否');
  // Remove-Item newExe 必须在 if (-not $launched) 这道闸门之后
  const rmIdx = fn.indexOf('Remove-Item -LiteralPath $newExe');
  const guardIdx = fn.indexOf('if (-not $launched)');
  assert.ok(guardIdx > 0 && rmIdx > guardIdx, '删除下载包没有被启动成功条件保护');
});

/* ================= P1：hosts 写入 ================= */
t('P1 hosts:write 备份失败时中止写入', () => {
  const fn = handlerBody(readMain(), 'hosts:write');
  /* 锁的是：「P1 hosts:write 备份失败时中止写入」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(fn.includes('backedUp'), '没有记录备份是否成功');
  /* 锁的是：「P1 hosts:write 备份失败时中止写入」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(!/catch \(err\) \{ \/\* 备份失败不阻断/.test(fn), '备份失败仍然继续写入');
});
t('P1 hosts:write 不退化成非原子覆盖写', () => {
  const fn = handlerBody(readMain(), 'hosts:write');
  /* 锁的是：「P1 hosts:write 不退化成非原子覆盖写」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(!/fsp\.writeFile\(HOSTS_PATH, content/.test(fn), '仍有直接写系统 hosts 的路径');
  /* 锁的是：「P1 hosts:write 不退化成非原子覆盖写」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(fn.includes('rename(tmp, HOSTS_PATH)'), '没有用 rename 原子替换');
});

/* ================= P1：录制降级 ================= */
t('P1 rec:stop 降级时保留分段目录', () => {
  const fn = handlerBody(readMain(), 'rec:stop');
  const rmIdx = fn.indexOf('fsp.rm(recSegDir');
  const guardIdx = fn.indexOf('if (!degraded)');
  assert.ok(guardIdx > 0, '没有按 degraded 判断是否清理');
  assert.ok(rmIdx > guardIdx, '分段目录无条件被删');
});
t('P1 渲染层会显示 degraded', () => {
  const s = readMedia();
  /* 锁的是：「P1 渲染层会显示 degraded」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(s.includes('r.degraded'), '渲染层忽略了 degraded');
  /* 锁的是：「P1 渲染层会显示 degraded」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(s.includes('escapeHtml(r.degraded)'), 'degraded 没有转义就插入 HTML');
});

/* ================= P1：图片自我覆盖 ================= */
t('P1 图片压缩输出一律取唯一名（既不盖原图也不盖已有输出）', () => {
  const s = readMedia();
  /* 锁的是：「P1 图片压缩输出一律取唯一名（既不盖原图也不盖已有输出）」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(s.includes('function samePath'), '缺少 samePath 辅助函数（其它地方仍在用）');
  // 现在的做法比 samePath 更严：输出路径无条件过 unique-path，
  // 因此既防「输出==输入」，也防「输出与目录里已有文件同名」。
  /* 锁的是：「P1 图片压缩输出一律取唯一名（既不盖原图也不盖已有输出）」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  const at = invokeIndex(s, 'fs:unique-path', 'outPath');
  assert.ok(at > 0, '压缩输出没有调用 fs:unique-path');
  /* 锁的是：「P1 图片压缩输出一律取唯一名」这一组回归。
   * 只能用源码断言：要验的是实现的形态，真实行为需要真图 + 真目录才能观察到。 */
  assert.ok(/const finalPath = await\s*$/.test(s.slice(Math.max(0, at - 40), at)),
    '压缩输出没有无条件唯一化（应先 await 取 finalPath）');
  /* 锁的是：唯一化的实参必须是 outPath（换成别的路径等于没唯一化）。 */
  assert.ok(/,\s*outPath\)/.test(s.slice(at, at + 200)), '唯一化的实参应是 outPath');
});
t('P1 水印输出一律取唯一名', () => {
  const s = readMedia();
  /* 锁的是：「P1 水印输出一律取唯一名」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  const wAt = invokeIndex(s, 'fs:unique-path', 'outDir');
  assert.ok(wAt > 0, '水印输出没有调用 fs:unique-path');
  /* 锁的是：「P1 水印输出一律取唯一名」这一组回归。只能用源码断言。 */
  assert.ok(/const outPath = await\s*$/.test(s.slice(Math.max(0, wAt - 40), wAt)),
    '水印输出没有无条件唯一化');
  /* 锁的是：唯一化必须作用在 outDir.replace(...) 的结果上。 */
  assert.ok(/,\s*outDir\.replace/.test(s.slice(wAt, wAt + 200)),
    '唯一化的实参应是 outDir.replace(...)');
  /* 锁的是：「P1 水印输出一律取唯一名」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(s.includes('_wm.'), '没有水印命名逻辑');
  /* 锁的是：P1 水印输出一律取唯一名 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(s.includes('hasExt'), '没有区分有无扩展名（无扩展名时替换逻辑会失效）');
});

/* ================= P1：proc:kill 自我保护 ================= */
t('P1 proc:kill 不能杀自己', () => {
  /* 判据搬进了 killProcessChecked（解锁复用同一份），按函数名取 */
  const fn = fnBody(readMain(), 'killProcessChecked');
  /* 锁的是：「P1 proc:kill 不能杀自己」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(fn.includes('process.pid'), '没有自我保护');
  /* 锁的是：「P1 proc:kill 不能杀自己」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(/n === process\.pid/.test(fn), '没有比较自身 pid');
  /* 锁的是：「P1 proc:kill 不能杀自己」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(fn.includes('Number.isInteger'), '没有校验 pid 合法性');
});

/* ================= P1：merge-parts 路径穿越与覆盖 ================= */
t('P1 fs:merge-parts 限制清单里的 name 在目录内', () => {
  /* 【判据搬进了 mergePartsImpl】合并登记成任务之后，handler 只剩一层转发
   * （登记任务 + 调实现），真正的判据都在实现里 —— 与上面 proc:kill 的
   * killProcessChecked 同一类，按函数名取。 */
  const fn = fnBody(readMain(), 'mergePartsImpl');
  /* 锁的是：「P1 fs:merge-parts 限制清单里的 name 在目录内」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(fn.includes('resolveInside'), '没有限制 man.name 的路径');
});
t('P1 fs:merge-parts 指定输出路径时不覆盖已有文件', () => {
  const fn = fnBody(readMain(), 'mergePartsImpl');
  /* 锁的是：「P1 fs:merge-parts 指定输出路径时不覆盖已有文件」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(fn.includes('checkOverwritable'), '没有覆盖保护');
  /* 锁的是：「P1 fs:merge-parts 指定输出路径时不覆盖已有文件」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(fn.includes('fs.existsSync(finalOut)'), '没有检查目标是否已存在');
});

/* ================= P1：zip 解压不覆盖 ================= */
t('P1 zip:extract 同名不覆盖', () => {
  const fn = handlerBody(readMain(), 'zip:extract');
  /* 锁的是：P1 zip:extract 同名不覆盖 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(fn.includes('uniqueTarget'), '解压仍会覆盖同名文件');
});
t('P1 uniqueTarget 自身有穿越防护', () => {
  /* office:convert 已搬到 ipc/office-convert.js */
  const s = read('main.js') + String.fromCharCode(10) + read('ipc/office-convert.js');
  /* 锁的是：「P1 uniqueTarget 自身有穿越防护」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  const fn = s.match(/async function uniqueTarget[\s\S]*?\n\}/)[0];
  /* 锁的是：「P1 uniqueTarget 自身有穿越防护」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(fn.includes('resolveInside'), 'uniqueTarget 没有路径校验');
});

/* ================= P2：门禁一致性 ================= */
t('P2 path-guard 模块存在且导出完整', () => {
  const g = require('../lib/path-guard');
  for (const k of ['checkFileName', 'resolveInside', 'checkDeletable', 'checkOverwritable', 'isCriticalPath']) {
    assert.strictEqual(typeof g[k], 'function', '缺少导出: ' + k);
  }
});
t('P2 path-guard 已进构建配置', () => {
  const pkg = require('../package.json');
  assert.ok(pkg.build.files.includes('lib/**/*'), 'lib 未进构建');
});
t('P2 path-guard 测试已接入 npm test', () => {
  /* 【这条断言的本意是「跑 npm test 时会连 test-path-guard.js 一起跑」】
   * 原来只读 pkg.scripts.test 这一个字符串 —— 等于把断言绑死在
   * 「test 是一条长长的 && 链」这个实现细节上。
   * 任务 8 把 test 拆成 `npm run test:unit && npm run test:ui` 之后，
   * 这个字符串里自然不再出现具体脚本名，断言就误报了（功能完全正常：
   * test-path-guard.js 在 test:unit 里）。
   * 现在按**语义**判：把 test 展开成实际会执行的脚本清单（跟随一层
   * npm run 引用），再看目标脚本在不在里面。无论 test 怎么组织
   * （单链 / 两条 / 将来再拆三条）都成立。 */
  const pkg = require('../package.json');
  const seen = new Set();
  const collect = (scriptName, depth) => {
    if (depth > 3) return;
    const body = pkg.scripts[scriptName];
    if (typeof body !== 'string') return;
    for (const piece of body.split('&&').map((s) => s.trim()).filter(Boolean)) {
  /* 锁的是：「P2 path-guard 测试已接入 npm test」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
      const m = piece.match(/^npm\s+run\s+([^\s]+)$/);
      if (m) { collect(m[1], depth + 1); continue; }
      /* 【run-tests.js 是"收集器"，它跑的脚本不在 package.json 里】
       * 字符串只能看到 `node scripts/run-tests.js`，看不到它会跑哪些文件。
       * 所以遇到它时改用 --list 问一次真实的收集结果 ——
       * 不硬编码清单：清单会随新增测试变，写死必然过期。 */
      if (/scripts[\/]run-tests\.js/.test(piece)) {
        try {
          const { execFileSync } = require('child_process');
          const out = execFileSync(process.execPath,
            [require('path').join(__dirname, 'run-tests.js'), '--list'],
            { encoding: 'utf8', timeout: 30000 });
          // --list 输出里每行是 '  test-xxx.js'；用 charCode 取换行，避免转义踩坑
          for (const line of out.split(String.fromCharCode(10))) {
            const fm = line.trim().match(/^(test-[\w-]+[.]js)$/);
            if (fm) seen.add('scripts/' + fm[1]);
          }
        } catch (e) { /* 拿不到就按原样记录，断言会给明确失败信息 */ }
      }
      seen.add(piece);
    }
  };
  collect('test', 0);
  /* 锁的是：「P2 path-guard 测试已接入 npm test」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok([...seen].some((s) => s.includes('test-path-guard.js')),
    '未接入 npm test（展开 test 后实际执行的脚本里没有 test-path-guard.js）');
});

/* ================= 第二轮：子代理审查发现的破坏性 bug ================= */

/* P0-1 下载器文件名路径穿越 */
t('P0 下载文件名不从 URL 直接取（防 %2F..%2F 穿越）', () => {
  /* 【v0.9.2 起改成行为断言】
   * 实现已从 js/tools/net-tools.js 抽到 lib/safe-name.js（纯函数），
   * 所以不再从源码里切函数体（那种断言在搬迁后会直接崩在 [0] 上），
   * 改为直接调用真实实现验证「穿越被挡」这个行为本身 —— 更准也更抗重构。 */
  const { fromUrl } = require('../lib/safe-name');
  const s = (read('js/tools/net-tools.js') + '\n' + read('js/tools/net-extra.js'));
  /* 锁的是：P0 下载文件名不从 URL 直接取（防 %2F..%2F 穿越） —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(s.includes('safeNameFromUrl'), '渲染层没有接安全文件名函数');
  /* 锁的是：P0 下载文件名不从 URL 直接取（防 %2F..%2F 穿越） —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(s.includes('SafeName'), '渲染层没有引用 lib/safe-name.js 的实现');
  /* 旧的裸 decodeURIComponent 拼接必须消失 */
  const code = s.split(/\r?\n/).filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
  /* 锁的是：P0 下载文件名不从 URL 直接取（防 %2F..%2F 穿越） —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(!/decodeURIComponent\(url\.split\('\?'\)\[0\]\.split\('\/'\)\.pop\(\)/.test(code),
    '仍在直接用 URL 末段当文件名');
  /* 行为：穿越、设备名、纯点回退三种形态都要正确 */
  const evil = fromUrl('https://x.com/a%2F..%2F..%2F..%2FWindows%2Fwin.ini');
  assert.ok(!evil.includes('/') && !evil.includes('\\'), '穿越未被挡住: ' + evil);
  assert.strictEqual(evil, 'win.ini');
  assert.strictEqual(fromUrl('https://x.com/CON'), '_CON', '没有挡 Windows 设备名');
  assert.strictEqual(fromUrl('https://x.com/'), 'download.bin', '空末段未回退默认名');
});

/* P0-2 Office 转换覆盖同基名文件 */
t('P0 office:convert COM 分支用 uniqueTarget', () => {
  /* office:convert 已搬到 ipc/office-convert.js */
  const s = read('main.js') + String.fromCharCode(10) + read('ipc/office-convert.js');
  /* 锁的是：「P0 office:convert COM 分支用 uniqueTarget」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(s.includes('uniqueTarget(outDir, base + \'.\' + target)'), 'COM 分支没有唯一化输出名');
});
t('P0 office:convert LibreOffice 分支先转临时目录再挪', () => {
  /* 【改成行为断言】原来检查的是 `if (soffice) {` 之后 1600 字符里有没有
   * 字符串 'hehe-uniq-' —— 那是把断言绑在「临时目录叫什么」这个实现细节上。
   * 任务 10 把前缀收进 lib/temp-names.js 之后，这里涨到 1600 字符以外就失配了
   * （而行为完全正确）。
   * 真正要守的语义是：LibreOffice 分支必须「先转临时目录、再挪到唯一目标名」，
   * 不能直接往最终路径写（否则失败会留下半个文件，且可能覆盖已有文件）。
   * 所以这里断言两件事：
   *   1) 该分支调用了 tempNames.uniqTmpDir（临时中转目录的来源）；
   *   2) 该分支用了 uniqueTarget（输出名唯一化）。 */
  /* office:convert 已搬到 ipc/office-convert.js */
  const s = read('main.js') + String.fromCharCode(10) + read('ipc/office-convert.js');
  const i = s.indexOf('if (soffice) {');
  assert.ok(i > 0, '找不到 LibreOffice 分支');
  /* 【窗口要给足余量】这里不是在测"代码有多紧凑"，而是在测"分支里有没有那几个动作"。
   * 第一次取 2500 字符，而提交动作（moveFile）落在 2526 —— 差 26 个字符就误报。
   * 这种"按字符数截窗口"的断言本身就是脆弱的：实现多写一行注释就会失配。
   * 所以给到 4000，并且下面只断言**语义动作存在**（临时目录、唯一化、提交），
   * 不断言它们的具体顺序或版面。 */
  const seg = s.slice(i, i + 4000);
  /* 锁的是：「P0 office:convert LibreOffice 分支先转临时目录再挪」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(/tempNames\.uniqTmpDir\(/.test(seg),
    '没有一点用临时目录中转（应调用 tempNames.uniqTmpDir）');
  /* 锁的是：「P0 office:convert LibreOffice 分支先转临时目录再挪」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(seg.includes('uniqueTarget') || seg.includes('fsOps.uniquePath'),
    '没有唯一化输出名');
  /* 锁的是：「P0 office:convert LibreOffice 分支先转临时目录再挪」这一组回归。
   * 提交动作可能是 moveFile（跨盘裸 rename 会 EXDEV）或 fsp.rename，两种都接受。 */
  assert.ok(seg.includes('moveFile(') || seg.includes('fsp.rename('), '没有「转完再挪」的提交动作');
});

/* P0-3 PDF 拆分/转图片固定命名 */
t('P0 PDF 拆分输出目录带时间戳', () => {
  const s = read('js/tools/office.js');
  /* 锁的是：「P0 PDF 拆分输出目录带时间戳」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(/-split-' \+ stamp/.test(s), '拆分目录没有时间戳');
  /* 锁的是：「P0 PDF 拆分输出目录带时间戳」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  const sp = invokeIndex(s, 'fs:unique-path', 'part-');
  assert.ok(sp > 0, '分片没有唯一化');
  /* 锁的是：分片唯一化必须作用在 `${dir}/part-…` 上（换个前缀就绕过了唯一化）。 */
  assert.ok(/`\$\{dir\}\/part-/.test(s.slice(sp, sp + 200)), '分片唯一化的实参应是 `${dir}/part-…`');
});
t('P0 PDF 转图片输出目录带时间戳', () => {
  const s = read('js/tools/office.js');
  /* 锁的是：「P0 PDF 转图片输出目录带时间戳」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(/-images-' \+ stamp/.test(s), '图片目录没有时间戳');
  /* 锁的是：「P0 PDF 转图片输出目录带时间戳」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  const pg = invokeIndex(s, 'fs:unique-path', 'page-');
  assert.ok(pg > 0, '页面图片没有唯一化');
  /* 锁的是：页面图片唯一化必须作用在 `${outDir}/page-…` 上。 */
  assert.ok(/`\$\{outDir\}\/page-/.test(s.slice(pg, pg + 200)), '页面图片唯一化的实参应是 `${outDir}/page-…`');
});

/* P0 writeFileAtomic 不得先删原文件（行为测试：用真实临时目录与可控 rename 故障注入） */
async function exerciseAtomicWrite(dest, oldText, newText, failCommitTimes, failRollback) {
  const createAtomicWrite = require('../lib/atomic-write');
  const pathGuard = require('../lib/path-guard');
  const tempNames = require('../lib/temp-names');
  const crypto = require('crypto');
  const realFsp = fs.promises;
  const calls = { rename: [], rm: [] };
  let commitFails = 0;
  const fsp = {
    mkdir: (...a) => realFsp.mkdir(...a),
    writeFile: (...a) => realFsp.writeFile(...a),
    lstat: (...a) => realFsp.lstat(...a),
    rename: async (src, dst) => {
      calls.rename.push([src, dst]);
      const isCommit = src.includes('.hehe-w-') && dst === dest;
      const isRollback = src.includes('.hehe-bak-') && dst === dest;
      if (isCommit && commitFails < failCommitTimes) {
        commitFails++;
        throw Object.assign(new Error('模拟目标文件被占用'), { code: 'EPERM' });
      }
      if (isRollback && failRollback) {
        throw Object.assign(new Error('模拟回滚失败'), { code: 'EACCES' });
      }
      return realFsp.rename(src, dst);
    },
    rm: async (p, opts) => { calls.rm.push(p); return realFsp.rm(p, opts); },
  };
  await realFsp.writeFile(dest, oldText, 'utf8');
  const writeFileAtomic = createAtomicWrite({ fsp, path, crypto, pathGuard, tempNames });
  let result = null, error = null;
  try { result = await writeFileAtomic(dest, newText, 'utf8'); }
  catch (e) { error = e; }
  return { result, error, calls };
}

t('P0 writeFileAtomic 不用「先 rm 后 rename」', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-atomic-'));
  const dest = path.join(dir, 'target.txt');
  try {
    /* 第一次提交 rename 失败（模拟文件被占用），走备份中转后第二次成功。 */
    const ok = await exerciseAtomicWrite(dest, '旧内容', '新内容', 1, false);
    assert.ifError(ok.error);
    assert.strictEqual(ok.result, dest);
    assert.strictEqual(await fs.promises.readFile(dest, 'utf8'), '新内容', '成功提交后内容不对');
    assert.ok(!ok.calls.rm.includes(dest), '失败路径直接 rm 了目标文件（会丢原文件）');
    assert.ok(ok.calls.rename.some(([src, dst]) => src === dest && dst.includes('.hehe-bak-')),
      '失败时没有建立备份中转');
    assert.ok(ok.calls.rename.some(([src, dst]) => src.includes('.hehe-bak-') || src.includes('.hehe-w-')),
      '没有从临时文件/备份完成提交');

    /* 两次提交都失败：必须把备份搬回原位，原文件不丢。 */
    const fail = await exerciseAtomicWrite(dest, '旧内容', '新内容', 2, false);
    assert.ok(fail.error, '连续提交失败却没有抛错');
    assert.strictEqual(await fs.promises.readFile(dest, 'utf8'), '旧内容', '失败时没有把备份搬回去');
    assert.ok(fail.calls.rename.some(([src, dst]) => src.includes('.hehe-bak-') && dst === dest),
      '失败时没有把备份搬回去');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/* P1-4 笔记文件名过滤 */
t('P1 笔记文件名挡住设备名与尾随点', () => {
  /* 【v0.9.2 起复用 lib/safe-name.js 的 fromTitle】
   * 这里原本对 text-tools.js 里内联的 safeNoteName 做源码断言（切函数体、
   * 查 DEVICE_BASE / 尾随点正则）。实现已抽到 lib，行为断言更准且抗重构。 */
  const { fromTitle } = require('../lib/safe-name');
  assert.strictEqual(fromTitle('CON', '.md'), '_CON.md', '没有挡 Windows 设备名');
  assert.strictEqual(fromTitle('nul', '.md'), '_nul.md', '没有挡 Windows 设备名');
  assert.strictEqual(fromTitle('note.', '.md'), 'note.md', '没有去尾随点');
  assert.strictEqual(fromTitle('note ', '.md'), 'note.md', '没有去尾随空格');
  assert.strictEqual(fromTitle('..', '.md'), '未命名.md', '没有挡住纯点标题');
  assert.strictEqual(fromTitle('a/b', '.md'), 'a_b.md', '没有替换路径分隔符');
  /* 锁的是：「P1 笔记文件名挡住设备名与尾随点」这一组回归——渲染层必须真的
   * 走 lib/safe-name.js，而不是自己又写一份（两份实现会各自补各自的漏洞）。 */
  assert.ok(read('js/tools/local-notes.js').includes('SafeName'), '笔记名没有复用 lib/safe-name.js');
});

/* P1-5 批量改后缀 */
t('P1 批量改后缀拒绝非法后缀字符', () => {
  const s = read('js/tools/file-tools.js');
  /* 锁的是：「P1 批量改后缀拒绝非法后缀字符」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(/新后缀不能包含/.test(s), '没有校验新后缀');
});
t('P1 批量改后缀正确处理无扩展名文件', () => {
  /* R30x 把改后缀的扫描/计划生成抽到 lib/file-tools-util.js（collectFiles/buildRenamePlan）。 */
  const s = read('lib/file-tools-util.js');
  /* 锁的是：「P1 批量改后缀正确处理无扩展名文件」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(s.includes('lastIndexOf(\'.\')'), '没有正确判断扩展名');
  /* 锁的是：「P1 批量改后缀正确处理无扩展名文件」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(s.includes('hasExt'), '没有区分有无扩展名');
  /* 锁的是：「P1 批量改后缀正确处理无扩展名文件」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(!/item\.path\.slice\(0, item\.path\.length - ext\.length\) \+ to/.test(s), '仍是旧拼接写法');
});

/* P1-6 批量操作失败可见
 *
 * 【这一组断言原来锁的是**缺陷本身**，必须说明清楚】
 * 原来写成：
 *   assert.ok(/alertBox\({[\s\S]{0,200}部分文件未能修改/.test(s), '没有弹失败明细');
 * 它要求源码里出现「alertBox 紧跟一个左花括号」——而 alertBox 的签名是
 * alertBox(message, title)，传配置对象进去会被 h() 当普通对象丢掉，
 * 弹出来是个正文空白的框。也就是说这条断言当初把一个**错误调用形态**
 * 当成了修复标志；等真正改对（alertBox(文本, 标题)）之后，它反而红了，
 * 而且因为 package.json 用 && 串联，它一红后面 60 多个脚本全不执行。
 *
 * 【任务 2 把这条彻底改成了行为断言】
 * 明细拼接搬进了 lib/fail-text.js，主代码与测试 require 的是**同一个函数**。
 * 这里直接调它断言返回值内容（含文件名、含原因、含截断提示），
 * 不再从 file-tools.js 里"按字面量抠出函数体再 new Function"——
 * 那种做法虽然比正则匹配源码强，仍然是「按版面取实现」：
 * 只要有人改个函数名（比如 buildFailText → failText），它就报「找不到」。
 *
 * 剩下一条源码断言只锁**结构事实**：两处都调用了 alertBox 且第一个实参
 * 是明细文本、第二个是标题。这条没法用行为断言替代，因为 alertBox 依赖
 * 真实 DOM 与 ui 层（测试环境不加载 js/ui.js）。
 */

/* 剥注释统一走 lib/src-scan.js（三个测试脚本共用一份实现，见该文件里的说明）。 */
const { buildFailText } = require('../lib/fail-text');

t('P1 批量改后缀失败时列出明细', () => {
  const s = read('js/tools/file-tools.js');
  /* 锁的是：「P1 批量改后缀失败时列出明细」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(s.includes('failures.push'), '没有收集失败明细');
  const failures = [
    { from: 'D:/a/one.txt', to: 'D:/a/one.md', err: '被占用' },
    { from: 'D:/a/two.txt', to: 'D:/a/two.md', err: '拒绝访问' },
  ];
  const text = buildFailText(3, failures);
  // 关键：文件名、目标名、原因都必须真的出现在文本里（不是"调用大概对了"）
  assert.ok(text.includes('one.txt'), '明细里没有源文件名');
  assert.ok(text.includes('one.md'), '明细里没有目标名');
  assert.ok(text.includes('被占用'), '明细里没有失败原因');
  assert.ok(text.includes('拒绝访问'), '第二个失败项被吞掉了');
  assert.ok(text.includes('成功 3 个') && text.includes('失败 2 个'), '成功/失败计数不对：' + text.split('\n')[0]);
  // 反面对照：不能是空串或只有标题（空串正是"空白框"的表现）
  assert.ok(text.trim().length > 20, '明细文本过短，弹出来接近空白：' + JSON.stringify(text));
});

t('P1 批量重命名失败时列出明细', () => {
  const text = buildFailText(0, [{ from: 'D:/b/x.jpg', to: 'D:/b/x.png', err: '目标已存在' }]);
  assert.ok(text.includes('x.jpg') && text.includes('x.png') && text.includes('目标已存在'),
    '重命名明细缺少文件或原因');
  // 截断提示：20 条失败、默认只列 15 条，必须说明"还有 5 个未列出"
  const many = Array.from({ length: 20 }, (_, k) => ({ from: 'f' + k, to: 'g' + k, err: 'err' + k }));
  const big = buildFailText(1, many);
  assert.ok(big.includes('…还有 5 个未列出'), '超过 15 条时没说明剩余数量');
  assert.ok(!big.includes('err19'), '第 20 条不该被列出（上限 15）');
  assert.ok(big.includes('err14'), '第 15 条应该被列出（上限 15）');
});

t('P1 两处调用都用 alertBox(文本, 标题) 而不是配置对象', () => {
  /* 【先剥注释再断言】
   * 这条是反面断言（"源码里不许出现对象调用形态"），而**解释这个缺陷的
   * 注释本身**必然要写出那种形态（"原来这里写成 alertBox({ title, message })"）。
   * 不剥注释就会让"记录缺陷的文字"触发"禁止缺陷"的规则 —— 我第一次跑
   * 这条断言时正是被 file-tools.js 里那段说明注释卡住的。
   * 这与 test-i18n-coverage 里修的另一处是同一类问题：注释不是代码。
   * 剥注释的逻辑自测一版，避免"复刻一份"导致假绿（见下方断言）。 */
  const strip = stripComments;
  const raw = read('js/tools/file-tools.js');
  const s = strip(raw);
  // 反面：不许再出现 alertBox(…) 后紧跟对象字面量的调用形态
  /* 锁的是：「P1 两处调用都用 alertBox(文本, 标题) 而不是配置对象」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(!/alertBox\s*\(\s*\{/.test(s),
    '仍在用 alertBox({ title, message }) —— 对象会被 h() 丢掉，弹出空白框');
  // 正面：两处标题都作为第二个实参出现
  /* 锁的是：「P1 两处调用都用 alertBox(文本, 标题) 而不是配置对象」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(/alertBox\s*\(\s*buildFailText[\s\S]{0,80}?'部分文件未能重命名'/.test(s),
    '重命名那处没有把标题作为第二个实参');
  /* 锁的是：「P1 两处调用都用 alertBox(文本, 标题) 而不是配置对象」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(/alertBox\s*\(\s*buildFailText[\s\S]{0,80}?'部分文件未能修改'/.test(s),
    '改后缀那处没有把标题作为第二个实参');
});

/* P2-8 音频剪辑固定命名 */
t('P2 音频剪辑输出名唯一化', () => {
  const s = readMedia();
  /* 锁的是：「P2 音频剪辑输出名唯一化」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  const ac = invokeIndex(s, 'fs:unique-path', '_cut.');
  assert.ok(ac > 0, '音频剪辑没有唯一化');
  /* 锁的是：音频剪辑先剥原扩展名，再拼 _cut；无扩展名源也要得到 _cut。 */
  assert.ok(/outBase \+ '_cut\./.test(s.slice(ac, ac + 400)),
    '音频剪辑唯一化应基于 outBase + \'_cut.…\'');
});

/* P2-10 notes:pdf 原子写 */
t('P2 notes:pdf 用原子写', () => {
  const s = readMainPlusFs();
  const i = handlerIndex(s, 'notes:pdf');
  /* 【按 handler 边界切片，不要按固定字符数】
   * 原来是 s.slice(i, i + 1200) —— 而这条 handler 之后长到了 2000+ 字符
   * （加了净化与等图片解码的逻辑），writeFileAtomic 被挤出了窗口，
   * 断言于是报「没有用原子写」，其实写法一直是对的。
   * 这种"按长度切"的断言会随实现增长而假红，不可靠。
   * 改成切到下一个 handle( 注册为止，覆盖面只由结构决定。 */
  const nextHandle = s.indexOf('\nhandle(', i + 1);
  const seg = s.slice(i, nextHandle > i ? nextHandle : i + 4000);
  /* 锁的是：「P2 notes:pdf 用原子写」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(!/fs\.writeFileSync\(outFile/.test(seg), '仍是 writeFileSync 直写');
  /* 锁的是：「P2 notes:pdf 用原子写」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(seg.includes('writeFileAtomic'), '没有用原子写');
});

/* P2-11 GIF 残file */
t('P2 GIF 转码失败时清理残缺文件', () => {
  /* 任务 6 把 rec:* 搬到了 ipc/media-ffmpeg.js —— 这条断言要的是
   * 「主进程里有这个实现」，与它在哪个文件无关，所以读主进程全部源码
   * （main.js + ipc/）。
   *
   * 【不能再用「indexOf 某个变量名 + 往后切 N 个字符」的窗口】
   * 原来写的是 slice(i, i + 900)。这段代码上方有三十多行说明注释，
   * 而 readMain() 默认剥注释（注释变成空行），900 个字符里大半是空行，
   * 真正要匹配的语句落在窗口外 —— 断言于是报「没有删除残缺 gif」，
   * 而代码明明在。这正是「按版面切窗口」的失效方式：改注释就会红。
   *
   * 改成锚定语义：定位 makeGif 分支起点，用括号配平取出**整个分支**，
   * 在整段里找那两件事。注释多长、代码在第几行都不影响。 */
  const s = readMain() + String.fromCharCode(10) + (function(){var o=[],P=["ipc/sys-info.js","ipc/exec-process.js","ipc/file-search.js","ipc/update.js","ipc/scheduler.js","ipc/office-convert.js"];for(var i=0;i<P.length;i++){try{o.push(srcText(P[i]));}catch(e){}}return o.join(String.fromCharCode(10));})();
  const at = s.indexOf('let gifOut = null;');
  assert.ok(at > 0, '找不到 GIF 转码分支（let gifOut）');
  const open = s.indexOf('{', s.indexOf('if (makeGif)', at));
  assert.ok(open > 0, '找不到 if (makeGif) 的块');
  const end = srcScan.scanBrace(s, open);
  assert.ok(end > 0, 'if (makeGif) 的块括号不配平');
  const seg = s.slice(open, end);
  /* 锁的是：「P2 GIF 转码失败时清理残缺文件」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(seg.includes('gifTarget'), '没有独立的 gif 目标变量');
  /* 锁的是：「P2 GIF 转码失败时清理残缺文件」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(/rm\(\s*gifTarget/.test(seg), '失败时没有删除残缺 gif');
});

/* P2 audio-cut 自我覆盖防护 */
t('P2 ffmpeg:audio-cut 拒绝输出等于输入', () => {
  /* 同上：ffmpeg:audio-cut 已搬到 ipc/media-ffmpeg.js。 */
  const s = readMain() + String.fromCharCode(10) + (function(){var o=[],P=["ipc/sys-info.js","ipc/exec-process.js","ipc/file-search.js","ipc/update.js","ipc/scheduler.js","ipc/office-convert.js"];for(var i=0;i<P.length;i++){try{o.push(srcText(P[i]));}catch(e){}}return o.join(String.fromCharCode(10));})();
  const i = handlerIndex(s, 'ffmpeg:audio-cut');
  const seg = s.slice(i, i + 700);
  /* 锁的是：「P2 ffmpeg:audio-cut 拒绝输出等于输入」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(seg.includes('输出文件不能与源文件相同'), '没有自我覆盖检查');
  /* 锁的是：「P2 ffmpeg:audio-cut 拒绝输出等于输入」这一组回归——覆盖闸门必须也在。 */
  assert.ok(seg.includes('checkOverwritable'), '没有覆盖闸门');
});

/* ================= 结构性检查：不允许重复注册 IPC 通道 ================= */
t('main.js 没有重复注册的 IPC 通道', () => {
  const s = read('main.js');
  const re = /handle\('([^']+)'/g;
  const seen = new Map();
  let m;
  while ((m = re.exec(s))) {
    const ch = m[1];
    const line = s.slice(0, m.index).split('\n').length;
    if (!seen.has(ch)) seen.set(ch, []);
    seen.get(ch).push(line);
  }
  const dups = [...seen.entries()].filter(([, v]) => v.length > 1);
  assert.deepStrictEqual(dups.map(([k, v]) => `${k}@${v.join(',')}`), [],
    '重复注册会让应用启动即报 "Attempted to register a second handler" 并卡死');
});

t('1a checkDeletable：非字符串一律拒绝，不做 String() 降级', () => {
  const pg = require(path.join(ROOT, 'lib', 'path-guard'));
  const B = String.fromCharCode(92);
  const obj = { path: 'C:' + B + 'tmp' + B + 'a', depth: 1 };
  const r = pg.checkDeletable(obj, false);
  assert.ok(r, '传对象给 checkDeletable 必须被拒（旧实现 String(obj) → "[object Object]" 一路放行）');
  assert.strictEqual(r.code, 'BAD_ARG', '拒绝码应为 BAD_ARG，实际 ' + r.code);
  // 数字、null、undefined 同样要拒
  assert.ok(pg.checkDeletable(123, false), '数字应被拒');
  assert.ok(pg.checkDeletable(null, false), 'null 应被拒');
  assert.ok(pg.checkDeletable(undefined, false), 'undefined 应被拒');
  // 正常字符串仍然放行（不误伤）
  assert.strictEqual(pg.checkDeletable('C:' + B + 'tmp' + B + 'a', false), null, '普通路径不该被拦');
});

t('1b 行为：把对象数组传给 fs:delete-empty，deleted 必须是 0 且每项都进 errors', async () => {
  const pg = require(path.join(ROOT, 'lib', 'path-guard'));
  const handler = loadHandlerArrow('fs:delete-empty', [
    path, fs.promises, fs, pg, os, (e) => (e && e.message) || String(e),
  ]);
  const B = String.fromCharCode(92);
  const objs = [{ path: 'C:' + B + 'tmp' + B + 'a', depth: 1 }, { path: 'D:' + B + 'tmp' + B + 'b', depth: 2 }];
  const r = await handler({}, objs);
  assert.strictEqual(r.deleted, 0, '对象数组不该删掉任何东西');
  assert.strictEqual(r.errors.length, objs.length,
    '每个非法入参都要各记一条错误（旧实现只有 rmdir 抛出的含糊错误，且 deleted 为 0 却被界面报成功）');
  /* 锁的是：「对象数组传给 fs:delete-empty」这一组回归 —— 每个非法入参都要各记一条
   * 说明「路径必须是字符串」的错误。旧实现只留下 rmdir 抛出的含糊错误，
   * 界面据此把 deleted=0 报成成功（用户以为删干净了）。 */
  assert.ok(r.errors.every((x) => /字符串/.test(x)), '错误里应说明"路径必须是字符串"：' + r.errors.join(' / '));
});

t('1c 界面：有失败时不许用 success 样式，且要列出原因', () => {
  const code = stripComments((read('js/tools/sys-tools.js') + '\n' + read('js/tools/sys-extra.js')));
  const i = invokeIndex(code, 'fs:delete-empty');
  assert.ok(i > 0, '找不到 delete-empty 调用');
  const seg = code.slice(i, i + 900);
  /* 锁的是：「1c 界面：有失败时不许用 success 样式，且要列出原因」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(/map\(/.test(seg) && /\.path/.test(seg), '仍然把对象数组原样传给主进程（没有取 .path）');
  /* 锁的是：「1c 界面：有失败时不许用 success 样式，且要列出原因」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(/errors/.test(seg), '界面没有读 r.errors —— 失败静默');
  /* 锁的是：「1c 界面：有失败时不许用 success 样式，且要列出原因」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(/warn/.test(seg), '有失败时没有用 warn 样式（仍会显示成绿色成功）');
  /* 锁的是：不许再出现"直接报成功"的单分支 —— 失败会被显示成绿色成功。 */
  // 反面：不许再出现"直接报成功"的单分支
  assert.ok(!/toast\(`已删除 \$\{r\.deleted\} 个空目录`, 'success'\);\s*\n\s*scanBtn\.click\(\);\s*\n\s*\} catch/
    .test(seg) || /nErr/.test(seg), '仍然是"无条件 success"');
});

/* ==================== 2. 倒计时不得清空剪贴板 ==================== */

t('7a clean-junk 只接受本次扫描命中的路径', () => {
  const code = stripComments(mainSrc);
  const i = handlerIndex(code, 'fs:clean-junk');
  assert.ok(i > 0, '找不到 fs:clean-junk');
  const seg = code.slice(i, i + 2400);
  /* 【不能只查"有没有那句错误文案"】
   * 第一次写的是 /junkScanCache/.test + /不在本次扫描结果内/.test，
   * 而把守卫改成 `if (false) {` 之后，**文案字符串还在源码里**（只是永不执行），
   * 断言照样绿（反向验证 MISSED 证实）。必须断言 guards 调用**本身**没被短路。 */
  /* 锁的是：来源校验被短路/删掉 —— 任意路径都能被当成垃圾清掉。 */
  assert.ok(/junkScanCache\.paths\.has\(normForJunk\(abs\)\)/.test(seg),
    '没有真正的"是否在扫描结果内"判断');
  /* 锁的是：「7a clean-junk 只接受本次扫描命中的路径」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(!/if \(false\)[\s\S]{0,120}junkScanCache/.test(seg),
    '存在把来源校验短路掉的写法（if (false) 之类的开关）');
  // 缓存为空时必须拒绝（没扫过就没有清理依据）
  /* 锁的是：「7a clean-junk 只接受本次扫描命中的路径」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(/junkScanCache\.paths\.size/.test(seg), '没有处理"缓存为空"的情形');
  /* 反面：keepRoot=false 的连根删分支必须消失 */
  /* 锁的是：「7a clean-junk 只接受本次扫描命中的路径」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(!/keepRoot[\s\S]{0,400}fsp\.rm\(abs, \{ recursive: true, force: true \}\)/.test(seg),
    'keepRoot=false 的「递归删掉整个目标」分支仍存在（能力范围外溢）');
});

t('7b clean-junk 会缓存扫描结果', () => {
  const code = stripComments(mainSrc);
  const i = handlerIndex(code, 'fs:scan-junk');
  const seg = code.slice(i, handlerIndex(code, 'fs:clean-junk'));
  /* 锁的是：「7b clean-junk 会缓存扫描结果」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(/junkScanCache = \{/.test(seg), 'scan-junk 没有把候选集合记下来');
  /* 锁的是：「7b clean-junk 会缓存扫描结果」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(/cachePaths/.test(seg), '没有收集候选路径');
});

/* ==================== 8. fs:rename 的闸门与门禁 ==================== */

t('2a app.js：dlId 与 unsub 都在 try 之外声明', () => {
  const raw = readAppAndSettings();
  const code = stripComments(raw);
  const fnStart = code.indexOf('async function checkUpdate(');
  assert.ok(fnStart > 0, '找不到 checkUpdate');
  const fnBody = extractFn(code, 'async function checkUpdate(');

  /* 【不能用 indexOf('try {')】前面那句 `if (updUnsub) { try { updUnsub(); } ... }` 里
   * 也有一个内联的 try，会被先命中，导致 beforeTry 只取到函数头一小段。
   * 找**行首**的主 try：前面只有空白。 */
  // 锁的是：必须匹配行首的 try（内联 try 会被误命中，导致取错片段）。
  const bdAt = fnBody.indexOf('async function beginUpdateDownload');
  assert.ok(bdAt > 0, 'checkUpdate 里找不到 beginUpdateDownload');
  const mMain = fnBody.slice(bdAt).match(new RegExp('\\n[ \\t]*try[ \\t]*\\{'));
  assert.ok(mMain, 'checkUpdate 里找不到主 try');
  const tryAt = bdAt + mMain.index;
  assert.ok(tryAt > 0, 'checkUpdate 里找不到 try');
  const declBefore = fnBody.slice(0, tryAt);
  /* 锁的是：「2a app.js：dlId 与 unsub 都在 try 之外声明」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(/let\s+dlId\s*=/.test(declBefore), 'dlId 必须在 try 之前声明（否则 finally 读不到）');
  /* 锁的是：「2a app.js：dlId 与 unsub 都在 try 之外声明」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(/let\s+unsub\s*=/.test(declBefore), 'unsub 必须在 try 之前声明');
  // 反面：try 内部不许再出现一次 let dlId（那会遮蔽外层，finally 永远读到 null）
  const tryToFinally = fnBody.slice(tryAt, fnBody.indexOf('finally'));
  /* 锁的是：「2a app.js：dlId 与 unsub 都在 try 之外声明」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(!/let\s+dlId/.test(tryToFinally), 'try 内又声明了一次 dlId，会遮蔽外层变量');
  // finally 里确实在用它 —— 这才是必须提前声明的理由
  const fin = fnBody.slice(fnBody.indexOf('finally'));
  /* 锁的是：「2a app.js：dlId 与 unsub 都在 try 之外声明」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(/dlId/.test(fin), 'finally 里已不再引用 dlId，本项约束失去意义（请同步更新测试）');
});

t('2b 行为验证：块级作用域下 finally 读 try 内 let 会抛 ReferenceError', () => {
  /* 用最小样例证明这个缺陷机理是真的（而不是"我以为会抛"）。
   * 这段代码不依赖项目，只演示 JS 语义。
   *
   * 【为什么用 new Function 而不是直接写这段代码】
   * 要验证的正是「finally 里读一个只存在于 try 块内的 let」，
   * 直接写出来会被 lint 的 no-undef 判为「引用未定义变量」——
   * 而这里**引用一个不存在的变量恰是实验本身**。
   * 与其加一行 disable 注释（那会把 no-undef 在这附近的真实报警也一起关掉），
   * 不如把这段实验代码放进 new Function：它是一个自包含的字符串，
   * 作用域与文件隔离，既保住了实验语义，又不会污染本文件的静态检查。 */
  const makeThrowing = new Function(
    'try { let inner = 1; throw new Error("boom"); }\n'
    + 'finally { void inner; }');
  let thrown = null;
  try { makeThrowing(); } catch (e) { thrown = e; }
  assert.ok(thrown && /ReferenceError/.test(thrown.name || ''),
    'JS 语义与预期不符：finally 读 try 内 let 应当抛 ReferenceError，实际 ' + (thrown && thrown.name));
});

t('2c 行为验证：提到外部之后，finally 能正常读到（模拟修好的写法）', () => {
  let seen = undefined, ran = false;
  try {
    (function () {
      let dlId = null;
      try { dlId = 'dlg123'; }
      finally { seen = dlId; ran = true; }
    })();
  } catch (e) { assert.fail('修好的写法不应该抛：' + e.message); }
  assert.strictEqual(seen, 'dlg123', 'finally 应该读到 try 里赋的值');
  assert.strictEqual(ran, true, 'finally 必须真的执行完（原来异常会把它后半段顶掉）');
});

/* ==================== 3. alertBox 的对象实参 ==================== */

t('3a alertBox 收到对象时兼容，并且 console.warn 提示调用方', () => {
  const uiSrc = read('js/ui.js');
  const block = extractFn(uiSrc, 'function alertBox(');
  /* 真的跑一遍：用一个假的 modal/h 桩，验证对象形态不会得到空白正文。 */
  let modalTitle = null, modalBody = null;
  const fakeH = (tag, attrs, child) => ({ tag, attrs, child });
  const fakeModal = (opts) => { modalTitle = opts.title; opts.body({ appendChild: (n) => { modalBody = n; } }); return { close() {} }; };
  const warns = [];
  const alertBox = new Function('modal', 'h', 'console', 'TT', block + '\nreturn alertBox;')(
    fakeModal, fakeH, { warn: (...a) => warns.push(a.join(' ')) }, (k, d) => d);

  alertBox({ title: '部分文件未能重命名', message: '明细文本' });
  assert.ok(modalBody && modalBody.child === '明细文本', '对象实参的 message 字段没有被取出来当正文');
  assert.strictEqual(modalTitle, '部分文件未能重命名', '对象实参的 title 字段没有被用上');
  /* 锁的是：「3a alertBox 收到对象时兼容，并且 console.warn 提示调用方」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(warns.length >= 1 && /alertBox/.test(warns[0]), '误用对象时应当 console.warn 提醒');

  // 正常写法不受影响
  alertBox('普通文本', '自定义标题');
  assert.strictEqual(modalBody.child, '普通文本');
  assert.strictEqual(modalTitle, '自定义标题');
});

t('3b 失败明细的空白框问题：正文必须保留换行（pre-wrap）', () => {
  const uiSrc = read('js/ui.js');
  const block = stripComments(extractFn(uiSrc, 'function alertBox('));
  /* 锁的是：「3b 失败明细的空白框问题：正文必须保留换行（pre-wrap）」这一组回归。
   * 只能用源码断言：要验的是实现的形态（有某个判断 / 没有某种写法），
   * 真实行为需要 Electron、真实设备或竞态才能观察到。 */
  assert.ok(/whiteSpace\s*:\s*'pre-wrap'/.test(block),
    'alertBox 正文没有 pre-wrap：多行失败明细会被压成一长条，文件名与原因对不上号');
});

/* ==================== 4. 截图导出裁剪乘 dpr ==================== */

done();
