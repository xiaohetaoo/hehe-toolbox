'use strict';
/* 启动阶段耗时报告：纯计算，不碰 Electron。
 *
 * 主进程的 bootMark 产出 [{name, ms}]（相对进程启动），渲染层再补
 * dom-ready / shell-built / first-render（相对页面导航）。这里只负责：
 *   · 过滤非法/倒序的项；
 *   · 算相邻阶段的时间差（用户真正想知道"哪一步慢"，不是累计值）；
 *   · 给出占最大耗时的阶段，供界面高亮。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.StartupReport = api;
})(/** @type {any} */ (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  function normalize(marks) {
    if (!Array.isArray(marks)) return [];
    const out = [];
    for (const m of marks) {
      if (!m || typeof m.name !== 'string' || !m.name) continue;
      const ms = Number(m.ms);
      if (!Number.isFinite(ms) || ms < 0) continue;
      out.push({ name: m.name, ms: Math.round(ms) });
    }
    return out;
  }

  /** 相邻阶段耗时；第一段的 delta 就是它自己的 ms。 */
  function withDeltas(marks) {
    const list = normalize(marks);
    let prev = 0;
    return list.map((m) => {
      const delta = Math.max(0, m.ms - prev);
      prev = Math.max(prev, m.ms);
      return { name: m.name, ms: m.ms, delta };
    });
  }

  /** 找出 delta 最大的阶段；没有数据时返回 null。 */
  function slowest(marks) {
    const rows = withDeltas(marks);
    if (!rows.length) return null;
    let best = rows[0];
    for (const r of rows) if (r.delta > best.delta) best = r;
    return best;
  }

  function formatMs(ms) {
    const n = Number(ms);
    if (!Number.isFinite(n) || n < 0) return '—';
    if (n < 1000) return Math.round(n) + ' ms';
    return (n / 1000).toFixed(n < 10000 ? 2 : 1) + ' s';
  }

  /** 全部阶段里最长的累计耗时（进度条分母）。不能用「最后一行」：
   * 页面阶段里 loadEventEnd 在页面还没 load 完时是 0，排在最后会让分母变 0。 */
  function totalMs(marks) {
    let max = 0;
    for (const r of withDeltas(marks)) if (r.ms > max) max = r.ms;
    return max;
  }

  /** 把渲染层 performance 计时转成同一套 mark 形态。 */
  function fromNavigation(perf) {
    if (!perf || typeof perf.getEntriesByType !== 'function') return [];
    let nav = null;
    try { nav = perf.getEntriesByType('navigation')[0]; } catch (e) { nav = null; }
    if (!nav) return [];
    const out = [];
    /* 0 表示「这个节点还没发生」（例如报告在 page-load 之前打开时
     * loadEventEnd 为 0），不是「耗时 0 ms」的阶段，收进来会多出一条假数据。 */
    const push = (name, v) => { if (Number.isFinite(v) && v > 0) out.push({ name, ms: Math.round(v) }); };
    push('dom-interactive', nav.domInteractive);
    push('dom-content-loaded', nav.domContentLoadedEventEnd);
    push('page-load', nav.loadEventEnd);
    return out;
  }

  return { normalize, withDeltas, slowest, formatMs, fromNavigation, totalMs };
});
