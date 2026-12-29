'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["RegexWorker"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.MAX_MATCHES = exports.DEFAULT_TIMEOUT_MS = void 0;
  exports.runMany = runMany;
  exports.replaceMany = replaceMany;
  exports.replace = replace;
  exports.run = run;
  exports.audit = audit;
  function errMsg(e) {
      const x = e;
      return String((x && x.message) || e);
  }
  const DEFAULT_TIMEOUT_MS = 3000;
  exports.DEFAULT_TIMEOUT_MS = DEFAULT_TIMEOUT_MS;
  const MAX_MATCHES = 5000;
  exports.MAX_MATCHES = MAX_MATCHES;
  const WORKER_SRC = `
      'use strict';
      self.onmessage = function (e) {
        var d = e.data;
        var out = { ok: true, matches: [], truncated: false, err: null };
        try {
          var re = new RegExp(d.pattern, d.flags);
          var step = re.global || re.sticky;
          var m, n = 0;
          while ((m = re.exec(d.text)) !== null) {
            if (m[0] === '') {
              if (!step) break;
              re.lastIndex++; continue;
            }
            out.matches.push({ i: m.index, s: m[0], groups: m.slice(1) });
            if (++n >= d.max) { out.truncated = true; break; }
            if (!step) break;
          }
        } catch (err) {
          out.ok = false;
          out.err = String((err && err.message) || err);
        }
        self.postMessage(out);
      };
    `;
  function runInNodeThread(pattern, flags, text, max, timeoutMs) {
      return new Promise((resolve) => {
          const t0 = Date.now();
          let worker = null;
          let settled = false;
          const finish = (result) => {
              if (settled)
                  return;
              settled = true;
              try {
                  if (worker)
                      worker.terminate();
              }
              catch (e) { }
              result.elapsedMs = Date.now() - t0;
              resolve(result);
          };
          let WT;
          try {
              WT = require('worker_threads');
          }
          catch (e) {
              WT = null;
          }
          if (!WT)
              return finish({ ok: false, matches: [], truncated: false, timeout: false,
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
          }
          catch (e) {
              return finish({ ok: false, matches: [], truncated: false, timeout: false, err: errMsg(e) });
          }
          const timer = setTimeout(() => {
              finish({
                  ok: false, matches: [], truncated: false, timeout: true,
                  err: '这个正则在 ' + timeoutMs + 'ms 内没跑完，判定为灾难性回溯'
                      + '（形如 (a+)+、(a|a)* 这类嵌套量词）。已中止。',
              });
          }, timeoutMs);
          worker.on('message', (msg) => {
              clearTimeout(timer);
              const d = msg || {};
              finish({
                  ok: !!d.ok,
                  matches: Array.isArray(d.matches) ? d.matches : [],
                  truncated: !!d.truncated,
                  err: typeof d.err === 'string' ? d.err : null,
                  timeout: false,
              });
          });
          worker.on('error', (e) => {
              clearTimeout(timer);
              finish({ ok: false, matches: [], truncated: false, timeout: false, err: errMsg(e) });
          });
      });
  }
  function runMany(pattern, flags, texts, opts) {
      const timeoutMs = (opts && opts.timeoutMs) || DEFAULT_TIMEOUT_MS;
      const max = (opts && opts.max) || MAX_MATCHES;
      const list = Array.isArray(texts) ? texts : [];
      const results = list.map(() => null);
      return new Promise((resolve) => {
          let WT = null;
          try {
              WT = require('worker_threads');
          }
          catch (e) {
              WT = null;
          }
          if (!WT) {
              return resolve({ results, timedOutAt: null, err: '当前环境没有 worker_threads，无法批量执行正则' });
          }
          const src = [
              "'use strict';",
              "const { parentPort } = require('worker_threads');",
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
              if (settled)
                  return;
              settled = true;
              if (timer)
                  clearTimeout(timer);
              try {
                  if (worker)
                      worker.terminate();
              }
              catch (e) { }
              resolve(Object.assign({ results, timedOutAt: null }, extra || {}));
          };
          try {
              worker = new WT.Worker(src, { eval: true });
          }
          catch (e) {
              return finish({ err: errMsg(e) });
          }
          const sendNext = () => {
              if (settled)
                  return;
              if (idx >= list.length)
                  return finish();
              const i = idx++;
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
          worker.on('message', (msg) => {
              if (settled)
                  return;
              if (timer) {
                  clearTimeout(timer);
                  timer = null;
              }
              const d = (msg || {});
              const i = d.id;
              if (typeof i === 'number' && i >= 0 && i < results.length) {
                  results[i] = {
                      ok: !!d.ok,
                      matches: Array.isArray(d.matches) ? d.matches : [],
                      truncated: !!d.truncated,
                      err: typeof d.err === 'string' ? d.err : null,
                      timeout: false,
                  };
              }
              sendNext();
          });
          worker.on('error', (e) => { finish({ err: errMsg(e) }); });
          sendNext();
      });
  }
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
          worker: null, idx: 0, timer: null, settled: false, results,
          finish(extra) {
              if (ctx.settled)
                  return;
              ctx.settled = true;
              if (ctx.timer) {
                  clearTimeout(ctx.timer);
                  ctx.timer = null;
              }
              try {
                  if (ctx.worker)
                      ctx.worker.terminate();
              }
              catch (e) { }
              resolve(Object.assign({ results, timedOutAt: null }, extra || {}));
          },
          sendNext() {
              if (ctx.settled)
                  return;
              if (ctx.idx >= list.length)
                  return ctx.finish();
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
              clearTimeout(ctx.timer);
              ctx.timer = null;
              const data = (d || {});
              const i = data.id;
              if (typeof i === 'number' && i >= 0 && i < results.length) {
                  results[i] = {
                      ok: !!data.ok,
                      text: data.text == null ? null : String(data.text),
                      timeout: false,
                      err: typeof data.err === 'string' ? data.err : null,
                  };
              }
              ctx.sendNext();
          },
      };
      return ctx;
  }
  function startNodeReplace(ctx) {
      let WT = null;
      try {
          WT = require('worker_threads');
      }
      catch (e) {
          WT = null;
      }
      if (!WT) {
          ctx.finish({ err: '当前环境既没有 Web Worker 也没有 worker_threads' });
          return;
      }
      try {
          ctx.worker = new WT.Worker(nodeReplaceSource(), { eval: true });
      }
      catch (e) {
          ctx.finish({ err: errMsg(e) });
          return;
      }
      ctx.worker.on.call(ctx.worker, 'message', (d) => ctx.onMessage(d));
      ctx.worker.on.call(ctx.worker, 'error', (e) => { ctx.finish({ err: errMsg(e) }); });
      ctx.sendNext();
  }
  function runReplaceFallback(ctx, pattern, flags, list, replacement) {
      try {
          const re = new RegExp(pattern, flags);
          for (let i = 0; i < list.length; i++) {
              ctx.results[i] = { ok: true, text: String(list[i]).replace(re, String(replacement)), timeout: false, err: null };
          }
          ctx.finish({ noWorker: true });
      }
      catch (e) {
          ctx.finish({ err: errMsg(e), noWorker: true });
      }
  }
  function startBrowserReplace(ctx) {
      const url = URL.createObjectURL(new Blob([WORKER_REPLACE_SRC], { type: 'text/javascript' }));
      try {
          ctx.worker = new Worker(url);
      }
      finally {
          try {
              URL.revokeObjectURL(url);
          }
          catch (e) { }
      }
      ctx.worker.onmessage = (e) => ctx.onMessage(e.data);
      ctx.worker.onerror = (e) => {
          if (ctx.timer)
              clearTimeout(ctx.timer);
          ctx.timer = null;
          ctx.finish({ err: String((e && e.message) || 'Worker 出错') });
      };
      ctx.sendNext();
  }
  function replaceMany(pattern, flags, texts, replacement, opts) {
      const timeoutMs = (opts && opts.timeoutMs) || DEFAULT_TIMEOUT_MS;
      const list = Array.isArray(texts) ? texts : [];
      const results = list.map(() => null);
      if (!list.length)
          return Promise.resolve({ results, timedOutAt: null });
      return new Promise((resolve) => {
          const ctx = makeReplaceContext(pattern, flags, list, replacement, timeoutMs, results, resolve);
          if (typeof Worker === 'undefined') {
              startNodeReplace(ctx);
              return;
          }
          if (typeof Blob === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
              runReplaceFallback(ctx, pattern, flags, list, replacement);
              return;
          }
          try {
              startBrowserReplace(ctx);
          }
          catch (e) {
              ctx.finish({ err: errMsg(e) });
          }
      });
  }
  function replace(pattern, flags, text, replacement, opts) {
      return replaceMany(pattern, flags, [text], replacement, opts).then((r) => {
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
  }
  function fallbackSyncRun(pattern, flags, text, max) {
      try {
          const re = new RegExp(pattern, flags);
          const step = re.global || re.sticky;
          const matches = [];
          let m, n = 0, truncated = false;
          while ((m = re.exec(text)) !== null) {
              if (m[0] === '') {
                  if (!step)
                      break;
                  re.lastIndex++;
                  continue;
              }
              matches.push({ i: m.index, s: m[0], groups: m.slice(1) });
              if (++n >= max) {
                  truncated = true;
                  break;
              }
              if (!step)
                  break;
          }
          return { ok: true, matches, truncated, err: null, timeout: false, noWorker: true };
      }
      catch (e) {
          return { ok: false, matches: [], truncated: false, err: errMsg(e), timeout: false, noWorker: true };
      }
  }
  function makeRunFinisher(state, t0, resolve) {
      return (result) => {
          if (state.settled)
              return;
          state.settled = true;
          if (state.timer) {
              clearTimeout(state.timer);
              state.timer = null;
          }
          if (state.worker) {
              try {
                  state.worker.terminate();
              }
              catch (e) { }
          }
          result.elapsedMs = Date.now() - t0;
          resolve(result);
      };
  }
  function startBrowserRun(state, finish, timeoutMs, msg, failureText) {
      const blob = new Blob([WORKER_SRC], { type: 'text/javascript' });
      const url = URL.createObjectURL(blob);
      try {
          state.worker = new Worker(url);
      }
      finally {
          try {
              URL.revokeObjectURL(url);
          }
          catch (e2) { }
      }
      const worker = state.worker;
      state.timer = setTimeout(() => finish({
          ok: false, matches: [], truncated: false, timeout: true, err: failureText,
      }), timeoutMs);
      worker.onmessage = (e) => {
          if (state.timer)
              clearTimeout(state.timer);
          const d = (e.data || {});
          finish({
              ok: !!d.ok,
              matches: Array.isArray(d.matches) ? d.matches : [],
              truncated: !!d.truncated,
              err: typeof d.err === 'string' ? d.err : null,
              timeout: false,
          });
      };
      worker.onerror = (e) => {
          if (state.timer)
              clearTimeout(state.timer);
          finish({ ok: false, matches: [], truncated: false, err: String((e && e.message) || 'Worker 出错'), timeout: false });
      };
      worker.postMessage(msg);
  }
  function run(pattern, flags, text, opts) {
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
          }
          catch (e) {
              finish({ ok: false, matches: [], truncated: false, err: errMsg(e), timeout: false });
          }
      });
  }
  function audit(pattern) {
      const warns = [];
      if (!pattern)
          return warns;
      const bare = String(pattern)
          .replace(/\\./g, '\u0000')
          .replace(/\[[^\]]*\]/g, '\u0000');
      if (/\([^()]*[+*][^()]*\)[+*]/.test(bare)) {
          warns.push({
              kind: 'nested-quantifier',
              why: '分组内有 + 或 *，分组外又跟了量词 —— 这是最典型的灾难性回溯形态。'
                  + '例：(a+)+ 对「a 重复 30 次 + 一个不匹配字符」需要指数级时间。'
                  + '建议改成 (a+)$ 或把内层量词去掉。',
          });
      }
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
      if (/\\[1-9]/.test(pattern) && /[+*]\s*$/.test(pattern)) {
          warns.push({
              kind: 'backreference-quantifier',
              why: '后向引用配量词会放大回溯。若无必要，改用非捕获组。',
          });
      }
      return warns;
  }

  return exports;
});
