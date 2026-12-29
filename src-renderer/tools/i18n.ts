interface ToolI18nApi {
  t: (domain: string, zh: string, vars?: Record<string, unknown>) => string;
  has: (domain: string, zh: string) => boolean;
  define: (domain: string, dict: Record<string, string>) => boolean;
  TOOL_TEXT: Record<string, Record<string, string>>;
}
interface ToolI18nRoot {
  i18n?: { lang?: string };
  ToolI18n?: ToolI18nApi;
  TT?: (domain: string, zh: string, vars?: Record<string, unknown>) => string;
}
(function (root: ToolI18nRoot) {
  'use strict';

  /* 每个域一个扁平表：中文原文 → 英文。
   * 插值用 {n} / {s} 这类占位符，与 js/i18n.js 外壳那套一致。 */
  const TOOL_TEXT = Object.create(null) as Record<string, Record<string, string>>;

  /** 注册一个域的词典（由 js/tools/i18n/<域>.js 调用；重复加载同域时覆盖）。 */
  function define(domain: string, dict: Record<string, string>): boolean {
    if (typeof domain !== 'string' || !domain || !dict || typeof dict !== 'object') return false;
    TOOL_TEXT[domain] = dict;
    return true;
  }

  /**
   * 取工具页文案。
   * @param domain TOOL_TEXT 里的域
   * @param zh 中文原文（同时也是查表键）
   * @param vars 插值变量，例如 { p: path }
   */
  function tt(domain: string, zh: string, vars?: Record<string, unknown>): string {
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

  function subst(s: string, vars?: Record<string, unknown>): string {
    if (!vars) return s;
    return String(s).replace(/\{(\w+)\}/g, (m: string, k: string) => (vars[k] == null ? m : String(vars[k])));
  }

  /** 该域是否有这条英文（测试与覆盖率统计用）。 */
  function has(domain: string, zh: string): boolean {
    return !!(TOOL_TEXT[domain] && TOOL_TEXT[domain][zh]);
  }

  const api: ToolI18nApi = { t: tt, has, define, TOOL_TEXT };

  root.ToolI18n = api;
  /* 同时挂一个全局简写：工具文件里写 TT('qr', '保存 PNG') 比
   * window.ToolI18n.t('qr', …) 短得多，而这在工具里会出现几百次。 */
  if (!root.TT) root.TT = tt;
})((typeof window !== 'undefined' ? window : globalThis) as unknown as ToolI18nRoot);
