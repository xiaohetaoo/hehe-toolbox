'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["UiFormat"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.fmtBytes = fmtBytes;
  exports.fmtNum = fmtNum;
  exports.pad2 = pad2;
  exports.fmtTime = fmtTime;
  exports.fmtDate = fmtDate;
  exports.debounce = debounce;
  exports.escapeHtml = escapeHtml;
  exports.decorateToast = decorateToast;
  const host = (typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : {}));
  function TT(key, fallback) {
      try {
          if (host.i18n && host.i18n.t) {
              const v = host.i18n.t(key);
              return (v && v !== key) ? v : fallback;
          }
      }
      catch (e) { /* 回退原文案 */ }
      return fallback;
  }
  function fmtBytes(n, digits = 1) {
      if (n == null)
          return '-';
      const num = Number(n);
      if (!isFinite(num) || num < 0)
          return '-';
      if (num < 1024)
          return num + ' B';
      const units = ['KB', 'MB', 'GB', 'TB'];
      let i = -1;
      let v = num;
      do {
          v /= 1024;
          i++;
      } while (v >= 1024 && i < units.length - 1);
      return v.toFixed(v >= 100 ? 0 : digits) + ' ' + units[i];
  }
  function fmtNum(n) { return (Number(n) || 0).toLocaleString('zh-CN'); }
  function pad2(n) { return String(n).padStart(2, '0'); }
  function fmtTime(ms) {
      if (ms == null)
          return '-';
      const val = Number(ms);
      if (!isFinite(val))
          return '-';
      const v = val < 0 ? 0 : val;
      const s = Math.floor(v / 1000);
      const U_SEC = TT('unit.sec', '秒');
      const U_MIN = TT('unit.min', '分');
      const U_HOUR = TT('unit.hour', '时');
      if (s < 60)
          return s + ' ' + U_SEC;
      const m = Math.floor(s / 60);
      if (m < 60)
          return m + ' ' + U_MIN + ' ' + (s % 60) + ' ' + U_SEC;
      return Math.floor(m / 60) + ' ' + U_HOUR + ' ' + (m % 60) + ' ' + U_MIN;
  }
  function fmtDate(ts, withTime = true) {
      if (ts == null || ts === '')
          return '-';
      const d = new Date(ts);
      if (Number.isNaN(d.getTime()))
          return '-';
      const base = d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
      return withTime ? base + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()) : base;
  }
  function debounce(fn, ms) {
      let t;
      return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  }
  function escapeHtml(s) {
      const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
      return String(s).replace(/[&<>"']/g, (c) => map[c]);
  }
  function decorateToast(el, type, text, ms, copy) {
      el.setAttribute('role', type === 'error' ? 'alert' : 'status');
      if (type !== 'error')
          return ms;
      el.style.cursor = 'pointer';
      const tip = TT('common.clickCopyError', '点击复制错误信息');
      el.title = tip;
      el.addEventListener('click', () => { try {
          copy(text);
      }
      catch (e) { /* 忽略复制失败 */ } el.remove(); });
      return ms < 6000 ? 6000 : ms;
  }

  return exports;
});
