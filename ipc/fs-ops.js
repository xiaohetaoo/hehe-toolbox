"use strict";
/* 设计说明与历史注记见 docs/dev-notes/ipc-fs-ops.md */
const lazyRequire = require('../lib/lazy-require');
const CH = require('../lib/channels').CHANNELS;
const FileKind = require('../lib/file-kind');
/* 祖先体积聚合独立成文件：见 lib/scan-tree-agg.js 头部说明（M3 巨型文件棘轮）。 */
const { addFileSizeToAncestors } = require('../lib/scan-tree-agg');
const { statSizes, statEach } = require('../lib/stat-batch');
const { buildDirEntries } = require('../lib/dir-entries');
const fsExists = require('../lib/fs-exists');
module.exports = function register(ctx, deps) {
    const { handle, send, jobs, fmtErr, setLatestCancelable, fs, fsp, path, os, crypto, shell, AdmZip, pathGuard, tempNames, fsOps, archiveGuard, uniqueTarget, isOwnTempName, zipLarge, } = deps;
    /* 定时备份独立成模块；这里只负责把共享能力注入并取回 copyTree。 */
    const backupIpc = require('./fs-backup')({
        handle, jobs, send, setLatestCancelable,
        nextJobSeq: () => ctx.nextJobSeq(),
        fs, fsp, path, pathGuard,
        normalizeRootForScan,
    });
    const { copyTree } = backupIpc;
    /* ======================= 以下为逐字搬来的实现 ======================= */
    /* ================= IPC: fs ================= */
    const TEXT_LIMIT = 8 * 1024 * 1024, BIN_LIMIT = 64 * 1024 * 1024;
    function decodeTextFileBuffer(buf) {
        if (buf.length >= 2 && buf[0] === 0xFF && buf[1] === 0xFE) {
            try {
                return { content: new TextDecoder('utf-16le').decode(buf.subarray(2)), encoding: 'utf16le' };
            }
            catch (err) { }
        }
        if (buf.length >= 2 && buf[0] === 0xFE && buf[1] === 0xFF) {
            try {
                return { content: new TextDecoder('utf-16be').decode(buf.subarray(2)), encoding: 'utf16be' };
            }
            catch (err) { }
        }
        const body = (buf.length >= 3 && buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) ? buf.subarray(3) : buf;
        let content = body.toString('utf8');
        if (content.includes('\uFFFD')) {
            try {
                content = new TextDecoder('gbk').decode(body);
                return { content, encoding: 'gbk' };
            }
            catch (err) { }
        }
        return { content, encoding: 'utf8' };
    }
    handle(CH.FS.READ_TEXT, async (e, p) => {
        const st = await fsp.stat(p);
        if (st.size > TEXT_LIMIT)
            throw new Error('文件超过 8MB，请使用文本分批读取或文件处理工具');
        const decoded = decodeTextFileBuffer(await fsp.readFile(p));
        return { content: decoded.content, size: st.size, encoding: decoded.encoding };
    });
    // 写文件（覆盖式）的原子替换实现见 lib/atomic-write.js。
    // 这里只负责把注入的 fsp/pathGuard/tempNames 交给它，避免巨型文件继续变长。
    const createAtomicWrite = require('../lib/atomic-write');
    const writeFileAtomic = createAtomicWrite({ fsp, path, crypto, pathGuard, tempNames });
    handle(CH.FS.WRITE_TEXT, async (e, p, content) => { await writeFileAtomic(p, content, 'utf8'); return true; });
    handle(CH.FS.READ_FILE_B64, async (e, p, maxBytes) => {
        const st = await fsp.stat(p);
        if (st.size > BIN_LIMIT)
            throw new Error('文件超过 64MB 限制');
        const want = Number(maxBytes);
        const head = Number.isFinite(want) && want > 0 ? Math.min(Math.floor(want), st.size) : 0;
        if (!head || head >= st.size) {
            return { b64: (await fsp.readFile(p)).toString('base64'), size: st.size };
        }
        const fh = await fsp.open(p, 'r');
        try {
            const buf = Buffer.alloc(head);
            const { bytesRead } = await fh.read(buf, 0, head, 0);
            return { b64: buf.subarray(0, bytesRead).toString('base64'), size: st.size };
        }
        finally {
            await fh.close();
        }
    });
    /* v0.12.5：按字节区间读文件（大 PDF 分片预览）。不整读大文件，单次上限 4MB。 */
    const READ_RANGE_LIMIT = 4 * 1024 * 1024;
    handle(CH.FS.READ_RANGE, async (e, p, start, length) => {
        if (typeof p !== 'string' || !p.trim())
            throw new Error('缺少路径');
        const st = await fsp.stat(p);
        if (!st.isFile())
            throw new Error('只能读取文件');
        const s = Math.max(0, Math.floor(Number(start) || 0));
        const want = Math.floor(Number(length) || 0);
        if (!Number.isFinite(want) || want <= 0)
            throw new Error('读取长度必须为正数');
        if (want > READ_RANGE_LIMIT)
            throw new Error('单次读取不能超过 4MB');
        if (s >= st.size)
            return { b64: '', size: st.size, start: s, bytesRead: 0 };
        const n = Math.min(want, st.size - s);
        const fh = await fsp.open(p, 'r');
        try {
            const buf = Buffer.alloc(n);
            const { bytesRead } = await fh.read(buf, 0, n, s);
            return { b64: buf.subarray(0, bytesRead).toString('base64'), size: st.size, start: s, bytesRead };
        }
        finally {
            await fh.close();
        }
    });
    handle(CH.FS.WRITE_FILE_B64, async (e, p, b64) => {
        if (typeof b64 !== 'string') {
            throw new Error('写入内容无效：需要 base64 字符串，实际收到 ' + (b64 === null ? 'null' : typeof b64));
        }
        if (!b64)
            throw new Error('写入内容为空：转换没有产出数据（画布或源文件过大、编码失败时会这样）');
        await writeFileAtomic(p, Buffer.from(b64, 'base64'));
        return true;
    });
    handle(CH.FS.STAT, async (e, p) => { const st = await fsp.stat(p); return { size: st.size, mtime: st.mtimeMs, isDir: st.isDirectory() }; });
    handle(CH.FS.STAT_MULTI, async (e, paths) => {
        const list = Array.isArray(paths) ? paths : [];
        const MAX_STAT_BATCH = 2000;
        if (list.length > MAX_STAT_BATCH) {
            throw new Error('批量查询文件信息一次最多 ' + MAX_STAT_BATCH + ' 个，收到 ' + list.length + ' 个');
        }
        const CONCURRENCY = 8;
        const out = new Array(list.length).fill(null);
        let idx = 0;
        async function worker() {
            while (true) {
                const i = idx++;
                if (i >= list.length)
                    return;
                try {
                    const st = await fsp.stat(list[i]);
                    out[i] = { size: st.size, mtime: st.mtimeMs, isDir: st.isDirectory() };
                }
                catch (err) {
                    out[i] = null; // 不存在/无权限：只影响这一项
                }
            }
        }
        await Promise.all(Array.from({ length: Math.min(CONCURRENCY, list.length || 1) }, worker));
        return out;
    });
    handle(CH.FS.EXISTS, async (e, p) => fsExists.exists(fsp, p));
    handle(CH.FS.LIST, async (e, p) => {
        const names = await fsp.readdir(p, { withFileTypes: true });
        const fulls = names.map((d) => path.join(p, d.name));
        const out = buildDirEntries(names, fulls, await statEach(fsp, fulls));
        out.sort((a, b) => ((b.isDir ? 1 : 0) - (a.isDir ? 1 : 0)) || a.name.localeCompare(b.name, 'zh'));
        return out;
    });
    handle(CH.FS.MKDIR, async (e, p) => {
        if (typeof p !== 'string' || !p.trim())
            throw new Error('缺少目录路径');
        const prot = pathGuard.isProtectedForModify(p);
        if (prot.protected || pathGuard.isCriticalPath(p)) {
            throw new Error('该位置受系统保护，不能创建目录：' + (prot.reason || p));
        }
        await fsp.mkdir(p, { recursive: true });
        return true;
    });
    // Unix 的 rename() 目标存在就覆盖，Windows 上 Node 也照这个语义走：
    // 批量改名/改后缀撞上已存在的同名文件时，会把别人的文件悄无声息地抹掉。
    // 这里默认拒绝覆盖（overwrite 需显式传 true），把“静默毁文件”变成可见的错误。
    handle(CH.FS.RENAME, async (e, from, to, overwrite) => {
        if (typeof from !== 'string' || !from.trim() || typeof to !== 'string' || !to.trim())
            throw new Error('缺少重命名路径');
        for (const [label, raw] of [['源路径', from], ['目标路径', to]]) {
            if (pathGuard.isDriveRelativePath(raw.trim())) {
                throw pathGuard.err('DRIVE_RELATIVE', label + '是盘符相对路径（如 D:foo），含义不明确，请使用 D:\\... 这样的完整路径');
            }
        }
        const rf = path.resolve(from), rt = path.resolve(to);
        if (rf === rt)
            return true;
        if (path.dirname(rf).toLowerCase() !== path.dirname(rt).toLowerCase()) {
            throw new Error('重命名只允许在同一目录内修改文件名，不能移动到其它目录：' + to);
        }
        const renameNameBad = pathGuard.checkFileName(path.basename(rt));
        if (renameNameBad)
            throw pathGuard.err(renameNameBad.code, renameNameBad.reason);
        const srcGuard = pathGuard.checkDeletable(rf, false);
        if (srcGuard)
            throw pathGuard.err(srcGuard.code, srcGuard.reason, '请换一个源路径（不要指向系统目录或盘符根）');
        const guard = pathGuard.checkOverwritable(rt);
        if (guard) {
            throw pathGuard.err(guard.code, guard.reason, '请换一个目标路径（不要指向系统目录或盘符根）');
        }
        if (rf.toLowerCase() === rt.toLowerCase()) {
            await fsp.rename(rf, rt);
            return true;
        }
        if (!overwrite && fs.existsSync(rt)) {
            throw new Error('目标文件已存在，为避免覆盖已拒绝：' + rt);
        }
        await fsp.rename(rf, rt);
        return true;
    });
    // 删除文件/目录。路径来自渲染层，必须设闸门：
    //   - 递归删除整个磁盘根目录、系统关键目录、用户主目录 -> 直接拒绝
    //   - 非递归删除单个文件时，仍然要挡住关键目录里的文件
    // 原实现是 fsp.rm(p, {recursive, force:true}) 裸调用，
    // 配合高危开关「文件删除」一旦开启，构造路径就能删掉 C:\Users 或整个 C 盘。
    handle(CH.FS.DELETE, async (e, p, recursive) => {
        const bad = pathGuard.checkDeletable(p, recursive);
        if (bad)
            throw pathGuard.err(bad.code, bad.reason, '如确需删除该路径，请手动在资源管理器中操作');
        await fsp.rm(p, { recursive: !!recursive, force: true });
        return true;
    });
    handle(CH.FS.OPEN_PATH, async (e, p, opts) => {
        if (typeof p !== 'string' || !p.trim() || !path.isAbsolute(p))
            throw new Error('需要绝对路径');
        const allowUnsafe = !!(opts && opts.allowUnsafe === true);
        if (!allowUnsafe) {
            let isDir = false;
            try {
                isDir = (await fsp.lstat(p)).isDirectory();
            }
            catch (err) { /* 不存在时交给 shell 给出更具体的错误 */ }
            const kind = FileKind.kindOf(p, { isDir });
            if (kind.unsafeDefault || kind.risk === 'script') {
                throw new Error('这是代码或脚本文件，系统默认打开可能直接执行；请用编辑器或「快捷启动」明确打开');
            }
        }
        const err = await shell.openPath(p);
        if (err)
            throw new Error(err);
        return true;
    });
    handle(CH.FS.SHOW_ITEM, (e, p) => { if (typeof p !== 'string' || !p.trim() || !path.isAbsolute(p.trim()))
        throw new Error('需要绝对路径'); shell.showItemInFolder(p.trim()); return true; });
    // 只允许 http/https：shell.openExternal 会把任意协议交给系统处理，
    // file:// 能直接打开本地文件，smb:// / ms-msdt: 等还能被系统协议处理器放大成提权或 RCE 链。
    handle(CH.SHELL.OPEN_URL, async (e, url) => {
        const s = String(url || '').trim();
        let u;
        try {
            u = new URL(s);
        }
        catch (err) {
            throw new Error('网址格式不正确');
        }
        if (u.protocol !== 'http:' && u.protocol !== 'https:')
            throw new Error('只允许打开 http/https 网址');
        await shell.openExternal(u.toString());
        return true;
    });
    handle(CH.FS.UNIQUE_PATH, async (e, p) => fsOps.uniquePath(p));
    /* recursive walk with cancel + progress */
    async function walkDir(root, opts, onItem) {
        const cancel = opts && opts._cancelRef;
        const maxDepthRaw = Number(opts && opts.maxDepth);
        const maxDepth = Number.isFinite(maxDepthRaw) ? Math.max(0, Math.floor(maxDepthRaw)) : 64;
        let dirs = 0, files = 0, total = 0;
        const canceled = () => (cancel ? cancel.canceled : false);
        async function rec(dir, depth) {
            if (canceled())
                return;
            if (depth > maxDepth)
                return;
            let entries;
            try {
                entries = await fsp.readdir(dir, { withFileTypes: true });
            }
            catch (err) {
                return;
            }
            const sizes = await statSizes(fsp, entries.filter((d) => !d.isSymbolicLink() && d.isFile()).map((d) => path.join(dir, d.name)), undefined, canceled);
            if (canceled())
                return;
            for (const d of entries) {
                if (canceled())
                    return;
                const full = path.join(dir, d.name);
                if (d.isSymbolicLink())
                    continue;
                if (d.isDirectory()) {
                    dirs++;
                    if (onItem)
                        await onItem({ type: 'dir', path: full, depth });
                    await rec(full, depth + 1);
                }
                else if (d.isFile()) {
                    const size = sizes.get(full) || 0;
                    files++;
                    total += size;
                    if (onItem)
                        await onItem({ type: 'file', path: full, size, depth });
                }
            }
        }
        await rec(root, 0);
        return { dirs, files, total };
    }
    /* disk/tree analysis job */
    handle(CH.FS.SCAN_TREE, async (e, root, opts = {}) => {
        opts = opts || {};
        const scanRoot = normalizeRootForScan(root);
        const id = 'scan' + ctx.nextJobSeq();
        const cancelRef = { canceled: false };
        jobs.set(id, { cancel: () => { cancelRef.canceled = true; } });
        setLatestCancelable(() => { cancelRef.canceled = true; });
        const dirSize = new Map();
        let files = 0, totalSize = 0, dirCount = 0, lastEmit = 0;
        const topFiles = [];
        try {
            await walkDir(scanRoot, { maxDepth: opts.maxDepth ?? 64, _cancelRef: cancelRef }, async (item) => {
                if (item.type === 'dir') {
                    dirCount++;
                    dirSize.set(item.path, 0);
                }
                else {
                    files++;
                    totalSize += item.size;
                    topFiles.push({ path: item.path, size: item.size });
                    if (topFiles.length > 400) {
                        topFiles.sort((a, b) => b.size - a.size);
                        topFiles.length = 200;
                    }
                    // aggregate to ancestors（盘符根的尾分隔符归一在 lib/scan-tree-agg.js 里）
                    addFileSizeToAncestors(dirSize, scanRoot, item.path, item.size);
                }
                if (onProgressTick(item))
                    emitProgress();
            });
            function onProgressTick(item) { return item.type === 'file'; }
            function emitProgress() {
                const now = Date.now();
                if (now - lastEmit > 250) {
                    lastEmit = now;
                    send('job:progress', { id, kind: 'scan', files, size: totalSize });
                }
            }
        }
        finally {
            jobs.delete(id);
        }
        topFiles.sort((a, b) => b.size - a.size);
        const topDirs = [...dirSize.entries()].filter(([p]) => p !== scanRoot).map(([p, size]) => ({ path: p, size }))
            .sort((a, b) => b.size - a.size).slice(0, 30);
        if (cancelRef.canceled)
            throw new Error('已取消');
        return { id, root: scanRoot, totalSize, files, dirCount, topFiles: topFiles.slice(0, 30), topDirs };
    });
    async function describeDirChild(abs, ent, dirSizeFast) {
        const full = path.join(abs, ent.name);
        let size = 0, n = 0, isDir = false, mtime = 0, trunc = false;
        try {
            if (ent.isDirectory()) {
                isDir = true;
                const r = await dirSizeFast(full);
                size = r.size;
                n = r.files;
                trunc = !!r.truncated;
                try {
                    const st = await fsp.stat(full);
                    mtime = st.mtimeMs || 0;
                }
                catch (err) { }
            }
            else if (ent.isFile()) {
                const st = await fsp.stat(full);
                size = st.size;
                n = 1;
                mtime = st.mtimeMs || 0;
            }
            else {
                return null;
            }
        }
        catch (err) {
            return null;
        }
        const child = { name: ent.name, path: full, isDir, size, files: n, mtime };
        if (trunc)
            child.sizeTruncated = true;
        return child;
    }
    handle(CH.FS.DIR_CHILDREN, async (e, dir, opts = {}) => {
        const abs = normalizeRootForScan(dir);
        const id = 'dirscan' + ctx.nextJobSeq();
        const cancelRef = { canceled: false };
        jobs.set(id, { cancel: () => { cancelRef.canceled = true; } });
        setLatestCancelable(() => { cancelRef.canceled = true; });
        const limit = Math.min(500, Math.max(1, Number(opts && opts.limit) || 200));
        let children = [];
        let files = 0, totalSize = 0, lastEmit = 0;
        let volume = null;
        try {
            const st = await fsp.statfs(abs);
            volume = { total: Number(st.bsize) * Number(st.blocks), free: Number(st.bsize) * Number(st.bavail) };
        }
        catch (err) {
            volume = null;
        }
        try {
            let entries;
            try {
                entries = await fsp.readdir(abs, { withFileTypes: true });
            }
            catch (err) {
                throw new Error('无法读取目录（可能没有权限）：' + abs + '（' + err.code + '）');
            }
            for (const ent of entries) {
                if (cancelRef.canceled)
                    break;
                const child = await describeDirChild(abs, ent, dirSizeFast);
                if (!child)
                    continue;
                files += child.files;
                totalSize += child.size;
                children.push(child);
                const now = Date.now();
                if (now - lastEmit > 200) {
                    lastEmit = now;
                    try {
                        send('job:progress', { id, kind: 'dirscan', files, size: totalSize });
                    }
                    catch (err) { }
                }
            }
        }
        finally {
            jobs.delete(id);
        }
        if (cancelRef.canceled)
            throw new Error('已取消');
        children.sort((a, b) => b.size - a.size);
        const truncated = children.length > limit;
        if (truncated)
            children = children.slice(0, limit);
        return { id, dir: abs, parent: path.dirname(abs), totalSize, files, children, truncated, volume };
    });
    /* 扫描用的根路径归一：绝对化 + 去尾随分隔符（盘符根本身保留 'X:\' 形态）。 */
    function normalizeRootForScan(root) {
        if (typeof root !== 'string' || !root.trim())
            throw new Error('扫描根目录不能为空');
        const rawRoot = root.trim();
        if (/^[A-Za-z]:(?![\\/])/.test(rawRoot))
            throw new Error('盘符相对路径有歧义，请使用 D:\\... 这样的完整路径');
        let s = path.resolve(rawRoot);
        const volRoot = path.parse(s).root;
        if (s.length > volRoot.length && /[\\/]$/.test(s))
            s = s.slice(0, -1);
        return s;
    }
    /* empty dirs */
    handle(CH.FS.SCAN_EMPTY_DIRS, async (e, root) => {
        const scanRoot = normalizeRootForScan(root);
        const id = 'empty' + ctx.nextJobSeq();
        const cancelRef = { canceled: false };
        jobs.set(id, { cancel: () => { cancelRef.canceled = true; } });
        setLatestCancelable(() => { cancelRef.canceled = true; });
        const empty = [];
        const isScanRoot = (p) => path.resolve(p) === scanRoot;
        async function rec(dir, depth) {
            if (cancelRef.canceled)
                return false;
            let entries;
            try {
                entries = await fsp.readdir(dir, { withFileTypes: true });
            }
            catch (err) {
                return false;
            }
            if (entries.length === 0) {
                if (!isScanRoot(dir))
                    empty.push({ path: dir, depth });
                return true;
            }
            let hasFile = false;
            for (const d of entries) {
                const full = path.join(dir, d.name);
                if (d.isSymbolicLink()) {
                    hasFile = true;
                    continue;
                }
                if (d.isDirectory()) {
                    const childEmpty = await rec(full, depth + 1);
                    if (!childEmpty)
                        hasFile = true;
                }
                else
                    hasFile = true;
            }
            if (!hasFile && !cancelRef.canceled && !isScanRoot(dir)) {
                empty.push({ path: dir, depth });
                return true;
            }
            return false;
        }
        try {
            await rec(scanRoot, 0);
        }
        finally {
            jobs.delete(id);
        }
        if (cancelRef.canceled)
            throw new Error('已取消');
        empty.sort((a, b) => b.depth - a.depth);
        return { dirs: empty };
    });
    handle(CH.FS.DELETE_EMPTY, async (e, dirs) => {
        let deleted = 0;
        const errors = [];
        if (!Array.isArray(dirs))
            return { deleted: 0, errors: ['参数必须是路径数组'] };
        for (const p of dirs) { // deepest first (caller sorts)
            if (typeof p !== 'string' || !p.trim()) {
                errors.push(`非法参数：${typeof p === 'object' ? JSON.stringify(p) : String(p)}（路径必须是字符串）`);
                continue;
            }
            // 闸门：不允许删系统关键目录 / 盘符根 / 用户主目录本身
            const bad = pathGuard.checkDeletable(p, false);
            if (bad) {
                errors.push(`${p}: ${bad.reason}`);
                continue;
            }
            try {
                if (typeof fsp.rmdir === 'function') {
                    await fsp.rmdir(p);
                }
                else {
                    // 降级：先读目录，确认确实是空的再删（绝不用 recursive:true）
                    const ents = await fsp.readdir(p);
                    if (ents.length !== 0)
                        throw new Error('目录非空，跳过');
                    await fsp.rm(p); // recursive 默认为 false，只删这个空目录
                }
                deleted++;
            }
            catch (err) {
                if (err.code !== 'ENOENT')
                    errors.push(`${p}: ${fmtErr(err)}`);
            }
        }
        return { deleted, errors };
    });
    /* junk scan：目录体积统计已抽到 lib/dir-size.js（同一套口径 + 同层并发 stat）。 */
    const dirSizeFast = require('../lib/dir-size').makeDirSize({ fsp, path });
    let junkScanCache = { at: 0, paths: new Set() };
    function normForJunk(p) {
        try {
            return path.resolve(p).replace(/\//g, '\\').toLowerCase();
        }
        catch (e) {
            return String(p == null ? '' : p).toLowerCase();
        }
    }
    handle(CH.FS.SCAN_JUNK, async () => {
        async function scanOwnTemp(c) {
            let size = 0, files = 0, truncated = false;
            const targets = [];
            const entries = await fsp.readdir(c.path).catch(() => []);
            for (const n of entries) {
                if (!isOwnTempName(n))
                    continue; // 白名单：绝不动别人的东西
                const full = path.join(c.path, n);
                const lst = await fsp.lstat(full).catch(() => null);
                const r = !lst ? { size: 0, files: 0, truncated: false } : lst.isSymbolicLink() ? { size: 0, files: 1, truncated: false } : await dirSizeFast(full);
                size += r.size;
                files += r.files;
                truncated = !!r.truncated || truncated;
                targets.push(full);
            }
            return files > 0 ? { id: c.id, label: c.label, path: c.path, size, files, targets, sizeTruncated: truncated } : null;
        }
        async function scanDeepTargets(c, filePattern) {
            let size = 0, files = 0;
            const targets = [];
            const maxDepth = Math.min(3, Math.max(1, Number(c.depth) || 2));
            const stack = [{ p: c.path, d: 0 }];
            while (stack.length) {
                const { p, d } = stack.pop();
                const entries = await fsp.readdir(p, { withFileTypes: true }).catch(() => []);
                for (const ent of entries) {
                    const full = path.join(p, ent.name);
                    if (ent.isSymbolicLink())
                        continue;
                    if (ent.isDirectory()) {
                        if (d + 1 <= maxDepth)
                            stack.push({ p: full, d: d + 1 });
                    }
                    else if (ent.isFile() && filePattern.test(ent.name))
                        targets.push(full);
                }
            }
            for (const t of targets) {
                const st = await fsp.stat(t).catch(() => null);
                if (st) {
                    size += st.size;
                    files++;
                }
            }
            return files > 0 ? { id: c.id, label: c.label, path: c.path, size, files, targets, sizeTruncated: false } : null;
        }
        async function scanPatternJunk(c, pattern) {
            // aggregate matching subdirs
            let size = 0, files = 0, truncated = false;
            const stack = [c.path];
            const targets = [];
            while (stack.length) {
                const cur = stack.pop();
                const entries = await fsp.readdir(cur, { withFileTypes: true }).catch(() => []);
                for (const d of entries) {
                    const full = path.join(cur, d.name);
                    if (d.isSymbolicLink())
                        continue;
                    if (d.isDirectory()) {
                        if (pattern.test(d.name))
                            targets.push(full);
                        else
                            stack.push(full);
                    }
                    else if (pattern.test(d.name))
                        targets.push(full);
                }
            }
            for (const t of targets) {
                const r = await dirSizeFast(t);
                size += r.size;
                files += r.files;
                truncated = !!r.truncated || truncated;
            }
            return files > 0 ? { id: c.id, label: c.label, path: c.path, size, files, targets, sizeTruncated: truncated } : null;
        }
        async function scanWholeDir(c) {
            const r = await dirSizeFast(c.path);
            return r.files > 0 ? { id: c.id, label: c.label, path: c.path, size: r.size, files: r.files, targets: [c.path], sizeTruncated: !!r.truncated } : null;
        }
        const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
        const sysRoot = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
        const cands = [
            // 临时文件：**只扫本应用自己的产物**（hehe- 前缀白名单）。
            // 原实现把整个 os.tmpdir() 当成一个清理目标，keepRoot 模式下会把 %TEMP%
            // 下所有条目删光——实测本机 984 个条目里 908 个属于别的程序
            // （浏览器、Office、安装程序正在用的临时文件），全被误删。
            // v0.0.10 修过"清空整个 %TEMP%"，但这条路径绕过了那个白名单。
            { id: 'temp', label: '本应用临时文件', path: os.tmpdir(), ownOnly: true },
            { id: 'chrome', label: 'Chrome 浏览器缓存', path: path.join(local, 'Google', 'Chrome', 'User Data'), pattern: /Cache|Code Cache|GPUCache/ },
            { id: 'edge', label: 'Edge 浏览器缓存', path: path.join(local, 'Microsoft', 'Edge', 'User Data'), pattern: /Cache|Code Cache|GPUCache/ },
            { id: 'thumb', label: '缩略图缓存', path: path.join(local, 'Microsoft', 'Windows', 'Explorer'), pattern: /thumbcache|thumbcache_.*\.db/i },
            { id: 'installers', label: '下载目录里的安装包', path: path.join(os.homedir(), 'Downloads'),
                filePattern: /\.(exe|msi|msix|appx|iso|zip|7z|rar)$/i, depth: 2, defaultOff: true,
                hint: '可能是你还要用的安装包，默认不勾选' },
            { id: 'wupdate', label: 'Windows 更新缓存', path: path.join(sysRoot, 'SoftwareDistribution', 'Download'),
                needsAdmin: true, hint: 'Windows 会在需要时重新下载' },
            { id: 'wintemp', label: '系统临时目录（Windows\\Temp）', path: path.join(sysRoot, 'Temp'), needsAdmin: true },
            { id: 'winlogs', label: '系统日志目录（Windows\\Logs）', path: path.join(sysRoot, 'Logs'),
                needsAdmin: true, hint: 'CBS 等日志，通常只在排障时才需要' },
            { id: 'wer', label: 'Windows 错误报告（WER）', path: path.join(local, 'Microsoft', 'Windows', 'WER') },
        ];
        const out = [];
        for (const c of cands) {
            const extra = { defaultOff: !!c.defaultOff, needsAdmin: !!c.needsAdmin, hint: c.hint || '' };
            if (c.ownOnly) {
                const found = await scanOwnTemp(c);
                if (found)
                    out.push(Object.assign(found, extra));
                continue;
            }
            let found = null;
            if (c.filePattern)
                found = await scanDeepTargets(c, c.filePattern);
            else if (c.pattern)
                found = await scanPatternJunk(c, c.pattern);
            else
                found = await scanWholeDir(c);
            if (found)
                out.push(Object.assign(found, extra));
        }
        const cachePaths = new Set();
        for (const g of out)
            for (const t of (g.targets || []))
                cachePaths.add(normForJunk(t));
        junkScanCache = { at: Date.now(), paths: cachePaths };
        return out;
    });
    handle(CH.FS.CLEAN_JUNK, async (e, targets, keepRoot) => {
        const errors = [];
        const tmpRoot = path.resolve(os.tmpdir());
        if (!Array.isArray(targets))
            return { cleaned: 0, bytes: 0, errors: ['参数必须是路径数组'], sizeTruncated: false };
        const stats = { cleaned: 0, bytes: 0, sizeTruncated: false };
        async function validateJunkTarget(t) {
            if (typeof t !== 'string' || !t.trim())
                return { error: `非法参数：${String(t)}（路径必须是字符串）` };
            const abs = path.resolve(t);
            if (!junkScanCache.paths.size)
                return { error: `${t}: 没有扫描结果作为依据，请先执行扫描` };
            if (!junkScanCache.at || Date.now() - junkScanCache.at > 30 * 60 * 1000)
                return { error: `${t}: 扫描结果已过期，请重新扫描` };
            if (!junkScanCache.paths.has(normForJunk(abs)))
                return { error: `${t}: 不在本次扫描结果内，拒绝清理（该功能只能清扫描出来的垃圾）` };
            /* %TEMP% 是全机器共享的：只允许清本应用自己的产物，否则拒绝。 */
            const absKey = normForJunk(abs), tmpKey = normForJunk(tmpRoot);
            const inTmp = absKey === tmpKey || absKey.startsWith(tmpKey + path.sep.toLowerCase());
            if (inTmp && !isOwnTempName(path.basename(abs)))
                return { error: `${t}: 拒绝清理非本应用产物（%TEMP% 是全机器共享的）` };
            const crit = pathGuard.checkDeletable(abs, true);
            if (crit)
                return { error: `${t}: ${crit.reason}` };
            /* 链接必须先 lstat 看穿；24 小时内使用过的本应用临时文件可能正在写入，不能清理。 */
            const lst = await fsp.lstat(abs).catch(() => null);
            if (!lst)
                return { error: `${t}: 路径不存在` };
            if (inTmp && isOwnTempName(path.basename(abs)) && Date.now() - lst.mtimeMs <= 86400000)
                return { error: `${t}: 24 小时内使用过，暂不清理` };
            return { abs, absKey, tmpKey, lst };
        }
        async function cleanOneJunk(t) {
            try {
                const v = await validateJunkTarget(t);
                if ('error' in v) {
                    errors.push(v.error);
                    return;
                }
                const { abs, lst } = v;
                if (lst.isSymbolicLink()) {
                    await fsp.unlink(abs);
                    stats.cleaned++;
                    return;
                }
                const beforeR = await dirSizeFast(abs);
                const before = beforeR.size;
                stats.sizeTruncated = !!beforeR.truncated || stats.sizeTruncated;
                if (lst.isFile()) {
                    await fsp.rm(abs, { force: true });
                }
                else if (!keepRoot) {
                    errors.push(`${t}: 不支持删除根目录本身（只清理其中的内容）`);
                    return;
                }
                else {
                    const entries = await fsp.readdir(abs);
                    for (const n of entries) {
                        const child = path.join(abs, n);
                        await fsp.rm(child, { recursive: true, force: true }).catch((e2) => errors.push(`${child}: ${fmtErr(e2)}`));
                    }
                }
                stats.cleaned++;
                stats.bytes += before;
            }
            catch (err) {
                errors.push(`${t}: ${fmtErr(err)}`);
            }
        }
        for (const t of targets)
            await cleanOneJunk(t);
        /* sizeTruncated：清前的体积统计撞到 dirSizeFast 的 5 万文件上限，bytes 是下限值 */
        return { cleaned: stats.cleaned, bytes: stats.bytes, errors, sizeTruncated: stats.sizeTruncated };
    });
    /* hash / encrypt / split / dedupe */
    const HASH_ALGOS = ['md5', 'sha1', 'sha256', 'sha512'];
    const hashFileMulti = require('../lib/hash-file').createHashFileMulti({
        fs, fsp, path, crypto, jobs, setLatestCancelable, send,
        nextJobSeq: () => ctx.nextJobSeq(), HASH_ALGOS,
    });
    handle(CH.FS.HASH_FILE_MULTI, async (e, p, algos) => hashFileMulti(p, algos));
    /* 单算法通道 fs:hash-text 已移除，理由同上：文本页走 -multi 版本。 */
    // 一次算多个算法：文本页每次输入都要出 3 个摘要；大文本分片计算并让出事件循环（lib/hash-text.js）
    handle(CH.FS.HASH_TEXT_MULTI, (e, text, algos = ['md5', 'sha1', 'sha256']) => require('../lib/hash-text').hashTextMulti(text, algos, HASH_ALGOS));
    const ENC_MAGIC = Buffer.from('HEHEENC1');
    const ENC_MAGIC_V2 = Buffer.from('HEHEENC2');
    function deriveKey(password, salt) { return crypto.scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 }); }
    async function cryptStream(p, outPath, password, decrypt) {
        const st = await fsp.stat(p);
        const overwriteBad = pathGuard.checkOverwritable(outPath);
        if (overwriteBad)
            throw pathGuard.err(overwriteBad.code, overwriteBad.reason);
        const nameBad = pathGuard.checkFileName(path.basename(String(outPath || '')));
        if (nameBad)
            throw pathGuard.err(nameBad.code, nameBad.reason);
        if (path.resolve(p) === path.resolve(outPath))
            throw new Error('输出路径不能与源文件相同');
        // Windows 大小写不敏感 + 结尾点/空格差异：realpath 归一后按小写比较，防止同名变体绕过
        let sameFile = false;
        try {
            sameFile = pathGuard.canonical(p) === pathGuard.canonical(outPath);
        }
        catch (e) { /* 输出目录尚不存在等情况按字符串比较兜底 */ }
        if (sameFile)
            throw new Error('输出路径不能与源文件相同');
        function createEncryptState() {
            const salt = crypto.randomBytes(16), iv = crypto.randomBytes(16), header = Buffer.concat([ENC_MAGIC_V2, salt, iv]);
            const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(password, salt), iv);
            cipher.setAAD(header);
            return { cipher, header };
        }
        async function readDecryptState() {
            // 先读取 40 字节文件头，再从第 40 字节起进入解密管道
            const MIN_ENC_SIZE = 40 + 16;
            if (st.size < MIN_ENC_SIZE)
                throw new Error('文件不完整：加密文件至少应有 ' + MIN_ENC_SIZE + ' 字节（当前 ' + st.size + ' 字节），可能下载或复制时被截断');
            const fh = await fsp.open(p, 'r');
            const head = Buffer.alloc(40);
            let authenticated = false, cipher, srcEnd = st.size - 1;
            try {
                const { bytesRead } = await fh.read(head, 0, 40, 0);
                if (bytesRead < 40)
                    throw new Error('文件不完整：无法读取完整的加密文件头（只读到 ' + bytesRead + ' 字节）');
                authenticated = head.subarray(0, 8).equals(ENC_MAGIC_V2);
                if (authenticated) {
                    const tag = Buffer.alloc(16);
                    const tail = await fh.read(tag, 0, 16, st.size - 16);
                    if (tail.bytesRead !== 16)
                        throw new Error('文件不完整：缺少认证标签');
                    cipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(password, head.subarray(8, 24)), head.subarray(24, 40));
                    cipher.setAAD(head);
                    cipher.setAuthTag(tag);
                    srcEnd = st.size - 17;
                }
                else {
                    if (!head.subarray(0, 8).equals(ENC_MAGIC))
                        throw new Error('不是有效的核核加密文件（缺少文件头）');
                    if (typeof console !== 'undefined' && console.warn)
                        console.warn('[security] 正在解密已弃用的旧版 AES-CBC 文件（无完整性认证），请重新加密升级');
                    cipher = crypto.createDecipheriv('aes-256-cbc', deriveKey(password, head.subarray(8, 24)), head.subarray(24, 40));
                }
            }
            finally {
                await fh.close().catch(() => { });
            }
            return { cipher, srcStart: 40, srcEnd, authenticated };
        }
        let srcStart = 0, srcEnd = st.size - 1;
        let cipher, header = null, authenticated = true;
        if (!decrypt) {
            const s = createEncryptState();
            cipher = s.cipher;
            header = s.header;
        }
        else {
            const s = await readDecryptState();
            cipher = s.cipher;
            srcStart = s.srcStart;
            srcEnd = s.srcEnd;
            authenticated = s.authenticated;
        }
        const id = 'crypt' + ctx.nextJobSeq();
        const cancelRef = { canceled: false };
        jobs.set(id, { cancel: () => { cancelRef.canceled = true; }, label: (decrypt ? '解密文件：' : '加密文件：') + path.basename(p) });
        setLatestCancelable(() => { cancelRef.canceled = true; });
        const rs = srcEnd < srcStart ? require('stream').Readable.from([]) : fs.createReadStream(p, { highWaterMark: 1 << 20, start: srcStart, end: srcEnd });
        /* 先写同目录临时文件，成功后才改名到 outPath；失败时只清自己的临时文件，不碰目标原文件。 */
        const cryptTmp = tempNames.cryptTmp(outPath);
        const ws = fs.createWriteStream(cryptTmp, { flags: 'wx' });
        let cryptOwned = false;
        ws.once('open', () => { cryptOwned = true; });
        if (header)
            ws.write(header);
        let done = 0, lastCryptEmit = 0;
        const total = Math.max(1, srcEnd - srcStart + 1);
        rs.on('data', (chunk) => {
            if (cancelRef.canceled) {
                try {
                    rs.destroy(new Error('已取消'));
                }
                catch (e) { }
                return;
            }
            done += chunk.length;
            const now = Date.now();
            if (now - lastCryptEmit > 200) {
                lastCryptEmit = now;
                /* id 是任务 id（指示器/取消用），file 是源路径（渲染层按它认自己的进度） */
                send('job:progress', { id, kind: 'crypt', file: p, done, total });
            }
        });
        async function executeCrypt() {
            try {
                await new Promise((resolve, reject) => {
                    require('stream').pipeline(rs, cipher, ws, (err) => (err ? reject(err) : resolve()));
                });
                if (!decrypt)
                    await fsp.appendFile(cryptTmp, cipher.getAuthTag());
                await fsp.rename(cryptTmp, outPath);
            }
            catch (err) {
                // 只清理我们自己的临时文件；目标位置的原有文件保持不动
                try {
                    if (cryptOwned)
                        fs.rmSync(cryptTmp, { force: true });
                }
                catch (e) { }
                if (cancelRef.canceled)
                    throw new Error('已取消');
                if (decrypt && /bad decrypt|BAD_DECRYPT|wrong final block|authenticate/i.test(String(err.message)))
                    throw new Error('解密失败：密码错误或文件已损坏');
                throw err;
            }
            finally {
                jobs.delete(id);
            }
        }
        await executeCrypt();
        return { outPath, size: (await fsp.stat(outPath)).size, authenticated, legacy: decrypt && !authenticated };
    }
    handle(CH.FS.ENCRYPT_FILE, async (e, p, outPath, password) => {
        if (typeof password !== 'string' || !password)
            throw new Error('请输入密码');
        return await cryptStream(p, outPath, password, false);
    });
    handle(CH.FS.DECRYPT_FILE, async (e, p, outPath, password) => {
        if (typeof password !== 'string' || !password)
            throw new Error('请输入密码');
        return await cryptStream(p, outPath, password, true);
    });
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
                ws = fs.createWriteStream(partPath, { flags: 'wx' });
                partBytes = 0;
                ws.on('open', () => { if (!settled)
                    madePaths.push(partPath); });
                ws.on('error', (e) => {
                    if (e && e.code === 'EEXIST') {
                        fail(new Error('目标目录已存在同名分片：' + path.basename(partPath) + '（为避免覆盖已中止，请换个输出目录或先清理旧分片）'));
                        return;
                    }
                    fail(e); // 磁盘满/权限错误也让 Promise 落定，并清掉半截分片
                });
                realParts = idx;
            };
            openPart();
            rs.on('data', (chunk) => {
                if (settled)
                    return;
                let off = 0;
                while (off < chunk.length) {
                    if (partBytes >= chunkSize) {
                        ws.end();
                        idx++;
                        openPart();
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
            rs.on('end', () => { ws.end(); ws.on('finish', () => { if (!settled) {
                settled = true;
                resolve();
            } }); });
            rs.on('error', (e) => fail(e));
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
    /* zip */
    handle(CH.ZIP.COMPRESS, async (e, paths, outZip) => {
        function makeUniqueZipEntryName() {
            const used = new Set();
            const uniqEntryDir = (base) => {
                if (!used.has(base.toLowerCase())) {
                    used.add(base.toLowerCase());
                    return base;
                }
                for (let i = 1; i < 10000; i++) {
                    const cand = `${base}(${i})`;
                    if (!used.has(cand.toLowerCase())) {
                        used.add(cand.toLowerCase());
                        return cand;
                    }
                }
                return base + '(' + Date.now() + ')';
            };
            const uniqueFileName = (base) => {
                let entryName = base;
                const stem = path.basename(base, path.extname(base));
                const ext = path.extname(base);
                for (let i = 1; used.has(entryName.toLowerCase()); i++)
                    entryName = `${stem}(${i})${ext}`;
                used.add(entryName.toLowerCase());
                return entryName;
            };
            return { uniqEntryDir, uniqueFileName };
        }
        async function addZipSource(zip, p, names) {
            if (typeof p !== 'string' || !p.trim())
                throw new Error('压缩源路径必须是非空字符串');
            const st = await fsp.stat(p);
            if (st.isDirectory()) {
                await zip.addLocalFolderPromise(p, { zipPath: names.uniqEntryDir(path.basename(p)) });
                return;
            }
            const entryName = names.uniqueFileName(path.basename(p));
            await new Promise((resolve, reject) => {
                zip.addLocalFileAsync({ localPath: p, zipPath: '', zipName: entryName }, (err, done) => {
                    if (err)
                        return reject(err);
                    if (done === false)
                        return reject(new Error('无法读取要压缩的文件：' + p));
                    resolve();
                });
            });
        }
        if (!Array.isArray(paths) || !paths.length)
            throw new Error('请选择要压缩的文件或文件夹');
        if (typeof outZip !== 'string' || !outZip.trim())
            throw new Error('压缩输出路径不能为空');
        const bad = pathGuard.checkOverwritable(outZip);
        if (bad)
            throw pathGuard.err(bad.code, bad.reason);
        const outNameBad = pathGuard.checkFileName(path.basename(outZip));
        if (outNameBad)
            throw pathGuard.err(outNameBad.code, outNameBad.reason);
        if (fs.existsSync(outZip))
            throw new Error('输出文件已存在，为避免覆盖已拒绝：' + outZip);
        const largeZip = await zipLarge.compressIfLarge({ paths: paths, outZip, fsp, path, tempNames });
        if (largeZip)
            return largeZip;
        const zip = new (AdmZip || lazyRequire('adm-zip'))();
        const names = makeUniqueZipEntryName();
        for (const p of paths)
            await addZipSource(zip, p, names);
        if (!zip.getEntries().length)
            throw new Error('没有可压缩的文件');
        const zipTmp = tempNames.tempPathFor(outZip, 'ziptmp');
        try {
            await zip.writeZipPromise(zipTmp).catch((err) => {
                throw err instanceof Error ? err : new Error(typeof err === 'string' ? err : '压缩失败');
            });
            if (fs.existsSync(outZip))
                throw new Error('输出文件已存在，为避免覆盖已拒绝：' + outZip);
            await fsp.rename(zipTmp, outZip);
        }
        catch (err) {
            await fsp.rm(zipTmp, { force: true }).catch(() => { });
            throw err;
        }
        return { outZip, size: (await fsp.stat(outZip)).size };
    });
    async function openExclusiveExtractFile(parentAbs, name) {
        let target;
        let file = null;
        let attempts = 0, candidateName = path.basename(name);
        while (!file && attempts < 10000) {
            target = await uniqueTarget(parentAbs, candidateName);
            try {
                file = await fsp.open(target, 'wx');
            }
            catch (e) {
                if (e.code !== 'EEXIST')
                    throw e;
                const ext = path.extname(name), stem = path.basename(name, ext);
                candidateName = `${stem}(${++attempts})${ext}`;
            }
        }
        if (!file)
            throw new Error('无法创建不重名的解压文件：' + name);
        return { file, target };
    }
    async function extractZipEntry(en, env) {
        const name = env.archiveGuard.normalizeName(en.entryName);
        if (!name || name === '.' || name === './')
            return 0;
        if (en.isDirectory) {
            await env.dirFor(name);
            return 0;
        }
        const parentAbs = await env.dirFor(path.dirname(name) || '.');
        const data = en.getData();
        if (data.length !== en.header.size)
            throw new Error('解压数据大小与条目声明不一致：' + name);
        const opened = await openExclusiveExtractFile(parentAbs, name);
        env.writtenPaths.push(opened.target);
        try {
            await opened.file.writeFile(data);
        }
        finally {
            await opened.file.close();
        }
        return 1;
    }
    handle(CH.ZIP.EXTRACT, async (e, zipPath, outDir) => {
        if (typeof outDir !== 'string' || !outDir.trim())
            throw new Error('解压目标目录不能为空');
        const outProtected = pathGuard.isProtectedForModify(outDir);
        if (outProtected.protected) {
            throw pathGuard.err('PROTECTED_TARGET', '拒绝解压到受保护位置：' + outProtected.reason);
        }
        const zip = new (AdmZip || require('adm-zip'))(zipPath);
        const raw = zip.getEntries().map((en) => ({
            name: en.entryName,
            isDir: en.isDirectory,
            size: en.header && typeof en.header.size === 'number' ? en.header.size : undefined,
            compressedSize: en.header && typeof en.header.compressedSize === 'number' ? en.header.compressedSize : 0,
            isSymlink: false,
            isHardLink: false
        }));
        const verdict = archiveGuard.inspectEntries(raw);
        if (!verdict.ok)
            throw new Error('压缩包预检未通过');
        const outDirExisted = fs.existsSync(outDir);
        await fsp.mkdir(outDir, { recursive: true });
        const createdDirs = [];
        if (!outDirExisted)
            createdDirs.push(path.resolve(outDir));
        const dirFor = (rel) => pathGuard.ensureDirectoryInsideTracked(outDir, rel, createdDirs);
        const writtenPaths = [];
        try {
            let written = 0;
            for (const en of zip.getEntries()) {
                written += await extractZipEntry(en, { archiveGuard, dirFor, writtenPaths, uniqueTarget, fsp });
            }
            return { outDir, entries: written };
        }
        catch (err) {
            for (const p of writtenPaths) {
                try {
                    await fsp.rm(p, { force: true });
                }
                catch (e) { }
            }
            for (let i = createdDirs.length - 1; i >= 0; i--) {
                try {
                    await fsp.rmdir(createdDirs[i]);
                }
                catch (e) { }
            }
            throw err;
        }
    });
    /* ======================= 定时备份（已搬到 ipc/fs-backup.js） ======================= */
    return {
        writeFileAtomic, dirSizeFast, walkDir, uniqueTarget, isOwnTempName,
        copyTree,
    };
};
