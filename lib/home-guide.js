'use strict';
/* 首页新手引导卡（只在前几次启动出现）。
 *
 * ============ 为什么放在首页而不是弹窗 ============
 * 新手引导弹窗默认不自动弹（用户要求保留在设置里手动查看）。但收藏、Ctrl+K、
 * 输入中转站、误操作撤回这些入口分散在侧栏/顶栏/设置里，第一次用的人不容易发现。
 * 首页卡片不遮挡操作，前三次启动（onboard.homeGuide.views < 3）出现，点「知道了」
 * 立即停止；之后再要看可在「设置 → 关于 → 查看引导」或 Ctrl+K 搜「新手引导」。
 * 老用户（已有最近使用或收藏记录）直接标记完成，不再重复展示「刚开始用」。
 * 底部撤回说明里的两个入口可点击：操作记录与撤销、设置 → 隐藏的卡片。
 *
 * ============ 状态 ============
 * onboard.homeGuide = { views: number, done: boolean }。
 * 每次启动只计数一次（mount 在本次页面会话里只读一次 store），同一会话回到首页
 * 仍显示（未点知道了且还没超次数），不会重复累加次数。
 */
(function () {
  const KEY = 'onboard.homeGuide';
  const MAX_VIEWS = 3;

  function normalize(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { views: 0, done: false };
    const views = Number.isFinite(raw.views) && raw.views > 0 ? Math.floor(raw.views) : 0;
    return { views, done: raw.done === true };
  }

  function shouldShow(raw) {
    const r = normalize(raw);
    return !r.done && r.views < MAX_VIEWS;
  }

  function afterView(raw) {
    const r = normalize(raw);
    return { views: Math.min(r.views + 1, MAX_VIEWS), done: r.done };
  }

  function markDone(raw) {
    const r = normalize(raw);
    return { views: r.views, done: true };
  }

  /** 已有最近使用或收藏记录 = 不是第一次用，不展示新手卡。 */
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

  /** 用注入的 ui/T/回调构建卡片；Node 单测可传假实现，浏览器由 mount 走真实 ui。 */
  function build(env) {
    const { ui, T, onDismiss, onOpenGuide, onOpenHistory, onOpenHidden } = env;
    const { div, h, btn, icon } = ui;
    const card = div('card home-guide');
    if (card && typeof card.setAttribute === 'function') {
      card.setAttribute('role', 'region');
      card.setAttribute('aria-label', T('home.guideTitle'));
    }
    const head = div('home-guide-head',
      h('span', { class: 'home-guide-title' }, icon('help', 'icon-lg'), h('span', null, T('home.guideTitle'))));
    card.appendChild(head);

    const grid = div('home-guide-grid');
    for (const it of steps(T)) {
      grid.appendChild(div('home-guide-item',
        h('span', { class: 'home-guide-ico' }, icon(it.icon)),
        div('home-guide-item-body',
          div('home-guide-item-title', it.title),
          div('home-guide-item-desc', it.desc))));
    }
    card.appendChild(grid);

    const foot = div('home-guide-foot');
    const link = (label, fn) => h('button', { type: 'button', class: 'home-guide-link', onclick: () => { if (fn) fn(); } }, label);
    const undoText = h('span', { class: 'home-guide-undo-text' },
      T('home.guideUndoPrefix'),
      link(T('home.guideUndoHistory'), onOpenHistory),
      T('home.guideUndoMid'),
      link(T('home.guideUndoHidden'), onOpenHidden),
      T('home.guideUndoSuffix'));
    foot.appendChild(div('home-guide-undo', icon('rotate'), undoText));
    const actions = div('home-guide-actions',
      btn(T('home.guideOpen'), 'btn-sm btn-secondary', () => { if (onOpenGuide) onOpenGuide(); }, 'help'),
      btn(T('home.guideDismiss'), 'btn-sm btn-primary', () => { if (onDismiss) onDismiss(); }, 'check'));
    foot.appendChild(actions);
    card.appendChild(foot);
    return card;
  }

  const session = { checked: false, visible: false, dismissed: false, slot: null, record: { views: 0, done: false } };
  let envCache = null;

  function win() { return /** @type {any} */ (window); }

  function invokeGet(key, fallback) {
    const w = win();
    const api = w.api;
    const ch = w.Channels && w.Channels.CHANNELS;
    if (!api || !ch) return null;
    return api.invoke(ch.STORE.GET, key, fallback);
  }

  function invokeSet(rec) {
    const w = win();
    const api = w.api;
    const ch = w.Channels && w.Channels.CHANNELS;
    if (!api || !ch) return;
    try { api.invoke(ch.STORE.SET, KEY, rec).catch(() => {}); } catch (e) { /* 写盘失败不阻断当前会话隐藏 */ }
  }

  function openGuide() {
    const w = win();
    const show = () => { if (w.Onboarding && typeof w.Onboarding.show === 'function') w.Onboarding.show(); };
    if (w.LazyLib && typeof w.LazyLib.ensure === 'function') {
      w.LazyLib.ensure('onboarding').then(show).catch(() => {});
    } else {
      show();
    }
  }

  function openHistory() {
    const w = win();
    if (w.App && typeof w.App.openTool === 'function') w.App.openTool('op-history');
  }

  function openHidden() {
    const w = win();
    if (w.App && typeof w.App.showView === 'function') w.App.showView({ type: 'settings', section: 'hidden' });
  }

  function makeEnv() {
    const w = win();
    const ui = w.ui;
    const T = (k) => (w.i18n ? w.i18n.t(k) : k);
    return {
      ui,
      T,
      onOpenGuide: openGuide,
      onOpenHistory: openHistory,
      onOpenHidden: openHidden,
      onDismiss() {
        session.visible = false;
        session.dismissed = true;
        const rec = markDone(session.record);
        session.record = rec;
        invokeSet(rec);
        const slot = session.slot;
        const old = slot && typeof slot.querySelector === 'function' ? slot.querySelector('.home-guide') : null;
        if (old && typeof old.remove === 'function') old.remove();
      },
    };
  }

  function appendToSlot(slot) {
    if (!slot || session.dismissed) return;
    if (!envCache) envCache = makeEnv();
    const card = build(envCache);
    if (typeof slot.appendChild === 'function') slot.appendChild(card);
  }

  /** 在首页 browse 区预留的空槽里挂载；每次页面会话只读一次 store、计数一次。 */
  function mount(slot) {
    if (!slot) return;
    session.slot = slot;
    if (session.dismissed) return;
    if (session.checked) {
      if (session.visible) appendToSlot(slot);
      return;
    }
    session.checked = true;
    const got = invokeGet(KEY, null);
    const recGot = invokeGet('recents', []);
    const favGot = invokeGet('favorites', []);
    if (!got || typeof got.then !== 'function') return;
    Promise.all([
      got,
      recGot && typeof recGot.then === 'function' ? recGot : Promise.resolve([]),
      favGot && typeof favGot.then === 'function' ? favGot : Promise.resolve([]),
    ]).then(([raw, recents, favorites]) => {
      session.record = normalize(raw);
      if (!shouldShow(session.record) || session.dismissed) return;
      if (hasUsage(recents, favorites)) {
        session.record = markDone(session.record);
        invokeSet(session.record);
        return;
      }
      session.record = afterView(session.record);
      session.visible = true;
      invokeSet(session.record);
      const target = session.slot;
      if (!target || target.isConnected === false) return;
      appendToSlot(target);
    }).catch(() => {});
  }

  const api = { KEY, MAX_VIEWS, normalize, shouldShow, afterView, markDone, hasUsage, steps, build, mount };
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (typeof globalThis !== 'undefined') globalThis.HomeGuide = api;
})();