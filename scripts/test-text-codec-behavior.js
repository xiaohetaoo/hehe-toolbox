'use strict';
/* global atob, btoa */
/* 编解码系列工具单一路径行为回归：
 * 1) Base64 / URL / HTML 实体 / Unicode / Hex 只保留 convertLayout 的 onConvert 一条转换路径；
 * 2) 输入变化只调用一次转换，模式/选项切换通过 box.fire() 重算；
 * 3) 错误归因、空输入、示例与拖拽 setInput 行为保持一致。 */
const assert = require('assert');
const vm = require('vm');
const path = require('path');
const { t, done, readText } = require('./lib/harness');

function decodeBasic(s) {
  return String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

class FakeEl {
  constructor(tag, opts) {
    const o = opts || {};
    this.tagName = String(tag || 'div').toUpperCase();
    this.type = o.type || '';
    this.className = o.class || '';
    this.style = Object.assign({}, o.style || {});
    this.value = o.value === undefined ? '' : String(o.value);
    this.textContent = o.text || '';
    this.children = [];
    this.parentNode = null;
    this.checked = false;
    this.disabled = false;
    this.readOnly = false;
    this._html = '';
    this._listeners = {};
  }
  get firstChild() { return this.children[0] || null; }
  get innerHTML() { return this._html; }
  set innerHTML(v) {
    this._html = String(v);
    if (this.tagName === 'TEXTAREA') this.value = decodeBasic(this._html);
    else if (v === '') this.children = [];
  }
  setAttribute(k, v) { if (k === 'class') this.className = String(v); }
  addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  insertBefore(c, ref) {
    c.parentNode = this;
    const i = this.children.indexOf(ref);
    if (i < 0) this.children.push(c); else this.children.splice(i, 0, c);
    return c;
  }
  prepend(c) { c.parentNode = this; this.children.unshift(c); }
  _matches(sel) {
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
  const el = new FakeEl(tag, { type: a.type || '', class: a.class || '', style: a.style || {}, value: a.value });
  if (a.readonly) el.readOnly = true;
  if (a.checked) el.checked = true;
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

function loadCodec() {
  const registered = [];
  const layouts = [];
  const attached = [];
  const ui = {
    div(cls, ...kids) {
      const el = new FakeEl('div', { class: cls });
      for (const k of kids) {
        if (typeof k === 'string') el.appendChild(new FakeEl('span', { text: k }));
        else if (k && k.tagName) el.appendChild(k);
      }
      return el;
    },
    h: makeEl,
    btn(label, cls, fn) {
      const b = new FakeEl('button', { class: cls });
      b.textContent = label;
      b.onclick = fn;
      b.appendChild(new FakeEl('span', { class: 'btn-label', text: label }));
      return b;
    },
    copyText() {},
    toast() {},
    convertLayout(opts) {
      const rec = { opts, calls: 0, api: null };
      const el = new FakeEl('div');
      const h0 = new FakeEl('div', { class: 'pane-head' }); h0.appendChild(new FakeEl('span', { text: opts.inputLabel || '' }));
      const h1 = new FakeEl('div', { class: 'pane-head' }); h1.appendChild(new FakeEl('span', { text: opts.outputLabel || '' }));
      el.appendChild(h0); el.appendChild(h1);
      const input = makeEl('textarea', {});
      const output = makeEl('textarea', { readonly: true });
      const run = () => {
        rec.calls++;
        try {
          const out = opts.onConvert(input.value);
          output.value = out == null ? '' : String(out);
        } catch (e) { output.value = 'THROW:' + String((e && e.message) || e); }
      };
      input.addEventListener('input', run);
      const api = {
        el, input, output,
        fire: run,
        setInput(v) { input.value = v; run(); },
        setOutput(v) { output.value = String(v); },
        clear() { input.value = ''; output.value = ''; }
      };
      rec.api = api;
      layouts.push(rec);
      return api;
    },
  };
  const sb = {
    console, Promise, Date, Math, Set, Map, Array, Object, JSON, String, Number, Boolean, isFinite,
    parseInt, setTimeout, clearTimeout, Uint8Array, Uint32Array, TextEncoder, TextDecoder, atob, btoa,
    Error, TypeError, RangeError,
    TT: (domain, zh, vars) => {
      let s = zh;
      if (vars) for (const k of Object.keys(vars)) s = s.split('{' + k + '}').join(String(vars[k]));
      return s;
    },
    Registry: { register(def) { registered.push(def); } },
    PasteDrop: { attach(page, cfg) { attached.push(cfg); } },
    ui,
    h: makeEl,
  };
  sb.window = sb;
  vm.runInNewContext(readText('lib/text-codec-pure.js'), sb, { filename: 'lib/text-codec-pure.js' });
  vm.runInNewContext(readText('js/tools/text-codec.js'), sb, { filename: path.join(__dirname, '..', 'js', 'tools', 'text-codec.js') });
  function open(id) {
    const def = registered.find((d) => d.id === id);
    const page = new FakeEl('div');
    const before = layouts.length;
    def.render(page);
    return { def, page, layout: layouts[before], before };
  }
  return { defs: registered, layouts, attached, open };
}

t('TC1 Base64 输入只转换一次，解码模式切换重算，非法输入给出归因', async () => {
  const { open } = loadCodec();
  const { page, layout } = open('base64');
  assert.strictEqual(layout.opts.toolId, 'base64');
  assert.ok(layout.opts.sample, '应提供示例');
  assert.strictEqual(layout.api.input._listeners.input.length, 1, '输入监听只能有一条');
  layout.api.input.value = 'hello';
  fire(layout.api.input, 'input');
  assert.strictEqual(layout.calls, 1, '一次输入只能触发一次转换，不能重复转换');
  assert.strictEqual(layout.api.output.value, 'aGVsbG8=');
  const swap = findByText(page, 'button', '解码模式');
  assert.ok(swap, '应有解码模式切换按钮');
  swap.onclick();
  assert.ok(layout.api.output.value.startsWith('注意：'), '切到解码模式后当前输入不是合法 Base64 时应给出提示：' + layout.api.output.value);
  layout.api.input.value = 'aGVsbG8=';
  fire(layout.api.input, 'input');
  assert.strictEqual(layout.api.output.value, 'hello');
  layout.api.input.value = '你好';
  fire(layout.api.input, 'input');
  assert.ok(layout.api.output.value.startsWith('注意：') && layout.api.output.value.includes('Base64'), '中文输入解码应走中文归因：' + layout.api.output.value);
  layout.api.input.value = '';
  fire(layout.api.input, 'input');
  assert.strictEqual(layout.api.output.value, '');
});

t('TC2 URL 编解码：全量编码/解码/模式切换都走 box.fire，错误归因不变', async () => {
  const { open } = loadCodec();
  const { page, layout } = open('url-codec');
  assert.strictEqual(layout.opts.toolId, 'url-codec');
  layout.api.input.value = 'a b&c';
  fire(layout.api.input, 'input');
  assert.strictEqual(layout.calls, 1);
  assert.strictEqual(layout.api.output.value, 'a%20b%26c');
  const chk = page.querySelectorAll('input').find((i) => i.type === 'checkbox');
  assert.ok(chk, '应有全量编码复选框');
  chk.checked = true;
  fire(chk, 'change', { target: chk });
  layout.api.input.value = '中';
  fire(layout.api.input, 'input');
  assert.strictEqual(layout.api.output.value, '%E4%B8%AD', '全量编码应保留为 UTF-8 百分号');
  const swap = page.querySelectorAll('button')[0];
  layout.api.input.value = '%E4%B8%AD';
  swap.onclick();
  assert.strictEqual(layout.api.output.value, '中', '解码模式应还原 UTF-8');
  layout.api.input.value = '%ZZ';
  fire(layout.api.input, 'input');
  assert.ok(layout.api.output.value.startsWith('注意：') && layout.api.output.value.includes('URL 解码失败'), '非法转义应给出 URL 解码失败归因：' + layout.api.output.value);
});

t('TC3 HTML 实体：转义与还原都由 onConvert 单一路径完成', async () => {
  const { open } = loadCodec();
  const { page, layout } = open('html-entity');
  assert.strictEqual(layout.opts.toolId, 'html-entity');
  layout.api.input.value = '<b>&"';
  fire(layout.api.input, 'input');
  assert.strictEqual(layout.api.output.value, '&lt;b&gt;&amp;&quot;');
  const swap = findByText(page, 'button', '还原');
  assert.ok(swap);
  swap.onclick();
  layout.api.input.value = '&lt;b&gt;&amp;quot;';
  fire(layout.api.input, 'input');
  assert.strictEqual(layout.api.output.value, '<b>&quot;');
});

t('TC4 Unicode：提供示例，拖拽文件走 setInput 并只触发一次转换', async () => {
  const { open, attached } = loadCodec();
  const { layout } = open('unicode-convert');
  assert.strictEqual(layout.opts.toolId, 'unicode-convert');
  assert.ok(layout.opts.sample);
  const cfg = attached.find((c) => c.toolId === 'unicode-convert');
  assert.ok(cfg, 'Unicode 工具应挂载拖拽');
  const before = layout.calls;
  cfg.onFiles([{ text: 'hi' }]);
  assert.strictEqual(layout.api.input.value, 'hi');
  assert.strictEqual(layout.api.output.value, 'hi');
  assert.strictEqual(layout.calls - before, 1, 'setInput 应只转换一次');
});

t('TC5 Hex/ASCII：格式切换、解码、格式错误与 GBK 归因都走 convertHex', async () => {
  const { open } = loadCodec();
  const { page, layout } = open('hex-ascii');
  assert.strictEqual(layout.opts.toolId, 'hex-ascii');
  assert.strictEqual(layout.api.input._listeners.input.length, 1, '输入监听只能有一条');
  layout.api.input.value = 'A';
  fire(layout.api.input, 'input');
  assert.strictEqual(layout.calls, 1);
  assert.strictEqual(layout.api.output.value, '41');
  const sel = page.querySelector('select');
  sel.value = '\\x';
  fire(sel, 'change', { target: sel });
  assert.strictEqual(layout.api.output.value, '\\x41', '切到 \\x 前缀后应实时重算');
  const swap = findByText(page, 'button', '解码');
  swap.onclick();
  assert.ok(layout.api.output.value.includes('格式错误：') && layout.api.output.value.includes('长度必须是偶数'), '奇数长度应给格式指引：' + layout.api.output.value);
  layout.api.input.value = '41';
  fire(layout.api.input, 'input');
  assert.strictEqual(layout.api.output.value, 'A');
  layout.api.input.value = 'E4 B8 AD';
  fire(layout.api.input, 'input');
  assert.strictEqual(layout.api.output.value, '中');
  layout.api.input.value = 'D6D0CEC4';
  fire(layout.api.input, 'input');
  assert.ok(layout.api.output.value.includes('解码失败') && layout.api.output.value.includes('GBK'), 'GBK 字节应提示不是 UTF-8：' + layout.api.output.value);
  layout.api.input.value = '';
  fire(layout.api.input, 'input');
  assert.strictEqual(layout.api.output.value, '');
});

done();