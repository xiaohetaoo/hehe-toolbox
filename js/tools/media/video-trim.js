/* 模块：多媒体处理 —— 视频裁剪（v0.5.0 新增）
 *
 * 【这个工具做什么，以及刻意不做什么】
 * 只做一件事：从一段视频里按时间截出一个片段，起点精确到帧。
 *
 * 不做转场、不做多段拼接、不做滤镜、不做时间线拖拽 —— 那些是剪辑软件的活。
 * 一个"什么都能做"的页面，第一次打开时用户要花几分钟找"我到底该点哪儿"；
 * 而这个工具的使用场景极其明确：录屏太长要截中间一段、视频前 30 秒是片头不要了。
 *
 * 【为什么要有预览播放器】
 * 这是本工具的核心判断：**裁剪的难点从来不是执行，而是决定切在哪**。
 * 只给两个数字输入框的话，用户得先用别的播放器看到 3:42，
 * 再回来手打 3:42 —— 而人眼估时间普遍差半秒到两秒，
 * 打错一个数字就得整段重来（重编码动辄几十秒）。
 * 有了播放器，切点可以是"拖到这儿、点一下"。
 *
 * （渲染层能不能播放 file:// 视频是实测过的：Electron 43 在本项目的
 *  CSP（media-src 'self' blob: file:）下可以加载并 seek，
 *  见 v0.5.0 的开发记录。不是假设。）
 */
(function () {
    const Channels = window.Channels; // IPC 通道名常量（见 lib/channels.js）
    const { register } = window.Registry;
    const { div, btn, toast, filePicker, fmtBytes, progressEl } = window.ui;
    const { invoke } = window.api;
    const S = window.Status; // 状态行语义状态（js/status.js）
    const MOD = 'media';
    /* 秒数 → mm:ss.mmm。播放器与输入框共用，保证两边永远同一个格式。 */
    function fmtClock(sec) {
        /* 【先取整到毫秒，再拆分「分:秒」】
         * 旧写法先按秒拆分、再对余数 toFixed(3)：
         *   fmtClock(59.9996)  → m=0, rest=59.9996 → toFixed(3)='60.000' → '00:60.000'
         *   fmtClock(119.9996) → '01:60.000'
         * 「秒 = 60」不是合法读数，用户会以为裁切点算错了。
         * toFixed 自己会四舍五入，但进位只发生在被格式化的那个片段里、
         * 没有传回分钟 —— 所以必须在拆分**之前**把总秒数归到毫秒精度。 */
        const raw = Math.max(0, Number(sec) || 0);
        const totalMs = Math.round(raw * 1000);
        const m = Math.floor(totalMs / 60000);
        const restMs = totalMs - m * 60000;
        const rest = restMs / 1000;
        const ss = rest.toFixed(3).padStart(6, '0');
        return String(m).padStart(2, '0') + ':' + ss;
    }
    /* "mm:ss.xxx" / "mm:ss" / "秒数" 三种写法都接受。
     * 【为什么要宽松】用户会在起点框里直接打 42（42 秒），
     * 也会从播放器复制 01:30.500。只认一种格式等于逼用户换算。 */
    function parseClock(v) {
        const s = String(v == null ? '' : v).trim();
        if (!s)
            return NaN;
        if (s.indexOf(':') < 0)
            return Number(s);
        const parts = s.split(':');
        /* 空段不能当 0：`00:` / `1::2` 旧写法会静默变成 0 或 62 秒，
         * 用户以为填错了会被拦，实际却按一个错误的时间点去切。 */
        if (parts.some((p) => String(p).trim() === ''))
            return NaN;
        if (parts.length === 2)
            return Number(parts[0]) * 60 + Number(parts[1]);
        if (parts.length === 3)
            return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
        return NaN;
    }
    const T = (zh, vars) => (typeof TT === 'function' ? TT('videotrim', zh, vars) : zh);
    register({ i18n: true,
        id: 'video-trim', name: '视频裁剪', nameEn: 'Video Trim', module: MOD, icon: 'scissors',
        desc: '按时间截取视频片段，带预览播放器、精确到帧（ffmpeg）',
        descEn: 'Cut a clip out of a video by time, with preview and frame-accurate start (ffmpeg)',
        keywords: ['视频', '裁剪', '截取', '剪辑', '切', 'trim', 'cut', '片段'],
        render(page) {
            let running = false;
            let runJobId = null;
            const picker = filePicker({
                text: T('拖入或选择要裁剪的视频'),
                single: true,
                emptyText: T('还没有选择视频'),
                filters: [{ name: T('视频'), extensions: ['mp4', 'mkv', 'mov', 'avi', 'webm', 'flv', 'wmv', 'm4v', 'ts'] }],
                onChange: (items) => {
                    if (!items.length) {
                        clearVideo();
                        return;
                    }
                    const it = items[0];
                    const ext = String(it.path).split('.').pop().toLowerCase();
                    if (ext !== 'ts' || !window.TsSniff) {
                        loadVideo(it.path);
                        return;
                    }
                    const my = ++loadSeq;
                    window.TsSniff.sniffPath(invoke, Channels.CHANNELS.FS.READ_RANGE, it.path).then((kind) => {
                        if (my !== loadSeq)
                            return;
                        if (kind === 'code') {
                            picker.clear();
                            const msg = T('检测到 TypeScript 源代码（.ts），不是视频，已忽略');
                            videoInfo.textContent = msg;
                            toast(msg, 'warn');
                            return;
                        }
                        loadVideo(it.path);
                    }).catch(() => { if (my === loadSeq)
                        loadVideo(it.path); });
                }
            });
            /* ---------- 预览区 ---------- */
            const video = h('video', {
                class: 'trim-video',
                controls: true,
                preload: 'metadata',
                style: { width: '100%', maxHeight: '340px', background: '#000', borderRadius: '6px', display: 'none' }
            });
            const videoInfo = div('field-hint', T('选择视频后可以在这里预览并定位切点'));
            const previewBox = div('');
            let meta = null;
            let loadSeq = 0;
            function clearVideo() {
                ++loadSeq;
                meta = null;
                video.removeAttribute('src');
                video.style.display = 'none';
                videoInfo.textContent = T('选择视频后可以在这里预览并定位切点');
                previewBox.innerHTML = '';
                startIn.value = '00:00.000';
                durIn.value = '';
            }
            async function loadVideo(p) {
                const my = ++loadSeq;
                previewBox.innerHTML = '';
                videoInfo.textContent = T('正在读取视频信息…');
                meta = null;
                try {
                    const m = await invoke(Channels.CHANNELS.FFMPEG.PROBE, p);
                    if (my !== loadSeq)
                        return; // 连续换文件时旧探测结果丢弃（R24-35）
                    const fmt = m.format || {};
                    const vs = (m.streams || []).find((s) => s.codec_type === 'video');
                    const hasAudio = (m.streams || []).some((s) => s.codec_type === 'audio');
                    const info = {
                        duration: Number(fmt.duration) || 0,
                        size: Number(fmt.size) || 0,
                        width: vs ? vs.width : 0,
                        height: vs ? vs.height : 0,
                        hasAudio
                    };
                    meta = info;
                    const bits = [
                        fmtClock(info.duration) + '（' + window.ui.fmtTime(info.duration * 1000) + '）',
                        info.width && info.height ? info.width + '×' + info.height : T('分辨率未知'),
                        fmtBytes(info.size),
                        hasAudio ? T('有音轨') : T('无音轨')
                    ];
                    videoInfo.textContent = bits.join(' · ');
                    /* 时长的默认值：整段。用户不从整段开始改，而是先看到"整段"
                     * 再缩窄 —— 比空着让他自己算更符合直觉。 */
                    startIn.value = '00:00.000';
                    durIn.value = fmtClock(info.duration);
                    /* file:// 直接给 <video>。CSP 里 media-src 含 file:，
                     * 实测 Electron 43 可以加载并 seek（见文件头说明）。
                     * 文件名可能含 # / ? / %：不转义时浏览器把 # 后当 fragment，
                     * 预览黑屏、seek 失效；与 auxwin/pin-2.js 的写法保持一致。 */
                    video.src = 'file:///' + encodeURI(String(p).replace(/\\/g, '/'))
                        .replace(/#/g, '%23').replace(/\?/g, '%3F');
                    video.style.display = '';
                    renderPreview();
                }
                catch (e) {
                    if (my !== loadSeq)
                        return;
                    videoInfo.textContent = T('读取失败：') + window.api.errText(e);
                    video.style.display = 'none';
                }
            }
            /* ---------- 时间输入 ---------- */
            const startIn = h('input', { class: 'input input-sm mono', value: '00:00.000', placeholder: '00:00.000', style: { width: '110px' } });
            const durIn = h('input', { class: 'input input-sm mono', placeholder: 'mm:ss.mmm', style: { width: '110px' } });
            const endShow = h('span', { class: 'field-hint mono' }, '—');
            const modeSel = h('select', { class: 'select input-sm' }, h('option', { value: 'encode' }, T('精确模式（重新编码，起点精确到帧，较慢）')), h('option', { value: 'copy' }, T('快速模式（直接复制，几秒完成，起点可能提前）')));
            /* 把「起点 + 时长」换算成「结束时间」显示给用户。
             * 用户心里的模型通常是「从 A 到 B」，而 ffmpeg 要的是「从 A 起 N 秒」，
             * 中间这个换算是工具该做的事 —— 让人自己减一遍迟早会算错。 */
            function updateEnd() {
                const st = parseClock(startIn.value);
                const du = parseClock(durIn.value);
                if (!isFinite(st) || !isFinite(du) || st < 0 || du <= 0) {
                    endShow.textContent = '—';
                    return;
                }
                endShow.textContent = fmtClock(st + du);
                /* 越界检查放在这里而不是点按钮时：用户改一个数字就立刻知道对不对。 */
                if (meta && meta.duration > 0) {
                    if (st >= meta.duration) {
                        endShow.textContent = T('起点超过视频长度（') + fmtClock(meta.duration) + '）';
                        endShow.style.color = 'var(--danger-text)';
                        return;
                    }
                    if (st + du > meta.duration + 0.05) {
                        endShow.textContent = fmtClock(st + du) + T('（超出片尾，将截到视频结束）');
                        endShow.style.color = 'var(--warning-text)';
                        return;
                    }
                }
                endShow.style.color = '';
            }
            startIn.addEventListener('input', updateEnd);
            durIn.addEventListener('input', updateEnd);
            /* 播放器时间 → 起点。这是这个工具最常用的一步：
             * 「拖到合适的位置，点一下『设为起点』」。 */
            const setStartBtn = btn(T('设为起点'), 'btn-sm btn-secondary', () => {
                if (video.style.display === 'none')
                    return toast(T('请先选择视频'), 'warn');
                startIn.value = fmtClock(video.currentTime);
                updateEnd();
            }, 'clock');
            const setEndBtn = btn(T('设为终点'), 'btn-sm btn-secondary', () => {
                if (video.style.display === 'none')
                    return toast(T('请先选择视频'), 'warn');
                const st = parseClock(startIn.value);
                if (!isFinite(st))
                    return toast(T('起点无效'), 'warn');
                const end = video.currentTime;
                if (end <= st)
                    return toast(T('终点必须晚于起点'), 'warn');
                durIn.value = fmtClock(end - st);
                updateEnd();
            }, 'clock');
            const setFullBtn = btn(T('整段'), 'btn-sm btn-text', () => {
                if (!meta)
                    return toast(T('请先选择视频'), 'warn');
                startIn.value = '00:00.000';
                durIn.value = fmtClock(meta.duration);
                updateEnd();
            });
            /* ---------- 输出预览（时长/片段大小估算） ---------- */
            function renderPreview() {
                previewBox.innerHTML = '';
                if (!meta)
                    return;
                const st = parseClock(startIn.value);
                const du = parseClock(durIn.value);
                if (!isFinite(st) || !isFinite(du) || du <= 0)
                    return;
                const card = div('card');
                card.style.border = '1px solid var(--border)';
                card.appendChild(div('card-title', T('将要截取的片段')));
                card.appendChild(window.ui.kvGrid([
                    [T('起点'), fmtClock(st)],
                    [T('终点'), fmtClock(st + du)],
                    [T('时长'), fmtClock(du)],
                    /* 这里刻意不给"预计大小"：copy 模式大小与源文件成正比、可算，
                     * 但 encode 模式完全取决于画面复杂度，估出来必然离谱。
                     * 给一个错得离谱的数字比不给更糟 —— 用户会拿它做判断。 */
                    [T('原文件'), fmtBytes(meta.size)]
                ]));
                previewBox.appendChild(card);
            }
            startIn.addEventListener('input', renderPreview);
            durIn.addEventListener('input', renderPreview);
            /* ---------- 执行 ---------- */
            const prog = progressEl();
            prog.hide();
            const status = div('field-hint', '');
            const goBtn = btn(T('开始裁剪'), 'btn-primary', run, 'scissors');
            /* 【per-run 序号 + 页面级清理 + 后台续跑】
             * ① 取消/预检阶段离页：递增序号作废在飞 run()，已发出的任务立即 kill；
             * ② 长任务已进入主进程（jobStarted）后离页：按 JobQueue 分级保留任务，
             *    原 run() 的进度与收尾继续写回保活页面，回页即接上；
             * ③ 页面被保活淘汰后重建：回页查 JOB.LIST 认领仍在跑的 vtr 任务。 */
            let trimRunSeq = 0;
            let pageUnsub = null;
            let jobStarted = false;
            let onScreen = true;
            let adoptedId = null;
            let bgPoll = null;
            function resetTrimUi() {
                goBtn.disabled = false;
                cancelBtn.disabled = true;
                try {
                    picker.setLocked(false);
                }
                catch (e) { }
            }
            function clearBgPoll() {
                if (bgPoll) {
                    clearTimeout(bgPoll);
                    bgPoll = null;
                }
            }
            function finishAdopted(msg, state) {
                clearBgPoll();
                if (pageUnsub) {
                    try {
                        pageUnsub();
                    }
                    catch (e) { }
                    pageUnsub = null;
                }
                adoptedId = null;
                running = false;
                jobStarted = false;
                runJobId = null;
                resetTrimUi();
                try {
                    prog.hide();
                    prog.set(0);
                }
                catch (e) { }
                /* 收尾文案是终态（结束/已取消），不能挂 running：那会让状态行语义与事实相反。 */
                if (msg)
                    S.set(status, state || 'done', msg);
            }
            function detachAdopted() {
                clearBgPoll();
                if (pageUnsub) {
                    try {
                        pageUnsub({ retire: false });
                    }
                    catch (e) { }
                    pageUnsub = null;
                }
                adoptedId = null;
                running = false;
                jobStarted = false;
                runJobId = null;
                resetTrimUi();
            }
            function adoptJob(id) {
                adoptedId = id;
                runJobId = id;
                running = true;
                jobStarted = false;
                goBtn.disabled = true;
                cancelBtn.disabled = false;
                try {
                    picker.setLocked(true);
                }
                catch (e) { }
                try {
                    prog.show();
                    prog.set(0);
                }
                catch (e) { }
                S.set(status, 'running', T('检测到后台裁剪任务，正在接上进度…'));
                status.style.color = '';
                if (window.JobPrefix && typeof window.JobPrefix.subscribe === 'function') {
                    pageUnsub = window.JobPrefix.subscribe('vtr', (d) => {
                        try {
                            const j = JSON.parse(d.data || '{}');
                            if (j.notice === 'hw-fallback')
                                S.set(status, 'running', T('硬件编码失败，已自动改用 CPU，文件仍会正常完成'));
                            if (j.pct != null) {
                                prog.set(j.pct);
                                S.set(status, 'running', T('后台裁剪中：') + Math.round(j.pct || 0) + '%');
                            }
                        }
                        catch (e) { }
                    }, { claimId: id });
                }
                const poll = async () => {
                    if (adoptedId !== id || !onScreen)
                        return;
                    let list;
                    try {
                        list = await invoke(Channels.CHANNELS.JOB.LIST);
                    }
                    catch (e) {
                        list = null;
                    }
                    if (adoptedId !== id || !onScreen)
                        return;
                    const still = Array.isArray(list) && list.some(it => it && String(it.id || '') === id);
                    if (!still) {
                        finishAdopted(T('后台裁剪任务已结束'));
                        return;
                    }
                    bgPoll = setTimeout(poll, 1500);
                };
                clearBgPoll();
                bgPoll = setTimeout(poll, 1500);
            }
            async function checkBackgroundJob() {
                if (adoptedId || running || !onScreen)
                    return;
                const JL = Channels.CHANNELS.JOB && Channels.CHANNELS.JOB.LIST;
                const JP = window.JobPrefix;
                if (!JL || !JP || typeof JP.belongsTo !== 'function')
                    return;
                let list;
                try {
                    list = await invoke(JL);
                }
                catch (e) {
                    return;
                }
                if (adoptedId || running || !onScreen)
                    return;
                const found = (Array.isArray(list) ? list : []).find((it) => it && JP.belongsTo(String(it.id || ''), 'vtr'));
                if (found)
                    adoptJob(String(found.id));
            }
            function cancelRun() {
                if (adoptedId) {
                    const id = adoptedId;
                    finishAdopted(T('已取消后台裁剪'), 'cancelled');
                    invoke(Channels.CHANNELS.JOB.KILL, id).catch(() => { });
                    return;
                }
                trimRunSeq++;
                jobStarted = false;
                if (runJobId) {
                    invoke(Channels.CHANNELS.JOB.KILL, runJobId).catch(() => { });
                    runJobId = null;
                    if (pageUnsub) {
                        try {
                            pageUnsub();
                        }
                        catch (e) { }
                        pageUnsub = null;
                    }
                }
                /* 无 runJobId 时保留订阅到首个事件：accepted 可能在取消时仍在路上，
                 * 由回调的过期分支拿到 id 后立即 kill 并退订；invoke 失败由 finally 清理。 */
                running = false;
                try {
                    resetTrimUi();
                    prog.hide();
                    prog.set(0);
                    S.set(status, 'cancelled', T('已取消裁剪（残片已清理）'));
                    status.style.color = '';
                }
                catch (e) { }
            }
            function shouldKeepTrimJob(leftPage) {
                /* 长任务已在主进程运行且分级为可续跑（vtr 是 long 档）：保留任务与订阅，
                 * 原 run() 收尾会继续更新这块保活 DOM；回页 onEnter 恢复按钮状态。 */
                return leftPage !== false && jobStarted
                    && typeof window.shouldKillJob === 'function' && !window.shouldKillJob(runJobId);
            }
            function abortTrimRun(leftPage) {
                trimRunSeq++;
                jobStarted = false;
                if (runJobId) {
                    invoke(Channels.CHANNELS.JOB.KILL, runJobId).catch(() => { });
                    runJobId = null;
                    if (pageUnsub) {
                        try {
                            pageUnsub();
                        }
                        catch (e) { }
                        pageUnsub = null;
                    }
                }
                /* 无 runJobId 时保留订阅到首个事件：accepted 可能在取消时仍在路上，
                 * 由回调的过期分支拿到 id 后立即 kill 并退订；invoke 失败由 finally 清理。 */
                running = false;
                try {
                    resetTrimUi();
                    prog.hide();
                    prog.set(0);
                    /* 【文案要分清"用户取消"与"离开页面"】原来两种都写「已离开页面」。 */
                    if (!S.isFinished(status)) {
                        /* 手动取消记 cancelled：若记成 left，回来时 enterPage 会把「已取消裁剪」清掉。 */
                        S.set(status, leftPage !== false ? 'left' : 'cancelled', leftPage !== false ? T('已离开页面，裁剪已取消') : T('已取消裁剪（残片已清理）'));
                        status.style.color = '';
                    }
                }
                catch (e) { }
            }
            function pageCleanup(leftPage) {
                onScreen = false;
                /* 预览正在播放时切页：DOM 摘除不会自动暂停 <video>，音轨会继续输出。
                 * 只 pause 不清 src —— 回页时用户还要看到原来的预览位置（R24-10）。 */
                try {
                    video.pause();
                }
                catch (e) { }
                if (adoptedId) {
                    detachAdopted();
                    return;
                }
                if (!running)
                    return;
                if (shouldKeepTrimJob(leftPage)) {
                    if (!S.isFinished(status)) {
                        S.set(status, 'running', T('裁剪在后台继续，可在顶栏任务中心查看进度'));
                        status.style.color = '';
                    }
                    return;
                }
                abortTrimRun(leftPage);
            }
            function enterPage() {
                onScreen = true;
                try {
                    if (running && !adoptedId) {
                        goBtn.disabled = true;
                        cancelBtn.disabled = false;
                        picker.setLocked(true);
                    }
                    else if (!running)
                        resetTrimUi();
                    if (!running && S.get(status) === 'left')
                        S.clear(status);
                }
                catch (e) { }
                checkBackgroundJob();
            }
            /* 【页面生命周期】统一接入；模块缺失时退回 App 旧钩子。 */
            const lc = window.registerPageLifecycle
                ? window.registerPageLifecycle('video-trim', {
                    onLeave() { pageCleanup(true); },
                    onEnter() { enterPage(); },
                })
                : null;
            if (!lc)
                window.App.onCleanup(() => pageCleanup(true));
            if (!lc && window.App.onEnter)
                window.App.onEnter(() => enterPage());
            const cancelBtn = btn(T('取消'), 'btn-danger-plain', () => { cancelRun(); }, 'square');
            cancelBtn.disabled = true;
            async function run() {
                if (running)
                    return;
                if (!picker.count)
                    return toast(T('请先选择视频'), 'warn');
                /* 【防重入标志必须在第一个 await 之前置位】
                 * 本工具比另外两个媒体工具更危险：running=true 原来排在
                 * FFMPEG.STATUS 与 FS.UNIQUE_PATH **两次** IPC 往返之后，
                 * 加上参数校验，窗口期更长。连点会起两个 ffmpeg 进程写同一个输出目录，
                 * 而模块级 runJobId 只留得下后一个 —— 取消只能杀掉一个，
                 * 另一路继续跑完，用户看到"取消了但文件还在变大"。
                 * 参数校验失败时也要复位，所以统一用 try/finally 收口。 */
                const runToken = ++trimRunSeq;
                running = true;
                goBtn.disabled = true;
                jobStarted = false;
                adoptedId = null;
                let unsub = null;
                function readTrimParams() {
                    const src = picker.paths[0];
                    const start = parseClock(startIn.value);
                    const du = parseClock(durIn.value);
                    if (!isFinite(start) || start < 0)
                        return { error: T('起点无效，请用 mm:ss.mmm 或秒数') };
                    if (!isFinite(du) || du <= 0)
                        return { error: T('时长无效，请用 mm:ss.mmm 或秒数') };
                    if (meta && meta.duration > 0 && start >= meta.duration) {
                        return { error: T('起点超过了视频长度（') + fmtClock(meta.duration) + '）' };
                    }
                    /* 输出路径：源文件名 + _trim + 原扩展名，走 fs:unique-path 保证不覆盖。
                     * 【为什么保留原扩展名】copy 模式下流复制不改容器格式，
                     * 把 mkv 改成 mp4 会得到一个扩展名说谎的文件；
                     * encode 模式下输出永远是 mp4 容器，所以那种情况才换扩展名。 */
                    const mode = modeSel.value;
                    const base = src.replace(/\.[^.\\/]+$/, '');
                    const ext = mode === 'copy' ? (src.match(/\.[^.\\/]+$/) || ['.mp4'])[0] : '.mp4';
                    return { src, start, du, mode, outPath: base + '_trim' + ext };
                }
                function handleTrimProgress(d, token, unsubFn) {
                    const jid = String(d.id || '');
                    if (token !== trimRunSeq) {
                        if (jid)
                            invoke(Channels.CHANNELS.JOB.KILL, jid).catch(() => { });
                        try {
                            unsubFn();
                        }
                        catch (e) { }
                        if (pageUnsub === unsubFn)
                            pageUnsub = null;
                        return;
                    }
                    if (!runJobId)
                        runJobId = jid;
                    else if (jid !== runJobId)
                        return;
                    try {
                        const j = JSON.parse(d.data || '{}');
                        if (j.notice === 'hw-fallback') {
                            S.set(status, 'running', T('硬件编码失败，已自动改用 CPU，文件仍会正常完成'));
                            return;
                        }
                        if (j.pct != null)
                            prog.set(j.pct);
                    }
                    catch (e) { }
                }
                function showTrimSuccess(r, du) {
                    prog.set(100);
                    /* 【必须显示"实际时长"而不是"请求时长"】
                     * 快速模式会把起点吸附到关键帧，成品与实际要求可能差一两秒。
                     * 实测：请求从 3.0s 切 2 秒，copy 模式下成品是 3.08 秒。
                     * 界面若只回显用户填的 2.00 秒，他下次就不敢信这个工具了。 */
                    const actual = r.duration ? fmtClock(r.duration) : fmtClock(du);
                    /* 【方向必须如实：短了就说短了】
                     * 原来用 Math.abs 再固定写「长了」。快速模式吸附关键帧后
                     * 实际**常常比请求短**，界面却一律说长了 —— 描述与事实相反，
                     * 用户会以为是"成品超长"而去反复调整参数。
                     * 现在用带符号差值：>0 长了、<0 短了、|差| < 0.15s 不提示。
                     * 展示同时保留实际时长（actual）与请求时长（fmtClock(du)）。 */
                    const drift = r.duration ? (r.duration - du) : 0;
                    S.set(status, 'done', T('完成：') + actual + '，' + fmtBytes(r.size) + ' → ' + r.out);
                    if (Math.abs(drift) > 0.15) {
                        const dirWord = drift > 0 ? T('长了') : T('短了');
                        status.textContent += T('（比请求的 ') + fmtClock(du) + ' ' + dirWord + ' '
                            + Math.abs(drift).toFixed(2) + T(' 秒，快速模式会把起点吸附到最近的关键帧）');
                        status.style.color = 'var(--warning-text)';
                    }
                    if (onScreen) {
                        toast(T('裁剪完成'), 'success');
                        if (window.ResultActions)
                            window.ResultActions.success(page, { outputs: [r.out] });
                    }
                }
                function handleTrimFailure(e, token) {
                    /* 取消/离页导致的「已取消」不是失败，不许写回复用页面。 */
                    if (token !== trimRunSeq)
                        return;
                    /* 任务中心点了取消（JOB.KILL）时 TRIM 以带 code=CANCELLED 的错误 reject，
                     * 这不是失败；不要把「失败：任务已按你的操作停止」与红色错误 toast 印给用户。 */
                    if (e && e.code === 'CANCELLED') {
                        S.set(status, 'cancelled', T('已取消裁剪（残片已清理）'));
                        status.style.color = '';
                    }
                    else {
                        S.set(status, 'error', T('失败：') + window.api.errText(e));
                        status.style.color = 'var(--danger-text)';
                        if (onScreen)
                            toast(window.api.errText(e), 'error');
                    }
                }
                function finishTrimRun(token, unsubFn) {
                    jobStarted = false;
                    /* 【过期的那趟不许改界面】用户点了取消或切走了，界面属于下一趟。 */
                    if (token === trimRunSeq) {
                        /* 复位必须无条件执行 —— 包括"参数无效"这类早退路径，
                         * 否则按钮会永久禁用、用户以为工具坏了。 */
                        running = false;
                        goBtn.disabled = false;
                        cancelBtn.disabled = true;
                        try {
                            picker.setLocked(false);
                        }
                        catch (e) { }
                        try {
                            prog.hide();
                        }
                        catch (e) { }
                    }
                    if (unsubFn) {
                        try {
                            unsubFn();
                        }
                        catch (e) { }
                    }
                    if (pageUnsub === unsubFn)
                        pageUnsub = null;
                }
                try {
                    const st = await invoke(Channels.CHANNELS.FFMPEG.STATUS).catch(() => ({ ffmpeg: null }));
                    if (runToken !== trimRunSeq)
                        return; // 预检期间被取消/切页
                    if (!st.ffmpeg) {
                        toast(T('未安装 FFmpeg，请先前往「FFmpeg 环境」安装'), 'warn');
                        window.App.openTool('ffmpeg-setup');
                        return;
                    }
                    const params = readTrimParams();
                    if (params.error)
                        return toast(params.error, 'warn');
                    const out = await invoke(Channels.CHANNELS.FS.UNIQUE_PATH, params.outPath);
                    /* UNIQUE_PATH 期间切页：不再启动 ffmpeg（finally 负责复位 running/按钮）。 */
                    if (runToken !== trimRunSeq)
                        return;
                    cancelBtn.disabled = false;
                    picker.setLocked(true);
                    prog.show();
                    prog.set(0);
                    S.set(status, 'running', T('处理中…'));
                    status.style.color = '';
                    runJobId = null;
                    unsub = window.JobPrefix.subscribe('vtr', (d) => handleTrimProgress(d, runToken, unsub));
                    /* 【交给页面级清理，不在这里追加 App.onCleanup】
                     * 见 pageCleanup 的说明：在这里注册会挂到"当前页面"的全局队列，
                     * 用户已切页时就成了新页面的负担。 */
                    pageUnsub = unsub;
                    if (runToken !== trimRunSeq)
                        return;
                    jobStarted = true;
                    try {
                        const r = await invoke(Channels.CHANNELS.FFMPEG.TRIM, {
                            input: params.src, out, start: params.start, duration: params.du, mode: params.mode
                        });
                        /* 【过期的那趟不许写界面】用户点取消/切页时 pageCleanup 已递增
                         * trimRunSeq，TRIM 会以「已取消」reject。旧实现直接进 catch，
                         * 把「失败：已取消」和红 toast 印在用户已经切到的页面上 ——
                         * 而在那一页他并没有发起过任何裁剪。 */
                        if (runToken !== trimRunSeq)
                            return;
                        showTrimSuccess(r, params.du);
                    }
                    catch (e) {
                        handleTrimFailure(e, runToken);
                    }
                }
                finally {
                    finishTrimRun(runToken, unsub);
                }
            }
            page.appendChild(div('card', div('card-title', T('选择视频')), picker.el));
            page.appendChild(div('card', div('card-title', T('预览与定位')), video, div('form-row', videoInfo), previewBox));
            const startRow = div('form-row', h('span', { class: 'form-label' }, T('起点')), startIn, setStartBtn, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('时长')), durIn, setEndBtn, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('终点')), endShow, setFullBtn);
            page.appendChild(div('card', div('card-title', T('裁剪范围')), startRow, div('form-row', h('span', { class: 'form-label' }, T('模式')), modeSel), 
            /* 把两种模式的代价写在界面上。用户选"快速"时应当知道自己在拿什么换速度，
             * 而不是切完之后发现画面从别处开始了才回来翻文档。 */
            div('form-row', h('span', { class: 'field-hint' }, T('精确模式会重新编码（画质有极小损失、耗时与片段长度成正比）；')
                + T('快速模式不重新编码，但起点会吸附到最近的关键帧，实际可能比设定早几秒，')
                + T('且不能用于需要精确起点的场合。'))), div('form-row', goBtn, ' ', cancelBtn, status, prog.el)));
            checkBackgroundJob();
            page.appendChild(div('card', div('card-title', T('说明')), div('field-hint', T('输出为「原文件名_trim.扩展名」，保存在源文件所在目录；重复裁剪不会覆盖之前的成品。')), div('field-hint', T('需要 FFmpeg。若提示未安装，请先到「FFmpeg 环境」页安装。'))));
            /* 测试钩子（只在开发态挂载，与其它媒体工具一致）。
             * 有了它，e2e 才能在不选文件对话框的前提下跑到真实裁剪路径。 */
            if (window.api.isDev) {
                /** @type {Record<string, unknown>} */
                const testHook = (window.__heheTest = window.__heheTest || {});
                testHook.videoTrim = {
                    setFile: (p) => { picker.clear(); picker.add([p]); return loadVideo(p); },
                    setRange: (s, d) => { startIn.value = s; durIn.value = d; updateEnd(); renderPreview(); },
                    setMode: (m) => { modeSel.value = m; },
                    run: () => run(),
                    meta: () => meta
                };
            }
        }
    });
})();
