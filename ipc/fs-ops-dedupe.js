"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerFsDedupe = registerFsDedupe;
function registerFsDedupe(api) {
    const { handle, CH, fs, fsp, path, crypto, jobs, setLatestCancelable, send, ctx, walkDir, normalizeRootForScan, statSizes } = api;
    handle(CH.FS.DEDUPE, async (e, root, opts = {}) => {
        opts = opts || {};
        const mode = opts.mode || 'content';
        if (!['content', 'name', 'size'].includes(mode))
            throw new Error('不支持的查重模式：' + String(mode));
        const scanRoot = normalizeRootForScan(root);
        const cancelRef = { canceled: false };
        const id = 'dedupe' + ctx.nextJobSeq();
        jobs.set(id, { cancel: () => { cancelRef.canceled = true; } });
        setLatestCancelable(() => { cancelRef.canceled = true; });
        async function quickHashFile(f) {
            // 用异步文件句柄读头尾 8KB，避免大目录查重时阻塞主进程
            const fh = await fsp.open(f, 'r');
            try {
                const sz = (await fh.stat()).size;
                const len = Math.min(8192, sz);
                const buf = Buffer.alloc(len * 2);
                await fh.read(buf, 0, len, 0);
                await fh.read(buf, len, len, Math.max(0, sz - len));
                return crypto.createHash('md5').update(buf).digest('hex');
            }
            finally {
                await fh.close();
            }
        }
        async function quickDedupe(candidatesIn, onHashed) {
            const quick = new Map();
            for (const group of candidatesIn) {
                for (const f of group) {
                    if (cancelRef.canceled)
                        throw new Error('已取消');
                    let k = 'err' + f;
                    try {
                        k = await quickHashFile(f);
                    }
                    catch (err) { /* 文件被删/锁定：跳过快筛 */ }
                    if (!quick.has(k))
                        quick.set(k, []);
                    quick.get(k).push(f);
                    onHashed();
                }
            }
            return [...quick.values()].filter(a => a.length > 1);
        }
        async function fullHashFile(f) {
            if (cancelRef.canceled)
                throw new Error('已取消');
            const h = crypto.createHash('md5');
            try {
                await new Promise((res, rej) => {
                    const rs = fs.createReadStream(f);
                    let settled = false;
                    const finish = (err) => {
                        if (settled)
                            return;
                        settled = true;
                        try {
                            rs.destroy();
                        }
                        catch (e) { }
                        if (err)
                            rej(err);
                        else
                            res();
                    };
                    rs.on('data', (c) => { if (cancelRef.canceled)
                        return finish(new Error('已取消')); h.update(c); });
                    rs.on('end', () => finish());
                    rs.on('error', (err) => finish(err));
                });
            }
            catch (err) {
                if (cancelRef.canceled)
                    throw new Error('已取消');
                return null;
            }
            return h.digest('hex');
        }
        async function fullDedupe(candidatesIn, onHashed) {
            const full = new Map();
            for (const group of candidatesIn) {
                for (const f of group) {
                    if (cancelRef.canceled)
                        throw new Error('已取消');
                    const k = await fullHashFile(f);
                    if (k === null)
                        continue;
                    if (!full.has(k))
                        full.set(k, []);
                    full.get(k).push(f);
                    onHashed();
                }
            }
            return [...full.values()].filter(a => a.length > 1);
        }
        try {
            const byKey = new Map();
            let scanned = 0, lastEmit = Date.now();
            await walkDir(scanRoot, { _cancelRef: cancelRef }, async (item) => {
                if (item.type !== 'file')
                    return;
                scanned++;
                const now = Date.now();
                if (now - lastEmit > 300) {
                    lastEmit = now;
                    send('job:progress', { id, kind: 'dedupe', files: scanned });
                }
                const key = mode === 'name' ? path.basename(item.path).toLowerCase() : 's' + item.size;
                if (mode !== 'name' && item.size === 0 && mode === 'content')
                    return;
                if (!byKey.has(key))
                    byKey.set(key, []);
                byKey.get(key).push(item.path);
            });
            if (cancelRef.canceled)
                throw new Error('已取消');
            let candidates = [...byKey.values()].filter(a => a.length > 1);
            if (mode === 'content') {
                let hashed = 0, lastHashEmit = Date.now();
                const emitHash = () => {
                    const now = Date.now();
                    if (now - lastHashEmit < 300)
                        return;
                    lastHashEmit = now;
                    try {
                        send('job:progress', { id, kind: 'dedupe', files: scanned, phase: 'hash', hashed });
                    }
                    catch (err) { }
                };
                candidates = await quickDedupe(candidates, () => { hashed++; emitHash(); });
                hashed = 0;
                candidates = await fullDedupe(candidates, () => { hashed++; emitHash(); });
            }
            const groups = [];
            for (const files of candidates) {
                // 按名称分组时组内各文件大小可以不同，须逐个统计；可省空间按组内总和减最大一份保守估计。
                const sizeMap = await statSizes(fsp, files);
                const sizes = files.map((f) => sizeMap.get(f) || 0);
                const groupSize = sizes.reduce((a, b) => a + b, 0);
                const maxSize = sizes.reduce((a, b) => (a > b ? a : b), 0);
                groups.push({ size: maxSize, totalSize: groupSize, waste: Math.max(0, groupSize - maxSize), hash: mode === 'content' ? 'md5' : mode, files, sizes });
            }
            groups.sort((a, b) => b.waste - a.waste);
            return { groups, mode, totalWasted: groups.reduce((s, g) => s + g.waste, 0) };
        }
        finally {
            jobs.delete(id);
        }
    });
}
