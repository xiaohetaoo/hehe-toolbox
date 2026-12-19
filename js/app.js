/* 应用外壳：导航、标签页、搜索、首页、状态栏、设置 */
(function () {
  const Channels = window.Channels;   // IPC 通道名常量（见 lib/channels.js）
  const { h, div, icon, iconLg, toast, confirmBox, switchEl, fmtBytes, btn, makeButtonLike, focusable } = window.ui;
  const { invoke, on, isDesktop } = window.api;
  const R = window.Registry;
  /* 卡片说明 / 隐藏模块（lib/card-menu.js）挂的两个全局。写成 any 是为了不让 tsc 新增
   * 「Window 上没有 CardMenu」的噪音（应用层基线 2438 条，一条都不能多）；toolVisible 缺失时退化成「全部可见」。 */
  const CardMenu = /** @type {any} */ (window).CardMenu, toolVisible = /** @type {any} */ (window).toolVisible || ((t) => !!t);
  /* 卡片顺序模型：完整顺序含隐藏项，渲染时再过滤；CardLayout 缺失时保留旧路径。 */
  const CardLayout = /** @type {any} */ (window).CardLayout || null;
  const CardGrid = /** @type {any} */ (window).CardGrid || null;
  const KeepAlivePolicy = /** @type {any} */ (window).KeepAlivePolicy || null;
  const canKeepAlive = (v) => (KeepAlivePolicy ? KeepAlivePolicy.shouldKeepAlive(v) : !!(v && v.type === 'tool' && v.toolId));
  /* 取词：外壳文案统一走 i18n；工具正文走 js/tools/i18n.js 的 TT。
     用简写 T 是为了让下面几百处调用不至于被 `window.i18n.t(...)` 撑得太长。 */
  const T = (k, v) => (window.i18n ? window.i18n.t(k, v) : k);
  const MN = (m) => (R.modName ? R.modName(m) : (m && m.name) || '');
  const MD = (m) => (R.modDesc ? R.modDesc(m) : (m && m.desc) || '');
  /* 分类介绍（比 desc 长）。R.modIntro 自带语言选择与缺省回退。 */
  const MI = (m) => (R.modIntro ? R.modIntro(m) : (m && m.desc) || '');
  /* 工具名/工具副标题的双语取值。与 MN/MD 同一套约定：英文缺失时回退中文。 */
  const TN = (t) => (R.toolName ? R.toolName(t) : (t && t.name) || '');
  const TD = (t) => (R.toolDesc ? R.toolDesc(t) : (t && t.desc) || '');
  let lang = 'zh';
  const state = {
    favorites: [], recents: [],
    tabs: [],            // 打开的工具 id 列表
    view: { type: 'home' },
    collapsed: false,
    /* hotkeys：用户自定义的快捷键（来自 STORE 的 settings.hotkeys）。
     * 启动时读一次缓存到这里，onDocKey 是热路径每按一次键都要读，
     * 不能每次都走 IPC。设置页改完会同步更新这个字段。 */
    hotkeys: {},
    /* 各模块的工具卡片自定义顺序：{ 模块id: [工具id...] }。
     * 空对象表示全部按默认序（中文按拼音首字母 / 英文按字母）。 */
    toolOrder: {}
  };
  /* ============ 高危功能 ============
     dangerousCaps: 已开启的高危能力 id 列表（来自主进程）
     toolDanger:    工具 id → { caps, enabled }，用于把高危工具卡片标红 */
  /* eslint-disable-next-line no-unused-vars -- dangerousCaps 是「先声明、按条件赋值」的写法：它在某些分支里被赋值，静态分析看不到所有分支的读取路径。直接删声明会让赋值变成隐式全局变量（严格模式下报错），是常见误报形态。 */
  let dangerousCaps = [];
  /* 能力 id → { name, desc }：部分锁的提示卡要复述「这个工具的哪一项被锁」，
   * 名字只能从 dangerous:list 拿（i18n 在主进程侧，见 main.js 的 cap 文案）。 */
  let dangerousCapInfo = {};
  let toolDanger = {};
  function applyDangerousState(payload) {
    const d = window.BootApply.danger(payload);
    dangerousCaps = d.enabled; dangerousCapInfo = d.info; toolDanger = d.toolCaps;
  }
  async function loadDangerousState() {
    if (!isDesktop) return;
    try {
      const r = await invoke(Channels.CHANNELS.DANGEROUS.LIST);
      const toolCaps = await invoke(Channels.CHANNELS.DANGEROUS.TOOL_CAPS);
      applyDangerousState(Object.assign({}, r, { toolCaps }));
    } catch (e) { applyDangerousState(null); }
  }
  function isDangerTool(toolId) { return !!toolDanger[toolId]; }
  function isDangerEnabled(toolId) {
    const d = toolDanger[toolId];
    return !!(d && d.enabled);
  }

  /* ============ 主题 ============ */
  /* 两个正交维度：
     明暗 data-theme  = light | dark（由系统偏好或用户选择决定）
     配色 data-accent = 极地白/雾霭蓝/苔原/紫罗兰/樱粉/鎏金/青碧/暖砂/纯黑白
     配色只写 data-accent，明暗只写 data-theme，CSS 变量层负责组合。 */
  /* 配色主题：name/desc 走 i18n（英文界面下不能还显示「极地白 / 经典商务蓝」）。
   * 用函数而不是常量对象：T() 依赖当前语言，语言切换后重建设置页要拿到新值。 */
  const ACCENT_IDS = ['polar', 'mist', 'jade', 'violet', 'rose', 'gold', 'teal', 'sand', 'mono'];
  const ACCENTS = ACCENT_IDS.map((id) => ({
    id,
    get name() { return T('accent.' + id + '.name'); },
    get desc() { return T('accent.' + id + '.desc'); },
  }));
  let currentAccent = 'polar';
  let themeListeners = [];
  /* buildShell 注册的 document 级监听的退订函数（见 applyLangLabels） */
  let shellCleanup = null;
  /* UI 偏好广播的订阅（app:ui-prefs-changed）。
   *
   * 【为什么不像别的订阅那样塞进 shellUnsubs】这条订阅的生命周期与「壳」无关：
   * 壳会被整壳重建（切语言），而这条订阅本身正是"要因为切语言而重建"的
   * 触发源之一。若放进 shellUnsubs，重建时先退订、再由重建后的代码重新订阅，
   * 中间那段真空期会漏掉紧随其后到来的广播。
   * 所以它挂在模块级，整壳重建前后都活着，只在这里一次性退订（重建前）。 */
  let uiPrefsUnsub = null;
  /* 标签拖拽在 document 上挂的三个监听的退订函数（见 attachTabDragDelegation
   * 与 renderTabs）。整壳重建前由 shellCleanup 调用，否则每切一次语言多一份。 */
  let tabDragUnsub = null;
  /* matchMedia 的 change 监听只挂一次。
   * applyTheme 会在每次整壳重建（切语言）后重新调用，无守卫就会累积：
   * 切三次语言就有三份监听，每份都会去 store:get 一次。 */
  let schemeListenerBound = false;
  /* 【广播应用过的偏好，不许被更慢的本地读取盖回去】
   * applyTheme 里的 store:get 是异步的（两次 IPC 往返）。而 UI 偏好广播
   * 可能在它返回之前就到了 —— 那种情况下，广播先正确地把 accent 改成
   * 新值，随后那次**早于广播发出**的 store:get 才返回旧值，把它盖回旧色。
   * 用户在另一个窗口刚换的配色，在这个窗口上闪一下就退回去了。
   *
   * 用一个「广播覆盖标记」解决：广播应用过的项记下来，applyTheme 的
   * 回调看到标记就不再覆盖。不用时间戳比较大小 —— 那需要两边的时钟同源，
   * 而这两条路径的时间基准本来就不一样（一个是 IPC 往返，一个是事件到达）。
   *
   * 整壳重建（切语言）时不清空：重建只是重画 DOM，偏好本身没变，
   * 而重建触发的 applyTheme 同样会去读旧值。 */
  const prefsFromBroadcast = { accent: false, theme: false };
  function applyTheme() {
    /* 读配置失败时保持系统默认外观，不能抛成未处理的 Promise rejection。 */ invoke(Channels.CHANNELS.STORE.GET, 'settings.theme', 'system').then(mode => {
      if (prefsFromBroadcast.theme) return;   // 见上：广播已经给了更新的值
      setThemeAttr(mode);
    }).catch(() => {});
    invoke(Channels.CHANNELS.STORE.GET, 'settings.accent', 'polar').then(accent => {
      if (prefsFromBroadcast.accent) return;
      setAccent(accent || 'polar');
    }).catch(() => {});
    if (!schemeListenerBound) {
      schemeListenerBound = true;
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', async () => {
        const mode = await invoke(Channels.CHANNELS.STORE.GET, 'settings.theme', 'system').catch(() => 'system');
        if (mode === 'system') setThemeAttr('system');
      });
    }
    // 主进程 nativeTheme 变化时同步（settings.theme-changed 携带 shouldUseDarkColors）
    themeListeners.push(on('settings.theme-changed', (isDark) => {
      invoke(Channels.CHANNELS.STORE.GET, 'settings.theme', 'system').then(m => {
        if (m === 'system') setThemeAttr('system');
      }).catch(() => {});
    }));
  }
  function setAccent(accent) {
    const id = ACCENTS.some(a => a.id === accent) ? accent : 'polar';
    currentAccent = id;
    document.documentElement.dataset.accent = id;
    /* 用户在本窗口主动换色：解除广播覆盖标记，理由同 changeTheme 里那条。 */
    prefsFromBroadcast.accent = false;
    // 通知主进程广播给辅助窗口（标尺/贴图/截图标注），让它们同步换色
    if (isDesktop) invoke(Channels.CHANNELS.APP.SET_ACCENT, id).catch(() => {});
  }
  /* 【从广播里应用配色：不能走 setAccent】
   * setAccent 末尾会 invoke(app:set-accent) 回头通知主进程 —— 而此刻正是
   * 主进程刚广播过来。那样会形成 A→主进程→A 的回环：主进程每次广播都触发
   * 每个窗口再广播一次。窗少时看不出来，开到三个独立窗口就是 N² 条 IPC。
   * 所以把"只改本窗口外观"与"改完通知主进程"分开：
   *   setAccent    用户点了色卡 → 改本窗口 + 通知主进程（由它广播给所有窗口）
   *   applyAccent  收到广播 → 只改本窗口，不再回头通知
   */
  function applyAccent(accent) {
    const id = ACCENTS.some(a => a.id === accent) ? accent : 'polar';
    currentAccent = id;
    document.documentElement.dataset.accent = id;
  }
  function setThemeAttr(mode) {
    let dark = false;
    if (mode === 'dark') dark = true;
    else if (mode === 'light') dark = false;
    else dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    // 主题按钮图标跟随当前模式（span 容器 + 替换子节点，避免 SVG 嵌套）
    if (themeIconEl) {
      themeIconEl.replaceChildren(icon(dark ? 'sun' : 'moon', 'icon-lg'));
    }
  }

  /* ============ 全局界面偏好的广播订阅 ============
   * 语言 / 配色 / 深浅是全应用偏好，但状态所有权在渲染层（i18n 是每个窗口
   * 各自的一份、data-theme / data-accent 写在各自 document 上）。所以主窗
   * 改了之后，已打开的独立工具窗口必须收到通知才会跟上 —— 否则用户刚把标签
   * 拖出去，两秒之内就能看到两种语言/两种主色。
   *
   * 【为什么退订要重来一次】收到广播后 setLang 会让整壳重建
   * （applyLangLabels → body.innerHTML='' → buildShell），而路由层并没有
   * 重收订阅。若这里不退订，每切一次语言就多一条订阅，
   * 切 N 次之后一次广播会触发 N 次重建 —— 表现是界面越来越卡，
   * 以及 toast 连弹好几条。
   */
  function bindUiPrefs() {
    if (!isDesktop) return;
    if (typeof uiPrefsUnsub === 'function') { try { uiPrefsUnsub(); } catch (e) {} }
    uiPrefsUnsub = on(Channels.CHANNELS.APP.UI_PREFS_CHANGED, (p) => {
      if (!p || typeof p !== 'object') return;
      /* 先应用外观（不触发重建），再处理语言（会重建）。
       * 顺序反过来时，setLang 重建出来的新壳会带着旧主色/旧明暗渲染一帧，
       * 用户能看见一次闪色。 */
      if (p.accent) { prefsFromBroadcast.accent = true; applyAccent(p.accent); }
      if (p.theme) { prefsFromBroadcast.theme = true; setThemeAttr(p.theme); }
      /* 独立窗口把缓存对齐到 store；本窗口改偏好时设置页控件已显示新值，
       * 不再整页 render()，避免页面闪一下、焦点丢失与滚动跳回顶部。 */
      if (p.prefs && typeof p.prefs === 'object' && window.Prefs && window.Prefs.applyFromStore) {
        try { window.Prefs.applyFromStore(p.prefs); } catch (e) { /* 缓存对齐失败不影响外观 */ }
      }
      if (p.lang && window.i18n && window.i18n.normalize(p.lang) && p.lang !== lang) {
        applyLang(p.lang);
        applyLangLabels();
      }
    });
  }
  /* 【启动时自动检查更新发现新版 → 给一次不打扰的提示】
   * 主进程在启动 8 秒后（且仅当用户开了「启动时自动检查更新」）才会发它，
   * 所以这条订阅平时是静默的。
   *
   * 【为什么不弹对话框】用户没主动点「检查更新」，弹窗会打断他正在做的事。
   * 用一条 6 秒自动消失的提示 + 可点的「前往设置」就够了。
   * 【为什么订阅挂在模块级而不是 buildShell 里】与 bindUiPrefs 同理：
   * 它要跨整壳重建存活，否则切一次语言就漏掉后续通知。 */
  let updateAvailUnsub = null;
  function bindUpdateAvailable() {
    if (!isDesktop) return;
    if (typeof updateAvailUnsub === 'function') { try { updateAvailUnsub(); } catch (e) {} }
    updateAvailUnsub = on(Channels.CHANNELS.UPDATE.AVAILABLE, (p) => {
      if (!p || !p.latest) return;
      try {
        toast(T('update.availableToast', { v: p.latest }), 'success', 6000);
      } catch (e) { /* 提示失败不影响任何功能 */ }
    });
  }

  /* 切换主题；origin = {x, y} 时以该点为圆心做扩散揭示动画 */
  async function changeTheme(mode, origin) {
    const apply = async () => {
      try {
        await invoke(Channels.CHANNELS.STORE.SET, 'settings.theme', mode);
        /* 用户在本窗口主动改主题：解除广播覆盖标记。
         * 不解除的话，之后 applyTheme 的本地读取会被永久忽略 ——
         * 用户改了主题、重启应用，看到的还是上一次广播来的值。 */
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

  /* ============ 收藏 / 最近使用 ============ */
  /** 把启动快照或旧串行读取的结果落到同一个内存形状；两路必须共用清洗规则。 */
  function applyUserData(fav, rec, hotkeys, toolOrder) {
    const u = window.BootApply.userData(fav, rec, hotkeys, toolOrder);
    state.favorites = u.favorites; state.recents = u.recents;
    state.hotkeys = u.hotkeys; state.toolOrder = u.toolOrder;
  }
  async function loadUserData() {
    /* 坏 store（手改成对象/字符串/数字）不能让收藏页与首页最近直接抛。
     * R21/R23 修过 launch 的同类问题，这里是外壳自身的读取入口。 */
    const fav = await invoke(Channels.CHANNELS.STORE.GET, 'favorites', []);
    const rec = await invoke(Channels.CHANNELS.STORE.GET, 'recents', []);
    /* 【快捷键配置】onDocKey 是热路径（每按一次键都过），不能每次都 IPC。
     * 启动读一次缓存到 state.hotkeys；设置页改完会同步更新这里。
     * 坏 store 同样兜底成空对象，让缺省值（Ctrl+K）生效。 */
    let hotkeys = {};
    try {
      const hk = await invoke(Channels.CHANNELS.STORE.GET, 'settings.hotkeys', {});
      hotkeys = (hk && typeof hk === 'object' && !Array.isArray(hk)) ? hk : {};
    } catch (e) { hotkeys = {}; }
    /* 【工具卡片顺序】一次读全部模块的（数量很少，不值得按模块懒加载）。
     * 读失败就当没有自定义顺序，退回默认排序 —— 排序坏了不该让页面打不开。
     * 【这一段原来被塞进了上面 hk 那个 try 里】两段互不相关的读取套在一起，
     * 内层 catch 的变量遮蔽外层，且 hk 的使用被挤到内层 try 之后 —— 只要
     * 以后有人把那一行挪进内层，hk 就会变成 undefined 而没人看得出来。
     * 拆成两个并列的 try，各自兜各自的默认值。 */
    let toolOrder = {};
    try {
      const to = await invoke(Channels.CHANNELS.STORE.GET, 'toolOrder', {});
      toolOrder = (to && typeof to === 'object' && !Array.isArray(to)) ? to : {};
    } catch (e) { toolOrder = {}; }
    applyUserData(fav, rec, hotkeys, toolOrder);
  }
  /* 首帧快照落地。返回 false 时调用方走旧的串行读取，保证老主进程/通道
   * 缺失时仍能启动，而不是白屏。清洗规则在 js/boot-apply.js。 */
  function applyBootSnapshot(snap) {
    return window.BootApply.snapshot(snap, {
      keepAlive: applyKeepAliveLimit,
      user: (u) => {
        state.favorites = u.favorites; state.recents = u.recents;
        state.hotkeys = u.hotkeys; state.toolOrder = u.toolOrder;
      },
      danger: (d) => {
        dangerousCaps = d.enabled; dangerousCapInfo = d.info; toolDanger = d.toolCaps;
      },
    });
  }
  async function toggleFavorite(toolId) {
    if (!Array.isArray(state.favorites)) state.favorites = [];
    const i = state.favorites.indexOf(toolId);
    if (i >= 0) state.favorites.splice(i, 1); else state.favorites.unshift(toolId);
    /* 【写盘失败要回滚】原来裸 await：写失败时 state 已经改了、星标也亮着，
     * 而「成功」的 toast 没机会执行 —— 用户看到星标变了、没有任何提示，
     * 重启后收藏又消失。回滚成原状再报错，界面与磁盘才一致。 */
    try { await invoke(Channels.CHANNELS.STORE.SET, 'favorites', state.favorites); }
    catch (e) {
      if (i >= 0) state.favorites.splice(i, 0, toolId);
      else state.favorites = state.favorites.filter((x) => x !== toolId);
      toast(T('toast.favFailed') + window.api.errText(e), 'error');
      return;
    }
    toast(i >= 0 ? T('toast.favRemoved') : T('toast.favAdded'), 'success', 1000);
    // 原地更新星标：不重建工具页，避免清空用户未保存的输入/结果
    const isOn = state.favorites.includes(toolId);
    const starBtn = document.querySelector('.tool-header .th-star');
    if (starBtn && state.view.type === 'tool' && state.view.toolId === toolId) starBtn.replaceChildren(icon('star'), isOn ? T('tool.favorited') : T('tool.favorite'));
    /* 卡片星标同样原地同步，否则首页/模块页点了星标却不变色。 */
    document.querySelectorAll('.tc-star').forEach((el) => { const c = /** @type {any} */ (el.closest('.tool-card')); if (c && c.dataset && c.dataset.toolId === toolId) { el.classList.toggle('on', isOn); el.setAttribute('aria-label', T(isOn ? 'tool.favorited' : 'tool.favorite')); } });
    if (state.view.type === 'fav') rerenderKeepScroll(); // 收藏页需刷新列表，同时保住滚动位置
    else renderNav();
  }
  async function pushRecent(toolId) {
    /* 条数可配置（设置 → 通用 → 首页最近使用）；0 表示整块隐藏。
     * 【为什么 slice 在 0 时也要走一遍】Prefs.get 返回 0 时 slice(0,0) 得空数组，
     * 正好就是"关闭"的语义，不需要为 0 单开分支。 */
    const limit = Prefs.get('recentLimit');
    if (!Array.isArray(state.recents)) state.recents = [];
    state.recents = [toolId, ...state.recents.filter(x => x !== toolId && typeof x === 'string')].slice(0, limit);
    /* 最近使用只是便利数据，写不进去不该冒泡成未捕获异常（会污染控制台、
     * 在严格环境下还可能中断后续渲染）。 */
    try { await invoke(Channels.CHANNELS.STORE.SET, 'recents', state.recents); } catch (e) {}
  }

  /* ============ 工具检索 ============
     首页与标题栏共用同一套「结果行」渲染，避免两处搜索长得不一样。
     命中词要标出来：用户打了「合并」，结果里就得看见「合并」两个字在哪，
     否则一屏十几行看过去分不清为什么这条被搜出来。 */
  /* 搜索命中高亮在 lib/search-highlight.js（UMD）；保持同名绑定供页面内调用。 */
  const { highlightHit: _highlightHit } = window.SearchHighlight;
  function highlightHit(text, q) { return _highlightHit(text, q, window.ui.escapeHtml); }
  function searchResultRow(t, q) {
    const mod = R.MODULES.find(m => m.id === t.module);
    const row = div('search-result');
    // 左栏（图标 + 名称 + 标记）与右栏（说明）分开：首页列表里十几个结果并排看，
    // 说明文字右对齐会被推到大老远，中间空出一大段，视觉上跟名称断开。
    // 拆成两栏后说明固定从同一 x 起排，像一张表，扫读快得多。
    const main = div('sr-main');
    main.appendChild(icon(t.icon));
    main.appendChild(h('span', { class: 'sr-name', html: highlightHit(TN(t), q) }));
    if (isDangerTool(t.id)) main.appendChild(h('span', { class: 'sr-danger' }, isDangerEnabled(t.id) ? T('badge.danger') : T('badge.disabled')));
    main.appendChild(h('span', { class: 'sr-module' }, mod ? MN(mod) : ''));
    row.appendChild(main);
    row.appendChild(h('span', { class: 'sr-desc', title: TD(t) }, TD(t)));
    /* 结果行是 div + click：Tab 走不到、回车无反应。
     * 读屏名称用「工具名 + 所属模块」，光读个名字没有上下文。 */
    makeButtonLike(row, TN(t) + (mod ? '（' + MN(mod) + '）' : ''));
    if (window.LazyLib) window.LazyLib.attachPreload(row, t);
    return row;
  }
  /* Ctrl+K 的去向：在首页就聚焦首页那个大搜索框，在别的页面聚焦标题栏的。
     首页时标题栏搜索是隐藏的，不这么分流的话 Ctrl+K 会聚焦到一个 display:none 的输入框，
     光标看不见、打字没反应，用户只会以为快捷键坏了。 */
  function focusSearch() {
    if (state.view.type === 'home') {
      const inp = contentEl && contentEl.querySelector('.hs-input');
      if (inp) { inp.focus(); inp.select(); return; }
    }
    if (searchInput) { searchInput.focus(); searchInput.select(); }
  }

  /* ============ 布局 ============ */
  let sidebarEl, contentEl, tabbarEl, breadcrumbEl, searchInput, searchDrop, searchWrapEl, statusText, cpuEl, memEl, maxBtn, themeIconEl;

  /* 【数字框：聚焦时也不该被滚轮改值】
   * Chromium 对 <input type=number> 的默认行为是：鼠标悬停/聚焦时滚轮会加减 step。
   * 本项目的数字框全是「长度 / 数量 / 质量 / 帧率」这类参数，
   * 用户滚动页面时滚轮恰好划过某个输入框，值就被悄悄改了 ——
   * 而这类错误极难察觉：界面上只是数字变了，没有任何提示，
   * 等到点「开始压缩」才发现质量从 80 变成了 79。
   *
   * 处理方式：在 wheel 事件上判断——**只有真正聚焦时才放行**。
   * 不干脆全部禁掉：用户确实可能用滚轮微调（比如逐格调帧率），
   * 聚焦状态是他主动选择进入的，此时滚轮是明确意图。
   * 未聚焦时阻止默认行为，这样划过不会改值，也不会连带滚动页面。
   * passive:false 是必需的——passive 监听器里 preventDefault 无效。 */
  function installNumberWheelGuard() {
    document.addEventListener('wheel', (e) => {
      const el = e.target;
      if (!(el instanceof window.HTMLInputElement) || el.type !== 'number') return;
      if (document.activeElement === el) return; // 已聚焦：用户明确在操作它
      e.preventDefault();
    }, { passive: false });
  }

  /* ============ 独立工具窗口模式（v0.6.0）============
   * 主进程用 index.html?tool=xxx&standalone=1 打开独立窗口，
   * 这里把参数读出来。**放在模块级、任何一个函数之前读一次** ——
   * buildShell 与启动流程都要看它，读两遍容易不一致。
   *
   * 【为什么不另做一个 tool.html】见 main.js 里 openToolWindow 的说明：
   * 工具页依赖 20 多个 <script>（ui/registry/i18n/channels/各工具文件…），
   * 复制一份必然分叉。复用同一页面 + 参数，加载的是同一批文件。 */
  const bootParams = (() => {
    try {
      const q = new URLSearchParams(window.location.search || '');
      return { tool: q.get('tool') || null, standalone: q.get('standalone') === '1' };
    } catch (e) {
      return { tool: null, standalone: false };
    }
  })();
  const IS_STANDALONE = bootParams.standalone && !!bootParams.tool;

  /* 独立窗口的文档标题 = 工具名。
   *
   * 【为什么渲染层还要设一次】主进程创建 BrowserWindow 时已经设过 title，
   * 但页面加载完成后 Electron 会把 document.title（来自 index.html 的
   * <title>核核工具箱</title>）同步回窗口标题，把主进程那次覆盖掉。
   * 结果就是：主进程改了、渲染层没改 = 窗口标题仍是「核核工具箱」。
   * 所以两边都要设，各管一个阶段。
   *
   * 主窗口不设：它的标题本来就该是应用名。
   * 语言变化时要重设（切语言会重建外壳，工具名会变英文）。 */
  function setDocTitle() {
    if (!IS_STANDALONE) return;
    const t = R.get(bootParams.tool);
    const name = t ? TN(t) : bootParams.tool;
    try { document.title = name; } catch (e) {}
  }

  /* 独立窗口的外壳：标题栏（可拖动/最小化/最大化/关闭）+ 内容区。
   * 没有侧栏、没有标签栏、没有搜索框、没有状态栏 —— 那些都是"工具箱"的东西，
   * 而这个窗口只是"一个工具"。 */
  function buildStandaloneShell() {
    const main = div('main standalone');
    const titlebar = div('titlebar');
    /* 面包屑在独立窗里只显示工具名（没有层级可回退 —— 回退到哪儿？
     * 主窗的首页？那会把用户从专注窗口拽走）。
     * 所以这里只放一个不可点的标题，位置与主窗面包屑一致，视觉连贯。 */
    breadcrumbEl = div('breadcrumb');
    const t = R.get(bootParams.tool);
    breadcrumbEl.appendChild(div('bc-node bc-current', t ? TN(t) : bootParams.tool));
    titlebar.appendChild(breadcrumbEl);

    const tbRight = div('tb-right');
    const themeBtn = h('button', { class: 'tb-btn', title: T('common.theme') });
    themeIconEl = h('span', { style: { display: 'inline-flex' } });
    themeIconEl.appendChild(icon('moon', 'icon-lg'));
    themeBtn.appendChild(themeIconEl);
    themeBtn.addEventListener('click', async (e) => {
      const cur = document.documentElement.dataset.theme;
      await changeTheme(cur === 'dark' ? 'light' : 'dark', { x: e.clientX, y: e.clientY });
    });
    const minBtn = h('button', { class: 'tb-btn', title: T('common.minimize') }, icon('minus', 'icon-lg'));
    minBtn.addEventListener('click', () => invoke(Channels.CHANNELS.WIN.MINIMIZE).catch(() => {}));
    maxBtn = h('button', { class: 'tb-btn', title: T('common.maximize') }, icon('square', 'icon-lg'));
    maxBtn.addEventListener('click', () => invoke(Channels.CHANNELS.WIN.MAXIMIZE).catch(() => {}));
    const closeBtn = h('button', { class: 'tb-btn close', title: T('common.close') }, icon('x', 'icon-lg'));
    closeBtn.addEventListener('click', () => invoke(Channels.CHANNELS.WIN.CLOSE).catch(() => {}));
    /* 独立工具窗没有 AppExtras 初始化，保留直接挂载；主窗由 AppExtras 统一处理。 */
    if (window.JobIndicator) window.JobIndicator.mount(tbRight);
    tbRight.appendChild(themeBtn); tbRight.appendChild(minBtn); tbRight.appendChild(maxBtn); tbRight.appendChild(closeBtn);
    titlebar.appendChild(tbRight);

    tabbarEl = div('tabbar');
    contentEl = div('content');

    const statusbar = div('statusbar');
    statusText = h('span', null, isDesktop ? T('status.ready') : T('status.browser'));
    statusbar.appendChild(statusText);

    main.appendChild(titlebar); main.appendChild(tabbarEl); main.appendChild(contentEl); main.appendChild(statusbar);
    document.body.appendChild(main);

    /* 【独立窗仍然要订阅这几个事件】
     * 它不是"只显示不工作"的静态窗口 —— 用户会在里面点开始、跑任务。
     * 但订阅范围比主窗小得多：不要 sys:stats（那是状态栏的）、
     * 不要托盘/热键/截图那些全局事件（它们属于主窗，独立窗响应只会重复）。
     * 只留：主题变化、窗口最大化状态。 */
    const shellUnsubs = [];
    const sub = (ev, cb) => { const u = on(ev, cb); if (typeof u === 'function') shellUnsubs.push(u); return u; };
    sub('win:maximized', (v) => { if (maxBtn) { maxBtn.innerHTML = ''; maxBtn.appendChild(icon(v ? 'copy' : 'square', 'icon-lg')); } });

    shellCleanup = () => {
      shellUnsubs.forEach((u) => { try { u(); } catch (e) {} });
      shellUnsubs.length = 0;
    };
  }

  function buildShell() {
    /* 独立窗口没有侧边栏 —— 它就是"一个工具占一个窗口"，
     * 带上侧栏会让它变成缩小版主窗，失去"专注"的意义。
     * 同理没有标签栏（只有一个工具，没有可切换的东西）。
     * 标题栏保留（要能拖动、最小化、关闭），但去掉搜索框。 */
    if (IS_STANDALONE) {
      buildStandaloneShell();
      return;
    }

    /* 侧边栏 */
    sidebarEl = div('sidebar');
    const logo = div('logo');
    logo.appendChild(h('img', { src: 'assets/icon.png', alt: '' }));
    logo.appendChild(h('span', { class: 'logo-name' }, T('app.name')));
    sidebarEl.appendChild(logo);

    const navScroll = div('nav-scroll');
    const navHome = div('nav-item', icon('home', 'icon-lg'), h('span', null, T('nav.home')));
    navHome.dataset.nav = 'home';
    makeButtonLike(navHome, T('nav.home'));
    navScroll.appendChild(navHome);
    navScroll.appendChild(div('nav-section-title', T('nav.modules')));
    for (const m of R.MODULES) {
      const nm = MN(m);
      const item = div('nav-item', icon(m.icon, 'icon-lg'), h('span', null, nm));
      item.dataset.nav = 'module:' + m.id;
      item.title = nm;
      makeButtonLike(item, nm);
      navScroll.appendChild(item);
    }
    sidebarEl.appendChild(navScroll);

    const bottom = div('nav-bottom');
    const favItem = div('nav-item', icon('star', 'icon-lg'), h('span', null, T('nav.favorites')));
    favItem.dataset.nav = 'fav';
    makeButtonLike(favItem, T('nav.favorites'));
    const setCItem = div('nav-item', icon('settings', 'icon-lg'), h('span', null, T('nav.settings')));
    setCItem.dataset.nav = 'settings';
    makeButtonLike(setCItem, T('nav.settings'));
    // 「关于」不再是侧栏一级入口：它只是版本号、运行环境、检查更新这几行信息，
    // 单开一页占一个导航位不划算，合并进设置的「关于」分区即可。
    const collapseBtn = div('collapse-btn', icon('chev-left'), h('span', null, T('nav.collapse')));
    makeButtonLike(collapseBtn, T('nav.collapse'));
    collapseBtn.addEventListener('click', () => {
      state.collapsed = !state.collapsed;
      sidebarEl.classList.toggle('collapsed', state.collapsed);
      collapseBtn.innerHTML = ''; collapseBtn.appendChild(icon(state.collapsed ? 'chev-right' : 'chev-left'));
      if (!state.collapsed) collapseBtn.appendChild(h('span', null, T('nav.collapse')));
    });
    bottom.appendChild(favItem); bottom.appendChild(setCItem); bottom.appendChild(collapseBtn);
    sidebarEl.appendChild(bottom);

    sidebarEl.addEventListener('click', (e) => {
      const item = e.target.closest('.nav-item');
      if (!item || !item.dataset.nav) return;
      const nav = item.dataset.nav;
      if (nav === 'home') showView({ type: 'home' });
      else if (nav === 'fav') showView({ type: 'fav' });
      else if (nav === 'settings') showView({ type: 'settings' });
      else if (nav.startsWith('module:')) showView({ type: 'module', moduleId: nav.slice(7) });
    });

    /* 主区域 */
    const main = div('main');
    const titlebar = div('titlebar');
    breadcrumbEl = div('breadcrumb');
    const searchWrap = div('search-wrap');
    searchWrapEl = searchWrap;
    searchWrap.appendChild(Object.assign(div('', icon('search', 'icon')), { className: 'search-icon' }));
    searchInput = h('input', { class: 'search-input', placeholder: T('search.titlebar') });
    searchInput.setAttribute('role', 'combobox');
    searchInput.setAttribute('aria-autocomplete', 'list');
    searchInput.setAttribute('aria-expanded', 'false');
    searchInput.setAttribute('aria-controls', 'titlebar-search-results');
    searchDrop = div('search-dropdown');
    searchDrop.id = 'titlebar-search-results';
    searchDrop.setAttribute('role', 'listbox');
    searchWrap.appendChild(searchInput); searchWrap.appendChild(searchDrop);
    const tbRight = div('tb-right');
    const themeBtn = h('button', { class: 'tb-btn', title: T('common.theme') });
    themeIconEl = h('span', { style: { display: 'inline-flex' } });
    themeIconEl.appendChild(icon('moon', 'icon-lg'));
    themeBtn.appendChild(themeIconEl);
    themeBtn.addEventListener('click', async (e) => {
      const cur = document.documentElement.dataset.theme;
      await changeTheme(cur === 'dark' ? 'light' : 'dark', { x: e.clientX, y: e.clientY });
    });
    const minBtn = h('button', { class: 'tb-btn', title: T('common.minimize') }, icon('minus', 'icon-lg'));
    minBtn.addEventListener('click', () => invoke(Channels.CHANNELS.WIN.MINIMIZE).catch(() => {}));
    maxBtn = h('button', { class: 'tb-btn', title: T('common.maximize') }, icon('square', 'icon-lg'));
    maxBtn.addEventListener('click', () => invoke(Channels.CHANNELS.WIN.MAXIMIZE).catch(() => {}));
    const closeBtn = h('button', { class: 'tb-btn close', title: T('common.close') }, icon('x', 'icon-lg'));
    closeBtn.addEventListener('click', () => invoke(Channels.CHANNELS.WIN.CLOSE).catch(() => {}));
    if (window.AppExtras) window.AppExtras.mountTitlebar(tbRight);
    tbRight.appendChild(themeBtn); tbRight.appendChild(minBtn); tbRight.appendChild(maxBtn); tbRight.appendChild(closeBtn);

    titlebar.appendChild(breadcrumbEl);
    titlebar.appendChild(searchWrap);
    titlebar.appendChild(tbRight);

    tabbarEl = div('tabbar');
    contentEl = div('content');

    const statusbar = div('statusbar');
    statusText = h('span', null, isDesktop ? T('status.ready') : T('status.browser'));
    const sbRight = div('sb-right');
    cpuEl = h('span', { class: 'sb-val' }, 'CPU --%');
    memEl = h('span', { class: 'sb-val' }, (lang === 'en' ? 'MEM ' : '内存 ') + '--%');
    sbRight.appendChild(cpuEl); sbRight.appendChild(memEl);
    statusbar.appendChild(statusText); statusbar.appendChild(sbRight);

    main.appendChild(titlebar); main.appendChild(tabbarEl); main.appendChild(contentEl); main.appendChild(statusbar);
    document.body.appendChild(sidebarEl);
    document.body.appendChild(main);

    /* 这一整组 IPC 订阅都在 buildShell 里注册，而切换界面语言会整壳重建。
     * 之前它们**从不退订**：切一次语言多一份，切 N 次就有 N 份。
     * 后果不是「只是多占点内存」——
     *   · 周期任务触发时弹 N 个系统通知 + N 个 toast；
     *   · 托盘「截图 OCR」一次会打开 N 个相同的工具页；
     *   · 每个 window.api.on 都要过主进程广播，监听器越多越慢。
     * 所以每个订阅的退订函数都收进 shellUnsubs，最后并入 shellCleanup，
     * 由 applyLangLabels 在重建前统一调用。 */
    const shellUnsubs = [];
    const sub = (ev, cb) => { const u = on(ev, cb); if (typeof u === 'function') shellUnsubs.push(u); return u; };

    sub('win:maximized', (v) => { maxBtn.innerHTML = ''; maxBtn.appendChild(icon(v ? 'copy' : 'square', 'icon-lg')); });

    /* 状态栏数据 */
    sub('sys:stats', (s) => {
      const cpu = s.cpu, mem = s.memPct;
      cpuEl.textContent = `CPU ${cpu.toFixed(0)}%`;
      memEl.textContent = (lang === 'en' ? 'MEM ' : '内存 ') + mem.toFixed(0) + '%';
      cpuEl.className = 'sb-val ' + (cpu >= 90 ? 'bad' : cpu >= 70 ? 'warn' : 'ok');
      memEl.className = 'sb-val ' + (mem >= 90 ? 'bad' : mem >= 80 ? 'warn' : 'ok');
    });
    sub('hotkey:pressed', () => toast(T('app.hotkey'), 'info', 1000));

    /* 主进程事件路由：截图 OCR / 托盘直达工具 / 周期任务触发 / 区域截图结果 / 托盘错误 */
    sub('snip:ocr', (filePath) => {
      /* 连按两次截图 OCR 时，第一张临时图还没被页面取走就会被覆盖；
       * 覆盖前先回收上一张，否则它永远不会再有人删。
       * 【走 OWN_DELETE】这张图是主进程为 OCR 专门写的临时 PNG（名字在
       * temp-names 白名单里、落在 %TEMP% 下），不是用户的东西 ——
       * 原来走 FS.DELETE，默认配置下每次都失败，%TEMP% 里堆满全屏 PNG。 */
      const prev = window.__ocrPendingPath;
      window.__ocrPendingPath = filePath;
      if (prev && prev !== filePath) invoke(Channels.CHANNELS.FS.OWN_DELETE, prev).catch(() => {});
      openTool('screenshot-ocr');
    });
    sub('app:open-tool', (id) => { if (R.get(id)) openTool(id); });
    /* 用户重复双击了图标：主实例已经把窗口提到前面，这里再说明一句，
       否则用户只会看到窗口「突然冒出来」，不明白刚才那次点击为什么没开新窗口。 */
    sub('app:already-running', () => toast(T('app.running'), 'info', 2500));
    sub('sched:fire', (s) => {
      // 系统通知的正文来自用户填写的任务内容（不翻译），
      // 但标题与「没有内容时的兜底文案」是我们自己的，要走 i18n。
      try { new Notification(T('notify.schedTitle'), { body: s.message || T('notify.schedBody') }); } catch (e) {}
      toast('⏰ ' + (s.message || T('notify.schedBody')), 'info', 6000);
    });
    sub('snip:region', (rect) => { window.__recRegion = rect; });
    sub('tray:err', (msg) => toast(msg, 'warn'));
    /* 主进程写 hehe-data.json 失败（磁盘满、文件被占用）。store:set 早已
     * 返回成功，用户以为设置/笔记都保存了，这里补一次可见的说明。 */
    sub(Channels.CHANNELS.APP.STORE_FAIL, (p) => {
      const msg = (p && p.message) || '';
      toast(T('app.storeFail', { err: msg }), 'error', 8000);
    });

    /* 标题栏搜索：结果行复用 searchResultRow()，与首页结果列表同一套渲染 */
    let hlIndex = -1;
    function doSearch() {
      const q = searchInput.value;
      const results = R.search(q);
      searchDrop.innerHTML = '';
      hlIndex = -1;
      if (!q.trim() || !results.length) { searchDrop.classList.remove('show'); searchInput.setAttribute('aria-expanded', 'false'); return; }
      const shown = results.slice(0, 10);
      shown.forEach((t, i) => {
        const item = searchResultRow(t, q);
        item.id = 'titlebar-search-opt-' + i;
        item.setAttribute('role', 'option');
        item.setAttribute('aria-selected', 'false');
        item.addEventListener('click', () => { openTool(t.id); hideSearch(); });
        item.dataset.idx = i;
        searchDrop.appendChild(item);
      });
      if (results.length > shown.length) {
        searchDrop.appendChild(div('sr-more', T('search.more', { n: results.length - shown.length })));
      }
      searchDrop.classList.add('show');
      searchInput.setAttribute('aria-expanded', 'true');
    }
    function hideSearch() { searchDrop.classList.remove('show'); searchInput.setAttribute('aria-expanded', 'false'); searchInput.blur(); }
    searchInput.addEventListener('input', window.ui.debounce(doSearch, 120));
    searchInput.addEventListener('focus', doSearch);
    searchInput.addEventListener('keydown', (e) => {
      const items = [...searchDrop.querySelectorAll('.search-result')];
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!items.length) return;
        hlIndex = (hlIndex + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items.forEach((el, i) => el.classList.toggle('hl', i === hlIndex));
        items.forEach((el, i) => el.setAttribute('aria-selected', i === hlIndex ? 'true' : 'false'));
        if (items[hlIndex]) searchInput.setAttribute('aria-activedescendant', items[hlIndex].id);
        items[hlIndex].scrollIntoView({ block: 'nearest' });
      } else if (isEnterCommit(e)) {
        const target = items[hlIndex] || items[0];
        if (target) target.click();
      } else if (e.key === 'Escape') hideSearch();
    });
    const onDocClick = (e) => { if (!searchDrop.contains(e.target) && e.target !== searchInput) searchDrop.classList.remove('show'); };
    let cmdkLoading = false;
    const onDocKey = (e) => {
      /* 【页面内快捷键优先】工具页注册的本页键由这里先处理。
       * 顺序：页面内 → 全局命令面板。这样某页把 Ctrl+K 绑成"清空列表"
       * 时该页内以本页为准（用户在那一页的上下文里期待的就是本页动作）；
       * 没绑的页面仍然落到全局的 Ctrl+K。
       * 【为什么不在页面里各自 addEventListener】那样切页要手动退订，
       * 忘了就累积；而且多页监听同一个键的先后顺序不确定。集中一处最稳。 */
      if (window.PageHotkeys && window.PageHotkeys.handleKey(e)) return;
      /* 【快捷键可自定义】原先是硬编码 Ctrl+K。现在从设置里读，缺省仍是
       * Ctrl+K —— 老用户升级后行为不变。匹配交给 lib/hotkey.js：
       * 修饰键顺序、大小写、key/code 的差异都在那一层处理。 */
      const HK = window.Hotkey;
      /* 【配置来源必须与设置页一致】设置页写的是 STORE 的
       * `settings.hotkeys`（缓存在 state.hotkeys），这里也从同一处读。
       * 早期版本读 state.prefs.hotkeys —— 那条路径从来没人写过，
       * 等于「改了设置不生效」而且不报错，是最难查的一类。 */
      const hkMap = state.hotkeys || {};
      const hkCombo = hkMap.commandPalette || 'Ctrl+K';
      const hkHit = HK ? HK.matches(e, hkCombo)
        : ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k');
      if (hkHit) {
        e.preventDefault();
        /* 【优先打开命令面板，聚焦搜索框作为兜底】
         * 面板能直达任何工具与命令（含首页/设置/主题/语言），
         * 比「只是把光标放进搜索框」覆盖的场景多得多。
         * 但 cmdk.js 是独立模块，若它因为脚本加载顺序或异常没就绪，
         * 退回到原来的聚焦行为 —— 快捷键不能变成"按了没反应"。 */
        if (window.CmdPalette && typeof window.CmdPalette.toggle === 'function') {
          window.CmdPalette.toggle();
        } else if (window.LazyLib) {
          if (cmdkLoading) return;
          cmdkLoading = true;
          window.LazyLib.ensure('cmdk').then(() => {
            if (window.CmdPalette && typeof window.CmdPalette.toggle === 'function') window.CmdPalette.toggle();
            else focusSearch();
          }).catch(() => { focusSearch(); }).finally(() => { cmdkLoading = false; });
        } else {
          focusSearch();
        }
      }
    };
    document.addEventListener('click', onDocClick);
    document.addEventListener('keydown', onDocKey);
    /* 这两个是 document 级监听，整壳重建时旧的不退掉就会累积：
     * 切一次语言多一份 Ctrl+K 处理、多一份点空白关闭搜索。
     * 把退订函数交给 applyLangLabels，重建前统一调用。
     * 同时把上面那 9 个 IPC 订阅的退订函数也一并收口 —— 它们同样是
     * 「重建一次就多一份」的类型（见 shellUnsubs 的注释）。
     * 标签拖拽那三个 document 监听也在这里收口（见 tabDragUnsub）。 */
    shellCleanup = () => {
      document.removeEventListener('click', onDocClick);
      document.removeEventListener('keydown', onDocKey);
      for (const u of shellUnsubs.splice(0)) { try { u(); } catch (e) {} }
      if (typeof tabDragUnsub === 'function') {
        try { tabDragUnsub(); } catch (e) {}
        tabDragUnsub = null;
      }
    };
  }

  /* ============ 路由与渲染 ============ */
  function showView(view) {
    if (view && view.type === 'settings' && view.section) settingsSection = view.section;
    /* 【记下"上一个视图"再切】
     * 保活需要在切换时把旧页面的现场存回去，而那时 state.view 已经是新的了。
     * 所以在赋值之前留一份。 */
    prevView = state.view || null;
    state.view = view;
    render();
  }
  function openTool(toolId) {
    const t = R.get(toolId);
    if (!t) return;
    if (!state.tabs.includes(toolId)) state.tabs.push(toolId);
    pushRecent(toolId);
    showView({ type: 'tool', toolId });
  }
  function closeTab(toolId) {
    const idx = state.tabs.indexOf(toolId);
    state.tabs = state.tabs.filter(x => x !== toolId);
    /* 【关标签必须同时丢掉它的保活页】
     * 不丢的话，用户关掉标签、再重新打开同一个工具，看到的会是上次残留的内容
     * （包括旧输入与旧结果）—— 那不是"恢复"，是"幽灵"。
     * 也会让保活表里堆着已经关掉的页，白白占内存。 */
    keepAlive.delete('tool:' + toolId);
    if (state.view.type === 'tool' && state.view.toolId === toolId) {
      const next = state.tabs[Math.min(idx, state.tabs.length - 1)];
      showView(next ? { type: 'tool', toolId: next } : { type: 'home' });
    } else renderTabs();
  }

  function render() {
    renderNav(); renderBreadcrumb(); renderTabs(); renderContent();
    // 首页已经有自己那个大搜索框了。标题栏再摆一个同样的输入框，
    // 页面上就有两个搜索：用户会不知道该往哪个里打字，Ctrl+K 的焦点也会打架。
    // 所以首页收起标题栏搜索，离开首页再显示。
    if (searchWrapEl) searchWrapEl.classList.toggle('hidden', state.view.type === 'home');
  }
  // 同页重绘并保住滚动位置：renderContent 会把 contentEl.scrollTop 归零
  function rerenderKeepScroll() {
    const keepTop = contentEl ? (contentEl.scrollTop || 0) : 0;
    render();
    if (contentEl && keepTop > 0) { contentEl.scrollTop = keepTop; requestAnimationFrame(() => { if (contentEl) contentEl.scrollTop = keepTop; }); }
  }
  // 刷新：先同步高危能力状态，再重绘，保证卡片红/灰与实际开关一致
  async function refresh() {
    await loadDangerousState();
    /* 设置页用局部分区重绘：全量 render 会让异步设置页闪一下并跳回顶部。 */
    const S = window.AppSettings;
    if (state.view.type === 'settings' && S && typeof S.redrawSection === 'function' && S.redrawSection()) return;
    rerenderKeepScroll();
  }
  function renderNav() {
    /* 【独立窗口没有侧栏】它只显示一个工具，没有可高亮的导航项。
     * 直接返回 —— 少了这个守卫，下面 sidebarEl.querySelectorAll 会抛
     * TypeError，而它在 render() 里排在 renderContent 之前，
     * 于是整个独立窗口是空白的（实测确认过：body 里只有脚本标签 + 一个空的 .main）。 */
    if (!sidebarEl) return;
    const items = sidebarEl.querySelectorAll('.nav-item');
    items.forEach(el => el.classList.remove('active'));
    let sel = null;
    const v = state.view;
    if (v.type === 'home') sel = 'home';
    else if (v.type === 'fav') sel = 'fav';
    else if (v.type === 'settings') sel = 'settings';
    // 「关于」并进了设置页，导航高亮跟着落到「设置」上，
    // 否则用户从收藏/工具页跳进来会看到没有任何一项高亮。
    else if (v.type === 'about') sel = 'settings';
    else if (v.type === 'module') sel = 'module:' + v.moduleId;
    else if (v.type === 'tool') { const t = R.get(v.toolId); sel = t ? 'module:' + t.module : 'home'; }
    const el = sidebarEl.querySelector(`[data-nav="${sel}"]`);
    if (el) el.classList.add('active');
  }
  /* 面包屑：每一级都能点回去，包括最后一级（当前页）。
   *
   * 【为什么最后一级也要可点】
   * 用户在这里的典型诉求是「回到上一级」。旧实现把最后一级写成 bc-current
   * 且不挂 onclick —— 看上去是链接（蓝色）、点下去毫无反应。
   * 而「当前页」点一下应当是什么？不是"重新打开当前页"（那会让工具页重绘、
   * 输入全丢），而是**回到上一级**。这也是文件管理器地址栏的默认预期。
   *
   * 另外整条面包屑现在有 hover 反馈 + 键盘可达：以前鼠标移上去没有任何变化，
   * 用户根本不知道哪里能点。 */
  function renderBreadcrumb() {
    if (!breadcrumbEl) return;
    breadcrumbEl.innerHTML = '';
    const v = state.view;

    /* 【独立窗的面包屑就是工具名，没有层级】
     * 回退到哪儿？主窗的首页？那会把用户从专注窗口拽走。
     * 所以独立窗只渲染一个不可点的当前项。 */
    if (IS_STANDALONE) {
      const tb = R.get(bootParams.tool);
      breadcrumbEl.appendChild(div('bc-node bc-current', tb ? TN(tb) : bootParams.tool));
      return;
    }

    /* 先攒出「层级」数组，再统一渲染 —— 这样每一级的点击行为都能由它在
     * 数组里的位置推出来（末级 → 上一级），不必逐个手写。 */
    const trail = [];
    trail.push({ text: T('nav.home'), go: () => showView({ type: 'home' }) });

    if (v.type === 'module') {
      const m = R.MODULES.find(x => x.id === v.moduleId);
      /* 【查不到就不 push】原来无条件 push 一个 text 为 '' 的节点，
       * 渲染出来就是「首页 / 」—— 一个没有名字的层级，用户会以为是加载坏了。
       * 查不到模块意味着路由本身失效，此时只留「首页」一级反而是对的。 */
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

    trail.forEach((node, i) => {
      const last = i === trail.length - 1;
      const previous = i > 0 ? trail[i - 1] : null;
      if (i > 0) breadcrumbEl.appendChild(h('span', { class: 'bc-sep' }, '/'));
      /* 末级（当前页）的点击目标是**上一级**。
       * 没有上一级时（首页本身）不可点 —— 点了也不会有任何变化。 */
      let go = node.go || (last && previous ? previous.go : null);
      /* 【导航到"当前所在页"不算可点】
       * 首页这一级自带 go（回首页），于是在首页页面上它也是 bc-link ——
       * 手型光标、hover 底色、按下去毫无反应。用户会以为坏了。
       * 判据应当是「点击后视图会不会变」，而不是「有没有挂 handler」。
       * 这里直接比对：目标是首页且当前就在首页 → 不可点。
       * 其余层级（模块 / 工具）不会自己指向自己，所以只处理这一个特例，
       * 而不是写一套通用的"目标是否等于当前"比较 —— 那需要给每个 trail
       * 项补 route 信息，改动面大而收益为零。 */
      if (go && i === 0 && v.type === 'home') go = null;

      const el = h('span', {
        class: 'bc-node' + (last ? ' bc-current' : '') + (go ? ' bc-link' : ''),
        title: go && last && previous ? T('nav.backTo', { name: previous.text }) : null,
        onclick: go ? (e) => { e.preventDefault(); go(); } : null
      }, node.text);

      if (go) {
        /* 键盘可达：面包屑是导航入口，键盘用户必须能用。
         * 用 Enter 触发而不是空格 —— 它在这里的角色是链接，不是开关。 */
        el.setAttribute('role', 'link');
        el.setAttribute('tabindex', '0');
        el.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') { e.preventDefault(); go(); }
        });
      }
      breadcrumbEl.appendChild(el);
    });
  }
  function renderTabs() {
    /* 独立窗只有一个工具，没有标签栏可画。 */
    if (IS_STANDALONE || !tabbarEl) return;
    /* 委托只挂一次；attachTabDragDelegation 内部用 __heheTabDrag 做幂等。
     * 放在这里而不是 buildShell：独立窗不会走到这儿，而主窗每次重画标签栏
     * 都顺便确保一次 —— 即使壳被重建过也不会漏。
     *
     * 【退订函数存模块级，交给 shellCleanup 收口】
     * tabbarEl 是 buildShell 新建的，切语言重建后是新元素、旧标记随元素消失，
     * 于是这里会再挂一次。不记下退订函数的话，三个 document 监听永远跟着走，
     * 切 N 次语言一次拖动就发 N 次开窗请求。 */
    tabDragUnsub = attachTabDragDelegation(tabbarEl) || tabDragUnsub;
    tabbarEl.innerHTML = '';
    tabbarEl.setAttribute('role', 'tablist');   // 子项 role=tab 由 TabKeys.bind 设
    if (!state.tabs.length) return;
    for (const id of state.tabs) {
      const t = R.get(id);
      if (!t) continue;
      const tab = div('tab' + (state.view.type === 'tool' && state.view.toolId === id ? ' active' : ''));
      /* 拖拽委托要靠它反查是哪个工具（事件冒泡上来时只有 DOM，没有闭包里的 id） */
      tab.dataset.toolId = id;
      tab.appendChild(icon(t.icon));
      /* 包一层 .tab-label：省略号只能做在文本块上，
       * 给 .tab（flex 容器）加 text-overflow 不会生效。 */
      tab.appendChild(h('span', { class: 'tab-label' }, TN(t)));
      /* 【title 提示：图标 + 16px 文字时唯一的全名来源】
       * 标签压缩成 flex: 0 1 auto 之后，8 个标签时 .tab-label 实测只有
       * 16px（一个字都放不下），只剩图标。css/app.css 的注释明确写了
       * 「配合 title 悬停提示读全名」—— 但这里一直只设了 aria-label。
       * aria-label 只对读屏器生效，鼠标悬停是**看不到任何东西**的，
       * 于是窄标签对普通用户就是一堆无法分辨的图标。
       * 两者都要有：aria-label 给读屏器，title 给鼠标。 */
      tab.title = TN(t);
      const c = h('span', { class: 'tab-close' }, icon('x'));
      /* 关闭按钮是 span + click，同样进不了 Tab 序列。
       * 它的读屏名称必须带上是**哪个**标签 —— 一屏可能开着五六个标签，
       * 全读成「关闭」的话用户不知道会关掉哪一个。 */
      makeButtonLike(c, T('tab.closeNamed', { name: TN(t) }));
      /* 关闭按钮的键盘处理要在父级之前 stopPropagation：
       * 否则按下回车会同时触发「关闭」和「切换到该标签」两个动作。 */
      c.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });
      c.addEventListener('click', (e) => { e.stopPropagation(); closeTab(id); });
      tab.appendChild(c);
      tab.addEventListener('click', () => showView({ type: 'tool', toolId: id }));
      makeButtonLike(tab, TN(t));
      /* 键盘语义（role=tab / roving tabindex / ←→ Home End Delete）见 js/tab-keys.js：
       * 每个标签都 tabindex=0 的话，开六个标签要按六次 Tab 才能走进正文。 */
      window.TabKeys.bind(tab, tabbarEl, state.view.type === 'tool' && state.view.toolId === id,
        (nid) => showView({ type: 'tool', toolId: nid }), () => closeTab(id));
      // 鼠标中键关闭标签页
      tab.addEventListener('mousedown', (e) => {
        if (e.button === 1) { e.preventDefault(); e.stopPropagation(); closeTab(id); }
      });
      tabbarEl.appendChild(tab);
    }
    /* 【活跃标签必须滚入可视区】
     * 标签多到溢出（转入横向滚动）后，新打开/切到的工具其标签可能停在
     * 滚动区外 —— 用户从搜索打开一个工具，界面切过去了，标签栏却看不到
     * 它，只有右缘的渐隐暗示「右边还有标签」。浏览器（Chrome/Edge）的
     * 标准行为都是把活跃标签滚进来。
     * 用 inline:'nearest'：已经可见时是 no-op，不会在重排/普通重绘时跳动；
     * 不可见时滚到刚好贴边的位置，不做居中（居中反而让人找不到参照）。 */
    const activeTab = tabbarEl.querySelector('.tab.active');
    if (activeTab && typeof activeTab.scrollIntoView === 'function') {
      try { activeTab.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) { /* 老内核无参数形式，忽略 */ }
    }
    updateTabOverflowHint();
  }
  /* 【溢出渐隐提示的方向类维护】
   * 滚动条全局隐藏，overflow-x 兜底滚动时用户看不出「另一侧还有标签」。
   * 依据 scrollLeft / scrollWidth 给 .tabbar 挂 overflow-left / overflow-right
   * 两个类（CSS 侧按类做 18px 渐隐 mask，见 app.css）。
   * 监听 scroll + resize：滚动时方向会变，窗口伸缩会从溢出变不溢出。
   * 监听只挂一次（用 tabbarEl 上的标记做幂等），壳重建后新元素重新挂。 */
  function updateTabOverflowHint() {
    if (!tabbarEl) return;
    const el = tabbarEl;
    const apply = () => {
      /* clientWidth 含 padding，scrollWidth 只在有溢出时大于它； tolerate 1px 舍入 */
      const left = el.scrollLeft > 1;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      el.classList.toggle('overflow-left', left);
      el.classList.toggle('overflow-right', right);
    };
    apply();
    if (!el.__heheOverflowBound) {
      el.__heheOverflowBound = true;
      el.addEventListener('scroll', apply, { passive: true });
      /* ResizeObserver 在测试环境（jsdom）可能不存在，做能力探测 */
      if (typeof ResizeObserver === 'function') {
        new ResizeObserver(apply).observe(el);
      } else {
        window.addEventListener('resize', apply);
      }
    }
  }
  /* ============ 标签拖拽：重排 + 拖出成独立窗口 ============
   *
   * 【手势有两种结果，判据必须先把它们分开】
   *   · 在标签栏内**水平**移动 → 重排（调换标签顺序）
   *   · 离开标签栏（上下左右任一方向超出边界）→ 拖出为独立窗口
   *
   * v0.6.4 之前只有"向下拖 40px"这一条判据，等于只实现了后一半：
   * 用户把标签往右拖一小段，既没反应也不会重排 —— 而浏览器里这是
   * 最常见的操作（把刚打开的标签挪到顺手的位置）。往上/往左更别提：
   * 早期版本只认 dy>0，向上拖是负数，怎么拖都不会触发。
   *
   * 【为什么用"离开标签栏"而不是"某个方向的位移阈值"】
   * 位移阈值是**猜**：40px 向下成立，向上要不要 40？向左呢？
   * 每个方向一个阈值，等于四条互相打架的规则，而且它们在角落里会重叠
   * （同时满足两条判据时该算哪个？）。
   * "有没有离开标签栏"是几何事实，与方向无关，天然覆盖上下左右四个方向，
   * 而且与用户的心智一致 —— 浏览器的语义正是"拖出标签栏 = 拖出窗口"。
   *
   * 【纵向仍然留一个位移阈值兜底】
   * 标签栏只有 36px 高，往下拖 20px 就已经离开它了；但往下拖到内容区之后，
   * 指针可能还在窗口内、也还在标签栏的水平范围内（标签栏 overflow-x 很长）。
   * 单靠"离开标签栏"会让"往下轻轻蹭一下"就弹窗，那太敏感。
   * 所以纵向额外要求越过 TAB_DRAG_THRESHOLD，横向出界则立即生效
   * （横向出界意味着指针到了侧栏上，那是明确得多的意图）。
   */
  const TAB_DRAG_THRESHOLD = 40;
  /* 重排的启动阈值：横向移动超过它才开始算"在挪位置"。
   * 定 6px 而不是 0：指针按下去总会有 1~2px 的抖动，没有阈值的话
   * 用户"点一下标签"就会被记成一次 1 个位置的移动，标签会莫名其妙
   * 往前挪一格。6px 也小于手指/鼠标能有意停留的范围。 */
  const TAB_REORDER_THRESHOLD = 6;

  /* 跟手预览的浮层。整条拖拽期间只创建一次，复用同一个 <img>。
   * 放在 document.body 而不是标签栏里：它要盖在内容区上面，
   * 若留在标签栏内会被 overflow 裁掉。 */
  let dragGhostEl = null;
  function ensureDragGhost() {
    if (dragGhostEl && dragGhostEl.isConnected) return dragGhostEl;
    dragGhostEl = div('tab-drag-ghost');
    dragGhostEl.style.display = 'none';
    document.body.appendChild(dragGhostEl);
    return dragGhostEl;
  }
  function hideDragGhost() {
    if (dragGhostEl) { dragGhostEl.style.display = 'none'; dragGhostEl.innerHTML = ''; }
  }

  /* 落点指示条：一条 2px 竖线，插在"松手会落到的位置"上。
   * 绝对定位、不参与 flex 布局，所以不会把邻居推开（见 app.css 里的说明）。 */
  let dropMarkerEl = null;
  function ensureDropMarker() {
    if (dropMarkerEl && dropMarkerEl.isConnected) return dropMarkerEl;
    dropMarkerEl = div('tab-drop-marker');
    dropMarkerEl.style.display = 'none';
    document.body.appendChild(dropMarkerEl);
    return dropMarkerEl;
  }
  function hideDropMarker() {
    if (dropMarkerEl) { dropMarkerEl.style.display = 'none'; }
  }

  /* 把一条拖拽路径上的"当前顺序"算出来。
   *
   * @param {HTMLElement} bar 标签栏
   * @param {string} movingId 正在拖的工具 id
   * @param {number} clientX 指针的横坐标
   * @returns {{index:number, beforeEl:HTMLElement|null, x:number}}
   *   index    松手后它会落在第几个位置（按当前数组顺序）
   *   beforeEl 落点右侧的那个标签元素（null = 挪到最右）
   *   x        指示条应该画在哪（页面坐标）
   */
  /* 【计算逻辑已抽到 lib/tab-order.js】这里只负责从 DOM 取几何信息，
   * 然后把"算落点"这件事交给纯函数 —— 那样可以单独写测试，
   * 改手感（中线 vs 左边缘）不必读这个 3400 行的文件。 */
  function computeDropTarget(bar, movingId, clientX) {
    const tabs = [...bar.querySelectorAll('.tab')].filter((el) => el.dataset.toolId !== movingId);
    const rects = tabs.map((el) => {
      const r = el.getBoundingClientRect();
      /* 【width 要兜底】真实 DOM 的 getBoundingClientRect 一定带 width，
       * 但测试里的桩只给 left/right（它只关心这两个）。用 right-left 兜底，
       * 免得算出 NaN 导致中线判据永远为假、落点恒在末尾。 */
      const width = (typeof r.width === 'number') ? r.width : (r.right - r.left);
      return {
        id: (el.dataset && el.dataset.toolId) || '',
        left: r.left, right: r.right, width,
      };
    });
    const barLeft = bar.getBoundingClientRect().left;
    /* 【取法要容错】正常运行时挂在 window.TabOrder；测试用 new Function
     * 把这段源码装进受控作用域时没有 window —— 判一下 typeof，
     * 缺了就退回「放末尾」的安全行为（不会崩，只是退化成旧逻辑）。 */
    const TO = (typeof window !== 'undefined' && window.TabOrder)
      || (typeof globalThis !== 'undefined' && globalThis.TabOrder) || null;
    const out = TO
      ? TO.computeDropTarget(rects, clientX, barLeft)
      : { index: rects.length, x: barLeft + 16 };
    return { index: out.index, beforeEl: tabs[out.index] || null, x: out.x };
  }

  /* 把落点指示条画在视口坐标 x 处，高度与标签栏一致。
   * 【为什么用 position:fixed 而不是 absolute】绝对定位要相对最近的定位祖先，
   * 而标签栏本身没有建立定位上下文（它是普通 flex 容器）。用 fixed 直接按
   * 视口坐标画最稳，也不必去给标签栏加 position:relative（那可能影响
   * 其它布局）。 */
  function showDropMarker(bar, x) {
    const marker = ensureDropMarker();
    const r = bar.getBoundingClientRect();
    marker.style.position = 'fixed';
    marker.style.left = x + 'px';
    marker.style.top = r.top + 'px';
    marker.style.height = r.height + 'px';
    marker.style.display = '';
  }

  /* 把拖拽结果写回 state.tabs。
   * 【为什么要重新算最终下标，而不是直接用 computeDropTarget 的 index】
   * computeDropTarget 算的是"在**去掉被拖那一个**之后的数组里"的下标。
   * 真正落位时数组里还留着它，所以要按原下标换算。
   * 直接 splice(原下标,1) 再 splice(新下标,0) 正好对上 —— 因为
   * 去掉它之后的下标 i，等价于"插回原位后的位置"。 */
  function reorderTabs(movingId, targetIndex) {
    const from = state.tabs.indexOf(movingId);
    if (from < 0) return false;
    /* targetIndex 是"去掉它之后"的下标；夹在合法范围内 */
    const to = Math.max(0, Math.min(targetIndex, state.tabs.length - 1));
    /* 原地不动：直接返回，不触发重绘 —— 重绘会让工具页重新渲染，
     * 正在跑的任务可能受影响（虽然 renderTabs 只动标签栏，但没有必要多做）。 */
    if (from === to) return false;
    state.tabs.splice(from, 1);
    state.tabs.splice(to, 0, movingId);
    return true;
  }

  /* 把拖拽委托挂到标签栏上，**返回一个退订函数**。
   *
   * 【为什么必须返回退订】三个监听挂在 document 上，而 tabbarEl 是
   * buildShell() 每次新建的元素 —— 切一次语言（applyLangLabels →
   * body.innerHTML='' → buildShell）就换一个新标签栏，旧标签栏上的
   * __heheTabDrag 标记随元素一起被丢弃，于是新元素会再挂一次。
   * 挂上去的三个 document 监听从不退订，切 N 次语言就有 N 份：
   * 一次拖动会触发 N 次开窗请求，用户得到 N 个独立窗口。
   * shellCleanup 早就收口了 click / keydown 与 9 个 IPC 订阅，
   * 唯独这三个漏在外面 —— 这就是那个缺口。 */
  function attachTabDragDelegation(bar) {
    if (!bar || bar.__heheTabDrag) return null;
    bar.__heheTabDrag = true;

    let dragState = null;
    /* 用 rAF 节流：pointermove 触发频率可达每秒上百次，
     * 每次都写 style 会让主线程忙于样式计算，反而拖不跟手。 */
    let rafPending = false;
    let lastX = 0, lastY = 0;

    const applyGhostPos = () => {
      rafPending = false;
      if (!dragState || !dragGhostEl || dragGhostEl.style.display === 'none') return;
      /* 偏移 14px 让预览不被指针挡住，用户能看见自己抓着的是什么 */
      dragGhostEl.style.transform = 'translate3d(' + (lastX + 14) + 'px,' + (lastY + 14) + 'px,0)';
    };
    const scheduleGhostPos = (x, y) => {
      lastX = x; lastY = y;
      if (rafPending) return;
      rafPending = true;
      requestAnimationFrame(applyGhostPos);
    };

    /* 清掉拖拽留下的视觉状态。
     *
     * 【必须显式接 st，不能读外层的 dragState】
     * finish / onCancel 的顺序都是「先置空 dragState，再清理」，所以函数执行时
     * dragState 早已是 null —— 读它的话两个 class 一个也清不掉。实测到的残留：
     *   · 拖出成窗口（不拖回）→ 松手后标签仍是 tab-drag-out（半透明 + 虚线框），
     *     而 finish 的拖出分支 return 前不调 renderTabs，没有任何重建会抹掉它；
     *   · 重排但落点没变（changed=false 提前 return）→ tab-reorder 残留，
     *     标签永久 opacity 0.6 且 z-index 压在邻项之上；
     *   · pointercancel → 同样残留。
     * 只有「重排成功」那条路径因为调了 renderTabs() 重建 DOM 才碰巧清掉 ——
     * 所以这个 bug 在开发时极难遇到，用户却会稳定撞上。
     *
     * 残留还会级联：下次拖同一个标签时 onDown 重建 dragState 但不清旧 class，
     * 一旦进入重排，标签就同时带 tab-drag-out 与 tab-reorder ——
     * 正是注释里反复强调「两套视觉必须一眼分开」要避免的状态。
     *
     * @param {object|null} st 本次拖拽的状态快照；拿不到（unsub）时传 null，
     *   走下面的兜底扫描。
     */
    const clearVisual = (st) => {
      const tabEl = st && st.tabEl;
      if (tabEl) {
        tabEl.classList.remove('tab-drag-out');
        tabEl.classList.remove('tab-reorder');
      }
      /* 兜底：unsub 时拿不到 st，把标签栏里所有标签扫一遍。
       * 正常路径不会有多余标签带这两个 class，扫描的代价可以忽略
       * （标签数量是个位数），而漏掉一个就又是永久残留。 */
      if (!tabEl && bar && typeof bar.querySelectorAll === 'function') {
        for (const el of bar.querySelectorAll('.tab')) {
          el.classList.remove('tab-drag-out');
          el.classList.remove('tab-reorder');
        }
      }
      hideDragGhost();
      hideDropMarker();
      bar.classList.remove('dragging');
    };

    const onDown = (e) => {
      if (e.button !== 0) return;                       // 只认主键
      const tab = e.target.closest && e.target.closest('.tab');
      if (!tab) return;
      if (e.target.closest('.tab-close')) return;       // 点关闭按钮 ≠ 拖走

      dragState = {
        toolId: tab.dataset.toolId || '',
        tabEl: tab,
        startX: e.clientX,
        startY: e.clientY,
        /* out      = 松手会弹成独立窗口
           reorder  = 正在重排（已越过横向阈值、且还没离开标签栏）
           targetIndex = 松手后会落在去掉自己之后的下标 */
        out: false,
        reorder: false,
        targetIndex: 0,
        ghostReady: false,
        pointerId: e.pointerId,
      };
      try { tab.setPointerCapture(e.pointerId); } catch (err) { /* 合成事件不支持，忽略 */ }
    };

    const onMove = (e) => {
      if (!dragState || e.pointerId !== dragState.pointerId) return;
      const st = dragState;
      const dx = e.clientX - st.startX;
      const dy = e.clientY - st.startY;
      const adx = Math.abs(dx), ady = Math.abs(dy);

      /* ---- ① 先判"是否要拖出" ----
       * 四个方向一视同仁：指针离开标签栏就算拖出。
       *
       * 【为什么纵向要 40px 阈值、横向只要越过边界】
       * 标签栏只有 36px 高。往下拖 20px 就已经出界了，可"手抖一下"也能到
       * 20px —— 不设阈值会让轻轻一蹭就弹窗。
       * 横向出界（左/右）不一样：指针已经压到侧栏或窗口边缘上了，
       * 跨越的距离天然就短（标签栏两侧只有 16px 内边距），意图明确得多。
       * 所以横向的判据是「越过 bar 的左/右边界」，不再额外要求 40px 位移。
       *
       * 【为什么不能写成 `adx > TAB_DRAG_THRESHOLD || ady > ...`】
       * 那会把"横向出界但只移了 20px"漏进重排分支：标签变半透明、画出落点
       * 竖线，松手后如果落点恰好是原位就什么都不发生 —— 用户想"往左拖出去"，
       * 得到的是闪一下就恢复原状。实测过：标签栏 (0,0)-(600,36)、从 x=20 起手
       * 拖到 x=-4，adx 只有 24，旧写法 out 恒为 false。
       *
       * 【为什么保留"纵向深拖"这条路】
       * 指针拖到窗口外再拖回来时，出界那一刻可能已经判过 out 了；
       * 这条只处理"指针还在标签栏矩形内、但纵向已经拖得很深"的边界情况，
       * 与 v0.6.4 的行为保持连续 —— 老用户的手势不能突然失灵。
       */
      const barRect = bar.getBoundingClientRect();
      const outLeft = e.clientX < barRect.left;
      const outRight = e.clientX > barRect.right;
      const outVert = e.clientY < barRect.top || e.clientY > barRect.bottom;
      const outside = outLeft || outRight || outVert;
      /* 横向越界（含"已越过左右边界"）只需越过重排阈值即可认定意图；
       * 纵向越界要 40px 兜底（防手抖）；矩形内只认纵向深拖。 */
      const horizontalOut = (outLeft || outRight) && adx > TAB_REORDER_THRESHOLD;
      const verticalOut = outVert && ady > TAB_DRAG_THRESHOLD;
      const nowOut = outside
        ? (horizontalOut || verticalOut)
        : (ady > TAB_DRAG_THRESHOLD && ady > adx * 2);

      if (nowOut !== st.out) {
        st.out = nowOut;
        st.tabEl.classList.toggle('tab-drag-out', nowOut);
        if (nowOut) {
          /* 转为"拖出"：重排状态必须立刻撤掉，否则标签会同时带着
           * 重排（半透明）与拖出（虚线框）两套视觉，用户分不清松手会怎样。 */
          st.reorder = false;
          st.tabEl.classList.remove('tab-reorder');
          hideDropMarker();
          bar.classList.add('dragging');

          /* 刚越过阈值：这时才去截图（而不是按下就截）。
           * 好处是"只是拖去重排"和"只是点了一下标签"都不产生截图开销。
           *
           * 【截图回来时必须校验「还是不是同一次拖拽」】
           * 用局部 const st 抓住发起截图那一刻的 dragState，回来先比指针身份：
           *   · 只判 dragState.out 是不够的 —— 用户在等待期间松手、再重新按下
           *     另一个标签并拖出，新的一轮 dragState.out 同样是 true，
           *     于是上一轮的截图会盖到这一轮的预览上（预览内容是错的工具页）。
           *   · 这个窗口只有 5ms 宽（实测截图预热后 5ms），但合成事件与
           *     慢机器上确实能撞上；而且 fallback 卡片里的工具名读全局
           *     dragState 时，错的是**名字**，用户看到的是"图标对、名字错"。
           * 所以下面一律从 st 取，不再碰全局。 */
          const ghost = ensureDragGhost();
          if (!st.ghostReady) {
            st.ghostReady = true;
            captureContentThumb().then((url) => {
              if (dragState !== st || !st.out) return;
              if (!url) {
                /* 拿不到图也要有反馈：退回一个只有图标 + 名字的小卡片。
                 * 静默什么都不显示会让用户以为拖拽没生效。 */
                ghost.innerHTML = '';
                const t = R.get(st.toolId);
                ghost.appendChild(div('tab-drag-ghost-fallback',
                  t ? icon(t.icon, 'icon-lg') : null,
                  t ? TN(t) : (st.toolId || '')));
              } else {
                ghost.innerHTML = '';
                ghost.appendChild(h('img', { src: url, alt: '' }));
              }
              /* 【先落位，再显示 —— 不能等第一次 rAF】
               * 浮层的 transform 初始是空的，等于画在 (0,0)。若这里只把它
               * 显示出来、位置留给下一次 rAF，就会出现一帧「预览从窗口左上角
               * 窜到指针下面」。本地机器这一帧只有 ~16ms，且刚好被
               * opacity 0→0.94 的入场遮住，看不出来；CI 没有 GPU、rAF 被拖慢，
               * 这一帧就变得可见 —— 实测 G4（预览跟着指针）在 CI 上拿到空
               * transform，本地却一直是绿的。
               * 所以位置同步写好（不经过 rAF），后续移动仍走 rAF 节流。 */
              const gx = lastX || e.clientX;
              const gy = lastY || e.clientY;
              ghost.style.transform = 'translate3d(' + (gx + 14) + 'px,' + (gy + 14) + 'px,0)';
              ghost.style.display = '';
              ghost.classList.add('show');
              /* 仍排一次：万一上面算出的坐标已经过期（用户在截图期间又移动过），
               * 下一帧会校正到最新位置。 */
              scheduleGhostPos(gx, gy);
            });
          }
        } else {
          hideDragGhost();
          bar.classList.remove('dragging');
          /* 【拖回标签栏时必须复位 ghostReady，否则再拖出去就永远没有预览】
           * hideDragGhost 会把浮层 innerHTML 清空、display 设 none，但 ghostReady
           * 还停在 true。再次越过阈值时 `if (!st.ghostReady)` 为假 —— 截图分支
           * 被整个跳过；而 applyGhostPos 里又有「display === 'none' 就 return」，
           * 于是浮层既不重新截图、也不重新显示。
           * 用户看到的是：标签半透明 + 虚线框都在，唯独没有跟着指针的预览图。
           *
           * 触发路径很自然：拖出去时犹豫了一下、拖回来又想拖出去；
           * 或者先试着往上拖、觉得不对又拖下去。
           *
           * 【为什么是复位标志，而不是改判"浮层里有没有内容"】
           * 两种写法都能修，但复位标志更直接：它表达的是"这一轮拖出还没截图"。
           * 而"有没有内容"会受截图失败影响 —— 截图失败时浮层里是降级卡片
           * （有内容），那就不该再截一次；反之成功时有一张图，也不该再截。
           * 两者语义不同，混用会让"截图失败后重试"的行为变得难以推理。
           * 正在飞的那次截图回调自带 `dragState !== st || !st.out` 校验，
           * 拖回后它会自行作废，不需要在这里额外取消。 */
          st.ghostReady = false;
        }
      }

      /* ---- ② 没在拖出时：走重排 ----
       * 【为什么重排只在"没有 out"时进行】
       * 一旦进入拖出状态，标签位置就不该再跟着指针变 —— 用户此时意图是
       * "把它弄出去"，中途又在列表里挪来挪去会让人困惑，而且松手开的是
       * 独立窗口、原标签本来也不动。
       */
      if (!st.out) {
        const movingHorizontally = adx > TAB_REORDER_THRESHOLD && adx > ady;
        if (movingHorizontally) {
          st.reorder = true;
          st.tabEl.classList.add('tab-reorder');
          bar.classList.add('dragging');
          const target = computeDropTarget(bar, st.toolId, e.clientX);
          st.targetIndex = target.index;
          showDropMarker(bar, target.x);
        } else if (st.reorder) {
          /* 又拖回到阈值以内：撤掉重排视觉，避免"只是抖了一下"留下痕迹 */
          st.reorder = false;
          st.tabEl.classList.remove('tab-reorder');
          hideDropMarker();
        }
      }

      if (st.out) scheduleGhostPos(e.clientX, e.clientY);
    };

    const finish = (e) => {
      if (!dragState || (e && e.pointerId !== dragState.pointerId)) return;
      const st = dragState;
      dragState = null;
      /* 顺序是硬的：先存 st 再置空，然后把 st 交给 clearVisual ——
       * 传进去而不是让它读全局，因为全局这一刻已经是 null（见 clearVisual 的说明）。 */
      clearVisual(st);
      if (!st.toolId) return;

      /* 松手分三种结果：
       *   拖出 → 开独立窗口（原标签保留，见下方说明）
       *   重排 → 改写 state.tabs 顺序，然后重画标签栏
       *   都不是 → 交给 click 事件处理（切换到该标签） */
      if (st.out) {
        /* 【不关闭原标签】用户可能只是想"多开一个"；而且工具页可能正在跑任务，
         * 关标签会触发页面清理、任务中断。 */
        invoke(Channels.CHANNELS.APP.OPEN_TOOL_WINDOW, st.toolId).catch((err) => {
          /* errText 对空值返回「操作失败」，会把「窗口打开失败」这个更具体的
           * 兜底顶掉 —— 所以只在真有 err 时过人话层。 */
          toast(err ? window.api.errText(err) : T('app.windowFail'), 'error');
        });
        return;
      }
      if (!st.reorder) return;

      const from = state.tabs.indexOf(st.toolId);
      const changed = reorderTabs(st.toolId, st.targetIndex);
      if (!changed) return;
      void from;
      /* 【只重画标签栏，不调 render()】
       * render() 会走 renderContent → runPageCleanup，把工具页整个重建。
       * 用户只是把标签挪了个位置，正在跑的任务不该因此中断一遍。
       * renderTabs 足够：它只重建标签栏 DOM，不动内容区。 */
      renderTabs();
    };
    const onCancel = () => {
      const st = dragState;
      dragState = null;
      /* 同样要把 st 传进去 —— 置空之后再读全局是读不到的。 */
      clearVisual(st);
    };

    bar.addEventListener('pointerdown', onDown);
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', finish);
    document.addEventListener('pointercancel', onCancel);

    /* 退订要连 bar 上的 pointerdown 一起退：整个壳都换新元素了，
     * 留着旧 bar 的监听没有意义（旧 bar 已被 GC 掉，但退订函数是
     * 唯一能让「挂了哪些监听」这件事有始有终的地方）。 */
    return function unsubTabDrag() {
      try { bar.removeEventListener('pointerdown', onDown); } catch (e) {}
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', finish);
      document.removeEventListener('pointercancel', onCancel);
      try { delete bar.__heheTabDrag; } catch (e) { bar.__heheTabDrag = false; }
      /* 拖拽可能正在进行中（用户在拖的时候切了语言），所以先取快照再清。
       * 快照为空时 clearVisual 会走兜底扫描，把标签栏里所有标签的两个 class
       * 都扫掉 —— 整个壳都要换掉了，任何残留都该抹掉。 */
      const st = dragState;
      dragState = null;
      clearVisual(st);
    };
  }

  /* 取内容区缩略图。失败返回 null（调用方降级成图标卡片）。 */
  async function captureContentThumb() {
    try {
      const el = document.querySelector('.content');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      if (r.width < 20 || r.height < 20) return null;
      const url = await invoke(Channels.CHANNELS.WIN.THUMBNAIL, {
        x: r.left, y: r.top, width: r.width, height: r.height,
      });
      return typeof url === 'string' && url.indexOf('data:') === 0 ? url : null;
    } catch (e) {
      return null;
    }
  }


  /* ============ 页面级保活（keep-alive）============
   *
   * 【为什么需要】
   * 原实现每次切页都 `contentEl.innerHTML = ''` 然后整页重建。于是
   * 「文本统计」里粘好的几千字、JSON 格式化后的结果、正则测试的匹配列表，
   * 切到别的标签再切回来**全没了**，页面回到刚打开的样子。
   * 用户的原话：「切换标签页再回到原标签页东西怎么全没了」。
   *
   * 【保活什么、不保活什么】
   *   工具页 → 保活（用户真正会在里面输入内容、看结果的地方）
   *   首页 / 收藏 / 模块页 / 设置 → 不保活（都是"重新生成也一样的"展示页，
   *     保活只会让「主题换了颜色没跟着变」这类问题冒出来）
   *
   * 【为什么按 toolId 存，而不是只存"当前页"】
   * 用户可能开着 5 个标签，来回切。只存一张会退化成 LRU=1：
   * 切 A→B→C 回来，A 已经被冲掉了。按 toolId 存才能真的"各是各的"。
   *
   * 【上限与淘汰】
   * 保活的页带着完整 DOM（含用户输入）。截图/OCR 这类工具一页可能几十 MB。
   * 所以设 KEEPALIVE_MAX，超了就淘汰**最久没访问**的那个（LRU）。
   * 淘汰时走与切页相同的清理流程，避免泄漏定时器/监听。
   *
   * 【关键设计决定：保 DOM，而不是"重建 + 回填值"】
   * 第一版走的是"切回来时重新 render，再把表单值写回去"。实测不够 ——
   * 用户看到的"东西"不只是输入框：
   *   · JSON 格式化后的结果区（工具 append 的）
   *   · 正则测试的匹配列表
   *   · 已选好的文件列表、缩略图
   * 这些是**运行时生成的结构**，回填表单值恢复不了。
   * 所以改成保留整个 page 节点、切回来时原样贴回去。
   *
   * 【那切页清理怎么办 —— 这是最容易搞错的一点】
   * 原逻辑：切页 → runPageCleanup() 把 onCleanup 登记的定时器/订阅拆掉。
   * 保住 DOM 但不清理，那些页的定时器会在后台一直跑（本项目刻意修过
   * 「长任务切页不停」，不能退回去）。
   *
   * 所以：**照常清理**（后台任务该停就停，这是既定设计），
   * 同时保住 DOM（用户看到的输入与结果都还在）。
   * 代价是"保活页里正在跑的任务会被停掉" —— 这是对的：
   * 用户切走就意味着不在看它，任务该停。但**已经跑完的结果**会留在 DOM 里。
   *
   * 一句话：**保住"用户看到的"，不保"后台正在跑的"**。 */
  /* 【保活上限：默认 6，可在设置里 1~10 调整】
   * 为什么需要可调：保活页带着完整 DOM（截图/OCR 一页可能几十 MB）。
   * 开得多的人希望别丢状态，用轻量工具的人希望别吃内存 —— 这是纯偏好，
   * 没有"正确值"，所以交给用户。
   * 写成 let 而不是 const，因为设置页保存后要立刻生效（不必重启）。 */
  const KEEPALIVE_MIN = 1;
  const KEEPALIVE_MAX_LIMIT = 10;
  let KEEPALIVE_MAX = 6;
  /** @type {Map<string, {el: Element, scrollTop: number, stamp: number, cleanups: Function[], enters: Function[]}>} */
  const keepAlive = new Map();
  let keepAliveSeq = 0;
  /* 上一个视图：showView 在切换前留一份，供 snapshotCurrentPage 用。
   * 为什么需要：renderContent 执行时 state.view 已经是新页面了。 */
  let prevView = null;

  /** 把设置里的保活上限夹到合法区间并应用（超出就立刻淘汰）。 */
  function applyKeepAliveLimit(v) {
    /* 夹取规则在 lib/keepalive-policy.js，设置页与这里共用同一套区间。 */
    const n = KeepAlivePolicy ? KeepAlivePolicy.clampLimit(v, { min: KEEPALIVE_MIN, max: KEEPALIVE_MAX_LIMIT, fallback: 6 })
      : Math.min(KEEPALIVE_MAX_LIMIT, Math.max(KEEPALIVE_MIN, Math.round(Number(v) || 6)));
    KEEPALIVE_MAX = n;
    /* 【调小之后要立刻生效，不能等下次开新标签】
     * 用户把上限从 10 改成 3，期望是"现在就只留 3 个"。
     * 不立刻淘汰的话，内存占用要等下一次切页才降下来 —— 用户会以为没生效。 */
    while (keepAlive.size > KEEPALIVE_MAX) evictOne();
    return n;
  }

  /** 淘汰最久未访问的保活页。
   *  【这里不能调 runPageCleanup()】页面切走时已清过；pageCleanupFns 是全局队列，
   *  装的是当前页的清理函数，再调会掐掉当前页的轮询/定时器（KA-5 锁的就是不许调）。 */
  function evictOne() {
    /* “谁最旧”是纯函数，单独可测；这里只负责执行该页的清理。 */
    let oldestKey = KeepAlivePolicy ? KeepAlivePolicy.oldestKey(keepAlive) : null;
    if (!KeepAlivePolicy) {
      let oldestStamp = Infinity;
      for (const [k, v] of keepAlive) if (oldestKey === null || v.stamp < oldestStamp) { oldestKey = k; oldestStamp = v.stamp; }
    }
    if (oldestKey === null) return;
    const oldest = keepAlive.get(oldestKey);
    /* 淘汰必须连带清理并消费掉 cleanups（幂等：正常离开时已跑过一遍，但非幂等的清理不能双发）。 */
    if (oldest && Array.isArray(oldest.cleanups)) {
      for (const fn of oldest.cleanups) {
        try { fn(); } catch (e) { console.warn('cleanup(evict)', e); }
      }
      oldest.cleanups = [];
    }
    keepAlive.delete(oldestKey);
  }

  /* 丢弃某工具页的保活快照（清空数据后旧页内存态已过期，防剪贴板历史写回）；在当前页时不丢。 */
  function dropKeptPage(toolId) {
    if (!toolId || (state.view && state.view.type === 'tool' && state.view.toolId === toolId)) return false;
    const key = 'tool:' + toolId, rec = keepAlive.get(key);
    if (!rec) return false;
    for (const fn of (rec.cleanups || [])) { try { fn(); } catch (e) { console.warn('cleanup(dropKeptPage)', e); } }
    rec.cleanups = [];
    keepAlive.delete(key);
    return true;
  }

  /* ============ 用户可调偏好（统一缓存）============
   *
   * 【为什么同步缓存】
   * 这些值在渲染期就要用（pushRecent 要立刻截断数组、拖拽展开要立刻判上限）。
   * 让每个使用点 await 会把一堆同步函数改成 async，扩散面太大。
   * 所以启动时一次性拉全量到内存，之后同步读。
   *
   * 【规格表在哪】lib/prefs-spec.js —— 默认值/区间/类型都定义在那儿，
   * 设置页与使用点共用同一份，不会漂移。
   *
   * 【改动入口只有设置页】
   * Prefs.set 由设置页调用（写 store + 更新内存）。工具页只读。
   * 这是刻意保持的边界：不给工具页留第二个"偷偷改全局配置"的口子。
   */
  const Prefs = {
    /** @type {Record<string, any>} */
    _v: {},
    get(key) {
      const spec = window.PrefsSpec && window.PrefsSpec.SPECS[key];
      if (!spec) return undefined;
      const v = this._v[key];
      return (v === undefined || v === null) ? spec.def : v;
    },
    async set(key, raw) {
      if (!window.PrefsSpec) return undefined;
      const n = window.PrefsSpec.normalize(key, raw);
      if (n === undefined) return undefined;
      /* 只写这一个键，避免多窗口互相覆盖；写盘失败回滚并上报。 */
      const prev = this._v[key]; this._v[key] = n;
      try { await invoke(Channels.CHANNELS.STORE.SET, 'settings.prefs.' + key, n); }
      catch (e) {
        if (!isDesktop) return n;
        if (prev === undefined) delete this._v[key]; else this._v[key] = prev;
        throw e;
      }
      return n;
    },
    /** 收到广播时把缓存对齐到 store 里的值（不写盘、不重绘）。 */
    applyFromStore(saved) {
      if (!window.PrefsSpec || !saved || typeof saved !== 'object') return;
      const out = {};
      for (const k of Object.keys(window.PrefsSpec.SPECS)) {
        const raw = saved[k] !== undefined ? saved[k] : window.PrefsSpec.SPECS[k].def;
        out[k] = window.PrefsSpec.normalize(k, raw);
      }
      this._v = out;
    },
    async load() {
      if (!window.PrefsSpec) return;
      let stored = {};
      try {
        const saved = await invoke(Channels.CHANNELS.STORE.GET, 'settings.prefs', null);
        if (saved && typeof saved === 'object') stored = saved;
      } catch (e) { /* 用默认值 */ }
      const out = {};
      for (const k of Object.keys(window.PrefsSpec.SPECS)) {
        const raw = stored[k] !== undefined ? stored[k] : window.PrefsSpec.SPECS[k].def;
        out[k] = window.PrefsSpec.normalize(k, raw);
      }
      this._v = out;
    },
  };
  /* 把真实实现挂到 window.Prefs，供工具页同步读。
   * 【为什么要覆盖】lib/prefs-spec.js 里那份只是"永不返回 undefined"的兜底，
   * 真实值只有 app.js 拿得到（它持有 invoke 与缓存）。 */
  window.Prefs = Prefs;

  /* 页面级清理：切换页面时清理上一个工具页注册的定时器/监听，防止资源泄漏 */
  let pageCleanupFns = [];
  /* 【入场钩子：只在「保活复用」时跑，首次 render 不跑】
   * 有些东西切页时被拆掉、但复用时要重新接上 —— 最典型的是
   * `sched:once-fired` 这类一次性事件订阅：初次 render 时注册、
   * 切页时退订，复用路径不重新 render，于是定时任务真的触发时
   * 这个页面再也收不到，界面永远停在旧数据上。
   *
   * 与 onCleanup 分开而不是合成一个：清理函数是「离开时把东西关掉」，
   * 入场钩子是「回来时把该开的重新开（但不要重启用户已经关掉的东西）」，
   * 两者语义不同，混在一起会诱导把 reset 逻辑写进错的那一边。 */
  let pageEnterFns = [];
  /* 注册页面卸载清理函数。
   * 【幂等保护】同一个函数重复注册会被去重：某些流程（如「检查更新」失败后重试）
   * 可能在同一次页面生命周期里多次调用，不去重就会重复执行清理。 */
  function onCleanup(fn) {
    if (typeof fn !== 'function') return;
    if (pageCleanupFns.indexOf(fn) === -1) pageCleanupFns.push(fn);
  }
  /* 注册「保活复用时」要跑一次的钩子（见 pageEnterFns 的说明）。 */
  function onEnter(fn) {
    if (typeof fn !== 'function') return;
    if (pageEnterFns.indexOf(fn) === -1) pageEnterFns.push(fn);
  }
  function runPageCleanup() {
    pageCleanupFns.forEach(f => { try { f(); } catch (e) { console.warn('cleanup', e); } });
    pageCleanupFns = [];
    /* 入场钩子随页面一起作废：它们属于「刚才那一页」的生命周期。
     * 复用时由保活记录里的副本重新装回（见 renderContent 的复用分支）。 */
    pageEnterFns = [];
  }
  /* 首帧入场：只在**整个进程的第一次**渲染时播放一次。
     每次切页面都重放会显得多余（用户点了下菜单，内容自己又淡入一遍），
     所以用模块级标记而不是列在 class 上就完事。 */
  let firstPaintDone = false;
  function renderContent() {
    const v = state.view;
    const pageKey = canKeepAlive(v) ? ('tool:' + v.toolId) : null;

    /* 先把"离开当前页"该做的事做完：
     *   ① 抓现场（滚动位置；DOM 本身会被保活引用着，不会丢）
     *   ② 清理定时器/订阅（既定设计，不因保活而改变）
     * ⚠️ 用 prevView 而不是 state.view —— 见 snapshotCurrentPage 的说明。 */
    /* 【先抓下这一页的清理函数，再清空】
     * 保活复用的页面需要能再次被清理（否则第二次切走时没有任何清理函数，
     * 后台任务就永远停不下来）。清理队列是全局单例，runPageCleanup 之后
     * 就空了，所以必须在调用**之前**留一份到保活记录里。 */
    const leavingView = prevView;
    const leavingCleanups = pageCleanupFns.slice();
    const leavingEnters = pageEnterFns.slice();
    snapshotCurrentPage(prevView && prevView.type, prevView && prevView.toolId);
    runPageCleanup();
    if (leavingView && canKeepAlive(leavingView)) {
      const rec = keepAlive.get('tool:' + leavingView.toolId);
      if (rec) {
        rec.cleanups = leavingCleanups;
        rec.enters = leavingEnters;
      }
    }
    /* 【必须在清空 prevView 之前留一份】
     * 下面"是不是原地重绘"的判据要看它。写成先清空再读，
     * cameFrom 永远是 null，判据退化成"每次重绘都丢保活" ——
     * 那样切走再切回来也会重建，保活等于没做。 */
    const cameFrom = prevView;
    prevView = null;

    /* ===== 保活只对"真的换页"有效 =====
     *
     * 【问题】保活是"切走时把旧 DOM 存起来，切回来贴回去"。
     * 但有一类重绘**不是换页**：用户人还在这一页上，只是数据变了要重画
     * （例如在高危占位卡里直接开启能力后调 render()）。这时 keepAlive 里
     * 仍然存着这一页的**旧 DOM**，复用路径会把它原样贴回来 —— 于是能力
     * 明明已经开启，用户看到的还是那张"该工具未启用"的占位卡，点开关
     * 等于没反应。实测 test-danger-inline-enable 的红就是这条：
     * `stillLocked: true`。
     *
     * 【判据】prevView 只在 showView（真的换页）里赋值。
     *   - prevView 为 null  → 本次不是换页，是原地重绘 → 必须丢掉旧页重建
     *   - prevView 与当前视图相同 → 同上（showView 到同一个视图）
     *   - prevView 是别的视图 → 这才是"切回来"，复用是对的
     * 这条判据比"看 keepAlive 里有没有"更准：后者两种情况都会命中。 */
    const isSamePageRerender = !cameFrom ||
      (cameFrom.type === v.type && cameFrom.toolId === v.toolId);
    if (isSamePageRerender && pageKey) keepAlive.delete(pageKey);

    /* 【换页必须清空页面内快捷键】
     * PageHotkeys 只有一张全局表，注册动作发生在各页自己的 render/onEnter 里。
     * 不清的话，离开 A 页之后 A 页注册的键**依然生效**：在任意别的页面上按
     * Ctrl+Enter，会去点 A 页那个（已经不在视图里的）开始按钮 ——
     * 用户看到的是"什么也没发生"，而后台真的跑起来了。
     * 清空点放在这里：它是所有渲染路径的必经之处，紧接着页面会自己重新注册
     * （重建走 render，复用走 onEnter，两条路都补过注册）。 */
    if (window.PageHotkeys) window.PageHotkeys.clear();

    /* ===== 复用路径：这个工具页之前保活着，原样贴回去 =====
     *
     * 【为什么直接 append 旧节点就够了】
     * 因为保活保的是**整个 page 元素**：输入框的值、运行结果、已选文件列表、
     * 缩略图、滚动位置全在里面。贴回去就是用户离开时看到的那一屏。
     *
     * 【唯一不会恢复的是"后台任务"】
     * 切页时 runPageCleanup 已经把定时器/轮询拆了。所以如果用户切走时某个工具
     * 正在跑长任务，切回来会看到"停在中途"的画面 —— 那是对的：
     * 用户切走就意味着不在看它，任务本来就该停（这条是既定设计，
     * 见 v0.6.6 修的「长任务切页不停」）。
     * 已经跑完的结果不受影响，仍然留在页面上。 */
    if (pageKey && keepAlive.has(pageKey)) {
      const rec = keepAlive.get(pageKey);
      rec.stamp = ++keepAliveSeq;
      contentEl.innerHTML = '';
      contentEl.appendChild(rec.el);
      /* 【复用时必须把清理函数装回全局队列】
       * 这是「保活页第二次切走时后台任务停不下来」的根因：
       * runPageCleanup 在离开时已把全局队列清空，复用路径又绕过 renderToolPage，
       * 于是这次回来之后队列是空的 —— 用户重新开启的录屏/剪贴板监听/自动刷新
       * 再也没有任何函数能在离开时把它们关掉。
       * 装回的是**上一次离开时保存的副本**（见上方 leavingCleanups）：
       * 它们闭包捕获的 timer/watching/recording 变量与这块 DOM 属于同一代，
       * 因此对「重新开启」产生的新 timer 依然有效（变量是 let，闭包读的是当前值）。 */
      if (Array.isArray(rec.cleanups) && rec.cleanups.length) {
        for (const fn of rec.cleanups) {
          if (pageCleanupFns.indexOf(fn) === -1) pageCleanupFns.push(fn);
        }
      }
      /* 入场钩子：复用路径不 render，一次性事件订阅要在这里补回。
       * 传 toolId 让钩子能区分用途（多数钩子不看参数）。 */
      if (Array.isArray(rec.enters) && rec.enters.length) {
        for (const fn of rec.enters) {
          if (pageEnterFns.indexOf(fn) === -1) pageEnterFns.push(fn);
        }
      }
      /* 滚动位置要等浏览器算完布局才生效，所以放到下一帧。 */
      const top = rec.scrollTop || 0;
      contentEl.scrollTop = top;
      requestAnimationFrame(() => { contentEl.scrollTop = top; });
      /* 【跑入场钩子：让页面把瞬时状态复位、把一次性订阅接回】
       * 放在 DOM 贴回之后、下一帧之前 —— 钩子里可能要读 DOM 尺寸。
       * 失败不能影响切页本身（一个工具的钩子坏了不该让整页白屏），
       * 但必须记日志，不能静默（静默等于把「复位没生效」变成不可见缺陷）。 */
      if (Array.isArray(rec.enters) && rec.enters.length) {
        for (const fn of rec.enters) {
          try { fn(v.toolId); } catch (e) { console.warn('[lifecycle] onEnter 失败', v.toolId, e); }
        }
      }
      /* 【保活复用也要接住全局拖拽/剪贴板面板送来的内容】
       * 复用路径不 render，page 里 filePicker 建立时安排的
       * setTimeout(0) 早就跑完了 —— 如果不在这里补一次，
       * 用户往一个「已经打开的工具页」拖文件，路由正确、面板正确、
       * openTool 正确，然后文件在 __pendingDrop 里躺 30 秒后静默蒸发。
       * （真机实测确认过这个缺陷：pendingLeft=true、列表 0 行。）
       *
       * 做法：从复用的 page 里找到 filePicker 的 API（挂在根元素
       * `__picker` 属性上），显式调它的 consumePendingDrop。
       * 消费内部先 takePending（取不到就直接返回），所以普通切页
       * 没有副作用。延迟到 setTimeout(0)：等页面真正贴回 DOM、
       * fileList 的行渲染就绪后再 add。 */
      if (v.type === 'tool' && window.__pendingDrop) {
        setTimeout(() => { if (window.PasteDrop) window.PasteDrop.consumePending(rec.el, v.toolId); }, 0);
      }
      /* 【剪贴板面板的内容同样要接】与拖拽同一个缺陷：保活复用不 render，
       * renderToolPage 尾部安排的 setTimeout(0) 早已跑完。
       * consumePendingClip 内部先 takePendingClip（取不到即返回），
       * 普通切页无副作用。 */
      if (v.type === 'tool' && window.__pendingClip) {
        setTimeout(() => { try { consumePendingClip(rec.el, v.toolId); } catch (e) {} }, 0);
      }
      return;
    }

    contentEl.innerHTML = '';
    contentEl.scrollTop = 0;
    const page = div('page');
    if (!firstPaintDone) page.classList.add('page-enter');
    firstPaintDone = true;
    try {
      if (v.type === 'home') renderHome(page);
      else if (v.type === 'fav') renderFavPage(page);
      else if (v.type === 'module') renderModulePage(page, v.moduleId);
      else if (v.type === 'tool') {
        /* 工具页现在是 async（未启用的高危工具需要在卡片里查询能力名与状态）。
         * 不能在这里 await：renderContent 被同步调用（切换视图、渲染循环），
         * 改成异步会把「先清空再填充」的顺序打乱，出现短暂白屏。
         * 所以让它在后台跑，异常单独兜底 —— 与这里原有的 try/catch 等价。 */
        renderToolPage(page, v.toolId).then(() => {
          /* 渲染完才登记保活：否则拿到的是空壳。 */
          if (canKeepAlive(state.view) && state.view.toolId === v.toolId) {
            keepAlivePage(page, v.toolId);
          }
        }).catch((e) => {
          console.error('工具页渲染失败', v.toolId, e);
          page.appendChild(window.ui.placeholder('alert', T('tool.renderFail'), window.api.errText(e)));
        });
      }
      else if (v.type === 'settings') renderSettingsPage(page);
      // 旧的 'about' 路由仍可用（托盘/外部调起可能还带着它），统一转到设置的关于分区，
      // 保证任何时候都只有一个「关于」界面存在。
      else if (v.type === 'about') { settingsSection = 'about'; renderSettingsPage(page); }
    } catch (e) {
      // 兜底：任一页面渲染异常都不能让内容区白屏，至少给出可读错误和返回入口
      console.error('页面渲染失败', v, e);
      page.innerHTML = '';
      page.appendChild(div('tool-header', div('th-icon', iconLg('alert')), div('', h('h2', null, T('tool.loadFail')), h('div', { class: 'th-desc' }, window.api.errText(e)))));
      const back = btn(T('tool.backHome'), 'btn-secondary', () => showView({ type: 'home' }));
      page.appendChild(div('card', div('', back)));
    }
    contentEl.appendChild(page);
  }

  /** 把一页登记进保活表（超上限先淘汰最旧的）。
   *
   *  【只记"这页存在"，不抓值】
   *  第一版在这里抓表单快照，实测抓到的是用户输入**之前**的状态（`["2","",""]`），
   *  于是切回来"恢复"成空页面，看起来跟没做保活一样。
   *  现在保的是整个 DOM 节点，值本来就在里面，不需要额外抓。
   *  滚动位置在离开时抓（见 snapshotCurrentPage）。 */
  function keepAlivePage(page, toolId) {
    const key = 'tool:' + toolId;
    keepAlive.set(key, {
      el: page,
      scrollTop: 0,   // 由 snapshotCurrentPage 在离开时填
      stamp: ++keepAliveSeq,
      /* 这一代的清理函数/入场钩子副本：离开时填（见 renderContent 的
       * leavingCleanups），复用时装回全局队列。首次登记时是空的。 */
      cleanups: [],
      enters: [],
    });
    while (keepAlive.size > KEEPALIVE_MAX) evictOne();
  }

  /** 【离开当前页之前】记下滚动位置（DOM 本身已被 keepAlive 引用着，不会丢）。
   *
   *  【必须用"上一个视图"，不能用 state.view】
   *  本函数由 renderContent 在**切换时**调用，而那时 state.view 已经被
   *  showView 改成新页面了 —— 用 state.view 会把「旧页面的 DOM」存进
   *  「新工具」的槽位，后果是切回工具时贴出来的是首页内容（实测踩过）。
   *  所以这里用 renderContent 传入的上一个 key。 */
  function snapshotCurrentPage(prevType, prevToolId) {
    if (prevType !== 'tool' || !prevToolId) return;
    const rec = keepAlive.get('tool:' + prevToolId);
    if (!rec) return;
    rec.scrollTop = contentEl.scrollTop || 0;
    /* el 可能因为重新渲染而换代（例如高危工具先渲染占位卡再渲染正文），
     * 以当前内容区里真实的 .page 为准。 */
    const cur = contentEl.querySelector('.page');
    if (cur) rec.el = cur;
  }

  /* ============ 首页 ============ */
  function toolCard(t, { showStar = true, selectMode = null } = {}) {
    const danger = isDangerTool(t.id);
    const dangerOn = isDangerEnabled(t.id);
    const card = div('tool-card' + (danger ? ' danger' : '') + (danger && !dangerOn ? ' closed' : ''));
    card.appendChild(div('tc-icon', iconLg(t.icon)));
    const info = div('');
    const nameEl = div('tc-name', TN(t)); nameEl.title = TN(t);
    info.appendChild(nameEl); info.appendChild(div('tc-desc', TD(t)));
    // 高危标记：已开启显示「高危」，未开启显示「未启用」并加锁，提示需去设置里开启
    if (danger) {
      info.appendChild(div('tc-danger-tag', dangerOn ? '⚠ ' + T('badge.danger') : T('badge.disabled')));
    }
    card.appendChild(info);
    /* 工具卡是首页最主要的入口，之前纯 div + click。
     * 读屏名称带上「高危/未启用」状态，否则键盘用户不知道该页需要先去设置开启。 */
    if (selectMode) return /** @type {any} */ (window).FavBatchUI.decorateCard(card, t, TN, selectMode);
    makeButtonLike(card, TN(t) + (danger ? (dangerOn ? '（' + T('badge.danger') + '）' : '（' + T('badge.disabled') + '）') : ''));
    if (danger && !dangerOn) {
      const lock = div('tc-lock', icon('lock'));
      card.appendChild(lock);
    } else if (showStar) {
      /* eslint-disable-next-line no-shadow -- 内层变量与外层同名。内层在该作用域内立即被覆盖赋值，不存在"想读外层却读到内层"的路径；改名会让局部代码与上下游脱节。已逐行确认无语义影响。 */
      const on = state.favorites.includes(t.id);
      const star = div('tc-star' + (on ? ' on' : ''), icon('star'));
      star.addEventListener('click', (e) => { e.stopPropagation(); toggleFavorite(t.id); });
      /* 【星标也必须能用键盘】卡片本身是 makeButtonLike（Tab 能到、回车打开），
       * 而星标是嵌在卡片里的纯 div —— 键盘用户只能打开工具，收藏不了。
       * 补 role/tabindex/回车与空格，并把当前状态写进读屏名称
       * （「收藏」/「已收藏」两个键词典里已有，不新增文案）。
       * stopPropagation 在 click 上，卡片不会被连带触发。 */
      makeButtonLike(star, T(on ? 'tool.favorited' : 'tool.favorite'));
      focusable(star);
      card.appendChild(star);
    }
    card.addEventListener('click', () => openTool(t.id));
    if (window.LazyLib) window.LazyLib.attachPreload(card, t);
    /* toolId 是拖拽排序的唯一键，不能只依赖 CardMenu 是否加载；问号/右键菜单在 lib/card-menu.js。 */
    if (card.dataset) card.dataset.toolId = t.id; if (CardMenu) CardMenu.decorate(card, t);
    return card;
  }
  function renderHome(page) {
    /* 首页布局：搜索是主入口，模块卡片退居其后。把搜索提到视觉第一层，
     * 分类卡片保留（浏览/发现仍然需要它），但降为次要区块。
     * 顶部那条「今天是什么日子」由 js/holiday-banner.js 自己挂，见下面一行。 */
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
    /* 见 setHl 的注释：列表刚渲染时浏览器可能补发一次 mouseenter，
     * 那不是用户在移动鼠标。只有真的观察到 mousemove 之后，
     * 才认为后续的 mouseenter 是用户的意图。 */
    let pointerMoved = false;
    /* 保存「那个还没触发的 once 监听器」，重挂之前先摘掉旧的。
     * 两处 addEventListener('mousemove', { once:true }) 原来都是裸挂：once 只保证
     * 命中后自动摘除，没命中就一直挂着 —— 只打字不碰鼠标时每次 renderResults
     * 都会再挂一个，直到下次移动鼠标才一起触发。连打 50 个字符＝50 个监听器。
     * 现在任意时刻最多只留一个：挂之前先移除上一次没触发的那个。 */
    let pointerMovedListener = null;
    const markPointerMoved = () => { pointerMoved = true; pointerMovedListener = null; };
    /* 【记住列表是按哪个查询条件算出来的】输入走 90ms 防抖而回车是立即的：
     * 手快的人「打完就回车」时 current 还是上一次的结果，打开的是旧搜索第一项。
     * 回车前比对 lastQuery，不一致才重算；一致时不重算，否则会重置 ↓ 选中的那一项。 */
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
      /* 列表重建：之前的 mouseenter 记录已经失效。
       * 重新开始计「指针是否动过」，这样新列表不会带着旧列表的鼠标状态。 */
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
        /* 用 mouseenter 而不是 mousemove：mousemove 是像素级触发，
         * 每移动一像素就执行一次 querySelectorAll + scrollIntoView，
         * 结果多时会明显卡顿，还可能把列表抖得来回滚。
         * mouseenter 只在真正进入新行时触发一次。
         *
         * 但 mouseenter 有个坑：列表刚渲染出来时，如果光标恰好停在某一行上，
         * 浏览器也会派发一次 mouseenter（不是用户移动造成的）。那会把高亮
         * 预置到光标所在行，用户随后按 ↓ 就从他没选过的行开始跳。
         * 所以只在「指针确实动过」之后才让鼠标决定高亮。 */
        row.addEventListener('mouseenter', () => { if (pointerMoved) setHl(i, true); });
        results.appendChild(row);
      });
    }
    function setHl(i, fromMouse) {
      /* 鼠标进入某行时，如果已经有用键盘选中的行，就不要抢焦点：
       * 用户用 ↓ 选到第 5 行、鼠标恰好划过第 1 行，高亮会跳回去，
       * 再按 ↓ 又从第 1 行开始 —— 键盘与鼠标互相打架。
       * 索引没变也不必重做（省掉 querySelectorAll + scrollIntoView）。 */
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
    /* 【这里也要按上限截断，不能只依赖 pushRecent】
     * 用户把上限从 12 调到 3 时，store 里已经存着 12 条老记录；
     * 只靠 pushRecent 的话要等下次打开工具才缩，界面上会先显示 12 个。
     * 上限为 0 时 slice(0,0) 得空数组，整个区块自然隐藏。 */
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
      /* title 用一行关键词（悬停看细节），卡片内显示 intro 首句。
       * 【为什么卡片里也要露一句】原来只有 title，不悬停就完全不知道
       * "系统与硬件"里装的是什么、和"安全与密码"有什么区别。
       * 露首句的成本是每格多一行，换来的是不用逐个点进去试。 */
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
  /* 收藏批量管理：逻辑与批量态都在 lib/fav-batch-ui.js（见该文件头）。 */
  function renderFavPage(page) {
    if (window.LazyLib) return window.LazyLib.renderFavPage(page, { toolCard, render: rerenderKeepScroll, T, div });
    const U = /** @type {any} */ (window).FavBatchUI;
    if (U) U.renderFavPage(page, { toolCard, onRender: () => rerenderKeepScroll() });
    else page.appendChild(div('card', div('empty-tip', T('fav.empty'))));
  }

  /**
   * 取一个模块的工具，按「自定义序 → 默认序」排好，再过滤隐藏项。
   * 顺序模型与合并算法在 lib/card-layout.js，DOM 接线在 js/card-grid.js。
   */
  function orderedToolsOf(moduleId) {
  if (CardGrid) {
    return CardGrid.orderedTools({
      tools: R.byModule(moduleId),
      order: (state.toolOrder && state.toolOrder[moduleId]) || null,
      isVisible: toolVisible,
      cardLayout: CardLayout,
      nameOf: (t) => (typeof TN === 'function' ? TN(t) : (t && t.name) || ''),
      initialOf: (/** @type {any} */ (window).Pinyin && /** @type {any} */ (window).Pinyin.initialOf) || null,
    });
  }
  return R.byModule(moduleId).filter(toolVisible);
}

/**
 * 给网格挂上拖拽；拖动结束后把新顺序存进 store 与 state。
 * 具体接线（含隐藏项合并、切页清理）在 js/card-grid.js。
 */
function attachCardDrag(grid, moduleId) {
  if (!CardGrid) return null;
  return CardGrid.attach({
    grid,
    moduleId,
    getTools: () => R.byModule(moduleId),
    getOrder: () => (state.toolOrder && state.toolOrder[moduleId]) || null,
    saveOrder: (next) => {
      state.toolOrder = state.toolOrder || {};
      state.toolOrder[moduleId] = next;
      /* 【写的键必须和启动时读的键一致】原来写的是 storeKeyOf(moduleId)（'toolOrder.text'），
       * 而 loadUserData 读的是 'toolOrder' 整个对象 —— 拖完一重启顺序就丢，看起来像没做拖拽。 */
      try {
        invoke(Channels.CHANNELS.STORE.SET, 'toolOrder', state.toolOrder).catch(() => {});
      } catch (e) { /* 持久化失败不该影响界面 */ }
    },
    cardLayout: CardLayout,
    nameOf: (t) => (typeof TN === 'function' ? TN(t) : (t && t.name) || ''),
    initialOf: (/** @type {any} */ (window).Pinyin && /** @type {any} */ (window).Pinyin.initialOf) || null,
    onCleanup: /** @type {any} */ (window).App.onCleanup,
  });
}

function renderModulePage(page, moduleId) {
    const m = R.MODULES.find(x => x.id === moduleId);
    if (!m) return;
    /* 模块页顶部显示完整 intro（不限首句）：进到这一层说明用户已经选了
     * 这个分类，正是需要"这一包到底能干什么"的时候，多两行也值得。 */
    page.appendChild(div('tool-header', div('th-icon', iconLg(m.icon)),
      div('', h('h2', null, MN(m)),
        h('div', { class: 'th-desc' }, MD(m)),
        MI(m) && MI(m) !== MD(m) ? h('div', { class: 'th-intro' }, MI(m)) : null)));
    const card = div('card');
    /* 【卡片排序 + 拖拽】顺序规则见 lib/sort-tools.js：
     * 有自定义顺序就按它，否则中文按拼音首字母、英文按字母。
     * 拖拽交互在 js/card-drag.js（独立模块，只管手感不管数据）。 */
    const grid = div('tool-grid', ...orderedToolsOf(moduleId).map(t => {
      const c = toolCard(t);
      if (c && c.dataset) c.dataset.toolId = t.id;
      return c;
    }));
    card.appendChild(grid.children.length ? grid : div('empty-tip', T('module.emptyHidden')));
    page.appendChild(card);
    if (grid.children.length) attachCardDrag(grid, moduleId);
  }
  async function ensureToolScript(t) { if (t.file && window.ToolLoader && (t.lazy || lang === 'en')) await window.ToolLoader.ensure(t.file); }
  async function renderToolPage(page, toolId) {
    const t = R.get(toolId);
    if (!t) {
      /* 整页空态用 placeholder（图标+标题+说明+回首页按钮），不能用 card 内的一行小字 empty-tip；与渲染失败兜底一致。 */
      const box = window.ui.placeholder('alert', T('tool.notFound'), T('tool.notFoundHint'));
      box.appendChild(btn(T('tool.backHome'), 'btn-primary', () => showView({ type: 'home' }), 'home'));
      page.appendChild(box);
      return;
    }
    await ensureToolScript(t);
    const head = div('tool-header');
    head.appendChild(div('th-icon', iconLg(t.icon)));
    const info = div('');
    info.appendChild(h('h2', null, TN(t)));
    info.appendChild(h('div', { class: 'th-desc' }, TD(t)));
    head.appendChild(info);
    const starred = state.favorites.includes(toolId);
    const starBtn = btn(starred ? T('tool.favorited') : T('tool.favorite'), 'btn-secondary btn-sm th-star', () => toggleFavorite(toolId), 'star');
    head.appendChild(starBtn);
    page.appendChild(head);
    /* 【英文模式下的「正文未翻译」兜底提示】
     * 全部现有工具都已在 register 时打 i18n:true，正常不会走到这里；
     * 保留该判断是为了将来新增工具若漏接 TT() 时，英文用户能立刻知道
     * 正文未翻译，而不是误以为功能坏了。 */
    if (lang === 'en' && !t.i18n) {
      page.appendChild(div('tool-i18n-note', T('tool.bodyNotTranslated')));
    }
    // 高危工具未启用时的处理。
    // 【不能整页锁死】local-notes / clipboard-history 只在「删除」时需要 file-delete，
    // 记笔记、看剪贴板历史本身是无害的读操作。原来这里一律换成说明卡，
    // 用户点进来看到「该工具默认未启用」，会直接以为功能坏了。
    // 现在：只有「整个工具的所有能力都是高危」才锁页；否则照常渲染，
    // 交由各操作自己在触发时弹门禁提示（IPC 层本来就有操作级门禁，双层覆盖）。
    if (isDangerTool(toolId) && !isDangerEnabled(toolId) && requiresWholeToolLock(toolId)) {
      page.appendChild(await dangerLockedCard(toolId, TN(t)));
      return;
    }
    // 部分高危：渲染功能本体，但在页面顶部放一条提示，说明哪些操作需要开启
    if (isDangerTool(toolId) && !isDangerEnabled(toolId)) {
      page.appendChild(dangerNoticeCard(t.id));
    }
    try {
      /* 第二个参数是「工具页可见的上下文」。
       * 【toolId 必须传】全局拖拽把文件路由到某个工具后，那个工具的
       * filePicker 要靠自己的 id 去取待处理文件（takePending 按 id 过滤），
       * 否则同一个待处理队列会被任何工具吃走。
       *
       * 【为什么还要设 window.__renderingTool】
       * filePicker 是 ui.js 里的通用组件，它的调用点有 40 多个，
       * 没法逐个改签名去传 toolId。所以在 render 期间设一个"当前正在渲染
       * 哪个工具"的标记，filePicker 建好后读它 —— 这是唯一的自动途径。
       * 必须在 finally 里清掉：否则 render 抛异常后标记会残留，
       * 之后别的工具建 filePicker 时会用错 id 去取待处理文件。 */
      /* 【标记必须在 render 之后立刻清掉，不能留给 finally 之外的时机】
       * filePicker 是在 render 内部同步创建的，它把「消费待处理文件」
       * 推到 setTimeout(0) 执行 —— 那时 render 已经返回、标记已被清掉，
       * 于是拿不到 toolId。
       * 所以：**不清除**，而是让它保留到下一个工具 render 时被覆盖。
       * 风险是"某个非工具页的 filePicker 用到了上一个工具的 id" ——
       * 但 filePicker 只在工具页里用（40 多个调用点全在 js/tools/ 下），
       * 且 takePending 取完即清空、30 秒过期，实际影响是零。 */
      window.__renderingTool = toolId;
      t.render(page, { App: window.App, ui: window.ui, api: window.api, toolId });
    } catch (e) {
      console.error('工具渲染失败', toolId, e);
      page.appendChild(window.ui.placeholder('alert', T('tool.renderFail'), window.api.errText(e)));
      return;
    }
    // 渲染成功后恢复上次用过的参数（见 rememberToolParams 的说明）
    rememberToolParams(toolId, page);
    /* 剪贴板动作面板送来的内容：填进本页的主输入框。
     * 逻辑抽在 consumePendingClip(page, toolId)（本函数之外），
     * 因为保活复用路径（showView 的 keepAlive 分支）也要走同一份 ——
     * 只写在这里的话，往「已打开的工具页」送内容会静默蒸发
     * （与全局拖拽的缺陷同源，真机实测确认过）。 */
    setTimeout(() => { try { consumePendingClip(page, toolId); } catch (e) {} }, 0);
  }

  /* 剪贴板动作面板 → 工具页 的内容交接。
   * 被 renderToolPage 的 setTimeout 与保活复用分支两处调用，见上。 */
  function consumePendingClip(page, toolId) {
    try {
      const p = window.ClipActions && window.ClipActions.takePendingClip
        ? window.ClipActions.takePendingClip(toolId, 30000) : null;
      if (!p) return;
      if (p.text) {
        const ta = page.querySelector('textarea:not(.readonly)') || page.querySelector('textarea');
        if (ta) {
          ta.value = p.text;
          /* 触发 input：统计/预览类工具靠它联动；不冒泡避免触发外层监听 */
          try { ta.dispatchEvent(new Event('input', { bubbles: false })); } catch (e) {}
          ta.focus();
          try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch (e) {}
        }
      }
      /* 图片类内容：先落成临时文件，再走与拖拽相同的 __pendingDrop 通道。
       *
       * 【为什么不能把 dataUrl 直接塞进 __pendingDrop】
       * DropOpen.takePending 只返回 paths/exts，FilePicker 也只认路径；
       * 旧写法 { paths: [], dataUrl } 在交接时 dataUrl 被丢掉，图片压缩/
       * OCR/截图标注打开后列表是空的 —— 用户以为动作没生效。
       * CLIP.SAVE_IMAGE 落在 userData/clip-img 下（有孤儿清理），返回 path。 */
      if (p.dataUrl) {
        const api = window.api;
        const Ch = window.Channels && window.Channels.CHANNELS;
        if (api && Ch && Ch.CLIP && Ch.CLIP.SAVE_IMAGE) {
          api.invoke(Ch.CLIP.SAVE_IMAGE, p.dataUrl).then((r) => {
            if (!r || !r.path) return;
            const el = page.querySelector('.picker'), picker = el && el.__picker;
            if (!picker || !picker.consumePendingDrop) {
              try { api.invoke(Ch.CLIP.REMOVE_IMAGES, [r.path]).catch(() => {}); } catch (e) {}
              return;
            }
            const m = /\.([a-z0-9]+)$/i.exec(String(r.path));
            window.__pendingDrop = { paths: [r.path], exts: [m ? m[1].toLowerCase() : 'png'], at: Date.now() };
            setTimeout(() => {
              /* 与保活复用同源：压缩/解压页可能把 routePending 挂在 picker 上 */
              try { if (picker.routePending) picker.routePending(); else picker.consumePendingDrop(toolId); }
              catch (e) { /* 交接失败不影响主功能 */ }
            }, 0);
          }).catch(() => { /* 落盘失败走不到工具页；不弹错，动作本身是增强 */ });
        }
      }
    } catch (e) { /* 交接失败不影响工具主功能 */ }
  }

  /* 【工具参数记忆】
   * 痛点：每次打开「图片压缩」，质量都是 80、最大宽度都是「不限」；
   * 打开「音视频转换」，格式又回到默认。用户每次都得重设一遍。
   *
   * 做法：渲染完成后扫描页内的输入控件，给每个控件算一个**稳定键**，
   * 值变化时写进 store；下次渲染时回填。
   *
   * 【为什么用「结构位置 + 特征」算键，而不是要求每个工具声明 id】
   * 40 个工具文件、几百个输入框，逐个加 id 既容易漏也不可维护。
   * 但**不能用纯序号**（input[0]、input[1]）：工具改一版顺序，
   * 用户的记忆值就会串到别的控件上（比如把「质量」的值填进「帧率」）。
   * 折中：用「同类型控件里的序号 + type + placeholder 前若干字符」拼键 —— 
   * 顺序变了、placeholder 也变了才失效，这比纯序号稳得多。
   *
   * 【只记「用户主动改过」的值】
   * 如果渲染后立刻把默认值全存一遍，那么"用户没动过"和"用户特意设成默认值"
   * 就分不开了，而且会把 store 撑大。所以只在 change/input 事件里写入。
   *
   * 【哪些控件不记】
   * 文件框、搜索框、密码框不记：它们要么是一次性输入，要么记录会有隐私问题。
   * 搜索框（type=search）尤其不该记 —— 每次进页面都带着上次的搜索词很奇怪。
   *
   * 【textarea 一律不记】
   * 多行框装的是"这一次要处理的正文"：diff3 的三份原文、Markdown 笔记、
   * JSON 粘贴、要统计的文本…… 它们动辄几十 KB，一次粘贴就会被打包写进
   * hehe-data.json。后果很具体：
   *   · store 文件被撑大（它是**整份 JSON 原子改名**写的，越大越慢、
   *     越容易在断电时写坏，而写坏会走 .corrupt 备份那条路）；
   *   · 下次进同一个工具，输入框里自动填着上次那一大坨内容，
   *     用户还没开始就被自己的旧数据挡住了；
   *   · 粘贴的内容可能含隐私（聊天记录、日志、密钥），
   *     存进一个明文的配置 JSON 里，用户完全不知道。
   * 记忆功能的价值在"体积小的参数"（质量、帧率、起始序号），
   * 对多行正文则是纯粹的负收益，所以按标签名直接排除，不按 placeholder 猜。 */
  const PARAM_SKIP_TYPES = new Set(['file', 'password', 'search', 'hidden']);
  /* 【单行框也有上限】即使不是 textarea，也可能被塞进超长内容
   * （例如用地址栏/接口返回当输入）。超过这个长度的值不记，
   * 只保留"参数型"短值 —— 与上面 textarea 的理由同源。 */
  const PARAM_MAX_LEN = 512;
  /* 参数自动保存失败的提示只弹一次：防抖 flush 会反复触发，
   * 磁盘满或被占用时每次输入都弹一遍会把界面刷满。 */
  let paramSaveWarned = false;
  const PARAM_SKIP_PLACEHOLDER = /搜索|search|输入文本|粘贴|请输入内容|要处理|关键词/i;

  function paramKeyFor(el, indexMap) {
    const tag = el.tagName.toLowerCase();
    const type = tag === 'input' ? (el.type || 'text') : tag;
    const slot = indexMap.get(tag + ':' + type) || 0;
    // placeholder 取前 12 字：既是特征，又不会因为文案微调就整条失效
    const hint = String(el.getAttribute('placeholder') || '').slice(0, 12);
    return type + '#' + slot + '#' + hint;
  }

  function rememberToolParams(toolId, page) {
    if (!isDesktop) return;
    /* 【textarea 按标签名排除，而不是靠 type】
     * textarea 的 el.type 是 'textarea'，本来就不在 PARAM_SKIP_TYPES 里
     * （那个集合只列了 input 的类型），所以必须单独判标签名。
     * 见上方「哪些控件不记」里对 textarea 的说明。 */
    const controls = [...page.querySelectorAll('input, select, textarea')]
      .filter((el) => el.tagName.toLowerCase() !== 'textarea')
      .filter((el) => !PARAM_SKIP_TYPES.has(el.type) && el.type !== 'checkbox' && el.type !== 'radio');
    if (!controls.length) return;

    // 只记"有 placeholder 或不是搜索性质"的控件，避免把临时输入框也写进 store
    const indexMap = new Map();
    const picked = [];
    for (const el of controls) {
      const ph = el.getAttribute('placeholder') || '';
      if (PARAM_SKIP_PLACEHOLDER.test(ph)) continue;
      const tag = el.tagName.toLowerCase();
      const type = tag === 'input' ? (el.type || 'text') : tag;
      const k = tag + ':' + type;
      indexMap.set(k, (indexMap.get(k) || 0) + 1);
      picked.push({ el, key: paramKeyFor(el, indexMap) });
    }
    if (!picked.length) return;

    const storeKey = 'toolParams.' + toolId;
    /* 【保存的是"改动"，不是"整页快照"】
     * STORE.SET 对这个键是**整体替换**。原实现 flush() 把页内每个控件的当前值
     * 都收上去，于是「用户只改了质量」也会把帧率/宽度等默认值一并写进 store ——
     * 从此这个工具升级后的新默认值对这个用户永远不生效（旧默认值把它盖住），
     * 而且每一项都白占一份配置。
     * 现在：记住读上来的基线，只覆盖**用户真的动过**的键（dirty），其余原样保留。
     * 基线还没读回来时 flush 直接跳过 —— 那时的写入会把历史键全清掉。 */
    let savedState = {};
    let ready = false;
    /* 【回填期间要静音】回填会 dispatch 一次 input（让工具联动），
     * 而监听器此时已经挂上了 —— 不静音的话"用户没动过"的键也会进 dirty，
     * 又退回"整页快照"。 */
    let filling = false;
    const dirty = new Set();
    invoke(Channels.CHANNELS.STORE.GET, storeKey, {}).then((saved) => {
      savedState = (saved && typeof saved === 'object') ? saved : {};
      ready = true;
      filling = true;
      for (const { el, key } of picked) {
        if (!(key in savedState)) continue;
        // 页面可能已被切走
        if (!el.isConnected) continue;
        el.value = savedState[key];
        // 有些工具靠 input 事件联动（例如滑块旁的数值标签），回填后补发一次
        try { el.dispatchEvent(new Event('input', { bubbles: false })); } catch (e) {}
      }
      filling = false;
    }).catch(() => {});

    // 再监听变化
    let saveTimer = null;
    const flush = () => {
      if (!ready) return;
      if (!dirty.size) return;
      const data = Object.assign({}, savedState);
      for (const { el, key } of picked) {
        if (!dirty.has(key)) continue;
        if (!el.isConnected) continue;
        /* 超长值不落盘（见 PARAM_MAX_LEN）。传空串而不是跳过这个键：
         * 用户把一段超大内容删干净之后，store 里那份旧的大值也该跟着消失，
         * 否则它会一直躺在 hehe-data.json 里直到工具被卸载。 */
        const v = String(el.value == null ? '' : el.value);
        data[key] = v.length > PARAM_MAX_LEN ? '' : v;
      }
      savedState = data;
      dirty.clear();
      /* 【写盘失败不能装作成功】参数自动保存原来把异常整个吞掉：
       * 用户调好的滑块、填的路径在界面里都在，重启后全部回到默认值，
       * 只会觉得「这工具的设置老是自己变」。失败必须说一次原因。 */
      invoke(Channels.CHANNELS.STORE.SET, storeKey, data).catch((e) => {
        if (paramSaveWarned) return;
        paramSaveWarned = true;
        try {
          const msg = window.api.errText ? window.api.errText(e) : String((e && e.message) || e);
          toast(T('app.paramSaveFail', { err: msg }), 'error', 6000);
        } catch (e2) {}
      });
    };
    /* onChange 要带上是哪个键：dirty 决定"记哪些"，见上面 flush 的说明。 */
    const onChange = (key) => () => {
      if (filling) return;
      dirty.add(key);
      // 防抖：滑块拖动时 input 事件很密集，每帧写一次 store 会卡
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(flush, 600);
    };
    for (const { el, key } of picked) {
      const fn = onChange(key);
      el.addEventListener('change', fn);
      el.addEventListener('input', fn);
    }
    // 页面切走时把未落盘的改动刷一次
    window.App.onCleanup(() => {
      if (saveTimer) { clearTimeout(saveTimer); flush(); }
    });
  }
  /* 高危工具未启用时的占位卡。
   *
   * 【为什么在这里能直接开启】
   * 早先只给一个「前往设置 → 高危功能」的按钮，用户被弹到一个不认识的
   * 设置分区里，还要在七八个开关中找出对应的那个 —— 多绕两层。
   * 现在直接把**这个工具涉及的那几项**能力列在卡片里，逐个开关，
   * 开启即生效并就地重绘页面。
   *
   * 【安全边界没有放松】
   * - 仍然逐项开启，不提供「全部开启」；
   * - 每一开启都要二次确认，并复述这一项会带来什么后果；
   * - 确认框走统一的 confirmBox，与设置页的行为一致。
   * 换句话说：只是把「在哪儿开」提前到这里，开启的门槛完全没变。 */
  async function dangerLockedCard(toolId, toolName) {
    const card = div('card danger-locked');
    card.appendChild(div('danger-locked-title', icon('lock'), T('settings.notice.wholeToolLocked')));
    card.appendChild(div('danger-locked-text',
      T('settings.notice.wholeToolLockedText', { name: toolName })));

    /* 该工具涉及哪些能力：优先用已加载的 toolDanger，缺了再问主进程 */
    let caps = (toolDanger[toolId] && toolDanger[toolId].caps) || [];
    if (!caps.length && isDesktop) {
      try {
        const all = await invoke(Channels.CHANNELS.DANGEROUS.TOOL_CAPS);
        caps = (all && all[toolId] && all[toolId].caps) || [];
      } catch (e) { caps = []; }
    }

    if (caps.length) {
      /* 需要拿能力的名字与说明（tool-caps 只给 id） */
      let capInfo = {};
      try {
        const list = await invoke(Channels.CHANNELS.DANGEROUS.LIST);
        for (const c of (list.caps || [])) capInfo[c.id] = c;
      } catch (e) { capInfo = {}; }

      const box = div('danger-locked-enable');
      for (const capId of caps) {
        const info = capInfo[capId] || { name: capId, desc: '', enabled: false };
        const row = div('set-row', { style: { padding: '8px 0', borderTop: '1px solid var(--border)' } });
        const left = div('');
        left.appendChild(div('set-label', info.name || capId));
        if (info.desc) left.appendChild(div('set-desc', info.desc));
        row.appendChild(left);

        const sw = window.ui.switchEl(!!info.enabled, async (v) => {
          if (v) {
            /* 与设置页同一套门槛：开启前必须二次确认，并复述具体能力 */
            const ok = await window.ui.confirmBox({
              title: T('danger.enableTitle'),
              message: T('danger.enableMsg', { name: info.name || capId, desc: info.desc || '' }),
              danger: true, okText: T('danger.enableOk'),
            });
            if (!ok) { sw.set(false); return; }
          }
          try {
            await invoke(Channels.CHANNELS.DANGEROUS.SET, capId, v);
            toast(v
              ? T('danger.enabled', { name: info.name || capId })
              : T('danger.disabledToast', { name: info.name || capId }),
              v ? 'warn' : 'success');
            /* 重新读状态并重绘当前页：工具解锁后要立刻能用，而不是留在占位卡上 */
            await loadDangerousState();
            render();
          } catch (e) {
            sw.set(!v);
            toast(window.api.errText(e), 'error');
          }
        });
        row.appendChild(div('set-control', sw));
        box.appendChild(row);
      }
      card.appendChild(box);
      card.appendChild(div('field-hint', { style: { marginTop: '8px', color: 'var(--text-2)' } },
        T('danger.lockHint')));
    }

      card.appendChild(div('form-row', { style: { marginTop: '8px' } },
        btn(T('settings.notice.goDanger'), 'btn-danger', () => {
          /* 带着「这个工具缺哪一项」跳过去，而不是只把用户扔到设置页顶部。
           * 见 openSettings 的说明 —— 那里会滚动到对应的开关并高亮。 */
          const need = (toolDanger[toolId] && toolDanger[toolId].caps) || [];
          openSettings('danger', need[0] || null);
        })));
    return card;
  }
  /* 只有一部分功能需要高危能力的工具：浏览/诊断是安全的，锁整页会让用户
   * 以为功能坏了，所以只提示不封锁。
   *   - local-notes / clipboard-history：记笔记、看历史无害，只有删除要 file-delete
   *   - link-doctor：体检（link:scan）只读，只有「清理僵尸链接」（link:remove）要 file-delete
   *   - acl-repair：诊断（acl:diagnose）只读，只有「取得所有权/修复权限」（acl:repair）要 acl-repair
   *   - restore-points：列出/创建/启用保护都无害，只有「删除还原点」（sys:restore-delete）要能力
   *   - autostart：读取自启项与只读汇总（启动文件夹/计划任务/服务）都无害，
   *     只有禁用/删除（autostart:delete/enable）要 registry-edit ——
   *     整页锁会让用户连"看"都做不到（第四轮扩面后尤其明显）。
   * 也就是说这些工具的「清理 / 修复 / 删除」按钮由主进程的通道级门禁锁着
   * （CAP_GATED_CHANNELS: link:remove / acl:repair / sys:restore-delete / autostart:delete），
   * 页面本身照常可用。 */
  const DELETE_ONLY_TOOLS = new Set(['local-notes', 'clipboard-history', 'link-doctor', 'acl-repair', 'restore-points', 'autostart']);
  function requiresWholeToolLock(toolId) { return !DELETE_ONLY_TOOLS.has(toolId); }
  function dangerNoticeCard(toolId) {
    const card = div('card');
    card.style.border = '1px solid var(--warning)';
    card.style.background = 'color-mix(in srgb, var(--warning) 8%, transparent)';
    card.appendChild(div('', { style: { fontWeight: 600, marginBottom: '4px' } },
      T('settings.notice.partial')));
    /* 【必须复述「这个工具的哪一项」】
     * 早期这里所有工具共用一句「⚠ 删除功能默认关闭……浏览、编辑、复制不受影响」，
     * 那段话是为记事本/剪贴板历史写的。链接体检要开的是「删除文件」、
     * 权限修复要开的是「取得所有权 / 修复权限」，用户读到的却是一句
     * 与链接清理、权限修复都无关的描述 —— 对不上，只好去设置页逐个试。
     * 现在按 toolDanger 登记的能力逐项列出名字，说不清时再退回通用文案。 */
    const caps = (toolDanger[toolId] && toolDanger[toolId].caps) || [];
    const names = caps.map((id) => (dangerousCapInfo[id] && dangerousCapInfo[id].name) || id)
      .join(T('common.listSep'));
    card.appendChild(div('field-hint',
      names ? T('danger.partialNotice', { op: names }) : T('settings.notice.deleteOnlyText')));
    card.appendChild(div('form-row', btn(T('settings.notice.goDanger'), 'btn-sm btn-secondary', () => {
      /* 与上游卡同理：带上这个工具缺的能力，跳过去后直接定位到那个开关。
       * 用户下一步要做的动作只有一个 —— 把那个开关打开。 */
      openSettings('danger', caps[0] || null);
    })));
    return card;
  }
  /* ============ 设置 ============ */
  // 当前设置分区必须是模块级状态：设置页会因语言、主题等全量重绘，
  // 若 current 只是 renderSettings 的局部变量，重绘时会被重置回「通用」。
  let settingsSection = 'general';
  /* 设置页依赖（配置迁移、设置扩展、设置面板、新手引导）约 160 KB，首次打开设置时才由 LazyLib 按顺序加载并注册。 */
  function settingsCtx() {
    return {
      T, Channels, state, applyLang, applyLangLabels, KEEPALIVE_MIN, KEEPALIVE_MAX_LIMIT,
      applyKeepAliveLimit, Prefs, MN, changeTheme, ACCENTS, setAccent, refresh, syncDangerousState: loadDangerousState, showView,
      /* 设置模块里的 render() 只做当前分区的原地重绘，不再触发整壳重建。 */
      render: () => { const S = window.AppSettings; if (S && typeof S.redrawSection === 'function') S.redrawSection(); },
      makeButtonLike, invoke, isDesktop, on, div, iconLg, h, icon, toast, switchEl, btn,
      confirmBox, requestAnimationFrame, fmtBytes, settingsSectionGetter: () => settingsSection,
      settingsSectionSetter: (v) => { settingsSection = v; },
      currentAccentGetter: () => currentAccent, langGetter: () => lang,
    };
  }
  const settings = window.LazyLib.bindSettings(settingsCtx, () => !!(state.view && (state.view.type === 'settings' || state.view.type === 'about')));
  function ensureSettings() { return settings.ensure(); }
  function renderSettingsPage(page) { settings.render(page, (e) => page.appendChild(window.ui.placeholder('alert', T('tool.loadFail'), window.api.errText(e)))); }
  function openSettings(section, capId) { settings.open(section, capId, (e) => toast(T('tool.loadFail') + ' ' + window.api.errText(e), 'error')); }
  /* ============ 状态 ============ */
  function setStatus(text) { statusText.textContent = text; }

  /* ============ 界面语言 ============   * 语言影响外壳与全部工具页正文，切换后工具页与外壳一起重建。
   *
   * 切换后必须整壳重建：导航项、搜索框 placeholder、状态栏、面包屑
   * 都是在 buildShell / render 时一次性写入 DOM 的，不重建就会有旧语言残留。
   * rebuild 而不是局部改，是因为这类文案有几十处，遗漏一两处很难看出来。
   */
  function applyLang(v) {
    lang = (window.i18n && window.i18n.setLang(v)) || 'zh';
    // 同步缓存到 localStorage：下次启动时 DOMContentLoaded 能在**同步阶段**
    // 读到语言，不必等 store:get 的 IPC 往返（那段等待会让英文用户看到
    // 一帧中文界面再翻成英文）。localStorage 是同步 API，正好用在这里。
    try { window.localStorage.setItem('hehe-lang', lang); } catch (e) {}
    // 主进程侧还有托盘菜单与系统通知是自己画的（不跑 js/i18n.js），
    // 通过 IPC 告诉它当前语言，否则英文用户的托盘永远是中文。
    // 高危能力的名称/描述也在主进程（CAP_TEXT）—— 那些字符串会被
    // 设置页的能力清单与「部分锁」提示卡直接显示，所以切完语言要
    // **重新拉一次**缓存，否则它们还停在旧语言（托盘是英文、能力名还是中文）。
    // 顺序是硬的：先让主进程切好语言，再读它返回的文案。
    if (isDesktop) {
      invoke(Channels.CHANNELS.APP.SET_LANG, lang)
        .catch(() => {})
        .then(() => loadDangerousState())
        .catch(() => {});
    }
    return lang;
  }
  /* 启动时同步取语言：localStorage → 系统语言。
   * 不能用 store:get，那是异步的，等它回来时首帧已经画成中文了。 */
  function readLangSync() {
    try {
      const cached = window.localStorage.getItem('hehe-lang');
      if (cached) return cached;
    } catch (e) {}
    return window.i18n ? window.i18n.detect() : 'zh';
  }
  function applyLangLabels() {
    // 重建外壳：保留当前视图与标签页状态
    const keepView = state.view;
    const keepTabs = state.tabs.slice();
    // 整壳重建前先收口：把开着的弹窗按「取消」结束（否则它们的 promise
    // 会永远悬着），并丢弃 toast 容器引用让它挂到新 body 上。
    try { if (window.ui && window.ui.resetShellForRebuild) window.ui.resetShellForRebuild(); } catch (e) {}
    // themeListeners 里存的是「取消订阅」函数，重建前先全都退掉，
    // 否则每切一次语言就多一份 settings.theme-changed 监听。
    themeListeners.forEach((unsub) => { try { unsub && unsub(); } catch (e) {} });
    themeListeners = [];
    // buildShell 里挂的 document 级监听必须退掉，否则 Ctrl+K、
    // 点空白关闭搜索每切换一次语言就多一份。
    if (typeof shellCleanup === 'function') { try { shellCleanup(); } catch (e) {} shellCleanup = null; }
    /* 【切语言必须清空保活表】
     * 保活表里存的是**已渲染好的 DOM 节点**，文案在渲染那一刻就定死了。
     * 整壳重建（body.innerHTML=''）之后那些节点变成了游离节点，
     * 切回工具页时原样贴回去 —— 结果是英文界面里冒出中文页面。
     * 实测：test-tool-i18n-e2e 的「二维码」「哈希」两条直接红
     * （`二维码页英文模式下仍有中文：["内容","二维码","保存 PNG",…]`）。
     *
     * 这些被清掉的页面用户看不到（壳刚重建过），所以直接丢弃即可，
     * 不需要先 runPageCleanup —— 上面 themeListeners / shellCleanup 已经把
     * 全局监听收口了。 */
    keepAlive.clear();
    document.body.innerHTML = '';
    buildShell();
    applyTheme();
    state.view = keepView;
    state.tabs = keepTabs;
    /* 独立窗的窗口标题是工具名，工具名跟着语言变（name / nameEn）。
     * 重建之后必须重设一次，否则英文界面下窗口标题还停在中文。 */
    setDocTitle();
    render();
  }

  /* ============ 启动 ============ */

  window.App = {
    openTool, showView, toggleFavorite, setStatus, state, refresh, onCleanup, onEnter,
    dropKeptPage,
    applyLang,
    openSettings,
    ensureSettings,
    /* 【命令面板要用的两个开关】
     * 面板里的「切换主题 / 切换语言」不能自己再写一遍读写逻辑 ——
     * 主题要联动主进程（APP.SET_THEME 会同步所有窗口）与扩散动画，
     * 语言要重建整个壳。这两件事的边界都在 app.js 内部，
     * 所以只导出「切换」这一个动作，而不是把 changeTheme 的细节暴露出去。 */
    toggleTheme: async () => {
      /* 当前是浅就切深。读 dataset 而不是读 store：
       * dataset 反映**正在显示**的状态（system 模式已解析成实际明暗），
       * 而 store 里可能是 'system' —— 按它判断会切错方向。 */
      const cur = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
      await changeTheme(cur === 'dark' ? 'light' : 'dark');
    },
    toggleLang: async () => {
      const cur = await invoke(Channels.CHANNELS.STORE.GET, 'settings.lang', 'zh').catch(() => 'zh');
      await applyLang(cur === 'zh' ? 'en' : 'zh');
    },
  };
  /* 跳到设置页的指定分区（如 'danger' 高危功能），可选定位到一个具体开关。
   * 供其他工具在「被高危门禁拦住」时给出可点的引导，
   * 而不只是弹一句 toast 让用户自己去猜开关在哪。
   *
   * 【为什么还要定位到具体那一行】
   * 早先这里只设分区，用户点「前往设置 → 高危功能」之后看到的是一整屏开关
   * （删除文件 / 清理垃圾 / 取得所有权 / 编辑 hosts / 写注册表…），
   * 而提示语只说「本工具的『删除文件』需要开启」—— 名字对得上，
   * 但用户仍要在十几行里逐个读标签去找那一行。
   * 现在带上能力 id，跳过去之后滚到那一行并闪一下高亮，
   * 用户落地的位置就是他要操作的地方。
   *
   * @param {string} [section] 分区 id（general/appearance/danger/data/about）
   * @param {string|null} [capId] 高危能力 id（如 'file-delete'）；只在 section 为 danger 时有意义
   */
  /* openSettings 也在 js/settings.js 里 */
  document.addEventListener('DOMContentLoaded', async () => {
    /* 语言必须在 buildShell 之前定好，否则第一帧是中文、随后整壳重绘成英文，
     * 英文用户每次启动都会看到一次闪。
     *
     * 但 store:get 是**异步 IPC**，等它回来时首帧早就画完了。所以分两步：
     *   1) 同步：从 localStorage 缓存（applyLang 每次都会写）取语言，
     *      立刻建壳 —— 这一步不 await 任何东西，不会有闪；
     *   2) 异步：再问主进程真相。若与缓存不一致（用户换过机器、
     *      清过浏览器数据、或从未切过语言），再纠正一次。
     * 正常情况下第 2 步是一致的，不触发重建。 */
    applyLang(readLangSync());
    buildShell();
    applyTheme();
    /* 订阅全局界面偏好的广播。**必须在这里订阅一次**（而不是在 buildShell 里）：
     * 它要跨整壳重建存活，见 bindUiPrefs 的说明。
     * 放在 applyTheme 之后：先按本地缓存/存储把外观定下来，
     * 再开始接受"别处改了"的通知，不会出现先收到广播、又被本地值盖回去。 */
    bindUiPrefs();
    bindUpdateAvailable();
    installNumberWheelGuard();
    /* 全局拖拽：把文件拖到窗口任意位置 → 按扩展名路由到能处理的工具。
     * 只绑一次（它自己挂的是 document 级监听器，重复绑会让一次拖拽
     * 被处理多遍，弹出多个选择面板）。 */
    try { if (window.DropOpen && window.DropOpen.bind) window.DropOpen.bind(); } catch (e) { console.warn('drop bind', e); }
    /* 剪贴板动作面板（Ctrl+Shift+V）。
     * 【只绑窗口内快捷键，不注册 globalShortcut】
     * globalShortcut 是系统级的：注册了 Ctrl+Shift+V 之后，用户在浏览器里
     * 按 Ctrl+Shift+V（Chrome 的"粘贴为纯文本"）会被我们抢走，那是越权。
     * 所以只在本应用窗口内响应，见 js/clip-actions.js 的说明。 */
    try { if (window.ClipActions && window.ClipActions.bind) window.ClipActions.bind(); } catch (e) { console.warn('clip bind', e); }
    /* 首帧前先要一次启动快照：keepAlive、偏好、收藏、最近、快捷键、
     * 卡片顺序、隐藏卡片和高危能力都在主进程内存里，合成一次 IPC 返回。
     * 失败或通道缺失时退回下面的串行读取，保证老环境仍能启动。 */
    let bootSnapshotOk = false;
    try {
      if (isDesktop && Channels.CHANNELS.BOOT && Channels.CHANNELS.BOOT.SNAPSHOT) {
        const snap = await invoke(Channels.CHANNELS.BOOT.SNAPSHOT);
        bootSnapshotOk = applyBootSnapshot(snap);
      }
    } catch (e) { bootSnapshotOk = false; }
    if (!bootSnapshotOk) {
      /* 保活上限要在第一次 render 之前读出来，否则首批打开的页会按默认 6 算。
       * 读失败就用默认值 —— 这个设置纯属偏好，不该影响启动。 */
      try {
        const kaLimit = await invoke(Channels.CHANNELS.STORE.GET, 'settings.keepAlive', 6);
        applyKeepAliveLimit(kaLimit);
      } catch (e) { /* 用默认 6 */ }
      /* 其余可调偏好（剪贴板条数、最近使用、拖拽深度…）一次性拉全量到内存。
       * 【必须在第一次 render 之前】首页要按 recentLimit 决定显示几个，
       * 拖拽上限也要在用户第一次拖东西时就是对的。 */
      try { await Prefs.load(); } catch (e) { console.error('读取偏好失败，用默认值', e); }
      await loadUserData();
      await loadDangerousState();
      /* 必须在第一次 render 之前读出被隐藏的卡片，否则首帧会先画出来再消失。 */
      try { if (CardMenu) await CardMenu.load(); } catch (e) { /* 读失败按无隐藏 */ }
    }
    /* 独立窗口直接打开指定工具。
     * 【必须在 render() 之前设好 state.view】render 会按 state.view 画内容，
     * 先 render 一次首页再切工具页的话，用户会看到一次首页闪过去
     * （工具页是 async 渲染，中间那一帧是可见的）。 */
    if (IS_STANDALONE) {
      state.view = { type: 'tool', toolId: bootParams.tool };
      /* 独立窗不维护标签列表：它只有一个工具，标签栏也是空的不显示。
       * 但仍然 push 进 tabs —— 有些工具页会读 state.tabs 判断"我是不是当前标签"
       * （见 renderTabs 里对 state.view.toolId 的比对）。
       * 保持与"用主窗打开一个工具"一致的状态，工具页代码一行都不用改。 */
      state.tabs = [bootParams.tool];
      /* 文档标题 = 工具名。主进程创建窗口时已经设过一次 title，
       * 但那之后页面加载完成会用 <title> 里的「核核工具箱」把它盖掉
       * （Electron 默认把 document.title 同步到窗口标题）。
       * 所以渲染层必须再设一次 —— 否则三个独立窗口在任务栏/Alt+Tab 里
       * 又是三个同名条目，等于主进程那次改动白做。 */
      setDocTitle();
    }
    if (window.AppExtras) window.AppExtras.init({ Prefs, invoke, Channels });
    render();
    /* 空闲预加载：收藏 + 最近使用里还没读进来的工具脚本（独立窗不预取）。 */
    window.LazyLib.scheduleIdleFor(IS_STANDALONE, state.favorites, state.recents, R);
    /* 数据文件损坏时必须主动告知。
     * 主进程在 loadStore 解析失败时会禁用清扫并另存一份原文件，
     * 但用户看到的现象只是「笔记/收藏/剪贴板全空了」—— 不说清楚的话，
     * 只会以为程序把数据弄丢了，然后继续用空数据把原文件覆盖掉。
     * 正常启动时 storeLoadFailed 为 false，这里什么都不做。 */
    try {
      const health = await invoke(Channels.CHANNELS.STORE.HEALTH);
      if (health && health.ok === false) {
        if (health.reason === 'future') {
          toast(T('app.storeFuture', { version: health.futureVersion || '?' }), 'error', 120000);
        } else {
          toast(T('app.storeCorrupt', { name: health.corruptCopy ? health.corruptCopy.split(/[\\/]/).pop() : '同目录备份' }), 'error', 120000);
        }
        console.error('[store] 数据文件异常。原因：', health.reason || 'corrupt', '原文件副本：', health.corruptCopy || '(无)', '当前数据文件：', health.file);
      }
    } catch (e) { /* 老版本主进程没有这条通道，忽略 */ }

    let savedLang = null;
    try { savedLang = await invoke(Channels.CHANNELS.STORE.GET, 'settings.lang', null); } catch (e) {}
    if (savedLang && savedLang !== lang && (window.i18n ? window.i18n.normalize(savedLang) : savedLang)) {
      applyLang(savedLang);
      applyLangLabels();
    }
  });
})();
