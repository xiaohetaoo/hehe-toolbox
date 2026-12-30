'use strict';
/* 时间戳工具双向转换行为回归：
 * 锁定的真实缺陷是两张卡片共用同一个结果框——初始渲染时「时间戳 → 日期」的结果
 * 被「日期 → 时间戳」的 fireDate 覆盖成时间戳；修改日期时又把卡片 1 的日期结果
 * 改成时间戳，两个复制按钮复制到对方卡片的内容。 */
const assert = require('assert');
const vm = require('vm');
const path = require('path');
const { t, done, readText } = require('./lib/harness');

class FakeEl {
  constructor(tag, opts) {
    const o = opts || {};
    this.tagName = String(tag || 'div').toUpperCase();
    this.className = o.class || '';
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
  focus() { this.focused = true; }
  setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  querySelectorAll(sel) {
    const out = [];
    const want = sel.toUpperCase();
    const walk = (node) => {
      for (const c of node.children) {
        if (String(c.tagName) === want) out.push(c);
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
  const el = new FakeEl(tag, { class: a.class || '', style: a.style || {}, value: a.value });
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

function textOf(el) {
  let s = String(el.textContent || '');
  for (const c of el.children) s += textOf(c);
  return s;
}

function loadConvert(opts) {
  const o = opts || {};
  const registered = [];
  const copied = [];
  const toasts = [];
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
    toast(...args) { toasts.push(args); },
    copyText(s) { copied.push(s); },
    fmtNum: (n) => Number(n || 0).toLocaleString('en-US'),
    pad2: (n) => String(n).padStart(2, '0'),
    fieldRow() { return new FakeEl('div'); },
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
    ui,
    h: makeEl,
    isEnterCommit: (e) => e && e.key === 'Enter' && !e.isComposing && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey,
    api: {
      errText: (e) => String((e && e.message) || e),
      evalExpr: (raw) => {
        try { return { ok: true, value: require('../lib/expr-eval').evaluate(raw) }; }
        catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
      },
    },
  };
  if (o.invoke) {
    sb.Channels = { CHANNELS: { STORE: { GET: 'store:get', SET: 'store:set' } } };
    sb.api.invoke = o.invoke;
  }
  sb.window = sb;
  vm.runInNewContext(readText('lib/convert-pure.js'), sb, { filename: 'lib/convert-pure.js' });
  vm.runInNewContext(readText('js/tools/convert.js'), sb, { filename: path.join(__dirname, '..', 'js', 'tools', 'convert.js') });
  return { def: registered.find((r) => r.id === 'timestamp'), defs: registered, copied, toasts };
}
function flush() { return new Promise((r) => setTimeout(r, 0)); }

function fire(el, type, extra) {
  for (const fn of (el._listeners[type] || [])) fn(extra || { target: el });
}
function findByText(root, tag, text) {
  return root.querySelectorAll(tag).find((x) => x.textContent === text) || null;
}

function setup() {
  const { def, copied } = loadConvert();
  const page = new FakeEl('div', { class: 'page' });
  def.render(page);
  const inputs = page.querySelectorAll('input');
  const tsInput = inputs.find((i) => !i.type);
  const dateIn = inputs.find((i) => i.type === 'datetime-local');
  const dateOut = inputs.find((i) => i.readonly);
  const tzBox = inputs.find((i) => i.type === 'checkbox');
  const unitSel = page.querySelectorAll('select').find((s) => s.children.length === 2);
  const tsEcho = page.querySelectorAll('span').find((s) => /\d{10,}/.test(s.textContent) && s.className === 'mono');
  const outGrid = page.children[0].children.find((c) => c.tagName === 'DIV' && c.className === '');
  return { page, copied, tsInput, dateIn, dateOut, tzBox, unitSel, tsEcho, outGrid };
}

t('TS1 初次渲染时两张卡片各自显示自己的结果，互不覆盖', async () => {
  const s = setup();
  assert.ok(s.dateIn.value, '应默认填充当前日期时间');
  assert.strictEqual(s.dateOut.value, '', '未输入时间戳时，卡片 1 的日期结果必须为空');
  assert.ok(/^\d{10}$/.test(s.tsEcho.textContent), '卡片 2 应回显当前时间戳（秒），实际：' + s.tsEcho.textContent);
  const copy1 = findByText(s.page.children[0], 'button', '复制');
  const copy2 = findByText(s.page.children[1], 'button', '复制上方时间戳');
  copy2.onclick();
  assert.strictEqual(s.copied[s.copied.length - 1], s.tsEcho.textContent, '卡片 2 复制按钮应复制自己的时间戳');
  copy1.onclick();
  assert.strictEqual(s.copied[s.copied.length - 1], '', '卡片 1 复制按钮在空结果时不应复制时间戳');
});

t('TS2 输入时间戳只更新卡片 1 的日期结果与复制内容，不改卡片 2 回显', async () => {
  const s = setup();
  s.tzBox.checked = true;
  fire(s.tzBox, 'change', { target: s.tzBox });
  const echoBefore = s.tsEcho.textContent;
  s.tsInput.value = '0';
  fire(s.tsInput, 'input');
  assert.strictEqual(s.dateOut.value, '1970-01-01 00:00:00', '秒级时间戳 0 在 UTC 下应显示 1970-01-01 00:00:00');
  assert.strictEqual(s.tsEcho.textContent, echoBefore, '时间戳输入不应修改卡片 2 的时间戳回显');
  const rowsText = textOf(s.outGrid);
  assert.ok(rowsText.includes('1970-01-01 00:00:00.000'), 'UTC 时间行应正确，实际：' + rowsText);
  assert.ok(rowsText.includes('秒前'), '相对时间应显示距现在多少秒前，实际：' + rowsText);
  const copy1 = findByText(s.page.children[0], 'button', '复制');
  copy1.onclick();
  assert.strictEqual(s.copied[s.copied.length - 1], '1970-01-01 00:00:00', '卡片 1 复制按钮应复制日期结果');
});

t('TS3 修改日期只更新卡片 2 的时间戳回显，不覆盖卡片 1 的日期结果', async () => {
  const s = setup();
  s.tzBox.checked = true;
  fire(s.tzBox, 'change', { target: s.tzBox });
  s.tsInput.value = '0';
  fire(s.tsInput, 'input');
  s.dateIn.value = '2026-01-02T03:04:05';
  fire(s.dateIn, 'input');
  assert.strictEqual(s.tsEcho.textContent, '1767323045', 'UTC 下 2026-01-02 03:04:05 应换算为 1767323045');
  assert.strictEqual(s.dateOut.value, '1970-01-01 00:00:00', '修改日期不得把卡片 1 的日期结果覆盖成时间戳');
  const copy1 = findByText(s.page.children[0], 'button', '复制');
  const copy2 = findByText(s.page.children[1], 'button', '复制上方时间戳');
  copy1.onclick();
  assert.strictEqual(s.copied[s.copied.length - 1], '1970-01-01 00:00:00', '卡片 1 复制按钮应复制日期结果');
  copy2.onclick();
  assert.strictEqual(s.copied[s.copied.length - 1], '1767323045', '卡片 2 复制按钮应复制上方时间戳');
});

t('TS4 切换秒/毫秒时两张卡片各自按新单位刷新', async () => {
  const s = setup();
  s.tzBox.checked = true;
  fire(s.tzBox, 'change', { target: s.tzBox });
  s.dateIn.value = '2026-01-02T03:04:05';
  fire(s.dateIn, 'input');
  s.tsInput.value = '1767323045';
  fire(s.tsInput, 'input');
  assert.strictEqual(s.dateOut.value, '2026-01-02 03:04:05');
  s.unitSel.value = 'ms';
  fire(s.unitSel, 'change');
  assert.strictEqual(s.tsEcho.textContent, '1767323045000', '毫秒级回显应为秒级 × 1000');
  assert.strictEqual(s.dateOut.value, '1970-01-21 10:55:23', '卡片 1 的毫秒级时间戳应换算成对应日期，而不是残留旧日期');
});

t('TS5 清空一侧输入只清自己卡片的结果，非法输入同样隔离', async () => {
  const s = setup();
  s.tzBox.checked = true;
  fire(s.tzBox, 'change', { target: s.tzBox });
  s.dateIn.value = '2026-01-02T03:04:05';
  fire(s.dateIn, 'input');
  s.tsInput.value = '0';
  fire(s.tsInput, 'input');
  s.tsInput.value = '';
  fire(s.tsInput, 'input');
  assert.strictEqual(s.dateOut.value, '', '清空时间戳应清空卡片 1 的日期结果');
  assert.strictEqual(s.tsEcho.textContent, '1767323045', '清空时间戳不应清掉卡片 2 的时间戳');
  s.tsInput.value = 'abc';
  fire(s.tsInput, 'input');
  assert.strictEqual(s.dateOut.value, '', '非法时间戳时结果必须为空');
  assert.ok(textOf(s.outGrid).includes('时间戳必须是整数'), '非法时间戳应给出错误提示');
  assert.strictEqual(s.tsEcho.textContent, '1767323045', '非法时间戳不应影响卡片 2');
  s.tsInput.value = '0';
  fire(s.tsInput, 'input');
  s.dateIn.value = '';
  fire(s.dateIn, 'input');
  assert.strictEqual(s.tsEcho.textContent, '', '清空日期应清空卡片 2 的时间戳');
  assert.strictEqual(s.dateOut.value, '1970-01-01 00:00:00', '清空日期不应清掉卡片 1 的日期结果');
});

t('TS6 UTC 开关与「当前时间」按钮刷新正确', async () => {
  const s = setup();
  s.tsInput.value = '0';
  fire(s.tsInput, 'input');
  const localExpected = (() => {
    const d = new Date(0);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  })();
  assert.strictEqual(s.dateOut.value, localExpected, '默认本地时区应显示本地日期');
  s.tzBox.checked = true;
  fire(s.tzBox, 'change', { target: s.tzBox });
  assert.strictEqual(s.dateOut.value, '1970-01-01 00:00:00', '勾选 UTC 后应刷新为 UTC 日期');
  const nowBtn = findByText(s.page.children[0], 'button', '当前时间');
  nowBtn.onclick();
  assert.ok(/^\d{10}$/.test(s.tsInput.value), '秒级模式下「当前时间」应填入 10 位秒级时间戳，实际：' + s.tsInput.value);
  assert.ok(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s.dateOut.value), '点击「当前时间」后卡片 1 应刷新日期结果');
});

t('CALC1 回车、失焦、点按钮连续触发同一条表达式时，历史记录只记一次', async () => {
  const { defs } = loadConvert();
  const def = defs.find((r) => r.id === 'calculator');
  const page = new FakeEl('div', { class: 'page' });
  def.render(page);
  const input = page.querySelector('input');
  const resultCard = page.children[2];
  const historyCard = page.children[3];
  const count = (s, sub) => s.split(sub).length - 1;
  assert.strictEqual(historyCard.style.display, 'none', '没有历史记录时历史卡应隐藏');
  input.value = '1+1';
  fire(input, 'keydown', { key: 'Enter', target: input });
  fire(input, 'change', { target: input });
  const calcBtn = findByText(page.children[0], 'button', '计算');
  calcBtn.onclick();
  assert.ok(textOf(resultCard).includes('= 2'), '计算结果应为 2，实际：' + textOf(resultCard));
  assert.strictEqual(historyCard.style.display, '', '有结果后应显示历史卡');
  assert.strictEqual(count(textOf(historyCard), '1+1 = 2'), 1, '同一条表达式被回车/失焦/按钮重复触发时历史只能有一条，实际：' + textOf(historyCard));
  input.value = '2*3';
  fire(input, 'change', { target: input });
  assert.ok(textOf(resultCard).includes('= 6'));
  assert.strictEqual(count(textOf(historyCard), '2*3 = 6'), 1, '新表达式应新增一条历史');
  const fillOld = historyCard.querySelectorAll('button').find((b) => b.textContent === '填入' && textOf(b.parentNode).includes('1+1 = 2'));
  fillOld.onclick();
  assert.strictEqual(input.value, '1+1', '点击历史「填入」应回填表达式');
  assert.ok(textOf(resultCard).includes('= 2'), '点击历史「填入」应立即算出结果');
  assert.strictEqual(count(textOf(historyCard), '1+1 = 2'), 1, '重算旧记录只是把它带到顶部，不应出现两条相同记录');
  input.value = '1/0';
  fire(input, 'keydown', { key: 'Enter', target: input });
  assert.strictEqual(count(textOf(historyCard), '1/0'), 0, '计算失败的表达式不应写入历史');
});

t('UNIT1 温度默认选择 °C → °F，并正确换算', async () => {
  const { defs } = loadConvert();
  const def = defs.find((r) => r.id === 'unit-convert');
  const page = new FakeEl('div', { class: 'page' });
  def.render(page);
  const sels = page.querySelectorAll('select');
  assert.strictEqual(sels[0].value, 'length', '默认类别应为长度');
  assert.strictEqual(sels[1].value, '米');
  assert.strictEqual(sels[2].value, '千米', '长度默认应是 米 → 千米');
  sels[0].value = 'temp';
  fire(sels[0], 'change');
  assert.strictEqual(sels[1].value, '°C', '切到温度后默认应从 °C 开始');
  assert.strictEqual(sels[2].value, '°F', '切到温度后默认应换算到 °F');
  const inp = page.querySelector('input');
  inp.value = '100';
  fire(inp, 'input');
  assert.ok(textOf(page).includes('100 °C = 212 °F'), '100 °C 应等于 212 °F，实际：' + textOf(page));
  sels[2].value = 'K';
  fire(sels[2], 'change');
  assert.ok(textOf(page).includes('100 °C = 373.15 K'), '100 °C 应等于 373.15 K，实际：' + textOf(page));
  sels[1].value = '°F';
  sels[2].value = '°C';
  fire(sels[1], 'change');
  inp.value = '32';
  fire(inp, 'input');
  assert.ok(textOf(page).includes('32 °F = 0 °C'), '32 °F 应等于 0 °C，实际：' + textOf(page));
});

function renderCalc(opts) {
  const loaded = loadConvert(opts || {});
  const def = loaded.defs.find((r) => r.id === 'calculator');
  const page = new FakeEl('div', { class: 'page' });
  def.render(page);
  const input = page.querySelector('input');
  const resultCard = page.children[2];
  const historyCard = page.children[3];
  return Object.assign(loaded, {
    page, input, resultCard, historyCard,
    calcBtn: findByText(page.children[0], 'button', '计算'),
    copyBtn: findByText(resultCard, 'button', '复制结果')
  });
}
function makeHistoryStore(initial, opts) {
  const o = opts || {};
  let current = initial;
  const sets = [];
  return {
    sets,
    invoke(ch, key, val) {
      if (o.delayGet) return o.delayGet(ch, key, val, (v) => { current = v; });
      if (ch === 'store:get') return Promise.resolve(JSON.parse(JSON.stringify(current)));
      if (ch === 'store:set') { const snap = JSON.parse(JSON.stringify(val)); sets.push(snap); current = snap; return Promise.resolve(true); }
      return Promise.resolve();
    }
  };
}

t('TS7 本地时间行标明时区偏移，切到 UTC 后本地行仍显示本地时间', async () => {
  const s = setup();
  s.tsInput.value = '0';
  fire(s.tsInput, 'input');
  const d0 = new Date(0);
  const off = -d0.getTimezoneOffset();
  const p = (n) => String(n).padStart(2, '0');
  const tz = 'UTC' + (off >= 0 ? '+' : '-') + p(Math.floor(Math.abs(off) / 60)) + ':' + p(Math.abs(off) % 60);
  const localExpected = `${d0.getFullYear()}-${p(d0.getMonth() + 1)}-${p(d0.getDate())} ${p(d0.getHours())}:${p(d0.getMinutes())}:${p(d0.getSeconds())}`;
  let rows = textOf(s.outGrid);
  assert.ok(rows.includes('本地时间（' + tz + '）'), '本地时间行应带时区偏移 ' + tz + '，实际：' + rows);
  assert.ok(rows.includes(localExpected), '本地行应显示本地日期 ' + localExpected);
  s.tzBox.checked = true;
  fire(s.tzBox, 'change', { target: s.tzBox });
  rows = textOf(s.outGrid);
  assert.strictEqual(s.dateOut.value, '1970-01-01 00:00:00');
  assert.ok(rows.includes('本地时间（' + tz + '）'), '勾选 UTC 后本地行标签不能消失偏移');
  assert.ok(rows.includes(localExpected), '勾选 UTC 后本地行仍显示本地时间');
});

t('TS8 「现在」按钮在 UTC 与本地模式下都填入当前时间并刷新时间戳', async () => {
  const s = setup();
  const nowDateBtn = findByText(s.page.children[1], 'button', '现在');
  assert.ok(nowDateBtn, '日期卡片应有「现在」按钮');
  s.tzBox.checked = true;
  fire(s.tzBox, 'change', { target: s.tzBox });
  nowDateBtn.onclick();
  assert.ok(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(s.dateIn.value), 'UTC 下应填入 datetime-local 格式，实际：' + s.dateIn.value);
  assert.ok(Math.abs(parseInt(s.tsEcho.textContent, 10) - Math.floor(Date.now() / 1000)) <= 5, 'UTC 回显应接近当前秒级时间戳');
  assert.ok(Math.abs(new Date(s.dateIn.value + 'Z').getTime() - parseInt(s.tsEcho.textContent, 10) * 1000) <= 1000, 'UTC 输入框与回显应一致');
  s.tzBox.checked = false;
  fire(s.tzBox, 'change', { target: s.tzBox });
  nowDateBtn.onclick();
  assert.ok(Math.abs(new Date(s.dateIn.value).getTime() - parseInt(s.tsEcho.textContent, 10) * 1000) <= 1000, '本地模式下输入框与回显应一致');
});

t('UNIT2 单位换算复制结果：空/非法输入禁用，合法时复制完整公式文本', async () => {
  const { defs, copied } = loadConvert();
  const def = defs.find((r) => r.id === 'unit-convert');
  const page = new FakeEl('div', { class: 'page' });
  def.render(page);
  const copyBtn = findByText(page, 'button', '复制结果');
  assert.ok(copyBtn, '应有复制结果按钮');
  assert.strictEqual(copyBtn.disabled, true, '初始空输入时复制结果应禁用');
  copyBtn.onclick();
  assert.strictEqual(copied.length, 0, '空输入时不应复制旧内容');
  const inp = page.querySelector('input');
  inp.value = 'abc';
  fire(inp, 'input');
  assert.strictEqual(copyBtn.disabled, true, '非法输入时复制结果应禁用');
  const sels = page.querySelectorAll('select');
  sels[0].value = 'temp';
  fire(sels[0], 'change');
  inp.value = '100';
  fire(inp, 'input');
  assert.strictEqual(copyBtn.disabled, false, '合法换算后应启用复制结果');
  copyBtn.onclick();
  assert.strictEqual(copied[copied.length - 1], '100 °C = 212 °F', '应复制完整换算公式');
  inp.value = '';
  fire(inp, 'input');
  assert.strictEqual(copyBtn.disabled, true, '清空输入后应重新禁用复制');
  copyBtn.onclick();
  assert.strictEqual(copied[copied.length - 1], '100 °C = 212 °F', '清空后点击禁用按钮不应复制旧结果');
});

t('CALC2 历史记录从 store 恢复：过滤坏数据、去重、最多 30 条', async () => {
  const store = makeHistoryStore([
    { expr: '1+1', val: '= 2' }, { expr: '  ', val: '= 3' }, { expr: '2+2', val: '= 4' },
    { expr: '1+1', val: '= 2' }, null, { expr: 123, val: '= 5' }, { expr: 'x', val: '' }
  ]);
  const r = renderCalc({ invoke: store.invoke });
  assert.strictEqual(r.historyCard.style.display, 'none', '加载前历史卡应隐藏');
  await flush();
  assert.strictEqual(r.historyCard.style.display, '', '加载到有效历史后应显示历史卡');
  const txt = textOf(r.historyCard);
  assert.strictEqual((txt.match(/1\+1 = 2/g) || []).length, 1, '重复记录应去重');
  assert.ok(txt.includes('2+2 = 4'), '合法记录应恢复');
  assert.ok(!txt.includes('123 = 5') && !txt.includes('x '), '坏数据应被过滤');

  const many = Array.from({ length: 35 }, (_, i) => ({ expr: 'n' + i, val: '= ' + i }));
  const store2 = makeHistoryStore(many);
  const r2 = renderCalc({ invoke: store2.invoke });
  await flush();
  r2.input.value = '9*9';
  fire(r2.input, 'change', { target: r2.input });
  assert.ok(textOf(r2.resultCard).includes('= 81'));
  await flush();
  assert.strictEqual(store2.sets.length, 1, '新增结果后应持久化一次');
  assert.strictEqual(store2.sets[0].length, 30, '持久化最多保留 30 条');
  assert.deepStrictEqual(store2.sets[0][0], { expr: '9*9', val: '= 81' }, '新记录应在最前');
  assert.deepStrictEqual(store2.sets[0][29], { expr: 'n28', val: '= 28' }, '超出上限的最旧记录应被裁掉');
});

t('CALC3 「清空历史」清空界面并写入空数组', async () => {
  let current = [{ expr: '1+1', val: '= 2' }];
  const sets = [];
  const invoke = (ch, key, val) => {
    if (ch === 'store:get') return Promise.resolve(JSON.parse(JSON.stringify(current)));
    if (ch === 'store:set') { sets.push(JSON.parse(JSON.stringify(val))); current = JSON.parse(JSON.stringify(val)); return Promise.resolve(true); }
    return Promise.resolve();
  };
  const r = renderCalc({ invoke });
  await flush();
  assert.strictEqual(r.historyCard.style.display, '');
  const clearBtn = findByText(r.historyCard, 'button', '清空历史');
  assert.ok(clearBtn, '历史标题行应有清空历史按钮');
  clearBtn.onclick();
  assert.strictEqual(r.historyCard.style.display, 'none', '清空后历史卡应立即隐藏');
  await flush();
  assert.strictEqual(sets.length, 1, '清空应写回一次');
  assert.deepStrictEqual(sets[0], [], '清空应持久化空数组');
  assert.deepStrictEqual(current, [], 'store 内容应同步清空');
});

t('CALC4 加载未完成时新增记录合并且不丢旧数据；加载前清空不被旧数据回灌', async () => {
  let resolveGet;
  const getP = new Promise((res) => { resolveGet = res; });
  const sets = [];
  const invoke = (ch, key, val) => {
    if (ch === 'store:get') return getP;
    if (ch === 'store:set') { sets.push(JSON.parse(JSON.stringify(val))); return Promise.resolve(true); }
    return Promise.resolve();
  };
  const r = renderCalc({ invoke });
  r.input.value = '3+3';
  fire(r.input, 'change', { target: r.input });
  resolveGet([{ expr: '1+1', val: '= 2' }, { expr: '3+3', val: '= 6' }]);
  await flush();
  assert.strictEqual(sets.length, 1, '合并完成后应写回一次');
  assert.deepStrictEqual(sets[0], [{ expr: '3+3', val: '= 6' }, { expr: '1+1', val: '= 2' }], '新记录在前、旧记录保留且去重');
  const txt = textOf(r.historyCard);
  assert.strictEqual((txt.match(/3\+3 = 6/g) || []).length, 1, '合并后不应出现重复记录');
  assert.ok(txt.includes('1+1 = 2'), '旧记录应补回历史');

  let resolveGet2;
  const getP2 = new Promise((res) => { resolveGet2 = res; });
  const sets2 = [];
  const invoke2 = (ch, key, val) => {
    if (ch === 'store:get') return getP2;
    if (ch === 'store:set') { sets2.push(JSON.parse(JSON.stringify(val))); return Promise.resolve(true); }
    return Promise.resolve();
  };
  const r2 = renderCalc({ invoke: invoke2 });
  r2.input.value = '1+1';
  fire(r2.input, 'change', { target: r2.input });
  const clearBtn = findByText(r2.historyCard, 'button', '清空历史');
  assert.ok(clearBtn, '加载前先算一条后应能点清空');
  clearBtn.onclick();
  assert.strictEqual(r2.historyCard.style.display, 'none');
  resolveGet2([{ expr: '5+5', val: '= 10' }]);
  await flush();
  assert.strictEqual(r2.historyCard.style.display, 'none', '清空后旧数据不能回灌显示');
  assert.ok(!textOf(r2.historyCard).includes('5+5'), '清空后旧记录不应恢复');
  assert.deepStrictEqual(sets2[sets2.length - 1], [], '最终持久化应为空数组');
});

t('CALC5 历史保存失败只提示一次；加载失败静默不崩', async () => {
  let setCalls = 0;
  const invokeFail = (ch) => {
    if (ch === 'store:get') return Promise.resolve([]);
    if (ch === 'store:set') { setCalls++; return Promise.reject(new Error('disk full')); }
    return Promise.resolve();
  };
  const r = renderCalc({ invoke: invokeFail });
  await flush();
  r.input.value = '1+1';
  fire(r.input, 'change', { target: r.input });
  await flush();
  r.input.value = '2+2';
  fire(r.input, 'change', { target: r.input });
  await flush();
  assert.strictEqual(setCalls, 2, '两次结果都应尝试保存');
  assert.strictEqual(r.toasts.length, 1, '保存失败提示一次即可，不能每次输入都弹');
  assert.ok(String(r.toasts[0][0]).includes('历史记录保存失败：') && String(r.toasts[0][0]).includes('disk full'), '提示应包含前缀与错误信息');
  assert.strictEqual(r.toasts[0][1], 'error');

  const invokeGetFail = (ch) => {
    if (ch === 'store:get') return Promise.reject(new Error('read fail'));
    if (ch === 'store:set') return Promise.resolve(true);
    return Promise.resolve();
  };
  const r2 = renderCalc({ invoke: invokeGetFail });
  await flush();
  r2.input.value = '4+4';
  fire(r2.input, 'change', { target: r2.input });
  await flush();
  assert.ok(textOf(r2.resultCard).includes('= 8'), '加载失败不应影响计算');
  assert.strictEqual(r2.toasts.length, 0, '读取历史失败应静默，不弹错误');
});

t('CALC6 复制结果与键盘按钮按光标位置插入', async () => {
  const r = renderCalc();
  assert.strictEqual(r.copyBtn.disabled, true, '初始无结果时复制结果应禁用');
  r.copyBtn.onclick();
  assert.strictEqual(r.copied.length, 0, '禁用时点击不应复制');
  r.input.value = '1+1';
  fire(r.input, 'change', { target: r.input });
  assert.ok(textOf(r.resultCard).includes('= 2'));
  assert.strictEqual(r.copyBtn.disabled, false, '算出结果后应启用复制');
  r.copyBtn.onclick();
  assert.strictEqual(r.copied[r.copied.length - 1], '2', '应复制数值本身，不带等号');
  r.input.value = '1/0';
  fire(r.input, 'change', { target: r.input });
  assert.strictEqual(r.copyBtn.disabled, true, '计算失败后应禁用复制并清掉旧结果');
  r.copyBtn.onclick();
  assert.strictEqual(r.copied[r.copied.length - 1], '2', '失败后不能复制上一次的结果');
  r.input.value = '';
  fire(r.input, 'change', { target: r.input });
  assert.strictEqual(r.copyBtn.disabled, true);

  const keys = r.page.children[1];
  const sinBtn = findByText(keys, 'button', 'sin');
  r.input.value = '12';
  r.input.selectionStart = 1;
  r.input.selectionEnd = 1;
  sinBtn.onclick();
  assert.strictEqual(r.input.value, '1sin(2', '函数按钮应在光标处插入而不是追加到末尾');
  assert.strictEqual(r.input.selectionStart, 5, '插入后光标应停在插入文本之后');
  assert.strictEqual(r.input.focused, true, '插入后应保持焦点');
  r.input.value = 'ab';
  r.input.selectionStart = 0;
  r.input.selectionEnd = 2;
  findByText(keys, 'button', ')').onclick();
  assert.strictEqual(r.input.value, ')', '有选区时插入应替换选中的内容');
  assert.strictEqual(r.input.selectionStart, 1);
});

done();