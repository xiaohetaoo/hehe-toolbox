/* 模块：网络运维 —— 网络信息 / Ping / 路由追踪 / 端口 / Hosts / 测速 */
(function () {
    const Channels = window.Channels; // IPC 通道名常量（见 lib/channels.js）
    const { register } = window.Registry;
    const { escapeHtml, div, btn, toast, copyText, renderTable } = window.ui;
    const { invoke, isDesktop } = window.api;
    const on = window.api.on;
    const errMsg = (e) => (window.NetError ? window.NetError.text(e) : (e instanceof Error ? e.message : String(e)));
    const MOD = 'net';
    const T = (zh, vars) => (typeof TT === 'function' ? TT('nettools', zh, vars) : zh);
    register({ i18n: true,
        id: 'net-info', name: '网络信息查询', nameEn: 'Network Info', module: MOD, icon: 'globe',
        desc: '内网 IP、网关、DNS、MAC、DHCP 与公网 IP 查询', descEn: 'List adapters, IPs, gateways and public IP',
        keywords: ['ip', '网络', 'dns', 'mac', '网关', '网络修复', '体检'],
        render(page) {
            const result = div('');
            result.appendChild(window.ui.loadingBlock(T('读取网络配置…')));
            let lastIfaces = null;
            const diagBox = div('');
            const pubBtn = btn(T('查询公网 IP（联网）'), 'btn-secondary btn-sm', async () => {
                pubEl.textContent = T('查询中…');
                try {
                    const r = await invoke(Channels.CHANNELS.NET.PUBLIC_IP);
                    pubEl.textContent = r.ip;
                }
                /* 【不能用 e.message】fetch 失败时它恒为 "fetch failed"（实测），
                 * 真正的原因在 e.cause.code 里。用户看到中文界面里一句英文，
                 * 既不知道是 DNS 还是端口，也不知道下一步做什么。 */
                catch (e) {
                    pubEl.textContent = '✗ ' + errMsg(e);
                }
            });
            const pubEl = h('span', { class: 'mono', style: { userSelect: 'text' } }, '-');
            invoke(Channels.CHANNELS.NET.INTERFACES).then(r => {
                lastIfaces = r;
                result.innerHTML = '';
                const card = div('card', div('card-title', T('本机网络配置')));
                card.appendChild(window.ui.kvGrid([[T('主机名'), r.hostname]]));
                for (const a of r.adapters) {
                    if (!a.ipv4.length && !a.mac)
                        continue;
                    card.appendChild(div('card-title', icon('wifi'), a.name || T('适配器')));
                    card.appendChild(window.ui.kvGrid([
                        [T('状态'), a.status || '-'],
                        [T('IPv4 地址'), a.ipv4.join(', ') || '-'],
                        [T('默认网关'), a.gateway.join(', ') || '-'],
                        [T('DNS 服务器'), a.dns.join(', ') || '-'],
                        [T('DHCP 服务器'), a.dhcp || a.dhcpEnabled || '-'],
                        [T('MAC 地址'), a.mac || '-']
                    ]));
                }
                result.appendChild(card);
            }).catch(e => {
                /* 读网卡失败通常是 PowerShell/ipconfig 层的问题，原文可能是英文；
                 * NetError 认不出时会把原文附在建议里，至少不会只剩一句"失败"。 */
                result.innerHTML = `<div class="field-err">${escapeHtml(errMsg(e))}</div>`;
            });
            function icon(n) { const t = document.createElement('span'); const fn = Reflect.get(window, 'iconSvg'); t.innerHTML = fn(n); return t.firstChild || document.createTextNode(''); }
            async function runDiag() {
                const ND = Reflect.get(window, 'NetDiagnose');
                if (!ND) {
                    toast(T('诊断模块没有加载成功，请重启后再试'), 'error');
                    return;
                }
                if (diagBtn.disabled)
                    return;
                diagBtn.disabled = true;
                diagBox.innerHTML = '';
                diagBox.appendChild(window.ui.loadingBlock(T('正在检查网络连通性…')));
                let res;
                try {
                    const [ifaces, p1, p2] = await Promise.all([
                        invoke(Channels.CHANNELS.NET.INTERFACES).catch(() => lastIfaces || { adapters: [] }),
                        invoke(Channels.CHANNELS.NET.TCP_TEST, '223.5.5.5', 53, 2500).catch(() => ({ open: false })),
                        invoke(Channels.CHANNELS.NET.TCP_TEST, '1.1.1.1', 443, 2500).catch(() => ({ open: false })),
                    ]);
                    lastIfaces = ifaces || lastIfaces || { adapters: [] };
                    res = ND.summarize(lastIfaces, [p1, p2]);
                }
                catch (e) {
                    res = ND.summarize(lastIfaces || { adapters: [] }, [{ open: false }, { open: false }]);
                }
                finally {
                    diagBtn.disabled = false;
                }
                diagBox.innerHTML = '';
                const card = div('card');
                card.appendChild(div('card-title', T('网络体检结果'), h('span', { class: res.level === 'ok' ? 'tag tag-green' : (res.level === 'warn' ? 'tag tag-orange' : 'tag tag-red'), style: { marginLeft: 'auto' } }, res.level === 'ok' ? T('基本正常') : (res.level === 'warn' ? T('有需要注意的项目') : T('可能上不了网')))));
                const issueText = {
                    NO_ADAPTER: T('没有检测到可用的网络适配器，请检查网线、WiFi 开关或网卡驱动'),
                    NO_IPV4: T('没有拿到 IPv4 地址，可能是路由器 DHCP 没有分配成功，可尝试重新连接网络'),
                    NO_GATEWAY: T('没有默认网关，通常说明电脑还没连上路由器'),
                    NO_DNS: T('没有配置 DNS 服务器，网页可能打不开；可先刷新 DNS 缓存，仍不行再检查 DNS 设置'),
                    NO_INTERNET: T('外网连通测试失败，请检查路由器或宽带；也可以先刷新 DNS 缓存再试'),
                };
                if (!res.issues.length)
                    card.appendChild(div('field-hint', T('网络基本正常：有网卡/IP/网关/DNS，外网探针可达。')));
                for (const code of res.issues)
                    card.appendChild(div('form-row', h('span', { class: 'tag tag-orange' }, code), h('span', null, issueText[code] || code)));
                card.appendChild(div('form-row', btn(T('刷新 DNS 缓存'), 'btn-sm btn-secondary', async () => {
                    try {
                        await invoke(Channels.CHANNELS.NET.FLUSH_DNS);
                        toast(T('已刷新 DNS 缓存'), 'success');
                    }
                    catch (e) {
                        toast(T('刷新失败：') + window.api.errText(e), 'error');
                    }
                }), btn(T('复制体检结果'), 'btn-sm btn-text', () => {
                    const lines = [T('核核工具箱 · 网络体检'), res.level === 'ok' ? T('结论：基本正常') : T('结论：发现问题')]
                        .concat(res.issues.map((c) => c + ' ' + (issueText[c] || '')));
                    copyText(lines.join('\n'));
                })));
                diagBox.appendChild(card);
            }
            const diagBtn = btn(T('开始网络体检'), 'btn-primary btn-sm', runDiag, 'search');
            page.appendChild(div('card', div('card-title', T('公网 IP（需主动联网查询）')), pubBtn, ' ', pubEl));
            page.appendChild(div('card', div('card-title', T('网络体检与修复')), diagBtn, div('field-hint', T('检查网卡、IP、网关、DNS 与外网连通性，并给出能看懂的下一步建议。刷新 DNS 不会删除任何文件。'))));
            page.appendChild(diagBox);
            page.appendChild(result);
        }
    });
    /* ---------- Ping 测试 ---------- */
    register({ i18n: true,
        id: 'ping-test', name: 'Ping 测试', nameEn: 'Ping', module: MOD, icon: 'activity',
        desc: '连续 Ping、丢包率统计、延迟实时曲线', descEn: 'Ping a host continuously and watch latency and loss',
        keywords: ['ping', '延迟', '丢包'],
        render(page) {
            const hostIn = h('input', { class: 'input mono', value: 'www.baidu.com', style: { flex: '1' } });
            const canvas = h('canvas', { style: { width: '100%', height: '180px' } });
            const term = div('term', '');
            /* 560px 工具窗里 5 个固定列每列只剩 ~90px，实时速率/累计流量会挤；
             * auto-fit + 100px 下限在窄窗落成 4 列（最后一项换行），宽窗仍是一排 5 个。 */
            const statsEl = h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(100px, 1fr))', gap: '12px', margin: '12px 0' } });
            let jobId = null, chart = window.ui.lineChart(canvas, { max: null });
            /* 【per-run token】start() 里 await EXEC.STREAM 期间用户可能离开页面
             * 或再点一次「开始」。离开/重开都递增序号，旧请求返回时发现序号不符：
             *   · 界面一律不碰（那是新一趟的界面）；
             *   · 它刚建出来的 job 必须立刻 KILL，否则 ping -t 会在后台一直跑
             *     （永不自行退出），而没有任何界面能取消它。 */
            let pingRunSeq = 0;
            /* 【页面生命周期】交给统一接入（模块缺失时是空壳，但 onLeave 仍执行）。 */
            const lc_ping_test = window.registerPageLifecycle
                ? window.registerPageLifecycle('ping-test', {
                    onLeave() {
                        pingRunSeq++;
                        if (unsubStream)
                            try {
                                unsubStream();
                            }
                            catch (e) { }
                        if (unsubExit)
                            try {
                                unsubExit();
                            }
                            catch (e) { }
                        /* 分级：下载属 bg 档，离页后继续；Ping/追踪属 kill 档，照旧杀掉。 */
                        if (jobId && window.shouldKillJob(jobId)) {
                            invoke(Channels.CHANNELS.JOB.KILL, jobId).catch(() => { });
                        }
                        jobId = null;
                        /* 【界面必须复位】原来只杀 job 不动界面：复用回来后
                         * 「开始 Ping」是灰的、「停止 Ping」是亮的，而实际上什么都没在跑
                         * —— 点停止没有对象，点开始又点不动，页面等于废了。 */
                        try {
                            startBtn.disabled = false;
                            stopBtn.disabled = true;
                        }
                        catch (e) { }
                    },
                })
                : null;
            if (!lc_ping_test)
                window.App.onCleanup(() => {
                    pingRunSeq++;
                    if (unsubStream)
                        try {
                            unsubStream();
                        }
                        catch (e) { }
                    if (unsubExit)
                        try {
                            unsubExit();
                        }
                        catch (e) { }
                    /* 分级：下载属 bg 档，离页后继续；Ping/追踪属 kill 档，照旧杀掉。 */
                    if (jobId && window.shouldKillJob(jobId)) {
                        invoke(Channels.CHANNELS.JOB.KILL, jobId).catch(() => { });
                    }
                    jobId = null;
                    /* 【界面必须复位】原来只杀 job 不动界面：复用回来后
                     * 「开始 Ping」是灰的、「停止 Ping」是亮的，而实际上什么都没在跑
                     * —— 点停止没有对象，点开始又点不动，页面等于废了。 */
                    try {
                        startBtn.disabled = false;
                        stopBtn.disabled = true;
                    }
                    catch (e) { }
                });
            if (window.App.onEnter) {
                window.App.onEnter(() => {
                    /* 复用回来：序号前进（让任何在飞的旧请求作废），界面按「没在跑」复位 */
                    pingRunSeq++;
                    try {
                        if (!jobId) {
                            startBtn.disabled = false;
                            stopBtn.disabled = true;
                        }
                    }
                    catch (e) { }
                });
            }
            let latencies = [], sent = 0, recv = 0;
            let unsubStream, unsubExit;
            const startBtn = btn(T('开始 Ping'), 'btn-primary', start, 'play');
            const stopBtn = btn(T('停止 Ping'), 'btn-danger-plain', stop, 'square');
            stopBtn.disabled = true;
            function updateStats() {
                /* 不用 Math.max(...latencies)：ping 次数虽小，但「展开传参」这类写法
                 * 一旦数组变大就会 RangeError（栈上限约 12-13 万个参数）。
                 * 统一用 reduce，永远没有参数个数上限。 */
                const min = latencies.length ? latencies.reduce((a, b) => (a < b ? a : b), Infinity) : 0;
                const max = latencies.length ? latencies.reduce((a, b) => (a > b ? a : b), -Infinity) : 0;
                const avg = latencies.length ? latencies.reduce((a, b) => a + b, 0) / latencies.length : 0;
                statsEl.innerHTML = '';
                for (const [k, v, u] of [[T('已发送'), sent, ''], [T('已接收'), recv, ''], [T('平均延迟'), avg ? avg.toFixed(1) : '-', 'ms'], [T('最小/最大'), latencies.length ? `${min}/${max}` : '-', 'ms'], [T('丢包率'), sent ? ((1 - recv / sent) * 100).toFixed(1) : '-', '%']]) {
                    statsEl.appendChild(div('', h('div', { class: 'field-hint' }, k), h('div', { class: 'stat-num', style: { fontSize: '20px' } }, String(v), u ? h('span', { class: 'stat-unit' }, u) : null)));
                }
            }
            async function start() {
                if (!isDesktop)
                    return toast(T('桌面端可用'), 'warn');
                const host = hostIn.value.trim();
                if (!host)
                    return;
                /* 【领序号】这一趟 ping 的有效凭证（见 pingRunSeq 的说明） */
                const runToken = ++pingRunSeq;
                // ping -t 永不自行退出：重复点「开始」必须先杀掉上一个，
                // 否则残留进程一直跑，而 stop() 只认最新的 jobId，旧进程再也取消不掉。
                if (jobId) {
                    try {
                        await invoke(Channels.CHANNELS.JOB.KILL, jobId);
                    }
                    catch (e) { }
                    jobId = null;
                }
                if (runToken !== pingRunSeq)
                    return; // 杀旧 job 期间又变了，这趟作废
                sent = 0;
                recv = 0;
                latencies = [];
                term.innerHTML = '';
                startBtn.disabled = true;
                stopBtn.disabled = false;
                let newJobId;
                try {
                    newJobId = await invoke(Channels.CHANNELS.EXEC.STREAM, { command: 'ping', args: ['-t', host] });
                }
                catch (e) {
                    if (runToken !== pingRunSeq)
                        return; // 过期不弹错
                    // 原来没兜底：exec 失败时按钮永久 disabled、状态停在「进行中」，只能切页恢复
                    startBtn.disabled = false;
                    stopBtn.disabled = true;
                    /* 【修 bug】这里原先写 `status.textContent = ...`，但 Ping 页面的 render
                     * 作用域里根本没有 status 变量（只有 term / startBtn / stopBtn / statsEl）。
                     * 非严格模式下解析成 window.status，赋值静默失效；严格模式下直接抛
                     * `status is not defined` —— 而且抛在 catch 里，真正的失败原因被这个次级
                     * 报错掩盖。改成写进终端区（term），与其它输出位置保持一致。 */
                    try {
                        const line = document.createElement('div');
                        line.className = 'field-err';
                        line.textContent = '✗ ' + window.api.errText(e);
                        term.appendChild(line);
                    }
                    catch (e2) { }
                    toast(window.api.errText(e), 'error');
                    return;
                }
                /* 【过期就必须杀掉刚建出来的 job】ping -t 不会自己退出，
                 * 漏杀就是一个永久驻留的进程（用户只能在任务管理器里找）。 */
                if (runToken !== pingRunSeq) {
                    if (newJobId)
                        invoke(Channels.CHANNELS.JOB.KILL, newJobId).catch(() => { });
                    return;
                }
                jobId = newJobId;
                if (unsubStream)
                    try {
                        unsubStream();
                    }
                    catch (e) { }
                if (unsubExit)
                    try {
                        unsubExit();
                    }
                    catch (e) { }
                unsubStream = on('job:stream', (d) => {
                    if (d.id !== jobId)
                        return;
                    const lines = String(d.data).split(/\r?\n/).filter(Boolean);
                    for (const line of lines) {
                        const el = h('div', null, line);
                        /* Windows 中文版在局域网/本机（延迟 <1ms）会输出
                             「来自 192.168.1.1 的回复: 字节=32 时间<1ms TTL=64」
                           原来的正则要求 [=：:] 后紧跟数字，遇到 `<` 就匹配不上，
                           于是这些成功回复既不计 sent 也不计 recv，丢包率被算高、曲线缺采样点。
                           这里统一处理 时间/时间/TTL 之后的 = : < 四种符号。 */
                        const m = line.match(/(?:时间|time)\s*[=:：<]\s*(\d+(?:\.\d+)?)\s*ms/i)
                            || line.match(/[=：:]\s*(\d+(?:\.\d+)?)\s*ms/i);
                        if (m) {
                            sent++;
                            recv++;
                            latencies.push(parseFloat(m[1]));
                            if (latencies.length > 120)
                                latencies.shift();
                            el.className = 't-hl';
                        }
                        else if (/超时|timed out|unreachable|失败|无法访问|不可达|找不到主机/i.test(line)) {
                            sent++;
                            el.className = 't-err';
                        }
                        term.appendChild(el);
                        if (term.children.length > 300)
                            term.firstChild?.remove();
                        term.scrollTop = term.scrollHeight;
                    }
                    updateStats();
                    /* 同上：展开传参会在大数组上栈溢出，改 reduce（下限 50）。 */
                    chart.draw(latencies, { max: latencies.reduce((a, b) => (a > b ? a : b), 50) * 1.2 });
                });
                unsubExit = on('job:exit', (d) => { if (d.id === jobId) {
                    jobId = null;
                    startBtn.disabled = false;
                    stopBtn.disabled = true;
                } });
            }
            async function stop() {
                /* 【停止必须立刻生效，不能只在 jobId 存在时才做点什么】
                 * start() 里 await EXEC.STREAM 期间 jobId 仍是 null；这段时间点停止，
                 * 原来的 `if (jobId) kill` 什么都不做，而 start 恢复后 token 未变，
                 * 于是 ping -t 照样起来（永不自行退出）。必须：①递增序号让
                 * start 的后续步骤作废；②有 id 就杀；③立刻复位界面。 */
                pingRunSeq++;
                /* 【先复位界面，再等 kill】job:kill 是一次 IPC 往返；放在它后面的话，
                 * IPC 一慢（主进程正忙）按钮就晚半拍才复位，用户会再点一次。 */
                const dead = jobId;
                jobId = null;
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
                startBtn.disabled = false;
                stopBtn.disabled = true;
                if (dead) {
                    try {
                        await invoke(Channels.CHANNELS.JOB.KILL, dead);
                    }
                    catch (e) { }
                }
            }
            page.appendChild(div('card', div('card-title', T('目标')), div('form-row', hostIn, startBtn, ' ', stopBtn), statsEl, div('field-hint', T('延迟曲线（ms）')), canvas));
            page.appendChild(div('card', div('card-title', T('输出')), term));
        }
    });
    /* ---------- 路由追踪 ---------- */
    register({ i18n: true,
        id: 'tracert', name: '路由追踪', nameEn: 'Traceroute', module: MOD, icon: 'branch',
        desc: 'Traceroute 路径追踪，展示每跳延迟', descEn: 'Trace the network path to a host hop by hop',
        keywords: ['tracert', 'traceroute', '路由'],
        render(page) {
            const hostIn = h('input', { class: 'input mono', value: 'www.baidu.com', style: { flex: '1' } });
            const noDns = h('input', { type: 'checkbox', class: 'checkbox' });
            const term = div('term', '');
            let jobId = null, unsubStream, unsubExit;
            /* 【停止追踪必须立刻生效】（同 Ping 的说明）
             * 原实现只 `if (jobId) kill`：在 start 的 await 窗口里 jobId 还是 null，
             * 点停止完全无效，而 start 恢复后 token 未变 → tracert 照样起来。
             * tracert 单次跑几十秒且没有别的入口取消，所以这里要：递增序号、
             * 有 id 就杀、退订、立刻复位按钮。 */
            const stopBtn = btn(T('停止追踪'), 'btn-danger-plain', () => {
                traceRunSeq++;
                if (jobId) {
                    invoke(Channels.CHANNELS.JOB.KILL, jobId).catch(() => { });
                    jobId = null;
                }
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
                startBtn.disabled = false;
                stopBtn.disabled = true;
            }, 'square');
            stopBtn.disabled = true;
            /* 【per-run token】同 Ping：EXEC.STREAM 的 await 期间用户可能离开页面，
             * 旧请求返回时必须把自己的 job 杀掉。 */
            let traceRunSeq = 0;
            /* 【页面生命周期】交给统一接入（模块缺失时是空壳，但 onLeave 仍执行）。 */
            const lc_tracert = window.registerPageLifecycle
                ? window.registerPageLifecycle('tracert', {
                    onLeave() {
                        traceRunSeq++;
                        if (unsubStream)
                            try {
                                unsubStream();
                            }
                            catch (e) { }
                        if (unsubExit)
                            try {
                                unsubExit();
                            }
                            catch (e) { }
                        /* 分级：下载属 bg 档，离页后继续；Ping/追踪属 kill 档，照旧杀掉。 */
                        if (jobId && window.shouldKillJob(jobId)) {
                            invoke(Channels.CHANNELS.JOB.KILL, jobId).catch(() => { });
                        }
                        jobId = null;
                        /* 【必须复位按钮】原来只杀 job：复用回来后「开始追踪」永久灰掉、
                         * 而 tracert 又没有停止按钮 —— 用户只能切页（当时只能整页重建）救。
                         * 现在复位两者，且真正提供了停止按钮。 */
                        try {
                            startBtn.disabled = false;
                            stopBtn.disabled = true;
                        }
                        catch (e) { }
                    },
                })
                : null;
            if (!lc_tracert)
                window.App.onCleanup(() => {
                    traceRunSeq++;
                    if (unsubStream)
                        try {
                            unsubStream();
                        }
                        catch (e) { }
                    if (unsubExit)
                        try {
                            unsubExit();
                        }
                        catch (e) { }
                    /* 分级：下载属 bg 档，离页后继续；Ping/追踪属 kill 档，照旧杀掉。 */
                    if (jobId && window.shouldKillJob(jobId)) {
                        invoke(Channels.CHANNELS.JOB.KILL, jobId).catch(() => { });
                    }
                    jobId = null;
                    /* 【必须复位按钮】原来只杀 job：复用回来后「开始追踪」永久灰掉、
                     * 而 tracert 又没有停止按钮 —— 用户只能切页（当时只能整页重建）救。
                     * 现在复位两者，且真正提供了停止按钮。 */
                    try {
                        startBtn.disabled = false;
                        stopBtn.disabled = true;
                    }
                    catch (e) { }
                });
            if (window.App.onEnter) {
                window.App.onEnter(() => {
                    traceRunSeq++;
                    try {
                        if (!jobId) {
                            startBtn.disabled = false;
                            stopBtn.disabled = true;
                        }
                    }
                    catch (e) { }
                });
            }
            const startBtn = btn(T('开始追踪'), 'btn-primary', async () => {
                function clearTraceSubs() {
                    if (unsubStream) {
                        try {
                            unsubStream();
                        }
                        catch (e) { }
                    }
                    if (unsubExit) {
                        try {
                            unsubExit();
                        }
                        catch (e) { }
                    }
                }
                async function killPrevTraceJob() {
                    if (jobId) {
                        try {
                            await invoke(Channels.CHANNELS.JOB.KILL, jobId);
                        }
                        catch (e) { }
                        jobId = null;
                    }
                    return runToken === traceRunSeq;
                }
                function showTraceStartError(e) {
                    try {
                        const errLine = h('div', { class: 'field-err' }, '✗ ' + window.api.errText(e));
                        term.appendChild(errLine);
                    }
                    catch (e2) { }
                    toast(window.api.errText(e), 'error');
                }
                if (!isDesktop)
                    return toast(T('桌面端可用'), 'warn');
                const host = hostIn.value.trim();
                if (!host)
                    return;
                /* 【领序号 + 杀掉上一个】tracert 单次会跑几十秒；重复点会在
                 * 后台叠多个进程，而 unsubStream 只认最新 jobId —— 旧进程再也
                 * 取消不掉。与 Ping 页同一处理。 */
                const runToken = ++traceRunSeq;
                if (!(await killPrevTraceJob()))
                    return;
                term.innerHTML = '';
                startBtn.disabled = true;
                stopBtn.disabled = false;
                const args = noDns.checked ? ['-d', '-h', '30', host] : ['-h', '30', host];
                let newJobId;
                /* 【补兜底】原来是裸 `jobId = await invoke(Channels.CHANNELS.EXEC.STREAM, ...)`：
                 * 启动失败时抛在 await 处，而 `startBtn.disabled = true` 已经在上一行生效，
                 * 结果「开始追踪」按钮永久变灰，只能切页面才恢复。 */
                try {
                    newJobId = await invoke(Channels.CHANNELS.EXEC.STREAM, { command: 'tracert', args });
                }
                catch (e) {
                    if (runToken !== traceRunSeq)
                        return;
                    startBtn.disabled = false;
                    stopBtn.disabled = true;
                    showTraceStartError(e);
                    return;
                }
                /* 过期就杀掉刚建出来的 job（tracert 也会跑很久） */
                if (runToken !== traceRunSeq) {
                    if (newJobId)
                        invoke(Channels.CHANNELS.JOB.KILL, newJobId).catch(() => { });
                    return;
                }
                jobId = newJobId;
                clearTraceSubs();
                unsubStream = on('job:stream', (d) => {
                    if (d.id !== jobId)
                        return;
                    for (const line of String(d.data).split(/\r?\n/).filter(Boolean)) {
                        const el = h('div', null, line);
                        if (/^\s*\d+\s/.test(line))
                            el.className = 't-hl';
                        if (/\*\s*\*\s*\*/.test(line))
                            el.className = 't-err';
                        term.appendChild(el);
                        if (term.children.length > 200)
                            term.firstChild?.remove();
                        term.scrollTop = term.scrollHeight;
                    }
                });
                unsubExit = on('job:exit', (d) => {
                    if (d.id !== jobId)
                        return;
                    jobId = null;
                    startBtn.disabled = false;
                    stopBtn.disabled = true;
                });
            }, 'play');
            page.appendChild(div('card', div('card-title', T('目标')), div('form-row', hostIn, h('label', { class: 'field-hint' }, noDns, T(' 不解析域名（更快）')), startBtn, ' ', stopBtn)));
            page.appendChild(div('card', div('card-title', T('路径')), term));
        }
    });
    /* ---------- 端口占用查询 ---------- */
    register({ i18n: true,
        id: 'port-occupy', name: '端口占用查询', nameEn: 'Port Occupied', module: MOD, icon: 'plug',
        desc: '查询本机端口占用的进程，一键结束释放端口', descEn: 'Find which process is holding a port and free it',
        keywords: ['端口', '占用', 'netstat', '杀进程'],
        render(page) {
            const portIn = h('input', { class: 'input mono input-sm', placeholder: T('端口号（留空显示全部监听）'), style: { width: '220px' } });
            const result = div('card-slot');
            let querySeq = 0;
            function queryStale(my) { return my !== querySeq || page.isConnected === false; }
            function parseNetstatRows(stdout, wantPort) {
                const rows = [];
                for (const line of stdout.split(/\r?\n/)) {
                    const m = line.match(/^\s*(TCP|UDP)\s+(\S+)\s+(\S+)\s+(\S*)\s+(\d+)\s*$/);
                    if (!m)
                        continue;
                    const [, proto, local, remote, state, pid] = m;
                    const port = local.split(':').pop();
                    if (wantPort && port !== wantPort)
                        continue;
                    if (!wantPort && state !== 'LISTENING')
                        continue;
                    rows.push({ proto, local, remote, state: state || '-', pid: parseInt(pid || '0') });
                }
                return rows;
            }
            async function buildPortTable(rows, my) {
                const procs = await invoke(Channels.CHANNELS.PROC.LIST).catch(() => []);
                if (queryStale(my))
                    return null;
                const nameMap = new Map(procs.map((p) => [p.pid, p.name]));
                return renderTable({
                    columns: [
                        { key: 'proto', title: T('协议'), width: '70px' },
                        { key: 'local', title: T('本地地址'), render: (r) => div('mono', null, r.local) },
                        { key: 'state', title: T('状态'), width: '110px', render: (r) => h('span', { class: r.state === 'LISTENING' ? 'tag tag-green' : 'tag tag-blue' }, r.state) },
                        { key: 'pid', title: 'PID', width: '80px' },
                        { key: 'name', title: T('进程'), render: (r) => nameMap.get(r.pid) || '-' },
                        { key: 'act', title: T('操作'), width: '170px', render: (r, td) => {
                                const b1 = btn(T('任务管理器'), 'btn-sm btn-text', () => invoke(Channels.CHANNELS.EXEC.STREAM, { command: 'taskmgr.exe' }).catch(() => toast(T('启动失败'), 'error')));
                                const b2 = btn(T('结束进程'), 'btn-sm btn-danger-plain', async () => {
                                    if (!(await window.ui.confirmBox({ title: T('结束进程'), message: T('结束 PID {v0}（{v1}）？这可能导致数据丢失。', { v0: r.pid, v1: nameMap.get(r.pid) || T('未知') }), danger: true, okText: T('结束') })))
                                        return;
                                    try {
                                        await invoke(Channels.CHANNELS.PROC.KILL, r.pid);
                                        toast(T('已结束'), 'success');
                                        query();
                                    }
                                    catch (e) {
                                        toast(window.api.errText(e), 'error');
                                    }
                                });
                                td.appendChild(b1);
                                td.appendChild(b2);
                            } }
                    ],
                    rows: rows.slice(0, 300)
                });
            }
            async function query() {
                const my = ++querySeq;
                const wantPort = portIn.value.trim();
                try {
                    result.innerHTML = '';
                    result.appendChild(window.ui.loadingBlock(T('查询 netstat…')));
                    const r = await invoke(Channels.CHANNELS.EXEC.RUN, { cmd: 'netstat', args: ['-ano', '-p', 'tcp'], timeoutMs: 15000, allowNonZero: true });
                    if (queryStale(my))
                        return;
                    const rows = parseNetstatRows(r.stdout, wantPort);
                    result.innerHTML = '';
                    if (!rows.length) {
                        result.appendChild(div('empty-tip', T('没有匹配的端口占用')));
                        return;
                    }
                    const table = await buildPortTable(rows, my);
                    if (!table)
                        return;
                    result.appendChild(table);
                    if (rows.length > 300)
                        result.appendChild(div('field-hint', T('共 {v0} 条，仅显示前 300 条', { v0: rows.length })));
                }
                catch (e) {
                    if (queryStale(my))
                        return;
                    result.innerHTML = '';
                    result.appendChild(div('field-err', T('查询失败：') + window.api.errText(e)));
                }
            }
            page.appendChild(div('card', div('card-title', T('查询')), div('form-row', portIn, btn(T('查询'), 'btn-primary', query), h('span', { class: 'field-hint' }, 'Windows: netstat -ano')), result));
        }
    });
    /* ---------- 端口连通性测试 ---------- */
    register({ i18n: true,
        id: 'port-test', name: '端口连通测试', nameEn: 'Port Test', module: MOD, icon: 'plug',
        desc: '测试远程主机指定端口是否开放', descEn: 'Check whether a specific port is reachable',
        keywords: ['端口', 'telnet', '连通'],
        render(page) {
            const hostIn = h('input', { class: 'input mono', value: '127.0.0.1', style: { width: '200px' } });
            const portIn = h('input', { class: 'input mono input-sm', value: '80', style: { width: '100px' } });
            const result = div('');
            result.style.cssText = 'font-size:16px;font-weight:600;margin-top:10px';
            let testSeq = 0;
            async function test() {
                const my = ++testSeq;
                const host = hostIn.value.trim(), port = parseInt(portIn.value);
                result.textContent = T('测试中…');
                result.style.color = 'var(--text-3)';
                try {
                    const r = await invoke(Channels.CHANNELS.NET.TCP_TEST, host, port, 5000);
                    if (my !== testSeq || page.isConnected === false)
                        return;
                    result.style.color = r.open ? 'var(--success-text)' : 'var(--danger-text)';
                    result.textContent = r.open ? T('✓ 端口开放（连接耗时 {v0}ms）', { v0: r.ms || 0 }) : T('✗ 端口不通或被拒绝');
                }
                catch (e) {
                    if (my !== testSeq || page.isConnected === false)
                        return;
                    /* 主进程这一路把 errno 写进了 message（connect ECONNREFUSED …），
                     * 但仍是英文。统一交给 NetError 说中文。 */
                    result.textContent = '✗ ' + (errMsg(e));
                    result.style.color = 'var(--danger-text)';
                }
            }
            page.appendChild(div('card', div('card-title', T('测试目标')), div('form-row', hostIn, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, ':'), portIn, btn(T('测试'), 'btn-primary', test)), result));
        }
    });
    /* ---------- 本机端口扫描 ---------- */
    register({ i18n: true,
        id: 'port-scan', name: '本机端口扫描', nameEn: 'Port Scan', module: MOD, icon: 'target',
        desc: '扫描本机/指定主机开放端口与常见服务', descEn: 'Scan common ports on a host to see what is open',
        keywords: ['扫描', '端口', 'scan'],
        render(page) {
            const hostIn = h('input', { class: 'input mono', value: '127.0.0.1', style: { width: '180px' } });
            const rangeIn = h('input', { class: 'input mono input-sm', value: '', style: { flex: '1' }, placeholder: T('如 80,443,8000-8100') });
            const preset = h('select', { class: 'select input-sm' }, h('option', { value: '' }, T('常见端口')), h('option', { value: '80,443,8080,8443' }, T('Web 常用 (80,443,8080,8443)')), h('option', { value: '3306,5432,6379,27017' }, T('数据库 (MySQL/PostgreSQL/Redis/MongoDB)')), h('option', { value: '22,3389,5900' }, T('远程管理 (SSH/RDP/VNC)')), h('option', { value: '1-1024' }, '1-1024'), h('option', { value: '1-65535' }, T('1-65535（较慢）')));
            // 预设下拉默认是「常见端口」（value=''），但输入框默认 '1-1024'，
            // 而实际扫描范围只看 rangeIn —— 界面说扫常见端口，实际扫 1024 个。
            // 选择预设时把值同步进输入框，让两者始终一致。
            preset.value = '';
            preset.addEventListener('change', () => { rangeIn.value = preset.value; updateHints(); });
            const result = div('card-slot');
            const status = h('span', { class: 'field-hint' }, '');
            const hostHint = div('field-hint port-hint');
            const portHint = div('field-hint port-hint');
            const COMMON = [21, 22, 23, 25, 53, 80, 110, 135, 139, 143, 443, 445, 873, 993, 995, 1433, 1521, 2375, 3306, 3389, 5432, 5900, 6379, 8080, 8443, 8888, 9090, 9200, 27017, 28017];
            const SERVICES = { 21: 'FTP', 22: 'SSH', 23: 'Telnet', 25: 'SMTP', 53: 'DNS', 80: 'HTTP', 110: 'POP3', 135: 'RPC', 139: 'NetBIOS', 143: 'IMAP', 443: 'HTTPS', 445: 'SMB', 1433: 'SQL Server', 3306: 'MySQL', 3389: T('远程桌面'), 5432: 'PostgreSQL', 6379: 'Redis', 8080: 'HTTP-Alt', 8443: 'HTTPS-Alt', 9090: T('管理面板'), 9200: 'Elasticsearch', 27017: 'MongoDB' };
            function parsePorts() {
                const v = rangeIn.value.trim();
                if (preset.value && v === preset.value) {
                    if (v === '')
                        return COMMON;
                }
                if (!v)
                    return COMMON;
                const set = new Set();
                for (const part of v.split(/[,，]/)) {
                    const m = part.trim().match(/^(\d+)-(\d+)$/);
                    if (m) {
                        /* 先把范围夹到合法端口再展开。原来直接 for (i=a; i<=b; i++)：
                         * 手滑输入 1-999999999 会在渲染线程里循环十亿次，页面直接卡死
                         * （后面的 p < 65536 过滤要等循环结束才执行）。 */
                        const a = Math.max(1, +m[1]);
                        const b = Math.min(65535, +m[2]);
                        for (let i = a; i <= b; i++)
                            set.add(i);
                    }
                    else if (/^\d+$/.test(part.trim()))
                        set.add(parseInt(part));
                }
                return [...set].filter(p => p > 0 && p < 65536);
            }
            function badPortParts(raw) {
                const bad = [];
                for (const part of String(raw || '').split(/[,，]/)) {
                    const s = part.trim();
                    if (!s)
                        continue;
                    const m = s.match(/^(\d+)-(\d+)$/);
                    if (m) {
                        const a = +m[1], b = +m[2];
                        if (a < 1 || b > 65535 || a > b)
                            bad.push(s);
                    }
                    else if (!/^\d+$/.test(s) || +s < 1 || +s > 65535)
                        bad.push(s);
                }
                return bad;
            }
            function updateHints() {
                const host = hostIn.value.trim();
                hostHint.className = 'field-hint port-hint';
                if (!host) {
                    hostHint.textContent = T('主机留空时默认扫描本机 127.0.0.1');
                }
                else if (/[\s/\\]|^https?:/i.test(host)) {
                    hostHint.textContent = T('主机只填 IP 或域名，不要带 http://、端口或路径');
                    hostHint.classList.add('err');
                }
                else {
                    hostHint.textContent = T('目标主机：{host}', { host });
                    hostHint.classList.add('ok');
                }
                const raw = rangeIn.value.trim();
                portHint.className = 'field-hint port-hint';
                if (!raw) {
                    portHint.textContent = T('默认扫描 {n} 个常见端口（有效范围 1–65535）', { n: COMMON.length });
                    return;
                }
                const bad = badPortParts(raw);
                if (bad.length) {
                    portHint.textContent = T('无效端口：{bad}；端口须在 1–65535，如 80,443,8000-8100', { bad: bad.slice(0, 3).join('、') });
                    portHint.classList.add('err');
                    return;
                }
                const n = parsePorts().length;
                if (!n) {
                    portHint.textContent = T('没有解析到有效端口，请填写如 80,443,8000-8100');
                    portHint.classList.add('err');
                    return;
                }
                portHint.textContent = T('将扫描 {n} 个端口（有效范围 1–65535）', { n });
                portHint.classList.add('ok');
            }
            hostIn.addEventListener('input', updateHints);
            rangeIn.addEventListener('input', updateHints);
            /* 【端口扫描必须有进度、能停止、防重入】
             * 扫 1-65535 时并发 400、每个超时 600ms，最坏要等一两分钟；
             * 主进程 NET.SCAN 其实每 100 个端口就 send 一次 job:progress
             * （kind:'ports', done/total/open），并且注册了 jobs.set(id,{cancel})，
             * 但这里原来只把状态行写成「扫描中（N 个端口）…」然后一直不动，
             * 既看不到进展也停不下来，双击「开始扫描」还会并发跑两份。 */
            let curJobId = null;
            let stopRequested = false;
            /* 【scanning 标记解决"扫描刚好结束、用户同时点了停止"】
             * 没有它时：最后一刻点停止 → status 先被写成「正在停止…」，
             * 而 JOB.KILL 因为任务已结束而抛错（catch 里吞掉）→ 状态行永远停在
             * 「正在停止…」，同时结果表已经画出来了，两句话互相矛盾。 */
            let scanning = false;
            /* 【本轮扫描的凭证】job:progress 是广播，多个窗口同时扫描时，
             * 只按 kind:'ports' 过滤会把别人的进度画到本页，并把 curJobId 换成
             * 别人的任务号（随后「停止」对别人的任务发 KILL，被主进程按非属主
             * 拒绝，本页自己的扫描反而停不掉）。token 由渲染层生成、主进程原样
             * 带回，只有本轮的进度才允许改 DOM。 */
            let scanToken = '';
            /* 订阅句柄提到 scanOnce 外面：离页时也要能退订（原来只在 finally 退，
             * 用户切走后订阅会一直挂到扫描结束）。 */
            let scanUnsub = null;
            async function scanOnce() {
                result.innerHTML = '';
                stopRequested = false;
                curJobId = null;
                const ports = parsePorts();
                const badPorts = badPortParts(rangeIn.value);
                if (badPorts.length) {
                    updateHints();
                    return toast(T('无效端口：{bad}；端口须在 1–65535，如 80,443,8000-8100', { bad: badPorts.slice(0, 3).join('、') }), 'warn');
                }
                /* 【先校验再置 scanning】原来 `scanning = true` 写在两处校验之前，
                 * 输入为空或端口过多时直接 return，scanning 永远是 true：之后的
                 * 「停止」按钮会一直以为有任务在跑（curJobId 为 null），提示
                 * 「还没拿到任务号，请稍候」—— 而实际什么都没跑。 */
                if (!ports.length)
                    return toast(T('请输入端口范围'), 'warn');
                if (ports.length > 65535)
                    return toast(T('端口数过多'), 'warn');
                const myToken = scanToken = 'ns' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
                scanning = true;
                status.textContent = T('扫描中（{v0} 个端口）…', { v0: ports.length });
                scanUnsub = on('job:progress', (d) => {
                    if (!d || d.kind !== 'ports' || d.token !== myToken)
                        return;
                    if (d.id)
                        curJobId = d.id;
                    const pct = d.total ? Math.round(((d.done || 0) / d.total) * 100) : 0;
                    if (d.total === 0)
                        status.textContent = T('扫描中，正在准备…');
                    else
                        status.textContent = T('扫描中 {v0}/{v1}（{v2}%），已开放 {v3} 个…', { v0: d.done || 0, v1: d.total || 0, v2: pct, v3: d.open || 0 });
                });
                try {
                    const r = await invoke(Channels.CHANNELS.NET.SCAN, hostIn.value.trim(), ports, { concurrency: 400, timeout: 600, token: myToken });
                    /* 旧轮的结果不许写进新一轮的界面（离页→回页复用同一个 DOM）。 */
                    if (myToken !== scanToken)
                        return;
                    status.textContent = T('完成：开放 {v0} 个', { v0: r.open.length });
                    result.innerHTML = '';
                    if (!r.open.length) {
                        result.appendChild(div('empty-tip', T('未发现开放端口')));
                        return;
                    }
                    result.appendChild(renderTable({
                        columns: [
                            { key: 'p', title: T('端口'), width: '100px' },
                            { key: 's', title: T('服务') }
                        ],
                        rows: r.open.map((p) => ({ p, s: SERVICES[p] || T('未知') }))
                    }));
                }
                catch (e) {
                    if (myToken !== scanToken)
                        return; // 已离页/已开新一轮：不碰当前界面
                    /* 用户主动停止时主进程抛「已取消」，不能显示成红色错误 */
                    if (stopRequested) {
                        stopRequested = false;
                        status.textContent = T('已停止扫描');
                        toast(T('已停止扫描'), 'info');
                        return;
                    }
                    /* 端口扫描同样走 net 层（NET.SCAN），失败原文是英文 errno 串 */
                    status.textContent = '✗ ' + (errMsg(e));
                }
                finally {
                    /* 只清自己这一轮的订阅与标记。旧轮若在新轮开始后才收尾，
                     * 无条件执行会把新轮的订阅退掉、把 scanning 改成 false。 */
                    if (myToken === scanToken) {
                        scanning = false;
                        curJobId = null;
                        if (scanUnsub) {
                            try {
                                scanUnsub();
                            }
                            catch (e) { }
                            scanUnsub = null;
                        }
                    }
                }
            }
            const doScan = window.ui.guard(scanOnce, {
                before: () => { scanBtn.disabled = true; stopBtn.disabled = false; },
                after: () => { scanBtn.disabled = false; stopBtn.disabled = true; },
            });
            const scanBtn = btn(T('开始扫描'), 'btn-primary', () => doScan());
            const stopBtn = btn(T('停止'), 'btn-danger-plain', async () => {
                if (!scanning || !curJobId) {
                    /* 扫描已经收尾（哪怕结果刚画出来）时说清楚，而不是把状态改成"正在停止" */
                    return toast(scanning ? T('还没拿到任务号，请稍候再点') : T('扫描已经结束'), 'warn');
                }
                stopRequested = true;
                stopBtn.disabled = true;
                status.textContent = T('正在停止…');
                const jid = curJobId;
                try {
                    await invoke(Channels.CHANNELS.JOB.KILL, jid);
                }
                catch (e) { /* 任务可能刚好自己结束 */ }
                /* KILL 之后扫描线程若已经收尾，状态行会停在我们刚写的「正在停止…」 */
                if (!scanning)
                    status.textContent = T('已停止扫描');
            });
            stopBtn.disabled = true;
            /* 【离页必须停扫描】scanp 在 lib/job-queue 里是 kill 档（几十秒、
             * 重跑成本低），但这一页原来没有任何生命周期钩子：切页后任务继续占
             * 网络与主进程、本页的 job:progress 订阅也挂到扫描自然结束为止。
             * 与 Ping/路由追踪保持一致：离页作废本轮、退订、按分级决定是否杀任务。
             * 同时复位按钮 —— 页面是保活复用的，回来时不能还是「停止」可点。 */
            function leavePorts() {
                scanToken = '';
                scanning = false;
                stopRequested = false;
                if (scanUnsub) {
                    try {
                        scanUnsub();
                    }
                    catch (e) { }
                    scanUnsub = null;
                }
                const jid = curJobId;
                curJobId = null;
                if (jid && (!window.shouldKillJob || window.shouldKillJob(jid))) {
                    invoke(Channels.CHANNELS.JOB.KILL, jid).catch(() => { });
                }
                scanBtn.disabled = false;
                stopBtn.disabled = true;
            }
            const lcPorts = window.registerPageLifecycle
                ? window.registerPageLifecycle('net-ports', { onLeave: leavePorts })
                : null;
            if (!lcPorts)
                window.App.onCleanup(leavePorts);
            page.appendChild(div('card', div('card-title', T('扫描目标')), div('form-row', h('span', { class: 'form-label' }, T('主机')), hostIn, ' ', preset), hostHint, div('form-row', h('span', { class: 'form-label' }, T('范围')), rangeIn, scanBtn, ' ', stopBtn), portHint, status, result));
            updateHints();
        }
    });
})();
