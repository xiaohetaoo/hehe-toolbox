/* 工具页文案的取词函数（挂 window.TT / window.ToolI18n）。
 *
 * ============ 词典为什么拆出去 ============
 * 54 个域、约 3200 条英文原文全部同步放在首屏要解析 220 多 KB。现在：
 *   · 本文件只保留取词逻辑，首屏常驻（很小）；
 *   · 各域词典在 js/tools/i18n/<域>.js，由 ToolLoader 在英文模式打开该域
 *     对应的工具页时按需加载；中文模式 TT 直接早退，永远不加载词典。
 *   · 英文模式查不到已加载的域时回退中文原文，不会出现空白或 undefined。
 *
 * ============ 取词方向是反的，这是刻意的 ============
 * 调用点写中文原文：TT('qr', '保存 PNG')；中文模式直接返回字面量（零行为改动），
 * 英文模式查 DOMAIN_TEXT[domain][中文原文]，漏翻回退中文。
 */
(function (root) {
  'use strict';

  /* 每个域一个扁平表：中文原文 → 英文。
   * 插值用 {n} / {s} 这类占位符，与 js/i18n.js 外壳那套一致。 */
  const TOOL_TEXT = Object.create(null);

  /** 注册一个域的词典（由 js/tools/i18n/<域>.js 调用；重复加载同域时覆盖）。 */
  function define(domain, dict) {
    if (typeof domain !== 'string' || !domain || !dict || typeof dict !== 'object') return false;
    TOOL_TEXT[domain] = dict;
    return true;
  }

  /**
   * 取工具页文案。
   * @param {string} domain TOOL_TEXT 里的域
   * @param {string} zh 中文原文（同时也是查表键）
   * @param {Object} [vars] 插值变量，例如 { p: path }
   * @returns {string}
   */
  function tt(domain, zh, vars) {
    const lang = (root.i18n && root.i18n.lang) || 'zh';
    /* 中文模式早退：返回调用点字面量本身。
     * 这不是优化，是「中文下零行为改动」的保证 —— 即使表里哪条中文写错了，
     * 中文界面也完全不受影响。 */
    if (lang !== 'en') return subst(zh, vars);
    const dict = TOOL_TEXT[domain];
    const en = dict && dict[zh];
    /* 漏翻回退中文：宁可看到一条中文，也不要空白/undefined/键名。 */
    return subst(en == null ? zh : en, vars);
  }

  function subst(s, vars) {
    if (!vars) return s;
    return String(s).replace(/\{(\w+)\}/g, (m, k) => (vars[k] == null ? m : String(vars[k])));
  }

  /** 该域是否有这条英文（测试与覆盖率统计用）。 */
  function has(domain, zh) {
    return !!(TOOL_TEXT[domain] && TOOL_TEXT[domain][zh]);
  }

  const api = { t: tt, has, define, TOOL_TEXT };

  root.ToolI18n = api;
  /* 同时挂一个全局简写：工具文件里写 TT('qr', '保存 PNG') 比
   * window.ToolI18n.t('qr', …) 短得多，而这在工具里会出现几百次。 */
  if (!root.TT) root.TT = tt;
})(typeof window !== 'undefined' ? window : globalThis);
