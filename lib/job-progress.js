'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["JobProgress"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.percentOf = percentOf;
  exports.idOf = idOf;
  function finiteNumber(value) {
      return typeof value === 'number' && Number.isFinite(value) ? value : null;
  }
  function percentOf(event) {
      if (!event || typeof event !== 'object')
          return null;
      const e = event;
      const clamp = (n) => Math.max(0, Math.min(100, Math.round(n)));
      const percent = finiteNumber(e.percent);
      if (percent !== null)
          return clamp(percent);
      const pct = finiteNumber(e.pct);
      if (pct !== null)
          return clamp(pct);
      const progress = finiteNumber(e.progress);
      if (progress !== null)
          return clamp(progress);
      const done = finiteNumber(e.done);
      const total = finiteNumber(e.total);
      if (done !== null && total !== null && total > 0) {
          return clamp((done / total) * 100);
      }
      const files = finiteNumber(e.files);
      const totalFiles = finiteNumber(e.totalFiles);
      if (files !== null && totalFiles !== null && totalFiles > 0) {
          return clamp((files / totalFiles) * 100);
      }
      return null;
  }
  function idOf(event) {
      if (!event || typeof event !== 'object')
          return null;
      const id = event.id;
      return (typeof id === 'string' && id) ? id : null;
  }

  return exports;
});
