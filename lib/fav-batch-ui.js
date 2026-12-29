'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["FavBatchUI"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.resetBatch = resetBatch;
  exports.batchOf = batchOf;
  exports.toggleSelect = toggleSelect;
  exports.requestRemove = requestRemove;
  exports.removeBulk = removeBulk;
  exports.decorateCard = decorateCard;
  exports.renderFavPage = renderFavPage;
  let INTERNALS = null;
  let BATCH = { on: false, selected: [] };
  let NODES = { cards: [], allBox: null, countEl: null, visibleIds: [] };
  function resetBatch() { BATCH = { on: false, selected: [] }; }
  function w() {
      const g = typeof globalThis !== 'undefined' ? Object(globalThis) : null;
      return (g || {});
  }
  function ui() { return w().ui || null; }
  function t(key, vars) {
      const i = w().i18n;
      return i && typeof i.t === 'function' ? i.t(key, vars) : key;
  }
  function logic() { return w().FavBatch || null; }
  function batchOf() { return BATCH; }
  function renderHeader(favCount) {
      const U = ui();
      const { div, h, iconLg, btn } = U;
      const batch = batchOf();
      const right = div('th-actions');
      if (favCount >= 2 || batch.on) {
          right.appendChild(btn(t(batch.on ? 'fav.manageDone' : 'fav.manage'), batch.on ? 'btn-primary btn-sm' : 'btn-secondary btn-sm', () => {
              batch.on = !batch.on;
              batch.selected = [];
              INTERNALS.onRender();
          }, batch.on ? 'rotate' : 'star'));
      }
      return div('tool-header', div('th-icon', iconLg('star')), div('', h('h2', null, t('nav.favorites')), h('div', { class: 'th-desc' }, t(batch.on ? 'fav.selectHint' : 'fav.desc'))), right);
  }
  function syncSelection() {
      const U = ui();
      const B = logic();
      if (!U || !B)
          return;
      const batch = batchOf();
      const sel = batch.selected;
      const ids = NODES.visibleIds;
      for (const n of NODES.cards) {
          const on = sel.indexOf(n.tool.id) >= 0;
          if (on)
              n.card.classList.add('checked');
          else
              n.card.classList.remove('checked');
          if (on)
              n.box.classList.add('on');
          else
              n.box.classList.remove('on');
          n.box.innerHTML = '';
          if (on)
              n.box.appendChild(U.icon('check'));
          n.card.setAttribute('aria-label', n.nameOf(n.tool) + '，' + t(on ? 'fav.checked' : 'fav.unchecked'));
      }
      const allBox = NODES.allBox;
      if (allBox) {
          const st = B.selectionState(ids, sel);
          allBox.classList.remove('on');
          allBox.classList.remove('partial');
          if (st === 'all')
              allBox.classList.add('on');
          else if (st === 'partial')
              allBox.classList.add('partial');
          allBox.innerHTML = '';
          if (st === 'all')
              allBox.appendChild(U.icon('check'));
          else if (st === 'partial')
              allBox.appendChild(U.icon('minus'));
      }
      if (NODES.countEl) {
          NODES.countEl.textContent = sel.length ? t('fav.selected', { n: sel.length }) : t('fav.selectedNone');
      }
  }
  function renderToolbar(visibleIds) {
      const U = ui();
      const { div, icon, btn, makeButtonLike, focusable } = U;
      const B = logic();
      const batch = batchOf();
      if (!batch.on || !visibleIds.length)
          return null;
      const sel = batch.selected;
      const st = B.selectionState(visibleIds, sel);
      const bar = div('fav-batch-bar');
      const allBox = div('fav-batch-checkbox' + (st === 'all' ? ' on' : (st === 'partial' ? ' partial' : '')), st === 'all' ? icon('check') : (st === 'partial' ? icon('minus') : null));
      makeButtonLike(allBox, t('fav.selectAll'));
      focusable(allBox);
      allBox.addEventListener('click', () => {
          batch.selected = B.toggleSelectAll(visibleIds, batch.selected);
          syncSelection();
      });
      const countEl = div('fav-batch-count', sel.length ? t('fav.selected', { n: sel.length }) : t('fav.selectedNone'));
      countEl.setAttribute('role', 'status');
      countEl.setAttribute('aria-live', 'polite');
      NODES.allBox = allBox;
      NODES.countEl = countEl;
      bar.appendChild(allBox);
      bar.appendChild(div('fav-batch-label', t('fav.selectAll')));
      bar.appendChild(countEl);
      bar.appendChild(div('fav-batch-spacer'));
      bar.appendChild(btn(t('fav.remove'), 'btn-danger btn-sm', () => requestRemove(), 'trash'));
      return bar;
  }
  function toggleSelect(id) {
      const batch = batchOf();
      const i = batch.selected.indexOf(id);
      if (i >= 0)
          batch.selected.splice(i, 1);
      else
          batch.selected.push(id);
      syncSelection();
  }
  async function requestRemove() {
      const U = ui();
      const batch = batchOf();
      const sel = batch.selected.slice();
      if (!sel.length) {
          U.toast(t('fav.selectNone'), 'warn');
          return;
      }
      const ok = await U.confirmBox({
          title: t('fav.removeConfirm', { n: sel.length }),
          message: t('fav.removeConfirmHint'),
          danger: true,
          okText: t('fav.remove'),
      });
      if (ok)
          await removeBulk(sel);
  }
  async function removeBulk(ids) {
      const U = ui();
      const B = logic();
      const app = w().App;
      const st = app && app.state;
      if (!U || !B || !st || !ids || !ids.length)
          return;
      const snapshot = (st.favorites || []).slice();
      const next = B.removeIds(snapshot, ids);
      st.favorites = next;
      batchOf().selected = [];
      INTERNALS.onRender();
      try {
          await persist(next);
      }
      catch (e) {
          st.favorites = snapshot;
          INTERNALS.onRender();
          U.toast(t('card.hideFailed') + (e && e.message ? String(e.message) : String(e)), 'error');
          return;
      }
      const n = ids.length;
      U.toast(t('fav.removedToast', { n }), 'success');
      const undo = await U.confirmBox({
          title: t('fav.removeDone', { n }),
          message: t('fav.removeConfirmHint'),
          okText: t('fav.removeUndo'),
          cancelText: t('dialog.close'),
      });
      if (!undo)
          return;
      const back = B.restoreIds(st.favorites, snapshot, ids);
      st.favorites = back;
      INTERNALS.onRender();
      try {
          await persist(back);
      }
      catch (e2) {
          st.favorites = next;
          INTERNALS.onRender();
          U.toast(t('card.hideFailed') + (e2 && e2.message ? String(e2.message) : String(e2)), 'error');
      }
  }
  function renderGrid(favs) {
      const { div } = ui();
      const batch = batchOf();
      const sel = batch.selected;
      return div('tool-grid', ...favs.map((x) => INTERNALS.toolCard(x, {
          showStar: !batch.on,
          selectMode: batch.on ? { checked: sel.indexOf(x.id) >= 0, onToggle: toggleSelect } : null,
      })));
  }
  function decorateCard(card, tool, nameOf, selectMode) {
      const U = ui();
      const { div, icon, makeButtonLike } = U;
      card.classList.add('selectable');
      if (selectMode.checked)
          card.classList.add('checked');
      const box = div('tc-check' + (selectMode.checked ? ' on' : ''), selectMode.checked ? icon('check') : null);
      card.appendChild(box);
      makeButtonLike(card, nameOf(tool) + '，' + t(selectMode.checked ? 'fav.checked' : 'fav.unchecked'));
      card.addEventListener('click', (e) => {
          const ev = e;
          ev.preventDefault();
          ev.stopPropagation();
          selectMode.onToggle(tool.id);
      });
      NODES.cards.push({ card, box, tool, nameOf });
      return card;
  }
  function persist(next) {
      const g = w();
      const api = g.api, CH = g.Channels;
      if (!api || !CH)
          return Promise.reject(new Error('api/Channels 缺失'));
      return api.invoke(CH.CHANNELS.STORE.SET, 'favorites', next);
  }
  function leaveCleanup() {
      const app = w().App;
      const v = app && app.state && app.state.view;
      if (v && v.type !== 'fav')
          resetBatch();
  }
  function appendDegraded(page, U) {
      if (U && typeof U.div === 'function') {
          page.appendChild(U.div('card', U.div('empty-tip', t('fav.empty'))));
      }
  }
  function appendFavContent(card, favs, known, U) {
      const bar = renderToolbar(NODES.visibleIds);
      if (bar)
          card.appendChild(bar);
      if (!favs.length) {
          card.appendChild(U.div('empty-tip', t(known.length ? 'fav.emptyHidden' : 'fav.empty')));
          return;
      }
      const grid = renderGrid(favs);
      card.appendChild(grid);
      const CD = w().CardDrag;
      if (CD && CD.attachFavorites && !batchOf().on)
          CD.attachFavorites(grid);
  }
  function renderFavPage(page, internals) {
      INTERNALS = internals;
      const U = ui();
      const B = logic();
      const app = w().App;
      const st = app && app.state;
      NODES = { cards: [], allBox: null, countEl: null, visibleIds: [] };
      if (!U || !B || !st) {
          appendDegraded(page, U);
          return;
      }
      const reg = w().Registry;
      const tv = w().toolVisible || (() => true);
      const known = (st.favorites || []).map((id) => (reg ? reg.get(id) : null)).filter((x) => Boolean(x));
      const favs = known.filter((x) => tv(x));
      const visibleIds = favs.map((x) => x.id);
      NODES.visibleIds = visibleIds;
      batchOf().selected = B.pruneSelection(batchOf().selected, visibleIds);
      if (app && typeof app.onCleanup === 'function')
          app.onCleanup(leaveCleanup);
      page.appendChild(renderHeader(favs.length));
      const card = U.div('card');
      appendFavContent(card, favs, known, U);
      page.appendChild(card);
  }

  return exports;
});
