"use strict";
/* 主进程通用系统助手：命令执行（UTF-8/GBK）、PowerShell 封装、路径与跨盘搬运。 */
const child_process_1 = require("child_process");
const fs = require("fs");
const path = require("path");
const pathGuard = require("../lib/path-guard");
const fsp = fs.promises;
const { normalizePowerShell } = require('../lib/ps-path');
const { sanitizeCmdError } = require('../lib/cmd-sanitize');
const fsExists = require('../lib/fs-exists');
const tempNames = require('../lib/temp-names');
function errorCode(err) {
    if (err && typeof err === 'object' && 'code' in err) {
        const code = err.code;
        if (typeof code === 'string' || typeof code === 'number')
            return code;
    }
    return undefined;
}
function errorLabel(err) {
    const code = errorCode(err);
    if (code !== undefined)
        return String(code);
    if (err && typeof err === 'object' && 'message' in err)
        return String(err.message || '');
    return String(err);
}
function errorText(err) {
    if (err && typeof err === 'object' && 'message' in err) {
        return String(err.message || '');
    }
    return String(err);
}
function runCmd(cmd, args, opts = {}) {
    function decodeRunOutput(enc, stdout, stderr) {
        if (enc !== 'gbk') {
            return {
                stdout: typeof stdout === 'string' ? stdout : stdout.toString('utf8'),
                stderr: typeof stderr === 'string' ? stderr : stderr.toString('utf8'),
            };
        }
        const dec = new TextDecoder('gbk');
        return {
            stdout: dec.decode(typeof stdout === 'string' ? Buffer.from(stdout) : stdout),
            stderr: dec.decode(typeof stderr === 'string' ? Buffer.from(stderr) : stderr),
        };
    }
    function runCmdFailure(err, args2, code, timedOut, opts2, out) {
        if (opts2.throwOnNonZero && err) {
            const e0 = sanitizeCmdError(err, args);
            if (timedOut) {
                e0.code = 'CMD_TIMEOUT';
                e0.timedOut = true;
            }
            return e0;
        }
        if (code !== 0 && !opts2.allowNonZero) {
            const e2 = sanitizeCmdError(err, args);
            e2.stdout = out.stdout || '';
            e2.stderr = out.stderr || '';
            e2.code = timedOut ? 'CMD_TIMEOUT' : code;
            e2.timedOut = timedOut;
            return e2;
        }
        return null;
    }
    cmd = normalizePowerShell(cmd);
    const enc = opts.encoding || 'utf8';
    return new Promise((resolve, reject) => {
        const execOpts = {
            windowsHide: true,
            timeout: opts.timeout || 30000,
            maxBuffer: 32 * 1024 * 1024,
            cwd: opts.cwd,
            encoding: enc === 'gbk' ? 'buffer' : enc,
        };
        (0, child_process_1.execFile)(cmd, args, execOpts, (err, stdout, stderr) => {
            const out = decodeRunOutput(enc, stdout, stderr);
            const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0;
            const timedOut = Boolean(err && (err.killed || err.signal === 'SIGTERM'));
            const failure = runCmdFailure(err, args, code, timedOut, opts, out);
            if (failure) {
                reject(failure);
                return;
            }
            resolve({ stdout: out.stdout || '', stderr: out.stderr || '', code, timedOut });
        });
    });
}
// Windows PowerShell 输出默认是 OEM 代码页（GBK），强制其以 UTF-8 输出，避免中文乱码
function ps(script, timeout = 30000, cwd) {
    return runCmd('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; ' + script], { timeout, encoding: 'utf8', cwd });
}
async function psSoft(script, timeout = 30000) {
    try {
        return await ps(script, timeout);
    }
    catch (err) {
        return { stdout: '', stderr: '', code: -1, failed: true, error: errorText(err) };
    }
}
// 异步存在性判断：只有 ENOENT/ENOTDIR 算不存在，权限/占用错误必须抛出。
async function pathExists(p) { return fsExists.lstatExists(fsp, p); }
async function uniqueTarget(root, relName) {
    const base = pathGuard.resolveInside(root, relName);
    if (!(await pathExists(base)))
        return base;
    const dir = path.dirname(base);
    const ext = path.extname(base);
    const stem = path.basename(base, ext);
    for (let i = 1; i < 10000; i++) {
        const cand = path.join(dir, `${stem}(${i})${ext}`);
        if (!(await pathExists(cand)))
            return cand;
    }
    throw new Error('无法生成不重名的目标路径：' + relName);
}
async function moveFile(src, dst) {
    try {
        await fsp.rename(src, dst);
        return { moved: true, copied: false };
    }
    catch (err) {
        if (errorCode(err) === 'EXDEV') {
            const st = await fsp.stat(src);
            if (st.isDirectory()) {
                await fsp.cp(src, dst, { recursive: true, force: true });
                const dstSt = await fsp.stat(dst).catch(() => null);
                if (!dstSt || !dstSt.isDirectory()) {
                    await fsp.rm(dst, { recursive: true, force: true }).catch(() => { });
                    throw new Error('跨盘搬运失败：目录复制后目标不存在');
                }
                const rmErr = await fsp.rm(src, { recursive: true, force: true }).catch((e) => e);
                if (rmErr)
                    console.warn('[fs] 跨盘搬运：目标已就位但源删除失败，源仍保留：' + src + '（' + errorLabel(rmErr) + '）');
                return { moved: true, copied: true, srcLeftBehind: Boolean(rmErr) };
            }
            await fsp.copyFile(src, dst);
            const dstSt = await fsp.stat(dst).catch(() => null);
            if (!dstSt || dstSt.size !== st.size) {
                // 复制不完整：删掉半成品，源保持不动，让调用方看到真实失败
                await fsp.rm(dst, { force: true }).catch(() => { });
                throw new Error('跨盘搬运失败：复制后大小不符（源 ' + st.size + ' / 目标 ' + (dstSt ? dstSt.size : 0) + '）');
            }
            const rmErr2 = await fsp.rm(src, { force: true }).catch((e) => e);
            if (rmErr2)
                console.warn('[fs] 跨盘搬运：目标已就位但源删除失败，源仍保留：' + src + '（' + errorLabel(rmErr2) + '）');
            return { moved: true, copied: true, srcLeftBehind: Boolean(rmErr2) };
        }
        throw err;
    }
}
function isOwnTempName(name) { return tempNames.isOwnTempName(name); }
const PS_PATH_BATCH = 60;
module.exports = {
    runCmd, ps, psSoft, pathExists, uniqueTarget, moveFile, isOwnTempName, PS_PATH_BATCH,
};
