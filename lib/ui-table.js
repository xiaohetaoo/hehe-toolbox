'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["UiTable"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.TABLE_VIRTUAL_EST_H = exports.TABLE_VIRTUAL_MIN = exports.TABLE_CHUNK = void 0;
  exports.renderTable = renderTable;
  const FIRST_BATCH = 60;
  const VIRTUAL_MIN = 300;
  const VIRTUAL_EST_H = 34;
  const VIRTUAL_OVERSCAN = 12;
  const MAX_PASSES = 6;
  exports.TABLE_CHUNK = FIRST_BATCH;
  exports.TABLE_VIRTUAL_MIN = VIRTUAL_MIN;
  exports.TABLE_VIRTUAL_EST_H = VIRTUAL_EST_H;
  function nextFrame(fn) {
      let ran = false;
      const run = () => { if (ran)
          return; ran = true; fn(); };
      const g = globalThis;
      if (typeof g.requestAnimationFrame === 'function') {
          try {
              g.requestAnimationFrame(run);
          }
          catch (e) { /* 退到定时器兜底 */ }
      }
      setTimeout(run, 50);
  }
  function newFragment() {
      if (typeof document === 'undefined' || !document.createDocumentFragment)
          return null;
      return document.createDocumentFragment();
  }
  function setText(el, txt) {
      if (!el)
          return;
      try {
          el.textContent = String(txt);
      }
      catch (e) {
          if (Array.isArray(el.children))
              el.children.length = 0;
          if (typeof document !== 'undefined' && document.createTextNode) {
              el.appendChild(document.createTextNode(String(txt)));
          }
      }
  }
  function renderTable(deps, opts) {
      const { h, div, TT, NodeCtor } = deps;
      const o = (opts || {});
      const columns = o.columns;
      const rows = o.rows;
      const rowKey = o.rowKey;
      const onRowClick = o.onRowClick;
      let empty = o.empty;
      if (empty == null)
          empty = TT('table.empty', '暂无数据');
      const wrap = div('table-scroll');
      const table = h('table', { class: 'table' });
      const thead = h('thead');
      const trh = h('tr');
      let sort = { key: null, dir: 1 };
      const tbody = h('tbody');
      let bodyToken = 0;
      let virtual = null;
      let scrollQueued = false;
      const headCells = new Map();
      function drawHead() {
          trh.innerHTML = '';
          for (const c of columns) {
              const th = h('th', { scope: 'col', class: c.sortable ? 'sortable' : '', tabindex: c.sortable ? '0' : null, style: c.width ? { width: c.width } : null }, c.title);
              if (c.sortable) {
                  const arrow = h('span', { class: 'sort-arrow' });
                  th.appendChild(arrow);
                  th.__arrow = arrow;
                  const doSort = () => {
                      if (sort.key === c.key)
                          sort.dir *= -1;
                      else
                          sort = { key: c.key, dir: 1 };
                      drawBody();
                      syncHead();
                  };
                  th.addEventListener('click', doSort);
                  th.addEventListener('keydown', (e) => {
                      const ev = e;
                      if (ev.key === 'Enter' || ev.key === ' ') {
                          ev.preventDefault();
                          doSort();
                      }
                  });
              }
              if (c.sortable)
                  headCells.set(c.key, th);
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
      function rowKeyOf(r) {
          if (typeof rowKey === 'function')
              return rowKey(r);
          return rowKey ? r[rowKey] : null;
      }
      function makeRow(r) {
          const k = rowKeyOf(r);
          const tr = h('tr', { dataset: k != null ? { key: k } : null });
          if (onRowClick) {
              tr.tabIndex = 0;
              tr.addEventListener('click', (e) => onRowClick(r, tr, e));
              tr.addEventListener('keydown', (e) => {
                  const ev = e;
                  if (ev.key === 'Enter' || ev.key === ' ') {
                      ev.preventDefault();
                      onRowClick(r, tr, e);
                  }
              });
          }
          for (const c of columns) {
              const td = h('td');
              const v = c.render ? c.render(r, td) : r[c.key];
              if (v != null && !(v instanceof NodeCtor))
                  td.appendChild(document.createTextNode(String(v)));
              else if (v instanceof NodeCtor)
                  td.appendChild(v);
              tr.appendChild(td);
          }
          return tr;
      }
      function spacerRow(height) {
          if (!(height > 0))
              return null;
          return h('tr', { class: 'vt-spacer', 'aria-hidden': 'true' }, h('td', { colspan: columns.length, style: { height: Math.max(0, Math.round(height)) + 'px' } }));
      }
      function appendNodes(nodes) {
          const frag = newFragment();
          for (const n of nodes) {
              if (!n)
                  continue;
              if (frag && frag.appendChild)
                  frag.appendChild(n);
              else
                  tbody.appendChild(n);
          }
          if (frag && frag.childNodes && frag.childNodes.length && tbody.appendChild)
              tbody.appendChild(frag);
      }
      function measureRow(el) {
          if (!el)
              return 0;
          try {
              if (el.children) {
                  let best = 0;
                  for (let i = 0; i < el.children.length; i++) {
                      const td = el.children[i];
                      if (td && typeof td.getBoundingClientRect === 'function') {
                          const r = td.getBoundingClientRect();
                          if (r && r.height > best)
                              best = r.height;
                      }
                  }
                  if (best > 0)
                      return best;
              }
              if (typeof el.getBoundingClientRect === 'function') {
                  const r = el.getBoundingClientRect();
                  if (r && r.height > 0)
                      return r.height;
              }
          }
          catch (e) { /* 落到 offsetHeight */ }
          return typeof el.offsetHeight === 'number' && el.offsetHeight > 0 ? el.offsetHeight : 0;
      }
      function headHeight() {
          try {
              if (thead.getBoundingClientRect) {
                  const hr = thead.getBoundingClientRect();
                  if (hr && hr.height > 0 && hr.height < 400)
                      return hr.height;
              }
              const th = trh.children && trh.children[0];
              if (th && th.getBoundingClientRect) {
                  const r = th.getBoundingClientRect();
                  if (r && r.height > 0 && r.height < 400)
                      return r.height;
              }
          }
          catch (e) { /* 忽略测量失败 */ }
          return 0;
      }
      function prefixOf(v) {
          const n = v.data.length;
          const P = new Float64Array(n + 1);
          for (let i = 0; i < n; i++)
              P[i + 1] = P[i] + (v.known[i] > 0 ? v.known[i] : v.est);
          return P;
      }
      function updateEstimate(v) {
          let sum = 0, cnt = 0;
          for (let i = 0; i < v.known.length; i++)
              if (v.known[i] > 0) {
                  sum += v.known[i];
                  cnt++;
              }
          if (cnt)
              v.est = sum / cnt;
      }
      function findStart(P, top, n) {
          let lo = 0, hi = n - 1, ans = 0;
          while (lo <= hi) {
              const mid = (lo + hi) >> 1;
              if (P[mid] <= top) {
                  ans = mid;
                  lo = mid + 1;
              }
              else
                  hi = mid - 1;
          }
          return ans;
      }
      function computeWindow(v, P, top, viewH) {
          const n = v.data.length;
          const rawStart = findStart(P, top, n);
          const start = Math.max(0, rawStart - VIRTUAL_OVERSCAN);
          const target = top + viewH + v.est * VIRTUAL_OVERSCAN;
          let lo = start + 1, hi = n, end = n;
          while (lo <= hi) {
              const mid = (lo + hi) >> 1;
              if (P[mid] >= target) {
                  end = mid;
                  hi = mid - 1;
              }
              else
                  lo = mid + 1;
          }
          if (end <= start)
              end = Math.min(n, start + 1);
          return { start, end };
      }
      function setSpacers(v, topH, bottomH) {
          if (v.topSpacer && v.topSpacer.children && v.topSpacer.children[0])
              v.topSpacer.children[0].style.height = Math.max(0, Math.round(topH)) + 'px';
          if (v.bottomSpacer && v.bottomSpacer.children && v.bottomSpacer.children[0])
              v.bottomSpacer.children[0].style.height = Math.max(0, Math.round(bottomH)) + 'px';
      }
      function renderWindow(v, start, end) {
          const keepTop = Number(wrap.scrollTop) || 0;
          tbody.innerHTML = '';
          const nodes = [];
          const topSpacer = spacerRow(P_of(v, start));
          if (topSpacer)
              nodes.push(topSpacer);
          const rowsEls = [];
          for (let i = start; i < end; i++) {
              const tr = makeRow(v.data[i]);
              rowsEls.push(tr);
              nodes.push(tr);
          }
          const bottomSpacer = spacerRow(P_of(v, v.data.length) - P_of(v, end));
          if (bottomSpacer)
              nodes.push(bottomSpacer);
          appendNodes(nodes);
          if ((Number(wrap.scrollTop) || 0) !== keepTop)
              wrap.scrollTop = keepTop;
          v.topSpacer = topSpacer;
          v.bottomSpacer = bottomSpacer;
          v.renderedStart = start;
          v.renderedEnd = end;
          v.renderedEls = rowsEls;
      }
      let currentP = null;
      function P_of(v, i) { return currentP ? currentP[i] : 0; }
      function paintVirtual(token) {
          const v = virtual;
          if (!v || token !== bodyToken)
              return true;
          const wasAtBottom = atBottom(v);
          for (let pass = 0; pass < MAX_PASSES; pass++) {
              const P = prefixOf(v);
              currentP = P;
              const n = v.data.length;
              const viewH = Math.max(1, Number(wrap.clientHeight) || 420);
              const hh = headHeight();
              const maxTop = Math.max(0, P[n] - viewH);
              const scrollTop = wasAtBottom ? hh + maxTop : Math.max(0, Number(wrap.scrollTop) || 0);
              const top = Math.max(0, Math.min(maxTop, scrollTop - hh));
              const win = computeWindow(v, P, top, viewH);
              if (sameWindow(v, win)) {
                  if (remeasureWindow(v, win)) {
                      updateEstimate(v);
                      continue;
                  }
                  setSpacers(v, P[win.start], P[n] - P[win.end]);
                  if (wasAtBottom)
                      pinBottom(hh + maxTop);
                  return true;
              }
              renderWindow(v, win.start, win.end);
              if (token !== bodyToken || virtual !== v)
                  return true;
              if (remeasureWindow(v, win)) {
                  updateEstimate(v);
                  continue;
              }
              const P2 = prefixOf(v);
              currentP = P2;
              setSpacers(v, P2[win.start], P2[n] - P2[win.end]);
              if (wasAtBottom)
                  pinBottom(hh + Math.max(0, P2[n] - viewH));
              return true;
          }
          return false;
      }
      function atBottom(v) {
          try {
              const P0 = prefixOf(v);
              return (Number(wrap.scrollTop) || 0) + Math.max(1, Number(wrap.clientHeight) || 420) >= headHeight() + P0[v.data.length] - 2;
          }
          catch (e) {
              return false;
          }
      }
      function sameWindow(v, win) {
          return !!(v.renderedEls && v.renderedStart === win.start && v.renderedEnd === win.end);
      }
      function remeasureWindow(v, win) {
          let changed = false;
          for (let i = win.start; i < win.end; i++) {
              const h0 = measureRow(v.renderedEls[i - win.start]);
              if (h0 > 0 && Math.abs((v.known[i] || 0) - h0) > 0.01) {
                  v.known[i] = h0;
                  changed = true;
              }
          }
          return changed;
      }
      function pinBottom(target) {
          if (Math.abs((Number(wrap.scrollTop) || 0) - target) > 1)
              wrap.scrollTop = target;
      }
      function scheduleScrollPaint(token) {
          if (scrollQueued)
              return;
          scrollQueued = true;
          nextFrame(() => {
              scrollQueued = false;
              if (token !== bodyToken || !virtual)
                  return;
              const stable = paintVirtual(token);
              if (!stable)
                  scheduleScrollPaint(token);
          });
      }
      function drawBody() {
          const keepTop = Number(wrap.scrollTop) || 0;
          tbody.innerHTML = '';
          const token = ++bodyToken;
          virtual = null;
          scrollQueued = false;
          const data = [...rows];
          if (sort.key) {
              const c = columns.find((x) => x.key === sort.key);
              if (c) {
                  const val = c.sortVal || ((r) => r[c.key]);
                  data.sort((a, b) => {
                      const va = val(a), vb = val(b);
                      let r;
                      if (typeof va === 'number' && typeof vb === 'number')
                          r = va - vb;
                      else {
                          const sa = va == null ? '' : String(va);
                          const sb = vb == null ? '' : String(vb);
                          r = sa.localeCompare(sb, 'zh-Hans-CN', { numeric: true, sensitivity: 'base' });
                      }
                      if (r < 0)
                          r = -1;
                      else if (r > 0)
                          r = 1;
                      return r * sort.dir;
                  });
              }
          }
          if (!data.length) {
              tbody.appendChild(h('tr', null, h('td', { colspan: columns.length, style: { textAlign: 'center', color: 'var(--text-3)', padding: '24px' } }, empty)));
              return;
          }
          if (data.length > VIRTUAL_MIN) {
              virtual = {
                  data, est: VIRTUAL_EST_H, known: new Float64Array(data.length),
                  renderedStart: -1, renderedEnd: -1, renderedEls: [], topSpacer: null, bottomSpacer: null,
              };
              const vNow = virtual;
              const stable = paintVirtual(token);
              if (keepTop > 0) {
                  wrap.scrollTop = keepTop;
                  const stable2 = vNow ? paintVirtual(token) : true;
                  if (!stable2 || !stable)
                      scheduleScrollPaint(token);
              }
              else if (!stable)
                  scheduleScrollPaint(token);
              return;
          }
          let i = 0;
          function step() {
              if (token !== bodyToken)
                  return;
              const end = Math.min(data.length, i + FIRST_BATCH);
              const frag = newFragment();
              for (; i < end; i++) {
                  const tr = makeRow(data[i]);
                  if (frag && frag.appendChild)
                      frag.appendChild(tr);
                  else
                      tbody.appendChild(tr);
              }
              if (frag && frag.childNodes && frag.childNodes.length && tbody.appendChild)
                  tbody.appendChild(frag);
              if (i < data.length)
                  nextFrame(step);
          }
          step();
      }
      wrap.addEventListener('scroll', () => {
          if (!virtual)
              return;
          scheduleScrollPaint(bodyToken);
      }, { passive: true });
      thead.appendChild(trh);
      drawHead();
      drawBody();
      table.appendChild(thead);
      table.appendChild(tbody);
      wrap.appendChild(table);
      const g = globalThis;
      if (typeof g.ResizeObserver === 'function') {
          try {
              const ro = new g.ResizeObserver(() => {
                  if (!virtual)
                      return;
                  scheduleScrollPaint(bodyToken);
              });
              ro.observe(wrap);
          }
          catch (e) { /* 忽略观察器创建失败 */ }
      }
      wrap.refresh = () => { drawBody(); };
      return wrap;
  }

  return exports;
});
