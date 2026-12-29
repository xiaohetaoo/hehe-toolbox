export interface RegexMatch {
  i: number;
  s: string;
  groups: string[];
}

export interface RunResult {
  ok: boolean;
  matches: RegexMatch[];
  truncated: boolean;
  timeout: boolean;
  err: string | null;
  elapsedMs?: number;
  noWorker?: boolean;
}

export interface BatchRunResult {
  results: Array<RunResult | null>;
  timedOutAt: number | null;
  err?: string;
}

export interface ReplaceItem {
  ok: boolean;
  text: string | null;
  timeout: boolean;
  err: string | null;
}

export interface BatchReplaceResult {
  results: Array<ReplaceItem | null>;
  timedOutAt: number | null;
  err?: string;
  noWorker?: boolean;
}

export interface ReplaceResult {
  ok: boolean;
  text: string | null;
  timeout: boolean;
  err: string | null;
  timedOutAt?: number | null;
  noWorker?: boolean;
}

interface WorkerLike {
  on?(event: string, cb: (arg: unknown) => void): void;
  onmessage?: ((e: { data: unknown }) => void) | null;
  onerror?: ((e: { message?: string }) => void) | null;
  postMessage(msg: unknown): void;
  terminate(): unknown;
}

interface WorkerCtorResult {
  Worker: new (src: string, opts: { eval: boolean; workerData?: unknown }) => WorkerLike;
}

interface ReplaceCtx {
  worker: WorkerLike | null;
  idx: number;
  timer: ReturnType<typeof setTimeout> | null;
  settled: boolean;
  results: Array<ReplaceItem | null>;
  finish(extra?: { err?: string; timedOutAt?: number | null; noWorker?: boolean }): void;
  sendNext(): void;
  onMessage(d: unknown): void;
}

interface RunState {
  worker: WorkerLike | null;
  timer: ReturnType<typeof setTimeout> | null;
  settled: boolean;
}

function errMsg(e: unknown): string {
  const x = e as { message?: string } | null | undefined;
  return String((x && x.message) || e);
}

const DEFAULT_TIMEOUT_MS = 3000;
const MAX_MATCHES = 5000;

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

function runInNodeThread(pattern: string, flags: string, text: string, max: number, timeoutMs: number): Promise<RunResult> {
  return new Promise((resolve) => {
    const t0 = Date.now();
    let worker: WorkerLike | null = null;
    let settled = false;

    const finish = (result: RunResult): void => {
      if (settled) return;
      settled = true;
      try { if (worker) worker.terminate(); } catch (e) {}
      result.elapsedMs = Date.now() - t0;
      resolve(result);
    };

    let WT: WorkerCtorResult | null;
    try { WT = require('worker_threads') as WorkerCtorResult; } catch (e) { WT = null; }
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
      return finish({ ok: false, matches: [], truncated: false, timeout: false, err: errMsg(e) });
    }

    const timer = setTimeout(() => {
      finish({
        ok: false, matches: [], truncated: false, timeout: true,
        err: '这个正则在 ' + timeoutMs + 'ms 内没跑完，判定为灾难性回溯'
          + '（形如 (a+)+、(a|a)* 这类嵌套量词）。已中止。',
      });
    }, timeoutMs);

    worker.on!('message', (msg: unknown) => {
      clearTimeout(timer);
      const d = msg as { ok?: unknown; matches?: unknown; truncated?: unknown; err?: unknown } || {};
      finish({
        ok: !!d.ok,
        matches: Array.isArray(d.matches) ? d.matches as RegexMatch[] : [],
        truncated: !!d.truncated,
        err: typeof d.err === 'string' ? d.err : null,
        timeout: false,
      });
    });
    worker.on!('error', (e: unknown) => {
      clearTimeout(timer);
      finish({ ok: false, matches: [], truncated: false, timeout: false, err: errMsg(e) });
    });
  });
}

export function runMany(pattern: string, flags: string, texts: unknown, opts?: { timeoutMs?: number; max?: number } | null): Promise<BatchRunResult> {
  const timeoutMs = (opts && opts.timeoutMs) || DEFAULT_TIMEOUT_MS;
  const max = (opts && opts.max) || MAX_MATCHES;
  const list: unknown[] = Array.isArray(texts) ? texts : [];
  const results: Array<RunResult | null> = list.map(() => null);

  return new Promise((resolve) => {
    let WT: WorkerCtorResult | null = null;
    try { WT = require('worker_threads') as WorkerCtorResult; } catch (e) { WT = null; }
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

    let worker: WorkerLike | null = null, idx = 0, timer: ReturnType<typeof setTimeout> | null = null, settled = false;
    const finish = (extra?: { err?: string; timedOutAt?: number | null }): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try { if (worker) worker.terminate(); } catch (e) {}
      resolve(Object.assign({ results, timedOutAt: null }, extra || {}));
    };

    try {
      worker = new WT.Worker(src, { eval: true });
    } catch (e) {
      return finish({ err: errMsg(e) });
    }

    const sendNext = (): void => {
      if (settled) return;
      if (idx >= list.length) return finish();
      const i = idx++;
      timer = setTimeout(() => {
        results[i] = {
          ok: false, matches: [], truncated: false, timeout: true,
          err: '这个正则在 ' + timeoutMs + 'ms 内没跑完，判定为灾难性回溯'
            + '（形如 (a+)+、(a|a)* 这类嵌套量词）。已中止。',
        };
        finish({ timedOutAt: i });
      }, timeoutMs);
      worker!.postMessage({ id: i, pattern, flags, text: list[i], max });
    };

    worker.on!('message', (msg: unknown) => {
      if (settled) return;
      if (timer) { clearTimeout(timer); timer = null; }
      const d = (msg || {}) as { id?: unknown; ok?: unknown; matches?: unknown; truncated?: unknown; err?: unknown };
      const i = d.id;
      if (typeof i === 'number' && i >= 0 && i < results.length) {
        results[i] = {
          ok: !!d.ok,
          matches: Array.isArray(d.matches) ? d.matches as RegexMatch[] : [],
          truncated: !!d.truncated,
          err: typeof d.err === 'string' ? d.err : null,
          timeout: false,
        };
      }
      sendNext();
    });
    worker.on!('error', (e: unknown) => { finish({ err: errMsg(e) }); });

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

function nodeReplaceSource(): string {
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

function makeReplaceContext(
  pattern: string,
  flags: string,
  list: unknown[],
  replacement: unknown,
  timeoutMs: number,
  results: Array<ReplaceItem | null>,
  resolve: (value: BatchReplaceResult) => void,
): ReplaceCtx {
  const ctx: ReplaceCtx = {
    worker: null, idx: 0, timer: null, settled: false, results,
    finish(extra) {
      if (ctx.settled) return;
      ctx.settled = true;
      if (ctx.timer) { clearTimeout(ctx.timer); ctx.timer = null; }
      try { if (ctx.worker) ctx.worker.terminate(); } catch (e) {}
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
      ctx.worker!.postMessage({ id: i, pattern, flags, text: String(list[i]), replacement: String(replacement) });
    },
    onMessage(d) {
      clearTimeout(ctx.timer as ReturnType<typeof setTimeout>); ctx.timer = null;
      const data = (d || {}) as { id?: unknown; ok?: unknown; text?: unknown; err?: unknown };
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

function startNodeReplace(ctx: ReplaceCtx): void {
  let WT: WorkerCtorResult | null = null;
  try { WT = require('worker_threads') as WorkerCtorResult; } catch (e) { WT = null; }
  if (!WT) {
    ctx.finish({ err: '当前环境既没有 Web Worker 也没有 worker_threads' });
    return;
  }
  try { ctx.worker = new WT.Worker(nodeReplaceSource(), { eval: true }); }
  catch (e) { ctx.finish({ err: errMsg(e) }); return; }
  ctx.worker.on!.call(ctx.worker, 'message', (d: unknown) => ctx.onMessage(d));
  ctx.worker.on!.call(ctx.worker, 'error', (e: unknown) => { ctx.finish({ err: errMsg(e) }); });
  ctx.sendNext();
}

function runReplaceFallback(ctx: ReplaceCtx, pattern: string, flags: string, list: unknown[], replacement: unknown): void {
  try {
    const re = new RegExp(pattern, flags);
    for (let i = 0; i < list.length; i++) {
      ctx.results[i] = { ok: true, text: String(list[i]).replace(re, String(replacement)), timeout: false, err: null };
    }
    ctx.finish({ noWorker: true });
  } catch (e) {
    ctx.finish({ err: errMsg(e), noWorker: true });
  }
}

function startBrowserReplace(ctx: ReplaceCtx): void {
  const url = URL.createObjectURL(new Blob([WORKER_REPLACE_SRC], { type: 'text/javascript' }));
  try { ctx.worker = new Worker(url) as unknown as WorkerLike; } finally { try { URL.revokeObjectURL(url); } catch (e) {} }
  ctx.worker.onmessage = (e: { data: unknown }) => ctx.onMessage(e.data);
  ctx.worker.onerror = (e: { message?: string }) => {
    if (ctx.timer) clearTimeout(ctx.timer); ctx.timer = null;
    ctx.finish({ err: String((e && e.message) || 'Worker 出错') });
  };
  ctx.sendNext();
}

export function replaceMany(pattern: string, flags: string, texts: unknown, replacement: unknown, opts?: { timeoutMs?: number } | null): Promise<BatchReplaceResult> {
  const timeoutMs = (opts && opts.timeoutMs) || DEFAULT_TIMEOUT_MS;
  const list: unknown[] = Array.isArray(texts) ? texts : [];
  const results: Array<ReplaceItem | null> = list.map(() => null);
  if (!list.length) return Promise.resolve({ results, timedOutAt: null });

  return new Promise((resolve) => {
    const ctx = makeReplaceContext(pattern, flags, list, replacement, timeoutMs, results, resolve);
    if (typeof Worker === 'undefined') { startNodeReplace(ctx); return; }
    if (typeof Blob === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
      runReplaceFallback(ctx, pattern, flags, list, replacement);
      return;
    }
    try { startBrowserReplace(ctx); }
    catch (e) { ctx.finish({ err: errMsg(e) }); }
  });
}

export function replace(pattern: string, flags: string, text: unknown, replacement: unknown, opts?: { timeoutMs?: number } | null): Promise<ReplaceResult> {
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

function fallbackSyncRun(pattern: string, flags: string, text: string, max: number): RunResult {
  try {
    const re = new RegExp(pattern, flags);
    const step = re.global || re.sticky;
    const matches: RegexMatch[] = [];
    let m: RegExpExecArray | null, n = 0, truncated = false;
    while ((m = re.exec(text)) !== null) {
      if (m[0] === '') {
        if (!step) break;
        re.lastIndex++; continue;
      }
      matches.push({ i: m.index, s: m[0], groups: m.slice(1) });
      if (++n >= max) { truncated = true; break; }
      if (!step) break;
    }
    return { ok: true, matches, truncated, err: null, timeout: false, noWorker: true };
  } catch (e) {
    return { ok: false, matches: [], truncated: false, err: errMsg(e), timeout: false, noWorker: true };
  }
}

function makeRunFinisher(state: RunState, t0: number, resolve: (value: RunResult) => void): (result: RunResult) => void {
  return (result: RunResult) => {
    if (state.settled) return;
    state.settled = true;
    if (state.timer) { clearTimeout(state.timer); state.timer = null; }
    if (state.worker) { try { state.worker.terminate(); } catch (e) {} }
    result.elapsedMs = Date.now() - t0;
    resolve(result);
  };
}

function startBrowserRun(state: RunState, finish: (result: RunResult) => void, timeoutMs: number, msg: Record<string, unknown>, failureText: string): void {
  const blob = new Blob([WORKER_SRC], { type: 'text/javascript' });
  const url = URL.createObjectURL(blob);
  try {
    state.worker = new Worker(url) as unknown as WorkerLike;
  } finally {
    try { URL.revokeObjectURL(url); } catch (e2) {}
  }
  const worker = state.worker;
  state.timer = setTimeout(() => finish({
    ok: false, matches: [], truncated: false, timeout: true, err: failureText,
  }), timeoutMs);
  worker.onmessage = (e: { data: unknown }) => {
    if (state.timer) clearTimeout(state.timer);
    const d = (e.data || {}) as { ok?: unknown; matches?: unknown; truncated?: unknown; err?: unknown };
    finish({
      ok: !!d.ok,
      matches: Array.isArray(d.matches) ? d.matches as RegexMatch[] : [],
      truncated: !!d.truncated,
      err: typeof d.err === 'string' ? d.err : null,
      timeout: false,
    });
  };
  worker.onerror = (e: { message?: string }) => {
    if (state.timer) clearTimeout(state.timer);
    finish({ ok: false, matches: [], truncated: false, err: String((e && e.message) || 'Worker 出错'), timeout: false });
  };
  worker.postMessage(msg);
}

export function run(pattern: string, flags: string, text: string, opts?: { timeoutMs?: number; max?: number } | null): Promise<RunResult> {
  const timeoutMs = (opts && opts.timeoutMs) || DEFAULT_TIMEOUT_MS;
  const max = (opts && opts.max) || MAX_MATCHES;

  return new Promise((resolve) => {
    const t0 = Date.now();
    const state: RunState = { worker: null, timer: null, settled: false };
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
      finish({ ok: false, matches: [], truncated: false, err: errMsg(e), timeout: false });
    }
  });
}

export function audit(pattern: string): Array<{ kind: string; why: string }> {
  const warns: Array<{ kind: string; why: string }> = [];
  if (!pattern) return warns;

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

export { DEFAULT_TIMEOUT_MS, MAX_MATCHES };