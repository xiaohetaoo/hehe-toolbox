/* 模块：办公文档 —— 翻译工具 / Word/Excel ↔ PDF 转换（独立文件，避免单文件过大） */
(function () {
    const Channels = window.Channels;
    const { register } = window.Registry;
    const { escapeHtml, div, btn, toast, copyText, filePicker } = window.ui;
    const { invoke } = window.api;
    const S = window.Status;
    const MOD = 'office';
    const T = (zh, vars) => (typeof TT === 'function' ? TT('office', zh, vars) : zh);
    function officeResultSummary(r) {
        return T('完成（引擎：{v0}）：成功 {v1} / {v2}', { v0: r.engine, v1: r.results.filter(x => x.ok).length, v2: r.results.length });
    }
    function appendOfficeResults(listBox, results) {
        for (const res of results) {
            const row = div('form-row', h('span', { class: 'tag ' + (res.ok ? 'tag-green' : 'tag-red') }, res.ok ? T('✓ 完成') : T('✗ 失败')), h('span', { style: { flex: '1', fontSize: '12px', wordBreak: 'break-all' } }, res.input.split(/[\\/]/).pop()), h('span', { class: 'field-err', style: { fontSize: '11px', maxWidth: '260px' } }, res.err || ''), res.ok ? btn(T('打开'), 'btn-sm btn-text', () => invoke(Channels.CHANNELS.FS.SHOW_ITEM, res.out).catch(() => { })) : '');
            listBox.appendChild(row);
        }
    }
    /* ---------- 翻译工具 ---------- */
    register({ i18n: true,
        id: 'translate', name: '翻译工具', nameEn: 'Translate', module: MOD, icon: 'languages',
        desc: '整段互译（MyMemory 在线引擎，主动触发联网）', descEn: 'Translate text between languages',
        keywords: ['翻译', 'translate', '中英'],
        render(page) {
            const langs = [['zh', T('中文')], ['en', T('英语')], ['ja', T('日语')], ['ko', T('韩语')], ['fr', T('法语')], ['de', T('德语')], ['ru', T('俄语')], ['es', T('西班牙语')]];
            const fromSel = h('select', { class: 'select input-sm' }, ...langs.map(([v, n]) => h('option', { value: v }, n)));
            const toSel = h('select', { class: 'select input-sm' }, ...langs.map(([v, n]) => h('option', { value: v, selected: v === 'en' }, n)));
            fromSel.value = 'zh';
            const ta = h('textarea', { class: 'pane-ta', placeholder: T('输入要翻译的文本…'), style: { minHeight: '140px' } });
            const out = h('textarea', { class: 'pane-ta readonly', readonly: true, style: { minHeight: '140px' } });
            /* 公共翻译接口返回的是 HTML 实体文本：只解 &amp;/&quot;/&#39; 会让
             * &lt;、&gt;、&#x27; 之类原样留在译文里。一次扫描全部解掉，避免
             * “先解 &amp; 再解 &lt;” 那种二次解码把用户原文的 &lt; 变成标签。 */
            function decodeEntities(s) {
                const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'" };
                return String(s == null ? '' : s).replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|#39);/gi, (m, e) => {
                    const k = e.toLowerCase();
                    if (named[k])
                        return named[k];
                    try {
                        if (k.startsWith('#x'))
                            return String.fromCodePoint(parseInt(k.slice(2), 16));
                        if (k.startsWith('#'))
                            return String.fromCodePoint(parseInt(k.slice(1), 10));
                    }
                    catch (err) { /* 非法码点原样保留 */ }
                    return m;
                });
            }
            async function goRun() {
                if (!ta.value.trim())
                    return;
                out.value = T('翻译中…');
                try {
                    /* 【截断必须说出来】引擎按 GET 长度限制只吃前 4500 字符，
                     * 原来直接 slice(0,4500) 且不提示：用户粘 8000 字，拿到一份
                     * 只翻了前一半的译文，还以为全文都译完了。 */
                    const srcText = ta.value;
                    const cutOff = srcText.length > 4500;
                    const q = encodeURIComponent(srcText.slice(0, 4500));
                    const pair = `${fromSel.value}|${toSel.value}`;
                    /* 加超时：网络半通时 fetch 会一直挂着，界面永远停在「翻译中…」。
                     * 8 秒足够正常响应，超时就明确报错让用户重试。 */
                    const ctrl = new AbortController();
                    const timer = setTimeout(() => ctrl.abort(), 8000);
                    let resp;
                    try {
                        resp = await fetch(`https://api.mymemory.translated.net/get?q=${q}&langpair=${pair}`, { signal: ctrl.signal });
                    }
                    finally {
                        clearTimeout(timer);
                    }
                    const j = await resp.json();
                    if (j.responseData && j.responseData.translatedText) {
                        const cutNote = cutOff ? T('（原文 {v0} 字，只翻译了前 4500 字）\n', { v0: srcText.length }) : '';
                        out.value = cutNote + decodeEntities(j.responseData.translatedText);
                    }
                    else
                        out.value = T('翻译失败：') + (j.responseDetails || T('未知错误'));
                }
                catch (e) {
                    out.value = T('翻译失败（需要联网）：') + window.api.errText(e);
                }
            }
            /* 【防重入】8 秒超时窗口内连点会并发多个请求，返回顺序不定，
             * 译文区可能显示成上一次请求的结果。 */
            const go = window.ui.guard(goRun);
            page.appendChild(div('card', div('card-title', T('原文')), div('form-row', h('span', { class: 'form-label' }, T('语言')), fromSel, h('span', null, '→'), toSel, btn(T('翻译'), 'btn-primary', go, 'globe'), h('span', { class: 'field-hint' }, T('使用公共翻译引擎，点击时才联网'))), ta));
            page.appendChild(div('card', div('card-title', T('译文')), out, div('form-row', btn(T('复制'), 'btn-sm btn-secondary', () => out.value && copyText(out.value)))));
        }
    });
    /* ---------- Word/Excel/PPT ↔ PDF（LibreOffice / Office COM 双引擎） ---------- */
    register({ i18n: true,
        id: 'pdf-office-convert', name: 'Word/Excel ↔ PDF', nameEn: 'PDF ↔ Office', module: MOD, icon: 'file-text',
        desc: 'Office 文档与 PDF 互转（LibreOffice 优先，未装则用 Microsoft Office）', descEn: 'Convert between Word / Excel and PDF',
        keywords: ['word', 'excel', 'pdf', '转换', 'office'],
        render(page) {
            const OFFICE_RE = /(doc|docx|rtf|txt|xls|xlsx|csv|ppt|pptx|pdf)$/i;
            const picker = filePicker({
                text: T('拖入 Word / Excel / PPT / PDF 文件（可多选）'),
                filter: (x) => OFFICE_RE.test(x),
                onReject: (n) => toast(T('已忽略 {v0} 个不支持的文件', { v0: n }), 'warn')
            });
            const targetSel = h('select', { class: 'select input-sm' }, h('option', { value: 'pdf' }, T('转换为 PDF')), h('option', { value: 'docx' }, T('转换为 DOCX（PDF→Word，需 Microsoft Word）')));
            const outDirIn = h('input', { class: 'input input-sm', placeholder: T('输出目录（留空=源文件目录）'), style: { flex: '1' } });
            const pickOutBtn = btn(T('选择…'), 'btn-sm btn-secondary', async () => {
                try {
                    const d = await invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: ['openDirectory'] });
                    if (d && d[0])
                        outDirIn.value = d[0];
                }
                catch (e) {
                    if (outDirIn.isConnected)
                        toast(T('打开目录选择框失败：') + String((e?.message) || e), 'error');
                }
            });
            const engineEl = h('div', { class: 'field-hint' }, '');
            const listBox = div('');
            const status = h('div', { class: 'field-hint' }, '');
            invoke(Channels.CHANNELS.OFFICE.STATUS).then(r => {
                /* r 缺失时原来会 TypeError 被下面的 .catch 吞掉，engineEl 就永远空着 ——
                 * 用户看到的是「有没有引擎」这行字都没有，而不是「不知道」。 */
                if (!r) {
                    engineEl.textContent = T('无法读取引擎状态');
                    return;
                }
                if (r.soffice)
                    engineEl.innerHTML = T('✓ 检测到 LibreOffice 引擎');
                else if (r.office)
                    engineEl.innerHTML = T('✓ 检测到 Microsoft Office 引擎（COM）');
                else
                    engineEl.innerHTML = '<span class="status-warn">⚠ ' + T('未检测到 LibreOffice 或 Microsoft Office，请先安装其中之一') + '</span>';
            }).catch(() => { });
            let running = false; // 防重入标志：转换中禁止再次点击
            /* 【per-run 序号】OFFICE.CONVERT 是批量阻塞式（LibreOffice/COM 逐个转换），
             * 切页后主进程会跑完，但结果不该 toast 到新页面。 */
            let officeRunSeq = 0;
            /* 第二处：办公格式批量转换的离页作废。 */
            const lcConv = window.registerPageLifecycle
                ? window.registerPageLifecycle('office-convert', { onLeave() { officeRunSeq++; } })
                : null;
            if (!lcConv)
                window.App.onCleanup(() => { officeRunSeq++; });
            /* 离页后主进程的批量转换仍会跑完；复用时按钮若保持禁用，用户只会看到
             * 「点了没反应」。保留 running 闸（避免两批 COM 并发），但把入口恢复成
             * 可点，并在 run() 里明确提示「上一批仍在进行」（R24-09）。 */
            const startBtn = btn(T('开始转换'), 'btn-primary', run, 'send');
            if (window.App.onEnter) {
                window.App.onEnter(() => {
                    if (!running)
                        return;
                    try {
                        startBtn.disabled = false;
                        S.set(status, 'idle', T('上一批转换仍在进行，完成后可再次开始'));
                    }
                    catch (e) { }
                });
            }
            async function run() {
                if (running) {
                    S.set(status, 'running', T('上一批转换仍在进行，请稍候…'));
                    return;
                }
                const runToken = ++officeRunSeq;
                running = true;
                if (!picker.count) {
                    running = false;
                    return toast(T('请先选择文件'), 'warn');
                }
                if (targetSel.value === 'docx' && picker.paths.some(f => !f.toLowerCase().endsWith('.pdf'))) {
                    running = false;
                    return toast(T('转 DOCX 仅支持 PDF 来源（PDF→Word）'), 'warn');
                }
                startBtn.disabled = true;
                S.set(status, 'running', T('转换中…'));
                listBox.innerHTML = '';
                const outDir = outDirIn.value.trim() || window.PathText.dirname(picker.paths[0]);
                try {
                    const r = await invoke(Channels.CHANNELS.OFFICE.CONVERT, { files: picker.paths, target: targetSel.value, outDir });
                    if (runToken !== officeRunSeq)
                        return; // 页面已离开，结果不写回
                    S.set(status, 'done', officeResultSummary(r));
                    appendOfficeResults(listBox, r.results);
                    toast(T('转换完成'), r.results.some(x => x.ok) ? 'success' : 'error');
                    window.ResultActions?.outcome(page, {
                        outputs: r.results.filter(x => x.ok && x.out).map(x => x.out),
                        error: r.results.find(x => !x.ok && x.err)?.err || T('转换完成'),
                        outputDir: outDir,
                    });
                }
                catch (e) {
                    if (runToken !== officeRunSeq)
                        return;
                    status.innerHTML = `<span class="status-err">✗ ${escapeHtml(window.api.errText(e))}</span>`;
                    S.set(status, 'error');
                    toast(window.api.errText(e), 'error');
                    window.ResultActions?.failure(page, { error: window.api.errText(e), outputDir: outDir });
                }
                finally {
                    startBtn.disabled = false;
                    running = false;
                    /* 页面已离开又回来：结果不该 toast，但状态行不该永远停在「转换中…」 */
                    if (runToken !== officeRunSeq) {
                        try {
                            S.set(status, 'idle', T('上一批转换已完成，可再次开始'));
                        }
                        catch (e) { }
                    }
                }
            }
            page.appendChild(div('card', div('card-title', T('选择文件')), picker.el, engineEl));
            page.appendChild(div('card', div('card-title', T('转换')), div('form-row', h('span', { class: 'form-label' }, T('目标格式')), targetSel), div('form-row', h('span', { class: 'form-label' }, T('输出')), outDirIn, pickOutBtn), div('form-row', startBtn, status), div('field-hint', T('支持 doc/docx/rtf/xls/xlsx/csv/ppt/pptx → PDF；PDF → DOCX（需 Microsoft Word，Word 会自动解析 PDF 排版）。')), listBox));
        }
    });
})();
