'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["SortTools"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.sortKeyOf = sortKeyOf;
  exports.sortDefault = sortDefault;
  exports.applyCustomOrder = applyCustomOrder;
  exports.reorder = reorder;
  exports.storeKeyOf = storeKeyOf;
  function sortKeyOf(name, initialOf) {
      const s = String(name || '').trim();
      if (!s)
          return { key: '\uffff', group: 2 };
      const first = s[0];
      if (/[0-9]/.test(first))
          return { key: s.toLowerCase(), group: 1 };
      if (/[A-Za-z]/.test(first))
          return { key: s.toLowerCase(), group: 0 };
      let ini = '';
      try {
          ini = typeof initialOf === 'function' ? String(initialOf(first) || '') : '';
      }
      catch (e) {
          ini = '';
      }
      ini = ini.trim().toLowerCase();
      if (ini && /^[a-z]$/.test(ini))
          return { key: ini + '\u0000' + s, group: 0 };
      return { key: '\uffff' + s, group: 2 };
  }
  function sortDefault(tools, opts) {
      const o = opts || {};
      const nameOf = typeof o.nameOf === 'function' ? o.nameOf : (t) => String(t && t.name || '');
      const initialOf = o.initialOf;
      return (Array.isArray(tools) ? tools.slice() : []).sort((a, b) => {
          const ka = sortKeyOf(nameOf(a), initialOf);
          const kb = sortKeyOf(nameOf(b), initialOf);
          if (ka.group !== kb.group)
              return ka.group - kb.group;
          if (ka.key < kb.key)
              return -1;
          if (ka.key > kb.key)
              return 1;
          return 0;
      });
  }
  function applyCustomOrder(tools, custom, opts) {
      const list = Array.isArray(tools) ? tools.slice() : [];
      const order = Array.isArray(custom) ? custom.filter((x) => typeof x === 'string') : [];
      if (!order.length)
          return sortDefault(list, opts);
      const pos = new Map();
      order.forEach((id, i) => { if (!pos.has(id))
          pos.set(id, i); });
      const inCustom = [];
      const rest = [];
      for (const t of list) {
          const id = t ? t.id : undefined;
          if (t && pos.has(id))
              inCustom.push(t);
          else
              rest.push(t);
      }
      inCustom.sort((a, b) => pos.get(a.id) - pos.get(b.id));
      return inCustom.concat(sortDefault(rest, opts));
  }
  function reorder(currentIds, dragId, targetIndex) {
      const list = Array.isArray(currentIds) ? currentIds.slice() : [];
      const from = list.indexOf(dragId);
      if (from < 0)
          return list;
      list.splice(from, 1);
      const to = Math.max(0, Math.min(list.length, Math.floor(Number(targetIndex) || 0)));
      list.splice(to, 0, dragId);
      return list;
  }
  function storeKeyOf(moduleId) { return 'toolOrder.' + String(moduleId || ''); }

  return exports;
});
