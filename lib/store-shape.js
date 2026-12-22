"use strict";
/* store 数据文件的结构规整（纯函数）。 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.sanitizeStoreShape = sanitizeStoreShape;
const super_drop_prefs_1 = require("./super-drop-prefs");
const tray_actions_1 = require("./tray-actions");
function sanitizeStoreShape(parsed, defaults) {
    const fixed = [];
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { data: null, fixed: ['<root>'] };
    }
    const out = Object.assign({}, parsed);
    const defs = defaults && typeof defaults === 'object' && !Array.isArray(defaults)
        ? defaults
        : {};
    for (const k of Object.keys(defs)) {
        const isArr = Array.isArray(defs[k]);
        const has = Object.prototype.hasOwnProperty.call(out, k);
        if (!has) {
            const defVal = defs[k];
            out[k] = Array.isArray(defVal) ? [] : (defVal && typeof defVal === 'object' ? {} : defVal);
            continue;
        }
        const v = out[k];
        if (isArr) {
            if (!Array.isArray(v)) {
                fixed.push(k);
                out[k] = [];
            }
        }
        else if (defs[k] === null || typeof defs[k] !== 'object') {
            if (typeof v !== typeof defs[k]) {
                fixed.push(k);
                out[k] = defs[k];
            }
        }
        else if (v === null || typeof v !== 'object' || Array.isArray(v)) {
            fixed.push(k);
            out[k] = {};
        }
    }
    const s = out.settings;
    if (s && typeof s === 'object' && !Array.isArray(s)) {
        const settings = s;
        if (Object.prototype.hasOwnProperty.call(settings, 'prefs')) {
            const p = settings.prefs;
            if (p === null || typeof p !== 'object' || Array.isArray(p)) {
                fixed.push('settings.prefs');
                settings.prefs = {};
            }
        }
        if (Object.prototype.hasOwnProperty.call(settings, 'superDropApps')) {
            const raw = settings.superDropApps;
            const clean = (0, super_drop_prefs_1.normalize)(raw);
            if (JSON.stringify(raw) !== JSON.stringify(clean)) {
                fixed.push('settings.superDropApps');
                settings.superDropApps = clean;
            }
        }
        if (Object.prototype.hasOwnProperty.call(settings, 'trayActions')) {
            const raw = settings.trayActions;
            const clean = (0, tray_actions_1.normalize)(raw);
            if (JSON.stringify(raw) !== JSON.stringify(clean)) {
                fixed.push('settings.trayActions');
                settings.trayActions = clean;
            }
        }
    }
    return { data: out, fixed };
}
