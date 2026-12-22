'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["CsvTable"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  /* CSV 表格 → 对象数组（「CSV / JSON 互转」工具的 CSV→JSON 半边）。
   * 表头用 defineProperty 建自有属性，避免 __proto__ 等原型 setter 静默丢列；
   * 表头重名按「name(2)」规则改名并经 rowsToObjectsDetailed 报告。
   */
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.headerKeys = headerKeys;
  exports.rowsToObjects = rowsToObjects;
  exports.rowsToObjectsDetailed = rowsToObjectsDetailed;
  exports.parseRows = parseRows;
  exports.neutralizeFormula = neutralizeFormula;
  exports.escapeCell = escapeCell;
  exports.formatRows = formatRows;
  function headerKeys(header) {
      const list = Array.isArray(header) ? header : [];
      const used = new Set();
      const keys = [];
      const renamed = [];
      for (let i = 0; i < list.length; i++) {
          const hd = list[i];
          const raw = hd == null ? '' : String(hd).trim();
          const base = raw || ('列' + (i + 1));
          let k = base;
          if (used.has(k)) {
              for (let n = 2; n < 10000; n++) {
                  const cand = base + '(' + n + ')';
                  if (!used.has(cand)) {
                      k = cand;
                      break;
                  }
              }
              renamed.push({ from: base, to: k });
          }
          used.add(k);
          keys.push(k);
      }
      return { keys, renamed };
  }
  function makeRow(keys, row) {
      const o = {};
      keys.forEach((k, i) => {
          const v = row[i] == null ? '' : row[i];
          Object.defineProperty(o, k, {
              value: v,
              enumerable: true,
              writable: true,
              configurable: true,
          });
      });
      return o;
  }
  function rowsToObjects(rows) {
      const list = Array.isArray(rows) ? rows : [];
      if (list.length < 2)
          return [];
      const keys = headerKeys(list[0]).keys;
      return list.slice(1).map((r) => {
          const row = Array.isArray(r) ? r : [];
          return makeRow(keys, row);
      });
  }
  function rowsToObjectsDetailed(rows) {
      const list = Array.isArray(rows) ? rows : [];
      if (list.length < 2)
          return { rows: [], renamed: [] };
      const { keys, renamed } = headerKeys(list[0]);
      const out = list.slice(1).map((r) => {
          const row = Array.isArray(r) ? r : [];
          return makeRow(keys, row);
      });
      return { rows: out, renamed };
  }
  function parseRows(text, sep) {
      const s = String(text == null ? '' : text);
      const d = sep == null || sep === '' ? ',' : String(sep);
      const multi = d.length > 1;
      const rows = [];
      let row = [];
      let field = '';
      let inQ = false;
      let quoted = false;
      for (let i = 0; i < s.length; i++) {
          const c = s[i];
          if (inQ) {
              if (c === '"') {
                  if (s[i + 1] === '"') {
                      field += '"';
                      i++;
                  }
                  else
                      inQ = false;
              }
              else
                  field += c;
          }
          else if (c === '"') {
              if (field.trim() === '') {
                  field = '';
                  inQ = true;
                  quoted = true;
              }
              else
                  field += c;
          }
          else if (multi ? s.startsWith(d, i) : c === d) {
              row.push(field);
              field = '';
              quoted = false;
              if (multi)
                  i += d.length - 1;
          }
          else if (c === '\n' || c === '\r') {
              if (c === '\r' && s[i + 1] === '\n')
                  i++;
              row.push(field);
              if (quoted || row.length > 1 || row[0] !== '')
                  rows.push(row);
              row = [];
              field = '';
              quoted = false;
          }
          else
              field += c;
      }
      row.push(field);
      if (quoted || row.length > 1 || row[0] !== '')
          rows.push(row);
      return rows;
  }
  const FORMULA_TRIGGER = /^[\s]*[=+\-@]|^[\t\r]/;
  function neutralizeFormula(s) {
      return FORMULA_TRIGGER.test(s) ? "'" + s : s;
  }
  function escapeCell(value, sep, opts) {
      const d = sep == null || sep === '' ? ',' : String(sep);
      let s = value == null ? '' : String(value);
      if (!opts || opts.formulaGuard !== false)
          s = neutralizeFormula(s);
      const needQuote = s.indexOf(d) >= 0 || s.indexOf('"') >= 0
          || s.indexOf('\n') >= 0 || s.indexOf('\r') >= 0;
      return needQuote ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function formatRows(rows, sep, opts) {
      const d = sep == null || sep === '' ? ',' : String(sep);
      const list = Array.isArray(rows) ? rows : [];
      return list.map((r) => (Array.isArray(r) ? r : []).map((v) => escapeCell(v, d, opts)).join(d)).join('\n');
  }

  return exports;
});
