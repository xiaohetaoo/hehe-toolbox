'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["EnvHealth"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.normPath = normPath;
  exports.analyzePath = analyzePath;
  exports.summarize = summarize;
  /* 环境体检汇总（TypeScript 源）。 */
  function normPath(p) {
      return String(p == null ? '' : p).trim().replace(/^"|"$/g, '').replace(/[\\/]+$/, '').toLowerCase();
  }
  function analyzePath(entries) {
      const list = Array.isArray(entries) ? entries : [];
      const seen = new Map();
      const duplicates = [];
      const missing = [];
      let valid = 0;
      for (const e of list) {
          const p = e && typeof e.path === 'string' ? e.path.trim() : '';
          if (!p)
              continue;
          const key = normPath(p);
          if (!key)
              continue;
          if (seen.has(key)) {
              duplicates.push(p);
              continue;
          }
          seen.set(key, true);
          if (e.exists === false)
              missing.push(p);
          else
              valid++;
      }
      return { total: seen.size, valid, duplicates: Array.from(new Set(duplicates)), missing: Array.from(new Set(missing)), ok: duplicates.length === 0 && missing.length === 0 };
  }
  function summarize(input) {
      const source = input || {};
      const deps = Array.isArray(source.deps) ? source.deps : [];
      const path = analyzePath(source.pathEntries);
      const required = deps.filter((d) => d && d.required);
      const ready = required.filter((d) => d && d.ok).length;
      const missing = required.filter((d) => d && !d.ok);
      const optionalMissing = deps.filter((d) => d && !d.required && !d.ok);
      return { deps: { total: deps.length, required: required.length, ready, missing }, optionalMissing, path, ok: missing.length === 0 && path.ok };
  }

  return exports;
});
