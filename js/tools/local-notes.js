/* 模块：文本与编码 —— 本地笔记（独立文件，避免单文件过大） */
(function () {
    const Channels = window.Channels;
    const { register } = window.Registry;
    const { escapeHtml, div, btn, toast, makeButtonLike } = window.ui;
    const { invoke } = window.api;
    const S = window.Status;
    const MOD = 'text';
    const T = (zh, vars) => (typeof TT === 'function' ? TT('texttools', zh, vars) : zh);
    /* ---------- 本地笔记 ---------- */
    register({ i18n: true,
        id: 'local-notes', name: '本地笔记', nameEn: 'Markdown Notebook', module: MOD, icon: 'note',
        desc: 'Markdown 笔记本：多笔记管理、实时预览、全文搜索（数据为本地 .md 文件）', descEn: 'A Markdown notebook with multiple notes, live preview and full-text search (stored as local .md files)',
        keywords: ['笔记', 'note', 'markdown', 'md', '备忘'],
        render(page) {
            let notesDir = '', curName = null;
            const sideList = div('', { style: { minWidth: '180px' } });
            const titleIn = h('input', { class: 'input input-sm', placeholder: T('笔记标题…'), style: { width: '100%', fontWeight: 600 } });
            const tagsIn = h('input', { class: 'input input-sm', placeholder: T('标签（逗号分隔，如：工作,灵感）'), style: { width: '100%' } });
            const ta = h('textarea', { class: 'pane-ta', placeholder: T('在这里书写笔记，右侧实时预览…'), style: { minHeight: '300px', flex: '1 1 280px', minWidth: 0 } });
            const preview = div('md-view', { style: { flex: '1 1 280px', minWidth: 0, minHeight: '300px', overflow: 'auto', padding: '6px 10px', background: 'var(--bg-2)', borderRadius: '8px' } });
            const searchIn = h('input', { class: 'input input-sm', placeholder: T('搜索全部笔记…'), style: { width: '100%' } });
            const tagFilter = div('form-row', { style: { flexWrap: 'wrap', gap: '4px' } });
            /* 【窄窗口下编辑区和预览区要能换行】两个 flex:1 子项默认不换行，
             * 会把各占一半，窗口再窄就压到 150px 以下，文字和预览都挤成一条。 */
            const panes = div('notes-panes');
            let curTag = '';
            const TAG_MARK = /^<!--hehe:tags:(.*)-->$/m;
            function snapshot() { return titleIn.value + '\u0000' + tagsIn.value + '\u0000' + ta.value; }
            let savedSnapshot = snapshot();
            let listSeq = 0, navSeq = 0;
            let saveChain = Promise.resolve();
            function isDirty() { return snapshot() !== savedSnapshot; }
            /** 切换/新建前确认：未保存的编辑会被下一次载入覆盖。 */
            async function confirmDiscard() {
                if (!isDirty())
                    return true;
                return await window.ui.confirmBox({
                    title: T('有未保存的修改'),
                    message: T('当前笔记的内容、标题或标签还没保存。继续切换会丢弃这些修改。'),
                    danger: true, okText: T('丢弃修改'), cancelText: T('返回编辑')
                });
            }
            let mdSeq = 0;
            function renderMd() {
                const my = ++mdSeq;
                const p = window.LazyLib ? window.LazyLib.ensure('markdown') : Promise.resolve();
                p.then(() => {
                    if (my !== mdSeq || page.isConnected === false)
                        return;
                    if (!window.marked)
                        return;
                    if (!window.DOMPurify) {
                        preview.textContent = ta.value || '';
                    }
                    else {
                        preview.innerHTML = window.DOMPurify.sanitize(window.marked.parse(ta.value || ''));
                    }
                }).catch(() => {
                    if (my !== mdSeq || page.isConnected === false)
                        return;
                    preview.textContent = ta.value || '';
                });
            }
            ta.addEventListener('input', window.ui.debounce(renderMd, 150));
            /* 【笔记内容缓存】refreshList 会在「搜索框每停 250ms」「点标签」「保存后」
             * 各跑一次，每次都把整个笔记目录逐篇 fs:read-text 一遍：笔记一多
             * （几十篇 × 每篇几 KB），一次刷新就是几十次 IPC 往返，输入明显发卡。
             * FS.LIST 已经带回 size + mtime，所以按「路径 → {size,mtime,content,tags}」
             * 缓存：只有文件真的变了（size 或 mtime 不同）才重读，其余直接用缓存。
             * 保存后同一次刷新也能命中（save 之后会 refreshList，此时 mtime 已变，
             * 正好重读刚写的那一篇）。 */
            const noteCache = new Map();
            async function loadNoteEntry(n, my) {
                let entry = noteCache.get(n.path);
                if (!entry || entry.size !== n.size || entry.mtime !== n.mtime) {
                    let content = null;
                    try {
                        content = (await invoke(Channels.CHANNELS.FS.READ_TEXT, n.path)).content;
                    }
                    catch (e) { }
                    if (my !== listSeq || page.isConnected === false)
                        return null;
                    let tags = [];
                    if (content) {
                        const m = content.match(TAG_MARK);
                        if (m)
                            tags = m[1].split(',').map((x) => x.trim()).filter(Boolean);
                    }
                    entry = { size: n.size, mtime: n.mtime, content, tags };
                    noteCache.set(n.path, entry);
                }
                return entry;
            }
            function appendTagChip(label, val, on) {
                const el = h('span', { class: 'tag ' + (on ? 'tag-blue' : 'tag-gray'), style: { cursor: 'pointer' } }, label);
                makeButtonLike(el, label);
                el.addEventListener('click', () => { curTag = val; refreshList(); });
                tagFilter.appendChild(el);
            }
            function renderNoteItems(notesWithTags, q, tagNow) {
                for (const { n, tags, content } of notesWithTags) {
                    if (q && !(content && content.toLowerCase().includes(q)) && !n.name.toLowerCase().includes(q))
                        continue;
                    if (tagNow && !tags.includes(tagNow))
                        continue;
                    const it = div('nav-item' + (curName === n.name ? ' active' : ''), { style: { padding: '6px 8px', fontSize: '12px', cursor: 'pointer', borderRadius: '6px', wordBreak: 'break-all' } }, n.name.replace(/\.md$/i, '') + (tags.length ? ' · ' + tags.map((t) => '#' + t).join(' ') : ''));
                    /* 笔记列表是工具内的主要导航入口：纯鼠标的话键盘用户
                     * 根本没法切换笔记（只能看见却打不开）。 */
                    makeButtonLike(it, n.name);
                    it.addEventListener('click', () => openNote(n));
                    sideList.appendChild(it);
                }
            }
            async function refreshList() {
                const my = ++listSeq;
                const q = searchIn.value.trim().toLowerCase();
                const tagNow = curTag;
                let items = [];
                try {
                    items = await invoke(Channels.CHANNELS.FS.LIST, notesDir);
                }
                catch (e) { }
                if (my !== listSeq || page.isConnected === false)
                    return;
                const notes = items.filter(x => !x.isDir && /\.md$/i.test(x.name));
                const allTags = new Set();
                const notesWithTags = [];
                const alive = new Set();
                for (const n of notes) {
                    alive.add(n.path);
                    const entry = await loadNoteEntry(n, my);
                    if (!entry)
                        return;
                    entry.tags.forEach(t => allTags.add(t));
                    notesWithTags.push({ n, tags: entry.tags, content: entry.content });
                }
                if (my !== listSeq || page.isConnected === false)
                    return;
                /* 清掉已被删除/改名的笔记，避免缓存无限增长 */
                for (const p of noteCache.keys())
                    if (!alive.has(p))
                        noteCache.delete(p);
                sideList.innerHTML = '';
                tagFilter.innerHTML = '';
                appendTagChip(T('全部'), '', !tagNow);
                [...allTags].sort().forEach((t) => appendTagChip(t, t, tagNow === t));
                renderNoteItems(notesWithTags, q, tagNow);
                /* 列表计数是常驻信息，不是进行中的任务；挂 running 会让「正在运行」语义失真。 */
                S.set(status, 'idle', notes.length + T(' 篇') + (q || tagNow ? T('（已过滤）') : ''));
            }
            async function openNote(n) {
                /* 【不能静默覆盖未保存的编辑】openNote 会直接把 ta.value 换成
                 * 磁盘上的内容；自动保存要等 30 秒且只对已存在笔记生效，
                 * 用户输入后马上点另一篇（或新建），刚才的修改就无提示消失。 */
                if (!(await confirmDiscard()))
                    return;
                const my = ++navSeq;
                try {
                    const r = await invoke(Channels.CHANNELS.FS.READ_TEXT, n.path);
                    if (my !== navSeq)
                        return;
                    curName = n.name;
                    titleIn.value = n.name.replace(/\.md$/i, '');
                    let body = r.content;
                    const m = body.match(TAG_MARK);
                    tagsIn.value = m ? m[1] : '';
                    if (m)
                        body = body.replace(TAG_MARK, '').replace(/^\r?\n/, '');
                    ta.value = body;
                    savedSnapshot = snapshot();
                    renderMd();
                    refreshList();
                }
                catch (e) {
                    if (my === navSeq && page.isConnected !== false)
                        toast(window.api.errText(e), 'error');
                }
            }
            /* 笔记文件名净化。自制的一条 replace 挡不住 Windows 的坑：
               - CON / NUL / AUX / COM1 / LPT1 等保留设备名：写出去看着成功，
                 实际指向设备，内容会丢失
               - 尾随点/空格（"note." -> "note..md"）Windows 会静默截断，
                 与 "note.md" 在资源管理器里同名但实际是两个文件
               - 纯点名称（".." -> "....md"）让用户困惑
               规则与主进程 lib/path-guard.js 的 checkFileName 保持一致。 */
            /* 【笔记名净化统一走 lib/safe-name.js】
             * 这里原来内联了一份：换非法字符 → 去皮部点 → 去尾随点空格 → 挡设备名
             * → 截断 → 加 .md。与「从 URL 推下载文件名」是同一套规则的变体，
             * 两份实现迟早分叉（历史上就是各自补各自的漏洞）。
             * 现在 fromTitle 是唯一实现，Node 侧测试直接 require 它做行为断言。 */
            function safeNoteName(raw) {
                if (window.SafeName && window.SafeName.fromTitle)
                    return window.SafeName.fromTitle(raw, '.md');
                /* 兜底：库未加载时用最保守的净化（宁可名字难看也不要写到别处） */
                const s = String(raw || '').trim().replace(/[\x00-\x1f\\/:*?"<>|]/g, '_') || T('未命名');
                return s.slice(0, 120) + '.md';
            }
            async function save(opts) {
                /* 自动保存、手动保存与离页兜底可能同时触发：排队后按调用顺序落盘，
                 * 避免两轮保存交叉改名/删旧文件，或旧一轮晚到覆盖新一轮快照。 */
                const run = saveChain.then(() => saveNow(opts));
                saveChain = run.catch(() => { });
                return run;
            }
            function noteUiAlive() { return page.isConnected !== false; }
            function skipAutoSave(auto, quiet, statusMsg, toastMsg) {
                if (auto) {
                    if (noteUiAlive())
                        S.set(status, 'cancelled', statusMsg);
                    return;
                }
                if (!quiet && noteUiAlive())
                    toast(toastMsg, 'error', 5000);
            }
            async function confirmNoteOverwrite(name) {
                if (page.isConnected === false)
                    return false;
                const ok = await window.ui.confirmBox({
                    title: T('笔记已存在'),
                    message: T('已有一篇名为「{v0}」的笔记。\n\n继续保存会覆盖它的内容（不可恢复）。是否覆盖？', { v0: name.replace(/\.md$/i, '') }),
                    danger: true, okText: T('覆盖'), cancelText: T('取消')
                });
                if (page.isConnected === false)
                    return false;
                if (!ok) {
                    if (noteUiAlive())
                        toast(T('已取消保存（避免覆盖已有笔记）'), 'warn');
                    return false;
                }
                return true;
            }
            async function mayWriteNote(name, auto, quiet) {
                /* 撞名保护：净化的规则会把不同标题映射到同一个文件名
                   （"季度/a" 与 "季度_a" 都变成 "季度_a.md"），
                   而 Windows 又不区分大小写。不检测的话，在「新建」状态下把标题
                   填成已有笔记的名字，会静默覆盖掉那篇笔记的内容。 */
                const key = name.toLowerCase();
                const curKey = curName ? String(curName).toLowerCase() : null;
                if (key === curKey)
                    return true;
                let exists = false;
                try {
                    exists = await invoke(Channels.CHANNELS.FS.EXISTS, notesDir + '/' + name);
                }
                catch (e) {
                    /* 【「查不到」不是「不存在」】FS.EXISTS 只在 ENOENT/ENOTDIR 时返回
                     * false；权限/占用等错误会抛。此时若继续写，可能直接盖掉同名笔记。
                     * 自动保存不弹窗，只更新状态；手动保存明确告知并中止。 */
                    skipAutoSave(auto, quiet, T('自动保存已跳过：无法确认同名笔记是否存在'), T('无法确认同名笔记是否存在，已取消保存：') + window.api.errText(e));
                    return false;
                }
                if (!exists)
                    return true;
                if (auto) {
                    skipAutoSave(true, quiet, T('自动保存已跳过：已有同名笔记，请手动「保存」并确认覆盖'), T('自动保存已跳过：已有同名笔记，请手动「保存」并确认覆盖'));
                    return false;
                }
                return confirmNoteOverwrite(name);
            }
            async function saveNow(opts) {
                /* 【自动保存不许弹模态确认框】
                 * 定时器每 30 秒调一次 save()，而 save() 在"标题改成了另一篇已有笔记的
                 * 名字"时会弹「是否覆盖」。用户可能正在别的窗口做事，突然被一个
                 * 自己没触发的"覆盖确认"打断；不点它，内容就一直不落盘，而框还挡着界面。
                 * 自动保存遇到这种情况一律跳过并说明原因，把决定权留给手动「保存」。 */
                const auto = !!(opts && opts.auto);
                /* quiet：离开页面时的兜底保存。不弹 toast、不刷列表 —— 那时页面
                 * 正在被拆掉，提示会闪在下一个页面上。 */
                const quiet = !!(opts && opts.quiet);
                /* 【目录没就绪绝不能拼路径】init 失败时 notesDir 还是空串，
                 * `'' + '/' + name` 会变成盘符根下的 `/未命名.md`，等于往 C:\ 写文件。
                 * 自动保存现在允许在没有 curName 时落盘，必须先把这条堵死。 */
                if (!notesDir) {
                    if (!quiet)
                        toast(T('笔记目录尚未准备好，请稍后再试'), 'warn');
                    return;
                }
                const name = safeNoteName(titleIn.value);
                const tags = tagsIn.value.split(/[,，]/).map(x => x.trim()).filter(Boolean).join(',');
                const body = (tags ? `<!--hehe:tags:${tags}-->\n` : '') + ta.value;
                /* 写盘是异步的：期间用户可能切到别的笔记或继续编辑。先记下当时的磁盘名与快照，
                 * 收尾删旧文件/更新当前笔记状态都以这份起点为准，不能读被切走的实时 curName。 */
                const prevName = curName;
                const snap = snapshot();
                /* 顺序很重要：必须先写新文件、成功后再删旧文件。
                   原来是先 delete 旧文件再 write 新文件，一旦写入失败（磁盘满、路径被占用、
                   notes 目录被删）旧笔记已经没了、新文件也没写成 —— 整篇内容丢失。
                   而且下面的 30 秒自动保存会反复触发这个破坏性操作。 */
                if (!(await mayWriteNote(name, auto, quiet)))
                    return;
                try {
                    await invoke(Channels.CHANNELS.FS.WRITE_TEXT, notesDir + '/' + name, body);
                }
                catch (e) {
                    if (noteUiAlive())
                        toast(T('保存失败：') + window.api.errText(e), 'error');
                    return;
                }
                // 大小写不敏感比较：Windows 上 "A.md" 与 "a.md" 是同一个文件，
                // 用 !== 判断会误以为换了名字，进而把刚写好的文件当成旧副本删掉。
                if (prevName && String(prevName).toLowerCase() !== name.toLowerCase()) {
                    await invoke(Channels.CHANNELS.FS.DELETE, notesDir + '/' + prevName).catch(() => { }); // 旧副本删不掉也不影响新内容
                }
                if (curName === prevName) {
                    curName = name;
                    savedSnapshot = snap;
                }
                if (!quiet && noteUiAlive()) {
                    toast(T('已保存'), 'success', 1200);
                    refreshList();
                }
            }
            let pdfBusy = false;
            async function exportPdf() {
                if (pdfBusy)
                    return;
                if (!ta.value.trim())
                    return toast(T('当前没有笔记内容'), 'warn');
                pdfBusy = true;
                try {
                    if (window.LazyLib)
                        await window.LazyLib.ensure('markdown').catch(() => { });
                    if (page.isConnected === false)
                        return;
                    const html = window.DOMPurify && window.marked ? window.DOMPurify.sanitize(window.marked.parse(ta.value)) : '<pre>' + escapeHtml(ta.value) + '</pre>';
                    const r = await invoke(Channels.CHANNELS.NOTES.PDF, {
                        /* PDF 标题用去掉 .md 的显示名：原来把 curName 原样塞进去，
                         * 导出文件的标题栏写着「周报.md」，像是个文件名而不是标题。 */
                        title: titleIn.value.trim() || (curName ? String(curName).replace(/\.md$/i, '') : T('笔记')),
                        html,
                    });
                    if (page.isConnected !== false && r)
                        toast(T('已导出：') + r.out, 'success');
                }
                catch (e) {
                    if (page.isConnected !== false)
                        toast(window.api.errText(e), 'error');
                }
                finally {
                    pdfBusy = false;
                }
            }
            async function createNew() {
                if (!(await confirmDiscard()))
                    return;
                navSeq++;
                curName = null;
                titleIn.value = '';
                tagsIn.value = '';
                ta.value = '';
                savedSnapshot = snapshot();
                renderMd();
                refreshList();
                titleIn.focus();
            }
            async function removeCur() {
                if (!curName)
                    return;
                if (!(await window.ui.confirmBox({ title: T('删除笔记'), message: T('删除「') + curName + '」？', danger: true, okText: T('删除') })))
                    return;
                /* 删除期间若用户已经切到别的笔记，删除完成也不能清空当前编辑区。 */
                const my = ++navSeq;
                /* 【删除失败不能假装成功】旧写法 .catch(() => {}) 把异常吞掉后照样
                 * 清空编辑区并刷新列表：文件因被占用/权限不足没删掉，界面却当它没了。 */
                try {
                    await invoke(Channels.CHANNELS.FS.DELETE, notesDir + '/' + curName);
                }
                catch (e) {
                    if (page.isConnected !== false)
                        toast(T('删除失败：') + window.api.errText(e), 'error');
                    return;
                }
                if (my !== navSeq) {
                    refreshList();
                    return;
                }
                curName = null;
                titleIn.value = '';
                tagsIn.value = '';
                ta.value = '';
                savedSnapshot = snapshot();
                renderMd();
                refreshList();
            }
            // 每次击键都把全部笔记 fs:read-text 一遍：笔记一多，输入直接卡死。
            // 防抖到停止输入 250ms 后再读。
            searchIn.addEventListener('input', window.ui.debounce(() => refreshList(), 250));
            /* 【自动保存定时器要能停、也要能重启】
             * 只在 onLeave 里 clearInterval 是不够的：保活复用回来时页面不重新
             * render，这个定时器再没有任何地方会重建 —— 用户看到「自动保存 30 秒」
             * 的说明，实际此后一直不会自动保存，改完笔记切页就丢。
             * 所以 onEnter 必须把同一个定时器接回来（变量是 let，闭包读当前值）。 */
            let saveTimer = null;
            const startSaveTimer = () => {
                if (saveTimer)
                    return;
                /* 【没有 curName 也要存】新建笔记后从未手动「保存」时，curName 仍为
                 * null，而自动保存原来要求 curName 非空 —— 用户新建一篇、连续写半小时，
                 * 期间一次自动保存都不会发生（崩溃/断电就全丢），界面却写着「自动保存 30 秒」。
                 * 只要有正文就落盘，文件名用标题（空标题落到「未命名.md」）。 */
                saveTimer = setInterval(() => { if (ta.value && isDirty())
                    save({ auto: true }).catch(() => { }); }, 30000);
            };
            const stopSaveTimer = () => {
                if (saveTimer) {
                    clearInterval(saveTimer);
                    saveTimer = null;
                }
            };
            startSaveTimer();
            /* 离开页面先停表，再把未保存的改动静默落盘一次：
             * 否则「改完最后一句话 → 切页」这段最多 30 秒的内容永远不写盘。
             * 回页由 onEnter 重新接上同一个定时器（见上）。 */
            const lcNotes = window.registerPageLifecycle
                ? window.registerPageLifecycle('local-notes', {
                    onLeave() {
                        stopSaveTimer();
                        if (ta.value && isDirty())
                            save({ auto: true, quiet: true }).catch(() => { });
                    },
                    onEnter() { startSaveTimer(); refreshList(); },
                })
                : null;
            if (!lcNotes)
                window.App.onCleanup(stopSaveTimer);
            panes.appendChild(ta);
            panes.appendChild(preview);
            /* 【补声明】下面第 409 行与 refreshList 里都在用 status，但本作用域从未
             * 声明过它 —— 会去读 window.status（字符串），赋值静默失效；
             * 严格模式下则抛 `status is not defined`。这里补上真正的元素。 */
            const status = h('span', { class: 'field-hint' }, '');
            page.appendChild(div('card', div('card-title', T('笔记')), div('form-row', btn(T('新建'), 'btn-sm btn-primary', createNew, 'plus'), btn(T('保存'), 'btn-sm btn-secondary', save, 'save'), btn(T('导出 PDF'), 'btn-sm btn-secondary', exportPdf, 'file-text'), btn(T('删除'), 'btn-sm btn-text', removeCur), status), div('notes-split', null, div('notes-side', null, searchIn, tagFilter, sideList), div('notes-main', null, titleIn, tagsIn, panes)), div('field-hint', T('笔记为纯本地 .md 文件（数据目录 notes/），自动保存 30 秒；标签随笔记保存，可点击左侧标签快速过滤'))));
            window.PasteDrop.attach(page, {
                toolId: 'local-notes', accept: ['md', 'markdown', 'txt'], single: true, silent: true,
                async onFiles(entries) {
                    const e = entries[0];
                    if (!(await confirmDiscard()))
                        return false;
                    navSeq++;
                    curName = null;
                    titleIn.value = e.name.replace(/\.[^.]+$/, '');
                    tagsIn.value = '';
                    ta.value = e.text;
                    renderMd();
                    refreshList();
                    titleIn.focus();
                    if (page.isConnected !== false)
                        toast(T('已载入到编辑器：') + e.name + T('（尚未保存）'), 'success', 2600);
                }
            });
            (async () => {
                try {
                    const info = await invoke(Channels.CHANNELS.APP.GET_INFO);
                    notesDir = info.userData + '/notes';
                    await invoke(Channels.CHANNELS.FS.MKDIR, notesDir).catch(() => { });
                    await refreshList();
                }
                catch (e) {
                    S.set(status, 'error', T('初始化失败：') + window.api.errText(e));
                }
            })();
        }
    });
})();
