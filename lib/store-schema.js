"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MAX_KEY_LEN = exports.NAMESPACES = exports.MAIN_OWNED_SETTINGS = exports.MAIN_OWNED = exports.StoreKeyError = void 0;
exports.splitKey = splitKey;
exports.writableKeyParts = writableKeyParts;
exports.isWritableKey = isWritableKey;
class StoreKeyError extends Error {
    code;
    constructor(code, message) {
        super(message);
        this.name = 'StoreKeyError';
        this.code = code;
    }
}
exports.StoreKeyError = StoreKeyError;
exports.MAIN_OWNED = Object.freeze([
    'schemaVersion',
    'updateCache',
    'envInstalled',
    'envApplied',
    'envVarsBackup',
]);
exports.MAIN_OWNED_SETTINGS = Object.freeze(['dangerousCaps', 'ffmpegPath', 'ffprobePath']);
exports.NAMESPACES = Object.freeze({
    settings: { sub: '*', depth: 3 },
    favorites: { whole: true },
    recents: { whole: true },
    recentsPinned: { whole: true },
    quicklaunch: { whole: true },
    commands: { whole: true },
    clipHistory: { whole: true },
    notes: { whole: true },
    autostartBackup: { whole: true },
    opHistory: { whole: true },
    calcHistory: { whole: true },
    toolOrder: { whole: true },
    renameStaged: { whole: true },
    hiddenTools: { whole: true },
    festival: { sub: ['enabled', 'anniversaries', 'mute'] },
    onboard: { sub: ['guide', 'homeGuide'] },
    toolParams: { sub: '*' },
});
const BAD_SEGMENTS = Object.freeze(['__proto__', 'constructor', 'prototype']);
exports.MAX_KEY_LEN = 120;
const MAX_SEGMENT_LEN = 64;
const SEGMENT_RE = /^[A-Za-z][A-Za-z0-9_-]*$/;
function deny(code, message) {
    return new StoreKeyError(code, message);
}
function splitKey(key) {
    if (typeof key !== 'string')
        throw deny('STORE_KEY_TYPE', '存储键必须是字符串');
    if (!key)
        throw deny('STORE_KEY_EMPTY', '存储键不能为空');
    if (key.length > exports.MAX_KEY_LEN)
        throw deny('STORE_KEY_LONG', '存储键过长');
    const parts = key.split('.');
    for (const p of parts) {
        if (!p)
            throw deny('STORE_KEY_EMPTY_SEGMENT', '存储键不能有空段');
        if (p.length > MAX_SEGMENT_LEN)
            throw deny('STORE_KEY_LONG', '存储键过长');
        if (BAD_SEGMENTS.includes(p))
            throw deny('STORE_KEY_FORBIDDEN', '该存储路径不可用');
        if (!SEGMENT_RE.test(p))
            throw deny('STORE_KEY_CHARSET', '存储键只能含字母、数字、下划线、短横线');
    }
    return parts;
}
function writableKeyParts(key) {
    const parts = splitKey(key);
    const head = parts[0];
    const second = parts[1];
    if (exports.MAIN_OWNED.includes(head))
        throw deny('STORE_MAIN_OWNED', '该存储路径由主进程管理，不能从页面修改');
    const ns = exports.NAMESPACES[head];
    if (!ns)
        throw deny('STORE_KEY_UNKNOWN', '未登记的存储键，不能从页面写入');
    if (parts.length > (ns.depth || 2))
        throw deny('STORE_KEY_DEPTH', '存储键层级过深');
    if (ns.whole) {
        if (parts.length !== 1)
            throw deny('STORE_KEY_DEPTH', '该存储键只能整体写入');
        return parts;
    }
    if (head === 'settings' && exports.MAIN_OWNED_SETTINGS.includes(second)) {
        throw deny('STORE_MAIN_OWNED', '该设置项由主进程管理，请使用对应功能入口');
    }
    if (ns.sub !== '*') {
        const allowed = Array.isArray(ns.sub) ? ns.sub : [];
        if (parts.length > 1 && !allowed.includes(second)) {
            throw deny('STORE_KEY_SUB', '该存储键的子项未登记');
        }
    }
    return parts;
}
function isWritableKey(key) {
    try {
        writableKeyParts(key);
        return true;
    }
    catch (e) {
        return false;
    }
}
