/* 文件/文件夹选择器的最近目录记忆（渲染层，TypeScript 源）。 */
(function () {
    'use strict';
    const PREFIX = 'hehe-recent-dirs.v1.';
    const MAX_TOOL = 6;
    const MAX_GLOBAL = 8;
    const w = Object(window);
    function sep() { return w.navigator && /win/i.test(w.navigator.platform || '') ? '\\' : '/'; }
    function isAbs(p) {
        const s = String(p || '');
        return /^[A-Za-z]:[\\/]/.test(s) || /^\\\\/.test(s) || /^\//.test(s);
    }
    function stripTrail(p) {
        let s = String(p || '').trim();
        if (!s)
            return '';
        s = s.replace(/[\\/]+$/, '');
        if (/^[A-Za-z]:$/.test(s))
            s += sep();
        return s;
    }
    function dirname(p) {
        const s = stripTrail(p);
        if (!s)
            return '';
        if (w.PathText && typeof w.PathText.dirname === 'function') {
            try {
                return stripTrail(w.PathText.dirname(s)) || s;
            }
            catch (e) { /* 回退 */ }
        }
        const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
        if (i < 0)
            return '';
        if (i === 0)
            return s[0];
        const head = s.slice(0, i);
        return /^[A-Za-z]:$/.test(head) ? head + sep() : head;
    }
    function join(dir, name) {
        const d = stripTrail(dir);
        const n = String(name || '').replace(/^[\\/]+/, '');
        if (!d)
            return n;
        if (!n)
            return d;
        return d + sep() + n;
    }
    function baseName(p) {
        const s = stripTrail(p);
        if (!s)
            return '';
        if (w.PathText && typeof w.PathText.basename === 'function') {
            try {
                return w.PathText.basename(s);
            }
            catch (e) { /* 回退 */ }
        }
        const parts = s.split(/[\\/]/).filter(Boolean);
        return parts[parts.length - 1] || s;
    }
    function currentToolId(explicit) {
        return String(explicit || w.__renderingTool || 'global');
    }
    function read(key) {
        try {
            const raw = JSON.parse(localStorage.getItem(PREFIX + key) || '[]');
            if (!Array.isArray(raw))
                return [];
            return raw.filter((x) => typeof x === 'string' && isAbs(x)).slice(0, MAX_GLOBAL);
        }
        catch (e) {
            return [];
        }
    }
    function write(key, items) {
        try {
            localStorage.setItem(PREFIX + key, JSON.stringify(items.slice(0, MAX_GLOBAL)));
        }
        catch (e) { /* 存储满时静默降级 */ }
    }
    function normKey(s) { return String(s || '').replace(/[\\/]+/g, '/').replace(/\/+$/, '').toLowerCase(); }
    function push(key, dir, max) {
        const d = stripTrail(dir);
        if (!d || !isAbs(d))
            return;
        const prev = read(key);
        const next = [d, ...prev.filter((x) => normKey(x) !== normKey(d))].slice(0, max || MAX_GLOBAL);
        write(key, next);
    }
    function remember(kind, dirOrFile, toolId) {
        const tid = currentToolId(toolId);
        let dir = dirOrFile;
        if (kind !== 'folder')
            dir = dirname(dirOrFile);
        if (!dir || !isAbs(dir))
            return;
        push(tid + ':' + kind, dir, MAX_TOOL);
        push('*:' + kind, dir, MAX_GLOBAL);
    }
    function list(kind, toolId) {
        const tid = currentToolId(toolId);
        const out = [];
        const seen = new Set();
        for (const d of [...read(tid + ':' + kind), ...read('*:' + kind)]) {
            const k = normKey(d);
            if (seen.has(k))
                continue;
            seen.add(k);
            out.push(d);
        }
        return out;
    }
    function kindOfOpen(opts) {
        const props = (opts && Array.isArray(opts.properties)) ? opts.properties : ['openFile'];
        return props.includes('openDirectory') && !props.includes('openFile') ? 'folder' : 'file';
    }
    function prepareOpen(opts, toolId) {
        const src = (opts && typeof opts === 'object') ? Object.assign({}, opts) : {};
        const tid = currentToolId(toolId);
        const kind = kindOfOpen(src);
        const dirs = list(kind, tid);
        if (!src.defaultPath && dirs.length)
            src.defaultPath = dirs[0];
        return { opts: src, kind, toolId: tid };
    }
    function prepareSave(opts, toolId) {
        const src = (opts && typeof opts === 'object') ? Object.assign({}, opts) : {};
        const tid = currentToolId(toolId);
        const dirs = list('save', tid);
        const fallback = dirs.length ? dirs : (list('file', tid).length ? list('file', tid) : list('folder', tid));
        const recent = fallback[0] || '';
        if (src.defaultPath) {
            if (!isAbs(src.defaultPath) && recent)
                src.defaultPath = join(recent, src.defaultPath);
        }
        else if (recent) {
            src.defaultPath = recent;
        }
        return { opts: src, kind: 'save', toolId: tid };
    }
    function rememberResult(kind, result, toolId) {
        if (kind === 'save') {
            if (typeof result === 'string' && result)
                remember('save', result, toolId);
            return;
        }
        const paths = Array.isArray(result) ? result.filter((x) => typeof x === 'string' && !!x) : [];
        if (!paths.length)
            return;
        remember(kind, paths[0], toolId);
    }
    function listForPicker(directory, pickProps, toolId) {
        const tid = currentToolId(toolId);
        const props = Array.isArray(pickProps) ? pickProps : null;
        const kinds = [];
        if (directory || (props && props.includes('openDirectory') && !props.includes('openFile')))
            kinds.push('folder');
        else if (props && props.includes('openDirectory'))
            kinds.push('folder', 'file');
        else
            kinds.push('file');
        const out = [];
        const seen = new Set();
        for (const k of kinds) {
            for (const d of list(k, tid)) {
                const nk = normKey(d);
                if (seen.has(nk))
                    continue;
                seen.add(nk);
                out.push(d);
                if (out.length >= 3)
                    return out;
            }
        }
        return out;
    }
    w.RecentDirs = {
        PREFIX, isAbs, dirname, join, baseName,
        remember, list, prepareOpen, prepareSave, rememberResult, listForPicker,
        _clearAll() {
            try {
                const ks = [];
                for (let i = 0; i < localStorage.length; i++) {
                    const k = localStorage.key(i);
                    if (k && k.startsWith(PREFIX))
                        ks.push(k);
                }
                ks.forEach((k) => localStorage.removeItem(k));
            }
            catch (e) { /* ignore */ }
        },
    };
})();
