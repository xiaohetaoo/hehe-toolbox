/* 模块：多媒体处理 —— img-stitch（任务 9 从 media.js 拆出，逻辑逐字搬移，未改语义） */
(function () {
    const Channels = window.Channels; // IPC 通道名常量（见 lib/channels.js）
    const { register } = window.Registry;
    /* 【文案已迁到双语】用户可见文字走 T('中文原文')，英文表在 js/tools/i18n.js。
     * 中文模式下 TT 直接返回字面量、不查表 ——「中文零行为改动」是结构上保证的。 */
    const T = (zh, vars) => (typeof TT === 'function' ? TT('imgstitch', zh, vars) : zh);
    const { div, btn, toast, filePicker } = window.ui;
    const { invoke } = window.api;
    const MOD = 'media';
    const { isImgPath, IMG_FILTER, loadImg } = window.MediaShared;
    register({
        i18n: true,
        id: 'img-stitch', name: '长截图拼接', nameEn: 'Stitch Screenshots', module: MOD, icon: 'merge',
        desc: '多张截图纵向/横向拼接为一张长图', descEn: 'Combine several screenshots into one long image, vertically or horizontally',
        keywords: ['拼接', '长图', '截图'],
        render(page) {
            const thumbs = new Map(); // path -> 缩略图 dataURL，供列表行显示
            /* 用 let 而不是 const：onChange 里需要引用 picker 自身来调 sortBy，
             * 而 filePicker 构造期间就会触发一次 onChange，
             * const 声明在那一刻处于暂时性死区，直接引用会抛 ReferenceError。 */
            let picker = null;
            picker = filePicker({
                text: T('按顺序拖入多张截图（可多选）'),
                filters: [IMG_FILTER],
                filter: isImgPath,
                onReject: (n) => toast(T('已忽略 {n} 个非图片文件', { n }), 'warn'),
                onChange: (items) => {
                    /* 顺序即拼接顺序。新加入的按文件名自然序排好，之后用户可以手动上移/下移。
                     * 【必须用 sortBy】onChange 收到的是 items.slice() 拷贝，
                     * 直接 items.sort() 排的是这个拷贝，真实列表顺序纹丝不动 ——
                     * 注释写着「按文件名排好」，实际什么都没做（死代码）。 */
                    if (picker && items.length > 1) {
                        picker.sortBy((a, b) => a.path.localeCompare(b.path, 'zh', { numeric: true }));
                    }
                },
                rowStart: (item, i, row) => {
                    row.appendChild(h('img', {
                        class: 'fl-thumb',
                        src: thumbs.get(item.path) || '',
                        style: { width: '48px', height: '36px', objectFit: 'cover', borderRadius: '4px', background: 'var(--border-light)' }
                    }));
                    row.appendChild(h('span', { class: 'fl-name', style: { flex: '1' }, title: item.path }, item.name));
                    const up = h('button', {
                        /* 【这里原来写的是 `if (!picker.move(i, -1)) {}`】空 if 块：
                         * move 的返回值被判断了却什么都不做，读代码的人会以为「移动失败
                         * 时应该提示」而实现漏了。实际边界由 up.disabled 挡住（i === 0），
                         * move 在其它情况下也只会返回成功，所以直接调用即可。 */
                        class: 'btn btn-text btn-sm', title: T('上移'), onclick: (e) => { e.stopPropagation(); picker.move(i, -1); }
                    }, '↑');
                    up.disabled = i === 0;
                    row.appendChild(up);
                    const down = h('button', {
                        class: 'btn btn-text btn-sm', title: T('下移'), onclick: (e) => { e.stopPropagation(); picker.move(i, 1); }
                    }, '↓');
                    down.disabled = i === picker.count - 1;
                    row.appendChild(down);
                    // 缩略图是异步加载的：行已渲染完再回填，加载失败就不显示图（不打断列表）
                    if (!thumbs.has(item.path)) {
                        loadImg(item.path).then((img) => {
                            thumbs.set(item.path, img.src);
                            const box = row.querySelector('.fl-thumb');
                            if (box && box.isConnected)
                                box.src = img.src;
                        }).catch(() => { });
                    }
                }
            });
            const canvasBox = div('');
            let direction = 'v';
            let stitching = false; // 防重入：解码+绘制是重活，连点会并发两份
            let stitchSeq = 0;
            let vBtn = null;
            let hBtn = null;
            /* 离开页面作废在飞拼接：旧图解码完不能画进复用页面。
             * 同时把 stitching 解开——否则在解码/画图期间切页，回来会一直点不动。 */
            /* 离开页面作废在飞的解码与拼接（模块缺失时是空壳，但 onLeave 仍执行）。 */
            const lc = window.registerPageLifecycle
                ? window.registerPageLifecycle('img-stitch', {
                    onLeave() {
                        stitchSeq++;
                        stitching = false;
                        if (vBtn)
                            vBtn.disabled = false;
                        if (hBtn)
                            hBtn.disabled = false;
                        try {
                            picker.setLocked(false);
                        }
                        catch (e) { }
                        canvasBox.innerHTML = '';
                    },
                })
                : null;
            if (!lc && window.App && App.onCleanup)
                App.onCleanup(() => {
                    stitchSeq++;
                    stitching = false;
                    if (vBtn)
                        vBtn.disabled = false;
                    if (hBtn)
                        hBtn.disabled = false;
                    try {
                        picker.setLocked(false);
                    }
                    catch (e) { }
                    canvasBox.innerHTML = '';
                });
            function canvasSizeFor(loaded, isV) {
                let cw;
                let ch;
                if (isV) {
                    cw = loaded.reduce((m, i) => Math.max(m, i.img.naturalWidth), 0);
                    ch = loaded.reduce((s, i) => s + i.img.naturalHeight, 0);
                }
                else {
                    cw = loaded.reduce((s, i) => s + i.img.naturalWidth, 0);
                    ch = loaded.reduce((m, i) => Math.max(m, i.img.naturalHeight), 0);
                }
                return { cw, ch };
            }
            const MAX_SIDE = 32767;
            const MAX_AREA = 268435456;
            function alertCanvasTooLarge(cw, ch) {
                canvasBox.innerHTML = '';
                const areaMB = ((cw * ch) / 1e6).toFixed(1);
                window.ui.alertBox(`拼接后的画布 ${cw}×${ch}（${areaMB} 百万像素）超出浏览器上限。\n\n` +
                    `上限：单边 ${MAX_SIDE}px，总面积约 ${(MAX_AREA / 1e6).toFixed(0)} 百万像素。\n\n` +
                    T('可以这样做：\n') +
                    T('• 先分批拼接：每 5~10 张拼成一张，再把结果继续拼\n') +
                    T('• 或者先用「图片批量处理」把每张缩小一半再拼\n') +
                    T('• 竖向拼接时，检查是否有某张图特别高（它决定整体高度）'), T('无法拼接：画布超出上限'));
            }
            async function decodeSources(srcPaths, runToken, total) {
                let decoded = 0;
                let failed = false;
                try {
                    const loaded = await Promise.all(srcPaths.map(async (p) => {
                        const img = await loadImg(p);
                        decoded++;
                        if (runToken === stitchSeq && !failed) {
                            canvasBox.innerHTML = `<div class="field-hint">${T('正在解码图片 ')}${decoded}/${total}…</div>`;
                        }
                        return { path: p, img };
                    }));
                    return loaded;
                }
                catch (e) {
                    failed = true;
                    if (runToken !== stitchSeq)
                        return;
                    canvasBox.innerHTML = '';
                    toast(T('有图片无法解码：') + window.api.errText(e), 'error');
                    return;
                }
            }
            function drawResultCanvas(loaded, isV, cw, ch) {
                const canvas = document.createElement('canvas');
                canvas.width = cw;
                canvas.height = ch;
                const ctx = window.Canvas2d.get(canvas);
                ctx.fillStyle = '#fff';
                ctx.fillRect(0, 0, canvas.width, canvas.height);
                let x = 0, y = 0;
                for (const it of loaded) {
                    ctx.drawImage(it.img, x, y);
                    if (isV)
                        y += it.img.naturalHeight;
                    else
                        x += it.img.naturalWidth;
                }
                canvas.style.maxWidth = '100%';
                canvas.style.border = '1px solid var(--border)';
                canvas.style.borderRadius = '8px';
                return canvas;
            }
            function addSaveButton(canvas, loaded, isV, runToken, alive) {
                const b64 = canvas.toDataURL('image/png').split(',')[1];
                const outDefault = (window.PathText.dirname(loaded[0].path)) + (isV ? '/stitch-v.png' : '/stitch-h.png');
                const saveBtn = btn(T('保存 PNG'), 'btn-primary btn-sm', async () => {
                    try {
                        const p = await invoke(Channels.CHANNELS.DIALOG.SAVE, { defaultPath: outDefault });
                        if (!p || !alive())
                            return;
                        await invoke(Channels.CHANNELS.FS.WRITE_FILE_B64, p, b64);
                        if (alive()) {
                            toast(T('已保存：') + p, 'success');
                            if (window.ResultActions)
                                window.ResultActions.success(page, { outputs: [p] });
                        }
                    }
                    catch (e) {
                        if (alive()) {
                            toast(window.api.errText(e), 'error');
                            if (window.ResultActions)
                                window.ResultActions.failure(page, { error: window.api.errText(e) });
                        }
                    }
                }, 'save');
                canvasBox.appendChild(div('form-row', saveBtn, h('span', { class: 'field-hint' }, `${canvas.width}×${canvas.height}px`)));
            }
            function beginStitch() {
                stitching = true;
                if (vBtn)
                    vBtn.disabled = true;
                if (hBtn)
                    hBtn.disabled = true;
                try {
                    picker.setLocked(true);
                }
                catch (e) { }
                canvasBox.innerHTML = T('<div class="field-hint">正在解码图片…</div>');
            }
            function endStitch(runToken) {
                /* 旧轮 finally 不能解开复用页面里新一轮的 stitching，也不能解锁新轮的按钮。 */
                if (runToken === stitchSeq) {
                    stitching = false;
                    if (vBtn)
                        vBtn.disabled = false;
                    if (hBtn)
                        hBtn.disabled = false;
                    try {
                        picker.setLocked(false);
                    }
                    catch (e) { }
                }
            }
            async function stitch() {
                if (stitching) {
                    toast(T('正在拼接，请稍候'), 'warn', 1200);
                    return;
                }
                if (picker.count < 2)
                    return toast(T('至少需要两张图片'), 'warn');
                const runToken = ++stitchSeq;
                beginStitch();
                try {
                    const isV = direction === 'v';
                    const srcPaths = picker.paths.slice();
                    /* 顺序即拼接顺序，且顺序可以被用户改 —— 每次拼接都现取列表里的顺序，
                     * 不能沿用「加进来时按文件名排好」的旧快照。 */
                    const total = srcPaths.length;
                    canvasBox.innerHTML = `<div class="field-hint">${T('正在解码图片 ')}0/${total}…</div>`;
                    const loaded = await decodeSources(srcPaths, runToken, total);
                    if (!loaded)
                        return;
                    /* 解码期间切页：不再计算/绘制，省得把旧结果塞回复用页面。 */
                    if (runToken !== stitchSeq)
                        return;
                    const { cw, ch } = canvasSizeFor(loaded, isV);
                    if (cw > MAX_SIDE || ch > MAX_SIDE || cw * ch > MAX_AREA) {
                        alertCanvasTooLarge(cw, ch);
                        return;
                    }
                    canvasBox.innerHTML = `<div class="field-hint">${T('正在绘制 ')}${cw}×${ch}…</div>`;
                    const canvas = drawResultCanvas(loaded, isV, cw, ch);
                    canvasBox.innerHTML = '';
                    canvasBox.appendChild(canvas);
                    const alive = () => runToken === stitchSeq && canvasBox.isConnected;
                    addSaveButton(canvas, loaded, isV, runToken, alive);
                }
                catch (e) {
                    /* 画布分配成功但 toDataURL 仍可能因内存不足抛错；按钮事件没人接
                     * Promise，必须在这里给用户一句明确的失败，而不是静默复位。 */
                    if (runToken === stitchSeq) {
                        canvasBox.innerHTML = '';
                        toast(T('拼接失败：') + window.api.errText(e), 'error');
                    }
                }
                finally {
                    endStitch(runToken);
                }
            }
            /* 方向按钮的高亮必须跟着 direction 走：原来两个按钮的类在 render 时
             * 定死（纵向恒 primary），点了横向之后高亮还停在纵向上，
             * 用户看到的T('当前方向')与实际拼接方向不一致。 */
            vBtn = btn(T('纵向拼接 ↓'), 'btn-sm btn-primary', () => { direction = 'v'; paintDir(); stitch(); });
            hBtn = btn(T('横向拼接 →'), 'btn-sm btn-secondary', () => { direction = 'h'; paintDir(); stitch(); });
            vBtn.classList.add('btn-seg');
            hBtn.classList.add('btn-seg');
            function paintDir() {
                vBtn.className = 'btn btn-sm btn-seg ' + (direction === 'v' ? 'btn-primary' : 'btn-secondary');
                hBtn.className = 'btn btn-sm btn-seg ' + (direction === 'h' ? 'btn-primary' : 'btn-secondary');
            }
            page.appendChild(div('card', div('card-title', T('添加图片')), picker.el));
            page.appendChild(div('card', div('card-title', T('拼接')), div('form-row', vBtn, hBtn), canvasBox));
        }
    });
})();
