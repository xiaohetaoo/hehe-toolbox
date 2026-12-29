'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["TimeStamp"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.localStamp = localStamp;
  exports.localStampMs = localStampMs;
  exports.localStampDash = localStampDash;
  exports.localStampDashMs = localStampDashMs;
  exports.localStampCompact = localStampCompact;
  function validDate(d) {
      return (d instanceof Date && !isNaN(d.getTime())) ? d : new Date();
  }
  function localStamp(d) {
      const t = validDate(d);
      const p = (n) => String(n).padStart(2, '0');
      return t.getFullYear() + '-' + p(t.getMonth() + 1) + '-' + p(t.getDate())
          + '_' + p(t.getHours()) + p(t.getMinutes()) + p(t.getSeconds());
  }
  function localStampMs(d) {
      const t = validDate(d);
      const p = (n, w) => String(n).padStart(w || 2, '0');
      return t.getFullYear() + '-' + p(t.getMonth() + 1) + '-' + p(t.getDate())
          + '_' + p(t.getHours()) + p(t.getMinutes()) + p(t.getSeconds())
          + '_' + p(t.getMilliseconds(), 3);
  }
  function localStampDash(d) {
      return localStamp(d).replace('_', '-');
  }
  function localStampDashMs(d) {
      return localStampMs(d).replace('_', '-').replace('_', '-');
  }
  function localStampCompact(d) {
      return localStamp(d).replace(/[-_]/g, '');
  }

  return exports;
});
