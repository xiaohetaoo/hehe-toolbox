/* 模块：多媒体处理 —— video-frames（任务 9 从 media.js 拆出，逻辑逐字搬移，未改语义） */
(function () {
    const Channels = window.Channels; // IPC 通道名常量（见 lib/channels.js）
    const { register } = window.Registry;
    const { div, btn, toast, filePicker } = window.ui;
    const { invoke } = window.api;
    const S = window.Status; // 状态行语义状态（js/status.js）
    const T = (zh, vars) => (typeof TT === 'function' ? TT('videoframes', zh, vars) : zh);
    const MOD = 'media';
    register({
        id: 'video-frames', name: '视频截帧', nameEn: 'Video Frames', module: MOD, icon: 'crop', i18n: true,
        desc: '从视频抽取单帧图片，或按间隔批量导出帧序列（ffmpeg）', descEn: 'Extract a single frame or a frame sequence from a video (ffmpeg)',
        keywords: ['截帧', '视频', '帧', '截图', 'frames'],
        render(page) {
            let running = false; // 防重入标志：处理中禁止重复点击
            /* 【per-run 序号】FFMPEG.FRAMES 是阻塞式 IPC，切页后 ffmpeg 会跑完，
             * 但结果不该 toast 到新页面（用户此刻在做别的事）。 */
            let frameRunSeq = 0;
            let tsCheckSeq = 0;
            /* 清理注册：离开页面既要作废在飞的结果，也要把"运行中"状态复位 */
            /* 【页面生命周期】走统一接入（模块缺失时是空壳，但 onLeave 仍执行）。 */
            const lc = window.registerPageLifecycle
                ? window.registerPageLifecycle('video-frames', {
                    onLeave() {
                        frameRunSeq++;
                        /* 【离开页面要把 running / 按钮复位】
                         * run() 里 running 在第一个 await（FFMPEG.STATUS）之前就置真，
                         * 之后还有一次「选输出目录」的模态框（用户可能停留很久）。
                         * 这两段时间里切走页面时，cleanup 只递增了序号，running 仍是 true ——
                         * 保活复用回来会变成「点开始截帧毫无反应」（被开头的 running 挡住），
                         * 而界面没有任何提示。 */
                        try {
                            running = false;
                            goBtn.disabled = false;
                            if (S.get(outLabel) === 'running')
                                S.set(outLabel, 'left', T('已离开页面，本次截帧结果不再写回'));
                        }
                        catch (e) { }
                    },
                })
                : null;
            if (!lc && window.App && App.onCleanup) {
                App.onCleanup(() => {
                    frameRunSeq++;
                    try {
                        running = false;
                        goBtn.disabled = false;
                        if (S.get(outLabel) === 'running')
                            S.set(outLabel, 'left', T('已离开页面，本次截帧结果不再写回'));
                    }
                    catch (e) { }
                });
            }
            /* 复用回来：清掉“已离开页面”的临时状态，保留真正的导出结果。 */
            if (window.App && App.onEnter)
                App.onEnter(() => {
                    try {
                        if (S.get(outLabel) === 'left')
                            S.clear(outLabel);
                    }
                    catch (e) { }
                });
            const picker = filePicker({
                text: T('拖入或选择视频文件'),
                single: true,
                emptyText: T('还没有选择视频'),
                filters: [{ name: T('视频'), extensions: ['mp4', 'mov', 'mkv', 'avi', 'webm', 'm4v', 'ts'] }],
                onChange: (items) => {
                    if (!items.length)
                        return;
                    const p = items[0].path;
                    if (String(p).split('.').pop().toLowerCase() !== 'ts' || !window.TsSniff)
                        return;
                    const seq = ++tsCheckSeq;
                    window.TsSniff.sniffPath(invoke, Channels.CHANNELS.FS.READ_RANGE, p).then((kind) => {
                        if (seq !== tsCheckSeq)
                            return;
                        if (kind === 'code') {
                            picker.clear();
                            toast(T('检测到 TypeScript 源代码（.ts），不是视频，已忽略'), 'warn');
                        }
                    }).catch(() => { });
                }
            });
            const modeSel = h('select', { class: 'select input-sm' }, h('option', { value: 'single' }, T('抽单帧（指定时间点）')), h('option', { value: 'seq' }, T('按间隔批量导出帧序列')));
            const timeIn = h('input', { class: 'input input-sm mono', placeholder: '00:01:30', style: { width: '90px' }, title: T('时:分:秒 或 秒数') });
            const everyIn = h('input', { type: 'number', class: 'input input-sm', value: '1', min: '1', style: { width: '64px' }, title: T('每 N 秒导出一帧') });
            const countIn = h('input', { type: 'number', class: 'input input-sm', value: '20', min: '1', max: '500', style: { width: '64px' }, title: T('最多导出帧数') });
            const wIn = h('input', { type: 'number', class: 'input input-sm', placeholder: T('原尺寸'), style: { width: '80px' }, title: T('限制宽度（px）') });
            const outLabel = h('div', { class: 'field-hint' }, '');
            const goBtn = btn(T('开始截帧'), 'btn-primary', run, 'send');
            const refresh = () => { timeIn.disabled = modeSel.value !== 'single'; everyIn.disabled = countIn.disabled = modeSel.value !== 'seq'; };
            modeSel.addEventListener('change', refresh);
            refresh();
            function readFrameWidth() {
                /* 【宽度框写错不能悄悄变成 1 像素】
                 * 原来是 `Math.max(1, Math.round(+wIn.value) || 0) || null`：
                 * 用户敲 `abc`（或只敲了个 `-`）→ +值 是 NaN → `|| 0` → Math.max 给 1
                 * → 导出 1 像素宽的整组帧，界面只说「完成」。留空才是「原尺寸」，
                 * 有内容就必须是能用的正整数。 */
                if (!wIn.value.trim())
                    return { value: null };
                const wv = Math.round(Number(wIn.value));
                if (!Number.isFinite(wv) || wv <= 0) {
                    return { error: T('宽度必须是正整数（留空 = 原尺寸）') };
                }
                /* 必须与主进程 FFMPEG.FRAMES 的 16–8192 一致：原来这里下限写 8、上限写 7680，
                 * 8–15 界面放行但主进程拒绝；>7680 又被悄悄改小，用户不知道参数变了。 */
                if (wv < 16 || wv > 8192) {
                    return { error: T('宽度需在 16–8192 之间（留空 = 原尺寸）') };
                }
                return { value: wv };
            }
            async function pickFrameDir(runToken) {
                /* 【用户点「取消」必须真的取消，不能当成"用默认目录"】
                 * 原来写的是 `.catch(() => null)` 然后 `(r && r[0]) ? r[0] : outDir`，
                 * 于是两种完全不同的情况被合并成同一条路径：
                 *   · 用户在选择框里点了**取消**（r === null）      → 继续用 outDir 截帧
                 *   · 通道本身失败（catch 吞成 null）              → 也继续
                 * 用户按了取消，界面却显示「处理中…」然后弹出「截帧完成」——
                 * 白等一轮，还往磁盘里写了一堆他没要的帧。
                 *
                 * 【另一个副作用：取消也会留下空目录】
                 * 原来在选择**之前**就先 mkdir 了一个默认目录
                 * （<源目录>/hehe-frames）：用户一旦取消，那个空目录已经建出来了，
                 * 而它不属于任何一次实际操作。
                 * 现在先问目录，拿到非空结果才往下走；mkdir 由主进程在真正开始
                 * 截帧时按 outDir 参数创建（FFMPEG.FRAMES handler 里已有 mkdir）。
                 *
                 * 真正抛错时如实报错并中止；返回 null（取消）时静默中止 ——
                 * 这两者是不同的事，不能都当成"用默认目录"。 */
                try {
                    return await invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: ['openDirectory'] });
                }
                catch (e) {
                    /* 过期的失败（等待目录框期间离页/已开新一轮）不得复位新一轮的状态或弹跨页提示。 */
                    if (runToken !== frameRunSeq)
                        return undefined;
                    running = false;
                    goBtn.disabled = false;
                    S.set(outLabel, 'error', T('✗ 打开目录选择框失败：{e}', { e: window.api.errText(e) }));
                    toast(T('打开目录选择框失败'), 'error');
                    return [];
                }
            }
            function showFramesDone(r, mode) {
                outLabel.textContent = mode === 'single'
                    ? T('✓ 已导出：{first}', { first: r.first })
                    : T('✓ 帧序列 {count} 张已导出到 {outDir}', { count: r.count, outDir: r.outDir }) +
                        /* 上次的帧被同名覆盖时必须说出来 —— 用户会以为那是「追加」，
                           实际旧的那几张已经没了。 */
                        (r.overwritten ? T('（另有 {n} 张上次导出的同名帧被覆盖）', { n: r.overwritten }) : '');
                /* 写回终态：否则状态停在 running，用户离开页面时 cleanup 会把
                 * 已经完成的「已导出」结果改写成「已离开页面，结果不再写回」。 */
                S.set(outLabel, 'done');
                toast(T('截帧完成'), 'success');
                if (window.ResultActions) {
                    if (r.first)
                        window.ResultActions.success(page, { outputs: [r.first] });
                    else if (r.outDir)
                        window.ResultActions.success(page, { outputDir: r.outDir, outputs: [] });
                }
            }
            async function run() {
                if (running)
                    return; // 防重入：双击会起两个 ffmpeg 抢同一输出
                const runToken = ++frameRunSeq;
                running = true;
                goBtn.disabled = true;
                if (!picker.count) {
                    running = false;
                    goBtn.disabled = false;
                    return toast(T('请先选择视频'), 'warn');
                }
                const st = await invoke(Channels.CHANNELS.FFMPEG.STATUS).catch(() => ({ ffmpeg: null }));
                /* 预检期间切页：不能再弹环境提示或继续往下走。 */
                if (runToken !== frameRunSeq)
                    return;
                if (!st.ffmpeg) {
                    running = false;
                    goBtn.disabled = false;
                    toast(T('未安装 FFmpeg'), 'warn');
                    window.App.openTool('ffmpeg-setup');
                    return;
                }
                const src = picker.paths[0];
                const width = readFrameWidth();
                if (width.error) {
                    running = false;
                    goBtn.disabled = false;
                    return toast(width.error, 'warn');
                }
                const picked = await pickFrameDir(runToken);
                if (runToken !== frameRunSeq)
                    return;
                /* 选目录期间也可能已经切页：任何迟到返回都不能碰新一轮的状态机。 */
                if (!picked || !picked[0]) {
                    running = false;
                    goBtn.disabled = false;
                    return;
                } // 用户取消：什么都不做
                const finalDir = picked[0];
                S.set(outLabel, 'running', T('处理中…'));
                try {
                    const r = await invoke(Channels.CHANNELS.FFMPEG.FRAMES, {
                        input: src, outDir: finalDir, mode: modeSel.value,
                        ss: timeIn.value.trim(), every: Math.max(1, +everyIn.value || 1),
                        count: Math.min(500, Math.max(1, Math.round(+countIn.value) || 20)),
                        width: width.value
                    });
                    if (runToken !== frameRunSeq)
                        return; // 页面已离开，结果不写回
                    showFramesDone(r, modeSel.value);
                }
                catch (e) {
                    if (runToken !== frameRunSeq)
                        return; // 过期的失败不弹错
                    S.set(outLabel, 'error', '✗ ' + window.api.errText(e));
                    toast(window.api.errText(e), 'error');
                }
                finally {
                    /* 同 audio-cut：过期那趟不能复位新一轮的按钮与 running，
                     * 否则回来再点一次会并发起两个 ffmpeg 抢同一输出目录。 */
                    if (runToken === frameRunSeq) {
                        goBtn.disabled = false;
                        running = false;
                    }
                }
            }
            page.appendChild(div('card', div('card-title', T('视频')), picker.el));
            page.appendChild(div('card', div('card-title', T('参数')), div('form-row', h('span', { class: 'form-label' }, T('模式')), modeSel, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('时间点')), timeIn, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('间隔（秒）')), everyIn, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('最多')), countIn, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('宽度')), wIn), div('form-row', goBtn, outLabel)));
        }
    });
})();
