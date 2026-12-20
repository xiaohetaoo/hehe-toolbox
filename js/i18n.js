/* global I18N_DICT */
/* 轻量 i18n：界面外壳与工具页正文都支持中英切换。
 *
 * 【覆盖范围】
 * 外壳文案走本文件的 DICT；工具页文案由 js/tools/i18n.js 的 TOOL_TEXT 提供，
 * 缺少英文条目时回退中文原文，不让用户看到空白或键名。
 *
 * 【取词方式】t('nav.home') 以点号键名取词，缺失时回退中文再回退键名本身，
 * 保证任何一条漏翻都不会显示成空白或 undefined。
 */
(function () {
  /* 词典数据在 js/i18n-dict.js（需在本文件之前加载），这里只保留取词运行时。 */
  const DICT = (typeof I18N_DICT !== 'undefined' ? I18N_DICT : null)
    || (typeof window !== 'undefined' && window.I18N_DICT)
    || { zh: {}, en: {} };
  const SUPPORTED = ['zh', 'en'];
  let current = 'zh';

  function detect() {
    try {
      const nav = (navigator.language || 'zh-CN').toLowerCase();
      return nav.startsWith('en') ? 'en' : 'zh';
    } catch (e) { return 'zh'; }
  }

  function normalize(l) { return SUPPORTED.includes(l) ? l : null; }

  function t(key, vars) {
    const d = DICT[current] || DICT.zh;
    let s = d[key];
    // 缺词回退链：当前语言 → 中文 → 键名。任何一条没翻都不至于显示空白。
    if (s == null) s = DICT.zh[key];
    if (s == null) s = key;
    if (vars) {
      s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] == null ? m : String(vars[k])));
    }
    return s;
  }

  function setLang(lang) {
    const n = normalize(lang) || 'zh';
    current = n;
    document.documentElement.lang = n === 'en' ? 'en' : 'zh-CN';
    document.documentElement.dataset.lang = n;
    return n;
  }

  window.i18n = {
    t, setLang, detect, normalize,
    get lang() { return current; },
    get supported() { return SUPPORTED.slice(); },
    DICT
  };
  // 让工具页也能拿到 t（虽然它们不用，但避免某些公共组建漏报 undefined）
  window.t = t;
})();
