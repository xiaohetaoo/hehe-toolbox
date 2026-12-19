'use strict';
/* 网络体检：根据网卡配置与外网 TCP 探针给出问题码，不直接改系统。
 * 纯函数，UI 负责把问题码翻成中文/英文建议。
 */
(function (root, factory) {
  const API = factory();
  if (typeof module === 'object' && module.exports) module.exports = API;
  else {
    /** @type {any} */
    const g = root;
    g.NetDiagnose = API;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function has(arr) {
    return Array.isArray(arr) && arr.some((v) => String(v || '').trim() !== '');
  }

  function summarize(ifaces, probes) {
    const adapters = Array.isArray(ifaces && ifaces.adapters) ? ifaces.adapters : [];
    const active = adapters.filter((a) => a && (has(a.ipv4) || has(a.gateway) || has(a.dns))).map((a) => ({
      name: String(a.name || ''),
      ipv4: has(a.ipv4),
      gateway: has(a.gateway),
      dns: has(a.dns),
    }));
    const issues = [];
    if (!adapters.length) issues.push('NO_ADAPTER');
    else if (!active.length) issues.push('NO_IPV4');
    if (active.length && active.every((a) => !a.gateway)) issues.push('NO_GATEWAY');
    if (active.length && active.every((a) => !a.dns)) issues.push('NO_DNS');
    let internet = null;
    if (Array.isArray(probes) && probes.length) {
      internet = probes.some((p) => p && p.open === true);
      if (!internet) issues.push('NO_INTERNET');
    }
    return {
      hasAdapter: adapters.length > 0,
      activeCount: active.length,
      internet,
      issues,
      level: !issues.length ? 'ok' : (issues.includes('NO_ADAPTER') || issues.includes('NO_IPV4') || issues.includes('NO_INTERNET') ? 'bad' : 'warn'),
    };
  }

  return { summarize };
});