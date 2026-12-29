/* global module */
'use strict';
/* 模块页卡片网格接线（渲染层，TypeScript 源）。 */
(function (root, factory) {
    const API = factory((root || {}));
    if (typeof module === 'object' && module && module.exports)
        module.exports = API;
    else
        Object(root).CardGrid = API;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
    function attach(opts) {
        const o = opts || {};
        const drag = o.cardDrag || root.CardDrag;
        if (!drag || !o.grid || typeof drag.attach !== 'function')
            return null;
        const Layout = o.cardLayout || root.CardLayout || null;
        const layoutOpts = () => ({
            nameOf: o.nameOf || ((t) => (t && t.name) || ''),
            initialOf: o.initialOf || null,
        });
        const h = drag.attach(o.grid, {
            idOf: (el) => (el && el.dataset ? el.dataset.toolId || null : null),
            onReorder: (ids) => {
                if (!Array.isArray(ids) || !ids.length)
                    return;
                let next = ids;
                if (Layout && typeof Layout.orderAll === 'function'
                    && typeof Layout.mergeVisibleOrder === 'function'
                    && typeof o.getTools === 'function') {
                    const full = Layout.idsOf ? Layout.idsOf(Layout.orderAll(o.getTools(), o.getOrder ? o.getOrder() : undefined, layoutOpts())) : [];
                    next = Layout.mergeVisibleOrder(full, ids);
                }
                if (typeof o.saveOrder === 'function')
                    o.saveOrder(next);
            },
        });
        if (h && typeof o.onCleanup === 'function') {
            o.onCleanup(() => {
                try {
                    h.destroy();
                }
                catch (e) { /* 已销毁 */ }
                try {
                    document.querySelectorAll('.tool-card-dragging').forEach((el) => el.remove());
                    document.querySelectorAll('.tool-card-placeholder').forEach((el) => el.remove());
                    document.body.classList.remove('card-dragging-active');
                }
                catch (e) { /* 无 DOM */ }
            });
        }
        return h;
    }
    function orderedTools(opts) {
        const o = opts || {};
        const all = Array.isArray(o.tools) ? o.tools : [];
        const layoutOpts = {
            nameOf: o.nameOf || ((t) => (t && t.name) || ''),
            initialOf: o.initialOf || null,
        };
        const Layout = o.cardLayout || root.CardLayout || null;
        if (Layout && typeof Layout.visibleOrder === 'function') {
            return Layout.visibleOrder(all, o.order, o.isVisible, layoutOpts);
        }
        const visible = all.filter(typeof o.isVisible === 'function' ? o.isVisible : () => true);
        const S = root.SortTools;
        return S && typeof S.applyCustomOrder === 'function'
            ? S.applyCustomOrder(visible, o.order, layoutOpts)
            : visible;
    }
    return { attach, orderedTools };
});
