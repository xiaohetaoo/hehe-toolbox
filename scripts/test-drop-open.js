'use strict';
/* drop-open.js 行为回归：全局拖拽遮罩、去抖、超级拖拽兜底、路由、选择面板与待处理队列。 */
const assert = require('assert');
const vm = require('vm');
const path = require('path');
const { t, done, srcText } = require('./lib/harness');

class FakeEl {
  constructor(tag) {
    this.tagName = String(tag || 'div').toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.listeners = {};
    this.dataset = {};
    this.style = {};
    this.className = '';
    this.textContent = '';
    this.isConnected = true;
    this.attrs = {};
    this.focused = false;
    this.classList = {
      add: (c) => { const s = new Set(this.className.split(/\s+/).filter(Boolean)); s.add(c); this.className = [...s].join(' '); },
      remove: (c) => { this.className = this.className.split(/\s+/).filter((x) => x && x !== c).join(' '); },
      toggle: (c, on) => { if (on === undefined ? !this.classList.contains(c) : on) this.classList.add(c); else this.classList.remove(c); },
      contains: (c) => this.className.split(/\s+/).includes(c),
    };
  }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  addEventListener(type, fn) { (this.listeners[type] || (this.listeners[type] = [])).push(fn); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  focus() { this.focused = true; }
  dispatch(type, ev) { for (const fn of (this.listeners[type] || [])) fn(ev); }
  matches(sel) { return sel.startsWith('.') ? this.classList.contains(sel.slice(1)) : this.tagName === sel.toUpperCase(); }
  closest(sel) { let e = this; while (e) { if (e.matches && e.matches(sel)) return e; e = e.parentNode; } return null; }
  querySelectorAll(sel) {
    const out = [];
    const walk = (n) => { for (const c of n.children || []) { if (c.matches && c.matches(sel)) out.push(c); walk(c); } };
    walk(this);
    return out;
  }
  querySelector(sel) {
    if (this.className === 'drop-overlay' && sel === '.drop-overlay-title') return this._title || (this._title = new FakeEl('div'));
    if (this.className === 'drop-overlay' && sel === '.drop-overlay-sub') return this._sub || (this._sub = new FakeEl('div'));
    return this.querySelectorAll(sel)[0] || null;
  }
}

function makeEnv(opts) {
  opts = opts || {};
  const listeners = { document: {}, window: {} };
  const doc = new FakeEl('document');
  doc.createElement = (tag) => new FakeEl(tag);
  doc.body = doc.appendChild(new FakeEl('body'));
  doc.addEventListener = (type, fn) => { (listeners.document[type] || (listeners.document[type] = [])).push(fn); };
  const toasts = [];
  const modals = [];
  const opened = [];
  const timers = [];
  const ui = opts.ui || {
    toast: (msg, type, dur) => { toasts.push({ msg, type, dur }); },
    div: (cls, ...children) => {
      const el = new FakeEl('div'); el.className = cls || '';
      for (const c of children) {
        if (c instanceof FakeEl) el.appendChild(c);
        else if (c !== undefined && c !== null) { const x = new FakeEl('span'); x.textContent = String(c); el.appendChild(x); }
      }
      return el;
    },
    icon: (name) => { const e = new FakeEl('span'); e.textContent = 'icon:' + name; return e; },
    makeButtonLike: (el, label) => { el.ariaLabel = label; },
    modal: (o) => { const m = { closed: false, o, close() { this.closed = true; } }; modals.push(m); return m; },
    btn: (label, cls, cb) => { const b = new FakeEl('button'); b.textContent = label; b.className = cls; b.addEventListener('click', cb); return b; },
    expandDroppedPaths: opts.expand || (async (paths) => ({ files: paths, dirs: 0 })),
    expandNotice: opts.expandNotice || (() => ''),
  };
  const tools = opts.tools || {
    a: { id: 'a', name: '工具A', desc: '描述A', icon: 'wrench' },
    b: { id: 'b', name: '工具B', desc: '描述B', icon: 'scissors' },
    c: { id: 'c', name: '工具C', desc: '描述C', icon: 'copy' },
  };
  const R = {
    get: (id) => tools[id],
    toolName: (t) => t && t.name,
    toolDesc: (t) => t && t.desc,
  };
  let routeResult = opts.route || { candidates: [], exts: [], byExt: {} };
  const DropRoute = { route: () => routeResult };
  const errText = (e) => (e && e.message) ? e.message : String(e);
  const win = {
    i18n: opts.i18n,
    api: { getPathForFile: opts.getPathForFile || ((f) => f.path), errText },
    ui,
    Registry: R,
    DropRoute,
    App: { openTool: (id) => opened.push(id) },
    SuperDrop: opts.SuperDrop,
    addEventListener: (type, fn) => { (listeners.window[type] || (listeners.window[type] = [])).push(fn); },
  };
  const sandbox = {
    window: win, document: doc,
    setTimeout: (fn, ms) => { timers.push({ fn, ms, cleared: false }); return timers.length; },
    clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].cleared = true; },
    Date, Set, Array, Object, String, Number, Boolean, JSON, Promise, Math, console,
  };
  vm.runInNewContext(srcText('js/drop-open.js'), sandbox, { filename: path.join(__dirname, '..', 'js', 'drop-open.js') });
  const API = win.DropOpen;
  assert.ok(API && typeof API.bind === 'function', 'DropOpen 应挂到 window');
  function fireDoc(type, ev) {
    for (const fn of (listeners.document[type] || [])) fn(ev);
    return ev;
  }
  function flushTimers() {
    for (const tm of timers.splice(0)) if (!tm.cleared) tm.fn();
  }
  return { win, doc, api: API, ui, R, toasts, modals, opened, timers, listeners, fireDoc, flushTimers, setRoute: (r) => { routeResult = r; }, DropRoute };
}

function filesEvent(paths, extra) {
  return Object.assign({
    defaultPrevented: false,
    dataTransfer: { types: ['Files'], files: paths.map((p) => ({ path: p })), items: paths.map(() => ({})) },
    preventDefault() { this.defaultPrevented = true; },
  }, extra || {});
}

t('DO1 bind 幂等，dragover 只接文件并显示项目数遮罩', () => {
  const e = makeEnv();
  e.api.bind();
  e.api.bind();
  assert.strictEqual(e.listeners.document.dragover.length, 1, '重复 bind 不能重复注册');
  const text = e.fireDoc('dragover', { defaultPrevented: false, dataTransfer: { types: ['text/plain'], files: [], items: [] }, preventDefault() { throw new Error('不应阻止文本拖拽'); } });
  assert.strictEqual(text.defaultPrevented, false, '非 Files 拖拽不应 intercept');
  const ev = filesEvent(['a.png', 'b.pdf']);
  e.fireDoc('dragover', ev);
  assert.strictEqual(ev.defaultPrevented, true, 'Files dragover 必须 preventDefault');
  const overlay = e.doc.body.children.find((c) => c.classList && c.classList.contains('drop-overlay'));
  assert.ok(overlay && overlay.classList.contains('on'), '应显示拖拽遮罩');
  assert.strictEqual(overlay._title.textContent, '松开以打开');
  assert.strictEqual(overlay._sub.textContent, '2 个项目');
});

t('DO2 dragenter/dragleave 深度计数，归零才隐藏；blur 兜底隐藏', () => {
  const e = makeEnv();
  e.api.bind();
  const ev = filesEvent(['a.png']);
  e.fireDoc('dragenter', ev); e.fireDoc('dragenter', ev);
  e.fireDoc('dragover', ev);
  const overlay = e.doc.body.children.find((c) => c.classList && c.classList.contains('drop-overlay'));
  e.fireDoc('dragleave', ev);
  assert.ok(overlay.classList.contains('on'), '子元素 leave 不应提前隐藏');
  e.fireDoc('dragleave', ev);
  assert.ok(!overlay.classList.contains('on'), '计数归零应隐藏');
  e.fireDoc('dragover', ev);
  for (const fn of (e.listeners.window.blur || [])) fn();
  assert.ok(!overlay.classList.contains('on'), '窗口失焦应兜底隐藏');
});

t('DO3 drop 缺路径提示、无有效 api 静默返回、busy 时拒绝新拖拽并提示', async () => {
  const noPath = makeEnv({ getPathForFile: () => '' });
  noPath.api.bind();
  noPath.fireDoc('drop', filesEvent(['x.png']));
  await Promise.resolve(); await Promise.resolve();
  assert.ok(noPath.toasts.some((x) => /无法获取文件路径/.test(x.msg)), '拿不到路径要提示');

  const noApi = makeEnv({ getPathForFile: undefined });
  noApi.win.api.getPathForFile = undefined;
  noApi.api.bind();
  noApi.fireDoc('drop', filesEvent(['x.png']));
  await Promise.resolve();
  assert.strictEqual(noApi.toasts.length, 0, '无 api.getPathForFile 时应静默返回');

  let resolveSuper;
  const busy = makeEnv({ SuperDrop: { open: () => new Promise((r) => { resolveSuper = r; }) } });
  busy.api.bind();
  busy.fireDoc('drop', filesEvent(['x.png']));
  await Promise.resolve();
  busy.fireDoc('drop', filesEvent(['y.png']));
  assert.ok(busy.toasts.some((x) => /正在识别上一批文件/.test(x.msg)), 'busy 时应提示稍候');
  resolveSuper(true);
  await Promise.resolve(); await Promise.resolve();
});

t('DO4 handleFiles：SuperDrop 返回 true 接管；返回 false/抛错则回退工具路由', async () => {
  const fallbackCalls = [];
  const e = makeEnv({
    SuperDrop: { open: async (paths) => { fallbackCalls.push(paths); return false; } },
    route: { candidates: ['a'], exts: ['png'], byExt: { png: ['a'] } },
  });
  e.api.bind();
  e.fireDoc('drop', filesEvent(['p.png']));
  await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(JSON.stringify(fallbackCalls), JSON.stringify([['p.png']]));
  assert.deepStrictEqual(e.opened, ['a'], 'SuperDrop 返回 false 应回退并打开唯一候选');

  const e2 = makeEnv({
    SuperDrop: { open: async () => { throw new Error('卡坏了'); } },
    route: { candidates: [], exts: ['png'], byExt: { png: [] } },
  });
  e2.api.bind();
  e2.fireDoc('drop', filesEvent(['q.png']));
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(e2.toasts.some((x) => /说明卡打开失败，改用工具路由：卡坏了/.test(x.msg)), 'SuperDrop 抛错要提示并继续');
  assert.ok(e2.toasts.some((x) => /没有工具能处理这个类型：png/.test(x.msg)), '回退路由无候选要提示');
});

t('DO5 目录展开提示、候选零个/多个/唯一分支', async () => {
  const expanded = makeEnv({
    expand: async (paths) => ({ files: paths.concat(['inner/a.png']), dirs: 1 }),
    route: { candidates: [], exts: ['png'], byExt: { png: [] } },
  });
  expanded.api.bind();
  expanded.fireDoc('drop', filesEvent(['dir']));
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(expanded.toasts.some((x) => /已从 1 个文件夹展开 2 个文件/.test(x.msg)), '展开目录应有提示');

  const withNotice = makeEnv({
    expand: async (paths) => ({ files: paths, dirs: 1 }),
    expandNotice: () => '已达上限',
    route: { candidates: [], exts: [], byExt: {} },
  });
  withNotice.api.bind();
  withNotice.fireDoc('drop', filesEvent(['dir']));
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(withNotice.toasts.some((x) => x.msg === '已达上限'), 'expandNotice 提示优先');
  assert.ok(withNotice.toasts.some((x) => /（无扩展名）/.test(x.msg)), '无扩展名提示');
});

t('DO6 唯一候选写入按工具过滤的待处理队列，1.5 秒无人取走兜底提示', () => {
  const e = makeEnv();
  e.api.bind();
  e.api.openWithTool('a', ['x.png'], { exts: ['png'] });
  assert.deepStrictEqual(e.opened, ['a']);
  const p = e.win.__pendingDrop;
  assert.ok(p && p.toolId === 'a' && p.paths[0] === 'x.png' && p.exts[0] === 'png');
  assert.deepStrictEqual(e.api.takePending('b'), null, '别的工具不能取走');
  assert.ok(e.win.__pendingDrop, '不匹配时队列保留');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(e.api.takePending('a'))), { paths: ['x.png'], exts: ['png'] });
  assert.strictEqual(e.win.__pendingDrop, null, '取走后清空');
  e.flushTimers();
  assert.strictEqual(e.toasts.length, 0, '已被取走时兜底不应提示');

  e.api.openWithTool('a', ['y.pdf'], { exts: ['pdf'] });
  e.flushTimers();
  assert.ok(e.toasts.some((x) => /这个工具不支持拖入文件/.test(x.msg) && /pdf/.test(x.msg)), '无人取走 1.5 秒后要提示');
  assert.strictEqual(e.win.__pendingDrop, null);
});

t('DO7 openWithTool 打开失败清理队列并提示；takePending 过期与无 toolId 兼容', () => {
  const e = makeEnv();
  e.win.App.openTool = () => { throw new Error('窗口坏了'); };
  e.api.openWithTool('a', ['x.png'], { exts: ['png'] });
  assert.strictEqual(e.win.__pendingDrop, null, '打开失败要清理队列');
  assert.ok(e.toasts.some((x) => /打开工具失败：窗口坏了/.test(x.msg)));

  e.win.__pendingDrop = { toolId: 'a', paths: ['z'], exts: ['z'], at: Date.now() - 40000 };
  assert.strictEqual(e.api.takePending('a'), null, '过期队列应丢弃');
  assert.strictEqual(e.win.__pendingDrop, null);
  e.win.__pendingDrop = { paths: ['clip.png'], exts: ['png'], at: Date.now() };
  assert.deepStrictEqual(JSON.parse(JSON.stringify(e.api.takePending('any'))), { paths: ['clip.png'], exts: ['png'] }, '无 toolId 的队列谁先到谁取');
});

t('DO8 歧义选择面板：按扩展名分组、鼠标/键盘/双击确认与取消', () => {
  const e = makeEnv();
  e.api.bind();
  const r = {
    candidates: ['a', 'b'], exts: ['png', 'pdf'],
    byExt: { png: ['a', 'b'], pdf: ['c'] },
  };
  const m = e.api.showPicker(['x.png', 'y.pdf'], r);
  assert.ok(m && e.modals.length === 1);
  const body = m.o.body;
  const rows = body.querySelectorAll('.drop-pick-row');
  assert.deepStrictEqual(rows.map((x) => x.dataset.toolId), ['a', 'b', 'c'], '多扩展名按扩展名分组并去重');
  assert.ok(rows[0].classList.contains('on'), '默认高亮第一项');
  assert.ok(rows.every((x) => x.ariaLabel), '行应有可访问名称');
  e.flushTimers();
  assert.strictEqual(body.focused, true, '面板打开后聚焦 body');

  const rowC = rows[2];
  body.dispatch('click', { target: rowC });
  assert.ok(rowC.classList.contains('on') && !rows[0].classList.contains('on'), '点击切高亮');
  body.dispatch('keydown', { key: 'ArrowDown', preventDefault() {} });
  assert.ok(rows[0].classList.contains('on'), '方向键循环到第一项');
  body.dispatch('keydown', { key: 'ArrowUp', preventDefault() {} });
  assert.ok(rowC.classList.contains('on'), '方向键向上循环到最后一项');
  body.dispatch('keydown', { key: 'Enter', preventDefault() {} });
  assert.strictEqual(m.closed, true);
  assert.deepStrictEqual(e.opened, ['c'], '回车打开当前高亮工具');

  const e2 = makeEnv();
  const r2 = { candidates: ['a', 'b'], exts: ['png'], byExt: { png: ['a', 'b'] } };
  const m2 = e2.api.showPicker(['x.png'], r2);
  const rows2 = m2.o.body.querySelectorAll('.drop-pick-row');
  m2.o.body.dispatch('dblclick', { target: rows2[1] });
  assert.deepStrictEqual(e2.opened, ['b'], '双击打开对应工具');
  m2.o.foot[0].dispatch('click', {});
  assert.strictEqual(m2.closed, true, '取消按钮关闭面板');
});

t('DO9 makeRow 无候选命中时只显示工具描述，不拼可处理扩展名', () => {
  const e = makeEnv();
  const r = { candidates: ['a'], exts: ['exe'], byExt: { exe: [] } };
  const m = e.api.showPicker(['x.exe'], r);
  const row = m.o.body.querySelector('.drop-pick-row');
  const info = row.querySelector('.drop-pick-row-info');
  const textOf = (el) => String(el.textContent || '') + (el.children || []).map(textOf).join('');
  const texts = info.children.map(textOf).join('|');
  assert.ok(!/可处理/.test(texts), '命中不到扩展名时不应显示可处理文案');
  assert.ok(/描述A/.test(texts), '应显示工具描述');
});

done();