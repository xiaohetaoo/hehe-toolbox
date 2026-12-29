(function () {
    'use strict';
    const w = window;
    function T(key, fallback, vars) {
        try {
            if (w.i18n && typeof w.i18n.t === 'function') {
                const s = w.i18n.t('resultActions.' + key, vars);
                if (s && s !== 'resultActions.' + key)
                    return s;
            }
        }
        catch (e) { /* 回退中文 */ }
        let s = fallback;
        if (vars)
            for (const k of Object.keys(vars))
                s = s.split('{' + k + '}').join(String(vars[k]));
        return s;
    }
    function RD() { return w.RecentDirs || null; }
    function dirname(p) {
        const rd = RD();
        if (rd && rd.dirname)
            return rd.dirname(p);
        const s = String(p || '').replace(/[\\/]+$/, '');
        const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
        return i > 0 ? s.slice(0, i) : '';
    }
    function uniqPaths(list) {
        const out = [];
        for (const p of (Array.isArray(list) ? list : [list])) {
            if (typeof p === 'string' && p.trim() && !out.includes(p.trim()))
                out.push(p.trim());
        }
        return out;
    }
    function outputDirOf(opts, outputs) {
        if (opts.outputDir)
            return opts.outputDir;
        if (opts.outputIsDir && outputs[0])
            return outputs[0];
        if (outputs[0])
            return dirname(outputs[0]);
        return '';
    }
    function toast(msg, type, ms) { if (w.ui && w.ui.toast)
        w.ui.toast(msg, type || 'info', ms); }
    function invoke(ch, ...args) { return w.api && w.api.invoke ? w.api.invoke(ch, ...args) : Promise.resolve(); }
    function clearPicker(picker) {
        if (!picker)
            return;
        const p = picker;
        try {
            if (typeof p.clear === 'function')
                p.clear();
            else if (p.list && typeof p.list.clear === 'function')
                p.list.clear();
        }
        catch (e) { /* 清空失败不影响关闭结果条 */ }
    }
    function scrollToPicker(page) {
        const p = page.querySelector('.picker .dz, .picker [role="button"]') || page.querySelector('.picker');
        if (p) {
            try {
                p.scrollIntoView({ block: 'center', behavior: 'smooth' });
            }
            catch (e) { /* 旧引擎 */ }
            try {
                if (typeof p.focus === 'function')
                    p.focus({ preventScroll: true });
            }
            catch (e) { /* ignore */ }
            p.classList.add('result-keep-flash');
            setTimeout(() => p.classList.remove('result-keep-flash'), 900);
        }
    }
    function removeBar(page) {
        if (!page)
            return;
        page.querySelectorAll('.result-actions').forEach((el) => el.remove());
    }
    function buildBar(page, kind, opts) {
        removeBar(page);
        const outputs = uniqPaths(opts.outputs || []);
        const outDir = outputDirOf(opts, outputs);
        const bar = w.ui.div('result-actions ' + kind);
        bar.setAttribute('role', kind === 'error' ? 'alert' : 'status');
        const titleText = kind === 'error'
            ? T('failTitle', '处理失败')
            : (outputs.length ? T('successTitle', '处理完成（{n} 个输出）', { n: outputs.length }) : T('doneTitle', '处理完成'));
        bar.appendChild(w.ui.h('div', { class: 'result-actions-title' }, titleText));
        if (kind === 'error' && opts.error) {
            bar.appendChild(w.ui.h('div', { class: 'result-actions-error' }, String(opts.error)));
        }
        else if (outputs.length) {
            const first = outputs[0];
            bar.appendChild(w.ui.h('div', { class: 'result-actions-target', title: first }, first));
        }
        const row = w.ui.div('result-actions-row');
        const add = (label, cls, fn, disabled) => {
            const b = w.ui.btn(label, 'btn-sm ' + (cls || 'btn-secondary'), fn);
            if (disabled)
                b.disabled = true;
            row.appendChild(b);
            return b;
        };
        if (kind === 'success') {
            if (outDir)
                add(T('openDir', '打开输出目录'), 'btn-primary', () => {
                    invoke(w.Channels.CHANNELS.FS.OPEN_PATH, outDir).catch((e) => toast(w.api.errText ? w.api.errText(e) : String(e), 'error'));
                });
            if (outputs.length)
                add(T('copyPaths', '复制路径'), '', () => {
                    if (w.ui.copyText)
                        w.ui.copyText(outputs.join('\n'));
                });
            add(T('again', '再处理一个'), '', () => {
                if (typeof opts.onAgain === 'function') {
                    opts.onAgain();
                }
                else {
                    page.querySelectorAll('.picker').forEach((el) => clearPicker(el.__picker));
                    const ta = page.querySelector('textarea:not([readonly])');
                    if (ta)
                        ta.value = '';
                }
                removeBar(page);
                scrollToPicker(page);
            });
            add(T('keepSettings', '沿用当前设置'), '', () => {
                scrollToPicker(page);
                toast(T('keepSettingsHint', '当前设置已保留，继续选择或拖入文件即可'), 'info', 1800);
            });
        }
        else {
            add(T('retry', '重试'), 'btn-primary', () => {
                if (typeof opts.onRetry === 'function') {
                    opts.onRetry();
                    return;
                }
                removeBar(page);
                const primaries = Array.from(page.querySelectorAll('.btn-primary')).filter((b) => !b.closest('.result-actions') && !b.disabled);
                const primary = primaries[primaries.length - 1];
                if (primary)
                    primary.click();
            });
            if (opts.error)
                add(T('copyError', '复制错误'), '', () => {
                    if (w.ui.copyText)
                        w.ui.copyText(String(opts.error));
                });
            if (outDir)
                add(T('checkOutDir', '检查输出目录'), '', () => {
                    invoke(w.Channels.CHANNELS.FS.OPEN_PATH, outDir).catch((e) => toast(w.api.errText ? w.api.errText(e) : String(e), 'error'));
                });
        }
        bar.appendChild(row);
        if (page.isConnected !== false)
            page.appendChild(bar);
        try {
            bar.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
        catch (e) { /* ignore */ }
        return bar;
    }
    w.ResultActions = {
        success(page, opts) { return page ? buildBar(page, 'success', opts || {}) : null; },
        failure(page, opts) { return page ? buildBar(page, 'error', opts || {}) : null; },
        batch(page, opts) {
            const o = opts || {};
            if (o.skip || !page)
                return null;
            if (typeof o.done === 'number' && o.done > 0)
                return buildBar(page, 'success', o);
            return buildBar(page, 'error', o);
        },
        outcome(page, opts) {
            const o = opts || {};
            if (!page)
                return null;
            const outs = uniqPaths(o.outputs || []);
            if (outs.length)
                return buildBar(page, 'success', Object.assign({}, o, { outputs: outs }));
            return buildBar(page, 'error', o);
        },
        remove: removeBar,
        outputDirOf,
    };
})();
