'use strict';
/* 体验优化批次的回归测试：
 *   · 最近目录记忆（js/recent-dirs.js）
 *   · 统一结果操作条（js/result-actions.js）
 *   · 参数记忆可见化与单选组同步（js/tool-params.js）
 *   · 设置页保存提示/恢复默认/热键回滚（lib/settings-feedback.js）
 *   · 置顶列表的默认值、启动快照与任务提醒偏好的规格表
 *   · 新增界面文案在中文/英文与工具域词典中都有落点 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { t, done, readText } = require('./lib/harness');

const ROOT = path.join(__dirname, '..');
const read = (rel) => readText(rel);
const FB = require('../lib/settings-feedback.js');
const Channels = require('../lib/channels.js');
const PrefsSpec = require('../lib/prefs-spec.js');
const BootSnap = require('../lib/boot-snapshot.js');
const StoreDefaults = require('../lib/store-defaults.js');
const FactoryReset = require('../lib/factory-reset.js');
const DICT = require('../js/i18n-dict.js');

/* ---------- 轻量 DOM 桩 ---------- */
class FakeEl {
  constructor(tag, opts) {
    const o = opts || {};
    this.tagName = String(tag || 'div').toUpperCase();
    this.className = o.class || '';
    this.classList = {
      _s: new Set(String(o.class || '').split(/\s+/).filter(Boolean)),
      add(c) { this._s.add(c); },
      remove(c) { this._s.delete(c); },
      contains(c) { return this._s.has(c); },
    };
    this.type = o.type || '';
    this.id = o.id || '';
    this.name = o.name || '';
    this.value = o.value === undefined ? '' : o.value;
    this.checked = !!o.checked;
    this._attrs = Object.assign({}, o.attrs || {});
    if (o.placeholder) this._attrs.placeholder = o.placeholder;
    this.textContent = o.text || '';
    this.children = [];
    this.parentNode = null;
    this.style = {};
    this.isConnected = true;
    this._listeners = {};
  }
  get firstChild() { return this.children[0] || null; }
  getAttribute(k) { return k in this._attrs ? this._attrs[k] : null; }
  setAttribute(k, v) { this._attrs[k] = String(v); }
  hasAttribute(k) { return k in this._attrs; }
  addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); }
  dispatchEvent(ev) { (this._listeners[ev.type] || []).forEach((fn) => fn(ev)); return true; }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  insertBefore(c, ref) {
    c.parentNode = this;
    const i = this.children.indexOf(ref);
    if (i < 0) this.children.unshift(c); else this.children.splice(i, 0, c);
    return c;
  }
  removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); return c; }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  closest(sel) {
    let cur = this;
    while (cur) {
      if (sel.includes('.danger-banner') && String(cur.className || '').includes('danger-banner')) return cur;
      if (sel === 'label' && cur.tagName === 'LABEL') return cur;
      cur = cur.parentNode;
    }
    return null;
  }
  querySelectorAll(sel) {
    const out = [];
    const walk = (node) => {
      for (const c of node.children) {
        if (matches(c, sel)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  scrollIntoView() {}
  focus() {}
  click() { if (typeof this.onclick === 'function') this.onclick({ stopPropagation() {} }); else this.dispatchEvent({ type: 'click', stopPropagation() {} }); }
}
function matches(el, sel) {
  return sel.split(',').some((part) => {
    const s = part.trim();
    if (!s) return false;
    if (s === 'input' || s === 'select' || s === 'textarea' || s === 'label' || s === 'button') return el.tagName.toLowerCase() === s;
    if (s === 'input[type="text"]') return el.tagName === 'INPUT' && (el.type === 'text' || !el.type);
    if (s === 'input:not([type])') return el.tagName === 'INPUT' && !el.type;
    if (s === 'textarea:not([readonly])') return el.tagName === 'TEXTAREA';
    if (s.startsWith('.')) return String(el.className || '').split(/\s+/).includes(s.slice(1));
    return false;
  });
}
function loadInSandbox(rel, extra) {
  const sb = Object.assign({
    console, setTimeout, clearTimeout, Promise, JSON, Date, Math, Number, String, Array, Object, Set, Map, RegExp, Error,
    Event: class { constructor(type) { this.type = type; } },
  }, extra || {});
  sb.window = sb;
  sb.globalThis = sb;
  vm.runInNewContext(read(rel), sb, { filename: rel });
  return sb;
}
function makeStorage() {
  const m = new Map();
  return {
    get length() { return m.size; },
    key(i) { return [...m.keys()][i]; },
    getItem(k) { return m.has(k) ? m.get(k) : null; },
    setItem(k, v) { m.set(k, String(v)); },
    removeItem(k) { m.delete(k); },
  };
}
const json = (v) => JSON.stringify(v);

/* ---------- 1. 最近目录记忆 ---------- */
t('UX1 最近目录：按工具与类型隔离、去重、优先该工具历史', () => {
  const storage = makeStorage();
  const sb = loadInSandbox('js/recent-dirs.js', {
    localStorage: storage,
    navigator: { platform: 'Win32' },
  });
  const RD = sb.RecentDirs;
  assert.ok(RD, 'RecentDirs 未挂到 window');
  assert.strictEqual(RD.isAbs('D:\\work'), true);
  assert.strictEqual(RD.isAbs('rel/path'), false);
  assert.strictEqual(RD.dirname('D:\\work\\a.txt'), 'D:\\work');
  assert.strictEqual(RD.join('D:\\work', 'out.txt'), 'D:\\work\\out.txt');
  RD.remember('file', 'D:\\work\\a.txt', 'hash');
  RD.remember('file', 'D:\\work\\b.txt', 'hash');
  assert.strictEqual(json(RD.list('file', 'hash')), json(['D:\\work']));
  RD.remember('folder', 'D:\\pics', 'img');
  assert.strictEqual(json(RD.list('file', 'hash')), json(['D:\\work']));
  assert.strictEqual(json(RD.list('folder', 'img')), json(['D:\\pics']));
  RD.remember('file', 'E:\\shared\\c.txt', 'other');
  const p = RD.prepareOpen({ properties: ['openFile'] }, 'hash');
  assert.strictEqual(p.opts.defaultPath, 'D:\\work', '同工具历史应优先于全局历史');
  const p2 = RD.prepareOpen({ properties: ['openDirectory'] }, 'img');
  assert.strictEqual(p2.opts.defaultPath, 'D:\\pics');
  const s = RD.prepareSave({ defaultPath: 'report.csv' }, 'hash');
  assert.strictEqual(s.opts.defaultPath, 'D:\\work\\report.csv', '相对文件名应拼到最近目录');
  const abs = RD.prepareSave({ defaultPath: 'D:\\elsewhere\\x.csv' }, 'hash');
  assert.strictEqual(abs.opts.defaultPath, 'D:\\elsewhere\\x.csv', '绝对路径不应被最近目录覆盖');
  RD.rememberResult('file', ['F:\\new\\file.bin'], 'hash');
  assert.strictEqual(RD.list('file', 'hash')[0], 'F:\\new');
  const quick = RD.listForPicker(false, null, 'hash');
  assert.ok(quick.length > 0 && quick.length <= 3, '快捷入口最多 3 个');
});

/* ---------- 2. 统一结果操作条 ---------- */
function makeResultSandbox() {
  const copied = [];
  const toasts = [];
  const opened = [];
  const sb = {
    Channels: { CHANNELS: { FS: { OPEN_PATH: 'fs:open-path' } } },
    api: { invoke: async (ch, p) => { opened.push([ch, p]); } },
    RecentDirs: { dirname: (p) => p.replace(/[\\/][^\\/]*$/, '') },
  };
  sb.window = sb;
  sb.ui = {
    div(cls) { return new FakeEl('div', { class: cls }); },
    h(tag, attrs, text) { const el = new FakeEl(tag, { class: (attrs && attrs.class) || '' }); el.textContent = text || ''; return el; },
    btn(label, cls, fn) { const b = new FakeEl('button', { class: cls }); b.textContent = label; b.onclick = fn; return b; },
    copyText(text) { copied.push(text); return Promise.resolve(true); },
    toast(msg, type) { toasts.push([msg, type]); },
  };
  vm.runInNewContext(read('js/result-actions.js'), sb, { filename: path.join(__dirname, '..', 'js', 'result-actions.js') });
  return { sb, RA: sb.ResultActions, copied, toasts, opened };
}
function barButtons(bar) {
  const out = [];
  const walk = (node) => { for (const c of node.children || []) { if (c.tagName === 'BUTTON') out.push(c); walk(c); } };
  walk(bar);
  return out;
}
t('UX2 结果操作条：成功/失败按钮、替换旧条与回调', async () => {
  const { RA, copied, opened } = makeResultSandbox();
  const page = new FakeEl('div', { class: 'page' });
  const bar1 = RA.success(page, { outputs: ['D:\\out\\a.pdf'], onAgain: () => { page._again = true; } });
  assert.ok(bar1, '成功条应创建');
  assert.strictEqual(page.querySelectorAll('.result-actions').length, 1);
  const btns = barButtons(bar1).map((b) => b.textContent);
  assert.ok(btns.includes('打开输出目录'));
  assert.ok(btns.includes('再处理一个'));
  const copyBtn = barButtons(bar1).find((b) => b.textContent === '复制路径');
  copyBtn.click();
  assert.strictEqual(json(copied), json(['D:\\out\\a.pdf']));
  const openBtn = barButtons(bar1).find((b) => b.textContent === '打开输出目录');
  openBtn.click();
  await Promise.resolve();
  assert.strictEqual(json(opened[0]), json(['fs:open-path', 'D:\\out']));
  const againBtn = barButtons(bar1).find((b) => b.textContent === '再处理一个');
  againBtn.click();
  assert.strictEqual(page._again, true);
  assert.strictEqual(page.querySelectorAll('.result-actions').length, 0, '再处理一个后应移除结果条');

  let retried = 0;
  const bar2 = RA.failure(page, { error: 'boom', outputDir: 'D:\\out', onRetry: () => { retried++; } });
  assert.strictEqual(bar2.className, 'result-actions error');
  assert.strictEqual(page.querySelectorAll('.result-actions').length, 1);
  const retryBtn = barButtons(bar2).find((b) => b.textContent === '重试');
  retryBtn.click();
  assert.strictEqual(retried, 1);
  const copyErr = barButtons(bar2).find((b) => b.textContent === '复制错误');
  copyErr.click();
  assert.strictEqual(copied[copied.length - 1], 'boom');
  RA.failure(page, { error: 'again' });
  assert.strictEqual(page.querySelectorAll('.result-actions').length, 1, '新结果条应替换旧条');
});

t('UX3 结果操作条：batch/outcome 自动选择分支，取消不显示', () => {
  const { RA } = makeResultSandbox();
  const page = new FakeEl('div', { class: 'page' });
  assert.strictEqual(RA.batch(page, { skip: true, done: 2 }), null);
  assert.strictEqual(page.querySelectorAll('.result-actions').length, 0);
  const okBar = RA.batch(page, { done: 2, outputDir: 'D:\\out' });
  assert.ok(okBar.className.includes('success'));
  const failBar = RA.batch(page, { done: 0, error: 'bad' });
  assert.ok(failBar.className.includes('error'));
  const outBar = RA.outcome(page, { outputs: ['D:\\a\\b.txt'], error: 'ignored' });
  assert.ok(outBar.className.includes('success'));
  const noOut = RA.outcome(page, { outputs: [], error: 'nothing worked' });
  assert.ok(noOut.className.includes('error'));
});

/* ---------- 3. 参数记忆模块 ---------- */
function makeParamsSandbox(saved, storeCalls) {
  const toasts = [];
  const sb = {
    api: {
      isDesktop: true,
      errText: (e) => String((e && e.message) || e),
      invoke: async (ch, key, val) => {
        storeCalls.push([ch, key, val]);
        if (ch === 'store:get') return saved;
        return true;
      },
    },
    Channels: { CHANNELS: { STORE: { GET: 'store:get', SET: 'store:set' } } },
    i18n: { t: (k) => k },
    App: { onCleanup(fn) { sb._cleanup = fn; } },
    _cleanup: null,
  };
  sb.window = sb;
  sb.ui = {
    div(cls) { return new FakeEl('div', { class: cls }); },
    h(tag, attrs, text) { const el = new FakeEl(tag, { class: (attrs && attrs.class) || '' }); el.textContent = text || ''; return el; },
    btn(label, cls, fn) { const b = new FakeEl('button', { class: cls }); b.textContent = label; b.onclick = fn; return b; },
    toast(msg, type) { toasts.push([msg, type]); },
  };
  vm.runInNewContext(read('js/tool-params.js'), sb, { filename: path.join(__dirname, '..', 'js', 'tool-params.js') });
  return { sb, toasts };
}
t('UX4 参数记忆：回填、可见提示、重置还原默认值', async () => {
  const storeCalls = [];
  const { sb } = makeParamsSandbox({ 'text#1#大小': '25', 'checkbox#1#': '1' }, storeCalls);
  const page = new FakeEl('div', { class: 'page' });
  const sizeIn = new FakeEl('input', { type: 'text', value: '10', placeholder: '大小' });
  const chk = new FakeEl('input', { type: 'checkbox', checked: false });
  const dangerChk = new FakeEl('input', { type: 'checkbox', checked: false, attrs: { 'data-no-remember': '', id: 'danger-delete' } });
  page.appendChild(sizeIn); page.appendChild(chk); page.appendChild(dangerChk);
  sb.ToolParams.remember('hash', page);
  await Promise.resolve(); await Promise.resolve();
  assert.strictEqual(sizeIn.value, '25', '应回填文本值');
  assert.strictEqual(chk.checked, true, '应回填安全复选框');
  const notice = page.querySelector('.param-notice');
  assert.ok(notice, '应插入参数沿用提示');
  assert.strictEqual(notice.style.display, '', '沿用时应显示提示');
  const resetBtn = notice.querySelector('.param-reset');
  assert.ok(resetBtn, '提示里应有重置按钮');
  resetBtn.onclick({ stopPropagation() {} });
  assert.strictEqual(sizeIn.value, '10', '重置应还原初始默认值');
  assert.strictEqual(chk.checked, false);
  assert.strictEqual(notice.style.display, 'none');
  assert.ok(storeCalls.some(([, k, v]) => k === 'toolParams.hash' && v && Object.keys(v).length === 0), '重置应清空该工具记忆');
  assert.ok(!storeCalls.some(([, , v]) => v && Object.prototype.hasOwnProperty.call(v, 'checkbox#1#')), '危险复选框不应进入记忆');
  const pastePage = new FakeEl('div', { class: 'page' });
  const pasteIn = new FakeEl('input', { type: 'text', value: '', placeholder: 'Paste expected checksum (optional)' });
  pastePage.appendChild(pasteIn);
  sb.ToolParams.remember('hash-en', pastePage);
  assert.ok(!pastePage.querySelector('.param-notice'), '英文粘贴类输入框也不应被记忆，避免中英文页面结构不一致');
});

t('UX5 参数记忆：单选组同步与只记录用户改过的键', async () => {
  const storeCalls = [];
  const { sb } = makeParamsSandbox({}, storeCalls);
  const page = new FakeEl('div', { class: 'page' });
  const a = new FakeEl('input', { type: 'radio', name: 'mode', value: 'a', checked: true });
  const b = new FakeEl('input', { type: 'radio', name: 'mode', value: 'b' });
  page.appendChild(a); page.appendChild(b);
  let pending = null;
  sb.setTimeout = (fn) => { pending = fn; return 1; };
  sb.clearTimeout = () => {};
  sb.ToolParams.remember('net', page);
  await Promise.resolve(); await Promise.resolve();
  b.checked = true; a.checked = false;
  b.dispatchEvent({ type: 'change' });
  if (pending) pending();
  const setCall = storeCalls.find(([ch]) => ch === 'store:set');
  assert.ok(setCall, '应写入 store');
  const data = setCall[2];
  assert.strictEqual(data['radio#1#'], '0', '同组未选项应显式写 0');
  assert.strictEqual(data['radio#2#'], '1', '同组选中项应写 1');
});

/* ---------- 4. 设置页反馈小件 ---------- */
t('UX6 设置反馈：保存提示淡出、恢复默认按钮与热键回滚', async () => {
  const toasts = [];
  const feedback = FB.createFeedback({
    T: (k, v) => k + (v && v.err ? ':' + v.err : ''),
    div: (cls) => ({ className: cls, textContent: '', classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, contains(c) { return this._s.has(c); } } }),
    btn: (label, cls, fn) => ({ label, className: cls, onclick: fn, title: '', attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } }),
    toast: (msg, type) => toasts.push([msg, type]),
  });
  const row = {
    _saved: null,
    querySelector(sel) {
      if (sel === '.set-saved') return this._saved;
      if (sel === '.set-control') return { appendChild: (el) => { this._saved = el; } };
      return null;
    },
  };
  feedback.flashSaved(row);
  assert.ok(row._saved && row._saved.className === 'set-saved');
  assert.strictEqual(row._saved.textContent, 'settings.savedInline');
  assert.ok(row._saved._savedTimer, '应安排淡出定时器');
  clearTimeout(row._saved._savedTimer);
  let resetCalls = 0;
  const btn = feedback.makeResetBtn(async () => { resetCalls++; return true; }, '重置');
  assert.strictEqual(btn.label, '重置');
  const row2 = {};
  row2._saved = null;
  row2.querySelector = function (sel) {
    if (sel === '.set-saved') return row2._saved;
    if (sel === '.set-control') return { appendChild: (el) => { row2._saved = el; } };
    return null;
  };
  btn.closest = () => row2;
  await btn.onclick({ stopPropagation() {} });
  assert.strictEqual(resetCalls, 1);
  assert.ok(row2._saved && row2._saved.textContent === 'settings.resetDone');
  clearTimeout(row2._saved._savedTimer);
  const failBtn = feedback.makeResetBtn(async () => false);
  const row3 = { _saved: null, querySelector() { return null; } };
  failBtn.closest = () => row3;
  await failBtn.onclick({ stopPropagation() {} });
  assert.strictEqual(row3._saved, null, '失败不应提示已恢复默认');

  const calls = [];
  const input = { value: 'Alt+Shift+H' };
  let prev = 'Alt+Shift+H';
  const apply = FB.createHotkeyApplier({
    T: (k, v) => k + (v && v.err ? ':' + v.err : ''),
    invoke: async (ch, ...args) => {
      calls.push([ch, ...args]);
      if (ch === 'app:set-hotkey') return args[0] === 'Alt+Shift+H' ? true : false;
      return true;
    },
    Channels: { CHANNELS: { APP: { SET_HOTKEY: 'app:set-hotkey' }, STORE: { SET: 'store:set' } } },
    hkInput: input, toast: (msg, type) => toasts.push([msg, type]),
    getPrev: () => prev, setPrev: (v) => { prev = v; }, onApplied: () => { input._applied = true; },
  });
  input.value = 'Ctrl+Alt+X';
  const ok = await apply('Ctrl+Alt+X');
  assert.strictEqual(ok, false, '注册被拒应返回 false');
  assert.strictEqual(input.value, 'Alt+Shift+H', '注册失败应恢复输入框旧值');
  assert.strictEqual(prev, 'Alt+Shift+H');

  calls.length = 0;
  const apply2 = FB.createHotkeyApplier({
    T: (k) => k, invoke: async (ch) => { calls.push(ch); if (ch === 'store:set') throw new Error('disk'); return true; },
    Channels: { CHANNELS: { APP: { SET_HOTKEY: 'app:set-hotkey' }, STORE: { SET: 'store:set' } } },
    hkInput: input, toast: () => {}, getPrev: () => prev, setPrev: (v) => { prev = v; },
  });
  const ok2 = await apply2('Ctrl+Alt+Y');
  assert.strictEqual(ok2, false);
  assert.strictEqual(input.value, 'Alt+Shift+H');
  assert.strictEqual(json(calls), json(['app:set-hotkey', 'store:set', 'app:set-hotkey']), '保存失败应回滚热键注册');
  assert.strictEqual(prev, 'Alt+Shift+H');
});

/* ---------- 5. 置顶、快照与提醒偏好 ---------- */
t('UX7 置顶列表进入默认值、恢复出厂与启动快照', () => {
  const def = StoreDefaults.makeDefaultStore();
  assert.strictEqual(json(def.recentsPinned), '[]');
  const fr = FactoryReset.defaultStore();
  assert.strictEqual(json(fr.recentsPinned), '[]');
  const snap = BootSnap.buildSnapshot({ get: (k, d) => (k === 'recentsPinned' ? ['hash', 'pdf-pages'] : d) });
  assert.strictEqual(json(snap.recentsPinned), json(['hash', 'pdf-pages']));
  const bad = BootSnap.buildSnapshot({ get: (k, d) => (k === 'recentsPinned' ? 'oops' : d) });
  assert.strictEqual(json(bad.recentsPinned), '[]');
  assert.strictEqual(PrefsSpec.SPECS.jobDoneNotify.type, 'bool');
  assert.strictEqual(PrefsSpec.SPECS.jobDoneNotify.def, true);
  assert.strictEqual(Channels.CHANNELS.APP.TASK_FEEDBACK, 'app:task-feedback');
  const jsCh = loadInSandbox('js/channels.js', {});
  assert.strictEqual(jsCh.Channels.CHANNELS.APP.TASK_FEEDBACK, 'app:task-feedback');
});

/* ---------- 6. 文案与工具域词条 ---------- */
t('UX8 新增文案同时存在于中英文主词典', () => {
  const keys = [
    'app.paramsRestored', 'app.paramsReset', 'app.paramsResetTitle', 'app.paramsResetDone', 'app.paramResetFail',
    'pref.jobDoneNotify', 'pref.jobDoneNotify.desc', 'settings.prefGroup.notify',
    'settings.savedInline', 'settings.resetThis', 'settings.resetThisTitle', 'settings.resetDone',
    'home.pin', 'home.unpin', 'home.removeRecent', 'home.recentChipTip', 'home.recentMenu', 'home.recentSaveFail',
    'search.nearTitle', 'search.keyHint', 'recentDirs.label', 'recentDirs.openIn',
    'resultActions.successTitle', 'resultActions.doneTitle', 'resultActions.failTitle', 'resultActions.openDir',
    'resultActions.copyPaths', 'resultActions.again', 'resultActions.keepSettings', 'resultActions.keepSettingsHint',
    'resultActions.retry', 'resultActions.copyError', 'resultActions.checkOutDir',
  ];
  for (const k of keys) {
    assert.ok(k in DICT.zh, '中文词典缺少 ' + k);
    assert.ok(k in DICT.en, '英文词典缺少 ' + k);
  }
});

t('UX9 工具域词条补齐新增提示与预设', () => {
  const maps = {};
  const sandbox = { ToolI18n: { define: (d, m) => { maps[d] = m; } } };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  for (const f of fs.readdirSync(path.join(ROOT, 'js/tools/i18n'))) {
    if (f.endsWith('.js')) vm.runInNewContext(read('js/tools/i18n/' + f), sandbox, { filename: f });
  }
  assert.ok(maps.cron['常用预设'] && maps.cron['每分钟'] && maps.cron['工作日九点']);
  assert.ok(maps.subnet['常用网段'] && maps.subnet['IPv6 · 前缀 /{n}']);
  assert.ok(maps.jsonregex['✓ 语法有效'] && maps.jsonregex['语法有效，但检测到回溯风险']);
  assert.ok(maps.nettools['主机留空时默认扫描本机 127.0.0.1'] && maps.nettools['无效端口：{bad}；端口须在 1–65535，如 80,443,8000-8100']);
  assert.ok(maps.filetools['分片单位'] && maps.filetools['每片 {n} MB（当前 {raw} {unit}）']);
  assert.ok(maps.hash['期望校验值（可选）'] && maps.hash['✓ 校验一致（{algo}）']);
});

done();