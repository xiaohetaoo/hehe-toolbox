"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerFsSplit = registerFsSplit;
function registerFsSplit(api) {
    const { handle, CH, ctx, jobs, setLatestCancelable, pathGuard, fsp, fs, path, send, writeFileAtomic, fsOps } = api;
    handle(CH.FS.SPLIT_FILE, async (e, p, chunkMB, outDir) => {
        const id = 'split' + ctx.nextJobSeq();
        const cancelRef = { canceled: false };
        jobs.set(id, { cancel: () => { cancelRef.canceled = true; }, label: '分割文件：' + path.basename(String(p || '')) });
        setLatestCancelable(() => { cancelRef.canceled = true; });
        try {
            return await splitFileImpl(p, chunkMB, outDir, id, cancelRef);
        }
        finally {
            jobs.delete(id);
        }
    });
    async function splitFileImpl(p, chunkMB, outDir, id, cancelRef) {
        if (typeof p !== 'string' || !p.trim())
            throw new Error('源文件路径不能为空');
        if (typeof outDir !== 'string' || !outDir.trim())
            throw new Error('分片输出目录不能为空');
        const outProtected = pathGuard.isProtectedForModify(outDir);
        if (outProtected.protected)
            throw pathGuard.err('PROTECTED_TARGET', '拒绝把分片写入受保护位置：' + outProtected.reason);
        const mbRaw = Number(chunkMB);
        if (!Number.isFinite(mbRaw) || mbRaw <= 0)
            throw new Error('分片大小无效：' + String(chunkMB));
        // 异步 stat：大文件分片期间不能阻塞主进程事件循环（UI 与 sys:stats 都要响应）
        const st = await fsp.stat(p);
        const chunkSize = Math.max(1, Math.floor(mbRaw)) * 1024 * 1024;
        const base = path.basename(p); // 空文件没有可分割的内容：parts 记为 1 并与实际产生的 part1 保持一致，
        // 否则清单 parts=0 而磁盘上留着 0 字节 part1，合并时会按 0 片处理，分片成为孤儿文件。
        const parts = Math.max(1, Math.ceil(st.size / chunkSize));
        const pad = String(parts).length;
        await fsp.mkdir(outDir, { recursive: true });
        let realParts = 0; // 实际产出的分片数
        let writtenBytes = 0; // 实际写入的总字节数
        const madePaths = [];
        await new Promise((resolve, reject) => {
            const rs = fs.createReadStream(p, { highWaterMark: 1 << 20 });
            let idx = 1, ws = null, done = 0, pausedFor = null, partBytes = 0, lastSplitEmit = 0;
            let settled = false;
            const fail = (e) => {
                if (settled)
                    return;
                settled = true;
                try {
                    rs.destroy();
                }
                catch (x) { }
                try {
                    if (ws)
                        ws.destroy();
                }
                catch (x) { }
                for (const fp of madePaths) {
                    try {
                        fs.unlinkSync(fp);
                    }
                    catch (x) { }
                }
                reject(e);
            };
            // 分片必须排他创建（flags: 'wx'）：默认的 'w' 会截断已存在的同名分片，
            // 用户重复分割同一个文件时，旧分片被静默覆盖，合并结果就是新旧混合。
            const openPart = () => {
                const partPath = path.join(outDir, `${base}.part${String(idx).padStart(pad, '0')}`);
                /* 先同步排他建文件并立刻登记 madePaths，再交给 WriteStream 写。
                 * 原来是等异步 'open' 事件才 push —— 刚创建完文件就取消/出错时
                 * 清理清单里没有它，会在磁盘留下空分片。 */
                let fd;
                try {
                    fd = fs.openSync(partPath, 'wx');
                }
                catch (e) {
                    if (e && e.code === 'EEXIST') {
                        fail(new Error('目标目录已存在同名分片：' + path.basename(partPath) + '（为避免覆盖已中止，请换个输出目录或先清理旧分片）'));
                        return;
                    }
                    fail(e); // 磁盘满/权限错误也让 Promise 落定
                    return;
                }
                madePaths.push(partPath);
                partBytes = 0;
                ws = fs.createWriteStream(partPath, { fd, autoClose: true });
                ws.on('error', (e) => fail(e));
                realParts = idx;
            };
            rs.on('error', fail);
            openPart();
            if (settled)
                return;
            rs.on('data', (chunk) => {
                if (settled)
                    return;
                let off = 0;
                while (off < chunk.length) {
                    if (partBytes >= chunkSize) {
                        ws.end();
                        idx++;
                        openPart();
                        if (settled)
                            return;
                        if (pausedFor && pausedFor !== ws) {
                            pausedFor = null;
                            rs.resume();
                        }
                    }
                    const n = Math.min(chunk.length - off, chunkSize - partBytes);
                    const piece = chunk.subarray(off, off + n);
                    off += n;
                    writtenBytes += n;
                    partBytes += n;
                    if (!ws.write(piece)) {
                        // 背压：慢盘上防止内存无界堆积。
                        // 注意 rs.pause() 只阻止后续 'data' 事件，当前这块 chunk 的 while 仍在继续写，
                        // 所以每次 write 返回 false 都会走到这里 —— 必须判断是否已经为这个 ws 注册过
                        // drain 监听，否则同一个 ws 上的监听器会无限累积（MaxListenersExceededWarning，
                        // 且触发 drain 时会重复注册/重复 resume）。
                        if (pausedFor !== ws) {
                            pausedFor = ws;
                            rs.pause();
                            ws.once('drain', () => { if (pausedFor === ws) {
                                pausedFor = null;
                                rs.resume();
                            } });
                        }
                    }
                }
                done += chunk.length;
                const nowSplit = Date.now();
                if (nowSplit - lastSplitEmit > 200) {
                    lastSplitEmit = nowSplit;
                    send('job:progress', { id, kind: 'split', file: p, done, total: st.size });
                }
                if (cancelRef.canceled)
                    fail(new Error('已取消'));
            });
            rs.on('end', () => { if (settled)
                return; ws.end(); ws.on('finish', () => { if (!settled) {
                settled = true;
                resolve();
            } }); });
        });
        try {
            /* 收尾补 100%：节流后可能停在 97%；空文件 st.size=0 时用 1/1 防 0/0 产生 NaN 进度 */
            try {
                const doneTotal = Math.max(1, st.size);
                send('job:progress', { id, kind: 'split', file: p, done: doneTotal, total: doneTotal });
            }
            catch (e) { }
            if (writtenBytes !== st.size) {
                throw new Error(`源文件在分割期间发生变化（开始时 ${st.size} 字节，实际写出 ${writtenBytes} 字节），已中止。请重新分割。`);
            }
            // 分片数以磁盘实际为准，避免清单声明值与磁盘不符
            const finalParts = realParts || parts;
            const manifest = { tool: 'hehe-split', name: base, size: st.size, chunkSize, parts: finalParts };
            const manifestPath = path.join(outDir, `${base}.manifest.hehe.json`);
            // 清单必须原子写：它是合并分片的唯一索引。直接 writeFile 中途失败会把
            // 原本有效的清单改成非法 JSON，分片还在但再也合不回来了。
            await writeFileAtomic(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
            return { parts: finalParts, manifestPath, outDir, chunkSize };
        }
        catch (err) {
            for (const fp of madePaths) {
                try {
                    fs.unlinkSync(fp);
                }
                catch (x) { }
            }
            madePaths.length = 0;
            throw err;
        }
    }
    handle(CH.FS.MERGE_PARTS, async (e, pickedPath, outPath) => {
        const id = 'merge' + ctx.nextJobSeq();
        const cancelRef = { canceled: false };
        jobs.set(id, { cancel: () => { cancelRef.canceled = true; }, label: '分片合并：' + path.basename(String(pickedPath || '')) });
        setLatestCancelable(() => { cancelRef.canceled = true; });
        try {
            return await mergePartsImpl(pickedPath, outPath, id, cancelRef);
        }
        finally {
            jobs.delete(id);
        }
    });
    async function mergePartsImpl(pickedPath, outPath, id, cancelRef) {
        function resolveMergeManifestPath(picked) {
            if (typeof picked !== 'string' || !picked.trim())
                throw new Error('请选择分片文件或清单文件');
            if (picked.endsWith('.manifest.hehe.json'))
                return picked;
            const m = picked.match(/^(.*)\.part\d+$/);
            if (!m)
                throw new Error('请选择分片文件（.partNNN）或清单文件');
            return m[1] + '.manifest.hehe.json';
        }
        async function readMergeManifest(manifestPath) {
            let man;
            try {
                man = JSON.parse(await fsp.readFile(manifestPath, 'utf8'));
            }
            catch (e) {
                if (e && e.code === 'ENOENT')
                    throw new Error('找不到清单文件：' + manifestPath);
                throw new Error('清单文件损坏（不是合法 JSON）：' + (e && e.message ? String(e.message) : '解析失败'));
            }
            if (!man || typeof man !== 'object' || Array.isArray(man))
                throw new Error('清单文件无效（内容不是对象）');
            if (man.tool !== 'hehe-split')
                throw new Error('清单文件无效');
            return man;
        }
        function validateMergeManifest(man, dir) {
            // man.name 来自清单文件（内容可被构造），必须限制在清单所在目录内，
            // 否则 .. 分片名能把读取路径指向目录外。
            const safeName = pathGuard.resolveInside(dir, String(man.name || '').replace(/[\\/]/g, path.sep));
            const parts = Number(man.parts);
            if (!Number.isInteger(parts) || parts < 1 || parts > 100000) {
                throw new Error('清单文件损坏：分片数量非法（' + String(man.parts) + '）');
            }
            const declSize = Number(man.size);
            if (!Number.isFinite(declSize) || declSize < 0) {
                throw new Error('清单文件损坏：原始大小非法（' + String(man.size) + '）');
            }
            return { safeName, parts, declSize };
        }
        async function scanMergeParts(dir, partBase) {
            // 磁盘上实际有几个分片？少于清单声明说明中间丢片，必须明确拒绝而不是少合几片。
            const partIndex = new Map(); // 序号 → 真实文件名
            const existingNames = new Set();
            let onDisk = 0;
            try {
                const names = await fsp.readdir(dir);
                const re = new RegExp('^' + partBase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\.part(\\d+)$');
                for (const n of names) {
                    existingNames.add(n);
                    const m = re.exec(n);
                    if (!m)
                        continue;
                    onDisk++;
                    const num = Number(m[1]);
                    if (Number.isInteger(num) && !partIndex.has(num))
                        partIndex.set(num, n);
                }
            }
            catch (e) { }
            return { onDisk, partIndex, existingNames };
        }
        function resolveMergeOutputPath(selected, dir, safeName) {
            let finalOut = selected;
            if (!finalOut) {
                // 默认输出「原名.merged.扩展名」，且被占用时自动加序号，避免覆盖原始文件
                const ext = path.extname(safeName);
                const stem = path.basename(safeName, ext);
                finalOut = path.join(dir, `${stem}.merged${ext}`);
                let found = !fs.existsSync(finalOut);
                for (let i = 1; i < 1000 && !found; i++) {
                    const cand = path.join(dir, `${stem}.merged(${i})${ext}`);
                    if (!fs.existsSync(cand)) {
                        finalOut = cand;
                        found = true;
                    }
                }
                if (!found)
                    throw new Error('无法为合并结果找到不重名的输出文件名（已尝试 1000 个）');
            }
            else {
                // 用户显式指定了输出路径：仍要挡住系统关键目录
                const bad = pathGuard.checkOverwritable(finalOut);
                if (bad)
                    throw pathGuard.err(bad.code, bad.reason);
                // 已存在的文件不静默覆盖，改名加序号（与默认路径的行为一致）
                if (fs.existsSync(finalOut)) {
                    const ext = path.extname(finalOut), stem = path.basename(finalOut, ext);
                    let found = false;
                    for (let i = 1; i < 1000; i++) {
                        const cand = path.join(path.dirname(finalOut), `${stem}.merged(${i})${ext}`);
                        if (!fs.existsSync(cand)) {
                            finalOut = cand;
                            found = true;
                            break;
                        }
                    }
                    if (!found)
                        throw new Error('输出文件名冲突过多（已尝试 1000 个），请换一个目录或文件名');
                }
            }
            return finalOut;
        }
        async function writeMergedParts(partTmp, finalOut, parts, safeName, dir, existingNames, partIndex, declSize) {
            try {
                let mergedBytes = 0;
                await new Promise((resolve, reject) => {
                    const ws = fs.createWriteStream(partTmp, { flags: 'wx' });
                    ws.on('error', reject);
                    let i = 1, done = 0, failed = false, lastMergeEmit = 0, curRs = null;
                    /* curRs：取消/失败时当前这一片的读流也要销毁，否则 fd 一直挂到进程退出 */
                    const fail = (e) => {
                        if (failed)
                            return;
                        failed = true;
                        try {
                            if (curRs)
                                curRs.destroy();
                        }
                        catch (err) { }
                        try {
                            ws.destroy();
                        }
                        catch (err) { }
                        reject(e);
                    };
                    const next = () => {
                        if (failed)
                            return;
                        if (i > parts) {
                            ws.end();
                            ws.on('finish', () => { try {
                                send('job:progress', { id, kind: 'merge', file: finalOut, done: declSize, total: declSize });
                            }
                            catch (e) { } resolve(); });
                            return;
                        }
                        const computedName = `${path.basename(safeName)}.part${String(i).padStart(String(parts).length, '0')}`;
                        const realName = existingNames.has(computedName) ? computedName : (partIndex.get(i) || computedName);
                        const part = path.join(dir, realName);
                        const rs = fs.createReadStream(part);
                        curRs = rs;
                        rs.on('data', (c) => {
                            /* 【取消要能打断单个大分片】原来只能等这一片读完 */
                            if (cancelRef.canceled)
                                return fail(new Error('已取消'));
                            done += c.length;
                            mergedBytes += c.length;
                            const nowMerge = Date.now();
                            if (nowMerge - lastMergeEmit > 200) {
                                lastMergeEmit = nowMerge;
                                send('job:progress', { id, kind: 'merge', file: finalOut, done, total: declSize });
                            }
                        });
                        rs.on('end', () => { i++; next(); });
                        rs.on('error', (e) => fail(new Error(`分片缺失或无法读取：${path.basename(part)}`)));
                        rs.pipe(ws, { end: false });
                    };
                    next();
                });
                // 合并后的字节数必须与清单声明一致：不一致说明分片被改过或清单过期，
                // 宁可报错也不要交出一个"看起来正常"的残缺文件。
                // 空文件（declSize=0）同样必须严格为 0：原写法 `declSize > 0 && ...`
                // 会让「清单说 0 字节、分片里却有内容」的损坏组合直接通过。
                if (mergedBytes !== declSize) {
                    throw new Error(`合并结果大小不符：实际 ${mergedBytes} 字节，清单声明 ${declSize} 字节（分片可能已被修改）`);
                }
                await fsp.rename(partTmp, finalOut);
            }
            catch (err) {
                if (!err || err.code !== 'EEXIST')
                    await fsp.rm(partTmp, { force: true }).catch(() => { });
                throw err;
            }
        }
        const manifestPath = resolveMergeManifestPath(pickedPath);
        const man = await readMergeManifest(manifestPath);
        const dir = path.dirname(manifestPath);
        const { safeName, parts, declSize } = validateMergeManifest(man, dir);
        const partBase = path.basename(safeName);
        const { onDisk, partIndex, existingNames } = await scanMergeParts(dir, partBase);
        if (onDisk !== 0 && onDisk < parts) {
            throw new Error(`分片不完整：清单声明 ${parts} 片，目录里只有 ${onDisk} 片`);
        }
        const finalOut = resolveMergeOutputPath(outPath, dir, safeName);
        const outBad = pathGuard.checkOverwritable(finalOut);
        if (outBad)
            throw pathGuard.err(outBad.code, outBad.reason);
        const outNameBad = pathGuard.checkFileName(path.basename(finalOut));
        if (outNameBad)
            throw pathGuard.err(outNameBad.code, outNameBad.reason);
        await fsp.mkdir(path.dirname(finalOut), { recursive: true });
        // 先写到临时名，全部合并成功后再改名到 finalOut。
        // 否则中途遇到缺失/损坏的分片，最终文件名下会留下一个「看起来正常」的半截文件，
        // 用户拿去用才发现内容不全（探测脚本 t8 复现过：4000 字节的残留文件）。
        const partTmp = fsOps.tempPathFor(finalOut, 'merging');
        await writeMergedParts(partTmp, finalOut, parts, safeName, dir, existingNames, partIndex, declSize);
        // 返回真实体积，而不是清单里的声明值
        let realSize = 0;
        try {
            realSize = (await fsp.stat(finalOut)).size;
        }
        catch (e) { }
        return { outPath: finalOut, size: realSize, parts };
    }
}
