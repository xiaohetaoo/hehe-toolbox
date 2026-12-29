"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.tempPathFor = void 0;
exports.uniquePath = uniquePath;
exports.concatFileLine = concatFileLine;
exports.placeUnique = placeUnique;
/* 文件命名/提交纯逻辑（TypeScript 源）。 */
const fs = require("fs");
const path = require("path");
const tempNames = require('./temp-names');
exports.tempPathFor = tempNames.tempPathFor;
function uniquePath(p, exists = (x) => fs.existsSync(x)) {
    if (!exists(p))
        return p;
    const dir = path.dirname(p);
    const ext = path.extname(p);
    const base = path.basename(p, ext);
    for (let i = 1; i < 1000; i++) {
        const np = path.join(dir, base + '(' + i + ')' + ext);
        if (!exists(np))
            return np;
    }
    return path.join(dir, base + '-' + Date.now() + ext);
}
function concatFileLine(p) {
    const s = String(p == null ? '' : p).replace(/\\/g, '/');
    return "file '" + s.replace(/'/g, "'\\''") + "'";
}
async function placeUnique(src, root, relName) {
    const guard = require('./path-guard');
    const base = guard.resolveInside(root, relName);
    const dir = path.dirname(base);
    const ext = path.extname(base);
    const stem = path.basename(base, ext);
    for (let i = 0; i < 10000; i++) {
        const cand = i === 0 ? base : path.join(dir, stem + '(' + i + ')' + ext);
        let fh;
        try {
            fh = await fs.promises.open(cand, 'wx');
        }
        catch (e) {
            if (e.code === 'EEXIST')
                continue;
            throw e;
        }
        try {
            await fh.close();
        }
        catch (e) { /* 关不掉也能继续 */ }
        try {
            await fs.promises.rename(src, cand);
            return cand;
        }
        catch (e) {
            await fs.promises.rm(cand, { force: true }).catch(() => { });
            throw e;
        }
    }
    throw new Error('无法生成不重名的目标路径：' + relName);
}
