/* 首页 / 面包屑 / 主题切换视图逻辑（从 js/app.js 拆出，纯渲染层模块）。
 * createAppViews(ctx) 注入宿主依赖；主题切换与面包屑保留原有行为。 */
(function (root) {
  'use strict';
  function createAppViews(ctx) {
    const { window, document, T, R, state, Prefs, div, h, icon, iconLg, makeButtonLike, toolVisible,
      openTool, showView, MD, MN, MI, TN, TD, isDangerTool, isDangerEnabled, highlightHit: _highlightHit,
      isEnterCommit, invoke, Channels, isDesktop, setThemeAttr, prefsFromBroadcast, toast,
      IS_STANDALONE, bootParams, getBreadcrumbEl } = ctx;
async function changeTheme(mode, origin) {
  const apply = async () => {
    try {
      await invoke(Channels.CHANNELS.STORE.SET, 'settings.theme', mode);
      prefsFromBroadcast.theme = false;
      if (isDesktop) {
        try {
          const isDark = await invoke(Channels.CHANNELS.APP.SET_THEME, mode);
          setThemeAttr(typeof isDark === 'boolean' ? (isDark ? 'dark' : 'light') : mode);
        } catch (e) { setThemeAttr(mode); }
      } else {
        setThemeAttr(mode);
      }
    } catch (e) {
      toast(T('app.themeFail', { err: window.api.errText(e) }), 'error');
    }
  };
  const supportsVT = typeof document.startViewTransition === 'function' && origin;
  if (!supportsVT) { await apply(); return; }
  try {
    const vt = document.startViewTransition(apply);
    await vt.ready.then(() => {
      const x = origin.x, y = origin.y;
      const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        { duration: 420, easing: 'ease-in-out', pseudoElement: '::view-transition-new(root)' }
      );
    }).catch(() => {});
    /* 等 apply 跑完再返回，设置页随后要读 store 校正选中态。 */
    await vt.updateCallbackDone.catch(() => {});
  } catch (e) { await apply(); }
}

function searchResultRow(t, q) {
  const mod = R.MODULES.find(m => m.id === t.module);
  const row = div('search-result');
  // 左栏（图标 + 名称 + 标记）与右栏（说明）分开：首页列表里十几个结果并排看，
  // 说明文字右对齐会被推到大老远，中间空出一大段，视觉上跟名称断开。
  // 拆成两栏后说明固定从同一 x 起排，像一张表，扫读快得多。
  const main = div('sr-main');
  main.appendChild(icon(t.icon));
  main.appendChild(h('span', { class: 'sr-name', html: _highlightHit(TN(t), q, window.ui.escapeHtml) }));
  if (isDangerTool(t.id)) main.appendChild(h('span', { class: 'sr-danger' }, isDangerEnabled(t.id) ? T('badge.danger') : T('badge.disabled')));
  main.appendChild(h('span', { class: 'sr-module' }, mod ? MN(mod) : ''));
  row.appendChild(main);
  row.appendChild(h('span', { class: 'sr-desc', title: TD(t) }, TD(t)));
  makeButtonLike(row, TN(t) + (mod ? '（' + MN(mod) + '）' : ''));
  if (window.LazyLib) window.LazyLib.attachPreload(row, t);
  return row;
}

function renderBreadcrumb() {
  if (!getBreadcrumbEl()) return;
  getBreadcrumbEl().innerHTML = '';
  const v = state.view;

  if (IS_STANDALONE) {
    const tb = R.get(bootParams.tool);
    getBreadcrumbEl().appendChild(div('bc-node bc-current', tb ? TN(tb) : bootParams.tool));
    return;
  }

  const trail = buildBreadcrumbTrail(v);
  trail.forEach((node, i) => appendCrumbNode(node, i, trail, v));
}

function buildBreadcrumbTrail(v) {
  const trail = [];
  trail.push({ text: T('nav.home'), go: () => showView({ type: 'home' }) });

  if (v.type === 'module') {
    const m = R.MODULES.find(x => x.id === v.moduleId);
    if (m) trail.push({ text: MN(m), go: () => showView({ type: 'module', moduleId: m.id }) });
  } else if (v.type === 'tool') {
    const t = R.get(v.toolId);
    const m = t && R.MODULES.find(x => x.id === t.module);
    /* 同上：模块和工具都查不到时，两个空节点会渲染成「首页 / /」。 */
    if (m) trail.push({ text: MN(m), go: () => showView({ type: 'module', moduleId: m.id }) });
    if (t) trail.push({ text: TN(t), go: null });   // 末级：go 由下面统一补成"上一级"
  } else if (v.type === 'fav') {
    trail.push({ text: T('nav.favorites'), go: null });
  } else if (v.type === 'settings') {
    trail.push({ text: T('settings.title'), go: null });
  } else if (v.type === 'about') {
    // 兼容旧路由：'about' 已并入设置
    trail.push({ text: T('settings.title'), go: () => showView({ type: 'settings' }) });
    trail.push({ text: T('settings.about'), go: null });
  }
  return trail;
}

function crumbGoFor(node, i, trail, v) {
  const last = i === trail.length - 1;
  const previous = i > 0 ? trail[i - 1] : null;
  let go = node.go || (last && previous ? previous.go : null);
  if (go && i === 0 && v.type === 'home') go = null;
  return { last, previous, go };
}

function appendCrumbNode(node, i, trail, v) {
  const { last, previous, go } = crumbGoFor(node, i, trail, v);
  if (i > 0) getBreadcrumbEl().appendChild(h('span', { class: 'bc-sep' }, '/'));
  const cls = 'bc-node' + (last ? ' bc-current' : '') + (go ? ' bc-link' : '');
  const title = go && last && previous ? T('nav.backTo', { name: previous.text }) : null;
  const el = h('span', {
    class: cls,
    title,
    onclick: go ? (e) => { e.preventDefault(); go(); } : null
  }, node.text);
  if (go) {
    el.setAttribute('role', 'link');
    el.setAttribute('tabindex', '0');
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); go(); }
    });
  }
  getBreadcrumbEl().appendChild(el);
}

function renderHome(page) {
  if (window.HolidayBanner) window.HolidayBanner.mount(page);
  else if (window.LazyLib) window.LazyLib.ensure('holidayBanner').then(() => {
    if (page.isConnected !== false && window.HolidayBanner) window.HolidayBanner.mount(page);
  }).catch(() => {});
  const hero = div('home-hero');
  const heroTop = div('home-hero-top');
  heroTop.appendChild(h('h1', null, T('app.name')));
  heroTop.appendChild(h('p', null, T('app.tagline', { n: (R.all ? R.all.length : 0) })));
  hero.appendChild(heroTop);

  const hs = div('home-search');
  hs.setAttribute('role', 'search');
  const inp = h('input', {
    class: 'hs-input',
    type: 'search',
    placeholder: T('search.placeholder'),
    autocomplete: 'off',
    spellcheck: 'false',
    'aria-label': T('search.aria'),
    'aria-describedby': 'hs-hint'
  });
  hs.appendChild(h('span', { class: 'hs-icon' }, icon('search', 'icon-lg')));
  hs.appendChild(inp);
  hs.appendChild(h('span', { class: 'hs-kbd', id: 'hs-hint' }, 'Ctrl K'));
  hero.appendChild(hs);

  // 搜索结果区：有输入时占据整页（分类卡片让位），无输入时隐藏
  const results = div('home-results');
  hero.appendChild(results);
  page.appendChild(hero);

  const browse = div('home-browse');
  const guideSlot = div('home-guide-slot');
  browse.appendChild(guideSlot);
  const HomeGuide = /** @type {any} */ (window).HomeGuide;
  if (HomeGuide) HomeGuide.mount(guideSlot);

  let hlIndex = -1;
  let current = [];
  let pointerMoved = false;
  let pointerMovedListener = null;
  const markPointerMoved = () => { pointerMoved = true; pointerMovedListener = null; };
  let lastQuery = null;
  function armPointerMoved() {
    if (pointerMovedListener) {
      window.removeEventListener('mousemove', pointerMovedListener);
    }
    pointerMovedListener = markPointerMoved;
    window.addEventListener('mousemove', markPointerMoved, { once: true, passive: true });
  }
  armPointerMoved();

  function renderResults() {
    const q = inp.value;
    lastQuery = q;
    results.innerHTML = '';
    hlIndex = -1;
    pointerMoved = false;
    armPointerMoved();
    current = q.trim() ? R.search(q).filter(toolVisible) : [];
    if (!q.trim()) {
      results.classList.remove('show');
      browse.classList.remove('hidden');
      return;
    }
    results.classList.add('show');
    browse.classList.add('hidden');

    if (!current.length) {
      results.appendChild(div('hs-empty',
        h('span', { class: 'hs-empty-icon' }, iconLg('search')),
        div('',
          div('hs-empty-title', T('search.empty', { q: q.trim() })),
          div('hs-empty-tip', T('search.emptyTip')))));
      return;
    }
    const head = div('hs-head',
      h('span', null, T('search.results', { n: current.length })),
      h('span', { class: 'hs-head-tip' }, T('search.hint')));
    results.appendChild(head);
    current.forEach((t, i) => {
      const row = searchResultRow(t, q);
      row.classList.add('hs-row');
      makeButtonLike(row);
      row.addEventListener('click', () => openTool(t.id));
      row.addEventListener('mouseenter', () => { if (pointerMoved) setHl(i, true); });
      results.appendChild(row);
    });
  }
  function setHl(i, fromMouse) {
    if (fromMouse && hlIndex >= 0) return;
    if (i === hlIndex && results.querySelectorAll('.hs-row.hl').length === 1) return;
    const rows = [...results.querySelectorAll('.hs-row')];
    hlIndex = i;
    rows.forEach((el, k) => el.classList.toggle('hl', k === i));
    if (rows[i]) rows[i].scrollIntoView({ block: 'nearest' });
  }
  function clearSearch() {
    inp.value = '';
    renderResults();
    inp.focus();
  }

  inp.addEventListener('input', window.ui.debounce(renderResults, 90));
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!current.length) return;
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setHl((hlIndex + step + current.length) % current.length);
    } else if (isEnterCommit(e)) {
      e.preventDefault();
      /* 见 lastQuery 的注释：把防抖里还没落地的输入先算进去，避免打开旧结果。 */
      if (inp.value !== lastQuery) renderResults();
      const t = current[hlIndex >= 0 ? hlIndex : 0];
      if (t) openTool(t.id);
    } else if (e.key === 'Escape') {
      if (inp.value) { e.preventDefault(); clearSearch(); }
      else inp.blur();
    }
  });

  /* ---- 浏览区（无搜索时显示）：最近使用 + 分类 ---- */
  const recentCap = Prefs.get('recentLimit');
  const recents = (recentCap > 0 ? state.recents.slice(0, recentCap) : [])
    .map(id => R.get(id)).filter(toolVisible);
  if (recents.length) {
    const card = div('card home-recent');
    card.appendChild(div('card-title', icon('clock'), T('home.recent')));
    card.appendChild(div('recent-row', ...recents.map(t => {
      const chip = div('recent-chip', icon(t.icon), h('span', null, TN(t)));
      makeButtonLike(chip, TN(t));
      chip.addEventListener('click', () => openTool(t.id));
      return chip;
    })));
    browse.appendChild(card);
  }

  // 分类卡片：保留，但改成紧凑条 —— 每行四列、只显示名称与数量，
  // 说明文字进 title，把纵向空间让给搜索。
  const sec = div('card');
  sec.appendChild(div('card-title', icon('grid'), T('home.categories')));
  sec.appendChild(div('home-cats', ...R.MODULES.map(m => {
    const count = R.byModule(m.id).filter(toolVisible).length;
    const c = div('home-cat');
    makeButtonLike(c);
    c.title = MD(m);
    c.appendChild(h('span', { class: 'hc-icon' }, iconLg(m.icon)));
    c.appendChild(h('span', { class: 'hc-name' }, MN(m)));
    c.appendChild(h('span', { class: 'hc-count' }, String(count)));
    const intro = MI(m);
    if (intro) {
      /* 只取第一句（到第一个句号/分号），再多会被两点截断省略号吃掉 */
      const first = String(intro).split(/[。；;]|\.[ ]/)[0];
      c.appendChild(h('span', { class: 'hc-intro' }, first));
    }
    c.addEventListener('click', () => showView({ type: 'module', moduleId: m.id }));
    return c;
  })));
  browse.appendChild(sec);
  page.appendChild(browse);

  renderResults();
}

    return { changeTheme, searchResultRow, renderBreadcrumb, renderHome };
  }
  root.AppViews = { create: createAppViews };
})(/** @type {any} */ (typeof window !== 'undefined' ? window : globalThis));
