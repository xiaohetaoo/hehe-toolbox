"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_DEBOUNCE_MS = exports.BULK_KEYS = void 0;
exports.bulkFileOf = bulkFileOf;
exports.splitStore = splitStore;
exports.createStoreWriter = createStoreWriter;
const fs = require("fs");
const fsp = require("fs/promises");
const crypto = require("crypto");
exports.BULK_KEYS = ['clipHistory', 'notes', 'opHistory'];
exports.DEFAULT_DEBOUNCE_MS = 350;
function bulkFileOf(file) {
    return file.replace(/\.json$/i, '') + '.bulk.json';
}
function splitStore(data) {
    const main = {};
    const bulk = {};
    const src = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    for (const key of Object.keys(src)) {
        if (exports.BULK_KEYS.includes(key))
            bulk[key] = src[key];
        else
            main[key] = src[key];
    }
    return { main, bulk };
}
function tmpPathFor(file) {
    return file + '.tmp-' + process.pid + '-' + Date.now() + '-' + crypto.randomBytes(4).toString('hex');
}
function dropTmp(tmp) {
    try {
        fs.unlinkSync(tmp);
    }
    catch (e) { /* 已不存在 */ }
}
function writeSyncAtomic(file, text) {
    const tmp = tmpPathFor(file);
    try {
        fs.writeFileSync(tmp, text);
        fs.renameSync(tmp, file);
    }
    catch (e) {
        dropTmp(tmp);
        throw e;
    }
}
async function writeAsyncAtomic(file, text, isStale) {
    const tmp = tmpPathFor(file);
    try {
        await fsp.writeFile(tmp, text);
        if (isStale()) {
            dropTmp(tmp);
            return false;
        }
        fs.renameSync(tmp, file);
        return true;
    }
    catch (e) {
        dropTmp(tmp);
        throw e;
    }
}
function createStoreWriter(opts) {
    const resolveFile = () => {
        const f = typeof opts.getFile === 'function' ? opts.getFile() : opts.getFile;
        if (typeof f !== 'string' || !f)
            throw new Error('store file path missing');
        return f;
    };
    const debounceMs = typeof opts.debounceMs === 'number' ? opts.debounceMs : exports.DEFAULT_DEBOUNCE_MS;
    let timer = null;
    let epoch = 0;
    let dirty = false;
    let pumping = null;
    const waiters = [];
    function snapshots() {
        const split = splitStore(opts.getData());
        return { main: JSON.stringify(split.main), bulk: JSON.stringify(split.bulk) };
    }
    async function pumpOnce(file, myEpoch) {
        const snap = snapshots();
        if (myEpoch !== epoch)
            return;
        const okBulk = await writeAsyncAtomic(bulkFileOf(file), snap.bulk, () => myEpoch !== epoch);
        if (!okBulk || myEpoch !== epoch)
            return;
        await writeAsyncAtomic(file, snap.main, () => myEpoch !== epoch);
    }
    function pump() {
        if (pumping)
            return pumping;
        pumping = (async () => {
            let lastErr = null;
            while (dirty) {
                dirty = false;
                const myEpoch = epoch;
                try {
                    await pumpOnce(resolveFile(), myEpoch);
                }
                catch (e) {
                    lastErr = e instanceof Error ? e : new Error(String(e));
                }
            }
            pumping = null;
            const list = waiters.splice(0);
            for (const w of list) {
                if (lastErr)
                    w.reject(lastErr);
                else
                    w.resolve();
            }
        })();
        return pumping;
    }
    function flush() {
        if (timer) {
            clearTimeout(timer);
            timer = null;
        }
        dirty = true;
        return new Promise((resolve, reject) => {
            waiters.push({ resolve, reject });
            pump();
        });
    }
    function schedule() {
        if (timer)
            clearTimeout(timer);
        timer = setTimeout(() => {
            timer = null;
            flush().catch((e) => {
                const err = e instanceof Error ? e : new Error(String(e));
                if (typeof opts.onError === 'function') {
                    try {
                        opts.onError(err);
                    }
                    catch (e2) { /* 忽略回调异常 */ }
                }
            });
        }, debounceMs);
    }
    function flushSync() {
        if (timer) {
            clearTimeout(timer);
            timer = null;
        }
        dirty = false;
        epoch++;
        const file = resolveFile();
        const snap = snapshots();
        writeSyncAtomic(bulkFileOf(file), snap.bulk);
        writeSyncAtomic(file, snap.main);
    }
    function cancelPending() {
        if (timer) {
            clearTimeout(timer);
            timer = null;
        }
        dirty = false;
    }
    return { flush, schedule, flushSync, cancelPending };
}
