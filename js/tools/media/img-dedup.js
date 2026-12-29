/* 模块：多媒体处理 —— img-dedup（任务 9 从 media.js 拆出，逻辑逐字搬移，未改语义） */
(function () {
    const Channels = window.Channels; // IPC 通道名常量（见 lib/channels.js）
    const { register } = window.Registry;
    const { div, btn, toast, progressEl } = window.ui;
    const { invoke } = window.api;
    const S = window.Status; // 状态行语义状态（js/status.js）
    const MOD = 'media';
    const { loadImg } = window.MediaShared;
    const T = (zh, vars) => (typeof TT === 'function' ? TT('imgdedup', zh, vars) : zh);
    register({ i18n: true,
        id: 'img-dedup', name: '相似图片查找', nameEn: 'Similar Images', module: MOD, icon: 'image',
        desc: '感知哈希（dHash）找出内容相近的图片：改过尺寸/压缩过的也能找出', descEn: 'Find visually similar images with a perceptual hash (dHash)',
        keywords: ['相似', '图片', '重复', '去重', 'dhash'],
        render(page) {
            let running = false; // 防重入标志：处理中禁止重复点击
            /* 每一轮扫描的序号：离开页面/重新开始后，旧轮的 LIST、缩略图与最终文案
             * 都不能再写回复用页面。 */
            let runSeq = 0;
            /* 停止标志：停止按钮与离开页面共用。原来整文件夹逐张读图没有任何停止入口，
             * 切页后也照跑（几千张照片的目录要跑好几分钟）。 */
            let cancelFlag = false;
            const stopBtn = btn(T('停止'), 'btn-danger-plain', () => { cancelFlag = true; stopBtn.disabled = true; }, 'square');
            stopBtn.disabled = true;
            /* 开始按钮在扫描期间变灰：running 只挡第二次点击，按钮仍亮着会误导。 */
            const startBtn = btn(T('查找相似'), 'btn-primary', run, 'search');
            let dir = '';
            /** 直接拖入的图片列表（与扫描单个文件夹两条来源） */
            let droppedFiles = [];
            const dirLabel = h('span', { class: 'field-hint' }, T('未选择'));
            const pickBtn = btn(T('选择文件夹…'), 'btn-secondary', async () => {
                try {
                    const d = await invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: ['openDirectory'] });
                    if (d && d[0]) {
                        dir = d[0];
                        droppedFiles = [];
                        dirLabel.textContent = dir;
                    }
                }
                catch (e) {
                    if (dirLabel.isConnected)
                        toast(T('打开目录选择框失败：') + String(e?.message || e), 'error');
                }
            });
            const threshIn = h('input', { type: 'number', class: 'input input-sm', value: '6', min: '0', max: '20', style: { width: '60px' }, title: T('汉明距离阈值，越小越严格') });
            const prog = progressEl();
            prog.hide();
            const status = h('span', { class: 'field-hint' }, '');
            const listBox = div('');
            function dHashBits(img) {
                // dHash：9x8 灰度，水平相邻比较 → 64 bit
                const c = document.createElement('canvas');
                c.width = 9;
                c.height = 8;
                const ctx = window.Canvas2d.get(c);
                ctx.drawImage(img, 0, 0, 9, 8);
                const d = ctx.getImageData(0, 0, 9, 8).data;
                let bits = '';
                for (let y = 0; y < 8; y++)
                    for (let x = 0; x < 8; x++) {
                        const a = d[(y * 9 + x) * 4], b = d[(y * 9 + x + 1) * 4];
                        bits += a > b ? '1' : '0';
                    }
                return bits;
            }
            function makeDedupThumb(img) {
                /* 【结果里必须有缩略图】原来结果格子只放文件名（而注释说的是
                 * "每张缩略图点一下"）：用户看到一排纯文字，根本认不出哪张是哪张，
                 * 这个工具的核心价值（"看一眼就知道是不是同一张"）就没了。
                 * 图片此刻已经解码在内存里，顺手缩一张 160px 以内的小图；
                 * PNG 等带透明通道的先铺白底，否则转 JPEG 后透明处是黑的。 */
                try {
                    const iw = img.naturalWidth || 1, ih = img.naturalHeight || 1;
                    const s = Math.min(1, 160 / Math.max(iw, ih));
                    const tc = document.createElement('canvas');
                    tc.width = Math.max(1, Math.round(iw * s));
                    tc.height = Math.max(1, Math.round(ih * s));
                    const tctx = window.Canvas2d.get(tc);
                    tctx.fillStyle = '#ffffff';
                    tctx.fillRect(0, 0, tc.width, tc.height);
                    tctx.drawImage(img, 0, 0, tc.width, tc.height);
                    return tc.toDataURL('image/jpeg', 0.6);
                }
                catch (e2) {
                    return '';
                }
            }
            async function buildDedupHashes(imgs, myRun) {
                const hashes = [];
                for (let i = 0; i < imgs.length; i++) {
                    if (cancelFlag || myRun !== runSeq)
                        break; // 用户点了停止，或已离开页面
                    /* 【必须用 (i+1) 而不是 i】用 i 时最后一张显示 (n-1)/n，比如 30 张停在 96%，
                     * 然后进度条直接消失跳到"发现 N 组"—— 看起来像卡住后被打断。
                     * 同目录的 img-batch / img-watermark / img-compress 都是 (i+1)/n。 */
                    prog.set((i + 1) / imgs.length * 100);
                    S.set(status, 'running', T('计算指纹 {v0}/{v1}', { v0: i + 1, v1: imgs.length }));
                    const p = imgs[i].path;
                    try {
                        const img = await loadImg(p);
                        hashes.push({ path: p, name: imgs[i].name, bits: dHashBits(img), thumb: makeDedupThumb(img) });
                    }
                    catch (e) { /* 跳过损坏图片 */ }
                }
                return { hashes };
            }
            function groupSimilarImages(hashes, thresh) {
                const groups = [];
                const used = new Array(hashes.length).fill(false);
                for (let i = 0; i < hashes.length; i++) {
                    if (used[i])
                        continue;
                    const grp = [hashes[i]];
                    for (let j = i + 1; j < hashes.length; j++) {
                        if (used[j])
                            continue;
                        let dist = 0;
                        /* 【超过阈值就提前停】64 位逐位比，原来无论差多少都跑满 64 次；
                         * thresh 默认 6，两张不相干的图前 7 位内就会有 7 个差异。提前
                         * 剪枝后，大目录（上千张）的 O(n²) 比对从数十秒降到秒级。 */
                        for (let k = 0; k < 64 && dist <= thresh; k++)
                            if (hashes[i].bits[k] !== hashes[j].bits[k])
                                dist++;
                        if (dist <= thresh) {
                            grp.push(hashes[j]);
                            used[j] = true;
                        }
                    }
                    if (grp.length > 1)
                        groups.push(grp);
                    used[i] = true;
                }
                return groups;
            }
            function renderSimilarGroups(groups) {
                groups.forEach((g, gi) => {
                    const card = div('card');
                    card.appendChild(div('card-title', T('第 {v0} 组 · {v1} 张', { v0: gi + 1, v1: g.length })));
                    const grid = div('sim-grid');
                    for (const it of g) {
                        const cell = div('sim-cell', { style: { cursor: 'pointer' } });
                        cell.appendChild(h('img', { src: it.thumb, alt: it.name, loading: 'lazy', title: T('点击在资源管理器中定位') }));
                        cell.appendChild(div('sim-name', it.name));
                        /* 相似图片分组里，每张缩略图点一下能在资源管理器里定位。
                         * 键盘用户原本完全用不了这个功能（div 进不了 tab 序列）。 */
                        if (window.ui.makeButtonLike)
                            window.ui.makeButtonLike(cell, it.name);
                        cell.addEventListener('click', () => invoke(Channels.CHANNELS.FS.SHOW_ITEM, it.path)
                            /* 相似分组里的文件可能已被删/移动：失败要提示，别让点击像没生效 */
                            .catch((e) => toast(T('无法在资源管理器中定位：') + window.api.errText(e), 'error')));
                        grid.appendChild(cell);
                    }
                    card.appendChild(grid);
                    listBox.appendChild(card);
                });
            }
            function readDedupThreshold() {
                /* 【阈值 0 是合法值，不能被 || 吃掉】
                 * 旧写法 `+threshIn.value || 6`：输入 0（只找完全相同的图）会变成 6，
                 * 用户把阈值调到最严反而得到更松的结果。空/非法才回默认 6。 */
                const rawThresh = Number(threshIn.value);
                if (!Number.isFinite(rawThresh) || String(threshIn.value).trim() === '')
                    return 6;
                return Math.max(0, Math.min(20, Math.round(rawThresh)));
            }
            async function collectDedupImages(runDir, myRun) {
                if (droppedFiles.length)
                    return droppedFiles.slice();
                const items = await invoke(Channels.CHANNELS.FS.LIST, runDir);
                if (myRun !== runSeq)
                    return;
                return items.map((x) => x.name || x).filter((n) => /\.(png|jpe?g|bmp|webp)$/i.test(n))
                    .map((n) => ({ path: runDir.replace(/[\\/]+$/, '') + '/' + n, name: n }));
            }
            async function scanDedup(runDir, myRun) {
                const imgs = await collectDedupImages(runDir, myRun);
                if (!imgs)
                    return;
                if (imgs.length < 2) {
                    S.set(status, 'done', T('图片不足 2 张，请选择至少 2 张图片'));
                    toast(T('图片不足 2 张'), 'warn');
                    return;
                }
                const built = await buildDedupHashes(imgs, myRun);
                const hashes = built.hashes;
                if (myRun !== runSeq)
                    return;
                const scanned = hashes.length, total = imgs.length;
                const wasStopped = cancelFlag;
                S.set(status, 'running', T('比对中…'));
                const thresh = readDedupThreshold();
                const groups = groupSimilarImages(hashes, thresh);
                prog.hide();
                /* 【中途停止要说明结果不完整】只比对了前一部分图片，后面的没参与 */
                const stoppedNote = wasStopped ? T('（已停止：只处理了前 {v0} / {v1} 张，结果可能不完整）', { v0: scanned, v1: total }) : '';
                if (!groups.length) {
                    S.set(status, 'done', T('未发现相似图片（{v0} 张，阈值 {v1}）{v2}', { v0: scanned, v1: thresh, v2: stoppedNote }));
                    if (wasStopped)
                        toast(T('已停止'), 'warn');
                    return;
                }
                S.set(status, 'done', T('发现 {v0} 组相似（共 {v1} 张参与）{v2}', { v0: groups.length, v1: scanned, v2: stoppedNote }));
                if (wasStopped)
                    toast(T('已停止，结果基于已处理的部分'), 'warn');
                renderSimilarGroups(groups);
                toast(T('发现 {v0} 组相似图片', { v0: groups.length }), wasStopped ? 'warn' : 'success');
            }
            async function run() {
                if (running)
                    return; // 防重入：重复扫描会叠加两次哈希计算
                running = true;
                startBtn.disabled = true;
                if (!dir && !droppedFiles.length) {
                    running = false;
                    startBtn.disabled = false;
                    return toast(T('请先选择文件夹，或把图片拖入本页'), 'warn');
                }
                const myRun = ++runSeq;
                /* 锁定开始目录：扫描中用户还能改选择器，旧文件名不能拿到新目录里拼。 */
                const runDir = dir;
                cancelFlag = false;
                stopBtn.disabled = false;
                prog.show();
                listBox.innerHTML = '';
                S.set(status, 'running', T('读取图片…'));
                try {
                    await scanDedup(runDir, myRun);
                }
                catch (e) {
                    if (myRun === runSeq) {
                        S.set(status, 'error', '✗ ' + window.api.errText(e));
                        toast(window.api.errText(e), 'error');
                        prog.hide();
                    }
                }
                finally {
                    /* 只复位自己这一轮：旧轮不能在复用页面里清掉新一轮的 running/按钮。 */
                    if (myRun === runSeq) {
                        prog.hide();
                        running = false;
                        startBtn.disabled = false;
                        stopBtn.disabled = true;
                    }
                }
            }
            /* 【页面生命周期】交给 lib/page-lifecycle 统一调度。
             * 模块没加载时退回下面的原始注册，行为与迁移前完全一致。 */
            const lcimg_dedup = window.PageLifecycle
                ? window.PageLifecycle.create('img-dedup', {
                    onLeave() {
                        runSeq++;
                        cancelFlag = true;
                        try {
                            stopBtn.disabled = true;
                            prog.hide();
                            startBtn.disabled = false;
                            if (running)
                                S.set(status, 'left', T('已离开页面，扫描已停止'));
                            running = false;
                        }
                        catch (e) { }
                    },
                })
                : null;
            if (lcimg_dedup) {
                window.App.onCleanup(() => lcimg_dedup.leave());
            }
            else {
                /* 退回原实现 */
                window.App.onCleanup(() => {
                    runSeq++;
                    cancelFlag = true;
                    try {
                        stopBtn.disabled = true;
                        prog.hide();
                        startBtn.disabled = false;
                        if (running)
                            S.set(status, 'left', T('已离开页面，扫描已停止'));
                        running = false;
                    }
                    catch (e) { }
                });
            }
            ;
            if (window.App.onEnter) {
                window.App.onEnter(() => {
                    try {
                        if (S.get(status) === 'left')
                            S.set(status, 'idle', T('上一次扫描已停止，可重新开始'));
                    }
                    catch (e) { }
                });
            }
            page.appendChild(div('card', div('card-title', T('图片文件夹')), div('form-row', pickBtn, dirLabel, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('相似阈值')), threshIn, startBtn, ' ', stopBtn, prog.el, status)));
            page.appendChild(listBox);
            window.PasteDrop.attach(page, {
                toolId: 'img-dedup', directory: true, silent: true,
                accept: ['png', 'jpg', 'jpeg', 'bmp', 'webp'],
                onFiles(paths) {
                    const files = paths.filter((x) => /\.(png|jpe?g|bmp|webp)$/i.test(x.name));
                    if (files.length) {
                        droppedFiles = files;
                        dir = '';
                        dirLabel.textContent = T('已拖入 ') + files.length + T(' 张图片');
                        if (files.length >= 2)
                            run();
                        else
                            toast(T('至少拖入 2 张图片才能查找相似'), 'warn');
                    }
                    else {
                        droppedFiles = [];
                        dir = paths[0].path;
                        dirLabel.textContent = dir;
                        run();
                    }
                }
            });
        }
    });
})();
