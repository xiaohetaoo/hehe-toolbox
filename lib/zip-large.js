"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ZIP_WORKER_MIN_BYTES = exports.LARGE_DIR_BYTES = void 0;
exports.shouldUse7za = shouldUse7za;
exports.measureDirBytes = measureDirBytes;
exports.compressDirWith7za = compressDirWith7za;
exports.compressIfLarge = compressIfLarge;
exports.shouldUseWorkerCompress = shouldUseWorkerCompress;
exports.compressInWorker = compressInWorker;
exports.extractInWorker = extractInWorker;
exports.compressIfNeeded = compressIfNeeded;
const nodePath = require("path");
const child_process_1 = require("child_process");
const LARGE_DIR_BYTES = 1024 * 1024 * 1024;
exports.LARGE_DIR_BYTES = LARGE_DIR_BYTES;
const COMPRESS_TIMEOUT_MS = 60 * 60 * 1000;
const ZIP_WORKER_MIN_BYTES = 2 * 1024 * 1024;
exports.ZIP_WORKER_MIN_BYTES = ZIP_WORKER_MIN_BYTES;
function shouldUse7za(opts) {
    const o = opts || {};
    if (Number(o.pathCount) !== 1)
        return false;
    if (!o.isDir)
        return false;
    return Number(o.bytes) > LARGE_DIR_BYTES;
}
async function measureDirBytes(dir, fsp, path, limit) {
    const cap = Number.isFinite(limit) && limit > 0 ? limit : LARGE_DIR_BYTES;
    let total = 0;
    const stack = [dir];
    while (stack.length) {
        const cur = stack.pop();
        let ents;
        try {
            ents = await fsp.readdir(cur, { withFileTypes: true });
        }
        catch (e) {
            continue;
        }
        for (const e of ents) {
            const p = path.join(cur, e.name);
            if (e.isSymbolicLink())
                continue;
            if (e.isDirectory()) {
                stack.push(p);
                continue;
            }
            if (!e.isFile())
                continue;
            try {
                total += (await fsp.stat(p)).size;
            }
            catch (e) {
                continue;
            }
            if (total > cap)
                return { bytes: total, overLimit: true };
        }
    }
    return { bytes: total, overLimit: false };
}
async function compressDirWith7za(opts) {
    const { dir, outZip, fsp, path, tempNames } = opts;
    const execFileImpl = opts.execFileImpl || child_process_1.execFile;
    let bin = null;
    try {
        bin = require('7zip-bin').path7za || null;
    }
    catch (e) {
        bin = null;
    }
    if (!bin)
        return null;
    const tmp = tempNames.tempPathFor(outZip, 'ziptmp');
    const cwd = path.dirname(dir);
    const base = path.basename(dir);
    try {
        await new Promise((resolve, reject) => {
            execFileImpl(bin, ['a', '-tzip', '-y', '-bso0', '-bsp0', tmp, base], {
                cwd, windowsHide: true, timeout: COMPRESS_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024,
            }, (err, stdout, stderr) => {
                if (err) {
                    const detail = String(stderr || '').trim() || err.message || '未知错误';
                    reject(new Error('7za 压缩失败：' + detail));
                    return;
                }
                resolve();
            });
        });
        const existed = await fsp.stat(outZip).then(() => true, () => false);
        if (existed)
            throw new Error('输出文件已存在，为避免覆盖已拒绝：' + outZip);
        await fsp.rename(tmp, outZip);
    }
    catch (err) {
        await fsp.rm(tmp, { force: true }).catch(() => { });
        throw err;
    }
    return { outZip, size: (await fsp.stat(outZip)).size, engine: '7za' };
}
async function shouldUseWorkerCompress(opts) {
    const o = opts || {};
    const paths = o.paths;
    if (!Array.isArray(paths) || !paths.length)
        return false;
    if (paths.length > 1)
        return true;
    const p = paths[0];
    if (typeof p !== 'string' || !p.trim())
        return false;
    const fsp = o.fsp || require('fs/promises');
    const pathMod = o.path || nodePath;
    try {
        const st = await fsp.stat(p);
        if (st.isDirectory()) {
            const r = await measureDirBytes(p, fsp, pathMod, ZIP_WORKER_MIN_BYTES);
            return r.overLimit;
        }
        return Number(st.size) >= ZIP_WORKER_MIN_BYTES;
    }
    catch (e) {
        return false;
    }
}
async function compressInWorker(opts) {
    const o = opts || {};
    const { paths, outZip, tempNames } = o;
    if (!Array.isArray(paths) || !outZip || !tempNames)
        return null;
    if (o.force !== true) {
        const should = await shouldUseWorkerCompress({ paths, fsp: o.fsp, path: o.path });
        if (!should)
            return null;
    }
    const runner = require('./zip-worker-run');
    const tmpPath = tempNames.tempPathFor(outZip, 'ziptmp');
    try {
        const res = await runner.runZipWorker({ op: 'compress', paths, outZip, tmpPath }, { useWorker: o.useWorker, timeoutMs: o.timeoutMs });
        if (!res)
            return null;
        return { outZip: res.outZip || outZip, size: res.size, engine: 'worker' };
    }
    catch (err) {
        await require('fs/promises').rm(tmpPath, { force: true }).catch(() => { });
        throw err;
    }
}
async function snapshotTree(fsp, pathMod, rootDir) {
    const set = new Set();
    async function walk(abs, rel) {
        let ents;
        try {
            ents = await fsp.readdir(abs, { withFileTypes: true });
        }
        catch (e) {
            return;
        }
        for (const ent of ents) {
            const childRel = rel ? rel + '/' + ent.name : ent.name;
            set.add(childRel);
            if (ent.isDirectory() && !ent.isSymbolicLink())
                await walk(pathMod.join(abs, ent.name), childRel);
        }
    }
    await walk(rootDir, '');
    return set;
}
async function cleanupNewEntries(fsp, pathMod, rootDir, before) {
    const after = await snapshotTree(fsp, pathMod, rootDir);
    const files = [], dirs = [];
    for (const rel of after) {
        if (before.has(rel))
            continue;
        let st;
        try {
            st = await fsp.lstat(pathMod.join(rootDir, rel));
        }
        catch (e) {
            continue;
        }
        if (st.isDirectory())
            dirs.push(rel);
        else
            files.push(rel);
    }
    for (const rel of files) {
        try {
            await fsp.rm(pathMod.join(rootDir, rel), { force: true });
        }
        catch (e) { }
    }
    dirs.sort((a, b) => b.split('/').length - a.split('/').length);
    for (const rel of dirs) {
        try {
            await fsp.rmdir(pathMod.join(rootDir, rel));
        }
        catch (e) { }
    }
    if (before.size === 0) {
        try {
            await fsp.rmdir(rootDir);
        }
        catch (e) { }
    }
}
async function extractInWorker(opts) {
    const o = opts || {};
    const { zipPath, outDir } = o;
    if (typeof zipPath !== 'string' || typeof outDir !== 'string')
        return null;
    if (o.force !== true) {
        let st;
        try {
            st = await require('fs/promises').stat(zipPath);
        }
        catch (e) {
            return null;
        }
        if (!st.isFile() || Number(st.size) < ZIP_WORKER_MIN_BYTES)
            return null;
    }
    const runner = require('./zip-worker-run');
    const fsp = require('fs/promises');
    let res;
    const before = await snapshotTree(fsp, nodePath, outDir);
    try {
        res = await runner.runZipWorker({ op: 'extract', zipPath, outDir }, { useWorker: o.useWorker, timeoutMs: o.timeoutMs });
    }
    catch (err) {
        await cleanupNewEntries(fsp, nodePath, outDir, before);
        throw err;
    }
    if (!res)
        return null;
    return { outDir: res.outDir || outDir, entries: Number(res.entries) || 0, engine: 'worker' };
}
async function compressIfLarge(opts) {
    const { paths, outZip, fsp, path, tempNames } = opts;
    if (!Array.isArray(paths) || paths.length !== 1)
        return null;
    const dir = paths[0];
    let st;
    try {
        st = await fsp.stat(dir);
    }
    catch (e) {
        return null;
    }
    if (!st.isDirectory())
        return null;
    const { bytes } = await measureDirBytes(dir, fsp, path, LARGE_DIR_BYTES);
    if (!shouldUse7za({ pathCount: 1, isDir: true, bytes }))
        return null;
    return compressDirWith7za({ dir, outZip: outZip, fsp: fsp, path: path, tempNames: tempNames, execFileImpl: opts.execFileImpl });
}
async function compressIfNeeded(opts) {
    const large = await compressIfLarge(opts);
    if (large)
        return large;
    const worker = await compressInWorker(opts);
    if (worker)
        return worker;
    return null;
}
