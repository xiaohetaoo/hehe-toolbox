/* 模块：系统与硬件 —— 软件库（常用软件与「工具箱不内置」的外部功能软件）
 *
 * ============ 为什么要有这一页 ============
 * 原来的软件清单只在两个地方出现：超级拖拽的「打不开时推荐」和
 * 设置→依赖安装。前者是上下文式出现（拖了文件才看到），后者只有
 * FFmpeg / Office 这几项核心依赖。用户想「我机器上还缺什么」时，
 * 没有一个能从头看到尾的地方。
 *
 * ============ 它不新写一套安装逻辑 ============
 * 安装走 SettingsPanel.installCatalogApp（winget 与官方安装包直下 + 进度 +
 * 失败分支都在那里处理）。这一页负责「按需求找软件、列出、确认、安装」。
 *
 * ============ 检测只查已知路径，不扫盘 ============
 * SUPER.DETECT 查的是 lib/app-catalog.js 里登记的固定路径 + App Paths 注册表，
 * 不遍历磁盘。所以「未安装」严格说是「没在已知位置找到」。
 */
(function () {
    'use strict';
    const Channels = window.Channels;
    const register = window.Registry.register;
    const { div, btn, h, icon, toast, modal } = window.ui;
    const invoke = window.api.invoke;
    const MOD = 'system';
    const T = (zh, vars) => (typeof TT === 'function' ? TT('applib', zh, vars) : zh);
    const isEn = () => !!(window.i18n && window.i18n.lang === 'en');
    const QUICK_INTENTS = ['vocal-remover', 'speech-to-text', 'pdf-edit', 'image-upscale', 'boot-usb', 'file-recovery'];
    function formatBytes(n) {
        const v = Number(n) || 0;
        if (v >= 1024 * 1024 * 1024)
            return (v / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
        if (v >= 1024 * 1024)
            return (v / (1024 * 1024)).toFixed(1) + ' MB';
        if (v >= 1024)
            return Math.round(v / 1024) + ' KB';
        return v + ' B';
    }
    function hostOf(url) {
        try {
            return new URL(String(url || '')).host;
        }
        catch (e) {
            return '';
        }
    }
    register({
        id: 'app-library', name: '软件库', nameEn: 'App Library', module: MOD, icon: 'store', i18n: true,
        desc: '常用软件一站看全：按需求找软件、装没装、一键安装、不在就跳官网',
        descEn: 'Everyday apps in one place: find by task, check what is installed, install, or open the vendor page',
        keywords: ['软件', '软件库', '安装', '装机', 'winget', '依赖', '必备', '人声分离', '语音转文字', 'pdf编辑', '图片超分'],
        render(page) {
            const Catalog = window.AppCatalog;
            const Groups = window.AppGroups;
            if (!Catalog || !Groups) {
                page.appendChild(div('empty-tip', T('软件目录没有加载成功，请重启后再试。')));
                return;
            }
            const allIds = Catalog.all();
            let detected = null;
            let loading = true;
            let failed = false;
            let detectSeq = 0;
            let filter = 'all';
            let queryText = '';
            const summary = h('span', { class: 'tag tag-gray' }, T('正在检测…'));
            const refreshBtn = btn(T('重新检测'), 'btn-sm btn-text', () => { runDetect(); }, 'refresh');
            const search = h('input', {
                class: 'input input-sm lib-search', type: 'search', placeholder: T('搜索软件名或需求，如人声分离、U 盘启动盘…'),
                'aria-label': T('搜索软件或需求'),
            });
            search.addEventListener('input', () => { queryText = search.value.trim().toLowerCase(); paint(); });
            const chips = div('lib-chips');
            const FILTERS = [
                { id: 'all', zh: '全部', en: 'All' },
                { id: 'missing', zh: '未安装', en: 'Not installed' },
                { id: 'ready', zh: '已安装', en: 'Installed' },
            ];
            FILTERS.forEach((f) => {
                const c = h('button', { class: 'lib-chip' + (f.id === 'all' ? ' on' : ''), type: 'button' }, isEn() ? f.en : f.zh);
                c.dataset.filter = f.id;
                c.addEventListener('click', () => {
                    filter = f.id;
                    [...chips.children].forEach((el) => {
                        const chip = el;
                        chip.classList.toggle('on', chip.dataset.filter === f.id);
                    });
                    paint();
                });
                chips.appendChild(c);
            });
            const body = div('lib-body');
            const headCard = div('card lib-head');
            headCard.appendChild(div('card-title', icon('store'), ' ' + T('软件库'), h('span', { class: 'lib-title-tag' }, summary)));
            headCard.appendChild(div('set-desc', T('常用软件的安装状态一览。检测只查已知安装路径与注册表，不遍历磁盘；装在自定义目录里的软件可能显示为未安装。')));
            headCard.appendChild(div('lib-toolbar', search, chips, refreshBtn));
            page.appendChild(headCard);
            page.appendChild(body);
            function appName(app) { return isEn() ? app.nameEn || app.nameZh : app.nameZh; }
            function appNote(app) { return isEn() ? app.noteEn || app.noteZh : app.noteZh; }
            function appSize(app) { return isEn() ? app.sizeEn || app.sizeZh : app.sizeZh; }
            function appLicense(appId) {
                return Catalog.licenseOf ? Catalog.licenseOf(appId, isEn() ? 'en' : 'zh') : '';
            }
            function appRisk(appId) {
                return Catalog.riskOf ? Catalog.riskOf(appId, isEn() ? 'en' : 'zh') : '';
            }
            function readyOf(id) { return !!(detected && detected[id]); }
            function modeOf(appId, app) {
                if (Catalog.installModeOf)
                    return Catalog.installModeOf(appId);
                return app && app.wingetId ? 'winget' : null;
            }
            function directOf(appId) {
                return Catalog.directOf ? Catalog.directOf(appId) : null;
            }
            function appTag(ready) {
                if (loading)
                    return { text: T('检测中'), cls: 'tag-gray' };
                if (failed)
                    return { text: T('检测失败'), cls: 'tag-gray' };
                return { text: ready ? T('已就绪') : T('未安装'), cls: ready ? 'tag-green' : 'tag-gray' };
            }
            async function resolveSettingsPanel() {
                let SP = window.AppSettings || null;
                if (!SP || typeof SP.installCatalogApp !== 'function') {
                    try {
                        SP = (window.App && typeof window.App.ensureSettings === 'function')
                            ? await window.App.ensureSettings()
                            : (window.SettingsPanel || null);
                    }
                    catch (e) {
                        SP = null;
                    }
                }
                return SP;
            }
            function officialAction(url) {
                return async () => {
                    try {
                        await invoke(Channels.CHANNELS.SHELL.OPEN_URL, url);
                    }
                    catch (e) {
                        toast(window.api.errText(e), 'error');
                    }
                };
            }
            async function openInstalled(appId) {
                try {
                    const r = await invoke(Channels.CHANNELS.SUPER.OPEN_APP, appId);
                    if (r && r.ok === false)
                        toast(r.error || T('暂不支持从工具箱直接打开这个软件，请从开始菜单启动。'), 'warn', 4200);
                }
                catch (e) {
                    toast(T('打开失败：{err}', { err: window.api.errText(e) }), 'error', 4200);
                }
            }
            function addDetailRow(box, label, value) {
                if (!value)
                    return;
                box.appendChild(div('app-detail-row', h('span', { class: 'app-detail-k' }, label), h('span', { class: 'app-detail-v' }, value)));
            }
            function buildDetailBody(appId, app, mode, spec, stateEl) {
                const box = div('app-detail');
                box.appendChild(div('app-detail-note', appNote(app)));
                addDetailRow(box, T('体积'), appSize(app));
                const lic = appLicense(appId);
                if (lic)
                    addDetailRow(box, T('许可'), lic);
                if (readyOf(appId)) {
                    addDetailRow(box, T('状态'), T('已安装，可直接打开。'));
                }
                else if (mode === 'direct' && spec) {
                    addDetailRow(box, T('安装方式'), T('下载官方安装包并打开安装向导'));
                    addDetailRow(box, T('下载来源'), hostOf(spec.url) + ' (HTTPS)');
                    addDetailRow(box, T('版本'), String(spec.version));
                    addDetailRow(box, T('文件'), String(spec.fileName));
                    addDetailRow(box, T('安装包大小'), formatBytes(spec.size));
                    box.appendChild(div('app-detail-hash', T('SHA-256 校验值：{hash}', { hash: spec.sha256 })));
                    box.appendChild(div('app-detail-warn', T('下载后会先校验 SHA-256，校验通过才打开系统安装向导；请按向导提示完成，完成后回到这里点「重新检测」。')));
                }
                else if (mode === 'winget') {
                    addDetailRow(box, T('安装方式'), T('通过 winget 安装（包 ID：{id}）', { id: String(app.wingetId || '') }));
                    box.appendChild(div('app-detail-warn', T('由 Windows 包管理器下载并安装，可能会弹出系统权限确认窗口，请按提示允许。')));
                }
                else {
                    addDetailRow(box, T('安装方式'), T('这个软件没有登记自动安装方式，请从官网下载。'));
                }
                const risk = appRisk(appId);
                if (risk) {
                    const w = div('intent-warning', T('使用前请留意：') + risk);
                    w.setAttribute('role', 'note');
                    box.appendChild(w);
                }
                box.appendChild(stateEl);
                return box;
            }
            /** 安装前详情与二次确认：展示来源、版本、大小、许可、风险，再决定是否安装。 */
            function openAppDetail(appId) {
                const app = Catalog.get(appId);
                if (!app)
                    return;
                const ready = readyOf(appId);
                const mode = modeOf(appId, app);
                const spec = mode === 'direct' ? directOf(appId) : null;
                const stateEl = div('dep-status app-detail-state', '');
                const bodyEl = buildDetailBody(appId, app, mode, spec, stateEl);
                let mdRef;
                const foot = [];
                foot.push(btn(T('取消'), 'btn-secondary', () => { if (mdRef)
                    mdRef.close(); }));
                if (ready) {
                    if (detected && detected[appId]) {
                        foot.push(btn(T('打开软件'), 'btn-primary', () => { if (mdRef)
                            mdRef.close(); openInstalled(appId); }, 'external'));
                    }
                    if (app.officialUrl)
                        foot.push(btn(T('官网'), 'btn-text', officialAction(app.officialUrl)));
                }
                else if (mode) {
                    const confirmBtn = btn(mode === 'direct' ? T('下载并打开安装向导') : T('通过 winget 安装'), 'btn-primary', async () => {
                        const SP = await resolveSettingsPanel();
                        if (!SP || typeof SP.installCatalogApp !== 'function') {
                            toast(T('安装通道没有就绪，请到设置 → 依赖安装里操作。'), 'warn');
                            return;
                        }
                        await SP.installCatalogApp(appId, stateEl, confirmBtn, () => {
                            runDetect();
                            if (mdRef)
                                mdRef.close();
                        });
                    }, mode === 'direct' ? 'download' : 'store');
                    foot.push(confirmBtn);
                }
                else if (app.officialUrl) {
                    foot.push(btn(T('去官网下载'), 'btn-primary', officialAction(app.officialUrl)));
                }
                if (!modal)
                    return;
                mdRef = modal({ title: appName(app), width: 560, body: bodyEl, foot });
            }
            function renderIntentSection(list) {
                const intentUI = window.IntentUI;
                if (!list.length || !intentUI)
                    return 0;
                const box = div('lib-intent-box');
                intentUI.renderMatches(box, list, {
                    query: search.value.trim(),
                    onApp: (appId) => openAppDetail(appId),
                    onGuide: (guideId) => intentUI.openGuide(guideId),
                });
                body.appendChild(box);
                return list.length;
            }
            function renderQuickIntents() {
                const IC = window.IntentCatalog;
                if (!IC || !window.IntentUI)
                    return;
                const wrap = div('lib-quick-intents');
                wrap.appendChild(div('lib-quick-title', T('不知道装什么？试试这些常见需求：')));
                const row = div('lib-quick-row');
                for (const id of QUICK_INTENTS) {
                    const intent = IC.get(id);
                    if (!intent)
                        continue;
                    const label = isEn() ? intent.titleEn : intent.titleZh;
                    const aliases = intent.aliases || [];
                    const enAlias = aliases.find((a) => /^[a-z0-9 ]+$/i.test(a));
                    const query = isEn() ? (enAlias || intent.titleEn) : (aliases[0] || intent.titleZh);
                    const chip = h('button', { class: 'lib-chip lib-quick-chip', type: 'button' }, label);
                    chip.addEventListener('click', () => { search.value = query; queryText = query.trim().toLowerCase(); paint(); search.focus(); });
                    row.appendChild(chip);
                }
                wrap.appendChild(row);
                body.appendChild(wrap);
            }
            function cardActions(appId, app, mode, ready, stateEl) {
                const actions = div('dep-actions');
                actions.appendChild(stateEl);
                if (mode && !ready && !loading && !failed) {
                    const label = mode === 'direct' ? T('下载安装') : T('一键安装');
                    actions.appendChild(btn(label, 'btn-sm btn-text', () => openAppDetail(appId), mode === 'direct' ? 'download' : 'store'));
                }
                if (ready && detected && detected[appId]) {
                    actions.appendChild(btn(T('打开'), 'btn-sm btn-text', () => openInstalled(appId), 'external'));
                }
                if (app.officialUrl) {
                    actions.appendChild(btn(mode ? T('官网') : T('去官网下载'), 'btn-sm btn-text', officialAction(app.officialUrl)));
                }
                return actions;
            }
            function makeCard(appId, groupIcon) {
                const app = Catalog.get(appId);
                if (!app)
                    return null;
                const ready = readyOf(appId);
                const mode = modeOf(appId, app);
                const card = div('dep-card lib-card');
                const tag = appTag(ready);
                const metaParts = [appSize(app), appLicense(appId), app.discontinued ? T('官方已停止更新') : ''].filter(Boolean);
                card.appendChild(div('dep-head', div('dep-icon', icon(groupIcon || 'box')), div('dep-title', div('dep-name', appName(app)), div('dep-meta', metaParts.join(' · '))), h('span', { class: 'tag ' + tag.cls }, tag.text)));
                const note = appNote(app);
                if (note)
                    card.appendChild(div('dep-note', note));
                const risk = appRisk(appId);
                if (risk)
                    card.appendChild(div('lib-card-risk', risk));
                card.appendChild(cardActions(appId, app, mode, ready, div('dep-status', '')));
                return card;
            }
            function matches(appId) {
                const app = Catalog.get(appId);
                if (!app)
                    return false;
                if (failed && filter !== 'all')
                    return false;
                if (filter === 'ready' && !readyOf(appId))
                    return false;
                if (filter === 'missing' && readyOf(appId))
                    return false;
                if (!queryText)
                    return true;
                const hay = [app.nameZh, app.nameEn, app.noteZh, app.noteEn].join(' ').toLowerCase();
                return hay.indexOf(queryText) >= 0;
            }
            function searchIntents(rawQuery) {
                if (rawQuery.length < 2 || !window.IntentCatalog || !window.IntentCatalog.search)
                    return [];
                try {
                    return window.IntentCatalog.search(rawQuery, 3);
                }
                catch (e) {
                    return [];
                }
            }
            function emptyLibraryTip() {
                if (loading)
                    return T('正在检测已安装的软件…');
                if (failed)
                    return T('检测失败');
                return T('没有符合条件的软件。');
            }
            function buildGroupSection(g) {
                const ids = g.apps.filter(matches);
                if (!ids.length)
                    return { el: null, count: 0 };
                const section = div('card dep-section');
                section.appendChild(div('card-title', icon(g.icon), ' ' + (isEn() ? g.en : g.zh)));
                section.appendChild(div('set-desc dep-section-desc', isEn() ? g.descEn : g.descZh));
                const grid = div('dep-grid');
                for (const id of ids) {
                    const c = makeCard(id, g.icon);
                    if (c)
                        grid.appendChild(c);
                }
                section.appendChild(grid);
                return { el: section, count: ids.length };
            }
            function paint() {
                body.innerHTML = '';
                const rawQuery = search.value.trim();
                const intentMatches = searchIntents(rawQuery);
                if (!rawQuery)
                    renderQuickIntents();
                const intentShown = renderIntentSection(intentMatches);
                let shown = 0;
                for (const g of Groups.GROUPS) {
                    const built = buildGroupSection(g);
                    if (built.el)
                        body.appendChild(built.el);
                    shown += built.count;
                }
                if (!shown && !intentShown)
                    body.appendChild(div('empty-tip', emptyLibraryTip()));
            }
            function updateSummary() {
                const ids = allIds.filter((id) => Catalog.get(id));
                const ready = ids.filter(readyOf).length;
                summary.textContent = failed
                    ? T('检测失败')
                    : loading
                        ? T('正在检测…')
                        : T('已安装 {ready} / {total}', { ready: ready, total: ids.length });
                summary.className = 'tag lib-title-tag ' + (!loading && !failed && ready === ids.length ? 'tag-green' : 'tag-gray');
                refreshBtn.disabled = loading;
            }
            async function runDetect() {
                const my = ++detectSeq;
                loading = true;
                failed = false;
                updateSummary();
                paint();
                let next = {};
                try {
                    const r = await invoke(Channels.CHANNELS.SUPER.DETECT);
                    if (my !== detectSeq)
                        return;
                    next = (r && r.detected) || {};
                }
                catch (e) {
                    if (my !== detectSeq)
                        return;
                    if (page.isConnected !== false)
                        toast(T('检测失败：') + window.api.errText(e), 'warn', 4200);
                    loading = false;
                    failed = true;
                    detected = null;
                    updateSummary();
                    paint();
                    return;
                }
                if (my !== detectSeq)
                    return;
                loading = false;
                detected = next;
                updateSummary();
                paint();
            }
            window.AppLibraryUI = {
                focusApp(appId) {
                    search.value = '';
                    queryText = '';
                    paint();
                    openAppDetail(appId);
                },
                focusSearch(q) {
                    const text = String(q || '').trim();
                    search.value = text;
                    queryText = text.toLowerCase();
                    paint();
                    try {
                        search.focus();
                    }
                    catch (e) { /* ignore */ }
                },
            };
            if (window.App && window.App.onEnter) {
                window.App.onEnter((toolId) => {
                    if (toolId === 'app-library' && !loading)
                        runDetect();
                });
            }
            updateSummary();
            paint();
            const intentUI = window.IntentUI;
            const pending = intentUI && intentUI.consumePending ? intentUI.consumePending() : null;
            runDetect().then(() => {
                if (!pending || page.isConnected === false)
                    return;
                if (pending.appId)
                    openAppDetail(pending.appId);
                else if (pending.query && window.AppLibraryUI && window.AppLibraryUI.focusSearch)
                    window.AppLibraryUI.focusSearch(pending.query);
            });
        },
    });
})();
