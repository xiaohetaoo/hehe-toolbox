'use strict';
/* 系统信息页的启动时间格式化（从 js/tools/sys-tools.js 拆出，UMD）。 */
(function (root, api) {
  /** @type {any} */
  const out = api;
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  const g = /** @type {any} */ (root);
  if (g) g.SysFormat = api;
  function fmtBoot(v, fmtDate) {
    if (v == null || v === '') return '-';
    let ms;
    if (typeof v === 'number') ms = v;
    else {
      const s = String(v).trim();
      const m = s.match(/^\/Date\(([-+]?\d+)\)\/$/);
      ms = m ? Number(m[1]) : new Date(s).getTime();
    }
    if (!Number.isFinite(ms)) return '-';
    return fmtDate(ms);
  }
  out.fmtBoot = fmtBoot;
})(typeof globalThis !== 'undefined' ? globalThis : this, {});