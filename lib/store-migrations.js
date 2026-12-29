"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CURRENT_SCHEMA_VERSION = void 0;
exports.migrateOne = migrateOne;
exports.migrateStore = migrateStore;
exports.CURRENT_SCHEMA_VERSION = 1;
function migrateOne(data, from) {
    const next = Object.assign({}, data);
    if (from === 0) {
        next.schemaVersion = 1;
        return { data: next, to: 1, changed: true };
    }
    return { data: next, to: from, changed: false };
}
function migrateStore(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return {
            ok: false, data: null, fromVersion: 0, toVersion: exports.CURRENT_SCHEMA_VERSION,
            migrated: false, readOnly: false, reason: 'root',
        };
    }
    const rawObj = raw;
    const rawVersion = rawObj.schemaVersion;
    let from = 0;
    if (rawVersion !== undefined) {
        if (typeof rawVersion !== 'number' || !Number.isInteger(rawVersion) || rawVersion < 0) {
            from = 0;
        }
        else {
            from = rawVersion;
        }
    }
    if (from > exports.CURRENT_SCHEMA_VERSION) {
        return {
            ok: true, data: rawObj, fromVersion: from, toVersion: exports.CURRENT_SCHEMA_VERSION,
            migrated: false, readOnly: true, reason: 'future',
        };
    }
    let data = rawObj;
    let to = from;
    let migrated = false;
    while (to < exports.CURRENT_SCHEMA_VERSION) {
        const step = migrateOne(data, to);
        if (step.to === to) {
            data = Object.assign({}, data, { schemaVersion: exports.CURRENT_SCHEMA_VERSION });
            to = exports.CURRENT_SCHEMA_VERSION;
            migrated = true;
            break;
        }
        data = step.data;
        to = step.to;
        migrated = migrated || step.changed;
    }
    if (data.schemaVersion !== exports.CURRENT_SCHEMA_VERSION) {
        data = Object.assign({}, data, { schemaVersion: exports.CURRENT_SCHEMA_VERSION });
        migrated = true;
    }
    return {
        ok: true, data, fromVersion: from, toVersion: exports.CURRENT_SCHEMA_VERSION,
        migrated, readOnly: false,
    };
}
