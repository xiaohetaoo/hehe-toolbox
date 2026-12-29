'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["OnboardingState"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.GUIDE_VERSION = void 0;
  exports.normalize = normalize;
  exports.shouldShow = shouldShow;
  exports.markDone = markDone;
  /* 首次使用引导的状态判定（纯逻辑，无 DOM；TypeScript 源）。 */
  exports.GUIDE_VERSION = 1;
  function normalize(raw) {
      const rec = (raw && typeof raw === 'object') ? raw : null;
      if (!rec)
          return { v: 0, done: false, skipped: false, at: '' };
      const v = Math.round(Number(rec.v));
      return {
          v: v > 0 && v < 1000 ? v : 0,
          done: rec.done === true,
          skipped: rec.skipped === true,
          at: typeof rec.at === 'string' ? rec.at.slice(0, 32) : '',
      };
  }
  function shouldShow(raw, opts) {
      const o = opts || {};
      if (o.standalone)
          return false;
      const rec = normalize(raw);
      if (!rec.done)
          return true;
      return rec.v < exports.GUIDE_VERSION;
  }
  function markDone(raw, opts) {
      const o = opts || {};
      const t = o.now instanceof Date ? o.now : new Date();
      const p = (n) => (n < 10 ? '0' : '') + n;
      return {
          v: exports.GUIDE_VERSION,
          done: true,
          skipped: o.skipped === true,
          at: t.getFullYear() + '-' + p(t.getMonth() + 1) + '-' + p(t.getDate())
              + ' ' + p(t.getHours()) + ':' + p(t.getMinutes()),
      };
  }

  return exports;
});
