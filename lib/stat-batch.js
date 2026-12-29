"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_CONCURRENCY = void 0;
exports.statEach = statEach;
exports.statSizes = statSizes;
/* 批量 stat：把逐文件 await stat 改成有界并发（TypeScript 源）。 */
exports.DEFAULT_CONCURRENCY = 16;
async function statEach(fsp, paths, concurrency, shouldStop) {
    const list = Array.isArray(paths) ? paths : [];
    const out = new Map();
    if (!list.length)
        return out;
    const raw = Number(concurrency);
    const n = Number.isFinite(raw) ? Math.max(1, Math.min(64, Math.floor(raw))) : exports.DEFAULT_CONCURRENCY;
    for (let i = 0; i < list.length; i += n) {
        if (typeof shouldStop === 'function' && shouldStop())
            break;
        const slice = list.slice(i, i + n);
        const stats = await Promise.all(slice.map((p) => fsp.stat(p).then((st) => st, () => null)));
        for (let k = 0; k < slice.length; k++)
            out.set(slice[k], stats[k]);
    }
    return out;
}
async function statSizes(fsp, paths, concurrency, shouldStop) {
    const all = await statEach(fsp, paths, concurrency, shouldStop);
    const out = new Map();
    for (const [p, st] of all)
        out.set(p, st ? st.size : 0);
    return out;
}
