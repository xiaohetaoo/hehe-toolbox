/* 页面内快捷键（渲染层，TypeScript 源）。 */
(function () {
    const root = globalThis;
    let current = null;
    let currentName = '';
    const MAX_COMBO_LEN = 40;
    const NATIVE_EDIT = new Set([
        'Ctrl+A', 'Ctrl+C', 'Ctrl+V', 'Ctrl+X', 'Ctrl+Z', 'Ctrl+Y',
        'Meta+A', 'Meta+C', 'Meta+V', 'Meta+X', 'Meta+Z',
    ]);
    function canonCombo(HK, c) {
        const n = HK && typeof HK.normalizeString === 'function' ? HK.normalizeString(c) : '';
        return n || c.toLowerCase();
    }
    function makeEntry(item, HK, seen, conflicts) {
        if (!item || typeof item !== 'object')
            return null;
        const it = item;
        const combo = typeof it.combo === 'string' ? it.combo.trim() : '';
        if (!combo || combo.length > MAX_COMBO_LEN)
            return null;
        if (!it.id || typeof it.run !== 'function')
            return null;
        const key = canonCombo(HK, combo);
        if (seen.has(key)) {
            conflicts.push(it.id + ' 与 ' + seen.get(key) + ' 都用了 ' + combo);
            return null;
        }
        seen.set(key, it.id);
        return { id: it.id, combo, norm: '', label: String(it.label || it.id), run: it.run };
    }
    function validateMap(HK, map, conflicts) {
        if (!(HK && typeof HK.validate === 'function' && map.size))
            return;
        const raw = {};
        for (const it of map.values())
            raw[it.id] = it.combo;
        let result = null;
        try {
            result = HK.validate(raw);
        }
        catch (e) {
            result = null;
        }
        const badActions = new Set((result && result.errors ? result.errors : []).map((x) => x.action));
        for (const id of badActions) {
            const it = map.get(id);
            if (it)
                conflicts.push(id + ' 的组合不合法：' + it.combo);
            map.delete(id);
        }
    }
    function finalizeNorm(HK, map) {
        for (const it of map.values()) {
            it.norm = HK && typeof HK.normalizeString === 'function'
                ? HK.normalizeString(it.combo)
                : it.combo.toLowerCase();
        }
    }
    function register(page, items) {
        const HK = root.Hotkey;
        const map = new Map();
        const conflicts = [];
        const seen = new Map();
        for (const item of Array.isArray(items) ? items : []) {
            const entry = makeEntry(item, HK, seen, conflicts);
            if (entry)
                map.set(entry.id, entry);
        }
        validateMap(HK, map, conflicts);
        finalizeNorm(HK, map);
        current = map;
        currentName = String(page || '');
        return {
            dispose() {
                if (current === map) {
                    current = null;
                    currentName = '';
                }
            },
            conflicts,
        };
    }
    function isEditableTarget(target) {
        const el = target;
        return !!(el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable === true));
    }
    function hasCommandModifier(e) {
        return !!(e.ctrlKey || e.altKey || e.metaKey);
    }
    function handleKey(e) {
        if (!current || !current.size)
            return false;
        const inField = isEditableTarget(e.target);
        if (inField && !hasCommandModifier(e))
            return false;
        const HK = root.Hotkey;
        for (const item of current.values()) {
            if (inField && NATIVE_EDIT.has(item.norm))
                continue;
            const hit = HK && typeof HK.matches === 'function' ? HK.matches(e, item.combo) : false;
            if (!hit)
                continue;
            e.preventDefault();
            e.stopPropagation();
            try {
                item.run(e);
            }
            catch (err) { /* 单个动作失败不影响其它键 */ }
            return true;
        }
        return false;
    }
    function list() {
        if (!current)
            return [];
        return Array.from(current.values()).map((x) => ({ id: x.id, combo: x.combo, label: x.label }));
    }
    function pageName() { return currentName; }
    function clear() { current = null; currentName = ''; }
    const g = root;
    g.PageHotkeys = { register, handleKey, list, pageName, clear, MAX_COMBO_LEN };
})();
