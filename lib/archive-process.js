"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.checkOutput = checkOutput;
exports.extractLimited = extractLimited;
const fs = require("fs");
const path = require("path");
const childProcess = require("child_process");
const guard = require("./archive-guard");
async function safeLstat(file) {
    try {
        return await fs.promises.lstat(file);
    }
    catch (e) {
        if (e.code === 'ENOENT')
            return null;
        throw e;
    }
}
async function readOutputDir(dir, allowMissingRoot) {
    try {
        return await fs.promises.readdir(dir, { withFileTypes: true });
    }
    catch (e) {
        if (e.code === 'ENOENT' && allowMissingRoot)
            return null;
        throw e;
    }
}
async function readEntrySize(file, dir, entry, depth, cap, state, pending) {
    if (entry.isSymbolicLink())
        throw guard.err('SYMLINK', '拒绝解压链接条目');
    if (entry.isDirectory()) {
        pending.push([file, depth + 1]);
        return;
    }
    const stat = await safeLstat(file);
    if (!stat)
        return;
    if (!stat.isFile())
        throw guard.err('SPECIAL_ENTRY', '拒绝解压特殊条目');
    state.total += stat.size;
    if (stat.size > cap.maxEntryBytes || state.total > cap.maxTotalBytes)
        throw guard.err('TOO_LARGE', '实际解压数据超过安全上限，已停止解压');
}
async function checkOutput(root, limits = {}, opts = {}) {
    const allowMissingRoot = !!(opts && opts.allowMissingRoot);
    const cap = { ...guard.DEFAULT_LIMITS, ...limits };
    const pending = [[root, 0]];
    const state = { count: 0, total: 0 };
    while (pending.length) {
        const item = pending.pop();
        if (!item)
            break;
        const [dir, depth] = item;
        if (depth > cap.maxDepth)
            throw guard.err('TOO_DEEP', '解压目录层级超过上限');
        const entries = await readOutputDir(dir, allowMissingRoot);
        if (!entries)
            continue;
        for (const entry of entries) {
            state.count++;
            if (state.count > cap.maxEntries)
                throw guard.err('TOO_MANY_ENTRIES', '实际解压条目数超过上限');
            await readEntrySize(path.join(dir, entry.name), dir, entry, depth, cap, state, pending);
        }
    }
    return { bytes: state.total, entries: state.count };
}
function extractLimited(bin, args, options) {
    const { root, limits, timeout = 600000, pollMs = 100, spawnImpl = childProcess.spawn } = options;
    return new Promise((resolve, reject) => {
        let child;
        try {
            child = spawnImpl(bin, args, { windowsHide: true });
        }
        catch (e) {
            reject(e);
            return;
        }
        let failure = null, stdout = '', stderr = '', closed = false, checking = false;
        let currentCheck = Promise.resolve();
        const stop = (error) => {
            if (failure)
                return;
            failure = error;
            try {
                child.kill('SIGKILL');
            }
            catch (e) { }
        };
        const interval = setInterval(() => {
            if (checking || closed)
                return;
            checking = true;
            currentCheck = checkOutput(root, limits, { allowMissingRoot: true }).then(() => { }, stop).finally(() => { checking = false; });
        }, pollMs);
        const deadline = setTimeout(() => stop(guard.err('TIMEOUT', '解压超时，已停止')), timeout);
        child.stdout.on('data', (data) => { stdout = (stdout + String(data)).slice(-16000); });
        child.stderr.on('data', (data) => { stderr = (stderr + String(data)).slice(-16000); });
        child.once('error', (error) => {
            failure = error;
            try {
                child.kill('SIGKILL');
            }
            catch (e) { }
            clearInterval(interval);
            clearTimeout(deadline);
            reject(error);
        });
        child.once('close', async (code) => {
            closed = true;
            clearInterval(interval);
            clearTimeout(deadline);
            try {
                await currentCheck;
                if (failure)
                    throw failure;
                if (code === 0)
                    await checkOutput(root, limits);
                resolve({ code, stdout, stderr });
            }
            catch (e) {
                reject(e);
            }
        });
    });
}
