/* global module */
'use strict';
/* 模块页卡片网格接线（渲染层，TypeScript 源）。 */
(function (root: unknown, factory: (root: Record<string, unknown>) => unknown) {
  const API = factory((root || {}) as Record<string, unknown>);
  if (typeof module === 'object' && module && module.exports) module.exports = API;
  else Object(root).CardGrid = API;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  interface ToolLike { name?: string; [key: string]: unknown }
  interface LayoutApi {
    orderAll?: (tools: unknown, order: unknown, opts: unknown) => unknown;
    mergeVisibleOrder?: (full: unknown, ids: unknown) => unknown;
    idsOf?: (v: unknown) => unknown;
    visibleOrder?: (all: unknown, order: unknown, isVisible: unknown, opts: unknown) => unknown;
  }
  interface SortApi { applyCustomOrder?: (visible: unknown, order: unknown, opts: unknown) => unknown }
  interface GridOpts {
    grid?: unknown;
    cardDrag?: { attach?: (grid: unknown, o: Record<string, unknown>) => { destroy: () => void } | null } | null;
    cardLayout?: LayoutApi | null;
    getTools?: () => unknown;
    getOrder?: () => unknown;
    saveOrder?: (next: unknown) => void;
    onCleanup?: (fn: () => void) => void;
    nameOf?: (t: ToolLike) => string;
    initialOf?: unknown;
  }
  interface OrderedOpts {
    tools?: unknown;
    order?: unknown;
    isVisible?: (t: ToolLike) => boolean;
    cardLayout?: LayoutApi | null;
    nameOf?: (t: ToolLike) => string;
    initialOf?: unknown;
  }
  function attach(opts?: GridOpts | null): unknown {
    const o = opts || {};
    const drag = o.cardDrag || (root.CardDrag as GridOpts['cardDrag']);
    if (!drag || !o.grid || typeof drag.attach !== 'function') return null;
    const Layout = o.cardLayout || (root.CardLayout as LayoutApi | undefined) || null;
    const layoutOpts = (): Record<string, unknown> => ({
      nameOf: o.nameOf || ((t: ToolLike) => (t && t.name) || ''),
      initialOf: o.initialOf || null,
    });
    const h = drag.attach(o.grid, {
      idOf: (el: HTMLElement | null) => (el && el.dataset ? el.dataset.toolId || null : null),
      onReorder: (ids: unknown) => {
        if (!Array.isArray(ids) || !ids.length) return;
        let next: unknown = ids;
        if (Layout && typeof Layout.orderAll === 'function'
          && typeof Layout.mergeVisibleOrder === 'function'
          && typeof o.getTools === 'function') {
          const full = Layout.idsOf ? Layout.idsOf(Layout.orderAll(o.getTools(), o.getOrder ? o.getOrder() : undefined, layoutOpts())) : [];
          next = Layout.mergeVisibleOrder(full, ids);
        }
        if (typeof o.saveOrder === 'function') o.saveOrder(next);
      },
    });
    if (h && typeof o.onCleanup === 'function') {
      o.onCleanup(() => {
        try { h.destroy(); } catch (e) { /* 已销毁 */ }
        try {
          document.querySelectorAll('.tool-card-dragging').forEach((el) => el.remove());
          document.querySelectorAll('.tool-card-placeholder').forEach((el) => el.remove());
          document.body.classList.remove('card-dragging-active');
        } catch (e) { /* 无 DOM */ }
      });
    }
    return h;
  }
  function orderedTools(opts?: OrderedOpts | null): unknown {
    const o = opts || {};
    const all = Array.isArray(o.tools) ? o.tools : [];
    const layoutOpts = {
      nameOf: o.nameOf || ((t: ToolLike) => (t && t.name) || ''),
      initialOf: o.initialOf || null,
    };
    const Layout = o.cardLayout || (root.CardLayout as LayoutApi | undefined) || null;
    if (Layout && typeof Layout.visibleOrder === 'function') {
      return Layout.visibleOrder(all, o.order, o.isVisible, layoutOpts);
    }
    const visible = all.filter(typeof o.isVisible === 'function' ? o.isVisible : () => true);
    const S = root.SortTools as SortApi | undefined;
    return S && typeof S.applyCustomOrder === 'function'
      ? S.applyCustomOrder(visible, o.order, layoutOpts)
      : visible;
  }
  return { attach, orderedTools };
});
