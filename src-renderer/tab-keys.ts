/* 标签栏键盘模型（渲染层，TypeScript 源）。 */
(function () {
  'use strict';
  interface TabEl extends HTMLElement { dataset: DOMStringMap; tabIndex: number }
  interface TabBar { querySelectorAll: (sel: string) => ArrayLike<Element> }
  function bind(tab: TabEl, bar: TabBar, active: boolean, activate: (toolId: string) => void, close: () => void): void {
    if (!tab || !bar) return;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', active ? 'true' : 'false');
    tab.tabIndex = active ? 0 : -1;
    const listTabs = (): TabEl[] => {
      try { return Array.prototype.slice.call(bar.querySelectorAll('.tab')) as TabEl[]; } catch (err) { return []; }
    };
    const findById = (id: string): TabEl | null => {
      const all = listTabs();
      for (let k = 0; k < all.length; k++) {
        if (all[k] && all[k].dataset && all[k].dataset.toolId === id) return all[k];
      }
      return null;
    };
    const focusWhenFound = (pick: () => TabEl | null, tries: number): boolean => {
      const el = pick();
      if (el && el.isConnected !== false) {
        try { el.focus(); } catch (err) { /* 元素又被重画，放弃 */ }
        return true;
      }
      if (tries > 0) setTimeout(() => focusWhenFound(pick, tries - 1), 0);
      return false;
    };
    tab.addEventListener('keydown', (e) => {
      const ev = e as KeyboardEvent;
      if (ev.target !== tab) return;
      const tabs = listTabs();
      const i = tabs.indexOf(tab);
      if (i < 0) return;
      let next: TabEl | null = null;
      if (ev.key === 'ArrowRight') next = tabs[(i + 1) % tabs.length];
      else if (ev.key === 'ArrowLeft') next = tabs[(i - 1 + tabs.length) % tabs.length];
      else if (ev.key === 'Home') next = tabs[0];
      else if (ev.key === 'End') next = tabs[tabs.length - 1];
      else if (ev.key === 'Delete') {
        ev.preventDefault();
        close();
        focusWhenFound(() => listTabs().find((x) => x && x.tabIndex === 0) || null, 1);
        return;
      }
      if (!next) return;
      ev.preventDefault();
      const nextId = next.dataset && next.dataset.toolId;
      if (nextId) {
        activate(nextId);
        focusWhenFound(() => findById(nextId), 1);
      }
    });
  }
  Object(window).TabKeys = { bind };
})();
