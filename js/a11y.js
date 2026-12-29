/* 工具页无障碍补名（TypeScript 源）。 */
(function () {
    'use strict';
    const UI = { '开关': 'Switch', '选项': 'Options', '文本内容': 'Text content', '控件': 'Control' };
    const uiText = (zh) => {
        try {
            const api = typeof window !== 'undefined' ? window.i18n : undefined;
            if (api && api.lang === 'en') {
                const t = typeof api.t === 'function' ? api.t(zh) : null;
                return (t && t !== zh) ? t : (UI[zh] || zh);
            }
        }
        catch (e) { /* 回退中文原文 */ }
        return zh;
    };
    const clean = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, 60);
    const selector = 'button, [role="button"], [role="tab"], [role="switch"], [role="checkbox"], [role="menuitem"], a[href], input:not([type="hidden"]), select, textarea';
    const controlSel = 'button, input, select, textarea, [role="button"], [role="switch"], [role="checkbox"], [role="tab"], a[href]';
    function labelOfEl(node) {
        if (!node)
            return '';
        if (node.nodeType === 3)
            return clean(node.textContent);
        if (node.nodeType !== 1)
            return '';
        const el = node;
        if (el.matches && el.matches(controlSel))
            return '';
        if (el.querySelector && el.querySelector(controlSel))
            return '';
        return clean(el.textContent);
    }
    function hasName(el) {
        if (clean(el.getAttribute('aria-label')))
            return true;
        const lb = clean(el.getAttribute('aria-labelledby'));
        if (lb && lb.split(' ').some((id) => {
            const n = document.getElementById(id);
            return !!(n && clean(n.textContent));
        }))
            return true;
        if (clean(el.getAttribute('title')))
            return true;
        const labels = el.labels;
        if (labels && labels.length && [...labels].some((l) => clean(l.textContent)))
            return true;
        if (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) {
            if (clean(el.getAttribute('placeholder')))
                return true;
            return false;
        }
        if (clean(el.textContent))
            return true;
        return false;
    }
    function nearby(el, root) {
        const wrap = el.closest && el.closest('label');
        if (wrap) {
            const t = clean(wrap.textContent);
            if (t)
                return t;
        }
        let cur = el;
        for (let depth = 0; depth < 4 && cur && cur !== root && cur !== document.body; depth++) {
            let sib = cur.previousSibling;
            while (sib) {
                const t = labelOfEl(sib);
                if (t)
                    return t;
                sib = sib.previousSibling;
            }
            cur = cur.parentElement;
        }
        const card = el.closest ? el.closest('.card, .panel, .section') : null;
        if (card) {
            const title = card.querySelector('.card-title, .panel-title, h2, h3, h4');
            const t = title ? clean(title.textContent) : '';
            if (t)
                return t;
        }
        return '';
    }
    function fallback(el) {
        if (el.getAttribute('role') === 'switch' || el.getAttribute('role') === 'checkbox')
            return uiText('开关');
        if (el.tagName === 'SELECT')
            return uiText('选项');
        if (el.tagName === 'TEXTAREA')
            return uiText('文本内容');
        return uiText('控件');
    }
    function enhanceAccessibility(root) {
        if (!root || typeof root.querySelectorAll !== 'function')
            return;
        for (const node of root.querySelectorAll(selector)) {
            const el = node;
            if (hasName(el))
                continue;
            const name = nearby(el, root) || fallback(el);
            if (name)
                el.setAttribute('aria-label', name);
        }
        for (const node of root.querySelectorAll('pre')) {
            const el = node;
            if (!el.hasAttribute('tabindex'))
                el.setAttribute('tabindex', '0');
        }
    }
    Object(window).A11yEnhance = enhanceAccessibility;
})();
