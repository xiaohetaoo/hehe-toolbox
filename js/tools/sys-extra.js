/* 设计说明与历史注记见 docs/dev-notes/js-tools-sys-tools.md */
/* 模块：系统与硬件 —— 空目录清理 / 快捷操作 / 右键菜单 / 窗口管理 / 服务电源 / 定时任务（独立文件，避免单文件过大） */
(function () {
    const Channels = window.Channels;
    const { register } = window.Registry;
    const { div, btn, toast, confirmBox, renderTable } = window.ui;
    const { invoke } = window.api;
    const S = window.Status;
    const MOD = 'system';
    const T = (zh, vars) => (typeof TT === 'function' ? TT('systools', zh, vars) : zh);
    const errTextOf = (e) => (e && typeof e === 'object' && 'message' in e ? String(e.message || e) : String(e));
    const opRecord = (entry) => { try {
        const J = window.OpJournal;
        if (J && J.record)
            J.record(entry);
    }
    catch (e) { /* 记录失败不影响主操作 */ } };
    register({ i18n: true,
        id: 'empty-dir-clean', name: '空目录清理', nameEn: 'Empty Folder Cleanup', module: MOD, icon: 'folder',
        desc: '递归扫描并删除指定路径下的所有空文件夹', descEn: 'Scan and delete empty directories in bulk',
        keywords: ['空目录', '空文件夹', '清理'],
        render(page) {
            const dirIn = h('input', { class: 'input', placeholder: T('要扫描的目录'), style: { flex: '1' } });
            const pickBtn = btn(T('选择目录'), 'btn-secondary btn-sm', async () => {
                try {
                    const d = await invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: ['openDirectory'] });
                    if (d && d[0] && page.isConnected !== false) {
                        dirIn.value = d[0];
                        dirIn.dispatchEvent(new Event('input'));
                    }
                }
                catch (e) {
                    if (dirIn.isConnected)
                        toast(T('打开目录选择框失败：') + errTextOf(e), 'error');
                }
            });
            const status = h('span', { class: 'field-hint' }, '');
            const box = div('card-slot');
            let dirs = [];
            let scanningDirs = false;
            let deleting = false;
            dirIn.addEventListener('input', () => { dirs = []; box.innerHTML = ''; S.clear(status); });
            const scanBtn = btn(T('扫描空目录'), 'btn-primary', async () => {
                const dir = dirIn.value.trim();
                if (!dir)
                    return toast(T('请先选择目录'), 'warn');
                /* SCAN_EMPTY_DIRS 会递归整棵树；连点会并发两趟，后一趟覆盖 dirs。 */
                if (scanningDirs)
                    return toast(T('正在扫描，请稍候'), 'warn');
                /* 删除中扫描会把 dirs 换成另一棵树，和删除后的自动重扫并发。 */
                if (deleting)
                    return toast(T('正在删除空目录，请稍候'), 'warn');
                scanningDirs = true;
                scanBtn.disabled = true;
                dirIn.disabled = true;
                pickBtn.disabled = true;
                box.innerHTML = '';
                S.set(status, 'running', T('扫描中…'));
                try {
                    const r = await invoke(Channels.CHANNELS.FS.SCAN_EMPTY_DIRS, dir);
                    dirs = r.dirs.filter((d) => d.path !== dir);
                    S.set(status, 'done', dirs.length ? T('发现 {v0} 个空目录', { v0: dirs.length }) : T('没有空目录 ✓'));
                    draw();
                }
                catch (e) {
                    S.set(status, 'error', '✗ ' + window.api.errText(e));
                }
                finally {
                    scanningDirs = false;
                    scanBtn.disabled = false;
                    dirIn.disabled = false;
                    pickBtn.disabled = false;
                }
            });
            function draw() {
                box.innerHTML = '';
                if (!dirs.length)
                    return;
                const scroll = div('table-scroll');
                const table = h('table', { class: 'table' });
                /* 单列表格也给表头，和 renderTable 的表格一致；静态字面量，没有注入面。 */
                table.insertAdjacentHTML('beforeend', '<thead><tr><th scope="col">' + T('空目录') + '</th></tr></thead>');
                const tbody = h('tbody');
                for (const d of dirs) {
                    const tr = h('tr', null, h('td', { class: 'mono', style: { fontSize: '12px' } }, d.path));
                    tbody.appendChild(tr);
                }
                table.appendChild(tbody);
                scroll.appendChild(table);
                box.appendChild(scroll);
            }
            const delBtn = btn(T('删除全部空目录'), 'btn-danger', async () => {
                /* 【两个闸门】扫描中不能删（dirs 可能还是旧列表）；删除中不能再删（连点会并发 DELETE_EMPTY；删完自动重扫也要挡住）。 */
                if (scanningDirs || deleting)
                    return toast(T('上一次操作还没结束，请稍候'), 'warn');
                if (!dirs.length)
                    return toast(T('请先扫描'), 'warn');
                if (!(await confirmBox({ title: T('删除空目录'), message: T('将删除 {v0} 个空目录，确定继续？', { v0: dirs.length }), danger: true, okText: T('删除') })))
                    return;
                deleting = true;
                try {
                    const r = await invoke(Channels.CHANNELS.FS.DELETE_EMPTY, dirs.map((d) => d.path));
                    const nErr = (r.errors || []).length;
                    if (nErr) {
                        const head = r.deleted
                            ? T('已删除 {v0} 个，{v1} 个失败：', { v0: r.deleted, v1: nErr })
                            : T('未能删除任何空目录（{v0} 个失败）：', { v0: nErr });
                        toast(head + (r.errors || []).slice(0, 3).join('；'), 'warn', 6000);
                    }
                    else {
                        toast(T('已删除 {v0} 个空目录', { v0: r.deleted || 0 }), 'success');
                    }
                    /* 先撤闸门再重扫，否则扫描入口会挡掉自己的重扫。 */
                    deleting = false;
                    scanBtn.click();
                }
                catch (e) {
                    toast(window.api.errText(e), 'error');
                }
                finally {
                    deleting = false;
                }
            });
            page.appendChild(div('card', div('card-title', T('目标目录')), div('form-row', dirIn, pickBtn), div('form-row', scanBtn, delBtn), div('form-row', status), box));
        }
    });
    /* ---------- 系统快捷操作 ---------- */
    register({ i18n: true,
        id: 'quick-ops', name: '系统快捷操作', nameEn: 'Quick Actions', module: MOD, icon: 'zap',
        desc: '锁屏、休眠、重启、关机、清空回收站与剪贴板', descEn: 'Common system actions such as sleep, lock and empty the recycle bin',
        keywords: ['锁屏', '关机', '重启', '休眠'],
        render(page) {
            const actions = [
                [T('立即锁屏'), T('锁屏后需输入密码解锁，继续？'), 'lock', false, 'lock'],
                [T('睡眠'), T('进入睡眠状态，继续？'), 'sleep', false, 'moon'],
                [T('休眠'), T('进入休眠状态（内存写入硬盘），继续？'), 'hibernate', false, 'moon'],
                [T('重启系统'), T('系统将立即重启，未保存数据会丢失！'), 'restart', true, 'refresh'],
                [T('关机'), T('系统将立即关机，未保存数据会丢失！'), 'shutdown', true, 'power']
            ];
            const grid = h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: '12px' } });
            for (const [label, msg, action, danger, iconName] of actions) {
                const b = btn(label, danger ? 'btn-danger-plain' : 'btn-secondary', async () => {
                    if (!(await confirmBox({ title: label, message: msg, danger, okText: T('确认执行') })))
                        return;
                    try {
                        await invoke(Channels.CHANNELS.SYS.POWER, action);
                        toast(T('已执行'), 'success');
                    }
                    catch (e) {
                        toast(window.api.errText(e), 'error');
                    }
                }, iconName);
                b.style.height = '52px';
                grid.appendChild(b);
            }
            page.appendChild(div('card', div('card-title', T('电源操作')), grid));
            page.appendChild(div('card', div('card-title', T('清理操作')), div('form-row', btn(T('清空回收站'), 'btn-danger-plain', async () => {
                if (!(await confirmBox({ title: T('清空回收站'), message: T('确定清空回收站？不可恢复。'), danger: true, okText: T('清空') })))
                    return;
                try {
                    await invoke(Channels.CHANNELS.SYS.RECYCLE_EMPTY);
                    toast(T('已清空'), 'success');
                }
                catch (e) {
                    toast(window.api.errText(e), 'error');
                }
            }, 'trash'), btn(T('清空剪贴板'), 'btn-secondary', async () => {
                try {
                    await invoke(Channels.CHANNELS.CLIP.WRITE_TEXT, '');
                    toast(T('剪贴板已清空'), 'success');
                }
                catch (e) {
                    toast(window.api.errText(e), 'error');
                }
            }, 'clipboard'))));
        }
    });
    /* ---------- 右键菜单管理 ---------- */
    register({ i18n: true,
        id: 'ctxmenu-manage', name: '右键菜单管理', nameEn: 'Context Menu', module: MOD, icon: 'list',
        desc: '管理文件/文件夹右键菜单项，禁用冗余项（可随时恢复）', descEn: 'Add or remove this app in the Explorer right-click menu',
        keywords: ['右键', '菜单', 'context', '清理'],
        render(page) {
            const box = div('');
            const status = h('span', { class: 'field-hint' }, '');
            page.appendChild(div('card', div('card-title', T('说明'), btn(T('刷新'), 'btn-sm btn-secondary', load, 'refresh'), status), div('field-hint', T('列出注册表中的经典右键菜单项。禁用会写入 LegacyDisable 标记（可随时恢复，不删除任何内容）；写入需要管理员权限，普通权限下仅可查看。'))));
            async function load() {
                box.innerHTML = '';
                S.set(status, 'running', T('读取注册表…'));
                try {
                    const groups = await invoke(Channels.CHANNELS.CTXMENU.LIST);
                    const total = groups.reduce((s, g) => s + g.items.length, 0);
                    const disabledN = groups.reduce((s, g) => s + g.items.filter(i => i.disabled).length, 0);
                    S.set(status, 'done', T('共 {v0} 项，{v1} 项已禁用', { v0: total, v1: disabledN }));
                    for (const g of groups) {
                        if (!g.items.length)
                            continue;
                        const card = div('card');
                        card.style.border = '1px solid var(--border-light)';
                        card.appendChild(div('card-title', g.label, h('span', { class: 'tag tag-gray', style: { marginLeft: 'auto' } }, T('{v0} 项', { v0: g.items.length }))));
                        card.appendChild(renderTable({
                            columns: [
                                { key: 'name', title: T('名称'), render: (r) => h('span', { style: { fontWeight: 500 } }, r.name) },
                                { key: 'display', title: T('显示文本'), render: (r) => r.display || h('span', { class: 'field-hint' }, '-') },
                                { key: 'command', title: T('命令 / 处理器'), render: (r) => div('mono', { style: { fontSize: '11px' } }, r.command || '-') },
                                { key: 'state', title: T('状态'), width: '80px', render: (r) => r.disabled ? h('span', { class: 'tag tag-gray' }, T('已禁用')) : h('span', { class: 'tag tag-green' }, T('启用')) },
                                { key: 'act', title: T('操作'), width: '90px', render: (r, td) => {
                                        td.appendChild(r.disabled
                                            ? btn(T('启用'), 'btn-sm btn-text', async () => {
                                                try {
                                                    await invoke(Channels.CHANNELS.CTXMENU.TOGGLE, r, false);
                                                    toast(T('已启用'), 'success');
                                                    opRecord({
                                                        kind: 'ctxmenu', title: T('已启用右键菜单项：{v0}', { v0: r.name }),
                                                        detail: T('可随时在这里撤销回禁用状态'), undoKind: 'ctxmenu-toggle',
                                                        payload: { item: { keyPath: r.keyPath }, disable: true },
                                                    });
                                                    load();
                                                }
                                                catch (e) {
                                                    toast(/access|拒绝/i.test(errTextOf(e)) ? T('需要管理员权限，请以管理员身份运行工具箱') : window.api.errText(e), 'error');
                                                }
                                            })
                                            : btn(T('禁用'), 'btn-sm btn-text', async () => {
                                                try {
                                                    await invoke(Channels.CHANNELS.CTXMENU.TOGGLE, r, true);
                                                    toast(T('已禁用（可恢复）'), 'success');
                                                    opRecord({
                                                        kind: 'ctxmenu', title: T('已禁用右键菜单项：{v0}', { v0: r.name }),
                                                        detail: T('可在「操作记录与撤销」里恢复启用'), undoKind: 'ctxmenu-toggle',
                                                        payload: { item: { keyPath: r.keyPath }, disable: false },
                                                    });
                                                    load();
                                                }
                                                catch (e) {
                                                    toast(/access|拒绝/i.test(errTextOf(e)) ? T('需要管理员权限，请以管理员身份运行工具箱') : window.api.errText(e), 'error');
                                                }
                                            }));
                                    } }
                            ],
                            rows: g.items
                        }));
                        box.appendChild(card);
                    }
                    if (total === 0)
                        box.appendChild(div('empty-tip', T('没有找到可管理的右键菜单项')));
                }
                catch (e) {
                    S.set(status, 'error', '✗ ' + window.api.errText(e));
                }
            }
            page.appendChild(box);
            load();
        }
    });
    /* ---------- Win11 经典右键菜单 ---------- */
    register({ i18n: true,
        id: 'win-classic-menu', name: '经典右键菜单', nameEn: 'Classic Context Menu', module: MOD, icon: 'list',
        desc: '一键切换 Win11 右键菜单为 Win10 经典样式（可随时还原）', descEn: 'Restore the Windows 10 style right-click menu on Windows 11',
        keywords: ['右键', '菜单', '经典', 'win11', 'contextmenu'],
        render(page) {
            const statusLine = h('div', { class: 'field-hint' }, T('检测当前状态…'));
            async function refresh() {
                try {
                    const s = await invoke(Channels.CHANNELS.CTXMENU.CLASSIC_STATUS);
                    statusLine.textContent = s.on ? T('当前：经典菜单（Win10 样式）') : T('当前：Win11 新版菜单');
                }
                catch (e) {
                    statusLine.textContent = T('状态检测失败');
                }
            }
            // 以主进程回写的真实注册表状态为准：不再无条件弹「已切换」，
            // 写失败或被系统拒绝时如实报错，避免又一次假阳性。
            const apply = (on) => invoke(Channels.CHANNELS.CTXMENU.CLASSIC, on, false).then((r) => {
                const nowOn = !!(r && r.on);
                if (nowOn === !!on) {
                    toast(on ? T('已切换为经典菜单') : T('已恢复 Win11 菜单'), 'success');
                    opRecord({
                        kind: 'classic-menu', title: on ? T('已切换为经典右键菜单') : T('已恢复 Win11 右键菜单'),
                        detail: T('可在「操作记录与撤销」里切回'), undoKind: 'classic-menu', payload: { on: !on },
                    });
                }
                else
                    toast(on ? T('切换失败：注册表未写入，请检查权限') : T('恢复失败：注册表项未能清除，请检查权限'), 'error');
                refresh();
            }).catch((e) => toast(window.api.errText(e), 'error'));
            page.appendChild(div('card', div('card-title', T('右键菜单样式')), statusLine, div('form-row', btn(T('切换为经典菜单'), 'btn-primary', async () => {
                if (!(await confirmBox({ title: T('切换经典菜单'), message: T('将注册表写入经典菜单开关，需要重启资源管理器后生效。立即重启资源管理器吗？（不重启也可稍后手动注销/重启系统）'), okText: T('切换并立即生效'), cancelText: T('仅切换，稍后生效') })))
                    return apply(true);
                // 成功/失败必须是互斥的：原来 catch 里弹了错误后又无条件弹「已切换并重启」，
                // 用户会同时看到红色"需要管理员权限"和绿色"已切换"，无法判断到底改没改。
                try {
                    const r = await invoke(Channels.CHANNELS.CTXMENU.CLASSIC, true, true);
                    if (r && r.on) {
                        toast(T('已切换并重启资源管理器'), 'success');
                        opRecord({
                            kind: 'classic-menu', title: T('已切换为经典右键菜单'),
                            detail: T('可在「操作记录与撤销」里切回'), undoKind: 'classic-menu', payload: { on: false },
                        });
                    }
                    else
                        toast(T('切换失败：注册表未写入，请检查权限'), 'error');
                }
                catch (e) {
                    toast(T('切换失败：') + window.api.errText(e), 'error');
                }
                refresh();
            }), btn(T('恢复 Win11 菜单'), 'btn-secondary', async () => {
                await apply(false);
                toast(T('如未立即生效，请重启资源管理器或注销重登'), 'info');
            })), div('field-hint', T('只修改当前用户的注册表项，不删除任何内容，可随时切回 Win11 样式。'))));
            refresh();
        }
    });
    /* ---------- 窗口管理 ---------- */
    register({ i18n: true,
        id: 'window-manager', name: '窗口管理', nameEn: 'Window Manager', module: MOD, icon: 'grid',
        desc: '列出当前所有窗口：置顶/取消置顶、调节透明度、置底', descEn: 'List windows and control topmost, opacity and stacking',
        keywords: ['窗口', '置顶', '透明', '管理', 'topmost'],
        render(page) {
            const listBox = div('');
            const status = h('span', { class: 'field-hint' }, '');
            const refreshBtn = btn(T('刷新'), 'btn-sm btn-secondary', () => load(true), 'refresh');
            async function load(force) {
                listBox.innerHTML = '';
                listBox.appendChild(window.ui.loadingBlock(T('枚举窗口…')));
                try {
                    const rows = await invoke(Channels.CHANNELS.WINMGR.LIST, { force: !!force });
                    listBox.innerHTML = '';
                    S.set(status, 'done', T('{v0} 个窗口', { v0: rows.length }));
                    for (const w of rows) {
                        const row = div('form-row', h('span', { class: 'tag ' + (w.topmost ? 'tag-orange' : 'tag-gray'), style: { width: '52px', justifyContent: 'center' } }, w.topmost ? T('置顶') : T('普通')), h('span', { class: 'mono', style: { width: '110px', fontSize: '11px' } }, w.proc), h('span', { style: { flex: '1', fontSize: '12px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: w.title }, w.title));
                        row.appendChild(btn(w.topmost ? T('取消置顶') : T('置顶'), 'btn-sm btn-text', async () => {
                            try {
                                await invoke(Channels.CHANNELS.WINMGR.TOPMOST, w.hwnd, !w.topmost);
                                toast(T('已') + (w.topmost ? T('取消置顶') : T('置顶')), 'success');
                                load(true);
                            }
                            catch (e) {
                                toast(window.api.errText(e), 'error');
                            }
                        }));
                        const opSel = h('select', { class: 'select', style: { width: '76px', fontSize: '12px' } }, h('option', { value: '' }, T('透明')), h('option', { value: '255' }, '100%'), h('option', { value: '200' }, '80%'), h('option', { value: '150' }, '60%'), h('option', { value: '100' }, '40%'));
                        opSel.addEventListener('change', async () => {
                            if (!opSel.value)
                                return;
                            try {
                                await invoke(Channels.CHANNELS.WINMGR.OPACITY, w.hwnd, +opSel.value);
                                toast(T('透明度已调整'), 'success', 1000);
                            }
                            catch (e) {
                                toast(window.api.errText(e), 'error');
                            }
                        });
                        row.appendChild(opSel);
                        row.appendChild(btn(T('置底'), 'btn-sm btn-text', async () => {
                            try {
                                await invoke(Channels.CHANNELS.WINMGR.BOTTOM, w.hwnd);
                                toast(T('已置底'), 'success', 1000);
                            }
                            catch (e) {
                                toast(window.api.errText(e), 'error');
                            }
                        }));
                        listBox.appendChild(row);
                    }
                }
                catch (e) {
                    listBox.innerHTML = '';
                    listBox.appendChild(div('field-err', '✗ ' + window.api.errText(e)));
                }
            }
            page.appendChild(div('card', div('card-title', T('当前窗口')), div('form-row', refreshBtn, status), listBox, div('field-hint', T('部分窗口（自绘界面、UWP 应用）不接受透明度调整；调回 100% 即可取消透明'))));
            load();
        }
    });
    /* ---------- 服务与电源计划 ---------- */
    register({ i18n: true,
        id: 'services-power', name: '服务与电源', nameEn: 'Services & Power', module: MOD, icon: 'server',
        desc: '查看并启停 Windows 服务（启停需管理员权限），切换电源计划', descEn: 'Manage Windows services and switch power plans',
        keywords: ['服务', 'service', '电源', '计划', 'powercfg'],
        render(page) {
            const svcBox = div('');
            const svcFilter = h('input', { class: 'input input-sm', placeholder: T('按名称过滤服务…'), style: { width: '200px' } });
            const svcStatus = h('span', { class: 'field-hint' }, '');
            let allSvc = [];
            async function loadSvc() {
                svcBox.innerHTML = '';
                S.set(svcStatus, 'running', T('读取中…'));
                svcBox.appendChild(window.ui.loadingBlock(T('读取服务列表…')));
                try {
                    allSvc = await invoke(Channels.CHANNELS.SVC.LIST);
                    S.set(svcStatus, 'done', T('{v0} 个服务', { v0: allSvc.length }));
                    renderSvc();
                }
                catch (e) {
                    S.set(svcStatus, 'error', T('读取失败'));
                    svcBox.innerHTML = '';
                    svcBox.appendChild(div('field-err', '✗ ' + window.api.errText(e)));
                }
            }
            function renderSvc() {
                const q = svcFilter.value.trim().toLowerCase();
                const list = q ? allSvc.filter(s => (s.Name + s.DisplayName).toLowerCase().includes(q)) : allSvc.slice(0, 100);
                svcBox.innerHTML = '';
                svcBox.appendChild(h('div', { class: 'field-hint', style: { marginBottom: '6px' } }, q ? T('匹配 {v0} 个', { v0: list.length }) : T('显示前 100 个（共 {v0}，输入过滤）', { v0: allSvc.length })));
                for (const s of list) {
                    const running = s.Status === 'Running';
                    const row = div('form-row', h('span', { class: 'tag ' + (running ? 'tag-green' : 'tag-gray'), style: { width: '60px', justifyContent: 'center' } }, running ? T('运行') : T('停止')), h('span', { style: { flex: '1', fontSize: '12px' } }, s.DisplayName || s.Name), h('span', { class: 'field-hint mono', style: { fontSize: '11px' } }, s.Name));
                    if (running)
                        row.appendChild(btn(T('停止'), 'btn-sm btn-danger-plain', () => act(s, 'stop')));
                    else
                        row.appendChild(btn(T('启动'), 'btn-sm btn-text', () => act(s, 'start')));
                    svcBox.appendChild(row);
                }
            }
            async function act(s, action) {
                // 停止服务属于破坏性操作：可能让依赖它的程序异常退出、数据写入中断。
                // 服务列表动辄几百条，容易点错行，所以停止前必须确认。
                if (action === 'stop') {
                    const label = s.DisplayName || s.Name;
                    if (!(await confirmBox({
                        title: T('停止 Windows 服务'),
                        message: T('确定停止服务「{v0}」（{v1}）？\n\n停止后，依赖该服务的程序可能异常退出或中断数据写入。', { v0: label, v1: s.Name }),
                        danger: true, okText: T('停止服务')
                    })))
                        return;
                }
                try {
                    await invoke(Channels.CHANNELS.SVC.ACTION, s.Name, action);
                    toast(T('已{v0}：{v1}', { v0: action === 'start' ? T('启动') : T('停止'), v1: s.DisplayName || s.Name }), 'success');
                    loadSvc();
                }
                catch (e) {
                    const msg = (e && typeof e === 'object' && 'message' in e) ? String(e.message || '') : (typeof e === 'string' ? e : '');
                    toast(msg.includes('1060') || msg.includes('访问') || /5$|拒绝/.test(msg) ? T('需要管理员权限：请以管理员身份运行核核工具箱') : window.api.errText(e), 'error');
                }
            }
            svcFilter.addEventListener('input', window.ui.debounce(renderSvc, 150));
            const powerBox = div('');
            async function loadPower() {
                powerBox.innerHTML = '';
                powerBox.appendChild(window.ui.loadingBlock(T('读取电源计划…')));
                try {
                    const plans = await invoke(Channels.CHANNELS.POWER.LIST);
                    powerBox.innerHTML = '';
                    for (const p of plans) {
                        const row = div('form-row', h('span', { class: 'tag ' + (p.active ? 'tag-green' : 'tag-gray'), style: { width: '60px', justifyContent: 'center' } }, p.active ? T('使用中') : T('可用')), h('span', { style: { flex: '1' } }, p.name));
                        if (!p.active)
                            row.appendChild(btn(T('切换'), 'btn-sm btn-text', async () => {
                                // 切电源计划会立刻改变系统功耗策略（如「节能」会让编译/渲染明显变慢），
                                // 属于不易察觉但影响实际工作的改动，切换前确认一次。
                                if (!(await confirmBox({
                                    title: T('切换电源计划'),
                                    message: T('确定切换到「{v0}」？\n\n切换会立即改变系统功耗策略，正在进行的编译、渲染等任务可能明显变慢。', { v0: p.name }),
                                    okText: T('切换')
                                })))
                                    return;
                                try {
                                    await invoke(Channels.CHANNELS.POWER.SET, p.guid);
                                    toast(T('已切换：') + p.name, 'success');
                                    loadPower();
                                }
                                catch (e) {
                                    toast(window.api.errText(e), 'error');
                                }
                            }));
                        powerBox.appendChild(row);
                    }
                }
                catch (e) {
                    powerBox.innerHTML = '';
                    powerBox.appendChild(div('field-err', '✗ ' + window.api.errText(e)));
                }
            }
            page.appendChild(div('card', div('card-title', T('Windows 服务')), div('form-row', btn(T('刷新'), 'btn-sm btn-secondary', loadSvc, 'refresh'), svcFilter, svcStatus), div('field-hint', T('启动/停止服务需要管理员权限运行')), svcBox));
            page.appendChild(div('card', div('card-title', T('电源计划')), powerBox));
            loadSvc();
            loadPower();
        }
    });
    /* ---------- 定时任务 ---------- */
    register({ i18n: true,
        id: 'scheduler', name: '定时任务', nameEn: 'Scheduled Tasks', module: MOD, icon: 'timer',
        desc: '定时关机/重启/睡眠/锁屏/提醒，倒计时精确到秒，可取消', descEn: 'Run a command or notification on a schedule',
        keywords: ['定时', '关机', '重启', '睡眠', '锁屏', '提醒', '倒计时'],
        render(page) {
            const modeSel = h('select', { class: 'select input-sm' }, h('option', { value: 'shutdown' }, T('关机')), h('option', { value: 'restart' }, T('重启')), h('option', { value: 'sleep' }, T('睡眠')), h('option', { value: 'lock' }, T('锁屏')), h('option', { value: 'remind' }, T('提醒我')));
            const minIn = h('input', { type: 'number', class: 'input input-sm', value: '30', min: '1', style: { width: '80px' } });
            const msgIn = h('input', { class: 'input input-sm', placeholder: T('提醒时显示的文字，如「该喝水了」'), style: { flex: '1' } });
            const countdown = h('span', { class: 'tag tag-blue' }, T('未设置'));
            const status = h('span', { class: 'field-hint' }, '');
            let timer = null, targetTs = 0, mode = '';
            let onceId = null;
            let pageShown = true;
            const lcSched = window.registerPageLifecycle
                ? window.registerPageLifecycle('scheduler', {
                    onLeave() {
                        pageShown = false;
                        if (timer) {
                            clearInterval(timer);
                            timer = null;
                        }
                        if (mode === 'remind') {
                            /* 应用内计时：真的停了，如实说 */
                            countdown.textContent = T('已停止（离开页面）');
                            countdown.className = 'tag tag-gray';
                            S.set(status, 'running', T('提醒会在离开页面时停止；若要跨页面提醒请改用「一次性定时」'));
                        }
                        else if (mode) {
                            /* 系统级定时：仍在生效，只是这个页面不再倒数 */
                            countdown.textContent = modeLabel(mode) + T('（已交给系统）');
                            countdown.className = 'tag tag-blue';
                            S.set(status, 'running', modeLabel(mode) + T(' 的计时由系统/主进程负责，切换页面不影响；可点「取消」撤销'));
                        }
                    },
                })
                : null;
            if (!lcSched)
                window.App.onCleanup(() => {
                    pageShown = false;
                    if (timer) {
                        clearInterval(timer);
                        timer = null;
                    }
                    if (mode === 'remind') {
                        /* 应用内计时：真的停了，如实说 */
                        countdown.textContent = T('已停止（离开页面）');
                        countdown.className = 'tag tag-gray';
                        S.set(status, 'running', T('提醒会在离开页面时停止；若要跨页面提醒请改用「一次性定时」'));
                    }
                    else if (mode) {
                        /* 系统级定时：仍在生效，只是这个页面不再倒数 */
                        countdown.textContent = modeLabel(mode) + T('（已交给系统）');
                        countdown.className = 'tag tag-blue';
                        S.set(status, 'running', modeLabel(mode) + T(' 的计时由系统/主进程负责，切换页面不影响；可点「取消」撤销'));
                    }
                });
            if (window.App.onEnter) {
                window.App.onEnter(() => {
                    pageShown = true;
                    try {
                        if (!mode || mode === 'remind')
                            return;
                        if (timer) {
                            clearInterval(timer);
                            timer = null;
                        }
                        if (targetTs - Date.now() <= 0) {
                            mode = '';
                            targetTs = 0;
                            countdown.textContent = T('已触发（已结束）');
                            countdown.className = 'tag tag-green';
                            S.set(status, 'done', T('定时已到点执行完毕'));
                            return;
                        }
                        const label = modeLabel(mode);
                        countdown.textContent = `${label} ${fmtLeft(targetTs - Date.now())}`;
                        countdown.className = 'tag tag-orange';
                        timer = setInterval(() => {
                            const left = targetTs - Date.now();
                            if (left <= 0) {
                                clearInterval(timer ?? undefined);
                                timer = null;
                                countdown.textContent = T('已触发（已结束）');
                                countdown.className = 'tag tag-green';
                                /* 到点清状态机：同 arm 的说明，避免被 cleanup 误描述成"已停止" */
                                mode = '';
                                targetTs = 0;
                                S.set(status, 'done', T('定时已到点执行完毕'));
                            }
                            else {
                                countdown.textContent = `${label} ${fmtLeft(left)}`;
                            }
                        }, 500);
                    }
                    catch (e) { }
                });
            }
            function fmtLeft(ms) {
                const s = Math.max(0, Math.ceil(ms / 1000));
                return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
            }
            const modeLabel = (k) => { const m = { remind: T('提醒'), shutdown: T('关机'), restart: T('重启'), sleep: T('睡眠'), lock: T('锁屏') }; return m[k] || k; };
            function arm(modeKey, secs, fire) {
                if (timer)
                    clearInterval(timer);
                targetTs = Date.now() + secs * 1000;
                mode = modeKey;
                countdown.textContent = `${modeLabel(modeKey)} ${fmtLeft(secs * 1000)}`;
                countdown.className = 'tag tag-orange';
                timer = setInterval(() => {
                    const left = targetTs - Date.now();
                    if (left <= 0) {
                        clearInterval(timer ?? undefined);
                        timer = null;
                        countdown.textContent = T('已触发');
                        countdown.className = 'tag tag-green';
                        mode = '';
                        targetTs = 0;
                        fire();
                    }
                    else
                        countdown.textContent = `${modeLabel(modeKey)} ${fmtLeft(left)}`;
                }, 500);
            }
            function scheduleRemind(mins) {
                arm('remind', mins * 60, () => { try {
                    new Notification(T('核核工具箱 · 定时提醒'), { body: msgIn.value });
                }
                catch (e) { } toast('⏰ ' + msgIn.value, 'info', 5000); });
                S.set(status, 'running', T('将在 {v0} 分钟后提醒', { v0: mins }));
            }
            async function handlePowerArmError(e) {
                const er = (e && typeof e === 'object' ? e : {});
                const msg = window.api.errText ? window.api.errText(e) : er.message || String(e);
                const denied = er.code === 'CAP_DENIED' || /高危功能|已默认关闭/.test(msg);
                if (!denied)
                    return toast(msg, 'error');
                /* 已离开页面就不再弹二级确认框（它会出现在别的工具页上），只留一句提示 */
                if (!pageShown)
                    return toast(msg, 'error', 8000);
                const go = await confirmBox({ title: T('需要先开启「系统电源操作」'),
                    message: msg + T('\n\n是否现在前往设置页开启？开启后即可使用定时关机 / 重启。'), okText: T('去设置开启') });
                const appx = window.App;
                if (go && appx.openSettings)
                    appx.openSettings('danger');
            }
            function handlePowerArmNonZero(runRes, confirmMsg) {
                const code = runRes && typeof runRes.code === 'number' ? runRes.code : 0;
                if (code === 0)
                    return false;
                const detail = (runRes && (runRes.stderr || runRes.stdout)) || '';
                if (!pageShown)
                    return true; // 已离开：不弹错，也不记倒计时
                S.set(status, 'error', T('✗ 排期失败'));
                toast(T('无法安排定时{v0}（shutdown 退出码 {v1}）', { v0: confirmMsg, v1: code }) + (detail ? '：' + String(detail).split(/\r?\n/)[0] : '')
                    + T('。常见原因：已有一个关机/重启计划在排队（先点「取消」），或当前权限不足。'), 'error', 8000);
                return true;
            }
            async function armPowerSchedule(m, mins, confirmMsg) {
                let runRes = null;
                try {
                    runRes = await invoke(Channels.CHANNELS.EXEC.RUN, { cmd: 'shutdown', args: ['/' + (m === 'shutdown' ? 's' : 'r'), '/t', String(mins * 60)], allowNonZero: true });
                }
                catch (e) {
                    await handlePowerArmError(e);
                    return;
                }
                if (handlePowerArmNonZero(runRes, confirmMsg))
                    return;
                if (!pageShown) {
                    mode = m;
                    targetTs = Date.now() + mins * 60 * 1000;
                    return;
                }
                arm(m, mins * 60, () => { });
                S.set(status, 'running', T('系统将在 {v0} 分钟后{v1}（shutdown 计划，可点击取消）', { v0: mins, v1: confirmMsg }));
            }
            async function armOnceAction(m, mins, confirmMsg) {
                try {
                    const r = await invoke(Channels.CHANNELS.SCHED.ONCE_ADD, { action: m === 'sleep' ? 'sleep' : 'lock', minutes: mins });
                    onceId = r && r.item ? r.item.id : null;
                    if (!pageShown) {
                        mode = m;
                        targetTs = Date.now() + mins * 60 * 1000;
                        return;
                    }
                    /* 界面仍显示倒计时，但它只是"展示"，真正的执行在主进程 */
                    arm(m, mins * 60, () => { });
                    const at = new Date(r.item.fireAt);
                    S.set(status, 'running', T('将在 {v0}（{v1}）—— 已交给主进程，切换页面不影响', { v0: minutesLaterText(at), v1: confirmMsg }));
                    loadOnce();
                }
                catch (e) {
                    return toast(window.api.errText(e), 'error');
                }
            }
            async function apply() {
                const mins = Math.max(1, +minIn.value || 1);
                const m = modeSel.value;
                if (m === 'remind') {
                    if (!msgIn.value.trim())
                        return toast(T('请输入提醒内容'), 'warn');
                    scheduleRemind(mins);
                    return;
                }
                const confirmMsg = { shutdown: T('关机'), restart: T('重启'), sleep: T('睡眠'), lock: T('锁屏') }[m] || m;
                if (m === 'shutdown' || m === 'restart') {
                    if (!(await confirmBox({ title: T('定时') + confirmMsg, message: T('{v0} 分钟后执行「{v1}」，确定？（期间可在此取消）', { v0: mins, v1: confirmMsg }), okText: T('确定') })))
                        return;
                    await armPowerSchedule(m, mins, confirmMsg);
                }
                else {
                    if (!(await confirmBox({ title: T('定时') + confirmMsg, message: T('{v0} 分钟后执行「{v1}」？', { v0: mins, v1: confirmMsg }), okText: T('确定') })))
                        return;
                    await armOnceAction(m, mins, confirmMsg);
                }
            }
            /* 「还有多久」的人话表述：只给小时分钟，不给秒 —— 用户设的是分钟级 */
            function minutesLaterText(at) {
                const left = Math.max(0, Math.round((at.getTime() - Date.now()) / 60000));
                const h = Math.floor(left / 60), mm = left % 60;
                return (h ? h + T(' 小时 ') : '') + mm + T(' 分钟后执行');
            }
            function recordAbortCatch(e, isShutdownPlan, failures) {
                const er = (e && typeof e === 'object' ? e : {});
                const msg = (window.api.errText ? window.api.errText(e) : er.message) || String(e);
                const noPlan = er.code === 1116 || /no shutdown was in progress/i.test(er.stderr || er.stdout || (er.message || ''));
                const gated = er.code === 'CAP_DENIED';
                if (noPlan || (gated && !isShutdownPlan))
                    return '';
                if (isShutdownPlan) {
                    failures.push(T('取消防关机计划失败：') + msg);
                    return '';
                }
                return T('未能确认系统关机计划：') + msg;
            }
            async function abortSystemShutdown(isShutdownPlan, failures) {
                let planAborted = false, sideNote = '';
                /* ---- ② 系统关机计划（兜底，总是试一次） ---- */
                try {
                    const r = await invoke(Channels.CHANNELS.EXEC.RUN, { cmd: 'shutdown', args: ['/a'], allowNonZero: true });
                    const code = r && typeof r.code === 'number' ? r.code : 0;
                    planAborted = code === 0;
                    /* 1116 = "没有正在进行的关机"：对"取消"而言就是目标状态，算成功。 */
                    if (code !== 0 && code !== 1116) {
                        const detail = String((r && (r.stderr || r.stdout)) || '').split(/\r?\n/)[0];
                        const msg = T('shutdown /a 退出码 ') + code + (detail ? '（' + detail + '）' : '');
                        if (isShutdownPlan)
                            failures.push(T('取消防关机计划失败：') + msg);
                        else
                            sideNote = T('未能确认系统关机计划：') + msg;
                    }
                }
                catch (e) {
                    sideNote = recordAbortCatch(e, isShutdownPlan, failures);
                }
                return { planAborted, sideNote };
            }
            async function revokeOncePlan(failures) {
                /* ---- ③ 主进程里的一次性睡眠/锁屏：只撤本页建的那条 ---- */
                try {
                    const list = await invoke(Channels.CHANNELS.SCHED.ONCE_LIST);
                    const all = Array.isArray(list) ? list : [];
                    /* onceId 对不上（已被到点消费 / 在列表里手动删过）→ 没有东西要撤，直接算成功 */
                    const targets = onceId ? all.filter((it) => it && it.id === onceId) : all;
                    for (const it of targets) {
                        try {
                            await invoke(Channels.CHANNELS.SCHED.ONCE_REMOVE, it.id);
                        }
                        catch (e) {
                            failures.push(T('撤销「') + (it.action === 'lock' ? T('锁屏') : T('睡眠')) + T('」定时失败：') + window.api.errText(e));
                        }
                    }
                }
                catch (e) {
                    failures.push(T('读取一次性定时列表失败：') + window.api.errText(e));
                }
            }
            function cancelOkText(hadMode, planAborted, isShutdownPlan, sideNote) {
                let ok = T('已取消定时任务');
                if (!hadMode)
                    ok = planAborted ? T('已中止系统里遗留的关机计划') : T('没有正在倒计时的定时，系统里也没有待执行的关机计划');
                else if (isShutdownPlan)
                    ok += planAborted ? T('（系统关机计划已中止）') : T('（系统里已没有待执行的关机计划）');
                if (sideNote)
                    ok += '；' + sideNote + T('，如排过关机请手动运行 shutdown /a');
                return ok;
            }
            function reportCancelFailure(failures, isShutdownPlan, isOncePlan) {
                /* 有失败：不清 mode/targetTs（计划可能仍在），把问题如实摆出来 */
                status.innerHTML = '<span class="status-err">' + T('✗ 取消失败，计划可能仍在生效') + '</span>';
                S.set(status, 'error');
                countdown.className = 'tag tag-red';
                if (isShutdownPlan || isOncePlan) {
                    arm(mode, Math.max(1, Math.ceil((targetTs - Date.now()) / 1000)), () => { });
                    countdown.className = 'tag tag-red';
                }
                else
                    countdown.textContent = T('取消失败');
                /* 明确给出下一步：用户可以重试，或手动执行 shutdown /a */
                toast(T('取消失败：') + failures[0] + (failures.length > 1 ? T('（共 {v0} 项失败）', { v0: failures.length }) : '')
                    + T('\n如仍显示已排期，可手动运行 shutdown /a'), 'error', 10000);
            }
            async function cancel() {
                if (timer) {
                    clearInterval(timer);
                    timer = null;
                }
                /* ---- ① 提醒：纯应用内计时，不发任何 IPC ---- */
                if (mode === 'remind') {
                    mode = '';
                    targetTs = 0;
                    onceId = null;
                    countdown.textContent = T('已取消');
                    countdown.className = 'tag tag-gray';
                    S.set(status, 'cancelled', T('已取消提醒'));
                    return;
                }
                const failures = [];
                const isShutdownPlan = mode === 'shutdown' || mode === 'restart';
                const isOncePlan = mode === 'sleep' || mode === 'lock';
                const { planAborted, sideNote } = await abortSystemShutdown(isShutdownPlan, failures);
                if (isOncePlan)
                    await revokeOncePlan(failures);
                /* ---- ④ 决策：全成功才真正清状态 ---- */
                loadOnce();
                if (!failures.length) {
                    const hadMode = !!mode;
                    mode = '';
                    targetTs = 0;
                    onceId = null;
                    countdown.textContent = T('已取消');
                    countdown.className = 'tag tag-gray';
                    S.set(status, 'cancelled', cancelOkText(hadMode, planAborted, isShutdownPlan, sideNote));
                    return;
                }
                reportCancelFailure(failures, isShutdownPlan, isOncePlan);
            }
            /* 列出主进程里挂着的一次性定时，让用户看得见、能单独删 */
            const onceList = div('');
            async function loadOnce() {
                const list = await invoke(Channels.CHANNELS.SCHED.ONCE_LIST).catch(() => []);
                onceList.innerHTML = '';
                if (!list || !list.length) {
                    onceList.appendChild(div('empty-tip', T('没有挂起的一次性定时')));
                    return;
                }
                for (const it of list) {
                    const at = new Date(it.fireAt);
                    onceList.appendChild(div('form-row', h('span', { class: 'tag tag-orange', style: { width: '48px', justifyContent: 'center' } }, it.action === 'lock' ? T('锁屏') : T('睡眠')), h('span', { style: { flex: '1', fontSize: '12px' } }, `${minutesLaterText(at)}（${at.toLocaleTimeString('zh-CN', { hour12: false })}）`), btn(T('删除'), 'btn-sm btn-text', async () => {
                        await invoke(Channels.CHANNELS.SCHED.ONCE_REMOVE, it.id).catch(() => { });
                        loadOnce();
                    })));
                }
            }
            let unsubOnce = null;
            function bindOnce() {
                if (unsubOnce) {
                    try {
                        unsubOnce();
                    }
                    catch (e) { }
                    unsubOnce = null;
                }
                unsubOnce = window.api.on('sched:once-fired', () => { loadOnce(); }) || null;
            }
            bindOnce();
            /* 【页面生命周期】交给统一接入。 */
            const lcOnce = window.registerPageLifecycle
                ? window.registerPageLifecycle('sched-once', {
                    onLeave() { try {
                        if (unsubOnce)
                            unsubOnce();
                    }
                    catch (e) { } unsubOnce = null; },
                })
                : null;
            if (!lcOnce)
                window.App.onCleanup(() => { try {
                    if (unsubOnce)
                        unsubOnce();
                }
                catch (e) { } unsubOnce = null; });
            if (window.App.onEnter)
                window.App.onEnter(() => { bindOnce(); loadOnce(); });
            page.appendChild(div('card', div('card-title', T('一次性定时')), div('form-row', h('span', { class: 'form-label' }, T('动作')), modeSel, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('分钟')), minIn, msgIn), div('form-row', btn(T('设置'), 'btn-primary', apply, 'timer'), ' ', btn(T('取消'), 'btn-danger-plain', cancel, 'square'), countdown, status), div('field-hint', T('关机/重启走系统 shutdown 计划（关机前弹窗可跳过）；睡眠/锁屏由主进程计时，切换页面、重开应用都仍然生效；提醒在应用内计时，离开页面会停止')), div('field-hint', { style: { marginTop: '6px' } }, T('挂起中的一次性定时：')), onceList));
            loadOnce();
            /* ---- 周期任务（主进程持久化调度，重启应用后依然生效） ---- */
            const rType = h('select', { class: 'select input-sm' }, h('option', { value: 'daily' }, T('每天定时提醒')), h('option', { value: 'loop' }, T('循环提醒（每 N 分钟）')), h('option', { value: 'clean' }, T('每天自动清理本应用临时文件')));
            const rTime = h('input', { type: 'time', class: 'input input-sm', value: '09:00', style: { width: '100px' } });
            const rEvery = h('input', { type: 'number', class: 'input input-sm', value: '60', min: '1', style: { width: '70px' } });
            const rMsg = h('input', { class: 'input input-sm', placeholder: T('提醒时显示的文字（选择「提醒」时必填）'), style: { flex: '1' } });
            const rList = div('');
            const recurringDesc = (s) => s.type === 'daily' ? T('每天 {v0} 提醒：{v1}', { v0: s.hhmm || '', v1: s.message || '' }) : s.type === 'loop' ? T('每 {v0} 分钟提醒：{v1}', { v0: s.everyMin || 0, v1: s.message || T('（循环提醒）') }) : s.type === 'backup' ? T('每天 {v0} 自动备份：{v1} → {v2}', { v0: s.hhmm || '', v1: s.srcDir || '', v2: s.destDir || '' }) : T('每天 {v0} 自动清理本应用临时文件', { v0: s.hhmm || '' });
            const recurringTagClass = (s) => s.type === 'clean' ? 'tag-green' : 'tag-blue';
            const recurringLabel = (s) => s.type === 'clean' ? T('清理') : s.type === 'backup' ? T('备份') : T('提醒');
            async function loadRecurring() {
                const list = await invoke(Channels.CHANNELS.SCHED.LIST).catch(() => []);
                rList.innerHTML = '';
                if (!list.length) {
                    rList.appendChild(div('empty-tip', T('没有周期任务')));
                    return;
                }
                for (const s of list) {
                    const desc = recurringDesc(s);
                    rList.appendChild(div('form-row', h('span', { class: 'tag ' + recurringTagClass(s), style: { width: '48px', justifyContent: 'center' } }, recurringLabel(s)), h('span', { style: { flex: '1', fontSize: '12px' } }, desc), btn(T('删除'), 'btn-sm btn-text', async () => {
                        if (!(await confirmBox({ title: T('删除周期任务'), message: T('删除「{v0}」？删除后需要重新添加。', { v0: desc }), danger: true, okText: T('删除') })))
                            return;
                        await invoke(Channels.CHANNELS.SCHED.REMOVE, s.id);
                        loadRecurring();
                    })));
                }
            }
            const rAddBtn = btn(T('添加周期任务'), 'btn-primary', async () => {
                const t = rType.value;
                const s = { type: t };
                if (t === 'daily') {
                    s.hhmm = rTime.value || '09:00';
                    s.message = rMsg.value.trim();
                    if (!s.message)
                        return toast(T('请输入提醒内容'), 'warn');
                }
                else if (t === 'loop') {
                    s.everyMin = Math.max(1, +rEvery.value || 60);
                    s.message = rMsg.value.trim() || T('循环提醒');
                }
                else {
                    s.hhmm = rTime.value || '03:00';
                    s.message = '';
                }
                try {
                    await invoke(Channels.CHANNELS.SCHED.ADD, s);
                    toast(T('已添加（重启应用后依然生效）'), 'success');
                    rMsg.value = '';
                    loadRecurring();
                }
                catch (e) {
                    toast(window.api.errText(e), 'error');
                }
            });
            const timeWrap = h('span', { class: 'form-inline' }, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('时间')), rTime);
            const everyWrap = h('span', { class: 'form-inline' }, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('间隔')), rEvery);
            const refreshR = () => {
                const isLoop = rType.value === 'loop';
                timeWrap.style.display = isLoop ? 'none' : '';
                everyWrap.style.display = isLoop ? '' : 'none';
            };
            rType.addEventListener('change', refreshR);
            refreshR();
            page.appendChild(div('card', div('card-title', T('周期任务（持久化）')), div('form-row', h('span', { class: 'form-label' }, T('类型')), rType, timeWrap, everyWrap, rMsg), div('form-row', rAddBtn), rList, div('field-hint', T('周期任务由主进程调度并随配置持久化：到点弹系统通知；自动清理只删除本应用自己的临时文件（截图、录制分段、FFmpeg 下载包），不会动系统临时目录里的其他文件'))));
            loadRecurring();
        }
    });
})();
