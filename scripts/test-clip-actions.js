'use strict';
/* clip-actions.js 行为回归：剪贴板读取、快捷面板动作、路径属性、工具队列与快捷键绑定。 */
const assert = require('assert');
const vm = require('vm');
const path = require('path');
const { t, done, srcText } = require('./lib/harness');

class El {
  constructor(tag) {
    this.tagName = String(tag || 'div').toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.listeners = {};
    this.className = '';
    this.style = {};
    this.textContent = '';
    this.dataset = {};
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
  dispatch(type, ev) { return Promise.all((this.listeners[type] || []).map((fn) => fn(ev))); }
  findByClass(cls) {
    if (this.classList.contains(cls)) return this;
    for (const c of this.children) { const r = c.findByClass && c.findByClass(cls); if (r) return r; }
    return null;
  }
  findAll(filter) {
    const out = [];
    const walk = (n) => { if (filter(n)) out.push(n); for (const c of n.children || []) walk(c); };
    walk(this);
    return out;
  }
}

const CHANNELS = {
  CLIP: { READ_TEXT: 'clip:text', READ_IMAGE: 'clip:image', WRITE_TEXT: 'clip:write' },
  SHELL: { OPEN_URL: 'shell:open-url' },
  FS: { SHOW_ITEM: 'fs:show-item', STAT: 'fs:stat', WRITE_FILE_B64: 'fs:write-b64' },
  SNIP: { FINISH: 'snip:finish', PIN_CLIPBOARD: 'snip:pin-clip' },
  DIALOG: { SAVE: 'dialog:save' },
};

function makeEnv(opts) {
  opts = opts || {};
  const calls = [];
  const toasts = [];
  const modals = [];
  const doc = new El('document');
  doc.createElement = (tag) => new El(tag);
  const docListeners = {};
  doc.addEventListener = (type, fn) => { (docListeners[type] || (docListeners[type] = [])).push(fn); };
  const ui = {
    toast: (msg, type, dur) => { toasts.push({ msg, type, dur }); },
    fmtBytes: (n) => n + ' B',
    fmtDate: (ms) => 'T' + ms,
    div: (cls, ...children) => {
      const e = new El('div'); e.className = cls || '';
      for (const c of children) {
        if (c instanceof El) e.appendChild(c);
        else if (c !== undefined && c !== null) { const x = new El('span'); x.textContent = String(c); e.appendChild(x); }
      }
      return e;
    },
    kvGrid: (rows) => { const g = new El('div'); g.className = 'kv-grid'; g.rows = rows; return g; },
    btn: (label, cls, cb, icon) => { const b = new El('button'); b.textContent = label; b.className = cls; b.icon = icon; b._cb = cb; b.addEventListener('click', cb); return b; },
    modal: (o) => {
      const m = { closed: false, o, close() { this.closed = true; if (o.onClose) o.onClose(); } };
      modals.push(m);
      return m;
    },
  };
  const actionsDef = opts.actionsDef || {
    urlOpen: { id: 'urlOpen', label: '打开链接' },
    pathReveal: { id: 'pathReveal', label: '定位路径' },
    pathProps: { id: 'pathProps', label: '路径属性' },
    pathUnix: { id: 'pathUnix', label: '复制 Unix 路径' },
    pathName: { id: 'pathName', label: '复制文件名' },
    pathDir: { id: 'pathDir', label: '复制目录' },
    imgPin: { id: 'imgPin', label: '贴图' },
    imgSave: { id: 'imgSave', label: '保存图片' },
    hashNone: { id: 'hashNone', label: '哈希提示' },
    toolA: { id: 'toolA', label: '送到工具 A', tool: 'toolA' },
  };
  const ClipAnalyze = { ACTIONS: actionsDef, analyze: opts.analyze || ((clip) => (clip && clip.text ? { kind: 'text', label: '文本', detail: '纯文本', actions: ['toolA', 'urlOpen', 'pathUnix'], raw: {} } : { kind: 'empty', label: '空', detail: '', actions: [], raw: {} })) };
  const invoke = opts.invoke || (async (ch, ...args) => {
    calls.push({ ch, args });
    if (ch === 'clip:text') return opts.clipText === undefined ? '' : opts.clipText;
    if (ch === 'clip:image') return opts.clipImage === undefined ? '' : opts.clipImage;
    if (ch === 'fs:stat') return opts.stat === undefined ? { isDir: false, size: 2048, mtime: 1234 } : opts.stat;
    if (ch === 'dialog:save') return opts.savePath === undefined ? null : opts.savePath;
    return null;
  });
  class FakeImage {
    constructor() { this.naturalWidth = 640; this.naturalHeight = 480; }
    set src(v) { this._src = v; if (opts.imageError) this.onerror && this.onerror(); else this.onload && this.onload(); }
  }
  const win = {
    i18n: opts.i18n,
    api: { invoke, errText: (e) => (e && e.message) || String(e) },
    ui,
    Channels: { CHANNELS },
    ClipAnalyze,
    PathText: { dirname: (p) => p.replace(/[\\/][^\\/]*$/, ''), basename: (p) => p.replace(/^.*[\\/]/, '') },
    App: { openTool: (id) => { calls.push({ openTool: id }); if (opts.openToolThrows) throw new Error('打不开'); } },
  };
  const timers = [];
  const sandbox = {
    window: win, document: doc, Image: FakeImage,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {}, Date, Set, Array, Object, String, Number, Boolean, JSON, Promise, Math, console,
    atob: (s) => Buffer.from(String(s), 'base64').toString('binary'),
  };
  vm.runInNewContext(srcText('js/clip-actions.js'), sandbox, { filename: path.join(__dirname, '..', 'js', 'clip-actions.js') });
  const API = win.ClipActions;
  assert.ok(API && typeof API.show === 'function');
  return {
    win, doc, api: API, ui, calls, toasts, modals, timers, docListeners,
    fireKey: async (ev) => { for (const fn of (docListeners.keydown || [])) fn(ev); },
    flushTimers: () => { for (const tm of timers.splice(0)) tm.fn(); },
  };
}

t('CA1 readClipboard 文本、图片、大小读取与空剪贴板', async () => {
  const a = makeEnv({ clipText: 'hello' });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(await a.api.readClipboard())), { text: 'hello', isImage: false });
  const b = makeEnv({ clipText: '', clipImage: 'data:image/png;base64,AAA' });
  const r = await b.api.readClipboard();
  assert.strictEqual(r.isImage, true);
  assert.strictEqual(r.dataUrl, 'data:image/png;base64,AAA');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(r.imageSize)), { w: 640, h: 480 });
  const c = makeEnv({ clipText: '', clipImage: 'data:image/png;base64,AAA', imageError: true });
  assert.strictEqual((await c.api.readClipboard()).imageSize, null, '图片解码失败应返回 null 尺寸');
  const d = makeEnv({ clipText: '', clipImage: '' });
  assert.strictEqual(await d.api.readClipboard(), null);
  const e = makeEnv();
  e.win.Channels = {};
  assert.strictEqual(await e.api.readClipboard(), null, '无通道配置应返回 null');
});

t('CA2 bind 只绑定一次，Ctrl+Shift+V 触发面板且阻止默认行为', async () => {
  const e = makeEnv({ clipText: 'abc', analyze: () => ({ kind: 'text', label: '文本', detail: '', actions: ['urlOpen'], raw: {} }) });
  e.api.bind(); e.api.bind();
  assert.strictEqual(e.docListeners.keydown.length, 1);
  const ev = { ctrlKey: true, shiftKey: true, code: 'KeyV', key: 'v', preventDefault() { this.pd = true; }, stopPropagation() { this.sp = true; } };
  await e.fireKey(ev);
  await new Promise((r) => setTimeout(r, 10));
  assert.strictEqual(ev.pd, true); assert.strictEqual(ev.sp, true);
  assert.strictEqual(e.modals.length, 1, '应弹出剪贴板面板');
  const plain = { ctrlKey: false, shiftKey: true, code: 'KeyV', key: 'v' };
  await e.fireKey(plain);
  assert.ok(!plain.pd, '非 Ctrl 组合不应拦截');
});

t('CA3 URL 打开、路径定位、路径属性缺失与自定义动作错误提示', async () => {
  const e = makeEnv({ stat: null, analyze: () => ({ kind: 'text', label: '文本', detail: '', actions: ['urlOpen', 'pathReveal'], raw: { url: 'https://x.test', path: 'D:\\\\a\\\\b.txt' } }) });
  const analysis = { kind: 'text', actions: ['urlOpen', 'pathReveal', 'pathProps'], raw: { url: 'https://x.test', path: 'D:\\\\a\\\\b.txt' } };
  await e.api.runAction('urlOpen', {}, analysis);
  assert.ok(e.calls.some((c) => c.ch === 'shell:open-url' && c.args[0] === 'https://x.test'));
  await e.api.runAction('pathReveal', {}, analysis);
  assert.ok(e.calls.some((c) => c.ch === 'fs:show-item' && c.args[0] === 'D:\\\\a\\\\b.txt'));
  await e.api.runAction('pathProps', {}, analysis);
  assert.strictEqual(e.modals.length, 1);
  const grid = e.modals[0].o.body.findByClass('kv-grid');
  assert.ok(grid.rows.some((r) => r[0] === '路径' && r[1] === 'D:\\\\a\\\\b.txt'));
  assert.ok(grid.rows.some((r) => /路径不存在或无法访问/.test(String(r[1]))), 'stat 失败应显示缺失提示');
  const foot = e.modals[0].o.foot;
  await foot[0]._cb();
  assert.ok(e.calls.some((c) => c.ch === 'fs:show-item'), '属性弹窗的定位按钮应调用 show-item');
  foot[1]._cb();
  assert.strictEqual(e.modals[0].closed, true);
  await e.api.runAction('notExist', {}, analysis);
  const bad = makeEnv({ invoke: async () => { throw new Error('网络失败'); } });
  await bad.api.runAction('urlOpen', {}, { kind: 'text', raw: { url: 'https://x.test' } });
  assert.ok(bad.toasts.some((x) => /操作失败：网络失败/.test(x.msg)), '动作异常应 toast');
});

t('CA4 路径复制：Unix/文件名/目录三种形态、长路径截断与剪贴板异常', async () => {
  const e = makeEnv();
  const analysis = { kind: 'path', actions: [], raw: { path: 'C:\\Users\\me\\Desktop\\a.txt' } };
  await e.api.runAction('pathUnix', {}, analysis);
  assert.deepStrictEqual(e.calls.filter((c) => c.ch === 'clip:write').pop().args, ['C:/Users/me/Desktop/a.txt']);
  await e.api.runAction('pathName', {}, analysis);
  assert.deepStrictEqual(e.calls.filter((c) => c.ch === 'clip:write').pop().args, ['a.txt']);
  await e.api.runAction('pathDir', {}, analysis);
  assert.deepStrictEqual(e.calls.filter((c) => c.ch === 'clip:write').pop().args, ['C:\\Users\\me\\Desktop']);
  assert.ok(e.toasts.some((x) => /已复制：/.test(x.msg)));
  const long = makeEnv();
  await long.api.runAction('pathUnix', {}, { raw: { path: 'C:\\' + 'x'.repeat(60) } });
  assert.ok(long.toasts.some((x) => /…$/.test(x.msg)), '超过 40 字符应截断显示');
});

t('CA5 图片贴图/保存与哈希提示：dataUrl、base64 识别、无图提示', async () => {
  const e = makeEnv({ savePath: 'D:\\\\out.png' });
  await e.api.runAction('imgPin', { isImage: true, dataUrl: 'data:image/png;base64,AAA' }, { kind: 'image', raw: {} });
  assert.ok(e.calls.some((c) => c.ch === 'snip:finish' && c.args[0].action === 'pin'));
  await e.api.runAction('imgPin', { text: '', isImage: true }, { kind: 'image', raw: {} });
  assert.ok(e.calls.some((c) => c.ch === 'snip:pin-clip'), '无 dataUrl 应走剪贴板贴图');
  e.calls.length = 0;
  await e.api.runAction('imgSave', { isImage: true, dataUrl: 'data:image/png;base64,QUJD' }, { kind: 'image', raw: {} });
  assert.ok(e.calls.some((c) => c.ch === 'fs:write-b64' && c.args[0] === 'D:\\\\out.png' && c.args[1] === 'QUJD'));
  assert.ok(e.toasts.some((x) => /已保存：D:\\\\out.png/.test(x.msg)));
  const noImg = makeEnv({ savePath: 'D:\\\\out.png' });
  await noImg.api.runAction('imgSave', { text: 'not-image' }, { kind: 'text', raw: {} });
  assert.ok(noImg.toasts.some((x) => /没有可保存的图片/.test(x.msg)));
  const canceled = makeEnv({ savePath: null });
  await canceled.api.runAction('imgSave', { isImage: true, dataUrl: 'data:image/png;base64,QUJD' }, { kind: 'image', raw: {} });
  assert.ok(!canceled.calls.some((c) => c.ch === 'fs:write-b64'), '取消保存不应写文件');
  const hash = makeEnv();
  await hash.api.runAction('hashNone', {}, { kind: 'hash', raw: { algo: 'sha256' } });
  assert.ok(hash.toasts.some((x) => /剪贴板里是 sha256 值/.test(x.msg)));
  const b64 = makeEnv();
  b64.win.ClipAnalyze.ACTIONS.toolB = { id: 'toolB', label: '送 B', tool: 'toolB' };
  await b64.api.runAction('toolB', { text: 'QUFB' }, { kind: 'base64image', raw: {} });
  const p = b64.win.__pendingClip;
  assert.ok(p && p.kind === 'base64image' && /^data:image\/png;base64,QUFB$/.test(p.dataUrl), '裸 base64 应规范成 image dataUrl');
});

t('CA6 工具队列：按 toolId 过滤、过期清理、无 toolId 兼容与打开失败回滚', async () => {
  const e = makeEnv();
  await e.api.runAction('toolA', { text: 'hello' }, { kind: 'text', raw: { k: 1 } });
  assert.ok(e.calls.some((c) => c.openTool === 'toolA'));
  const p = e.win.__pendingClip;
  assert.ok(p && p.toolId === 'toolA' && p.text === 'hello' && p.raw.k === 1);
  assert.strictEqual(e.api.takePendingClip('toolB'), null, '别的工具不能取走');
  assert.ok(e.win.__pendingClip, '不匹配时保留');
  const got = e.api.takePendingClip('toolA');
  assert.strictEqual(got.text, 'hello');
  assert.strictEqual(e.win.__pendingClip, null);
  e.win.__pendingClip = { toolId: 'toolA', paths: [], at: Date.now() - 40000 };
  assert.strictEqual(e.api.takePendingClip('toolA'), null, '过期队列应丢弃');
  assert.strictEqual(e.win.__pendingClip, null);
  e.win.__pendingClip = { kind: 'image', text: '', at: Date.now() };
  assert.strictEqual(e.api.takePendingClip('other').kind, 'image', '无 toolId 时谁先到谁取');
  const fail = makeEnv({ openToolThrows: true });
  await fail.api.runAction('toolA', { text: 'x' }, { kind: 'text', raw: {} });
  assert.strictEqual(fail.win.__pendingClip, null, 'openTool 抛错应清空队列');
});

t('CA7 面板预览：长文本截断提示、数字键快捷执行、空剪贴板与重复 show 关闭', async () => {
  const long = 'a'.repeat(700);
  const e = makeEnv({
    clipText: long,
    analyze: (clip) => ({ kind: 'text', label: '文本', detail: '纯文本', actions: ['urlOpen', 'toolA'], raw: { url: 'https://x.test' } }),
  });
  await e.api.show();
  assert.strictEqual(e.modals.length, 1);
  const body = e.modals[0].o.body;
  assert.ok(body.findAll((n) => n.textContent === long.slice(0, 600) + '…').length === 1, '预览只显示前 600 字');
  assert.ok(body.findAll((n) => /预览只显示前 600 字（全文 700 字）/.test(n.textContent)).length > 0);
  e.flushTimers();
  assert.strictEqual(body.focused, true);
  const ev = { key: '1', preventDefault() { this.pd = true; } };
  await body.dispatch('keydown', ev);
  await new Promise((r) => setTimeout(r, 10));
  assert.strictEqual(ev.pd, true);
  assert.ok(e.calls.some((c) => c.ch === 'shell:open-url'), '数字键 1 应执行第一个动作');
  await e.api.show();
  assert.strictEqual(e.modals[0].closed, true, '已有面板时再次 show 应关闭');

  const empty = makeEnv({ analyze: () => ({ kind: 'empty', label: '空', detail: '', actions: [], raw: {} }) });
  await empty.api.show();
  assert.strictEqual(empty.modals.length, 1);
  assert.ok(empty.modals[0].o.body.findAll((n) => /剪贴板里没有可用内容/.test(n.textContent)).length > 0);
  const color = makeEnv({ clipText: '#ff0000', analyze: () => ({ kind: 'color', label: '颜色', detail: '', actions: [], raw: {} }) });
  await color.api.show();
  const box = color.modals[0].o.body.findByClass('clip-act-color');
  assert.strictEqual(box.style.background, '#ff0000');
});

t('CA8 面板按钮点击与打开中重复触发保护', async () => {
  const e = makeEnv({
    clipText: 'hi',
    analyze: () => ({ kind: 'text', label: '文本', detail: '', actions: ['pathUnix'], raw: { path: 'C:\\a\\b.txt' } }),
  });
  await e.api.show();
  const btn = e.modals[0].o.body.findAll((n) => n.tagName === 'BUTTON')[0];
  await btn._cb();
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(e.calls.some((c) => c.ch === 'clip:write' && c.args[0] === 'C:/a/b.txt'), '首个动作按钮应高亮且可点击执行');
  assert.strictEqual(e.modals[0].closed, true, '动作执行后关闭面板');

  let release;
  const slow = makeEnv({
    analyze: () => ({ kind: 'text', label: '文本', detail: '', actions: [], raw: {} }),
    invoke: (ch) => {
      if (ch === 'clip:text') return new Promise((r) => { release = r; });
      return Promise.resolve('');
    },
  });
  const p1 = slow.api.show();
  const p2 = slow.api.show();
  release('x');
  await Promise.all([p1, p2]);
  assert.strictEqual(slow.modals.length, 1, '读取中重复 show 只能弹一个面板');
});

t('CA9 剪贴板读取抛错提示与无 ClipAnalyze 时静默返回', async () => {
  const bad = makeEnv({ invoke: async () => { throw new Error('读取失败'); } });
  bad.win.ClipAnalyze = undefined;
  await bad.api.show();
  assert.strictEqual(bad.modals.length, 0);
  const bad2 = makeEnv({
    invoke: async (ch) => { if (ch === 'clip:text') return ''; if (ch === 'clip:image') throw new Error('boom'); return ''; },
    analyze: () => ({ kind: 'empty', label: '', detail: '', actions: [], raw: {} }),
  });
  await bad2.api.show();
  assert.strictEqual(bad2.modals.length, 1, '读不到内容时应弹空面板而不抛错');
  assert.ok(bad2.modals[0].o.body.findAll((n) => /剪贴板里没有可用内容/.test(n.textContent)).length > 0);
});

done();