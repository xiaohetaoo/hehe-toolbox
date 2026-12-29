'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["EnvPath"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.splitPath = splitPath;
  exports.dedupe = dedupe;
  exports.normalizeForCompare = normalizeForCompare;
  exports.hasEntry = hasEntry;
  exports.prependEntries = prependEntries;
  exports.removeEntries = removeEntries;
  exports.pathTooLong = pathTooLong;
  function splitPath(value) {
      return String(value == null ? '' : value)
          .split(';')
          .map((s) => s.trim())
          .filter(Boolean);
  }
  function dedupe(entries) {
      const seen = new Set();
      const out = [];
      for (const e of entries) {
          const k = String(e).toLowerCase();
          if (seen.has(k))
              continue;
          seen.add(k);
          out.push(String(e));
      }
      return out;
  }
  function normalizeForCompare(p) {
      const s = String(p == null ? '' : p).trim();
      const slashed = s.replace(/\//g, '\\');
      const driveWithSep = /^(?:\\\\\?\\)?[A-Za-z]:\\+$/.exec(slashed);
      if (driveWithSep)
          return slashed.replace(/\\+$/, '').toLowerCase() + '\\';
      if (/^(?:\\\\\?\\)?[A-Za-z]:$/.test(slashed))
          return slashed.toLowerCase();
      return slashed.replace(/\\+$/, '').toLowerCase();
  }
  function stripTrailingSep(p) {
      const s = String(p == null ? '' : p).trim();
      const driveRoot = /^(?:\\\\\?\\)?[A-Za-z]:[\\/]?$/.exec(s);
      if (driveRoot) {
          const drive = /^(?:\\\\\?\\)?[A-Za-z]:/.exec(s);
          return (drive ? drive[0] : s.slice(0, 2)) + '\\';
      }
      if (/^[\\/]+$/.test(s))
          return s[0] || '\\';
      return s.replace(/[\\/]+$/, '');
  }
  function hasEntry(current, entry) {
      const key = normalizeForCompare(entry);
      return splitPath(current).some((e) => normalizeForCompare(e) === key);
  }
  function prependEntries(current, entries) {
      const raw = String(current == null ? '' : current);
      const trailing = /;\s*$/.test(raw);
      const currentList = splitPath(raw);
      const existing = new Set(currentList.map(normalizeForCompare));
      const wanted = [];
      const wantedKeys = new Set();
      for (const item of (entries || [])) {
          const s = String(item == null ? '' : item).trim();
          if (!s)
              continue;
          const e = stripTrailingSep(s);
          const k = normalizeForCompare(e);
          if (wantedKeys.has(k))
              continue;
          wantedKeys.add(k);
          wanted.push(e);
      }
      const added = [];
      for (const e of wanted) {
          const k = normalizeForCompare(e);
          if (existing.has(k))
              continue;
          existing.add(k);
          added.push(e);
      }
      if (!added.length)
          return { value: raw, added: [] };
      const tail = currentList.join(';');
      return { value: added.join(';') + (tail ? ';' + tail : '') + (trailing ? ';' : ''), added };
  }
  function removeEntries(current, entries) {
      const raw = String(current == null ? '' : current);
      const trailing = /;\s*$/.test(raw);
      const keys = new Set((entries || []).map(normalizeForCompare));
      const before = splitPath(raw);
      const kept = before.filter((e) => !keys.has(normalizeForCompare(e)));
      const removed = before.filter((e) => keys.has(normalizeForCompare(e)));
      if (!kept.length)
          return { value: '', removed };
      return { value: kept.join(';') + (trailing ? ';' : ''), removed };
  }
  function pathTooLong(value, limit) {
      return String(value == null ? '' : value).length > (Number(limit) || 2000);
  }

  return exports;
});
