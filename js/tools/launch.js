/* 模块：快捷启动 —— 快捷启动栏 / 命令收藏 */
(function () {
    const Channels = window.Channels; // IPC 通道名常量（见 lib/channels.js）
    const { register } = window.Registry;
    const { escapeHtml, div, btn, toast, confirmBox, promptBox, renderTable } = window.ui;
    const { invoke, isDesktop } = window.api;
    const MOD = 'launch';
    function pickOne(title, options) {
        return new Promise((resolve) => {
            /* 【先 resolve 再 close，顺序不能反】close() 会触发 onClose → resolve(null)。
             * Promise 只锁定第一次 resolve：若先 md.close() 再 resolve(val)，
             * onClose 的 resolve(null) 先到，pickOne 永远返回 null ——
             * 「命令收藏」「快捷启动栏」的添加流程在这里 100% 断掉（真机复现：
             * 三步弹窗全部走完，最后无 toast、无列表刷新、store 写入不发生）。
             * 先 resolve(val) 把结果锁定，onClose 的 resolve(null) 变成无效调用。 */
            const btns = options.map(([val, label]) => btn(label, 'btn-secondary', () => { resolve(val); md.close(); }));
            const md = window.ui.modal(({
                title,
                body: (b) => { b.appendChild(div('form-row', ...btns)); },
                foot: [],
                onClose: () => resolve(null),
            }));
        });
    }
    const T = (zh, vars) => (typeof TT === 'function' ? TT('launch', zh, vars) : zh);
    register({ i18n: true,
        id: 'quick-launch', name: '快捷启动栏', nameEn: 'Quick Launch', module: MOD, icon: 'zap',
        desc: '自定义添加软件、文件夹、网址，一键打开', descEn: 'A pinned bar of apps and commands, one click away',
        keywords: ['启动', '快捷方式', '软件', '网址'],
        render(page) {
            const list = div('');
            /* 【离页后迟到的弹窗/提示不再继续】添加流程要连过三个弹窗，用户可能在
             * 系统文件框或命名框期间切走页面；删除/打开的 await 返回后同理。 */
            const alive = () => page.isConnected !== false;
            let loadSeq = 0;
            async function load() {
                const my = ++loadSeq;
                let rawQuick;
                try {
                    rawQuick = await invoke(Channels.CHANNELS.STORE.GET, 'quicklaunch', []);
                }
                catch (e) {
                    if (my === loadSeq && alive())
                        toast(T('读取快捷启动失败：') + window.api.errText(e), 'error');
                    return;
                }
                if (my !== loadSeq)
                    return;
                const items = (Array.isArray(rawQuick) ? rawQuick : []);
                /* 旧版/手改的 store 可能混进 null 或非对象项；先过滤再判空，
                 * 否则「有 N 项但全是坏数据」会得到一个空网格而不是空状态提示。 */
                const valid = items.filter((it) => it && typeof it === 'object');
                list.innerHTML = '';
                if (!valid.length) {
                    list.appendChild(div('empty-tip', T('还没有快捷项，点「添加」创建一个')));
                    return;
                }
                const grid = h('div', { class: 'tool-grid', style: { gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: '12px' } });
                for (const it of valid) {
                    const targetText = String(it.target == null ? '' : it.target);
                    /* 静态卡片变体：外观复用 .tool-card，但卡片本身不响应点击，
                     * 只有下面的「打开 / 删除」按钮可操作。布局/光标都在 CSS 变体里，
                     * 不再逐张写 inline style（否则改一次卡片布局要改两处）。 */
                    const card = div('tool-card tool-card--static');
                    card.appendChild(div('tc-icon', iconFor(it.type)));
                    const nameText = String(it.name == null ? '' : it.name);
                    const nameEl = div('tc-name', nameText);
                    nameEl.title = nameText;
                    card.appendChild(nameEl);
                    card.appendChild(div('tc-desc', targetText.length > 40 ? targetText.slice(0, 40) + '…' : targetText));
                    const ops = div('tool-card__ops');
                    ops.appendChild(btn(T('打开'), 'btn-sm btn-primary', () => open(it)));
                    ops.appendChild(btn(T('删除'), 'btn-sm btn-text', async () => {
                        /* 删除类确认统一 danger：同页其它删除入口都是红色，
                         * 这里用默认浅色会让「删快捷项」看起来像可撤销的操作。 */
                        if (!(await confirmBox({ title: T('删除快捷项'), message: T('删除「{v0}」？', { v0: it.name || '' }), danger: true, okText: T('删除') })))
                            return;
                        if (!alive())
                            return;
                        const rawDel = await invoke(Channels.CHANNELS.STORE.GET, 'quicklaunch', []);
                        if (!alive())
                            return;
                        const cur = Array.isArray(rawDel) ? rawDel : [];
                        // 旧数据没有 id 字段，只能按 name+target+type 定位；
                        // 直接 findIndex(x => x.id === it.id) 会在 undefined === undefined 时命中第一条，导致删错项。
                        // 同页其它卡片可能已被手改成 null，findIndex 里也要跳过，否则点删除直接抛错。
                        const idx = cur.findIndex(x => x && typeof x === 'object' && (it.id
                            ? x.id === it.id
                            : (x.name === it.name && x.target === it.target && x.type === it.type)));
                        if (idx < 0) {
                            load();
                            return;
                        } // 索引可能因并发删除过期，避免误删
                        cur.splice(idx, 1);
                        try {
                            await invoke(Channels.CHANNELS.STORE.SET, 'quicklaunch', cur);
                        }
                        catch (e) {
                            /* 【写盘失败不能静默】原来这里没有 catch：STORE.SET 抛错时
                             * 变成未处理的 Promise rejection，界面既不刷新也不提示，
                             * 用户点几次删除都"没反应"（实际每次都只改了内存副本）。
                             * 与同页「命令收藏」的删除分支保持同一口径。 */
                            if (alive())
                                toast(T('删除失败：') + window.api.errText(e), 'error');
                            return;
                        }
                        if (!alive())
                            return;
                        load();
                    }));
                    card.appendChild(ops);
                    grid.appendChild(card);
                }
                list.appendChild(grid);
            }
            function iconFor(type) {
                const t = document.createElement('span');
                t.innerHTML = window.iconSvgLg(type === 'url' ? 'globe' : type === 'dir' ? 'folder' : 'zap');
                return t.firstChild;
            }
            async function open(it) {
                try {
                    if (it.type === 'url')
                        await invoke(Channels.CHANNELS.SHELL.OPEN_URL, it.target);
                    else
                        await invoke(Channels.CHANNELS.FS.OPEN_PATH, it.target, { allowUnsafe: true });
                    if (alive())
                        toast(T('已打开：') + it.name, 'success', 1200);
                }
                catch (e) {
                    if (alive())
                        toast(window.api.errText(e), 'error');
                }
            }
            /* 【选择弹窗必须传 onClose —— 否则关掉窗口后 add() 永久挂起】
             * modal 只在「按钮解决」时 resolve；点右上角 × 或点遮罩走的是
             * close() → onClose && onClose()，没传就什么都不做。
             * 于是 Promise 永不 settle，add() 停在第一句 await，
             * 后面的输入框再也不出现；用户再点一次「添加」就会叠一个新弹窗。
             * 现在 onClose 里 resolve(null)，并在 await 之后立刻判空返回。
             * 【注意】实体定义已提到本文件顶层（见文件开头的 pickOne）——
             * 因为「命令收藏」那个 register 也要用它，跨作用域引用会直接抛 ReferenceError。 */
            async function pickLaunchTarget(type) {
                if (type === 'url') {
                    let target = await promptBox({ title: T('添加网址'), label: T('网址：'), placeholder: 'https://' });
                    if (!alive())
                        return '';
                    target = String(target || '').trim();
                    if (target && !/^https?:\/\//i.test(target)) {
                        toast(T('网址需以 http:// 或 https:// 开头'), 'error');
                        return '';
                    }
                    return target;
                }
                const p = await invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: type === 'dir' ? ['openDirectory'] : ['openFile'] });
                return p && p[0] ? p[0] : '';
            }
            function suggestLaunchName(type, rawTarget) {
                const s = String(rawTarget);
                if (type === 'url') {
                    const noQuery = s.replace(/[?#].*$/, '').replace(/[/\\]+$/, '');
                    return noQuery.split(/[\\/]/).pop() || T('链接');
                }
                let suggested = s.split(/[\\/]/).filter(Boolean).pop() || '';
                const dot = suggested.lastIndexOf('.');
                if (dot > 0)
                    suggested = suggested.slice(0, dot);
                return suggested;
            }
            async function persistLaunchItem(name, target, type) {
                const rawItems = await invoke(Channels.CHANNELS.STORE.GET, 'quicklaunch', []);
                if (!alive())
                    return false;
                const items = Array.isArray(rawItems) ? rawItems : [];
                items.push({ id: window.ui.nextId('ql'), name, target, type });
                await invoke(Channels.CHANNELS.STORE.SET, 'quicklaunch', items);
                return alive();
            }
            async function add() {
                try {
                    const type = await pickOne(T('添加快捷项 - 选择类型'), [
                        ['app', T('软件 / 文件')], ['dir', T('文件夹')], ['url', T('网址')],
                    ]);
                    if (!type || !alive())
                        return;
                    const target = await pickLaunchTarget(type);
                    if (!target || !alive())
                        return;
                    const suggested = suggestLaunchName(type, target);
                    const name = await promptBox({ title: T('命名'), label: T('显示名称：'), value: suggested || T('快捷项') });
                    if (!name || !alive())
                        return;
                    if (!(await persistLaunchItem(name, target, type)))
                        return;
                    toast(T('已添加'), 'success');
                    load();
                }
                catch (e) {
                    if (alive())
                        toast(T('添加失败：') + window.api.errText(e), 'error');
                }
            }
            page.appendChild(div('card', div('card-title', T('我的快捷启动'), btn(T('添加'), 'btn-primary', add, 'plus'))));
            page.appendChild(div('card', list));
            load();
        }
    });
    register({ i18n: true,
        id: 'command-collection', name: '命令收藏', nameEn: 'Saved Commands', module: MOD, icon: 'terminal',
        desc: '保存常用 CMD / PowerShell 命令，一键执行并查看输出', descEn: 'Keep frequently used commands in one place and run them from the launcher',
        keywords: ['命令', 'cmd', 'powershell', 'shell'],
        render(page) {
            const list = div('');
            const out = div('term', T('执行输出将显示在这里'));
            out.style.maxHeight = '300px';
            const alive = () => page.isConnected !== false;
            let current = null, unsubStream = null, unsubExit = null;
            /* 【执行也要防重入 + 取消窗口 + 离开即停】（与 Ping 同一口径）
             * 原实现的问题：
             *   · 没有 running 守卫：连点两下「执行」起两个进程，current 被后者覆盖，
             *     前一个再也杀不掉，两路输出交错写进同一个框；
             *   · 离开页面发生在 `await EXEC.STREAM` 期间时 cleanup 已经跑完（current 还是 null），
             *     返回后任务照样启动并挂在旧页面上 —— 一个没人能停的孤儿进程
             *     （`ping -t`、`npm run dev` 之类会常驻）；
             *   · cleanup 只 kill 不复位：进程结束后执行按钮…（原来没有禁用，这里一并补上
             *     "执行中"的按钮态，避免同一行被反复点击）。
             * 输出框还有一处：每条流事件 append 一个节点、从不裁剪，
             * `dir /s C:\` 这类命令能堆出几万个节点把渲染层拖死 —— 加行数上限。 */
            let cmdRunSeq = 0;
            let running = false;
            let execBtns = [];
            const MAX_OUT_LINES = 500;
            function appendOut(el) {
                out.appendChild(el);
                while (out.children.length > MAX_OUT_LINES && out.firstChild)
                    out.removeChild(out.firstChild);
                out.scrollTop = out.scrollHeight;
            }
            function dropSubs() {
                if (unsubStream) {
                    try {
                        unsubStream();
                    }
                    catch (e) { }
                    unsubStream = null;
                }
                if (unsubExit) {
                    try {
                        unsubExit();
                    }
                    catch (e) { }
                    unsubExit = null;
                }
            }
            function setExecBusy(on) {
                running = on;
                for (const b of execBtns) {
                    try {
                        b.disabled = on;
                    }
                    catch (e) { }
                }
            }
            /* 【页面生命周期】交给 lib/page-lifecycle 统一调度。
             * 模块没加载时退回下面的原始注册，行为与迁移前完全一致。 */
            const lclaunch = window.PageLifecycle
                ? window.PageLifecycle.create('launch', {
                    onLeave() {
                        cmdRunSeq++;
                        dropSubs();
                        if (current) {
                            invoke(Channels.CHANNELS.JOB.KILL, current).catch(() => { });
                            current = null;
                        }
                        setExecBusy(false);
                    },
                })
                : null;
            if (lclaunch) {
                window.App.onCleanup(() => lclaunch.leave());
            }
            else {
                /* 退回原实现 */
                window.App.onCleanup(() => {
                    cmdRunSeq++;
                    dropSubs();
                    if (current) {
                        invoke(Channels.CHANNELS.JOB.KILL, current).catch(() => { });
                        current = null;
                    }
                    setExecBusy(false);
                });
            }
            ;
            let loadSeq = 0;
            async function load() {
                const my = ++loadSeq;
                let rawCmds;
                try {
                    rawCmds = await invoke(Channels.CHANNELS.STORE.GET, 'commands', []);
                }
                catch (e) {
                    if (my === loadSeq && alive())
                        toast(T('读取命令收藏失败：') + window.api.errText(e), 'error');
                    return;
                }
                if (my !== loadSeq)
                    return;
                /* 坏项（null / 缺 cmd）既渲染不了也不能执行，先挡掉；
                 * 否则 renderTable 在 r.name 上直接抛，整张表都不显示。 */
                const items = (Array.isArray(rawCmds) ? rawCmds : [])
                    .filter((x) => x && typeof x === 'object' && typeof x.cmd === 'string' && x.cmd);
                list.innerHTML = '';
                execBtns = [];
                if (!items.length) {
                    list.appendChild(div('empty-tip', T('还没有收藏命令')));
                    return;
                }
                const table = renderTable({
                    columns: [
                        { key: 'name', title: T('名称'), render: (r) => div(undefined, { style: { fontWeight: 500 } }, r.name) },
                        { key: 'cmd', title: T('命令'), render: (r) => div('mono', { style: { fontSize: '12px' } }, r.cmd) },
                        { key: 'type', title: T('类型'), width: '100px', render: (r) => h('span', { class: 'tag ' + (r.shell === 'ps' ? 'tag-blue' : 'tag-gray') }, r.shell === 'ps' ? 'PowerShell' : 'CMD') },
                        { key: 'act', title: T('操作'), width: '220px', render: (r, td) => {
                                const execBtn = btn(T('执行'), 'btn-sm btn-primary', () => run(r), 'play');
                                if (running)
                                    execBtn.disabled = true;
                                execBtns.push(execBtn);
                                td.appendChild(execBtn);
                                td.appendChild(btn(T('删除'), 'btn-sm btn-text', async () => {
                                    /* 删除类操作统一确认 + danger：与快捷启动一致，避免误触直接删收藏。 */
                                    if (!(await confirmBox({ title: T('删除命令'), message: T('删除「{v0}」？', { v0: r.name || '' }), danger: true, okText: T('删除') })))
                                        return;
                                    if (!alive())
                                        return;
                                    try {
                                        const rawDel = await invoke(Channels.CHANNELS.STORE.GET, 'commands', []);
                                        if (!alive())
                                            return;
                                        const curItems = Array.isArray(rawDel) ? rawDel : [];
                                        /* 旧版收藏没有 id 字段。只按 id 找会得到 -1，删除按钮
                                         * 静默变成「重新加载」，老用户永远删不掉那几条。 */
                                        const idx = curItems.findIndex(x => x && typeof x === 'object' && (r.id
                                            ? x.id === r.id
                                            : (x.name === r.name && x.cmd === r.cmd && x.shell === r.shell)));
                                        // findIndex 未命中时返回 -1，splice(-1,1) 会误删最后一条，必须先挡住
                                        if (idx < 0) {
                                            if (alive())
                                                load();
                                            return;
                                        }
                                        curItems.splice(idx, 1);
                                        await invoke(Channels.CHANNELS.STORE.SET, 'commands', curItems);
                                        if (!alive())
                                            return;
                                        load();
                                    }
                                    catch (e) {
                                        if (alive())
                                            toast(T('删除命令失败：') + window.api.errText(e), 'error');
                                    }
                                }));
                            } }
                    ],
                    rows: items
                });
                list.appendChild(table);
            }
            async function run(r) {
                if (!isDesktop)
                    return toast(T('桌面端可用'), 'warn');
                if (running)
                    return toast(T('上一条命令还在执行，请等它结束'), 'warn');
                const runToken = ++cmdRunSeq;
                setExecBusy(true);
                out.innerHTML = `<div class="t-dim">$ ${escapeHtml(r.cmd || '')}</div>`;
                try {
                    const job = await invoke(Channels.CHANNELS.EXEC.STREAM, { command: r.shell === 'ps' ? 'powershell.exe' : 'cmd.exe', args: r.shell === 'ps' ? ['-NoProfile', '-Command', r.cmd] : ['/c', r.cmd] });
                    /* 离开页面期间建出的任务：自己收掉，不挂到旧页面上 */
                    if (runToken !== cmdRunSeq) {
                        if (job)
                            invoke(Channels.CHANNELS.JOB.KILL, job).catch(() => { });
                        return;
                    }
                    current = job;
                    dropSubs();
                    unsubStream = window.api.on('job:stream', (d) => {
                        if (runToken !== cmdRunSeq || d.id !== job)
                            return;
                        appendOut(h('div', { class: d.err ? 't-err' : '' }, String(d.data ?? '').trimEnd()));
                    });
                    unsubExit = window.api.on('job:exit', (d) => {
                        if (runToken !== cmdRunSeq || d.id !== job)
                            return;
                        appendOut(h('div', { class: 't-dim' }, T('—— 退出码 {v0} ——', { v0: String(d.code ?? '') })));
                        /* 进程结束：放开执行按钮、退订（留着只会累积监听器） */
                        current = null;
                        dropSubs();
                        setExecBusy(false);
                    });
                }
                catch (e) {
                    if (runToken !== cmdRunSeq)
                        return;
                    setExecBusy(false);
                    toast(window.api.errText(e), 'error');
                }
            }
            async function add() {
                try {
                    const name = await promptBox({ title: T('添加命令'), label: T('名称：'), placeholder: T('如：查看IP') });
                    if (!name)
                        return;
                    if (!alive())
                        return;
                    const cmd = await promptBox({ title: T('添加命令'), label: T('命令内容：'), placeholder: 'ipconfig /all' });
                    if (!cmd)
                        return;
                    if (!alive())
                        return;
                    const shell = await pickOne(T('选择执行环境'), [['cmd', 'CMD'], ['ps', 'PowerShell']]);
                    if (!shell)
                        return; // 用户关掉了弹窗
                    if (!alive())
                        return;
                    const rawItems = await invoke(Channels.CHANNELS.STORE.GET, 'commands', []);
                    if (!alive())
                        return;
                    const items = Array.isArray(rawItems) ? rawItems : [];
                    items.push({ id: window.ui.nextId('cmd'), name, cmd, shell });
                    await invoke(Channels.CHANNELS.STORE.SET, 'commands', items);
                    if (!alive())
                        return;
                    toast(T('已收藏'), 'success');
                    load();
                }
                catch (e) {
                    if (alive())
                        toast(T('收藏失败：') + window.api.errText(e), 'error');
                }
            }
            page.appendChild(div('card', div('card-title', T('我的命令'), btn(T('收藏命令'), 'btn-primary', add, 'plus'))));
            page.appendChild(div('card', list));
            page.appendChild(div('card', div('card-title', T('输出')), out));
            load();
        }
    });
})();
