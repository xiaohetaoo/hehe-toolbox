/* 模块：系统与硬件 —— 磁盘健康与寿命 */
(function () {
    const Channels = window.Channels; // IPC 通道名常量（见 lib/channels.js）
    const { register } = window.Registry;
    const { div, btn, renderTable, fmtBytes, guard } = window.ui;
    const { invoke } = window.api;
    const T = (zh, vars) => (typeof TT === 'function' ? TT('diskhealth', zh, vars) : zh);
    const MOD = 'system';
    const NA = () => T('本机取不到');
    function val(v, unit) {
        if (v == null || (typeof v === 'number' && !Number.isFinite(v)))
            return NA();
        if (typeof v === 'number' && unit)
            return v + ' ' + unit;
        return String(v);
    }
    register({
        id: 'disk-health',
        name: '磁盘健康', nameEn: 'Disk Health',
        module: MOD,
        icon: 'activity', i18n: true,
        desc: '查看磁盘的系统健康状态与寿命读数；本机取不到的项会明确标注，不编造数据', descEn: 'Read SMART status, temperature and health of physical disks',
        keywords: ['磁盘', '健康', 'SMART', '寿命', '温度', '通电', '硬盘', 'SSD', 'smart'],
        render(page) {
            const resultBox = div('');
            page.appendChild(div('card', div('card-title', T('这个工具能告诉你什么')), div('field-hint', T('系统自己怎么看这些磁盘（健康状态、运行状态），以及「如果能读到」的话，厂商上报的温度、通电时长、已用寿命、读写错误。')), div('field-hint', { style: { marginTop: '6px' } }, T('重要：很多机器上根本读不到 SMART 明细 —— SATA 盘需要特定驱动接口、厂商驱动可能拦截读取、外置 USB 盘通常不支持、普通权限也可能被系统策略挡住。这些情况下本工具会明确写「本机取不到」，不会显示 0，也不会给你算一个健康度。没有数据 ≠ 磁盘健康。')), div('field-hint', { style: { marginTop: '6px', color: 'var(--text-2)' } }, T('想知道真实寿命，最可靠的办法是用硬盘厂商自家工具（如三星 Magician、西数 Dashboard）或用管理员权限下的 CrystalDiskInfo。'))));
            /* 【读取的防重入收口】
             * 这一条要起 PowerShell 查每块盘的存储驱动读数，慢且重；
             * 双击「读取磁盘健康」会并发两次，两次结果互相覆盖。
             * 统一走 ui.guard()（并发挡掉、任何出口都复位）。
             * doScanOnce 是函数声明（会被提升），所以 guard 这行能写在按钮前面。 */
            const doScan = guard(doScanOnce);
            const scanBtn = btn(T('读取磁盘健康'), 'btn-primary', doScan, 'search');
            async function doScanOnce() {
                resultBox.innerHTML = '<div class="card"><div class="field-hint">' + T('读取中…') + '</div></div>';
                try {
                    const r = await invoke(Channels.CHANNELS.SYS.DISK_HEALTH, true);
                    if (page.isConnected === false)
                        return;
                    render(r);
                }
                catch (e) {
                    if (page.isConnected === false)
                        return;
                    resultBox.innerHTML = '';
                    resultBox.appendChild(div('card', div('card-title', T('读取失败')), div('field-err', '✗ ' + window.api.errText(e))));
                }
            }
            function appendLimitations(r) {
                if (!r.limitations || !r.limitations.length)
                    return;
                const limCard = div('card');
                limCard.appendChild(div('card-title', h('span', { class: 'tag tag-orange', style: { marginRight: '8px' } }, T('数据可用性'))));
                for (const l of r.limitations) {
                    limCard.appendChild(div('field-hint', { style: { marginTop: '4px' } }, l));
                }
                if (!r.isAdmin) {
                    limCard.appendChild(div('form-row', { style: { marginTop: '8px' } }, h('span', { class: 'field-hint' }, T('想再试一次？用「以管理员身份运行」重启本程序后重新读取。'))));
                }
                resultBox.appendChild(limCard);
            }
            function levelMeta(lv) {
                const map = {
                    ok: { cls: 'tag-green', txt: T('读数正常') },
                    warn: { cls: 'tag-orange', txt: T('值得注意') },
                    bad: { cls: 'tag-red', txt: T('可能有问题') },
                    unknown: { cls: 'tag', txt: T('无法评估') },
                };
                return map[lv] || { cls: 'tag', txt: lv };
            }
            function diskRows(d) {
                return [
                    { k: T('型号'), v: d.model || NA() },
                    { k: T('介质类型'), v: d.mediaType || NA() },
                    { k: T('接口'), v: d.busType || NA() },
                    { k: T('容量'), v: d.size != null ? fmtBytes(d.size) : NA() },
                    { k: T('系统健康状态'), v: d.healthStatus || NA() },
                    { k: T('运行状态'), v: d.operationalStatus || NA() },
                    { k: T('温度'), v: val(d.temperature, '°C') },
                    { k: T('通电时长'), v: d.powerOnHours != null ? T('{h} 小时（约 {d} 天）', { h: d.powerOnHours, d: Math.round(d.powerOnHours / 24) }) : NA() },
                    { k: T('已用寿命'), v: d.wear != null ? d.wear + '%' : NA() },
                    { k: T('累计读错误'), v: val(d.readErrors) },
                    { k: T('累计写错误'), v: val(d.writeErrors) },
                    { k: T('启停次数'), v: val(d.startStop) },
                ];
            }
            function appendVerdict(card, d, lv) {
                if (!d.verdict)
                    return;
                const vBox = div('', {
                    style: {
                        marginTop: '8px', padding: '8px 10px', borderRadius: '6px',
                        /* 【用 --bg-2 而不是那个不存在的 --fill 系列变量】
                         * 整条 background 在计算期失效，结论框背景透明，
                         * 与周边卡片视觉不一致（而且控制台零报错）。详见 test-css-vars。 */
                        background: 'var(--bg-2)',
                        borderLeft: '3px solid ' + ({
                            ok: 'var(--success)', warn: 'var(--warning)', bad: 'var(--danger)',
                            unknown: 'var(--text-3)',
                        }[lv] || 'var(--text-3)'),
                    },
                });
                vBox.appendChild(div('', { style: { fontWeight: 600, fontSize: '13px' } }, T('结论')));
                vBox.appendChild(div('field-hint', { style: { marginTop: '3px' } }, d.verdict.text));
                card.appendChild(vBox);
            }
            function appendEstimate(card, d) {
                if (d.estimate) {
                    const eBox = div('', { style: { marginTop: '8px' } });
                    eBox.appendChild(div('', { style: { fontSize: '13px', fontWeight: 600 } }, T('寿命估算')));
                    eBox.appendChild(div('field-hint', { style: { marginTop: '2px' } }, d.estimate.text));
                    if (d.estimate.caveat) {
                        eBox.appendChild(div('field-hint', { style: { marginTop: '2px', color: 'var(--text-2)' } }, d.estimate.caveat));
                    }
                    card.appendChild(eBox);
                }
                else if (!d.hasSmart) {
                    card.appendChild(div('field-hint', { style: { marginTop: '8px', color: 'var(--text-2)' } }, T('没有寿命估算：本机读不到厂商上报的磨损百分比。任何在此情况下给出的「剩余 X%」都是猜的。')));
                }
                if (d.missingFields && d.missingFields.length) {
                    card.appendChild(div('field-hint', { style: { marginTop: '6px', color: 'var(--text-2)' } }, T('本机取不到：{list}', { list: d.missingFields.join(T('、')) })));
                }
            }
            function appendDiskCard(d) {
                const card = div('card');
                const lv = d.verdict ? d.verdict.level : 'unknown';
                const meta = levelMeta(lv);
                const title = div('card-title');
                title.appendChild(h('span', null, d.model || T('（未知型号）')));
                title.appendChild(h('span', { class: 'tag ' + meta.cls, style: { marginLeft: '8px' } }, meta.txt));
                card.appendChild(title);
                card.appendChild(renderTable({
                    columns: [
                        { key: 'k', title: T('项目'), width: '120px' },
                        { key: 'v', title: T('值'), render: (row) => h('span', { style: { fontSize: '12px', userSelect: 'text' } }, row.v) },
                    ],
                    rows: diskRows(d),
                    rowKey: (row) => row.k,
                    empty: T('无'),
                }));
                appendVerdict(card, d, lv);
                appendEstimate(card, d);
                resultBox.appendChild(card);
            }
            function render(r) {
                resultBox.innerHTML = '';
                if (!r)
                    return;
                appendLimitations(r);
                if (!r.disks || !r.disks.length) {
                    resultBox.appendChild(div('card', div('card-title', T('没有枚举到物理磁盘')), div('field-hint', T('若你能在「磁盘管理」里看到磁盘，可能是存储驱动异常。'))));
                    return;
                }
                for (const d of r.disks)
                    appendDiskCard(d);
            }
            page.appendChild(div('card', div('card-title', T('读取')), div('form-row', scanBtn)));
            page.appendChild(resultBox);
        },
    });
})();
