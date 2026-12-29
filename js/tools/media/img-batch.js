/* 模块：多媒体处理 —— img-batch（任务 9 从 media.js 拆出，逻辑逐字搬移，未改语义） */
(function () {
    const Channels = window.Channels; // IPC 通道名常量（见 lib/channels.js）
    const { register } = window.Registry;
    const { div, btn, toast, filePicker, fmtBytes, progressEl } = window.ui;
    const { invoke } = window.api;
    const S = window.Status; // 状态行语义状态（js/status.js）
    const MOD = 'media';
    const { isImgPath, IMG_FILTER, loadImg } = window.MediaShared;
    const T = (zh, vars) => (typeof TT === 'function' ? TT('imgbatch', zh, vars) : zh);
    register({ i18n: true,
        id: 'img-batch', name: '图片批量处理', nameEn: 'Batch Images', module: MOD, icon: 'image',
        desc: '批量缩放、旋转、格式转换（JPG/PNG/WebP）、压缩', descEn: 'Process a whole folder of images at once: resize, convert, rename',
        keywords: ['图片', '批量', '缩放', '转换', '压缩'],
        render(page) {
            let running = false; // 防重入标志：处理中禁止重复点击
            /* 【per-run 序号】cleanup 会把 running 放回 false；如果用户回来后立刻再点
             * 「开始」，新一轮开头会把 cancelFlag 重新置 false —— 而上一轮的循环
             * 还在 await 解码中，醒来后看到 cancelFlag=false 就继续写盘了。
             * 两轮并发写同一批文件，且旧轮结束时还会把新一轮的 running/prog 复位。
             * 序号让旧轮在下一个检查点永久退出。 */
            let batchRunSeq = 0;
            /* 停止标志：停止按钮与离开页面共用（同 img-compress / img-watermark）。
             * 原来这个批量工具既没有停止按钮也没有 cleanup：切页后整批继续逐张写盘。 */
            let cancelFlag = false;
            const stopBtn = btn(T('停止'), 'btn-danger-plain', () => { cancelFlag = true; stopBtn.disabled = true; }, 'square');
            stopBtn.disabled = true;
            /* 开始按钮要能在整批处理期间变灰：running 只挡第二次点击，按钮仍亮着
             * 会让用户以为没点上而反复点。 */
            const startBtn = btn(T('开始处理'), 'btn-primary', run, 'send');
            const picker = filePicker({
                text: T('拖入或选择要处理的图片（可多选）'),
                filters: [IMG_FILTER],
                filter: isImgPath,
                onReject: (n) => toast(T('已忽略 {v0} 个非图片文件', { v0: n }), 'warn')
            });
            const scaleIn = h('input', { type: 'number', class: 'input input-sm', value: '100', style: { width: '80px' } });
            const widthIn = h('input', { type: 'number', class: 'input input-sm', placeholder: T('宽'), style: { width: '80px' } });
            const heightIn = h('input', { type: 'number', class: 'input input-sm', placeholder: T('高'), style: { width: '80px' } });
            const rotateSel = h('select', { class: 'select input-sm' }, h('option', { value: '0' }, T('不旋转')), h('option', { value: '90' }, '90°'), h('option', { value: '180' }, '180°'), h('option', { value: '270' }, '270°'));
            const fmtSel = h('select', { class: 'select input-sm' }, h('option', { value: 'keep' }, T('保持原格式')), h('option', { value: 'image/jpeg' }, 'JPG'), h('option', { value: 'image/png' }, 'PNG'), h('option', { value: 'image/webp' }, 'WebP'));
            const qualityIn = h('input', { type: 'number', class: 'input input-sm', value: '85', min: '10', max: '100', style: { width: '80px' } });
            /* 【PNG 是无损格式，质量滑杆对它不生效】
             * canvas.toDataURL('image/png', q) 会忽略 q。原来界面上滑杆照样能拖，
             * 用户调到 60 以为文件会变小，输出却一点没变 —— 和 img-compress 里
             * 同一个坑。选 PNG 时禁用滑杆并说明原因，避免"调了没反应"。 */
            const qualityHint = h('span', { class: 'field-hint' }, '');
            function syncQuality() {
                const png = fmtSel.value === 'image/png';
                qualityIn.disabled = png;
                qualityIn.style.opacity = png ? '0.45' : '';
                qualityHint.textContent = png ? T('PNG 为无损格式，质量设置不生效') : '';
            }
            const outDirIn = h('input', { class: 'input input-sm', placeholder: T('输出目录（留空 = 源文件旁的 hehe-processed 目录）'), style: { flex: '1' } });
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
            const prog = progressEl();
            prog.hide();
            const status = h('span', { class: 'field-hint' }, '');
            const preview = div('');
            function computeBatchSize(img, wReq, hReq, scale) {
                let w = img.naturalWidth, h2 = img.naturalHeight;
                if (wReq || hReq) {
                    if (wReq && hReq) {
                        w = wReq;
                        h2 = hReq;
                    }
                    else if (wReq) {
                        w = wReq;
                        h2 = Math.max(1, Math.round(w * img.naturalHeight / img.naturalWidth));
                    }
                    else {
                        h2 = hReq;
                        w = Math.max(1, Math.round(h2 * img.naturalWidth / img.naturalHeight));
                    }
                }
                else if (scale !== 100) {
                    w = Math.round(w * scale / 100);
                    h2 = Math.round(h2 * scale / 100);
                }
                /* 【缩小百分比会把小图算成 0 像素】scale 最小 10%，1–4px 的图
                 * Math.round 后是 0，canvas.width=0 会让 toDataURL 直接抛
                 * IndexSizeError，整张记成失败。尺寸下限固定为 1。 */
                return { w: Math.max(1, w), h: Math.max(1, h2) };
            }
            function assertBatchCanvas(outW, outH) {
                /* 【画布面积要设上限】宽高框只夹到 16384，两个都填满就是
                 * 268M 像素 ≈ 1 GB canvas，渲染进程会直接 OOM（窗口白屏）。
                 * 与「图片拼接」同一口径，超限按单张失败说明，不拖垮整批。 */
                /* 【单边也要设上限】面积守卫挡不住 50000×1 这种窄长输出：
                 * 面积只有 5 万，但 canvas 单边超过 Chromium 的 32767 上限，
                 * width 赋值/编码会失败。先按单边拒绝，文案给出可操作建议。 */
                if (outW > 32767 || outH > 32767) {
                    throw new Error(T('输出尺寸 {v0}×{v1} 单边过大（超过 32767 像素），请调小宽高或缩放比例', { v0: outW, v1: outH }));
                }
                if (outW * outH > 268435456) {
                    throw new Error(T('输出尺寸 {v0}×{v1} 过大（超过 2.68 亿像素），请调小宽高或缩放比例', { v0: outW, v1: outH }));
                }
            }
            function batchMimeFor(fmtOpt, p) {
                if (fmtOpt !== 'keep')
                    return fmtOpt;
                const ext = p.split('.').pop().toLowerCase();
                return ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
            }
            function batchOutName(p, mime) {
                /* 【输出名必须带上真实扩展名】
                 * 原来是 `名字.replace(/\.\w+$/, 目标扩展名)`：源文件没有扩展名时
                 * （截图另存、从别的程序导出的临时图）正则不命中，文件名原样保留，
                 * 结果是一份 JPEG 字节、却没有 .jpg 的文件 —— 资源管理器不认它，
                 * 用户以为"处理失败"，其实是成功写盘了。 */
                const baseName = p.split(/[\\/]/).pop();
                const wantExt = mime === 'image/png' ? '.png' : mime === 'image/webp' ? '.webp' : '.jpg';
                return baseName.replace(/\.[^.]+$/, '') + wantExt;
            }
            function resetBatchUi() {
                running = false;
                startBtn.disabled = false;
                prog.hide();
                picker.setLocked(false);
                stopBtn.disabled = true;
            }
            async function ensureBatchOutDir(batchToken) {
                let outDir = outDirIn.value.trim();
                if (!outDir)
                    outDir = window.PathText.dirname(picker.paths[0]) + '/hehe-processed';
                try {
                    await invoke(Channels.CHANNELS.FS.MKDIR, outDir);
                }
                catch (e) {
                    if (batchToken !== batchRunSeq)
                        return null;
                    resetBatchUi();
                    toast(T('创建输出目录失败：') + window.api.errText(e), 'error');
                    return null;
                }
                return outDir;
            }
            async function processBatchImage(p, opts, outDir, batchToken) {
                const img = await loadImg(p);
                const size = computeBatchSize(img, opts.wReq, opts.hReq, opts.scaleOpt);
                const rot = opts.rotOpt;
                const outW = (rot === 90 || rot === 270) ? size.h : size.w;
                const outH = (rot === 90 || rot === 270) ? size.w : size.h;
                assertBatchCanvas(outW, outH);
                const canvas = document.createElement('canvas');
                canvas.width = outW;
                canvas.height = outH;
                const ctx = window.Canvas2d.get(canvas);
                ctx.translate(canvas.width / 2, canvas.height / 2);
                ctx.rotate(rot * Math.PI / 180);
                ctx.drawImage(img, -size.w / 2, -size.h / 2, size.w, size.h);
                const mime = batchMimeFor(opts.fmtOpt, p);
                const dataUrl = canvas.toDataURL(mime, opts.qualityOpt);
                /* 【编码完再判一次停止】循环开头只能挡住"下一张"，而一张 4000×3000
                 * 的图解码 + 编码可能耗时数秒。用户点「停止」或切页发生在这一段时间里时，
                 * 原来仍会把这一张写盘 —— 但此时状态行已经写"已停止"，磁盘上却多出一个文件。 */
                if (cancelFlag || batchToken !== batchRunSeq)
                    return { stopped: true };
                const name = batchOutName(p, mime);
                const outPath = outDir.replace(/[\\/]$/, '') + '/' + name;
                // 输出路径必须唯一：既要防止盖掉**输入原图**（输出目录选成原目录、
                // 格式不变时输出名与原名相同），也要防止盖掉**目录里已有的同名文件**
                // （例如 a.png 转 jpg 时会盖掉原本就存在的 a.jpg，
                //  或上一轮的输出 a.jpg 被这一轮冲掉）。
                // fs:unique-path 在目标不存在时原样返回，所以无损。
                const finalPath = await invoke(Channels.CHANNELS.FS.UNIQUE_PATH, outPath);
                /* UNIQUE_PATH 期间点停止/切页：这一张不再落盘。 */
                if (cancelFlag || batchToken !== batchRunSeq)
                    return { stopped: true };
                await invoke(Channels.CHANNELS.FS.WRITE_FILE_B64, finalPath, dataUrl.split(',')[1]);
                /* 写盘期间点停止/切页：这一张已经写出去了，但不能再把结果记成完成。 */
                if (cancelFlag || batchToken !== batchRunSeq)
                    return { stopped: true };
                return { ok: true, name, finalPath };
            }
            async function appendBatchResult(p, r, batchToken) {
                preview.appendChild(div('form-row', h('span', { class: 'tag tag-green' }, '✓'), h('span', { style: { flex: '1', fontSize: '12px', wordBreak: 'break-all' } }, r.name)));
                /* 【尺寸是附加信息，读不到就算了】原来两次 STAT 夹在 ok++ 与追加之间，
                 * 任何一次抛错（原图恰好在这一瞬间被删/移动）都会落到下面的 catch 里
                 * fail++ —— 而 ok++ 已经执行过，于是同一张图 +1 成功又 +1 失败：
                 * 底部「成功 N / 失败 M」之和大于总数，「剩余 X 张」还会算成负数。
                 * 写盘成功就是成功，尺寸读不到就不显示。
                 * （与第五轮 target-size 的「音视频成功数被算两遍」是同一类缺陷。） */
                try {
                    const origSize = (await invoke(Channels.CHANNELS.FS.STAT, p)).size;
                    const newSize = (await invoke(Channels.CHANNELS.FS.STAT, r.finalPath)).size;
                    /* 这两次 STAT 期间也可能切页：补尺寸同样要看轮次，别写进复用页面。 */
                    if (!cancelFlag && batchToken === batchRunSeq && preview.lastElementChild) {
                        preview.lastElementChild.appendChild(h('span', { class: 'field-hint' }, `${fmtBytes(origSize)} → ${fmtBytes(newSize)}（${newSize <= origSize ? '-' : '+'}${Math.abs((1 - newSize / origSize) * 100).toFixed(0)}%）`));
                    }
                }
                catch (e) { /* 尺寸读不到不影响这一张的成功判定 */ }
            }
            function announceBatchDone(ok, fail, paths, outDir) {
                /* 【点了停止就不能说"完成"】停在第 3 张也报"处理完成"会让人以为整批都做了 */
                if (cancelFlag) {
                    const leftN = paths.length - ok - fail;
                    S.set(status, 'cancelled', T('已停止：成功 {v0}，失败 {v1}，剩余 {v2} 张未处理，已输出的文件在 {v3}', { v0: ok, v1: fail, v2: leftN, v3: outDir }));
                    toast(T('已停止（已处理 {v0} 张，剩余 {v1} 张未处理）', { v0: ok + fail, v1: leftN }), 'warn');
                }
                else {
                    S.set(status, 'done', T('完成：成功 {v0}，失败 {v1}，输出目录 {v2}', { v0: ok, v1: fail, v2: outDir }));
                    toast(T('处理完成（{v0} 成功 / {v1} 失败）', { v0: ok, v1: fail }), fail ? 'warn' : 'success');
                    if (window.ResultActions) {
                        if (ok > 0)
                            window.ResultActions.success(page, { outputDir: outDir, outputs: [], onAgain: () => picker.clear() });
                        else
                            window.ResultActions.failure(page, { error: T('处理完成（{v0} 成功 / {v1} 失败）', { v0: ok, v1: fail }), outputDir: outDir, onRetry: () => startBtn.click() });
                    }
                }
            }
            async function runBatchLoop(paths, opts, outDir, batchToken) {
                let ok = 0, fail = 0;
                for (let i = 0; i < paths.length; i++) {
                    if (cancelFlag || batchToken !== batchRunSeq)
                        break; // 用户点了停止，或已离开页面
                    prog.set((i + 1) / paths.length * 100);
                    S.set(status, 'running', T('处理中 {v0}/{v1}…', { v0: i + 1, v1: paths.length }));
                    const p = paths[i];
                    try {
                        const r = await processBatchImage(p, opts, outDir, batchToken);
                        if (r.stopped)
                            break;
                        ok++;
                        /* 写盘后立刻复查并追加结果行（R30-18 锁的正是"复查必须在追加之前"）。 */
                        if (cancelFlag || batchToken !== batchRunSeq)
                            break;
                        await appendBatchResult(p, r, batchToken);
                    }
                    catch (e) {
                        if (cancelFlag || batchToken !== batchRunSeq)
                            break;
                        fail++;
                        preview.appendChild(div('form-row', h('span', { class: 'tag tag-red' }, '✗'), h('span', { style: { fontSize: '12px' } }, p), h('span', { class: 'field-err' }, window.api.errText(e))));
                    }
                }
                return { ok, fail, stale: batchToken !== batchRunSeq };
            }
            async function run() {
                if (running)
                    return; // 防重入：双击「开始」会并发跑两遍
                if (!picker.count)
                    return toast(T('请先选择图片'), 'warn');
                /* 【宽/高写错不能悄悄变成 1 像素】
                 * 循环里原来是 `Math.max(1, Math.round(+el.value) || 0)`：用户把
                 * `1200` 打成 `12OO`（字母 O）或只留一个 `-`，+值 是 NaN → `|| 0`
                 * → Math.max 给 1，于是整批图被压成 1 像素宽、界面照样说「完成」。
                 * 留空才是「等比 / 原尺寸」，有内容就必须是正整数；在**建目录之前**
                 * 就挡下来，免得先留下一个空输出目录。 */
                const dimOf = (el, label) => {
                    if (!el.value.trim())
                        return null;
                    const n = Math.round(Number(el.value));
                    if (!Number.isFinite(n) || n <= 0) {
                        toast(label + T('必须是正整数（留空 = 等比 / 原尺寸）'), 'warn');
                        return undefined;
                    }
                    return Math.min(16384, n);
                };
                const wReq = dimOf(widthIn, T('宽'));
                if (wReq === undefined)
                    return;
                const hReq = dimOf(heightIn, T('高'));
                if (hReq === undefined)
                    return;
                cancelFlag = false;
                running = true;
                startBtn.disabled = true;
                const batchToken = ++batchRunSeq;
                prog.show();
                stopBtn.disabled = false;
                picker.setLocked(true);
                const paths = picker.paths.slice();
                /* 参数在开跑时快照：处理期间用户改缩放/旋转/格式/质量不能只影响后半批。
                   （参数控件不锁，允许先调好下一轮参数，但不能侵入正在跑的这一批。） */
                const opts = {
                    wReq, hReq,
                    scaleOpt: Math.min(500, Math.max(10, parseInt(scaleIn.value) || 100)),
                    rotOpt: parseInt(rotateSel.value) || 0,
                    fmtOpt: fmtSel.value,
                    qualityOpt: Math.min(100, Math.max(10, parseInt(qualityIn.value) || 85)) / 100
                };
                const outDir = await ensureBatchOutDir(batchToken);
                if (!outDir)
                    return;
                /* 建目录期间切页：不再清空预览/写状态，也不启动这一轮。 */
                if (batchToken !== batchRunSeq)
                    return;
                preview.innerHTML = '';
                S.set(status, 'running', T('处理中 0/{v0}…', { v0: paths.length }));
                try {
                    const result = await runBatchLoop(paths, opts, outDir, batchToken);
                    /* 旧轮收尾不能改写复用页面的状态：新一轮可能已经开始了。 */
                    if (result.stale)
                        return;
                    announceBatchDone(result.ok, result.fail, paths, outDir);
                }
                finally {
                    // 无论成功、失败还是抛异常，都必须解锁列表并复位按钮状态，
                    // 否则一次异常就让整个工具页永久不可用。
                    /* 但只复位「自己这一代」：页面离开后新一轮已经开始的，这一步
                     * 会把新一轮的 running/prog 一起清掉（旧轮还没真正结束）。 */
                    if (batchToken === batchRunSeq)
                        resetBatchUi();
                }
            }
            /* 【页面生命周期】交给 lib/page-lifecycle 统一调度。
             * 模块没加载时退回下面的原始注册，行为与迁移前完全一致。 */
            const lcimg_batch = window.PageLifecycle
                ? window.PageLifecycle.create('img-batch', {
                    onLeave() {
                        cancelFlag = true;
                        batchRunSeq++;
                        try {
                            stopBtn.disabled = true;
                            prog.hide();
                            startBtn.disabled = false;
                            /* 正在跑的那轮要在状态行说清“已停止”，不要留着上一张的进度文案。 */
                            if (running)
                                S.set(status, 'left', T('已离开页面，批量处理已停止'));
                            /* 同 img-watermark：running / picker 锁必须复位，否则复用回来是死页 */
                            running = false;
                            picker.setLocked(false);
                        }
                        catch (e) { }
                    },
                })
                : null;
            if (lcimg_batch) {
                window.App.onCleanup(() => lcimg_batch.leave());
            }
            else {
                /* 退回原实现 */
                window.App.onCleanup(() => {
                    cancelFlag = true;
                    batchRunSeq++;
                    try {
                        stopBtn.disabled = true;
                        prog.hide();
                        startBtn.disabled = false;
                        /* 正在跑的那轮要在状态行说清“已停止”，不要留着上一张的进度文案。 */
                        if (running)
                            S.set(status, 'left', T('已离开页面，批量处理已停止'));
                        /* 同 img-watermark：running / picker 锁必须复位，否则复用回来是死页 */
                        running = false;
                        picker.setLocked(false);
                    }
                    catch (e) { }
                });
            }
            ;
            if (window.App.onEnter) {
                window.App.onEnter(() => {
                    /* 复用回来：清掉离页临时文案，保留真正的完成/失败结果。 */
                    try {
                        if (S.get(status) === 'left')
                            S.clear(status);
                    }
                    catch (e) { }
                });
            }
            page.appendChild(div('card', div('card-title', T('选择图片')), picker.el));
            page.appendChild(div('card', div('card-title', T('处理参数')), div('form-row', h('span', { class: 'form-label' }, T('尺寸')), h('span', { class: 'field-hint' }, T('缩放%')), scaleIn, T(' 或 宽'), widthIn, T('×高'), heightIn, h('span', { class: 'field-hint' }, T('（等比：只填一个）'))), div('form-row', h('span', { class: 'form-label' }, T('旋转')), rotateSel, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('格式')), fmtSel, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('质量')), qualityIn, qualityHint), div('form-row', h('span', { class: 'form-label' }, T('输出')), outDirIn, pickOutBtn), div('form-row', startBtn, ' ', stopBtn, prog.el, status)));
            page.appendChild(div('card', div('card-title', T('处理结果')), preview));
            fmtSel.addEventListener('change', syncQuality);
            syncQuality();
        }
    });
})();
