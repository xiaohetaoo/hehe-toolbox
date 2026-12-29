'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["RunToken"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.isCurrentRun = isCurrentRun;
  exports.planStaleCleanup = planStaleCleanup;
  function isCurrentRun(capturedAt, current) {
      const a = Number(capturedAt);
      const b = Number(current);
      if (!Number.isFinite(a) || !Number.isFinite(b))
          return false;
      return a === b;
  }
  function planStaleCleanup(p) {
      const x = p || {};
      const stale = !isCurrentRun(x.capturedAt, x.current);
      if (!stale) {
          return { stale: false, killJobId: null, touchUi: true, toast: true };
      }
      return {
          stale: true,
          killJobId: x.jobId == null ? null : x.jobId,
          touchUi: false,
          toast: false,
      };
  }

  return exports;
});
