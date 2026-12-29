(function () {
    'use strict';
    const w = window;
    const PARAM_SKIP_TYPES = new Set(['file', 'password', 'search', 'hidden']);
    const PARAM_MAX_LEN = 512;
    const PARAM_SKIP_PLACEHOLDER = /搜索|search|输入文本|粘贴|paste|请输入内容|要处理|关键词|keyword|enter text|type text/i;
    const PARAM_DANGER_ATTR = /(danger|force|confirm|overwrite|delete|destructive|erase|wipe|kill|unsafe)/i;
    const PARAM_DANGER_LABEL = /危险|删除|覆盖|强制|格式化|清空|永久|不可恢复|终止|关闭防护|允许高危/i;
    const FALLBACK = {
        'app.paramsRestored': '已沿用上次设置',
        'app.paramsReset': '重置本次',
        'app.paramsResetTitle': '清除该工具已保存的设置，并恢复为默认值',
        'app.paramsResetDone': '已清除该工具的参数记忆',
        'app.paramResetFail': '清除参数记忆失败：{err}',
        'app.paramSaveFail': '工具参数没能保存：{err}（本次运行期间不再重复提示）',
    };
    let paramSaveWarned = false;
    function T(key, vars) {
        try {
            if (w.i18n && typeof w.i18n.t === 'function') {
                const s = w.i18n.t(key, vars);
                if (s && s !== key)
                    return s;
            }
        }
        catch (e) { /* 回退 */ }
        let s = FALLBACK[key] || key;
        if (vars)
            for (const k of Object.keys(vars))
                s = s.split('{' + k + '}').join(String(vars[k]));
        return s;
    }
    function invoke(ch, ...args) {
        return w.api && w.api.invoke ? w.api.invoke(ch, ...args) : Promise.resolve();
    }
    function toast(msg, type, ms) {
        try {
            if (w.ui && w.ui.toast)
                w.ui.toast(msg, type || 'info', ms);
        }
        catch (e) { /* ignore */ }
    }
    function errText(e) {
        try {
            return w.api && w.api.errText ? w.api.errText(e) : String(e?.message || e);
        }
        catch (e2) {
            return String(e);
        }
    }
    function paramKeyFor(el, indexMap) {
        const tag = el.tagName.toLowerCase();
        const type = tag === 'input' ? (el.type || 'text') : tag;
        const slot = indexMap.get(tag + ':' + type) || 0;
        const hint = String(el.getAttribute('placeholder') || '').slice(0, 12);
        return type + '#' + slot + '#' + hint;
    }
    function checkboxSafe(el, page) {
        if (el.hasAttribute('data-no-remember'))
            return false;
        try {
            if (el.closest('[data-no-remember], .danger-banner, .danger-zone, .danger-notice'))
                return false;
        }
        catch (e) { /* ignore */ }
        if (PARAM_DANGER_ATTR.test(String(el.id || '') + ' ' + String(el.name || '') + ' ' + String(el.getAttribute('data-key') || '')))
            return false;
        let label = '';
        try {
            const wrap = el.closest('label');
            if (wrap)
                label = wrap.textContent || '';
            else if (el.id) {
                const lf = page.querySelector('label[for="' + el.id.replace(/"/g, '') + '"]');
                if (lf)
                    label = lf.textContent || '';
            }
        }
        catch (e) {
            label = '';
        }
        return !PARAM_DANGER_LABEL.test(label);
    }
    function writeControl(el, type, raw, fireChange) {
        if (type === 'checkbox' || type === 'radio')
            el.checked = raw === '1';
        else
            el.value = raw;
        try {
            el.dispatchEvent(new Event('input', { bubbles: false }));
        }
        catch (e) { /* ignore */ }
        if (fireChange || type === 'checkbox' || type === 'radio') {
            try {
                el.dispatchEvent(new Event('change', { bubbles: false }));
            }
            catch (e) { /* ignore */ }
        }
    }
    function collectControls(page) {
        const all = Array.from(page.querySelectorAll('input, select'));
        const controls = all.filter((el) => {
            const tag = el.tagName.toLowerCase();
            const type = tag === 'input' ? (el.type || '') : '';
            if (tag === 'input' && PARAM_SKIP_TYPES.has(type))
                return false;
            if (tag === 'input' && (type === 'checkbox' || type === 'radio'))
                return checkboxSafe(el, page);
            return true;
        });
        const indexMap = new Map();
        const picked = [];
        const baseline = new Map();
        for (const el of controls) {
            const ph = el.getAttribute('placeholder') || '';
            if (PARAM_SKIP_PLACEHOLDER.test(ph))
                continue;
            const tag = el.tagName.toLowerCase();
            const type = tag === 'input' ? (el.type || 'text') : tag;
            const k = tag + ':' + type;
            indexMap.set(k, (indexMap.get(k) || 0) + 1);
            picked.push({ el, key: paramKeyFor(el, indexMap), type });
            baseline.set(el, (type === 'checkbox' || type === 'radio') ? (el.checked ? '1' : '0') : String(el.value == null ? '' : el.value));
        }
        return { picked, baseline };
    }
    function insertNotice(page, onReset) {
        const ui = w.ui;
        const notice = ui.div('param-notice');
        notice.style.display = 'none';
        notice.appendChild(ui.h('span', { class: 'param-notice-text' }, T('app.paramsRestored')));
        const resetBtn = ui.btn(T('app.paramsReset'), 'btn-sm btn-text param-reset', onReset);
        resetBtn.title = T('app.paramsResetTitle');
        notice.appendChild(resetBtn);
        const headEl = page.querySelector('.tool-header');
        if (headEl && headEl.parentNode)
            headEl.parentNode.insertBefore(notice, headEl.nextSibling);
        else
            page.insertBefore(notice, page.firstChild);
        return notice;
    }
    function remember(toolId, page) {
        if (!w.api || !w.api.isDesktop || !page)
            return;
        const { picked, baseline } = collectControls(page);
        if (!picked.length)
            return;
        const storeKey = 'toolParams.' + toolId;
        let savedState = {};
        let ready = false;
        let filling = false;
        const dirty = new Set();
        let saveTimer = null;
        const flush = () => {
            if (!ready || !dirty.size)
                return;
            const data = Object.assign({}, savedState);
            for (const { el, key, type } of picked) {
                if (!dirty.has(key))
                    continue;
                if (!el.isConnected)
                    continue;
                if (type === 'checkbox' || type === 'radio')
                    data[key] = el.checked ? '1' : '0';
                else {
                    const v = String(el.value == null ? '' : el.value);
                    data[key] = v.length > PARAM_MAX_LEN ? '' : v;
                }
            }
            savedState = data;
            dirty.clear();
            invoke(w.Channels.CHANNELS.STORE.SET, storeKey, data).catch((e) => {
                if (paramSaveWarned)
                    return;
                paramSaveWarned = true;
                toast(T('app.paramSaveFail', { err: errText(e) }), 'error', 6000);
            });
        };
        const onChange = (key) => () => {
            if (filling)
                return;
            dirty.add(key);
            const cur = picked.find((p) => p.key === key);
            if (cur && cur.type === 'radio' && cur.el.checked && cur.el.name) {
                for (const p of picked) {
                    if (p.type === 'radio' && p.el.name === cur.el.name) {
                        savedState[p.key] = p.el.checked ? '1' : '0';
                        dirty.add(p.key);
                    }
                }
            }
            if (saveTimer)
                clearTimeout(saveTimer);
            saveTimer = setTimeout(flush, 600);
        };
        for (const { el, key } of picked) {
            const fn = onChange(key);
            el.addEventListener('change', fn);
            el.addEventListener('input', fn);
        }
        if (w.App && typeof w.App.onCleanup === 'function') {
            w.App.onCleanup(() => { if (saveTimer) {
                clearTimeout(saveTimer);
                flush();
            } });
        }
        const notice = insertNotice(page, resetParams);
        function resetParams(e) {
            if (e && e.stopPropagation)
                e.stopPropagation();
            if (saveTimer) {
                clearTimeout(saveTimer);
                saveTimer = null;
            }
            savedState = {};
            dirty.clear();
            filling = true;
            for (const { el, key, type } of picked) {
                if (!el.isConnected)
                    continue;
                writeControl(el, type, baseline.get(el) || '', true);
                dirty.delete(key);
            }
            filling = false;
            notice.style.display = 'none';
            invoke(w.Channels.CHANNELS.STORE.SET, storeKey, {}).catch((err) => {
                toast(T('app.paramResetFail', { err: errText(err) }), 'error', 5000);
            });
            toast(T('app.paramsResetDone'), 'success', 1400);
        }
        invoke(w.Channels.CHANNELS.STORE.GET, storeKey, {}).then((saved) => {
            savedState = (saved && typeof saved === 'object') ? saved : {};
            ready = true;
            filling = true;
            let applied = 0;
            for (const { el, key, type } of picked) {
                if (!(key in savedState))
                    continue;
                if (!el.isConnected)
                    continue;
                writeControl(el, type, String(savedState[key]), true);
                applied++;
            }
            filling = false;
            if (applied > 0 && notice.isConnected)
                notice.style.display = '';
        }).catch(() => { });
    }
    w.ToolParams = { remember };
})();
