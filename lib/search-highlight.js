'use strict';
/* 搜索结果命中词高亮（UMD）：从 js/app.js 拆出的纯字符串工具。 */
(function (root, api) {
  /** @type {any} */
  const out = api;
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  const g = /** @type {any} */ (root);
  if (g) g.SearchHighlight = api;
  function escapeRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function highlightHit(text, q, escapeHtml) {
    const esc = escapeHtml || ((x) => String(x).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
    const safe = esc(text == null ? '' : text);
    const tokens = String(q || '').trim().split(/\s+/).filter(Boolean)
      .map((t) => escapeRe(esc(t)));
    if (!tokens.length) return safe;
    tokens.sort((a, b) => b.length - a.length);
    return safe.replace(new RegExp('(' + tokens.join('|') + ')', 'gi'), '<mark class="sr-hit">$1</mark>');
  }
  out.escapeRe = escapeRe;
  out.highlightHit = highlightHit;
})(typeof globalThis !== 'undefined' ? globalThis : this, {});