'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["Presets"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.MAX_NAME_LEN = exports.MAX_PRESETS = void 0;
  exports.normalizeName = normalizeName;
  exports.cleanValues = cleanValues;
  exports.upsert = upsert;
  exports.remove = remove;
  exports.valuesToApply = valuesToApply;
  exports.sanitizeList = sanitizeList;
  exports.MAX_PRESETS = 20;
  exports.MAX_NAME_LEN = 40;
  const MAX_VALUE_LEN = 500;
  function normalizeName(name, fallback) {
      const s = String(name == null ? '' : name).trim().replace(/\s+/g, ' ');
      if (!s)
          return String(fallback || '').slice(0, exports.MAX_NAME_LEN);
      return s.slice(0, exports.MAX_NAME_LEN);
  }
  function cleanValues(values, allowed) {
      const out = {};
      const dropped = [];
      const allow = Array.isArray(allowed) ? allowed : [];
      if (!values || typeof values !== 'object' || Array.isArray(values))
          return { clean: out, dropped };
      for (const [k, v] of Object.entries(values)) {
          if (allow.indexOf(k) < 0) {
              dropped.push(k);
              continue;
          }
          if (v == null)
              continue;
          if (typeof v === 'object') {
              dropped.push(k);
              continue;
          }
          if (typeof v === 'string' && v.length > MAX_VALUE_LEN) {
              out[k] = v.slice(0, MAX_VALUE_LEN);
              continue;
          }
          if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')
              out[k] = v;
      }
      return { clean: out, dropped };
  }
  function upsert(list, name, values, allowed) {
      const arr = Array.isArray(list) ? list.slice() : [];
      const nm = normalizeName(name);
      if (!nm)
          return { list: arr, error: 'name-empty' };
      const clean = cleanValues(values, allowed).clean;
      if (!Object.keys(clean).length)
          return { list: arr, error: 'no-values' };
      const at = arr.findIndex((p) => p && p.name === nm);
      const entry = { name: nm, values: clean, at: Date.now() };
      if (at >= 0) {
          arr[at] = entry;
          return { list: arr, error: '' };
      }
      if (arr.length >= exports.MAX_PRESETS)
          return { list: arr, error: 'too-many' };
      arr.push(entry);
      return { list: arr, error: '' };
  }
  function remove(list, name) {
      const arr = Array.isArray(list) ? list : [];
      return arr.filter((p) => p && p.name !== name);
  }
  function valuesToApply(preset, allowed) {
      const p = (preset && typeof preset === 'object' ? preset : null);
      if (!p || !p.values)
          return {};
      return cleanValues(p.values, allowed).clean;
  }
  function sanitizeList(raw, allowed) {
      const arr = Array.isArray(raw) ? raw : [];
      const out = [];
      for (const item of arr) {
          if (!item || typeof item !== 'object' || Array.isArray(item))
              continue;
          const p = item;
          const nm = normalizeName(p.name);
          if (!nm)
              continue;
          const clean = cleanValues(p.values, allowed).clean;
          if (!Object.keys(clean).length)
              continue;
          out.push({ name: nm, values: clean, at: Number(p.at) || 0 });
          if (out.length >= exports.MAX_PRESETS)
              break;
      }
      return out;
  }

  return exports;
});
