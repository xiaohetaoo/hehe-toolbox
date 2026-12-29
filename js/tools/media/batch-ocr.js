/* 模块：多媒体处理 —— batch-ocr（任务 9 从 media.js 拆出，逻辑逐字搬移，未改语义） */
(function () {
    const Channels = window.Channels; // IPC 通道名常量（见 lib/channels.js）
    const { register } = window.Registry;
    const { div, btn, toast, progressEl } = window.ui;
    const { invoke } = window.api;
    const S = window.Status; // 状态行语义状态（js/status.js）
    const { imgDataUrl } = window.MediaShared;
    const Vendor = window.Vendor;
    /* OCR 的超时与失败归因（lib/ocr-guard.js，UMD 挂到 window） */
    const OcrGuard = window.OcrGuard;
    const MOD = 'media';
    const T = (zh, vars) => (typeof TT === 'function' ? TT('batchocr', zh, vars) : zh);
    register({ i18n: true,
        id: 'batch-ocr', name: '批量图片 OCR', nameEn: 'Batch Image OCR', module: MOD, icon: 'eye',
        desc: '整个文件夹的图片逐张识别文字，汇总导出为文本（本地引擎）', descEn: 'Run OCR over every image in a folder and export the text in one file (local engine)',
        keywords: ['批量', 'ocr', '识别', '文件夹'],
        render(page) {
            let dir = '';
            const langSel = h('select', { class: 'select input-sm' }, h('option', { value: 'chi_sim+eng' }, T('中文+英文')), h('option', { value: 'chi_sim' }, T('仅中文')), h('option', { value: 'eng' }, T('仅英文')));
            const dirLabel = h('span', { class: 'field-hint' }, T('未选择'));
            const pickBtn = btn(T('选择文件夹…'), 'btn-secondary', async () => {
                try {
                    const d = await invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: ['openDirectory'] });
                    if (d && d[0]) {
                        dir = d[0];
                        dirLabel.textContent = dir;
                    }
                }
                catch (e) {
                    if (dirLabel.isConnected)
                        toast(T('打开目录选择框失败：') + String((e && e.message) || e), 'error');
                }
            });
            const prog = progressEl();
            prog.hide();
            const status = h('span', { class: 'field-hint' }, '');
            const out = h('textarea', { class: 'pane-ta', placeholder: T('识别结果（文件名 + 内容）…'), style: { minHeight: '220px' } });
            const saveBtn = btn(T('导出 TXT'), 'btn-sm btn-secondary', async () => {
                if (!out.value)
                    return toast(T('还没有识别结果，请先点「开始批量识别」'), 'warn');
                let p;
                try {
                    p = await invoke(Channels.CHANNELS.DIALOG.SAVE, { defaultPath: 'ocr-result.txt' });
                }
                catch (e) {
                    if (out.isConnected)
                        toast(T('打开保存框失败：') + String((e && e.message) || e), 'error');
                    return;
                }
                if (!p)
                    return;
                try {
                    await invoke(Channels.CHANNELS.FS.WRITE_TEXT, p, out.value);
                    if (out.isConnected)
                        toast(T('已导出：') + p, 'success');
                }
                catch (e) {
                    if (out.isConnected)
                        toast(T('导出失败：') + window.api.errText(e), 'error');
                }
            });
            /* 【显式持有 worker】不用 Tesseract.recognize 便捷封装：它在内部创建
             * worker 并在 finally 才 terminate，外层拿不到句柄，用户点停止或离页后
             * 当前页仍会继续跑完、后台留下僵尸 worker。改为整批共用一个 worker，
             * 停止/离页/超时都直接 terminate，下一张再重建。 */
            let running = false;
            let cancelFlag = false;
            /* 每一批的序号：离页/重新开始后，旧批的 LIST 返回、单张 OCR 结果
             * 都不能再写进复用页面的结果框。 */
            let ocrSeq = 0;
            let ocrWorker = null;
            let cancelPending = null;
            const TESS_OPTS = {
                workerPath: 'node_modules/tesseract.js/dist/worker.min.js',
                corePath: 'node_modules/tesseract.js-core'
            };
            function terminateWorker(w) {
                if (!w)
                    return;
                try {
                    const p = w.terminate();
                    if (p && p.catch)
                        p.catch(() => { });
                }
                catch (e) { }
            }
            /* 停止/离页立即杀掉 worker，并叫醒正在等待的 Promise，不再等单张超时。 */
            function cancelWork() {
                cancelFlag = true;
                if (cancelPending) {
                    const rej = cancelPending;
                    cancelPending = null;
                    rej(Object.assign(new Error(T('已取消')), { code: 'OCR_CANCELLED' }));
                }
                const w = ocrWorker;
                ocrWorker = null;
                terminateWorker(w);
            }
            /* 把任意等待中的 Promise 与取消信号赛跑：取消时立刻 reject。 */
            function raceCancel(p) {
                return new Promise((resolve, reject) => {
                    let settled = false;
                    const onCancel = (err) => {
                        if (settled)
                            return;
                        settled = true;
                        if (cancelPending === onCancel)
                            cancelPending = null;
                        reject(err);
                    };
                    cancelPending = onCancel;
                    Promise.resolve(p).then((v) => {
                        if (settled)
                            return;
                        settled = true;
                        if (cancelPending === onCancel)
                            cancelPending = null;
                        resolve(v);
                    }, (e) => {
                        if (settled)
                            return;
                        settled = true;
                        if (cancelPending === onCancel)
                            cancelPending = null;
                        reject(e);
                    });
                });
            }
            async function startWorker(runLang, myRun) {
                const wp = window.Tesseract.createWorker(runLang, 1, TESS_OPTS);
                /* 创建期间被取消/离页：晚到的 worker 一到就终止，别留孤儿。 */
                wp.then((w) => { if (myRun !== ocrSeq || cancelFlag)
                    terminateWorker(w); }).catch(() => { });
                const w = await raceCancel(OcrGuard.withTimeout(wp, OcrGuard.DEFAULT_TIMEOUT_MS));
                if (myRun !== ocrSeq || cancelFlag) {
                    terminateWorker(w);
                    return null;
                }
                ocrWorker = w;
                return w;
            }
            const ocrRunBtn = btn(T('开始批量识别'), 'btn-primary', run, 'search');
            const ocrStopBtn = btn(T('停止'), 'btn-danger-plain', () => { cancelWork(); ocrStopBtn.disabled = true; }, 'square');
            ocrStopBtn.disabled = true;
            async function ensureOcrEngine(startSeq) {
                /* 同 screenshot-ocr：OCR 引擎按需加载，失败时说清是引擎问题。 */
                if (!window.Tesseract && Vendor) {
                    try {
                        await Vendor.ensure('tesseract');
                    }
                    catch (e) {
                        if (startSeq === ocrSeq)
                            toast(T('OCR 引擎加载失败：') + window.api.errText(e), 'error');
                        return false;
                    }
                }
                if (startSeq !== ocrSeq)
                    return false;
                if (!window.Tesseract) {
                    toast(T('OCR 引擎未加载，请重启应用'), 'error');
                    return false;
                }
                return true;
            }
            async function ocrOneImage(it, runDir, runLang, myRun) {
                const name = it.name || String(it);
                const p = (runDir.replace(/[\\/]+$/, '')) + '/' + name;
                try {
                    const r = await invoke(Channels.CHANNELS.FS.READ_FILE_B64, p);
                    if (cancelFlag || myRun !== ocrSeq)
                        return 'break';
                    if (!ocrWorker) {
                        const w = await startWorker(runLang, myRun);
                        if (!w)
                            return 'break';
                    }
                    const res = await raceCancel(OcrGuard.withTimeout(ocrWorker.recognize(imgDataUrl(p, r.b64)), OcrGuard.DEFAULT_TIMEOUT_MS));
                    if (myRun !== ocrSeq)
                        return 'stale';
                    out.value += `===== ${name} =====\n${(res.data.text || '').trim()}\n\n`;
                }
                catch (e) {
                    if (myRun !== ocrSeq)
                        return 'stale';
                    if (cancelFlag || (e && e.code === 'OCR_CANCELLED'))
                        return 'break';
                    out.value += T('===== {v0} =====\n（识别失败：{v1}）\n\n', { v0: name, v1: OcrGuard.failReason(e) });
                    const bad = ocrWorker;
                    ocrWorker = null;
                    terminateWorker(bad);
                }
                return 'ok';
            }
            function announceBatchDone(done, total) {
                if (cancelFlag) {
                    S.set(status, 'cancelled', T('已停止：已识别 {v0} / {v1} 张，已识别的结果可导出', { v0: done, v1: total }));
                    toast(T('已停止（已识别 {v0} / {v1} 张）', { v0: done, v1: total }), 'warn');
                }
                else {
                    S.set(status, 'done', T('完成：{v0} 张', { v0: total }));
                    toast(T('批量识别完成'), 'success');
                }
            }
            function handleBatchError(e, state) {
                if (cancelFlag || (e && e.code === 'OCR_CANCELLED')) {
                    S.set(status, 'cancelled', T('已停止：已识别 {v0} / {v1} 张，已识别的结果可导出', { v0: state.done, v1: state.total }));
                    toast(T('已停止'), 'warn');
                }
                else {
                    S.set(status, 'error', '✗ ' + window.api.errText(e));
                    toast(window.api.errText(e), 'error');
                }
            }
            async function executeBatch(runDir, runLang, myRun, state) {
                try {
                    const items = await invoke(Channels.CHANNELS.FS.LIST, runDir);
                    if (myRun !== ocrSeq)
                        return;
                    const imgs = items.filter(x => /\.(png|jpe?g|bmp|webp)$/i.test(x.name || String(x)));
                    if (!imgs.length) {
                        running = false;
                        toast(T('该文件夹没有图片'), 'warn');
                        return;
                    }
                    state.total = imgs.length;
                    S.set(status, 'running', T('正在初始化 OCR 引擎…'));
                    if (!(await startWorker(runLang, myRun)))
                        return;
                    for (const it of imgs) {
                        if (cancelFlag || myRun !== ocrSeq)
                            break; // 用户点了停止，或已离开页面
                        const name = it.name || String(it);
                        S.set(status, 'running', T('识别中 {v0}/{v1}：', { v0: state.done + 1, v1: imgs.length }) + name);
                        const result = await ocrOneImage(it, runDir, runLang, myRun);
                        if (result === 'stale')
                            return;
                        if (result === 'break')
                            break;
                        state.done++;
                        prog.set(state.done / imgs.length * 100);
                    }
                    if (myRun !== ocrSeq)
                        return;
                    announceBatchDone(state.done, imgs.length);
                }
                catch (e) {
                    if (myRun !== ocrSeq)
                        return;
                    handleBatchError(e, state);
                }
            }
            async function run() {
                if (!dir)
                    return toast(T('请先选择文件夹'), 'warn');
                /* 引擎按需加载期间可能离页：onLeave 已递增 ocrSeq，晚到后不再开跑。 */
                const startSeq = ocrSeq;
                if (!(await ensureOcrEngine(startSeq)))
                    return;
                /* 【防重入，并且要说清楚「上一轮还活着」】
                 * 原来是一个裸 `if (running) return;` —— 用户点了没反应、也没有任何提示。
                 * 现在停止会立刻杀 worker；这里仍挡住并发启动，避免两批同时改 out。 */
                if (running) {
                    S.set(status, 'idle', T('上一次识别仍在进行，请先点停止或等它结束'));
                    toast(T('上一次识别仍在进行，请稍候'), 'warn');
                    return;
                }
                /* 本轮必须锁定开始时的目录：识别期间用户还能点「选择文件夹…」，
                 * 若继续读可变的 dir，后面每张图都会去新目录找旧目录的文件名。 */
                const runDir = dir;
                /* 语言也锁定：整批识别期间切换语言只影响下一批，不能中间几张中文几张英文。 */
                const runLang = langSel.value;
                const myRun = ++ocrSeq;
                cancelFlag = false;
                cancelPending = null;
                running = true;
                prog.show();
                out.value = '';
                ocrRunBtn.disabled = true;
                /* 【停止按钮必须真的可用】它初始 disabled（空闲时不该能点），
                 * 但原实现没有在开工时解开：整批识别期间「停止」一直是灰的，
                 * 而 cancelFlag 的整套停止机制都以"用户能按到它"为前提。 */
                ocrStopBtn.disabled = false;
                const state = { done: 0, total: 0 };
                try {
                    await executeBatch(runDir, runLang, myRun, state);
                }
                finally {
                    /* 旧批 finally 不能清掉新批的 running/按钮。 */
                    if (myRun === ocrSeq) {
                        running = false;
                        prog.hide();
                        ocrStopBtn.disabled = true;
                        ocrRunBtn.disabled = false;
                    }
                    if (myRun === ocrSeq) {
                        const w = ocrWorker;
                        ocrWorker = null;
                        terminateWorker(w);
                        cancelPending = null;
                    }
                }
            }
            /* 【页面生命周期】交给 lib/page-lifecycle 统一调度。
             * 模块没加载时退回下面的原始注册，行为与迁移前完全一致。 */
            const lcbatch_ocr = window.PageLifecycle
                ? window.PageLifecycle.create('batch-ocr', {
                    onLeave() {
                        cancelWork();
                        ocrSeq++;
                        try {
                            prog.hide();
                            ocrStopBtn.disabled = true;
                            /* 显式持有的 worker 已在上一步 terminate，不用再留时间窗。 */
                            if (running) {
                                S.set(status, 'left', T('已离开页面，识别已停止'));
                            }
                            running = false;
                            ocrRunBtn.disabled = false;
                        }
                        catch (e) { }
                    },
                })
                : null;
            if (lcbatch_ocr) {
                window.App.onCleanup(() => lcbatch_ocr.leave());
            }
            else {
                /* 退回原实现 */
                window.App.onCleanup(() => {
                    cancelWork();
                    ocrSeq++;
                    try {
                        prog.hide();
                        ocrStopBtn.disabled = true;
                        if (running) {
                            S.set(status, 'left', T('已离开页面，识别已停止'));
                        }
                        running = false;
                        ocrRunBtn.disabled = false;
                    }
                    catch (e) { }
                });
            }
            ;
            if (window.App.onEnter) {
                window.App.onEnter(() => {
                    try {
                        if (S.get(status) === 'left')
                            S.set(status, 'idle', T('上一次识别已停止，可重新开始'));
                    }
                    catch (e) { }
                });
            }
            page.appendChild(div('card', div('card-title', T('图片文件夹')), div('form-row', pickBtn, dirLabel, langSel)));
            page.appendChild(div('card', div('card-title', T('识别')), div('form-row', ocrRunBtn, ocrStopBtn, prog.el, status), out, div('form-row', saveBtn)));
        }
    });
})();
