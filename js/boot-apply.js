'use strict';
/* 启动状态落地（渲染层，TypeScript 源）。 */
(function () {
    const objectOr = (value, fallback) => (value && typeof value === 'object' && !Array.isArray(value)) ? value : fallback;
    const stringList = (value) => (Array.isArray(value) ? value : []).filter((x) => typeof x === 'string');
    function userData(fav, rec, hotkeys, toolOrder) {
        return {
            favorites: stringList(fav), recents: stringList(rec),
            hotkeys: objectOr(hotkeys, {}),
            toolOrder: objectOr(toolOrder, {}),
        };
    }
    function danger(payload) {
        if (!payload || typeof payload !== 'object')
            return { enabled: [], info: {}, toolCaps: {} };
        const info = {};
        for (const c of (Array.isArray(payload.caps) ? payload.caps : [])) {
            const cap = c;
            if (cap && typeof cap.id === 'string')
                info[cap.id] = cap;
        }
        return {
            enabled: Array.isArray(payload.enabled) ? payload.enabled : [],
            info, toolCaps: objectOr(payload.toolCaps, {}),
        };
    }
    function validSnapshot(snap) {
        if (!snap || snap.ok !== true)
            return null;
        const settings = objectOr(snap.settings, null);
        if (!settings || !objectOr(settings.prefs, null) || !objectOr(settings.hotkeys, null))
            return null;
        if (!Array.isArray(snap.favorites) || !Array.isArray(snap.recents))
            return null;
        if (!Array.isArray(snap.hiddenTools))
            return null;
        if (!objectOr(snap.toolOrder, null))
            return null;
        const d = objectOr(snap.danger, null);
        if (!d || !Array.isArray(d.caps) || !Array.isArray(d.enabled) || !objectOr(d.toolCaps, null))
            return null;
        return settings;
    }
    function applySnapshotHooks(snap, settings, hooks) {
        const h = hooks || {};
        if (typeof h.keepAlive === 'function')
            h.keepAlive(snap.keepAlive);
        const prefs = window.Prefs;
        if (prefs && typeof prefs.applyFromStore === 'function')
            prefs.applyFromStore(settings.prefs);
        if (typeof h.user === 'function')
            h.user(userData(snap.favorites, snap.recents, settings.hotkeys, snap.toolOrder));
        if (typeof h.recentsPinned === 'function')
            h.recentsPinned(stringList(snap.recentsPinned));
        if (typeof h.danger === 'function')
            h.danger(danger(snap.danger));
        const menu = window.CardMenu;
        if (menu && typeof menu.setHiddenList === 'function')
            menu.setHiddenList(snap.hiddenTools);
    }
    function snapshot(snap, hooks) {
        const settings = validSnapshot(snap);
        if (!settings || !snap)
            return false;
        applySnapshotHooks(snap, settings, hooks);
        return true;
    }
    Object(window).BootApply = { userData, danger, snapshot };
})();
