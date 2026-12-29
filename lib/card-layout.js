'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["CardLayout"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.orderAll = orderAll;
  exports.visibleOrder = visibleOrder;
  exports.idsOf = idsOf;
  exports.mergeVisibleOrder = mergeVisibleOrder;
  const layoutRoot = (typeof globalThis !== 'undefined' ? globalThis : {});
  function sorterOf(opts) {
      const o = opts || {};
      if (o.sortTools && typeof o.sortTools.applyCustomOrder === 'function')
          return o.sortTools;
      if (layoutRoot.SortTools && typeof layoutRoot.SortTools.applyCustomOrder === 'function')
          return layoutRoot.SortTools;
      return null;
  }
  function orderAll(tools, customOrder, opts) {
      const list = Array.isArray(tools) ? tools.slice() : [];
      const sorter = sorterOf(opts);
      if (!sorter)
          return list;
      const o = Object.assign({}, opts || {});
      delete o.sortTools;
      return sorter.applyCustomOrder(list, customOrder, o);
  }
  function visibleOrder(tools, customOrder, isVisible, opts) {
      const visible = typeof isVisible === 'function' ? isVisible : () => true;
      return orderAll(tools, customOrder, opts).filter((t) => {
          try {
              return !!visible(t);
          }
          catch (e) {
              return true;
          }
      });
  }
  function idsOf(tools) {
      const out = [];
      const seen = new Set();
      for (const t of (Array.isArray(tools) ? tools : [])) {
          const id = t && typeof t === 'object' && 'id' in t ? t.id : t;
          if (typeof id !== 'string' || !id || seen.has(id))
              continue;
          seen.add(id);
          out.push(id);
      }
      return out;
  }
  function mergeVisibleOrder(fullOrder, visibleIds) {
      const full = idsOf(fullOrder);
      const visible = idsOf(visibleIds);
      const visibleSet = new Set(visible);
      const out = [];
      let vi = 0;
      for (const id of full) {
          if (!visibleSet.has(id)) {
              out.push(id);
              continue;
          }
          if (vi < visible.length)
              out.push(visible[vi++]);
      }
      while (vi < visible.length)
          out.push(visible[vi++]);
      return out;
  }

  return exports;
});
