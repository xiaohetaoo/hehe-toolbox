'use strict';
/* 收藏页批量管理的渲染层。
 *
 * ============ 为什么在 lib/ 而不是 app.js ============
 * js/app.js 有「巨型文件不再变长」的棘轮约束（基线 2850 行）。
 * 批量管理这套 UI 完整写进去是 155 行，直接把棘轮撞红
 * （实测 2843 → 3027）。规则要求拆，不是抬基线。
 *
 * ============ 依赖从哪来 ============
 * 大部分依赖本来就在 window 上，不需要 app.js 逐项列举：
 *   window.ui          ui.js 已导出 div/h/icon/iconLg/btn/makeButtonLike/
 *                      focusable/toast/confirmBox —— 全套都在
 *   window.i18n        T 就是 i18n.t 的包装（每次调用现取，跟随语言切换）
 *   window.Registry    工具注册表
 *   window.toolVisible 隐藏过滤
 *   window.App.state   favorites 与 favBatch
 *
 * 只有两个是 app.js 的内部闭包，必须注入：
 *   toolCard  卡片渲染（它依赖 state.favorites、CardMenu 等一串内部状态）
 *   onRender  整页重绘
 *
 * 所以 app.js 那边只剩「一行调用 + 一次注入」—— 把增量压到最小。
 *
 * ============ 可测性 ============
 * 全部依赖都能在 Node 里用假对象替掉（见 scripts/test-fav-batch-ui.js），
 * 不需要 Electron。
 *
 * ============ 2026-12-10：必须包 IIFE ============
 * 浏览器里所有 <script> 共享同一个全局词法作用域，两个文件都写
 * `const api = {...}` 就会抛 `Identifier 'api' has already been declared`，
 * 整个文件不执行 —— window.FavBatchUI 是 undefined，收藏页的批量入口
 * 整块消失，而 Node 侧的 require 测试全绿（模块作用域里不冲突）。
 * 与本项目其它 lib/ 模块（card-menu / sort-tools / settings-panel / tab-order）
 * 一致：整份包进 IIFE，只把 api 挂到全局。
 */

(function (root) {
'use strict';

/* app.js 注入的内部能力，缓存起来给 removeBulk 用 */
let INTERNALS = null;

/* 批量管理态：只存在于内存，切页不做特殊处理 —— 用户下次进来会看到
 * 普通收藏页，而不是还停在「一堆复选框」的编辑态里。
 *
 * 【为什么在这里而不是 App.state】它纯粹是这一个页面的 UI 状态，
 * 生命周期与渲染绑死；放进全局 state 会让「谁负责重置它」变成隐患
 * （实测踩过：切页后 selected 里留着上次的 id）。 */
let BATCH = { on: false, selected: [] };

/**
 * 当前这一帧渲染出来的选择态节点引用（每次 renderFavPage 清空重建）。
 *
 * 【为什么存引用而不是 querySelector】
 * 勾选时**不能整页重绘**：renderContent 会把 contentEl 清空、scrollTop 归零，
 * 30 个收藏时每勾一个就跳回页首、焦点丢失，aria-live 区域也被重建
 * （读屏收不到「已选 N 个」的播报）。所以勾选只做**原地同步**，
 * 需要的就是这些节点的引用。
 */
let NODES = { cards: [], allBox: null, countEl: null, visibleIds: [] };

/** 重置批量态（供测试与「退出管理」用） */
function resetBatch() { BATCH = { on: false, selected: [] }; }

/** window.* 上的公共依赖，每次现取（避免缓存了旧的 i18n）。
 *  @returns {any} 浏览器全局；Node 测试里可能是空对象 */
function w() {
  const g = typeof globalThis !== 'undefined' ? globalThis : null;
  return g || {};
}

/** 取 window.ui；缺失时返回 null（调用方降级） */
function ui() { return w().ui || null; }

/** 取当前文案函数。每次现取 —— 切语言后 i18n 会换成新的绑定。 */
function t(key, vars) {
  const i = w().i18n;
  return i && typeof i.t === 'function' ? i.t(key, vars) : key;
}

/** 取 B（纯逻辑）。缺失时渲染层不显示批量入口。 */
function logic() { return w().FavBatch || null; }

/** 取批量状态 */
function batchOf() {
  return BATCH;
}

/** 画头部：标题 + 批量管理开关 */
function renderHeader(favCount) {
  const U = ui();
  const { div, h, iconLg, btn } = U;
  const batch = batchOf();
  const right = div('th-actions');

  /* 只有两个以上可见收藏才显示批量入口 —— 一个的时候「批量」没意义。
   * 【但管理态下必须留着】用户可能刚把收藏删到只剩 1 个：按钮一消失，
   * 他就被锁在「一堆复选框」的编辑态里再也出不去（实测是这个状态）。 */
  if (favCount >= 2 || batch.on) {
    right.appendChild(btn(
      t(batch.on ? 'fav.manageDone' : 'fav.manage'),
      batch.on ? 'btn-primary btn-sm' : 'btn-secondary btn-sm',
      () => {
        batch.on = !batch.on;
        batch.selected = [];
        INTERNALS.onRender();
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

/**
 * 原地同步选择态（不重绘整页）。
 *
 * 【为什么不重绘】renderContent 会 `contentEl.innerHTML = ''` 且
 * `contentEl.scrollTop = 0`：收藏多的时候每勾一个就跳回页首，
 * 键盘焦点也没了；aria-live 的计数区被重建后读屏不再播报。
 */
function syncSelection() {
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
    /* 读屏名称要跟着变，否则勾了也听不出状态。 */
    n.card.setAttribute('aria-label',
      n.nameOf(n.tool) + '，' + t(on ? 'fav.checked' : 'fav.unchecked'));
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

/** 画批量工具栏；非管理态返回 null */
function renderToolbar(visibleIds) {
  const U = ui();
  const { div, icon, btn, makeButtonLike, focusable } = U;
  const B = logic();
  const batch = batchOf();
  if (!batch.on || !visibleIds.length) return null;

  const sel = batch.selected;
  const st = B.selectionState(visibleIds, sel);

  const bar = div('fav-batch-bar');

  /* 三态复选框。partial 用「减号」而不是「勾」——否则用户看不出
   * 「已经选了一部分」，会在以为没选的情况下点全选，结果变成全不选。 */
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
  /* 读屏要能听到「选了几个」，否则键盘用户全选之后没有任何反馈。 */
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

/** 切换某个 id 的选中状态 */
function toggleSelect(id) {
  const batch = batchOf();
  const i = batch.selected.indexOf(id);
  if (i >= 0) batch.selected.splice(i, 1); else batch.selected.push(id);
  syncSelection();
}

/** 点「取消收藏」：确认 → 移除 → 给撤销机会 */
async function requestRemove() {
  const U = ui();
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

/**
 * 批量取消收藏。
 *
 * 【为什么要撤销】收藏是用户自己攒的，一次删掉 20 个而没有回退手段风险太高。
 * 撤销用的快照是**删除前**的完整顺序，恢复时按原位置插回。
 *
 * 【写盘失败要回滚】先改 state 再写盘；失败就回滚成快照，
 * 否则界面显示已删、重启后又回来，用户会以为「删不掉」。
 *
 * @param {string[]} ids
 */
async function removeBulk(ids) {
  const U = ui();
  const B = logic();
  const st = w().App && w().App.state;
  if (!U || !B || !st || !ids || !ids.length) return;

  const snapshot = (st.favorites || []).slice();
  const next = B.removeIds(snapshot, ids);

  st.favorites = next;
  batchOf().selected = [];
  INTERNALS.onRender();

  try {
    await persist(next);
  } catch (e) {
    /* 锁的是：写盘失败后界面与磁盘不一致 —— 用户看到已删、重启又回来。 */
    st.favorites = snapshot;
    INTERNALS.onRender();
    U.toast(t('card.hideFailed') + (e && e.message ? e.message : e), 'error');
    return;
  }

  const n = ids.length;
  U.toast(t('fav.removedToast', { n }), 'success');
  /* 【撤销为什么用 confirmBox 而不是 toast 按钮】ui.toast 的第三参数是
   * 毫秒数，不支持附带动作；改公共签名会影响 30+ 处调用。
   * 而且「撤销」本身值得用户看清再决定，弹窗比一闪而过的 toast 合适。 */
  const undo = await U.confirmBox({
    title: t('fav.removeDone', { n }),
    message: t('fav.removeConfirmHint'),
    okText: t('fav.removeUndo'),
    cancelText: t('dialog.close'),
  });
  if (!undo) return;

  /* 按快照的**原位置**恢复，而不是插到最前面 —— 用户期望「恢复原样」。 */
  const back = B.restoreIds(st.favorites, snapshot, ids);
  st.favorites = back;
  INTERNALS.onRender();
  try { await persist(back); }
  catch (e2) {
    /* 【撤销写盘失败也要回滚】磁盘上仍是「已移除」的那一版，
     * 界面却显示成已恢复 —— 用户以为撤销成功了，重启后收藏又没了。
     * 所以回到 next（移除后的状态），让界面与磁盘一致。 */
    st.favorites = next;
    INTERNALS.onRender();
    U.toast(t('card.hideFailed') + (e2 && e2.message ? e2.message : e2), 'error');
  }
}

/** 画收藏网格 */
function renderGrid(favs) {
  const { div } = ui();
  const batch = batchOf();
  const sel = batch.selected;

  /* 逐卡算选中状态 —— 每张不同，不能在外面算一次复用。
   * 管理态隐藏星标：勾选框占的正是星标位置（右上角），两个都显示会重叠。 */
  return div('tool-grid', ...favs.map((x) => INTERNALS.toolCard(x, {
    showStar: !batch.on,
    selectMode: batch.on ? { checked: sel.indexOf(x.id) >= 0, onToggle: toggleSelect } : null,
  })));
}

/**
 * 给一张工具卡挂上「选择态」：右上角勾选框 + 点击切换选中。
 *
 * 【为什么在这里而不是 app.js 的 toolCard 里】这段逻辑有 18 行，
 * 留在 toolCard 会把 app.js 又撑过棘轮。做成装饰函数之后，
 * toolCard 那边只需要一行 `if (selectMode) return decorateCard(...)`。
 *
 * @param {HTMLElement} card
 * @param {object} tool  工具对象（需有 id、name）
 * @param {object} nameOf 取显示名的函数（英文界面要走 nameEn）
 * @param {{checked: boolean, onToggle: Function}} selectMode
 * @returns {HTMLElement}
 */
function decorateCard(card, tool, nameOf, selectMode) {
  const U = ui();
  const { div, icon, makeButtonLike } = U;

  card.classList.add('selectable');
  if (selectMode.checked) card.classList.add('checked');

  const box = div(
    'tc-check' + (selectMode.checked ? ' on' : ''),
    selectMode.checked ? icon('check') : null,
  );
  card.appendChild(box);

  /* 读屏名称必须带选中状态 —— 视觉的边框/勾选对读屏无效，
   * 键盘用户勾了哪些全靠记忆。 */
  makeButtonLike(card, nameOf(tool) + '，' + t(selectMode.checked ? 'fav.checked' : 'fav.unchecked'));

  card.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    selectMode.onToggle(tool.id);
  });

  /* 记下引用，勾选时原地同步用（见 syncSelection）。 */
  NODES.cards.push({ card, box, tool, nameOf });
  return card;
}

/** 写盘：window.api.invoke 与 window.Channels 都在全局上，不需要 app.js 注入。 */
function persist(next) {
  const g = w();
  const api = g.api, CH = g.Channels;
  if (!api || !CH) return Promise.reject(new Error('api/Channels 缺失'));
  return api.invoke(CH.CHANNELS.STORE.SET, 'favorites', next);
}

/**
 * 离开收藏页时的清理：批量态随页面一起作废。
 *
 * 【为什么需要】批量态是模块级的，切到别的页面再回来时它还在 ——
 * 用户会看到「一进来就是一堆复选框」，而且 selected 里可能留着
 * 上次的 id。app.js 的 renderContent 在每次渲染开头都会跑一遍
 * onCleanup 队列，而那时 state.view 已经是**新**视图了，
 * 所以这里能准确判断「是不是真的离开了收藏页」。
 */
function leaveCleanup() {
  const app = w().App;
  const v = app && app.state && app.state.view;
  if (v && v.type !== 'fav') resetBatch();
}

/**
 * 画整个收藏页。
 *
 * @param {HTMLElement} page  父节点
 * @param {object} internals  { toolCard, onRender }
 */
function renderFavPage(page, internals) {
  INTERNALS = internals;
  const U = ui();
  const B = logic();
  const st = w().App && w().App.state;
  /* 节点引用属于上一帧，先清掉再重建。 */
  NODES = { cards: [], allBox: null, countEl: null, visibleIds: [] };
  if (!U || !B || !st) {
    /* 降级：依赖缺失时给一句空态，而不是整页白屏。
     * 【注意不能写 `U.div && ...`】U 为 null 时访问 .div 就先抛了 ——
     * 必须先用 `U &&` 短路。 */
    if (U && typeof U.div === 'function') {
      page.appendChild(U.div('card', U.div('empty-tip', t('fav.empty'))));
    }
    return;
  }

  /* 目录里能取到的收藏（有些 id 对应的工具可能已在版本更新中被移除）。 */
  const reg = w().Registry;
  const tv = w().toolVisible || (() => true);
  const known = (st.favorites || []).map((id) => (reg ? reg.get(id) : null)).filter(Boolean);
  const favs = known.filter(tv);
  const visibleIds = favs.map((x) => x.id);
  NODES.visibleIds = visibleIds;

  /* 【每帧都要裁剪】用户可能在别的页面把某个收藏隐藏了，回来时那个 id
   * 已不可见。不裁的话「全选再移除」会删掉他看不到的项，而界面毫无提示。 */
  batchOf().selected = B.pruneSelection(batchOf().selected, visibleIds);

  /* 离开本页时退出管理态（app.js 每次渲染开头都会跑清理队列）。 */
  const app = w().App;
  if (app && typeof app.onCleanup === 'function') app.onCleanup(leaveCleanup);

  page.appendChild(renderHeader(favs.length));

  const card = U.div('card');
  const bar = renderToolbar(visibleIds);
  if (bar) card.appendChild(bar);
  if (favs.length) {
    const grid = renderGrid(favs);
    card.appendChild(grid);
    /* 【收藏页也支持拖拽排序】这套拖拽来自 js/card-drag.js 的
     * attachFavorites，原来在 app.js 的 renderFavPage 里挂。
     * 搬到 lib 时**必须一起搬**，否则收藏排序会静默失效 ——
     * 拆模块最容易丢的就是这类「末尾那几行副作用」。
     *
     * 管理态不挂：拖拽与「点卡片选中」在同一手势空间冲突，
     * 而且拖完顺序变了会让用户以为选中项也跟着动了。 */
    const CD = w().CardDrag;
    if (CD && CD.attachFavorites && !batchOf().on) CD.attachFavorites(grid);
  } else {
    card.appendChild(U.div('empty-tip', t(known.length ? 'fav.emptyHidden' : 'fav.empty')));
  }
  page.appendChild(card);
}

const api = { renderFavPage, removeBulk, toggleSelect, requestRemove, resetBatch, batchOf, decorateCard };

/* UMD 双环境导出：Node 走 module.exports（scripts/test-fav-batch-ui.js），
 * 浏览器挂 window.FavBatchUI（app.js 渲染收藏页时现取）。 */
if (typeof module === 'object' && module && module.exports) module.exports = api;
if (root) /** @type {any} */ (root).FavBatchUI = api;

})(typeof globalThis !== 'undefined' ? globalThis : this);