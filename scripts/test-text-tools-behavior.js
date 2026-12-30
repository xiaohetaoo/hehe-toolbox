'use strict';
/* 文本工具行为回归：
 * 1) 文本批量处理：结果出现后手动编辑输入框，旧结果必须清空，下一次操作从新输入开始；
 * 2) 简繁转换：当前方向按钮有选中态，空输入（含清空按钮）不会把“正在加载/加载失败”写进结果框。 */
const assert = require('assert');
const vm = require('vm');
const path = require('path');
const { t, done, readText } = require('./lib/harness');

class FakeEl {
  constructor(tag, opts) {
    const o = opts || {};
    this.tagName = String(tag || 'div').toUpperCase();
    this.className = o.class || '';
    this.id = o.id || '';
    this.style = Object.assign({}, o.style || {});
    this.value = o.value === undefined ? '' : String(o.value);
    this.textContent = o.text || '';
    this.children = [];
    this.parentNode = null;
    this.isConnected = true;
    this._attrs = {};
    this._listeners = {};
  }
  get innerHTML() { return ''; }
  set innerHTML(v) { if (v === '') this.children = []; }
  setAttribute(k, v) { this._attrs[k] = String(v); if (k === 'id') this.id = String(v); if (k === 'class') this.className = String(v); }
  getAttribute(k) { return k in this._attrs ? this._attrs[k] : null; }
  addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  insertBefore(c, ref) {
    c.parentNode = this;
    const i = this.children.indexOf(ref);
    if (i < 0) this.children.push(c); else this.children.splice(i, 0, c);
    return c;
  }
  _matches(sel) {
    if (sel.startsWith('#')) return this.id === sel.slice(1);
    if (sel.startsWith('.')) return this.className.split(/\s+/).includes(sel.slice(1));
    return this.tagName === sel.toUpperCase();
  }
  querySelectorAll(sel) {
    const out = [];
    const walk = (node) => {
      for (const c of node.children) {
        if (c._matches(sel)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}

function makeEl(tag, attrs, ...children) {
  const a = attrs || {};
  const el = new FakeEl(tag, { class: a.class || '', id: a.id || '', style: a.style || {}, value: a.value });
  for (const k of ['type', 'readonly', 'checked', 'step', 'placeholder']) {
    if (k in a) el[k] = a[k];
  }
  for (const c of children) {
    if (c === null || c === undefined) continue;
    if (typeof c === 'string' || typeof c === 'number') el.appendChild(new FakeEl('span', { text: String(c) }));
    else el.appendChild(c);
  }
  if (String(tag).toLowerCase() === 'select' && !el.value && el.children.length) el.value = String(el.children[0].value || '');
  return el;
}

function fire(el, type, extra) {
  for (const fn of (el._listeners[type] || [])) fn(extra || { target: el });
}
function findByText(root, tag, text) {
  return root.querySelectorAll(tag).find((x) => x.textContent === text) || null;
}

function loadTextTools() {
  const registered = [];
  const copied = [];
  let layoutOpts = null;
  let layoutApi = null;
  const ui = {
    escapeHtml: (s) => String(s),
    div(cls, ...kids) {
      const el = new FakeEl('div', { class: cls });
      for (const k of kids) {
        if (typeof k === 'string') el.appendChild(new FakeEl('span', { text: k }));
        else if (k && k.tagName) el.appendChild(k);
      }
      return el;
    },
    h: makeEl,
    btn(label, cls, fn) { const b = new FakeEl('button', { class: cls }); b.textContent = label; b.onclick = fn; return b; },
    toast() {},
    copyText(s) { copied.push(s); },
    fmtNum: (n) => String(n),
    debounce: (fn) => fn,
    promptBox: async () => null,
    renderTable() { return new FakeEl('div'); },
    convertLayout(opts) {
      layoutOpts = opts;
      const el = new FakeEl('div');
      const input = makeEl('textarea', {});
      const output = makeEl('textarea', { readonly: true });
      el.appendChild(input); el.appendChild(output);
      input.addEventListener('input', () => { output.value = opts.onConvert(input.value); });
      layoutApi = { el, input, output, fire() { output.value = opts.onConvert(input.value); } };
      return layoutApi;
    },
  };
  const sb = {
    console, Promise, Date, Math, Set, Map, Array, Object, JSON, String, Number, Boolean, isFinite,
    parseInt, setTimeout, clearTimeout,
    TT: (domain, zh, vars) => {
      let s = zh;
      if (vars) for (const k of Object.keys(vars)) s = s.split('{' + k + '}').join(String(vars[k]));
      return s;
    },
    Registry: { register(def) { registered.push(def); } },
    Channels: { CHANNELS: {} },
    api: { invoke: async () => null, errText: (e) => String((e && e.message) || e) },
    Status: { set() {}, get() { return ''; }, clear() {} },
    Vendor: { ensure: () => Promise.resolve() },
    PasteDrop: { attach() {} },
    ui,
    h: makeEl,
  };
  sb.window = sb;
  vm.runInNewContext(readText('lib/text-tools-pure.js'), sb, { filename: 'lib/text-tools-pure.js' });
  vm.runInNewContext(readText('js/tools/text-tools.js'), sb, { filename: path.join(__dirname, '..', 'js', 'tools', 'text-tools.js') });
  return { defs: registered, sb, copied, getLayout: () => ({ opts: layoutOpts, api: layoutApi }) };
}

t('TT1 文本批量处理：手动编辑输入后旧结果清空，下一次操作基于新输入', async () => {
  const { defs } = loadTextTools();
  const def = defs.find((d) => d.id === 'text-batch');
  const page = new FakeEl('div');
  def.render(page);
  const tas = page.querySelectorAll('textarea');
  const ta = tas[0], out = tas[1];
  const count = page.querySelector('#tb-count');
  ta.value = 'b\na\nb';
  findByText(page, 'button', '去重复行').onclick();
  assert.strictEqual(out.value, 'b\na');
  assert.strictEqual(count.textContent, '2 行');
  ta.value = 'z\ny';
  fire(ta, 'input');
  assert.strictEqual(out.value, '', '编辑输入后应清空旧结果');
  assert.strictEqual(count.textContent, '', '旧结果清空后不再显示旧行数');
  findByText(page, 'button', '升序排序').onclick();
  assert.strictEqual(out.value, 'y\nz', '下一次操作必须作用在新的输入上');
  ta.value = 'x';
  fire(ta, 'input');
  findByText(page, 'button', '去空行').onclick();
  assert.strictEqual(out.value, 'x');
});

t('TT2 简繁转换：当前方向按钮高亮，切换后重算；空输入与清空不写入加载/错误提示', async () => {
  const { defs, sb, getLayout } = loadTextTools();
  const def = defs.find((d) => d.id === 'zh-convert');
  const page = new FakeEl('div');
  def.render(page);
  const { opts, api } = getLayout();
  assert.strictEqual(opts.toolId, 'zh-convert', '简繁转换应登记 toolId');
  assert.ok(opts.sample, '简繁转换应提供示例文本');
  assert.strictEqual(api.input._listeners.input.length, 1, '输入监听只能有 convertLayout 这一条，不能再叠第二个 debounce 监听');
  assert.strictEqual(opts.onConvert(''), '', '空输入必须返回空串，不能显示“正在加载”');
  const b1 = findByText(page, 'button', '简 → 繁');
  const b2 = findByText(page, 'button', '繁 → 简');
  assert.ok(b1 && b2, '应渲染两个方向按钮');
  assert.ok(b1.className.includes('btn-primary') && !b1.className.includes('btn-secondary'), '初始「简 → 繁」应有选中态，实际：' + b1.className);
  assert.strictEqual(b1.getAttribute('aria-pressed'), 'true');
  assert.strictEqual(b2.getAttribute('aria-pressed'), 'false');
  api.input.value = '汉字';
  fire(api.input, 'input');
  assert.ok(api.output.value.includes('正在加载'), '引擎未就绪时输入应提示加载中，实际：' + api.output.value);
  /* 清空按钮由 convertLayout 直接调用 onConvert('')，空输入不能把加载/错误提示写进结果框 */
  api.input.value = '';
  api.output.value = opts.onConvert(api.input.value);
  assert.strictEqual(api.output.value, '', '清空按钮走 onConvert(\'\') 后结果必须为空，不能残留加载提示');
  fire(api.input, 'input');
  assert.strictEqual(api.output.value, '', '清空输入后结果必须为空');
  sb.window.OpenCC = {
    Converter(cfg) {
      const f = (s) => cfg.from + '>' + cfg.to + ':' + s;
      return f;
    },
  };
  await Promise.resolve();
  await Promise.resolve();
  b2.onclick();
  assert.ok(b2.className.includes('btn-primary') && !b2.className.includes('btn-secondary'), '点击「繁 → 简」后应高亮当前方向');
  assert.strictEqual(b1.getAttribute('aria-pressed'), 'false');
  assert.strictEqual(b2.getAttribute('aria-pressed'), 'true');
  api.input.value = '漢字';
  fire(api.input, 'input');
  assert.strictEqual(api.output.value, 't>cn:漢字', '切换方向后应按新方向转换');
  b1.onclick();
  assert.strictEqual(api.output.value, 'cn>tw:漢字', '切回「简 → 繁」应立即按新方向重算');
  api.input.value = '';
  fire(api.input, 'input');
  assert.strictEqual(api.output.value, '');
  assert.strictEqual(opts.onConvert(''), '', '清空按钮调用 onConvert(\'\') 也必须为空');
});

t('TT3 大小写转换：点按钮出结果、复制可用；手动修改输入或清空结果后旧结果与复制禁用', async () => {
  const { defs, copied } = loadTextTools();
  const def = defs.find((d) => d.id === 'case-convert');
  const page = new FakeEl('div');
  def.render(page);
  const tas = page.querySelectorAll('textarea');
  const ta = tas[0], out = tas[1];
  const copyBtn = findByText(page, 'button', '复制');
  assert.ok(copyBtn, '应有复制按钮');
  assert.strictEqual(copyBtn.disabled, true, '初始无结果时复制应禁用');
  copyBtn.onclick();
  assert.strictEqual(copied.length, 0, '禁用时点击不应复制空串');
  ta.value = 'hello world';
  fire(ta, 'input');
  findByText(page, 'button', 'UPPER 全大写').onclick();
  assert.strictEqual(out.value, 'HELLO WORLD');
  assert.strictEqual(copyBtn.disabled, false, '有结果后复制应启用');
  copyBtn.onclick();
  assert.strictEqual(copied[copied.length - 1], 'HELLO WORLD');
  ta.value = 'next input';
  fire(ta, 'input');
  assert.strictEqual(out.value, '', '手动修改输入后旧结果必须清空');
  assert.strictEqual(copyBtn.disabled, true, '旧结果清空后复制应重新禁用');
  copyBtn.onclick();
  assert.strictEqual(copied[copied.length - 1], 'HELLO WORLD', '清空后点复制不能复制旧结果');
  ta.value = '';
  fire(ta, 'input');
  findByText(page, 'button', 'lower 全小写').onclick();
  assert.strictEqual(out.value, '');
  assert.strictEqual(copyBtn.disabled, true, '空输入运算结果为空时复制保持禁用');
});

done();