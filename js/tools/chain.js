/* 工具链：把多个文件操作串成一条流水线，一键跑完（TypeScript 源）。 */
(function () {
    const T = (zh, vars) => (typeof TT === 'function' ? TT('chain', zh, vars) : zh);
    const Channels = window.Channels;
    const { div, h, btn, toast } = window.ui;
    const { invoke } = window.api;
    const { register } = window.Registry;
    class ChainStopped extends Error {
        isChainStop = true;
        constructor() { super(T('已停止')); }
    }
    function checkStop(ctx) {
        if (ctx && ctx.shouldStop && ctx.shouldStop())
            throw new ChainStopped();
    }
    const OPERATIONS = [
        {
            id: 'compress-image',
            name: T('图片压缩'),
            desc: T('按质量重新编码（JPG/PNG/WebP），输出到同目录'),
            params: [{ key: 'quality', label: T('质量 1-100'), type: 'number', value: 80, min: 10, max: 100 }],
            accepts: /\.(jpe?g|png|webp|bmp)$/i,
            async run(ctx) {
                const q = Math.max(10, Math.min(100, Number(ctx.params.quality) || 80)) / 100;
                const out = [];
                for (let i = 0; i < ctx.files.length; i++) {
                    const p = ctx.files[i];
                    checkStop(ctx);
                    ctx.onProgress(i, ctx.files.length, T('压缩 ') + baseName(p));
                    const r = await invoke(Channels.CHANNELS.FS.READ_FILE_B64, p);
                    const buf = 'data:image/' + guessMime(p) + ';base64,' + r.b64;
                    const img = await loadImg(buf);
                    const ext = (p.match(/\.([^.\\/]+)$/) || [])[1] || 'png';
                    const mime = /^jpe?g$/i.test(ext) ? 'image/jpeg' : /^webp$/i.test(ext) ? 'image/webp' : 'image/png';
                    const [iw, ih] = guardCanvasSize(img, baseName(p));
                    const canvas = document.createElement('canvas');
                    canvas.width = iw;
                    canvas.height = ih;
                    const c2d = window.Canvas2d.get(canvas);
                    if (mime === 'image/jpeg') {
                        c2d.fillStyle = '#fff';
                        c2d.fillRect(0, 0, canvas.width, canvas.height);
                    }
                    c2d.drawImage(img, 0, 0);
                    const du = canvas.toDataURL(mime, q);
                    const outExt = /^bmp$/i.test(ext) ? '.png' : ((p.match(/(\.[^.\\/]+)$/) || ['.png'])[0]);
                    const outPath = await invoke(Channels.CHANNELS.FS.UNIQUE_PATH, p.replace(/(\.[^.\\/]+)$/, '-min' + outExt));
                    await invoke(Channels.CHANNELS.FS.WRITE_FILE_B64, outPath, du.split(',')[1]);
                    out.push(outPath);
                }
                ctx.onProgress(ctx.files.length, ctx.files.length, T('完成'));
                return { files: out, note: out.length + T(' 个图片已压缩（质量 ') + Math.round(q * 100) + '）' };
            },
        },
        {
            id: 'zip',
            name: T('打包 ZIP'),
            desc: T('把这一批文件打成一个 ZIP'),
            params: [{ key: 'name', label: T('包名（留空自动）'), type: 'text', value: '' }],
            async run(ctx) {
                const first = ctx.files[0];
                const dir = first ? window.PathText.dirname(first) : '';
                const name = String(ctx.params.name || '').trim() || 'bundle';
                const safeName = name.replace(/[\\/:*?"<>|]/g, '_').replace(/^\.+$/, '_') || 'bundle';
                const outZip = await invoke(Channels.CHANNELS.FS.UNIQUE_PATH, dir + '/' + safeName + '.zip');
                await invoke(Channels.CHANNELS.ZIP.COMPRESS, ctx.files, outZip);
                return { files: [outZip], note: ctx.files.length + T(' 个文件已打包') };
            },
        },
        {
            id: 'unzip',
            name: T('解压'),
            desc: T('把这一批压缩包解到同目录'),
            async run(ctx) {
                const out = [];
                for (let i = 0; i < ctx.files.length; i++) {
                    const p = ctx.files[i];
                    checkStop(ctx);
                    ctx.onProgress(i, ctx.files.length, T('解压 ') + baseName(p));
                    const outDir = await invoke(Channels.CHANNELS.FS.UNIQUE_PATH, p.replace(/\.[^.\\/]+$/, ''));
                    await invoke(Channels.CHANNELS.ZIP.EXTRACT, p, outDir);
                    out.push(outDir);
                }
                return { files: out, note: out.length + T(' 个包已解压') };
            },
        },
        {
            id: 'hash',
            name: T('计算哈希'),
            desc: T('对每个文件算 SHA-256（结果写进报告）'),
            async run(ctx) {
                const extras = [];
                let done = 0;
                for (const p of ctx.files) {
                    let line = '';
                    checkStop(ctx);
                    try {
                        const r = await invoke(Channels.CHANNELS.FS.HASH_FILE_MULTI, p, ['sha256']);
                        const hex = (r && r.hex && r.hex.sha256) || '';
                        if (hex) {
                            line = baseName(p) + '  ' + hex;
                            done++;
                        }
                    }
                    catch (e) { /* 单个文件读不了不影响整批 */ }
                    extras.push(line);
                }
                return {
                    files: ctx.files.slice(),
                    note: done ? T('已算 ') + done + T(' 个 SHA-256') : T('哈希完成'),
                    extras,
                };
            },
        },
        {
            id: 'rename-seq',
            name: T('批量重命名'),
            desc: T('按 前缀-序号 重命名（保留扩展名）'),
            params: [
                { key: 'prefix', label: T('前缀'), type: 'text', value: 'file' },
                { key: 'start', label: T('起始序号'), type: 'number', value: 1, min: 0 },
            ],
            async run(ctx) {
                const prefix = String(ctx.params.prefix || 'file');
                const startRaw = Number(ctx.params.start);
                let n = Number.isFinite(startRaw) && String(ctx.params.start == null ? '' : ctx.params.start).trim() !== ''
                    ? Math.max(0, Math.round(startRaw)) : 1;
                const out = [];
                for (const p of ctx.files) {
                    checkStop(ctx);
                    const ext = (p.match(/\.[^.\\/]+$/) || [''])[0];
                    const dir = window.PathText.dirname(p);
                    const target = dir + '/' + prefix + '-' + String(n).padStart(3, '0') + ext;
                    const uniq = await invoke(Channels.CHANNELS.FS.UNIQUE_PATH, target);
                    await invoke(Channels.CHANNELS.FS.RENAME, p, uniq);
                    out.push(uniq);
                    n++;
                }
                return { files: out, note: out.length + T(' 个文件已重命名') };
            },
        },
        {
            id: 'to-pdf',
            name: T('图片转 PDF'),
            desc: T('把这一批图片合成一个 PDF（pdf-lib 本地，webp/bmp 先转 PNG）'),
            async run(ctx) {
                const imgs = ctx.files.filter((p) => /\.(jpe?g|png|webp|bmp)$/i.test(p));
                if (!imgs.length)
                    throw new Error(T('这一批里没有图片'));
                const win = window;
                try {
                    if (win.Vendor)
                        await win.Vendor.ensure('pdf-lib');
                }
                catch (e) {
                    throw new Error(T('pdf-lib 加载失败：') + window.api.errText(e));
                }
                const PDFLib = win.PDFLib;
                if (!PDFLib)
                    throw new Error(T('pdf-lib 未加载'));
                const doc = await PDFLib.PDFDocument.create();
                for (let i = 0; i < imgs.length; i++) {
                    const p = imgs[i];
                    ctx.onProgress(i, imgs.length, T('合页 ') + baseName(p));
                    const r = await invoke(Channels.CHANNELS.FS.READ_FILE_B64, p);
                    const ext = ((p.match(/\.([^.\\/]+)$/) || [])[1] || '').toLowerCase();
                    let bytes;
                    if (ext === 'jpg' || ext === 'jpeg' || ext === 'png') {
                        bytes = Uint8Array.from(atob(r.b64), (c) => c.charCodeAt(0));
                    }
                    else {
                        const img = await loadImg('data:image/' + guessMime(p) + ';base64,' + r.b64);
                        const [cw, ch] = guardCanvasSize(img, baseName(p));
                        const canvas = document.createElement('canvas');
                        canvas.width = cw;
                        canvas.height = ch;
                        window.Canvas2d.get(canvas).drawImage(img, 0, 0);
                        bytes = Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]), (c) => c.charCodeAt(0));
                    }
                    const emb = (ext === 'jpg' || ext === 'jpeg') ? await doc.embedJpg(bytes) : await doc.embedPng(bytes);
                    const page = doc.addPage([emb.width, emb.height]);
                    page.drawImage(emb, { x: 0, y: 0, width: emb.width, height: emb.height });
                }
                const outBytes = await doc.save();
                const dir = window.PathText.dirname(imgs[0]);
                const outPath = await invoke(Channels.CHANNELS.FS.UNIQUE_PATH, dir + '/chain-images.pdf');
                let bin = '';
                const chunk = 0x8000;
                for (let i = 0; i < outBytes.length; i += chunk)
                    bin += String.fromCharCode.apply(null, Array.from(outBytes.subarray(i, i + chunk)));
                await invoke(Channels.CHANNELS.FS.WRITE_FILE_B64, outPath, btoa(bin));
                ctx.onProgress(imgs.length, imgs.length, T('完成'));
                return { files: [outPath], note: imgs.length + T(' 张图片已合成一个 PDF') };
            },
        },
    ];
    const OP_BY_ID = new Map(OPERATIONS.map((o) => [o.id, o]));
    function baseName(p) { return String(p || '').replace(/^.*[\\/]/, ''); }
    function guardCanvasSize(img, label) {
        const iw = Math.max(1, img.naturalWidth || 1);
        const ih = Math.max(1, img.naturalHeight || 1);
        if (iw > 32767 || ih > 32767 || iw * ih > 268435456) {
            throw new Error(T('图片 {v0} 尺寸 {v1}×{v2} 过大（单边上限 32767，面积上限 2.68 亿像素）', { v0: label, v1: iw, v2: ih }));
        }
        return [iw, ih];
    }
    function guessMime(p) {
        const ext = (String(p).match(/\.([^.\\/]+)$/) || [])[1] || '';
        const m = { jpg: 'jpeg', jpeg: 'jpeg', png: 'png', webp: 'webp', bmp: 'bmp', gif: 'gif' };
        return m[ext.toLowerCase()] || 'png';
    }
    function loadImg(src) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error(T('图片无法解码')));
            img.src = src;
        });
    }
    const STORE_KEY = 'settings.chains';
    let saveQueue = Promise.resolve(true);
    async function loadChains() {
        try {
            const v = await invoke(Channels.CHANNELS.STORE.GET, STORE_KEY, []);
            return Array.isArray(v) ? v : [];
        }
        catch (e) {
            return [];
        }
    }
    async function saveChains(list) {
        let snapshot;
        try {
            snapshot = JSON.parse(JSON.stringify(list));
        }
        catch (e) {
            snapshot = list;
        }
        const run = saveQueue.then(async () => {
            try {
                await invoke(Channels.CHANNELS.STORE.SET, STORE_KEY, snapshot);
                return true;
            }
            catch (e) {
                toast(T('保存工具链失败：') + window.api.errText(e), 'error');
                return false;
            }
        });
        saveQueue = run.catch(() => false);
        return run;
    }
    function aliveOutputs(state) {
        return state.filter((s) => !s.failed && !s.merged).map((s) => s.cur);
    }
    function assignStepOutputs(state, alive, op, res, inputs, onProgress, stepNo, totalSteps) {
        const outFiles = (res && res.files) || inputs;
        if (!outFiles.length) {
            alive.forEach((s) => { s.failed = op.name + T('：没有产出文件'); });
            return false;
        }
        if (outFiles.length === inputs.length) {
            alive.forEach((s, i) => { s.cur = outFiles[i]; s.doneSteps++; });
        }
        else {
            alive.forEach((s, i) => {
                if (i === 0) {
                    s.cur = outFiles[0];
                    s.doneSteps++;
                }
                else {
                    s.doneSteps++;
                    s.merged = true;
                    s.mergedInto = outFiles[0];
                }
            });
        }
        if (res && Array.isArray(res.extras) && res.extras.length === inputs.length) {
            alive.forEach((s, i) => {
                if (res.extras && res.extras[i])
                    s.extras = (s.extras || []).concat(res.extras[i]);
            });
        }
        if (res && res.note && onProgress)
            onProgress({ step: stepNo, totalSteps, label: res.note });
        return true;
    }
    async function invokeChainStep(op, inputs, chain, shouldStop, onProgress, stepNo, totalSteps) {
        try {
            const res = await op.run({
                files: inputs,
                params: chain.params && chain.params[op.id] ? chain.params[op.id] : {},
                shouldStop,
                onProgress: (d, t2, label) => onProgress && onProgress({
                    step: stepNo, totalSteps, label: label || op.name, subDone: d, subTotal: t2,
                }),
            });
            return { res };
        }
        catch (e) {
            if (e && e.isChainStop)
                return { canceled: true, stoppedAt: op.name };
            return { error: e };
        }
    }
    async function runChain(chain, files, onProgress, shouldStop) {
        const steps = (chain.steps || []).map((id) => OP_BY_ID.get(id)).filter((op) => Boolean(op));
        if (!steps.length)
            throw new Error(T('这条工具链没有可用步骤'));
        const state = files.map((p) => ({ orig: p, cur: p, failed: null, doneSteps: 0 }));
        let cur = state.map((s) => s.cur);
        for (let si = 0; si < steps.length; si++) {
            if (shouldStop && shouldStop())
                return { state, outputs: cur, canceled: true };
            const op = steps[si];
            const alive = state.filter((s) => !s.failed && !s.merged);
            if (!alive.length)
                break;
            const inputs = alive.map((s) => s.cur);
            if (onProgress)
                onProgress({ step: si + 1, totalSteps: steps.length, label: op.name, files: inputs.length });
            const out = await invokeChainStep(op, inputs, chain, shouldStop, onProgress, si + 1, steps.length);
            if (out.canceled)
                return { state, outputs: cur, canceled: true, stoppedAt: out.stoppedAt };
            if (out.error) {
                const e = out.error;
                alive.forEach((s) => { s.failed = op.name + '：' + (window.api.errText(e)); });
                if (si === 0)
                    throw e;
                break;
            }
            if (!assignStepOutputs(state, alive, op, out.res, inputs, onProgress, si + 1, steps.length))
                break;
            cur = aliveOutputs(state);
        }
        return { state, outputs: cur };
    }
    window.ChainEngine = { OPERATIONS, OP_BY_ID, loadChains, saveChains, runChain };
    register({
        i18n: true,
        id: 'tool-chain', name: '工具链', nameEn: 'Tool Chain', module: 'dev', icon: 'link',
        desc: '把多个文件操作串成流水线，一键批量跑完并出报告',
        descEn: 'Chain file operations into a pipeline and run them in one click',
        keywords: ['工具链', 'chain', '流水线', 'pipeline', '批处理', '批量', 'batch', '编排'],
        render(page) {
            let chains = [];
            let selected = -1;
            let files = [];
            let running = false;
            let chainRunSeq = 0;
            let loadSeq = 0;
            let initDone = null;
            const lcchain = window.PageLifecycle
                ? window.PageLifecycle.create('chain', {
                    onLeave() {
                        try {
                            progressLine.textContent = '';
                        }
                        catch (e) { /* ignore */ }
                    },
                })
                : null;
            if (lcchain) {
                window.App.onCleanup(() => lcchain.leave());
                if (typeof window.App.onEnter === 'function')
                    window.App.onEnter(() => lcchain.enter());
            }
            else {
                window.App.onCleanup(() => {
                    chainRunSeq++;
                    try {
                        progressLine.textContent = '';
                    }
                    catch (e) { /* ignore */ }
                });
            }
            const picker = window.ui.filePicker({
                text: T('拖入文件，或点击选择（这一步的输入）'),
                emptyText: T('还没有选择文件'),
                onChange: (items) => { files = items.map((x) => x.path); paintFileCount(); },
            });
            const listBox = div('chain-list');
            const editorBox = div('');
            const fileCount = div('field-hint', '');
            const reportBox = div('');
            function paintFileCount() {
                fileCount.textContent = files.length ? T('共 ') + files.length + T(' 个文件待处理') : T('还没有选择文件');
            }
            async function reload(keepSel) {
                const my = ++loadSeq;
                const loaded = await loadChains();
                if (my !== loadSeq)
                    return;
                chains = loaded;
                if (keepSel != null && keepSel < chains.length)
                    selected = keepSel;
                else if (selected >= chains.length)
                    selected = chains.length - 1;
                paintList();
                paintEditor();
            }
            function paintList() {
                listBox.innerHTML = '';
                if (!chains.length) {
                    listBox.appendChild(div('field-hint', T('还没有工具链。点下面的「新建」开始。')));
                    return;
                }
                chains.forEach((c, i) => {
                    const row = div('chain-row' + (i === selected ? ' active' : ''));
                    row.appendChild(div('chain-name', c.name || (T('工具链 ') + (i + 1))));
                    row.appendChild(div('chain-steps', (c.steps || []).map((id) => (OP_BY_ID.get(id) || { name: '' }).name || id).join(' → ')));
                    window.ui.makeButtonLike?.(row, T('选择工具链 ') + (c.name || i + 1));
                    row.addEventListener('click', () => { selected = i; paintList(); paintEditor(); });
                    const del = btn(T('删除'), 'btn-sm btn-text', async (e) => {
                        if (e)
                            e.stopPropagation();
                        chains.splice(i, 1);
                        const ok = await saveChains(chains);
                        if (!ok) {
                            await reload();
                            return;
                        }
                        if (selected >= chains.length)
                            selected = chains.length - 1;
                        paintList();
                        paintEditor();
                    });
                    row.appendChild(del);
                    listBox.appendChild(row);
                });
            }
            function paintEditor() {
                editorBox.innerHTML = '';
                if (selected < 0 || !chains[selected]) {
                    editorBox.appendChild(div('field-hint', T('选一条工具链来编辑，或点「新建」。')));
                    return;
                }
                const chain = chains[selected];
                const nameInput = h('input', { class: 'input input-sm', value: chain.name || '', style: { width: '220px' } });
                nameInput.addEventListener('input', () => { chain.name = nameInput.value; saveChains(chains); paintList(); });
                editorBox.appendChild(div('form-row', h('span', { class: 'form-label' }, T('名称')), nameInput));
                const stepBox = div('');
                (chain.steps || []).forEach((id, i) => {
                    const op = OP_BY_ID.get(id);
                    const row = div('chain-step');
                    row.appendChild(div('chain-step-idx', String(i + 1)));
                    row.appendChild(div('chain-step-name', op ? op.name : id + T('（未知操作）')));
                    if (op)
                        row.appendChild(div('chain-step-desc', op.desc));
                    const up = btn('↑', 'btn-sm btn-text', () => {
                        if (i === 0)
                            return;
                        const a = chain.steps;
                        [a[i - 1], a[i]] = [a[i], a[i - 1]];
                        saveChains(chains);
                        paintEditor();
                        paintList();
                    });
                    const down = btn('↓', 'btn-sm btn-text', () => {
                        const a = chain.steps;
                        if (i === a.length - 1)
                            return;
                        [a[i + 1], a[i]] = [a[i], a[i + 1]];
                        saveChains(chains);
                        paintEditor();
                        paintList();
                    });
                    const del = btn('×', 'btn-sm btn-text', () => {
                        chain.steps.splice(i, 1);
                        saveChains(chains);
                        paintEditor();
                        paintList();
                    });
                    row.appendChild(div('chain-step-ops', up, down, del));
                    stepBox.appendChild(row);
                });
                editorBox.appendChild(stepBox);
                const sel = h('select', { class: 'select input-sm' }, ...OPERATIONS.map((o) => h('option', { value: o.id }, o.name + ' — ' + o.desc)));
                const addBtn = btn(T('添加这一步'), 'btn-sm btn-secondary', () => {
                    chain.steps = chain.steps || [];
                    chain.steps.push(sel.value);
                    saveChains(chains);
                    paintEditor();
                    paintList();
                });
                editorBox.appendChild(div('form-row', sel, addBtn));
                const used = [...new Set(chain.steps || [])].map((id) => OP_BY_ID.get(id))
                    .filter((op) => Boolean(op && op.params && op.params.length));
                if (used.length) {
                    chain.params = chain.params || {};
                    editorBox.appendChild(div('card-title', T('参数')));
                    used.forEach((op) => {
                        chain.params[op.id] = chain.params[op.id] || {};
                        (op.params || []).forEach((pdef) => {
                            const cur = chain.params[op.id][pdef.key] != null ? chain.params[op.id][pdef.key] : pdef.value;
                            const inp = h('input', {
                                class: 'input input-sm',
                                type: pdef.type === 'number' ? 'number' : 'text',
                                value: String(cur == null ? '' : cur),
                                style: { width: '120px' },
                            });
                            if (pdef.min != null)
                                inp.min = String(pdef.min);
                            if (pdef.max != null)
                                inp.max = String(pdef.max);
                            inp.addEventListener('input', () => {
                                chain.params[op.id][pdef.key] = pdef.type === 'number' ? Number(inp.value) : inp.value;
                                saveChains(chains);
                            });
                            editorBox.appendChild(div('form-row', h('span', { class: 'form-label' }, op.name + ' · ' + pdef.label), inp));
                        });
                    });
                }
            }
            const progressLine = div('field-hint', '');
            const runBtn = btn(T('开始执行'), 'btn-primary', async () => {
                if (running)
                    return;
                if (selected < 0 || !chains[selected])
                    return toast(T('先选一条工具链'), 'warn');
                if (!files.length)
                    return toast(T('先选择要处理的文件'), 'warn');
                const chain = chains[selected];
                if (!(chain.steps || []).length)
                    return toast(T('这条工具链还没有步骤'), 'warn');
                running = true;
                const runToken = ++chainRunSeq;
                const activeRun = lcchain && lcchain.beginRun ? lcchain.beginRun() : null;
                const isRunStale = () => (activeRun ? activeRun.stale() : (runToken !== chainRunSeq));
                runBtn.disabled = true;
                reportBox.innerHTML = '';
                try {
                    const t0 = Date.now();
                    const rep = await runChain(chain, files.slice(), (p) => {
                        if (isRunStale())
                            return;
                        const sub = p.subTotal ? '（' + p.subDone + '/' + p.subTotal + '）' : '';
                        progressLine.textContent = T('第 ') + p.step + '/' + p.totalSteps + T(' 步：') + p.label + sub;
                    }, isRunStale);
                    if (isRunStale())
                        return;
                    const secs = ((Date.now() - t0) / 1000).toFixed(1);
                    const okCount = rep.state.filter((s) => !s.failed).length;
                    progressLine.textContent = T('完成：') + okCount + '/' + rep.state.length + T(' 个文件成功，耗时 ') + secs + T(' 秒');
                    rep.state.forEach((s) => {
                        const row = div('chain-report-row' + (s.failed ? ' bad' : ''));
                        row.appendChild(div('chain-report-name', baseName(s.orig)));
                        if (s.failed)
                            row.appendChild(div('chain-report-err', '✗ ' + s.failed));
                        else if (s.mergedInto)
                            row.appendChild(div('chain-report-ok', T('✓ 已并入 ') + baseName(s.mergedInto)));
                        else
                            row.appendChild(div('chain-report-ok', '✓ ' + s.cur));
                        if (s.extras && s.extras.length) {
                            for (const line of s.extras) {
                                row.appendChild(div('chain-report-ok mono', { style: { fontSize: '11px', paddingLeft: '8px', userSelect: 'text' } }, line));
                            }
                        }
                        reportBox.appendChild(row);
                    });
                    toast(okCount === rep.state.length ? T('工具链执行完成') : T('完成，但有条目失败'), okCount === rep.state.length ? 'success' : 'warn');
                }
                catch (e) {
                    if (isRunStale())
                        return;
                    progressLine.textContent = '';
                    toast(T('执行失败：') + window.api.errText(e), 'error');
                }
                finally {
                    running = false;
                    runBtn.disabled = false;
                }
            });
            const newBtn = btn(T('新建'), 'btn-sm btn-secondary', async () => {
                if (initDone)
                    await initDone;
                chains.push({ name: T('工具链 ') + (chains.length + 1), steps: [], params: {} });
                selected = chains.length - 1;
                const ok = await saveChains(chains);
                if (!ok) {
                    await reload();
                    return;
                }
                paintList();
                paintEditor();
            });
            page.appendChild(div('card', div('card-title', T('工具链')), div('form-row', newBtn, h('span', { class: 'field-hint' }, T('一条链 = 若干操作按顺序跑，上一步的输出作为下一步的输入'))), listBox));
            page.appendChild(div('card', div('card-title', T('编辑')), editorBox));
            page.appendChild(div('card', div('card-title', T('待处理文件')), picker.el, fileCount));
            page.appendChild(div('card', div('card-title', T('执行')), div('form-row', runBtn, progressLine), reportBox));
            initDone = reload();
        },
    });
})();
