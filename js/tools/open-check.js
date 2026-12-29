/* 模块：文件处理 —— 常见格式打开检查
 *
 * 给「超级拖拽」配一张体检表：电脑里有没有能打开 PDF、Word、视频、压缩包
 * 这些常见格式的软件；如果没有，拖进去时超级拖拽会走哪一步（已装备选 /
 * 提示安装 / 系统默认 / 去官网）。
 *
 * 这里只做检查和解释，不自动安装、不自动打开文件。安装仍然发生在用户
 * 真正拖入文件后的超级拖拽卡片里 —— 那张卡有明确的「安装并打开」主按钮，
 * 这里再放一个安装按钮会让同一件事出现两个入口，且容易误触。
 */
(function () {
    const Channels = window.Channels;
    const { register } = window.Registry;
    const { div, btn, toast, copyText, icon } = window.ui;
    const { invoke } = window.api;
    const T = (zh, vars) => (typeof TT === 'function' ? TT('opencheck', zh, vars) : zh);
    const MOD = 'file';
    const GROUP_LABEL = {
        docs: '文档',
        images: '图片',
        media: '音视频',
        archives: '压缩包',
        text: '文本与代码',
        books: '电子书',
    };
    function groupLabel(id) {
        if (id === 'docs')
            return T('文档');
        if (id === 'images')
            return T('图片');
        if (id === 'media')
            return T('音视频');
        if (id === 'archives')
            return T('压缩包');
        if (id === 'text')
            return T('文本与代码');
        if (id === 'books')
            return T('电子书');
        return GROUP_LABEL[id] || id;
    }
    function statusTextOf(row) {
        if (row.customMissing)
            return T('需重新选择');
        if (row.builtinArchive)
            return T('可直接解压');
        if (row.status === 'ok')
            return T('已就绪');
        if (row.status === 'default')
            return T('系统默认');
        if (row.status === 'install')
            return T('建议安装');
        if (row.status === 'manual')
            return T('需手动安装');
        return T('未识别');
    }
    function appName(row) {
        const en = window.i18n && window.i18n.lang === 'en';
        return (en ? row.appNameEn : row.appNameZh) || row.appNameZh || row.appNameEn || row.appId || '';
    }
    function detailOf(row) {
        if (row.customMissing) {
            return T('之前选择的程序已经不在了，拖入后需要在「打开方式」里重新选择');
        }
        if (row.builtinArchive) {
            return T('拖入后会用内置解压直接展开，不需要安装 7-Zip；需要图形界面时再考虑安装压缩软件');
        }
        const app = appName(row);
        if (row.status === 'ok') {
            if (row.alternative && row.alwaysAvailable) {
                return T('会优先用系统自带的 {app} 打开', { app });
            }
            return row.alternative
                ? T('会优先用已安装的 {app} 打开', { app })
                : T('会直接用 {app} 打开', { app });
        }
        if (row.status === 'default') {
            return T('没有检测到专用软件；拖入后会交给系统默认程序');
        }
        if (row.status === 'install') {
            return T('没有检测到；拖入后会提示安装 {app}', { app });
        }
        if (row.status === 'manual') {
            return T('没有检测到；拖入后会打开 {app} 官网', { app });
        }
        return T('没有找到对应的打开方式');
    }
    register({
        id: 'open-check',
        name: '常见格式打开检查',
        nameEn: 'Open Format Check',
        module: MOD,
        icon: 'check',
        i18n: true,
        desc: '检查电脑有没有打开常见格式的软件，并说明超级拖拽会怎么处理',
        descEn: 'Check which common formats this PC can open and what Super Drop will do',
        keywords: ['打开', '格式', '关联', '默认程序', '播放器', 'open', 'format', 'association', 'super drop'],
        render(page) {
            const state = { report: null, seq: 0, checking: false, at: 0 };
            const summaryBox = div('');
            const groupsBox = div('');
            const statusEl = div('field-hint', T('正在检查这台电脑上的常见软件…'));
            const refreshBtn = btn(T('重新检查'), 'btn-secondary btn-sm', () => refresh(), 'refresh');
            const copyBtn = btn(T('复制报告'), 'btn-secondary btn-sm', () => copyReport(), 'clipboard');
            copyBtn.disabled = true;
            const intro = div('card', div('card-title', icon('check'), T('常见格式打开检查')), div('field-hint', T('检查这台电脑有没有能打开常见格式的软件，并告诉你超级拖拽会怎么处理。')), div('field-hint', { style: { marginTop: '6px' } }, T('推荐软件没装时，会先用已装的备选；再没有，能一键安装的提示安装，不能安装的交给系统默认程序或官网。')), div('field-hint', { style: { marginTop: '6px' } }, T('这里只检查推荐软件，不会自动安装或打开任何文件；电脑里其他能打开该格式的程序不会列出。')), div('form-row', { style: { marginTop: '12px', gap: '8px', flexWrap: 'wrap' } }, refreshBtn, copyBtn, statusEl));
            page.appendChild(intro);
            page.appendChild(summaryBox);
            page.appendChild(groupsBox);
            async function readPreferredApps() {
                try {
                    const raw = await invoke(Channels.CHANNELS.STORE.GET, (window.SuperDropPrefs && window.SuperDropPrefs.KEY) || 'settings.superDropApps', {});
                    if (window.SuperDropPrefs)
                        return window.SuperDropPrefs.normalize(raw);
                    return raw && typeof raw === 'object' ? raw : {};
                }
                catch (e) {
                    return {};
                }
            }
            async function findMissingCustom(preferred) {
                const customEntries = Object.keys(preferred).filter((k) => {
                    const v = preferred[k];
                    return v && typeof v === 'object' && v.type === 'custom' && v.path;
                });
                const missingCustom = {};
                await Promise.all(customEntries.map(async (k) => {
                    let exists = false;
                    try {
                        const st = await invoke(Channels.CHANNELS.FS.STAT, preferred[k].path);
                        exists = !!(st && !st.isDir);
                    }
                    catch (e) {
                        exists = false;
                    }
                    if (!exists)
                        missingCustom[k] = true;
                }));
                return missingCustom;
            }
            async function refresh() {
                if (state.checking)
                    return;
                state.checking = true;
                const my = ++state.seq;
                refreshBtn.disabled = true;
                copyBtn.disabled = true;
                statusEl.textContent = T('正在检查这台电脑上的常见软件…');
                try {
                    const r = await invoke(Channels.CHANNELS.SUPER.DETECT);
                    if (my !== state.seq || !page.isConnected)
                        return;
                    const preferred = await readPreferredApps();
                    const missingCustom = await findMissingCustom(preferred);
                    if (my !== state.seq || !page.isConnected)
                        return;
                    const report = window.OpenCheck.report(r && r.detected, {
                        kindOf: window.FileKind.kindOf,
                        appOf: window.AppCatalog.get,
                    }, preferred, { missingCustom });
                    state.report = report;
                    state.at = Date.now();
                    renderReport(report);
                    statusEl.textContent = T('检查完成。');
                    copyBtn.disabled = false;
                }
                catch (e) {
                    if (my !== state.seq || !page.isConnected)
                        return;
                    summaryBox.innerHTML = '';
                    groupsBox.innerHTML = '';
                    statusEl.textContent = T('检查失败：{e}', { e: window.api.errText(e) });
                }
                finally {
                    if (my === state.seq) {
                        state.checking = false;
                        refreshBtn.disabled = false;
                    }
                }
            }
            function stat(value, label, kind) {
                return div('oc-stat oc-stat-' + kind, div('oc-stat-num', String(value)), div('oc-stat-label', label));
            }
            function renderReport(report) {
                summaryBox.innerHTML = '';
                groupsBox.innerHTML = '';
                const s = report.summary;
                /* 「系统默认」是 Windows 能打开的正常状态，不是待处理问题；
                 * 把它算进 issues 会在全都可用时仍报“有 1 种格式需要额外确认”。 */
                const issues = s.install + s.manual + s.unknown;
                const verdict = issues
                    ? T('有 {n} 种格式需要额外确认或安装，下面已经标出来了。', { n: issues })
                    : T('全部就绪：常见格式都能直接打开。');
                const summary = div('card', div('card-title', icon('list'), T('检查结果')), div('oc-summary', stat(s.ready, T('可直接打开'), 'ok'), stat(s.default, T('系统默认'), 'default'), stat(s.install, T('建议安装'), 'install'), 
                /* unknown 也是要用户处理的（例如格式表缺项），合到同一格，
                 * 四格数字之和才能与格式总数对上；否则 verdict 说 1 个问题、
                 * 统计卡却全是 0，用户会以为页面算错了。 */
                stat(s.manual + s.unknown, T('需手动处理'), 'manual')), div('oc-verdict', verdict), div('field-hint', { style: { marginTop: '6px' } }, T('最后检查：{time}', { time: new Date(state.at).toLocaleTimeString() })));
                summaryBox.appendChild(summary);
                for (const groupId of window.OpenCheck.GROUPS) {
                    const rows = report.rows.filter((r) => r.group === groupId);
                    if (!rows.length)
                        continue;
                    const card = div('card oc-group', div('card-title', groupLabel(groupId) + ' · ' + rows.length));
                    const list = div('oc-list');
                    for (const row of rows) {
                        const format = div('oc-format');
                        const iconWrap = div('oc-icon');
                        iconWrap.appendChild(icon(row.icon));
                        const text = div('oc-format-text', div('oc-name', window.i18n && window.i18n.lang === 'en' ? row.labelEn : row.labelZh), div('oc-ext', row.exts.join(' / ').toUpperCase()));
                        format.appendChild(iconWrap);
                        format.appendChild(text);
                        const badge = div('oc-badge oc-' + row.status, statusTextOf(row));
                        const detail = div('oc-detail', detailOf(row));
                        if (row.appNoteZh || row.appNoteEn) {
                            const note = window.i18n && window.i18n.lang === 'en' ? row.appNoteEn : row.appNoteZh;
                            if (note)
                                detail.title = note;
                        }
                        const action = div('oc-action');
                        /* 只有「要装东西」的行才给官网入口。系统默认行给官网会让小白
                         * 误以为必须下载；已就绪行更不需要。 */
                        if (row.officialUrl && (row.status === 'install' || row.status === 'manual')) {
                            action.appendChild(btn(T('官网'), 'btn-text btn-sm', () => {
                                invoke(Channels.CHANNELS.SHELL.OPEN_URL, row.officialUrl)
                                    .catch((e) => { if (page.isConnected !== false)
                                    toast(window.api.errText(e), 'error'); });
                            }, 'external'));
                        }
                        list.appendChild(div('oc-row', format, badge, detail, action));
                    }
                    card.appendChild(list);
                    groupsBox.appendChild(card);
                }
            }
            async function copyReport() {
                const report = state.report;
                if (!report)
                    return;
                const en = !!(window.i18n && window.i18n.lang === 'en');
                const lines = [T('常见格式打开检查')];
                for (const row of report.rows) {
                    const name = (en ? row.labelEn : row.labelZh)
                        + (en ? ' (' : '（') + row.exts.join('/').toUpperCase() + (en ? ')' : '）');
                    lines.push(name + (en ? ': ' : '：') + statusTextOf(row) + ' — ' + detailOf(row));
                }
                try {
                    await copyText(lines.join('\n'));
                }
                catch (e) {
                    if (page.isConnected !== false && window.ui && window.ui.toast) {
                        toast(T('复制失败：{e}', { e: window.api.errText(e) }), 'error');
                    }
                }
            }
            const recheckIfNeeded = () => { if (!state.checking && !state.report)
                refresh(); };
            const lcOpenCheck = window.registerPageLifecycle
                ? window.registerPageLifecycle('open-check', { onEnter: recheckIfNeeded })
                : null;
            if (!lcOpenCheck && window.App.onEnter)
                window.App.onEnter(recheckIfNeeded);
            refresh();
        },
    });
})();
