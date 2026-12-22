'use strict';
/* 正则匹配的 Worker 执行器：解决 ReDoS 卡死界面的问题。
 *
 * ============ 问题有多严重（实测） ============
 *   (a+)+$      输入 31 字符 → 73,834 ms（73 秒）
 *   (a|a)*$     输入 29 字符 → 26,804 ms
 *   (x+x+)+y    输入 28 字符 →  9,100 ms
 * 同步正则**无法中断** —— 一旦进入回溯，主线程就卡死，界面完全无响应，
 * 用户只能强杀进程。而现有的「文本长度上限 20 万字符」对此毫无作用：
 * 30 个字符就够了。
 *
 * ============ 解法 ============
 * 把匹配扔进 Web Worker：
 *   · Worker 跑在独立线程，卡死也不影响界面
 *   · 主线程设超时，到点就 terminate() —— 这是唯一能真正中断正则的办法
 *   · 终止后给出可操作的提示（告诉用户这个正则有灾难性回溯）
 *
 * ============ 为什么不自己写正则超时 ============
 * JS 的正则执行是原语级的，没法插钩子。除了 Worker/子进程，
 * 没有别的办法能中断一个正在进行中的 RegExp 匹配。
 * 这不是"实现选择"，是唯一的可行路径。
 *
 * ============ 输出格式的坑 ============
 * exec() 的返回值含 input 字段（整段输入文本）。对 20 万字符的输入，
 * 5000 个匹配会把 10 亿字符塞进 postMessage —— 直接 OOM。
 * 所以这里只回传索引与捕获组文本，不带 input。
 */
(function (root, /** @type {any} */ api) {
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  /** @type {any} */
  const g = root;
  if (g) g.RegexWorker = api;

  /** 默认超时：超过这个时间就判定为灾难性回溯 */
  const DEFAULT_TIMEOUT_MS = 3000;
  /** 单次最多回传的匹配数 */
  const MAX_MATCHES = 5000;

  /** Worker 的源码（用 Blob 现场创建，不额外占一个文件） */
  const WORKER_SRC = `
    'use strict';
    self.onmessage = function (e) {
      var d = e.data;
      var out = { ok: true, matches: [], truncated: false, err: null };
      try {
        var re = new RegExp(d.pattern, d.flags);
        /* 【没有 g/y 的正则不能进循环】exec() 对非 global 正则忽略 lastIndex，
         * 每次都返回同一个匹配。碰到空匹配时 lastIndex++ 完全无效 ——
         * while 变成死循环，最后被超时判成"灾难性回溯"（冤枉用户）。
         * 非 g/y 的正则语义本来就只有第一个匹配，所以取一次就退出。 */
        var step = re.global || re.sticky;
        var m, n = 0;
        /* 用 exec 循环而不是 matchAll：需要拿到 index，且要能中途停 */
        while ((m = re.exec(d.text)) !== null) {
          if (m[0] === '') {
            if (!step) break;                 /* 非 g/y：空匹配无法前进 */
            re.lastIndex++; continue;         /* 空匹配防死循环 */
          }
          out.matches.push({ i: m.index, s: m[0], groups: m.slice(1) });
          if (++n >= d.max) { out.truncated = true; break; }
          if (!step) break;                   /* 非 g/y：exec 只返回第一个匹配 */
        }
      } catch (err) {
        out.ok = false;
        out.err = String((err && err.message) || err);
      }
      self.postMessage(out);
    };
  `;

  /** Node 环境的后端（worker_threads）：没有 Web Worker，但语义完全一致。 */
  function runInNodeThread(pattern, flags, text, max, timeoutMs) {
    return new Promise((resolve) => {
      const t0 = Date.now();
      let worker = null;
      let settled = false;

      const finish = (result) => {
        if (settled) return;
        settled = true;
        try { if (worker) worker.terminate(); } catch (e) { /* ignore */ }
        result.elapsedMs = Date.now() - t0;
        resolve(result);
      };

      let WT;
      try { WT = require('worker_threads'); } catch (e) { WT = null; }
      if (!WT) return finish({ ok: false, matches: [], truncated: false, timeout: false,
        err: '当前环境既没有 Web Worker 也没有 worker_threads', noWorker: true });

      const src = [
        "'use strict';",
        "const { parentPort, workerData } = require('worker_threads');",
        'const d = workerData;',
        'const out = { ok: true, matches: [], truncated: false, err: null };',
        'try {',
        '  const re = new RegExp(d.pattern, d.flags);',
        '  const step = re.global || re.sticky;',
        '  let m, n = 0;',
        '  while ((m = re.exec(d.text)) !== null) {',
        "    if (m[0] === '') {",
        '      if (!step) break;',
        '      re.lastIndex++; continue;',
        '    }',
        '    out.matches.push({ i: m.index, s: m[0], groups: m.slice(1) });',
        '    if (++n >= d.max) { out.truncated = true; break; }',
        '    if (!step) break;',
        '  }',
        '} catch (err) { out.ok = false; out.err = String((err && err.message) || err); }',
        'parentPort.postMessage(out);',
      ].join('\n');

      try {
        worker = new WT.Worker(src, {
          eval: true,
          workerData: { pattern, flags, text, max },
        });
      } catch (e) {
        return finish({ ok: false, matches: [], truncated: false, timeout: false, err: String(e.message || e) });
      }

      const timer = setTimeout(() => {
        finish({
          ok: false, matches: [], truncated: false, timeout: true,
          err: '这个正则在 ' + timeoutMs + 'ms 内没跑完，判定为灾难性回溯'
            + '（形如 (a+)+、(a|a)* 这类嵌套量词）。已中止。',
        });
      }, timeoutMs);

      worker.on('message', (d) => {
        clearTimeout(timer);
        finish({ ok: d.ok, matches: d.matches || [], truncated: !!d.truncated, err: d.err || null, timeout: false });
      });
      worker.on('error', (e) => {
        clearTimeout(timer);
        finish({ ok: false, matches: [], truncated: false, timeout: false, err: String(e.message || e) });
      });
    });
  }

  /**
   * 【一批文本、一个 Worker】全局内容搜索要对每个文件跑同一条正则，
   * 原来每文件调一次 run() = 每文件起一个 worker。实测单次 run() 约 24ms，
   * 其中 23ms 全是 worker 启动/销毁，5000 个文件凭空多等两分钟。
   *
   * 这里起一个 worker、按消息循环逐条喂，结果顺序与入参一致。第一次超时
   * 就 terminate 并回传 timedOutAt（调用方据此中止整趟搜索）。
   *
   * @param {string} pattern
   * @param {string} flags
   * @param {string[]} texts
   * @param {{timeoutMs?: number, max?: number}} [opts]
   * @returns {Promise<{results: Array<object>, timedOutAt: number|null, err?: string}>}
   */
  api.runMany = function runMany(pattern, flags, texts, opts) {
    const timeoutMs = (opts && opts.timeoutMs) || DEFAULT_TIMEOUT_MS;
    const max = (opts && opts.max) || MAX_MATCHES;
    const list = Array.isArray(texts) ? texts : [];
    const results = list.map(() => null);

    return new Promise((resolve) => {
      let WT = null;
      try { WT = require('worker_threads'); } catch (e) { WT = null; }
      if (!WT) {
        return resolve({ results, timedOutAt: null, err: '当前环境没有 worker_threads，无法批量执行正则' });
      }

      const src = [
        "'use strict';",
        "const { parentPort } = require('worker_threads');",
        /* 常驻循环：同一个正则/同一个 worker 反复跑，正则每条重编译一次
         * （RegExp 自带编译缓存，代价可忽略），text 每次都换。 */
        "parentPort.on('message', function (d) {",
        '  const out = { id: d.id, ok: true, matches: [], truncated: false, err: null };',
        '  try {',
        '    const re = new RegExp(d.pattern, d.flags);',
        '    const step = re.global || re.sticky;',
        '    let m, n = 0;',
        '    while ((m = re.exec(d.text)) !== null) {',
        "      if (m[0] === '') { if (!step) break; re.lastIndex++; continue; }",
        '      out.matches.push({ i: m.index, s: m[0], groups: m.slice(1) });',
        '      if (++n >= d.max) { out.truncated = true; break; }',
        '      if (!step) break;',
        '    }',
        '  } catch (err) { out.ok = false; out.err = String((err && err.message) || err); }',
        '  parentPort.postMessage(out);',
        '});',
      ].join('\n');

      let worker = null, idx = 0, timer = null, settled = false;
      const finish = (extra) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        try { if (worker) worker.terminate(); } catch (e) { /* ignore */ }
        resolve(Object.assign({ results, timedOutAt: null }, extra || {}));
      };

      try {
        worker = new WT.Worker(src, { eval: true });
      } catch (e) {
        return finish({ err: String(e.message || e) });
      }

      const sendNext = () => {
        if (settled) return;
        if (idx >= list.length) return finish();
        const i = idx++;
        /* 每条都单独计时：一条卡住不代表前一条有问题，timedOutAt 指的就是它 */
        timer = setTimeout(() => {
          results[i] = {
            ok: false, matches: [], truncated: false, timeout: true,
            err: '这个正则在 ' + timeoutMs + 'ms 内没跑完，判定为灾难性回溯'
              + '（形如 (a+)+、(a|a)* 这类嵌套量词）。已中止。',
          };
          finish({ timedOutAt: i });
        }, timeoutMs);
        worker.postMessage({ id: i, pattern, flags, text: list[i], max });
      };

      worker.on('message', (d) => {
        if (settled) return;
        if (timer) { clearTimeout(timer); timer = null; }
        const i = d && d.id;
        if (typeof i === 'number' && i >= 0 && i < results.length) {
          results[i] = { ok: !!d.ok, matches: d.matches || [], truncated: !!d.truncated, err: d.err || null, timeout: false };
        }
        sendNext();
      });
      worker.on('error', (e) => { finish({ err: String((e && e.message) || e) }); });

      sendNext();
    });
  };

  /** 替换 Worker 源码：与匹配 Worker 一样隔离在独立线程，超时直接 terminate。 */
  const WORKER_REPLACE_SRC = `
    'use strict';
    self.onmessage = function (e) {
      var d = e.data;
      var out = { id: d.id, ok: true, text: null, err: null };
      try {
        var re = new RegExp(d.pattern, d.flags);
        out.text = String(d.text).replace(re, String(d.replacement));
      } catch (err) {
        out.ok = false;
        out.err = String((err && err.message) || err);
      }
      self.postMessage(out);
    };
  `;

  function nodeReplaceSource() {
    return [
      "'use strict';",
      "const { parentPort } = require('worker_threads');",
      "parentPort.on('message', function (d) {",
      '  const out = { id: d.id, ok: true, text: null, err: null };',
      '  try { const re = new RegExp(d.pattern, d.flags);',
      '    out.text = String(d.text).replace(re, String(d.replacement)); }',
      '  catch (err) { out.ok = false; out.err = String((err && err.message) || err); }',
      '  parentPort.postMessage(out);',
      '});',
    ].join('\n');
  }

  function makeReplaceContext(pattern, flags, list, replacement, timeoutMs, results, resolve) {
    const ctx = {
      worker: null, idx: 0, timer: null, settled: false,
      finish(extra) {
        if (ctx.settled) return;
        ctx.settled = true;
        if (ctx.timer) { clearTimeout(ctx.timer); ctx.timer = null; }
        try { if (ctx.worker) ctx.worker.terminate(); } catch (e) { /* ignore */ }
        resolve(Object.assign({ results, timedOutAt: null }, extra || {}));
      },
      sendNext() {
        if (ctx.settled) return;
        if (ctx.idx >= list.length) return ctx.finish();
        const i = ctx.idx++;
        ctx.timer = setTimeout(() => {
          results[i] = {
            ok: false, text: null, timeout: true,
            err: '这个正则在 ' + timeoutMs + 'ms 内没跑完，判定为灾难性回溯'
              + '（形如 (a+)+、(a|a)* 这类嵌套量词）。已中止。',
          };
          ctx.finish({ timedOutAt: i });
        }, timeoutMs);
        ctx.worker.postMessage({ id: i, pattern, flags, text: String(list[i]), replacement: String(replacement) });
      },
      onMessage(d) {
        clearTimeout(ctx.timer); ctx.timer = null;
        const i = d && d.id;
        if (typeof i === 'number' && i >= 0 && i < results.length) {
          results[i] = { ok: !!d.ok, text: d.text == null ? null : String(d.text), timeout: false, err: d.err || null };
        }
        ctx.sendNext();
      },
    };
    return ctx;
  }

  function startNodeReplace(ctx) {
    let WT = null;
    try { WT = require('worker_threads'); } catch (e) { WT = null; }
    if (!WT) {
      ctx.finish({ err: '当前环境既没有 Web Worker 也没有 worker_threads' });
      return;
    }
    try { ctx.worker = new WT.Worker(nodeReplaceSource(), { eval: true }); }
    catch (e) { ctx.finish({ err: String((e && e.message) || e) }); return; }
    ctx.worker.on('message', (d) => ctx.onMessage(d));
    ctx.worker.on('error', (e) => { ctx.finish({ err: String((e && e.message) || e) }); });
    ctx.sendNext();
  }

  function runReplaceFallback(ctx, pattern, flags, list, replacement) {
    try {
      const re = new RegExp(pattern, flags);
      for (let i = 0; i < list.length; i++) {
        ctx.results[i] = { ok: true, text: String(list[i]).replace(re, String(replacement)), timeout: false, err: null };
      }
      ctx.finish({ noWorker: true });
    } catch (e) {
      ctx.finish({ err: String((e && e.message) || e), noWorker: true });
    }
  }

  function startBrowserReplace(ctx) {
    const url = URL.createObjectURL(new Blob([WORKER_REPLACE_SRC], { type: 'text/javascript' }));
    try { ctx.worker = new Worker(url); } finally { try { URL.revokeObjectURL(url); } catch (e) {} }
    ctx.worker.onmessage = (e) => ctx.onMessage(e.data);
    ctx.worker.onerror = (e) => {
      clearTimeout(ctx.timer); ctx.timer = null;
      ctx.finish({ err: String((e && e.message) || 'Worker 出错') });
    };
    ctx.sendNext();
  }

  /**
   * 批量正则替换（带 Worker 超时隔离）。
   * 批量重命名/批量替换的用户正则在这里执行：单个 Worker 顺序跑完整批，
   * 任意一条超时立即 terminate 并返回 timedOutAt，调用方据此中止整批。
   * @param {string} pattern
   * @param {string} flags
   * @param {string[]} texts
   * @param {string} replacement 支持 $1/$& 等 String.replace 语法
   * @param {{timeoutMs?: number}} [opts]
   * @returns {Promise<{results: Array<{ok: boolean, text: string|null, timeout: boolean, err: string|null}>,
   *                    timedOutAt: number|null, err?: string, noWorker?: boolean}>}
   */
  api.replaceMany = function replaceMany(pattern, flags, texts, replacement, opts) {
    const timeoutMs = (opts && opts.timeoutMs) || DEFAULT_TIMEOUT_MS;
    const list = Array.isArray(texts) ? texts : [];
    const results = list.map(() => null);
    if (!list.length) return Promise.resolve({ results, timedOutAt: null });

    return new Promise((resolve) => {
      const ctx = makeReplaceContext(pattern, flags, list, replacement, timeoutMs, results, resolve);
      ctx.results = results;
      if (typeof Worker === 'undefined') { startNodeReplace(ctx); return; }
      if (typeof Blob === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
        runReplaceFallback(ctx, pattern, flags, list, replacement);
        return;
      }
      try { startBrowserReplace(ctx); }
      catch (e) { ctx.finish({ err: String((e && e.message) || e) }); }
    });
  };

  /**
   * 单条文本正则替换（RegexWorker.replace）。语义同 String.prototype.replace。
   * @param {string} pattern
   * @param {string} flags
   * @param {string} text
   * @param {string} replacement
   * @param {{timeoutMs?: number}} [opts]
   */
  api.replace = function replace(pattern, flags, text, replacement, opts) {
    return api.replaceMany(pattern, flags, [text], replacement, opts).then((r) => {
      const first = (r.results && r.results[0]) || null;
      return {
        ok: !!(first && first.ok),
        text: first ? first.text : null,
        timeout: !!(first && first.timeout),
        err: (first && first.err) || r.err || null,
        timedOutAt: r.timedOutAt,
        noWorker: !!r.noWorker,
      };
    });
  };

  function fallbackSyncRun(pattern, flags, text, max) {
    try {
      const re = new RegExp(pattern, flags);
      const step = re.global || re.sticky;
      const matches = [];
      let m, n = 0, truncated = false;
      while ((m = re.exec(text)) !== null) {
        if (m[0] === '') {
          if (!step) break;            /* 非 g/y：lastIndex 无效，空匹配无法前进 */
          re.lastIndex++; continue;
        }
        matches.push({ i: m.index, s: m[0], groups: m.slice(1) });
        if (++n >= max) { truncated = true; break; }
        if (!step) break;              /* 非 g/y：只有第一个匹配 */
      }
      return { ok: true, matches, truncated, err: null, timeout: false, noWorker: true };
    } catch (e) {
      return { ok: false, matches: [], truncated: false, err: String(e.message || e), timeout: false, noWorker: true };
    }
  }

  function makeRunFinisher(state, t0, resolve) {
    return (result) => {
      if (state.settled) return;
      state.settled = true;
      if (state.timer) { clearTimeout(state.timer); state.timer = null; }
      if (state.worker) { try { state.worker.terminate(); } catch (e) { /* ignore */ } }
      result.elapsedMs = Date.now() - t0;
      resolve(result);
    };
  }

  function startBrowserRun(state, finish, timeoutMs, msg, failureText) {
    const blob = new Blob([WORKER_SRC], { type: 'text/javascript' });
    const url = URL.createObjectURL(blob);
    try {
      state.worker = new Worker(url);
    } finally {
      /* new Worker 抛错时也要释放 Blob URL，避免每次失败泄漏一条。 */
      try { URL.revokeObjectURL(url); } catch (e2) {}
    }
    state.timer = setTimeout(() => finish({
      ok: false, matches: [], truncated: false, timeout: true, err: failureText,
    }), timeoutMs);
    state.worker.onmessage = (e) => {
      clearTimeout(state.timer);
      const d = e.data;
      finish({ ok: d.ok, matches: d.matches || [], truncated: !!d.truncated, err: d.err || null, timeout: false });
    };
    state.worker.onerror = (e) => {
      clearTimeout(state.timer);
      finish({ ok: false, matches: [], truncated: false, err: String(e.message || 'Worker 出错'), timeout: false });
    };
    state.worker.postMessage(msg);
  }

  /**
   * 在 Worker 里执行一次正则匹配。
   * @param {string} pattern 正则源码
   * @param {string} flags 标志
   * @param {string} text 待匹配文本
   * @param {{timeoutMs?: number, max?: number}} [opts]
   * @returns {Promise<{ok: boolean, matches: Array, truncated: boolean,
   *                    err: string|null, timeout: boolean, elapsedMs: number}>}
   */
  api.run = function run(pattern, flags, text, opts) {
    const timeoutMs = (opts && opts.timeoutMs) || DEFAULT_TIMEOUT_MS;
    const max = (opts && opts.max) || MAX_MATCHES;

    return new Promise((resolve) => {
      const t0 = Date.now();
      const state = { worker: null, timer: null, settled: false };
      const finish = makeRunFinisher(state, t0, resolve);
      if (typeof Worker === 'undefined') {
        runInNodeThread(pattern, flags, text, max, timeoutMs).then(finish);
        return;
      }
      if (typeof Blob === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
        finish(fallbackSyncRun(pattern, flags, text, max));
        return;
      }
      try {
        const failureText = '这个正则在 ' + timeoutMs + 'ms 内没跑完，判定为灾难性回溯'
          + '（形如 (a+)+、(a|a)* 这类嵌套量词）。已中止，界面未被卡住。';
        startBrowserRun(state, finish, timeoutMs, { pattern, flags, text, max }, failureText);
      } catch (e) {
        finish({ ok: false, matches: [], truncated: false, err: String(e.message || e), timeout: false });
      }
    });
  };

  /**
   * 静态体检：扫描正则源码，标出可能导致灾难性回溯的结构。
   *
   * 【为什么还要静态检查】Worker 超时是"事后止损"—— 用户仍要等 3 秒。
   * 静态检查是"事前预警"：输入的时候就能看到警告。
   * 两者互补：静态检查会漏（它只能认已知模式），超时是兜底。
   *
   * 【误报比漏报更糟】批量重命名页拿到任何一条警告就**硬拦截**
   * （那里是同步 String.replace，没有 Worker 兜底），所以误报等于
   * 「用户写了个完全正常的正则，却被告知不能执行」。
   * 2026-12-10 修掉的三类误报：
   *   · 转义量词  (\+)+   —— \+ 是字面量加号，不产生回溯
   *   · 字符类量词 ([+*])+ —— 类里的 + * 只是字面量
   *   · 分支同首字符但不互为前缀 (\.jpg|\.png)+ —— 两条路在第 2 个字符就分叉，
   *     每次迭代只有一种切法，不存在指数膨胀
   *
   * @param {string} pattern
   * @returns {Array<{kind: string, why: string}>}
   */
  api.audit = function audit(pattern) {
    const warns = [];
    if (!pattern) return warns;

    /* 先把「不是量词的东西」整体抹成占位符：转义序列（\+ \* \( ）与
     * 字符类（[+*] [^\s]）。括号结构保留，所以下面两条判据照常工作。 */
    const bare = String(pattern)
      .replace(/\\./g, '\u0000')
      .replace(/\[[^\]]*\]/g, '\u0000');

    /* 嵌套量词：(X+)+ / (X*)* / (X+)* —— 最经典的灾难性回溯 */
    if (/\([^()]*[+*][^()]*\)[+*]/.test(bare)) {
      warns.push({
        kind: 'nested-quantifier',
        why: '分组内有 + 或 *，分组外又跟了量词 —— 这是最典型的灾难性回溯形态。'
          + '例：(a+)+ 对「a 重复 30 次 + 一个不匹配字符」需要指数级时间。'
          + '建议改成 (a+)$ 或把内层量词去掉。',
      });
    }
    /* 重叠分支：分组内「或」的两边**互为前缀**时，回溯才有多条切法。
     *
     * 【判据为什么是「互为前缀」而不是「首字符相同」】
     * `(a|ab)+` 的 'a' 是 'ab' 的前缀 —— 同一段输入既能按 a 切也能按 ab 切，
     * 切法随长度指数增长，这是真正的灾难形态。
     * 而 `(foo|bar)+` / `(jpg|jpeg)+` / `(\.jpg|\.png)+` 的两条分支在
     * 第一个分歧字符处就确定走哪条，每次迭代只有一种切法 —— 安全。
     * 旧实现只比首字符（`a[0] === b[0]`），把后三种全冤枉了。 */
    const alt = /\(([^()]*)\|([^()]*)\)([+*])/.exec(bare);
    if (alt) {
      const a = alt[1].replace(/\u0000/g, '').replace(/^[?^]/, '');
      const b = alt[2].replace(/\u0000/g, '').replace(/^[?^]/, '');
      const oneIsPrefixOfOther = !!a && !!b && (a === b || a.startsWith(b) || b.startsWith(a));
      if (oneIsPrefixOfOther) {
        warns.push({
          kind: 'overlapping-alternation',
          why: '分组内「或」的两边互为前缀（' + a + ' / ' + b + '），分组外又有量词。'
            + '同一段输入有多重切法，回溯时每种都要试，指数级膨胀。'
            + '例：(a|ab)+ —— 建议提取公共前缀成 a(b?)+。',
        });
      }
    }
    /* 后向引用 + 量词 */
    if (/\\[1-9]/.test(pattern) && /[+*]\s*$/.test(pattern)) {
      warns.push({
        kind: 'backreference-quantifier',
        why: '后向引用配量词会放大回溯。若无必要，改用非捕获组。',
      });
    }
    return warns;
  };

  api.DEFAULT_TIMEOUT_MS = DEFAULT_TIMEOUT_MS;
  api.MAX_MATCHES = MAX_MATCHES;
})(typeof globalThis !== 'undefined' ? globalThis : this, {});
