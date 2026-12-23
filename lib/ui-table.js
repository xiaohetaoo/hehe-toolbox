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
  /* 长表格两档：
   *   · ≤ VIRTUAL_MIN 行：首帧同步 60 行，其余逐帧分批追加（保留 60 行首屏语义）；
   *   · > VIRTUAL_MIN 行：虚拟滚动，只渲染视口上下的缓冲行，用上下占位行撑出滚动高度。
   *
   * 【行高按实测，不再假设固定 34px】真实表格的 td 会换行（长路径 word-break: break-all、
   * 说明列多行），行高由内容与列宽决定，既不是常量也会随窗口宽度变化。按常量估算占位行
   * 高度，滚到底后视口会落进占位行里变成白屏，后面的行永远看不到。现在的做法：
   *   · known[i] 记录第 i 行实测高度（getBoundingClientRect 的精确值，退回 offsetHeight）；
   *   · 未渲染过的行用已实测行高的中位数估算（一行都没量过时用 VIRTUAL_EST_H）；
   *   · 每次重绘先按 scrollTop（扣掉表头高度）在累计高度上二分定位起始行，再按真实高度
   *     累计出覆盖视口 + 缓冲的结束行；占位行高度 = 未渲染行的累计高度（实测 + 估算）；
   *   · 渲染后逐行实测并更新模型，若窗口因此变化就再校正（最多 6 轮）；
   *   · 重绘时若窗口与已渲染窗口相同，只更新占位行高度，不重建 DOM（焦点、文字选择不丢）。
   * 估算只作用于尚未渲染过的行，它们一进入窗口就会立即被实测替换。 */
  const FIRST_BATCH = 60;
  const VIRTUAL_MIN = 300;
  const VIRTUAL_EST_H = 34;
  const VIRTUAL_OVERSCAN = 12;
  const MAX_PASSES = 6;
  function nextFrame(fn) {
    if (typeof globalThis !== 'undefined' && typeof globalThis.requestAnimationFrame === 'function') globalThis.requestAnimationFrame(fn);
    else setTimeout(fn, 16);
  }

  out.TABLE_CHUNK = FIRST_BATCH;
  out.TABLE_VIRTUAL_MIN = VIRTUAL_MIN;
  out.TABLE_VIRTUAL_EST_H = VIRTUAL_EST_H;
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
    /* 虚拟模式状态：仅在 > VIRTUAL_MIN 行时存在，drawBody 会整体替换。 */
    let virtual = null;
    let scrollQueued = false;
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
    function rowKeyOf(r) { return typeof rowKey === 'function' ? rowKey(r) : (rowKey ? r[rowKey] : null); }
    function makeRow(r) {
      const k = rowKeyOf(r);
      const tr = h('tr', { dataset: k != null ? { key: k } : null });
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
    /* 占位行：高度是「还没渲染的那些行」的总高度。td 的 padding/border 为 0（见 app.css），
     * 高度用 px 精确撑出滚动条；colspan 让浏览器不为它生成多余列。 */
    function spacerRow(height) {
      if (!(height > 0)) return null;
      return h('tr', { class: 'vt-spacer', 'aria-hidden': 'true' },
        h('td', { colspan: columns.length, style: { height: Math.max(0, Math.round(height)) + 'px' } }));
    }
    function appendNodes(nodes) {
      const frag = document.createDocumentFragment ? document.createDocumentFragment() : null;
      for (const n of nodes) {
        if (!n) continue;
        if (frag && frag.appendChild) frag.appendChild(n); else tbody.appendChild(n);
      }
      if (frag && frag.childNodes && frag.childNodes.length && tbody.appendChild) tbody.appendChild(frag);
    }
    /* 实测「一条数据行（tr）在滚动容器里实际占用的垂直高度」。
     * getBoundingClientRect 的 tr 高度不含 td 的上下 padding/border（Chromium 里 tr 的盒子只有
     * 内容高度，实测 34px 而实际占位 53.5px），所以量它下面各个 td 的盒高取最大值。
     * 假 DOM（没有 getBoundingClientRect）退回 offsetHeight；量不到返回 0，调用方保留估算。 */
    function measureRow(el) {
      if (!el) return 0;
      try {
        if (el.children) {
          let best = 0;
          for (let i = 0; i < el.children.length; i++) {
            const td = el.children[i];
            if (td && typeof td.getBoundingClientRect === 'function') {
              const r = td.getBoundingClientRect();
              if (r && r.height > best) best = r.height;
            }
          }
          if (best > 0) return best;
        }
        if (typeof el.getBoundingClientRect === 'function') {
          const r = el.getBoundingClientRect();
          if (r && r.height > 0) return r.height;
        }
      } catch (e) { /* 落到 offsetHeight */ }
      return typeof el.offsetHeight === 'number' && el.offsetHeight > 0 ? el.offsetHeight : 0;
    }
    /* 表头 sticky 在滚动容器顶部：它自身的高度是常量（不随 scrollTop 变化）。
     * 不能用 thead.bottom - wrap.top 来算——滚动后 thead 的盒子已经滚出视口上方，差值为负。
     * 用 thead 的盒子高度（退化到第一个 th 的高度，再退化到 0）。 */
    function headHeight() {
      try {
        if (thead.getBoundingClientRect) {
          const hr = thead.getBoundingClientRect();
          if (hr && hr.height > 0 && hr.height < 400) return hr.height;
        }
        const th = trh.children && trh.children[0];
        if (th && th.getBoundingClientRect) {
          const r = th.getBoundingClientRect();
          if (r && r.height > 0 && r.height < 400) return r.height;
        }
      } catch (e) { /* ignore */ }
      return 0;
    }
    function prefixOf(v) {
      const n = v.data.length;
      const P = new Float64Array(n + 1);
      for (let i = 0; i < n; i++) P[i + 1] = P[i] + (v.known[i] > 0 ? v.known[i] : v.est);
      return P;
    }
    function updateEstimate(v) {
      /* 已实测行里可能有几类不同高度（单行、双行、三行…）。用平均值而不是中位数：
       * 初始窗口通常只含首屏那几行，中位数会被同一类行带偏，平均值至少反映混合比例。
       * 未实测行一进入窗口就会被实测替换，估算只影响滚动条长度与首帧位置。 */
      let sum = 0, cnt = 0;
      for (let i = 0; i < v.known.length; i++) if (v.known[i] > 0) { sum += v.known[i]; cnt++; }
      if (cnt) v.est = sum / cnt;
    }
    /* 在累计高度 P 上找 scrollTop 对应的起始行：满足 P[i] ≤ top 的最大 i。 */
    function findStart(P, top, n) {
      let lo = 0, hi = n - 1, ans = 0;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (P[mid] <= top) { ans = mid; lo = mid + 1; } else hi = mid - 1;
      }
      return ans;
    }
    function computeWindow(v, P, top, viewH) {
      const n = v.data.length;
      const rawStart = findStart(P, top, n);
      const start = Math.max(0, rawStart - VIRTUAL_OVERSCAN);
      /* 结束行：覆盖视口底边 + 下方缓冲行。P[end] 是第 end-1 行的底边。 */
      const target = top + viewH + v.est * VIRTUAL_OVERSCAN;
      let lo = start + 1, hi = n, end = n;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (P[mid] >= target) { end = mid; hi = mid - 1; } else lo = mid + 1;
      }
      if (end <= start) end = Math.min(n, start + 1);
      return { start, end };
    }
    function setSpacers(v, topH, bottomH) {
      if (v.topSpacer) v.topSpacer.children[0].style.height = Math.max(0, Math.round(topH)) + 'px';
      if (v.bottomSpacer) v.bottomSpacer.children[0].style.height = Math.max(0, Math.round(bottomH)) + 'px';
    }
    function renderWindow(v, start, end) {
      /* 清空 tbody 会让真实浏览器的滚动容器内容高度瞬间塌缩到表头高度，scrollTop 被钳回 0。
       * 因此重建后必须把用户的滚动位置原样还回去（若新内容更短则由浏览器钳到新的最大值）。 */
      const keepTop = Number(wrap.scrollTop) || 0;
      tbody.innerHTML = '';
      const nodes = [];
      const topSpacer = spacerRow(P_of(v, start));
      if (topSpacer) nodes.push(topSpacer);
      const rowsEls = [];
      for (let i = start; i < end; i++) { const tr = makeRow(v.data[i]); rowsEls.push(tr); nodes.push(tr); }
      const bottomSpacer = spacerRow(P_of(v, v.data.length) - P_of(v, end));
      if (bottomSpacer) nodes.push(bottomSpacer);
      appendNodes(nodes);
      if ((Number(wrap.scrollTop) || 0) !== keepTop) wrap.scrollTop = keepTop;
      v.topSpacer = topSpacer;
      v.bottomSpacer = bottomSpacer;
      v.renderedStart = start;
      v.renderedEnd = end;
      v.renderedEls = rowsEls;
    }
    /* 最近一次算好的前缀和：渲染与占位行共用同一份，避免重复计算。 */
    let currentP = null;
    function P_of(v, i) { return currentP ? currentP[i] : 0; }
    /* 虚拟滚动重绘：定位窗口 → 必要时重建 DOM → 实测行高 → 再校正。
     * 返回 true 表示已稳定；false 表示 6 轮后仍在变化，由调用方再排一帧。 */
    function paintVirtual(token) {
      const v = virtual;
      if (!v || token !== bodyToken) return true;
      /* 记录这次滚动是否停在底部：行高被实测修正后总高度会变化，底部锚点要保持贴底，
       * 否则模型一更新，原来的 scrollTop 就落到列表中间了。 */
      const wasAtBottom = atBottom(v);
      for (let pass = 0; pass < MAX_PASSES; pass++) {
        const P = prefixOf(v);
        currentP = P;
        const n = v.data.length;
        const viewH = Math.max(1, Number(wrap.clientHeight) || 420);
        const hh = headHeight();
        const maxTop = Math.max(0, P[n] - viewH);
        const scrollTop = wasAtBottom ? hh + maxTop : Math.max(0, Number(wrap.scrollTop) || 0);
        /* 滚到最底：让最后一行贴住视口底边（滚动条已到极限时 rowsTop 可能略小于 total - viewH）。 */
        const top = Math.max(0, Math.min(maxTop, scrollTop - hh));
        const win = computeWindow(v, P, top, viewH);
        if (sameWindow(v, win)) {
          if (remeasureWindow(v, win)) { updateEstimate(v); continue; }
          setSpacers(v, P[win.start], P[n] - P[win.end]);
          if (wasAtBottom) pinBottom(hh + maxTop);
          return true;
        }
        renderWindow(v, win.start, win.end);
        if (token !== bodyToken || virtual !== v) return true;
        if (remeasureWindow(v, win)) { updateEstimate(v); continue; }
        const P2 = prefixOf(v);
        currentP = P2;
        setSpacers(v, P2[win.start], P2[n] - P2[win.end]);
        if (wasAtBottom) pinBottom(hh + Math.max(0, P2[n] - viewH));
        return true;
      }
      return false;
    }
    function atBottom(v) {
      try {
        const P0 = prefixOf(v);
        return (Number(wrap.scrollTop) || 0) + Math.max(1, Number(wrap.clientHeight) || 420) >= headHeight() + P0[v.data.length] - 2;
      } catch (e) { return false; }
    }
    function sameWindow(v, win) {
      return !!(v.renderedEls && v.renderedStart === win.start && v.renderedEnd === win.end);
    }
    /* 重新测量已渲染窗口；有任何一行高度变化就更新模型并返回 true。 */
    function remeasureWindow(v, win) {
      let changed = false;
      for (let i = win.start; i < win.end; i++) {
        const h0 = measureRow(v.renderedEls[i - win.start]);
        if (h0 > 0 && Math.abs((v.known[i] || 0) - h0) > 0.01) { v.known[i] = h0; changed = true; }
      }
      return changed;
    }
    function pinBottom(target) {
      if (Math.abs((Number(wrap.scrollTop) || 0) - target) > 1) wrap.scrollTop = target;
    }
    function scheduleScrollPaint(token) {
      if (scrollQueued) return;
      scrollQueued = true;
      nextFrame(() => {
        scrollQueued = false;
        if (token !== bodyToken || !virtual) return;
        const stable = paintVirtual(token);
        if (!stable) scheduleScrollPaint(token);
      });
    }
    function drawBody() {
      /* 清空 tbody 会让滚动容器内容高度瞬间塌缩、浏览器把 scrollTop 钳回 0；refresh/排序重画时
       * 先记住原位置，虚拟表格首次渲染后再还原（排序后仍停在原滚动位置，而非跳回顶部）。 */
      const keepTop = Number(wrap.scrollTop) || 0;
      tbody.innerHTML = '';
      const token = ++bodyToken;
      virtual = null;
      scrollQueued = false;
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
      if (data.length > VIRTUAL_MIN) {
        virtual = {
          data, est: VIRTUAL_EST_H, known: new Float64Array(data.length),
          renderedStart: -1, renderedEnd: -1, renderedEls: [], topSpacer: null, bottomSpacer: null,
        };
        const stable = paintVirtual(token);
        if (keepTop > 0) {
          wrap.scrollTop = keepTop;
          const stable2 = paintVirtual(token);
          if (!stable2 || !stable) scheduleScrollPaint(token);
        } else if (!stable) scheduleScrollPaint(token);
        return;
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
    /* 虚拟滚动只在滚动事件里按帧重绘；同一帧多次滚动只排一次，旧 token 让排队的帧自动作废。 */
    wrap.addEventListener('scroll', () => {
      if (!virtual) return;
      scheduleScrollPaint(bodyToken);
    }, { passive: true });
    /* trh 必须挂进 thead：漏了它表格照常出数据，只是没有列标题（静默失效） */
    thead.appendChild(trh);
    drawHead(); drawBody();
    table.appendChild(thead); table.appendChild(tbody);
    wrap.appendChild(table);
    /* 首次渲染时表格往往还没挂进文档（或窗口刚创建、列宽未定），量不到真实行高。
     * 用 ResizeObserver 在挂载/窗口尺寸/列宽变化后重排一次：窗口尺寸变化也会让折行变化。
     * 不支持 ResizeObserver 的环境（假 DOM/老引擎）跳过。 */
    if (typeof globalThis !== 'undefined' && typeof globalThis.ResizeObserver === 'function') {
      try {
        const ro = new globalThis.ResizeObserver(() => {
          if (!virtual) return;
          scheduleScrollPaint(bodyToken);
        });
        ro.observe(wrap);
      } catch (e) { /* ignore */ }
    }
    wrap.refresh = () => { drawBody(); };
    return wrap;
  };
})(typeof globalThis !== 'undefined' ? globalThis : this, {});
