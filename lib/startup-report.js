'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["StartupReport"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.normalize = normalize;
  exports.withDeltas = withDeltas;
  exports.slowest = slowest;
  exports.formatMs = formatMs;
  exports.totalMs = totalMs;
  exports.fromNavigation = fromNavigation;
  function normalize(marks) {
      if (!Array.isArray(marks))
          return [];
      const out = [];
      for (const raw of marks) {
          const m = raw;
          if (!m || typeof m.name !== 'string' || !m.name)
              continue;
          const ms = Number(m.ms);
          if (!Number.isFinite(ms) || ms < 0)
              continue;
          out.push({ name: m.name, ms: Math.round(ms) });
      }
      return out;
  }
  function withDeltas(marks) {
      const list = normalize(marks);
      let prev = 0;
      return list.map((m) => {
          const delta = Math.max(0, m.ms - prev);
          prev = Math.max(prev, m.ms);
          return { name: m.name, ms: m.ms, delta };
      });
  }
  function slowest(marks) {
      const rows = withDeltas(marks);
      if (!rows.length)
          return null;
      let best = rows[0];
      for (const r of rows)
          if (r.delta > best.delta)
              best = r;
      return best;
  }
  function formatMs(ms) {
      const n = Number(ms);
      if (!Number.isFinite(n) || n < 0)
          return '—';
      if (n < 1000)
          return Math.round(n) + ' ms';
      return (n / 1000).toFixed(n < 10000 ? 2 : 1) + ' s';
  }
  function totalMs(marks) {
      let max = 0;
      for (const r of withDeltas(marks))
          if (r.ms > max)
              max = r.ms;
      return max;
  }
  function fromNavigation(perf) {
      const p = perf;
      if (!p || typeof p.getEntriesByType !== 'function')
          return [];
      let nav = null;
      try {
          nav = p.getEntriesByType('navigation')[0] || null;
      }
      catch (e) {
          nav = null;
      }
      if (!nav)
          return [];
      const out = [];
      const push = (name, v) => { const n = Number(v); if (Number.isFinite(n) && n > 0)
          out.push({ name, ms: Math.round(n) }); };
      push('dom-interactive', nav.domInteractive);
      push('dom-content-loaded', nav.domContentLoadedEventEnd);
      push('page-load', nav.loadEventEnd);
      return out;
  }

  return exports;
});
