"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerFsJunk = registerFsJunk;
function registerFsJunk(api) {
    const { handle, CH, fsp, path, os, pathGuard, dirSizeFast, isOwnTempName, fmtErr } = api;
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
}
