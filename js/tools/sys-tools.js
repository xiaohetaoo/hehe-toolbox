/* 设计说明与历史注记见 docs/dev-notes/js-tools-sys-tools.md */
/* 模块：系统与硬件 —— 硬件信息 / 监控 / 进程 / 自启 / 磁盘 / 垃圾 / 空目录 / 快捷操作 */
(function () {
    const Channels = window.Channels; // IPC 通道名常量（见 lib/channels.js）
    const { register } = window.Registry;
    const { div, btn, icon, toast, confirmBox, renderTable, fmtBytes, fmtNum, fmtDate, progressEl } = window.ui;
    const { invoke, isDesktop } = window.api;
    const on = window.api.on;
    const S = window.Status; // 状态行语义状态（js/status.js）
    const MOD = 'system';
    const opRecord = (entry) => { try {
        const J = window.OpJournal;
        if (J && J.record)
            J.record(entry);
    }
    catch (e) { /* 记录失败不影响主操作 */ } };
    const errTextOf = (e) => (e && typeof e === 'object' && 'message' in e ? String(e.message || e) : String(e));
    /* ---------- 硬件信息总览 ---------- */
    const T = (zh, vars) => (typeof TT === 'function' ? TT('systools', zh, vars) : zh);
    register({ i18n: true,
        id: 'hw-info', name: '硬件信息总览', nameEn: 'Hardware Info', module: MOD, icon: 'cpu',
        desc: 'CPU、内存、硬盘、显卡、主板、网卡与电池信息', descEn: 'Overview of CPU, memory, GPU, disks and the operating system',
        keywords: ['硬件', 'cpu', '显卡', '主板'],
        render(page) {
            const body = div('');
            body.appendChild(window.ui.loadingBlock(T('读取硬件信息（首次约需 2-3 秒）…')));
            let loadSeq = 0; // 快速连点刷新时丢弃过期加载
            async function batteryRowsOf(info, t) {
                const batRows = [
                    [T('电量'), info.battery.EstimatedChargeRemaining + '%'],
                    [T('状态'), info.battery.BatteryStatus === 2 ? T('接通电源') : T('使用电池')]
                ];
                try {
                    const bat = await invoke(Channels.CHANNELS.SYS.BATTERY_DETAIL);
                    if (t !== loadSeq)
                        return null;
                    if (bat && bat.designCap) {
                        batRows.push([T('设计容量'), bat.designCap + ' mWh']);
                        batRows.push([T('当前满充容量'), bat.fullCap + ' mWh']);
                        batRows.push([T('电池健康度'), h('span', { class: bat.health >= 80 ? 'status-ok' : bat.health >= 60 ? 'status-warn' : 'status-err' }, String(bat.health) + '%').outerHTML]);
                    }
                }
                catch (e) { }
                return batRows;
            }
            async function renderHardwareInfo(info, t) {
                body.appendChild(sectionCard(T('处理器 CPU'), [
                    [T('型号'), info.cpu.Name], [T('物理核心'), info.cpu.NumberOfCores], [T('逻辑核心'), info.cpu.NumberOfLogicalProcessors],
                    [T('基准频率'), info.cpu.MaxClockSpeed ? (info.cpu.MaxClockSpeed + ' MHz') : '-'], [T('当前负载'), info.cpu.LoadPercentage != null ? info.cpu.LoadPercentage + '%' : '-']
                ], 'cpu'));
                body.appendChild(sectionCard(T('内存'), [
                    [T('总容量'), fmtBytes(info.memTotal)], [T('可用'), fmtBytes(info.memFree)],
                    [T('已用'), fmtBytes(info.memTotal - info.memFree) +
                            (info.memTotal > 0 ? `（${((1 - info.memFree / info.memTotal) * 100).toFixed(0)}%）` : '')]
                ], 'monitor'));
                body.appendChild(sectionCard(T('显卡'), info.gpu.map((g) => [g.Name, T('驱动 {v0}', { v0: g.DriverVersion || '-' })]), 'monitor'));
                body.appendChild(sectionCard(T('硬盘'), info.disks.map((d) => [d.Model, d.Size ? fmtBytes(Number(d.Size)) + `（${d.InterfaceType || ''}）` : '-']), 'harddrive'));
                body.appendChild(sectionCard(T('分区'), info.partitions.filter((p) => p.type === 3).map((p) => [p.drive + ' ' + p.label, T('{v0} 总 / {v1} 可用', { v0: fmtBytes(p.size), v1: fmtBytes(p.free) })])));
                body.appendChild(sectionCard(T('主板与 BIOS'), [
                    [T('主板'), `${info.board.Manufacturer || '-'} ${info.board.Product || ''}`],
                    ['BIOS', `${info.bios.Manufacturer || '-'} ${info.bios.SMBIOSBIOSVersion || ''}`]
                ]));
                body.appendChild(sectionCard(T('网卡'), info.nic.map((n) => [n.Name, n.MACAddress || '-'])));
                body.appendChild(sectionCard(T('操作系统'), [
                    [T('系统'), info.os.Caption], [T('版本'), `${info.os.Version} (${info.os.BuildNumber}) ${info.os.OSArchitecture || ''}`],
                    [T('上次启动'), fmtBoot(info.os.LastBootUpTime)],
                    [T('运行时长'), fmtTimeDur(info.uptimeS)]
                ]));
                if (info.battery && info.battery.EstimatedChargeRemaining != null) {
                    const batRows = await batteryRowsOf(info, t);
                    if (!batRows)
                        return;
                    body.appendChild(sectionCard(T('电池'), batRows));
                }
                if (info.temps && info.temps.length) {
                    body.appendChild(sectionCard(T('温度'), info.temps.map((tp) => [tp.name, tp.celsius + ' °C'])));
                }
            }
            async function load(force) {
                const t = ++loadSeq;
                body.innerHTML = '';
                body.appendChild(window.ui.loadingBlock(T('读取硬件信息（首次约需 2-3 秒）…')));
                try {
                    const info = await invoke(Channels.CHANNELS.SYS.HW_INFO, !!force);
                    if (t !== loadSeq)
                        return;
                    body.innerHTML = '';
                    await renderHardwareInfo(info, t);
                    if (t !== loadSeq)
                        return;
                }
                catch (e) {
                    if (t !== loadSeq)
                        return;
                    body.innerHTML = '';
                    body.appendChild(div('field-err', '✗ ' + window.api.errText(e)));
                }
            }
            function fmtTimeDur(s) {
                const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
                return (d ? d + T(' 天 ') : '') + h + T(' 小时 ') + m + T(' 分钟');
            }
            function fmtBoot(v) { return window.SysFormat.fmtBoot(v, fmtDate); }
            function sectionCard(title, pairs, iconName) {
                const card = div('card');
                card.appendChild(div('card-title', null, iconName ? icon(iconName) : null, title));
                card.appendChild(window.ui.kvGrid((pairs.length ? pairs : [['-', '-']])));
                return card;
            }
            page.appendChild(div('card', div('card-title', T('硬件概览')), btn(T('刷新'), 'btn-sm btn-secondary', () => load(true), 'refresh')));
            page.appendChild(body);
            load(false);
        }
    });
    /* ---------- 实时状态监控 ---------- */
    register({ i18n: true,
        id: 'monitor', name: '实时状态监控', nameEn: 'Live Monitor', module: MOD, icon: 'activity',
        desc: 'CPU / 内存实时曲线与磁盘用量，阈值变色提醒', descEn: 'Real-time CPU, memory, disk and network charts',
        keywords: ['监控', 'cpu', '内存', '曲线'],
        render(page) {
            const cpuCanvas = h('canvas', { style: { width: '100%', height: '180px' } });
            const memCanvas = h('canvas', { style: { width: '100%', height: '180px' } });
            const cpuChart = window.ui.lineChart(cpuCanvas, { max: null });
            const memChart = window.ui.lineChart(memCanvas, { max: null });
            const cpuNow = h('div', { class: 'stat-num' }, '--');
            const memNow = h('div', { class: 'stat-num' }, '--');
            const diskBox = div('');
            const cpuHist = [], memHist = [];
            let unsubStats = null;
            function bindStats() {
                if (unsubStats) {
                    try {
                        unsubStats();
                    }
                    catch (e) { }
                    unsubStats = null;
                }
                unsubStats = on('sys:stats', (s) => {
                    cpuHist.push(s.cpu);
                    memHist.push(s.memPct);
                    if (cpuHist.length > 120)
                        cpuHist.shift();
                    if (memHist.length > 120)
                        memHist.shift();
                    cpuNow.textContent = s.cpu.toFixed(1);
                    memNow.textContent = s.memPct.toFixed(1);
                    cpuNow.style.color = s.cpu >= 80 ? 'var(--warning-text)' : 'var(--primary-text)';
                    memNow.style.color = s.memPct >= 80 ? 'var(--warning-text)' : 'var(--primary-text)';
                    cpuChart.draw(cpuHist, {});
                    memChart.draw(memHist, {});
                });
            }
            /* 磁盘信息也抽成函数：复用回来时刷新一次（容量可能已经变了） */
            function loadDisks(force) {
                /* 复用回来要的是「此刻」的容量，而主进程对 HW_INFO 有 60 秒缓存。 */
                return invoke(Channels.CHANNELS.SYS.HW_INFO, !!force).then(info => {
                    diskBox.innerHTML = '';
                    for (const p of info.partitions.filter((x) => x.type === 3 && x.size > 0)) {
                        const usedPct = (1 - p.free / p.size) * 100;
                        diskBox.appendChild(div('form-row', h('span', { class: 'form-label', style: { minWidth: '60px' } }, p.drive), h('div', { class: 'progress', style: { flex: '1' } }, h('div', { class: 'progress-fill', style: { width: usedPct + '%', background: usedPct >= 90 ? 'var(--danger)' : usedPct >= 70 ? 'var(--warning)' : 'var(--primary)' } })), h('span', { class: 'field-hint', style: { width: '180px' } }, `${fmtBytes(p.size - p.free)} / ${fmtBytes(p.size)}（${usedPct.toFixed(0)}%）`)));
                    }
                }).catch((e) => {
                    diskBox.innerHTML = '';
                    diskBox.appendChild(div('field-err', T('✗ 读取磁盘分区失败：') + window.api.errText(e)));
                });
            }
            bindStats();
            loadDisks();
            page.appendChild(div('card', div('card-title', T('CPU 使用率')), h('div', { style: { marginBottom: '8px' } }, cpuNow, h('span', { class: 'stat-unit' }, '%')), cpuCanvas));
            page.appendChild(div('card', div('card-title', T('内存使用率')), h('div', { style: { marginBottom: '8px' } }, memNow, h('span', { class: 'stat-unit' }, '%')), memCanvas));
            page.appendChild(div('card', div('card-title', T('磁盘用量')), diskBox));
            /* 【页面生命周期】交给统一接入（模块缺失时是空壳，但 onLeave 仍执行）。 */
            const lcMonitor = window.registerPageLifecycle
                ? window.registerPageLifecycle('monitor', {
                    onLeave() {
                        if (unsubStats) {
                            try {
                                unsubStats();
                            }
                            catch (e) { }
                            unsubStats = null;
                        }
                    },
                })
                : null;
            if (!lcMonitor)
                window.App.onCleanup(() => {
                    if (unsubStats) {
                        try {
                            unsubStats();
                        }
                        catch (e) { }
                        unsubStats = null;
                    }
                });
            if (window.App.onEnter) {
                window.App.onEnter(() => { bindStats(); loadDisks(true); });
            }
        }
    });
    /* ---------- 进程管理 ---------- */
    register({ i18n: true,
        id: 'process-manager', name: '进程管理', nameEn: 'Process Manager', module: MOD, icon: 'list',
        desc: '进程列表搜索、按资源排序、查看路径、一键结束', descEn: 'List processes with CPU and memory, and end the ones you choose',
        keywords: ['进程', 'task', '结束进程'],
        render(page) {
            const searchIn = h('input', { class: 'input input-sm', placeholder: T('搜索进程名…'), style: { flex: '1' } });
            const box = div('card-slot');
            const status = h('span', { class: 'field-hint' }, '');
            let procs = [], sortKey = 'cpuPct', sortDir = -1;
            async function refresh() {
                S.set(status, 'running', T('加载中…'));
                try {
                    procs = await invoke(Channels.CHANNELS.PROC.LIST);
                    S.set(status, 'done', T('共 {v0} 个进程', { v0: procs.length }));
                    draw();
                }
                catch (e) {
                    S.set(status, 'error', '✗ ' + window.api.errText(e));
                }
            }
            function draw() {
                box.innerHTML = '';
                const q = searchIn.value.trim().toLowerCase();
                let data = q ? procs.filter((p) => p.name.toLowerCase().includes(q)) : [...procs];
                data.sort((a, b) => (Number(b[sortKey] || 0) - Number(a[sortKey] || 0)) * (sortDir === -1 ? 1 : -1));
                const table = renderTable({
                    columns: [
                        { key: 'name', title: T('进程名'), sortable: true, sortVal: (r) => r.name, render: (r) => h('span', { style: { fontWeight: 500 } }, r.name) },
                        { key: 'pid', title: 'PID', width: '80px', sortable: true },
                        { key: 'cpuPct', title: 'CPU%', width: '80px', sortable: true, render: (r) => r.cpuPct != null ? h('span', { class: r.cpuPct > 30 ? 'status-err' : r.cpuPct > 10 ? 'status-warn' : '' }, String(r.cpuPct)) : '-' },
                        { key: 'memKB', title: T('内存'), width: '100px', sortable: true, sortVal: (r) => r.memKB, render: (r) => fmtBytes(r.memKB * 1024) },
                        { key: 'act', title: T('操作'), width: '200px', render: (r, td) => {
                                td.appendChild(btn(T('详情'), 'btn-sm btn-text', async () => {
                                    try {
                                        const d = await invoke(Channels.CHANNELS.PROC.DETAIL, r.pid);
                                        const portNode = (() => {
                                            const total = d.total || 0;
                                            if (!total)
                                                return div('field-hint', T('没有网络连接'));
                                            const lines = [];
                                            for (const c of (d.listening || []).slice(0, 8)) {
                                                lines.push(T('监听 ') + c.proto + ' ' + c.localHost + ':' + c.localPort);
                                            }
                                            for (const c of (d.outgoing || []).slice(0, 8)) {
                                                lines.push(c.proto + ' → ' + c.remoteHost + ':' + c.remotePort + '（' + c.state + '）');
                                            }
                                            if (total > lines.length)
                                                lines.push(T('…还有 ') + (total - lines.length) + T(' 条'));
                                            return div('', ...lines.map((t) => div('', { style: { fontSize: '12px' } }, t)));
                                        })();
                                        const dlg = window.ui.modal({
                                            title: T('进程详情：{v0} ({v1})', { v0: r.name, v1: r.pid }),
                                            body: ((b) => b.appendChild(window.ui.kvGrid([
                                                [T('进程名'), r.name], ['PID', r.pid], [T('内存'), fmtBytes(r.memKB * 1024)],
                                                [T('累计 CPU 时间'), r.cpu != null ? r.cpu.toFixed(2) + ' s' : '-'],
                                                [T('父进程 PID'), d.ppid ? String(d.ppid) : '-'],
                                                [T('可执行路径'), d.path || '-'], [T('命令行'), d.cmdline || '-'],
                                                [T('网络连接') + (d.total ? '（' + d.total + T(' 条）') : ''), portNode]
                                            ]))),
                                            foot: [h('button', { class: 'btn btn-primary', onclick: () => dlg.close() }, T('关闭'))]
                                        });
                                    }
                                    catch (e) {
                                        toast(window.api.errText(e), 'error');
                                    }
                                }));
                                td.appendChild(btn(T('结束'), 'btn-sm btn-danger-plain', async () => {
                                    if (!(await confirmBox({ title: T('结束进程'), message: T('确定结束进程 {v0}（PID {v1}）？未保存的数据可能丢失。', { v0: r.name, v1: r.pid }), danger: true, okText: T('结束') })))
                                        return;
                                    try {
                                        await invoke(Channels.CHANNELS.PROC.KILL, r.pid);
                                        toast(T('已结束'), 'success');
                                        setTimeout(refresh, 500);
                                    }
                                    catch (e) {
                                        toast(window.api.errText(e), 'error');
                                    }
                                }));
                            } }
                    ],
                    rows: data.slice(0, 300),
                    empty: T('无匹配进程')
                });
                box.appendChild(table);
                if (data.length > 300)
                    box.appendChild(div('field-hint', T('共 {v0} 个，显示前 300', { v0: data.length })));
            }
            searchIn.addEventListener('input', window.ui.debounce(draw, 200));
            const refreshBtn = btn(T('刷新'), 'btn-sm btn-secondary', refresh, 'refresh');
            let autoTimer = null;
            const autoSw = window.ui.switchEl(false, (v) => {
                if (v)
                    autoTimer = window.setInterval(refresh, 4000);
                else {
                    if (autoTimer !== null)
                        window.clearInterval(autoTimer);
                    autoTimer = null;
                }
            });
            /* 【页面生命周期】交给统一接入（模块缺失时是空壳，但 onLeave 仍执行）。 */
            const lcAutostart = window.registerPageLifecycle
                ? window.registerPageLifecycle('process-manager', {
                    onLeave() {
                        if (autoTimer !== null) {
                            window.clearInterval(autoTimer);
                            autoTimer = null;
                        }
                        try {
                            autoSw.set(false);
                        }
                        catch (e) { }
                    },
                })
                : null;
            if (!lcAutostart)
                window.App.onCleanup(() => {
                    if (autoTimer !== null) {
                        window.clearInterval(autoTimer);
                        autoTimer = null;
                    }
                    try {
                        autoSw.set(false);
                    }
                    catch (e) { }
                });
            if (window.App.onEnter) {
                window.App.onEnter(() => {
                    if (autoTimer === null) {
                        try {
                            autoSw.set(false);
                        }
                        catch (e) { }
                    }
                });
            }
            page.appendChild(div('card', div('card-title', T('进程列表'), status), div('form-row', searchIn, refreshBtn, h('label', { class: 'field-hint' }, autoSw, T(' 自动刷新(4s)'))), box));
            refresh();
        }
    });
    /* ---------- 开机自启管理 ---------- */
    register({ i18n: true,
        id: 'autostart', name: '开机自启管理', nameEn: 'Startup Apps', module: MOD, icon: 'power',
        desc: '查看注册表自启项（可禁用/删除），并只读汇总启动文件夹、计划任务与自启服务', descEn: 'Manage registry startup entries; read-only view of Startup folders, scheduled tasks and auto services',
        keywords: ['自启', '启动项', '开机', '启动文件夹', '计划任务', '服务'],
        render(page) {
            const tableBox = div('card-slot');
            const disabledBox = div('');
            const status = h('span', { class: 'field-hint' }, '');
            async function load() {
                tableBox.innerHTML = '';
                disabledBox.innerHTML = '';
                S.set(status, 'running', T('读取注册表…'));
                try {
                    const items = await invoke(Channels.CHANNELS.AUTOSTART.LIST);
                    const disabled = await invoke(Channels.CHANNELS.AUTOSTART.DISABLED_LIST);
                    S.set(status, 'done', T('{v0} 个自启项，{v1} 个已禁用', { v0: items.length, v1: disabled.length }));
                    if (!items.length) {
                        tableBox.appendChild(div('empty-tip', T('没有开机自启项')));
                        return;
                    }
                    const table = renderTable({
                        columns: [
                            { key: 'name', title: T('名称'), width: '150px', render: (r) => h('span', { style: { fontWeight: 500 } }, r.name) },
                            { key: 'label', title: T('范围'), width: '90px', render: (r) => h('span', { class: 'tag tag-gray' }, r.label) },
                            { key: 'cmd', title: T('命令'), render: (r) => div('mono', { style: { fontSize: '11px', wordBreak: 'break-all' } }, r.cmd) },
                            { key: 'act', title: T('操作'), width: '220px', render: (r, td) => {
                                    td.appendChild(btn(T('禁用'), 'btn-sm btn-text', async () => {
                                        // 禁用 = 把注册表项移到本应用的备份区（可恢复），但仍是写注册表，
                                        // 列表项多时容易点错，所以也确认一次，并说明如何恢复。
                                        if (!(await confirmBox({
                                            title: T('禁用开机自启'),
                                            message: T('禁用「{v0}」的开机自启？\n\n该自启项会被移到本应用的备份区，之后可在下方「已禁用」列表里恢复启用。', { v0: r.name }),
                                            okText: T('禁用')
                                        })))
                                            return;
                                        try {
                                            await invoke(Channels.CHANNELS.AUTOSTART.DELETE, r, false);
                                            toast(T('已禁用（可恢复）'), 'success');
                                            opRecord({
                                                kind: 'autostart', title: T('已禁用开机自启：{v0}', { v0: r.name }),
                                                detail: T('范围：{v0}；可在「操作记录与撤销」里恢复启用', { v0: r.label }),
                                                undoKind: 'autostart-enable', payload: { item: r },
                                            });
                                            load();
                                        }
                                        catch (e) {
                                            toast(window.api.errText(e), 'error');
                                        }
                                    }));
                                    td.appendChild(btn(T('永久删除'), 'btn-sm btn-danger-plain', async () => {
                                        if (!(await confirmBox({ title: T('永久删除自启项'), message: T('删除「{v0}」的自启注册表项？此操作不可恢复。', { v0: r.name }), danger: true, okText: T('删除') })))
                                            return;
                                        try {
                                            await invoke(Channels.CHANNELS.AUTOSTART.DELETE, r, true);
                                            toast(T('已删除'), 'success');
                                            load();
                                        }
                                        catch (e) {
                                            toast(window.api.errText(e), 'error');
                                        }
                                    }));
                                } }
                        ],
                        rows: items
                    });
                    tableBox.appendChild(table);
                    if (disabled.length) {
                        const dCard = div('card');
                        dCard.appendChild(div('card-title', T('已禁用（可恢复启用）')));
                        for (const d of disabled) {
                            dCard.appendChild(div('form-row', h('span', { style: { flex: '1' } }, d.name), h('span', { class: 'field-hint' }, d.label), btn(T('恢复启用'), 'btn-sm btn-text', async () => {
                                try {
                                    await invoke(Channels.CHANNELS.AUTOSTART.ENABLE, d);
                                    toast(T('已启用'), 'success');
                                    load();
                                }
                                catch (e) {
                                    toast(window.api.errText(e), 'error');
                                }
                            })));
                        }
                        disabledBox.appendChild(dCard);
                    }
                }
                catch (e) {
                    S.set(status, 'error', '✗ ' + window.api.errText(e));
                }
            }
            const extraBox = div('');
            async function loadExtra(force) {
                const AE = Reflect.get(window, 'AutostartExtra');
                if (!AE) {
                    extraBox.innerHTML = '';
                    extraBox.appendChild(div('empty-tip', T('读取失败：') + window.api.errText(new Error('自启来源模块未加载'))));
                    return;
                }
                await AE.loadExtra(extraBox, force, { div, h, btn, toast, invoke, Channels, T, ui: window.ui, errText: window.api.errText });
            }
            page.appendChild(div('card', div('card-title', T('自启项'), btn(T('刷新'), 'btn-sm btn-secondary', () => { load(); loadExtra(true); }, 'refresh')), status, tableBox));
            page.appendChild(disabledBox);
            page.appendChild(extraBox);
            load();
            loadExtra();
        }
    });
    /* ---------- 磁盘空间分析（空间分析器：分区总览 + 大文件 + 逐层下钻） ---------- */
    register({ i18n: true,
        id: 'disk-analyze', name: '磁盘空间分析', nameEn: 'Disk Usage', module: MOD, icon: 'harddrive',
        desc: '扫描目录找出大文件与大文件夹，可逐层下钻（只读，不改动任何文件）', descEn: 'Find large files and folders with level-by-level drill-down (read-only)',
        keywords: ['磁盘', '空间', '大文件', '大文件夹', '下钻', '占用', '分析', 'du'],
        render(page) {
            const dirIn = h('input', { class: 'input', placeholder: T('要分析的目录或分区（如 D:\\）'), style: { flex: '1' } });
            const status = h('span', { class: 'field-hint' }, '');
            const prog = progressEl();
            prog.hide();
            const result = div('');
            let scanRoot = ''; // 本次扫描的根，面包屑从它开始
            let topFiles = []; // 全盘最大文件（scan-tree 的结果）
            let levelSeq = 0; // 快速连点目录时丢弃过期响应
            let busy = false;
            let diskScanSeq = 0;
            const lcDisk = window.registerPageLifecycle
                ? window.registerPageLifecycle('disk-analyze', {
                    onLeave() {
                        diskScanSeq++;
                        try {
                            prog.hide();
                            if (busy) {
                                S.set(status, 'left', T('已离开页面，上一轮分析会在后台收尾'));
                                scanBtn.disabled = true;
                            }
                        }
                        catch (e) { }
                    },
                    onEnter() {
                        diskScanSeq++;
                        try {
                            if (busy) {
                                /* 旧扫描还没结束：按钮先保持禁用，等它的 finally 恢复。 */
                                prog.hide();
                                scanBtn.disabled = true;
                                S.set(status, 'running', T('上一轮分析仍在后台收尾，完成后可重新开始'));
                            }
                            else {
                                prog.hide();
                                scanBtn.disabled = false;
                                if (S.is(status, 'running', 'left')) {
                                    S.set(status, 'cancelled', T('上一次分析已中断，可重新开始'));
                                }
                            }
                        }
                        catch (e) { }
                    },
                })
                : null;
            if (!lcDisk)
                window.App.onCleanup(() => {
                    diskScanSeq++;
                    try {
                        prog.hide();
                        if (busy) {
                            S.set(status, 'left', T('已离开页面，上一轮分析会在后台收尾'));
                            scanBtn.disabled = true;
                        }
                    }
                    catch (e) { }
                });
            if (!lcDisk && window.App.onEnter) {
                window.App.onEnter(() => {
                    diskScanSeq++;
                    try {
                        if (busy) {
                            /* 旧扫描还没结束：按钮先保持禁用，等它的 finally 恢复。 */
                            prog.hide();
                            scanBtn.disabled = true;
                            S.set(status, 'running', T('上一轮分析仍在后台收尾，完成后可重新开始'));
                        }
                        else {
                            prog.hide();
                            scanBtn.disabled = false;
                            if (S.is(status, 'running', 'left')) {
                                S.set(status, 'cancelled', T('上一次分析已中断，可重新开始'));
                            }
                        }
                    }
                    catch (e) { }
                });
            }
            const pickBtn = btn(T('选择目录'), 'btn-secondary btn-sm', async () => {
                try {
                    const d = await invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: ['openDirectory'] });
                    if (d && d[0] && page.isConnected !== false) {
                        dirIn.value = d[0];
                        scan();
                    }
                }
                catch (e) {
                    if (dirIn.isConnected)
                        toast(T('打开目录选择框失败：') + errTextOf(e), 'error');
                }
            });
            async function scan() {
                const dir = dirIn.value.trim();
                if (!dir)
                    return toast(T('请先选择目录'), 'warn');
                if (busy)
                    return toast(T('正在分析，请稍候'), 'warn');
                const runToken = ++diskScanSeq;
                busy = true;
                scanBtn.disabled = true;
                result.innerHTML = '';
                prog.show();
                S.set(status, 'running', T('扫描中…'));
                const unsub = on('job:progress', (d) => {
                    /* 旧一趟的进度不能写进新一趟：页面保活复用后序号会变。 */
                    if (runToken !== diskScanSeq)
                        return;
                    if (d.kind === 'scan')
                        S.set(status, 'running', T('已扫描 {v0} 个文件，{v1}', { v0: fmtNum(d.files || 0), v1: fmtBytes(d.size || 0) }));
                });
                try {
                    const r = await invoke(Channels.CHANNELS.FS.SCAN_TREE, dir, {});
                    if (runToken !== diskScanSeq)
                        return; // 页面已离开，结果不写回
                    scanRoot = r.root;
                    topFiles = r.topFiles || [];
                    S.set(status, 'done', T('完成：{v0} 个文件 / {v1} 个文件夹 / 总计 {v2}', { v0: fmtNum(r.files), v1: fmtNum(r.dirCount), v2: fmtBytes(r.totalSize) }));
                    try {
                        unsub();
                    }
                    catch (e) { }
                    await openDir(r.root);
                }
                catch (e) {
                    if (runToken !== diskScanSeq)
                        return;
                    S.set(status, 'error', '✗ ' + window.api.errText(e));
                }
                finally {
                    try {
                        prog.hide();
                        busy = false;
                        scanBtn.disabled = false;
                        if (runToken !== diskScanSeq && S.is(status, 'running')) {
                            S.set(status, 'done', T('上一轮分析已完成，可重新开始'));
                        }
                    }
                    catch (e) { }
                    unsub();
                }
            }
            function breadcrumb(dir) {
                const box = div('form-row');
                box.style.flexWrap = 'wrap';
                box.style.gap = '4px';
                const chain = [];
                let cur = dir;
                while (cur && cur.length >= scanRoot.length) {
                    chain.unshift(cur);
                    if (cur === scanRoot)
                        break;
                    const parent = window.PathText.dirname(cur);
                    if (!parent || parent === cur)
                        break;
                    cur = parent;
                }
                if (!chain.length)
                    chain.push(dir);
                chain.forEach((p, i) => {
                    if (i)
                        box.appendChild(h('span', { class: 'field-hint' }, '›'));
                    const isLast = i === chain.length - 1;
                    const label = p === scanRoot ? p : (p.split(/[\\/]/).pop() || p);
                    if (isLast)
                        box.appendChild(h('span', { style: { fontWeight: 600, wordBreak: 'break-all' } }, label));
                    else
                        box.appendChild(btn(label, 'btn-sm btn-text', () => openDir(p)));
                });
                /* 上一级：扫描根已经是顶了，再往上是盘符根，没有可分析的意义 */
                if (dir !== scanRoot) {
                    box.appendChild(btn(T('上一级'), 'btn-sm btn-secondary', () => {
                        const parent = window.PathText.dirname(dir);
                        if (parent && parent !== dir && parent.length >= scanRoot.length)
                            openDir(parent);
                    }, 'arrow-left'));
                }
                return div('card', box, volumeEl);
            }
            /* 分区容量条：statfs 取不到时如实说「取不到」，不画假百分比 */
            const volumeEl = h('div', { class: 'field-hint' }, '');
            function paintVolume(volume) {
                if (!volume || !((volume.total || 0) > 0)) {
                    volumeEl.textContent = T('分区容量：取不到（不影响目录统计）');
                    return;
                }
                const total = volume.total || 0, free = volume.free || 0;
                const used = Math.max(0, total - free);
                const pct = Math.round(used / total * 100);
                volumeEl.textContent = T('分区：已用 {v0} / 共 {v1}（{v2}%），剩余 {v3}', { v0: fmtBytes(used), v1: fmtBytes(total), v2: pct, v3: fmtBytes(free) });
            }
            /* 逐层展示当前目录的直接子项 */
            function dirChildRow(it, maxSize) {
                const pct = maxSize ? Math.max(1, it.size / maxSize * 100) : 0;
                return div('form-row', icon(it.isDir ? 'folder' : 'file'), h('span', { class: 'mono', style: { flex: '1', wordBreak: 'break-all', fontWeight: it.isDir ? 500 : 400 } }, it.name), h('div', { class: 'progress', style: { width: '120px' } }, h('div', { class: 'progress-fill', style: { width: pct + '%' } })), h('span', { class: 'mono', style: { width: '88px', textAlign: 'right', fontSize: '12px' } }, fmtBytes(it.size)), h('span', { class: 'field-hint', style: { width: '66px', textAlign: 'right' } }, fmtNum(it.files) + T(' 个')), it.isDir ? btn(T('进入'), 'btn-sm btn-text', () => openDir(it.path), 'chev-right')
                    : btn(T('定位'), 'btn-sm btn-text', () => invoke(Channels.CHANNELS.FS.SHOW_ITEM, it.path)
                        .catch((e) => toast(T('无法定位：') + window.api.errText(e), 'error')), 'eye'));
            }
            function topFilesCard() {
                if (!topFiles.length)
                    return null;
                const c = div('card', div('card-title', T('全盘最大文件 TOP {v0}', { v0: Math.min(20, topFiles.length) })));
                const maxF = topFiles[0] ? topFiles[0].size : 1;
                for (const f of topFiles.slice(0, 20)) {
                    c.appendChild(div('form-row', h('div', { class: 'progress', style: { flex: '1', height: '10px' } }, h('div', { class: 'progress-fill', style: { width: (f.size / maxF * 100) + '%' } })), h('span', { class: 'mono', style: { width: '70px', fontSize: '12px', textAlign: 'right' } }, fmtBytes(f.size)), btn(T('定位'), 'btn-sm btn-text', () => invoke(Channels.CHANNELS.FS.SHOW_ITEM, f.path)
                        .catch((e) => toast(T('无法定位：') + window.api.errText(e), 'error')), 'eye')));
                    c.appendChild(div('mono', { style: { fontSize: '11px', color: 'var(--text-3)', marginTop: '-6px', marginBottom: '6px', wordBreak: 'break-all' } }, f.path));
                }
                return c;
            }
            async function openDir(dir) {
                const seq = ++levelSeq;
                result.innerHTML = '';
                result.appendChild(window.ui.loadingBlock(T('统计「') + dir + T('」的直接子项…')));
                let r;
                try {
                    r = await invoke(Channels.CHANNELS.FS.DIR_CHILDREN, dir);
                }
                catch (e) {
                    if (seq === levelSeq) {
                        result.innerHTML = '';
                        result.appendChild(div('empty-tip', T('无法读取：') + window.api.errText(e)));
                    }
                    return;
                }
                if (seq !== levelSeq)
                    return;
                result.innerHTML = '';
                paintVolume(r.volume);
                result.appendChild(breadcrumb(r.dir));
                const rows = r.children || [];
                const maxSize = rows.length ? rows[0].size : 1;
                const card = div('card', div('card-title', T('当前目录'), h('span', { class: 'field-hint' }, fmtBytes(r.totalSize) + ' · ' + rows.length + T(' 项'))));
                if (!rows.length)
                    card.appendChild(div('empty-tip', T('这个目录是空的')));
                for (const it of rows)
                    card.appendChild(dirChildRow(it, maxSize));
                if (r.truncated)
                    card.appendChild(div('field-hint', T('子项太多，只显示体积最大的前 ') + rows.length + T(' 项')));
                result.appendChild(card);
                const topCard = topFilesCard();
                if (topCard)
                    result.appendChild(topCard);
            }
            const scanBtn = btn(T('开始分析'), 'btn-primary', scan);
            page.appendChild(div('card', div('card-title', T('分析目标')), div('form-row', dirIn, pickBtn), div('form-row', scanBtn, prog.el, status), div('field-hint', T('只读扫描，不会修改或删除任何文件。下钻按层统计，体积大的目录首次进入需要等几秒。'))));
            page.appendChild(result);
        }
    });
    /* ---------- 垃圾清理 ---------- */
    register({ i18n: true,
        id: 'junk-clean', name: '垃圾清理', nameEn: 'Junk Cleanup', module: MOD, icon: 'trash',
        desc: '扫描临时文件、缓存、安装包与系统日志，勾选后一键清理（含回收站；本应用临时文件 24 小时内保留）', descEn: 'Scan temp files, caches, installers and system logs, then clean selected ones (incl. Recycle Bin; own temp files newer than 24h are kept)',
        keywords: ['垃圾', '清理', '缓存', '临时文件', '安装包', '更新缓存', '日志'],
        render(page) {
            const box = div('card-slot');
            const status = h('span', { class: 'field-hint' }, '');
            let items = [];
            const scanBtn = btn(T('开始扫描'), 'btn-primary', async () => {
                if (!isDesktop)
                    return toast(T('桌面端可用'), 'warn');
                box.innerHTML = '';
                S.set(status, 'running', T('扫描中…'));
                scanBtn.disabled = true;
                cleanBtn.disabled = true;
                try {
                    items = await invoke(Channels.CHANNELS.FS.SCAN_JUNK);
                    S.set(status, 'done', items.length ? T('发现 {v0} 类可清理项', { v0: items.length }) : T('很干净，没有发现可清理项 ✓'));
                    draw();
                }
                catch (e) {
                    S.set(status, 'error', '✗ ' + window.api.errText(e));
                }
                finally {
                    scanBtn.disabled = false;
                    cleanBtn.disabled = false;
                }
            });
            function draw() {
                box.innerHTML = '';
                for (const it of items) {
                    const cb = h('input', { type: 'checkbox', class: 'checkbox', checked: !it.defaultOff, dataset: { id: it.id } });
                    const meta = div('');
                    if (it.hint)
                        meta.appendChild(h('div', { class: 'field-hint', style: { fontSize: '11px' } }, it.hint));
                    box.appendChild(div('form-row', cb, div('', h('div', null, h('b', null, it.label)), h('div', { class: 'field-hint mono', style: { fontSize: '11px' } }, it.path), meta), it.needsAdmin ? h('span', { class: 'tag tag-orange', style: { marginLeft: 'auto' } }, T('需要管理员')) : null, h('span', { class: 'tag tag-blue', style: { marginLeft: it.needsAdmin ? '6px' : 'auto' } }, fmtBytes(it.size) + (it.sizeTruncated ? T('（未完全统计）') : '')), h('span', { class: 'field-hint', style: { width: '80px', textAlign: 'right' } }, it.files + T(' 个文件'))));
                }
            }
            const cleanBtn = btn(T('清理勾选项'), 'btn-danger', async () => {
                cleanBtn.disabled = true;
                scanBtn.disabled = true;
                const selected = items.filter(it => box.querySelector(`input[data-id="${it.id}"]`)?.checked);
                if (!selected.length) {
                    cleanBtn.disabled = false;
                    scanBtn.disabled = false;
                    return toast(T('请先扫描并勾选'), 'warn');
                }
                const total = selected.reduce((s, i) => s + i.size, 0);
                if (!(await confirmBox({ title: T('清理垃圾文件'), message: T('将永久删除 {v0} 类共约 {v1} 的文件（不进回收站），确定继续？', { v0: selected.length, v1: fmtBytes(total) }), danger: true, okText: T('清理') }))) {
                    cleanBtn.disabled = false;
                    scanBtn.disabled = false;
                    return;
                }
                try {
                    const targets = selected.flatMap(i => i.targets);
                    const r = await invoke(Channels.CHANNELS.FS.CLEAN_JUNK, targets, true);
                    /* 有失败时不能报成功：用户会以为都清掉了（主进程会拒绝不在扫描结果内的路径）。 */
                    const nErr = (r.errors || []).length;
                    if (nErr)
                        toast(T('已清理 {v0}{v1}，{v2} 项未能清理：', { v0: fmtBytes(r.bytes), v1: r.sizeTruncated ? T('（实际可能更多）') : '', v2: nErr }) + (r.errors || []).slice(0, 3).join('；'), 'warn', 6000);
                    else
                        toast(T('已清理 {v0}{v1}', { v0: fmtBytes(r.bytes), v1: r.sizeTruncated ? T('（实际可能更多）') : '' }), 'success');
                    cleanBtn.disabled = false;
                    scanBtn.disabled = false;
                    scanBtn.click();
                }
                catch (e) {
                    cleanBtn.disabled = false;
                    scanBtn.disabled = false;
                    toast(window.api.errText(e), 'error');
                }
            }, 'refresh');
            const rbBtn = btn(T('清空回收站'), 'btn-danger-plain', async () => {
                if (!(await confirmBox({ title: T('清空回收站'), message: T('确定清空系统回收站？此操作不可恢复。'), danger: true, okText: T('清空') })))
                    return;
                try {
                    await invoke(Channels.CHANNELS.SYS.RECYCLE_EMPTY);
                    toast(T('回收站已清空'), 'success');
                }
                catch (e) {
                    toast(window.api.errText(e), 'error');
                }
            });
            page.appendChild(div('card', div('card-title', T('扫描与清理')), div('form-row', scanBtn, cleanBtn, rbBtn), div('form-row', status), box));
        }
    });
    /* ---------- 系统还原点 ---------- */
    register({ i18n: true,
        id: 'restore-points', name: '系统还原点', nameEn: 'Restore Points', module: MOD, icon: 'clock',
        desc: '查看、创建与清理系统还原点（删除不可恢复，需开启高危能力）', descEn: 'List, create and clean Windows restore points',
        keywords: ['还原点', '系统还原', '卷影副本', 'rstrui', 'restore'],
        render(page) {
            const status = h('span', { class: 'field-hint' }, '');
            const storageEl = div('field-hint', '');
            const box = div('card-slot');
            const descIn = h('input', { class: 'input input-sm', value: T('核核工具箱手动还原点'), maxlength: '100', style: { flex: '1' } });
            let points = [];
            let rstrui = '';
            async function load(force) {
                S.set(status, 'running', T('读取中…'));
                try {
                    const r = await invoke(Channels.CHANNELS.SYS.RESTORE_LIST, { force: !!force });
                    points = r.points || [];
                    rstrui = r.rstrui || '';
                    if (r.note)
                        S.set(status, 'done', r.note);
                    else
                        S.set(status, 'done', points.length
                            ? T('{v0} 个还原点（系统盘 {v1}）', { v0: points.length, v1: r.systemDrive || '?' })
                            : T('没有还原点（可能系统保护未启用，或从未创建过）'));
                    /* 存储占用单独取：它需要管理员，取不到也要如实说 */
                    let st = null;
                    try {
                        st = await invoke(Channels.CHANNELS.SYS.RESTORE_STORAGE, { force: !!force });
                    }
                    catch (e) {
                        st = null;
                    }
                    if (st && st.storage) {
                        const s = st.storage;
                        storageEl.textContent = T('卷影存储：已用 ') + fmtBytes(s.used || 0)
                            + (s.max ? T(' / 上限 ') + fmtBytes(s.max) + (s.pct != null ? `（${s.pct}%）` : '') : T(' / 上限未知'));
                    }
                    else {
                        storageEl.textContent = T('卷影存储占用：取不到') + (st && st.note ? '（' + st.note + '）' : T('（需要管理员）'));
                    }
                    draw();
                }
                catch (e) {
                    S.set(status, 'error', '✗ ' + window.api.errText(e));
                }
            }
            function draw() {
                box.innerHTML = '';
                if (!points.length) {
                    box.appendChild(div('empty-tip', T('没有可显示的还原点')));
                    return;
                }
                box.appendChild(renderTable({
                    columns: [
                        { key: 'time', title: T('创建时间'), width: '170px', render: (p) => h('span', { class: 'mono', style: { fontSize: '12px' } }, p.time ? fmtDate(p.time, true) : T('未知')) },
                        { key: 'seq', title: T('序号'), width: '70px', render: (p) => h('span', { class: 'mono' }, String(p.seq || '')) },
                        { key: 'desc', title: T('描述'), render: (p) => h('span', null, p.description || T('（无描述）')) },
                    ],
                    rows: points,
                }));
            }
            const createBtn = btn(T('创建还原点'), 'btn-primary', async () => {
                if (!(await confirmBox({ title: T('创建还原点'), message: T('将用描述「{v0}」创建一个系统还原点。\n\n创建需要系统保护已开启，且可能耗时十几秒。', { v0: descIn.value.trim() || T('核核工具箱手动还原点') }), okText: T('创建') })))
                    return;
                try {
                    await invoke(Channels.CHANNELS.SYS.RESTORE_CREATE, descIn.value);
                    toast(T('已创建还原点'), 'success');
                    load(true);
                }
                catch (e) {
                    toast(window.api.errText(e), 'error', 8000);
                }
            }, 'plus');
            const enableBtn = btn(T('启用系统保护'), 'btn-secondary', async () => {
                if (!(await confirmBox({ title: T('启用系统保护'), message: T('将为系统盘启用系统保护。\n\n这会占用一部分磁盘空间（Windows 默认上限约为该盘的 10%）。'), okText: T('启用') })))
                    return;
                try {
                    await invoke(Channels.CHANNELS.SYS.RESTORE_ENABLE);
                    toast(T('已启用系统保护'), 'success');
                    load(true);
                }
                catch (e) {
                    toast(window.api.errText(e), 'error', 8000);
                }
            }, 'shield');
            const openBtn = btn(T('打开系统还原'), 'btn-secondary', () => {
                if (rstrui)
                    invoke(Channels.CHANNELS.FS.OPEN_PATH, rstrui).catch((e) => toast(window.api.errText(e), 'error'));
                else
                    toast(T('本机没有找到系统还原程序（rstrui.exe）。可在开始菜单搜索「创建还原点」或运行 systempropertiesprotection'), 'warn', 8000);
            }, 'external');
            const delOldBtn = btn(T('删除最旧的还原点'), 'btn-danger-plain', async () => {
                if (!(await confirmBox({ title: T('删除最旧的还原点'), message: T('将删除系统中最早的卷影副本（还原点）。\n\n删除后无法恢复。确定继续？'), danger: true, okText: T('删除') })))
                    return;
                try {
                    await invoke(Channels.CHANNELS.SYS.RESTORE_DELETE, 'oldest');
                    toast(T('已删除最旧的还原点'), 'success');
                    load(true);
                }
                catch (e) {
                    toast(window.api.errText(e), 'error', 8000);
                }
            }, 'trash');
            const delAllBtn = btn(T('删除全部还原点'), 'btn-danger', async () => {
                if (!(await confirmBox({
                    title: T('删除全部还原点'),
                    message: T('将删除系统盘上「全部卷影副本」：系统还原点、部分备份软件与「文件历史」的副本都可能在其中，且不可恢复。\n\n确定要继续吗？'),
                    danger: true, okText: T('全部删除')
                })))
                    return;
                try {
                    await invoke(Channels.CHANNELS.SYS.RESTORE_DELETE, 'all');
                    toast(T('已删除全部还原点'), 'success');
                    load(true);
                }
                catch (e) {
                    toast(window.api.errText(e), 'error', 8000);
                }
            }, 'trash');
            page.appendChild(div('card', div('card-title', T('系统还原点'), btn(T('刷新'), 'btn-sm btn-secondary', () => load(true), 'refresh')), div('form-row', descIn, createBtn, enableBtn, openBtn), div('form-row', delOldBtn, delAllBtn), status, storageEl, div('field-hint', T('说明：列表与创建需要系统保护已开启；删除卷影副本需要管理员权限，且会清除该卷上的其它卷影副本。')), box));
            load();
        }
    });
    /* ---------- 空目录批量清理 ---------- */
})();
