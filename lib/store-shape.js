"use strict";
/* store 数据文件的结构规整（纯函数）。 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.sanitizeStoreShape = sanitizeStoreShape;
const super_drop_prefs_1 = require("./super-drop-prefs");
const tray_actions_1 = require("./tray-actions");
function defaultFor(value) {
    if (Array.isArray(value))
        return [];
    if (value && typeof value === 'object')
        return {};
    return value;
}
function fixEntry(out, defs, k, fixed) {
    if (!Object.prototype.hasOwnProperty.call(out, k)) {
        out[k] = defaultFor(defs[k]);
        return;
    }
    const v = out[k];
    if (Array.isArray(defs[k])) {
        if (!Array.isArray(v)) {
            fixed.push(k);
            out[k] = [];
        }
        return;
    }
    if (defs[k] === null || typeof defs[k] !== 'object') {
        if (typeof v !== typeof defs[k]) {
            fixed.push(k);
            out[k] = defs[k];
        }
        return;
    }
    if (v === null || typeof v !== 'object' || Array.isArray(v)) {
        fixed.push(k);
        out[k] = {};
    }
}
function normalizeObjectPref(settings, fixed, key, normalize) {
    const pathKey = 'settings.' + key;
    if (!Object.prototype.hasOwnProperty.call(settings, key))
        return;
    const raw = settings[key];
    const clean = normalize(raw);
    if (JSON.stringify(raw) !== JSON.stringify(clean)) {
        fixed.push(pathKey);
        settings[key] = clean;
    }
}
function normalizeSettings(out, fixed) {
    const s = out.settings;
    if (!s || typeof s !== 'object' || Array.isArray(s))
        return;
    const settings = s;
    if (Object.prototype.hasOwnProperty.call(settings, 'prefs')) {
        const p = settings.prefs;
        if (p === null || typeof p !== 'object' || Array.isArray(p)) {
            fixed.push('settings.prefs');
            settings.prefs = {};
        }
    }
    normalizeObjectPref(settings, fixed, 'superDropApps', super_drop_prefs_1.normalize);
    normalizeObjectPref(settings, fixed, 'trayActions', tray_actions_1.normalize);
}
function sanitizeStoreShape(parsed, defaults) {
    const fixed = [];
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { data: null, fixed: ['<root>'] };
    }
    const out = Object.assign({}, parsed);
    const defs = defaults && typeof defaults === 'object' && !Array.isArray(defaults)
        ? defaults
        : {};
    for (const k of Object.keys(defs))
        fixEntry(out, defs, k, fixed);
    normalizeSettings(out, fixed);
    return { data: out, fixed };
}
