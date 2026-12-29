/* 收藏页批量管理渲染层（TypeScript 源）。 */
interface ClassListLike { add(c: string): void; remove(c: string): void }
interface Elm {
  classList: ClassListLike;
  appendChild(child: unknown): unknown;
  setAttribute(k: string, v: string): void;
  addEventListener(type: string, cb: (e: unknown) => void): void;
  innerHTML: string;
  textContent: string | null;
  childNodes: { length: number };
  style: Record<string, unknown>;
}
export interface FavTool { id: string; name?: string; nameEn?: string }
interface FavBatchLogic {
  selectionState: (ids: string[], selected: string[]) => string;
  toggleSelectAll: (ids: string[], selected: string[]) => string[];
  removeIds: (list: string[], ids: string[]) => string[];
  restoreIds: (list: string[], snapshot: string[], ids: string[]) => string[];
  pruneSelection: (selected: string[], ids: string[]) => string[];
}
interface UiLike {
  div: (cls?: unknown, ...children: unknown[]) => Elm;
  h: (tag: string, props?: Record<string, unknown> | null, ...children: unknown[]) => Elm;
  icon: (name: string) => unknown;
  iconLg: (name: string) => unknown;
  btn: (label: unknown, cls: string, onClick: (e?: unknown) => unknown, icon?: string) => Elm;
  makeButtonLike: (el: Elm, label: string) => void;
  focusable: (el: Elm) => void;
  toast: (msg: unknown, kind?: string, ms?: number) => void;
  confirmBox: (opts: { title?: unknown; message?: unknown; danger?: boolean; okText?: unknown; cancelText?: unknown }) => Promise<boolean>;
}
interface AppStateLike { favorites?: string[]; view?: { type?: string } }
interface RegistryLike { get: (id: string) => FavTool | null | undefined }
interface Globals {
  ui?: UiLike;
  i18n?: { t: (key: string, vars?: Record<string, unknown>) => string };
  FavBatch?: FavBatchLogic;
  App?: { state?: AppStateLike; onCleanup?: (fn: () => void) => void };
  api?: { invoke: (ch: string, ...args: unknown[]) => Promise<unknown> };
  Channels?: { CHANNELS: { STORE: { SET: string } } };
  Registry?: RegistryLike;
  toolVisible?: (t: FavTool) => unknown;
  CardDrag?: { attachFavorites?: (grid: Elm) => void };
}
interface BatchState { on: boolean; selected: string[] }
interface NodeRef { card: Elm; box: Elm; tool: FavTool; nameOf: (tool: FavTool) => string }
interface NodesState { cards: NodeRef[]; allBox: Elm | null; countEl: Elm | null; visibleIds: string[] }
interface Internals { toolCard: (tool: FavTool, opts: Record<string, unknown>) => unknown; onRender: () => void }
let INTERNALS: Internals | null = null;
let BATCH: BatchState = { on: false, selected: [] };
let NODES: NodesState = { cards: [], allBox: null, countEl: null, visibleIds: [] };
export function resetBatch(): void { BATCH = { on: false, selected: [] }; }
function w(): Globals {
  const g = typeof globalThis !== 'undefined' ? Object(globalThis) : null;
  return (g || {}) as unknown as Globals;
}
function ui(): UiLike | null { return w().ui || null; }
function t(key: string, vars?: Record<string, unknown>): string {
  const i = w().i18n;
  return i && typeof i.t === 'function' ? i.t(key, vars) : key;
}
function logic(): FavBatchLogic | null { return w().FavBatch || null; }
export function batchOf(): BatchState { return BATCH; }
function renderHeader(favCount: number): Elm {
  const U = ui() as UiLike;
  const { div, h, iconLg, btn } = U;
  const batch = batchOf();
  const right = div('th-actions');
  if (favCount >= 2 || batch.on) {
    right.appendChild(btn(
      t(batch.on ? 'fav.manageDone' : 'fav.manage'),
      batch.on ? 'btn-primary btn-sm' : 'btn-secondary btn-sm',
      () => {
        batch.on = !batch.on;
        batch.selected = [];
        (INTERNALS as Internals).onRender();
      },
      batch.on ? 'rotate' : 'star',
    ));
  }
  return div('tool-header',
    div('th-icon', iconLg('star')),
    div('',
      h('h2', null, t('nav.favorites')),
      h('div', { class: 'th-desc' }, t(batch.on ? 'fav.selectHint' : 'fav.desc'))),
    right);
}
function syncSelection(): void {
  const U = ui();
  const B = logic();
  if (!U || !B) return;
  const batch = batchOf();
  const sel = batch.selected;
  const ids = NODES.visibleIds;
  for (const n of NODES.cards) {
    const on = sel.indexOf(n.tool.id) >= 0;
    if (on) n.card.classList.add('checked'); else n.card.classList.remove('checked');
    if (on) n.box.classList.add('on'); else n.box.classList.remove('on');
    n.box.innerHTML = '';
    if (on) n.box.appendChild(U.icon('check'));
    n.card.setAttribute('aria-label', n.nameOf(n.tool) + '，' + t(on ? 'fav.checked' : 'fav.unchecked'));
  }
  const allBox = NODES.allBox;
  if (allBox) {
    const st = B.selectionState(ids, sel);
    allBox.classList.remove('on');
    allBox.classList.remove('partial');
    if (st === 'all') allBox.classList.add('on');
    else if (st === 'partial') allBox.classList.add('partial');
    allBox.innerHTML = '';
    if (st === 'all') allBox.appendChild(U.icon('check'));
    else if (st === 'partial') allBox.appendChild(U.icon('minus'));
  }
  if (NODES.countEl) {
    NODES.countEl.textContent = sel.length ? t('fav.selected', { n: sel.length }) : t('fav.selectedNone');
  }
}
function renderToolbar(visibleIds: string[]): Elm | null {
  const U = ui() as UiLike;
  const { div, icon, btn, makeButtonLike, focusable } = U;
  const B = logic() as FavBatchLogic;
  const batch = batchOf();
  if (!batch.on || !visibleIds.length) return null;
  const sel = batch.selected;
  const st = B.selectionState(visibleIds, sel);
  const bar = div('fav-batch-bar');
  const allBox = div(
    'fav-batch-checkbox' + (st === 'all' ? ' on' : (st === 'partial' ? ' partial' : '')),
    st === 'all' ? icon('check') : (st === 'partial' ? icon('minus') : null),
  );
  makeButtonLike(allBox, t('fav.selectAll'));
  focusable(allBox);
  allBox.addEventListener('click', () => {
    batch.selected = B.toggleSelectAll(visibleIds, batch.selected);
    syncSelection();
  });
  const countEl = div('fav-batch-count',
    sel.length ? t('fav.selected', { n: sel.length }) : t('fav.selectedNone'));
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
export function toggleSelect(id: string): void {
  const batch = batchOf();
  const i = batch.selected.indexOf(id);
  if (i >= 0) batch.selected.splice(i, 1); else batch.selected.push(id);
  syncSelection();
}
export async function requestRemove(): Promise<void> {
  const U = ui() as UiLike;
  const batch = batchOf();
  const sel = batch.selected.slice();
  if (!sel.length) { U.toast(t('fav.selectNone'), 'warn'); return; }
  const ok = await U.confirmBox({
    title: t('fav.removeConfirm', { n: sel.length }),
    message: t('fav.removeConfirmHint'),
    danger: true,
    okText: t('fav.remove'),
  });
  if (ok) await removeBulk(sel);
}
export async function removeBulk(ids?: string[]): Promise<void> {
  const U = ui();
  const B = logic();
  const app = w().App;
  const st = app && app.state;
  if (!U || !B || !st || !ids || !ids.length) return;
  const snapshot = (st.favorites || []).slice();
  const next = B.removeIds(snapshot, ids);
  st.favorites = next;
  batchOf().selected = [];
  (INTERNALS as Internals).onRender();
  try {
    await persist(next);
  } catch (e) {
    st.favorites = snapshot;
    (INTERNALS as Internals).onRender();
    U.toast(t('card.hideFailed') + (e && (e as { message?: unknown }).message ? String((e as { message?: unknown }).message) : String(e)), 'error');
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
  if (!undo) return;
  const back = B.restoreIds(st.favorites, snapshot, ids);
  st.favorites = back;
  (INTERNALS as Internals).onRender();
  try { await persist(back); }
  catch (e2) {
    st.favorites = next;
    (INTERNALS as Internals).onRender();
    U.toast(t('card.hideFailed') + (e2 && (e2 as { message?: unknown }).message ? String((e2 as { message?: unknown }).message) : String(e2)), 'error');
  }
}
function renderGrid(favs: FavTool[]): Elm {
  const { div } = ui() as UiLike;
  const batch = batchOf();
  const sel = batch.selected;
  return div('tool-grid', ...favs.map((x) => (INTERNALS as Internals).toolCard(x, {
    showStar: !batch.on,
    selectMode: batch.on ? { checked: sel.indexOf(x.id) >= 0, onToggle: toggleSelect } : null,
  })));
}
export function decorateCard(card: Elm, tool: FavTool, nameOf: (t: FavTool) => string, selectMode: { checked: boolean; onToggle: (id: string) => void }): Elm {
  const U = ui() as UiLike;
  const { div, icon, makeButtonLike } = U;
  card.classList.add('selectable');
  if (selectMode.checked) card.classList.add('checked');
  const box = div(
    'tc-check' + (selectMode.checked ? ' on' : ''),
    selectMode.checked ? icon('check') : null,
  );
  card.appendChild(box);
  makeButtonLike(card, nameOf(tool) + '，' + t(selectMode.checked ? 'fav.checked' : 'fav.unchecked'));
  card.addEventListener('click', (e) => {
    const ev = e as { preventDefault(): void; stopPropagation(): void };
    ev.preventDefault();
    ev.stopPropagation();
    selectMode.onToggle(tool.id);
  });
  NODES.cards.push({ card, box, tool, nameOf });
  return card;
}
function persist(next: string[]): Promise<unknown> {
  const g = w();
  const api = g.api, CH = g.Channels;
  if (!api || !CH) return Promise.reject(new Error('api/Channels 缺失'));
  return api.invoke(CH.CHANNELS.STORE.SET, 'favorites', next);
}
function leaveCleanup(): void {
  const app = w().App;
  const v = app && app.state && app.state.view;
  if (v && v.type !== 'fav') resetBatch();
}
function appendDegraded(page: Elm, U: UiLike | null): void {
  if (U && typeof U.div === 'function') {
    page.appendChild(U.div('card', U.div('empty-tip', t('fav.empty'))));
  }
}
function appendFavContent(card: Elm, favs: FavTool[], known: FavTool[], U: UiLike): void {
  const bar = renderToolbar(NODES.visibleIds);
  if (bar) card.appendChild(bar);
  if (!favs.length) {
    card.appendChild(U.div('empty-tip', t(known.length ? 'fav.emptyHidden' : 'fav.empty')));
    return;
  }
  const grid = renderGrid(favs);
  card.appendChild(grid);
  const CD = w().CardDrag;
  if (CD && CD.attachFavorites && !batchOf().on) CD.attachFavorites(grid);
}
export function renderFavPage(page: Elm, internals: Internals): void {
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
  const known = (st.favorites || []).map((id) => (reg ? reg.get(id) : null)).filter((x): x is FavTool => Boolean(x));
  const favs = known.filter((x) => tv(x));
  const visibleIds = favs.map((x) => x.id);
  NODES.visibleIds = visibleIds;
  batchOf().selected = B.pruneSelection(batchOf().selected, visibleIds);
  if (app && typeof app.onCleanup === 'function') app.onCleanup(leaveCleanup);
  page.appendChild(renderHeader(favs.length));
  const card = U.div('card');
  appendFavContent(card, favs, known, U);
  page.appendChild(card);
}