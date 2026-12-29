/* 模块：PDF 页面管理（删除 / 重排 / 旋转 / 提取 / 合并）
 *
 * ============ 为什么单独做一个工具 ============
 * 已有的 pdf-tools 做的是「整体合并、整体拆分」，pdf-watermark 做水印与页码。
 * 但最常见的需求其实是**页级操作**：这份 PDF 第 3 页是空白、要不要删掉；
 * 扫描件顺序乱了、要拖动重排；横向扫描的几页读起来要歪头、要转 90°。
 * 这些用「拆分再合并」也能做到，但那是把一个动作拆成三个工具用。
 *
 * ============ pdf-lib 的能力边界（写之前先确认） ============
 *   · removePage(i)            —— 删单页，索引改变后要重新取
 *   · insertPage(i, page)      —— 插页
 *   · copyPages(src, indices)  —— 从另一份文档取页（合并/提取用）
 *   · page.setRotation(degrees(90)) —— 旋转，**只是改显示角度**，
 *     不重编码内容流。好处是快且无损；代价是某些老阅读器不认。
 *   · load(bytes, { ignoreEncryption: true }) —— 加密 PDF 会忽略而非报错，
 *     这点必须向用户说明：被忽略的加密文件另存后可能打不开。
 */
(function () {
    const ui = window.ui;
    const Channels = window.Channels;
    const { div, btn, toast, h, icon } = ui;
    const { invoke } = window.api;
    const S = window.Status; // 状态行语义状态（js/status.js）
    const MOD = 'office';
    /** Uint8Array → base64（分块，避免大文件爆栈）。与 pdf-plus 同一写法。 */
    function arrayB64(bytes) {
        let bin = '';
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
            bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
        }
        return btoa(bin);
    }
    /* 【不要在这里自己写 fmtBytes】同一个 PDF 的体积原来分两套显示：
     * 本页固定两位小数、上限只到 MB（3 GB 的文件会显示成 "3072.00 MB"），
     * 而文件列表用的是 ui.fmtBytes（100 以上不带小数、有 GB/TB）。
     * 用户在同一屏里看到两种写法，会怀疑哪个数是真的。统一走 ui。 */
    const fmtBytes = (n) => (window.ui && window.ui.fmtBytes ? window.ui.fmtBytes(n) : String(n) + ' B');
    /* 页码范围解析：支持 "1,3,5-8,12" 这种写法。
     * 【为什么不用 split(',') 就完事】用户写 "1-3" 是常态，
     * 只认逗号会让人以为工具坏了。负号与全角逗号也顺手容错。 */
    function parseRange(text, max) {
        const raw = String(text || '').replace(/，/g, ',').trim();
        if (!raw)
            return [];
        const out = new Set();
        for (const part of raw.split(',')) {
            const seg = part.trim();
            if (!seg)
                continue;
            const m = seg.match(/^(\d+)\s*[-~]\s*(\d+)$/);
            if (m) {
                let a = parseInt(m[1], 10), b = parseInt(m[2], 10);
                if (a > b)
                    [a, b] = [b, a];
                /* 【先把两端夹进合法区间再循环】原来是把 `1-1000000000` 整个跑一遍，
                 * 靠循环体里的 if 逐个过滤越界值 —— 用户手滑多打几个 0，渲染进程就要
                 * 空转十亿次（几十秒），点「删除这些页」看起来像没反应。夹取之后
                 * 最多只循环 max 次。 */
                a = Math.max(1, a);
                b = Math.min(max, b);
                for (let i = a; i <= b; i++)
                    out.add(i);
            }
            else if (/^\d+$/.test(seg)) {
                const n = parseInt(seg, 10);
                if (n >= 1 && n <= max)
                    out.add(n);
            }
        }
        return [...out].sort((a, b) => a - b);
    }
    window.PdfPages = { parseRange };
    const T = (zh, vars) => (typeof TT === 'function' ? TT('pdfpages', zh, vars) : zh);
    window.Registry.register({ i18n: true,
        id: 'pdf-pages',
        name: 'PDF 页面管理',
        nameEn: 'PDF Page Organizer',
        module: MOD,
        icon: 'layers',
        desc: '删除、重排、旋转、提取页面，或把多份 PDF 按页合并（本地处理）',
        descEn: 'Delete, reorder, rotate and extract PDF pages, or merge page ranges locally',
        keywords: ['pdf', '页面', '删除', '重排', '排序', '旋转', '提取', '合并',
            'page', 'organize', 'rotate', 'delete', 'reorder', 'extract', 'merge'],
        render(page) {
            let doc = null; // pdf-lib 文档对象
            let srcB64 = null; // 原始 base64（每次操作都从它重新 load）
            let pdfPath = null;
            let pageOrder = []; // 当前页面顺序（1 基页号数组）
            let rotations = {}; // { 页号: 累计角度 }
            /* 【per-run 序号】build / 保存框都是 await，切页后不该继续写盘与 toast */
            let pagesRunSeq = 0;
            /* 【选文件的加载也需要自己的序号】文件选择器可以连续换文件，
             * 前一份 PDF 的 READ_FILE_B64 / PDFDocument.load 比后一份慢时，
             * 旧结果会覆盖新文件：界面显示 B，doc/pageOrder 却是 A，
             * 后续「删除这些页 / 另存为」会作用在错的文件上。 */
            let loadSeq = 0;
            /* 【页面生命周期】交给 lib/page-lifecycle 统一调度。
             * 模块没加载时退回下面的原始注册，行为与迁移前完全一致。 */
            const lcpdf_pages = window.PageLifecycle
                ? window.PageLifecycle.create('pdf-pages', {
                    onLeave() {
                        pagesRunSeq++;
                        loadSeq++;
                        /* 构建/保存是长任务：切页后旧轮因序号过期直接 return，
                         * 状态行会永远停在“生成中…”。这里主动收掉临时文案。 */
                        try {
                            if (S.isRunning(status))
                                S.set(status, 'left', T('已离开页面，处理已停止'));
                        }
                        catch (e) { }
                    },
                })
                : null;
            if (lcpdf_pages) {
                window.App.onCleanup(() => lcpdf_pages.leave());
            }
            else {
                /* 退回原实现 */
                window.App.onCleanup(() => {
                    pagesRunSeq++;
                    loadSeq++;
                    /* 构建/保存是长任务：切页后旧轮因序号过期直接 return，
                     * 状态行会永远停在“生成中…”。这里主动收掉临时文案。 */
                    try {
                        if (S.isRunning(status))
                            S.set(status, 'left', T('已离开页面，处理已停止'));
                    }
                    catch (e) { }
                });
            }
            ;
            const fileHint = div('field-hint', T('未选择文件'));
            const pageList = div('pdfp-list');
            const status = div('field-hint', '');
            if (window.App.onEnter) {
                window.App.onEnter(() => {
                    try {
                        if (S.get(status) === 'left')
                            S.set(status, 'idle', T('上一次处理已停止，可重新开始'));
                    }
                    catch (e) { }
                });
            }
            const toolbar = div('form-row');
            const rangeInput = h('input', {
                class: 'input input-sm', placeholder: T('页码范围，如 1,3,5-8'), style: { width: '200px' },
            });
            const picker = ui.filePicker({
                text: T('选择 PDF 文件'),
                single: true,
                emptyText: T('还没有选择 PDF'),
                filters: [{ name: 'PDF', extensions: ['pdf'] }],
                onChange: async (items) => {
                    if (!items.length) {
                        reset();
                        return;
                    }
                    pdfPath = items[0].path;
                    fileHint.textContent = pdfPath;
                    /* 先清掉上一份文档的现场：加载期间 doc/srcB64 为 null，
                     * 操作按钮会被下面的 null 判据拦住，不会误作用于旧文件。 */
                    doc = null;
                    srcB64 = null;
                    pageOrder = [];
                    rotations = {};
                    pageList.innerHTML = '';
                    S.clear(status);
                    await loadDoc();
                },
            });
            /* 每次操作都重新 load：pdf-lib 的 removePage 会重排内部索引，
             * 在同一对象上连续操作很容易拿错页。重新 load 一次的成本
             * （几毫秒到几十毫秒）远低于"删错页"的代价。 */
            async function loadDoc() {
                const myLoad = ++loadSeq;
                try {
                    await window.Vendor?.ensure('pdf-lib');
                }
                catch (e) { /* 由下面的未加载分支统一提示 */ }
                const PDFLib = window.PDFLib;
                if (!PDFLib) {
                    /* 退化路径也要清状态：否则上一次成功加载的 doc/页序还留着，
                     * 界面却提示「pdf-lib 未加载」，点操作会作用在旧文档上。 */
                    if (myLoad !== loadSeq)
                        return;
                    doc = null;
                    srcB64 = null;
                    pageOrder = [];
                    rotations = {};
                    pageList.innerHTML = '';
                    toast(T('pdf-lib 未加载'), 'error');
                    return;
                }
                S.set(status, 'running', T('读取中…'));
                try {
                    const r = await invoke(Channels.CHANNELS.FS.READ_FILE_B64, pdfPath);
                    /* 旧一次选择的结果晚到：直接丢，不能覆盖新文件。 */
                    if (myLoad !== loadSeq)
                        return;
                    const b64 = r.b64;
                    const loaded = await PDFLib.PDFDocument.load(b64, { ignoreEncryption: true });
                    if (myLoad !== loadSeq)
                        return;
                    /* 【加密 PDF 必须在这里就拦下】ignoreEncryption 只是让 pdf-lib 不抛错，
                     * 它并不解密。加密文档能正常"读出页数"、也能重排，但 copyPages/save
                     * 产出的是空白页 —— 用户在最后点「另存为」时才拿到一份假成功的空 PDF。
                     * 与 office.js 的 rejectEncrypted 同一口径：宁可在选择文件时就说清楚。
                     * doc.isEncrypted 由 pdf-lib 在 load 时按 trailer 的 Encrypt 判定。 */
                    if (loaded.isEncrypted) {
                        doc = null;
                        srcB64 = null;
                        pageOrder = [];
                        rotations = {};
                        pageList.innerHTML = '';
                        S.clear(status);
                        toast(T('该 PDF 已加密，请先用原软件取消密码保护后再处理'), 'warn', 4000);
                        return;
                    }
                    /* 两个 await 都过了才一次性提交，避免中途失败留下半更新的现场。 */
                    srcB64 = b64;
                    doc = loaded;
                    pageOrder = Array.from({ length: doc.getPageCount() }, (_, i) => i + 1);
                    rotations = {};
                    renderList();
                    S.set(status, 'done', T('共 ') + doc.getPageCount() + T(' 页'));
                }
                catch (e) {
                    /* 【读失败必须把状态清干净，不能留半更新的现场】
                     * 第四轮审查：原来先把 srcB64 赋上再 load，load 抛错时只弹 toast。
                     * 于是 srcB64 非空、doc 仍是 null（首次加载失败）→ 点「删除这些页」
                     * 直接 TypeError，事件处理器里没有 toast，界面毫无反应；
                     * 若此前成功加载过另一份 PDF，则页序还是旧文档的，
                     * fileHint 却已显示新路径 —— 用户会按错的页数操作。 */
                    if (myLoad !== loadSeq)
                        return;
                    doc = null;
                    srcB64 = null;
                    pageOrder = [];
                    rotations = {};
                    pageList.innerHTML = '';
                    S.clear(status);
                    toast(T('读取失败：') + window.api.errText(e), 'error');
                }
            }
            function reset() {
                /* 取消选择也要让在飞的旧读取作废，否则它仍会把文档塞回来。 */
                loadSeq++;
                doc = null;
                srcB64 = null;
                pdfPath = null;
                pageOrder = [];
                rotations = {};
                fileHint.textContent = T('未选择文件');
                pageList.innerHTML = '';
                S.clear(status);
            }
            function renderList() {
                pageList.innerHTML = '';
                if (!pageOrder.length) {
                    pageList.appendChild(div('field-hint', T('还没有页面')));
                    return;
                }
                pageOrder.forEach((pg, idx) => {
                    const row = div('pdfp-row');
                    row.appendChild(div('pdfp-idx', String(idx + 1)));
                    row.appendChild(div('pdfp-origin', T('原第 ') + pg + T(' 页')
                        + (rotations[pg] ? T(' · 旋转 ') + rotations[pg] + '°' : '')));
                    const ops = div('pdfp-ops');
                    /* 上移/下移：只改 pageOrder，不立刻写盘 —— 用户可能连做几步再保存 */
                    const up = btn('↑', 'btn-sm btn-text', () => {
                        if (idx === 0)
                            return;
                        [pageOrder[idx - 1], pageOrder[idx]] = [pageOrder[idx], pageOrder[idx - 1]];
                        renderList();
                    });
                    const down = btn('↓', 'btn-sm btn-text', () => {
                        if (idx === pageOrder.length - 1)
                            return;
                        [pageOrder[idx + 1], pageOrder[idx]] = [pageOrder[idx], pageOrder[idx + 1]];
                        renderList();
                    });
                    /* 旋转：累加 90°，到 360 归零（避免显示 "旋转 450°"） */
                    const rot = btn('⟳ 90°', 'btn-sm btn-text', () => {
                        rotations[pg] = ((rotations[pg] || 0) + 90) % 360;
                        renderList();
                    });
                    const del = btn('×', 'btn-sm btn-text', () => {
                        pageOrder.splice(idx, 1);
                        renderList();
                    });
                    ops.appendChild(up);
                    ops.appendChild(down);
                    ops.appendChild(rot);
                    ops.appendChild(del);
                    row.appendChild(ops);
                    pageList.appendChild(row);
                });
            }
            /** 把 pageOrder + rotations 应用到源文件，返回新字节 */
            async function build() {
                try {
                    await window.Vendor?.ensure('pdf-lib');
                }
                catch (e) { /* 由下面的未加载分支统一提示 */ }
                const PDFLib = window.PDFLib;
                if (!PDFLib)
                    throw new Error(T('pdf-lib 未加载'));
                if (!srcB64)
                    throw new Error(T('请先选择 PDF'));
                if (!pageOrder.length)
                    throw new Error(T('至少要保留一页'));
                const src = await PDFLib.PDFDocument.load(srcB64, { ignoreEncryption: true });
                /* 二次拦截：srcB64 是外部可改的状态（只读页面的测试钩子、将来的批量入口），
                 * 不能只赌 loadDoc 那一道闸。加密文档在这里也必须拒绝，
                 * 否则这里会安静地产出一份空白 PDF。 */
                if (src.isEncrypted)
                    throw new Error(T('该 PDF 已加密，请先取消密码保护后再处理'));
                const out = await PDFLib.PDFDocument.create();
                /* copyPages 按给定顺序返回副本，所以重排就是"按新顺序 copy" */
                const copied = await out.copyPages(src, pageOrder.map((n) => n - 1));
                copied.forEach((p, i) => {
                    const deg = rotations[pageOrder[i]] || 0;
                    if (deg) {
                        /* 【旋转是累加在已有角度上】扫描件本身可能已带 /Rotate 90，
                         * 直接 setRotation(90) 会把它"归零"——用户看到的是没转。
                         * 所以取出当前角度再加。 */
                        const cur = p.getRotation().angle || 0;
                        p.setRotation(PDFLib.degrees((cur + deg) % 360));
                    }
                    out.addPage(p);
                });
                return out.save();
            }
            async function saveAs(defaultName) {
                const runToken = ++pagesRunSeq;
                try {
                    S.set(status, 'running', T('生成中…'));
                    const bytes = await build();
                    if (runToken !== pagesRunSeq)
                        return; // 页面已离开
                    const outPath = await invoke(Channels.CHANNELS.DIALOG.SAVE, {
                        title: T('保存处理后的 PDF'),
                        defaultPath: String(pdfPath).replace(/\.pdf$/i, '') + (defaultName || '-edited') + '.pdf',
                        filters: [{ name: 'PDF', extensions: ['pdf'] }],
                    });
                    if (!outPath) {
                        S.clear(status);
                        return;
                    }
                    if (runToken !== pagesRunSeq)
                        return; // 选保存框期间离开了页面：不再写盘
                    await invoke(Channels.CHANNELS.FS.WRITE_FILE_B64, outPath, arrayB64(bytes));
                    if (runToken !== pagesRunSeq)
                        return; // 写盘期间离开了页面：不再写旧界面/弹提示
                    const before = (srcB64 || '').length * 0.75;
                    S.set(status, 'done', T('已保存：') + outPath + '（' + fmtBytes(before) + ' → ' + fmtBytes(bytes.length) + '）');
                    toast(T('已保存：') + outPath, 'success', 4000);
                    if (window.ResultActions)
                        window.ResultActions.success(page, { outputs: [outPath] });
                }
                catch (e) {
                    if (runToken !== pagesRunSeq)
                        return; // 过期的失败不弹错
                    S.clear(status);
                    toast(window.api.errText(e), 'error');
                    if (window.ResultActions)
                        window.ResultActions.failure(page, { error: window.api.errText(e) });
                }
            }
            /* ---- 按钮组 ---- */
            /* 【「另存为」必须防重入】
             * saveAs 里第一句是 `const runToken = ++pagesRunSeq`，这是"离开页面就
             * 不再写盘"的判据。双击按钮会连开两个保存对话框：第二个把 pagesRunSeq
             * 又加一次，于是**第一个**选完路径后 `runToken !== pagesRunSeq` 直接
             * return —— 用户看到一个保存框消失了、什么都没存，也没有任何提示。
             * 用 guard 在入口挡住第二次点击，并在生成期间把按钮置灰。 */
            const saveGuarded = window.ui.guard(saveAs, {
                before: () => { saveBtn.disabled = true; },
                after: () => { saveBtn.disabled = false; },
            });
            const saveBtn = btn(T('另存为…'), 'btn-primary', () => saveGuarded('-edited'), 'save');
            const delRangeBtn = btn(T('删除这些页'), 'btn-sm btn-secondary', () => {
                /* 【两个状态都要判】读取失败后 srcB64 与 doc 必须同时为 null，
                 * 但这里是调用点和状态之间的契约，别只赌 loadDoc 的清理 ——
                 * 任一为 null 都直接拦下，避免 doc.getPageCount() 抛 TypeError。 */
                if (!srcB64 || !doc)
                    return toast(T('请先选择 PDF（读取成功后可用）'), 'warn');
                const list = parseRange(rangeInput.value, doc.getPageCount());
                if (!list.length)
                    return toast(T('请先填页码范围'), 'warn');
                const kill = new Set(list);
                /* 【回滚必须恢复操作前的快照，不是 1..N 原始顺序】
                 * 用户可能已经重排过、或删过几页；用原始顺序重建会把那些
                 * 未写盘的调整悄悄抹掉。快照才是"这次操作之前"的真实状态。 */
                const prevOrder = pageOrder.slice();
                pageOrder = pageOrder.filter((n) => !kill.has(n));
                if (!pageOrder.length) {
                    /* 全删光就没有 PDF 可存了 —— 回滚比留个空文档好 */
                    pageOrder = prevOrder;
                    renderList();
                    return toast(T('不能删掉所有页'), 'warn');
                }
                renderList();
                toast(T('已从列表移除 ') + list.length + T(' 页（尚未写盘）'), 'info');
            });
            const keepRangeBtn = btn(T('只保留这些页'), 'btn-sm btn-secondary', () => {
                if (!srcB64 || !doc)
                    return toast(T('请先选择 PDF（读取成功后可用）'), 'warn');
                const list = parseRange(rangeInput.value, doc.getPageCount());
                if (!list.length)
                    return toast(T('请先填页码范围'), 'warn');
                pageOrder = list.slice();
                renderList();
                toast(T('已保留 ') + list.length + T(' 页（尚未写盘）'), 'info');
            });
            const resetBtn = btn(T('恢复原顺序'), 'btn-sm btn-text', () => {
                if (!doc)
                    return;
                pageOrder = Array.from({ length: doc.getPageCount() }, (_, i) => i + 1);
                rotations = {};
                renderList();
            });
            toolbar.appendChild(rangeInput);
            toolbar.appendChild(delRangeBtn);
            toolbar.appendChild(keepRangeBtn);
            toolbar.appendChild(resetBtn);
            page.appendChild(div('card', div('card-title', T('选择 PDF')), picker.el, fileHint));
            page.appendChild(div('card', div('card-title', icon('layers'), T('页面')), toolbar, h('div', { class: 'field-hint' }, T('用 ↑↓ 调整顺序、⟳ 旋转 90°、× 移除。改完点「另存为」才写盘。')), pageList));
            page.appendChild(div('card', div('card-title', T('导出')), div('form-row', saveBtn), status));
            page.appendChild(div('card', div('card-title', T('注意')), div('field-hint', T('· 旋转只改显示角度，不重编码页面内容，速度快且无损；')
                + T('少数老旧阅读器可能忽略该标记。')), div('field-hint', T('· 受密码保护的 PDF 会被直接拒绝（载入、写盘前各校验一次），')
                + T('请先用阅读器的「取消密码保护」另存一份无密码副本再来处理。')), div('field-hint', T('· 所有处理都在本机完成，文件不上传。'))));
        },
    });
})();
