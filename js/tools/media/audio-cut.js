/* 模块：多媒体处理 —— audio-cut（任务 9 从 media.js 拆出，逻辑逐字搬移，未改语义） */
(function () {
    const Channels = window.Channels; // IPC 通道名常量（见 lib/channels.js）
    const { register } = window.Registry;
    /* 【文案已迁到双语】用户可见文字走 T('中文原文')，英文表在 js/tools/i18n.js。
     * 中文模式下 TT 直接返回字面量、不查表 ——「中文零行为改动」是结构上保证的。 */
    const T = (zh, vars) => (typeof TT === 'function' ? TT('audiocut', zh, vars) : zh);
    const { div, btn, toast, filePicker, fmtBytes } = window.ui;
    const { invoke } = window.api;
    const MOD = 'media';
    register({
        i18n: true,
        id: 'audio-cut', name: '音频剪辑', nameEn: 'Audio Trim', module: MOD, icon: 'scissors',
        desc: '截取音频片段、淡入淡出、音量增益（ffmpeg）', descEn: 'Cut audio segments, fade in / out, and adjust gain (ffmpeg)',
        keywords: ['音频', '剪辑', '截取', '淡入', '淡出', '音量'],
        render(page) {
            let running = false; // 防重入标志：处理中禁止重复点击
            /* 【per-run 序号】FFMPEG.AUDIO_CUT 是阻塞式 IPC（主进程跑完才返回），
             * 没有 job id 可 kill。切页后 ffmpeg 会跑完，但结果不该再写回
             * 已离开的页面 —— 否则 toast 会出现在**新页面**上（T('剪辑完成')
             * 与用户当前在做的事无关）。与 lan-scan 同一口径。 */
            let cutRunSeq = 0;
            /* 状态行当前处于哪一段：''（空）/ 'working'（处理中）/ 'left'（已离页）/ 'done'。
             * 【为什么不用「status.textContent 里有没有"处理中"」判断】
             * 这句文案早走 i18n 了（英文界面是 "Working…"），而三条判断用的都是
             * `/处理中/` 这类中文正则 —— 英文界面下永远不匹配：离页时不会写
             * 「结果不再写回」，回来时也不会清掉它，状态行会永久停在 "Working…"。
             * 把状态放在显式变量里，文案怎么翻译都不影响状态机。 */
            let statusPhase = '';
            /* 【页面生命周期】走统一接入（模块缺失时是空壳，但 onLeave 仍执行）。 */
            const lc = window.registerPageLifecycle
                ? window.registerPageLifecycle('audio-cut', {
                    onLeave() {
                        cutRunSeq++;
                        /* 【离开页面必须复位 running】它在第一个 await（FFMPEG.STATUS）
                         * 与 ffmpeg 执行期间一直是 true；cleanup 只递增序号时，
                         * 保活复用回来点「开始剪辑」会被开头的 running 静默挡掉 ——
                         * 用户看到的是T('按钮点了没反应')。 */
                        try {
                            running = false;
                            goBtn.disabled = false;
                            if (statusPhase === 'working') {
                                statusPhase = 'left';
                                status.textContent = T('已离开页面，本次剪辑结果不再写回');
                            }
                        }
                        catch (e) { }
                    },
                })
                : null;
            if (!lc && window.App && App.onCleanup) {
                App.onCleanup(() => {
                    cutRunSeq++;
                    try {
                        running = false;
                        goBtn.disabled = false;
                        if (statusPhase === 'working') {
                            statusPhase = 'left';
                            status.textContent = T('已离开页面，本次剪辑结果不再写回');
                        }
                    }
                    catch (e) { }
                });
            }
            /* 复用回来：清掉“已离开页面”的临时状态，真正完成/失败结果不动。 */
            if (window.App && App.onEnter)
                App.onEnter(() => {
                    try {
                        if (statusPhase === 'left') {
                            statusPhase = '';
                            status.textContent = '';
                        }
                    }
                    catch (e) { }
                });
            const picker = filePicker({
                text: T('拖入或选择音频文件（可多选则取第一个）'),
                single: true,
                emptyText: T('还没有选择音频'),
                filters: [{ name: '音频', extensions: ['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg'] }]
            });
            /* 【两端单位要一致】「起点」原来写 placeholder="00:00"（时间码），
             * 但主进程 AUDIO_CUT 只收秒数（Number(ss)）：用户照着填 00:30 会变成
             * NaN，被拦为「开始时间必须是非负数字（秒）」——提示语和填写格式自相
             * 矛盾。这里统一成秒数，跟旁边的「时长（秒）」对齐。 */
            const ssIn = h('input', { class: 'input input-sm mono', placeholder: '0', style: { width: '70px' }, title: T('从音频第几秒开始截取（0=从头）') });
            const toIn = h('input', { type: 'number', class: 'input input-sm', placeholder: T('秒数'), style: { width: '70px' }, title: T('从起点开始截取的时长') });
            const fadeInIn = h('input', { type: 'number', class: 'input input-sm', value: '0', min: '0', max: '30', style: { width: '56px' }, title: T('淡入秒数（0=关闭）') });
            const fadeOutIn = h('input', { type: 'number', class: 'input input-sm', value: '0', min: '0', max: '30', style: { width: '56px' }, title: T('淡出秒数（0=关闭）') });
            const gainIn = h('input', { type: 'number', class: 'input input-sm', value: '0', step: '0.5', style: { width: '60px' }, title: T('音量增益（dB，0=不变，负值降低）') });
            const fmtSel = h('select', { class: 'select input-sm' }, h('option', { value: 'keep' }, T('保持原格式')), h('option', { value: 'mp3' }, 'MP3'), h('option', { value: 'm4a' }, 'M4A'), h('option', { value: 'wav' }, 'WAV'));
            const status = h('div', { class: 'field-hint' }, '');
            function parseStartSeconds(input) {
                /* 【起点两种写法都认】主进程 AUDIO_CUT 只做 Number(ss)，时间码
                 * "00:30" 会变成 NaN 被拦。这里在渲染层先归一：含冒号就按
                 * mm:ss / hh:mm:ss 折算成秒，否则原样交给主进程校验。 */
                const ssText = input.value.trim();
                let ssVal = ssText;
                if (ssText.includes(':')) {
                    const rawParts = ssText.split(':');
                    const parts = rawParts.map((x) => Number(x));
                    /* 空段不能当 0：`00:` / `1::2` 旧写法会静默折算成 0 / 62 秒，
                     * 用户以为格式错了会被拦，实际却从错误的位置开始截。 */
                    if (rawParts.length <= 3 && rawParts.every((x) => x.trim() !== '')
                        && parts.every((x) => Number.isFinite(x) && x >= 0)) {
                        ssVal = String(parts.reduce((acc, x) => acc * 60 + x, 0));
                    }
                }
                return ssVal;
            }
            function readAudioNumber(input) {
                if (input.validity && input.validity.badInput)
                    return NaN;
                return input.value.trim() === '' ? 0 : Number(input.value);
            }
            function readAudioParams(durEl, fadeInEl, fadeOutEl, gainEl) {
                const durRaw = readAudioNumber(durEl);
                if (!Number.isFinite(durRaw) || durRaw < 0)
                    return { error: T('时长必须是非负数字（留空 = 到结尾）') };
                /* 淡入/淡出与增益原来用 `+value || 0` 兜底：用户敲 -1 或 abc 会被
                 * 静默折成 0，主进程的「非负数字」校验根本没机会看到，最后提示成功
                 * 却按"不淡入/不增益"处理。这里先按主进程同一口径校验，写错就明说。 */
                const fadeInRaw = readAudioNumber(fadeInEl);
                if (!Number.isFinite(fadeInRaw) || fadeInRaw < 0)
                    return { error: T('淡入时长必须是非负数字（秒）') };
                const fadeOutRaw = readAudioNumber(fadeOutEl);
                if (!Number.isFinite(fadeOutRaw) || fadeOutRaw < 0)
                    return { error: T('淡出时长必须是非负数字（秒）') };
                const gainRaw = readAudioNumber(gainEl);
                if (!Number.isFinite(gainRaw) || gainRaw < -96 || gainRaw > 60)
                    return { error: T('音量增益必须在 -96 ~ 60 dB 之间') };
                return { dur: Math.max(0, durRaw), fi: fadeInRaw, fo: fadeOutRaw, gain: gainRaw };
            }
            function resolveAudioFormat(fmt, src) {
                if (fmt !== 'keep')
                    return fmt;
                /* 【「保持原格式」要真的尽量保持】
                 * 白名单里原来只有 mp3/m4a/wav/flac，.aac 源会一律落到 mp3 ——
                 * 那是两次有损编码（AAC → MP3），而界面上写的是「保持原格式」。
                 * AAC 的正确去向是 m4a（同一套 AAC 编码，只是换个封装），
                 * 主进程 AUDIO_CUT 对 m4a 就是 `-c:a aac`。
                 * ogg 没有对应的编码器（需要 libvorbis），只能转 mp3 ——
                 * 此时输出名会变成 _cut.mp3，文件名不说谎，只是格式变了。 */
                const e = src.split('.').pop().toLowerCase();
                return ['mp3', 'm4a', 'wav', 'flac'].includes(e) ? e : (e === 'aac' ? 'm4a' : 'mp3');
            }
            const goBtn = btn(T('开始剪辑'), 'btn-primary', run, 'scissors');
            async function run() {
                if (running)
                    return; // 防重入
                const runToken = ++cutRunSeq;
                running = true;
                goBtn.disabled = true;
                if (!picker.count) {
                    running = false;
                    goBtn.disabled = false;
                    return toast(T('请先选择音频'), 'warn');
                }
                const st = await invoke(Channels.CHANNELS.FFMPEG.STATUS).catch(() => ({ ffmpeg: null }));
                /* 预检期间用户可能已经切页：这里必须先判过期，不能再往下启动 ffmpeg。
                 * 过期那趟不能复位 running/按钮 —— onLeave 已复位，且用户可能已开新一轮，
                 * 无条件复位会解开新一轮的防重入锁，并发跑两个 ffmpeg。 */
                if (runToken !== cutRunSeq)
                    return;
                if (!st.ffmpeg) {
                    running = false;
                    goBtn.disabled = false;
                    toast(T('未安装 FFmpeg'), 'warn');
                    window.App.openTool('ffmpeg-setup');
                    return;
                }
                const src = picker.paths[0];
                const ssVal = parseStartSeconds(ssIn);
                const params = readAudioParams(toIn, fadeInIn, fadeOutIn, gainIn);
                if (params.error) {
                    running = false;
                    goBtn.disabled = false;
                    return toast(params.error, 'warn');
                }
                const fmt = resolveAudioFormat(fmtSel.value, src);
                // 固定 _cut 名会让「反复调参数试听剪辑」每次都覆盖上一次的成果
                // （ffmpeg 带 -y 直接改写）。用 fs:unique-path 生成不重名的目标。
                goBtn.disabled = true;
                status.textContent = T('处理中…');
                statusPhase = 'working';
                try {
                    /* 【没有扩展名的源文件也要生成 _cut 名】旧写法只在末尾有扩展名时
                     * 才替换；源名是 `录音` 时正则不命中，输出会退回原名，
                     * 用户拿到一个没有扩展名、还可能被 UNIQUE_PATH 改成 `录音 (2)` 的文件。 */
                    const outBase = src.replace(/\.[^.\\/]+$/, '');
                    const out = await invoke(Channels.CHANNELS.FS.UNIQUE_PATH, outBase + '_cut.' + fmt);
                    /* UNIQUE_PATH 也是一次 IPC；期间切页就不能再真正开剪。 */
                    if (runToken !== cutRunSeq)
                        return;
                    const r = await invoke(Channels.CHANNELS.FFMPEG.AUDIO_CUT, {
                        input: src, out, ss: ssVal, dur: params.dur, fadeIn: params.fi, fadeOut: params.fo, gain: params.gain, format: fmt
                    });
                    /* 页面已离开：结果不写回（文件已生成，但用户此刻在看别的页面） */
                    if (runToken !== cutRunSeq)
                        return;
                    status.textContent = T('✓ 已输出：{p}（{s}）', { p: out, s: fmtBytes(r.size) });
                    statusPhase = 'done';
                    toast(T('剪辑完成'), 'success');
                    if (window.ResultActions)
                        window.ResultActions.success(page, { outputs: [out] });
                }
                catch (e) {
                    if (runToken !== cutRunSeq)
                        return; // 过期的失败不弹错
                    status.textContent = '✗ ' + window.api.errText(e);
                    statusPhase = 'done';
                    toast(window.api.errText(e), 'error');
                    if (window.ResultActions)
                        window.ResultActions.failure(page, { error: window.api.errText(e) });
                }
                finally {
                    /* 【过期那趟不能解开新一趟的按钮】离开页面后 onLeave 已复位；
                     * 用户回来又点了开始，旧 IPC 这时才返回。无条件复位会把新一轮
                     * 的 running 改回 false、按钮点亮 —— 再点一次就会并发跑两个 ffmpeg。 */
                    if (runToken === cutRunSeq) {
                        goBtn.disabled = false;
                        running = false;
                    }
                }
            }
            page.appendChild(div('card', div('card-title', T('音频')), picker.el));
            page.appendChild(div('card', div('card-title', T('剪辑参数')), div('form-row', h('span', { class: 'form-label' }, T('起点（秒）')), ssIn, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('时长（秒）')), toIn, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('淡入')), fadeInIn, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('淡出')), fadeOutIn, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('增益dB')), gainIn, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('格式')), fmtSel), div('form-row', goBtn, status)));
        }
    });
})();
