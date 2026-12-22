'use strict';
/* 表格渲染（UMD）：从 js/ui.js 拆出的可排序表格组件。
 * 只依赖调用方传入的 DOM 构造器，保持浏览器全局与 Node 测试双用。 */
(function (root, api) {
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  /** @type {any} */
  const g = root;
  if (g) g.UiTable = api;

  function setText(el, txt) {
    try { el.textContent = txt; }
    catch (e) {
      if (Array.isArray(el.children)) el.children.length = 0;
      if (typeof document !== 'undefined' && document.createTextNode) {
        el.appendChild(document.createTextNode(txt));
      }
    }
  }

  /** @type {any} */
  const out = api;
  /* 长表格分批：首帧同步前 60 行，其余逐帧追加；刷新/重排时 token 递增作废旧批次。 */
  const FIRST_BATCH = 60;
  function nextFrame(fn) {
    if (typeof globalThis !== 'undefined' && typeof globalThis.requestAnimationFrame === 'function') globalThis.requestAnimationFrame(fn);
    else setTimeout(fn, 16);
  }

  out.TABLE_CHUNK = FIRST_BATCH;
  out.renderTable = function (deps, opts) {
    const { h, div, TT, NodeCtor } = deps;
    let { columns, rows, rowKey, onRowClick, empty } = opts || {};
    // 空态文案也要跟随语言（表格在工具页很常见，但默认值是中文）
    if (empty == null) empty = TT('table.empty', '暂无数据');
    // columns: {key, title, width?, render?(row), sortable?, sortVal?(row)}
    const wrap = div('table-scroll');
    const table = h('table', { class: 'table' });
    const thead = h('thead');
    const trh = h('tr');
    let sort = { key: null, dir: 1 };
    const tbody = h('tbody');
    let bodyToken = 0;
    const headCells = new Map();
    /* th 只建一次、排序只改 aria-sort 与箭头：重建会把键盘焦点弄丢 */
    function drawHead() {
      trh.innerHTML = '';
      for (const c of columns) {
        const th = h('th', { scope: 'col', class: c.sortable ? 'sortable' : '', tabindex: c.sortable ? '0' : null, style: c.width ? { width: c.width } : null }, c.title);
        if (c.sortable) {
          const arrow = h('span', { class: 'sort-arrow' });
          th.appendChild(arrow);
          th.__arrow = arrow;
          const doSort = () => {
            if (sort.key === c.key) sort.dir *= -1; else sort = { key: c.key, dir: 1 };
            drawBody();
            syncHead();
          };
          th.addEventListener('click', doSort);
          th.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); doSort(); }
          });
        }
        if (c.sortable) headCells.set(c.key, th);
        trh.appendChild(th);
      }
      syncHead();
    }
    function syncHead() {
      for (const [key, th] of headCells) {
        const active = sort.key === key;
        th.setAttribute('aria-sort', active ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none');
        setText(th.__arrow, active ? (sort.dir > 0 ? '▲' : '▼') : '');
      }
    }
    function drawBody() {
      tbody.innerHTML = '';
      const token = ++bodyToken;
      let data = [...rows];
      if (sort.key) {
        const c = columns.find(x => x.key === sort.key);
        const val = c.sortVal || ((r) => r[c.key]);
        /* 数字走减法，其余 localeCompare+numeric：否则 file10 会排在 file9 前面 */
        data.sort((a, b) => {
          const va = val(a), vb = val(b);
          let r;
          if (typeof va === 'number' && typeof vb === 'number') r = va - vb;
          else {
            const sa = va == null ? '' : String(va);
            const sb = vb == null ? '' : String(vb);
            r = sa.localeCompare(sb, 'zh-Hans-CN', { numeric: true, sensitivity: 'base' });
          }
          if (r < 0) r = -1; else if (r > 0) r = 1;
          return r * sort.dir;
        });
      }
      if (!data.length) {
        tbody.appendChild(h('tr', null, h('td', { colspan: columns.length, style: { textAlign: 'center', color: 'var(--text-3)', padding: '24px' } }, empty)));
        return;
      }
      function makeRow(r) {
        const tr = h('tr', { dataset: rowKey ? { key: r[rowKey] } : null });
        if (onRowClick) {
          tr.tabIndex = 0;
          tr.addEventListener('click', (e) => onRowClick(r, tr, e));
          tr.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onRowClick(r, tr, e); }
          });
        }
        for (const c of columns) {
          const td = h('td');
          const v = c.render ? c.render(r, td) : r[c.key];
          if (v != null && !(v instanceof NodeCtor)) td.appendChild(document.createTextNode(String(v)));
          else if (v instanceof NodeCtor) td.appendChild(v);
          tr.appendChild(td);
        }
        return tr;
      }
      let i = 0;
      function step() {
        if (token !== bodyToken) return;
        const end = Math.min(data.length, i + FIRST_BATCH);
        const frag = document.createDocumentFragment ? document.createDocumentFragment() : null;
        for (; i < end; i++) {
          const tr = makeRow(data[i]);
          if (frag && frag.appendChild) frag.appendChild(tr); else tbody.appendChild(tr);
        }
        if (frag && frag.childNodes && frag.childNodes.length && tbody.appendChild) tbody.appendChild(frag);
        if (i < data.length) nextFrame(step);
      }
      step();
    }
    /* trh 必须挂进 thead：漏了它表格照常出数据，只是没有列标题（静默失效） */
    thead.appendChild(trh);
    drawHead(); drawBody();
    table.appendChild(thead); table.appendChild(tbody);
    wrap.appendChild(table);
    wrap.refresh = () => { drawBody(); };
    return wrap;
  };
})(typeof globalThis !== 'undefined' ? globalThis : this, {});