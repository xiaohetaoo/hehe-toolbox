/* 模块：多媒体处理 —— av-info（任务 9 从 media.js 拆出，逻辑逐字搬移，未改语义） */
(function () {
    const Channels = window.Channels; // IPC 通道名常量（见 lib/channels.js）
    const { register } = window.Registry;
    /* 【文案已迁到双语】用户可见文字走 T('中文原文')，英文表在 js/tools/i18n.js。
     * 中文模式下 TT 直接返回字面量、不查表 ——「中文零行为改动」是结构上保证的。 */
    const T = (zh, vars) => (typeof TT === 'function' ? TT('avinfo', zh, vars) : zh);
    const { escapeHtml, div, btn, filePicker, fmtBytes, renderTable } = window.ui;
    const { invoke } = window.api;
    const S = window.Status; // 状态行语义状态（js/status.js）
    const MOD = 'media';
    register({
        i18n: true,
        id: 'av-info', name: '音视频信息查看', nameEn: 'Media Info', module: MOD, icon: 'film',
        desc: '查看音视频编码、分辨率、码率、时长、声道等详细参数', descEn: 'Inspect codec, resolution, bitrate, duration and channel details of media files',
        keywords: ['音视频', '信息', 'ffprobe', '元数据'],
        render(page) {
            const result = div('');
            let probeSeq = 0;
            /* 【探测中的占位要能收】probe() 会先把结果区换成「读取媒体信息…」再 await。
             * 用户在 await 期间切走时，probeSeq 递增让旧结果不写回 —— 但结果区
             * 里那块 loading 没人收，保活复用回来看到的是永久转圈的「读取媒体信息…」，
             * 既没有错误也没有结果，只能换个文件才恢复。 */
            let loading = false;
            const LEAVE_TIP = T('已离开页面，读取已中断');
            /* 离开页面作废在飞的 PROBE：页面保活复用时旧结果不能再画回来。
             * 走统一的页面生命周期（模块缺失时是空壳，但 onLeave 仍会执行）。 */
            const lc = window.registerPageLifecycle
                ? window.registerPageLifecycle('av-info', {
                    onLeave() {
                        probeSeq++;
                        if (!loading)
                            return;
                        loading = false;
                        try {
                            result.innerHTML = '<div class="field-hint">' + LEAVE_TIP + '</div>';
                            S.set(result, 'left');
                        }
                        catch (e) { }
                    },
                    onEnter() {
                        /* 回到页面：把「读取已中断」收成空态，让用户知道可以直接重新选文件；
                         * 真正的结果/错误不动（那是有价值的信息）。 */
                        try {
                            if (S.get(result) === 'left') {
                                result.innerHTML = '';
                                S.clear(result);
                            }
                        }
                        catch (e) { }
                    },
                })
                : null;
            if (!lc && window.App && App.onCleanup)
                App.onCleanup(() => { probeSeq++; if (loading) {
                    loading = false;
                    try {
                        result.innerHTML = '<div class="field-hint">' + LEAVE_TIP + '</div>';
                        S.set(result, 'left');
                    }
                    catch (e) { }
                } });
            /* 【启动探测也要看轮次】FFMPEG.STATUS 是异步的：用户可能在它返回前
             * 已经选了文件（probeSeq++）或切走页面（probeSeq++）。旧回调若再调
             * probe('')，会把「读取中」或「需要 FFmpeg」重新盖到页面/隐藏页上。 */
            const bootSeq = probeSeq;
            function evalFps(fr) { try {
                const [a, b] = fr.split('/').map(Number);
                return b ? a / b : 0;
            }
            catch (e) {
                return 0;
            } }
            async function probe(p) {
                const my = ++probeSeq;
                loading = true;
                result.innerHTML = '';
                result.appendChild(window.ui.loadingBlock(T('读取媒体信息…')));
                try {
                    const m = await invoke(Channels.CHANNELS.FFMPEG.PROBE, p);
                    if (my !== probeSeq)
                        return; // 换文件后旧的探测结果不许回写（R24-35）
                    loading = false;
                    result.innerHTML = '';
                    const fmt = m.format || {};
                    const card = div('card');
                    card.style.border = '1px solid var(--border)';
                    card.appendChild(div('card-title', T('容器信息')));
                    card.appendChild(window.ui.kvGrid([
                        [T('文件'), (fmt.filename || '').split(/[\\/]/).pop()],
                        [T('大小'), fmtBytes(Number(fmt.size) || 0)],
                        [T('时长'), fmt.duration ? Number(fmt.duration).toFixed(2) + T(' 秒') : '-'],
                        [T('总码率'), fmt.bit_rate ? (Number(fmt.bit_rate) / 1000).toFixed(0) + ' kbps' : '-'],
                        [T('封装格式'), fmt.format_long_name || '-']
                    ]));
                    result.appendChild(card);
                    const streams = (m.streams || []).map((st, i) => ({
                        i: i + 1,
                        type: st.codec_type === 'video' ? T('视频') : st.codec_type === 'audio' ? T('音频') : st.codec_type,
                        codec: (st.codec_name || '-') + (st.profile ? ' (' + st.profile + ')' : ''),
                        spec: st.codec_type === 'video'
                            ? (st.width && st.height ? `${st.width}×${st.height}` : '-') + (st.avg_frame_rate && st.avg_frame_rate !== '0/0' ? ' @ ' + evalFps(st.avg_frame_rate).toFixed(1) + 'fps' : '')
                            : (st.sample_rate ? (st.sample_rate / 1000) + ' kHz' : '-') + (st.channels ? ' · ' + st.channels + T(' 声道') : ''),
                        bitrate: st.bit_rate ? (Number(st.bit_rate) / 1000).toFixed(0) + ' kbps' : '-'
                    }));
                    const sc = div('card');
                    sc.style.border = '1px solid var(--border)';
                    sc.appendChild(div('card-title', T('流信息（{n} 条）', { n: streams.length })));
                    sc.appendChild(renderTable({
                        columns: [
                            { key: 'i', title: '#', width: '40px' },
                            { key: 'type', title: T('类型'), width: '70px', render: (r) => h('span', { class: 'tag ' + (r.type === T('视频') ? 'tag-blue' : 'tag-green') }, r.type) },
                            { key: 'codec', title: T('编码') },
                            { key: 'spec', title: T('规格') },
                            { key: 'bitrate', title: T('码率'), width: '100px' }
                        ],
                        rows: streams
                    }));
                    result.appendChild(sc);
                }
                catch (e) {
                    if (my !== probeSeq)
                        return;
                    loading = false;
                    result.innerHTML = '';
                    if (/ffprobe/.test((e?.message) || '')) {
                        result.appendChild(window.ui.placeholder('film', T('需要 FFmpeg 引擎'), T('音视频信息查看依赖 ffprobe。点击下方按钮前往安装（只需一次）。')));
                        result.appendChild(div('form-row', btn(T('前往 FFmpeg 环境安装'), 'btn-primary', () => window.App.openTool('ffmpeg-setup'), 'settings')));
                    }
                    else
                        result.innerHTML = `<div class="field-err">${escapeHtml(window.api.errText(e))}</div>`;
                }
            }
            const picker = filePicker({
                text: T('拖入音视频文件查看信息'),
                single: true,
                emptyText: T('还没有选择文件'),
                onChange: (items) => { if (items.length)
                    probe(items[0].path); }
            });
            page.appendChild(div('card', picker.el, result));
            invoke(Channels.CHANNELS.FFMPEG.STATUS).then(r => {
                /* 用户已经选文件/离页：这次启动探测就不再覆盖当前界面。 */
                if (probeSeq !== bootSeq)
                    return;
                if (!r.ffmpeg)
                    probe('');
            }).catch((e) => {
                /* STATUS 失败不能停在「启动探测」的空白/转圈上：用户会以为工具卡死。 */
                if (probeSeq !== bootSeq)
                    return;
                loading = false;
                result.innerHTML = '<div class="field-err">' + escapeHtml(T('无法检测 FFmpeg 状态：')) + escapeHtml(String((e?.message) || e)) + '</div>';
            });
        }
    });
})();
