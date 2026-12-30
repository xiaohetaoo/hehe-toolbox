'use strict';
/* 「节日与纪念日」未来 30 天列表的行为回归：
 * 锁定真实缺陷——原实现把 UTC 天序号直接传给 new Date(毫秒)，
 * 导致 1970-01-01 元旦被重复 31 行，今天/明天/还有 N 天全部指向同一天。 */
const assert = require('assert');
const vm = require('vm');
const path = require('path');
const { t, done, readText } = require('./lib/harness');
const H = require('../lib/holidays');

class FakeEl {
  constructor(tag, opts) {
    const o = opts || {};
    this.tagName = String(tag || 'div').toUpperCase();
    this.className = o.class || '';
    this.classList = {
      _s: new Set(String(o.class || '').split(/\s+/).filter(Boolean)),
      add(c) { this._s.add(c); },
      remove(c) { this._s.delete(c); },
      toggle(c, on) { if (on === undefined ? !this._s.has(c) : on) this._s.add(c); else this._s.delete(c); },
      contains(c) { return this._s.has(c); },
    };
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
  setAttribute(k, v) { this._attrs[k] = String(v); }
  getAttribute(k) { return k in this._attrs ? this._attrs[k] : null; }
  addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  querySelectorAll(sel) {
    const out = [];
    const want = sel.startsWith('.') ? sel.slice(1) : '';
    const walk = (node) => {
      for (const c of node.children) {
        if (want && String(c.className || '').split(/\s+/).includes(want)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}

function makeEl(tag, attrs, text) {
  const a = attrs || {};
  const el = new FakeEl(tag, { class: a.class || '', style: a.style || {}, value: a.value });
  if (a.type) el.type = a.type;
  if (a.placeholder) el.setAttribute('placeholder', a.placeholder);
  if (text !== undefined) el.textContent = String(text);
  return el;
}

function textOf(el) {
  let s = String(el.textContent || '');
  for (const c of el.children) s += textOf(c);
  return s;
}

function loadFestival(invoke) {
  const registered = [];
  const ui = {
    div(cls, ...kids) {
      const el = new FakeEl('div', { class: cls });
      for (const k of kids) {
        if (typeof k === 'string') el.appendChild(new FakeEl('span', { text: k }));
        else if (k) el.appendChild(k);
      }
      return el;
    },
    h: makeEl,
    btn(label, cls, fn) { const b = new FakeEl('button', { class: cls }); b.textContent = label; b.onclick = fn; return b; },
    icon(name) { return new FakeEl('span', { class: 'icon icon-' + name }); },
    toast() {},
    switchEl(on) { const s = new FakeEl('div', { class: 'switch' }); s._on = !!on; return s; },
  };
  const Channels = { CHANNELS: { STORE: { GET: 'store:get', SET: 'store:set' }, LUNAR: { MONTH: 'lunar:month' } } };
  const sb = {
    console, Promise, Date, Math, Set, Map, Array, Object, JSON, String, Number, Boolean, isFinite,
    setTimeout, clearTimeout,
    TT: (domain, zh, vars) => {
      let s = zh;
      if (vars) for (const k of Object.keys(vars)) s = s.split('{' + k + '}').join(String(vars[k]));
      return s;
    },
    Channels,
    Registry: { register(def) { registered.push(def); } },
    ui,
    api: { invoke, errText: (e) => String((e && e.message) || e) },
    i18n: { lang: 'zh' },
    Holidays: Object.assign({}, H, { today: () => ({ y: 2026, m: 12, d: 27 }) }),
  };
  sb.window = sb;
  vm.runInNewContext(readText('js/tools/festival.js'), sb, { filename: path.join(__dirname, '..', 'js', 'tools', 'festival.js') });
  return registered[0];
}

t('FEST1 未来 30 天逐日推进：2026-12-27 起只在 5 天后的元旦出现一行', async () => {
  const tool = loadFestival((ch, key) => {
    if (ch === 'store:get') return Promise.resolve(key === 'festival.enabled' ? true : []);
    return Promise.resolve(null);
  });
  const page = new FakeEl('div', { class: 'page' });
  tool.render(page);
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
  const up = page.querySelector('.fest-upcoming');
  assert.ok(up, '应渲染未来 30 天容器');
  const rows = up.querySelectorAll('.fest-row');
  assert.strictEqual(rows.length, 1, '未来 30 天只应出现 1 个节日（元旦），不能再把 1970-01-01 重复 31 次');
  const rowText = textOf(rows[0]);
  assert.ok(rowText.includes('还有 5 天'), '2026-12-27 到 2027-01-01 应为 5 天，实际：' + rowText);
  assert.ok(rowText.includes('1 月 1 日') && rowText.includes('元旦'), '应显示 1 月 1 日元旦，实际：' + rowText);
});

done();