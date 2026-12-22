"use strict";
/* 设计说明与历史注记见 docs/dev-notes/ipc-media-ffmpeg.md */
const lazyRequire = require('../lib/lazy-require');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const zlib = require('zlib');
const childProc = require('child_process');
const { spawn, spawnSync } = childProc;
const { verifyDownloadedSha256, collectZipTargets } = require('../lib/ffmpeg-integrity');
const { spawnDetached } = require('../lib/spawn-detached');
const { dialog } = require('electron');
const CH = require('../lib/channels').CHANNELS; // IPC 通道名唯一来源
const hwEncode = require('../lib/hw-encode');
/* concat 清单行的转义（单引号路径）：纯函数，与测试共享同一份。 */
const { concatFileLine } = require('../lib/fs-ops');
/**
 * @param {object} ctx  见 ipc/ctx.js（win / jobs / isWin / send / nextJobSeq）
 * @param {object} deps 由 main.js 注入
 * @param {Function} deps.handle         带门禁与错误包装的 ipcMain.handle 包装
 * @param {Function} deps.send           向发起调用的窗口推送（ALS 三档路由版；
 *   不能用 ctx.send —— 那个只发主窗，独立工具窗口的进度会全部跑到主窗去）
 * @param {Function} deps.runCmd         跑命令（非零不抛）
 * @param {Function} deps.pathExists
 * @param {Function} deps.fmtErr
 * @param {Function} deps.storeGet
 * @param {Function} deps.storeSet
 * @param {Function} deps.moveFile
 * @param {Function} deps.uniqueTarget
 * @param {Function} deps.setLatestCancelable  等价于搬走前的 `latestCancelable = X`
 * @param {Function} deps.tempDir        等价于 app.getPath('temp')
 * @param {Function} deps.userDataDir    等价于 app.getPath('userData')
 * @param {object}   deps.pathGuard      lib/path-guard
 * @param {object}   deps.tempNames      lib/temp-names
 * @param {object}   deps.targetSize     lib/target-size
 * @param {new (p?: string) => {getEntries: Function, extractEntryTo: Function}} deps.AdmZip
 *                                      adm-zip 的构造函数（用 new 调用）
 * @param {Function} deps.downloadToFile  通用断点续传下载器（定义在 main.js，
 *                                       net:download 与 ffmpeg:download 共用）
 * @returns {void} 全部 IPC 都在这里就地注册，没有返回值
 */
/**
 * 解析界面里的时间输入：`30`、`00:30`、`01:02:03.5` 都接受。
 * 旧实现直接 `Number(opts.ss)` —— 输入框占位符写的是 `00:00`，
 * 用户按提示填 `00:30` 会被判成「开始时间必须是非负数字（秒）」。
 * 这里同时兼容秒数与 ffmpeg 常用的 mm:ss / hh:mm:ss。
 *
 * 【2026-12-10：别把 Number() 原本接受的写法也一起挡掉】
 * 第一版用 `/^\d+(?:\.\d+)?$/`，于是 `.5`（半秒）、`30.` 这类
 * Number() 认的写法被判成「格式无效」—— 用户原来能填的现在填不了。
 * 这里放宽成「数字 + 可选小数部分 / 纯小数」，但仍然拒绝
 * `1e3` / `0x10`（那是科学计数法与十六进制，不是时间写法）。
 */
const DECIMAL_RE = /^(?:\d+(?:\.\d*)?|\.\d+)$/;
function parseTimeSpec(v, label) {
    const s = v == null ? '' : String(v).trim();
    if (!s)
        return 0;
    if (DECIMAL_RE.test(s)) {
        const n = Number(s);
        if (Number.isFinite(n))
            return n;
    }
    const parts = s.split(':');
    if (parts.length === 2 || parts.length === 3) {
        if (parts.every((p) => DECIMAL_RE.test(p.trim()))) {
            const nums = parts.map((p) => Number(p));
            if (nums.every((n) => Number.isFinite(n) && n >= 0)) {
                return nums.reduce((total, n) => total * 60 + n, 0);
            }
        }
    }
    throw new Error(label + '格式无效，请填秒数或 mm:ss（如 00:30）');
}
module.exports = function register(ctx, deps) {
    const { handle, runCmd, pathExists, fmtErr, send, storeGet, storeSet, moveFile, uniqueTarget, setLatestCancelable, tempDir, userDataDir, pathGuard, tempNames, targetSize, AdmZip, downloadToFile, } = deps;
    const { jobs, isWin } = ctx;
    function assertOutDir(dir, label = '输出目录') {
        if (typeof dir !== 'string' || !dir.trim())
            throw new Error(label + '不能为空');
        const prot = pathGuard.isProtectedForModify(dir);
        if (prot.protected || pathGuard.isCriticalPath(dir)) {
            throw new Error(label + '位于受保护位置，已拒绝：' + (prot.reason || dir));
        }
        return dir;
    }
    let hwCache = { ffmpeg: null, promise: null };
    /**
     * 取硬件编码探测结果（带缓存）。
     * @returns {Promise<{available:boolean,family:string|null,name:string|null,encoders:object}>}
     */
    function getHwProbe() {
        const ffmpeg = findFfmpeg();
        if (!ffmpeg)
            return Promise.resolve({ available: false, family: null, name: null, encoders: {}, probed: [] });
        if (hwCache.ffmpeg === ffmpeg && hwCache.promise)
            return hwCache.promise;
        const p = (async () => {
            try {
                const r = await runCmd(ffmpeg, ['-hide_banner', '-encoders'], { timeout: 15000 });
                const cands = hwEncode.listCandidates(r.stdout);
                if (!cands.length)
                    return { available: false, family: null, name: null, encoders: {}, probed: [] };
                return hwEncode.detectEncoder(ffmpeg, cands);
            }
            catch (e) {
                console.error('[hw-encode] 探测失败，回退 CPU：', e && e.message);
                return { available: false, family: null, name: null, encoders: {}, probed: [] };
            }
        })();
        hwCache = { ffmpeg, promise: p };
        return p;
    }
    function crfOrDefault(v, fallback) {
        if (v == null || String(v).trim() === '')
            return fallback;
        const n = Number(v);
        return Number.isFinite(n) ? n : fallback;
    }
    /**
     * 组装视频编码参数（CPU 或硬件）。
     *
     * 【这个函数是「为什么用户觉得加速没生效」的唯一答案】
     * 三条回退路径都在这里显式返回 hw:false，调用方据此在进度里如实告知：
     *   ① 用户没开开关            → 用 CPU
     *   ② 本机没有可用硬件        → 用 CPU
     *   ③ 探测到的是 h264 但用户要 hevc → 用 CPU（两个能力位独立）
     *
     * @param {object} o
     * @param {string} o.vcodec 界面选的 vcodec（'' / 'libx265' / 'copy'）
     * @param {number} o.crf
     * @param {string} o.preset CPU preset（硬件走自己的 preset）
     * @returns {Promise<{args:string[], hw:boolean, encoder:string, family:string|null}>}
     */
    async function videoEncodeArgs(o) {
        const want = o && o.vcodec === 'libx265' ? 'hevc' : 'h264';
        let pref = null;
        try {
            pref = await storeGet('settings.hwAccel', null);
        }
        catch (e) {
            pref = null;
        }
        let enabled;
        let probe = { available: false, encoders: {} };
        if (pref === null || pref === undefined) {
            /* 没设置过：先探一次，能探到就默认用硬件（这就是用户要的"默认开启"） */
            probe = await getHwProbe();
            enabled = !!probe.available;
        }
        else {
            enabled = pref === true;
            if (enabled)
                probe = await getHwProbe();
        }
        const pick = hwEncode.pickVideoEncoder({ enabled, probe, codec: want });
        if (pick.hw) {
            return {
                args: ['-c:v', pick.name, ...hwEncode.hwQualityArgs(pick.family, o.crf)],
                hw: true, encoder: pick.name, family: pick.family,
            };
        }
        const name = want === 'hevc' ? 'libx265' : 'libx264';
        return { args: ['-c:v', name, '-crf', String(crfOrDefault(o.crf, 23)), '-preset', String(o.preset || 'veryfast')], hw: false, encoder: name, family: null };
    }
    async function runEncodeWithFallback(o) {
        const once = (args) => new Promise((resolve) => {
            const proc = spawn(findFfmpeg(), args, { windowsHide: true });
            o.onProc && o.onProc(proc);
            let errOut = '', progBuf = '';
            proc.stdout.on('data', (d) => {
                progBuf += String(d);
                const lines = progBuf.split('\n');
                progBuf = lines.pop() || '';
                for (const line of lines)
                    o.onLine && o.onLine(line);
            });
            proc.stderr.on('data', (d) => { errOut += String(d); if (errOut.length > 20000)
                errOut = errOut.slice(-8000); });
            proc.on('exit', (code) => resolve({ code, errOut }));
            proc.on('error', (err) => resolve({ code: -1, errOut: err.message }));
        });
        const first = await once(o.args);
        if (first.code === 0 || !o.hw)
            return { ...first, usedHw: !!o.hw, fellBack: false };
        if (o.isCancelled && o.isCancelled())
            return { ...first, usedHw: true, fellBack: false };
        try {
            await fsp.rm(o.out, { force: true });
        }
        catch (e) { }
        const cpuArgs = typeof o.rebuildCpu === 'function' ? o.rebuildCpu() : null;
        if (!cpuArgs)
            return { ...first, usedHw: true, fellBack: false };
        /* 告诉界面"硬件没成，正在改用 CPU" —— 否则用户会以为软件卡住了 */
        if (o.notify)
            o.notify();
        const second = await once(cpuArgs);
        return { ...second, usedHw: false, fellBack: true };
    }
    function killFfmpegTree(proc) {
        if (!proc)
            return;
        try {
            if (typeof proc.kill === 'function')
                proc.kill();
        }
        catch (err) { /* 已退出 */ }
        if (isWin && proc.pid) {
            /* 火后不理：spawnDetached 内部已挂 error 监听，起不来也不会变成 uncaughtException。 */
            try {
                spawnDetached('taskkill', ['/pid', String(proc.pid), '/t', '/f']);
            }
            catch (err) { /* 进程可能刚好自己退了 */ }
        }
    }
    /* ======================= 以下为逐字搬来的实现 ======================= */
    /* ================= IPC: ffmpeg 环境与音视频处理 ================= */
    function binDir() { return path.join(userDataDir(), 'bin'); }
    const { makeProgressGate, makeMediaLocator } = require('../lib/media-detect');
    const mediaLoc = makeMediaLocator({ storeGet, binDir, fs, spawnSync });
    const { findFfmpeg, findFfprobe } = mediaLoc;
    const invalidateFfmpegCache = mediaLoc.invalidate;
    async function probeDurationSec(input) {
        try {
            const ffprobe = findFfprobe();
            if (!ffprobe)
                return 0;
            const r = await runCmd(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', input], { timeout: 15000 });
            return parseFloat((JSON.parse(r.stdout).format || {}).duration) || 0;
        }
        catch (err) {
            return 0;
        }
    }
    handle(CH.FFMPEG.STATUS, async () => {
        const cached = mediaLoc.cachedStatus();
        if (cached)
            return Object.assign({}, cached, { binDir: binDir() });
        const ffmpeg = findFfmpeg(), ffprobe = findFfprobe();
        let version = null;
        if (ffmpeg) {
            try {
                version = ((await runCmd(ffmpeg, ['-version'], { timeout: 8000 })).stdout || '').split(/\r?\n/)[0];
            }
            catch (e) { }
        }
        const data = { ffmpeg, ffprobe, binDir: binDir(), version };
        mediaLoc.rememberStatus(data);
        return data;
    });
    handle(CH.FFMPEG.HW_PROBE, async () => {
        const ffmpeg = findFfmpeg();
        if (!ffmpeg)
            return { available: false, family: null, name: null, encoders: {}, probed: [], reason: 'NO_FFMPEG' };
        const probe = await getHwProbe();
        let enabled = false;
        try {
            enabled = (await storeGet('settings.hwAccel', false)) === true;
        }
        catch (e) { }
        return { ...probe, enabled, ffmpeg };
    });
    handle(CH.FFMPEG.PICK, async (e) => {
        invalidateFfmpegCache();
        /* ctx.win 是 getter，每次读都是当前主窗（见上方解构处的说明） */
        const picked = await dialog.showOpenDialog(ctx.win || null, {
            title: '选择 ffmpeg.exe（可多选，同时选上 ffprobe.exe）',
            properties: ['openFile', 'multiSelections'],
            filters: [{ name: '可执行文件', extensions: ['exe'] }]
        });
        if (picked.canceled || !picked.filePaths.length)
            return { picked: [] };
        await fsp.mkdir(binDir(), { recursive: true });
        const copied = [];
        for (const src of picked.filePaths) {
            const name = path.basename(src).toLowerCase();
            if (name === 'ffmpeg.exe' || name === 'ffprobe.exe') {
                /* 同上面 gz 分支：先临时名再改名，避免复制中断留下半截 exe */
                const dest = path.join(binDir(), name);
                const tmp = tempNames.writeTmp(dest, 'ffpick' + process.pid + '-' + Date.now());
                try {
                    await fsp.copyFile(src, tmp);
                    await fsp.rename(tmp, dest);
                }
                catch (err) {
                    await fsp.rm(tmp, { force: true }).catch(() => { });
                    throw err;
                }
                copied.push(name);
            }
        }
        if (!copied.includes('ffmpeg.exe')) {
            const first = picked.filePaths[0];
            try {
                const r = await runCmd(first, ['-version'], { timeout: 8000, throwOnNonZero: true });
                const ver = String(r.stdout || '') + String(r.stderr || '');
                if (!/ffmpeg version/i.test(ver))
                    throw new Error('输出里没有 ffmpeg version，不是 ffmpeg');
                const dest = path.join(binDir(), 'ffmpeg.exe');
                if (fs.existsSync(dest)) {
                    const old = await runCmd(dest, ['-version'], { timeout: 8000 }).catch(() => null);
                    if (old && /ffmpeg version/i.test(String(old.stdout || ''))) {
                        // 已有可用的 ffmpeg，不覆盖：静默替换是破坏性的，且用户没要求
                        return { picked: copied, binDir: binDir(), skipped: '已有可用的 ffmpeg，未覆盖' };
                    }
                }
                const tmp2 = tempNames.writeTmp(dest, 'ffpick2-' + process.pid + '-' + Date.now());
                try {
                    await fsp.copyFile(first, tmp2);
                    await fsp.rename(tmp2, dest);
                }
                catch (e) {
                    await fsp.rm(tmp2, { force: true }).catch(() => { });
                    throw e;
                }
                copied.push('ffmpeg.exe');
            }
            catch (err) { /* 不是 ffmpeg：保持原状，不复制 */ }
        }
        return { picked: copied, binDir: binDir() };
    });
    /* 下载源固定版本并带实测 SHA-256：下载后先校验摘要，匹配才允许解压执行（升级时同步 URL 与 sha256）。 */
    const FFMPEG_SOURCES = {
        npmmirror: { name: 'npmmirror 国内镜像（推荐，约 59MB，含 ffprobe）', type: 'gz-pair', items: [
                { url: 'https://registry.npmmirror.com/-/binary/ffmpeg-static/b6.1.1/ffmpeg-win32-x64.gz', exe: 'ffmpeg.exe', sha256: '8883a3dffbd0a16cf4ef95206ea05283f78908dbfb118f73c83f4951dcc06d77' },
                { url: 'https://registry.npmmirror.com/-/binary/ffmpeg-static/b6.1.1/ffprobe-win32-x64.gz', exe: 'ffprobe.exe', sha256: 'f309e6223ad89d2fe54bccd420a7709b66fd27540674e92309578ed491a43c8d' }
            ] },
        gyan: { name: 'gyan.dev 官方 9.0.2 整合包（约 109MB，含 ffprobe）', type: 'zip',
            url: 'https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-9.0.2-essentials_build.zip', sha256: '60f467265b1e312373dbcd92200c2618a74850f98d3d078e94296bb3fa2047ba' },
        btbn: { name: 'BtbN 固定构建（约 196MB，含 ffprobe）', type: 'zip',
            url: 'https://github.com/BtbN/FFmpeg-Builds/releases/download/autobuild-2026-12-17-12-44/ffmpeg-N-130109-g56e11dfd4e-win64-gpl.zip', sha256: 'd2dc94a644b9f9fbaa443c6eae7672af47ed34c7dfd4d2ec5f1889d83c7a614b' },
    };
    handle(CH.FFMPEG.DOWNLOAD, async (e, sourceId, requestId) => {
        const src = FFMPEG_SOURCES[sourceId] || FFMPEG_SOURCES.npmmirror;
        const reqId = String(requestId || '');
        let id = /^\d{1,18}$/.test(reqId) ? 'dl' + reqId : 'dl' + (ctx.nextJobSeq());
        if (jobs.has(id)) {
            let n = 0;
            do {
                n++;
                id = 'dl' + reqId + '.' + n;
            } while (jobs.has(id) && n < 1000);
            if (jobs.has(id))
                id = 'dl' + (ctx.nextJobSeq());
        }
        const ctrl = new AbortController();
        const bin = assertOutDir(binDir(), '安装目录');
        fs.mkdirSync(bin, { recursive: true });
        jobs.set(id, { cancel: () => ctrl.abort() });
        setLatestCancelable(() => ctrl.abort());
        try {
            if (src.type === 'gz-pair') {
                const files = src.items || [];
                let idx = 0;
                for (const item of files) {
                    idx++;
                    const exeName = item.exe;
                    const gzName = String(item.url || '').split('/').pop();
                    const tmp = tempNames.tempPathFor(path.join(tempDir(), gzName), 'ffdl' + id);
                    const emitLabel = () => send('job:stream', { id, data: JSON.stringify({ stage: 'label', label: `文件 ${idx}/2：${exeName}` }) });
                    emitLabel();
                    await downloadToFile(item.url, tmp, id, ctrl, `文件 ${idx}/2：${exeName}`);
                    send('job:stream', { id, data: JSON.stringify({ stage: 'verify', label: `校验 ${exeName} 完整性` }) });
                    try {
                        await verifyDownloadedSha256(tmp, item.sha256, exeName);
                        send('job:stream', { id, data: JSON.stringify({ stage: 'extract', label: `解压 ${exeName}` }) });
                        /* 同步读写 30MB gz（解出 ~80MB）会冻住主进程几百毫秒：改异步读 + 线程池解压 + 异步写 */
                        const gz = await fsp.readFile(tmp);
                        const MAX_EXE_BYTES = 300 * 1024 * 1024;
                        const out = await new Promise((res, rej) => zlib.gunzip(gz, { maxOutputLength: MAX_EXE_BYTES }, (e, d) => (e ? rej(e) : res(d))));
                        if (!out || out.length < 64 || out[0] !== 0x4d || out[1] !== 0x5a) {
                            throw new Error(exeName + ' 解压结果不是有效的 Windows 可执行文件，已拒绝写入');
                        }
                        /* 先写同目录临时名再改名：半截 exe 会被 findFfmpeg 认成可用；rename 只动元数据，保持同步 */
                        const dest = path.join(binDir(), exeName);
                        const wtmp = tempNames.writeTmp(dest, 'ffdl' + process.pid + '-' + Date.now());
                        try {
                            await fsp.writeFile(wtmp, out);
                            fs.renameSync(wtmp, dest);
                        }
                        catch (e) {
                            try {
                                fs.rmSync(wtmp, { force: true });
                            }
                            catch (e2) { }
                            throw e;
                        }
                    }
                    finally {
                        fs.rmSync(tmp, { force: true });
                    }
                }
                invalidateFfmpegCache();
                const ffmpeg = findFfmpeg();
                send('job:stream', { id, data: JSON.stringify({ stage: 'done' }) });
                return { ok: true, ffmpeg, ffprobe: findFfprobe(), found: 2 };
            }
            // zip 整合包
            /* 同样不能固定：两个并发安装会写同一个 zip，AdmZip 读到半个文件。 */
            const zipPath = tempNames.tempPathFor(path.join(tempDir(), 'ffmpeg-pack.zip'), 'ffdl' + id);
            try {
                await downloadToFile(src.url, zipPath, id, ctrl, '整合包');
                send('job:stream', { id, data: JSON.stringify({ stage: 'verify', label: '校验安装包完整性' }) });
                await verifyDownloadedSha256(zipPath, src.sha256, 'FFmpeg 安装包');
                send('job:stream', { id, data: JSON.stringify({ stage: 'extract' }) });
                const zip = new (AdmZip || lazyRequire('adm-zip'))(zipPath);
                const targets = collectZipTargets(zip.getEntries());
                for (const entry of targets)
                    zip.extractEntryTo(entry, binDir(), false, true);
                if (!targets.length)
                    throw new Error('压缩包中未找到 ffmpeg.exe / ffprobe.exe');
                invalidateFfmpegCache();
                const ffmpeg = findFfmpeg();
                send('job:stream', { id, data: JSON.stringify({ stage: 'done' }) });
                return { ok: true, ffmpeg, ffprobe: findFfprobe(), found: targets.length };
            }
            finally {
                await fsp.rm(zipPath, { force: true }).catch(() => { });
            }
        }
        catch (err) {
            if (err.name === 'AbortError')
                throw new Error('下载已取消');
            throw err;
        }
        finally {
            jobs.delete(id);
        }
    });
    handle(CH.FFMPEG.REMOVE, async () => {
        await fsp.rm(binDir(), { recursive: true, force: true });
        storeSet('settings.ffmpegPath', undefined);
        storeSet('settings.ffprobePath', undefined);
        invalidateFfmpegCache();
        return true;
    });
    handle(CH.FFMPEG.PROBE, async (e, p) => {
        const ffprobe = findFfprobe();
        if (!ffprobe)
            throw new Error('未找到 ffprobe，请先在「FFmpeg 环境」中安装');
        const r = await runCmd(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', p], { timeout: 30000 });
        try {
            return JSON.parse(r.stdout);
        }
        catch (err) {
            const why = String((r && r.stderr) || '').trim().split(/\r?\n/).pop() || 'ffprobe 没有输出任何元信息';
            throw new Error('无法解析该文件的音视频信息（文件可能已损坏或不是音视频）：' + why);
        }
    });
    handle(CH.TARGET.COMPRESS_AV, async (e, { items, outDir, targetBytes, mode, ratio }) => {
        const ffmpeg = findFfmpeg();
        if (!ffmpeg)
            throw new Error('未找到 ffmpeg，请先在「FFmpeg 环境」中安装');
        const ffprobe = findFfprobe();
        const id = 'tgt' + (ctx.nextJobSeq());
        const state = { cancel: false, proc: null };
        const killProc = () => killFfmpegTree(state.proc);
        assertOutDir(outDir);
        await fsp.mkdir(outDir, { recursive: true });
        jobs.set(id, { cancel: () => { state.cancel = true; killProc(); } });
        setLatestCancelable(() => { state.cancel = true; killProc(); });
        send('job:stream', { id, data: JSON.stringify({ stage: 'accepted' }) });
        const results = [];
        /* 读时长与音轨信息。时长拿不到就无法按体积反推码率，直接给出可读失败。 */
        async function probeMedia(p) {
            if (!ffprobe)
                return { duration: 0, hasAudio: false, width: 0, height: 0 };
            try {
                const r = await runCmd(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', p], { timeout: 30000 });
                const j = JSON.parse(r.stdout);
                const v = (j.streams || []).find(s => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic));
                const a = (j.streams || []).find(s => s.codec_type === 'audio');
                return {
                    duration: parseFloat((j.format || {}).duration) || (v && parseFloat(v.duration)) || 0,
                    hasAudio: !!a,
                    width: v ? v.width : 0,
                    height: v ? v.height : 0
                };
            }
            catch (err) {
                return { duration: 0, hasAudio: false, width: 0, height: 0 };
            }
        }
        try {
            for (let i = 0; i < items.length; i++) {
                if (state.cancel)
                    break;
                const input = items[i];
                let srcSize = 0;
                try {
                    srcSize = (await fsp.stat(input)).size;
                }
                catch (err) {
                    results.push({ input, out: null, ok: false, srcSize: 0, target: 0, err: '无法读取源文件：' + fmtErr(err) });
                    send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(String(input || '')), pct: 100, done: true, ok: false, error: '无法读取源文件' }) });
                    continue;
                }
                const want = mode === 'ratio'
                    ? targetSize.tierTargetBytes(srcSize, ratio)
                    : Math.floor(targetBytes);
                const base = path.basename(input).replace(/\.[^.]+$/, '');
                send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), stage: 'probe', pct: 1 }) });
                if (srcSize <= want) {
                    try {
                        const dst = await uniqueTarget(outDir, base + path.extname(input));
                        await fsp.copyFile(input, dst);
                        results.push({ input, out: dst, ok: true, srcSize, outSize: srcSize, target: want, alreadyFits: true, rounds: 0 });
                        send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct: 100, done: true, ok: true, alreadyFits: true }) });
                    }
                    catch (err) {
                        results.push({ input, out: null, ok: false, srcSize, target: want, err: '保存失败：' + fmtErr(err) });
                        send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct: 100, done: true, ok: false }) });
                    }
                    continue;
                }
                const media = await probeMedia(input);
                if (!(media.duration > 0)) {
                    results.push({ input, out: null, ok: false, srcSize, target: want, err: '无法获取媒体时长，无法按体积反推码率' });
                    send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct: 100, done: true, ok: false }) });
                    continue;
                }
                const tmpDir = tempNames.tgtTmpDir({ tempDir: tempDir() });
                await fsp.mkdir(tmpDir, { recursive: true });
                let finalOut = null;
                let lastErr = '';
                let usedRounds = 0;
                const passlogFile = path.join(tmpDir, 'x264pass').replace(/\\/g, '/');
                let pass1Done = false;
                try {
                    const progressOf = (round, inRound) => Math.min(99, ((i + (round + inRound) / targetSize.MAX_ROUNDS) / items.length) * 100);
                    const runFfmpeg = (args, round) => new Promise((resolve) => {
                        const proc = spawn(ffmpeg, args, { windowsHide: true });
                        state.proc = proc;
                        let buf = '', errOut = '';
                        const allowProgress = makeProgressGate();
                        proc.stdout.on('data', (d) => {
                            buf += String(d);
                            const lines = buf.split('\n');
                            buf = lines.pop() || '';
                            for (const line of lines) {
                                const m = line.match(/out_time_us=(\d+)/);
                                if (m && media.duration > 0) {
                                    const inRound = Math.min(1, parseInt(m[1]) / 1e6 / media.duration);
                                    const pct = progressOf(round, inRound);
                                    if (!allowProgress(pct))
                                        continue;
                                    send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct, round: round + 1 }) });
                                }
                            }
                        });
                        proc.stderr.on('data', (d) => { errOut += String(d); if (errOut.length > 20000)
                            errOut = errOut.slice(-8000); });
                        proc.on('exit', (code) => resolve({ code, errOut }));
                        proc.on('error', (err) => resolve({ code: -1, errOut: err.message }));
                    });
                    const plan0 = targetSize.planBitrates({
                        targetBytes: want, durationSec: media.duration,
                        hasAudio: media.hasAudio, round: 0
                    });
                    if (plan0.ok) {
                        send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), stage: 'analyze', pct: 0 }) });
                        const p1 = await runFfmpeg(targetSize.buildPass1Args({
                            input, videoKbps: plan0.videoKbps, passlogFile
                        }), 0);
                        if (p1.code === 0 && fs.existsSync(passlogFile + '-0.log'))
                            pass1Done = true;
                    }
                    if (state.cancel)
                        lastErr = '已取消';
                    for (let round = 0; round < targetSize.MAX_ROUNDS; round++) {
                        usedRounds = round + 1;
                        if (state.cancel)
                            break;
                        const plan = targetSize.planBitrates({
                            targetBytes: want, durationSec: media.duration,
                            hasAudio: media.hasAudio, round
                        });
                        if (!plan.ok) {
                            lastErr = plan.reason;
                            break;
                        }
                        const cand = path.join(tmpDir, `r${round}.mp4`);
                        // 两遍法：读 pass 1 的 stats 精确分配码率；分析没成功就退回单遍
                        const args = pass1Done
                            ? targetSize.buildPass2Args({
                                input, output: cand, videoKbps: plan.videoKbps,
                                audioKbps: plan.audioKbps, hasAudio: media.hasAudio, passlogFile
                            })
                            : targetSize.buildSinglePassArgs({
                                input, output: cand, videoKbps: plan.videoKbps,
                                audioKbps: plan.audioKbps, hasAudio: media.hasAudio
                            });
                        const r = await runFfmpeg(args, round);
                        if (state.cancel) {
                            lastErr = '已取消';
                            break;
                        }
                        if (r.code !== 0) {
                            lastErr = r.errOut.split(/\r?\n/).filter(l => l.trim()).slice(-2).join(' ') || ('退出码 ' + r.code);
                            break;
                        }
                        let outBytes = 0;
                        try {
                            outBytes = (await fsp.stat(cand)).size;
                        }
                        catch (err) { }
                        const verdict = targetSize.evaluateRound({ outBytes, targetBytes: want, round });
                        if (verdict.ok) {
                            finalOut = { file: cand, size: outBytes };
                            break;
                        }
                        if (verdict.done) {
                            lastErr = verdict.reason;
                            break;
                        }
                        try {
                            await fsp.unlink(cand);
                        }
                        catch (err) { } // 未达标候选立刻删掉，省磁盘
                    }
                    if (finalOut) {
                        try {
                            const dst = await uniqueTarget(outDir, base + '.mp4');
                            await moveFile(finalOut.file, dst);
                            results.push({ input, out: dst, ok: true, srcSize, outSize: finalOut.size, target: want, rounds: usedRounds });
                            send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct: 100, done: true, ok: true }) });
                        }
                        catch (commitErr) {
                            results.push({ input, out: null, ok: false, srcSize, target: want, rounds: usedRounds, err: '保存失败：' + fmtErr(commitErr) });
                            send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct: 100, done: true, ok: false }) });
                        }
                    }
                    else {
                        results.push({ input, out: null, ok: false, srcSize, target: want, rounds: usedRounds, canceled: state.cancel && lastErr === '已取消', err: lastErr || '未能压到目标体积' });
                        send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct: 100, done: true, ok: false, canceled: state.cancel && lastErr === '已取消' }) });
                    }
                }
                finally {
                    // 只清理自己的临时目录；已提交的最终文件不在其中
                    try {
                        await fsp.rm(tmpDir, { recursive: true, force: true });
                    }
                    catch (err) { }
                }
            }
        }
        finally {
            jobs.delete(id);
        }
        return { id, results, canceled: state.cancel };
    });
    handle(CH.TARGET.PLAN_IMAGE, (e, { round }) => {
        const q = targetSize.planImageQuality(round);
        return { quality: q.quality, scale: q.scale, round, maxRounds: targetSize.MAX_ROUNDS };
    });
    handle(CH.TARGET.EVAL_IMAGE, (e, { outBytes, targetBytes, round }) => {
        return targetSize.evaluateRound({ outBytes, targetBytes, round });
    });
    handle(CH.FFMPEG.CONVERT, async (e, { items, outDir, opts }) => {
        const ffmpeg = findFfmpeg();
        if (!ffmpeg)
            throw new Error('未找到 ffmpeg，请先在「FFmpeg 环境」中安装');
        if (!Array.isArray(items) || !items.length)
            throw new Error('请选择要转换的文件');
        if (!opts || typeof opts !== 'object')
            throw new Error('转换参数无效');
        const ssRaw = parseTimeSpec(opts.ss, '开始时间');
        const toRaw = parseTimeSpec(opts.to, '时长');
        const fpsRaw = (opts.fps == null || String(opts.fps).trim() === '') ? 0 : Number(opts.fps);
        if (!Number.isFinite(fpsRaw) || fpsRaw < 0 || fpsRaw > 120)
            throw new Error('帧率必须在 0–120 之间');
        const gifWidthRaw = (opts.gifWidth == null || String(opts.gifWidth).trim() === '') ? 480 : Number(opts.gifWidth);
        if (!Number.isFinite(gifWidthRaw) || gifWidthRaw < 16 || gifWidthRaw > 8192)
            throw new Error('GIF 宽度必须是 16–8192 之间的数字');
        opts = Object.assign({}, opts, { ss: ssRaw, to: toRaw, fps: Math.round(fpsRaw), gifWidth: Math.round(gifWidthRaw) });
        const id = 'avc' + (ctx.nextJobSeq());
        const state = { cancel: false, proc: null };
        const extMap = { mp4: 'mp4', webm: 'webm', mkv: 'mkv', mp3: 'mp3', wav: 'wav', flac: 'flac', gif: 'gif', m4a: 'm4a' };
        assertOutDir(outDir);
        await fsp.mkdir(outDir, { recursive: true });
        jobs.set(id, { cancel: () => { state.cancel = true; killFfmpegTree(state.proc); } });
        setLatestCancelable(() => { state.cancel = true; killFfmpegTree(state.proc); });
        /* 后续 probe/编码器探测期间就能让界面拿到 id 并真正取消，见目标体积压缩处说明。 */
        send('job:stream', { id, data: JSON.stringify({ stage: 'accepted' }) });
        const results = [];
        try {
            for (let i = 0; i < items.length; i++) {
                if (state.cancel)
                    break;
                const input = items[i];
                const base = path.basename(input).replace(/\.[^.]+$/, '');
                const ext = extMap[opts.format] || 'mp4';
                let out = path.join(outDir, `${base}.${ext}`);
                for (let k = 1; await pathExists(out); k++)
                    out = path.join(outDir, `${base}(${k}).${ext}`);
                const dur = await probeDurationSec(input);
                const args = ['-hide_banner', '-y', '-nostats'];
                if (opts.ss)
                    args.push('-ss', String(opts.ss));
                args.push('-i', input);
                if (opts.to)
                    args.push('-t', String(opts.to));
                const isAudioOut = ['mp3', 'm4a', 'wav', 'flac'].includes(opts.format);
                if (isAudioOut)
                    args.push('-vn');
                if (opts.mute && !isAudioOut) {
                    args.push('-an');
                }
                else {
                    // 音频编码按容器选择：wav→PCM、flac→无损 flac（aac 进这两个容器会被拒绝/非标）
                    const ac = opts.acodec || (opts.format === 'webm' ? 'libopus' : opts.format === 'mp3' ? 'libmp3lame' : opts.format === 'wav' ? 'pcm_s16le' : opts.format === 'flac' ? 'flac' : 'aac');
                    args.push('-c:a', ac);
                    if (ac === 'aac')
                        args.push('-b:a', '160k');
                    if (ac === 'libmp3lame')
                        args.push('-q:a', '2');
                    if (ac === 'libopus')
                        args.push('-b:a', '128k');
                }
                let enc = null;
                if (!isAudioOut) {
                    if (opts.vcodec === 'copy')
                        args.push('-c:v', 'copy');
                    else if (opts.format === 'webm') {
                        args.push('-c:v', 'libvpx-vp9', '-crf', String(crfOrDefault(opts.crf, 34)), '-b:v', '0', '-row-mt', '1');
                    }
                    else if (opts.format === 'gif') {
                        args.push('-an', '-vf', `fps=${opts.fps || 12},scale=${opts.gifWidth}:-2:flags=lanczos`);
                    }
                    else {
                        enc = await videoEncodeArgs({ vcodec: opts.vcodec, crf: opts.crf, preset: 'veryfast' });
                        args.push(...enc.args);
                        if (opts.scale) {
                            const t = Number(opts.scale);
                            if (Number.isFinite(t) && t > 0) {
                                args.push('-vf', `scale=w='min(${t},iw)':h='min(${t},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`);
                            }
                        }
                        if (opts.fps)
                            args.push('-r', String(opts.fps));
                        if (opts.format === 'mp4')
                            args.push('-movflags', '+faststart');
                    }
                }
                args.push('-progress', 'pipe:1', out);
                if (state.cancel)
                    break;
                send('job:stream', { id, data: JSON.stringify({
                        i, name: path.basename(input), stage: 'start',
                        encoder: enc ? enc.encoder : (opts.vcodec === 'copy' ? 'copy' : null),
                        hw: enc ? enc.hw : false,
                    }) });
                const r = await new Promise((resolve) => {
                    const proc = spawn(ffmpeg, args, { windowsHide: true });
                    state.proc = proc;
                    let lastPct = 0, errOut = '', progBuf = '';
                    const allowProgress = makeProgressGate();
                    proc.stdout.on('data', (d) => {
                        progBuf += String(d);
                        const lines = progBuf.split('\n');
                        progBuf = lines.pop() || ''; // 保留末行未完结部分，数字跨块分裂时不丢进度
                        for (const line of lines) {
                            const m = line.match(/out_time_us=(\d+)/);
                            if (m && dur > 0) {
                                lastPct = Math.min(99, parseInt(m[1]) / 1e6 / dur * 100);
                                if (!allowProgress(lastPct))
                                    continue;
                                send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct: lastPct }) });
                            }
                        }
                    });
                    proc.stderr.on('data', (d) => { errOut += String(d); if (errOut.length > 20000)
                        errOut = errOut.slice(-8000); });
                    proc.on('exit', (code) => resolve({ code, errOut }));
                    proc.on('error', (err) => resolve({ code: -1, errOut: err.message }));
                });
                if (state.cancel) {
                    try {
                        await fsp.rm(out, { force: true });
                    }
                    catch (err) { }
                    results.push({ input, out: null, ok: false, canceled: true, err: '已取消' });
                    break;
                }
                const ok = r.code === 0 && await pathExists(out);
                if (!ok) {
                    try {
                        await fsp.rm(out, { force: true });
                    }
                    catch (err) { }
                } // 清理半成品
                results.push({ input, out: ok ? out : null, ok, err: ok ? '' : (r.errOut.split(/\r?\n/).filter(l => l.trim()).slice(-2).join(' ') || ('退出码 ' + r.code)) });
                send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct: 100, done: true, ok }) });
            }
        }
        finally {
            jobs.delete(id);
        }
        return { id, results, canceled: state.cancel };
    });
    /* 视频压制：重编码瘦身（预设/CRF/编码速度/分辨率/音频码率/去元数据） */
    handle(CH.FFMPEG.PRESS, async (e, { items, outDir, opts }) => {
        const ffmpeg = findFfmpeg();
        if (!ffmpeg)
            throw new Error('未找到 ffmpeg，请先在「FFmpeg 环境」中安装');
        if (!Array.isArray(items) || !items.length)
            throw new Error('请选择要压制的文件');
        if (!opts || typeof opts !== 'object')
            throw new Error('压制参数无效');
        const fpsRaw = (opts.fps == null || String(opts.fps).trim() === '') ? 0 : Number(opts.fps);
        if (!Number.isFinite(fpsRaw) || fpsRaw < 0 || fpsRaw > 120)
            throw new Error('帧率必须在 0–120 之间');
        opts = Object.assign({}, opts, { fps: Math.round(fpsRaw) });
        const id = 'prs' + (ctx.nextJobSeq());
        const state = { cancel: false, proc: null };
        const killProc = () => killFfmpegTree(state.proc);
        assertOutDir(outDir);
        await fsp.mkdir(outDir, { recursive: true });
        jobs.set(id, { cancel: () => { state.cancel = true; killProc(); } });
        setLatestCancelable(() => { state.cancel = true; killProc(); });
        /* 尽早广播 id，确保压制开始前的探测窗口也能被取消。 */ send('job:stream', { id, data: JSON.stringify({ stage: 'accepted' }) });
        const results = [];
        try {
            for (let i = 0; i < items.length; i++) {
                if (state.cancel)
                    break;
                const input = items[i];
                const base = path.basename(input).replace(/\.[^.]+$/, '');
                let out = path.join(outDir, `${base}_pressed.mp4`);
                for (let k = 1; await pathExists(out); k++)
                    out = path.join(outDir, `${base}_pressed(${k}).mp4`);
                const dur = await probeDurationSec(input);
                const pressEnc = await videoEncodeArgs({ vcodec: opts.vcodec, crf: opts.crf, preset: opts.preset || 'veryfast' });
                const buildArgs = (videoArgs) => {
                    const a = ['-hide_banner', '-y', '-nostats', '-i', input,
                        ...videoArgs,
                        '-pix_fmt', 'yuv420p'];
                    if (opts.vcodec === 'libx265')
                        a.push('-tag:v', 'hvc1');
                    if (opts.scale) {
                        const target = Number(opts.scale);
                        if (Number.isFinite(target) && target > 0) {
                            a.push('-vf', `scale=w='min(${target},iw)':h='min(${target},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`);
                        }
                    }
                    if (opts.fps)
                        a.push('-r', String(opts.fps));
                    if (opts.stripMeta !== false)
                        a.push('-map_metadata', '-1');
                    if (opts.audio === 'mute')
                        a.push('-an');
                    else if (opts.audio === 'copy')
                        a.push('-c:a', 'copy');
                    else
                        a.push('-c:a', 'aac', '-b:a', opts.audio === '96k' ? '96k' : '128k');
                    a.push('-movflags', '+faststart', '-progress', 'pipe:1', out);
                    return a;
                };
                const args = buildArgs(pressEnc.args);
                /* 同 CONVERT：probe 期间被取消时不要再开一轮编码（见那边的说明）。 */
                if (state.cancel)
                    break;
                send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), stage: 'start', encoder: pressEnc.encoder, hw: pressEnc.hw }) });
                let lastPct = 0;
                const allowProgress = makeProgressGate();
                const r = await runEncodeWithFallback({
                    args,
                    hw: pressEnc.hw,
                    out,
                    isCancelled: () => state.cancel,
                    onProc: (proc) => { state.proc = proc; },
                    onLine: (line) => {
                        const m = line.match(/out_time_us=(\d+)/);
                        if (m && dur > 0) {
                            lastPct = Math.min(99, parseInt(m[1]) / 1e6 / dur * 100);
                            if (allowProgress(lastPct)) {
                                send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct: lastPct }) });
                            }
                        }
                    },
                    rebuildCpu: () => {
                        const cpuName = opts.vcodec === 'libx265' ? 'libx265' : 'libx264';
                        const fallback = ['-c:v', cpuName, '-crf', String(crfOrDefault(opts.crf, 23)), '-preset', String(opts.preset || 'veryfast')];
                        return buildArgs(fallback);
                    },
                    notify: () => send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), notice: 'hw-fallback' }) }),
                });
                if (state.cancel) {
                    try {
                        await fsp.rm(out, { force: true });
                    }
                    catch (err) { }
                    results.push({ input, out: null, ok: false, canceled: true, err: '已取消' });
                    break;
                }
                const ok = r.code === 0 && await pathExists(out);
                if (!ok) {
                    try {
                        await fsp.rm(out, { force: true });
                    }
                    catch (err) { }
                } // 清理半成品
                let inSize = 0, outSize = 0;
                try {
                    inSize = (await fsp.stat(input)).size;
                    if (ok)
                        outSize = (await fsp.stat(out)).size;
                }
                catch (err) { }
                results.push({
                    input, out: ok ? out : null, ok, inSize, outSize,
                    encoder: r.fellBack ? (opts.vcodec === 'libx265' ? 'libx265' : 'libx264') : pressEnc.encoder,
                    hw: r.usedHw && !r.fellBack,
                    fellBack: r.fellBack,
                    err: ok ? '' : (r.errOut.split(/\r?\n/).filter(l => l.trim()).slice(-2).join(' ') || ('退出码 ' + r.code)),
                });
                send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct: 100, done: true, ok }) });
            }
        }
        finally {
            jobs.delete(id);
        }
        return { id, results, canceled: state.cancel };
    });
    /* 视频截帧：单帧或帧序列 */
    handle(CH.FFMPEG.FRAMES, async (e, { input, outDir, mode, ss, every, count, width }) => {
        const ffmpeg = findFfmpeg();
        if (!ffmpeg)
            throw new Error('未找到 ffmpeg，请先在「FFmpeg 环境」中安装');
        assertOutDir(outDir);
        const widthRaw = (width == null || String(width).trim() === '') ? 0 : Number(width);
        if (width != null && String(width).trim() !== '' &&
            (!Number.isFinite(widthRaw) || widthRaw < 16 || widthRaw > 8192)) {
            throw new Error('输出宽度必须是 16–8192 之间的数字');
        }
        const widthNum = Math.round(widthRaw);
        const ssNum = parseTimeSpec(ss, '开始时间');
        const everyRaw = (every == null || String(every).trim() === '') ? 1 : Number(every);
        if (!Number.isFinite(everyRaw) || everyRaw <= 0)
            throw new Error('截帧间隔必须是正数（秒）');
        const countRaw = (count == null || String(count).trim() === '') ? 20 : Number(count);
        if (!Number.isFinite(countRaw) || countRaw < 1)
            throw new Error('截帧数量必须是正整数');
        const countNum = Math.min(500, Math.floor(countRaw));
        await fsp.mkdir(outDir, { recursive: true });
        const base = path.basename(input).replace(/\.[^.]+$/, '');
        const args = ['-hide_banner', '-y'];
        let out;
        if (mode === 'single') {
            if (ssNum > 0)
                args.push('-ss', String(ssNum));
            args.push('-i', input, '-frames:v', '1', '-q:v', '2');
            if (widthNum)
                args.push('-vf', `scale=${widthNum}:-2`);
            out = path.join(outDir, `${base}_frame.jpg`);
            args.push(out);
        }
        else {
            const fps = Math.min(50, Math.max(0.001, 1 / everyRaw));
            args.push('-i', input, '-vf', `fps=${fps}${widthNum ? `,scale=${widthNum}:-2` : ''}`, '-frames:v', String(countNum), '-q:v', '3');
            out = path.join(outDir, `${base}_%03d.jpg`);
            args.push(out);
        }
        let before = new Set();
        try {
            before = new Set(await fsp.readdir(outDir));
        }
        catch (e) {
            before = new Set();
        }
        const startedAt = Date.now() - 2000;
        const r = await runCmd(ffmpeg, args, { timeout: 300000, allowNonZero: true });
        if (r.code !== 0)
            throw new Error('截帧失败：' + (r.stderr || r.stdout).split(/\r?\n/).filter(l => l.trim()).slice(-2).join(' '));
        let n = 0, overwritten = 0;
        try {
            const after = await fsp.readdir(outDir);
            const mine = after.filter((f) => f.startsWith(base + '_') && f.endsWith('.jpg'));
            for (const f of mine) {
                const p = path.join(outDir, f);
                const isNew = !before.has(f);
                let fresh = isNew;
                if (!isNew) {
                    try {
                        fresh = (await fsp.stat(p)).mtimeMs >= startedAt;
                    }
                    catch (err) {
                        fresh = false;
                    }
                }
                if (fresh) {
                    n++;
                }
                else {
                    try {
                        await fsp.rm(p, { force: true });
                    }
                    catch (err) { }
                }
                if (before.has(f))
                    overwritten++;
            }
        }
        catch (e) { /* 目录读不到就报 0，不编数字 */ }
        return {
            outDir, count: n, overwritten,
            first: path.join(outDir, mode === 'single' ? `${base}_frame.jpg` : `${base}_001.jpg`),
        };
    });
    handle(CH.FFMPEG.TRIM, async (e, { input, out, start, duration, mode }) => {
        const ffmpeg = findFfmpeg();
        if (!ffmpeg)
            throw new Error('未找到 ffmpeg，请先在「FFmpeg 环境」中安装');
        const isBlank = (v) => v == null || (typeof v === 'string' && v.trim() === '');
        if (isBlank(start))
            throw new Error('缺少起点');
        if (isBlank(duration))
            throw new Error('缺少时长');
        const st = parseTimeSpec(start, '起点');
        const du = parseTimeSpec(duration, '时长');
        if (!isFinite(st) || st < 0)
            throw new Error('起点无效');
        if (!isFinite(du) || du <= 0)
            throw new Error('时长必须大于 0');
        if (path.resolve(String(out)) === path.resolve(String(input)))
            throw new Error('输出文件不能与源文件相同');
        try {
            if (pathGuard.canonical(input) === pathGuard.canonical(out))
                throw new Error('输出文件不能与源文件相同（指向同一文件）');
        }
        catch (err) {
            if (String((err && err.message) || '').includes('输出文件不能'))
                throw err;
        }
        const bad = pathGuard.checkOverwritable(out);
        if (bad)
            throw pathGuard.err(bad.code, bad.reason);
        const encode = mode !== 'copy';
        const args = ['-hide_banner', '-y', '-nostats'];
        /* -ss 放输入侧（见上方实测说明）。保留两位小数即可，多余的精度没有意义。 */
        args.push('-ss', st.toFixed(3));
        args.push('-i', input);
        args.push('-t', du.toFixed(3));
        const id = 'vtr' + (ctx.nextJobSeq());
        const state = { cancel: false, proc: null };
        const killProc = () => killFfmpegTree(state.proc);
        jobs.set(id, { cancel: () => { state.cancel = true; killProc(); } });
        setLatestCancelable(() => { state.cancel = true; killProc(); });
        /* 编码器探测期间也要能取消。 */ send('job:stream', { id, data: JSON.stringify({ stage: 'accepted' }) });
        if (encode) {
            if (state.cancel) {
                jobs.delete(id);
                throw new Error('已取消');
            }
            const trimEnc = await videoEncodeArgs({ vcodec: 'libx264', crf: 20, preset: 'veryfast' })
                .catch((err) => { jobs.delete(id); throw err; });
            args.push(...trimEnc.args);
            args.push('-pix_fmt', 'yuv420p');
            args.push('-c:a', 'aac', '-b:a', '160k');
            /* faststart 让成品能边下边播（把 moov 挪到文件头），代价可以忽略。 */
            args.push('-movflags', '+faststart');
        }
        else {
            args.push('-c', 'copy');
            args.push('-avoid_negative_ts', 'make_zero');
        }
        args.push('-stats_period', '0.2');
        args.push('-progress', 'pipe:1');
        args.push(out);
        if (state.cancel) {
            jobs.delete(id);
            throw new Error('已取消');
        }
        try {
            const r = await new Promise((resolve) => {
                const proc = spawn(ffmpeg, args, { windowsHide: true });
                state.proc = proc;
                let errOut = '', progBuf = '';
                const allowProgress = makeProgressGate();
                proc.stdout.on('data', (d) => {
                    progBuf += String(d);
                    const lines = progBuf.split('\n');
                    progBuf = lines.pop() || '';
                    for (const line of lines) {
                        const m = line.match(/out_time_us=(\d+)/);
                        if (m && du > 0) {
                            const pct = Math.min(99, parseInt(m[1], 10) / 1e6 / du * 100);
                            if (allowProgress(pct))
                                send('job:stream', { id, data: JSON.stringify({ pct }) });
                        }
                    }
                });
                proc.stderr.on('data', (d) => { errOut += String(d); if (errOut.length > 20000)
                    errOut = errOut.slice(-8000); });
                proc.on('exit', (code) => resolve({ code, errOut }));
                proc.on('error', (err) => resolve({ code: -1, errOut: err.message }));
            });
            if (state.cancel) {
                try {
                    await fsp.rm(out, { force: true });
                }
                catch (err) { }
                throw new Error('已取消');
            }
            if (r.code !== 0 || !(await pathExists(out))) {
                try {
                    await fsp.rm(out, { force: true });
                }
                catch (err) { }
                throw new Error('裁剪失败：' + (r.errOut.split(/\r?\n/).filter((l) => l.trim()).slice(-2).join(' ') || ('退出码 ' + r.code)));
            }
            let size = 0;
            try {
                size = (await fsp.stat(out)).size;
            }
            catch (err) { }
            const outDur = await probeDurationSec(out);
            send('job:stream', { id, data: JSON.stringify({ pct: 100, done: true }) });
            return { out, size, duration: outDur, mode: encode ? 'encode' : 'copy' };
        }
        finally {
            jobs.delete(id);
        }
    });
    /* 音频剪辑：截取 + 淡入淡出 + 增益 */
    handle(CH.FFMPEG.AUDIO_CUT, async (e, { input, out, ss, dur, fadeIn, fadeOut, gain, format }) => {
        const ffmpeg = findFfmpeg();
        if (!ffmpeg)
            throw new Error('未找到 ffmpeg，请先在「FFmpeg 环境」中安装');
        // 输出路径不允许等于输入路径（否则会把源文件覆盖成剪辑结果）
        if (path.resolve(String(out)) === path.resolve(String(input)))
            throw new Error('输出文件不能与源文件相同');
        /* 同 TRIM：字符串相等不够，链接/短名/大小写变体也可能指向源文件。 */
        let sameCanon = false;
        try {
            sameCanon = pathGuard.canonical(input) === pathGuard.canonical(out);
        }
        catch (err) { }
        if (sameCanon)
            throw new Error('输出文件不能与源文件相同（指向同一文件）');
        const badOut = pathGuard.checkOverwritable(out);
        if (badOut)
            throw pathGuard.err(badOut.code, badOut.reason);
        const ac = format === 'mp3' ? 'libmp3lame' : format === 'wav' ? 'pcm_s16le' : format === 'flac' ? 'flac' : 'aac';
        const ssNum = parseTimeSpec(ss, '开始时间');
        const durNum = parseTimeSpec(dur, '截取时长');
        const fadeInNum = (fadeIn == null || String(fadeIn).trim() === '') ? 0 : Number(fadeIn);
        if (!Number.isFinite(fadeInNum) || fadeInNum < 0)
            throw new Error('淡入时长必须是非负数字（秒）');
        const fadeOutNum = (fadeOut == null || String(fadeOut).trim() === '') ? 0 : Number(fadeOut);
        if (!Number.isFinite(fadeOutNum) || fadeOutNum < 0)
            throw new Error('淡出时长必须是非负数字（秒）');
        const args = ['-hide_banner', '-y'];
        if (ssNum > 0)
            args.push('-ss', String(ssNum));
        args.push('-i', input);
        if (durNum > 0)
            args.push('-t', String(durNum));
        const filters = [];
        if (fadeInNum > 0)
            filters.push(`afade=t=in:st=0:d=${fadeInNum}`);
        if (fadeOutNum > 0) { // 淡出起点取「截取时长」或源时长减淡出长度
            let total = durNum > 0 ? durNum : 0;
            if (total <= 0)
                total = await probeDurationSec(input);
            const st = Math.max(0, total - fadeOutNum);
            filters.push(`afade=t=out:st=${st.toFixed(2)}:d=${fadeOutNum}`);
        }
        let gainNum = 0;
        if (gain !== undefined && gain !== null && String(gain).trim() !== '') {
            gainNum = Number(gain);
            if (!Number.isFinite(gainNum))
                throw new Error('音量增益必须是数字（dB）');
            if (gainNum < -96 || gainNum > 60)
                throw new Error('音量增益超出范围（-96 ~ 60 dB）');
        }
        if (gainNum)
            filters.push(`volume=${gainNum}dB`);
        args.push('-vn', '-c:a', ac);
        if (ac === 'aac')
            args.push('-b:a', '192k');
        if (filters.length)
            args.push('-af', filters.join(','));
        args.push(out);
        const r = await runCmd(ffmpeg, args, { timeout: 300000, allowNonZero: true });
        if (r.code !== 0 || !(await pathExists(out))) {
            try {
                await fsp.rm(out, { force: true });
            }
            catch (err) { }
            throw new Error('剪辑失败：' + (r.stderr || r.stdout).split(/\r?\n/).filter(l => l.trim()).slice(-2).join(' '));
        }
        return { out, size: (await fsp.stat(out)).size };
    });
    /* ================= IPC: 屏幕录制（ffmpeg gdigrab，区域/声音/暂停分段/GIF） ================= */
    let recProc = null, recOut = null, recSegs = [], recSegDir = null, recOpts = null;
    let recBusy = false, recOwner = null;
    let recDeath = null;
    const recExpectedStop = new WeakSet();
    function recordingOwner(e) {
        return e && e.sender ? e.sender.id : null;
    }
    async function withRecordingOperation(e, operation) {
        if (recBusy)
            throw new Error('录制操作正在进行，请稍候');
        if (recOpts && recOwner !== recordingOwner(e))
            throw new Error('该录制会话属于另一个窗口');
        recBusy = true;
        try {
            return await operation();
        }
        finally {
            recBusy = false;
        }
    }
    // 分段数量（拼接降级提示用）
    function fmtDur(segs) { return (segs || []).length + ' 段'; }
    const { parseDshowDevices } = require('../lib/dshow-parse');
    const DSHOW_LIST_TIMEOUT_MS = 15000;
    async function listDshowDevices() {
        const ffmpeg = findFfmpeg();
        if (!ffmpeg)
            return { audio: [], video: [] };
        const r = await new Promise((resolve) => {
            let out = '';
            let settled = false;
            let timer;
            const settle = (val, proc) => {
                if (settled)
                    return;
                settled = true;
                if (timer)
                    clearTimeout(timer);
                if (val === null) {
                    killFfmpegTree(proc);
                    resolve('');
                    return;
                }
                resolve(val);
            };
            const p = spawn(ffmpeg, ['-hide_banner', '-list_devices', 'true', '-f', 'dshow', '-i', 'dummy'], { windowsHide: true });
            timer = setTimeout(() => settle(null, p), DSHOW_LIST_TIMEOUT_MS);
            /* 定时器不该拖住进程退出：它只是兜底，不是常驻任务。 */
            if (timer && typeof timer.unref === 'function')
                timer.unref();
            p.stderr.on('data', d => { out += String(d); });
            p.on('exit', () => settle(out, p));
            p.on('error', () => settle('', p));
        });
        return parseDshowDevices(r);
    }
    handle(CH.REC.AUDIO_DEVICES, async () => {
        const d = await listDshowDevices();
        return { devices: d.audio, audio: d.audio, video: d.video };
    });
    // 画中画位置 → overlay 表达式（摄像头尺寸自适应，边距 16px）
    function pipPosition(pos) {
        const pad = 16;
        switch (pos) {
            case 'lt': return '16:16';
            case 'rt': return `W-w-${pad}:16`;
            case 'lb': return `16:H-h-${pad}`;
            default: return `W-w-${pad}:H-h-${pad}`; // rb 默认
        }
    }
    function recSpawnSeg(segPath) {
        const ffmpeg = findFfmpeg();
        const o = recOpts;
        const args = ['-y', '-hide_banner', '-f', 'gdigrab', '-framerate', String(o.fps || 30)];
        if (o.rect)
            args.push('-offset_x', String(o.rect.x), '-offset_y', String(o.rect.y), '-video_size', `${o.rect.w}x${o.rect.h}`);
        args.push('-i', 'desktop');
        // 输入序号：0=桌面，1=摄像头（可选），其后为音频
        let nextIdx = 1;
        let camIdx = -1;
        if (o.camera) {
            args.push('-f', 'dshow', '-rtbufsize', '64M', '-i', `video=${o.camera}`);
            camIdx = nextIdx++;
        }
        if (o.audio)
            args.push('-f', 'dshow', '-rtbufsize', '64M', '-i', `audio=${o.audio}`);
        const fps = o.fps || 30;
        if (camIdx >= 0) {
            // 摄像头缩放到画面宽度的 25%（且为偶数），叠加到指定角落
            const scale = Math.min(Math.max(o.camScale || 0.25, 0.1), 0.5);
            const pos = pipPosition(o.camPos || 'rb');
            args.push('-filter_complex', `[${camIdx}:v]fps=${fps}[camf];[camf][0:v]scale2ref=w=trunc(main_w*${scale}/2)*2:h=-2[cams][basem];[basem][cams]overlay=${pos}:format=auto[vout]`, '-map', '[vout]');
            if (o.audio)
                args.push('-map', `${camIdx + 1}:a`);
        }
        args.push('-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p');
        if (o.audio)
            args.push('-c:a', 'aac', '-b:a', '128k');
        args.push('-movflags', '+faststart', segPath);
        const proc = spawn(ffmpeg, args, { windowsHide: true });
        proc.on('error', () => { });
        return { proc, args };
    }
    handle(CH.REC.START, async (e, { outPath, fps, rect, audio, camera, camPos, camScale, overwrite }) => {
        if (recBusy || recOpts || (recProc && recProc.exitCode === null))
            throw new Error('已有录制会话进行中（包括暂停的会话），请先停止');
        recBusy = true;
        try {
            const ffmpeg = findFfmpeg();
            if (!ffmpeg)
                throw new Error('未找到 ffmpeg，请先在「FFmpeg 环境」中安装');
            if (recProc && recProc.exitCode === null)
                throw new Error('已有录制进行中');
            if (typeof outPath !== 'string' || !outPath.trim())
                throw new Error('录制输出路径无效');
            const recBad = pathGuard.checkOverwritable(outPath);
            if (recBad)
                throw pathGuard.err(recBad.code, recBad.reason);
            if (fs.existsSync(outPath) && !overwrite) {
                throw new Error('目标文件已存在，为避免覆盖已拒绝：' + outPath);
            }
            const fpsNum = (fps == null || String(fps).trim() === '') ? 30 : Number(fps);
            if (!Number.isFinite(fpsNum) || fpsNum < 1 || fpsNum > 120)
                throw new Error('录制帧率必须在 1–120 之间');
            const camScaleNum = (camScale == null || String(camScale).trim() === '') ? 0.25 : Number(camScale);
            if (!Number.isFinite(camScaleNum))
                throw new Error('摄像头缩放比例无效');
            if (audio != null && audio !== '' && typeof audio !== 'string')
                throw new Error('音频设备名无效');
            if (camera != null && camera !== '' && typeof camera !== 'string')
                throw new Error('摄像头设备名无效');
            const camPosSafe = ['lt', 'rt', 'lb', 'rb'].includes(camPos) ? camPos : 'rb';
            // yuv420p 要求偶数尺寸/偏移，框选结果向下取偶
            if (rect && typeof rect === 'object') {
                const nums = ['x', 'y', 'w', 'h'].map((k) => Number(rect[k]));
                if (nums.some((n) => !Number.isFinite(n)))
                    throw new Error('录制区域坐标无效');
                const [rx, ry, rw, rh] = nums;
                if (rx < 0 || ry < 0 || rw <= 0 || rh <= 0)
                    throw new Error('录制区域宽高必须为正数');
                rect = { x: Math.max(0, Math.round(rx)) & ~1, y: Math.max(0, Math.round(ry)) & ~1,
                    w: Math.max(64, Math.round(rw)) & ~1, h: Math.max(64, Math.round(rh)) & ~1 };
            }
            else
                rect = null;
            recOpts = { fps: Math.round(fpsNum), rect, audio: audio || null, camera: camera || null, camPos: camPosSafe,
                camScale: Math.min(Math.max(camScaleNum, 0.1), 0.5) };
            recOut = outPath;
            recOwner = recordingOwner(e);
            recSegs = [];
            recDeath = null;
            recSegDir = tempNames.recSegDir({ tempDir: tempDir() });
            try {
                await fsp.mkdir(recSegDir, { recursive: true });
                return await recStartSeg();
            }
            catch (err) {
                // 启动失败必须回滚状态：否则临时目录泄漏，且下次 resume 会误判会话仍在
                const dir = recSegDir;
                recOpts = null;
                recSegs = [];
                recSegDir = null;
                recProc = null;
                recOwner = null;
                recDeath = null;
                recOut = null;
                if (dir)
                    await fsp.rm(dir, { recursive: true, force: true }).catch(() => { });
                throw err;
            }
        }
        finally {
            recBusy = false;
        }
    });
    async function recStartSeg() {
        const seg = path.join(recSegDir, `seg-${recSegs.length + 1}.mp4`);
        const { proc } = recSpawnSeg(seg);
        recProc = proc;
        proc.once('exit', (code, signal) => {
            if (recExpectedStop.has(proc))
                return;
            recDeath = { code: typeof code === 'number' ? code : null, signal: signal || null, seg };
        });
        let errOut = '';
        /** @type {(Error & { code?: string }) | null} */
        let spawnErr = null;
        proc.on('error', (err) => { spawnErr = err; });
        proc.stderr.on('data', (d) => { errOut += String(d); if (errOut.length > 12000)
            errOut = errOut.slice(-6000); });
        await new Promise(r => setTimeout(r, 1200));
        if (spawnErr || proc.exitCode !== null) {
            recProc = null;
            const spawnCode = spawnErr ? spawnErr.code : undefined;
            const spawnErrValue = spawnErr;
            const reason = spawnErrValue ? ('无法启动 ffmpeg：' + (spawnErrValue.message || spawnCode)) : errOut.split(/\r?\n/).filter(l => l.trim()).slice(-2).join(' ');
            throw new Error('录制启动失败：' + reason);
        }
        recSegs.push(seg);
        return { ok: true, paused: false };
    }
    async function recStopSeg() {
        const proc = recProc;
        recProc = null;
        if (!proc)
            return false;
        recExpectedStop.add(proc);
        if (proc.exitCode !== null)
            return false;
        const forced = await new Promise((resolve) => {
            let killed = false;
            let done = false;
            const finish = (v) => { if (done)
                return; done = true; clearTimeout(timer); clearTimeout(hardTimer); resolve(v); };
            const timer = setTimeout(() => {
                if (proc.exitCode === null) {
                    killed = true;
                    try {
                        spawnDetached('taskkill', ['/pid', String(proc.pid), '/t', '/f']);
                    }
                    catch (err) { }
                }
            }, 5000);
            const hardTimer = setTimeout(() => finish(true), 9000);
            proc.once('exit', () => finish(killed));
            try {
                proc.stdin.write('q');
            }
            catch (e) { }
        });
        await new Promise(r => setTimeout(r, 300));
        if (forced) {
            if (!recDeath) {
                recDeath = { code: null, signal: 'taskkill', seg: recSegs[recSegs.length - 1] || null, forced: true };
            }
            console.warn('[rec] ffmpeg 未响应停止请求，已强制结束：' + (recSegs[recSegs.length - 1] || ''));
        }
        return forced;
    }
    handle(CH.REC.PAUSE, (e) => withRecordingOperation(e, async () => {
        if (!recOpts || !recSegDir)
            throw new Error('没有进行中的录制会话');
        await recStopSeg();
        return { ok: true, paused: true };
    }));
    handle(CH.REC.RESUME, (e) => withRecordingOperation(e, async () => {
        // rec:stop 的 finally 会把 recOpts/recSegDir 置空；只检查 recOpts 会漏掉 recSegDir 已失效的情况
        if (!recOpts || !recSegDir)
            throw new Error('没有进行中的录制会话');
        if (recProc && recProc.exitCode === null)
            throw new Error('当前已经在录制');
        return await recStartSeg();
    }));
    handle(CH.REC.STOP, (e, makeGif) => withRecordingOperation(e, async () => {
        await recStopSeg();
        if (!recSegs.length) {
            const emptyDir = recSegDir;
            const emptyOut = recOut;
            recOpts = null;
            recSegs = [];
            recSegDir = null;
            recOwner = null;
            recDeath = null;
            recOut = null;
            if (emptyDir)
                await fsp.rm(emptyDir, { recursive: true, force: true }).catch(() => { });
            return { ok: true, size: 0, outPath: emptyOut };
        }
        // 拼接失败时的降级标记：必须如实告诉用户只拿到了第一段，
        // 否则“暂停过的录制”会静默丢掉后半段，用户还以为完整。
        let degraded = null;
        if (recDeath) {
            if (recDeath.forced) {
                degraded = '录制进程未响应停止请求、已被强制结束，最后一段可能无法播放，建议先试播确认；分段保留在 ' + recSegDir;
            }
            else {
                const code = recDeath.code == null ? '未知' : String(recDeath.code);
                degraded = '录制进程中途退出（退出码 ' + code + '），已保存的文件可能不完整，建议先试播确认；分段保留在 ' + recSegDir;
            }
        }
        // 用 try/finally 保证临时分段目录一定被清理（原先清理写在末尾，中途抛错就泄漏）
        try {
            try {
                if (recSegs.length === 1 && recSegs[0]) {
                    await fsp.copyFile(recSegs[0], recOut);
                }
                else {
                    // 分段无损拼接（相同编码参数）
                    const listFile = path.join(recSegDir, 'list.txt');
                    await fsp.writeFile(listFile, recSegs.map(concatFileLine).join('\n'), 'utf8');
                    const ffmpeg = findFfmpeg();
                    const r = await runCmd(ffmpeg, ['-y', '-hide_banner', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', '-movflags', '+faststart', recOut], { timeout: 120000, allowNonZero: true });
                    if (r.code !== 0)
                        throw new Error('分段拼接失败：' + ((r.stderr || '').split(/\r?\n/).filter(l => l.trim()).slice(-2).join(' ')));
                }
            }
            catch (err) {
                // 兜底只能保住第一段，必须把这件事说出来
                try {
                    if (recSegs[0])
                        await fsp.copyFile(recSegs[0], recOut);
                    degraded = `分段合并失败（${String(err.message)}），已保存第一段共 ${fmtDur(recSegs)}；其余 ${recSegs.length - 1} 段未能合并`;
                    console.warn('[rec] ' + degraded);
                }
                catch (e2) {
                    degraded = `分段合并失败且无法保存任何分段：${String(err.message)}`;
                    throw err;
                }
                // 分段目录会被保留（finally 里降级时不删），把路径告诉用户以便手工合并
                degraded += `；剩余分段保留在 ${recSegDir}`;
            }
            let gifOut = null;
            let gifError = '';
            if (makeGif) {
                const REC_VIDEO_EXT = /^\.(mp4|mkv|avi|mov|webm|m4v|flv|wmv|ts)$/i;
                const recExt = path.extname(recOut);
                let gifTarget = REC_VIDEO_EXT.test(recExt)
                    ? recOut.slice(0, -recExt.length) + '.gif'
                    : recOut + '.gif';
                if (path.resolve(gifTarget).toLowerCase() === path.resolve(recOut).toLowerCase()) {
                    gifTarget = recOut + '.gif'; // 兜底：绝不能与录像同路径
                }
                const gifPreexisted = await pathExists(gifTarget);
                if (gifPreexisted) {
                    const stem = gifTarget.slice(0, -'.gif'.length);
                    for (let i = 1; i < 1000 && await pathExists(gifTarget); i++)
                        gifTarget = `${stem}(${i}).gif`;
                }
                try {
                    const ffmpeg = findFfmpeg();
                    const r = await runCmd(ffmpeg, ['-y', '-hide_banner', '-i', recOut, '-vf', 'fps=10,scale=480:-2:flags=lanczos', gifTarget], { timeout: 300000, allowNonZero: true });
                    if (r.code !== 0)
                        throw new Error('GIF 转码失败');
                    gifOut = gifTarget;
                }
                catch (err) {
                    // 失败时 ffmpeg 会留下体积不足的残缺 .gif，必须删掉，
                    // 否则用户看到「录制完成」却发现目录里多了一个打不开的文件。
                    // 但**只删我们自己新建的**：万一目标名撞上了用户既有文件，删了就是毁数据。
                    if (!gifPreexisted)
                        await fsp.rm(gifTarget, { force: true }).catch(() => { });
                    gifOut = null;
                    gifError = err.message || 'GIF 转码失败';
                }
            }
            let size = 0;
            try {
                size = (await fsp.stat(recOut)).size;
            }
            catch (e) { }
            return { ok: true, size, outPath: recOut, gif: gifOut, gifError, degraded };
        }
        finally {
            // 降级（拼接失败、只保住第一段）时**不删**分段目录：
            // 用户可能想手工合并剩下的分段，无条件删掉等于把后半段录像永久销毁。
            // 只有完整成功才清理。
            if (!degraded) {
                await fsp.rm(recSegDir, { recursive: true, force: true }).catch(() => { });
            }
            else {
                console.warn('[rec] 保留分段目录以便手工恢复：' + recSegDir);
            }
            recOpts = null;
            recSegs = [];
            recSegDir = null;
            recOwner = null;
            recDeath = null;
            recOut = null;
        }
    }));
};
