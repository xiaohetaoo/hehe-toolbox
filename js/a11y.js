/* 工具页无障碍补名：给没有 aria-label / title / label / placeholder 的控件，
 * 从同一行左侧标签、外层标签或所在卡片标题推断可读名称。只补缺失项，
 * 不覆盖工具自己写好的语义；对后续新增工具同样是自动兜底。 */
(function () {
  'use strict';
  /* TT 的域是工具 ID，不是 'ui'；直接传 'ui' 英文下永远回退中文。用已有外壳词条并带英文兜底。 */
  const UI = { '开关': 'Switch', '选项': 'Options', '文本内容': 'Text content', '控件': 'Control' };
  const uiText = (zh) => {
    try {
      const api = typeof window !== 'undefined' && window.i18n;
      if (api && api.lang === 'en') {
        const t = typeof api.t === 'function' ? api.t(zh) : null;
        return (t && t !== zh) ? t : (UI[zh] || zh);
      }
    } catch (e) { /* 回退中文原文 */ }
    return zh;
  };

  function enhanceAccessibility(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return;
    const tr = (zh) => uiText(zh);
    const clean = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, 60);
    const selector = 'button, [role="button"], [role="tab"], [role="switch"], [role="checkbox"], [role="menuitem"], a[href], input:not([type="hidden"]), select, textarea';
    const controlSel = 'button, input, select, textarea, [role="button"], [role="switch"], [role="checkbox"], [role="tab"], a[href]';
    const labelOfEl = (node) => {
      if (!node) return '';
      if (node.nodeType === 3) return clean(node.textContent);
      if (node.nodeType !== 1) return '';
      if (node.matches && node.matches(controlSel)) return '';
      if (node.querySelector && node.querySelector(controlSel)) return '';
      return clean(node.textContent);
    };
    const hasName = (el) => {
      if (clean(el.getAttribute('aria-label'))) return true;
      const lb = clean(el.getAttribute('aria-labelledby'));
      if (lb && lb.split(' ').some((id) => {
        const n = document.getElementById(id);
        return !!(n && clean(n.textContent));
      })) return true;
      if (clean(el.getAttribute('title'))) return true;
      if (el.labels && el.labels.length && [...el.labels].some((l) => clean(l.textContent))) return true;
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) {
        if (clean(el.getAttribute('placeholder'))) return true;
        return false; /* select 的 option 文本不是可访问名称，必须由 label/aria-label 提供 */
      }
      if (clean(el.textContent)) return true;
      return false;
    };
    const nearby = (el) => {
      const wrap = el.closest && el.closest('label');
      if (wrap) {
        const t = clean(wrap.textContent);
        if (t) return t;
      }
      let cur = el;
      for (let depth = 0; depth < 4 && cur && cur !== root && cur !== document.body; depth++) {
        let sib = cur.previousSibling;
        while (sib) {
          const t = labelOfEl(sib);
          if (t) return t;
          sib = sib.previousSibling;
        }
        cur = cur.parentElement;
      }
      const card = el.closest ? el.closest('.card, .panel, .section') : null;
      if (card) {
        const title = card.querySelector('.card-title, .panel-title, h2, h3, h4');
        const t = title ? clean(title.textContent) : '';
        if (t) return t;
      }
      return '';
    };
    const fallback = (el) => {
      if (el.getAttribute('role') === 'switch' || el.getAttribute('role') === 'checkbox') return tr('开关');
      if (el.tagName === 'SELECT') return tr('选项');
      if (el.tagName === 'TEXTAREA') return tr('文本内容');
      return tr('控件');
    };
    for (const el of root.querySelectorAll(selector)) {
      if (hasName(el)) continue;
      const name = nearby(el) || fallback(el);
      if (name) el.setAttribute('aria-label', name);
    }
    /* 可滚动区域（日志 pre 等）键盘用户必须能聚焦后用方向键滚动，否则 axe 报 scrollable-region-focusable。 */
    for (const el of root.querySelectorAll('pre')) {
      if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '0');
    }
  }

  /** @type {any} */ (window).A11yEnhance = enhanceAccessibility;
})();
