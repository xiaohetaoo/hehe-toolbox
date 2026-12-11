'use strict';
/* 工具卡片的「显示顺序」模型。
 *
 * ============ 为什么单独一个模块 ============
 * 卡片排序原来分散在 js/app.js（orderedToolsOf / attachCardDrag）和
 * lib/sort-tools.js（默认排序 / 自定义排序）两处。这里补齐的是两者之间的
 * 一层：把「所有工具的顺序」和「当前可见的工具」分开。
 *
 * 旧实现有一个不容易发现的边界：
 *   模块页只把 DOM 里当前可见的卡片 id 写进 toolOrder。用户先隐藏 A，
 *   再拖动 B/C，toolOrder 里就永远没有 A；恢复 A 时它只能按默认排序
 *   落到末尾，原来「A 在 B 前面」的位置丢了。
 *
 * 本模块的约定：
 *   1. orderAll() 对**全部工具**排序（包含隐藏项），得到完整顺序；
 *   2. visibleOrder() 只在渲染时过滤，过滤不改变完整顺序；
 *   3. mergeVisibleOrder() 把一次「可见卡片拖拽」合并回完整顺序，
 *      隐藏项占据的槽位保持不动。
 *
 * 纯函数、不碰 DOM、不写 store，所以可以在 node 里直接测。
 */

(function (root, factory) {
  const API = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = API;
  else {
    /** @type {any} */
    const g = root;
    g.CardLayout = API;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  /**
   * 取排序实现。优先用调用方注入的（测试用），其次用全局 SortTools。
   * @param {any} opts
   * @returns {any}
   */
  function sorterOf(opts) {
    const o = opts || {};
    if (o.sortTools && typeof o.sortTools.applyCustomOrder === 'function') return o.sortTools;
    const g = /** @type {any} */ (root);
    if (g && g.SortTools && typeof g.SortTools.applyCustomOrder === 'function') return g.SortTools;
    return null;
  }

  /**
   * 对全部工具排序（包含隐藏项）。
   * @param {Array<any>} tools
   * @param {string[]|null|undefined} customOrder
   * @param {any} [opts] 透传给 SortTools 的 nameOf / initialOf，或注入 sortTools
   * @returns {Array<any>}
   */
  function orderAll(tools, customOrder, opts) {
    const list = Array.isArray(tools) ? tools.slice() : [];
    const sorter = sorterOf(opts);
    if (!sorter) return list;
    const o = Object.assign({}, opts || {});
    delete o.sortTools;
    return sorter.applyCustomOrder(list, customOrder, o);
  }

  /**
   * 只返回可见工具，但顺序来自完整顺序。
   * @param {Array<any>} tools
   * @param {string[]|null|undefined} customOrder
   * @param {(tool:any)=>boolean} isVisible
   * @param {any} [opts]
   * @returns {Array<any>}
   */
  function visibleOrder(tools, customOrder, isVisible, opts) {
    const visible = typeof isVisible === 'function' ? isVisible : () => true;
    return orderAll(tools, customOrder, opts).filter((t) => {
      try { return !!visible(t); } catch (e) { return true; }
    });
  }

  /** 取工具 id，过滤掉空值并去重（重复 id 只保留第一次）。 */
  function idsOf(tools) {
    const out = [];
    const seen = new Set();
    for (const t of (Array.isArray(tools) ? tools : [])) {
      const id = t && typeof t === 'object' ? t.id : t;
      if (typeof id !== 'string' || !id || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
    return out;
  }

  /**
   * 把一次可见卡片的拖拽结果合并回完整顺序。
   *
   * 例子：完整顺序 A(隐藏) B C D，拖拽后可见顺序 D B C。
   * 结果：A D B C —— A 的槽位仍在第一位，没有被挤到末尾。
   *
   * @param {string[]} fullOrder 完整顺序（含隐藏项）
   * @param {string[]} visibleIds 拖拽后的可见 id 顺序
   * @returns {string[]}
   */
  function mergeVisibleOrder(fullOrder, visibleIds) {
    const full = idsOf(fullOrder);
    const visible = idsOf(visibleIds);
    const visibleSet = new Set(visible);
    const out = [];
    let vi = 0;

    for (const id of full) {
      if (!visibleSet.has(id)) {
        /* 隐藏项：保留原槽位。 */
        out.push(id);
        continue;
      }
      /* 可见项：用拖拽后的第 vi 个 id 填充这个槽位。
       * 如果 visible 比 full 里的可见槽位少（拖拽期间有卡片被隐藏/删除），
       * 多出来的槽位直接丢掉，不能把旧 id 又塞回去。 */
      if (vi < visible.length) out.push(visible[vi++]);
    }
    /* 拖拽期间新出现、不在 fullOrder 里的可见项：排到最后。
     * 这种情况通常只会在并发修改时出现，不能静默丢掉。 */
    while (vi < visible.length) out.push(visible[vi++]);
    return out;
  }

  return {
    orderAll,
    visibleOrder,
    mergeVisibleOrder,
    idsOf,
  };
});
