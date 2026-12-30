'use strict';
/* 哈希页在「行还没建出来」时的进度与结果回填。
 *
 * 背景：R318 起 fileList 按帧分批渲染（首帧 60 行），60 行之后的进度事件
 * 到达时目标行可能尚未追加。此前的实现把进度条/结果直接挂到同步取到的行上，
 * 取不到就静默丢失，用户看到的是「大文件一直转、进度不动」或「算完了没结果」。
 *
 * 本文件用真实 js/tools/hash.js + 最小 DOM 桩验证行为：
 *   · 行未建好时进度先记在 inflight，rowEnd 建行时按最新比例补画；
 *   · 行建好后实时进度事件会更新它；
 *   · 算完/失败把结果画回当前行，进度条移除；
 *   · 移出再拖回同一路径时，旧响应（旧序号）不能覆盖新结果，也不能清掉新进度。
 */
const vm = require('vm');
const path = require('path');
const { t, done, assert, readText } = require('./lib/harness');

/* ---------------- 最小 DOM：只实现 hash.js + ui 帮助函数用到的那几个方法 ---------------- */
function makeText(s) {
  return {
    nodeType: 3,
    textContent: String(s),
    parentNode: null,
    remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  };
}

function collect(el, out) {
  for (const c of el.children || []) {
    if (c && c.nodeType === 1) { out.push(c); collect(c, out); }
  }
  return out;
}

function partMatches(el, part) {
  if (part.startsWith('.')) return String(el.className || '').split(/\s+/).includes(part.slice(1));
  return String(el.tagName || '').toLowerCase() === part.toLowerCase();
}

function querySelector(el, sel) {
  let pool = [el];
  for (const part of String(sel).trim().split(/\s+/)) {
    const next = [];
    for (const scope of pool) for (const d of collect(scope, [])) if (partMatches(d, part) && !next.includes(d)) next.push(d);
    pool = next;
    if (!pool.length) return null;
  }
  return pool[0] || null;
}

function makeEl(tag) {
  const el = {
    nodeType: 1,
    tagName: String(tag || 'div').toUpperCase(),
    className: '',
    style: {},
    dataset: {},
    children: [],
    parentNode: null,
    textContent: '',
    _listeners: {},
    appendChild(c) {
      if (c && c.parentNode && typeof c.parentNode.removeChild === 'function') c.parentNode.removeChild(c);
      if (c) c.parentNode = el;
      el.children.push(c);
      return c;
    },
    append(...cs) { for (const c of cs) el.appendChild(c); },
    removeChild(c) {
      const i = el.children.indexOf(c);
      if (i < 0) return null;
      el.children.splice(i, 1);
      c.parentNode = null;
      return c;
    },
    remove() { if (el.parentNode) el.parentNode.removeChild(el); },
    addEventListener(ev, fn) { (el._listeners[ev] = el._listeners[ev] || []).push(fn); },
    removeEventListener() {},
    setAttribute(k, v) { el.dataset[k] = v; },
    getAttribute(k) { return el.dataset[k]; },
    querySelector(sel) { return querySelector(el, sel); },
    querySelectorAll(sel) {
      let pool = [el];
      for (const part of String(sel).trim().split(/\s+/)) {
        const next = [];
        for (const scope of pool) for (const d of collect(scope, [])) if (partMatches(d, part)) next.push(d);
        pool = next;
      }
      return pool;
    },
    get firstChild() { return el.children[0] || null; },
    classList: {
      add(...cs) { const s = new Set(String(el.className || '').split(/\s+/).filter(Boolean)); for (const c of cs) s.add(c); el.className = [...s].join(' '); },
      remove(...cs) { const s = new Set(String(el.className || '').split(/\s+/).filter(Boolean)); for (const c of cs) s.delete(c); el.className = [...s].join(' '); },
      contains(c) { return String(el.className || '').split(/\s+/).includes(c); },
      toggle(c, on) { if (on === undefined ? !el.classList.contains(c) : on) el.classList.add(c); else el.classList.remove(c); }
    }
  };
  return el;
}

function textOf(el) {
  if (el == null) return '';
  if (typeof el === 'string') return el;
  let s = el.nodeType === 3 ? String(el.textContent || '') : '';
  for (const c of el.children || []) s += textOf(c);
  return s;
}

function h(tag, attrs, ...kids) {
  const el = makeEl(tag);
  if (attrs && typeof attrs === 'object') {
    if (attrs.class) el.className = attrs.class;
    if (attrs.style) Object.assign(el.style, attrs.style);
    if (attrs.dataset) Object.assign(el.dataset, attrs.dataset);
    if (typeof attrs.onclick === 'function') el.addEventListener('click', attrs.onclick);
  }
  for (const c of kids.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.appendChild(typeof c === 'string' || typeof c === 'number' ? makeText(c) : c);
  }
  return el;
}

function div(cls, ...ch) {
  const el = makeEl('div');
  el.className = cls || '';
  for (const c of ch.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.appendChild(typeof c === 'string' || typeof c === 'number' ? makeText(c) : c);
  }
  return el;
}

function btn(label, cls, onClick) {
  const b = makeEl('button');
  b.className = cls || '';
  if (typeof label === 'string') b.textContent = label;
  if (typeof onClick === 'function') b.addEventListener('click', onClick);
  return b;
}

/* ---------------- 模拟 fileList：可控制「只先建前 N 行」 ---------------- */
function makePickerEnv(initialBatch) {
  const state = {
    opts: null, paths: [], rows: [], listeners: new Set(), invokes: [], initialBatch: initialBatch == null ? 1 : initialBatch,
  };
  const el = makeEl('div');
  function build(i) {
    if (!state.rows[i]) {
      const row = makeEl('div');
      row.className = 'fl-row';
      row.dataset.i = String(i);
      row.dataset.path = state.paths[i];
      if (state.opts && typeof state.opts.rowEnd === 'function') state.opts.rowEnd({ path: state.paths[i] }, i, row);
      state.rows[i] = row;
    }
    return state.rows[i];
  }
  const api = {
    el,
    get paths() { return state.paths.slice(); },
    get count() { return state.paths.length; },
    add(paths) {
      const list = (Array.isArray(paths) ? paths : [paths]).map((p) => (typeof p === 'string' ? p : p && p.path)).filter(Boolean);
      const seen = new Set(state.paths);
      let added = 0;
      for (const p of list) { if (!seen.has(p)) { seen.add(p); state.paths.push(p); added++; } }
      if (added) {
        state.rows = [];
        for (let i = 0; i < Math.min(state.initialBatch, state.paths.length); i++) build(i);
        if (state.opts && typeof state.opts.onChange === 'function') state.opts.onChange(state.paths.map((p) => ({ path: p })));
      }
      return { added, dup: list.length - added };
    },
    setPaths(paths) {
      state.paths = paths.slice();
      state.rows = [];
      for (let i = 0; i < Math.min(state.initialBatch, state.paths.length); i++) build(i);
      if (state.opts && typeof state.opts.onChange === 'function') state.opts.onChange(state.paths.map((p) => ({ path: p })));
    },
    flush() { for (let i = 0; i < state.paths.length; i++) build(i); },
    list: {
      peekRow(i) { return state.rows[i] || null; },
      rowAt(i) { return i >= 0 && i < state.paths.length ? build(i) : null; },
      refresh() {
        state.rows = [];
        for (let i = 0; i < Math.min(state.initialBatch, state.paths.length); i++) build(i);
      }
    }
  };
  function emitProgress(d) { for (const fn of [...state.listeners]) fn(d); }
  return { api, state, el, emitProgress };
}

function makeDomUi(pickerEnv) {
  return {
    div, btn, h,
    toast() {},
    copyText() {},
    fmtBytes: (n) => String(n) + ' B',
    renderTable: () => makeEl('div'),
    debounce: (fn) => fn,
    filePicker(opts) { pickerEnv.state.opts = opts; return pickerEnv.api; }
  };
}

function loadHash(initialBatch) {
  const env = makePickerEnv(initialBatch);
  const ui = makeDomUi(env);
  let captured = null;
  const api = {
    invoke(ch, ...args) {
      if (ch === 'fs:hash-file-multi') {
        let resolve, reject;
        const p = new Promise((res, rej) => { resolve = res; reject = rej; });
        env.state.invokes.push({ path: args[0], resolve, reject, settled: false });
        return p;
      }
      return Promise.resolve({});
    },
    on(ev, cb) {
      if (ev === 'job:progress') { env.state.listeners.add(cb); return () => env.state.listeners.delete(cb); }
      return () => {};
    },
    errText: (e) => String((e && e.message) || e)
  };
  const sandbox = {
    window: {
      Channels: { CHANNELS: { FS: { HASH_FILE_MULTI: 'fs:hash-file-multi', HASH_TEXT_MULTI: 'fs:hash-text-multi' } } },
      Registry: { register(def) { captured = def; } },
      ui,
      api
    },
    TT: (ns, zh) => zh,
    h,
    document: { createElement: makeEl, createTextNode: makeText },
    console, setTimeout, clearTimeout, Promise, Math, JSON, String, Number, Array, Object, Error, RegExp
  };
  sandbox.window.document = sandbox.document;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readText('js/tools/hash.js'), sandbox, { filename: path.join(__dirname, '..', 'js', 'tools', 'hash.js') });
  assert.ok(captured && captured.id === 'hash-tool', 'js/tools/hash.js 没有注册 hash-tool');
  const page = makeEl('div');
  sandbox.__page = page;
  captured.render(page);
  return { env, sandbox, page };
}

const HEX = {
  A: { md5: 'aa-md5', sha1: 'aa-sha1', sha256: 'aa-sha256', sha512: 'aa-sha512' },
  B: { md5: 'bb-md5', sha1: 'bb-sha1', sha256: 'bb-sha256', sha512: 'bb-sha512' },
  C: { md5: 'cc-md5', sha1: 'cc-sha1', sha256: 'cc-sha256', sha512: 'cc-sha512' },
  DNEW: { md5: 'new-md5', sha1: 'new-sha1', sha256: 'new-sha256', sha512: 'new-sha512' },
  DOLD: { md5: 'old-md5', sha1: 'old-sha1', sha256: 'old-sha256', sha512: 'old-sha512' }
};

function settle(env, path, hex) {
  const rec = env.state.invokes.find((x) => x.path === path && !x.settled);
  assert.ok(rec, '找不到 ' + path + ' 的待兑现 invoke');
  rec.settled = true;
  rec.resolve({ hex });
}

async function flushMicrotasks(n) {
  for (let i = 0; i < (n || 4); i++) await new Promise((r) => setTimeout(r, 0));
}

t('HCP-1 行尚未建好时的进度先记在 inflight，建行时补画最新比例', async () => {
  const { env } = loadHash(1);
  env.api.add(['C:/a.bin', 'C:/b.bin', 'C:/c.bin']);
  assert.strictEqual(env.state.invokes.length, 3, '三个文件应各发起一次哈希');
  const row0 = env.api.list.rowAt(0);
  assert.ok(row0.querySelector('.hash-progress'), '首帧已建好的行应立即有进度条');
  assert.strictEqual(env.state.rows[1], undefined, '测试前提：第 2 行尚未建好');
  assert.strictEqual(env.state.rows[2], undefined, '测试前提：第 3 行尚未建好');

  env.emitProgress({ kind: 'hash', file: 'C:/c.bin', done: 50, total: 100 });
  env.emitProgress({ kind: 'hash', file: 'C:/b.bin', done: 1, total: 4 });
  env.api.flush();

  const fill1 = env.api.list.rowAt(1).querySelector('.hash-progress .progress-fill');
  const fill2 = env.api.list.rowAt(2).querySelector('.hash-progress .progress-fill');
  assert.ok(fill1, '第 2 行建好后应补画出进度条');
  assert.ok(fill2, '第 3 行建好后应补画出进度条');
  assert.strictEqual(fill1.style.width, '25%', '第 2 行应按最近一次进度补画');
  assert.strictEqual(fill2.style.width, '50%', '第 3 行应按最近一次进度补画');

  env.emitProgress({ kind: 'hash', file: 'C:/c.bin', done: 80, total: 100 });
  assert.strictEqual(fill2.style.width, '80%', '建好之后进度事件应实时更新行内进度条');

  settle(env, 'C:/c.bin', HEX.C);
  await flushMicrotasks();
  const row2 = env.api.list.rowAt(2);
  assert.strictEqual(row2.querySelector('.hash-progress'), null, '完成后应移除进度条');
  const result2 = row2.querySelector('.hash-result');
  assert.ok(result2, '完成后应画出结果块');
  assert.ok(textOf(result2).includes('cc-md5'), '结果块应包含新摘要，实际：' + textOf(result2));
  assert.strictEqual(result2.querySelectorAll('.form-row').length, 4, '四个算法各一行');
  assert.strictEqual(env.api.list.rowAt(1).querySelector('.hash-progress .progress-fill').style.width, '25%',
    '其它在飞行不应被误改');

  settle(env, 'C:/a.bin', HEX.A);
  settle(env, 'C:/b.bin', HEX.B);
  await flushMicrotasks();
  for (const i of [0, 1, 2]) {
    assert.ok(env.api.list.rowAt(i).querySelector('.hash-result'), '第 ' + (i + 1) + ' 行应有结果块');
    assert.strictEqual(env.api.list.rowAt(i).querySelector('.hash-progress'), null, '完成后不应残留进度条');
  }
});

t('HCP-2 列表重建后结果与在飞进度都能按路径重画', async () => {
  const { env } = loadHash(1);
  env.api.add(['C:/a.bin', 'C:/b.bin']);
  settle(env, 'C:/a.bin', HEX.A);
  await flushMicrotasks();
  env.emitProgress({ kind: 'hash', file: 'C:/b.bin', done: 3, total: 10 });
  env.api.flush();

  env.api.list.refresh();
  assert.strictEqual(env.state.rows[1], undefined, '测试前提：刷新后只建了首帧批次');
  env.api.flush();
  assert.ok(env.api.list.rowAt(0).querySelector('.hash-result'), '刷新后已算完的结果应由 rowEnd 重画');
  assert.ok(textOf(env.api.list.rowAt(0)).includes('aa-md5'), '重画出的结果应是原摘要');
  const inflightFill = env.api.list.rowAt(1).querySelector('.hash-progress .progress-fill');
  assert.ok(inflightFill, '刷新后在飞的文件应按 inflight 状态重画进度条');
  assert.strictEqual(inflightFill.style.width, '30%', '重画进度条应使用最近一次比例');
  settle(env, 'C:/b.bin', HEX.B);
  await flushMicrotasks();
  assert.ok(textOf(env.api.list.rowAt(1)).includes('bb-md5'), '在飞文件完成后结果应落回重建后的行');
});

t('HCP-3 移出再拖回同一路径：旧响应不得覆盖新结果或清掉新进度', async () => {
  const { env } = loadHash(1);
  env.api.add(['C:/d.bin']);
  assert.strictEqual(env.state.invokes.length, 1);
  env.emitProgress({ kind: 'hash', file: 'C:/d.bin', done: 10, total: 100 });
  assert.strictEqual(env.api.list.rowAt(0).querySelector('.hash-progress .progress-fill').style.width, '10%');

  env.api.setPaths([]);                      // 移出列表：旧轮序号作废，inflight 清掉
  env.emitProgress({ kind: 'hash', file: 'C:/d.bin', done: 90, total: 100 });
  env.api.setPaths(['C:/d.bin']);            // 再拖回：新轮从 0 开始
  assert.strictEqual(env.state.invokes.length, 2, '重新加入应再发起一次哈希');
  env.emitProgress({ kind: 'hash', file: 'C:/d.bin', done: 30, total: 100 });
  assert.strictEqual(env.api.list.rowAt(0).querySelector('.hash-progress .progress-fill').style.width, '30%');

  settle(env, 'C:/d.bin', HEX.DOLD);         // 旧响应后到
  await flushMicrotasks();
  const row = env.api.list.rowAt(0);
  assert.strictEqual(row.querySelector('.hash-result'), null, '旧响应不得把结果画进新行');
  assert.strictEqual(row.querySelector('.hash-progress .progress-fill').style.width, '30%',
    '旧响应不得清掉新进度');

  env.emitProgress({ kind: 'hash', file: 'C:/d.bin', done: 70, total: 100 });
  assert.strictEqual(row.querySelector('.hash-progress .progress-fill').style.width, '70%');
  settle(env, 'C:/d.bin', HEX.DNEW);
  await flushMicrotasks();
  assert.ok(textOf(row).includes('new-md5'), '新结果应画回当前行，实际：' + textOf(row));
  assert.ok(!textOf(row).includes('old-md5'), '旧摘要不得出现');
  assert.strictEqual(row.querySelector('.hash-progress'), null, '完成后应移除进度条');
  assert.strictEqual(env.state.listeners.size, 0, '两次计算结束后进度监听都应退订');
});

done();
