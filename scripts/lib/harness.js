'use strict';
/* 测试公共骨架。
 *
 * ============ 这个文件存在的原因 ============
 * 84 个测试脚本里有 34 个各自定义了一份 `function t(name, fn)`，
 * 内容几乎相同（try/catch + pass/fail 计数），却复制了 34 遍。
 *
 * ============ 两条必须守住的契约 ============
 * 1) **输出格式逐字不变**
 *    CI 的 .github/workflows/ci.yml 靠 `grep -E '^(FAIL|SKIP) '` 抓失败行做
 *    annotation。所以 PASS/FAIL 前后的空格数不能统一：
 *    · 绝大多数脚本是 `'PASS  '` / `'FAIL  ' + name + '  -> ' + msg`（双空格）
 *    · 少数脚本（test-aux-windows-csp / test-round9-fixes / test-round15-fixes
 *      等）原本用 `' -> '`（单空格）
 *    迁移时**逐字保留**，由调用方通过 failSep 指定。
 *
 * 2) **输出顺序不变**
 *    原项目的 t() 有两种执行模型，顺序行为**本来就不同**，不能强行统一：
 *      · deferred   —— 同步用例当场打印；异步用例收集起来，done() 时才跑。
 *                     于是异步用例的 PASS 都堆在末尾（原 test-round9/10/11
 *                  /12、test-links、test-round13/14/15 都是这个形态）
 *      · sequential —— 所有用例按注册顺序串行（原 test-link-read-memory 形态）
 *    迁移前的输出顺序必须原样保持，否则逐字对比失效、也让人误以为少了用例。
 *
 * ============ 源码断言的规矩（给后来者）============
 * 这个项目里有很多「读源码 + 正则匹配」的断言。它们脆弱得很：
 * 改动实现、调整注释、重排版面都可能让断言的**字面**失配，
 * 而功能其实是对的 —— 历史上已经有 3 次 CI 中断就是这么来的
 * （ffba977、1c10a8d，以及 round12-③ 那次）。
 *
 * 所以：**能写成行为断言的，一律写成行为断言**（跑真实现、断言返回值）。
 * 只有在「确实无法用行为验证」时才退回源码断言，并且必须在该条断言旁
 * 写清三点：
 *   1) 锁的是哪个历史回归（不是"我觉得这样写更好"）；
 *   2) 为什么不能用行为断言替代（例如断言的是"某个 API 被调用了"、
 *      而该 API 在测试环境里无法真实执行）；
 *   3) 匹配串尽量锚定**语义**而不是版面（用 stripComments 先剥注释、
 *      用 lastIndexOf 配窗口，而不是 `\n\s+` 这类版面语法）。
 * 做不到这三点的源码断言，应改成行为断言或直接删除。
 *
 * ============ 用法 ============
 *   const { t, done } = require('./lib/harness');            // deferred + 双空格
 *   const { t, done } = createSuite({ failSep: ' -> ' });     // 单空格
 *   const { t, done } = createSuite({ order: 'sequential' }); // 按注册顺序
 *   t('名字', () => { ... });        // 同步
 *   t('名字', async () => { ... });  // 异步
 *   done();                          // 打印结果并 process.exit
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');

/* 旧的行为测试会把工具里的函数抠出来用 new Function / vm 执行为独立作用域；
 * 迁移到 TT 后它们不在真实页面的脚本上下文里，补一份直通中文的测试桩，
 * 避免每个测试各自重复声明（真实双语行为仍由 test-tool-i18n / e2e 覆盖）。 */
if (typeof global.T !== 'function') global.T = (zh, vars) => String(zh).replace(/\{(\w+)\}/g, (m, k) => (vars && Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m));
if (typeof global.TT !== 'function') global.TT = (domain, zh, vars) => global.T(zh, vars);

/* ============ 手跑单个测试时也把 TEMP 挪进工作区 ============
 * 走 `npm test` 时 run-tests.js 已经设好了；但开发时经常直接
 * `node scripts/test-xxx.js`，那条路径没有 run-tests 参与，
 * %TEMP% 仍会被安全软件拦（Chromium 子进程写结果文件报 EPERM）。
 * harness 是所有测试的公共 require，在这里补一次最省事、不会漏。
 * 【只在 Node 主进程里生效】它影响的是随后 spawn 的子进程环境。 */
if (!process.env.HEHE_TEST_TMP_READY) {
  const tmp = path.join(ROOT, '.tmp-testrun-' + process.pid);
  try {
    fs.mkdirSync(tmp, { recursive: true });
    process.env.TEMP = tmp;
    process.env.TMP = tmp;
    process.env.HEHE_TEST_TMP_READY = '1';
    process.on('exit', () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {} });
  } catch (e) { /* 建不了就保持原样，让失败如实暴露 */ }
}

const srcScan = require(path.join(ROOT, 'lib', 'src-scan'));

/* 读项目内源码。默认剥注释 —— 源码断言几乎都要在"没有注释干扰"的文本上做，
 * 否则注释里出现的代码片段会被误判（round14 那次 stripComments 被正则带偏，
 * 就是同类问题的放大版）。需要原始文本时传 { raw: true }。 */
function unwrapToolT(text) {
  let out = '', i = 0;
  while (i < text.length) {
    const idx = text.indexOf('T(', i);
    if (idx < 0) { out += text.slice(i); break; }
    const prev = idx > 0 ? text[idx - 1] : '';
    if (prev && /[\w$.]/.test(prev)) { out += text.slice(i, idx + 2); i = idx + 2; continue; }
    let j = idx + 2;
    while (j < text.length && /\s/.test(text[j])) j++;
    const q = text[j];
    if (q !== "'" && q !== '"') { out += text.slice(i, idx + 2); i = idx + 2; continue; }
    let k = j + 1, endLit = -1;
    while (k < text.length) {
      if (text[k] === '\\') { k += 2; continue; }
      if (text[k] === q) { endLit = k; break; }
      if (text[k] === '\n') break;
      k++;
    }
    if (endLit < 0) { out += text.slice(i, idx + 2); i = idx + 2; continue; }
    /* 只展开 TT 风格的 T('原文') / T('原文', { 占位 })；
     * scheduled-backup 有自己的双参数 T('中文', 'English')，不能动。 */
    let after = endLit + 1;
    while (after < text.length && /\s/.test(text[after])) after++;
    if (text[after] === ',') {
      let b = after + 1;
      while (b < text.length && /\s/.test(text[b])) b++;
      if (text[b] !== '{') { out += text.slice(i, idx + 2); i = idx + 2; continue; }
    } else if (text[after] !== ')') {
      out += text.slice(i, idx + 2); i = idx + 2; continue;
    }
    let p = idx + 1, depth = 0, state = '';
    for (; p < text.length; p++) {
      const c = text[p];
      if (state) { if (c === '\\') { p++; continue; } if (c === state) state = ''; continue; }
      if (c === "'" || c === '"' || c === '`') { state = c; continue; }
      if (c === '(' || c === '[' || c === '{') depth++;
      else if (c === ')' || c === ']' || c === '}') { depth--; if (depth === 0) break; }
    }
    if (depth !== 0) { out += text.slice(i, idx + 2); i = idx + 2; continue; }
    out += text.slice(i, idx) + text.slice(j, endLit + 1);
    i = p + 1;
  }
  return out;
}

/* CSS 入口可能用 @import 拆成多个分片；测试读取时展开成等价的完整样式文本，
 * 这样源码断言仍然针对「用户最终看到的样式」而不是入口里的几行导入。 */
function expandCssImports(absFile, seen) {
  const text = fs.readFileSync(absFile, 'utf8').replace(/\r\n/g, '\n');
  if (!absFile.endsWith('.css') || text.indexOf('@import') < 0) return text;
  const visited = seen || new Set([absFile]);
  return text.replace(/^[ \t]*@import\s+url\(\s*["']?([^"')]+)["']?\s*\)\s*;[ \t]*$/gm, (line, rel) => {
    const child = path.resolve(path.dirname(absFile), rel.trim());
    if (!fs.existsSync(child) || visited.has(child)) return line;
    visited.add(child);
    return expandCssImports(child, visited).replace(/\s*$/, '\n');
  });
}

/* 拆分模块的伴生源码：测试仍按原入口文件读取时，把纯逻辑/独立工具分片拼回同一逻辑单元。 */
const COMPANION_FILES = {
  'lib/power-gate.js': 'lib/power-gate-parse.js',
  'lib/settings-panel.js': 'lib/settings-sections.js',
  'js/super-drop.js': 'js/super-drop-parts.js',
  'ipc/dir-acl-links.js': 'ipc/dir-acl-links-helpers.js',
  'js/ui.js': 'js/ui-files.js',
  'ipc/fs-ops.js': ['ipc/fs-ops-junk.js', 'ipc/fs-ops-crypt.js', 'ipc/fs-ops-split.js', 'ipc/fs-ops-dedupe.js'],
};
const COMPANION_MARKER = '/* @@companion */';
function readCompanion(rel) {
  const p = path.join(ROOT, rel);
  if (!fs.existsSync(p)) return '';
  return '/* ---- ' + rel + ' ---- */\n' + fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
}
function expandCompanionText(abs, text) {
  const rel = path.relative(ROOT, abs).replace(/\\/g, '/');
  const extra = COMPANION_FILES[rel];
  if (!extra) return text;
  const extras = Array.isArray(extra) ? extra : [extra];
  if (text.includes(COMPANION_MARKER)) {
    return text.replace(COMPANION_MARKER, extras.map(readCompanion).filter(Boolean).join('\n'));
  }
  const p = path.join(ROOT, extras[0]);
  if (!fs.existsSync(p)) return text;
  return text + '\n/* ---- ' + extras[0] + ' ---- */\n' + fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
}

function readSrc(relPath, opts) {
  if (String(relPath).replace(/\\/g, '/') === 'main.js' && !(opts && opts.fileOnly)) return readMain(opts);
  const abs = path.isAbsolute(relPath) ? relPath : path.join(ROOT, relPath);
  /* 统一成 LF：Windows runner 检出源码时可能把换行转成 CRLF，而测试断言按仓库里的 LF 书写；
   * 不归一化会让同一份代码在本机全绿、在英文/Windows CI 上整批失败（R338 实证 5 个测试）。 */
  const text = /\.css$/i.test(abs) ? expandCssImports(abs) : fs.readFileSync(abs, 'utf8').replace(/\r\n/g, '\n');
  const full = (opts && opts.fileOnly) ? text : expandCompanionText(abs, text);
  if (opts && opts.raw) return full;
  const clean = srcScan.stripComments(full);
  /* 源码断言按迁移前的字面形态匹配：T('原文') 视为 '原文'（仅测试读取时展开）。 */
  return (opts && opts.keepT) ? clean : unwrapToolT(clean);
}

/* 读非代码资源或需要保留原文的文件（CSS/HTML/配置等），不做注释剥离与 T() 展开。 */
function readText(relPath) {
  if (String(relPath).replace(/\\/g, '/') === 'main.js') return readMain({ raw: true });
  const abs = path.isAbsolute(relPath) ? relPath : path.join(ROOT, relPath);
  return /\.css$/i.test(abs) ? expandCssImports(abs) : expandCompanionText(abs, fs.readFileSync(abs, 'utf8').replace(/\r\n/g, '\n'));
}

/* 测试源码读取缓存：同一进程里同一文件/同一选项只读盘一次。
 * 测试只把返回值当只读文本，缓存不改变语义，但减少重复读盘与剥注释。
 * 新测试优先写行为断言；仍需读源码时统一走 srcText()。 */
const _srcCache = new Map();
function srcText(relPath, opts) {
  const key = relPath + '|' + (opts && opts.raw ? 'r' : '') + (opts && opts.keepT ? 'k' : '');
  if (_srcCache.has(key)) return _srcCache.get(key);
  const value = readSrc(relPath, opts);
  _srcCache.set(key, value);
  return value;
}

/**
 * 读「一个逻辑单元可能散落在多个文件里」的全部源码。
 *
 * 【为什么需要它】任务 9 把 js/tools/media.js（1803 行、16 个工具）拆成了
 * js/tools/media/*.js 的 17 个文件。原来有 11 个测试脚本按**固定路径**
 * 读 media.js 做源码断言，拆完就会全部报「文件不存在」——
 * 而它们要验的是「媒体工具里有没有某个实现」，这个语义与文件数无关。
 *
 * 所以这些断言改成 readTree('js/tools/media')：把整个目录拼起来再断言。
 * 拼起来的文本里，原来单文件内的断言（函数定义、某段逻辑）照样成立。
 *
 * 一个要注意的地方：**跨文件的顺序断言会失效**。例如原来断言
 * 「A 出现在 B 之前」，拆到两个文件后拼接顺序取决于目录遍历顺序 ——
 * 这类断言不能直接用 readTree，要么按明确文件顺序读，要么改成行为断言。
 *
 * @param {string} relDir 相对项目根的目录
 * @param {object} [opts] 同 readSrc（raw 保留原始文本）
 * @returns {string} 该目录下所有 .js 文件按文件名排序拼接后的文本
 */
function readTree(relDir, opts) {
  const abs = path.isAbsolute(relDir) ? relDir : path.join(ROOT, relDir);
  const names = fs.readdirSync(abs).filter((n) => n.endsWith('.js')).sort();
  const parts = names.map((n) => {
    const absFile = path.join(abs, n);
    const text = fs.readFileSync(absFile, 'utf8').replace(/\r\n/g, '\n');
    if (opts && opts.raw) return text;
    const clean = srcScan.stripComments(text);
    return (opts && opts.keepT) ? clean : unwrapToolT(clean);
  });
  /* 用换行 + 注释分隔，避免两个文件首尾相接粘连成一个假 token。 */
  return parts.join('\n/* ---- 文件分隔 ---- */\n');
}

/**
 * 读「主进程」全部源码：main.js + ipc/ 目录下所有文件，按固定顺序拼接。
 *
 * 【为什么需要它】任务 5 把「目录搬家 + 权限/链接」两个域从 main.js 搬到了
 * ipc/dir-acl-links.js。原来的测试都用 `readSrc('main.js')` 或
 * `fs.readFileSync('main.js')` 去找 handler / 找函数实现，搬完之后统一报
 * 「找不到 handler: link:remove」「找不到 rmQueryLockers」—— 而它们要验的
 * 语义是「主进程里有没有这个实现」，与代码在哪个文件无关。
 *
 * 拼接顺序固定为：main.js 在前，ipc/ 下的文件按文件名排序在后。
 * 这一点对**跨文件的顺序断言**仍然是坏消息 —— 原来断言「A 在 B 之前」，
 * 现在 A、B 可能分属两个文件。遇到这种断言必须按明确文件读，或者改成
 * 行为断言。scripts/test-ipc-channels.js 与 test-round10/12 的
 * handlerPos 属于前一种，它们各自显式处理，不走这个入口。
 */
function readMain(opts) {
  const mainAbs = path.join(ROOT, 'main.js');
  const parts = [fs.readFileSync(mainAbs, 'utf8').replace(/\r\n/g, '\n')];
  const mainDir = path.join(ROOT, 'main');
  const ORDER = ['system-helpers.js', 'store-runtime.js', 'ipc-runtime.js', 'danger-gates.js', 'window-shell.js', 'desktop.js', 'ipc-register.js', 'sweeps.js', 'lifecycle.js'];
  if (fs.existsSync(mainDir)) {
    const names = fs.readdirSync(mainDir).filter((x) => x.endsWith('.js'));
    names.sort((a, b) => {
      const ia = ORDER.indexOf(a), ib = ORDER.indexOf(b);
      if (ia !== -1 || ib !== -1) return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
      return a.localeCompare(b);
    });
    for (const n of names) parts.push(fs.readFileSync(path.join(mainDir, n), 'utf8').replace(/\r\n/g, '\n'));
  }
  const ipcDir = path.join(ROOT, 'ipc');
  if (fs.existsSync(ipcDir)) {
    for (const n of fs.readdirSync(ipcDir).filter((x) => x.endsWith('.js')).sort()) {
      parts.push(fs.readFileSync(path.join(ipcDir, n), 'utf8').replace(/\r\n/g, '\n'));
    }
  }
  const joined = parts.join('\n/* ---- 文件分隔 ---- */\n');
  return (opts && opts.raw) ? joined : srcScan.stripComments(joined);
}

/**
 * 造一个测试套件。
 * @param {object} [opts]
 * @param {string} [opts.failSep='  -> '] FAIL 与 message 之间的分隔符
 * @param {'deferred'|'sequential'} [opts.order='deferred']
 *   deferred   = 同步立即打印，异步收集到 done() 再跑（原多数脚本的形态）
 *   sequential = 全部按注册顺序串行（原 cases 收集式脚本的形态）
 */
function createSuite(opts) {
  const failSep = (opts && opts.failSep) || '  -> ';
  const order = (opts && opts.order === 'sequential') ? 'sequential' : 'deferred';
  let pass = 0, fail = 0;
  let registered = 0, finished = false;

  /* deferred 模式的异步队列；sequential 模式的串行链。 */
  const pending = [];
  let chain = Promise.resolve();

  const emitPass = (name) => { pass++; console.log('PASS  ' + name); };
  const emitFail = (name, e) => {
    fail++;
    const msg = (e && e.message) || String(e);
    /* 【保持一行】CI 用行首 grep 抓 FAIL，错误消息里的换行必须折掉，
     * 否则 annotation 只拿到第一行片段。 */
    console.log('FAIL  ' + name + failSep + msg.replace(/\r?\n/g, ' ⏎ '));
  };

  const t = (name, fn) => {
    registered++;
    if (order === 'sequential') {
      /* 所有用例（含同步的）都串到同一条链上，严格按注册顺序出结果。 */
      chain = chain.then(() => {
        let r;
        try { r = fn(); }
        catch (e) { emitFail(name, e); return; }
        if (r && typeof r.then === 'function') {
          return r.then(() => emitPass(name), (e) => emitFail(name, e));
        }
        emitPass(name);
      }).catch(() => {});
      pending.push(chain);
      return;
    }
    /* deferred：同步的当场打印；异步的收起来，done() 时统一跑。 */
    let r;
    try { r = fn(); }
    catch (e) { emitFail(name, e); return; }
    if (r && typeof r.then === 'function') {
      pending.push(r.then(() => emitPass(name), (e) => emitFail(name, e)));
    } else {
      emitPass(name);
    }
  };

  /* done() 必须等异步用例。
   * 【坑】原写法 `process.exit(...)` 会立刻终止 —— 若照搬同步 exit，
   * 异步用例根本跑不完，输出会静默少若干条而 FAIL 仍为 0。 */
  async function doneAsync() {
    finished = true;
    if (pending.length) {
      await Promise.all(pending);
      pending.length = 0;
    }
    /* 【一条用例都没注册 = 失败，不是通过】
     * 有些脚本的前置探针失败时走 `done(); return;`（例如 test-tool-i18n-e2e
     * 没拿到 Electron 落盘的 TI18N）。那时 0 条用例被注册，
     * 原来的行为是打印「0 通过 / 0 失败」并 exit 0 —— CI 的
     * `grep -E '^(FAIL|SKIP) '` 抓不到任何东西，看起来全绿。
     * 实测过这个形态：一个只 `require(harness); done();` 的脚本
     * 输出「结果: 0 通过 / 0 失败」、退出码 0。
     *
     * 这正是「CI 静默少跑」最隐蔽的一种：不是测试失败，是测试消失了。
     * 所以这里硬性要求至少注册过一条用例；想表达「环境不满足、主动跳过」
     * 的脚本必须显式打印一行以 `SKIP ` 开头的日志（CI 会把它当 annotation
     * 报出来，人能看见），而不是悄悄以 0 结束。
     *
     * 为什么做成 harness 级而不是逐个脚本改：这个形态在 44 个用 harness 的
     * 脚本里都可能出现（任何「前置条件不满足就提前收尾」的分支），
     * 逐处防守必然会漏。收在出口处，新增脚本自动受保护。 */
    if (pass + fail === 0) {
      console.log('\n结果: 0 通过 / 0 失败');
      console.log('FAIL  套件一条用例都没注册' + failSep +
        '前置探针失败或条件分支提前收尾时，必须打印以「SKIP 」开头的说明并自行决定退出码，' +
        '不能用 done() 静默通过（CI 的 grep 抓不到任何输出）');
      process.exit(1);
    }
    console.log(`\n结果: ${pass} 通过 / ${fail} 失败`);
    process.exit(fail ? 1 : 0);
  }
  const done = () => {
    doneAsync().catch((e) => {
      console.log('FAIL  套件收尾异常' + failSep + ((e && e.message) || e));
      process.exit(1);
    });
  };

  /* 注册过用例却从不调用 done() 时，Node 会按自然退出码 0 结束：
   * 失败的用例打印了 FAIL 却被进程退出码掩盖，runner 与 CI 都会当成通过。 */
  process.on('exit', () => {
    if (!finished && registered > 0) {
      console.log('FAIL  套件注册了 ' + registered + ' 条用例但没有调用 done()' + failSep +
        '请在文件末尾调用 done()，否则用例结果与退出码不会被统计');
      process.exitCode = 1;
    }
  });

  return { t, done, counts: () => ({ pass, fail }) };
}

/* 读源码相关的常用封装（薄壳，避免每个脚本各写一遍）。 */
const assert = require('assert');
const helpers = {
  readSrc,
  readTree,
  readMain,
  ROOT,
  stripComments: srcScan.stripComments,
  extractFn: srcScan.extractFn,
};

module.exports = Object.assign({ createSuite, readSrc, readText, src: srcText, srcText, readTree, readMain }, helpers, { assert });

/* 便捷默认实例：绝大多数脚本直接用 `const { t, done } = require('./lib/harness')`。 */
const defaultSuite = createSuite();
module.exports.t = defaultSuite.t;
module.exports.done = defaultSuite.done;
