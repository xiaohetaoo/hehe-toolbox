'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["PrefsSpec"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.SPECS = void 0;
  exports.normalize = normalize;
  exports.defaults = defaults;
  exports.SPECS = {
      clipHistoryLimit: { def: 200, min: 50, max: 1000, step: 10, unit: '条' },
      clipTextLimitKB: { def: 256, min: 16, max: 4096, step: 16, unit: 'KB' },
      recentLimit: { def: 12, min: 0, max: 30, step: 1, unit: '个' },
      imgCompressQuality: { def: 80, min: 10, max: 100, step: 5, unit: '' },
      recFps: { def: 30, min: 10, max: 60, step: 5, unit: 'fps' },
      updateTtlHours: { def: 6, min: 0, max: 72, step: 1, unit: '小时' },
      updateCheckOnStart: { def: false, type: 'bool' },
      autoUpdate: { def: false, type: 'bool' },
      crashLogKeep: { def: 5, min: 1, max: 20, step: 1, unit: '份' },
      dragMaxDepth: { def: 8, min: 2, max: 20, step: 1, unit: '层' },
      dragMaxFiles: { def: 3000, min: 200, max: 20000, step: 100, unit: '个' },
      rulerMinLen: { def: 160, min: 20, max: 800, step: 10, unit: 'px' },
      liteMode: { def: false, type: 'bool' },
      jobDoneNotify: { def: true, type: 'bool' },
  };
  function normalize(key, raw) {
      const spec = exports.SPECS[key];
      if (!spec)
          return undefined;
      if (spec.type === 'bool')
          return raw === true;
      let n = Number(raw);
      if (!Number.isFinite(n))
          n = spec.def;
      n = Math.round(n);
      if (n < spec.min)
          n = spec.min;
      if (n > spec.max)
          n = spec.max;
      const steps = Math.round((n - spec.min) / spec.step);
      n = spec.min + steps * spec.step;
      if (n < spec.min)
          n = spec.min;
      if (n > spec.max)
          n = spec.max;
      return n;
  }
  function defaults() {
      const out = {};
      for (const k of Object.keys(exports.SPECS))
          out[k] = exports.SPECS[k].def;
      return out;
  }
  const host = (typeof window !== 'undefined' ? window : globalThis);
  if (host) {
      const prefs = host.Prefs || (host.Prefs = {});
      if (!prefs.get) {
          prefs.get = function (key) {
              const spec = exports.SPECS[key];
              return spec ? spec.def : undefined;
          };
      }
  }

  return exports;
});
