/* 模块：多媒体处理 —— ffmpeg-setup（任务 9 从 media.js 拆出，逻辑逐字搬移，未改语义） */
(function () {
    const Channels = window.Channels; // IPC 通道名常量（见 lib/channels.js）
    const { register } = window.Registry;
    /* 【文案已迁到双语】用户可见文字走 T('中文原文')，英文表在 js/tools/i18n.js。
     * 中文模式下 TT 直接返回字面量、不查表 ——「中文零行为改动」是结构上保证的。 */
    const T = (zh, vars) => (typeof TT === 'function' ? TT('ffmpegsetup', zh, vars) : zh);
    const { escapeHtml, div, btn, toast, progressEl, confirmBox } = window.ui;
    const { invoke, isDesktop } = window.api;
    const MOD = 'media';
    register({
        i18n: true,
        id: 'ffmpeg-setup', name: 'FFmpeg 环境', nameEn: 'FFmpeg Setup', module: MOD, icon: 'film',
        desc: '一键下载/导入 ffmpeg 与 ffprobe，为音视频功能提供引擎', descEn: 'Download or import ffmpeg and ffprobe to power the media tools',
        keywords: ['ffmpeg', 'ffprobe', '环境', '引擎'],
        render(page) {
            /* 【切页要能收回下载订阅】
             * 下载那段的 unsub 只在 try/finally 里退订 —— 用户中途切页时
             * finally 还不会执行（await 还没回来），订阅就留在了原地，
             * 之后每个后台任务的 pct 都会去改一个已经不在页面上的进度条。
             * 这里在 render 的同步阶段登记一次清理，把句柄交给它。 */
            let dlUnsub = null;
            let disposed = false;
            /* 【页面保活复用后的第二套状态】
             * disposed 原来只置 true、没有 onEnter 复位：切页后整页的 refresh()
             * 与下载按钮都会静默失效，回来只能重启程序。
             * 但只复位 disposed 还不够：上一轮 FFMPEG.DOWNLOAD 可能还在跑，
             * 它的 finally 会把按钮/状态写回复用页面。用 installRunSeq 区分轮次。 */
            let installRunSeq = 0;
            let refreshSeq = 0;
            let dlJobId = null;
            let dlReqSeq = 0;
            /* 【页面生命周期】cleanup 与 onEnter 一并交给统一接入。 */
            const lc = window.registerPageLifecycle
                ? window.registerPageLifecycle('ffmpeg-setup', {
                    onLeave() {
                        disposed = true;
                        installRunSeq++;
                        refreshSeq++;
                        if (dlUnsub) {
                            try {
                                dlUnsub();
                            }
                            catch (e) { }
                            dlUnsub = null;
                        }
                        if (dlJobId) {
                            invoke(Channels.CHANNELS.JOB.KILL, dlJobId).catch(() => { });
                            dlJobId = null;
                        }
                    },
                    onEnter() {
                        /* 复用回来：允许重新检测/重新下载；旧轮由 installRunSeq 判废。 */
                        disposed = false;
                        try {
                            dlBtn.disabled = false;
                            prog.hide();
                        }
                        catch (e) { }
                        refresh();
                    },
                })
                : null;
            if (!lc && window.App && App.onCleanup) {
                App.onCleanup(() => {
                    disposed = true;
                    installRunSeq++;
                    refreshSeq++;
                    if (dlUnsub) {
                        try {
                            dlUnsub();
                        }
                        catch (e) { }
                        dlUnsub = null;
                    }
                    if (dlJobId) {
                        invoke(Channels.CHANNELS.JOB.KILL, dlJobId).catch(() => { });
                        dlJobId = null;
                    }
                });
            }
            if (!lc && window.App && App.onEnter) {
                App.onEnter(() => {
                    disposed = false;
                    try {
                        dlBtn.disabled = false;
                        prog.hide();
                    }
                    catch (e) { }
                    refresh();
                });
            }
            const statusBox = div('');
            const prog = progressEl();
            prog.hide();
            const status = h('div', { class: 'field-hint' }, '');
            async function refresh() {
                if (disposed)
                    return;
                const my = ++refreshSeq;
                statusBox.innerHTML = '';
                statusBox.appendChild(window.ui.loadingBlock(T('检测 FFmpeg…')));
                try {
                    const r = await invoke(Channels.CHANNELS.FFMPEG.STATUS);
                    if (disposed || my !== refreshSeq)
                        return;
                    statusBox.innerHTML = '';
                    const card = div('card');
                    card.style.border = '1px solid var(--border)';
                    if (r.ffmpeg) {
                        card.appendChild(window.ui.kvGrid([
                            [T('状态'), T('✓ 已就绪')], ['ffmpeg', r.ffmpeg], ['ffprobe', r.ffprobe || T('未找到（转换功能需要）')], [T('版本'), r.version || '-']
                        ]));
                        card.appendChild(div('form-row', btn(T('移除内置 FFmpeg'), 'btn-sm btn-danger-plain', async () => {
                            if (!(await confirmBox({ title: T('移除 FFmpeg'), message: T('将删除内置下载的 ffmpeg/ffprobe，确定？'), danger: true, okText: T('移除') })))
                                return;
                            if (disposed)
                                return;
                            try {
                                await invoke(Channels.CHANNELS.FFMPEG.REMOVE);
                            }
                            catch (e) {
                                if (!disposed)
                                    toast(T('移除失败') + '：' + ((e?.message) ? e.message : String(e)), 'error');
                                return;
                            }
                            if (disposed)
                                return;
                            toast(T('已移除'), 'success');
                            refresh();
                        }, 'trash')));
                    }
                    else {
                        card.appendChild(div('', h('p', { class: 'field-hint', style: { textAlign: 'left', lineHeight: 1.8 } }, T('尚未检测到 FFmpeg。安装后即可使用「音视频信息查看」「音视频格式转换」工具；'), T('也可以从 ffmpeg.org 下载后手动导入。'))));
                    }
                    statusBox.appendChild(card);
                }
                catch (e) {
                    if (!disposed && my === refreshSeq)
                        statusBox.innerHTML = `<div class="field-err">${escapeHtml(e?.message || String(e))}</div>`;
                }
            }
            const srcSel = h('select', { class: 'select input-sm', style: { flex: '1' } }, h('option', { value: 'npmmirror' }, T('npmmirror 国内镜像（推荐，约 59MB，含 ffprobe）')), h('option', { value: 'gyan' }, T('gyan.dev 官方 9.0.2 整合包（约 109MB）')), h('option', { value: 'btbn' }, T('BtbN 固定构建（约 196MB）')));
            const dlBtn = btn(T('一键下载安装'), 'btn-primary', async () => {
                if (!isDesktop)
                    return toast(T('桌面端可用'), 'warn');
                if (disposed)
                    return;
                const myRun = ++installRunSeq;
                /* 【点击时就把 job id 定下来】id 只在首个 job:stream 事件到达才赋值的话，
                 * 用户点击后立刻切页，cleanup 还没有 id 可杀，后台会继续下载/安装。
                 * 主进程用这个 requestId 创建同一个 id（纯数字，保持 dl<数字> 前缀）。 */
                /* 【随机后缀要够宽】两个窗口同一毫秒点击时，Date.now 相同、
                 * dlReqSeq 各自从 01 开始也相同，只剩随机数能区分。
                 * 原来只有 100 种取值（1/100 撞），撞了以后主进程 jobs.set
                 * 会覆盖掉先到那条的 cancel，先到的下载就再也杀不掉。
                 * 改成 10000 种；主进程侧另有查重兜底。 */
                const reqId = String(Date.now()) + String((++dlReqSeq % 100)).padStart(2, '0') + String(Math.floor(Math.random() * 10000)).padStart(4, '0');
                dlJobId = 'dl' + reqId;
                dlBtn.disabled = true;
                prog.show();
                status.textContent = '';
                try {
                    dlUnsub = window.JobPrefix.subscribe('dl', (d) => {
                        if (disposed || myRun !== installRunSeq) {
                            /* 过期轮刚认领到的下载任务要立刻杀掉，别让它在后台装完没人收尾。 */
                            if (!dlJobId && d && d.id)
                                invoke(Channels.CHANNELS.JOB.KILL, d.id).catch(() => { });
                            return;
                        }
                        if (!dlJobId)
                            dlJobId = d.id || null;
                        /* 【必须按 id 过滤】ffmpeg 下载任务 id 形如 dl<数字>（通用下载器现在叫 dlg）。
                         * 不过滤的话，任何后台任务的 pct 都会被画进 FFmpeg 下载进度条 ——
                         * 用户看着进度条走到 100% 却发现没装上。
                         * 复用 JobPrefix.subscribe：'dl' 与 'dlg' 在表里是两个不同前缀，
                         * belongsTo 的「前缀+纯数字」判定天然不会把 dlg123 认成 dl 的任务。 */
                        try {
                            const j = JSON.parse(d.data || '{}');
                            if (j.stage === 'extract') {
                                status.textContent = T('下载完成，正在解压…');
                                return;
                            }
                            if (j.totalMB)
                                status.textContent = T('下载中 {a} / {b} MB（{c}%）', { a: j.mb.toFixed(1), b: j.totalMB.toFixed(1), c: (j.pct || 0).toFixed(0) });
                            prog.set(j.pct || 0);
                        }
                        catch (e) { }
                    }, { claimId: dlJobId });
                    const r = await invoke(Channels.CHANNELS.FFMPEG.DOWNLOAD, srcSel.value, reqId);
                    if (disposed || myRun !== installRunSeq)
                        return;
                    toast(T('FFmpeg 安装完成'), 'success');
                    status.textContent = T('✓ 安装完成：') + (r.ffmpeg || '');
                }
                catch (e) {
                    if (!disposed && myRun === installRunSeq) {
                        status.innerHTML = `<span class="status-err">✗ ${escapeHtml(window.api.errText(e))}</span>`;
                        toast(window.api.errText(e), 'error');
                    }
                }
                finally {
                    /* 旧轮的 finally 不能点亮当前轮的按钮、退掉当前轮的订阅。 */
                    if (myRun === installRunSeq) {
                        if (!disposed) {
                            dlBtn.disabled = false;
                            prog.hide();
                        }
                        if (dlUnsub) {
                            try {
                                dlUnsub();
                            }
                            catch (e) { }
                            dlUnsub = null;
                        }
                        dlJobId = null;
                        if (!disposed)
                            refresh();
                    }
                }
            }, 'download');
            const pickBtn = btn(T('手动导入 ffmpeg.exe'), 'btn-secondary', async () => {
                try {
                    const r = await invoke(Channels.CHANNELS.FFMPEG.PICK);
                    if (disposed)
                        return;
                    if (r.picked && r.picked.length) {
                        toast(T('已导入：') + r.picked.join('、'), 'success');
                        refresh();
                    }
                }
                catch (e) {
                    if (!disposed)
                        toast(String((e?.message) || e), 'error');
                }
            }, 'folder');
            page.appendChild(div('card', div('card-title', T('当前状态')), statusBox));
            page.appendChild(div('card', div('card-title', T('安装 FFmpeg')), div('form-row', h('span', { class: 'form-label' }, T('下载源')), srcSel), div('form-row', dlBtn, ' ', pickBtn), prog.el, status, div('field-hint', T('安装位置：用户数据目录 bin 文件夹；也可手动导入。转 GIF / H.265 等完整功能由同一引擎提供。'))));
            refresh();
        }
    });
})();
