'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["PathText"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.dirname = dirname;
  exports.basename = basename;
  /* Windows/POSIX 路径的 dirname / basename（TypeScript 源）。 */
  function isSep(ch) { return ch === '\\' || ch === '/'; }
  function stripTrailing(s) { return s.replace(/[\\/]+$/, ''); }
  const DRIVE_ROOT = /^(?:\\\\\?\\)?[A-Za-z]:$/;
  function isDriveRoot(s) { return DRIVE_ROOT.test(s); }
  function withRootSep(s) { return isDriveRoot(s) ? s + '\\' : s; }
  const UNC_ROOT = /^(?:[\\/]{2}[^\\/]+[\\/][^\\/]+|\\\\\?\\UNC\\[^\\/]+[\\/][^\\/]+)$/i;
  function isUncRoot(s) { return UNC_ROOT.test(s); }
  function dirname(p) {
      const s = String(p == null ? '' : p);
      if (!s)
          return '';
      if (isDriveRoot(s))
          return s + '\\';
      const trimmed = stripTrailing(s);
      if (!trimmed)
          return s;
      if (isDriveRoot(trimmed))
          return trimmed + '\\';
      if (isUncRoot(trimmed)) {
          const sep = s.slice(-1);
          return (sep === '\\' || sep === '/') ? trimmed + sep : trimmed;
      }
      let i = -1;
      for (let k = trimmed.length - 1; k >= 0; k--) {
          if (isSep(trimmed[k])) {
              i = k;
              break;
          }
      }
      if (i < 0)
          return '';
      const out = trimmed.slice(0, i);
      if (!out)
          return trimmed[0];
      return withRootSep(out);
  }
  function basename(p) {
      const s = String(p == null ? '' : p);
      if (!s)
          return '';
      if (isDriveRoot(s))
          return s;
      const trimmed = stripTrailing(s);
      if (!trimmed)
          return '';
      if (isDriveRoot(trimmed))
          return trimmed;
      let i = -1;
      for (let k = trimmed.length - 1; k >= 0; k--) {
          if (isSep(trimmed[k])) {
              i = k;
              break;
          }
      }
      return i < 0 ? trimmed : trimmed.slice(i + 1);
  }

  return exports;
});
