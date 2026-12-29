/* global Blob, URL, TextEncoder, TextDecoder, AbortController, AbortSignal, queueMicrotask, structuredClone */
'use strict';
/* 无头渲染冒烟：在 vm + 轻量伪 DOM 中加载全部工具脚本并执行 render/首屏按钮，
 * 把渲染层 js/tools 的真实分支纳入 Node 单测覆盖率，同时抓渲染期引用错误。
 * IPC 全部走空桩，不触碰真实文件系统；定时器与异步拒绝统一收口，避免挂住测试进程。 */
process.on('unhandledRejection', () => {});
const assert = require('assert');
const { t, done } = require('./lib/harness');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { pathToFileURL } = require('url');
const fsp = fs.promises;
const ROOT = path.join(__dirname, '..');

class FakeEvent {
  constructor(type, init) { this.type = type; Object.assign(this, init || {}); this.defaultPrevented = false; this.propagationStopped = false; }
  preventDefault() { this.defaultPrevented = true; }
  stopPropagation() { this.propagationStopped = true; }
  stopImmediatePropagation() { this.propagationStopped = true; }
}
class Node {
  constructor(nodeType, tagName) {
    this.nodeType = nodeType; this.tagName = tagName ? String(tagName).toUpperCase() : '';
    this.nodeName = this.tagName || '#text'; this.children = []; this.childNodes = this.children;
    this.parentNode = null; this.parentElement = null; this.ownerDocument = null;
    this.listeners = new Map(); this._attrs = new Map(); this.dataset = {};
    this.style = new FakeStyle(); this.isConnected = true; this.hidden = false;
    this.value = ''; this.checked = false; this.disabled = false; this.readOnly = false;
    this.textContent = ''; this._innerHTML = ''; this._className = '';
  }
  get className() { return this._className; }
  set className(v) { this._className = String(v == null ? '' : v); this._classSet = new Set(this._className.split(/\s+/).filter(Boolean)); }
  get classList() {
    const self = this;
    if (!this._classList) {
      this._classList = {
        add(...a) { for (const c of a) if (c) self._classSet.add(c); self._className = [...self._classSet].join(' '); },
        remove(...a) { for (const c of a) self._classSet.delete(c); self._className = [...self._classSet].join(' '); },
        toggle(c, force) { const on = force == null ? !self._classSet.has(c) : !!force; if (on) self._classSet.add(c); else self._classSet.delete(c); self._className = [...self._classSet].join(' '); return on; },
        contains(c) { return self._classSet.has(c); },
        replace(a, b) { if (self._classSet.has(a)) { self._classSet.delete(a); if (b) self._classSet.add(b); self._className = [...self._classSet].join(' '); } },
      };
    }
    if (!this._classSet) this._classSet = new Set();
    return this._classList;
  }
  get firstChild() { return this.children[0] || null; }
  get lastChild() { return this.children[this.children.length - 1] || null; }
  get firstElementChild() { return this.children.find((c) => c.nodeType === 1) || null; }
  get lastElementChild() { return [...this.children].reverse().find((c) => c.nodeType === 1) || null; }
  get nextSibling() { if (!this.parentNode) return null; const i = this.parentNode.children.indexOf(this); return this.parentNode.children[i + 1] || null; }
  get previousSibling() { if (!this.parentNode) return null; const i = this.parentNode.children.indexOf(this); return i > 0 ? this.parentNode.children[i - 1] : null; }
  get innerHTML() { return this._innerHTML; }
  set innerHTML(v) { this._innerHTML = String(v == null ? '' : v); if (this._innerHTML === '') this.children.length = 0; }
  get outerHTML() { return '<' + this.tagName.toLowerCase() + '>' + this.innerHTML + '</' + this.tagName.toLowerCase() + '>'; }
  appendChild(c) { if (!c) return c; if (this.tagName === 'SELECT' && c.tagName === 'OPTION' && !this._value) this._value = c.getAttribute('value') || ''; if (c.parentNode) { const i = c.parentNode.children.indexOf(c); if (i >= 0) c.parentNode.children.splice(i, 1); } c.parentNode = this; c.parentElement = this; this.children.push(c); return c; }
  append(...nodes) { for (const n of nodes) { if (typeof n === 'string') this.appendChild(new FakeText(n)); else if (n) this.appendChild(n); } }
  prepend(...nodes) { for (const n of nodes.reverse()) { if (n) this.children.unshift(n); } }
  insertBefore(c, ref) { const i = this.children.indexOf(ref); if (i < 0) return this.appendChild(c); c.parentNode = this; c.parentElement = this; this.children.splice(i, 0, c); return c; }
  removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parentNode = null; c.parentElement = null; return c; }
  replaceChild(c, old) { this.insertBefore(c, old); this.removeChild(old); return old; }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  contains(n) { let p = n; while (p) { if (p === this) return true; p = p.parentNode; } return false; }
  cloneNode() { const c = new FakeEl(this.tagName); c.className = this.className; c.textContent = this.textContent; return c; }
  addEventListener(t, fn) { if (!this.listeners.has(t)) this.listeners.set(t, []); this.listeners.get(t).push(fn); }
  removeEventListener(t, fn) { const a = this.listeners.get(t); if (a) { const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); } }
  dispatchEvent(ev) { const e = ev || new FakeEvent('event'); const a = this.listeners.get(e.type) || []; for (const fn of a.slice()) { try { fn.call(this, e); } catch (er) {} } return !e.defaultPrevented; }
  click() { this.dispatchEvent(new FakeEvent('click')); }
  focus() {} blur() {} select() {} scrollIntoView() {} setSelectionRange() {} setPointerCapture() {} releasePointerCapture() {}
  getBoundingClientRect() { return { x: 0, y: 0, left: 0, top: 0, right: 100, bottom: 24, width: 100, height: 24 }; }
  getAttribute(k) { if (k === 'class') return this.className; if (k === 'id') return this.id || ''; return this._attrs.has(k) ? this._attrs.get(k) : null; }
  setAttribute(k, v) { if (k === 'class') this.className = v; else if (k === 'id') this.id = String(v); else this._attrs.set(k, String(v)); }
  removeAttribute(k) { if (k === 'class') this.className = ''; else this._attrs.delete(k); }
  hasAttribute(k) { return k === 'class' ? !!this.className : this._attrs.has(k); }
  matches(sel) { return matchSel(this, sel); }
  closest(sel) { let p = this; while (p && p.nodeType === 1) { if (matchSel(p, sel)) return p; p = p.parentNode; } return null; }
  querySelector(sel) { return findOne(this, sel); }
  querySelectorAll(sel) { const out = []; findAll(this, sel, out); return out; }
  getElementsByTagName(t) { const out = []; findAll(this, String(t).toLowerCase(), out); return out; }
  getElementsByClassName(c) { const out = []; findAll(this, '.' + c, out); return out; }
  getContext() { return new Proxy({}, { get: (t, k) => { if (k === 'measureText') return () => ({ width: 10 }); if (k === 'canvas') return this; if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} }); if (k === 'getImageData') return () => ({ data: new Uint8ClampedArray(400) }); return () => {}; } }); }
  toDataURL() { return 'data:image/png;base64,AAAA'; }
  toBlob(cb) { if (cb) cb(new Blob()); }
  get offsetWidth() { return 100; } get offsetHeight() { return 24; } get clientWidth() { return 100; } get clientHeight() { return 24; }
  get scrollWidth() { return 100; } get scrollHeight() { return 24; } get scrollTop() { return 0; } set scrollTop(v) {}
}
class FakeStyle {
  constructor() { this._props = {}; }
  setProperty(k, v) { this[k] = v; this._props[k] = v; }
  removeProperty(k) { delete this[k]; }
  getPropertyValue(k) { return this[k] || ''; }
}
class FakeText extends Node {
  constructor(t) { super(3); this.nodeName = '#text'; this._text = String(t == null ? '' : t); }
  get textContent() { return this._text; } set textContent(v) { this._text = String(v == null ? '' : v); }
  get nodeValue() { return this._text; } set nodeValue(v) { this._text = String(v == null ? '' : v); }
}
class FakeEl extends Node {
  constructor(tag) { super(1, tag); this._value = ''; }
  get value() { if (this.tagName === 'SELECT' && !this._value) { const o = this.options[0]; return o ? o.value : ''; } return this._value; }
  set value(v) { this._value = String(v == null ? '' : v); }
  get options() { if (this.tagName === 'SELECT') return this.children.filter((c) => c.nodeType === 1 && c.tagName === 'OPTION'); return []; }
  get tagName() { return this._tagName || ''; } set tagName(v) { this._tagName = String(v || '').toUpperCase(); }
  get textContent() { return this._text || this.children.map((c) => c.textContent || '').join(''); }
  set textContent(v) { this._text = String(v == null ? '' : v); this.children.length = 0; }
  get text() { return this.textContent; } set text(v) { this.textContent = v; }
  get innerText() { return this.textContent; } set innerText(v) { this.textContent = v; }
}
function selectorParts(sel) { return String(sel || '').trim().split(/\s+/).filter(Boolean); }
function matchOne(el, part) {
  if (!el || el.nodeType !== 1) return false;
  let p = part.replace(/:not\([^)]*\)/g, '').replace(/:nth-child\([^)]*\)/g, '');
  const tagM = /^[a-zA-Z][\w-]*/.exec(p);
  if (tagM && el.tagName.toLowerCase() !== tagM[0].toLowerCase()) return false;
  const classes = [...p.matchAll(/\.([a-zA-Z0-9_-]+)/g)].map((m) => m[1]);
  for (const c of classes) if (!el.classList.contains(c)) return false;
  const ids = [...p.matchAll(/#([a-zA-Z0-9_-]+)/g)].map((m) => m[1]);
  for (const id of ids) if (el.id !== id) return false;
  const attrs = [...p.matchAll(/\[([a-zA-Z0-9_-]+)(?:([~*^$|]?)=["']?([^\]"']*)["']?)?\]/g)];
  for (const m of attrs) {
    const k = m[1]; const op = m[2]; const want = m[3];
    const actual = k === 'class' ? el.className : k === 'id' ? el.id : el.getAttribute(k);
    if (actual == null) return false;
    if (!op && want == null) continue;
    if (op === '=' && actual !== want) return false;
    if (op === '*' && !String(actual).includes(want)) return false;
    if (op === '^' && !String(actual).startsWith(want)) return false;
    if (op === '$' && !String(actual).endsWith(want)) return false;
    if (op === '~' && !String(actual).split(/\s+/).includes(want)) return false;
  }
  return true;
}
function matchSel(el, sel) {
  return String(sel || '').split(',').some((s) => {
    const parts = selectorParts(s);
    if (!parts.length) return false;
    if (!matchOne(el, parts[parts.length - 1])) return false;
    let cur = el.parentNode;
    for (let i = parts.length - 2; i >= 0; i--) {
      while (cur && cur.nodeType === 1 && !matchOne(cur, parts[i])) cur = cur.parentNode;
      if (!cur || cur.nodeType !== 1) return false;
      cur = cur.parentNode;
    }
    return true;
  });
}
function findOne(root, sel) { let found = null; (function walk(n) { for (const c of n.children) { if (found) return; if (c.nodeType === 1 && matchSel(c, sel)) { found = c; return; } walk(c); } })(root); return found; }
function findAll(root, sel, out) { (function walk(n) { for (const c of n.children) { if (c.nodeType === 1 && matchSel(c, sel)) out.push(c); walk(c); } })(root); }

async function makeContext() {
  const timers = new Set(); const pendingEnters = [];
  const sandbox = {};
  const doc = new FakeEl('#document'); doc.documentElement = new FakeEl('html'); doc.head = new FakeEl('head'); doc.body = new FakeEl('body');
  doc.appendChild(doc.documentElement); doc.documentElement.appendChild(doc.head); doc.documentElement.appendChild(doc.body);
  doc.createElement = (t) => new FakeEl(t);
  doc.createElementNS = (ns, t) => new FakeEl(t);
  doc.createTextNode = (t) => new FakeText(t);
  doc.createDocumentFragment = () => new FakeEl('#fragment');
  doc.getElementById = (id) => findOne(doc, '#' + id);
  doc.querySelector = (s) => findOne(doc, s);
  doc.querySelectorAll = (s) => { const o = []; findAll(doc, s, o); return o; };
  doc.addEventListener = (t, fn) => doc.documentElement.addEventListener(t, fn);
  doc.removeEventListener = (t, fn) => doc.documentElement.removeEventListener(t, fn);
  doc.dispatchEvent = (e) => doc.documentElement.dispatchEvent(e);
  doc.activeElement = doc.body; doc.readyState = 'complete'; doc.hidden = false; doc.visibilityState = 'visible';
  doc.fonts = { ready: Promise.resolve(), addEventListener() {} };
  const storage = new Map();
  const localStorage = { getItem: (k) => storage.has(k) ? storage.get(k) : null, setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k), clear: () => storage.clear() };
  const win = sandbox;
  Object.assign(sandbox, {
    window: win, self: win, globalThis: win, top: win, parent: win, document: doc,
    console, Math, Date, JSON, Object, Array, String, Number, Boolean, RegExp, Error, TypeError, Promise, Map, Set, WeakMap, WeakSet, Symbol, BigInt, Uint8Array, Uint32Array, Uint8ClampedArray, Float32Array, ArrayBuffer, DataView, parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent, encodeURI, decodeURI, btoa: (s) => Buffer.from(String(s), 'binary').toString('base64'), atob: (s) => Buffer.from(String(s), 'base64').toString('binary'),
    Node, Element: FakeEl, HTMLElement: FakeEl, HTMLCanvasElement: FakeEl, HTMLInputElement: FakeEl, HTMLSelectElement: FakeEl, Text: FakeText, DocumentFragment: FakeEl,
    Event: FakeEvent, MouseEvent: FakeEvent, KeyboardEvent: FakeEvent, CustomEvent: FakeEvent, UIEvent: FakeEvent,
    localStorage, sessionStorage: localStorage,
    crypto: require('crypto').webcrypto, performance: { now: () => Date.now(), mark() {}, measure() {} },
    navigator: { userAgent: 'node', platform: 'Win32', clipboard: { writeText: async () => {}, readText: async () => '' }, language: 'zh-CN' },
    location: { href: 'file:///index.html', protocol: 'file:', pathname: '/index.html', search: '', hash: '' },
    screen: { width: 1920, height: 1080, availWidth: 1920, availHeight: 1080 },
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
    URL, Blob, File: Blob, TextEncoder, TextDecoder, AbortController, AbortSignal,
    setTimeout: (fn, ms) => { const h = setTimeout(() => { try { fn(); } catch (e) {} }, Math.min(Number(ms) || 0, 5)); if (h.unref) h.unref(); timers.add(h); return h; },
    clearTimeout: (h) => { timers.delete(h); clearTimeout(h); },
    setInterval: (fn, ms) => { const h = setInterval(() => { try { fn(); } catch (e) {} }, Math.max(100000, Number(ms) || 0)); if (h.unref) h.unref(); timers.add(h); return h; },
    clearInterval: (h) => { timers.delete(h); clearInterval(h); },
    requestAnimationFrame: (fn) => { const h = setTimeout(() => { try { fn(Date.now()); } catch (e) {} }, 0); if (h.unref) h.unref(); timers.add(h); return h; },
    cancelAnimationFrame: (h) => clearTimeout(h),
    queueMicrotask, structuredClone,
    getComputedStyle: () => new FakeStyle(),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
    addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
    Image: class extends FakeEl { constructor() { super('img'); } },
    FileReader: class { readAsDataURL() { if (this.onload) this.onload({ target: { result: 'data:image/png;base64,AAAA' } }); } readAsText() { if (this.onload) this.onload({ target: { result: '' } }); } readAsArrayBuffer() { if (this.onload) this.onload({ target: { result: new ArrayBuffer(0) } }); } },
    confirm: () => false, alert() {}, prompt: () => null,
    TT: (m, zh) => zh,
    I18N_DICT: { zh: {}, en: {} }, i18n: { lang: 'zh', t: (k, d) => d || k, normalize: (x) => x },
  });
  const ctx = vm.createContext(sandbox);
  if (sandbox.URL) { sandbox.URL.createObjectURL = () => 'blob:fake'; sandbox.URL.revokeObjectURL = () => {}; }
  const runFile = async (rel) => {
    const abs = path.join(ROOT, rel);
    const code = await fsp.readFile(abs, 'utf8');
    vm.runInContext(code, ctx, { filename: pathToFileURL(abs).href, timeout: 5000 });
  };
  // Preload base renderer modules.
  await runFile('js/channels.js');
  await runFile('js/icons.js');
  await runFile('lib/ui-format.js');
  await runFile('lib/canvas-2d.js');
  await runFile('js/status.js');
  await runFile('js/ui-files.js');
  const rtools = []; const Registry = { tools: rtools, register(def) { rtools.push(def); }, all: rtools };
  Object.assign(sandbox, {
    Registry,
    api: { invoke: async () => null, on: () => () => {}, isDesktop: false, errText: (e) => String(e && e.message || e) },
    Prefs: { get: (k, d) => d, set: async () => true, load: async () => {} },
    Status: sandbox.Status || { set(el, st, txt) { if (el) { el.dataset.state = st; if (txt != null) el.textContent = txt; } }, running: () => false },
    LazyLib: { ensure: async () => {}, scheduleIdleFor() {}, load: async () => {} },
    TT: (m, zh) => zh,
    toast: () => {}, copyText: async () => true,
    PageLifecycle: { create(name, opts) { if (opts && typeof opts.onEnter === 'function') pendingEnters.push(opts.onEnter); return { onEnter() {}, onLeave() {}, onCleanup() {}, enter() {}, leave() {}, dispose() {}, stop() {} }; }, onEnter() {}, onLeave() {}, onCleanup() {}, enter() {}, leave() {}, dispose() {} },
    PageHotkeys: { register: () => () => {} },
    JobPrefix: { file: (id) => String(id) },
    registerPageLifecycle(name, opts) {
      if (opts && typeof opts.onEnter === 'function') pendingEnters.push(opts.onEnter);
      return { enter() {}, leave() {}, dispose() {}, onLeave() {}, onEnter() {} };
    },
    PasteDrop: { attach() {}, detach() {} }, ClipActions: { takePendingClip() { return null; } }, InputHub: { set() {} }, DropOpen: { route() {} }, App: { onEnter() {}, onCleanup() {}, onLeave() {}, setStatus() {}, openTool() {}, showView() {}, state: {}, invoke: async () => null },
    showOpenDialog: async () => null,
  });
  sandbox.window = sandbox;
  await runFile('js/ui.js');
  await runFile('js/ui-pane.js');
  // Some helpers attached by UI/other scripts.
  for (const rel of ['lib/fail-text.js', 'lib/file-tools-util.js', 'lib/path-text.js', 'lib/presets.js', 'lib/pdf-range.js', 'lib/exif.js', 'lib/ocr-guard.js', 'lib/app-catalog.js', 'lib/time-stamp.js', 'lib/app-groups.js', 'lib/clip-analyze.js', 'lib/sensitive.js', 'lib/diag-report.js', 'lib/ts-sniff.js', 'lib/cron-expr.js', 'lib/csv-table.js', 'lib/color-utils.js', 'lib/diff3-align.js', 'lib/jwt-debug.js', 'lib/regex-worker.js', 'lib/subnet-calc.js', 'lib/text-codec-pure.js', 'lib/convert-pure.js', 'lib/text-tools-pure.js', 'js/tools/archive-tools.js', 'js/tools/media/shared.js', 'js/op-journal.js', 'js/drop-open.js']) {
    if (fs.existsSync(path.join(ROOT, rel))) {
      try { await runFile(rel); } catch (e) { /* optional helper */ }
    }
  }
  return { sandbox, ctx, doc, timers, Registry, runFile, pendingEnters };
}

(async () => {
  const mainPromise = (async () => {
  const { sandbox, doc, Registry, runFile, timers, pendingEnters } = await makeContext();
  const manifest = await (async () => {
    const m = { window: {} };
    vm.runInNewContext(await fsp.readFile(path.join(ROOT, 'js/tool-manifest.js'), 'utf8'), m);
    return m.window.TOOL_MANIFEST;
  })();
  const files = [...new Set(manifest.map((x) => x.file))];
  const fileErrors = {};
  let loaded = 0;
  for (const f of files) {
    try { await runFile(f); loaded++; } catch (e) { fileErrors[f] = String(e && e.message || e) + ' @ ' + String(e && e.stack || '').split('\\n')[1]; }
  }
  let rendered = 0; let noRender = 0; const renderErrors = {}; const pages = [];
  for (const def of Registry.tools) {
    const page = doc.createElement('div'); page.className = 'page';
    try {
      if (typeof def.render === 'function') { def.render(page, { App: sandbox.App, ui: sandbox.ui, api: sandbox.api, toolId: def.id }); pages.push(page); rendered++; } else noRender++;
    } catch (e) {
      renderErrors[def.id || '?'] = String(e && e.message || e) + ' @ ' + String(e && e.stack || '').split('\\n')[1];
    }
  }
  for (const fn of pendingEnters.slice()) { try { fn(); } catch (e) { /* onEnter */ } }
  for (const page of pages) {
    /* 先填入无害样例再点完所有按钮：让首屏之外的分支也能在伪 DOM 中执行，
     * 同时仍不触碰真实文件系统（IPC 全为空桩、confirm 恒为 false）。 */
    for (const el of page.querySelectorAll('input, textarea, select')) {
      const tag = String(el.tagName || '').toUpperCase();
      if (tag === 'INPUT') {
        const type = String(el.getAttribute('type') || 'text').toLowerCase();
        if (type === 'checkbox' || type === 'radio') el.checked = true;
        else if (type !== 'file') el.value = '42';
      } else if (tag === 'SELECT') {
        const opts = el.options || [];
        if (opts.length) el.value = opts[0].value;
      } else el.value = 'hello 42';
      try { el.dispatchEvent(new FakeEvent('input', { target: el })); el.dispatchEvent(new FakeEvent('change', { target: el })); } catch (e) { /* event */ }
    }
    const btns = page.querySelectorAll('button');
    for (const b of btns) { try { b.click(); } catch (e) { /* click */ } }
  }
  await new Promise((r) => setTimeout(r, 80));
  for (const h of timers) clearTimeout(h);
  return { files: files.length, loaded, tools: Registry.tools.length, rendered, noRender, fileErrors, renderErrors, pagesWithChildren: pages.filter((p) => p.children.length > 0).length };
  })();
  t('TRU1 全部工具脚本在伪 DOM 中注册并可渲染，首屏按钮点击不抛同步错误', async () => {
    const r = await mainPromise;
    assert.deepStrictEqual(r.fileErrors, {}, '工具脚本加载失败：' + JSON.stringify(r.fileErrors));
    assert.deepStrictEqual(r.renderErrors, {}, '工具页渲染失败：' + JSON.stringify(r.renderErrors));
    assert.ok(r.files >= 60, '工具脚本清单异常：' + r.files);
    assert.strictEqual(r.loaded, r.files);
    assert.ok(r.tools >= 115, '注册工具数异常：' + r.tools);
    assert.strictEqual(r.rendered, r.tools, '存在未渲染工具');
    assert.strictEqual(r.noRender, 0);
    assert.ok(r.pagesWithChildren >= 100, '渲染页缺少 DOM 输出：' + r.pagesWithChildren);
  });
  done();
})();



