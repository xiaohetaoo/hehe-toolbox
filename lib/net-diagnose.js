'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["NetDiagnose"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.summarize = summarize;
  function has(arr) {
      return Array.isArray(arr) && arr.some((v) => String(v || '').trim() !== '');
  }
  function adapterFlags(a) {
      return { name: String(a.name || ''), ipv4: has(a.ipv4), gateway: has(a.gateway), dns: has(a.dns) };
  }
  function collectIssues(adapters, active, probes) {
      const issues = [];
      if (!adapters.length)
          issues.push('NO_ADAPTER');
      else if (!active.length)
          issues.push('NO_IPV4');
      if (active.length && active.every((a) => !a.gateway))
          issues.push('NO_GATEWAY');
      if (active.length && active.every((a) => !a.dns))
          issues.push('NO_DNS');
      let internet = null;
      if (Array.isArray(probes) && probes.length) {
          internet = probes.some((p) => p && p.open === true);
          if (!internet)
              issues.push('NO_INTERNET');
      }
      return { issues, internet };
  }
  function levelOf(issues) {
      if (!issues.length)
          return 'ok';
      const bad = issues.includes('NO_ADAPTER') || issues.includes('NO_IPV4') || issues.includes('NO_INTERNET');
      return bad ? 'bad' : 'warn';
  }
  function summarize(ifaces, probes) {
      const base = (ifaces || {});
      const adapters = Array.isArray(base.adapters) ? base.adapters : [];
      const active = adapters.filter((a) => a && (has(a.ipv4) || has(a.gateway) || has(a.dns))).map(adapterFlags);
      const result = collectIssues(adapters, active, probes);
      return {
          hasAdapter: adapters.length > 0, activeCount: active.length,
          internet: result.internet, issues: result.issues, level: levelOf(result.issues),
      };
  }

  return exports;
});
