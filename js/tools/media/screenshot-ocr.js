/* 模块：多媒体处理 —— screenshot-ocr（任务 9 从 media.js 拆出，逻辑逐字搬移，未改语义） */
(function () {
    const Channels = window.Channels; // IPC 通道名常量（见 lib/channels.js）
    const { register } = window.Registry;
    /* 【文案已迁到双语】用户可见文字走 T('中文原文')，英文表在 js/tools/i18n.js。
     * 中文模式下 TT 直接返回字面量、不查表 ——「中文零行为改动」是结构上保证的。 */
    const T = (zh, vars) => (typeof TT === 'function' ? TT('screenshotocr', zh, vars) : zh);
    const { escapeHtml, div, btn, toast, copyText, filePicker, progressEl } = window.ui;
    const { invoke } = window.api;
    const Vendor = window.Vendor;
    /* OCR 的超时与失败归因（lib/ocr-guard.js，UMD 挂到 window） */
    const OcrGuard = window.OcrGuard;
    const MOD = 'media';
    register({
        i18n: true,
        id: 'screenshot-ocr', name: '截图 OCR 文字识别', nameEn: 'Screenshot OCR', module: MOD, icon: 'eye',
        desc: '粘贴截图或选择图片，本地识别中英文文字（首次需下载语言包）', descEn: 'Paste a screenshot or pick an image and read the text locally',
        keywords: ['ocr', '识别', '截图', '文字'],
        render(page) {
            const langSel = h('select', { class: 'select input-sm' }, h('option', { value: 'chi_sim+eng' }, T('中文（简体）+ 英文')), h('option', { value: 'chi_sim' }, T('仅中文（简体）')), h('option', { value: 'eng' }, T('仅英文')));
            const preview = h('div', { style: { minHeight: '100px', display: 'flex', justifyContent: 'center' } });
            const status = h('div', { class: 'field-hint' }, '');
            const prog = progressEl();
            prog.hide();
            const result = h('textarea', { class: 'pane-ta', placeholder: T('识别结果将显示在这里，可直接编辑…'), style: { minHeight: '180px' } });
            let currentImg = null;
            /* 两条来源要分清，否则会无限递归：
             *   ① 用户拖入/选择文件 -> picker.onChange -> handleFile 加载图片
             *   ② 剪贴板/贴图/OCR 直达 -> fromBlob -> showInList 只登记条目
             * selfUpdating 标记「这次列表变化是我自己登记的」，不再触发加载。 */
            let selfUpdating = false;
            function showInList(pathOrName, virtual) {
                selfUpdating = true;
                try {
                    picker.clear();
                    picker.list.add([{ path: pathOrName, name: pathOrName, virtual: !!virtual }]);
                }
                finally {
                    selfUpdating = false;
                }
            }
            /* 截图标注/托盘 OCR 直达的临时图不在渲染开头抢跑消费：页面可能已保活在后台，
             * 走 restoreKeepAliveView 回来时不会重新执行 render()，只在开头读一次会让这次 OCR
             * 静默丢失、临时文件泄漏。统一交给 consumePendingOcr，由初始渲染与 onEnter 两处触发。 */
            /* 【OCR 必须带超时 —— 否则失败时界面永久停在T('初始化…')】
             * tesseract.js 的 recognize 返回的 promise 在某些失败路径上**永不 settle**：
             *   · wasm 编译被 CSP 拒绝（抛出发生在 blob worker 内部，不一定回传）
             *   · 语言包下载被网络/安全软件拦在半路
             * 实测：CSP 不允许 wasm 时，recognize 20 秒内既不 resolve 也不 reject，
             * 进度条不动、状态行停在「初始化 OCR 引擎…」，用户只能干等 ——
             * 他看到的是T('很慢')，不是T('坏了')，所以不会想到去报告。
             * 超时逻辑与归因文案在 lib/ocr-guard.js（两个 OCR 工具共用一份）。 */
            const OCR_TIMEOUT_MS = OcrGuard.DEFAULT_TIMEOUT_MS;
            let ocrBusy = false;
            let ocrRunSeq = 0;
            let ocrWorker = null;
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
            /* 【统一作废本轮 OCR】换图、清空、离页时都必须走这里：
             * 递增序号让旧结果失效，并 terminate 正在跑的 worker（Tesseract.recognize
             * 是便捷封装，拿不到 worker，超时/离页后旧 worker 还会继续占着 CPU）。 */
            function cancelOcr() {
                ocrRunSeq++;
                ocrBusy = false;
                const w = ocrWorker;
                ocrWorker = null;
                terminateWorker(w);
            }
            async function ensureOcrEngine(startGen) {
                /* Tesseract 的 worker/core 很重，不在首屏加载；真正识别前按需取。
                 * 失败时给出“引擎加载失败”，不要误报成图片识别失败。 */
                if (!window.Tesseract && Vendor) {
                    try {
                        await Vendor.ensure('tesseract');
                    }
                    catch (e) {
                        if (startGen === ocrRunSeq && !pageGone)
                            toast(T('OCR 引擎加载失败：') + window.api.errText(e), 'error');
                        return false;
                    }
                }
                if (pageGone || startGen !== ocrRunSeq)
                    return false;
                if (!window.Tesseract) {
                    toast(T('OCR 引擎未加载，请重启应用'), 'error');
                    return false;
                }
                return true;
            }
            function makeOcrLogger(myOcr) {
                return (m) => {
                    if (myOcr !== ocrRunSeq)
                        return;
                    if (m.progress != null) {
                        status.textContent = (m.status || T('处理中')) + ' ' + (m.progress * 100).toFixed(0) + '%';
                        prog.set(m.progress * 100);
                    }
                };
            }
            async function startGuardedOcrWorker(myOcr, lang) {
                /* 【不用 Tesseract.recognize 便捷封装】它在内部 createWorker 并在
                 * worker.recognize() 的 finally 才 terminate；外层超时/离页时拿不到
                 * worker，旧任务会继续跑。这里显式持有 worker，超时、换图、离页都能杀。 */
                const workerPromise = window.Tesseract.createWorker(lang, 1, {
                    workerPath: 'node_modules/tesseract.js/dist/worker.min.js',
                    corePath: 'node_modules/tesseract.js-core',
                    logger: makeOcrLogger(myOcr)
                });
                try {
                    return await OcrGuard.withTimeout(workerPromise, OCR_TIMEOUT_MS);
                }
                catch (e) {
                    /* createWorker 超时后底层仍可能晚到：到了就立刻终止，别留孤儿。 */
                    workerPromise.then((x) => { if (x && x !== ocrWorker)
                        terminateWorker(x); }).catch(() => { });
                    throw e;
                }
            }
            async function recognize() {
                if (!currentImg)
                    return toast(T('请先提供图片'), 'warn');
                /* 引擎按需加载期间用户可能换图、清空或离页：cancelOcr 已递增序号，
                 * 加载晚到后不能再起 worker 或弹跨页提示。 */
                const startGen = ocrRunSeq;
                if (!(await ensureOcrEngine(startGen)))
                    return;
                /* 【防重入】识别一次要起 worker + 可能下载语言包（几十秒到几分钟）。
                 * 引擎没加载完之前按钮一直可点，连点两下会各自起一个 worker，
                 * 两份进度写进同一条状态行，而 Tesseract 的 worker 还都占着内存。 */
                if (ocrBusy)
                    return toast(T('上一次识别还没结束'), 'warn', 2000);
                ocrBusy = true;
                const myOcr = ++ocrRunSeq;
                const img = currentImg;
                result.value = '';
                prog.show();
                status.textContent = T('初始化 OCR 引擎（首次识别需下载语言包，请耐心等待）…');
                let w = null;
                try {
                    w = await startGuardedOcrWorker(myOcr, langSel.value);
                    if (myOcr !== ocrRunSeq) {
                        terminateWorker(w);
                        return;
                    }
                    ocrWorker = w;
                    const r = await OcrGuard.withTimeout(w.recognize(img), OCR_TIMEOUT_MS);
                    /* 离开页面/换图后旧 worker 可能才返回：此刻页面已可能被复用。 */
                    if (myOcr !== ocrRunSeq)
                        return;
                    result.value = (r.data.text || '').trim();
                    status.textContent = T('✓ 识别完成（置信度 {c}%）', { c: (r.data.confidence || 0).toFixed(0) });
                    prog.hide();
                    toast(T('识别完成'), 'success');
                }
                catch (e) {
                    if (myOcr !== ocrRunSeq)
                        return;
                    prog.hide();
                    /* 按错误类型给可操作的说明，而不是把原始报错甩给用户：
                     * 最常见的是引擎起不来（wasm/语言包），那时T('再试一次')没用，
                     * 得告诉他是哪一环断的。 */
                    const reason = OcrGuard.failReason(e);
                    status.innerHTML = `<span class="status-err">✗ ${escapeHtml(reason)}</span>`;
                    toast(T('识别失败：') + reason, 'error');
                }
                finally {
                    /* 旧轮 finally 不能把复用页面里新一轮的 busy 清掉。 */
                    if (ocrWorker === w)
                        ocrWorker = null;
                    terminateWorker(w);
                    if (myOcr === ocrRunSeq) {
                        ocrBusy = false;
                        ocrRunSeq++;
                    }
                }
            }
            /* objectURL 收口：img 挂的是 URL，blob 几 MB 时（全屏截图）
             * 不释放就是持续占用。进函数先释放上一次的。 */
            let lastObjUrl = null;
            const dropLastUrl = () => { if (lastObjUrl) {
                URL.revokeObjectURL(lastObjUrl);
                lastObjUrl = null;
            } };
            let loadSeq = 0;
            /* 页面是否已经切走：选图对话框/剪贴板读取可能晚于 cleanup 返回，
             * 用这个同步门挡住“页面已复用才把旧 blob 写进预览”。 */
            let pageGone = false;
            /* 清掉“当前图片 + 旧结果 + 旧状态”三件套。离页、清空 picker、
             * 换图读盘前都调用，避免空白预览却还能识别/复制上一张的结果。 */
            function clearImageState() {
                currentImg = null;
                preview.innerHTML = '';
                dropLastUrl();
                result.value = '';
                status.textContent = '';
                status.style.color = '';
                prog.hide();
            }
            /* 【离开页面必须释放 blob URL】预览图用的是 URL.createObjectURL，
             * 全屏截图能有几 MB。原来没有任何收口：进过这个工具页、看过多张图，
             * 那些 blob 会一直被 URL 表引用着（只有 Chrome 主动 GC 才回收），
             * 而 blob 是整块内存，不是小字符串。本页保活复用时也只需保留当前那张。
             * 同时作废在飞的 OCR 与选图：旧 worker / 旧读图返回后不能再写复用页面。 */
            const pendingOcr = OcrGuard.createPending({
                invoke: (ch, p) => invoke(ch, p), deleteChannel: Channels.CHANNELS.FS.OWN_DELETE,
                isPageGone: () => pageGone, isConnected: () => !!page && page.isConnected,
                nextSeq: () => ++loadSeq, currentSeq: () => loadSeq,
                open: (p) => handleFile(p), onError: (e) => toast(window.api.errText(e), 'error'),
            });
            const consumePendingOcrHook = () => pendingOcr.consume(0);
            window.__heheOcrConsume = consumePendingOcrHook;
            const lcLeave = () => { pendingOcr.drop(true); pageGone = true; if (window.__heheOcrConsume === consumePendingOcrHook)
                window.__heheOcrConsume = null; cancelOcr(); loadSeq++; clearImageState(); };
            const lcEnter = () => { pageGone = false; window.__heheOcrConsume = consumePendingOcrHook; pendingOcr.consume(0); };
            const lc = window.registerPageLifecycle ? window.registerPageLifecycle('screenshot-ocr', { onLeave: lcLeave, onEnter: lcEnter }) : null;
            if (!lc && window.App && App.onCleanup)
                App.onCleanup(lcLeave);
            if (!lc && window.App && App.onEnter)
                App.onEnter(lcEnter);
            async function fromBlob(blob, label) {
                if (pageGone)
                    return;
                pendingOcr.drop(false);
                ++loadSeq;
                /* 换图就作废在飞的识别：旧 worker 不能把上一张的文字写进新图的结果框。
                 * 同时解开 busy，否则旧 finally 因序号过期不归位，用户会一直被告知“上一次识别还没结束”。 */
                cancelOcr();
                result.value = '';
                status.textContent = '';
                prog.hide();
                currentImg = blob;
                preview.innerHTML = '';
                dropLastUrl();
                lastObjUrl = URL.createObjectURL(blob);
                preview.appendChild(h('img', { src: lastObjUrl, style: { maxWidth: '100%', maxHeight: '240px', borderRadius: '8px' } }));
                showInList(label || T('剪贴板图片'), true);
            }
            async function handleFile(pathArg, blob) {
                if (pageGone)
                    return;
                pendingOcr.drop(false);
                /* 读盘/换图从第一毫秒就作废旧图和旧 OCR：不能等 fromBlob
                 * 才递增，否则读盘这几百毫秒里旧 OCR 仍会把上一张的文字写回结果框。 */
                cancelOcr();
                clearImageState();
                const my = ++loadSeq;
                if (blob)
                    return fromBlob(blob);
                let r;
                try {
                    r = await invoke(Channels.CHANNELS.FS.READ_FILE_B64, pathArg);
                }
                catch (e) {
                    /* 读盘失败如果发生在切页之后，调用方的 toast 不能再弹到复用页面。 */
                    if (my !== loadSeq || pageGone)
                        return;
                    throw e;
                }
                if (my !== loadSeq)
                    return; // 旧图晚到，别再顶掉新图（R24-35）
                const bin = Uint8Array.from(atob(r.b64), c => c.charCodeAt(0));
                const ext = pathArg.toLowerCase().split('.').pop();
                const type = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp'
                    : ext === 'bmp' ? 'image/bmp' : ext === 'gif' ? 'image/gif' : 'image/jpeg';
                await fromBlob(new Blob([bin], { type }), pathArg);
            }
            const picker = filePicker({
                text: T('拖入或选择图片（PNG/JPG）'),
                single: true,
                filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'bmp', 'webp'] }],
                onBlob: (file) => fromBlob(file),
                onChange: (items) => {
                    // 单文件槽位：列表里最多一项，换图时 preview 跟着换
                    if (selfUpdating)
                        return; // 自己登记的条目（剪贴板/贴图），图片已经加载好了
                    if (!items.length) {
                        pendingOcr.drop(false);
                        loadSeq++;
                        cancelOcr();
                        clearImageState();
                        return;
                    }
                    const it = items[0];
                    if (it.virtual)
                        return; // 虚拟条目没有磁盘路径，图片也已就位
                    handleFile(it.path).catch((e) => toast(window.api.errText(e), 'error'));
                }
            });
            /* 把当前图片登记到列表里：磁盘文件按真实路径登记，剪贴板图片登记成虚拟条目， */
            /* 让两种来源在界面上看起来完全一样，也都能点「×」移除。 */
            page.addEventListener('paste', async (e) => {
                try {
                    const items = [...(e.clipboardData?.items || [])];
                    const imgItem = items.find(i => i.type && i.type.startsWith('image/'));
                    if (imgItem) {
                        const f = imgItem.getAsFile();
                        if (f) {
                            await fromBlob(f, T('剪贴板图片'));
                            if (!pageGone && page.isConnected)
                                toast(T('已读取剪贴板截图'), 'success', 1200);
                        }
                    }
                }
                catch (err) {
                    toast(window.api.errText(err), 'error');
                }
            });
            const pasteBtn = btn(T('粘贴截图（Win+Shift+S 后点这里）'), 'btn-secondary', async () => {
                const myLoad = ++loadSeq;
                try {
                    const imgData = await invoke(Channels.CHANNELS.CLIP.READ_IMAGE);
                    /* 读剪贴板期间切页：旧图不能写进复用页面。 */
                    if (myLoad !== loadSeq)
                        return;
                    if (!imgData)
                        return toast(T('剪贴板中没有图片'), 'warn');
                    const bin = Uint8Array.from(atob(imgData.split(',')[1]), c => c.charCodeAt(0));
                    await fromBlob(new Blob([bin], { type: 'image/png' }), T('剪贴板图片'));
                }
                catch (e) {
                    if (myLoad === loadSeq)
                        toast(window.api.errText(e), 'error');
                }
            }, 'clipboard');
            page.appendChild(div('card', div('card-title', T('图片')), div('form-row', pasteBtn, ' ', h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('语言')), langSel), picker.el, preview));
            page.appendChild(div('card', div('card-title', T('识别')), div('form-row', btn(T('开始识别'), 'btn-primary', recognize, 'search'), prog.el, status), result, div('form-row', btn(T('复制结果'), 'btn-sm btn-secondary', () => result.value && copyText(result.value)))));
            /* 初始渲染时如果带着待处理截图（来自托盘/截图标注），等页面挂载稳定后消费。
             * 已经保活在后台的页面不会走到这里，改由 onEnter 消费。 */
            if (window.__ocrPendingPath)
                pendingOcr.consume(200);
        }
    });
})();
