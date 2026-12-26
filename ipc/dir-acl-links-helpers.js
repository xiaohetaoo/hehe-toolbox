"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createDirAclHelpers = createDirAclHelpers;
/* 目录搬家与链接/ACL 的底层文件助手（R414 从 src-node/ipc/dir-acl-links.ts 拆出）。
 * 这里只依赖 fs/path/crypto、纯规则库与注入的 ps/runCmd/pathExists/shortErr，不依赖 Electron 或窗口状态；
 * 注册、事务编排与 IPC 入口仍留在 ipc/dir-acl-links.ts。 */
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const fsp = fs.promises;
const aclRepair = require('../lib/acl-repair');
const rmLockers = require('../lib/rm-lockers');
function createDirAclHelpers(deps) {
    const { ps, runCmd, pathExists, shortErr, PS_PATH_BATCH } = deps;
    function lockerQ(s) { return "'" + String(s).replace(/'/g, "''") + "'"; }
    function parseLockerOut(out) {
        if (/^ERR\t/m.test(out)) {
            const parts = out.trim().split('\t');
            return { rows: [], err: '错误码 ' + parts[2] };
        }
        const rows = [];
        for (const line of out.split(/\r?\n/)) {
            if (!line.trim())
                continue;
            const p = line.split('\t');
            const pid = parseInt(p[0], 10);
            if (!Number.isFinite(pid) || pid <= 0)
                continue;
            rows.push({ pid, name: p[1] || '', type: p[2] || 'app' });
        }
        return { rows, err: null };
    }
    async function queryLockerRows(list, addType) {
        const rows = [];
        const blockErrors = [];
        for (let i = 0; i < list.length; i += PS_PATH_BATCH) {
            const chunk = list.slice(i, i + PS_PATH_BATCH);
            const arr = chunk.map(lockerQ).join(',');
            let r;
            try {
                r = await ps(`${addType}[HeheFiles.Util]::Lockers(@(${arr}))`, 45000);
            }
            catch (err) {
                blockErrors.push(shortErr(err));
                continue;
            }
            const parsed = parseLockerOut(String(r.stdout || ''));
            if (parsed.err) {
                blockErrors.push(parsed.err);
                continue;
            }
            for (const row of parsed.rows)
                rows.push(row);
        }
        return { rows, errors: blockErrors };
    }
    function applyLockerProcessInfo(stdout, rows) {
        for (const line of stdout.split(/\r?\n/)) {
            if (!line.trim())
                continue;
            const seg = line.split('\t');
            const pid = parseInt(seg[0], 10);
            if (!Number.isFinite(pid))
                continue;
            const row = rows.find((r) => r.pid === pid);
            if (!row)
                continue;
            if (seg[1])
                row.procName = seg[1];
            if (seg[2])
                row.path = seg[2];
            if (seg[3])
                row.mem = parseInt(seg[3], 10) || 0;
        }
    }
    async function rmQueryLockers(paths) {
        const list = (Array.isArray(paths) ? paths : [paths]).filter((p) => typeof p === 'string' && p.trim());
        if (!list.length)
            throw new Error('没有要查询的路径');
        const missing = [];
        for (const p of list) {
            if (!(await pathExists(p)))
                missing.push(p);
        }
        if (missing.length === list.length)
            throw new Error('路径不存在：' + missing.join('、'));
        const addType = `Add-Type -TypeDefinition @'\n${rmLockers.FILES_CS}\n'@\n`;
        const queried = await queryLockerRows(list, addType);
        const rows = queried.rows;
        const blockErrors = queried.errors;
        if (blockErrors.length && blockErrors.length === Math.ceil(list.length / PS_PATH_BATCH) && !rows.length) {
            throw new Error('Restart Manager 查询失败（' + blockErrors.slice(0, 2).join('；') + '）');
        }
        const needPath = rows.filter((r) => r.type !== 'service');
        if (needPath.length) {
            const ids = needPath.map((r) => r.pid).join(',');
            try {
                const r2 = await ps(`foreach($id in @(${ids})){` + `$p=Get-Process -Id $id -ErrorAction SilentlyContinue;` +
                    `if($p){ $path=''; try{$path=$p.Path}catch{}; ` + `@($p.Id, $p.ProcessName, $path, [int]$p.WorkingSet64) -join "\`t" } }`, Math.max(8000, needPath.length * 400));
                applyLockerProcessInfo(String(r2.stdout || ''), rows);
            }
            catch (err) { /* 整批取不到不影响主结果：pid 与名字已经有 */ }
        }
        const seen = new Set();
        const uniq = [];
        for (const item of rows) {
            const k = item.pid + '|' + item.type;
            if (seen.has(k))
                continue;
            seen.add(k);
            uniq.push(item);
        }
        return { paths: list, missing, lockers: uniq };
    }
    function relKey(root, full) {
        const r = path.resolve(root);
        const f = path.resolve(full);
        return path.relative(r, f).split(path.sep).join('/');
    }
    function buildLinkKeySet(root, linkList) {
        const set = new Set();
        for (const l of linkList)
            set.add(relKey(root, l).toLowerCase());
        return set;
    }
    async function copyTreeExcludingLinks(srcAbs, dstAbs, linkList) {
        const skip = buildLinkKeySet(srcAbs, linkList);
        const stats = { files: 0, dirs: 0, skippedFiles: 0, skippedDirs: 0, disappeared: [], links: [] };
        const noteGone = (rel, kind) => {
            if (kind === 'dir')
                stats.skippedDirs++;
            else
                stats.skippedFiles++;
            if (stats.disappeared.length < 20)
                stats.disappeared.push(rel);
        };
        /** 兼容汇总：两个计数之和（调用方与界面按这个判断「要不要提示」）。 */
        const totalGone = () => stats.skippedFiles + stats.skippedDirs;
        async function cleanGoneDir(dstDir, entName) {
            const dstDirGone = path.join(dstDir, entName);
            try {
                const left = await fsp.readdir(dstDirGone);
                if (left.length === 0)
                    await fsp.rm(dstDirGone, { recursive: true, force: true });
            }
            catch (e2) { /* 已经不在/没权限：不影响搬运，忽略即可 */ }
        }
        async function copyOneFile(srcChild, dstChild, childRel) {
            try {
                await fsp.copyFile(srcChild, dstChild);
                stats.files++;
            }
            catch (err) {
                const code = err?.code;
                if (err && code === 'ENOENT') {
                    noteGone(childRel, 'file');
                    /* 目标侧可能有这次 copy 留下的半成品，清掉以免校验阶段对不上 */
                    try {
                        await fsp.unlink(dstChild);
                    }
                    catch (e) { }
                }
                else if (err && (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES')) {
                    const why = code === 'EBUSY' ? '文件正被其它程序占用' : (code === 'EACCES' ? '没有读取权限' : '没有权限或被安全软件拦截');
                    const e2 = new Error('复制失败（' + childRel + '）：' + why + '。请关闭占用它的程序（或检查权限）后重试；本次搬家已回滚，源目录未受影响。');
                    e2.cause = err;
                    throw e2;
                }
                else
                    throw err;
            }
        }
        async function copyOneDir(dstDir, ent, childRel) {
            try {
                await walk(childRel);
                stats.dirs++;
            }
            catch (err) {
                const msg = String((err && err.message) || '');
                if (err && (err.code === 'ENOENT' || /ENOENT/.test(msg))) {
                    noteGone(childRel, 'dir');
                    await cleanGoneDir(dstDir, ent.name);
                }
                else
                    throw err;
            }
        }
        async function walk(relPosix) {
            const srcDir = relPosix ? path.join(srcAbs, ...relPosix.split('/')) : srcAbs;
            const dstDir = relPosix ? path.join(dstAbs, ...relPosix.split('/')) : dstAbs;
            await fsp.mkdir(dstDir, { recursive: true });
            let ents;
            try {
                ents = await fsp.readdir(srcDir, { withFileTypes: true });
            }
            catch (err) {
                throw new Error('读取目录失败（' + srcDir + '）：' + err.message);
            }
            for (const ent of ents) {
                const childRel = relPosix ? relPosix + '/' + ent.name : ent.name;
                const srcChild = path.join(srcDir, ent.name);
                const dstChild = path.join(dstDir, ent.name);
                if (skip.has(childRel.toLowerCase()))
                    continue; // 链接：跳过，稍后重建
                if (ent.isSymbolicLink()) {
                    stats.links.push(srcChild);
                    continue;
                } // 兜底：任何漏网的链接
                if (ent.isDirectory())
                    await copyOneDir(dstDir, ent, childRel);
                else if (ent.isFile())
                    await copyOneFile(srcChild, dstChild, childRel);
                /* 其它类型（设备/管道等）在普通目录里不常见，跳过即可 */
            }
        }
        await walk('');
        return Object.assign({}, stats, { skippedDisappeared: totalGone() });
    }
    async function restoreLinksIntoTarget(srcAbs, dstAbs, linkList, natures) {
        function clearExistingLinkChild(dstChild) {
            try {
                const st = fs.lstatSync(dstChild);
                if (st.isDirectory() && !st.isSymbolicLink())
                    fs.rmSync(dstChild, { recursive: true, force: true });
                else
                    fs.unlinkSync(dstChild);
            }
            catch (e) {
                throw new Error('目标侧已有同名项且无法清除（' + dstChild + '）：' + ((e && e.message) || e));
            }
        }
        async function rebuildOneLink(l, rel, srcRoot, dstRoot, nat, created) {
            let absTarget = linkTargetAbs(l);
            if (isInsideTree(absTarget, srcRoot)) {
                const srcNorm = normalizeForComparePath(srcRoot);
                const tgtNorm = normalizeForComparePath(absTarget);
                absTarget = path.join(dstRoot, path.relative(srcNorm, tgtNorm));
                created.innerRewritten++;
            }
            const dstChild = path.join(dstRoot, ...rel.split('/'));
            await fsp.mkdir(path.dirname(dstChild), { recursive: true });
            if (await pathExists(dstChild))
                clearExistingLinkChild(dstChild);
            const isLive = (p) => { try {
                fs.statSync(p);
                return true;
            }
            catch (e) {
                return false;
            } };
            const srcReadable = isLive(l);
            if (srcReadable)
                created.srcReadableLinks.push(l);
            const kind = nat.get(l.toLowerCase()) || linkNature(l);
            if (kind === 'dir')
                await fsp.symlink(absTarget, dstChild, 'junction');
            else if (kind === 'file') {
                await fsp.symlink(absTarget, dstChild);
                created.fileLinks++;
            }
            else
                throw new Error('无法判断这个链接指向目录还是文件，拒绝重建（避免造出打不开的链接）');
            if (srcReadable && !isLive(dstChild)) {
                throw new Error('重建后的链接打不开（源侧是可读的）：' + dstChild);
            }
            created.count++;
        }
        const nat = natures || new Map();
        const created = { count: 0, failed: [], fileLinks: 0, innerRewritten: 0, srcReadableLinks: [] };
        for (const l of linkList) {
            const rel = relKey(srcAbs, l);
            try {
                await rebuildOneLink(l, rel, srcAbs, dstAbs, nat, created);
            }
            catch (err) {
                created.failed.push({ link: l, error: err.message });
            }
        }
        return {
            created: created.count, failed: created.failed, fileLinks: created.fileLinks,
            innerRewritten: created.innerRewritten, srcReadableLinks: created.srcReadableLinks,
        };
    }
    function linkTargetAbs(linkPath) {
        const raw = String(fs.readlinkSync(linkPath));
        return path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(path.dirname(linkPath), raw);
    }
    function normalizeForComparePath(p) {
        let abs;
        try {
            abs = path.resolve(String(p || ''));
        }
        catch (e) {
            return String(p || '');
        }
        try {
            return fs.realpathSync.native(abs);
        }
        catch (e) {
            try {
                const dir = path.dirname(abs);
                const base = path.basename(abs);
                return path.join(fs.realpathSync.native(dir), base);
            }
            catch (e2) {
                return abs;
            }
        }
    }
    function isInsideTree(absPath, rootAbs) {
        const rel = path.relative(normalizeForComparePath(rootAbs), normalizeForComparePath(absPath));
        if (!rel)
            return true; // 自身；子目录 `..backup` 也以 `..` 开头，但它仍在源目录内
        return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
    }
    async function collectLockProbe(dir) {
        let ents;
        try {
            ents = await fsp.readdir(dir, { withFileTypes: true });
        }
        catch (err) {
            return { files: [], error: '读取目录失败：' + err.message };
        }
        const files = [];
        for (const ent of ents) {
            if (files.length >= 64)
                break; // 只看前 64 个普通文件，够覆盖常见情形
            if (!ent.isFile())
                continue; // 目录/链接一律不注册（会让整批失败）
            files.push(path.join(dir, ent.name));
        }
        return { files, error: null };
    }
    function linkNature(p) {
        try {
            const st = fs.statSync(p);
            return st.isDirectory() ? 'dir' : 'file';
        }
        catch (err) {
            return 'unknown';
        }
    }
    async function linkNatures(list) {
        const out = new Map();
        const unknown = [];
        for (const l of list) {
            const n = linkNature(l);
            if (n === 'unknown')
                unknown.push(l);
            else
                out.set(l.toLowerCase(), n);
        }
        if (!unknown.length)
            return { natures: out, error: null };
        const errors = [];
        for (let i = 0; i < unknown.length; i += PS_PATH_BATCH) {
            const chunk = unknown.slice(i, i + PS_PATH_BATCH);
            try {
                const q = (x) => "'" + String(x).replace(/'/g, "''") + "'";
                const arr = chunk.map(q).join(',');
                const r = await ps(`Get-Item -LiteralPath @(${arr}) -Force -ErrorAction SilentlyContinue | ` +
                    `ForEach-Object { @($_.FullName, ('' + $_.Attributes)) -join [char]9 }; exit 0`, Math.max(15000, chunk.length * 300));
                for (const line of String(r.stdout || '').split(/\r?\n/)) {
                    if (!line.trim())
                        continue;
                    const seg = line.split('\t');
                    if (seg.length < 2)
                        continue;
                    const attrs = seg.slice(1).join('\t').trim();
                    if (!attrs)
                        continue;
                    out.set(seg[0].trim().toLowerCase(), /Directory/i.test(attrs) ? 'dir' : 'file');
                }
            }
            catch (err) {
                errors.push(shortErr(err));
            }
        }
        return {
            natures: out,
            /* 部分批次失败时也带上：调用方要能说清「这不代表没有文件链接」 */
            error: errors.length ? (errors.length + ' 批链接性质查询失败：' + errors.slice(0, 2).join('；')) : null,
        };
    }
    function getFreeBytes(dstAbs) {
        let freeBytes = null;
        try {
            if (typeof fs.statfsSync === 'function') {
                const sf = fs.statfsSync(path.parse(dstAbs).root || dstAbs);
                freeBytes = sf.bavail * sf.bsize;
            }
        }
        catch (err) { }
        return freeBytes;
    }
    async function readAclFacts(target) {
        const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
        const out = { owner: null, ownerIsMe: null, acl: null, aclRaw: null, me: null };
        try {
            const r = await ps(`[Security.Principal.WindowsIdentity]::GetCurrent().Name`, 10000);
            const me = String(r.stdout || '').trim();
            if (me)
                out.me = me;
        }
        catch (err) {
            out.me = null;
        }
        try {
            const r = await ps(`(Get-Acl -LiteralPath ${q(target)}).Owner`, 15000);
            const owner = String(r.stdout || '').trim();
            if (owner)
                out.owner = owner;
        }
        catch (err) { /* 取不到就留 null */ }
        try {
            const r = await ps(`icacls ${q(target)}`, 15000);
            out.aclRaw = String(r.stdout || '');
            out.acl = aclRepair.parseIcacls(out.aclRaw, out.me || undefined, { path: target });
        }
        catch (err) {
            out.acl = null;
        }
        if (out.me && out.owner) {
            out.ownerIsMe = aclRepair.principalEq(out.owner, out.me);
        }
        return out;
    }
    async function restoreBak(bakPath, srcPath) {
        try {
            if (!(await pathExists(bakPath)))
                return { ok: false, reason: '备份目录不存在' };
            if (await pathExists(srcPath))
                return { ok: false, reason: '原路径已被占用，无法改名回去' };
            await fsp.rename(bakPath, srcPath);
            return { ok: true };
        }
        catch (err) {
            return { ok: false, reason: err.message };
        }
    }
    async function verifyCopy(srcDir, dstDir) {
        async function inspectVerifyEntries(sp, dp, noteGone, relBase, state) {
            const sst = await fsp.stat(sp).catch(() => null);
            const stDst = await fsp.stat(dp).catch(() => null);
            if (!sst) {
                if (stDst) {
                    noteGone(path.relative(relBase, sp), 'file');
                    return;
                }
                throw new Error('读取源文件失败：' + sp);
            }
            if (!stDst)
                throw new Error('目标缺少文件：' + dp);
            if (sst.size !== stDst.size) {
                throw new Error('大小不一致：' + path.basename(sp) + '（源 ' + sst.size + ' / 目标 ' + stDst.size + '）');
            }
            state.files++;
            state.bytes += sst.size;
            state.toHash.push({ sp, dp });
        }
        async function hashVerifiedPairs(toHash, noteGone, relBase) {
            let hashed = 0;
            for (const it of toHash) {
                let a, b;
                try {
                    a = await hashFile(it.sp);
                }
                catch (e) {
                    if (e && e.code === 'ENOENT') {
                        noteGone(path.relative(relBase, it.sp), 'file');
                        continue;
                    }
                    throw e;
                }
                b = await hashFile(it.dp);
                if (a !== b)
                    throw new Error('内容校验失败（哈希不一致）：' + path.basename(it.sp));
                hashed++;
            }
            return hashed;
        }
        const relBase = path.resolve(srcDir);
        const stack = [[relBase, path.resolve(dstDir)]];
        const state = { files: 0, bytes: 0, toHash: [] };
        const skipped = { files: 0, dirs: 0, list: [] };
        const noteGone = (rel, kind) => {
            if (kind === 'dir')
                skipped.dirs++;
            else
                skipped.files++;
            if (skipped.list.length < 20)
                skipped.list.push(rel);
        };
        while (stack.length) {
            const [s, d] = stack.pop();
            let ents;
            try {
                ents = await fsp.readdir(s, { withFileTypes: true });
            }
            catch (err) {
                if (err && err.code === 'ENOENT') {
                    noteGone(path.relative(relBase, s), 'dir');
                    continue;
                }
                throw new Error('读取源目录失败：' + s + '（' + err.message + '）');
            }
            for (const ent of ents) {
                const sp = path.join(s, ent.name);
                const dp = path.join(d, ent.name);
                if (ent.isSymbolicLink())
                    continue;
                if (ent.isDirectory()) {
                    const dstStat = await fsp.stat(dp).catch(() => null);
                    if (!dstStat || !dstStat.isDirectory())
                        throw new Error('目标缺少目录：' + dp);
                    stack.push([sp, dp]);
                    continue;
                }
                if (!ent.isFile())
                    continue;
                await inspectVerifyEntries(sp, dp, noteGone, relBase, state);
            }
        }
        const hashed = await hashVerifiedPairs(state.toHash, noteGone, relBase);
        return {
            ok: true, files: state.files, hashed, bytes: state.bytes,
            skippedFiles: skipped.files, skippedDirs: skipped.dirs,
            skippedDisappeared: skipped.files + skipped.dirs, skippedList: skipped.list,
        };
    }
    function hashFile(p) {
        return new Promise((resolve, reject) => {
            const h = crypto.createHash('sha256');
            const rs = fs.createReadStream(p);
            rs.on('data', (c) => h.update(c));
            rs.on('end', () => resolve(parseInt(h.digest('hex').slice(0, 8), 16)));
            rs.on('error', reject);
        });
    }
    async function verifyInnerLinksReadable(dstRoot, srcAbs, srcReadableLinks) {
        const list = Array.isArray(srcReadableLinks) ? srcReadableLinks : [];
        if (!list.length)
            return { ok: true, reason: '', sampled: 0, checked: 0 };
        const canRead = (p) => { try {
            fs.statSync(p);
            return true;
        }
        catch (e) {
            return false;
        } };
        for (const l of list) {
            const dstChild = path.join(dstRoot, ...relKey(srcAbs, l).split('/'));
            if (!canRead(dstChild)) {
                let tgt = '未知目标';
                try {
                    tgt = fs.readlinkSync(dstChild);
                }
                catch (e) { /* 读不到就保持「未知目标」 */ }
                return {
                    ok: false,
                    reason: '目标树里的链接打不开：' + dstChild + '（它指向 ' + tgt + '）',
                    sampled: 0, checked: list.length,
                };
            }
        }
        return { ok: true, reason: '', sampled: list.length, checked: list.length };
    }
    async function verifyLinkReadable(linkPath, expectTarget) {
        const st = await fsp.lstat(linkPath).catch(() => null);
        if (!st || !st.isSymbolicLink())
            return { ok: false, reason: '原路径不是链接' };
        let real;
        try {
            real = fs.realpathSync.native(linkPath);
        }
        catch (err) {
            return { ok: false, reason: '链接无法解析：' + err.message };
        }
        const canon = (s) => {
            const abs = path.resolve(String(s || ''));
            try {
                return fs.realpathSync.native(abs).toLowerCase();
            }
            catch (e) {
                return abs.toLowerCase();
            }
        };
        if (canon(real) !== canon(expectTarget)) {
            return { ok: false, reason: '链接指向了非预期位置：' + real };
        }
        let sampled = 0;
        try {
            const ents = await fsp.readdir(linkPath, { withFileTypes: true });
            for (const ent of ents) {
                if (sampled >= 3)
                    break;
                if (!ent.isFile())
                    continue;
                const full = path.join(linkPath, ent.name);
                const got = await readHeadBytes(full, 4096).catch(() => null);
                if (got === null)
                    return { ok: false, reason: '通过链接读取文件失败：' + ent.name };
                sampled++;
            }
        }
        catch (err) {
            return { ok: false, reason: '通过链接列目录失败：' + err.message };
        }
        return { ok: true, sampled };
    }
    async function readHeadBytes(file, n) {
        const fh = await fsp.open(file, 'r');
        try {
            const buf = Buffer.allocUnsafe(n);
            const r = await fh.read(buf, 0, n, 0);
            return r.bytesRead;
        }
        finally {
            await fh.close().catch(() => { });
        }
    }
    function readLinkTargets(found) {
        const targetByName = new Map(); // 小写路径 → 目标
        for (const p of found) {
            try {
                targetByName.set(p.toLowerCase(), fs.readlinkSync(p));
            }
            catch (err) {
                targetByName.set(p.toLowerCase(), null);
            }
        }
        return targetByName;
    }
    async function queryLinkTypes(found, targetByName) {
        const typeByName = new Map();
        let typeQueryError = null;
        try {
            const q = lockerQ;
            for (let i = 0; i < found.length; i += PS_PATH_BATCH) {
                const chunk = found.slice(i, i + PS_PATH_BATCH);
                try {
                    const arr = chunk.map(q).join(',');
                    const r = await ps(`Get-Item -LiteralPath @(${arr}) -Force -ErrorAction SilentlyContinue | ` +
                        `ForEach-Object { @($_.FullName, [string]$_.LinkType, [string]$_.Target) -join [char]9 }; exit 0`, Math.max(15000, chunk.length * 300));
                    for (const line of String(r.stdout || '').split(/\r?\n/)) {
                        if (!line.trim())
                            continue;
                        const seg = line.split('\t');
                        if (seg.length < 2)
                            continue;
                        const key = seg[0].toLowerCase();
                        typeByName.set(key, seg[1] || '');
                        if (!targetByName.get(key) && seg[2])
                            targetByName.set(key, seg.slice(2).join('\t'));
                    }
                }
                catch (err) {
                    typeQueryError = (typeQueryError ? typeQueryError + '；' : '') + shortErr(err);
                }
            }
        }
        catch (err) {
            typeQueryError = err.message;
        }
        return { typeByName, typeQueryError };
    }
    function buildLinkGroups(items) {
        const groups = { ok: [], dead: [], loop: [], system: [], crossvol: [], opaque: [] };
        for (const it of items) {
            const k = groups[it.kind] ? it.kind : 'ok';
            groups[k].push(it);
        }
        return groups;
    }
    function protectedRepairMessage(mod) {
        if (!mod.protected)
            return null;
        const prefix = '拒绝：' + mod.reason + '。';
        if (mod.kind === 'SYSTEM')
            return prefix + '即便有管理员权限也不该让工具去改系统目录的 ACL —— 改错会导致系统更新失败或被安全软件拦截，而且没有恢复路径。';
        if (mod.kind === 'OWN_HOME')
            return prefix + '如果你想修某个删不掉的文件，请直接选中那个文件或它所在的子文件夹。';
        if (mod.kind === 'OTHER_HOME')
            return prefix + '需要访问别的用户的数据时，请用那个账号登录后操作。';
        return prefix;
    }
    function repairGained(after) { return !!after && !!after.ownerIsMe && !!(after.acl && after.acl.hasFull); }
    function buildRepairResult(after, me, recursive, log) {
        const gained = repairGained(after);
        return { ok: true, steps: log, user: me, recursive, gained,
            owner: after ? after.owner : null, ownerIsMe: after ? after.ownerIsMe : null,
            advice: gained ? '已取得所有权并授予完全控制。现在可以重新尝试删除或修改这个路径。' : '命令已执行完毕，但复核时没有读到完全控制权限 —— 可能被组策略或安全软件拦截了。' + '请用当前权限再试操作，或查看下方命令输出。' };
    }
    async function runRepairPlan(steps, me) {
        const log = [];
        for (const step of steps) {
            try {
                const r = await runCmd(step.tool, step.args, { timeout: 60000, allowNonZero: true });
                const text = (String(r.stdout || '') + String(r.stderr || '')).trim();
                if (r.code !== 0) {
                    log.push({ tool: step.tool, ok: false, text: text.slice(-500) });
                    throw new Error(step.tool + ' 执行失败：' + (text.split(/\r?\n/).filter(Boolean).slice(-1)[0] || ('退出码 ' + r.code)));
                }
                log.push({ tool: step.tool, ok: true, text: text.slice(-300) });
            }
            catch (err) {
                return { log, failure: { ok: false, steps: log, user: me, advice: '修复中止。' + (err.code === 'ENOENT' ? '系统里找不到 ' + step.tool + ' 命令。' : err.message) } };
            }
        }
        return { log, failure: null };
    }
    const collectLinks = require('../lib/collect-links')({ fsp, path });
    return {
        collectLinks, rmQueryLockers, relKey, buildLinkKeySet, copyTreeExcludingLinks, restoreLinksIntoTarget,
        linkTargetAbs, normalizeForComparePath, isInsideTree, collectLockProbe, linkNature, linkNatures,
        getFreeBytes, verifyCopy, hashFile, verifyInnerLinksReadable, verifyLinkReadable, readHeadBytes,
        readLinkTargets, queryLinkTypes, buildLinkGroups, readAclFacts, restoreBak, lockerQ, parseLockerOut,
        queryLockerRows, applyLockerProcessInfo, protectedRepairMessage, repairGained, buildRepairResult, runRepairPlan,
    };
}
