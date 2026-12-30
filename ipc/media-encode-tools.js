"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerEncodeTools = registerEncodeTools;
function registerEncodeTools(api) {
    const { handle, CH, ctx, findFfmpeg, killFfmpegTree, assertOutDir, send, setLatestCancelable, parseTimeSpec, probeDurationSec, makeProgressGate, crfOrDefault, videoEncodeArgs, runEncodeWithFallback, pathExists, pathGuard, runCmd, spawn, fsp, path } = api;
    const { jobs } = ctx;
    handle(CH.FFMPEG.PRESS, async (e, { items, outDir, opts: topOpts }) => {
        const ffmpeg = findFfmpeg();
        if (!ffmpeg)
            throw new Error('未找到 ffmpeg，请先在「FFmpeg 环境」中安装');
        if (!Array.isArray(items) || !items.length)
            throw new Error('请选择要压制的文件');
        if (!topOpts || typeof topOpts !== 'object')
            throw new Error('压制参数无效');
        const fpsRaw = (topOpts.fps == null || String(topOpts.fps).trim() === '') ? 0 : Number(topOpts.fps);
        if (!Number.isFinite(fpsRaw) || fpsRaw < 0 || fpsRaw > 120)
            throw new Error('帧率必须在 0–120 之间');
        topOpts = Object.assign({}, topOpts, { fps: Math.round(fpsRaw) });
        const id = 'prs' + (ctx.nextJobSeq());
        const state = { cancel: false, proc: null };
        const killProc = () => killFfmpegTree(state.proc);
        assertOutDir(outDir);
        await fsp.mkdir(outDir, { recursive: true });
        jobs.set(id, { cancel: () => { state.cancel = true; killProc(); } });
        setLatestCancelable(() => { state.cancel = true; killProc(); });
        /* 尽早广播 id，确保压制开始前的探测窗口也能被取消。 */ send('job:stream', { id, data: JSON.stringify({ stage: 'accepted' }) });
        const results = [];
        async function finalizePressResult(input, i, out, ok, pressEnc, r, opts) {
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
        async function pressOne(input, i, opts) {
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
            if (state.cancel)
                return true;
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
                return true;
            }
            const ok = r.code === 0 && await pathExists(out);
            if (!ok) {
                try {
                    await fsp.rm(out, { force: true });
                }
                catch (err) { }
            } // 清理半成品
            await finalizePressResult(input, i, out, ok, pressEnc, r, opts);
            return false;
        }
        try {
            for (let i = 0; i < items.length; i++) {
                if (state.cancel)
                    break;
                if (await pressOne(items[i], i, topOpts))
                    break;
            }
        }
        finally {
            jobs.delete(id);
        }
        return { id, results, canceled: state.cancel };
    });
    function normalizeFramesWidth(width) {
        const widthRaw = (width == null || String(width).trim() === '') ? 0 : Number(width);
        if (width != null && String(width).trim() !== '' &&
            (!Number.isFinite(widthRaw) || widthRaw < 16 || widthRaw > 8192)) {
            throw new Error('输出宽度必须是 16–8192 之间的数字');
        }
        return Math.round(widthRaw);
    }
    function normalizeFramesParams(every, count) {
        const everyRaw = (every == null || String(every).trim() === '') ? 1 : Number(every);
        if (!Number.isFinite(everyRaw) || everyRaw <= 0)
            throw new Error('截帧间隔必须是正数（秒）');
        const countRaw = (count == null || String(count).trim() === '') ? 20 : Number(count);
        if (!Number.isFinite(countRaw) || countRaw < 1)
            throw new Error('截帧数量必须是正整数');
        const countNum = Math.min(500, Math.floor(countRaw));
        return { everyRaw, countNum };
    }
    handle(CH.FFMPEG.FRAMES, async (e, { input, outDir, mode, ss, every, count, width }) => {
        const ffmpeg = findFfmpeg();
        if (!ffmpeg)
            throw new Error('未找到 ffmpeg，请先在「FFmpeg 环境」中安装');
        assertOutDir(outDir);
        async function collectFrameStats(rootDir, base, before, startedAt) {
            let n = 0, overwritten = 0;
            try {
                const after = await fsp.readdir(rootDir);
                const mine = after.filter((f) => f.startsWith(base + '_') && f.endsWith('.jpg'));
                for (const f of mine) {
                    const p = path.join(rootDir, f);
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
            return { n, overwritten };
        }
        const widthNum = normalizeFramesWidth(width);
        const { everyRaw, countNum } = normalizeFramesParams(every, count);
        const ssNum = parseTimeSpec(ss, '开始时间');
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
        const stats = await collectFrameStats(outDir, base, before, startedAt);
        return {
            outDir, count: stats.n, overwritten: stats.overwritten,
            first: path.join(outDir, mode === 'single' ? `${base}_frame.jpg` : `${base}_001.jpg`),
        };
    });
    function parseAndGuardTrim(input, out, start, duration) {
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
        return { st, du };
    }
    handle(CH.FFMPEG.TRIM, async (e, { input, out, start, duration, mode }) => {
        const ffmpeg = findFfmpeg();
        if (!ffmpeg)
            throw new Error('未找到 ffmpeg，请先在「FFmpeg 环境」中安装');
        const { st, du } = parseAndGuardTrim(input, out, start, duration);
        const encode = mode !== 'copy';
        const id = 'vtr' + (ctx.nextJobSeq());
        const state = { cancel: false, proc: null };
        const killProc = () => killFfmpegTree(state.proc);
        jobs.set(id, { cancel: () => { state.cancel = true; killProc(); } });
        setLatestCancelable(() => { state.cancel = true; killProc(); });
        /* 编码器探测期间也要能取消。 */ send('job:stream', { id, data: JSON.stringify({ stage: 'accepted' }) });
        let trimEnc = null;
        if (encode) {
            if (state.cancel) {
                jobs.delete(id);
                throw new Error('已取消');
            }
            trimEnc = await videoEncodeArgs({ vcodec: 'libx264', crf: 20, preset: 'veryfast' })
                .catch((err) => { jobs.delete(id); throw err; });
        }
        const head = ['-hide_banner', '-y', '-nostats', '-ss', st.toFixed(3), '-i', input, '-t', du.toFixed(3)];
        const buildEncodeTrimArgs = (videoArgs) => [
            ...head, ...videoArgs, '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k',
            '-movflags', '+faststart', '-stats_period', '0.2', '-progress', 'pipe:1', out,
        ];
        const copyArgs = [...head, '-c', 'copy', '-avoid_negative_ts', 'make_zero', '-stats_period', '0.2', '-progress', 'pipe:1', out];
        if (state.cancel) {
            jobs.delete(id);
            throw new Error('已取消');
        }
        const allowProgress = makeProgressGate();
        const onProgressLine = (line) => {
            const m = line.match(/out_time_us=(\d+)/);
            if (m && du > 0) {
                const pct = Math.min(99, parseInt(m[1], 10) / 1e6 / du * 100);
                if (allowProgress(pct))
                    send('job:stream', { id, data: JSON.stringify({ pct }) });
            }
        };
        try {
            let r;
            if (encode) {
                const enc = trimEnc;
                r = await runEncodeWithFallback({
                    args: buildEncodeTrimArgs(enc.args),
                    out,
                    hw: enc.hw,
                    isCancelled: () => state.cancel,
                    onProc: (proc) => { state.proc = proc; },
                    onLine: onProgressLine,
                    rebuildCpu: () => buildEncodeTrimArgs(['-c:v', 'libx264', '-crf', '20', '-preset', 'veryfast']),
                    notify: () => send('job:stream', { id, data: JSON.stringify({ notice: 'hw-fallback' }) }),
                });
            }
            else {
                r = await new Promise((resolve) => {
                    const proc = spawn(ffmpeg, copyArgs, { windowsHide: true });
                    state.proc = proc;
                    let errOut = '', progBuf = '';
                    proc.stdout.on('data', (d) => {
                        progBuf += String(d);
                        const lines = progBuf.split('\n');
                        progBuf = lines.pop() || '';
                        for (const line of lines)
                            onProgressLine(line);
                    });
                    proc.stderr.on('data', (d) => { errOut += String(d); if (errOut.length > 20000)
                        errOut = errOut.slice(-8000); });
                    proc.on('exit', (code) => resolve({ code, errOut }));
                    proc.on('error', (err) => resolve({ code: -1, errOut: err.message }));
                });
            }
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
    function normalizeAudioParams(ss, dur, fadeIn, fadeOut, format) {
        const ac = format === 'mp3' ? 'libmp3lame' : format === 'wav' ? 'pcm_s16le' : format === 'flac' ? 'flac' : 'aac';
        const ssNum = parseTimeSpec(ss, '开始时间');
        const durNum = parseTimeSpec(dur, '截取时长');
        const fadeInNum = (fadeIn == null || String(fadeIn).trim() === '') ? 0 : Number(fadeIn);
        if (!Number.isFinite(fadeInNum) || fadeInNum < 0)
            throw new Error('淡入时长必须是非负数字（秒）');
        const fadeOutNum = (fadeOut == null || String(fadeOut).trim() === '') ? 0 : Number(fadeOut);
        if (!Number.isFinite(fadeOutNum) || fadeOutNum < 0)
            throw new Error('淡出时长必须是非负数字（秒）');
        return { ac, ssNum, durNum, fadeInNum, fadeOutNum };
    }
    function normalizeAudioGain(gain) {
        if (gain !== undefined && gain !== null && String(gain).trim() !== '') {
            const gainNum = Number(gain);
            if (!Number.isFinite(gainNum))
                throw new Error('音量增益必须是数字（dB）');
            if (gainNum < -96 || gainNum > 60)
                throw new Error('音量增益超出范围（-96 ~ 60 dB）');
            return gainNum;
        }
        return 0;
    }
    async function buildAudioFilters(input, durNum, fadeInNum, fadeOutNum, gainNum) {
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
        if (gainNum)
            filters.push(`volume=${gainNum}dB`);
        return filters;
    }
    handle(CH.FFMPEG.AUDIO_CUT, async (e, { input, out, ss, dur, fadeIn, fadeOut, gain, format }) => {
        const ffmpeg = findFfmpeg();
        if (!ffmpeg)
            throw new Error('未找到 ffmpeg，请先在「FFmpeg 环境」中安装');
        // 输出路径不允许等于输入路径（否则会把源文件覆盖成剪辑结果）
        if (path.resolve(String(out)) === path.resolve(String(input)))
            throw new Error('输出文件不能与源文件相同');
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
        const { ac, ssNum, durNum, fadeInNum, fadeOutNum } = normalizeAudioParams(ss, dur, fadeIn, fadeOut, format);
        const gainNum = normalizeAudioGain(gain);
        const args = ['-hide_banner', '-y'];
        if (ssNum > 0)
            args.push('-ss', String(ssNum));
        args.push('-i', input);
        if (durNum > 0)
            args.push('-t', String(durNum));
        const filters = await buildAudioFilters(input, durNum, fadeInNum, fadeOutNum, gainNum);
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
}
