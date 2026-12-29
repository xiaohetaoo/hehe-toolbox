"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MAX_ENTRIES = void 0;
exports.keyOf = keyOf;
exports.mark = mark;
exports.forget = forget;
exports.isOwn = isOwn;
exports.size = size;
/* 本应用自产出文件登记表（TypeScript 源）。 */
const path = require("path");
const tempNames = require('./temp-names');
exports.MAX_ENTRIES = 5000;
const OWN = new Map();
function keyOf(p) {
    try {
        return path.resolve(String(p)).toLowerCase();
    }
    catch (e) {
        return null;
    }
}
function mark(p) {
    const k = keyOf(p);
    if (!k)
        return false;
    if (OWN.has(k))
        OWN.delete(k);
    OWN.set(k, true);
    while (OWN.size > exports.MAX_ENTRIES)
        OWN.delete(OWN.keys().next().value);
    return true;
}
function forget(p) {
    const k = keyOf(p);
    if (k)
        OWN.delete(k);
    return !!k;
}
function isOwn(p, o) {
    const k = keyOf(p);
    if (!k)
        return false;
    if (OWN.has(k))
        return true;
    const opt = o || {};
    const inside = (roots) => (Array.isArray(roots) ? roots : [])
        .map((x) => keyOf(x)).filter((r) => Boolean(r))
        .some((r) => k === r || k.startsWith(r + path.sep) || k.startsWith(r + '/'));
    if (inside(opt.ownDirs))
        return true;
    if (!tempNames.isOwnTempName(path.basename(k)))
        return false;
    return inside(opt.tempRoots);
}
function size() { return OWN.size; }
