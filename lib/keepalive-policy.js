'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["KeepAlivePolicy"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.clampLimit = clampLimit;
  exports.oldestKey = oldestKey;
  exports.shouldKeepAlive = shouldKeepAlive;
  function clampLimit(value, opts) {
      const o = opts || {};
      const min = typeof o.min === 'number' && Number.isFinite(o.min) ? o.min : 1;
      const max = typeof o.max === 'number' && Number.isFinite(o.max) ? o.max : 10;
      const fallback = typeof o.fallback === 'number' && Number.isFinite(o.fallback) ? o.fallback : 6;
      let n = (value === null || value === undefined || value === '') ? NaN : Number(value);
      if (!Number.isFinite(n))
          n = fallback;
      n = Math.round(n);
      if (n < min)
          n = min;
      if (n > max)
          n = max;
      return n;
  }
  function oldestKey(records) {
      let oldest = null;
      let oldestStamp = Infinity;
      const entries = records instanceof Map
          ? records.entries()
          : Object.entries(records || {});
      for (const [key, rec] of entries) {
          const stamp = rec && typeof rec.stamp === 'number' && Number.isFinite(rec.stamp) ? rec.stamp : 0;
          if (oldest === null || stamp < oldestStamp) {
              oldest = key;
              oldestStamp = stamp;
          }
      }
      return oldest;
  }
  function shouldKeepAlive(view) {
      return !!(view && view.type === 'tool' && view.toolId);
  }

  return exports;
});
