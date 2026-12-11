'use strict';
/* global module */
/* 模块页卡片网格的接线：把 CardDrag（手感）与 CardLayout（顺序）拼起来。
 *
 * js/app.js 只保留 3 行调用；真正容易出错的“拖完写什么、切页清什么”
 * 收在这里。旁边 lib/card-layout.js 是纯顺序函数，本文件负责 DOM 生命周期。
 */
(function (root, factory) {
  const API = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = API;
  else {
    /** @type {any} */
    const g = root;
    g.CardGrid = API;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  /**
   * @param {any} opts
   * @returns {any}
   */
  function attach(opts) {
    const o = opts || {};
    const drag = o.cardDrag || (root && root.CardDrag);
    if (!drag || !o.grid) return null;
    const Layout = o.cardLayout || (root && root.CardLayout) || null;
    const layoutOpts = () => ({
      nameOf: o.nameOf || ((t) => (t && t.name) || ''),
      initialOf: o.initialOf || null,
    });

    const h = drag.attach(o.grid, {
      idOf: (el) => (el && el.dataset ? el.dataset.toolId || null : null),
      onReorder: (ids) => {
        if (!Array.isArray(ids) || !ids.length) return;
        let next = ids;
        if (Layout && typeof Layout.orderAll === 'function'
          && typeof Layout.mergeVisibleOrder === 'function'
          && typeof o.getTools === 'function') {
          /* 关键：这里排的是“全部工具”，不是 DOM 里可见的那几张。
           * 隐藏项会占住原槽位，恢复时不会掉到末尾。 */
          const full = Layout.idsOf(Layout.orderAll(o.getTools(), o.getOrder(), layoutOpts()));
          next = Layout.mergeVisibleOrder(full, ids);
        }
        if (typeof o.saveOrder === 'function') o.saveOrder(next);
      },
    });
    if (h && typeof o.onCleanup === 'function') {
      /* 拖拽中切页：被拖卡片可能已 append 到 body，占位符和 body 的
       * 禁止选中也要一起清；否则整站从此选不中文字。 */
      o.onCleanup(() => {
        try { h.destroy(); } catch (e) {}
        try {
          document.querySelectorAll('.tool-card-dragging').forEach((el) => el.remove());
          document.querySelectorAll('.tool-card-placeholder').forEach((el) => el.remove());
          document.body.classList.remove('card-dragging-active');
        } catch (e) {}
      });
    }
    return h;
  }

  /**
   * @param {any} opts
   * @returns {Array<any>}
   */
  function orderedTools(opts) {
    const o = opts || {};
    const all = Array.isArray(o.tools) ? o.tools : [];
    const layoutOpts = {
      nameOf: o.nameOf || ((t) => (t && t.name) || ''),
      initialOf: o.initialOf || null,
    };
    const Layout = o.cardLayout || (root && root.CardLayout) || null;
    if (Layout && typeof Layout.visibleOrder === 'function') {
      return Layout.visibleOrder(all, o.order, o.isVisible, layoutOpts);
    }
    /* 兼容旧缓存/测试桩：没有 CardLayout 时退回旧行为。 */
    const visible = all.filter(typeof o.isVisible === 'function' ? o.isVisible : () => true);
    const S = root && root.SortTools;
    return S && typeof S.applyCustomOrder === 'function'
      ? S.applyCustomOrder(visible, o.order, layoutOpts)
      : visible;
  }

  return { attach, orderedTools };
});
