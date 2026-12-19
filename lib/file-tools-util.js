'use strict';
/* 文件工具页的批量收尾助手（从 js/tools/file-tools.js 拆出，UMD）。 */
(function (root, api) {
  /** @type {any} */
  const out = api;
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  const g = /** @type {any} */ (root);
  if (g) g.FileToolsUtil = api;
  out.canWriteOnPage = (pg, v) => v && pg.isConnected !== false;
  out.snapMatches = (s, d, f, t, r) => !!(s && s.dir === d && s.from === f && s.to === t && s.rec === r);
  out.finishBatchOnPage = async function (page, ok, failures, report, toast, T) {
    if (page.isConnected === false) return false;
    if (failures.length) await report();
    else toast(T('完成：成功 {v0} 个', { v0: ok }), 'success');
    return true;
  };
})(typeof globalThis !== 'undefined' ? globalThis : this, {});