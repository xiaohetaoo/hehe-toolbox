'use strict';
/* 媒体三页（av-convert / video-press / video-trim）后台续跑行为测试（#115）。
 *
 * 锁的是四件事：
 *   1) 长任务已进入主进程后切页：不 kill、不退订，任务留在后台；
 *   2) 回页后取消按钮仍可用，点取消真的按本任务 id 发 job:kill；
 *   3) 预检阶段（STATUS / UNIQUE_PATH）切页：不启动 ffmpeg，维持旧的“离页即止”；
 *   4) 页面被保活淘汰后重建：从 job:list 认领仍在跑的同前缀任务，并能取消。
 * 全部用 vm 加载真实页面源码 + 假 DOM/IPC，不读源码文本做断言。
 */
const vm = require('vm');
const { t, done, assert, readSrc: readProject } = require('./lib/harness');
const JobQueue = require('../lib/job-queue');

class El {
  constructor(tag, attrs, children) {
    this.tagName = String(tag || 'div').toUpperCase();
    this.tag = tag || 'div';
    this.attrs = Object.assign({}, attrs || {});
    this.className = this.attrs.class || '';
    this.style = Object.assign({}, this.attrs.style || {});
    this.children = [];
    this.listeners = {};
    this.disabled = !!this.attrs.disabled;
    this.checked = !!this.attrs.checked;
    this.title = this.attrs.title || '';
    this._text = '';
    this._html = '';
    this.isConnected = true;
    this.currentTime = 0;
    this._click = null;
    this.value = this.attrs.value != null ? this.attrs.value : '';
    for (const c of (children || [])) if (c) this.appendChild(c);
    if (this.tag === 'select' && !this.value) {
      const opt = this.querySelector('option');
      if (opt) this.value = opt.value;
    }
  }
  set textContent(v) { this._text = String(v == null ? '' : v); this.children = []; }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  set innerHTML(v) { this._html = String(v == null ? '' : v); this.children = []; }
  get innerHTML() { return this._html; }
  appendChild(c) { this.children.push(c); return c; }
  addEventListener(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); }
  dispatchEvent(ev) { for (const fn of (this.listeners[ev.type] || [])) fn(ev); return true; }
  removeAttribute() {}
  pause() { this.paused = true; }
  querySelector(sel) {
    if (sel && sel.startsWith('.')) {
      const cls = sel.slice(1);
      for (const c of this.children) {
        if (String(c.className || '').split(/\s+/).includes(cls)) return c;
        const hit = c.querySelector(sel);
        if (hit) return hit;
      }
      return null;
    }
    for (const c of this.children) {
      if (c.tag === sel) return c;
      const hit = c.querySelector(sel);
      if (hit) return hit;
    }
    return null;
  }
  click() { if (typeof this._click === 'function') return this._click(); }
}

function walk(node, fn) {
  if (!node || typeof node !== 'object') return;
  fn(node);
  for (const c of (node.children || [])) walk(c, fn);
}
function findBtn(root, label) {
  let hit = null;
  walk(root, (n) => { if (!hit && n.tag === 'button' && String(n.textContent).includes(label)) hit = n; });
  return hit;
}
function makeRow() {
  const tag = new El('span', { class: 'tag tag-gray av-tag' });
  const bar = new El('div');
  const fill = new El('div', { class: 'progress-fill' });
  bar.appendChild(fill);
  const err = new El('span', { class: 'field-err av-err' });
  const size = new El('span', { class: 'vp-size field-hint' });
  const row = new El('div', {}, [tag, bar, err, size]);
  return row;
}

function flush() {
  return new Promise((r) => setTimeout(r, 0));
}

const PAGES = [
  { tool: 'av-convert', prefix: 'avc', ch: 'ffmpeg:convert', start: '开始转换', file: 'js/tools/media/av-convert.js' },
  { tool: 'video-press', prefix: 'prs', ch: 'ffmpeg:press', start: '开始压制', file: 'js/tools/media/video-press.js' },
  { tool: 'video-trim', prefix: 'vtr', ch: 'ffmpeg:trim', start: '开始裁剪', file: 'js/tools/media/video-trim.js' },
];

function makeHarness(spec, opts) {
  const o = opts || {};
  const state = {
    kills: [], longCalls: [], jobLists: o.jobs || [], longResolve: null, longReject: null,
    subs: [], toasts: [], lc: null, tool: null, page: new El('div'),
  };
  const sandbox = {
    console,
    setTimeout, clearTimeout, Promise, JSON, Math, Number, String, Array, Object, RegExp, Error,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  /* 状态行语义状态（js/status.js）的轻量替身：假 DOM 没有属性表，只挂普通字段。 */
  sandbox.Status = {
    set(el, st, text) { if (el) { el.__st = st; if (text !== undefined) el.textContent = text; } return el; },
    get: (el) => (el && el.__st) || 'idle',
    is: (el, ...sts) => sts.includes((el && el.__st) || 'idle'),
    isRunning: (el) => ((el && el.__st) || 'idle') === 'running',
    isFinished: (el) => ['done', 'error', 'cancelled'].includes((el && el.__st) || 'idle'),
    clear(el) { if (el) { el.__st = 'idle'; el.textContent = ''; } return el; },
  };
  sandbox.h = (tag, attrs, ...kids) => new El(tag, attrs, kids.map((k) => (typeof k === 'string' ? Object.assign(new El('#text'), { _text: k }) : k)));
  const div = (...args) => {
    const kids = [];
    for (const a of args) {
      if (typeof a === 'string') { if (a === 'card' || a === 'card-title' || a === 'form-row' || a === 'field-hint') continue; kids.push(Object.assign(new El('#text'), { _text: a })); }
      else if (a) kids.push(a);
    }
    return new El('div', {}, kids);
  };
  const btn = (label, cls, fn) => {
    const b = new El('button', { class: cls }, [Object.assign(new El('#text'), { _text: label })]);
    b._click = fn;
    return b;
  };
  const toast = (msg, kind) => state.toasts.push({ msg, kind });
  let rowCache = null;
  const rows = () => { if (!rowCache) rowCache = [makeRow(), makeRow()]; return rowCache; };
  const picker = {
    el: new El('div', { class: 'picker' }),
    paths: o.empty ? [] : ['C:/tmp/a.mp4'],
    get count() { return this.paths.length; },
    setLocked(v) { this.locked = v; },
    clear() { this.paths = []; },
    add() {},
    list: { rowAt: (i) => rows()[i] || null, refresh() {}, add() {} },
  };
  const progressEl = () => ({
    el: new El('div', { class: 'progress' }),
    show() {}, hide() {}, set(v) { this.pct = v; },
  });
  sandbox.ui = {
    escapeHtml: (s) => String(s), div, btn, toast, filePicker: () => picker, fmtBytes: (n) => String(n) + 'B',
    progressEl,
  };
  sandbox.Channels = { CHANNELS: {
    FFMPEG: { STATUS: 'ffmpeg:status', PROBE: 'ffmpeg:probe', CONVERT: 'ffmpeg:convert', PRESS: 'ffmpeg:press', TRIM: 'ffmpeg:trim' },
    FS: { UNIQUE_PATH: 'fs:unique-path' },
    STORE: { GET: 'store:get', SET: 'store:set' },
    JOB: { KILL: 'job:kill', LIST: 'job:list' },
    DIALOG: { OPEN: 'dialog:open' },
  } };
  sandbox.PathText = { dirname: () => 'C:/tmp' };
  sandbox.JobQueue = JobQueue;
  sandbox.shouldKillJob = (id) => {
    if (!id) return false;
    return !JobQueue.continuesOnLeave(id);
  };
  sandbox.App = {
    openTool() {},
    onCleanup(fn) { sandbox.__cleanups = sandbox.__cleanups || []; sandbox.__cleanups.push(fn); },
    onEnter(fn) { sandbox.__enters = sandbox.__enters || []; sandbox.__enters.push(fn); },
  };
  sandbox.registerPageLifecycle = (name, op) => {
    state.lc = op;
    sandbox.App.onCleanup(() => { if (op.onLeave) op.onLeave(); });
    if (op.onEnter) sandbox.App.onEnter(() => op.onEnter());
    return { leave() { if (op.onLeave) op.onLeave(); }, enter() { if (op.onEnter) op.onEnter(); } };
  };
  sandbox.JobPrefix = {
    belongsTo: (id, prefix) => new RegExp('^' + prefix + '\\d+$').test(String(id || '')),
    subscribe(prefix, handler, so) {
      const sub = {
        prefix, handler, claimed: (so && so.claimId) || null, closed: false,
        off(options) { this.closed = true; state.lastUnsub = options || null; },
      };
      state.subs.push(sub);
      return (options) => sub.off(options);
    },
  };
  sandbox.invoke = (ch, ...args) => {
    if (ch === 'ffmpeg:status') return Promise.resolve({ ffmpeg: 'ffmpeg' });
    if (ch === 'ffmpeg:probe') {
      return Promise.resolve({
        format: { duration: 60, size: 1000000 },
        streams: [{ codec_type: 'video', width: 640, height: 360 }, { codec_type: 'audio' }],
      });
    }
    if (ch === 'fs:unique-path') return Promise.resolve('C:/tmp/a_trim.mp4');
    if (ch === 'job:list') return Promise.resolve(state.jobLists);
    if (ch === 'job:kill') { state.kills.push(args[0]); return Promise.resolve({ ok: true, cancelled: true }); }
    if (ch === 'store:get') return Promise.resolve(args[1] !== undefined ? args[1] : {});
    if (ch === 'store:set') return Promise.resolve({ ok: true });
    if (ch === spec.ch) {
      state.longCalls.push(args[0]);
      return new Promise((resolve, reject) => { state.longResolve = resolve; state.longReject = reject; });
    }
    return Promise.resolve({});
  };
  sandbox.api = { invoke: sandbox.invoke, isDev: true, errText: (e) => String((e && e.message) || e) };
  sandbox.Registry = { register(tool) { state.tool = tool; } };
  sandbox.currentSender = null;
  sandbox.document = { querySelector: () => null, addEventListener() {} };
  sandbox.navigator = { platform: 'Win32' };
  sandbox.localStorage = { getItem: () => null, setItem() {} };
  sandbox.Event = function (type) { this.type = type; };
  sandbox.requestAnimationFrame = (fn) => setTimeout(fn, 0);

  const src = readProject(spec.file);
  vm.runInNewContext(src, sandbox, { filename: spec.file });
  const tool = state.tool;
  assert.ok(tool && typeof tool.render === 'function', spec.tool + ' 没有注册 render');
  tool.render(state.page);
  if (sandbox.__heheTest && sandbox.__heheTest.videoTrim) {
    sandbox.__heheTest.videoTrim.setRange('00:00.000', '00:10.000');
  }
  const emit = (id, obj) => {
    for (const sub of state.subs) {
      if (sub.closed) continue;
      if (sub.claimed && id !== sub.claimed) continue;
      if (!sub.claimed && !sandbox.JobPrefix.belongsTo(id, sub.prefix)) continue;
      sub.claimed = id;
      sub.handler({ id, data: JSON.stringify(obj) });
    }
  };
  return {
    state, picker, page: state.page, rows, emit, sandbox,
    startBtn: () => findBtn(state.page, spec.start),
    cancelBtn: () => findBtn(state.page, '取消'),
    leave: () => { for (const fn of (sandbox.__cleanups || [])) fn(); },
    enter: () => { for (const fn of (sandbox.__enters || [])) fn(); },
  };
}

for (const spec of PAGES) {
  t('BG-' + spec.tool + ' 长任务运行中离页不杀，回页取消真正 kill', async () => {
    const h = makeHarness(spec);
    await flush();
    const start = h.startBtn(), cancel = h.cancelBtn();
    assert.ok(start && cancel, '找不到开始/取消按钮');
    assert.strictEqual(cancel.disabled, true, '初始取消按钮应禁用');
    start.click();
    await flush(); await flush();
    assert.strictEqual(h.state.longCalls.length, 1, '长任务没有启动');
    const jid = spec.prefix + '7';
    h.emit(jid, { stage: 'accepted' });
    h.emit(jid, { i: 0, stage: 'start', name: 'a.mp4' });
    h.emit(jid, { i: 0, name: 'a.mp4', pct: 42 });
    assert.strictEqual(cancel.disabled, false, '任务开始后取消按钮应可用');

    h.leave();
    await flush();
    assert.deepStrictEqual(h.state.kills, [], '离页不应 kill 可续跑的长任务');
    assert.strictEqual(start.disabled, true, '后台续跑期间开始按钮仍应禁用');
    assert.strictEqual(h.state.subs.filter((s) => !s.closed).length, 1, '离页不应退订保活页面的进度订阅');

    h.enter();
    await flush();
    assert.strictEqual(cancel.disabled, false, '回页后取消按钮应恢复可用');
    cancel.click();
    await flush();
    assert.deepStrictEqual(h.state.kills, [jid], '回页点取消必须按任务 id 发 job:kill');
    assert.strictEqual(cancel.disabled, true, '取消后按钮应复位');
    assert.strictEqual(start.disabled, false, '取消后开始按钮应恢复');
  });

  t('BG-' + spec.tool + ' 预检阶段离页仍中止，不启动后台 ffmpeg', async () => {
    const h = makeHarness(spec);
    await flush();
    const start = h.startBtn();
    start.click();
    h.leave();                 // STATUS / UNIQUE_PATH 尚未返回就切页
    await flush(); await flush();
    assert.strictEqual(h.state.longCalls.length, 0, '预检阶段离页后不应启动长任务');
    assert.deepStrictEqual(h.state.kills, [], '尚未产生任务 id 时不应发 kill');
    assert.strictEqual(start.disabled, false, '预检中止后开始按钮应复位');
  });

  t('BG-' + spec.tool + ' 页面重建后可从 job:list 认领仍在跑的任务并取消', async () => {
    const jid = spec.prefix + '42';
    const h = makeHarness(spec, { jobs: [{ id: jid, label: 'x', tier: 'long', startedAt: Date.now() }] });
    await flush(); await flush();
    const start = h.startBtn(), cancel = h.cancelBtn();
    assert.strictEqual(start.disabled, true, '认领后台任务后开始按钮应禁用');
    assert.strictEqual(cancel.disabled, false, '认领后台任务后取消按钮应可用');
    h.emit(jid, { pct: 55 });
    cancel.click();
    await flush();
    assert.deepStrictEqual(h.state.kills, [jid], '取消后台任务必须真正发 job:kill');
    assert.strictEqual(cancel.disabled, true, '取消后台任务后取消按钮应禁回');
  });
}

t('BG-长任务分级：媒体三页任务属于离页续跑档', () => {
  assert.strictEqual(JobQueue.continuesOnLeave('avc1'), true, 'avc 应离页续跑');
  assert.strictEqual(JobQueue.continuesOnLeave('prs1'), true, 'prs 应离页续跑');
  assert.strictEqual(JobQueue.continuesOnLeave('vtr1'), true, 'vtr 应离页续跑');
  assert.strictEqual(JobQueue.showsInIndicator('avc1'), true, 'avc 应出现在任务中心');
  assert.strictEqual(JobQueue.showsInIndicator('prs1'), true, 'prs 应出现在任务中心');
  assert.strictEqual(JobQueue.showsInIndicator('vtr1'), true, 'vtr 应出现在任务中心');
});

t('BG-媒体列表状态标签更新后仍保留 av-tag 类（后续事件能继续找到它）', async () => {
  for (const spec of PAGES.slice(0, 2)) {
    const h = makeHarness(spec);
    await flush();
    h.startBtn().click();
    await flush(); await flush();
    const jid = spec.prefix + '8';
    h.emit(jid, { i: 0, stage: 'start', name: 'a.mp4' });
    h.emit(jid, { i: 0, name: 'a.mp4', pct: 80 });
    h.emit(jid, { i: 0, name: 'a.mp4', pct: 100, done: true, ok: true });
    const tag = h.rows()[0].querySelector('.av-tag');
    assert.ok(tag, spec.tool + ' 完成后找不到 av-tag 状态标签');
    assert.ok(/✓\s*完成/.test(tag.textContent), spec.tool + ' 完成标签没有更新为 ✓ 完成，实际：' + tag.textContent);
  }
});


t('BG-取消任务中心取消：已完成保留、占位条目不记失败，状态为已取消', async () => {
  for (const spec of PAGES.slice(0, 2)) {
    const h = makeHarness(spec);
    await flush();
    h.startBtn().click();
    await flush(); await flush();
    const jid = spec.prefix + '9';
    h.emit(jid, { i: 0, stage: 'start', name: 'a.mp4' });
    h.emit(jid, { i: 0, name: 'a.mp4', pct: 100, done: true, ok: true });
    h.state.longResolve({ id: jid, canceled: true, results: [{ input: 'C:/tmp/a.mp4', out: 'x', ok: true, inSize: 100, outSize: 50 }, { input: 'C:/tmp/b.mp4', out: null, ok: false, canceled: true, err: '已取消' }] });
    await flush(); await flush();
    let statusEl = null;
    walk(h.page, (n) => { if (!statusEl && n.__st && /field-hint/.test(n.className || '')) statusEl = n; });
    assert.ok(statusEl, spec.tool + ' 找不到状态行');
    assert.strictEqual(statusEl.__st, 'cancelled', spec.tool + ' 取消后状态应为 cancelled');
    assert.ok(/已停止/.test(statusEl.textContent), spec.tool + ' 取消后状态文案应显示已停止，实际：' + statusEl.textContent);
    const cancelTag = h.rows()[1] && h.rows()[1].querySelector('.av-tag');
    assert.ok(cancelTag && /已取消/.test(cancelTag.textContent) && !/失败/.test(cancelTag.textContent), spec.tool + ' 取消占位条目不应标为失败');
  }
});


t('BG-正常完成：video-press 状态必须是 done 而非 cancelled', async () => {
  const h = makeHarness(PAGES[1]);
  await flush();
  h.startBtn().click();
  await flush(); await flush();
  const jid = 'prs10';
  h.emit(jid, { i: 0, stage: 'start', name: 'a.mp4' });
  h.emit(jid, { i: 0, name: 'a.mp4', pct: 50 });
  h.state.longResolve({ id: jid, canceled: false, results: [{ input: 'C:/tmp/a.mp4', out: 'x', ok: true, inSize: 100, outSize: 50, hw: false, fellBack: false }] });
  await flush(); await flush();
  let st = null;
  walk(h.page, (n) => { if (n.__st && /field-hint/.test(n.className || '')) st = n; });
  assert.ok(st, '找不到状态行');
  assert.strictEqual(st.__st, 'done', '正常完成应标 done，实际：' + st.__st);
  assert.ok(/完成/.test(st.textContent), '状态文案应为完成：' + st.textContent);
});

done();