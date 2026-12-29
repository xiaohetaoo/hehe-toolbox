'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["CardMenu"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.STORE_KEY = void 0;
  exports.setHiddenList = setHiddenList;
  exports.hiddenIds = hiddenIds;
  exports.isHidden = isHidden;
  exports.filterTools = filterTools;
  exports.toolVisible = toolVisible;
  exports.onChange = onChange;
  exports.load = load;
  exports.hideTool = hideTool;
  exports.restoreTool = restoreTool;
  exports.restoreAll = restoreAll;
  exports.openHelp = openHelp;
  exports.closeMenu = closeMenu;
  exports.openMenu = openMenu;
  exports.decorate = decorate;
  exports.renderHiddenSection = renderHiddenSection;
  exports.isLoaded = isLoaded;
  exports.STORE_KEY = 'hiddenTools';
  let hidden = new Set();
  let loaded = false;
  let loadFailed = false;
  const listeners = [];
  function win() {
      return typeof window !== 'undefined' ? Object(window) : null;
  }
  function T(k, v) {
      const w = win();
      return (w && w.i18n && w.i18n.t) ? w.i18n.t(k, v) : k;
  }
  function ui() { const w = win(); return (w && w.ui) || null; }
  function registry() { const w = win(); return (w && w.Registry) || null; }
  function helpOf() { const w = win(); return (w && w.ToolHelp) || null; }
  function currentLang() { const w = win(); return (w && w.i18n && w.i18n.lang) || 'zh'; }
  function sanitize(list) {
      if (!Array.isArray(list))
          return [];
      const out = [];
      const seen = new Set();
      for (const x of list) {
          if (typeof x !== 'string' || !x)
              continue;
          if (seen.has(x))
              continue;
          seen.add(x);
          out.push(x);
      }
      return out;
  }
  function setHiddenList(list) {
      hidden = new Set(sanitize(list));
      return hiddenIds();
  }
  function hiddenIds() { return [...hidden]; }
  function isHidden(id) { return typeof id === 'string' && hidden.has(id); }
  function filterTools(list) {
      if (!Array.isArray(list))
          return [];
      return list.filter((t) => t && !hidden.has(t.id || ''));
  }
  function toolVisible(t) { return !!(t && t.id && !hidden.has(t.id)); }
  function onChange(fn) { if (typeof fn === 'function')
      listeners.push(fn); }
  function notify() {
      for (const fn of listeners) {
          try {
              fn(hiddenIds());
          }
          catch (e) {
              console.error('[card-menu] 监听器出错', e);
          }
      }
      const w = win();
      if (w && w.App && typeof w.App.refresh === 'function') {
          try {
              w.App.refresh();
          }
          catch (e) {
              console.error('[card-menu] 刷新界面失败', e);
          }
      }
  }
  async function load() {
      const w = win();
      if (!w || !w.api || !w.Channels) {
          loaded = true;
          return hiddenIds();
      }
      try {
          const v = await w.api.invoke(w.Channels.CHANNELS.STORE.GET, exports.STORE_KEY, []);
          setHiddenList(v);
          loadFailed = false;
      }
      catch (e) {
          setHiddenList([]);
          loadFailed = true;
      }
      loaded = true;
      return hiddenIds();
  }
  async function ensureLoaded() {
      if (!loadFailed)
          return;
      const w = win();
      if (!w || !w.api || !w.Channels) {
          loadFailed = false;
          return;
      }
      try {
          const v = await w.api.invoke(w.Channels.CHANNELS.STORE.GET, exports.STORE_KEY, []);
          setHiddenList(v);
          loadFailed = false;
      }
      catch (e) {
          throw new Error('读取已隐藏的卡片失败，为避免覆盖已有数据已取消本次操作');
      }
  }
  async function persist(nextList, prevList) {
      const w = win();
      hidden = new Set(nextList);
      if (!w || !w.api || !w.Channels)
          return;
      try {
          await w.api.invoke(w.Channels.CHANNELS.STORE.SET, exports.STORE_KEY, nextList);
      }
      catch (e) {
          hidden = new Set(prevList);
          throw e;
      }
  }
  async function reloadIfNeeded() {
      if (!loadFailed)
          return true;
      try {
          await ensureLoaded();
          return true;
      }
      catch (e) {
          const u = ui();
          if (u && u.toast)
              u.toast(T('card.hideFailed') + String(e && e.message || e), 'error');
          return false;
      }
  }
  async function persistOrToast(nextList, prevList) {
      try {
          await persist(nextList, prevList);
          return true;
      }
      catch (e) {
          const u = ui();
          if (u && u.toast) {
              const w = win();
              const msg = w && w.api && w.api.errText ? w.api.errText(e) : String(e && e.message || e);
              u.toast(T('card.hideFailed') + msg, 'error');
          }
          return false;
      }
  }
  async function hideTool(tool) {
      const id = tool && tool.id;
      if (!id)
          return false;
      if (loadFailed && !(await reloadIfNeeded()))
          return false;
      if (hidden.has(id))
          return false;
      const prev = hiddenIds();
      if (!(await persistOrToast([...prev, id], prev)))
          return false;
      const u = ui();
      if (u && u.toast)
          u.toast(T('card.hideToast', { name: nameOf(tool) }), 'success', 2600);
      notify();
      return true;
  }
  async function restoreTool(id) {
      if (!id || typeof id !== 'string')
          return false;
      if (loadFailed && !(await reloadIfNeeded()))
          return false;
      if (!hidden.has(id))
          return false;
      const prev = hiddenIds();
      if (!(await persistOrToast(prev.filter((x) => x !== id), prev)))
          return false;
      const u = ui();
      if (u && u.toast)
          u.toast(T('card.restoredToast', { name: nameOf({ id }) }), 'success', 1800);
      notify();
      return true;
  }
  async function restoreAll() {
      if (loadFailed && !(await reloadIfNeeded()))
          return false;
      if (!hidden.size)
          return false;
      const prev = hiddenIds();
      if (!(await persistOrToast([], prev)))
          return false;
      const u = ui();
      if (u && u.toast)
          u.toast(T('card.restoredAllToast'), 'success', 1800);
      notify();
      return true;
  }
  function nameOf(tool) {
      const R = registry();
      const id = tool && tool.id;
      const t = id && R && R.get ? (R.get(id) || tool) : tool;
      if (!t)
          return '';
      return R && R.toolName ? R.toolName(t) : (t.name || t.id || '');
  }
  function descOf(tool) {
      const R = registry();
      if (!tool)
          return '';
      return R && R.toolDesc ? R.toolDesc(tool) : (tool.desc || '');
  }
  let helpLoading = false;
  function openHelp(tool) {
      const u = ui();
      if (!u || !tool)
          return null;
      let H = helpOf();
      if (!H) {
          const w = win();
          if (w && w.LazyLib && !helpLoading) {
              helpLoading = true;
              w.LazyLib.ensure('toolHelp').then(() => { helpLoading = false; openHelp(tool); }).catch(() => { helpLoading = false; });
          }
          return null;
      }
      const text = (H && tool.id && H.has(tool.id)) ? H.get(tool.id, currentLang()) : '';
      const body = u.div('tool-help-body');
      const d = descOf(tool);
      if (d)
          body.appendChild(u.div('tool-help-desc', d));
      body.appendChild(u.div('tool-help-text', text || T('help.noText')));
      let md = null;
      const closeBtn = u.btn(T('dialog.close'), 'btn-secondary', () => { if (md)
          md.close(); });
      const openBtn = u.btn(T('card.open'), 'btn-primary', () => {
          if (md)
              md.close();
          const w = win();
          if (w && w.App && typeof w.App.openTool === 'function' && tool.id)
              w.App.openTool(tool.id);
      }, 'external');
      md = u.modal({ title: nameOf(tool), body, foot: [closeBtn, openBtn], width: 520 });
      return md;
  }
  let menuEl = null;
  let menuCleanup = null;
  function closeMenu() {
      if (menuCleanup) {
          try {
              menuCleanup();
          }
          catch (e) { /* 忽略清理失败 */ }
          menuCleanup = null;
      }
      if (menuEl && menuEl.parentNode)
          menuEl.parentNode.removeChild(menuEl);
      menuEl = null;
  }
  function openMenu(x, y, items) {
      const u = ui();
      if (!u || !Array.isArray(items) || !items.length)
          return null;
      closeMenu();
      const el = u.div('ctx-menu');
      el.setAttribute('role', 'menu');
      const rows = [];
      items.forEach((it) => {
          const row = u.div('ctx-item' + (it.danger ? ' danger' : ''), it.icon ? u.icon(it.icon) : null, u.h('span', { class: 'ctx-label' }, it.label));
          u.makeButtonLike(row, it.label);
          u.focusable(row);
          row.setAttribute('role', 'menuitem');
          row.addEventListener('click', () => { closeMenu(); try {
              it.run();
          }
          catch (e) {
              console.error('[card-menu] 菜单项出错', e);
          } });
          rows.push(row);
          el.appendChild(row);
      });
      const doc = document;
      const winObj = window;
      doc.body.appendChild(el);
      menuEl = el;
      const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 0, height: 0 };
      const left = Math.max(8, Math.min(x, winObj.innerWidth - rect.width - 8));
      const top = Math.max(8, Math.min(y, winObj.innerHeight - rect.height - 8));
      el.style.left = left + 'px';
      el.style.top = top + 'px';
      const onDown = (e) => { if (!el.contains || !el.contains(e.target))
          closeMenu(); };
      const onKey = (rawEv) => {
          const e = rawEv;
          if (e.key === 'Escape') {
              e.preventDefault();
              closeMenu();
              return;
          }
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')
              return;
          e.preventDefault();
          const i = rows.indexOf(doc.activeElement);
          const next = i < 0
              ? rows[e.key === 'ArrowDown' ? 0 : rows.length - 1]
              : rows[(i + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length];
          if (next && next.focus)
              next.focus();
      };
      doc.addEventListener('mousedown', onDown, true);
      doc.addEventListener('keydown', onKey, true);
      winObj.addEventListener('resize', closeMenu);
      winObj.addEventListener('scroll', closeMenu, true);
      menuCleanup = () => {
          doc.removeEventListener('mousedown', onDown, true);
          doc.removeEventListener('keydown', onKey, true);
          winObj.removeEventListener('resize', closeMenu);
          winObj.removeEventListener('scroll', closeMenu, true);
      };
      if (rows[0] && rows[0].focus)
          rows[0].focus();
      return el;
  }
  function decorate(card, tool) {
      const u = ui();
      if (!u || !card || !tool || !tool.id)
          return card;
      if (card.dataset && !card.dataset.toolId)
          card.dataset.toolId = tool.id;
      if (card.__heheDecorated)
          return card;
      card.__heheDecorated = true;
      const help = u.div('tc-help', u.icon('help'));
      u.makeButtonLike(help, T('card.help'));
      u.focusable(help);
      help.title = T('card.help');
      help.addEventListener('click', (e) => { const ev = e; if (ev && ev.stopPropagation)
          ev.stopPropagation(); openHelp(tool); });
      card.appendChild(help);
      if (card.classList)
          card.classList.add('has-help');
      card.addEventListener('contextmenu', (e) => {
          const ev = e;
          ev.preventDefault();
          openMenu(ev.clientX, ev.clientY, [
              { label: T('card.help'), icon: 'help', run: () => openHelp(tool) },
              { label: T('card.hide'), icon: 'eye-off', danger: true, run: () => { hideTool(tool); } },
          ]);
      });
      return card;
  }
  function renderHiddenSection(body) {
      const u = ui();
      if (!u || !body)
          return;
      const draw = () => {
          const U = ui();
          if (!U || !body)
              return;
          body.innerHTML = '';
          body.appendChild(U.div('set-row', U.div('', U.div('set-label', T('settings.hidden')), U.div('set-desc', T('settings.hiddenDesc')))));
          const ids = hiddenIds();
          if (!ids.length) {
              body.appendChild(U.div('empty-tip', T('settings.hiddenEmpty')));
              return;
          }
          const R = registry();
          const list = U.div('hidden-list');
          ids.forEach((id) => {
              const t = R && R.get ? R.get(id) : null;
              if (!t)
                  return;
              const row = U.div('hidden-row', U.div('hidden-name', nameOf(t)), U.div('hidden-desc', descOf(t)));
              const b = U.btn(T('card.restore'), 'btn-secondary btn-sm', () => {
                  restoreTool(id).then(() => draw());
              }, 'rotate');
              row.appendChild(b);
              list.appendChild(row);
          });
          const n = list.childNodes.length;
          if (n) {
              body.appendChild(U.div('set-row', U.div('set-label', T('settings.hiddenCount', { n }))));
              body.appendChild(list);
              body.appendChild(U.div('set-row', U.btn(T('card.restoreAll'), 'btn-secondary', () => {
                  restoreAll().then(() => draw());
              }, 'rotate')));
          }
          else {
              body.appendChild(U.div('empty-tip', T('settings.hiddenEmpty')));
          }
      };
      draw();
  }
  function isLoaded() { return loaded; }
  {
      const w = win();
      if (w) {
          w.CardMenu = exports;
          w.toolVisible = toolVisible;
      }
  }

  return exports;
});
