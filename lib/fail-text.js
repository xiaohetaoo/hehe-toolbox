'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["FailText"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.buildFailText = buildFailText;
  function buildFailText(ok, failures, limit = 15) {
      const list = Array.isArray(failures) ? failures : [];
      const shown = Math.max(0, Number(limit) || 0) || 15;
      const head = `成功 ${ok} 个，失败 ${list.length} 个：\n\n`;
      const body = list.slice(0, shown)
          .map((f) => `${f.from}\n  → ${f.to}\n  原因：${f.err}`).join('\n\n');
      const more = list.length > shown ? `\n\n…还有 ${list.length - shown} 个未列出` : '';
      return head + body + more;
  }

  return exports;
});
