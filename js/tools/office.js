/* 模块：办公文档 —— PDF 处理 / 图片转PDF / PDF转图片 / 翻译 / 占位 */
(function () {
    const Channels = window.Channels; // IPC 通道名常量（见 lib/channels.js）
    const { register } = window.Registry;
    const { escapeHtml, div, btn, toast, filePicker } = window.ui;
    const { invoke } = window.api;
    const S = window.Status; // 状态行语义状态（js/status.js）
    const MOD = 'office';
    const getPdfRange = () => Reflect.get(window, 'PdfRange');
    const getPdfjs = () => Reflect.get(window, 'pdfjsLib');
    const getPdfLib = () => Reflect.get(window, 'PDFLib');
    /* PDF 两个库从首屏移出后，所有真正使用点都要先确保加载。
     * 失败时抛出可读错误，由调用方的 try/catch 统一 toast。 */
    async function ensurePdfLib() {
        if (!window.Vendor || typeof window.Vendor.ensure !== 'function')
            throw new Error(T('第三方库加载器未加载'));
        try {
            await window.Vendor.ensure('pdf-lib');
        }
        catch (e) {
            throw new Error(T('pdf-lib 加载失败：') + window.api.errText(e));
        }
    }
    async function ensurePdfJs() {
        if (!window.Vendor || typeof window.Vendor.ensure !== 'function')
            throw new Error(T('第三方库加载器未加载'));
        try {
            await window.Vendor.ensure('pdfjs');
        }
        catch (e) {
            throw new Error(T('pdf.js 加载失败：') + window.api.errText(e));
        }
    }
    /* 把文件读成字节。r.b64 缺失或为空时必须当场说清原因 ——
     * `atob(undefined)` 只会抛 "InvalidCharacterError"，用户看到的是一句
     * 与「这个文件读不出来」毫无关系的英文，猜不到真正的问题在哪。
     * 顺带把 atob 之后的转换写成定长循环（Uint8Array.from 对十兆级的
     * base64 每字符一次函数调用，批量转换时明显更慢）。 */
    async function readBytes(p, maxBytes) {
        const r = maxBytes
            ? await invoke(Channels.CHANNELS.FS.READ_FILE_B64, p, maxBytes)
            : await invoke(Channels.CHANNELS.FS.READ_FILE_B64, p);
        if (!r || typeof r.b64 !== 'string' || !r.b64)
            throw new Error(T('读取文件失败（内容为空或不可读）：') + p);
        const bin = atob(r.b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++)
            bytes[i] = bin.charCodeAt(i);
        return bytes;
    }
    async function readPdfRange(p, begin, len) {
        const r = await invoke(Channels.CHANNELS.FS.READ_RANGE, p, begin, len);
        if (!r || typeof r.b64 !== 'string')
            throw new Error(T('读取 PDF 分片失败：') + p);
        const R = getPdfRange();
        if (!R)
            throw new Error(T('PDF 分片模块未加载'));
        return R.b64ToBytes(r.b64);
    }
    /* ---------- PDF 基础处理 ---------- */
    const T = (zh, vars) => (typeof TT === 'function' ? TT('office', zh, vars) : zh);
    function normalizePdfImgScale(rawScale) {
        const scale = Number.isFinite(rawScale) ? Math.min(4, Math.max(1, rawScale)) : 2;
        const scaleNote = Number.isFinite(rawScale) && (rawScale > 4 || rawScale < 1)
            ? T('（清晰度 {v0} 倍超出 1-4 的范围，已按 {v1} 倍渲染）', { v0: rawScale, v1: scale }) : '';
        return { scale, scaleNote };
    }
    async function ensurePdfJsForRender(startSeq, getSeq, reset) {
        try {
            await ensurePdfJs();
        }
        catch (e) {
            reset();
            if (startSeq === getSeq())
                toast(window.api.errText(e), 'error');
            return false;
        }
        if (startSeq !== getSeq()) {
            reset();
            return false;
        }
        if (!getPdfjs()) {
            reset();
            if (startSeq === getSeq())
                toast(T('pdf.js 未加载'), 'error');
            return false;
        }
        return true;
    }
    async function renderPdfImagePages(pdf, outDir, scale, runToken, getSeq, status) {
        for (let i = 1; i <= pdf.numPages; i++) {
            if (runToken !== getSeq()) {
                S.set(status, 'left', T('已停止（离开页面）'));
                return false;
            }
            const page = await pdf.getPage(i);
            const viewport = page.getViewport({ scale });
            const canvas = document.createElement('canvas');
            canvas.width = viewport.width;
            canvas.height = viewport.height;
            await page.render({ canvasContext: window.Canvas2d.get(canvas), viewport }).promise;
            const b64 = canvas.toDataURL('image/png').split(',')[1];
            if (runToken !== getSeq()) {
                S.set(status, 'left', T('已停止（离开页面）'));
                return false;
            }
            const pagePath = await invoke(Channels.CHANNELS.FS.UNIQUE_PATH, `${outDir}/page-${String(i).padStart(3, '0')}.png`);
            if (runToken !== getSeq()) {
                S.set(status, 'left', T('已停止（离开页面）'));
                return false;
            }
            await invoke(Channels.CHANNELS.FS.WRITE_FILE_B64, pagePath, b64);
            S.set(status, 'running', T('渲染中… {v0}/{v1}', { v0: i, v1: pdf.numPages }));
        }
        return true;
    }
    function isPreviewTextExt(ext) { return ext === 'txt' || ext === 'md' || ext === 'markdown'; }
    function hasPdfRangeTransport() {
        const PR = getPdfRange();
        const pdfjs = getPdfjs();
        return !!(PR && pdfjs && typeof pdfjs.PDFDataRangeTransport === 'function');
    }
    function isPreviewStale(seq, seqToken) { return seqToken != null && seqToken !== seq; }
    async function preparePdfPreviewSource(p, seqToken, getSeq) {
        try {
            await ensurePdfJs();
        }
        catch (e) {
            if (!isPreviewStale(getSeq(), seqToken))
                toast(window.api.errText(e), 'error');
            return null;
        }
        if (isPreviewStale(getSeq(), seqToken))
            return null;
        const pdfjs = getPdfjs();
        if (!pdfjs) {
            if (!isPreviewStale(getSeq(), seqToken))
                toast(T('pdf.js 未加载'), 'error');
            return null;
        }
        pdfjs.GlobalWorkerOptions.workerSrc = 'node_modules/pdfjs-dist/build/pdf.worker.min.js';
        const stat = await invoke(Channels.CHANNELS.FS.STAT, p);
        if (isPreviewStale(getSeq(), seqToken))
            return null;
        const size = stat && Number(stat.size) || 0;
        if (!size)
            throw new Error(T('PDF 文件为空或无法读取：') + p);
        const PR = getPdfRange();
        const useRange = hasPdfRangeTransport();
        let bytes = null;
        let transport = null;
        if (useRange) {
            const first = await readPdfRange(p, 0, Math.min(size, PR.CHUNK));
            if (isPreviewStale(getSeq(), seqToken))
                return null;
            transport = PR.createTransport(pdfjs, {
                size,
                initialData: first,
                readRange: (begin, len) => readPdfRange(p, begin, len),
            });
        }
        if (!transport)
            bytes = await readBytes(p);
        if (isPreviewStale(getSeq(), seqToken))
            return null;
        const docOpts = useRange
            ? { range: transport, rangeChunkSize: PR.CHUNK, disableStream: true, disableAutoFetch: true, isEvalSupported: false }
            : { data: bytes, isEvalSupported: false };
        return { docOpts };
    }
    async function renderPdfPageCanvas(pdf, pageNo, isStale, trackTask) {
        const pg = await pdf.getPage(pageNo);
        if (isStale())
            return null;
        let vp = pg.getViewport({ scale: 1.4 });
        const maxPixels = 16 * 1024 * 1024;
        if (vp.width * vp.height > maxPixels) {
            const scale = 1.4 * Math.sqrt(maxPixels / (vp.width * vp.height));
            vp = pg.getViewport({ scale });
        }
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.floor(vp.width));
        canvas.height = Math.max(1, Math.floor(vp.height));
        canvas.style.cssText = 'display:block;margin:0 auto;box-shadow:0 1px 6px rgba(0,0,0,.25);background:#fff;max-width:100%;height:auto';
        const task = pg.render({ canvasContext: window.Canvas2d.get(canvas), viewport: vp });
        trackTask(task, false);
        try {
            await task.promise;
        }
        finally {
            trackTask(task, true);
        }
        if (isStale()) {
            canvas.width = 0;
            canvas.height = 0;
            return null;
        }
        return canvas;
    }
    async function mountPdfPreview(pdf, view, status, getStale, getActive) {
        const total = pdf.numPages;
        const bar = h('div', { class: 'form-row', style: { justifyContent: 'center', alignItems: 'center', margin: '0 0 8px' } });
        const stage = h('div', { class: 'doc-preview-stage', style: { textAlign: 'center', minHeight: '40px' } });
        const prevBtn = btn(T('上一页'), 'btn-secondary btn-sm', () => showPage(cur - 1));
        const nextBtn = btn(T('下一页'), 'btn-secondary btn-sm', () => showPage(cur + 1));
        const pageIn = h('input', { type: 'number', class: 'input input-sm mono', min: '1', max: String(total), value: '1', style: { width: '72px', textAlign: 'center' } });
        pageIn.addEventListener('change', () => showPage(Number(pageIn.value)));
        bar.append(prevBtn, pageIn, h('span', { class: 'field-hint' }, T('/ {v0} 页', { v0: total })), nextBtn);
        view.append(bar, stage);
        let cur = 1;
        let pageRenderSeq = 0;
        let pageTask = null;
        async function showPage(n) {
            if (!getActive()) {
                S.set(status, 'idle', T('预览已关闭，请重新点「预览」'));
                return;
            }
            const pageNo = Math.max(1, Math.min(total, Math.floor(Number(n)) || 1));
            const my = ++pageRenderSeq;
            cur = pageNo;
            pageIn.value = String(pageNo);
            prevBtn.disabled = pageNo <= 1;
            nextBtn.disabled = pageNo >= total;
            S.set(status, 'running', T('渲染 {v0}/{v1} 页', { v0: pageNo, v1: total }));
            if (pageTask) {
                try {
                    pageTask.cancel();
                }
                catch (e) { /* 已结束 */ }
                pageTask = null;
            }
            /* 只保留当前页画布：旧页先清零再移除，内存不随页数累积。 */
            const oldCanvas = stage.querySelector('canvas');
            if (oldCanvas) {
                oldCanvas.width = 0;
                oldCanvas.height = 0;
                oldCanvas.remove();
            }
            try {
                const stale = () => my !== pageRenderSeq || !getActive() || getStale();
                const trackTask = (t, done) => {
                    if (!done)
                        pageTask = t;
                    else if (pageTask === t)
                        pageTask = null;
                };
                const canvas = await renderPdfPageCanvas(pdf, pageNo, stale, trackTask);
                if (!canvas)
                    return;
                stage.appendChild(canvas);
                S.set(status, 'done', T('✓ 共 {v0} 页 · 第 {v1} / {v2} 页', { v0: total, v1: pageNo, v2: total }));
            }
            catch (e) {
                if (e && e.name === 'RenderingCancelledException')
                    return;
                if (my !== pageRenderSeq || !getActive() || getStale())
                    return;
                S.set(status, 'error', '✗ ' + window.api.errText(e));
                toast(window.api.errText(e), 'error');
            }
        }
        await showPage(1);
        if (!getActive() || getStale())
            return false;
        return true;
    }
    async function convertOfficePreview(target, mySeq, getSeq, status, previewTmpDir) {
        const st = await invoke(Channels.CHANNELS.OFFICE.STATUS);
        if (mySeq !== getSeq())
            return null;
        if (!st.soffice) {
            S.set(status, 'idle', T('Office 文档预览需要 LibreOffice（PDF/TXT/MD 可直接预览）'));
            toast(T('未检测到 LibreOffice，无法预览 Office 文档'), 'warn');
            return null;
        }
        S.set(status, 'running', T('经 LibreOffice 转换中…（首次较慢）'));
        const r = await invoke(Channels.CHANNELS.OFFICE.CONVERT, { files: [target], target: 'pdf', outDir: previewTmpDir });
        if (mySeq !== getSeq())
            return null;
        const res = r.results && r.results[0];
        if (!res || !res.ok)
            throw new Error(T('转换失败：') + ((res && res.err) || T('未知')));
        S.set(status, 'running', T('转换完成，渲染中…'));
        return res.out || null;
    }
    register({ i18n: true,
        id: 'pdf-tools', name: 'PDF 合并拆分', nameEn: 'PDF Merge & Split', module: MOD, icon: 'file-text',
        desc: 'PDF 合并、拆分、提取页面、旋转页面（pdf-lib 本地处理）', descEn: 'Merge, split and reorder PDF pages',
        keywords: ['pdf', '合并', '拆分', '旋转'],
        render(page) {
            /* 合并顺序 = 列表顺序，所以列表要能上下调序；删除/清空也归 picker */
            const picker = filePicker({
                text: T('拖入一个或多个 PDF 文件'),
                filters: [{ name: 'PDF', extensions: ['pdf'] }],
                filter: (x) => /pdf$/i.test(x),
                onReject: (n) => toast(T('已忽略 {v0} 个非 PDF 文件', { v0: n }), 'warn'),
                rowEnd: (item, i, row) => {
                    // 顺序有意义：合并按列表顺序进行，图片按此顺序成页
                    const up = h('button', { class: 'btn btn-text btn-sm', title: TT('common.moveUp', '上移'), onclick: (e) => { e.stopPropagation(); picker.move(i, -1); } }, '↑');
                    up.disabled = i === 0;
                    row.appendChild(up);
                    const down = h('button', { class: 'btn btn-text btn-sm', title: TT('common.moveDown', '下移'), onclick: (e) => { e.stopPropagation(); picker.move(i, 1); } }, '↓');
                    down.disabled = i === picker.count - 1;
                    row.appendChild(down);
                }
            });
            const status = h('span', { class: 'field-hint' }, '');
            const alive = () => page.isConnected !== false;
            /* 【四个操作共用一个防重入闸】合并/提取/拆分/旋转都是 pdf-lib 的长任务
             * （大文件合并要几十秒），连点会并发跑两份 pdf-lib、互相抢 UI 线程，
             * 还可能对同一个输出路径弹两次保存框。项目约定统一走 ui.guard()：
             * 并发第二次直接挡掉、任何 return/throw 都会复位。 */
            const pdfGuardState = { busy: false };
            const guard = (fn) => window.ui.guard(fn, { state: pdfGuardState });
            /* 【加密 PDF 必须明确拒绝，不能静默"处理成功"】
             * 四处操作都用 `PDFDocument.load(b64, { ignoreEncryption: true })` ——
             * 这个选项只是让 pdf-lib **不抛错**，它并不会解密文档：Encrypt 字典还在，
             * 内容流按未加密解析，于是 copyPages/save 出来的是一份页面空白或乱码的 PDF，
             * 而界面照常弹「合并完成」。用户拿去打印或上交才发现是空的。
             * doc.isEncrypted 由 pdf-lib 在 load 时按 trailer 里的 Encrypt 判定
             * （node_modules/pdf-lib/cjs/api/PDFDocument.js:48），可靠。
             * 这里在拿到 doc 之后立刻拦下，给出可操作的说法。 */
            function rejectEncrypted(doc) {
                if (doc && doc.isEncrypted) {
                    throw new Error(T('该 PDF 已加密，请先用原软件取消密码保护后再处理'));
                }
            }
            const mergeBtn = btn(T('合并为一个 PDF'), 'btn-primary', guard(async () => {
                if (picker.count < 2)
                    return toast(T('合并至少需要 2 个 PDF'), 'warn');
                const files = picker.paths.slice();
                try {
                    picker.setLocked(true);
                    await ensurePdfLib();
                    const { PDFDocument } = getPdfLib();
                    const out = await PDFDocument.create();
                    for (const f of files) {
                        const src = await PDFDocument.load(await readBytes(f), { ignoreEncryption: true });
                        /* 加密的那一份要中止整次合并，并点名是哪个文件 ——
                         * 否则用户只看到「合并失败」，不知道要先去解哪一份。 */
                        try {
                            rejectEncrypted(src);
                        }
                        catch (err) {
                            const e2 = err;
                            e2.message = (f.split(/[\\/]/).pop() || f) + '：' + e2.message;
                            throw e2;
                        }
                        const pages = await out.copyPages(src, src.getPageIndices());
                        pages.forEach((pg) => out.addPage(pg));
                    }
                    const bytes = await out.save();
                    if (!alive())
                        return;
                    const outPath = await invoke(Channels.CHANNELS.DIALOG.SAVE, { defaultPath: 'merged.pdf' });
                    if (!outPath || !alive())
                        return;
                    await invoke(Channels.CHANNELS.FS.WRITE_FILE_B64, outPath, arrayB64(bytes));
                    /* 【状态行不能是摆设】这个 span 从第一版就创建并塞进「操作」卡片，
                     * 但四个操作都只弹 toast、从没往里写过 —— 卡片底部永远留着一行空白，
                     * 而 toast 几秒就消失，用户想再看一眼「存到哪了」已经没有依据。 */
                    if (alive()) {
                        status.innerHTML = T('<span class="status-ok">✓ 已合并 {v0} 份</span> → {v1}', { v0: picker.count, v1: escapeHtml(outPath) });
                        toast(T('合并完成：') + outPath, 'success');
                        window.ResultActions?.success(page, { outputs: [outPath] });
                    }
                }
                catch (e) {
                    if (alive()) {
                        toast(T('合并失败：') + window.api.errText(e), 'error');
                        window.ResultActions?.failure(page, { error: window.api.errText(e) });
                    }
                }
                finally {
                    try {
                        picker.setLocked(false);
                    }
                    catch (e) { }
                }
            }), 'link');
            const pageIn = h('input', { class: 'input input-sm mono', placeholder: T('页码范围，如 1-3,5'), style: { width: '160px' } });
            const extractBtn = btn(T('提取页面'), 'btn-secondary', guard(async () => {
                if (!picker.count)
                    return toast(T('请先选择 PDF'), 'warn');
                const file = picker.paths[0];
                const rangeVal = pageIn.value;
                try {
                    picker.setLocked(true);
                    await ensurePdfLib();
                    const { PDFDocument } = getPdfLib();
                    const src = await PDFDocument.load(await readBytes(file), { ignoreEncryption: true });
                    rejectEncrypted(src);
                    const total = src.getPageCount();
                    const parsed = parseRanges(rangeVal, total);
                    if (parsed.bad.length)
                        return toast(T('页码无法识别：') + parsed.bad.join('、') + T('（文档共 {v0} 页）', { v0: total }), 'warn');
                    if (!parsed.pages.length)
                        return toast(T('请输入页码范围，如 1-3,5'), 'warn');
                    const out = await PDFDocument.create();
                    const pages = await out.copyPages(src, parsed.pages);
                    pages.forEach((pg) => out.addPage(pg));
                    const bytes = await out.save();
                    if (!alive())
                        return;
                    const outPath = await invoke(Channels.CHANNELS.DIALOG.SAVE, { defaultPath: 'extracted.pdf' });
                    if (!outPath || !alive())
                        return;
                    await invoke(Channels.CHANNELS.FS.WRITE_FILE_B64, outPath, arrayB64(bytes));
                    if (alive()) {
                        status.innerHTML = T('<span class="status-ok">✓ 已提取 {v0} 页</span> → {v1}', { v0: parsed.pages.length, v1: escapeHtml(outPath) });
                        toast(T('已提取 {v0} 页', { v0: parsed.pages.length }), 'success');
                        window.ResultActions?.success(page, { outputs: [outPath] });
                    }
                }
                catch (e) {
                    if (alive()) {
                        toast(T('提取失败：') + window.api.errText(e), 'error');
                        window.ResultActions?.failure(page, { error: window.api.errText(e) });
                    }
                }
                finally {
                    try {
                        picker.setLocked(false);
                    }
                    catch (e) { }
                }
            }), 'file-text');
            const splitEvery = h('input', { type: 'number', class: 'input input-sm', value: '1', min: '1', style: { width: '70px' } });
            const splitBtn = btn(T('拆分 PDF'), 'btn-secondary', guard(async () => {
                if (!picker.count)
                    return toast(T('请先选择 PDF'), 'warn');
                const file = picker.paths[0];
                const per = Math.max(1, parseInt(splitEvery.value) || 1);
                let dir = '';
                try {
                    picker.setLocked(true);
                    await ensurePdfLib();
                    const { PDFDocument } = getPdfLib();
                    const src = await PDFDocument.load(await readBytes(file), { ignoreEncryption: true });
                    rejectEncrypted(src);
                    const n = src.getPageCount();
                    // 输出目录带时间戳：固定目录名会让第二次拆分（哪怕换了一个 PDF）
                    // 把上一次的 part-001.pdf 静默覆盖，甚至把两个不同文档的分页混进同一目录。
                    const stamp = window.TimeStamp.localStampCompact();
                    dir = file.replace(/\.pdf$/i, '') + '-split-' + stamp;
                    await invoke(Channels.CHANNELS.FS.MKDIR, dir);
                    for (let i = 0; i < n; i += per) {
                        const out = await PDFDocument.create();
                        const idx = Array.from({ length: Math.min(per, n - i) }, (_, k) => i + k);
                        const pages = await out.copyPages(src, idx);
                        pages.forEach((pg) => out.addPage(pg));
                        const bytes = await out.save();
                        const partPath = await invoke(Channels.CHANNELS.FS.UNIQUE_PATH, `${dir}/part-${String(i + 1).padStart(3, '0')}.pdf`);
                        await invoke(Channels.CHANNELS.FS.WRITE_FILE_B64, partPath, arrayB64(bytes));
                    }
                    if (alive()) {
                        status.innerHTML = T('<span class="status-ok">✓ 已拆分为 {v0} 个文件</span> → {v1}', { v0: Math.ceil(n / per), v1: escapeHtml(dir) });
                        toast(T('已拆分为 {v0} 个文件：{v1}', { v0: Math.ceil(n / per), v1: dir }), 'success');
                        window.ResultActions?.success(page, { outputs: [dir], outputIsDir: true });
                    }
                }
                catch (e) {
                    if (alive()) {
                        toast(T('拆分失败：') + window.api.errText(e), 'error');
                        window.ResultActions?.failure(page, { error: window.api.errText(e), outputDir: typeof dir === 'string' ? dir : '' });
                    }
                }
                finally {
                    try {
                        picker.setLocked(false);
                    }
                    catch (e) { }
                }
            }), 'scissors');
            const rotSel = h('select', { class: 'select input-sm' }, h('option', { value: '90' }, '90°'), h('option', { value: '180' }, '180°'), h('option', { value: '270' }, '270°'));
            const rotBtn = btn(T('旋转全部页面'), 'btn-secondary', guard(async () => {
                if (!picker.count)
                    return toast(T('请先选择 PDF'), 'warn');
                const file = picker.paths[0];
                const angle = parseInt(rotSel.value);
                try {
                    picker.setLocked(true);
                    await ensurePdfLib();
                    const { PDFDocument, degrees } = getPdfLib();
                    const doc = await PDFDocument.load(await readBytes(file), { ignoreEncryption: true });
                    rejectEncrypted(doc);
                    doc.getPages().forEach((pg) => pg.setRotation(degrees((pg.getRotation().angle + angle) % 360)));
                    const bytes = await doc.save();
                    if (!alive())
                        return;
                    const outPath = await invoke(Channels.CHANNELS.DIALOG.SAVE, { defaultPath: file.replace(/\.pdf$/i, '') + '-rotated.pdf' });
                    if (!outPath || !alive())
                        return;
                    await invoke(Channels.CHANNELS.FS.WRITE_FILE_B64, outPath, arrayB64(bytes));
                    if (alive()) {
                        status.innerHTML = T('<span class="status-ok">✓ 已旋转 {v0}°</span> → {v1}', { v0: angle, v1: escapeHtml(outPath) });
                        toast(T('旋转完成'), 'success');
                        window.ResultActions?.success(page, { outputs: [outPath] });
                    }
                }
                catch (e) {
                    if (alive()) {
                        toast(T('旋转失败：') + window.api.errText(e), 'error');
                        window.ResultActions?.failure(page, { error: window.api.errText(e) });
                    }
                }
                finally {
                    try {
                        picker.setLocked(false);
                    }
                    catch (e) { }
                }
            }), 'refresh');
            function parseRanges(v, maxPage) {
                const set = [];
                const bad = [];
                for (const part of (v || '').split(/[,，]/)) {
                    const t = part.trim();
                    if (!t)
                        continue;
                    const m = t.match(/^(\d+)\s*-\s*(\d+)$/);
                    if (m) {
                        let a = +m[1], b = +m[2];
                        if (a > b) {
                            bad.push(t + T('（范围起点大于终点）'));
                            continue;
                        } // 反向区间过去会静默产出空集
                        if (maxPage) {
                            a = Math.max(1, a);
                            b = Math.min(maxPage, b);
                        }
                        if (a > b) {
                            bad.push(t + T('（超出页数范围）'));
                            continue;
                        }
                        for (let i = a; i <= b; i++)
                            set.push(i - 1);
                    }
                    else if (/^\d+$/.test(t)) {
                        let n = +t;
                        if (n < 1 || (maxPage && n > maxPage)) {
                            bad.push(t + T('（超出页数范围 1-') + maxPage + '）');
                            continue;
                        }
                        set.push(n - 1);
                    }
                    else
                        bad.push(t);
                }
                // 去重并保持用户输入顺序，避免同一页被重复提取
                const seen = new Set();
                const uniq = set.filter(i => (seen.has(i) ? false : (seen.add(i), true)));
                return { pages: uniq, bad };
            }
            function arrayB64(bytes) {
                let bin = '';
                const chunk = 0x8000;
                for (let i = 0; i < bytes.length; i += chunk)
                    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
                return btoa(bin);
            }
            page.appendChild(div('card', div('card-title', T('选择 PDF')), picker.el));
            page.appendChild(div('card', div('card-title', T('操作')), div('form-row', mergeBtn), div('form-row', h('span', { class: 'form-label' }, T('提取')), pageIn, extractBtn), div('form-row', h('span', { class: 'form-label' }, T('拆分')), h('span', { class: 'field-hint' }, T('每')), splitEvery, h('span', { class: 'field-hint' }, T('页一个文件')), splitBtn), div('form-row', h('span', { class: 'form-label' }, T('旋转')), rotSel, rotBtn), status));
        }
    });
    /* ---------- 图片转 PDF ---------- */
    register({ i18n: true,
        id: 'img2pdf', name: '图片转 PDF', nameEn: 'Images to PDF', module: MOD, icon: 'image',
        desc: '多张图片合并为一个 PDF 文档', descEn: 'Turn a set of images into a single PDF',
        keywords: ['图片', 'pdf', '转换'],
        render(page) {
            const alive = () => page.isConnected !== false;
            /* 图片顺序 = PDF 页序，列表支持上下调序 */
            const picker = filePicker({
                text: T('按顺序拖入图片（JPG/PNG）'),
                filters: [{ name: T('图片'), extensions: ['jpg', 'jpeg', 'png'] }],
                filter: (x) => /(jpg|jpeg|png)$/i.test(x),
                onReject: (n) => toast(T('已忽略 {v0} 个非 JPG/PNG 文件', { v0: n }), 'warn'),
                rowEnd: (item, i, row) => {
                    // 顺序有意义：合并按列表顺序进行，图片按此顺序成页
                    const up = h('button', { class: 'btn btn-text btn-sm', title: TT('common.moveUp', '上移'), onclick: (e) => { e.stopPropagation(); picker.move(i, -1); } }, '↑');
                    up.disabled = i === 0;
                    row.appendChild(up);
                    const down = h('button', { class: 'btn btn-text btn-sm', title: TT('common.moveDown', '下移'), onclick: (e) => { e.stopPropagation(); picker.move(i, 1); } }, '↓');
                    down.disabled = i === picker.count - 1;
                    row.appendChild(down);
                }
            });
            /* 【防重入】图片逐张读取 + pdf-lib 组装是大任务，连点会并发两份组装、
             * 还可能对同一输出路径弹两次保存框。与其他 PDF 操作共用 ui.guard() 约定。 */
            const btn2 = btn(T('转换为 PDF'), 'btn-primary', window.ui.guard(async () => {
                if (!picker.count)
                    return toast(T('请先选择图片'), 'warn');
                const files = picker.paths.slice();
                try {
                    picker.setLocked(true);
                    await ensurePdfLib();
                    const { PDFDocument } = getPdfLib();
                    const doc = await PDFDocument.create();
                    for (const f of files) {
                        const ext = (f.split('.').pop() || '').toLowerCase();
                        const bytes = await readBytes(f);
                        const img = ext === 'png' ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
                        const pdfPage = doc.addPage([img.width, img.height]);
                        pdfPage.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
                    }
                    const out = await doc.save();
                    if (!alive())
                        return;
                    const outPath = await invoke(Channels.CHANNELS.DIALOG.SAVE, { defaultPath: 'images.pdf' });
                    if (!outPath || !alive())
                        return;
                    let bin = '';
                    const chunk = 0x8000;
                    for (let i = 0; i < out.length; i += chunk)
                        bin += String.fromCharCode(...out.subarray(i, i + chunk));
                    await invoke(Channels.CHANNELS.FS.WRITE_FILE_B64, outPath, btoa(bin));
                    if (alive()) {
                        toast(T('已生成：') + outPath, 'success');
                        window.ResultActions?.success(page, { outputs: [outPath] });
                    }
                }
                catch (e) {
                    if (alive()) {
                        toast(T('转换失败：') + window.api.errText(e), 'error');
                        window.ResultActions?.failure(page, { error: window.api.errText(e) });
                    }
                }
                finally {
                    try {
                        picker.setLocked(false);
                    }
                    catch (e) { }
                }
            }), 'file-text');
            page.appendChild(div('card', div('card-title', T('选择图片')), picker.el, div('form-row', btn2)));
        }
    });
    /* ---------- PDF 转图片 ---------- */
    register({ i18n: true,
        id: 'pdf2img', name: 'PDF 转图片', nameEn: 'PDF to Images', module: MOD, icon: 'image',
        desc: '将 PDF 页面渲染为 PNG 图片（pdf.js 本地渲染）', descEn: 'Render PDF pages into images',
        keywords: ['pdf', '图片', '转换', '渲染'],
        render(page) {
            let pdfPath = null;
            let rendering = false; // 防重入标志：渲染中禁止再次点击
            /* 【per-run 序号 + 同步注册 cleanup】逐页渲染 + 写盘可能持续几分钟，
             * 切页后不应继续写文件，也不应 toast 到新页面。
             * cleanup 必须在同步阶段注册（不能在 async run 内注册——那会落到新页面的队列）。 */
            let pdfImgRunSeq = 0;
            /* 【页面生命周期】走统一接入；模块缺失时是空壳，但 onLeave 仍执行。 */
            const lcPdf = window.registerPageLifecycle
                ? window.registerPageLifecycle('office-pdfimg', {
                    onLeave() {
                        pdfImgRunSeq++;
                        /* 渲染是长任务：离页时把状态改成"已停止"，但 rendering 闸先保留，
                         * 旧循环到下一页会自己退出；等它退出后再允许下一批，避免两批同时渲染。 */
                        try {
                            if (rendering)
                                S.set(status, 'left', T('已离开页面，渲染已停止'));
                        }
                        catch (e) { }
                    },
                })
                : null;
            if (!lcPdf)
                window.App.onCleanup(() => {
                    pdfImgRunSeq++;
                    try {
                        if (rendering)
                            S.set(status, 'left', T('已离开页面，渲染已停止'));
                    }
                    catch (e) { }
                });
            if (window.App.onEnter) {
                window.App.onEnter(() => {
                    try {
                        if (rendering) {
                            S.set(status, 'running', T('上一次渲染仍在进行，完成后可再次开始'));
                            return;
                        }
                        if (S.get(status) === 'left')
                            S.set(status, 'idle', T('上一次渲染已停止，可重新开始'));
                    }
                    catch (e) { }
                });
            }
            const info = div('field-hint', T('未选择'));
            const scaleIn = h('input', { type: 'number', class: 'input input-sm', value: '2', min: '1', max: '4', step: '0.5', style: { width: '80px' } });
            const list = div('');
            const status = h('span', { class: 'field-hint' }, '');
            const renderBtn = btn(T('开始转换'), 'btn-primary', render, 'image');
            const picker = filePicker({
                text: T('选择 PDF 文件'),
                single: true,
                emptyText: T('还没有选择 PDF'),
                filters: [{ name: 'PDF', extensions: ['pdf'] }],
                onChange: (items) => {
                    pdfPath = items.length ? items[0].path : null;
                    info.textContent = pdfPath || T('未选择');
                    list.innerHTML = '';
                }
            });
            async function render() {
                /* 防重入：渲染是长任务，连点会并发两个循环写同一目录、
                 * 进度文案互相覆盖。与 pdf-office-convert 的 running 同一形态。 */
                if (rendering) {
                    S.set(status, 'idle', T('上一次渲染仍在进行，请稍候（单页渲染完成时才能停）'));
                    return;
                }
                const pdfFile = pdfPath;
                if (!pdfFile)
                    return toast(T('请先选择 PDF'), 'warn');
                /* 引擎首次加载也要占住防重入锁并记住起始轮次：加载期间离页会由 cleanup 递增序号，
                 * 返回后若仍拿新序号开跑会在已离开的页面继续渲染并写盘，期间连点也会并发两轮。 */
                const startSeq = pdfImgRunSeq;
                rendering = true;
                renderBtn.disabled = true;
                const ready = await ensurePdfJsForRender(startSeq, () => pdfImgRunSeq, () => { rendering = false; renderBtn.disabled = false; });
                if (!ready)
                    return;
                const runToken = ++pdfImgRunSeq;
                const pdfjs = getPdfjs();
                if (!pdfjs)
                    return null;
                pdfjs.GlobalWorkerOptions.workerSrc = 'node_modules/pdfjs-dist/build/pdf.worker.min.js';
                S.set(status, 'running', T('渲染中…'));
                /* pdf.js 每个 document 都占一个 worker + 页面缓存；不 destroy 时
                 * 连续转几个大 PDF 会一路堆到内存告警，离开页面也不释放。 */
                let pdf = null;
                try {
                    const bytes = await readBytes(pdfFile);
                    /* isEvalSupported:false 是防恶意 PDF 利用 eval / Function 构造器的必需项，
                     * 不能只依赖渲染层 CSP。 */
                    pdf = await pdfjs.getDocument({ data: bytes, isEvalSupported: false }).promise;
                    if (runToken !== pdfImgRunSeq)
                        return; // 等待读文件/解析期间已离页，不建空输出目录
                    // 输出目录带时间戳：固定目录名 + 固定 page-NNN.png 会让第二次渲染
                    // 静默覆盖上一次的结果，不同 PDF 的输出还会混进同一目录。
                    const stamp = window.TimeStamp.localStampCompact();
                    const outDir = pdfFile.replace(/\.pdf$/i, '') + '-images-' + stamp;
                    await invoke(Channels.CHANNELS.FS.MKDIR, outDir);
                    /* 【清晰度必须夹取，不能只靠 input 的 max】上限 4 倍（约 384dpi）时
                     * 单页已是 4200×5900，再高只是白烧内存。 */
                    const rawScale = parseFloat(scaleIn.value);
                    const { scale, scaleNote } = normalizePdfImgScale(rawScale);
                    const ok = await renderPdfImagePages(pdf, outDir, scale, runToken, () => pdfImgRunSeq, status);
                    if (!ok)
                        return;
                    if (runToken !== pdfImgRunSeq)
                        return; // 页面已离开，不 toast
                    status.innerHTML = T('<span class="status-ok">✓ 完成</span> 共 {v0} 页，输出目录 {v1}', { v0: pdf.numPages, v1: escapeHtml(outDir) }) + escapeHtml(scaleNote);
                    S.set(status, 'done');
                    toast(T('PDF 转图片完成'), 'success');
                }
                catch (e) {
                    if (runToken !== pdfImgRunSeq)
                        return;
                    S.set(status, 'error', '✗ ' + window.api.errText(e));
                }
                finally {
                    rendering = false;
                    renderBtn.disabled = false;
                    if (pdf) {
                        try {
                            await pdf.destroy();
                        }
                        catch (e) { /* worker 已退出时 destroy 会抛，忽略 */ }
                    }
                }
            }
            page.appendChild(div('card', div('card-title', T('选择 PDF')), picker.el, info, div('form-row', h('span', { class: 'form-label' }, T('清晰度')), scaleIn, h('span', { class: 'field-hint' }, T('倍渲染（2 = 约 192dpi）')), renderBtn, status)));
            page.appendChild(list);
        }
    });
    /* ---------- 文档预览 ---------- */
    register({ i18n: true,
        id: 'doc-preview', name: '文档预览', nameEn: 'Document Preview', module: MOD, icon: 'book',
        desc: 'PDF / TXT / Markdown 直接预览；Office 文档经 LibreOffice 转 PDF 后预览', descEn: 'Preview Office, PDF and text files without opening them externally',
        keywords: ['预览', 'preview', 'pdf', 'word', 'excel', '查看'],
        render(page) {
            let filePath = '';
            let previewSeq = 0;
            let activePdf = null;
            /* 当前预览若来自 LibreOffice 转出的临时 PDF，文件要留到预览会话结束：
             * 分页浏览会继续按需读它的后续字节，不能像以前那样一返回就删目录。 */
            let activePreviewTmpDir = null;
            function cleanupTmpDir(dir) {
                if (!dir)
                    return;
                try {
                    const p = invoke(Channels.CHANNELS.FS.OWN_DELETE, dir, true);
                    if (p && typeof p.catch === 'function')
                        p.catch(() => { });
                }
                catch (e) { /* 已删除或权限变化 */ }
            }
            /* 结束当前 PDF 预览会话：销毁 pdf.js 文档（含 worker），并删掉它独占的临时目录。
             * 旧实现逐页画 20 页后才在 finally 销毁；现在分页复用同一个文档，
             * 必须由离页/换文件/重新预览来触发这里，内存才保持 O(1)。 */
            function closePdfSession() {
                const old = activePdf;
                activePdf = null;
                const dir = activePreviewTmpDir;
                activePreviewTmpDir = null;
                const done = () => { if (dir)
                    cleanupTmpDir(dir); };
                if (old) {
                    try {
                        Promise.resolve(old.destroy()).then(done, done);
                        return;
                    }
                    catch (e) { /* 继续删临时目录 */ }
                }
                done();
            }
            /* 【离页要作废并释放 PDF 预览】递增序号让在飞的读取/渲染作废，
             * 同时销毁 pdf.js 文档释放 worker 与页面缓存。 */
            const lcDoc = window.registerPageLifecycle
                ? window.registerPageLifecycle('office-doc-preview', { onLeave() { previewSeq++; closePdfSession(); } })
                : null;
            if (!lcDoc)
                window.App.onCleanup(() => { previewSeq++; closePdfSession(); });
            const picker = filePicker({
                text: T('拖入或选择文档（pdf / txt / md / doc(x) / xls(x) / ppt(x)）'),
                single: true,
                emptyText: T('还没有选择文档'),
                onChange: (items) => {
                    /* 换文件立刻作废在飞的预览：旧 canvas/旧文本不能继续往新文件名下画。 */
                    previewSeq++;
                    closePdfSession();
                    filePath = items.length ? items[0].path : '';
                    try {
                        view.innerHTML = '';
                        S.clear(status);
                    }
                    catch (e) { }
                }
            });
            const status = h('span', { class: 'field-hint' }, '');
            const view = div('doc-preview-box', { style: { maxHeight: '70vh', overflow: 'auto', padding: '8px', background: 'var(--bg-2)', borderRadius: '8px', marginTop: '8px' } });
            async function previewRun() {
                /* 捕获本次要预览的文件与轮次：预览过程中用户可能已在选择器里换了文件，
                 * 后续 await 再读 filePath 会把新文件塞进旧预览流程；旧渲染也必须停笔。 */
                const target = filePath;
                const mySeq = ++previewSeq;
                closePdfSession();
                if (!target)
                    return toast(T('请先选择文档'), 'warn');
                view.innerHTML = '';
                const ext = (target.split('.').pop() || '').toLowerCase();
                /* Office 预览要先转成 PDF。转换结果不能留在固定的 preview-tmp：
                 * 每预览一次就多一份 PDF，用户看十几个文档后目录会一直堆。
                 * 本次预览用独立子目录，渲染完在 finally 里整目录删掉。 */
                let previewTmpDir = null;
                try {
                    if (ext === 'pdf')
                        return await renderPdf(target, mySeq);
                    if (isPreviewTextExt(ext))
                        return await renderText(target, ext !== 'txt', mySeq);
                    if (['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'rtf'].includes(ext)) {
                        /* Office 预览要先转成 PDF。每次预览用独立子目录，避免 preview-tmp 越堆越多。 */
                        const tmpRoot = ((await invoke(Channels.CHANNELS.APP.GET_INFO)).userData || '') + '/preview-tmp';
                        if (mySeq !== previewSeq)
                            return;
                        previewTmpDir = tmpRoot + '/run-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
                        const outPdf = await convertOfficePreview(target, mySeq, () => previewSeq, status, previewTmpDir);
                        if (!outPdf)
                            return;
                        const adopted = await renderPdf(outPdf, mySeq);
                        if (adopted && previewTmpDir) {
                            activePreviewTmpDir = previewTmpDir;
                            previewTmpDir = null;
                        }
                        return adopted;
                    }
                    toast(T('不支持预览 .{v0} 文件；可预览 PDF / TXT / MD / Word / Excel / PPT', { v0: ext }), 'warn');
                }
                catch (e) {
                    if (mySeq !== previewSeq)
                        return;
                    S.set(status, 'error', '✗ ' + window.api.errText(e));
                    toast(window.api.errText(e), 'error');
                }
                finally {
                    /* 仅清本次转换的临时目录；删除失败（PDF 仍被 pdf.js 占用等）
                     * 也不影响预览结果，下一次预览会换新目录，不会覆盖。
                     * 【走 OWN_DELETE 而不是 FS.DELETE】后者被「文件删除」高危门禁管着
                     * （默认关闭），默认配置下这里每次都静默失败、userData/preview-tmp
                     * 越堆越多；OWN_DELETE 只放行本应用自己产出的东西。 */
                    if (previewTmpDir) {
                        try {
                            await invoke(Channels.CHANNELS.FS.OWN_DELETE, previewTmpDir, true);
                        }
                        catch (e) { /* 已离开页面或文件被占用 */ }
                    }
                }
            }
            /* 【防重入】Office 转 PDF 要拉起 LibreOffice（首次可达十几秒），
             * 连点会并发拉起两个 soffice 进程、预览框内容互相覆盖。 */
            const preview = window.ui.guard(previewRun);
            async function renderPdf(p, seqToken) {
                const src = await preparePdfPreviewSource(p, seqToken, () => previewSeq);
                if (!src)
                    return;
                const pdfjs = getPdfjs();
                if (!pdfjs)
                    return;
                /* pdf.js 的 document 自带 worker 与页面缓存；预览换文件、离开页面
                 * 或渲染中途被新预览顶掉时都必须 destroy，否则每预览一次留一份。 */
                let pdf = null;
                let handedOff = false;
                try {
                    pdf = await pdfjs.getDocument({ ...src.docOpts, isEvalSupported: false }).promise;
                    if (isPreviewStale(previewSeq, seqToken))
                        return;
                    activePdf = pdf;
                    if (!pdf)
                        return;
                    const mounted = await mountPdfPreview(pdf, view, status, () => isPreviewStale(previewSeq, seqToken), () => activePdf === pdf);
                    if (!mounted)
                        return;
                    handedOff = true;
                    return true;
                }
                finally {
                    /* 只有没交给分页会话（加载失败、被取消、或仍在旧的全量路径）才在这里销毁；
                     * 正常交给会话后由 closePdfSession() 在离页/换文件时释放。 */
                    if (pdf && !handedOff) {
                        if (activePdf === pdf)
                            activePdf = null;
                        try {
                            await pdf.destroy();
                        }
                        catch (e) { /* 已销毁或 worker 异常退出 */ }
                    }
                }
            }
            async function renderText(p, isMd, seqToken) {
                const r = await invoke(Channels.CHANNELS.FS.READ_TEXT, p);
                if (!r || typeof r.content !== 'string')
                    throw new Error(T('读取文件失败：') + p);
                if (seqToken != null && seqToken !== previewSeq)
                    return;
                if (isMd && window.LazyLib) {
                    await window.LazyLib.ensure('markdown').catch(() => { });
                    if (seqToken != null && seqToken !== previewSeq)
                        return;
                }
                if (isMd && window.marked) {
                    const box = div('md-view');
                    /* 【无 sanitizer 时退化为纯文本，不是原样渲染】
                     * marked 默认不过滤脚本；DOMPurify 缺失意味着环境异常，
                     * 此时应"降级为纯文本预览"而不是把未过滤 HTML 写进 innerHTML ——
                     * 打开一个含脚本的 .md 文件就执行脚本，是真实的 XSS 路径。 */
                    if (window.DOMPurify) {
                        box.innerHTML = DOMPurify.sanitize(window.marked.parse(r.content));
                    }
                    else {
                        box.textContent = r.content;
                    }
                    box.style.cssText = 'max-width:800px;margin:0 auto;line-height:1.7';
                    view.appendChild(box);
                }
                else {
                    const pre = h('pre', { style: { whiteSpace: 'pre-wrap', wordBreak: 'break-all', fontSize: '12px', margin: '0' } }, r.content);
                    view.appendChild(pre);
                }
                S.set(status, 'done', `✓ ${(r.size / 1024).toFixed(1)} KB`);
            }
            page.appendChild(div('card', div('card-title', T('文档')), picker.el, div('form-row', btn(T('预览'), 'btn-primary', preview, 'eye'), status)));
            page.appendChild(div('card', div('card-title', T('预览')), view));
        }
    });
})();
