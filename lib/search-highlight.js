'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["SearchHighlight"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.escapeRe = escapeRe;
  exports.highlightHit = highlightHit;
  /* 搜索结果命中词高亮（TypeScript 源）。 */
  function escapeRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function highlightHit(text, q, escapeHtml) {
      const esc = escapeHtml || ((x) => String(x).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c)));
      const safe = esc(text == null ? '' : text);
      const tokens = String(q || '').trim().split(/\s+/).filter(Boolean).map((t) => escapeRe(esc(t)));
      if (!tokens.length)
          return safe;
      tokens.sort((a, b) => b.length - a.length);
      return safe.replace(new RegExp('(' + tokens.join('|') + ')', 'gi'), '<mark class="sr-hit">$1</mark>');
  }

  return exports;
});
