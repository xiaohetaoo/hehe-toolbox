/* 首页新手引导卡（TypeScript 源）。 */
export interface GuideRecord { views: number; done: boolean }
export interface GuideStep { icon: string; title: string; desc: string }
export interface ElLike {
  appendChild(child: unknown): unknown;
  setAttribute?(name: string, value: string): void;
  querySelector?(sel: string): { remove?: () => void } | null;
  isConnected?: boolean;
}
export interface UiLike {
  div(cls: string, ...children: unknown[]): ElLike;
  h(tag: string, attrs: Record<string, unknown> | null, ...children: unknown[]): ElLike;
  btn(label: string, cls: string, onClick: () => void, icon?: string): ElLike;
  icon(name: string, cls?: string): unknown;
}
export type TranslateFn = (key: string, vars?: Record<string, unknown>) => string;
export interface GuideEnv {
  ui: UiLike;
  T: TranslateFn;
  onDismiss?: () => void;
  onOpenGuide?: () => void;
  onOpenHistory?: () => void;
  onOpenHidden?: () => void;
}
interface ChannelsBag { STORE: { GET: string; SET: string } }
interface HomeGuideWindow {
  api?: { invoke: (channel: string, ...args: unknown[]) => Promise<unknown> };
  Channels?: { CHANNELS: ChannelsBag };
  i18n?: { t: TranslateFn };
  ui: UiLike;
  Onboarding?: { show?: () => void };
  LazyLib?: { ensure: (name: string) => Promise<unknown> };
  App?: { openTool?: (id: string) => void; showView?: (view: { type: string; section?: string }) => void };
}

export const KEY = 'onboard.homeGuide';
export const MAX_VIEWS = 3;

export function normalize(raw: unknown): GuideRecord {
  const r = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null) as { views?: unknown; done?: unknown } | null;
  if (!r) return { views: 0, done: false };
  const views = Number.isFinite(r.views) && Number(r.views) > 0 ? Math.floor(Number(r.views)) : 0;
  return { views, done: r.done === true };
}
export function shouldShow(raw: unknown): boolean {
  const r = normalize(raw);
  return !r.done && r.views < MAX_VIEWS;
}
export function afterView(raw: unknown): GuideRecord {
  const r = normalize(raw);
  return { views: Math.min(r.views + 1, MAX_VIEWS), done: r.done };
}
export function markDone(raw: unknown): GuideRecord {
  const r = normalize(raw);
  return { views: r.views, done: true };
}
export function hasUsage(recents: unknown, favorites: unknown): boolean {
  return (Array.isArray(recents) && recents.length > 0) || (Array.isArray(favorites) && favorites.length > 0);
}
export function steps(T: TranslateFn): GuideStep[] {
  return [
    { icon: 'search', title: T('home.guideSearchTitle'), desc: T('home.guideSearchDesc') },
    { icon: 'upload', title: T('home.guideDropTitle'), desc: T('home.guideDropDesc') },
    { icon: 'star', title: T('home.guideKeepTitle'), desc: T('home.guideKeepDesc') },
  ];
}
export function build(env: GuideEnv): ElLike {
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
  const link = (label: string, fn?: () => void) => h('button', { type: 'button', class: 'home-guide-link', onclick: () => { if (fn) fn(); } }, label);
  const undoText = h('span', { class: 'home-guide-undo-text' }, T('home.guideUndoPrefix'), link(T('home.guideUndoHistory'), onOpenHistory), T('home.guideUndoMid'), link(T('home.guideUndoHidden'), onOpenHidden), T('home.guideUndoSuffix'));
  foot.appendChild(div('home-guide-undo', icon('rotate'), undoText));
  const actions = div('home-guide-actions', btn(T('home.guideOpen'), 'btn-sm btn-secondary', () => { if (onOpenGuide) onOpenGuide(); }, 'help'), btn(T('home.guideDismiss'), 'btn-sm btn-primary', () => { if (onDismiss) onDismiss(); }, 'check'));
  foot.appendChild(actions);
  card.appendChild(foot);
  return card;
}

interface GuideSession { checked: boolean; visible: boolean; dismissed: boolean; slot: ElLike | null; record: GuideRecord }
const session: GuideSession = { checked: false, visible: false, dismissed: false, slot: null, record: { views: 0, done: false } };
let envCache: GuideEnv | null = null;

function win(): HomeGuideWindow { return Object(window) as unknown as HomeGuideWindow; }
function invokeGet(key: string, fallback: unknown): Promise<unknown> | null {
  const w = win();
  const api = w.api;
  const ch = w.Channels && w.Channels.CHANNELS;
  if (!api || !ch) return null;
  return api.invoke(ch.STORE.GET, key, fallback);
}
function invokeSet(rec: GuideRecord): void {
  const w = win();
  const api = w.api;
  const ch = w.Channels && w.Channels.CHANNELS;
  if (!api || !ch) return;
  try { api.invoke(ch.STORE.SET, KEY, rec).catch(() => {}); } catch (e) { /* 写盘失败不阻断当前会话隐藏 */ }
}
function openGuide(): void {
  const w = win();
  const show = () => { if (w.Onboarding && typeof w.Onboarding.show === 'function') w.Onboarding.show(); };
  if (w.LazyLib && typeof w.LazyLib.ensure === 'function') w.LazyLib.ensure('onboarding').then(show).catch(() => {});
  else show();
}
function openHistory(): void {
  const w = win();
  if (w.App && typeof w.App.openTool === 'function') w.App.openTool('op-history');
}
function openHidden(): void {
  const w = win();
  if (w.App && typeof w.App.showView === 'function') w.App.showView({ type: 'settings', section: 'hidden' });
}
function makeEnv(): GuideEnv {
  const w = win();
  const ui = w.ui;
  const T: TranslateFn = (k, vars) => (w.i18n ? w.i18n.t(k, vars) : k);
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
      if (old && typeof old.remove === 'function') old.remove();
    },
  };
}
function appendToSlot(slot: ElLike): void {
  if (!slot || session.dismissed) return;
  if (!envCache) envCache = makeEnv();
  const card = build(envCache);
  if (typeof slot.appendChild === 'function') slot.appendChild(card);
}

export function mount(slot: ElLike | null | undefined): void {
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
  if (!got) return;
  Promise.all([got, recGot || Promise.resolve([]), favGot || Promise.resolve([])]).then(([raw, recents, favorites]) => {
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
