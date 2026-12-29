/* 模块：文件处理 —— 全局文件搜索 / 文件内容搜索 / 7z 压缩包（独立文件，避免单文件过大） */
(function () {
    const Channels = window.Channels;
    const { register } = window.Registry;
    const { div, btn, guard, toast, copyText, renderTable, fmtBytes, filePicker } = window.ui;
    const { invoke } = window.api;
    const S = window.Status;
    const MOD = 'file';
    const isCurrentRun = (window.RunToken && window.RunToken.isCurrentRun)
        ? window.RunToken.isCurrentRun
        : ((capturedAt, current) => Number(capturedAt) === Number(current) && Number.isFinite(Number(capturedAt)));
    const T = (zh, vars) => (typeof TT === 'function' ? TT('filetools', zh, vars) : zh);
    /* ---------- 全局文件搜索（Everything 式） ---------- */
    register({ i18n: true,
        id: 'global-search', name: '全局文件搜索', nameEn: 'Global Search', module: MOD, icon: 'search',
        desc: 'Everything 式全盘秒搜：NTFS 索引（管理员）/ es.exe / 快速扫描 三引擎', descEn: 'Search files across the whole disk instantly, Everything style',
        keywords: ['everything', '搜索', '文件', '全盘', '查找', '秒搜'],
        render(page) {
            const envLine = div('field-hint', T('检测环境中…'));
            const volRow = div('form-row', { style: { flexWrap: 'wrap' } });
            const hint = div('field-hint', T('「建索引」按 Everything 原理读取 NTFS USN 日志（需以管理员身份运行核核工具箱），建好后全盘即输即搜；若安装了 Everything 且有 es.exe 会自动优先使用；无管理员权限可用「快速扫描」逐层遍历（较慢，结果实时流出）。'));
            const inBox = h('input', { class: 'input', placeholder: T('输入文件名关键词，即输即搜…'), style: { flex: '1' } });
            const rootSel = h('select', { class: 'select input-sm', style: { width: '110px' } });
            const limitSel = h('select', { class: 'select input-sm' }, h('option', { value: '100' }, T('100 条')), h('option', { value: '300', selected: true }, T('300 条')), h('option', { value: '1000' }, T('1000 条')));
            const engTag = h('span', { class: 'tag tag-gray' }, T('就绪'));
            const statsLine = h('span', { class: 'field-hint' }, '');
            const listBox = div('card-slot');
            const quickBtn = btn(T('快速扫描（无需管理员）'), 'btn-secondary btn-sm', startQuick, 'folder');
            let env = null, builtInfo = {}, searchTimer = setTimeout(() => { }, 0), quickJob = null, quickUnsub = null, seq = 0;
            clearTimeout(searchTimer);
            let quickRunSeq = 0;
            async function refreshEnv() {
                env = await invoke(Channels.CHANNELS.SEARCH.ENV).catch(() => null);
                builtInfo = (await invoke(Channels.CHANNELS.SEARCH.INDEX_STATUS).catch(() => ({}))) || {};
                if (envLine.isConnected === false)
                    return;
                envLine.innerHTML = '';
                if (!env) {
                    envLine.appendChild(div('field-err', T('环境检测失败')));
                    return;
                }
                envLine.appendChild(h('span', { class: 'tag ' + (env.admin ? 'tag-green' : 'tag-orange') }, env.admin ? T('管理员权限 ✓') : T('无管理员权限')));
                envLine.appendChild(h('span', { class: 'tag ' + (env.es ? 'tag-green' : 'tag-gray') }, env.es ? T('es.exe ✓（优先使用）') : T('es.exe 未检测到')));
                const idxCount = Object.keys(builtInfo).length;
                envLine.appendChild(h('span', { class: 'tag ' + (idxCount ? 'tag-blue' : 'tag-gray') }, idxCount ? T('已建索引 {v0} 个分区', { v0: idxCount }) : T('未建索引')));
                const prevRoot = rootSel.value;
                rootSel.innerHTML = '';
                (env.volumes || []).forEach((v, i) => rootSel.appendChild(h('option', {
                    value: v.drive + '\\',
                    selected: prevRoot ? (v.drive + '\\') === prevRoot : i === 0,
                }, v.drive)));
                renderVols();
            }
            function renderVols() {
                volRow.innerHTML = '';
                if (!env)
                    return;
                for (const v of (env.volumes || [])) {
                    const info = builtInfo[v.drive];
                    const gb = v.size ? (v.size / 1073741824).toFixed(0) + 'GB' : '';
                    const label = (info ? T('重建 ') : T('建索引 ')) + v.drive + (gb ? `（${gb}）` : '') + (info ? T(' · {v0} 项', { v0: info.count.toLocaleString() }) : '');
                    /* 建索引后按钮会由主按钮变次按钮；加 btn-seg 锁高，避免 30→28px 行高跳动。 */
                    volRow.appendChild(btn(label, 'btn-sm btn-seg ' + (info ? 'btn-secondary' : 'btn-primary'), () => buildIndex(v.drive)));
                }
                if (Object.keys(builtInfo).length)
                    volRow.appendChild(btn(T('清空索引'), 'btn-sm btn-text', async () => {
                        try {
                            await invoke(Channels.CHANNELS.SEARCH.FREE);
                            if (envLine.isConnected === false)
                                return;
                            builtInfo = {};
                            await refreshEnv();
                            toast(T('已释放索引内存'), 'success');
                        }
                        catch (e) {
                            if (envLine.isConnected === false)
                                return;
                            toast(window.api.errText(e), 'error');
                        }
                    }));
            }
            let building = false; // 防止并发双建索引互相干扰
            async function buildIndex(drive) {
                if (building)
                    return toast(T('正在构建索引，请稍候'), 'warn');
                building = true;
                const alive = () => engTag.isConnected !== false;
                engTag.textContent = T('构建索引中…');
                engTag.className = 'tag tag-orange';
                statsLine.textContent = T('正在读取 NTFS 索引…');
                try {
                    const r = await invoke(Channels.CHANNELS.SEARCH.BUILD, drive);
                    if (!alive())
                        return;
                    toast(T('索引完成：{v0} 项', { v0: r.count.toLocaleString() }), 'success');
                }
                catch (e) {
                    if (!alive())
                        return;
                    statsLine.textContent = '✗ ' + window.api.errText(e);
                    toast(window.api.errText(e), 'error');
                }
                finally {
                    building = false;
                }
                if (!alive())
                    return;
                engTag.textContent = T('就绪');
                engTag.className = 'tag tag-gray';
                await refreshEnv();
                if (!alive())
                    return;
                doSearch();
            }
            function schedule() { clearTimeout(searchTimer); searchTimer = setTimeout(doSearch, 200); }
            function stopQuick() {
                clearTimeout(searchTimer);
                if (quickJob) {
                    invoke(Channels.CHANNELS.JOB.KILL, quickJob).catch(() => { });
                    quickJob = null;
                }
                if (quickUnsub) {
                    try {
                        quickUnsub();
                    }
                    catch (e) { }
                    quickUnsub = null;
                }
                try {
                    quickStopBtn.disabled = true;
                }
                catch (e) { }
            }
            const quickStopBtn = btn(T('停止'), 'btn-sm btn-danger-plain', () => {
                quickRunSeq++; // 在飞的这趟作废：它返回的 job 会被自己杀掉
                stopQuick();
                engTag.textContent = T('就绪');
                engTag.className = 'tag tag-gray';
                statsLine.textContent = T('已停止快速扫描（已找到的结果保留）');
            }, 'square');
            quickStopBtn.disabled = true;
            async function doSearch() {
                const mySeq = ++seq;
                quickRunSeq++;
                stopQuick();
                resTbody = null;
                listBox.innerHTML = '';
                statsLine.textContent = '';
                const q = inBox.value.trim();
                if (!q) {
                    engTag.textContent = T('就绪');
                    engTag.className = 'tag tag-gray';
                    return;
                }
                const engine = env && env.es ? 'es' : (Object.keys(builtInfo).length ? 'mft' : null);
                if (!engine) {
                    engTag.textContent = T('无可用引擎');
                    engTag.className = 'tag tag-orange';
                    listBox.appendChild(div('empty-tip', T('还没有可用的索引引擎，任选一种：点「建索引」（需管理员权限，最快）、安装 Everything 后用 es.exe，或直接用「快速扫描」（较慢但无需权限）')));
                    return;
                }
                engTag.textContent = engine === 'es' ? T('引擎：Everything(es.exe)') : T('引擎：NTFS 索引');
                engTag.className = 'tag tag-blue';
                try {
                    const r = engine === 'es' ? await invoke(Channels.CHANNELS.SEARCH.ES, { q, limit: +limitSel.value })
                        : await invoke(Channels.CHANNELS.SEARCH.QUERY, { q, limit: +limitSel.value, stat: true });
                    if (mySeq !== seq)
                        return;
                    renderRows(r.rows, false);
                    statsLine.textContent = T('{v0} 条 · {v1}ms', { v0: r.rows.length, v1: r.ms });
                }
                catch (e) {
                    if (mySeq !== seq)
                        return;
                    engTag.textContent = T('出错');
                    engTag.className = 'tag tag-red';
                    listBox.appendChild(div('field-err', '✗ ' + window.api.errText(e)));
                }
            }
            // 持久单表：流式批次只追加行，不重复表头
            let resTbody = null;
            const COLS = [
                { title: T('文件名'), render: (td, r) => td.appendChild(h('span', { class: 'mono', style: { wordBreak: 'break-all' } }, r.name + (r.dir ? ' /' : ''))) },
                { title: T('大小'), w: '90px', render: (td, r) => td.append(r.dir ? T('目录') : (r.size != null ? fmtBytes(r.size) : '-')) },
                { title: T('完整路径'), render: (td, r) => td.appendChild(h('span', { class: 'field-hint', style: { wordBreak: 'break-all', fontSize: '11px' } }, r.path)) },
                { title: T('操作'), w: '180px', render: (td, r) => {
                        td.appendChild(btn(T('打开'), 'btn-sm btn-text', () => invoke(Channels.CHANNELS.FS.OPEN_PATH, r.path).catch(e2 => toast(window.api.errText(e2), 'error'))));
                        td.appendChild(btn(T('位置'), 'btn-sm btn-text', () => invoke(Channels.CHANNELS.FS.SHOW_ITEM, r.path)
                            .catch((e) => toast(T('无法打开所在位置：') + window.api.errText(e), 'error'))));
                        td.appendChild(btn(T('复制路径'), 'btn-sm btn-text', () => copyText(r.path)));
                    } }
            ];
            function renderRows(rows, append) {
                if (!append) {
                    resTbody = null;
                }
                if (!rows.length && !append) {
                    listBox.appendChild(div('empty-tip', T('没有匹配的文件')));
                    return;
                }
                if (resTbody && typeof resTbody.isConnected === 'boolean' && !resTbody.isConnected)
                    resTbody = null;
                if (!resTbody) {
                    const table = h('table', { class: 'table' });
                    const thead = h('thead', {}, h('tr', {}, ...COLS.map(c => h('th', { scope: 'col', style: c.w ? { width: c.w } : null }, c.title))));
                    resTbody = h('tbody');
                    table.appendChild(thead);
                    table.appendChild(resTbody);
                    const wrap = div('table-scroll');
                    wrap.appendChild(table);
                    listBox.appendChild(wrap);
                }
                for (const r of rows) {
                    const tr = h('tr');
                    for (const c of COLS) {
                        const td = h('td');
                        c.render(td, r);
                        tr.appendChild(td);
                    }
                    resTbody.appendChild(tr);
                }
            }
            function startQuick() {
                const q = inBox.value.trim();
                if (!q)
                    return toast(T('请先输入关键词'), 'warn');
                const root = rootSel.value || (env && env.volumes && env.volumes[0] ? env.volumes[0].drive + '\\' : '');
                if (!root)
                    return toast(T('未找到可扫描的分区'), 'warn');
                clearTimeout(searchTimer);
                seq++;
                stopQuick();
                const runToken = ++quickRunSeq;
                quickStopBtn.disabled = false;
                /* 清空结果区同时丢弃旧 tbody，否则第二次流式行会追加到已脱离 DOM 的旧表。 */
                resTbody = null;
                listBox.innerHTML = '';
                statsLine.textContent = T('正在扫描…');
                engTag.textContent = T('快速扫描中');
                engTag.className = 'tag tag-orange';
                let rowCount = 0;
                quickUnsub = window.JobPrefix.subscribe('qs', (d) => {
                    try {
                        const j = JSON.parse(d.data || '');
                        if (j.rows && j.rows.length) {
                            rowCount += j.rows.length;
                            renderRows(j.rows, true);
                            statsLine.textContent = T('已找到 {v0} 条（扫描中…）', { v0: rowCount });
                        }
                        else if (j.scanned != null && !j.done)
                            statsLine.textContent = T('已扫描 {v0} 项…', { v0: Number(j.scanned || 0).toLocaleString() });
                        if (j.done) {
                            quickStopBtn.disabled = true;
                            engTag.textContent = T('就绪');
                            engTag.className = 'tag tag-gray';
                            statsLine.textContent = j.error ? ('✗ ' + j.error) : T('完成：找到 {v0} 条 · 扫描 {v1} 项 · {v2}ms{v3}', { v0: j.matched, v1: (j.scanned || 0).toLocaleString(), v2: j.ms, v3: j.canceled ? T('（已停止）') : '' });
                            quickJob = null;
                        }
                    }
                    catch (e) { }
                }, { filter: (d) => d.qsToken === String(runToken) });
                invoke(Channels.CHANNELS.SEARCH.QUICK, { root, q, limit: +limitSel.value, clientToken: String(runToken) }).then((r) => {
                    if (runToken !== quickRunSeq) {
                        if (r && r.id)
                            invoke(Channels.CHANNELS.JOB.KILL, r.id).catch(() => { });
                        return;
                    }
                    quickJob = r.id || null;
                }).catch((e) => {
                    if (runToken !== quickRunSeq)
                        return; // 过期的那趟不弹错
                    toast(window.api.errText(e), 'error');
                    engTag.textContent = T('就绪');
                    engTag.className = 'tag tag-gray';
                    try {
                        if (quickUnsub) {
                            quickUnsub();
                            quickUnsub = null;
                        }
                    }
                    catch (e2) { }
                    quickJob = null;
                    quickStopBtn.disabled = true;
                    statsLine.textContent = '✗ ' + window.api.errText(e);
                });
            }
            inBox.addEventListener('input', schedule);
            /* 【页面生命周期】全局快扫的清理与回页复位交给统一接入。 */
            const lcQuick = window.registerPageLifecycle
                ? window.registerPageLifecycle('global-search', {
                    onLeave() {
                        quickRunSeq++;
                        seq++;
                        stopQuick();
                        engTag.textContent = T('就绪');
                        engTag.className = 'tag tag-gray';
                        statsLine.textContent = '';
                    },
                    onEnter() { quickRunSeq++; seq++; },
                })
                : null;
            if (!lcQuick)
                window.App.onCleanup(() => {
                    quickRunSeq++;
                    seq++;
                    stopQuick();
                    engTag.textContent = T('就绪');
                    engTag.className = 'tag tag-gray';
                    statsLine.textContent = '';
                });
            if (!lcQuick && window.App.onEnter)
                window.App.onEnter(() => { quickRunSeq++; seq++; });
            refreshEnv();
            page.appendChild(div('card', div('card-title', T('搜索引擎')), envLine, volRow, hint));
            page.appendChild(div('card', div('card-title', T('搜索')), div('form-row', inBox, limitSel), div('form-row', engTag, ' ', statsLine), div('form-row', quickBtn, ' ', quickStopBtn, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('扫描范围')), rootSel), listBox));
            setTimeout(() => { try {
                inBox.focus();
            }
            catch (e) { } }, 100);
        }
    });
    /* ---------- 文件内容搜索 ---------- */
    register({ i18n: true,
        id: 'content-search', name: '文件内容搜索', nameEn: 'Content Search', module: MOD, icon: 'search',
        desc: '在目录里按文本/正则搜文件内容，逐行匹配实时流出（自动跳过二进制）', descEn: 'Search file contents recursively with pattern matching',
        keywords: ['内容', '搜索', 'grep', '正则', '文本'],
        render(page) {
            let root = '';
            const rootLabel = h('span', { class: 'field-hint' }, T('未选择'));
            const pickBtn = btn(T('选择目录…'), 'btn-secondary', async () => {
                try {
                    const d = await invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: ['openDirectory'] });
                    if (d && d[0]) {
                        root = d[0];
                        rootLabel.textContent = root;
                    }
                }
                catch (e) {
                    if (rootLabel.isConnected)
                        toast(T('打开目录选择框失败：') + String(e?.message || e), 'error');
                }
            });
            const inBox = h('input', { class: 'input', placeholder: T('要搜索的内容…'), style: { flex: '1' } });
            const regexChk = h('input', { type: 'checkbox', class: 'checkbox' });
            const ciChk = h('input', { type: 'checkbox', class: 'checkbox' });
            ciChk.checked = true;
            const extIn = h('input', { class: 'input input-sm', placeholder: T('扩展名过滤，如 js,txt,md（留空全部）'), style: { width: '230px' } });
            const status = h('span', { class: 'field-hint' }, '');
            let startBtn = h('span');
            const setStartDisabled = (v) => { startBtn['disabled'] = v; };
            /* 【停止必须"立刻生效"，不能等 jobId】见 doStop 的说明。 */
            function doStop() {
                searchRunSeq++;
                if (jobId) {
                    invoke(Channels.CHANNELS.JOB.KILL, jobId).catch(() => { });
                    jobId = null;
                }
                if (unsub) {
                    try {
                        unsub();
                    }
                    catch (e) { }
                    unsub = null;
                }
                try {
                    setStartDisabled(false);
                    stopBtn.disabled = true;
                    S.set(status, 'cancelled', T('已停止'));
                }
                catch (e) { }
            }
            const stopBtn = btn(T('停止'), 'btn-danger-plain', doStop, 'square');
            stopBtn.disabled = true;
            const listBox = div('card-slot');
            let jobId = null, unsub = null;
            let searchRunSeq = 0;
            /* 【页面生命周期】内容搜索的离页清理交给统一接入。 */
            const lcSearch = window.registerPageLifecycle
                ? window.registerPageLifecycle('content-search', {
                    onLeave() {
                        searchRunSeq++;
                        if (unsub) {
                            try {
                                unsub();
                            }
                            catch (e) { }
                            unsub = null;
                        }
                        if (jobId) {
                            invoke(Channels.CHANNELS.JOB.KILL, jobId).catch(() => { });
                            jobId = null;
                        }
                        try {
                            setStartDisabled(false);
                            stopBtn.disabled = true;
                            S.set(status, 'left', T('已离开页面，搜索已停止'));
                        }
                        catch (e) { }
                    },
                })
                : null;
            if (!lcSearch)
                window.App.onCleanup(() => {
                    searchRunSeq++;
                    if (unsub) {
                        try {
                            unsub();
                        }
                        catch (e) { }
                        unsub = null;
                    }
                    if (jobId) {
                        invoke(Channels.CHANNELS.JOB.KILL, jobId).catch(() => { });
                        jobId = null;
                    }
                    try {
                        setStartDisabled(false);
                        stopBtn.disabled = true;
                        S.set(status, 'left', T('已离开页面，搜索已停止'));
                    }
                    catch (e) { }
                });
            if (window.App.onEnter)
                window.App.onEnter(() => {
                    searchRunSeq++;
                    try {
                        if (S.get(status) === 'left')
                            S.clear(status);
                    }
                    catch (e) { }
                });
            // 持久单表流式追加
            let resTbody = null;
            const COLS = [
                { title: T('文件'), render: (td, r) => td.appendChild(h('span', { class: 'mono', style: { wordBreak: 'break-all', fontSize: '11px' } }, r.path)) },
                { title: T('行'), w: '56px', render: (td, r) => td.append(String(r.line)) },
                { title: T('内容'), render: (td, r) => td.appendChild(h('span', { class: 'field-hint', style: { wordBreak: 'break-all', fontSize: '11px' } }, r.text)) }
            ];
            function appendRows(rows) {
                if (!resTbody) {
                    const table = h('table', { class: 'table' });
                    const thead = h('thead');
                    const trh = h('tr');
                    for (const c of COLS)
                        trh.appendChild(h('th', { scope: 'col', style: c.w ? { width: c.w } : null }, c.title));
                    thead.appendChild(trh);
                    table.appendChild(thead);
                    resTbody = h('tbody');
                    table.appendChild(resTbody);
                    const wrap = div('table-scroll');
                    wrap.appendChild(table);
                    listBox.appendChild(wrap);
                }
                for (const r of rows) {
                    const tr = h('tr');
                    for (const c of COLS) {
                        const td = h('td');
                        c.render(td, r);
                        tr.appendChild(td);
                    }
                    resTbody.appendChild(tr);
                }
            }
            async function startImpl() {
                if (!root)
                    return toast(T('请先选择目录'), 'warn');
                const q = inBox.value.trim();
                if (!q)
                    return toast(T('请输入搜索内容'), 'warn');
                if (regexChk.checked) {
                    try {
                        new RegExp(q);
                    }
                    catch (e) {
                        return toast(T('正则无效：') + window.api.errText(e), 'error');
                    }
                }
                const runToken = ++searchRunSeq;
                resTbody = null;
                listBox.innerHTML = '';
                S.set(status, 'running', T('搜索中…'));
                setStartDisabled(true);
                stopBtn.disabled = false;
                try {
                    if (unsub) {
                        unsub();
                        unsub = null;
                    }
                }
                catch (e) { }
                let n = 0;
                unsub = window.JobPrefix.subscribe('cs', (d) => {
                    try {
                        const j = JSON.parse(d.data || '');
                        if (j.rows) {
                            n += j.rows.length;
                            appendRows(j.rows);
                        }
                        if (j.scanned != null && !j.done)
                            S.set(status, 'running', T('已遍历 {v0} 个，已搜索 {v1} 个 · 命中 {v2} 行…', { v0: (j.walked || 0).toLocaleString(), v1: Number(j.scanned || 0).toLocaleString(), v2: n }));
                        if (j.done) {
                            setStartDisabled(false);
                            stopBtn.disabled = true;
                            jobId = null;
                            S.set(status, j.error ? 'error' : 'done', j.error ? ('✗ ' + j.error) : T('完成：命中 {v0} 行 · 搜索 {v1} 个文件（遍历 {v2} 个）· {v3}ms', { v0: j.matched, v1: Number(j.scanned || 0).toLocaleString(), v2: (j.walked || 0).toLocaleString(), v3: j.ms }));
                        }
                    }
                    catch (e) { }
                }, { filter: (d) => d.csToken === String(runToken) });
                let r = null;
                try {
                    r = await invoke(Channels.CHANNELS.CONTENT.SEARCH, { root, q, useRegex: regexChk.checked, ci: ciChk.checked, exts: extIn.value.trim(), limit: 1000, clientToken: String(runToken) });
                }
                catch (e) {
                    if (!isCurrentRun(runToken, searchRunSeq))
                        return;
                    try {
                        if (unsub) {
                            unsub();
                            unsub = null;
                        }
                    }
                    catch (e2) { }
                    setStartDisabled(false);
                    stopBtn.disabled = true;
                    jobId = null;
                    S.set(status, 'error', '✗ ' + window.api.errText(e));
                    toast(window.api.errText(e), 'error');
                    return;
                }
                if (runToken !== searchRunSeq) {
                    if (r && r.id)
                        invoke(Channels.CHANNELS.JOB.KILL, r.id).catch(() => { });
                    return;
                }
                jobId = r.id || null;
            }
            const start = guard(startImpl);
            /* 现在 start 已初始化，把占位节点换成真按钮（见上面的 TDZ 说明） */
            const realStartBtn = btn(T('搜索'), 'btn-primary', start, 'search');
            if (startBtn.parentNode)
                startBtn.parentNode.replaceChild(realStartBtn, startBtn);
            startBtn = realStartBtn;
            inBox.addEventListener('keydown', (e) => { if (isEnterCommit(e))
                start(); });
            page.appendChild(div('card', div('card-title', T('搜索范围')), div('form-row', pickBtn, rootLabel), div('form-row', inBox, h('label', { class: 'field-hint' }, regexChk, T(' 正则')), h('label', { class: 'field-hint' }, ciChk, T(' 忽略大小写')), startBtn, ' ', stopBtn), div('form-row', extIn, status), listBox));
        }
    });
    /* ---------- 7z 压缩包 ---------- */
    register({ i18n: true,
        id: 'archive-7z', name: '7z 压缩包', nameEn: '7-Zip Archive', module: MOD, icon: 'box',
        desc: '7z 格式压缩/解压，支持密码加密、分卷；检测到系统 7-Zip 时支持更多格式', descEn: 'Create and extract 7z / zip / tar archives, with password support',
        keywords: ['7z', '压缩', '解压', '密码', '分卷', 'rar'],
        render(page) {
            const engineLine = div('field-hint', T('检测引擎…'));
            /* Lint 说明：engines 是「先声明、按条件赋值」的写法，静态分析看不到所有分支的读取路径。 */
            let engines = null;
            void engines;
            const isArchivePath = (p) => {
                try {
                    if (window.FileKind && typeof window.FileKind.kindOf === 'function') {
                        return window.FileKind.kindOf(p)?.id === 'archive';
                    }
                }
                catch (e) { /* 退回扩展名判断 */ }
                return /\.(7z|zip|tar|gz|tgz|bz2|xz|cab|lzh|rar)$/i.test(String(p || ''));
            };
            invoke(Channels.CHANNELS.SEVEN.STATUS).then((s) => {
                engines = s;
                engineLine.innerHTML = '';
                engineLine.appendChild(h('span', { class: 'tag ' + (s.za ? 'tag-green' : 'tag-red') }, s.za ? T('内置 7za ✓（7z/zip）') : T('内置 7za 缺失')));
                engineLine.appendChild(h('span', { class: 'tag ' + (s.full ? 'tag-green' : 'tag-gray') }, s.full ? T('系统 7-Zip ✓（含 rar 等全格式）') : T('系统 7-Zip 未检测（装后可解 rar）')));
            }).catch(() => { engineLine.textContent = T('引擎检测失败'); });
            /* 压缩 */
            const sevenPicker = filePicker({
                text: T('拖入或选择要压缩的文件/文件夹（可多选）'),
                emptyText: T('还没有添加文件或文件夹'),
                autoPending: false,
                pickProps: ['openFile', 'openDirectory', 'multiSelections']
            });
            const zipName = h('input', { class: 'input input-sm', placeholder: T('输出 .7z 路径（留空自动命名）'), style: { flex: '1' } });
            const pwdIn = h('input', { class: 'input input-sm', placeholder: T('密码（留空不加密）'), style: { width: '140px' } });
            const volIn = h('input', { type: 'number', class: 'input input-sm', placeholder: T('分卷MB'), style: { width: '90px' }, title: T('分卷大小（MB，留空不分卷）') });
            const cBtn = btn(T('压缩'), 'btn-primary', window.ui.guard(async () => {
                const cPaths = sevenPicker.paths;
                if (!cPaths.length)
                    return toast(T('请先选择文件'), 'warn');
                try {
                    let out = zipName.value.trim();
                    if (!out) {
                        const first = cPaths[0];
                        const iSlash = Math.max(first.lastIndexOf('/'), first.lastIndexOf('\\'));
                        const dir = iSlash > 0 ? first.slice(0, iSlash) : '.';
                        out = await invoke(Channels.CHANNELS.FS.UNIQUE_PATH, dir + '/archive.7z');
                    }
                    else
                        out = await invoke(Channels.CHANNELS.FS.UNIQUE_PATH, out.endsWith('.7z') ? out : out + '.7z');
                    const r = await invoke(Channels.CHANNELS.SEVEN.COMPRESS, { files: cPaths, out, password: pwdIn.value || '', volumeMB: volIn.value ? +volIn.value : 0 });
                    if (page.isConnected !== false)
                        toast(T('压缩完成：') + fmtBytes(r.size), 'success');
                }
                catch (e) {
                    if (page.isConnected !== false)
                        toast(window.api.errText(e), 'error');
                }
            }), 'box');
            /* 解压 */
            const exPath = { p: null };
            const exPicker = filePicker({
                text: T('拖入或选择压缩包（.7z / .zip）'),
                single: true,
                emptyText: T('还没有选择压缩包'),
                filter: isArchivePath,
                filters: [{ name: T('压缩包'), extensions: ['7z', 'zip', 'tar', 'gz', 'rar'] }],
                autoPending: false,
                onChange: (items) => { exPath.p = items.length ? items[0].path : null; }
            });
            const exPwd = h('input', { class: 'input input-sm', placeholder: T('密码（如有）'), style: { width: '140px' } });
            const exBtn = btn(T('解压'), 'btn-primary', window.ui.guard(async () => {
                if (!exPath.p)
                    return toast(T('请先选择压缩包'), 'warn');
                try {
                    const outDir = exPath.p.replace(/\.\w+$/, '') + '_extracted';
                    const r = await invoke(Channels.CHANNELS.SEVEN.EXTRACT, { archive: exPath.p, outDir, password: exPwd.value || '' });
                    if (page.isConnected !== false)
                        toast(T('已解压到：') + r.outDir, 'success');
                }
                catch (e) {
                    if (page.isConnected !== false)
                        toast(window.api.errText(e), 'error');
                }
            }), 'folder');
            page.appendChild(div('card', div('card-title', T('引擎')), engineLine, div('field-hint', T('内置 7za 支持 7z/zip/tar/gz 等并支持密码与分卷；RAR 等更多格式需系统安装 7-Zip 完整版。'))));
            page.appendChild(div('card', div('card-title', T('解压')), exPicker.el, div('form-row', exPwd, exBtn, h('span', { class: 'field-hint' }, T('解压到压缩包旁的同名目录')))));
            page.appendChild(div('card', div('card-title', T('压缩为 7z')), sevenPicker.el, div('form-row', zipName), div('form-row', pwdIn, h('span', { class: 'field-hint' }, ' '), volIn, cBtn)));
            /* 预览：不解压直接列出内容 */
            const pvPath = { p: null };
            let pvSeq = 0;
            const pvPicker = filePicker({
                text: T('拖入压缩包预览内容（不解压）'),
                single: true,
                emptyText: T('还没有选择压缩包'),
                filter: isArchivePath,
                filters: [{ name: T('压缩包'), extensions: ['7z', 'zip', 'tar', 'gz', 'rar'] }],
                autoPending: false,
                onChange: (items) => {
                    pvPath.p = items.length ? items[0].path : null;
                    pvSeq++;
                    if (pvPath.p)
                        listArchive(pvSeq);
                    else
                        pvBox.innerHTML = '';
                }
            });
            const pvPwd = h('input', { class: 'input input-sm', placeholder: T('密码（如有）'), style: { width: '130px' } });
            const pvBox = div('');
            async function listArchive(seqToken) {
                if (!pvPath.p)
                    return;
                const mySeq = typeof seqToken === 'number' ? seqToken : ++pvSeq;
                const archive = pvPath.p;
                pvBox.innerHTML = '';
                pvBox.appendChild(window.ui.loadingBlock(T('读取压缩包…')));
                try {
                    const r = await invoke(Channels.CHANNELS.SEVEN.LIST, { archive, password: pvPwd.value || '' });
                    /* 旧包的 LIST 晚到、或用户已经换包：丢弃，不能覆盖新内容。 */
                    if (mySeq !== pvSeq || pvPath.p !== archive)
                        return;
                    pvBox.innerHTML = '';
                    const rows = r.entries.slice(0, 300);
                    pvBox.appendChild(div('field-hint', T('共 {v0} 项{v1}', { v0: r.total, v1: r.total > 300 ? T('，显示前 300') : '' })));
                    pvBox.appendChild(renderTable({
                        columns: [
                            { key: 'attr', title: T('类型'), width: '56px', render: (x) => h('span', { class: 'tag ' + (String(x.attr).includes('D') ? 'tag-blue' : 'tag-gray') }, String(x.attr).includes('D') ? T('目录') : T('文件')) },
                            { key: 'size', title: T('大小'), width: '110px', render: (x) => String(x.attr).includes('D') ? '—' : fmtBytes(x.size || 0) },
                            { key: 'path', title: T('路径'), render: (x) => h('span', { class: 'mono', style: { wordBreak: 'break-all', fontSize: '11px' } }, x.path) }
                        ],
                        rows
                    }));
                }
                catch (e) {
                    if (mySeq !== pvSeq || pvPath.p !== archive)
                        return;
                    pvBox.innerHTML = '';
                    pvBox.appendChild(div('field-err', '✗ ' + window.api.errText(e)));
                }
            }
            page.appendChild(div('card', div('card-title', T('预览（不解压）')), pvPicker.el, div('form-row', pvPwd, btn(T('列出内容'), 'btn-sm btn-secondary', () => { void listArchive(); }, 'clipboard')), pvBox));
            const at = window.ArchiveTools;
            if (at && typeof at.routePending === 'function') {
                const route = () => at.routePending('archive-7z', exPicker, sevenPicker, isArchivePath);
                if (at.bindPendingRoute)
                    at.bindPendingRoute(exPicker, route);
                route();
            }
        }
    });
})();
