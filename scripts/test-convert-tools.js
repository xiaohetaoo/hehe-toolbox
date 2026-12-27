'use strict';
/* 时间戳工具双向转换行为回归：
 * 锁定的真实缺陷是两张卡片共用同一个结果框——初始渲染时「时间戳 → 日期」的结果
 * 被「日期 → 时间戳」的 fireDate 覆盖成时间戳；修改日期时又把卡片 1 的日期结果
 * 改成时间戳，两个复制按钮复制到对方卡片的内容。 */
const assert = require('assert');
const vm = require('vm');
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

function loadConvert() {
  const registered = [];
  const copied = [];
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
    toast() {},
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
  sb.window = sb;
  vm.runInNewContext(readText('js/tools/convert.js'), sb, { filename: 'js/tools/convert.js' });
  return { def: registered.find((r) => r.id === 'timestamp'), defs: registered, copied };
}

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

done();