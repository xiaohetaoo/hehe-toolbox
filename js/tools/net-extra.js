/* 模块：网络运维 —— Hosts 编辑 / 网速测试 / WiFi 密码 / 文件下载（独立文件，避免单文件过大） */
(function () {
    const Channels = window.Channels;
    const { register } = window.Registry;
    const { escapeHtml, div, btn, toast, copyText, fmtBytes, progressEl } = window.ui;
    const { invoke, on, isDesktop } = window.api;
    const MOD = 'net';
    const sn = window.SafeName;
    const safeNameFromUrl = (sn && sn.fromUrl)
        || ((u) => {
            const seg = String(u || '').split('?')[0].split('#')[0].split('/').pop() || '';
            return seg.replace(/[\\/]/g, '_') || 'download.bin';
        });
    const T = (zh, vars) => (typeof TT === 'function' ? TT('nettools', zh, vars) : zh);
    const opRecord = (entry) => {
        try {
            const J = window.OpJournal;
            if (J)
                J.record(entry);
        }
        catch (e) { /* 记录失败不影响主操作 */ }
    };
    register({ i18n: true,
        id: 'hosts-edit', name: 'Hosts 编辑', nameEn: 'Hosts Editor', module: MOD, icon: 'file-text',
        desc: '快速编辑系统 Hosts，支持备份还原（写入需管理员权限）', descEn: 'Edit the hosts file with backup and one-click restore',
        keywords: ['hosts', '域名', '解析'],
        render(page) {
            const alive = () => page.isConnected !== false;
            const ta = h('textarea', { class: 'pane-ta mono', style: { minHeight: '320px', fontSize: '12px' } });
            const pathEl = div('field-hint', '');
            const status = h('div', { class: 'field-hint' }, '');
            let saving = false, backing = false, restoring = false;
            let loadSeq = 0;
            async function load() {
                const my = ++loadSeq;
                try {
                    const r = await invoke(Channels.CHANNELS.HOSTS.READ);
                    if (my !== loadSeq || !alive())
                        return;
                    ta.value = r.content;
                    pathEl.textContent = r.path;
                }
                catch (e) {
                    if (my === loadSeq && alive())
                        toast(window.api.errText(e), 'error');
                }
            }
            const saveBtn = btn(T('保存并刷新 DNS'), 'btn-primary', async () => {
                if (saving)
                    return;
                saving = true;
                saveBtn.disabled = true;
                try {
                    await invoke(Channels.CHANNELS.HOSTS.WRITE, ta.value);
                    if (!alive())
                        return;
                    status.innerHTML = '<span class="status-ok">✓ ' + T('已保存并刷新 DNS 缓存') + '</span>';
                    toast(T('Hosts 已保存'), 'success');
                    try {
                        const baks = await invoke(Channels.CHANNELS.HOSTS.BACKUPS);
                        const bak = Array.isArray(baks) && baks.length ? baks.slice().sort().reverse()[0] : '';
                        if (bak) {
                            opRecord({
                                kind: 'hosts', title: T('已保存 Hosts 并刷新 DNS 缓存'),
                                detail: T('修改前的 hosts 已自动备份，可一键还原'),
                                undoKind: 'hosts-restore', payload: { backupPath: bak },
                            });
                        }
                    }
                    catch (e) { /* 备份列表读不到不影响已完成的保存 */ }
                }
                catch (e) {
                    if (!alive())
                        return;
                    status.innerHTML = T('<span class="status-err">✗ {v0}</span><br><span class="field-hint">提示：修改 hosts 需要管理员权限，请以管理员身份运行核核工具箱后再试。</span>', { v0: escapeHtml(window.api.errText(e)) });
                    toast(T('保存失败：') + window.api.errText(e), 'error');
                }
                finally {
                    saving = false;
                    saveBtn.disabled = false;
                }
            }, 'save');
            const bakBtn = btn(T('备份当前'), 'btn-sm btn-secondary', async () => {
                if (backing)
                    return;
                backing = true;
                bakBtn.disabled = true;
                try {
                    const r = await invoke(Channels.CHANNELS.HOSTS.BACKUP);
                    if (alive())
                        toast(T('已备份：') + r.name, 'success');
                }
                catch (e) {
                    if (alive())
                        toast(window.api.errText(e), 'error');
                }
                finally {
                    backing = false;
                    bakBtn.disabled = false;
                }
            });
            const restoreBtn = btn(T('从备份还原…'), 'btn-sm btn-secondary', async () => {
                if (restoring)
                    return;
                restoring = true;
                restoreBtn.disabled = true;
                try {
                    const list = await invoke(Channels.CHANNELS.HOSTS.BACKUPS);
                    if (!alive())
                        return;
                    if (!list.length)
                        return toast(T('没有备份'), 'warn');
                    const p = await invoke(Channels.CHANNELS.DIALOG.OPEN, { defaultPath: list[0], properties: ['openFile'] });
                    if (!alive() || !p || !p[0])
                        return;
                    /* 【覆盖系统文件必须是危险确认】这是用一份备份整体替换 hosts，
                     * 确认框要走 danger（红色主按钮）+ 说清"原内容会被覆盖"，
                     * 与同页「保存」「备份」这类非破坏操作的浅色确认区分开。 */
                    if (!(await window.ui.confirmBox({
                        title: T('还原 Hosts'),
                        message: T('将用选中的备份文件整体覆盖当前 hosts（原内容会被替换，且不进回收站）。确定继续？'),
                        danger: true, okText: T('覆盖'),
                    })))
                        return;
                    if (!alive())
                        return;
                    await invoke(Channels.CHANNELS.HOSTS.RESTORE, p[0]);
                    if (!alive())
                        return;
                    toast(T('已还原'), 'success');
                    load();
                }
                catch (e) {
                    if (alive())
                        toast(window.api.errText(e), 'error');
                }
                finally {
                    restoring = false;
                    restoreBtn.disabled = false;
                }
            });
            page.appendChild(div('card', div('card-title', T('Hosts 文件'), pathEl), div('form-row', saveBtn, bakBtn, restoreBtn), ta, status));
            load();
        }
    });
    /* ---------- 网速测试 ---------- */
    register({ i18n: true,
        id: 'speedtest', name: '网速测试', nameEn: 'Speed Test', module: MOD, icon: 'wifi',
        desc: '下载/上传带宽测速（Cloudflare 节点，主动触发联网）', descEn: 'Measure download and upload speed',
        keywords: ['网速', '带宽', '测速'],
        render(page) {
            const canvas = h('canvas', { style: { width: '100%', height: '180px' } });
            const chart = window.ui.lineChart(canvas, { max: null });
            const downEl = h('div', { class: 'stat-num' }, '--');
            const upEl = h('div', { class: 'stat-num' }, '--');
            const status = h('span', { class: 'field-hint' }, '');
            let samples = [];
            let unsub = null;
            let speedJobId = null;
            let disposed = false;
            /* 【每轮测速的序号】切页只把 disposed 置 true 还不够：
             * 页面保活复用回来后 disposed 必须复位，否则按钮永远静默失效；
             * 可一旦复位，上一轮还没返回的 invoke 又会把旧结果写进新页面。
             * 所以用序号区分“这一轮还算不算数”，disposed 只负责挡隐藏页。 */
            let speedRunSeq = 0;
            /* 【页面生命周期】cleanup 与 onEnter 一并交给统一接入。 */
            const lc_speedtest = window.registerPageLifecycle
                ? window.registerPageLifecycle('speedtest', {
                    onLeave() {
                        disposed = true;
                        speedRunSeq++;
                        if (unsub) {
                            try {
                                unsub();
                            }
                            catch (e) { }
                            unsub = null;
                        }
                        if (speedJobId) {
                            invoke(Channels.CHANNELS.JOB.KILL, speedJobId).catch(() => { });
                            speedJobId = null;
                        }
                        /* 复用回来时按钮必须是可点的；这里先把"测试中"的假状态清掉。 */
                        try {
                            status.textContent = '';
                        }
                        catch (e) { }
                    },
                    /* 保活页切回来：复位隐藏标记和按钮，允许重新测速。
                     * 旧 invoke 由 speedRunSeq 判废，不会把上一轮结果写回这一页。 */
                    onEnter() {
                        disposed = false;
                        downBtn.disabled = upBtn.disabled = false;
                    },
                })
                : null;
            if (!lc_speedtest && window.App && App.onCleanup) {
                App.onCleanup(() => {
                    disposed = true;
                    speedRunSeq++;
                    if (unsub) {
                        try {
                            unsub();
                        }
                        catch (e) { }
                        unsub = null;
                    }
                    if (speedJobId) {
                        invoke(Channels.CHANNELS.JOB.KILL, speedJobId).catch(() => { });
                        speedJobId = null;
                    }
                    try {
                        status.textContent = '';
                    }
                    catch (e) { }
                });
            }
            if (!lc_speedtest && window.App && App.onEnter) {
                App.onEnter(() => {
                    disposed = false;
                    downBtn.disabled = upBtn.disabled = false;
                });
            }
            const downBtn = btn(T('测下载'), 'btn-primary', () => run('down'), 'download');
            const upBtn = btn(T('测上传'), 'btn-secondary', () => run('up'), 'upload');
            async function run(dir) {
                function showSpeedSuccess(r) {
                    const mbps = r.mbps;
                    if (dir === 'down')
                        downEl.textContent = mbps.toFixed(1);
                    else
                        upEl.textContent = mbps.toFixed(1);
                    status.textContent = T('完成：{v0} / {v1}s', { v0: fmtBytes(r.bytes), v1: r.elapsed.toFixed(1) });
                    if (r.samples && r.samples.length) {
                        samples = r.samples.map((s) => s.mbps);
                        chart.draw(samples, { max: samples.reduce((a, b) => (a > b ? a : b), 10) * 1.3 });
                    }
                }
                function finishSpeedRun() {
                    if (myRun === speedRunSeq && !disposed) {
                        downBtn.disabled = upBtn.disabled = false;
                    }
                    if (myRun === speedRunSeq) {
                        if (unsub) {
                            try {
                                unsub();
                            }
                            catch (e) { }
                            unsub = null;
                        }
                        speedJobId = null;
                    }
                }
                function claimSpeedId(id) {
                    if (speedId)
                        return id === speedId;
                    if (window.JobPrefix && window.JobPrefix.belongsTo(String(id), SPEED_PREFIX)) {
                        speedId = id;
                        speedJobId = id;
                        return true;
                    }
                    return false;
                }
                function handleSpeedSample(d) {
                    try {
                        if (!d || !d.id)
                            return;
                        if (myRun !== speedRunSeq || disposed) {
                            /* 这一轮已过期：若刚认领到 id，必须立刻杀掉，别留孤儿测速。 */
                            if (!speedId && window.JobPrefix && window.JobPrefix.belongsTo(String(d.id), SPEED_PREFIX)) {
                                try {
                                    invoke(Channels.CHANNELS.JOB.KILL, d.id).catch(() => { });
                                }
                                catch (e) { }
                            }
                            return;
                        }
                        if (!claimSpeedId(d.id))
                            return;
                        const j = JSON.parse(d.data || '');
                        if (j.samples && j.samples.length) {
                            samples = j.samples.map((s) => s.mbps);
                            /* 【不能用 Math.max(10, ...samples)】
                             * 展开传参在数组很大时会抛 RangeError: Maximum call stack size
                             * exceeded，而报错跟"测速失败"毫无关系，用户猜不到原因。
                             * 本项目已有一道守卫（test-lib 的断言 15）专门拦这种写法，
                             * 但它的正则只匹配「... 是第一个实参」，这一行 ... 在第二位，
                             * 一直漏检。守卫已改成配平括号判实参表（见该断言注释），
                             * 这里同步改成 reduce，语义不变（下限 10）。 */
                            const peak = samples.reduce((a, b) => (a > b ? a : b), 10);
                            chart.draw(samples, { max: peak * 1.3 });
                        }
                    }
                    catch (e) { }
                }
                if (disposed)
                    return;
                if (!isDesktop)
                    return toast(T('桌面端可用（需联网）'), 'warn');
                if (unsub) {
                    try {
                        unsub();
                    }
                    catch (e) { }
                    unsub = null;
                } // 防连点：先退订上一轮
                const myRun = ++speedRunSeq;
                const SPEED_PREFIX = 'speed';
                let speedId = null;
                downBtn.disabled = upBtn.disabled = true;
                status.textContent = T('测试中…');
                samples = [];
                /* job:stream 是全局通道，必须只认本次测速的 id，
                   否则别的任务发来的 samples 会被画到这条曲线上。
                 *
                 * 【必须按前缀认领，不能"先到先得"】
                 * 原写法 `if (!speedId) speedId = d.id` 会**接管第一个到来的任何 id** ——
                 * 只要此刻别的任务（哈希、压缩、下载）恰好在广播，它抢到的就是
                 * 别人的 id，接着要么把别人的进度当成测速数据画出来，
                 * 要么因为 id 不匹配而把自己真实的事件全过滤掉（曲线一直是空的）。
                 * 主进程 net:speedtest 用 'speed' 前缀生成任务 id（见 lib/job-id.js），
                 * 所以这里只接受该前缀：`speed` + 纯数字，形如 speed123。
                 * 与文件下载页（dlg 前缀）保持同一套判定口径。 */
                unsub = on('job:stream', handleSpeedSample);
                try {
                    const r = await invoke(Channels.CHANNELS.NET.SPEEDTEST, { direction: dir, seconds: 10 });
                    if (disposed || myRun !== speedRunSeq)
                        return;
                    showSpeedSuccess(r);
                }
                catch (e) {
                    /* 测速走 fetch，失败时 e.message 是 "fetch failed" —— 换成中文归因 */
                    if (!disposed && myRun === speedRunSeq)
                        status.textContent = '✗ ' + (window.NetError ? window.NetError.text(e) : e.message);
                }
                finally {
                    /* 过期轮的 finally 不能碰当前轮的按钮、订阅和 jobId：
                     * 否则会把用户刚发起的新测速退订掉，或把按钮重新点亮。 */
                    finishSpeedRun();
                }
            }
            page.appendChild(div('card', div('card-title', T('带宽测试')), div('form-row', downBtn, ' ', upBtn, status), h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', margin: '12px 0' } }, div('', h('div', { class: 'field-hint' }, T('下载速度 Mbps')), downEl), div('', h('div', { class: 'field-hint' }, T('上传速度 Mbps')), upEl)), div('field-hint', T('实时速率（Mbps）')), canvas, div('field-hint', T('默认使用 Cloudflare 测速节点，仅在你点击按钮时联网'))));
        }
    });
    /* ---------- WiFi 密码查看 ---------- */
    register({ i18n: true,
        id: 'wifi-password', name: 'WiFi 密码查看', nameEn: 'Wi-Fi Passwords', module: MOD, icon: 'wifi',
        desc: '列出本机已保存的 WiFi 并查看其连接密码', descEn: 'List saved Wi-Fi profiles and their keys',
        keywords: ['wifi', '密码', '无线', 'wlan'],
        render(page) {
            const listBox = div('');
            const status = h('span', { class: 'field-hint' }, '');
            let loadSeq = 0;
            const refreshBtn = btn(T('重新加载'), 'btn-sm btn-secondary', load, 'refresh');
            async function load() {
                const my = ++loadSeq;
                listBox.innerHTML = '';
                listBox.appendChild(window.ui.loadingBlock(T('读取已保存的 WiFi…')));
                try {
                    const r = await invoke(Channels.CHANNELS.WIFI.PROFILES);
                    if (my !== loadSeq)
                        return;
                    listBox.innerHTML = '';
                    status.textContent = T('{v0} 个配置文件', { v0: r.names.length });
                    for (const name of r.names) {
                        const row = div('form-row', h('span', { class: 'mono', style: { flex: '1' } }, name), h('span', { class: 'field-hint wifi-key' }, '—'));
                        row.appendChild(btn(T('查看密码'), 'btn-sm btn-text', async () => {
                            const keyEl = row.querySelector('.wifi-key');
                            const myLoad = loadSeq;
                            keyEl.textContent = T('查询中…');
                            try {
                                const k = await invoke(Channels.CHANNELS.WIFI.KEY, name);
                                if (myLoad !== loadSeq)
                                    return;
                                keyEl.textContent = k.key ? k.key : T('（开放网络无密码）');
                                // 反复点「查看密码」会重复追加「复制」按钮，一行里堆出好几个
                                if (k.key && !row.querySelector('.wifi-copy')) {
                                    row.appendChild(btn(T('复制'), 'btn-sm btn-text wifi-copy', () => copyText(k.key || '')));
                                }
                            }
                            catch (e) {
                                if (myLoad === loadSeq)
                                    keyEl.textContent = '✗ ' + window.api.errText(e);
                            }
                        }));
                        listBox.appendChild(row);
                    }
                }
                catch (e) {
                    if (my !== loadSeq)
                        return;
                    listBox.innerHTML = '';
                    listBox.appendChild(div('field-err', '✗ ' + window.api.errText(e)));
                }
            }
            page.appendChild(div('card', div('card-title', T('已保存的 WiFi')), div('form-row', refreshBtn, status), listBox, div('field-hint', T('密码来自 Windows 已保存的无线网络配置，仅在本机读取，不会上传'))));
            load();
        }
    });
    /* ---------- 文件下载器 ---------- */
    register({ i18n: true,
        id: 'downloader', name: '文件下载', nameEn: 'Downloader', module: MOD, icon: 'download',
        desc: '下载直链文件：断点续传、自动重试、实时进度', descEn: 'Download files with resume support and a progress bar',
        keywords: ['下载', 'download', '直链', 'url'],
        render(page) {
            const urlIn = h('input', { class: 'input mono', placeholder: T('https://… 直链地址'), style: { flex: '1' } });
            const fileIn = h('input', { class: 'input input-sm', placeholder: T('保存路径（留空 = 数据目录/文件名）'), style: { flex: '1' } });
            const pickBtn = btn(T('选择…'), 'btn-sm btn-secondary', async () => {
                try {
                    const p = await invoke(Channels.CHANNELS.DIALOG.SAVE, {});
                    if (p)
                        fileIn.value = p;
                }
                catch (e) {
                    if (fileIn.isConnected)
                        toast(T('打开保存框失败：') + String(e?.message || e), 'error');
                }
            });
            const prog = progressEl();
            prog.hide();
            const status = h('span', { class: 'field-hint' }, '');
            const startBtn = btn(T('开始下载'), 'btn-primary', start, 'download');
            /* 【取消必须立刻生效】（同 Ping/追踪）
             * 原实现只 `if (jobId) kill`：在 await NET.DOWNLOAD 的窗口里 jobId
             * 还是 null，点取消失效；invoke 返回后 token 未变，下载照样开始。
             * 取消要做四件事，缺一不可：
             *   ① 递增序号 —— 让在飞的 start 在返回点作废（并自杀 job）；
             *   ② 有 id 就 kill（已经跑起来的下载）；
             *   ③ 退订并复位按钮/进度 —— 立刻把界面还回"没在下载"；
             *   ④ jobId 置空 —— 否则 later 的 finally 会以为还有活任务。 */
            function doCancel() {
                downloadRunSeq++;
                /* 【用户点「取消」是无条件 kill，不能套离页判据】
                 * 这里原来写的是 `if (jobId && shouldKillJob(jobId))`。下载是 bg 档，
                 * shouldKillJob 恒返回 false —— 于是点取消后：任务继续在后台下载、
                 * 界面立刻写成「已取消」并把 jobId 置空（从此谁也停不掉它）。
                 * shouldKillJob 回答的是「**离页**时该不该杀」，与"用户已经明确要求停"
                 * 是两件事：离页可以留，点取消必须停。 */
                if (jobId) {
                    invoke(Channels.CHANNELS.JOB.KILL, jobId).catch(() => { });
                }
                jobId = null;
                dropSub();
                try {
                    startBtn.disabled = false;
                    stopBtn.disabled = true;
                    prog.hide();
                    status.textContent = T('已取消');
                }
                catch (e) { }
            }
            const stopBtn = btn(T('取消'), 'btn-danger-plain', doCancel, 'square');
            stopBtn.disabled = true;
            let jobId = null, unsub = null;
            /* 【一个页面同时最多一个订阅】
             * 原来每次 start() 都无条件 subscribe('dlg') 并覆盖 unsub 引用：
             *   · 第一次下载完成后 finally 不退订（jobId 非空那条分支没退）；
             *   · 第二次下载覆盖 unsub，第一次的监听器再也拿不到引用 → 永久残留，
             *     其闭包还持有旧 DOM 与进度条；
             *   · 离开页面只退订最后一个，前面的全泄漏。
             * 多次下载后 window.api 的 job:stream 监听器线性增长。
             * 收口：进 start 先退旧的；done 分支退订；页面 cleanup 退当前。 */
            function dropSub() {
                if (unsub) {
                    try {
                        unsub();
                    }
                    catch (e) { }
                    unsub = null;
                }
            }
            /* 【per-run token】每次点「开始下载」领一个序号。
             * 为什么不能用布尔 pageDead：
             *   onEnter 把 pageDead 置 false 会引入竞态 —— 用户点下载后立刻切走，
             *   此时 invoke 还没返回、jobId 仍是 null，cleanup 杀不到任何东西；
             *   等返回时 pageDead 已被 onEnter 复位成 false，那个 job 就漏杀了，
             *   变成后台孤儿下载（用户以为切页就取消了）。
             * 序号方案没有这个窗口：cleanup 递增序号后，任何**旧**请求返回时
             * 序号必然不等，于是无条件 kill 它自己拿到的 id；新请求领的是新序号，
             * 不会被误杀。 */
            let downloadRunSeq = 0;
            /* 【页面生命周期】交给统一接入（模块缺失时是空壳，但 onLeave 仍执行）。 */
            const lc_downloader = window.registerPageLifecycle
                ? window.registerPageLifecycle('downloader', {
                    onLeave() {
                        downloadRunSeq++;
                        dropSub();
                        /* 分级：下载属 bg 档，离页后继续；Ping/追踪属 kill 档，照旧杀掉。 */
                        if (jobId && window.shouldKillJob(jobId)) {
                            invoke(Channels.CHANNELS.JOB.KILL, jobId).catch(() => { });
                        }
                        jobId = null;
                        /* 界面复位：复用回来后不该停在"下载中"的灰按钮状态 */
                        try {
                            startBtn.disabled = false;
                            stopBtn.disabled = true;
                        }
                        catch (e) { }
                    },
                })
                : null;
            if (!lc_downloader)
                window.App.onCleanup(() => {
                    downloadRunSeq++;
                    dropSub();
                    /* 分级：下载属 bg 档，离页后继续；Ping/追踪属 kill 档，照旧杀掉。 */
                    if (jobId && window.shouldKillJob(jobId)) {
                        invoke(Channels.CHANNELS.JOB.KILL, jobId).catch(() => { });
                    }
                    jobId = null;
                    /* 界面复位：复用回来后不该停在"下载中"的灰按钮状态 */
                    try {
                        startBtn.disabled = false;
                        stopBtn.disabled = true;
                    }
                    catch (e) { }
                });
            async function start() {
                /* 重入保护：上一次的订阅必须先退掉，否则同一页面会同时有两个
                 * job:stream 监听器认领同一批事件（进度条被写两遍）。
                 * 【这里写内联退订而不是 dropSub()】start() 会被
                 * scripts/test-download-finish.js 单独抠出来求值（它验的是
                 * "抛错后界面要复位"），而 dropSub 定义在 start 之外、那个环境里
                 * 不存在。内联写法让 start 自包含，测试与实现不必互相迁就。
                 * 语义与 dropSub 完全一致（退订 + 置空）。 */
                if (unsub) {
                    try {
                        unsub();
                    }
                    catch (e) { }
                    unsub = null;
                }
                const runToken = ++downloadRunSeq;
                const url = urlIn.value.trim();
                if (!/^https?:\/\//.test(url))
                    return toast(T('请输入 http(s) 直链'), 'warn');
                async function resolveDownloadOutput() {
                    let out = fileIn.value.trim();
                    if (!out) {
                        const info = await invoke(Channels.CHANNELS.APP.GET_INFO).catch(() => null);
                        out = (info && info.userData ? info.userData : 'C:/Users/Public/Downloads') + '/' + safeNameFromUrl(url);
                    }
                    return out;
                }
                async function runDownload(out) {
                    try {
                        const r = await invoke(Channels.CHANNELS.NET.DOWNLOAD, { url, out });
                        if (runToken !== downloadRunSeq) {
                            applyStaleCleanup(r);
                            return;
                        }
                        jobId = r.id || null;
                    }
                    catch (err) {
                        showDownloadError(err);
                    }
                    finally {
                        finishDownload();
                    }
                }
                function applyStaleCleanup(r) {
                    if (r && r.id)
                        invoke(Channels.CHANNELS.JOB.KILL, r.id).catch(() => { });
                    else if (jobId)
                        invoke(Channels.CHANNELS.JOB.KILL, jobId).catch(() => { });
                    jobId = null;
                    if (unsub) {
                        try {
                            unsub();
                        }
                        catch (e) { }
                        unsub = null;
                    }
                    prog.hide();
                }
                function showDownloadError(err) {
                    if (runToken !== downloadRunSeq)
                        return;
                    const errMsg = window.api.errText ? window.api.errText(err) : err?.message || T('下载失败');
                    status.textContent = '✗ ' + errMsg;
                    toast(T('下载失败：') + errMsg, 'error');
                }
                function finishDownload() {
                    const stale = runToken !== downloadRunSeq;
                    if (stale || !jobId) {
                        startBtn.disabled = false;
                        stopBtn.disabled = true;
                        prog.hide();
                        if (unsub) {
                            try {
                                unsub();
                            }
                            catch (e) { }
                            unsub = null;
                        }
                        if (stale)
                            jobId = null;
                    }
                }
                function applyDownloadEvent(j, out) {
                    if (j.pct != null) {
                        prog.set(j.pct);
                        status.textContent = `${(j.mb || 0).toFixed(1)} / ${(j.totalMB || 0).toFixed(1)} MB（${(j.pct || 0).toFixed(0)}%）`;
                    }
                    if (j.label && j.pct == null)
                        status.textContent = j.label;
                    if (j.done)
                        finishStreamDone(j, out);
                }
                function finishStreamDone(j, out) {
                    startBtn.disabled = false;
                    stopBtn.disabled = true;
                    jobId = null;
                    prog.hide();
                    status.textContent = j.ok ? T('✓ 已保存：{v0}', { v0: j.out || out }) : '✗ ' + (j.error || T('失败'));
                    if (j.ok)
                        toast(T('下载完成：') + (j.out || out), 'success');
                    if (unsub) {
                        try {
                            unsub();
                        }
                        catch (e) { }
                        unsub = null;
                    }
                }
                const out = await resolveDownloadOutput();
                /* 【订阅之前再判一次 token】
                 * GET_INFO 是一个 await：用户可能在这段时间里离开页面（cleanup 已经
                 * downloadRunSeq++ 并 dropSub）。此时若继续往下走，会**在页面已离开
                 * 之后新建一个订阅** —— 那个订阅没有任何人负责退订（cleanup 早就跑完了），
                 * 永久残留并持有旧 DOM；而且这时还没动过进度条和按钮，直接退出即可，
                 * 不能 hide/复位（可能已经是新一轮在用的进度条）。 */
                if (runToken !== downloadRunSeq)
                    return;
                prog.show();
                status.textContent = T('连接中…');
                startBtn.disabled = true;
                stopBtn.disabled = false;
                /* job:stream 是全局通道，TTS/卸载/媒体转换等任务结束时都会广播 {done:true}。
                   而 net:download 的 id 要等 invoke 返回才有，注册监听时还拿不到 ——
                   所以先记下「本次下载的 id 前缀」：主进程用 'dlg' 前缀生成下载任务 id
                   （原来是 'dl2'，而 'dl' 是它的真前缀，`dl2123` 会被 FFmpeg 下载页
                   误认为是自己的任务，已改成不等长的 dlg），
                   监听里只认这个前缀 + 已知 id，别的事件一律忽略，避免被别的任务提前判完成。 */
                /* 【myPrefixSeen 已删除】改用 JobPrefix.subscribe('dlg')，
                 * 它内部维护 claimedId，语义与原来的 "先认领前缀、之后严格比对" 完全一致；
                 * 外层这里只剩 jobId 的业务比对（jobId 是 invoke 返回后才有的，
                 * 用于「取消」时传 job:kill）。 */
                unsub = window.JobPrefix.subscribe('dlg', (d) => {
                    try {
                        const j = JSON.parse(d.data || '');
                        /* 【取消按钮不能依赖 invoke 返回值】
                         * jobId 要等 net:download 返回（主进程真的开始下载）才有，
                         * 而第一条 job:stream 往往比这个返回值更早到。
                         * 不在事件里认领的话，那段时间点「取消」毫无反应 ——
                         * 用户看到进度在动、按钮却是死的。
                         * 认领后 job:kill 立刻有对象可杀（与 av-convert.js 同一做法）。 */
                        if (!jobId)
                            jobId = d.id;
                        if (jobId && d.id !== jobId)
                            return;
                        applyDownloadEvent(j, out);
                    }
                    catch (e) { }
                });
                /* 【invoke 必须有收尾，否则失败后界面永久卡死】
                 * 主进程在两种情况下会抛错：保存路径命中 checkOverwritable（选了系统关键目录），
                 * 或 fs.existsSync(out) 为真（目标已存在）。最容易踩的是第二条 ——
                 * 保存路径留空时 out 由 url 推导，**同一个 URL 下载第二次必然撞上**。
                 * 原来这里是裸 await：抛错后
                 *   · 产生一个未捕获 rejection；
                 *   · 状态永远停在「连接中…」；
                 *   · 开始按钮永久置灰（没有 finally 复位）；
                 *   · 取消按钮因为 jobId 还是 null 而完全无效；
                 *   · unsub 泄漏到下一次进页面（切页时 onCleanup 已跑过）。
                 * 现在把整段包进 try/finally，失败路径也要把界面还回可用状态。 */
                await runDownload(out);
            }
            page.appendChild(div('card', div('card-title', T('下载')), div('form-row', urlIn), div('form-row', fileIn, pickBtn), div('form-row', startBtn, ' ', stopBtn, prog.el, status), div('field-hint', T('支持断点续传与失败自动重试（6 次）'))));
        }
    });
})();
