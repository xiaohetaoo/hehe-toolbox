'use strict';
/* renderTable 的结构与行为回归。
 *
 * 【锁的是】表格的 <thead> 里必须真有 <th>。历史缺陷：trh 创建后忘了
 * appendChild(thehead)，每张表都只剩数据行、没有列标题，界面不报错、
 * 也看不出来，属于静默失效。另外顺带锁住排序方向、空态行和 refresh()。
 *
 * 这里用最小 DOM 垫片直接 require js/ui.js：ui.js 是 IIFE、只往 window 上
 * 挂东西，不依赖浏览器专有 API，所以垫片够用，也不需要起 Electron。
 */
const { createSuite } = require('./lib/harness');

/* ---------- 最小 DOM 垫片 ---------- */
class FakeNode {}
class FakeText extends FakeNode {
  constructor(t) { super(); this.nodeType = 3; this.textContent = String(t); }
}
class FakeEl extends FakeNode {
  constructor(tag) {
    super();
    this.nodeType = 1;
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.style = {};
    this.dataset = {};
    this.attributes = {};
    this._html = '';
    this.className = '';
    this._listeners = {};
    this.classList = {
      add: (c) => { if (!this.classList.contains(c)) this.className = (this.className + ' ' + c).trim(); },
      remove: (c) => { this.className = this.className.split(/\s+/).filter((x) => x && x !== c).join(' '); },
      contains: (c) => this.className.split(/\s+/).includes(c),
      toggle: (c) => { this.classList.contains(c) ? this.classList.remove(c) : this.classList.add(c); },
    };
  }
  appendChild(n) { this.children.push(n); n.parentNode = this; return n; }
  removeChild(n) { this.children = this.children.filter((x) => x !== n); return n; }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  getAttribute(k) { return this.attributes[k]; }
  addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); }
  removeEventListener() {}
  dispatch(type, ev) { for (const fn of (this._listeners[type] || [])) fn(ev || { preventDefault() {} }); }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  get firstChild() { return this.children[0] || null; }
  get innerHTML() { return this._html; }
  set innerHTML(v) { this._html = String(v); if (v === '') this.children.length = 0; }
  get textContent() { return this.children.map((c) => c.textContent || '').join(''); }
}
const fakeDocument = {
  createElement: (t) => new FakeEl(t),
  createTextNode: (t) => new FakeText(t),
  addEventListener() {}, removeEventListener() {},
  body: new FakeEl('body'),
  documentElement: new FakeEl('html'),
  querySelector: () => null,
};

/* ui.js 只读 window/api/Channels，缺的补空实现即可 */
const fakeWindow = {
  Channels: { CHANNELS: {} },
  UiFormat: require('../lib/ui-format'),
  UiTable: require('../lib/ui-table'),
  api: { invoke: async () => null, on: () => {}, isDesktop: false },
  addEventListener() {}, removeEventListener() {},
  matchMedia: () => ({ matches: false, addEventListener() {} }),
  setTimeout, clearTimeout,
};
global.window = fakeWindow;
global.document = fakeDocument;
global.Node = FakeNode;
/* navigator/location 在较新 Node 里是只读 getter，用 defineProperty 覆盖 */
try { Object.defineProperty(global, 'navigator', { value: { clipboard: {} }, configurable: true }); } catch (e) { /* 已有可用的就不管 */ }
try { Object.defineProperty(global, 'location', { value: { href: '' }, configurable: true }); } catch (e) { /* 同上 */ }

require('../js/ui-files.js');
require('../js/ui.js');
const ui = fakeWindow.ui;

const s = createSuite({ failSep: ' ' });

function pick(el, tag) { return el.children.find((c) => c.tagName === tag); }

s.t('T1 表头真的挂进了 thead：列数与标题都对', () => {
  const wrap = ui.renderTable({
    columns: [{ key: 'name', title: '名称' }, { key: 'size', title: '大小', width: '80px' }],
    rows: [{ name: 'a.txt', size: 1 }],
  });
  const table = wrap.children[0];
  const thead = pick(table, 'THEAD');
  if (!thead) throw new Error('table 下没有 thead');
  if (thead.children.length !== 1) throw new Error('thead 应有 1 个 tr，实际 ' + thead.children.length);
  const ths = thead.children[0].children;
  if (ths.length !== 2) throw new Error('应有 2 个 th，实际 ' + ths.length);
  if (ths[0].textContent !== '名称' || ths[1].textContent !== '大小') throw new Error('表头文案不对：' + ths.map((x) => x.textContent));
  if (ths[1].style.width !== '80px') throw new Error('列宽没生效：' + ths[1].style.width);
});

s.t('T2 数据行单元格数与列数一致，rowKey 落到 dataset', () => {
  const wrap = ui.renderTable({
    columns: [{ key: 'a', title: 'A' }, { key: 'b', title: 'B' }],
    rows: [{ a: 1, b: 2 }, { a: 3, b: 4 }],
    rowKey: 'a',
  });
  const tbody = pick(wrap.children[0], 'TBODY');
  if (tbody.children.length !== 2) throw new Error('应有 2 行，实际 ' + tbody.children.length);
  if (tbody.children[0].children.length !== 2) throw new Error('首行应有 2 个 td');
  if (tbody.children[0].dataset.key !== 1 && tbody.children[0].dataset.key !== '1') throw new Error('rowKey 没写进 dataset：' + tbody.children[0].dataset.key);
});

s.t('T3 点可排序表头：升序→降序→再升序，且箭头跟着换', () => {
  const wrap = ui.renderTable({
    columns: [{ key: 'n', title: 'N', sortable: true }],
    rows: [{ n: 3 }, { n: 1 }, { n: 2 }],
  });
  const table = wrap.children[0];
  const thNow = () => pick(table, 'THEAD').children[0].children[0]; // 每次都重新取，节点是否被重建都成立
  if (thNow().getAttribute('aria-sort') !== 'none') throw new Error('初始 aria-sort 应为 none');
  const nums = () => pick(table, 'TBODY').children.map((tr) => Number(tr.children[0].textContent));
  thNow().dispatch('click');
  if (nums().join(',') !== '1,2,3') throw new Error('首次点击应升序，实际 ' + nums().join(','));
  if (thNow().getAttribute('aria-sort') !== 'ascending') throw new Error('升序时 aria-sort 应为 ascending');
  thNow().dispatch('click');
  if (nums().join(',') !== '3,2,1') throw new Error('二次点击应降序，实际 ' + nums().join(','));
  if (thNow().getAttribute('aria-sort') !== 'descending') throw new Error('降序时 aria-sort 应为 descending');
  thNow().dispatch('click');
  if (nums().join(',') !== '1,2,3') throw new Error('三次点击应回到升序，实际 ' + nums().join(','));
});

s.t('T3b 排序不重建表头节点（键盘焦点不会掉回 body）', () => {
  const wrap = ui.renderTable({
    columns: [{ key: 'n', title: 'N', sortable: true }, { key: 'm', title: 'M' }],
    rows: [{ n: 2, m: 'b' }, { n: 1, m: 'a' }],
  });
  const table = wrap.children[0];
  const before = pick(table, 'THEAD').children[0].children[0];
  before.dispatch('keydown', { key: 'Enter', preventDefault() {} });
  const after = pick(table, 'THEAD').children[0].children[0];
  if (before !== after) throw new Error('排序后 th 被重建了，键盘焦点会丢失');
  if (after.getAttribute('aria-sort') !== 'ascending') throw new Error('键盘排序后 aria-sort 应为 ascending');
});

s.t('T3c 字符串排序按 numeric 规则：file9 在 file10 前面', () => {
  const wrap = ui.renderTable({
    columns: [{ key: 'name', title: '名称', sortable: true }],
    rows: [{ name: 'file10' }, { name: 'file9' }, { name: 'file2' }],
  });
  const table = wrap.children[0];
  pick(table, 'THEAD').children[0].children[0].dispatch('click');
  const names = pick(table, 'TBODY').children.map((tr) => tr.children[0].textContent);
  if (names.join(',') !== 'file2,file9,file10') throw new Error('numeric 排序不对：' + names.join(','));
});

s.t('T4 空数据给一行空态，colspan 等于列数，文案可定制', () => {
  const wrap = ui.renderTable({ columns: [{ key: 'a', title: 'A' }, { key: 'b', title: 'B' }], rows: [], empty: '空空如也' });
  const tbody = pick(wrap.children[0], 'TBODY');
  if (tbody.children.length !== 1) throw new Error('空态应只有 1 行');
  const td = tbody.children[0].children[0];
  if (td.getAttribute('colspan') !== '2') throw new Error('colspan 应为 2，实际 ' + td.getAttribute('colspan'));
  if (td.textContent !== '空空如也') throw new Error('空态文案不对：' + td.textContent);
});

s.t('T5 refresh() 用新的 rows 重画，且保留当前排序', () => {
  const rows = [{ n: 2 }, { n: 1 }];
  const wrap = ui.renderTable({ columns: [{ key: 'n', title: 'N', sortable: true }], rows });
  const table = wrap.children[0];
  pick(table, 'THEAD').children[0].children[0].dispatch('click'); // 升序
  rows.push({ n: 0 });
  wrap.refresh();
  const nums = pick(table, 'TBODY').children.map((tr) => Number(tr.children[0].textContent));
  if (nums.join(',') !== '0,1,2') throw new Error('refresh 后应仍按升序且含新行，实际 ' + nums.join(','));
});

s.t('T6 render 返回 Node 时按节点插入，不转成字符串', () => {
  const wrap = ui.renderTable({
    columns: [{ key: 'x', title: 'X', render: () => new FakeEl('span') }],
    rows: [{ x: 1 }],
  });
  const td = pick(wrap.children[0], 'TBODY').children[0].children[0];
  if (!td.children[0] || td.children[0].tagName !== 'SPAN') throw new Error('render 返回的节点没被直接插入');
});

s.done();
