/* 输入 / 结果中转站：把「手里这个东西」和「要用的工具」接起来。
 *
 * ============ 为什么还要一个中转站 ============
 * 剪贴板动作面板（Ctrl+Shift+V）解决的是「剪贴板里的内容 → 推荐工具」；
 * 拖拽解决的是「文件 → 推荐工具」。但两者都是「一次性动作」：
 *   · 拖进来的文件想先放一放，等会儿再处理；
 *   · 工具 A 的结果想直接送去工具 B，而不是先存盘再翻工具列表；
 *   · 同一批输入想连着试几个工具。
 * 这个面板把这些留在同一个地方：上方是当前输入（文本/图片/文件），
 * 中间是可用动作，下方是本次会话的结果暂存。
 *
 * ============ 边界 ============
 * 结果暂存是**内存队列**，不写 store、不跨重启：它解决的是"这一会儿
 * 要来回倒腾"，不是归档。需要长期保存请用保存按钮落到磁盘。
 * 目前没有工具主动往这里推结果（各工具的输出形态差异太大），
 * 提供 InputHub.pushResult() 给后续接入；面板里的「收取剪贴板」
 * 是最直接的补充方式。
 */
(function () {
    'use strict';
    const MAX_RESULTS = 8;
    const MAX_INPUT_BYTES = 4 * 1024 * 1024;
    /* 粘贴/暂存图片的上限：结果暂存只在内存里，超大截图会白白占几百 MB。 */
    const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
    /* 前缀余量：data URL 自带 "data:image/...;base64,"（约 23 字符），
     * 只按 4/3 算会把正好 12MB 的图误判成超限。 */
    const MAX_RESULT_IMAGE_CHARS = Math.ceil(MAX_IMAGE_BYTES * 4 / 3) + 256;
    let modal = null;
    let inputEl = null;
    let resultListEl = null;
    let dropDepth = 0;
    let current = null;
    let results = [];
    let hubBtn = null;
    /* 面板生命周期代号：关闭/重开都会变化，用来丢弃迟到的自动读剪贴板结果。 */
    let hubGen = 0;
    const ui = () => window.ui;
    const T = (k, vars) => (window.i18n ? window.i18n.t(k, vars) : k);
    function close() {
        hubGen++;
        if (modal) {
            try {
                modal.close();
            }
            catch (e) { }
            modal = null;
        }
        inputEl = null;
        resultListEl = null;
    }
    function setCurrent(next) {
        current = next || null;
        paintInput();
    }
    function isEmpty() {
        return !current || (!current.text && !current.dataUrl && !(current.paths && current.paths.length));
    }
    /* ---------- 输入区 ---------- */
    function makeDropZone() {
        const zone = ui().div('input-hub-drop');
        zone.appendChild(ui().div('input-hub-drop-title', T('hub.dropTitle')));
        zone.appendChild(ui().div('input-hub-drop-sub', T('hub.dropSub')));
        const row = ui().div('input-hub-drop-actions');
        row.appendChild(ui().btn(T('hub.chooseFiles'), 'btn-secondary', () => { void chooseFiles(); }, 'folder'));
        row.appendChild(ui().btn(T('hub.readClipboard'), 'btn-secondary', () => { void readClipboard(); }, 'clipboard'));
        zone.appendChild(row);
        zone.addEventListener('dragenter', (e) => {
            if (!e.dataTransfer || !hasFiles(e.dataTransfer))
                return;
            e.preventDefault();
            e.stopPropagation();
            dropDepth++;
            zone.classList.add('on');
        });
        zone.addEventListener('dragover', (e) => {
            if (!e.dataTransfer || !hasFiles(e.dataTransfer))
                return;
            e.preventDefault();
            e.stopPropagation();
            if (e.dataTransfer)
                e.dataTransfer.dropEffect = 'copy';
        });
        zone.addEventListener('dragleave', (e) => {
            e.stopPropagation();
            dropDepth = Math.max(0, dropDepth - 1);
            if (!dropDepth)
                zone.classList.remove('on');
        });
        zone.addEventListener('drop', async (e) => {
            if (!e.dataTransfer || !hasFiles(e.dataTransfer))
                return;
            e.preventDefault();
            e.stopPropagation();
            dropDepth = 0;
            zone.classList.remove('on');
            const files = [...e.dataTransfer.files];
            if (files.length)
                await takeFiles(files);
        });
        return zone;
    }
    function hasFiles(dt) {
        const types = dt && dt.types;
        return !!(types && Array.prototype.indexOf.call(types, 'Files') >= 0);
    }
    async function chooseFiles() {
        const myGen = hubGen;
        try {
            const raw = await window.api.invoke(window.Channels.CHANNELS.DIALOG.OPEN, {
                properties: ['openFile', 'multiSelections'],
            });
            if (myGen !== hubGen)
                return;
            const paths = Array.isArray(raw) ? raw : (raw ? [raw] : []);
            if (!paths.length)
                return;
            setCurrent({ kind: 'files', paths, text: '' });
        }
        catch (e) {
            if (myGen === hubGen)
                ui().toast(T('hub.pickFail', { e: window.api.errText(e) }), 'error');
        }
    }
    function readFileDataUrl(file) {
        return new Promise((resolve) => {
            try {
                const fr = new FileReader();
                fr.onload = () => resolve(typeof fr.result === 'string' ? fr.result : '');
                fr.onerror = () => resolve('');
                fr.readAsDataURL(file);
            }
            catch (e) {
                resolve('');
            }
        });
    }
    function probeImageSize(dataUrl) {
        return new Promise((resolve) => {
            try {
                const im = new Image();
                im.onload = () => resolve((im.naturalWidth || im.naturalHeight)
                    ? { w: im.naturalWidth, h: im.naturalHeight } : null);
                im.onerror = () => resolve(null);
                im.src = dataUrl;
            }
            catch (e) {
                resolve(null);
            }
        });
    }
    async function takePastedImage(file) {
        const myGen = hubGen;
        const size = Number(file && file.size) || 0;
        if (size > MAX_IMAGE_BYTES) {
            ui().toast(T('hub.imageTooLarge', { mb: Math.round(MAX_IMAGE_BYTES / 1048576) }), 'warn', 4200);
            return;
        }
        const dataUrl = await readFileDataUrl(file);
        if (myGen !== hubGen)
            return;
        if (!dataUrl) {
            ui().toast(T('hub.imageReadFail'), 'error');
            return;
        }
        const imageSize = await probeImageSize(dataUrl);
        if (myGen !== hubGen)
            return;
        setCurrent({ kind: 'image', text: '', dataUrl, imageSize });
    }
    async function takeFiles(files) {
        const myGen = hubGen;
        const paths = [];
        /* 剪贴板里的截图/网页图片在 Electron 里没有本地路径（getPathForFile
         * 返回空串）。原实现一律弹「拿不到本地路径」并放弃 —— 粘贴图片永远
         * 用不了。这里把这类 File 收起来，走 FileReader 转 dataUrl 当图片输入。 */
        const blobImages = [];
        for (const f of files) {
            let p = '';
            try {
                p = window.api.getPathForFile(f);
            }
            catch (e) { /* 网络拖入/剪贴板图片没有本地路径 */ }
            if (p)
                paths.push(p);
            else if (f && typeof f === 'object' && /^image\//i.test(String(f.type || '')))
                blobImages.push(f);
        }
        if (!paths.length) {
            if (blobImages.length) {
                await takePastedImage(blobImages[0]);
                return;
            }
            ui().toast(T('hub.noLocalPath'), 'warn');
            return;
        }
        /* 拖进来的是文件夹时不能按扩展名推荐工具：一个叫 "素材.zip" 的
         * 文件夹会被误判成压缩包。先用批量 stat 把目录摘出去，只对文件
         * 做路由；文件夹本身给一句说明，不猜它想干什么。 */
        let dirs = [];
        try {
            const stats = await window.api.invoke(window.Channels.CHANNELS.FS.STAT_MULTI, paths);
            if (myGen !== hubGen)
                return;
            if (Array.isArray(stats)) {
                dirs = paths.filter((p, i) => { const st = stats[i]; return !!(st && st.isDir === true); });
            }
        }
        catch (e) { /* stat 失败就按文件处理，路由层会忽略认不出的扩展名 */ }
        if (myGen !== hubGen)
            return;
        const filesOnly = paths.filter((p) => dirs.indexOf(p) === -1);
        if (!filesOnly.length) {
            ui().toast(T('hub.onlyDirs'), 'info');
            return;
        }
        setCurrent({ kind: 'files', paths: filesOnly, dirs, text: '' });
    }
    function reportEmptyClipboard(opts) {
        if (!opts || !opts.quiet)
            ui().toast(T('hub.clipboardEmpty'), 'info');
    }
    function applyClipboardClip(clip) {
        setCurrent({
            kind: clip.isImage ? 'image' : 'text',
            text: clip.isImage ? '' : String(clip.text || ''),
            dataUrl: clip.dataUrl || '',
            imageSize: clip.imageSize || null,
        });
    }
    async function readClipboard(opts) {
        const CA = window.ClipActions;
        if (!CA || !CA.readClipboard)
            return;
        const myGen = (opts && opts.gen !== undefined) ? opts.gen : hubGen;
        let clip = null;
        try {
            clip = await CA.readClipboard();
        }
        catch (e) { }
        /* 面板已经关闭或换了一轮：迟到的结果不能再改写当前输入/弹提示。 */
        if (myGen !== hubGen)
            return;
        if (!clip) {
            reportEmptyClipboard(opts);
            return;
        }
        /* 自动读剪贴板是异步的：如果用户已经先拖入/粘贴了内容，不能拿
         * 剪贴板的旧内容把它盖掉。 */
        if (opts && opts.onlyIfEmpty && !isEmpty())
            return;
        applyClipboardClip(clip);
    }
    function inputKindLabel() {
        const cur = current;
        if (cur && cur.kind === 'files')
            return T('hub.files', { n: (cur.paths || []).length });
        if (cur && cur.kind === 'image')
            return T('hub.image');
        return T('hub.text');
    }
    function appendInputFiles(el) {
        const cur = current;
        if (cur && cur.kind === 'files') {
            const paths = cur.paths || [];
            const list = ui().div('input-hub-files');
            for (const p of paths.slice(0, 20)) {
                list.appendChild(ui().div('input-hub-file mono', p));
            }
            if (paths.length > 20)
                list.appendChild(ui().div('field-hint', T('hub.moreFiles', { n: paths.length - 20 })));
            el.appendChild(list);
            if (cur.dirs && cur.dirs.length) {
                el.appendChild(ui().div('field-hint', T('hub.dirsSkipped', { n: cur.dirs.length })));
            }
            el.appendChild(fileActions(paths));
            return true;
        }
        return false;
    }
    function appendInputPreview(el) {
        const cur = current;
        if (!cur)
            return;
        if (cur.kind === 'image' && cur.dataUrl) {
            const im = document.createElement('img');
            im.src = cur.dataUrl;
            im.className = 'input-hub-thumb';
            el.appendChild(im);
            return;
        }
        const pre = ui().div('input-hub-preview mono');
        const text = String(cur.text || '');
        pre.textContent = text.slice(0, 1200) + (text.length > 1200 ? '…' : '');
        el.appendChild(pre);
        if (text.length > 1200) {
            el.appendChild(ui().div('field-hint', T('hub.previewHint', { n: text.length })));
        }
    }
    function appendInputActions(el, analysis) {
        const acts = ui().div('input-hub-actions');
        const CA = window.ClipAnalyze;
        if (!CA)
            return;
        let first = true;
        for (const id of analysis.actions) {
            const act = CA.ACTIONS[id];
            if (!act)
                continue;
            const b = ui().btn(act.label, first ? 'btn-primary' : 'btn-secondary', async () => {
                close();
                const cur = current;
                if (!cur || !window.ClipActions)
                    return;
                await window.ClipActions.runAction(id, {
                    text: cur.text || '',
                    isImage: cur.kind === 'image',
                    dataUrl: cur.dataUrl || '',
                    imageSize: cur.imageSize,
                }, analysis);
            }, act.icon);
            first = false;
            acts.appendChild(b);
        }
        if (!acts.childElementCount)
            el.appendChild(ui().div('empty-tip', T('hub.noActions')));
        else
            el.appendChild(acts);
    }
    function paintInput() {
        if (!inputEl)
            return;
        inputEl.innerHTML = '';
        if (isEmpty()) {
            inputEl.appendChild(makeDropZone());
            return;
        }
        const cur = current;
        if (!cur)
            return;
        const head = ui().div('input-hub-input-head');
        head.appendChild(ui().div('input-hub-kind', inputKindLabel()));
        head.appendChild(ui().btn(T('hub.clear'), 'btn-sm btn-text', () => setCurrent(null), 'x'));
        inputEl.appendChild(head);
        if (appendInputFiles(inputEl))
            return;
        appendInputPreview(inputEl);
        const analysis = window.ClipAnalyze
            ? window.ClipAnalyze.analyze({ text: cur.text || '', isImage: cur.kind === 'image', imageSize: cur.imageSize })
            : null;
        if (!analysis || analysis.kind === 'empty') {
            inputEl.appendChild(ui().div('empty-tip', T('hub.noActions')));
            return;
        }
        appendInputActions(inputEl, analysis);
    }
    /* 文件输入：先给路由候选，不猜。唯一候选直接打开，多候选交给拖拽模块
     * 的选择面板（同一套交互，避免这里再写一份）。 */
    function fileActions(paths) {
        const wrap = ui().div('input-hub-actions');
        const Route = window.DropRoute;
        if (!Route) {
            wrap.appendChild(ui().div('field-hint', T('hub.routeUnavailable')));
            return wrap;
        }
        const r = Route.route(paths);
        if (!r.candidates.length) {
            wrap.appendChild(ui().div('field-hint', T('hub.noTool', { exts: r.exts.join('、') || '?' })));
            return wrap;
        }
        for (const id of r.candidates.slice(0, 6)) {
            const tool = window.Registry && window.Registry.get(id);
            const label = tool ? (window.TN ? window.TN(tool) : (tool.name || id)) : id;
            wrap.appendChild(ui().btn(label, 'btn-secondary', () => {
                /* 用户点的就是这个按钮，必须直接打开这个工具。原来多候选时无论
                 * 点哪个都调 showPicker 再弹一遍选择面板，按钮形同虚设。 */
                const DO = window.DropOpen;
                if (!DO || !DO.openWithTool) {
                    ui().toast(T('hub.routeUnavailable'), 'warn');
                    return;
                }
                close();
                DO.openWithTool(id, paths, r);
            }, 'external'));
        }
        return wrap;
    }
    /* ---------- 结果暂存 ---------- */
    function normalizeResultItem(item) {
        const isObj = typeof item === 'object' && item !== null;
        const obj = (isObj ? item : {});
        return {
            text: typeof item === 'string' ? item : String(obj.text || ''),
            path: isObj ? String(obj.path || '') : '',
            dataUrl: isObj ? String(obj.dataUrl || '') : '',
            imageSize: (isObj && obj.imageSize) ? obj.imageSize : null,
            label: (isObj && obj.label) ? String(obj.label) : '',
        };
    }
    function pushResult(item) {
        if (!item)
            return false;
        const norm = normalizeResultItem(item);
        if (!norm.text && !norm.path && !norm.dataUrl)
            return false;
        if (norm.text.length > MAX_INPUT_BYTES || norm.dataUrl.length > MAX_RESULT_IMAGE_CHARS)
            return false;
        results.unshift({
            id: 'r' + Date.now() + Math.random().toString(16).slice(2, 6),
            label: norm.label || T('hub.untitledResult'),
            text: norm.text,
            path: norm.path,
            dataUrl: norm.dataUrl,
            imageSize: norm.imageSize,
            at: Date.now(),
        });
        results = results.slice(0, MAX_RESULTS);
        paintResults();
        return true;
    }
    function paintResults() {
        if (!resultListEl)
            return;
        resultListEl.innerHTML = '';
        if (!results.length) {
            resultListEl.appendChild(ui().div('jt-empty', T('hub.noResults')));
            return;
        }
        for (const r of results) {
            const row = ui().div('input-hub-result');
            const head = ui().div('input-hub-result-head', ui().div('input-hub-result-name', r.label), ui().div('field-hint', new Date(r.at).toLocaleTimeString()));
            row.appendChild(head);
            if (r.dataUrl) {
                const im = document.createElement('img');
                im.src = r.dataUrl;
                im.className = 'input-hub-thumb input-hub-result-thumb';
                row.appendChild(im);
            }
            else {
                const preview = r.path || r.text.slice(0, 240) + (r.text.length > 240 ? '…' : '');
                row.appendChild(ui().div('input-hub-result-text mono', preview));
            }
            const actions = ui().div('input-hub-result-actions');
            if (r.path) {
                actions.appendChild(ui().btn(T('hub.openPath'), 'btn-sm btn-text', async () => {
                    try {
                        await window.api.invoke(window.Channels.CHANNELS.FS.SHOW_ITEM, r.path);
                    }
                    catch (e) { }
                }, 'folder'));
            }
            else if (r.dataUrl) {
                actions.appendChild(ui().btn(T('hub.sendToTool'), 'btn-sm btn-text', () => {
                    close();
                    const clip = { text: '', isImage: true, dataUrl: r.dataUrl, imageSize: r.imageSize || null };
                    const analysis = window.ClipAnalyze && window.ClipAnalyze.analyze(clip);
                    const first = analysis && analysis.actions && analysis.actions[0];
                    if (first && window.ClipActions)
                        window.ClipActions.runAction(first, clip, analysis);
                }, 'arrow-right'));
            }
            else {
                actions.appendChild(ui().btn(T('hub.copy'), 'btn-sm btn-text', async () => {
                    try {
                        await window.api.invoke(window.Channels.CHANNELS.CLIP.WRITE_TEXT, r.text);
                        ui().toast(T('hub.copied'), 'success', 1500);
                    }
                    catch (e) { }
                }, 'copy'));
                actions.appendChild(ui().btn(T('hub.sendToTool'), 'btn-sm btn-text', () => {
                    close();
                    const clip = { text: r.text, isImage: false };
                    const analysis = window.ClipAnalyze && window.ClipAnalyze.analyze(clip);
                    const first = analysis && analysis.actions && analysis.actions[0];
                    if (first && window.ClipActions)
                        window.ClipActions.runAction(first, clip, analysis);
                }, 'arrow-right'));
            }
            actions.appendChild(ui().btn(T('hub.remove'), 'btn-sm btn-text', () => {
                results = results.filter((x) => x.id !== r.id);
                paintResults();
            }, 'trash'));
            row.appendChild(actions);
            resultListEl.appendChild(row);
        }
    }
    /* ---------- 面板 ---------- */
    function open() {
        if (modal) {
            close();
            return;
        }
        const gen = ++hubGen;
        const body = document.createElement('div');
        body.className = 'input-hub';
        body.setAttribute('tabindex', '0');
        body.appendChild(ui().div('field-hint', T('hub.intro')));
        inputEl = ui().div('input-hub-input');
        body.appendChild(inputEl);
        paintInput();
        const resultHead = ui().div('input-hub-section-head');
        resultHead.appendChild(ui().div('input-hub-section-title', T('hub.results')));
        resultHead.appendChild(ui().btn(T('hub.collectClipboard'), 'btn-sm btn-text', async () => {
            const CA = window.ClipActions;
            if (!CA || !CA.readClipboard)
                return;
            const myGen = hubGen;
            try {
                const clip = await CA.readClipboard();
                if (myGen !== hubGen)
                    return;
                if (!clip) {
                    ui().toast(T('hub.clipboardEmpty'), 'info');
                    return;
                }
                if (clip.isImage) {
                    /* 剪贴板是图片：原来以 text:'' 调 pushResult 直接返回 false，
                     * 点按钮完全没反应。现在图片结果也能暂存（带缩略图，可送去工具）。 */
                    if (!clip.dataUrl) {
                        ui().toast(T('hub.clipboardEmpty'), 'info');
                        return;
                    }
                    const ok = pushResult({ label: T('hub.clipboardResult'), dataUrl: clip.dataUrl, imageSize: clip.imageSize || null });
                    if (!ok)
                        ui().toast(T('hub.imageTooLarge', { mb: Math.round(MAX_IMAGE_BYTES / 1048576) }), 'warn', 4200);
                    return;
                }
                if (!pushResult({ label: T('hub.clipboardResult'), text: String(clip.text || '') })) {
                    ui().toast(T('hub.clipboardEmpty'), 'info');
                }
            }
            catch (e) { }
        }, 'clipboard'));
        body.appendChild(resultHead);
        resultListEl = ui().div('input-hub-results');
        body.appendChild(resultListEl);
        paintResults();
        /* 粘贴：文本/图片/文件都接。stopPropagation 防止粘贴到工具页的输入框。 */
        body.addEventListener('paste', async (e) => {
            const dt = e.clipboardData;
            if (!dt)
                return;
            let files = (dt.files && dt.files.length) ? [...dt.files] : [];
            /* 部分来源（网页富文本里的图片）只出现在 items 里，Files 为空。 */
            if (!files.length && dt.items && dt.items.length) {
                for (const it of [...dt.items]) {
                    if (it && it.kind === 'file' && typeof it.getAsFile === 'function') {
                        const f = it.getAsFile();
                        if (f)
                            files.push(f);
                    }
                }
            }
            if (files.length) {
                e.preventDefault();
                await takeFiles(files);
                return;
            }
            const text = dt.getData('text/plain');
            if (text && text.trim()) {
                e.preventDefault();
                setCurrent({ kind: 'text', text });
            }
        });
        body.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                close();
            }
        });
        modal = ui().modal({
            title: T('hub.title'),
            width: 640,
            body,
            onClose: () => { hubGen++; modal = null; },
            foot: [ui().btn(T('common.close'), 'btn-secondary', () => close())],
        });
        setTimeout(() => { try {
            body.focus();
        }
        catch (e) { } }, 0);
        /* 打开时先看一眼剪贴板：多数用户是"复制完才点进来"。
         * 剪贴板为空就保持拖拽/选择文件的引导，不弹错误。 */
        readClipboard({ onlyIfEmpty: true, quiet: true, gen });
    }
    function mount(host) {
        if (!host || !window.ui)
            return;
        /* 切语言会整壳重建：旧按钮随旧壳销毁，这里必须能在新宿主上重建，
         * 不能用一个全局标记把自己永久锁死。 */
        if (hubBtn && hubBtn.parentElement === host)
            return;
        if (hubBtn && hubBtn.parentElement)
            hubBtn.remove();
        const b = window.ui.h('button', { class: 'tb-btn', title: T('hub.title') }, window.ui.icon('layers', 'icon-lg'));
        b.addEventListener('click', open);
        hubBtn = b;
        if (typeof host.insertBefore === 'function' && host.firstChild)
            host.insertBefore(b, host.firstChild);
        else
            host.appendChild(b);
    }
    window.InputHub = { open, close, pushResult, mount };
})();
