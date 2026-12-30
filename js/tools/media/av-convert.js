/* 模块：多媒体处理 —— av-convert（任务 9 从 media.js 拆出，逻辑逐字搬移，未改语义） */
(function () {
    const Channels = window.Channels; // IPC 通道名常量（见 lib/channels.js）
    const { register } = window.Registry;
    const { escapeHtml, div, btn, toast, filePicker } = window.ui;
    const { invoke } = window.api;
    const S = window.Status; // 状态行语义状态（js/status.js）
    const MOD = 'media';
    const T = (zh, vars) => (typeof TT === 'function' ? TT('avconvert', zh, vars) : zh);
    register({ i18n: true,
        id: 'av-convert', name: '音视频格式转换', nameEn: 'Media Convert', module: MOD, icon: 'film',
        desc: '批量转换格式、压缩、提取音频、转 GIF，参数可调', descEn: 'Convert audio and video between formats, choose codec, bitrate and resolution',
        keywords: ['转换', 'ffmpeg', '压缩', '音频', 'gif'],
        render(page) {
            // 文件清单/删除/进度行统一由 filePicker 负责（见下方 picker）
            const fmtSel = h('select', { class: 'select input-sm' }, ...['mp4', 'mkv', 'webm', 'mp3', 'm4a', 'wav', 'flac', 'gif'].map(f => h('option', { value: f }, f.toUpperCase())));
            const vcodecSel = h('select', { class: 'select input-sm' }, h('option', { value: '' }, T('H.264（兼容最好）')), h('option', { value: 'libx265' }, T('H.265（体积更小）')), h('option', { value: 'copy' }, T('直接复制不重编码')));
            const crfIn = h('input', { type: 'number', class: 'input input-sm', value: '23', min: '14', max: '34', style: { width: '64px' }, title: T('质量：越小越清晰、体积越大') });
            const scaleSel = h('select', { class: 'select input-sm' }, h('option', { value: '' }, T('保持原分辨率')), h('option', { value: '1920' }, '1080p'), h('option', { value: '1280' }, '720p'), h('option', { value: '854' }, '480p'));
            const fpsIn = h('input', { type: 'number', class: 'input input-sm', placeholder: T('帧率'), style: { width: '64px' } });
            const muteChk = h('input', { type: 'checkbox', class: 'checkbox' });
            const ssIn = h('input', { class: 'input input-sm mono', placeholder: '00:00', style: { width: '70px' } });
            const toIn = h('input', { class: 'input input-sm mono', placeholder: '00:30', style: { width: '70px' } });
            const gifWIn = h('input', { type: 'number', class: 'input input-sm', value: '480', style: { width: '64px' } });
            const outDirIn = h('input', { class: 'input input-sm', placeholder: T('输出目录（留空=源文件目录）'), style: { flex: '1' } });
            const pickOutBtn = btn(T('选择…'), 'btn-sm btn-secondary', async () => {
                try {
                    const d = await invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: ['openDirectory'] });
                    if (d && d[0])
                        outDirIn.value = d[0];
                }
                catch (e) {
                    if (outDirIn.isConnected)
                        toast(T('打开目录选择框失败：') + String((e && e.message) || e), 'error');
                }
            });
            const status = h('div', { class: 'field-hint' }, '');
            let running = false;
            let runJobId = null; // 本页任务的 job id：按 id 精确取消，避免 cancel-latest 取消到别的任务
            const picker = filePicker({
                text: T('拖入或选择要转换的音视频文件（可多选）'),
                emptyText: T('还没有添加文件（支持 mp4 / mkv / webm / mp3 / m4a / wav / flac / gif）'),
                // 转换中不允许增删：删掉正在转换的文件会让进度行与结果对不上
                beforeRemove: () => {
                    if (running) {
                        toast(T('转换进行中，请先点「取消」再修改文件列表'), 'warn');
                        return false;
                    }
                    return true;
                },
                rowEnd: (item, i, row) => {
                    row.appendChild(h('span', { class: 'tag tag-gray av-tag', style: { width: '64px', justifyContent: 'center' } }, T('等待中')));
                    row.appendChild(h('span', { class: 'av-to field-hint', style: { fontSize: '11px' } }, '→ ' + fmtSel.value.toUpperCase()));
                    const bar = div('progress', { style: { width: '140px' } });
                    bar.appendChild(div('progress-fill'));
                    row.appendChild(bar);
                    row.appendChild(h('span', { class: 'field-err av-err', style: { fontSize: '11px', maxWidth: '200px' } }, ''));
                }
            });
            const startBtn = btn(T('开始转换'), 'btn-primary', run, 'send');
            /* 【per-run 序号 + 页面级清理 + 后台续跑】
             * ① 用户取消/预检阶段离页：递增序号作废在飞 run()，已发出的任务立即 kill；
             * ② 长任务已进入主进程（jobStarted）后离页：按 JobQueue 分级保留任务，
             *    退订/序号都不动，原 run() 的进度与收尾继续写回保活页面，回页即接上；
             * ③ 页面被保活淘汰后重建：回页查 JOB.LIST 认领仍在跑的 avc 任务，可看进度与取消。 */
            let convRunSeq = 0;
            let pageUnsub = null;
            let jobStarted = false;
            let onScreen = true;
            let adoptedId = null;
            let bgPoll = null;
            function resetConvUi() {
                startBtn.disabled = false;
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
                resetConvUi();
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
                resetConvUi();
            }
            function adoptJob(id) {
                adoptedId = id;
                runJobId = id;
                running = true;
                jobStarted = false;
                startBtn.disabled = true;
                cancelBtn.disabled = false;
                try {
                    picker.setLocked(true);
                }
                catch (e) { }
                S.set(status, 'running', T('检测到后台转换任务，正在接上进度…'));
                if (window.JobPrefix && typeof window.JobPrefix.subscribe === 'function') {
                    pageUnsub = window.JobPrefix.subscribe('avc', (d) => {
                        try {
                            const j = JSON.parse(d.data || '{}');
                            if (j.stage === 'start')
                                S.set(status, 'running', T('后台转换中…'));
                            else if (j.pct != null)
                                S.set(status, 'running', T('后台转换中：') + (j.name || '') + ' ' + Math.round(j.pct || 0) + '%');
                            else if (j.done)
                                S.set(status, 'running', T('后台转换中：已完成一项'));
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
                    const still = Array.isArray(list) && list.some((it) => it && String(it.id || '') === id);
                    if (!still) {
                        finishAdopted(T('后台转换任务已结束'));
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
                if (!JL || !window.JobPrefix || typeof window.JobPrefix.belongsTo !== 'function')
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
                const found = (Array.isArray(list) ? list : []).find((it) => it && window.JobPrefix.belongsTo(String(it.id || ''), 'avc'));
                if (found)
                    adoptJob(String(found.id));
            }
            function markPendingRowsCancelled() {
                for (let i = 0; i < picker.paths.length; i++) {
                    const row = picker.list.rowAt(i);
                    const tag = row && row.querySelector('.av-tag');
                    const bar = row && row.querySelector('.progress-fill');
                    if (tag && (tag.dataset.state === 'running' || !tag.dataset.state)) {
                        S.set(tag, 'cancelled', T('已取消'));
                        tag.className = 'tag tag-gray av-tag';
                        if (bar)
                            bar.style.width = '0%';
                    }
                }
            }
            function cancelRun() {
                if (adoptedId) {
                    const id = adoptedId;
                    finishAdopted(T('已取消后台转换'), 'cancelled');
                    invoke(Channels.CHANNELS.JOB.KILL, id).catch(() => { });
                    return;
                }
                convRunSeq++;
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
                /* 没有 runJobId 时保留订阅：accepted 仍在路上时由回调的过期分支补杀。 */
                running = false;
                try {
                    resetConvUi();
                    markPendingRowsCancelled();
                    S.set(status, 'cancelled', T('已取消转换，已完成的文件保留'));
                }
                catch (e) { }
            }
            function canKeepJobOnLeave(leftPage) {
                /* 长任务已在主进程运行且分级为可续跑（avc 是 long 档）：保留任务与订阅，
                 * 原 run() 收尾会继续更新这块保活 DOM；回页 onEnter 恢复按钮状态。 */
                return leftPage !== false && jobStarted
                    && typeof window.shouldKillJob === 'function' && !window.shouldKillJob(runJobId);
            }
            function abortPageJob(leftPage) {
                convRunSeq++;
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
                /* 没有 runJobId 时不要立刻退订：可能是 invoke 已发出但 accepted 事件还在路上，
                 * 保留订阅让回调收到首个事件后拿 id 去 kill 并自行退订；invoke 失败时由 finally 清理。 */
                running = false;
                try {
                    resetConvUi();
                    /* 取消后行上还挂着「转换中」：任务已停，不会再有结果事件来改它 */
                    markPendingRowsCancelled();
                    /* 【状态行必须说话】原来取消后状态行停在空白或上一轮的"完成：…" */
                    if (!S.isFinished(status))
                        S.set(status, leftPage !== false ? 'left' : 'cancelled', leftPage !== false ? T('已离开页面，转换已取消') : T('已取消转换，已完成的文件保留'));
                }
                catch (e) { }
            }
            function pageCleanup(leftPage) {
                onScreen = false;
                if (adoptedId) {
                    detachAdopted();
                    return;
                }
                if (!running)
                    return;
                if (canKeepJobOnLeave(leftPage)) {
                    if (!S.isFinished(status)) {
                        S.set(status, 'running', T('转换在后台继续，可在顶栏任务中心查看进度'));
                    }
                    return;
                }
                abortPageJob(leftPage);
            }
            function enterPage() {
                onScreen = true;
                try {
                    if (running && !adoptedId) {
                        startBtn.disabled = true;
                        cancelBtn.disabled = false;
                        picker.setLocked(true);
                    }
                    else if (!running)
                        resetConvUi();
                    if (!running && S.get(status) === 'left')
                        S.clear(status);
                }
                catch (e) { }
                checkBackgroundJob();
            }
            /* 【页面生命周期】注册统一接入；模块缺失时退回 App 旧钩子。 */
            const lc = window.registerPageLifecycle
                ? window.registerPageLifecycle('av-convert', {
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
            // 目标格式变了只刷新行上的「→ XXX」标签，不重建列表（重建会丢掉进度状态）
            /* 【按目标格式收敛参数区】音频容器（mp3/m4a/wav/flac）用不到视频编码、
             * CRF、分辨率、帧率；GIF 宽度只对 gif 有意义。原来这些控件对任何格式
             * 都呈「可用」态，用户选了 MP3 仍能调 CRF/分辨率 —— 调了也不会生效，
             * 却让人以为是自己参数没调好才没效果。灰掉比留着更能说明「这项不适用」。 */
            const AUDIO_FMTS = ['mp3', 'm4a', 'wav', 'flac'];
            function refreshFmt() {
                const isAudio = AUDIO_FMTS.indexOf(fmtSel.value) >= 0;
                const isGif = fmtSel.value === 'gif';
                const isWebm = fmtSel.value === 'webm';
                for (const el of [vcodecSel, crfIn, scaleSel, fpsIn, muteChk]) {
                    try {
                        el.disabled = isAudio;
                    }
                    catch (e) { }
                }
                if (!isAudio) {
                    /* GIF 固定走 GIF 编码器，WebM 固定走 VP9；直接复制不重编码，改分辨率/帧率/CRF 不会生效，
                     * 与其让用户调了没变化，不如明确灰掉。 */
                    try {
                        vcodecSel.disabled = isGif || isWebm;
                    }
                    catch (e) { }
                    try {
                        crfIn.disabled = isGif;
                    }
                    catch (e) { }
                    const copy = vcodecSel.value === 'copy';
                    try {
                        scaleSel.disabled = isGif || copy;
                    }
                    catch (e) { }
                    try {
                        fpsIn.disabled = copy;
                    }
                    catch (e) { }
                    try {
                        muteChk.disabled = isGif;
                    }
                    catch (e) { }
                }
                /* 纯音频容器再「移除音频」就什么都不剩；切到 MP3/WAV 等时强制取消，
                 * 否则用户会得到一个 0 流/打不开的文件。 */
                if (isAudio) {
                    try {
                        muteChk.checked = false;
                    }
                    catch (e) { }
                }
                try {
                    gifWIn.disabled = fmtSel.value !== 'gif';
                }
                catch (e) { }
            }
            fmtSel.addEventListener('change', () => { refreshFmt(); picker.list.refresh(); });
            vcodecSel.addEventListener('change', refreshFmt);
            refreshFmt();
            async function run() {
                if (!picker.count)
                    return toast(T('请先选择文件'), 'warn');
                if (running)
                    return;
                /* 【防重入标志必须在第一个 await 之前置位】
                 * 原来 `running = true` 排在 `await invoke(FFMPEG.STATUS)` 之后 ——
                 * 那两次 IPC 往返期间按钮一直可点。用户连点两下，两次调用都会通过
                 * 上面的 `if (running)` 检查，各自生成输出路径、各自 subscribe、
                 * 各自 invoke 一次长任务。后果：
                 *   · 两个 ffmpeg 进程同时写同一批源文件；
                 *   · 三个工具共用模块级 runJobId，后者覆盖前者，「取消」只能杀掉一个；
                 *   · 两份进度事件混进同一条订阅，进度条来回跳；
                 *   · finally 里先结束的那轮会把 running/按钮全部复位，
                 *     而另一个任务还在跑 —— 用户此时能再点第三次。
                 * 所以先占位、再用 try/finally 保证每条早退路径都复位。 */
                const runToken = ++convRunSeq;
                running = true;
                startBtn.disabled = true;
                jobStarted = false;
                adoptedId = null;
                let unsub = null;
                function handleStaleConvEvent(jid, unsubFn) {
                    /* 页面/本轮已取消但取消时 id 还没到：拿到首个事件立刻真正杀掉主进程任务。 */
                    if (jid)
                        invoke(Channels.CHANNELS.JOB.KILL, jid).catch(() => { });
                    try {
                        unsubFn();
                    }
                    catch (e) { }
                    if (pageUnsub === unsubFn)
                        pageUnsub = null;
                }
                function applyConvProgressEvent(j) {
                    const row = picker.list.rowAt(j.i);
                    if (!row)
                        return;
                    const tag = row.querySelector('.av-tag');
                    const bar = row.querySelector('.progress-fill');
                    if (j.stage === 'start') {
                        if (tag) {
                            S.set(tag, 'running', T('转换中'));
                            tag.className = 'tag tag-orange av-tag';
                        }
                        return;
                    }
                    if (j.pct != null && bar)
                        bar.style.width = (j.pct || 0) + '%';
                    if (j.done && tag) {
                        S.set(tag, j.ok ? 'done' : 'error', j.ok ? T('✓ 完成') : T('✗ 失败'));
                        tag.className = 'tag ' + (j.ok ? 'tag-green' : 'tag-red') + ' av-tag';
                    }
                }
                function handleConvStreamEvent(d, token, unsubFn) {
                    const jid = String(d.id || '');
                    if (token !== convRunSeq) {
                        handleStaleConvEvent(jid, unsubFn);
                        return;
                    }
                    /* 前缀认领已由 subscribe 完成；这里只同步 runJobId（job:kill 要传它）。
                     * runJobId 是业务状态（取消按钮用），与 subscribe 内部的 claimedId 用途不同，
                     * 两边都要维护。 */
                    if (!runJobId)
                        runJobId = jid;
                    else if (jid !== runJobId)
                        return;
                    try {
                        const j = JSON.parse(d.data);
                        applyConvProgressEvent(j);
                    }
                    catch (e) { }
                }
                function buildConvertOpts() {
                    const crfNum = parseInt(crfIn.value, 10);
                    return {
                        format: fmtSel.value, vcodec: vcodecSel.value,
                        /* CRF 0 是合法的无损档，不能被 `|| 23` 当成空值吃掉。 */
                        crf: Number.isFinite(crfNum) ? Math.min(51, Math.max(0, crfNum)) : 23,
                        scale: scaleSel.value,
                        fps: fpsIn.value ? Math.min(120, Math.max(1, parseInt(fpsIn.value) || 30)) : null,
                        mute: muteChk.checked, ss: ssIn.value.trim(), to: toIn.value.trim(),
                        gifWidth: Math.min(4096, Math.max(16, parseInt(gifWIn.value) || 480))
                    };
                }
                function applyOneConvResult(res, i) {
                    const row = picker.list.rowAt(i);
                    if (!row)
                        return;
                    const tag = row.querySelector('.av-tag');
                    const errEl = row.querySelector('.av-err');
                    if (res.ok) {
                        if (tag) {
                            S.set(tag, 'done', T('✓ 完成'));
                            tag.className = 'tag tag-green av-tag';
                        }
                        return;
                    }
                    if (res.canceled) {
                        if (tag) {
                            S.set(tag, 'cancelled', T('已取消'));
                            tag.className = 'tag tag-gray av-tag';
                        }
                        if (errEl)
                            errEl.textContent = '';
                        return;
                    }
                    if (tag) {
                        S.set(tag, 'error', T('✗ 失败'));
                        tag.className = 'tag tag-red av-tag';
                    }
                    if (errEl)
                        errEl.textContent = res.err;
                }
                function applyConvResults(r) {
                    /* 【取消条目不能计入失败】任务中心点了取消时 CONVERT 仍会 resolve：
                     * 最后一个未完成条目带 canceled:true、err='已取消'。旧代码把它按
                     * 通用失败路径标红并计入失败数，状态行还写「完成：…失败 1」——
                     * 用户明明停了任务却看到一条“失败”。现在取消条目标灰「已取消」，
                     * 不计失败；整批被取消时状态语义为 cancelled，不再写成功完成。 */
                    r.results.forEach((res, i) => applyOneConvResult(res, i));
                }
                function announceConvResult(r, outDir) {
                    const okN = r.results.filter((x) => x.ok).length;
                    const failN = r.results.filter((x) => !x.ok && !x.canceled).length;
                    if (r.canceled) {
                        S.set(status, 'cancelled', T('已停止：已完成 {v0} 个，失败 {v1} 个', { v0: okN, v1: failN }));
                        if (onScreen)
                            toast(T('已停止转换：已完成 {v0} 个文件仍保留', { v0: okN }), 'warn');
                    }
                    else {
                        S.set(status, failN ? 'error' : 'done', T('完成：成功 {v0} / 失败 {v1}，输出目录 {v2}', { v0: okN, v1: failN, v2: outDir }));
                        if (onScreen)
                            toast(T('转换完成（{v0}/{v1}）', { v0: okN, v1: r.results.length }), okN === r.results.length ? 'success' : (okN ? 'warn' : 'error'));
                        if (onScreen && window.ResultActions) {
                            if (okN > 0)
                                window.ResultActions.success(page, { outputDir: outDir, outputs: [], onAgain: () => picker.clear() });
                            else
                                window.ResultActions.failure(page, { error: (r.results.find((x) => !x.ok && !x.canceled && x.err) || {}).err || T('转换完成（{v0}/{v1}）', { v0: okN, v1: r.results.length }), outputDir: outDir });
                        }
                    }
                }
                function finishConvRun(token, unsubFn) {
                    jobStarted = false;
                    /* 【过期的那趟不许改界面】（取消/切页后界面属于下一趟） */
                    if (token === convRunSeq) {
                        /* 【复位必须无条件执行】上面每一条早退路径（未选文件之外的：
                         * FFmpeg 未安装、参数无效、异常）都要走到这里，否则按钮会永久禁用。
                         * unsub 可能还是 null（在 subscribe 之前就早退了），要判一下。 */
                        running = false;
                        startBtn.disabled = false;
                        cancelBtn.disabled = true;
                        try {
                            picker.setLocked(false);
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
                    /* 【先判过期，再判环境】顺序反过来的话：用户在预检期间已取消/切页，
                     * 过期的这趟还会弹"未安装 FFmpeg"并跳去安装页 —— 与用户此刻的操作无关。 */
                    if (runToken !== convRunSeq)
                        return; // 预检期间被取消/切页
                    if (!st.ffmpeg) {
                        toast(T('未安装 FFmpeg，请先前往「FFmpeg 环境」安装'), 'warn');
                        window.App.openTool('ffmpeg-setup');
                        return;
                    }
                    cancelBtn.disabled = false;
                    picker.setLocked(true);
                    S.clear(status);
                    runJobId = null;
                    const outDir = outDirIn.value.trim() || window.PathText.dirname(picker.paths[0]);
                    // job id 从流事件里取：invoke 要等全部转码结束才返回，那时已经来不及取消了
                    // 【必须按前缀认领】原来写的是 `if (!runJobId && d.id) runJobId = d.id`，
                    // 会抓任意任务的第一个 id —— 别的标签页在跑哈希/下载时，
                    // 本页拿到的 runJobId 其实是人家的任务，点「取消」杀错对象。
                    // 本任务 id 形如 avc<数字>，只认这个前缀；认领之后只认那一个 id。
                    unsub = window.JobPrefix.subscribe('avc', (d) => handleConvStreamEvent(d, runToken, unsub));
                    /* 【交给页面级清理，不在这里追加 App.onCleanup】见 pageCleanup 的说明 */
                    pageUnsub = unsub;
                    if (runToken !== convRunSeq)
                        return;
                    jobStarted = true;
                    try {
                        const r = await invoke(Channels.CHANNELS.FFMPEG.CONVERT, {
                            items: picker.paths, outDir,
                            opts: buildConvertOpts()
                        });
                        /* 【过期的那趟不许写界面】用户在转换中取消/切页时 convRunSeq 已经递增，
                         * 这一趟返回的结果属于上一代页面：行可能已被复用页面的新列表替换，
                         * 写回去只是无效操作；但 status 与 toast 是页面级元素，会直接弹到
                         * 用户正在看的新页面上（"完成：成功 3/3" —— 而他根本没在跑）。 */
                        if (runToken !== convRunSeq)
                            return;
                        applyConvResults(r);
                        announceConvResult(r, outDir);
                    }
                    catch (e) {
                        /* 取消/离页会让 CONVERT 以「已取消」reject —— 那不是失败，
                         * 更不该把红字与 toast 印到用户已经切到的页面上。 */
                        if (runToken !== convRunSeq)
                            return;
                        status.innerHTML = `<span class="status-err">✗ ${escapeHtml(window.api.errText(e))}</span>`;
                        S.set(status, 'error');
                        if (onScreen)
                            toast(window.api.errText(e), 'error');
                    }
                }
                finally {
                    finishConvRun(runToken, unsub);
                }
            }
            page.appendChild(div('card', div('card-title', T('选择文件')), picker.el));
            page.appendChild(div('card', div('card-title', T('转换参数')), div('form-row', h('span', { class: 'form-label' }, T('目标格式')), fmtSel, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('视频编码')), vcodecSel, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('质量CRF')), crfIn), div('form-row', h('span', { class: 'form-label' }, T('分辨率')), scaleSel, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('帧率')), fpsIn, h('label', { class: 'field-hint' }, muteChk, T(' 移除音频'))), div('form-row', h('span', { class: 'form-label' }, T('剪辑')), T('从'), ssIn, T('时长'), toIn, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('GIF宽度')), gifWIn), div('form-row', h('span', { class: 'form-label' }, T('输出')), outDirIn, pickOutBtn), div('form-row', startBtn, ' ', cancelBtn, status)));
            checkBackgroundJob();
        }
    });
})();
