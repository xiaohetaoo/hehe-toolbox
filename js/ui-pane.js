/* 双栏转换布局与打开工具后的安全自动聚焦（TypeScript 源）。 */
(function () {
    const w = Object(window);
    const { h, div, btn, toast, copyText, isEnterCommit } = w.ui;
    const { invoke } = w.api;
    const TT = (key, fallback) => {
        try {
            if (w.i18n && w.i18n.t) {
                const v = w.i18n.t(key);
                return (v && v !== key) ? v : fallback;
            }
        }
        catch (e) { }
        return fallback;
    };
    const TV = (key, vars, fallback) => {
        try {
            if (w.i18n && w.i18n.t) {
                const v = w.i18n.t(key, vars);
                return (v && v !== key) ? v : fallback;
            }
        }
        catch (e) { }
        return fallback;
    };
    function paneIo(ioOverride) {
        const io = ioOverride || {};
        const pick = (k, fb) => (typeof io[k] === 'function' ? io[k] : fb);
        return { copy: pick('copyText', copyText), invoke: pick('invoke', invoke), toast: pick('toast', toast), err: pick('errText', (e) => (w.api && w.api.errText ? w.api.errText(e) : String(e))) };
    }
    function paneLabel(v, key, fb) { return typeof v === 'string' && v ? v : TT(key, fb); }
    function paneChannels() { return (w.Channels && w.Channels.CHANNELS) || {}; }
    function convertLayout(opts, ioOverride) {
        const o = opts || {};
        const inputLabel = paneLabel(o.inputLabel, 'pane.input', '输入内容');
        const outputLabel = paneLabel(o.outputLabel, 'pane.output', '转换结果');
        const btnText = paneLabel(o.btnText, 'pane.convert', '转换');
        const btnIcon = typeof o.btnIcon === 'string' ? o.btnIcon : 'arrow-right';
        const realtime = !!o.realtime;
        const height = typeof o.height === 'number' ? o.height : 0;
        const onConvert = typeof o.onConvert === 'function' ? o.onConvert : () => '';
        const io = paneIo(ioOverride);
        const CH = paneChannels();
        const root = div('');
        const inCount = h('span', { class: 'pane-count' }, '');
        const outCount = h('span', { class: 'pane-count out-count' }, '');
        const ta = h('textarea', { class: 'pane-ta', placeholder: TT('pane.placeholderIn', '请输入内容…') });
        const out = h('textarea', { class: 'pane-ta readonly', readonly: true, placeholder: TT('pane.placeholderOut', '结果将显示在这里…') });
        if (height) {
            ta.style.minHeight = height + 'px';
            out.style.minHeight = height + 'px';
        }
        const errTip = div('field-err', '');
        errTip.style.display = 'none';
        function showErr(msg) { errTip.textContent = msg ? '⚠ ' + msg : ''; errTip.style.display = msg ? 'block' : 'none'; }
        function syncOut() {
            const v = out.value || '';
            outCount.textContent = v ? TV('pane.chars', { n: v.length }, v.length + ' 字符') : '';
            copyBtn.disabled = !v;
            saveBtn.style.display = v ? '' : 'none';
        }
        function update() {
            inCount.textContent = ta.value ? TV('pane.chars', { n: ta.value.length }, ta.value.length + ' 字符') : '';
            if (sampleBtn)
                sampleBtn.style.display = ta.value ? 'none' : '';
        }
        function setOutput(v) { out.value = v == null ? '' : String(v); syncOut(); }
        function clearAll() { ta.value = ''; out.value = ''; showErr(''); update(); syncOut(); try {
            ta.focus();
        }
        catch (e) { } }
        function handleInput() {
            update();
            if (realtime) {
                fire();
                return;
            }
            out.value = '';
            showErr('');
            syncOut();
        }
        function loadSample() {
            const v = typeof o.sample === 'function' ? String(o.sample()) : String(o.sample == null ? '' : o.sample);
            ta.value = v;
            update();
            fire();
            try {
                ta.focus();
                ta.setSelectionRange?.(v.length, v.length);
            }
            catch (e) { }
        }
        async function pasteClip() {
            try {
                const clip = CH.CLIP;
                if (!clip || !clip.READ_TEXT)
                    return;
                const raw = await io.invoke(clip.READ_TEXT);
                const text = raw == null ? '' : String(raw);
                if (!text) {
                    io.toast(TT('pane.pasteEmpty', '剪贴板里没有文本'), 'info');
                    return;
                }
                const start = typeof ta.selectionStart === 'number' ? ta.selectionStart : ta.value.length;
                const end = typeof ta.selectionEnd === 'number' ? ta.selectionEnd : start;
                if (typeof ta.setRangeText === 'function')
                    ta.setRangeText(text, start, end, 'end');
                else
                    ta.value = ta.value.slice(0, start) + text + ta.value.slice(end);
                handleInput();
                try {
                    ta.focus();
                }
                catch (e) { }
            }
            catch (e) {
                io.toast(TT('pane.pasteFail', '粘贴失败：') + io.err(e), 'error');
            }
        }
        async function saveResult() {
            const v = out.value || '';
            if (!v)
                return;
            try {
                if (!CH.DIALOG || !CH.FS)
                    return;
                const base = String(o.saveName || ((o.toolId || w.__renderingTool || 'result') + '-result.txt'));
                const p = await io.invoke(CH.DIALOG.SAVE, { title: TT('pane.saveTitle', '保存结果'), defaultPath: base });
                if (!p)
                    return;
                await io.invoke(CH.FS.WRITE_TEXT, p, v);
                io.toast(TT('pane.saved', '已保存：') + String(p), 'success');
            }
            catch (e) {
                io.toast(TT('pane.saveFail', '保存失败：') + io.err(e), 'error');
            }
        }
        function fire() {
            showErr('');
            try {
                setOutput(onConvert(ta.value));
            }
            catch (e) {
                out.value = '';
                syncOut();
                showErr(io.err(e));
            }
        }
        const clearBtn = btn(TT('list.clear', '清空'), 'btn-text btn-sm', () => clearAll());
        const pasteBtn = btn(TT('pane.paste', '粘贴'), 'btn-text btn-sm', () => pasteClip());
        const sampleBtn = o.sample != null ? btn(TT('pane.sample', '示例'), 'btn-text btn-sm', () => loadSample()) : null;
        const leftActions = div('pane-actions');
        if (sampleBtn)
            leftActions.appendChild(sampleBtn);
        leftActions.appendChild(pasteBtn);
        leftActions.appendChild(clearBtn);
        const leftHead = div('pane-head', h('span', null, inputLabel), inCount, leftActions);
        const copyBtn = btn(TT('common.copy', '复制'), 'btn-text btn-sm', () => { if (out.value)
            io.copy(out.value); });
        const saveBtn = btn(TT('pane.save', '另存为'), 'btn-text btn-sm', () => { saveResult(); });
        saveBtn.style.display = 'none';
        const rightActions = div('pane-actions', copyBtn, saveBtn);
        const rightHead = div('pane-head', h('span', null, outputLabel), outCount, rightActions);
        const mid = div('split-mid');
        if (!realtime)
            mid.appendChild(btn(btnText, 'btn-primary btn-lg', () => fire(), btnIcon));
        const pane = realtime ? div('split-pane no-btn', div('', leftHead, ta), div('', rightHead, out))
            : div('split-pane', div('', leftHead, ta), mid, div('', rightHead, out));
        root.appendChild(pane);
        root.appendChild(errTip);
        ta.addEventListener('input', handleInput);
        if (!realtime)
            ta.addEventListener('keydown', (e) => {
                if ((e.ctrlKey || e.metaKey) && isEnterCommit(e)) {
                    e.preventDefault();
                    fire();
                }
            });
        update();
        syncOut();
        return { el: root, input: ta, output: out, fire, clear: clearAll, setOutput, syncOut, setInput(v) { ta.value = v == null ? '' : String(v); update(); fire(); } };
    }
    const TOOL_AUTOFOCUS_IDS = new Set(['base64', 'url-codec', 'unicode-convert', 'html-entity', 'hex-ascii', 'zh-convert', 'case-convert', 'text-batch', 'text-stats', 'csv-json', 'json-format', 'regex-test', 'jwt-debug', 'cron-parser', 'radix', 'timestamp', 'unit-convert', 'calculator']);
    function blankFocusTarget(a) {
        const el = a;
        return !el || el === document.body || (!!el.classList && (el.classList.contains('search-input') || el.classList.contains('cmdk-input')));
    }
    function pickAutofocusTarget(page) {
        for (const el of Array.from(page.querySelectorAll('textarea, input'))) {
            const inp = el;
            const type = String(inp.type || '').toLowerCase();
            if (inp.readOnly || inp.disabled)
                continue;
            if (inp.tagName === 'INPUT' && !['', 'text', 'search', 'number', 'datetime-local'].includes(type))
                continue;
            if (inp.closest && inp.closest('[data-no-autofocus], .danger-zone, .danger-banner'))
                continue;
            return inp;
        }
        return null;
    }
    function applyFocus(el) {
        try {
            el.focus({ preventScroll: true });
        }
        catch (e) {
            try {
                el.focus();
            }
            catch (e2) { }
        }
        if (el.tagName === 'TEXTAREA' || /^(text|search|number)$/.test(String(el.type || ''))) {
            try {
                el.setSelectionRange(el.value.length, el.value.length);
            }
            catch (e) { }
        }
    }
    function focusToolInput(page, toolId) {
        if (!page || !TOOL_AUTOFOCUS_IDS.has(String(toolId || '')))
            return;
        setTimeout(() => {
            try {
                if (!page.isConnected || !blankFocusTarget(document.activeElement))
                    return;
                const el = pickAutofocusTarget(page);
                if (el)
                    applyFocus(el);
            }
            catch (e) { }
        }, 0);
    }
    Object.assign(window, { convertLayout });
    w.ui.convertLayout = convertLayout;
    w.ui.focusToolInput = focusToolInput;
})();
