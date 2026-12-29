'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["HomeGuide"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.MAX_VIEWS = exports.KEY = void 0;
  exports.normalize = normalize;
  exports.shouldShow = shouldShow;
  exports.afterView = afterView;
  exports.markDone = markDone;
  exports.hasUsage = hasUsage;
  exports.steps = steps;
  exports.build = build;
  exports.mount = mount;
  exports.KEY = 'onboard.homeGuide';
  exports.MAX_VIEWS = 3;
  function normalize(raw) {
      const r = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null);
      if (!r)
          return { views: 0, done: false };
      const views = Number.isFinite(r.views) && Number(r.views) > 0 ? Math.floor(Number(r.views)) : 0;
      return { views, done: r.done === true };
  }
  function shouldShow(raw) {
      const r = normalize(raw);
      return !r.done && r.views < exports.MAX_VIEWS;
  }
  function afterView(raw) {
      const r = normalize(raw);
      return { views: Math.min(r.views + 1, exports.MAX_VIEWS), done: r.done };
  }
  function markDone(raw) {
      const r = normalize(raw);
      return { views: r.views, done: true };
  }
  function hasUsage(recents, favorites) {
      return (Array.isArray(recents) && recents.length > 0) || (Array.isArray(favorites) && favorites.length > 0);
  }
  function steps(T) {
      return [
          { icon: 'search', title: T('home.guideSearchTitle'), desc: T('home.guideSearchDesc') },
          { icon: 'upload', title: T('home.guideDropTitle'), desc: T('home.guideDropDesc') },
          { icon: 'star', title: T('home.guideKeepTitle'), desc: T('home.guideKeepDesc') },
      ];
  }
  function build(env) {
      const { ui, T, onDismiss, onOpenGuide, onOpenHistory, onOpenHidden } = env;
      const { div, h, btn, icon } = ui;
      const card = div('card home-guide');
      if (card && typeof card.setAttribute === 'function') {
          card.setAttribute('role', 'region');
          card.setAttribute('aria-label', T('home.guideTitle'));
      }
      const head = div('home-guide-head', h('span', { class: 'home-guide-title' }, icon('help', 'icon-lg'), h('span', null, T('home.guideTitle'))));
      card.appendChild(head);
      const grid = div('home-guide-grid');
      for (const it of steps(T)) {
          grid.appendChild(div('home-guide-item', h('span', { class: 'home-guide-ico' }, icon(it.icon)), div('home-guide-item-body', div('home-guide-item-title', it.title), div('home-guide-item-desc', it.desc))));
      }
      card.appendChild(grid);
      const foot = div('home-guide-foot');
      const link = (label, fn) => h('button', { type: 'button', class: 'home-guide-link', onclick: () => { if (fn)
              fn(); } }, label);
      const undoText = h('span', { class: 'home-guide-undo-text' }, T('home.guideUndoPrefix'), link(T('home.guideUndoHistory'), onOpenHistory), T('home.guideUndoMid'), link(T('home.guideUndoHidden'), onOpenHidden), T('home.guideUndoSuffix'));
      foot.appendChild(div('home-guide-undo', icon('rotate'), undoText));
      const actions = div('home-guide-actions', btn(T('home.guideOpen'), 'btn-sm btn-secondary', () => { if (onOpenGuide)
          onOpenGuide(); }, 'help'), btn(T('home.guideDismiss'), 'btn-sm btn-primary', () => { if (onDismiss)
          onDismiss(); }, 'check'));
      foot.appendChild(actions);
      card.appendChild(foot);
      return card;
  }
  const session = { checked: false, visible: false, dismissed: false, slot: null, record: { views: 0, done: false } };
  let envCache = null;
  function win() { return Object(window); }
  function invokeGet(key, fallback) {
      const w = win();
      const api = w.api;
      const ch = w.Channels && w.Channels.CHANNELS;
      if (!api || !ch)
          return null;
      return api.invoke(ch.STORE.GET, key, fallback);
  }
  function invokeSet(rec) {
      const w = win();
      const api = w.api;
      const ch = w.Channels && w.Channels.CHANNELS;
      if (!api || !ch)
          return;
      try {
          api.invoke(ch.STORE.SET, exports.KEY, rec).catch(() => { });
      }
      catch (e) { /* 写盘失败不阻断当前会话隐藏 */ }
  }
  function openGuide() {
      const w = win();
      const show = () => { if (w.Onboarding && typeof w.Onboarding.show === 'function')
          w.Onboarding.show(); };
      if (w.LazyLib && typeof w.LazyLib.ensure === 'function')
          w.LazyLib.ensure('onboarding').then(show).catch(() => { });
      else
          show();
  }
  function openHistory() {
      const w = win();
      if (w.App && typeof w.App.openTool === 'function')
          w.App.openTool('op-history');
  }
  function openHidden() {
      const w = win();
      if (w.App && typeof w.App.showView === 'function')
          w.App.showView({ type: 'settings', section: 'hidden' });
  }
  function makeEnv() {
      const w = win();
      const ui = w.ui;
      const T = (k, vars) => (w.i18n ? w.i18n.t(k, vars) : k);
      return {
          ui, T, onOpenGuide: openGuide, onOpenHistory: openHistory, onOpenHidden: openHidden,
          onDismiss() {
              session.visible = false;
              session.dismissed = true;
              const rec = markDone(session.record);
              session.record = rec;
              invokeSet(rec);
              const slot = session.slot;
              const old = slot && typeof slot.querySelector === 'function' ? slot.querySelector('.home-guide') : null;
              if (old && typeof old.remove === 'function')
                  old.remove();
          },
      };
  }
  function appendToSlot(slot) {
      if (!slot || session.dismissed)
          return;
      if (!envCache)
          envCache = makeEnv();
      const card = build(envCache);
      if (typeof slot.appendChild === 'function')
          slot.appendChild(card);
  }
  function mount(slot) {
      if (!slot)
          return;
      session.slot = slot;
      if (session.dismissed)
          return;
      if (session.checked) {
          if (session.visible)
              appendToSlot(slot);
          return;
      }
      session.checked = true;
      const got = invokeGet(exports.KEY, null);
      const recGot = invokeGet('recents', []);
      const favGot = invokeGet('favorites', []);
      if (!got)
          return;
      Promise.all([got, recGot || Promise.resolve([]), favGot || Promise.resolve([])]).then(([raw, recents, favorites]) => {
          session.record = normalize(raw);
          if (!shouldShow(session.record) || session.dismissed)
              return;
          if (hasUsage(recents, favorites)) {
              session.record = markDone(session.record);
              invokeSet(session.record);
              return;
          }
          session.record = afterView(session.record);
          session.visible = true;
          invokeSet(session.record);
          const target = session.slot;
          if (!target || target.isConnected === false)
              return;
          appendToSlot(target);
      }).catch(() => { });
  }

  return exports;
});
