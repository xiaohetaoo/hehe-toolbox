(function () {
    const Channels = window.Channels; // IPC 通道名常量（见 lib/channels.js）
    const { h, div, icon, iconLg, toast, confirmBox, switchEl, fmtBytes, btn, makeButtonLike, focusable } = window.ui;
    const { invoke, on, isDesktop } = window.api;
    const R = window.Registry;
    const CardMenu = window.CardMenu || null, toolVisible = /** @type {{ toolVisible?: (t: { id: string }) => boolean }} */ (window).toolVisible || ((t) => !!t);
    /* 卡片顺序模型：完整顺序含隐藏项，渲染时再过滤；CardLayout 缺失时保留旧路径。 */
    const CardLayout = window.CardLayout || null;
    const CardGrid = window.CardGrid || null;
    const KeepAlivePolicy = window.KeepAlivePolicy || null;
    const canKeepAlive = (v) => (KeepAlivePolicy ? KeepAlivePolicy.shouldKeepAlive(v) : !!(v && v.type === 'tool' && v.toolId));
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
        favorites: [], recents: [], recentsPinned: [],
        tabs: [], // 打开的工具 id 列表
        view: { type: 'home' },
        collapsed: false,
        hotkeys: {},
        toolOrder: {}
    };
    let dangerousCapInfo = {};
    let toolDanger = {};
    function applyDangerousState(payload) { const d = window.BootApply.danger(payload); dangerousCapInfo = d.info; toolDanger = d.toolCaps; }
    async function loadDangerousState() {
        if (!isDesktop)
            return;
        try {
            const r = await invoke(Channels.CHANNELS.DANGEROUS.LIST);
            const toolCaps = await invoke(Channels.CHANNELS.DANGEROUS.TOOL_CAPS);
            applyDangerousState(Object.assign({}, r, { toolCaps }));
        }
        catch (e) {
            applyDangerousState(null);
        }
    }
    function isDangerTool(toolId) { return !!toolDanger[toolId]; }
    function isDangerEnabled(toolId) { const d = toolDanger[toolId]; return !!(d && d.enabled); }
    /* ============ 主题 ============ */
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
    let uiPrefsUnsub = null;
    let tabDragUnsub = null;
    let attachTabDragDelegation = null;
    let schemeListenerBound = false;
    const prefsFromBroadcast = { accent: false, theme: false };
    function applyTheme() {
        /* 读配置失败时保持系统默认外观，不能抛成未处理的 Promise rejection。 */ invoke(Channels.CHANNELS.STORE.GET, 'settings.theme', 'system').then(mode => {
            if (prefsFromBroadcast.theme)
                return; // 见上：广播已经给了更新的值
            setThemeAttr(mode);
        }).catch(() => { });
        invoke(Channels.CHANNELS.STORE.GET, 'settings.accent', 'polar').then(accent => {
            if (prefsFromBroadcast.accent)
                return;
            setAccent(accent || 'polar');
        }).catch(() => { });
        if (!schemeListenerBound) {
            schemeListenerBound = true;
            window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', async () => {
                const mode = await invoke(Channels.CHANNELS.STORE.GET, 'settings.theme', 'system').catch(() => 'system');
                if (mode === 'system')
                    setThemeAttr('system');
            });
        }
        // 主进程 nativeTheme 变化时同步（settings.theme-changed 携带 shouldUseDarkColors）
        themeListeners.push(on('settings.theme-changed', (isDark) => {
            invoke(Channels.CHANNELS.STORE.GET, 'settings.theme', 'system').then(m => {
                if (m === 'system')
                    setThemeAttr('system');
            }).catch(() => { });
        }));
    }
    function setAccent(accent) {
        const id = ACCENTS.some(a => a.id === accent) ? accent : 'polar';
        currentAccent = id;
        document.documentElement.dataset.accent = id;
        /* 用户在本窗口主动换色：解除广播覆盖标记，理由同 changeTheme 里那条。 */
        prefsFromBroadcast.accent = false;
        // 通知主进程广播给辅助窗口（标尺/贴图/截图标注），让它们同步换色
        if (isDesktop)
            invoke(Channels.CHANNELS.APP.SET_ACCENT, id).catch(() => { });
    }
    function applyAccent(accent) {
        const id = ACCENTS.some(a => a.id === accent) ? accent : 'polar';
        currentAccent = id;
        document.documentElement.dataset.accent = id;
    }
    function setThemeAttr(mode) {
        let dark = false;
        if (mode === 'dark')
            dark = true;
        else if (mode === 'light')
            dark = false;
        else
            dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
        document.documentElement.dataset.theme = dark ? 'dark' : 'light';
        // 主题按钮图标跟随当前模式（span 容器 + 替换子节点，避免 SVG 嵌套）
        if (themeIconEl) {
            themeIconEl.replaceChildren(icon(dark ? 'sun' : 'moon', 'icon-lg'));
        }
    }
    function bindUiPrefs() {
        if (!isDesktop)
            return;
        if (typeof uiPrefsUnsub === 'function') {
            try {
                uiPrefsUnsub();
            }
            catch (e) { }
        }
        uiPrefsUnsub = on(Channels.CHANNELS.APP.UI_PREFS_CHANGED, (p) => {
            if (!p || typeof p !== 'object')
                return;
            if (p.accent) {
                prefsFromBroadcast.accent = true;
                applyAccent(p.accent);
            }
            if (p.theme) {
                prefsFromBroadcast.theme = true;
                setThemeAttr(p.theme);
            }
            if (p.prefs && typeof p.prefs === 'object' && window.Prefs && window.Prefs.applyFromStore) {
                try {
                    window.Prefs.applyFromStore(p.prefs);
                }
                catch (e) { /* 缓存对齐失败不影响外观 */ }
            }
            if (p.lang && window.i18n && window.i18n.normalize(p.lang) && p.lang !== lang) {
                const nextLang = p.lang;
                if (window.AppExtras)
                    window.AppExtras.applyLangWhenReady(nextLang, () => { if (nextLang !== lang) {
                        applyLang(nextLang);
                        applyLangLabels();
                    } });
            }
        });
    }
    /* 切换主题；origin = {x, y} 时以该点为圆心做扩散揭示动画 */
    /* ============ 收藏 / 最近使用 ============ */
    /** 把启动快照或旧串行读取的结果落到同一个内存形状；两路必须共用清洗规则。 */
    function applyUserData(fav, rec, hotkeys, toolOrder) {
        const u = window.BootApply.userData(fav, rec, hotkeys, toolOrder);
        state.favorites = u.favorites;
        state.recents = u.recents;
        state.hotkeys = u.hotkeys;
        state.toolOrder = u.toolOrder;
    }
    async function loadUserData() {
        const fav = await invoke(Channels.CHANNELS.STORE.GET, 'favorites', []);
        const rec = await invoke(Channels.CHANNELS.STORE.GET, 'recents', []);
        let hotkeys = {};
        try {
            const hk = await invoke(Channels.CHANNELS.STORE.GET, 'settings.hotkeys', {});
            hotkeys = (hk && typeof hk === 'object' && !Array.isArray(hk)) ? hk : {};
        }
        catch (e) {
            hotkeys = {};
        }
        let toolOrder = {};
        try {
            const to = await invoke(Channels.CHANNELS.STORE.GET, 'toolOrder', {});
            toolOrder = (to && typeof to === 'object' && !Array.isArray(to)) ? to : {};
        }
        catch (e) {
            toolOrder = {};
        }
        applyUserData(fav, rec, hotkeys, toolOrder);
        try {
            const pin = await invoke(Channels.CHANNELS.STORE.GET, 'recentsPinned', []);
            state.recentsPinned = Array.isArray(pin) ? pin.filter((x) => typeof x === 'string') : [];
        }
        catch (e) {
            state.recentsPinned = [];
        }
    }
    let bootSnapshotMeta = null;
    function applyBootSnapshot(snap) {
        const ok = window.BootApply.snapshot(snap, {
            keepAlive: applyKeepAliveLimit,
            user: (u) => {
                state.favorites = u.favorites;
                state.recents = u.recents;
                state.hotkeys = u.hotkeys;
                state.toolOrder = u.toolOrder;
            },
            recentsPinned: (list) => { state.recentsPinned = list; },
            danger: (d) => {
                dangerousCapInfo = d.info;
                toolDanger = d.toolCaps;
            },
        });
        if (ok) {
            bootSnapshotMeta = {
                lang: (snap && typeof snap.lang === 'string' && snap.lang) ? snap.lang : null,
                health: (snap && snap.health && typeof snap.health === 'object' && !Array.isArray(snap.health)) ? snap.health : null,
            };
        }
        return ok;
    }
    async function toggleFavorite(toolId) {
        if (!Array.isArray(state.favorites))
            state.favorites = [];
        const i = state.favorites.indexOf(toolId);
        if (i >= 0)
            state.favorites.splice(i, 1);
        else
            state.favorites.unshift(toolId);
        try {
            await invoke(Channels.CHANNELS.STORE.SET, 'favorites', state.favorites);
        }
        catch (e) {
            if (i >= 0)
                state.favorites.splice(i, 0, toolId);
            else
                state.favorites = state.favorites.filter((x) => x !== toolId);
            toast(T('toast.favFailed') + window.api.errText(e), 'error');
            return;
        }
        toast(i >= 0 ? T('toast.favRemoved') : T('toast.favAdded'), 'success', 1000);
        // 原地更新星标：不重建工具页，避免清空用户未保存的输入/结果
        const isOn = state.favorites.includes(toolId);
        const starBtn = document.querySelector('.tool-header .th-star');
        if (starBtn && state.view.type === 'tool' && state.view.toolId === toolId)
            starBtn.replaceChildren(icon('star'), isOn ? T('tool.favorited') : T('tool.favorite'));
        /* 卡片星标同样原地同步，否则首页/模块页点了星标却不变色。 */
        document.querySelectorAll('.tc-star').forEach((el) => {
            /** @type {HTMLElement | null} */
            const c = el.closest('.tool-card');
            if (c && c.dataset && c.dataset.toolId === toolId) {
                el.classList.toggle('on', isOn);
                el.setAttribute('aria-label', T(isOn ? 'tool.favorited' : 'tool.favorite'));
            }
        });
        if (state.view.type === 'fav')
            rerenderKeepScroll(); // 收藏页需刷新列表，同时保住滚动位置
        else
            renderNav();
    }
    async function pushRecent(toolId) {
        const limit = Prefs.get('recentLimit');
        if (!Array.isArray(state.recents))
            state.recents = [];
        state.recents = [toolId, ...state.recents.filter(x => x !== toolId && typeof x === 'string')].slice(0, limit);
        try {
            await invoke(Channels.CHANNELS.STORE.SET, 'recents', state.recents);
        }
        catch (e) { }
    }
    /* 搜索命中高亮在 lib/search-highlight.js（UMD）；保持同名绑定供页面内调用。 */
    const { highlightHit: _highlightHit } = window.SearchHighlight;
    function focusSearch() {
        if (state.view.type === 'home') {
            const inp = contentEl && contentEl.querySelector('.hs-input');
            if (inp) {
                inp.focus();
                inp.select();
                return;
            }
        }
        if (searchInput) {
            searchInput.focus();
            searchInput.select();
        }
    }
    /* ============ 布局 ============ */
    let sidebarEl, contentEl, tabbarEl, breadcrumbEl, searchInput, searchDrop, searchWrapEl, statusText, cpuEl, memEl, maxBtn, themeIconEl;
    const bootParams = (() => {
        try {
            const q = new URLSearchParams(window.location.search || '');
            return { tool: q.get('tool') || null, standalone: q.get('standalone') === '1' };
        }
        catch (e) {
            return { tool: null, standalone: false };
        }
    })();
    const IS_STANDALONE = bootParams.standalone && !!bootParams.tool;
    function setDocTitle() {
        if (!IS_STANDALONE)
            return;
        const t = R.get(bootParams.tool);
        const name = t ? TN(t) : bootParams.tool;
        try {
            document.title = name;
        }
        catch (e) { }
    }
    function buildStandaloneShell() {
        const main = div('main standalone');
        const titlebar = div('titlebar');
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
        minBtn.addEventListener('click', () => invoke(Channels.CHANNELS.WIN.MINIMIZE).catch(() => { }));
        maxBtn = h('button', { class: 'tb-btn', title: T('common.maximize') }, icon('square', 'icon-lg'));
        maxBtn.addEventListener('click', () => invoke(Channels.CHANNELS.WIN.MAXIMIZE).catch(() => { }));
        const closeBtn = h('button', { class: 'tb-btn close', title: T('common.close') }, icon('x', 'icon-lg'));
        closeBtn.addEventListener('click', () => invoke(Channels.CHANNELS.WIN.CLOSE).catch(() => { }));
        /* 独立工具窗只登记宿主，由首帧后的 postBoot 懒加载任务指示器再补挂。 */
        if (window.AppExtras && window.AppExtras.mountJobIndicatorHost)
            window.AppExtras.mountJobIndicatorHost(tbRight);
        else if (window.JobIndicator)
            window.JobIndicator.mount(tbRight);
        tbRight.appendChild(themeBtn);
        tbRight.appendChild(minBtn);
        tbRight.appendChild(maxBtn);
        tbRight.appendChild(closeBtn);
        titlebar.appendChild(tbRight);
        tabbarEl = div('tabbar');
        contentEl = div('content');
        const statusbar = div('statusbar');
        statusText = h('span', null, isDesktop ? T('status.ready') : T('status.browser'));
        statusbar.appendChild(statusText);
        main.appendChild(titlebar);
        main.appendChild(tabbarEl);
        main.appendChild(contentEl);
        main.appendChild(statusbar);
        document.body.appendChild(main);
        const shellUnsubs = [];
        const sub = (ev, cb) => { const u = on(ev, cb); if (typeof u === 'function')
            shellUnsubs.push(u); return u; };
        sub('win:maximized', (v) => { if (maxBtn) {
            maxBtn.innerHTML = '';
            maxBtn.appendChild(icon(v ? 'copy' : 'square', 'icon-lg'));
        } });
        shellCleanup = () => {
            shellUnsubs.forEach((u) => { try {
                u();
            }
            catch (e) { } });
            shellUnsubs.length = 0;
        };
    }
    function buildShell() {
        const bs = document.getElementById('boot-shell');
        if (bs)
            bs.remove();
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
            collapseBtn.innerHTML = '';
            collapseBtn.appendChild(icon(state.collapsed ? 'chev-right' : 'chev-left'));
            if (!state.collapsed)
                collapseBtn.appendChild(h('span', null, T('nav.collapse')));
        });
        bottom.appendChild(favItem);
        bottom.appendChild(setCItem);
        bottom.appendChild(collapseBtn);
        sidebarEl.appendChild(bottom);
        sidebarEl.addEventListener('click', (e) => {
            const item = e.target.closest('.nav-item');
            if (!item || !item.dataset.nav)
                return;
            const nav = item.dataset.nav;
            if (nav === 'home')
                showView({ type: 'home' });
            else if (nav === 'fav')
                showView({ type: 'fav' });
            else if (nav === 'settings')
                showView({ type: 'settings' });
            else if (nav.startsWith('module:'))
                showView({ type: 'module', moduleId: nav.slice(7) });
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
        searchWrap.appendChild(searchInput);
        searchWrap.appendChild(searchDrop);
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
        minBtn.addEventListener('click', () => invoke(Channels.CHANNELS.WIN.MINIMIZE).catch(() => { }));
        maxBtn = h('button', { class: 'tb-btn', title: T('common.maximize') }, icon('square', 'icon-lg'));
        maxBtn.addEventListener('click', () => invoke(Channels.CHANNELS.WIN.MAXIMIZE).catch(() => { }));
        const closeBtn = h('button', { class: 'tb-btn close', title: T('common.close') }, icon('x', 'icon-lg'));
        closeBtn.addEventListener('click', () => invoke(Channels.CHANNELS.WIN.CLOSE).catch(() => { }));
        if (window.AppExtras)
            window.AppExtras.mountTitlebar(tbRight);
        tbRight.appendChild(themeBtn);
        tbRight.appendChild(minBtn);
        tbRight.appendChild(maxBtn);
        tbRight.appendChild(closeBtn);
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
        sbRight.appendChild(cpuEl);
        sbRight.appendChild(memEl);
        statusbar.appendChild(statusText);
        statusbar.appendChild(sbRight);
        main.appendChild(titlebar);
        main.appendChild(tabbarEl);
        main.appendChild(contentEl);
        main.appendChild(statusbar);
        document.body.appendChild(sidebarEl);
        document.body.appendChild(main);
        const shellUnsubs = [];
        const sub = (ev, cb) => { const u = on(ev, cb); if (typeof u === 'function')
            shellUnsubs.push(u); return u; };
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
            const prev = window.__ocrPendingPath;
            window.__ocrPendingPath = filePath;
            if (prev && prev !== filePath)
                invoke(Channels.CHANNELS.FS.OWN_DELETE, prev).catch(() => { });
            openTool('screenshot-ocr');
            try {
                if (typeof window.__heheOcrConsume === 'function')
                    window.__heheOcrConsume();
            }
            catch (e) { }
        });
        sub('app:open-tool', (id) => { if (R.get(id))
            openTool(id); });
        sub('app:already-running', () => toast(T('app.running'), 'info', 2500));
        sub('sched:fire', (s) => {
            // 系统通知的正文来自用户填写的任务内容（不翻译），
            // 但标题与「没有内容时的兜底文案」是我们自己的，要走 i18n。
            try {
                new Notification(T('notify.schedTitle'), { body: s.message || T('notify.schedBody') });
            }
            catch (e) { }
            toast('⏰ ' + (s.message || T('notify.schedBody')), 'info', 6000);
        });
        sub('snip:region', (rect) => { window.__recRegion = rect; });
        sub('tray:err', (msg) => toast(msg, 'warn'));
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
            if (!q.trim() || !results.length) {
                searchDrop.classList.remove('show');
                searchInput.setAttribute('aria-expanded', 'false');
                return;
            }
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
                if (!items.length)
                    return;
                hlIndex = (hlIndex + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
                items.forEach((el, i) => el.classList.toggle('hl', i === hlIndex));
                items.forEach((el, i) => el.setAttribute('aria-selected', i === hlIndex ? 'true' : 'false'));
                if (items[hlIndex])
                    searchInput.setAttribute('aria-activedescendant', items[hlIndex].id);
                items[hlIndex].scrollIntoView({ block: 'nearest' });
            }
            else if (isEnterCommit(e)) {
                const target = items[hlIndex] || items[0];
                if (target)
                    target.click();
            }
            else if (e.key === 'Escape')
                hideSearch();
        });
        const onDocClick = (e) => { if (!searchDrop.contains(e.target) && e.target !== searchInput)
            searchDrop.classList.remove('show'); };
        let cmdkLoading = false;
        const onDocKey = (e) => {
            if (window.PageHotkeys && window.PageHotkeys.handleKey(e))
                return;
            const HK = window.Hotkey;
            const hkMap = state.hotkeys || {};
            const hkCombo = hkMap.commandPalette || 'Ctrl+K';
            const hkHit = HK ? HK.matches(e, hkCombo)
                : ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k');
            if (hkHit) {
                e.preventDefault();
                if (window.CmdPalette && typeof window.CmdPalette.toggle === 'function') {
                    window.CmdPalette.toggle();
                }
                else if (window.LazyLib) {
                    if (cmdkLoading)
                        return;
                    cmdkLoading = true;
                    window.LazyLib.ensure('cmdk').then(() => {
                        if (window.CmdPalette && typeof window.CmdPalette.toggle === 'function')
                            window.CmdPalette.toggle();
                        else
                            focusSearch();
                    }).catch(() => { focusSearch(); }).finally(() => { cmdkLoading = false; });
                }
                else {
                    focusSearch();
                }
            }
        };
        document.addEventListener('click', onDocClick);
        document.addEventListener('keydown', onDocKey);
        shellCleanup = () => {
            document.removeEventListener('click', onDocClick);
            document.removeEventListener('keydown', onDocKey);
            for (const u of shellUnsubs.splice(0)) {
                try {
                    u();
                }
                catch (e) { }
            }
            if (typeof tabDragUnsub === 'function') {
                try {
                    tabDragUnsub();
                }
                catch (e) { }
                tabDragUnsub = null;
            }
        };
    }
    /* ============ 路由与渲染 ============ */
    function showView(view) {
        if (view && view.type === 'settings' && view.section)
            settingsSection = view.section;
        prevView = state.view || null;
        state.view = view;
        render();
    }
    function openTool(toolId) {
        const t = R.get(toolId);
        if (!t)
            return;
        if (!state.tabs.includes(toolId))
            state.tabs.push(toolId);
        pushRecent(toolId);
        showView({ type: 'tool', toolId });
    }
    function closeTab(toolId) {
        const idx = state.tabs.indexOf(toolId);
        state.tabs = state.tabs.filter(x => x !== toolId);
        dropKeptPage(toolId);
        keepAlive.delete('tool:' + toolId);
        if (state.view.type === 'tool' && state.view.toolId === toolId) {
            const next = state.tabs[Math.min(idx, state.tabs.length - 1)];
            showView(next ? { type: 'tool', toolId: next } : { type: 'home' });
        }
        else
            renderTabs();
    }
    function render() {
        renderNav();
        renderBreadcrumb();
        renderTabs();
        renderContent();
        // 首页已经有自己那个大搜索框了。标题栏再摆一个同样的输入框，
        // 页面上就有两个搜索：用户会不知道该往哪个里打字，Ctrl+K 的焦点也会打架。
        // 所以首页收起标题栏搜索，离开首页再显示。
        if (searchWrapEl)
            searchWrapEl.classList.toggle('hidden', state.view.type === 'home');
    }
    // 同页重绘并保住滚动位置：renderContent 会把 contentEl.scrollTop 归零
    function rerenderKeepScroll() {
        const keepTop = contentEl ? (contentEl.scrollTop || 0) : 0;
        render();
        if (contentEl && keepTop > 0) {
            contentEl.scrollTop = keepTop;
            requestAnimationFrame(() => { if (contentEl)
                contentEl.scrollTop = keepTop; });
        }
    }
    // 刷新：先同步高危能力状态，再重绘，保证卡片红/灰与实际开关一致
    async function refresh() {
        await loadDangerousState();
        /* 设置页用局部分区重绘：全量 render 会让异步设置页闪一下并跳回顶部。 */
        const S = window.AppSettings;
        if (state.view.type === 'settings' && S && typeof S.redrawSection === 'function' && S.redrawSection())
            return;
        rerenderKeepScroll();
    }
    function renderNav() {
        if (!sidebarEl)
            return;
        const items = sidebarEl.querySelectorAll('.nav-item');
        items.forEach(el => el.classList.remove('active'));
        let sel = null;
        const v = state.view;
        if (v.type === 'home')
            sel = 'home';
        else if (v.type === 'fav')
            sel = 'fav';
        else if (v.type === 'settings')
            sel = 'settings';
        // 「关于」并进了设置页，导航高亮跟着落到「设置」上，
        // 否则用户从收藏/工具页跳进来会看到没有任何一项高亮。
        else if (v.type === 'about')
            sel = 'settings';
        else if (v.type === 'module')
            sel = 'module:' + v.moduleId;
        else if (v.type === 'tool') {
            const t = R.get(v.toolId);
            sel = t ? 'module:' + t.module : 'home';
        }
        const el = sidebarEl.querySelector(`[data-nav="${sel}"]`);
        if (el)
            el.classList.add('active');
    }
    function renderTabs() {
        /* 独立窗只有一个工具，没有标签栏可画。 */
        if (IS_STANDALONE || !tabbarEl)
            return;
        if (attachTabDragDelegation)
            tabDragUnsub = attachTabDragDelegation(tabbarEl) || tabDragUnsub;
        tabbarEl.innerHTML = '';
        tabbarEl.setAttribute('role', 'tablist'); // 子项 role=tab 由 TabKeys.bind 设
        if (!state.tabs.length)
            return;
        for (const id of state.tabs) {
            const t = R.get(id);
            if (!t)
                continue;
            const tab = div('tab' + (state.view.type === 'tool' && state.view.toolId === id ? ' active' : ''));
            /* 拖拽委托要靠它反查是哪个工具（事件冒泡上来时只有 DOM，没有闭包里的 id） */
            tab.dataset.toolId = id;
            tab.appendChild(icon(t.icon));
            tab.appendChild(h('span', { class: 'tab-label' }, TN(t)));
            tab.title = TN(t);
            const c = h('span', { class: 'tab-close' }, icon('x'));
            makeButtonLike(c, T('tab.closeNamed', { name: TN(t) }));
            c.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ')
                e.stopPropagation(); });
            c.addEventListener('click', (e) => { e.stopPropagation(); closeTab(id); });
            tab.appendChild(c);
            tab.addEventListener('click', () => { if (state.view.type === 'tool' && state.view.toolId === id)
                return; showView({ type: 'tool', toolId: id }); });
            makeButtonLike(tab, TN(t));
            window.TabKeys.bind(tab, tabbarEl, state.view.type === 'tool' && state.view.toolId === id, (nid) => showView({ type: 'tool', toolId: nid }), () => closeTab(id));
            // 鼠标中键关闭标签页
            tab.addEventListener('mousedown', (e) => {
                if (e.button === 1) {
                    e.preventDefault();
                    e.stopPropagation();
                    closeTab(id);
                }
            });
            tabbarEl.appendChild(tab);
        }
        const activeTab = tabbarEl.querySelector('.tab.active');
        if (activeTab && typeof activeTab.scrollIntoView === 'function') {
            try {
                activeTab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            }
            catch (e) { /* 老内核无参数形式，忽略 */ }
        }
        updateTabOverflowHint();
    }
    function updateTabOverflowHint() {
        if (!tabbarEl)
            return;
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
            }
            else {
                window.addEventListener('resize', apply);
            }
        }
    }
    /* R341：tab-drag.js 移到 dragSort 懒加载组，首帧后或需要时再创建实例；
     * renderTabs 在未加载时先跳过拖拽委托，加载完成后 initTabDrag 会给现有标签栏补绑。 */
    const initTabDrag = window.AppExtras.createTabDrag({
        state, renderTabs, invoke, Channels, T, TN, R, toast, icon, div, h, raf: requestAnimationFrame,
        onBound: (fn) => { attachTabDragDelegation = fn; if (!IS_STANDALONE && tabbarEl) {
            try {
                tabDragUnsub = fn(tabbarEl) || tabDragUnsub;
            }
            catch (e) { }
        } }
    });
    const KEEPALIVE_MIN = 1;
    const KEEPALIVE_MAX_LIMIT = 10;
    let KEEPALIVE_MAX = 6;
    const keepAlive = new Map();
    let keepAliveSeq = 0;
    let prevView = null;
    /** 把设置里的保活上限夹到合法区间并应用（超出就立刻淘汰）。 */
    function applyKeepAliveLimit(v) {
        /* 夹取规则在 lib/keepalive-policy.js，设置页与这里共用同一套区间。 */
        const n = KeepAlivePolicy ? KeepAlivePolicy.clampLimit(v, { min: KEEPALIVE_MIN, max: KEEPALIVE_MAX_LIMIT, fallback: 6 })
            : Math.min(KEEPALIVE_MAX_LIMIT, Math.max(KEEPALIVE_MIN, Math.round(Number(v) || 6)));
        KEEPALIVE_MAX = n;
        while (keepAlive.size > KEEPALIVE_MAX)
            evictOne();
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
            for (const [k, v] of keepAlive)
                if (oldestKey === null || v.stamp < oldestStamp) {
                    oldestKey = k;
                    oldestStamp = v.stamp;
                }
        }
        if (oldestKey === null)
            return;
        const oldest = keepAlive.get(oldestKey);
        /* 淘汰必须连带清理并消费掉 cleanups（幂等：正常离开时已跑过一遍，但非幂等的清理不能双发）。 */
        if (oldest && Array.isArray(oldest.cleanups)) {
            for (const fn of oldest.cleanups) {
                try {
                    fn();
                }
                catch (e) {
                    console.warn('cleanup(evict)', e);
                }
            }
            oldest.cleanups = [];
        }
        keepAlive.delete(oldestKey);
    }
    /* 丢弃某工具页的保活快照（清空数据后旧页内存态已过期，防剪贴板历史写回）；在当前页时不丢。 */
    function dropKeptPage(toolId) {
        if (!toolId || (state.view && state.view.type === 'tool' && state.view.toolId === toolId))
            return false;
        const key = 'tool:' + toolId, rec = keepAlive.get(key);
        if (!rec)
            return false;
        for (const fn of (rec.cleanups || [])) {
            try {
                fn();
            }
            catch (e) {
                console.warn('cleanup(dropKeptPage)', e);
            }
        }
        rec.cleanups = [];
        keepAlive.delete(key);
        return true;
    }
    const Prefs = {
        _v: {},
        get(key) {
            const spec = window.PrefsSpec && window.PrefsSpec.SPECS[key];
            if (!spec)
                return undefined;
            const v = this._v[key];
            return (v === undefined || v === null) ? spec.def : v;
        },
        async set(key, raw) {
            if (!window.PrefsSpec)
                return undefined;
            const n = window.PrefsSpec.normalize(key, raw);
            if (n === undefined)
                return undefined;
            /* 只写这一个键，避免多窗口互相覆盖；写盘失败回滚并上报。 */
            const prev = this._v[key];
            this._v[key] = n;
            try {
                await invoke(Channels.CHANNELS.STORE.SET, 'settings.prefs.' + key, n);
            }
            catch (e) {
                if (!isDesktop)
                    return n;
                if (prev === undefined)
                    delete this._v[key];
                else
                    this._v[key] = prev;
                throw e;
            }
            return n;
        },
        /** 收到广播时把缓存对齐到 store 里的值（不写盘、不重绘）。 */
        applyFromStore(saved) {
            if (!window.PrefsSpec || !saved || typeof saved !== 'object')
                return;
            const out = {};
            for (const k of Object.keys(window.PrefsSpec.SPECS)) {
                const raw = saved[k] !== undefined ? saved[k] : window.PrefsSpec.SPECS[k].def;
                out[k] = window.PrefsSpec.normalize(k, raw);
            }
            this._v = out;
        },
        async load() {
            if (!window.PrefsSpec)
                return;
            let stored = {};
            try {
                const saved = await invoke(Channels.CHANNELS.STORE.GET, 'settings.prefs', null);
                if (saved && typeof saved === 'object')
                    stored = saved;
            }
            catch (e) { /* 用默认值 */ }
            const out = {};
            for (const k of Object.keys(window.PrefsSpec.SPECS)) {
                const raw = stored[k] !== undefined ? stored[k] : window.PrefsSpec.SPECS[k].def;
                out[k] = window.PrefsSpec.normalize(k, raw);
            }
            this._v = out;
        },
    };
    window.Prefs = Prefs;
    /* 页面级清理：切换页面时清理上一个工具页注册的定时器/监听，防止资源泄漏 */
    let pageCleanupFns = [];
    let pageEnterFns = [];
    function onCleanup(fn) {
        if (typeof fn !== 'function')
            return;
        if (pageCleanupFns.indexOf(fn) === -1)
            pageCleanupFns.push(fn);
    }
    /* 注册「保活复用时」要跑一次的钩子（见 pageEnterFns 的说明）。 */
    function onEnter(fn) {
        if (typeof fn !== 'function')
            return;
        if (pageEnterFns.indexOf(fn) === -1)
            pageEnterFns.push(fn);
    }
    function runPageCleanup() {
        pageCleanupFns.forEach(f => { try {
            f();
        }
        catch (e) {
            console.warn('cleanup', e);
        } });
        pageCleanupFns = [];
        pageEnterFns = [];
    }
    let firstPaintDone = false;
    function finishKeepAliveView(v, rec) {
        if (Array.isArray(rec.enters) && rec.enters.length) {
            for (const fn of rec.enters) {
                try {
                    fn(v.toolId);
                }
                catch (e) {
                    console.warn('[lifecycle] onEnter 失败', v.toolId, e);
                }
            }
        }
        if (v.type === 'tool' && window.__pendingDrop) {
            setTimeout(() => { if (window.PasteDrop)
                window.PasteDrop.consumePending(rec.el, v.toolId); }, 0);
        }
        if (v.type === 'tool' && window.__pendingClip) {
            setTimeout(() => { try {
                consumePendingClip(rec.el, v.toolId);
            }
            catch (e) { } }, 0);
        }
    }
    function restoreKeepAliveView(v, pageKey) {
        const rec = keepAlive.get(pageKey);
        if (!rec)
            return false;
        rec.stamp = ++keepAliveSeq;
        contentEl.innerHTML = '';
        contentEl.appendChild(rec.el);
        if (Array.isArray(rec.cleanups) && rec.cleanups.length) {
            for (const fn of rec.cleanups) {
                if (pageCleanupFns.indexOf(fn) === -1)
                    pageCleanupFns.push(fn);
            }
        }
        if (Array.isArray(rec.enters) && rec.enters.length) {
            for (const fn of rec.enters) {
                if (pageEnterFns.indexOf(fn) === -1)
                    pageEnterFns.push(fn);
            }
        }
        const top = rec.scrollTop || 0;
        contentEl.scrollTop = top;
        requestAnimationFrame(() => { contentEl.scrollTop = top; });
        finishKeepAliveView(v, rec);
        return true;
    }
    function renderViewPage(page, v) {
        try {
            if (v.type === 'home')
                renderHome(page);
            else if (v.type === 'fav')
                renderFavPage(page);
            else if (v.type === 'module')
                renderModulePage(page, v.moduleId);
            else if (v.type === 'tool') {
                renderToolPage(page, v.toolId).then(() => {
                    if (page.isConnected && canKeepAlive(state.view) && state.view.toolId === v.toolId) {
                        keepAlivePage(page, v.toolId);
                    }
                }).catch((e) => {
                    console.error('工具页渲染失败', v.toolId, e);
                    page.appendChild(window.ui.placeholder('alert', T('tool.renderFail'), window.api.errText(e)));
                });
            }
            else if (v.type === 'settings')
                renderSettingsPage(page);
            else if (v.type === 'about') {
                settingsSection = 'about';
                renderSettingsPage(page);
            }
        }
        catch (e) {
            console.error('页面渲染失败', v, e);
            page.innerHTML = '';
            page.appendChild(div('tool-header', div('th-icon', iconLg('alert')), div('', h('h2', null, T('tool.loadFail')), h('div', { class: 'th-desc' }, window.api.errText(e)))));
            const back = btn(T('tool.backHome'), 'btn-secondary', () => showView({ type: 'home' }));
            page.appendChild(div('card', div('', back)));
        }
    }
    function renderContent() {
        const v = state.view;
        const pageKey = canKeepAlive(v) ? ('tool:' + v.toolId) : null;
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
        const cameFrom = prevView;
        prevView = null;
        const isSamePageRerender = !cameFrom ||
            (cameFrom.type === v.type && cameFrom.toolId === v.toolId);
        if (isSamePageRerender && pageKey)
            keepAlive.delete(pageKey);
        if (window.PageHotkeys)
            window.PageHotkeys.clear();
        if (pageKey && restoreKeepAliveView(v, pageKey))
            return;
        contentEl.innerHTML = '';
        contentEl.scrollTop = 0;
        const page = div('page');
        if (!firstPaintDone)
            page.classList.add('page-enter');
        firstPaintDone = true;
        renderViewPage(page, v);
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
            scrollTop: 0, // 由 snapshotCurrentPage 在离开时填
            stamp: ++keepAliveSeq,
            cleanups: [],
            enters: [],
        });
        while (keepAlive.size > KEEPALIVE_MAX)
            evictOne();
    }
    /** 【离开当前页之前】记下滚动位置（DOM 本身已被 keepAlive 引用着，不会丢）。
     *
     *  【必须用"上一个视图"，不能用 state.view】
     *  本函数由 renderContent 在**切换时**调用，而那时 state.view 已经被
     *  showView 改成新页面了 —— 用 state.view 会把「旧页面的 DOM」存进
     *  「新工具」的槽位，后果是切回工具时贴出来的是首页内容（实测踩过）。
     *  所以这里用 renderContent 传入的上一个 key。 */
    function snapshotCurrentPage(prevType, prevToolId) {
        if (prevType !== 'tool' || !prevToolId)
            return;
        const rec = keepAlive.get('tool:' + prevToolId);
        if (!rec)
            return;
        rec.scrollTop = contentEl.scrollTop || 0;
        const cur = contentEl.querySelector('.page');
        if (cur)
            rec.el = cur;
    }
    /* ============ 首页 ============ */
    function cardDangerLabel(dangerOn) {
        return dangerOn ? '⚠ ' + T('badge.danger') : T('badge.disabled');
    }
    function appendToolStar(card, t, showStar) {
        if (!showStar)
            return;
        const favOn = state.favorites.includes(t.id);
        const star = div('tc-star' + (favOn ? ' on' : ''), icon('star'));
        star.addEventListener('click', (e) => { e.stopPropagation(); toggleFavorite(t.id); });
        makeButtonLike(star, T(favOn ? 'tool.favorited' : 'tool.favorite'));
        focusable(star);
        card.appendChild(star);
    }
    function toolCard(t, { showStar = true, selectMode = null } = {}) {
        const danger = isDangerTool(t.id);
        const dangerOn = isDangerEnabled(t.id);
        const card = div('tool-card' + (danger ? ' danger' : '') + (danger && !dangerOn ? ' closed' : ''));
        card.appendChild(div('tc-icon', iconLg(t.icon)));
        const info = div('');
        const nameEl = div('tc-name', TN(t));
        nameEl.title = TN(t);
        info.appendChild(nameEl);
        info.appendChild(div('tc-desc', TD(t)));
        if (danger)
            info.appendChild(div('tc-danger-tag', cardDangerLabel(dangerOn)));
        card.appendChild(info);
        if (selectMode)
            return window.FavBatchUI.decorateCard(card, t, TN, selectMode);
        const openBtn = h('button', { type: 'button', class: 'tc-open', onclick: (e) => { e.stopPropagation(); openTool(t.id); } });
        makeButtonLike(openBtn, TN(t) + (danger ? '（' + cardDangerLabel(dangerOn) + '）' : ''));
        card.appendChild(openBtn);
        if (danger && !dangerOn)
            card.appendChild(div('tc-lock', icon('lock')));
        else
            appendToolStar(card, t, showStar);
        card.addEventListener('click', () => openTool(t.id));
        if (window.LazyLib)
            window.LazyLib.attachPreload(card, t);
        /* toolId 是拖拽排序的唯一键，不能只依赖 CardMenu 是否加载；问号/右键菜单在 lib/card-menu.js。 */
        if (card.dataset)
            card.dataset.toolId = t.id;
        if (CardMenu)
            CardMenu.decorate(card, t);
        return card;
    }
    const AppViews = window.AppViews.create({
        window, document, T, R, state, Prefs, div, h, icon, iconLg, makeButtonLike, toolVisible,
        openTool, showView, MD, MN, MI, TN, TD, isDangerTool, isDangerEnabled, highlightHit: _highlightHit,
        isEnterCommit: window.isEnterCommit || window.ui.isEnterCommit, invoke, Channels, isDesktop,
        setThemeAttr, prefsFromBroadcast, toast, IS_STANDALONE, bootParams, getBreadcrumbEl: () => breadcrumbEl,
    });
    const searchResultRow = AppViews.searchResultRow;
    const changeTheme = AppViews.changeTheme;
    const renderBreadcrumb = AppViews.renderBreadcrumb;
    const renderHome = AppViews.renderHome;
    /* 收藏批量管理：逻辑与批量态都在 lib/fav-batch-ui.js（见该文件头）。 */
    function renderFavPage(page) {
        if (window.LazyLib)
            return window.LazyLib.renderFavPage(page, { toolCard, render: rerenderKeepScroll, T, div });
        const U = window.FavBatchUI;
        if (U)
            U.renderFavPage(page, { toolCard, onRender: () => rerenderKeepScroll() });
        else
            page.appendChild(div('card', div('empty-tip', T('fav.empty'))));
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
                initialOf: (window.Pinyin && window.Pinyin.initialOf) || null,
            });
        }
        return R.byModule(moduleId).filter(toolVisible);
    }
    /**
     * 给网格挂上拖拽；拖动结束后把新顺序存进 store 与 state。
     * 具体接线（含隐藏项合并、切页清理）在 js/card-grid.js。
     */
    function attachCardDrag(grid, moduleId) {
        if (!CardGrid)
            return null;
        if (grid && grid.__heheCardDragBound)
            return null;
        /* R341：card-drag.js 已移到 dragSort 懒加载组；模块页比脚本更早打开时
         * 先触发 ensure，加载完成后如果页面还在当前文档再补挂，避免拖拽静默失效。 */
        const dragApi = /** @type {{ CardDrag?: { attach: (grid: unknown, opts: object) => unknown } }} */ (window).CardDrag;
        if (!dragApi) {
            if (window.AppExtras)
                window.AppExtras.whenLazy('dragSort', () => { if (grid && grid.isConnected !== false)
                    attachCardDrag(grid, moduleId); });
            return null;
        }
        if (grid)
            grid.__heheCardDragBound = true;
        return CardGrid.attach({
            grid,
            moduleId,
            cardDrag: dragApi,
            getTools: () => R.byModule(moduleId),
            getOrder: () => (state.toolOrder && state.toolOrder[moduleId]) || null,
            saveOrder: (next) => {
                state.toolOrder = state.toolOrder || {};
                state.toolOrder[moduleId] = next;
                try {
                    invoke(Channels.CHANNELS.STORE.SET, 'toolOrder', state.toolOrder).catch(() => { });
                }
                catch (e) { /* 持久化失败不该影响界面 */ }
            },
            cardLayout: CardLayout,
            nameOf: (t) => (typeof TN === 'function' ? TN(t) : (t && t.name) || ''),
            initialOf: (window.Pinyin && window.Pinyin.initialOf) || null,
            onCleanup: window.App.onCleanup,
        });
    }
    function renderModulePage(page, moduleId) {
        const m = R.MODULES.find(x => x.id === moduleId);
        if (!m)
            return;
        page.appendChild(div('tool-header', div('th-icon', iconLg(m.icon)), div('', h('h2', null, MN(m)), h('div', { class: 'th-desc' }, MD(m)), MI(m) && MI(m) !== MD(m) ? h('div', { class: 'th-intro' }, MI(m)) : null)));
        const card = div('card');
        const grid = div('tool-grid', ...orderedToolsOf(moduleId).map(t => {
            const c = toolCard(t);
            if (c && c.dataset)
                c.dataset.toolId = t.id;
            return c;
        }));
        card.appendChild(grid.children.length ? grid : div('empty-tip', T('module.emptyHidden')));
        page.appendChild(card);
        if (grid.children.length)
            attachCardDrag(grid, moduleId);
    }
    async function ensureToolScript(t) { if (t.file && window.ToolLoader && (t.lazy || lang === 'en'))
        await window.ToolLoader.ensure(t.file); }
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
        /* 等待懒加载脚本期间用户可能已切走；绝不能让旧工具在游离页上继续注册副作用。 */
        if (!page.isConnected)
            return;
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
            const lockedCard = await dangerLockedCard(toolId, TN(t));
            if (!page.isConnected)
                return;
            page.appendChild(lockedCard);
            return;
        }
        // 部分高危：渲染功能本体，但在页面顶部放一条提示，说明哪些操作需要开启
        if (isDangerTool(toolId) && !isDangerEnabled(toolId)) {
            page.appendChild(dangerNoticeCard(t.id));
        }
        try {
            window.__renderingTool = toolId;
            t.render(page, { App: window.App, ui: window.ui, api: window.api, toolId });
        }
        catch (e) {
            console.error('工具渲染失败', toolId, e);
            page.appendChild(window.ui.placeholder('alert', T('tool.renderFail'), window.api.errText(e)));
            return;
        }
        // 渲染成功后恢复上次用过的参数（见 rememberToolParams 的说明）
        window.ToolParams?.remember(toolId, page);
        try {
            const a = window.A11yEnhance;
            if (a)
                a(page);
        }
        catch (e) {
            console.warn('a11y enhance', e);
        }
        window.ui.focusToolInput?.(page, toolId);
        setTimeout(() => { try {
            consumePendingClip(page, toolId);
        }
        catch (e) { } }, 0);
    }
    function fillPendingClipText(page, text) {
        const ta = (page.querySelector('textarea:not(.readonly)') || page.querySelector('textarea'));
        if (!ta)
            return;
        ta.value = text;
        try {
            ta.dispatchEvent(new Event('input', { bubbles: false }));
        }
        catch (e) { }
        ta.focus();
        try {
            ta.setSelectionRange(ta.value.length, ta.value.length);
        }
        catch (e) { }
    }
    function routePendingClipImage(page, toolId, dataUrl) {
        const api = window.api;
        const Ch = window.Channels && window.Channels.CHANNELS;
        if (!api || !Ch || !Ch.CLIP || !Ch.CLIP.SAVE_IMAGE)
            return;
        api.invoke(Ch.CLIP.SAVE_IMAGE, dataUrl).then((r) => {
            if (!r || !r.path)
                return;
            const el = page.querySelector('.picker'), picker = el && el.__picker;
            if (!picker || !picker.consumePendingDrop) {
                try {
                    api.invoke(Ch.CLIP.REMOVE_IMAGES, [r.path]).catch(() => { });
                }
                catch (e) { }
                return;
            }
            const m = /\.([a-z0-9]+)$/i.exec(String(r.path));
            window.__pendingDrop = { paths: [r.path], exts: [m ? m[1].toLowerCase() : 'png'], at: Date.now() };
            setTimeout(() => {
                try {
                    if (picker.routePending)
                        picker.routePending();
                    else
                        picker.consumePendingDrop(toolId);
                }
                catch (e) { /* 交接失败不影响主功能 */ }
            }, 0);
        }).catch(() => { });
    }
    function consumePendingClip(page, toolId) {
        try {
            const p = window.ClipActions && window.ClipActions.takePendingClip
                ? window.ClipActions.takePendingClip(toolId, 30000) : null;
            if (!p)
                return;
            if (p.text)
                fillPendingClipText(page, p.text);
            if (p.dataUrl)
                routePendingClipImage(page, toolId, p.dataUrl);
        }
        catch (e) { /* 交接失败不影响工具主功能 */ }
    }
    function dangerCapRow(capId, info) {
        const row = div('set-row', { style: { padding: '8px 0', borderTop: '1px solid var(--border)' } });
        const left = div('');
        left.appendChild(div('set-label', info.name || capId));
        if (info.desc)
            left.appendChild(div('set-desc', info.desc));
        row.appendChild(left);
        const sw = window.ui.switchEl(!!info.enabled, async (v) => {
            if (v) {
                const ok = await window.ui.confirmBox({
                    title: T('danger.enableTitle'),
                    message: T('danger.enableMsg', { name: info.name || capId, desc: info.desc || '' }),
                    danger: true, okText: T('danger.enableOk'),
                });
                if (!ok) {
                    sw.set(false);
                    return;
                }
            }
            try {
                await invoke(Channels.CHANNELS.DANGEROUS.SET, capId, v);
                toast(v
                    ? T('danger.enabled', { name: info.name || capId })
                    : T('danger.disabledToast', { name: info.name || capId }), v ? 'warn' : 'success');
                await loadDangerousState();
                render();
            }
            catch (e) {
                sw.set(!v);
                toast(window.api.errText(e), 'error');
            }
        });
        row.appendChild(div('set-control', sw));
        return row;
    }
    async function loadCapInfoMap() {
        const capInfo = {};
        try {
            const list = await invoke(Channels.CHANNELS.DANGEROUS.LIST);
            for (const c of (list.caps || []))
                capInfo[c.id] = c;
        }
        catch (e) { }
        return capInfo;
    }
    async function dangerLockedCard(toolId, toolName) {
        const card = div('card danger-locked');
        card.appendChild(div('danger-locked-title', icon('lock'), T('settings.notice.wholeToolLocked')));
        card.appendChild(div('danger-locked-text', T('settings.notice.wholeToolLockedText', { name: toolName })));
        let caps = (toolDanger[toolId] && toolDanger[toolId].caps) || [];
        if (!caps.length && isDesktop) {
            try {
                const all = await invoke(Channels.CHANNELS.DANGEROUS.TOOL_CAPS);
                caps = (all && all[toolId] && all[toolId].caps) || [];
            }
            catch (e) {
                caps = [];
            }
        }
        if (caps.length) {
            const capInfo = await loadCapInfoMap();
            const box = div('danger-locked-enable');
            for (const capId of caps)
                box.appendChild(dangerCapRow(capId, capInfo[capId] || { name: capId, desc: '', enabled: false }));
            card.appendChild(box);
            card.appendChild(div('field-hint', { style: { marginTop: '8px', color: 'var(--text-2)' } }, T('danger.lockHint')));
        }
        card.appendChild(div('form-row', { style: { marginTop: '8px' } }, btn(T('settings.notice.goDanger'), 'btn-danger', () => {
            const need = (toolDanger[toolId] && toolDanger[toolId].caps) || [];
            openSettings('danger', need[0] || null);
        })));
        return card;
    }
    const DELETE_ONLY_TOOLS = new Set(['local-notes', 'clipboard-history', 'link-doctor', 'acl-repair', 'restore-points', 'autostart']);
    function requiresWholeToolLock(toolId) { return !DELETE_ONLY_TOOLS.has(toolId); }
    function dangerNoticeCard(toolId) {
        const card = div('card');
        card.style.border = '1px solid var(--warning)';
        card.style.background = 'color-mix(in srgb, var(--warning) 8%, transparent)';
        card.appendChild(div('', { style: { fontWeight: 600, marginBottom: '4px' } }, T('settings.notice.partial')));
        const caps = (toolDanger[toolId] && toolDanger[toolId].caps) || [];
        const names = caps.map((id) => (dangerousCapInfo[id] && dangerousCapInfo[id].name) || id)
            .join(T('common.listSep'));
        card.appendChild(div('field-hint', names ? T('danger.partialNotice', { op: names }) : T('settings.notice.deleteOnlyText')));
        card.appendChild(div('form-row', btn(T('settings.notice.goDanger'), 'btn-sm btn-secondary', () => {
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
            render: () => { const S = window.AppSettings; if (S && typeof S.redrawSection === 'function')
                S.redrawSection(); },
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
    function applyLang(v) {
        lang = (window.i18n && window.i18n.setLang(v)) || 'zh';
        // 同步缓存到 localStorage：下次启动时 DOMContentLoaded 能在**同步阶段**
        // 读到语言，不必等 store:get 的 IPC 往返（那段等待会让英文用户看到
        // 一帧中文界面再翻成英文）。localStorage 是同步 API，正好用在这里。
        try {
            window.localStorage.setItem('hehe-lang', lang);
        }
        catch (e) { }
        // 主进程侧还有托盘菜单与系统通知是自己画的（不跑 js/i18n.js），
        // 通过 IPC 告诉它当前语言，否则英文用户的托盘永远是中文。
        // 高危能力的名称/描述也在主进程（CAP_TEXT）—— 那些字符串会被
        // 设置页的能力清单与「部分锁」提示卡直接显示，所以切完语言要
        // **重新拉一次**缓存，否则它们还停在旧语言（托盘是英文、能力名还是中文）。
        // 顺序是硬的：先让主进程切好语言，再读它返回的文案。
        if (isDesktop) {
            invoke(Channels.CHANNELS.APP.SET_LANG, lang)
                .catch(() => { })
                .then(() => loadDangerousState())
                .catch(() => { });
        }
        return lang;
    }
    function readLangSync() {
        try {
            const cached = window.localStorage.getItem('hehe-lang');
            if (cached)
                return cached;
        }
        catch (e) { }
        return window.i18n ? window.i18n.detect() : 'zh';
    }
    function applyLangLabels() {
        // 重建外壳：保留当前视图与标签页状态
        const keepView = state.view;
        const keepTabs = state.tabs.slice();
        // 整壳重建前先收口：把开着的弹窗按「取消」结束（否则它们的 promise
        // 会永远悬着），并丢弃 toast 容器引用让它挂到新 body 上。
        try {
            if (window.ui && window.ui.resetShellForRebuild)
                window.ui.resetShellForRebuild();
        }
        catch (e) { }
        // themeListeners 里存的是「取消订阅」函数，重建前先全都退掉，
        // 否则每切一次语言就多一份 settings.theme-changed 监听。
        themeListeners.forEach((unsub) => { try {
            unsub && unsub();
        }
        catch (e) { } });
        themeListeners = [];
        // buildShell 里挂的 document 级监听必须退掉，否则 Ctrl+K、
        // 点空白关闭搜索每切换一次语言就多一份。
        if (typeof shellCleanup === 'function') {
            try {
                shellCleanup();
            }
            catch (e) { }
            shellCleanup = null;
        }
        keepAlive.clear();
        document.body.innerHTML = '';
        buildShell();
        applyTheme();
        state.view = keepView;
        state.tabs = keepTabs;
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
        toggleTheme: async () => {
            const cur = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
            await changeTheme(cur === 'dark' ? 'light' : 'dark');
        },
        toggleLang: async () => {
            const cur = await invoke(Channels.CHANNELS.STORE.GET, 'settings.lang', 'zh').catch(() => 'zh');
            const next = cur === 'zh' ? 'en' : 'zh';
            await (window.AppExtras ? window.AppExtras.ensureLangReady(next) : Promise.resolve());
            await applyLang(next);
        },
    };
    /* openSettings 也在 js/settings.js 里 */
    function markBoot(name) { try {
        if (window.PerfMetrics)
            window.PerfMetrics.mark(name);
        console.log('[boot] ' + name);
    }
    catch (e) { } }
    /* R341 首帧后工作后移：拖放/剪贴板/输入中转站与拖拽排序脚本不参与首屏解析。
     * 首帧交互完成后下一帧再加载并绑定；若工具页提前打开，ToolLoader 会先 ensure dropOps。 */
    const postBoot = window.AppExtras ? window.AppExtras.createPostBoot({ onDropOps: window.AppExtras.bindDropOps, onDragSort: initTabDrag })
        : { schedule() { } };
    function bindStartupSubsystems() {
        window.AppExtras.bindUpdateAvailable({ isDesktop, on, Channels, toast, t: T });
        window.AppExtras.installNumberWheelGuard();
    }
    async function loadBootFallback() {
        try {
            const kaLimit = await invoke(Channels.CHANNELS.STORE.GET, 'settings.keepAlive', 6);
            applyKeepAliveLimit(kaLimit);
        }
        catch (e) { /* 用默认 6 */ }
        try {
            await Prefs.load();
        }
        catch (e) {
            console.error('读取偏好失败，用默认值', e);
        }
        await loadUserData();
        await loadDangerousState();
        try {
            if (CardMenu)
                await CardMenu.load();
        }
        catch (e) { /* 读失败按无隐藏 */ }
    }
    async function resolveInitialBootData() {
        let ok = false;
        try {
            if (isDesktop && Channels.CHANNELS.BOOT && Channels.CHANNELS.BOOT.SNAPSHOT) {
                const pending = earlyBootSnapshot;
                earlyBootSnapshot = null;
                const snap = await (pending || invoke(Channels.CHANNELS.BOOT.SNAPSHOT));
                ok = applyBootSnapshot(snap);
            }
        }
        catch (e) {
            ok = false;
        }
        if (!ok)
            await loadBootFallback();
        return ok;
    }
    async function reportStoreHealth() { try {
        applyStoreHealth(await invoke(Channels.CHANNELS.STORE.HEALTH));
    }
    catch (e) { /* 老版本无此通道 */ } }
    function applyStoreHealth(health) {
        if (health && health.ok === false) {
            if (health.reason === 'future')
                toast(T('app.storeFuture', { version: health.futureVersion || '?' }), 'error', 120000);
            else
                toast(T('app.storeCorrupt', { name: health.corruptCopy ? health.corruptCopy.split(/[\\/]/).pop() : '同目录备份' }), 'error', 120000);
            console.error('[store] 数据文件异常。原因：', health.reason || 'corrupt', '原文件副本：', health.corruptCopy || '(无)', '当前数据文件：', health.file);
        }
    }
    async function applySavedLanguage(savedLang) {
        if (!savedLang || savedLang === lang || !(window.i18n ? window.i18n.normalize(savedLang) : savedLang))
            return;
        if (window.AppExtras)
            await window.AppExtras.ensureLangReady(savedLang);
        applyLang(savedLang);
        applyLangLabels();
    }
    async function completeBoot() {
        if (window.AppExtras)
            window.AppExtras.init({ Prefs, invoke, Channels });
        render();
        markBoot('home-rendered');
        window.LazyLib.scheduleIdleFor(IS_STANDALONE, state.favorites, state.recents, R);
        /* health 与语言随 boot:snapshot 带回，省两次串行 IPC；旧主进程缺字段时走原通道。 */
        const meta = bootSnapshotMeta;
        bootSnapshotMeta = null;
        if (meta && meta.health)
            applyStoreHealth(meta.health);
        else
            await reportStoreHealth();
        if (meta && meta.lang !== null)
            await applySavedLanguage(meta.lang);
        else
            await syncSavedLanguage();
        markBoot('home-interactive');
        postBoot.schedule();
    }
    let earlyBootSnapshot = null;
    function kickEarlyBootSnapshot() { const Ch = Channels.CHANNELS; const native = /** @type {{ bootSnapshot?: () => Promise<unknown> } | undefined} */ (window.hehe); if (isDesktop && Ch.BOOT && Ch.BOOT.SNAPSHOT)
        earlyBootSnapshot = (native && typeof native.bootSnapshot === 'function' ? native.bootSnapshot() : invoke(Ch.BOOT.SNAPSHOT)).catch(() => null); }
    kickEarlyBootSnapshot();
    markBoot('core-eval-end');
    document.addEventListener('DOMContentLoaded', async () => {
        markBoot('dom-content-loaded');
        const bootLang = readLangSync();
        if (bootLang === 'en' && window.AppExtras)
            await window.AppExtras.ensureLangReady('en');
        applyLang(bootLang);
        buildShell();
        markBoot('shell-built');
        applyTheme();
        bindUiPrefs();
        bindStartupSubsystems();
        await resolveInitialBootData();
        markBoot('snapshot-resolved');
        if (IS_STANDALONE) {
            state.view = { type: 'tool', toolId: bootParams.tool };
            state.tabs = [bootParams.tool];
            setDocTitle();
        }
        await completeBoot();
    });
    async function syncSavedLanguage() { try {
        await applySavedLanguage(await invoke(Channels.CHANNELS.STORE.GET, 'settings.lang', null));
    }
    catch (e) { /* 旧主进程无此通道 */ } }
})();
