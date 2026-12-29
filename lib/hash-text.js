"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.hashTextMulti = hashTextMulti;
/* 多算法文本哈希（TypeScript 源）。 */
const crypto = require("crypto");
const CHUNK = 256 * 1024;
function addHasher(hashers, algo, allowed) {
    if (!allowed.includes(algo) || hashers.some((x) => x.algo === algo))
        return;
    hashers.push({ algo, h: crypto.createHash(algo) });
}
function digestAll(hashers, input) {
    const out = {};
    for (const x of hashers)
        out[x.algo] = x.h.update(input, 'utf8').digest('hex');
    return out;
}
function yieldTick() {
    return new Promise((resolve) => {
        if (typeof globalThis.setImmediate === 'function')
            globalThis.setImmediate(resolve);
        else
            setTimeout(resolve, 0);
    });
}
function chunkEnd(str, end, len) {
    if (end < len) {
        const code = str.charCodeAt(end - 1);
        if (code >= 0xD800 && code <= 0xDBFF)
            return end + 1;
    }
    return end;
}
async function hashTextMulti(text, algos, allowed) {
    const str = String(text == null ? '' : text);
    const list = Array.isArray(algos) && algos.length ? algos : ['sha256'];
    const ok = Array.isArray(allowed) ? allowed.map(String) : ['md5', 'sha1', 'sha256', 'sha512'];
    const hashers = [];
    for (const algo of list)
        addHasher(hashers, String(algo), ok);
    if (!str.length || str.length <= CHUNK)
        return digestAll(hashers, str);
    let off = 0;
    const len = str.length;
    while (off < len) {
        const end = chunkEnd(str, Math.min(len, off + CHUNK), len);
        for (const x of hashers)
            x.h.update(str.slice(off, end), 'utf8');
        off = end;
        if (off < len)
            await yieldTick();
    }
    return digestAll(hashers, '');
}
