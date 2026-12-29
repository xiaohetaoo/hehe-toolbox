'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["SysFormat"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.fmtBoot = fmtBoot;
  /* 系统信息页启动时间格式化（TypeScript 源）。 */
  function fmtBoot(v, fmtDate) {
      if (v == null || v === '')
          return '-';
      let ms;
      if (typeof v === 'number')
          ms = v;
      else {
          const s = String(v).trim();
          const m = s.match(/^\/Date\(([-+]?\d+)\)\/$/);
          ms = m ? Number(m[1]) : new Date(s).getTime();
      }
      if (!Number.isFinite(ms))
          return '-';
      return fmtDate(ms);
  }

  return exports;
});
