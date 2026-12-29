"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.makeDefaultStore = makeDefaultStore;
exports.typeOfKey = typeOfKey;
function makeDefaultStore(schemaVersion) {
    return {
        schemaVersion: schemaVersion,
        settings: {},
        favorites: [],
        recents: [],
        recentsPinned: [],
        quicklaunch: [],
        commands: [],
        clipHistory: [],
        notes: [],
        autostartBackup: [],
        opHistory: [],
        calcHistory: [],
    };
}
function typeOfKey(key) {
    const v = makeDefaultStore(0)[key];
    if (Array.isArray(v))
        return 'array';
    if (v && typeof v === 'object')
        return 'object';
    return 'scalar';
}
