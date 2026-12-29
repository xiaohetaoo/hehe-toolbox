/* 模块：多媒体处理 —— video-press（任务 9 从 media.js 拆出，逻辑逐字搬移，未改语义） */
(function () {
    const Channels = window.Channels; // IPC 通道名常量（见 lib/channels.js）
    const { register } = window.Registry;
    const { div, btn, toast, filePicker, fmtBytes } = window.ui;
    const { invoke } = window.api;
    const S = window.Status; // 状态行语义状态（js/status.js）
    const MOD = 'media';
    const T = (zh, vars) => (typeof TT === 'function' ? TT('videopress', zh, vars) : zh);
    register({ i18n: true,
        id: 'video-press', name: '视频压制', nameEn: 'Video Compress', module: MOD, icon: 'film',
        desc: 'H.264/H.265 重编码瘦身：预设、CRF、分辨率、音频码率，压完看省了多少', descEn: 'Shrink video with CRF, resolution and encoder control (ffmpeg)',
        keywords: ['压制', '视频', '压缩', 'h265', 'hevc', '瘦身', '体积'],
        render(page) {
            /* 文件清单/删除由 filePicker 负责；压制进度与节省体积写回列表行 */
            const presetSel = h('select', { class: 'select input-sm' }, h('option', { value: 'balanced' }, T('均衡推荐（H.264 · CRF23 · 中速）')), h('option', { value: 'quality' }, T('高画质（H.265 · CRF20 · 慢速）')), h('option', { value: 'strong' }, T('极限瘦身（H.265 · CRF28 · 中速）')), h('option', { value: 'custom' }, T('自定义')));
            const codecSel = h('select', { class: 'select input-sm' }, h('option', { value: 'libx264' }, T('H.264（兼容最好）')), h('option', { value: 'libx265' }, T('H.265（体积更小）')));
            const crfIn = h('input', { type: 'number', class: 'input input-sm', value: '23', min: '14', max: '36', style: { width: '64px' }, title: T('质量：越小越清晰、体积越大') });
            const speedSel = h('select', { class: 'select input-sm' }, h('option', { value: 'veryfast' }, T('中速')), h('option', { value: 'ultrafast' }, T('快速（体积略大）')), h('option', { value: 'medium' }, T('较慢（体积更小）')), h('option', { value: 'slow' }, T('慢（体积最小）')));
            /* 【这三个值是「长边上限」，不是目标尺寸】见 ipc/media-ffmpeg.js 的 buildArgs：
             * 实际把画面等比装进「上限×上限」的方框里（force_original_aspect_ratio=decrease），
             * 源本来就小的时候**原样保留**，绝不放大；宽高强制取偶数避免编码失败。
             * 【文案要短】窄窗时下拉框与旁边的标签在同一行，带括号的长文案会把这一行挤爆、
             * 出现控件孤行。详细规则放 title（悬停可见），正文只留「限 N p」。 */
            const scaleSel = h('select', {
                class: 'select input-sm',
                title: T('只缩小不放大：源比上限小时保持原尺寸；竖屏按高不超过上限；宽高自动取偶数'),
            }, h('option', { value: '' }, T('保持原分辨率')), h('option', { value: '1920' }, T('限 1080p')), h('option', { value: '1280' }, T('限 720p')), h('option', { value: '854' }, T('限 480p')));
            const fpsIn = h('input', { type: 'number', class: 'input input-sm', placeholder: T('帧率'), style: { width: '64px' } });
            const audioSel = h('select', { class: 'select input-sm' }, h('option', { value: '128k' }, T('音频重编码 128k')), h('option', { value: '96k' }, T('音频重编码 96k')), h('option', { value: 'copy' }, T('音频直接复制')), h('option', { value: 'mute' }, T('移除音频')));
            const stripChk = h('input', { type: 'checkbox', class: 'checkbox' });
            stripChk.checked = true;
            const outDirIn = h('input', { class: 'input input-sm', placeholder: T('输出目录（留空 = 源文件目录/hehe-pressed）'), style: { flex: '1' } });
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
            const picker = filePicker({
                text: T('拖入或选择要压制的视频（可多选）'),
                emptyText: T('还没有添加视频'),
                beforeRemove: () => {
                    if (running) {
                        toast(T('压制进行中，请先点「取消」再修改文件列表'), 'warn');
                        return false;
                    }
                    return true;
                },
                rowEnd: (_item, _i, row) => {
                    row.appendChild(h('span', { class: 'tag tag-gray av-tag', style: { width: '64px', justifyContent: 'center' } }, T('等待中')));
                    row.appendChild(h('span', { class: 'vp-size field-hint', style: { fontSize: '11px' } }, ''));
                    const bar = div('progress', { style: { width: '120px' } });
                    bar.appendChild(div('progress-fill'));
                    row.appendChild(bar);
                    row.appendChild(h('span', { class: 'field-err av-err', style: { fontSize: '11px', maxWidth: '200px' } }, ''));
                }
            });
            const status = h('span', { class: 'field-hint' }, '');
            let running = false;
            let runJobId = null; // 本页任务的 job id：按 id 精确取消，避免 cancel-latest 取消到别的任务
            /* 【per-run 序号 + 页面级清理 + 后台续跑】
             * ① 用户取消/预检阶段离页：递增序号作废在飞 run()，已发出的任务立即 kill；
             * ② 长任务已进入主进程（jobStarted）后离页：按 JobQueue 分级保留任务，
             *    原 run() 的进度与收尾继续写回保活页面，回页即接上；
             * ③ 页面被保活淘汰后重建：回页查 JOB.LIST 认领仍在跑的 prs 任务。 */
            let pressRunSeq = 0;
            let pageUnsub = null; // 当前 job:stream 的退订函数（由 run 写入）
            let jobStarted = false;
            let onScreen = true;
            let adoptedId = null;
            let bgPoll = null;
            function resetPressUi() {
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
                resetPressUi();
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
                resetPressUi();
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
                S.set(status, 'running', T('检测到后台压制任务，正在接上进度…'));
                if (window.JobPrefix && typeof window.JobPrefix.subscribe === 'function') {
                    pageUnsub = window.JobPrefix.subscribe('prs', (d) => {
                        try {
                            const j = JSON.parse(d.data || '{}');
                            if (j.stage === 'start')
                                S.set(status, 'running', T('后台压制中…'));
                            else if (j.pct != null)
                                S.set(status, 'running', T('后台压制中：') + (j.name || '') + ' ' + Math.round(j.pct || 0) + '%');
                            else if (j.done)
                                S.set(status, 'done', T('后台压制中：已完成一项'));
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
                        finishAdopted(T('后台压制任务已结束'));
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
                const found = (Array.isArray(list) ? list : []).find((it) => it && JP.belongsTo(String(it.id || ''), 'prs'));
                if (found)
                    adoptJob(String(found.id));
            }
            function markCanceledPressRows() {
                for (let i = 0; i < picker.paths.length; i++) {
                    const row = picker.list.rowAt(i);
                    const tag = row && row.querySelector('.av-tag');
                    const bar = row && row.querySelector('.progress-fill');
                    if (tag && !/tag-(green|red)/.test(tag.className)) {
                        tag.textContent = T('已取消');
                        tag.className = 'tag tag-gray av-tag';
                        tag.title = '';
                        if (bar)
                            bar.style.width = '0%';
                    }
                }
            }
            function setPressLeftStatus(leftPage) {
                if (S.isFinished(status))
                    return;
                S.set(status, leftPage !== false ? 'left' : 'cancelled', leftPage !== false ? T('已离开页面，压制已取消') : T('已取消压制，已完成的文件保留'));
            }
            function cancelRun() {
                if (adoptedId) {
                    const id = adoptedId;
                    finishAdopted(T('已取消后台压制'), 'cancelled');
                    invoke(Channels.CHANNELS.JOB.KILL, id).catch(() => { });
                    return;
                }
                pressRunSeq++;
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
                /* 还没有 runJobId 时不退订：若 invoke 已发出、accepted 事件仍在路上，
                 * 回调的过期分支会拿到 id 后立即 kill 并自行退订；invoke 失败由 finally 清理。 */
                running = false;
                try {
                    resetPressUi();
                    markCanceledPressRows();
                    S.set(status, 'cancelled', T('已取消压制，已完成的文件保留'));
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
                /* 长任务已在主进程运行且分级为可续跑（prs 是 long 档）：保留任务与订阅，
                 * 原 run() 收尾会继续更新这块保活 DOM；回页 onEnter 恢复按钮状态。 */
                const keep = leftPage !== false && jobStarted
                    && typeof window.shouldKillJob === 'function' && !window.shouldKillJob(runJobId);
                if (keep) {
                    if (!S.isFinished(status)) {
                        S.set(status, 'running', T('压制在后台继续，可在顶栏任务中心查看进度'));
                    }
                    return;
                }
                pressRunSeq++; // 在飞的 run() 到此作废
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
                /* 还没有 runJobId 时不退订：若 invoke 已发出、accepted 事件仍在路上，
                 * 回调的过期分支会拿到 id 后立即 kill 并自行退订；invoke 失败由 finally 清理。 */
                running = false;
                try {
                    resetPressUi();
                    /* 取消后行上还挂着「压制中 · libx264」：任务已停，不会再有结果事件来改它 */
                    markCanceledPressRows();
                    /* 【文案要分清"用户取消"与"离开页面"】原来两种都写「已离开页面」，
                     * 用户明明是自己点的取消，却被告知离开了页面。 */
                    setPressLeftStatus(leftPage);
                }
                catch (e) { }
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
                        resetPressUi();
                    if (!running && S.get(status) === 'left')
                        S.clear(status);
                }
                catch (e) { }
                checkBackgroundJob();
            }
            /* 【页面生命周期】统一接入；模块缺失时退回 App 旧钩子。 */
            const lc = window.registerPageLifecycle
                ? window.registerPageLifecycle('video-press', {
                    onLeave() { pageCleanup(true); },
                    onEnter() { enterPage(); },
                })
                : null;
            if (!lc)
                window.App.onCleanup(() => pageCleanup(true));
            if (!lc && window.App.onEnter)
                window.App.onEnter(() => enterPage());
            const startBtn = btn(T('开始压制'), 'btn-primary', run, 'send');
            /* 【取消必须立刻生效】只在 runJobId 存在时才 kill 的话，
             * invoke 还没返回的那段时间点取消完全无效，而 run 恢复后 token 未变，
             * 任务照样起来。递增序号 + 复位界面 + 退订，三件一起做。 */
            const cancelBtn = btn(T('取消'), 'btn-danger-plain', () => { cancelRun(); }, 'square');
            cancelBtn.disabled = true;
            function applyPreset() {
                const v = presetSel.value;
                const custom = v === 'custom';
                codecSel.disabled = !custom;
                crfIn.disabled = !custom;
                speedSel.disabled = !custom;
                if (v === 'balanced') {
                    codecSel.value = 'libx264';
                    crfIn.value = '23';
                    speedSel.value = 'veryfast';
                }
                else if (v === 'quality') {
                    codecSel.value = 'libx265';
                    crfIn.value = '20';
                    speedSel.value = 'slow';
                }
                else if (v === 'strong') {
                    codecSel.value = 'libx265';
                    crfIn.value = '28';
                    speedSel.value = 'medium';
                }
            }
            presetSel.addEventListener('change', applyPreset);
            applyPreset();
            async function run() {
                if (!picker.count)
                    return toast(T('请先选择视频'), 'warn');
                if (running)
                    return;
                /* 【领序号（第一个 await 之前）】pageCleanup 与 cancelBtn 都会递增它，
                 * 于是用户点取消/切页之后，本函数后续每个 checkPoint 都会发现自己过期。 */
                const runToken = ++pressRunSeq;
                /* 【防重入标志必须在第一个 await 之前置位】理由见 av-convert.js 同一处：
                 * 两次 IPC 往返回来之前按钮一直可点，连点会起两个 ffmpeg 任务。 */
                running = true;
                startBtn.disabled = true;
                jobStarted = false;
                adoptedId = null;
                let unsub = null;
                function buildPressOpts() {
                    const crfNum = parseInt(crfIn.value, 10);
                    return {
                        vcodec: codecSel.value,
                        /* CRF 0 是合法的无损档，不能被 `|| 23` 当成空值吃掉。 */
                        crf: Number.isFinite(crfNum) ? Math.min(51, Math.max(0, crfNum)) : 23,
                        preset: speedSel.value,
                        scale: scaleSel.value,
                        fps: fpsIn.value ? Math.min(120, Math.max(1, parseInt(fpsIn.value) || 30)) : null,
                        audio: audioSel.value, stripMeta: stripChk.checked
                    };
                }
                function paintPressStartTag(tag, j) {
                    if (!tag)
                        return;
                    /* 【把"这次用的哪个编码器"写进标签】
                     * 用户开了硬件加速却没变快时，这一格是唯一能自证的地方。 */
                    const hwName = j.hw ? (j.encoder || 'GPU') : null;
                    tag.textContent = hwName ? (T('压制中 · ') + hwName) : T('压制中');
                    tag.className = 'tag tag-orange av-tag';
                    tag.title = hwName ? (T('正在用硬件编码器 ') + hwName) : T('正在用 CPU 编码');
                }
                function applyPressEvent(d) {
                    const j = JSON.parse(d.data || '{}');
                    const row = picker.list.rowAt(j.i);
                    if (!row)
                        return;
                    const tag = row.querySelector('.av-tag');
                    const bar = row.querySelector('.progress-fill');
                    if (j.stage === 'start') {
                        paintPressStartTag(tag, j);
                        return;
                    }
                    /* 硬件编码中途失败、已自动改用 CPU：明确告诉用户 */
                    if (j.notice === 'hw-fallback') {
                        if (tag) {
                            tag.textContent = T('压制中 · 已改用 CPU');
                            tag.className = 'tag tag-orange av-tag';
                            tag.title = T('硬件编码失败，已自动改用 CPU，文件仍会正常完成');
                        }
                        return;
                    }
                    if (j.pct != null && bar && !j.done)
                        bar.style.width = (j.pct || 0) + '%';
                    if (j.done && tag) {
                        tag.textContent = j.ok ? T('✓ 完成') : T('✗ 失败');
                        tag.className = 'tag ' + (j.ok ? 'tag-green' : 'tag-red') + ' av-tag';
                    }
                }
                function applyPressResultRow(res, i) {
                    const row = picker.list.rowAt(i);
                    if (!row)
                        return { ok: false, hw: false, fallback: false, save: 0 };
                    const tag = row.querySelector('.av-tag'), errEl = row.querySelector('.av-err'), sizeEl = row.querySelector('.vp-size');
                    if (res.ok) {
                        let pct = 0;
                        if (sizeEl && res.inSize) {
                            pct = Math.max(0, Math.round((1 - (res.outSize || 0) / res.inSize) * 100));
                            sizeEl.textContent = `${fmtBytes(res.inSize)} → ${fmtBytes(res.outSize || 0)}（-${pct}%）`;
                        }
                        return { ok: true, hw: !!res.hw, fallback: !!res.fellBack, save: Math.max(0, (res.inSize || 0) - (res.outSize || 0)) };
                    }
                    if (res.canceled) {
                        /* 取消产生的占位条目不是失败：标灰已取消，不计入失败数。 */
                        if (tag) {
                            S.set(tag, 'cancelled', T('已取消'));
                            tag.className = 'tag tag-gray av-tag';
                        }
                        if (errEl)
                            errEl.textContent = '';
                        return { ok: false, hw: false, fallback: false, save: 0 };
                    }
                    if (tag) {
                        S.set(tag, 'error', T('✗ 失败'));
                        tag.className = 'tag tag-red av-tag';
                    }
                    if (errEl)
                        errEl.textContent = res.err || '';
                    return { ok: false, hw: false, fallback: false, save: 0 };
                }
                function showPressResults(r, outDir) {
                    let okN = 0, saveB = 0, hwN = 0, fallbackN = 0;
                    r.results.forEach((res, i) => {
                        const st = applyPressResultRow(res, i);
                        if (st.ok)
                            okN++;
                        if (st.hw)
                            hwN++;
                        if (st.fallback)
                            fallbackN++;
                        saveB += st.save;
                    });
                    /* 【完成语要带上编码器统计】 */
                    const hwInfo = hwN || fallbackN
                        ? T('，硬件编码 {v0} 个{v1}', { v0: hwN, v1: fallbackN ? T('，回退 CPU {v0} 个', { v0: fallbackN }) : '' })
                        : '';
                    const total = r.results.filter(x => !x.canceled).length;
                    /* 【状态必须区分正常完成与取消】按返回的 r.canceled 分支。 */
                    if (r.canceled) {
                        S.set(status, 'cancelled', T('已停止：已完成 {v0} 个，失败 {v1} 个', { v0: okN, v1: total - okN }));
                        if (onScreen)
                            toast(T('已停止压制：已完成 {v0} 个文件仍保留', { v0: okN }), 'warn');
                    }
                    else {
                        S.set(status, okN === total ? 'done' : 'error', T('完成：成功 {v0} / {v1}{v2}，共节省 {v3}，输出目录 {v4}', { v0: okN, v1: total, v2: hwInfo, v3: fmtBytes(saveB), v4: outDir }));
                        if (onScreen)
                            toast(T('压制完成（{v0}/{v1}）', { v0: okN, v1: total }), okN === total ? 'success' : (okN ? 'warn' : 'error'));
                        if (onScreen && window.ResultActions) {
                            if (okN > 0)
                                window.ResultActions.success(page, { outputDir: outDir, outputs: [], onAgain: () => picker.clear() });
                            else
                                window.ResultActions.failure(page, { error: (r.results.find(x => !x.ok && !x.canceled && x.err) || {}).err || T('压制完成（{v0}/{v1}）', { v0: okN, v1: total }), outputDir: outDir });
                        }
                    }
                }
                function showPressError(e) {
                    /* 「已取消」不是失败，也不该印到用户已切走的页面上。 */
                    if (e && e.code === 'CANCELLED') {
                        S.set(status, 'cancelled', T('已取消压制，已完成的文件保留'));
                        return;
                    }
                    S.set(status, 'error', '✗ ' + window.api.errText(e));
                    if (onScreen)
                        toast(window.api.errText(e), 'error');
                }
                try {
                    const st = await invoke(Channels.CHANNELS.FFMPEG.STATUS).catch(() => ({ ffmpeg: null }));
                    /* 【每个 await 之后都要判 token】过期就直接走（finally 会收尾，
                     * 但那时 token 已变，不能改界面）。 */
                    if (runToken !== pressRunSeq)
                        return;
                    if (!st.ffmpeg) {
                        toast(T('未安装 FFmpeg，请先前往「FFmpeg 环境」安装'), 'warn');
                        window.App.openTool('ffmpeg-setup');
                        return;
                    }
                    cancelBtn.disabled = false;
                    picker.setLocked(true);
                    S.clear(status);
                    runJobId = null;
                    const outDir = outDirIn.value.trim() || (window.PathText.dirname(picker.paths[0]) + '/hehe-pressed');
                    // job id 从流事件里取：invoke 要等全部压制结束才返回，那时已经来不及取消了
                    // 【必须按前缀认领】本任务 id 形如 prs<数字>。原因同 av-convert：
                    // 不校验归属会抓到别的标签页的任务 id，点「取消」杀错任务。
                    unsub = window.JobPrefix.subscribe('prs', (d) => {
                        const jid = String(d.id || '');
                        if (runToken !== pressRunSeq) {
                            if (jid)
                                invoke(Channels.CHANNELS.JOB.KILL, jid).catch(() => { });
                            try {
                                if (unsub)
                                    unsub();
                            }
                            catch (e) { }
                            if (pageUnsub === unsub)
                                pageUnsub = null;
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
                            applyPressEvent(d);
                        }
                        catch (e) { }
                    });
                    /* 【把订阅交给页面级清理，绝不在这里追加 App.onCleanup】
                     * pageCleanup 已在 render 时注册，这里只更新它要退订的对象。
                     * 原来在这里调 App.onCleanup(unsub) 有两个问题：
                     *   ① 若用户已在 STATUS 的 await 期间切页，这次注册会被塞进
                     *      **新页面**的全局队列（旧页面没人管、新页面替旧页面退订）；
                     *   ② 与"离开即 kill"的口径不一致：只退订不杀任务，
                     *      切走后 ffmpeg 继续写盘而页面没有任何进度与取消入口。 */
                    pageUnsub = unsub;
                    if (runToken !== pressRunSeq)
                        return; // 注册订阅后再判一次
                    jobStarted = true;
                    try {
                        const r = await invoke(Channels.CHANNELS.FFMPEG.PRESS, {
                            items: picker.paths, outDir,
                            opts: buildPressOpts()
                        });
                        /* 【过期的那趟不许写界面】取消/切页后 pressRunSeq 已经递增，
                         * 这一趟的结果只在上一代页面里有意义，写到复用页面是串台。 */
                        if (runToken !== pressRunSeq)
                            return;
                        showPressResults(r, outDir);
                    }
                    catch (e) {
                        /* 「已取消」不是失败，也不该印到用户已切走的页面上。 */
                        if (runToken !== pressRunSeq)
                            return;
                        showPressError(e);
                    }
                }
                finally {
                    jobStarted = false;
                    /* 【过期的那趟不许改界面】它已经不再是"当前任务"：
                     * 用户点了取消或切走了，界面属于下一趟（或已复位成空闲）。
                     * 只做自己这一份资源的释放（退订自己建的订阅）。 */
                    if (runToken === pressRunSeq) {
                        running = false;
                        startBtn.disabled = false;
                        cancelBtn.disabled = true;
                        try {
                            picker.setLocked(false);
                        }
                        catch (e) { }
                    }
                    if (unsub) {
                        try {
                            unsub();
                        }
                        catch (e) { }
                    }
                    if (pageUnsub === unsub)
                        pageUnsub = null;
                }
            }
            page.appendChild(div('card', div('card-title', T('选择视频')), picker.el));
            page.appendChild(div('card', div('card-title', T('压制参数')), div('form-row', h('span', { class: 'form-label' }, T('预设')), presetSel), div('form-row', h('span', { class: 'form-label' }, T('编码')), codecSel, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('质量CRF')), crfIn, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('速度')), speedSel), div('form-row', h('span', { class: 'form-label' }, T('分辨率')), scaleSel, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('帧率')), fpsIn, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('音频')), audioSel), div('form-row', h('label', { class: 'field-hint' }, stripChk, T(' 清除元数据（减少体积）'))), div('form-row', h('span', { class: 'form-label' }, T('输出')), outDirIn, pickOutBtn), div('form-row', startBtn, ' ', cancelBtn, status)));
            checkBackgroundJob();
            /* ================= 参数方案 =================
             * 【解决什么】上面 8 个参数每次都要重调一遍，而用户长期就用那两三套。
             * 存成命名方案后一键套用；同名再存一次算更新，不会堆出两条。
             *
             * 【只存工具认可的字段】lib/presets.js 会按 FIELD_LIST 过滤：
             * 工具改版后旧方案里残留的字段会被丢掉并在 toast 里说明，
             * 而不是静默读成 undefined（那样用户以为方案生效了其实没有）。
             *
             * 【方案里没有的字段保持界面当前值】用户存方案时只关心他改过的那几项，
             * "没存的别动"比"重置成默认"更符合预期。 */
            const PRESET_FIELDS = ['preset', 'codec', 'crf', 'speed', 'scale', 'fps', 'audio', 'strip'];
            const presetKey = 'settings.presets.video-press';
            /* 读当前界面上的参数值 */
            function readParams() {
                return {
                    preset: presetSel.value,
                    codec: codecSel.value,
                    crf: crfIn.value,
                    speed: speedSel.value,
                    scale: scaleSel.value,
                    fps: fpsIn.value,
                    audio: audioSel.value,
                    strip: stripChk.checked,
                };
            }
            /* 把方案值写回界面。**只写方案里有的字段**，其余保持不动。 */
            function writeParams(values) {
                if (!values || typeof values !== 'object')
                    return;
                if ('preset' in values) {
                    presetSel.value = values.preset;
                    presetSel.dispatchEvent(new Event('change'));
                }
                if ('codec' in values)
                    codecSel.value = values.codec;
                if ('crf' in values)
                    crfIn.value = values.crf;
                if ('speed' in values)
                    speedSel.value = values.speed;
                if ('scale' in values)
                    scaleSel.value = values.scale;
                if ('fps' in values)
                    fpsIn.value = values.fps;
                if ('audio' in values)
                    audioSel.value = values.audio;
                if ('strip' in values)
                    stripChk.checked = !!values.strip;
            }
            const presetSelBox = h('select', { class: 'select input-sm', style: { minWidth: '170px' } }, h('option', { value: '' }, T('（未选择）')));
            const presetNameIn = h('input', { class: 'input input-sm', placeholder: T('方案名，如「网课存档」'), style: { width: '170px' } });
            let presetList = [];
            let presetsSeq = 0;
            function syncPresetOptions(selectName) {
                const keep = selectName || presetSelBox.value || '';
                presetSelBox.innerHTML = '';
                presetSelBox.appendChild(h('option', { value: '' }, T('（未选择）')));
                for (const p of presetList) {
                    presetSelBox.appendChild(h('option', { value: p.name }, p.name));
                }
                presetSelBox.value = presetList.some((p) => p.name === keep) ? keep : '';
            }
            async function loadPresets() {
                const my = ++presetsSeq;
                let raw = [];
                try {
                    raw = await invoke(Channels.CHANNELS.STORE.GET, presetKey, []);
                }
                catch (e) {
                    raw = [];
                }
                if (my !== presetsSeq)
                    return;
                presetList = window.Presets ? window.Presets.sanitizeList(raw, PRESET_FIELDS) : (Array.isArray(raw) ? raw : []);
                syncPresetOptions();
            }
            const savePresetBtn = btn(T('存为方案'), 'btn-sm', async () => {
                const P = window.Presets;
                if (!P) {
                    toast(T('方案模块未就绪'), 'error');
                    return;
                }
                const nm = presetNameIn.value.trim() || (T('方案 ') + (presetList.length + 1));
                const r = P.upsert(presetList, nm, readParams(), PRESET_FIELDS);
                if (r.error === 'name-empty') {
                    toast(T('方案名不能为空'), 'warn');
                    return;
                }
                if (r.error === 'no-values') {
                    toast(T('当前没有可保存的参数'), 'warn');
                    return;
                }
                if (r.error === 'too-many') {
                    toast(T('方案太多了（上限 ') + P.MAX_PRESETS + T(' 个），先删掉不用的'), 'warn', 4000);
                    return;
                }
                /* 【写盘失败必须把内存里的方案列表退回去】原来先改 presetList 再
                 * await STORE.SET：磁盘满/配置文件被占用时 toast 说"保存失败"，
                 * 但下拉框里已经出现了这个方案 —— 用户以为存上了，重启后却消失；
                 * 删除失败同理会表现为"删了又回来"。界面与磁盘必须一致。 */
                const prevList = presetList;
                presetList = r.list;
                presetsSeq++;
                try {
                    await invoke(Channels.CHANNELS.STORE.SET, presetKey, presetList);
                    if (page.isConnected !== false)
                        toast(T('方案「') + nm + T('」已保存'), 'success', 1800);
                }
                catch (e) {
                    presetList = prevList;
                    syncPresetOptions();
                    if (page.isConnected !== false)
                        toast(T('保存失败：') + window.api.errText(e), 'error', 5000);
                    return;
                }
                syncPresetOptions(nm);
                presetNameIn.value = "";
            });
            const applyPresetBtn = btn(T('套用'), 'btn-sm btn-primary', () => {
                const nm = presetSelBox.value;
                if (!nm) {
                    toast(T('先选择一个方案'), 'warn');
                    return;
                }
                const P = window.Presets;
                const found = presetList.find((p) => p.name === nm);
                if (!found) {
                    toast(T('方案不存在（可能已被删除）'), 'warn');
                    return;
                }
                writeParams(P ? P.valuesToApply(found, PRESET_FIELDS) : found.values);
                toast(T('已套用方案「') + nm + '」', 'success', 1600);
            });
            const delPresetBtn = btn(T('删除方案'), 'btn-sm btn-danger-plain', async () => {
                const nm = presetSelBox.value;
                if (!nm) {
                    toast(T('先选择一个方案'), 'warn');
                    return;
                }
                const P = window.Presets;
                const prevList = presetList;
                const prevSelected = presetSelBox.value;
                presetList = P ? P.remove(presetList, nm) : presetList.filter((p) => p.name !== nm);
                presetsSeq++;
                try {
                    await invoke(Channels.CHANNELS.STORE.SET, presetKey, presetList);
                    if (page.isConnected !== false)
                        toast(T('已删除方案「') + nm + '」', 'success', 1600);
                }
                catch (e) {
                    presetList = prevList;
                    syncPresetOptions(prevSelected);
                    if (page.isConnected !== false)
                        toast(T('删除失败：') + window.api.errText(e), 'error', 5000);
                    return;
                }
                syncPresetOptions();
            });
            page.appendChild(div('card', div('card-title', T('参数方案')), div('field-hint', T('把当前这组参数存下来，下次一键套用。同名会覆盖。')), div('form-row', presetSelBox, ' ', applyPresetBtn, ' ', presetNameIn, ' ', savePresetBtn, ' ', delPresetBtn)));
            loadPresets();
            // 测试钩子：只在开发态挂载（同上）
            if (window.api.isDev) {
                /** @type {Record<string, unknown>} */
                const testHook = (window.__heheTest = window.__heheTest || {});
                testHook.videoPress = {
                    setFiles: (arr) => { picker.clear(); picker.add(arr); },
                    setOpts: (o) => {
                        if (o.preset) {
                            presetSel.value = o.preset;
                            presetSel.dispatchEvent(new Event('change'));
                        }
                        if (o.codec)
                            codecSel.value = o.codec;
                        if (o.crf != null)
                            crfIn.value = o.crf;
                        if (o.speed)
                            speedSel.value = o.speed;
                        if (o.scale != null)
                            scaleSel.value = o.scale;
                        if (o.fps != null)
                            fpsIn.value = o.fps;
                        if (o.audio)
                            audioSel.value = o.audio;
                        if (o.outDir)
                            outDirIn.value = o.outDir;
                    },
                    run: () => run()
                };
            }
        }
    });
})();
