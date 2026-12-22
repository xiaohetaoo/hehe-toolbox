"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
/* 目录树扫描 worker：在独立线程遍历目录、聚合体积并回传进度与结果。 */
const path = require("path");
const wt = require("worker_threads");
const fsp = require('fs/promises');
const agg = require('./scan-tree-agg');
const data = workerDataOf();
const port = wt.parentPort;
if (!port)
    throw new Error('scan-tree-worker 必须由 worker_threads 启动');
const root = String(data.root || '');
const maxDepthRaw = Number(data.maxDepth);
const maxDepth = Number.isFinite(maxDepthRaw) ? Math.max(0, Math.floor(maxDepthRaw)) : 64;
const dirSize = new Map();
const topFiles = [];
let totalSize = 0;
let files = 0;
let dirCount = 0;
let lastEmit = 0;
function workerDataOf() {
    const raw = wt.workerData;
    return {
        root: raw && typeof raw.root === 'string' ? raw.root : '',
        maxDepth: raw && typeof raw.maxDepth === 'number' ? raw.maxDepth : 64,
    };
}
function emitProgress() {
    const now = Date.now();
    if (now - lastEmit > 250) {
        lastEmit = now;
        const msg = { type: 'progress', files, totalSize };
        port.postMessage(msg);
    }
}
async function statLayer(paths) {
    const sizes = new Map();
    let next = 0;
    async function lane() {
        while (next < paths.length) {
            const p = paths[next++];
            try {
                const st = await fsp.stat(p);
                sizes.set(p, st.size);
            }
            catch (e) {
                /* 单个文件 stat 失败按 0 计，与主线程实现一致。 */
            }
        }
    }
    const lanes = Math.min(16, paths.length);
    const tasks = [];
    for (let i = 0; i < lanes; i++)
        tasks.push(lane());
    await Promise.all(tasks);
    return sizes;
}
async function rec(dir, depth) {
    if (depth > maxDepth)
        return;
    let entries;
    try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
    }
    catch (e) {
        return;
    }
    const filePaths = entries.filter((d) => !d.isSymbolicLink() && d.isFile()).map((d) => path.join(dir, d.name));
    const sizes = await statLayer(filePaths);
    for (const d of entries) {
        const full = path.join(dir, d.name);
        if (d.isSymbolicLink())
            continue;
        if (d.isDirectory()) {
            dirCount++;
            dirSize.set(full, 0);
            await rec(full, depth + 1);
        }
        else if (d.isFile()) {
            const size = sizes.get(full) || 0;
            files++;
            totalSize += size;
            topFiles.push({ path: full, size });
            if (topFiles.length > 400) {
                topFiles.sort((a, b) => b.size - a.size);
                topFiles.length = 200;
            }
            agg.addFileSizeToAncestors(dirSize, root, full, size);
            emitProgress();
        }
    }
}
function finishMessage() {
    topFiles.sort((a, b) => b.size - a.size);
    const topDirs = [...dirSize.entries()]
        .filter(([p]) => p !== root)
        .map(([p, size]) => ({ path: p, size }))
        .sort((a, b) => b.size - a.size)
        .slice(0, 30);
    return {
        type: 'result',
        result: { totalSize, files, dirCount, topFiles: topFiles.slice(0, 30), topDirs },
    };
}
rec(root, 0).then(() => {
    port.postMessage(finishMessage());
}).catch((err) => {
    const message = err && typeof err === 'object' && 'message' in err ? String(err.message) : String(err);
    const msg = { type: 'error', message };
    port.postMessage(msg);
});
