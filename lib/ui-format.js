'use strict';
/* 界面格式化小工具（UMD）：字节/数字/时间/日期展示、防抖与 HTML 转义。
 * 从 js/ui.js 拆出，让 1550+ 行的组件库减负，同时保持浏览器全局与 Node 测试双用。 */
(function (root, api) {
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  /** @type {any} */
  const g = root;
  if (g) g.UiFormat = api;

  const host = (typeof window !== 'undefined') ? window : (typeof globalThis !== 'undefined' ? globalThis : {});
  const TT = (key, fallback) => {
    try {
      if (host.i18n && host.i18n.t) {
        const v = host.i18n.t(key);
        return (v && v !== key) ? v : fallback;
      }
    } catch (e) {}
    return fallback;
  };

  function fmtBytes(n, digits = 1) {
    if (n == null || !isFinite(n) || n < 0) return '-';
    if (n < 1024) return n + ' B';
    const units = ['KB', 'MB', 'GB', 'TB'];
    let i = -1; let v = n;
    do { v /= 1024; i++; } while (v >= 1024 && i < units.length - 1);
    return v.toFixed(v >= 100 ? 0 : digits) + ' ' + units[i];
  }
  function fmtNum(n) { return (n || 0).toLocaleString('zh-CN'); }
  function pad2(n) { return String(n).padStart(2, '0'); }
  function fmtTime(ms) {
    /* 【无效毫秒必须给占位符，别拼出 "NaN 时 NaN 分"】 */
    if (ms == null || !isFinite(ms)) return '-';
    if (ms < 0) ms = 0;
    const s = Math.floor(ms / 1000);
    const U_SEC = TT('unit.sec', '秒');
    const U_MIN = TT('unit.min', '分');
    const U_HOUR = TT('unit.hour', '时');
    if (s < 60) return s + ' ' + U_SEC;
    const m = Math.floor(s / 60);
    if (m < 60) return m + ' ' + U_MIN + ' ' + (s % 60) + ' ' + U_SEC;
    return Math.floor(m / 60) + ' ' + U_HOUR + ' ' + (m % 60) + ' ' + U_MIN;
  }
  function fmtDate(ts, withTime = true) {
    /* 【无效时间戳必须给占位符，不能拼出 "NaN-NaN-NaN"】 */
    if (ts == null || ts === '') return '-';
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return '-';
    const base = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    return withTime ? `${base} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}` : base;
  }
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const escapeHtml = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function decorateToast(el, type, text, ms, copy) {
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
    if (type !== 'error') return ms;
    el.style.cursor = 'pointer';
    const tip = typeof TT === 'function' ? TT('common.clickCopyError', '点击复制错误信息') : '点击复制错误信息';
    el.title = tip;
    el.addEventListener('click', () => { try { copy(text); } catch (e) {} el.remove(); });
    return ms < 6000 ? 6000 : ms;
  }

  Object.assign(api, { fmtBytes, fmtNum, pad2, fmtTime, fmtDate, debounce, escapeHtml, decorateToast });
})(typeof globalThis !== 'undefined' ? globalThis : this, {});