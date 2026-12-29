/* PDF 增强：水印/页码、提取文字、瘦身。
 *
 * ============ 为什么单独一个文件 ============
 * js/tools/office.js 已经有 4 个 PDF/Office 相关工具（pdf-tools / img2pdf /
 * pdf2img / pdf-office-convert），再往里加会让那个文件超过 500 行难以阅读。
 * 而且这三项新能力的实现方式与现有四个不同（水印靠 pdf-lib 写、提取文字
 * 靠 pdf.js 读、瘦身靠重编码），聚在一起更容易讲清各自的取舍。
 *
 * ============ 三个功能各自的根本限制（必须写在界面上）============
 *
 * ① 水印的中文问题
 *    pdf-lib 内置的 14 个标准字体**只有 Latin-1 字符**，写中文会抛
 *    "WinAnsi cannot encode"。要写中文必须嵌入一个中文字体文件（十几 MB），
 *    而应用里没有随包字体、也不该为了一个水印去下载。
 *    所以：**中文水印直接拒绝并说明原因**，让用户改用英文/数字水印。
 *    这比"静默把中文变成问号"好得多 —— 后者用户拿到文件才发现。
 *
 * ② 提取文字只能提"本来就有的文字层"
 *    pdf.js 的 getTextContent() 读的是 PDF 里的文字对象。扫描件是图片，
 *    没有文字层，读出来是空。这时要提示用户改用 OCR（本应用有该工具），
 *    而不是给个空结果让用户以为文件坏了。
 *
 * ③ 瘦身的极限取决于图片编码
 *    pdf-lib 不能重编码页面内的图片流（那要解 JPEG/JPEG2000 再压）。
 *    能做的三件事：删元数据、删未使用的对象、开启对象流压缩。
 *    对"扫描件 PDF"（里面是大图）效果有限，对"由 Word 导出、带一堆
 *    冗余元数据"的 PDF 通常能省 5~20%。界面上如实说明这个预期，
 *    不让用户以为点了就能从 50MB 变成 5MB。
 */
(function () {
    'use strict';
    const Channels = window.Channels;
    const { register } = window.Registry;
    const ui = window.ui;
    const { div, btn, toast, h } = ui;
    const { invoke } = window.api;
    const S = window.Status; // 状态行语义状态（js/status.js）
    const MOD = 'office';
    /* PDF 两个库改成按需加载：首屏不再解析它们，真正执行前先 ensure。
     * 失败抛出可读错误，交给各操作已有的 try/catch toast。 */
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
    /** Uint8Array → base64（分块，避免大文件时 String.fromCharCode 爆栈）。 */
    function arrayB64(bytes) {
        let bin = '';
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
            bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
        }
        return btoa(bin);
    }
    /** 判断字符串是否全部能由 WinAnsi（Latin-1）编码。
     * 【为什么是 Latin-1 而不是 ASCII】标准字体支持 Latin-1 补充区
     * （é、ñ、° 这些），只卡 ASCII 会误拒正常的欧洲语水印。 */
    function isLatin1(s) {
        for (let i = 0; i < s.length; i++) {
            if (s.charCodeAt(i) > 0xFF)
                return false;
        }
        return true;
    }
    /* 【加密 PDF 一律明确拒绝（同 office.js / pdf-pages.js 的口径）】
     * 本文件几处 load 都带 `ignoreEncryption: true` —— 那只是让 pdf-lib
     * 不抛错，并不解密。对加密文档继续处理，结果是：
     *   · 水印/页码：能写，但底层内容流读不出来，成品可能整页空白却已「盖了章」；
     *   · 瘦身：save 出来的是一份结构被重写、内容却解不开的 PDF，体积还「变小了」，
     *     看起来压得很成功。
     * 用户拿到这种文件才发现打不开，而工具全程没有报错。
     * doc.isEncrypted 由 pdf-lib 在 load 时按 trailer 的 Encrypt 判定。 */
    function assertNotEncrypted(doc) {
        if (doc && doc.isEncrypted) {
            throw new Error(T('该 PDF 已加密，请先用原软件取消密码保护后再处理'));
        }
    }
    /* ==================== ① 水印 + 页码 ==================== */
    const T = (zh, vars) => (typeof TT === 'function' ? TT('pdfplus', zh, vars) : zh);
    register({ i18n: true,
        id: 'pdf-watermark', name: 'PDF 水印与页码', nameEn: 'PDF Watermark & Page Numbers',
        module: MOD, icon: 'droplet',
        desc: '给 PDF 加文字水印与页码（本地处理，不上传）',
        descEn: 'Stamp a text watermark and page numbers onto a PDF locally',
        keywords: ['pdf', '水印', '页码', 'watermark', '页脚', '标注'],
        render(page) {
            let pdfPath = null;
            const fileHint = div('field-hint', T('未选择'));
            /* 【per-run 序号】读文件 / embedFont / 保存框都是 await，期间用户可能切页。
             * 之后写盘与 toast 不该落到新页面上（pdf-lib 处理本身没有可取消的 job）。 */
            let wmRunSeq = 0;
            /* 【页面生命周期】交给统一接入（模块缺失时是空壳，但 onLeave 仍执行）。 */
            const lc_pdf_watermark = window.registerPageLifecycle
                ? window.registerPageLifecycle('pdf-watermark', {
                    onLeave() {
                        wmRunSeq++;
                        /* 处理中离页：旧轮 finally 因序号过期不再回写，必须在这里把按钮/状态复位，
                         * 否则复用回来会是一个按钮灰着、状态还写“处理中”的死页。 */
                        try {
                            runBtn.disabled = false;
                            if (S.isRunning(status))
                                S.set(status, 'left', T('已离开页面，处理已停止'));
                        }
                        catch (e) { }
                    },
                })
                : null;
            if (!lc_pdf_watermark)
                window.App.onCleanup(() => {
                    wmRunSeq++;
                    /* 处理中离页：旧轮 finally 因序号过期不再回写，必须在这里把按钮/状态复位，
                     * 否则复用回来会是一个按钮灰着、状态还写“处理中”的死页。 */
                    try {
                        runBtn.disabled = false;
                        if (S.isRunning(status))
                            S.set(status, 'left', T('已离开页面，处理已停止'));
                    }
                    catch (e) { }
                });
            if (window.App.onEnter) {
                window.App.onEnter(() => {
                    try {
                        if (S.get(status) === 'left')
                            S.set(status, 'idle', T('上一次处理已停止，可重新开始'));
                    }
                    catch (e) { }
                });
            }
            const picker = ui.filePicker({
                text: T('选择 PDF 文件'),
                single: true,
                emptyText: T('还没有选择 PDF'),
                filters: [{ name: 'PDF', extensions: ['pdf'] }],
                onChange: (items) => {
                    pdfPath = items.length ? items[0].path : null;
                    fileHint.textContent = pdfPath || T('未选择');
                },
            });
            /* ---- 水印参数 ---- */
            const wmText = h('input', { class: 'input input-sm', value: 'CONFIDENTIAL',
                placeholder: T('水印文字（仅支持英文/数字/常用符号）'), style: { flex: '1' } });
            const wmSize = h('input', { type: 'number', class: 'input input-sm', value: '48', min: '8', max: '200', style: { width: '80px' } });
            const wmOpacity = h('input', { type: 'number', class: 'input input-sm', value: '0.15', min: '0.02', max: '1', step: '0.01', style: { width: '80px' } });
            const wmAngle = h('input', { type: 'number', class: 'input input-sm', value: '45', min: '-90', max: '90', style: { width: '80px' } });
            const wmColor = h('input', { type: 'color', class: 'input input-sm', value: '#FF0000', style: { width: '48px', padding: '2px' } });
            const wmMode = h('select', { class: 'select input-sm' }, h('option', { value: 'center' }, T('每页居中一个')), h('option', { value: 'tile' }, T('平铺满页')));
            const wmPages = h('input', { class: 'input input-sm', placeholder: T('页码范围（留空 = 全部），如 1-3,5'), style: { flex: '1' } });
            /* ---- 页码参数 ---- */
            const numOn = h('input', { type: 'checkbox', class: 'checkbox' });
            const numFmt = h('select', { class: 'select input-sm' }, h('option', { value: 'n' }, '1'), h('option', { value: 'n-of-total' }, '1 / N'), h('option', { value: 'page-n' }, T('第 1 页')));
            const numPos = h('select', { class: 'select input-sm' }, h('option', { value: 'bottom-center' }, T('页脚居中')), h('option', { value: 'bottom-right' }, T('页脚右对齐')), h('option', { value: 'bottom-left' }, T('页脚左对齐')), h('option', { value: 'top-right' }, T('页眉右对齐')), h('option', { value: 'top-center' }, T('页眉居中')));
            const numSize = h('input', { type: 'number', class: 'input input-sm', value: '10', min: '6', max: '24', style: { width: '70px' } });
            const numSkip = h('input', { type: 'checkbox', class: 'checkbox' });
            const numSkipN = h('input', { type: 'number', class: 'input input-sm', value: '1', min: '0', max: '50', style: { width: '60px' } });
            const status = h('span', { class: 'field-hint' }, '');
            const runBtn = btn(T('生成 PDF'), 'btn-primary', async () => {
                /* 【捕获本次源文件】处理/保存框都有 await；期间用户若在 picker 里
                 * 换了 B，后续再读 pdfPath 就会把 A 内容存成 B-stamped.pdf。 */
                const srcPath = pdfPath;
                if (!srcPath)
                    return toast(T('请先选择 PDF'), 'warn');
                const wantWm = !!wmText.value.trim();
                const wantNum = numOn.checked;
                const wmTextVal = wmText.value;
                if (!validateWmRun(wantWm, wantNum, wmTextVal))
                    return;
                /* 参数在开跑时快照：PDF 解析/嵌入字体/保存都有 await，期间改任何控件
                 * 都不能让同一份 PDF 的前后页用不同水印/页码参数。 */
                const wmPagesVal = wmPages.value;
                const wmOpacityVal = Math.max(0.02, Math.min(1, Number(wmOpacity.value) || 0.15));
                const wmColorVal = wmColor.value;
                const wmSizeVal = Math.max(8, Math.min(200, Number(wmSize.value) || 48));
                const wmAngleVal = Number(wmAngle.value) || 0;
                const wmModeVal = wmMode.value;
                const numSkipOn = numSkip.checked;
                const numSkipVal = Math.max(0, Number(numSkipN.value) || 0);
                const numFmtVal = numFmt.value;
                const numSizeVal = Math.max(6, Math.min(24, Number(numSize.value) || 10));
                const numPosVal = numPos.value;
                S.set(status, 'running', T('处理中…'));
                runBtn.disabled = true;
                const runToken = ++wmRunSeq;
                try {
                    const PDFLib = await getPdfLibChecked();
                    const { PDFDocument, StandardFonts, rgb, degrees } = PDFLib;
                    const r = await invoke(Channels.CHANNELS.FS.READ_FILE_B64, srcPath);
                    const doc = await PDFDocument.load(r.b64, { ignoreEncryption: true });
                    assertNotEncrypted(doc);
                    const pages = doc.getPages();
                    const total = pages.length;
                    /* 页码范围解析：与 pdf-tools 的 parseRanges 同语义但独立实现
                     * （那个在另一个工具的作用域里取不到）。空 = 全部。 */
                    const wmRange = parseWmPageSet(wmPagesVal, total);
                    if (!wmRange.ok) {
                        S.clear(status);
                        runBtn.disabled = false;
                        return toast(T('页码范围无效（文档共 ') + total + T(' 页）'), 'warn');
                    }
                    const targetIdx = wmRange.set;
                    /* 【字体必须无条件 embed】页码分支也要用它算文本宽度。 */
                    const applied = await stampAllPages(doc, pages, {
                        StandardFonts, rgb, degrees, wantWm, targetIdx,
                        wmModeVal, wmSizeVal, wmAngleVal, wmTextVal, wmOpacityVal, wmColorVal,
                        wantNum, numSkipOn, numSkipVal, numFmtVal, numSizeVal, numPosVal,
                    }, runToken, wmRunSeq);
                    if (!applied)
                        return;
                    const bytes = await doc.save();
                    const outPath = await invoke(Channels.CHANNELS.DIALOG.SAVE, {
                        title: T('保存带水印的 PDF'),
                        defaultPath: String(srcPath).replace(/\.pdf$/i, '') + '-stamped.pdf',
                        filters: [{ name: 'PDF', extensions: ['pdf'] }],
                    });
                    if (!outPath) {
                        S.clear(status);
                        runBtn.disabled = false;
                        return;
                    }
                    if (runToken !== wmRunSeq)
                        return; // 选保存框期间离开了页面：不再写盘
                    await invoke(Channels.CHANNELS.FS.WRITE_FILE_B64, outPath, arrayB64(bytes));
                    if (runToken !== wmRunSeq)
                        return; // 写盘期间离开了页面：不再写旧界面/弹提示
                    const before = r.b64.length * 0.75, after = bytes.length;
                    S.set(status, 'done', T('完成：') + outPath);
                    toast(T('已生成（') + fmtDelta(before, after) + '）：' + outPath, 'success', 4000);
                    window.ResultActions?.success(page, { outputs: [outPath] });
                }
                catch (e) {
                    handleWmError(e, runToken, wmRunSeq, status);
                }
                finally {
                    if (runToken === wmRunSeq)
                        runBtn.disabled = false;
                }
            }, 'droplet');
            page.appendChild(div('card', div('card-title', T('选择 PDF')), picker.el, fileHint));
            page.appendChild(div('card', div('card-title', T('水印')), div('form-row', h('span', { class: 'form-label' }, T('文字')), wmText), div('form-row', h('span', { class: 'form-label' }, T('字号')), wmSize, h('span', { class: 'form-label' }, T('透明度')), wmOpacity, h('span', { class: 'form-label' }, T('角度')), wmAngle, h('span', { class: 'form-label' }, T('颜色')), wmColor), div('form-row', h('span', { class: 'form-label' }, T('排布')), wmMode, h('span', { class: 'form-label' }, T('页码范围')), wmPages), 
            /* 限制说明必须显眼：用户输入中文后点生成才被告知，体验很差。 */
            div('field-hint', T('注意：PDF 内置字体只支持英文/数字/常用西文符号。中文水印请改用「图片水印」工具（它渲染成图片，能写中文）。'))));
            page.appendChild(div('card', div('card-title', T('页码')), 
            /* 【checkbox 包进 label】原来 numOn / numSkip 是裸 input，用户点旁边的
             * 「启用」「跳过前几页」文字没反应，只能点中 16×16 的方块 ——
             * 实测扫描器报这 3 个不达标。包进 label 后整行可点，
             * label:has(> .checkbox) 的 padding 也会生效。 */
            div('form-row', h('label', { class: 'form-label' }, numOn, T(' 启用')), h('span', { class: 'form-label' }, T('格式')), numFmt, h('span', { class: 'form-label' }, T('位置')), numPos, h('span', { class: 'form-label' }, T('字号')), numSize), div('form-row', h('label', { class: 'form-label' }, numSkip, T(' 跳过前几页')), numSkipN, h('span', { class: 'field-hint' }, T('封面/目录通常不计页码')))));
            page.appendChild(div('card', div('form-row', runBtn, status)));
        },
    });
    /** #RRGGBB → { r, g, b }（0~1）。 */
    function hexToRgb(hex) {
        const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
        if (!m)
            return { r: 1, g: 0, b: 0 };
        const n = parseInt(m[1], 16);
        return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
    }
    /** 体积变化的人类可读描述。 */
    function fmtDelta(before, after) {
        if (!before)
            return ui.fmtBytes(after);
        const pct = ((after - before) / before) * 100;
        const sign = pct >= 0 ? '+' : '';
        return ui.fmtBytes(after) + '（' + sign + pct.toFixed(1) + '%）';
    }
    function parseWmPageSet(value, total) {
        if (!value.trim())
            return { ok: true, set: null };
        const set = new Set();
        for (const part of value.split(/[,，]/)) {
            const t = part.trim();
            if (!t)
                continue;
            const m = /^(\d+)\s*[-~]\s*(\d+)$/.exec(t);
            if (m) {
                let a = +m[1], b = +m[2];
                if (a > b)
                    [a, b] = [b, a];
                a = Math.max(1, a);
                b = Math.min(total, b);
                for (let i = a; i <= b; i++)
                    set.add(i - 1);
            }
            else if (/^\d+$/.test(t)) {
                const n = +t;
                if (n >= 1 && n <= total)
                    set.add(n - 1);
            }
        }
        return set.size ? { ok: true, set } : { ok: false, set: null };
    }
    async function getPdfLibChecked() {
        await ensurePdfLib();
        const PDFLib = window.PDFLib;
        if (!PDFLib)
            throw new Error(T('pdf-lib 未加载'));
        return PDFLib;
    }
    function handleWmError(e, runToken, wmRunSeq, status) {
        if (runToken !== wmRunSeq)
            return;
        S.clear(status);
        toast(T('生成失败：') + window.api.errText(e), 'error', 6000);
    }
    function validateWmRun(wantWm, wantNum, wmTextVal) {
        if (!wantWm && !wantNum) {
            toast(T('水印和页码都没启用，没事可做'), 'warn');
            return false;
        }
        if (wantWm && !isLatin1(wmTextVal)) {
            toast(T('水印文字含中文或其它非西文字符：PDF 标准字体不支持。请改用英文/数字，或先用「图片水印」工具处理'), 'error', 6000);
            return false;
        }
        return true;
    }
    async function stampAllPages(doc, pages, wm, runToken, wmRunSeq) {
        const { StandardFonts, rgb, degrees, wantWm, targetIdx, wmModeVal, wmSizeVal, wmAngleVal, wmTextVal, wmOpacityVal, wmColorVal } = wm;
        const font = await doc.embedFont(StandardFonts.HelveticaBold);
        if (runToken !== wmRunSeq)
            return false;
        const op = wmOpacityVal;
        const col = hexToRgb(wmColorVal);
        for (let i = 0; i < pages.length; i++) {
            const pdfPage = pages[i];
            const { width, height } = pdfPage.getSize();
            if (wantWm && (!targetIdx || targetIdx.has(i))) {
                stampWatermarkOnPage(pdfPage, { wmModeVal, wmSizeVal, wmAngleVal, wmTextVal, op, col, font, rgb, degrees, width, height });
            }
            stampPageNumberOnPage(pdfPage, { ...wm, font, width, height }, i, pages.length);
        }
        return true;
    }
    function stampWatermarkOnPage(pdfPage, wm) {
        const { wmModeVal, wmSizeVal, wmAngleVal, wmTextVal, op, col, font, rgb, degrees, width, height } = wm;
        const size = wmSizeVal;
        const angle = wmAngleVal;
        const text = wmTextVal;
        const textW = font.widthOfTextAtSize(text, size);
        const textH = font.heightAtSize(size, { descender: false });
        const color = rgb(col.r, col.g, col.b);
        if (wmModeVal === 'tile') {
            const stepX = textW * 1.6 + size;
            const stepY = textH * 3 + size * 2;
            for (let y = -height; y < height * 2; y += stepY) {
                for (let x = -width; x < width * 2; x += stepX) {
                    pdfPage.drawText(text, {
                        x, y, size, font, color, opacity: op,
                        rotate: degrees(angle),
                    });
                }
            }
        }
        else {
            pdfPage.drawText(text, {
                x: (width - textW * Math.cos(angle * Math.PI / 180)) / 2,
                y: (height - textH) / 2,
                size, font, color, opacity: op,
                rotate: degrees(angle),
            });
        }
    }
    function numberPosition(pos, width, height, nw, ns) {
        const margin = 24;
        let x = (width - nw) / 2, y = margin;
        if (pos === 'bottom-right')
            x = width - nw - margin;
        else if (pos === 'bottom-left')
            x = margin;
        else if (pos === 'top-right') {
            x = width - nw - margin;
            y = height - margin - ns;
        }
        else if (pos === 'top-center') {
            y = height - margin - ns;
        }
        return { x, y };
    }
    function stampPageNumberOnPage(pdfPage, opts, i, total) {
        const { wantNum, numSkipOn, numSkipVal, numFmtVal, numSizeVal, numPosVal, font, rgb, width, height } = opts;
        if (wantNum) {
            const skip = numSkipOn ? numSkipVal : 0;
            if (i >= skip) {
                const n = i + 1 - skip;
                const totalBody = Math.max(1, total - skip);
                let label;
                if (numFmtVal === 'n-of-total')
                    label = n + ' / ' + totalBody;
                else if (numFmtVal === 'page-n')
                    label = 'Page ' + n;
                else
                    label = String(n);
                const ns = numSizeVal;
                const nw = font.widthOfTextAtSize(label, ns);
                const p = numberPosition(numPosVal, width, height, nw, ns);
                pdfPage.drawText(label, { x: p.x, y: p.y, size: ns, font, color: rgb(0.35, 0.35, 0.35) });
            }
        }
    }
    function parseTextTargets(rangeVal, total) {
        if (!rangeVal.trim()) {
            const all = [];
            for (let i = 1; i <= total; i++)
                all.push(i);
            return all;
        }
        const set = new Set();
        for (const part of rangeVal.split(/[,，]/)) {
            const t = part.trim();
            if (!t)
                continue;
            const m = /^(\d+)\s*[-~]\s*(\d+)$/.exec(t);
            if (m) {
                let a = +m[1], b = +m[2];
                if (a > b)
                    [a, b] = [b, a];
                a = Math.max(1, a);
                b = Math.min(total, b);
                for (let i = a; i <= b; i++)
                    set.add(i);
            }
            else if (/^\d+$/.test(t)) {
                const n = +t;
                if (n >= 1 && n <= total)
                    set.add(n);
            }
        }
        return [...set].sort((x, y) => x - y);
    }
    function b64ToBytes(b64) {
        const bin = atob(b64);
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++)
            arr[i] = bin.charCodeAt(i);
        return arr;
    }
    function pageTextOf(tc, markPages, pn) {
        let line = '';
        const lines = [];
        for (const it of tc.items) {
            if (typeof it.str === 'string')
                line += it.str;
            if (it.hasEOL) {
                lines.push(line);
                line = '';
            }
        }
        if (line)
            lines.push(line);
        const body = lines.join('\n').trim();
        const chunk = markPages ? T('===== 第 ') + pn + T(' 页 =====\n') + body : body;
        return { body, chunk };
    }
    async function extractPdfTargets(pdf, targets, markPages, runToken, txtRunSeq, status) {
        const chunks = [];
        let emptyPages = 0;
        for (const pn of targets) {
            if (runToken !== txtRunSeq)
                return null;
            const pg = await pdf.getPage(pn);
            const tc = await pg.getTextContent();
            if (runToken !== txtRunSeq)
                return null;
            const { body, chunk } = pageTextOf(tc, markPages, pn);
            if (!body)
                emptyPages++;
            chunks.push(chunk);
            S.set(status, 'running', T('已处理 ') + (chunks.length) + ' / ' + targets.length + T(' 页…'));
        }
        return { chunks, emptyPages };
    }
    function extractStatusMessage(noText, targetCount, textLen, emptyPages) {
        if (noText)
            return T('这 ') + targetCount + T(' 页全部没有文字层');
        const tail = emptyPages ? ('，' + emptyPages + T(' 页无文字')) : '';
        return T('共 ') + targetCount + T(' 页，提取 ') + textLen + T(' 字符') + tail;
    }
    function showPdfNoTextModal() {
        const body = div('');
        body.appendChild(div('field-hint', T('这个 PDF 很可能是扫描件（页面里只有图片、没有文字层）。')));
        body.appendChild(div('field-hint', T('要提取这类文件的文字，需要用 OCR：先用「PDF 转图片」导出页面，再用「截图 OCR」或「批量图片 OCR」识别。')));
        const m = ui.modal({
            title: T('这个 PDF 没有文字层'),
            width: 520, body,
            foot: [
                ui.btn(T('取消'), 'btn-secondary', () => m.close()),
                ui.btn(T('去用批量图片 OCR'), 'btn-primary', () => { m.close(); window.App.openTool('batch-ocr'); }, 'type'),
            ],
        });
    }
    function presentExtractResult(out, status, targets, extracted) {
        const text = extracted.chunks.join('\n\n');
        out.value = text;
        const allEmpty = extracted.emptyPages === targets.length;
        S.set(status, allEmpty ? 'cancelled' : 'done', extractStatusMessage(allEmpty, targets.length, text.length, extracted.emptyPages));
        if (allEmpty)
            showPdfNoTextModal();
        else if (extracted.emptyPages)
            toast(extracted.emptyPages + T(' 页没有文字层（可能是图片页）'), 'warn', 4000);
    }
    function showPdfExtractError(e) {
        const err = e;
        const isPwd = !!(err && (err.name === 'PasswordException' || /password/i.test(err.message || '')));
        toast(T('提取失败：') + (isPwd
            ? T('该 PDF 已加密，请先用原软件取消密码保护后再提取')
            : window.api.errText(e)), 'error', 6000);
    }
    function renderSlimResult(result, beforeBytes, afterBytes, saved, pct, outPath) {
        result.appendChild(ui.kvGrid([
            [T('原始大小'), ui.fmtBytes(beforeBytes)],
            [T('处理后'), ui.fmtBytes(afterBytes)],
            [T('节省'), saved > 0 ? (ui.fmtBytes(saved) + '（' + pct.toFixed(1) + '%）')
                    : (saved < 0 ? (T('反而增大 ') + ui.fmtBytes(-saved) + '（' + Math.abs(pct).toFixed(1) + '%）') : T('无变化'))],
            [T('输出'), outPath],
        ]));
        if (pct < 3) {
            result.appendChild(div('field-hint', T('这次节省很少。瘦身只能删元数据与冗余对象——如果 PDF 的主体是扫描图片（每页一张大图），体积由图片本身决定，需要用图片压缩类工具处理。')));
        }
        toast(saved > 0 ? (T('已瘦身 ') + ui.fmtBytes(saved)) : T('体积未减少'), saved > 0 ? 'success' : 'info', 4000);
    }
    /* ==================== ② 提取文字 ==================== */
    register({ i18n: true,
        id: 'pdf-extract-text', name: 'PDF 提取文字', nameEn: 'Extract PDF Text',
        module: MOD, icon: 'type',
        desc: '从 PDF 里提取纯文本，并判断是否为扫描件（扫描件需改用 OCR）',
        descEn: 'Pull the text layer out of a PDF and detect scanned documents',
        keywords: ['pdf', '提取', '文字', '文本', 'extract', 'text', '复制'],
        render(page) {
            let pdfPath = null;
            const fileHint = div('field-hint', T('未选择'));
            const out = h('textarea', { class: 'pane-ta mono readonly', readonly: true, style: { minHeight: '260px' } });
            const status = h('span', { class: 'field-hint' }, '');
            const pageRange = h('input', { class: 'input input-sm', placeholder: T('页码范围（留空 = 全部），如 1-5'), style: { width: '200px' } });
            const withPageMark = h('input', { type: 'checkbox', class: 'checkbox' });
            const OCR_TOOL = 'screenshot-ocr';
            /* 【per-run 序号】逐页取文字有 await，切页后不该继续跑完、更不该弹模态框 */
            let txtRunSeq = 0;
            /* 【页面生命周期】交给统一接入（模块缺失时是空壳，但 onLeave 仍执行）。 */
            const lc_pdf_extract_text = window.registerPageLifecycle
                ? window.registerPageLifecycle('pdf-extract-text', {
                    onLeave() {
                        txtRunSeq++;
                        try {
                            runBtn.disabled = false;
                            if (S.isRunning(status))
                                S.set(status, 'left', T('已离开页面，提取已停止'));
                        }
                        catch (e) { }
                    },
                })
                : null;
            if (!lc_pdf_extract_text)
                window.App.onCleanup(() => {
                    txtRunSeq++;
                    try {
                        runBtn.disabled = false;
                        if (S.isRunning(status))
                            S.set(status, 'left', T('已离开页面，提取已停止'));
                    }
                    catch (e) { }
                });
            if (window.App.onEnter) {
                window.App.onEnter(() => {
                    try {
                        if (S.get(status) === 'left')
                            S.set(status, 'idle', T('上一次提取已停止，可重新开始'));
                    }
                    catch (e) { }
                });
            }
            const picker = ui.filePicker({
                text: T('选择 PDF 文件'), single: true, emptyText: T('还没有选择 PDF'),
                filters: [{ name: 'PDF', extensions: ['pdf'] }],
                onChange: (items) => {
                    pdfPath = items.length ? items[0].path : null;
                    fileHint.textContent = pdfPath || T('未选择');
                },
            });
            const runBtn = btn(T('提取文字'), 'btn-primary', async () => {
                const srcPath = pdfPath;
                if (!srcPath)
                    return toast(T('请先选择 PDF'), 'warn');
                /* 页码范围/页标记也开跑即快照，不随加载期间的用户编辑漂移。 */
                const rangeVal = pageRange.value;
                const markPages = withPageMark.checked;
                /* 引擎首次加载期间离页会由 cleanup 递增 txtRunSeq；先记下起始序号，返回后过期就放弃，
                 * 避免在已离开的页面继续读大文件、建 pdf.js worker；连点也由序号握手只放行一轮。 */
                const startSeq = txtRunSeq;
                try {
                    await ensurePdfJs();
                }
                catch (e) {
                    if (startSeq === txtRunSeq)
                        toast(window.api.errText(e), 'error');
                    return;
                }
                if (startSeq !== txtRunSeq)
                    return;
                const pdfjs = window.pdfjsLib;
                if (!pdfjs) {
                    if (startSeq === txtRunSeq)
                        toast(T('pdf.js 未加载'), 'error');
                    return;
                }
                S.set(status, 'running', T('读取中…'));
                runBtn.disabled = true;
                const runToken = ++txtRunSeq;
                /* pdf.js 的 document 不 destroy 会一直占着 worker 和整份 PDF 的
                 * 页面缓存；连续提取几个大文件就堆到内存告警。成功、失败、离开
                 * 页面的提前 return 都要走 finally 释放。 */
                let pdf = null;
                try {
                    pdfjs.GlobalWorkerOptions.workerSrc = 'node_modules/pdfjs-dist/build/pdf.worker.min.js';
                    const r = await invoke(Channels.CHANNELS.FS.READ_FILE_B64, srcPath);
                    const arr = b64ToBytes(r.b64);
                    pdf = await pdfjs.getDocument({ data: arr, isEvalSupported: false }).promise;
                    if (runToken !== txtRunSeq)
                        return; // 页面已离开
                    const total = pdf.numPages;
                    const targets = parseTextTargets(rangeVal, total);
                    if (!targets.length) {
                        runBtn.disabled = false;
                        S.clear(status);
                        return toast(T('页码范围无效（共 ') + total + T(' 页）'), 'warn');
                    }
                    const extracted = await extractPdfTargets(pdf, targets, markPages, runToken, txtRunSeq, status);
                    if (!extracted)
                        return;
                    presentExtractResult(out, status, targets, extracted);
                }
                catch (e) {
                    if (runToken !== txtRunSeq)
                        return; // 过期的失败不弹错
                    S.clear(status);
                    showPdfExtractError(e);
                }
                finally {
                    if (runToken === txtRunSeq)
                        runBtn.disabled = false;
                    if (pdf) {
                        try {
                            await pdf.destroy();
                        }
                        catch (e) { /* 已销毁或 worker 异常退出 */ }
                    }
                }
            }, 'type');
            page.appendChild(div('card', div('card-title', T('选择 PDF')), picker.el, fileHint));
            page.appendChild(div('card', div('card-title', T('提取')), div('form-row', h('span', { class: 'form-label' }, T('页码范围')), pageRange, h('label', { class: 'form-label' }, withPageMark, T(' 标注页号')), runBtn, status), div('field-hint', T('只能提取 PDF 里本来就有的文字层。扫描件是图片、没有文字层，请用 OCR 工具。'))));
            page.appendChild(div('card', div('card-title', T('结果')), div('form-row', btn(T('复制全部'), 'btn-sm btn-secondary', () => { ui.copyText(out.value); }, 'copy'), btn(T('另存为'), 'btn-sm btn-secondary', async () => {
                const alive = () => page.isConnected !== false;
                try {
                    const p = await invoke(Channels.CHANNELS.DIALOG.SAVE, { title: T('保存提取的文字'), defaultPath: 'extracted.txt' });
                    if (!p || !alive())
                        return;
                    await invoke(Channels.CHANNELS.FS.WRITE_TEXT, p, out.value);
                    if (!alive())
                        return;
                    toast(T('已保存：') + p, 'success');
                    window.ResultActions?.success(page, { outputs: [p] });
                }
                catch (e) {
                    if (alive()) {
                        toast(T('保存失败：') + window.api.errText(e), 'error');
                        window.ResultActions?.failure(page, { error: window.api.errText(e) });
                    }
                }
            }, 'save'), btn(T('去用 OCR'), 'btn-sm btn-primary', () => { window.App.openTool(OCR_TOOL); }, 'type')), out));
        },
    });
    /* ==================== ③ 瘦身 ==================== */
    register({ i18n: true,
        id: 'pdf-slim', name: 'PDF 瘦身', nameEn: 'PDF Slimmer',
        module: MOD, icon: 'filter',
        desc: '压缩 PDF 体积：删元数据、清冗余对象、启用对象流压缩',
        descEn: 'Shrink a PDF by stripping metadata and compressing object streams',
        keywords: ['pdf', '瘦身', '压缩', '减小', 'compress', 'shrink', '体积'],
        render(page) {
            let pdfPath = null;
            const fileHint = div('field-hint', T('未选择'));
            const status = h('span', { class: 'field-hint' }, '');
            const result = div('');
            /* 【per-run 序号】load/save/保存框都是 await，切页后不该再写盘与 toast */
            let slimRunSeq = 0;
            /* 【页面生命周期】交给统一接入（模块缺失时是空壳，但 onLeave 仍执行）。 */
            const lc_pdf_slim = window.registerPageLifecycle
                ? window.registerPageLifecycle('pdf-slim', {
                    onLeave() {
                        slimRunSeq++;
                        try {
                            runBtn.disabled = false;
                            if (S.isRunning(status))
                                S.set(status, 'left', T('已离开页面，处理已停止'));
                        }
                        catch (e) { }
                    },
                })
                : null;
            if (!lc_pdf_slim)
                window.App.onCleanup(() => {
                    slimRunSeq++;
                    try {
                        runBtn.disabled = false;
                        if (S.isRunning(status))
                            S.set(status, 'left', T('已离开页面，处理已停止'));
                    }
                    catch (e) { }
                });
            if (window.App.onEnter) {
                window.App.onEnter(() => {
                    try {
                        if (S.get(status) === 'left')
                            S.set(status, 'idle', T('上一次处理已停止，可重新开始'));
                    }
                    catch (e) { }
                });
            }
            const picker = ui.filePicker({
                text: T('选择 PDF 文件'), single: true, emptyText: T('还没有选择 PDF'),
                filters: [{ name: 'PDF', extensions: ['pdf'] }],
                onChange: (items) => {
                    pdfPath = items.length ? items[0].path : null;
                    fileHint.textContent = pdfPath || T('未选择');
                    result.innerHTML = '';
                },
            });
            const runBtn = btn(T('开始瘦身'), 'btn-primary', async () => {
                const srcPath = pdfPath;
                if (!srcPath)
                    return toast(T('请先选择 PDF'), 'warn');
                S.set(status, 'running', T('处理中…'));
                runBtn.disabled = true;
                result.innerHTML = '';
                const runToken = ++slimRunSeq;
                try {
                    await ensurePdfLib();
                    const PDFLib = window.PDFLib;
                    if (!PDFLib)
                        throw new Error(T('pdf-lib 未加载'));
                    const { PDFDocument } = PDFLib;
                    const r = await invoke(Channels.CHANNELS.FS.READ_FILE_B64, srcPath);
                    const beforeBytes = Math.floor(r.b64.length * 0.75);
                    const doc = await PDFDocument.load(r.b64, { ignoreEncryption: true, updateMetadata: false });
                    /* 加密文档瘦身会产出一份「变小了但打不开」的文件 —— 见 assertNotEncrypted。 */
                    assertNotEncrypted(doc);
                    if (runToken !== slimRunSeq)
                        return; // 页面已离开
                    /* 【三件事各自的作用】
                     *  1) 清元数据：Word 导出的 PDF 常带 Producer/Creator/Keywords，
                     *     有时还有一大坨 XMP —— 这些都是可删的文本，几百字节到几 KB；
                     *  2) setTitle 等设空：pdf-lib 保存时会把它们写回；
                     *  3) useObjectStreams: true 是**关键** —— 把大量小对象打包成
                     *     压缩流。对结构复杂的 PDF（几千个对象）效果最明显，
                     *     通常能省 5~20%。 */
                    try {
                        doc.setTitle('');
                        doc.setAuthor('');
                        doc.setSubject('');
                        doc.setKeywords([]);
                        doc.setProducer('');
                        doc.setCreator('');
                    }
                    catch (e) { }
                    const bytes = await doc.save({ useObjectStreams: true, addDefaultPage: false });
                    const afterBytes = bytes.length;
                    const saved = beforeBytes - afterBytes;
                    const pct = beforeBytes ? (saved / beforeBytes) * 100 : 0;
                    const outPath = await invoke(Channels.CHANNELS.DIALOG.SAVE, {
                        title: T('保存瘦身后的 PDF'),
                        defaultPath: String(srcPath).replace(/\.pdf$/i, '') + '-slim.pdf',
                        filters: [{ name: 'PDF', extensions: ['pdf'] }],
                    });
                    if (!outPath) {
                        S.clear(status);
                        runBtn.disabled = false;
                        return;
                    }
                    if (runToken !== slimRunSeq)
                        return; // 选保存框期间离开了页面：不再写盘
                    await invoke(Channels.CHANNELS.FS.WRITE_FILE_B64, outPath, arrayB64(bytes));
                    if (runToken !== slimRunSeq)
                        return; // 写盘期间离开了页面：不再写旧界面/弹提示
                    S.set(status, 'done', T('完成：') + outPath);
                    renderSlimResult(result, beforeBytes, afterBytes, saved, pct, outPath);
                }
                catch (e) {
                    if (runToken !== slimRunSeq)
                        return; // 过期的失败不弹错
                    S.clear(status);
                    toast(T('瘦身失败：') + window.api.errText(e), 'error', 6000);
                }
                finally {
                    if (runToken === slimRunSeq)
                        runBtn.disabled = false;
                }
            }, 'filter');
            page.appendChild(div('card', div('card-title', T('选择 PDF')), picker.el, fileHint));
            page.appendChild(div('card', div('card-title', T('瘦身')), div('form-row', runBtn, status), div('field-hint', T('做三件事：删除元数据、清理冗余对象、启用对象流压缩。适合「Word/Excel 导出的 PDF」。')
                + T('如果 PDF 主体是扫描图片，体积由图片决定，请改用图片压缩类工具。'))));
            page.appendChild(div('card', div('card-title', T('结果')), result));
        },
    });
})();
