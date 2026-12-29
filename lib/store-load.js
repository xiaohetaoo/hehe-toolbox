"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.safeReviver = safeReviver;
exports.loadWithRecovery = loadWithRecovery;
exports.assertWritable = assertWritable;
exports.getOwnPath = getOwnPath;
const fs = require("fs");
const path = require("path");
const storeShape = require("./store-shape");
const storeMigrations = require("./store-migrations");
const storePersist = require("./store-persist");
function cloneDefaults(defaults) {
    try {
        const parsed = JSON.parse(JSON.stringify(defaults || {}));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
            return parsed;
        return {};
    }
    catch (e) {
        if (defaults && typeof defaults === 'object' && !Array.isArray(defaults)) {
            return Object.assign({}, defaults);
        }
        return {};
    }
}
function safeReviver(k, v) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype')
        return undefined;
    return v;
}
function backupCorrupt(file) {
    try {
        const raw = fs.readFileSync(file);
        const stamp = new Date().toISOString().replace(/[:T.]/g, '-').slice(0, 23);
        const bak = file + '.corrupt-' + stamp + '.json';
        fs.writeFileSync(bak, raw);
        pruneCorruptBackups(file, 3);
        return bak;
    }
    catch (e) {
        return null;
    }
}
function pruneCorruptBackups(file, keep) {
    const dir = path.dirname(file);
    const prefix = path.basename(file) + '.corrupt-';
    let names;
    try {
        names = fs.readdirSync(dir);
    }
    catch (e) {
        return;
    }
    const entries = [];
    for (const name of names) {
        if (!name.startsWith(prefix))
            continue;
        const p = path.join(dir, name);
        try {
            entries.push({ p, m: fs.statSync(p).mtimeMs });
        }
        catch (e) { /* 已消失 */ }
    }
    entries.sort((a, b) => b.m - a.m);
    for (const ent of entries.slice(keep)) {
        try {
            fs.unlinkSync(ent.p);
        }
        catch (e) { /* 被占用就留给下次 */ }
    }
}
function corruptLoadResult(file, fallback, e) {
    return {
        data: fallback,
        loadFailed: true,
        corruptCopy: backupCorrupt(file),
        futureVersion: 0,
        fixed: [],
        readOnly: false,
        error: e instanceof Error ? e : new Error(String(e)),
    };
}
function loadBulkSidecar(bulkFile, fallback) {
    try {
        const rawBulk = fs.readFileSync(bulkFile, 'utf8');
        const parsedBulk = JSON.parse(rawBulk, safeReviver);
        if (!parsedBulk || typeof parsedBulk !== 'object' || Array.isArray(parsedBulk)) {
            throw new Error('侧车数据根不是对象');
        }
        return { bulk: parsedBulk, errorResult: null };
    }
    catch (e) {
        const code = e && typeof e === 'object' && 'code' in e ? e.code : undefined;
        if (code === 'ENOENT')
            return { bulk: null, errorResult: null };
        return { bulk: null, errorResult: corruptLoadResult(bulkFile, fallback, e) };
    }
}
function applyBulkKeys(migration, bulk) {
    if (!migration.data)
        return;
    for (const key of storePersist.BULK_KEYS) {
        if (Object.prototype.hasOwnProperty.call(bulk, key))
            migration.data[key] = bulk[key];
    }
}
function loadWithRecovery(file, defaults) {
    const fallback = cloneDefaults(defaults);
    try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'), safeReviver);
        const migration = storeMigrations.migrateStore(parsed);
        if (!migration.ok || !migration.data)
            throw new Error('数据文件根不是对象');
        const bulkRead = loadBulkSidecar(storePersist.bulkFileOf(file), fallback);
        if (bulkRead.errorResult)
            return bulkRead.errorResult;
        if (bulkRead.bulk)
            applyBulkKeys(migration, bulkRead.bulk);
        const shape = storeShape.sanitizeStoreShape(migration.data, defaults);
        if (!shape.data)
            throw new Error('数据文件根不是对象');
        return {
            data: shape.data,
            loadFailed: !!migration.readOnly,
            corruptCopy: null,
            futureVersion: migration.readOnly ? migration.fromVersion : 0,
            fixed: shape.fixed || [],
            readOnly: !!migration.readOnly,
            error: null,
        };
    }
    catch (e) {
        const code = e && typeof e === 'object' && 'code' in e ? e.code : undefined;
        if (code === 'ENOENT') {
            return {
                data: fallback, loadFailed: false, corruptCopy: null,
                futureVersion: 0, fixed: [], readOnly: false, error: null,
            };
        }
        return corruptLoadResult(file, fallback, e);
    }
}
function assertWritable(loadFailed, futureVersion) {
    if (!loadFailed)
        return;
    throw new Error(futureVersion
        ? '数据文件来自更高版本（v' + futureVersion + '），当前程序只读，请升级后再修改'
        : '数据文件损坏，当前已停止写入；请修复或删除数据文件后重启');
}
function getOwnPath(obj, key, def) {
    if (typeof key !== 'string' || !key)
        return def;
    let cur = obj;
    for (const p of key.split('.')) {
        if (!p || p === '__proto__' || p === 'constructor' || p === 'prototype')
            return def;
        if (cur == null || typeof cur !== 'object' || !Object.prototype.hasOwnProperty.call(cur, p))
            return def;
        cur = cur[p];
    }
    return cur === undefined ? def : cur;
}
