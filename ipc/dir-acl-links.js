"use strict";
/* 设计说明与历史注记见 docs/dev-notes/ipc-dir-acl-links.md */
const dir_acl_links_helpers_1 = require("./dir-acl-links-helpers");
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const links = require('../lib/links');
const dirMove = require('../lib/dir-move');
const aclRepair = require('../lib/acl-repair');
const pathGuard = require('../lib/path-guard');
const tempNames = require('../lib/temp-names');
const dirMoveCh = require('../lib/channels').CHANNELS;
module.exports = function register(ctx, deps) {
    const { handle, ps, runCmd, pathExists, shortErr, PS_PATH_BATCH, send, killProc } = deps;
    const unlockSafety = require('../lib/unlock-safety');
    const { collectLinks, rmQueryLockers, copyTreeExcludingLinks, restoreLinksIntoTarget, linkTargetAbs, isInsideTree, collectLockProbe, linkNatures, getFreeBytes, verifyCopy, verifyInnerLinksReadable, verifyLinkReadable, readLinkTargets, queryLinkTypes, buildLinkGroups, readAclFacts, restoreBak, protectedRepairMessage, buildRepairResult, runRepairPlan, } = (0, dir_acl_links_helpers_1.createDirAclHelpers)({ ps, runCmd, pathExists, shortErr, PS_PATH_BATCH });
    function nextJobId(prefix) { return prefix + ctx.nextJobSeq(); }
    let dirMoveBusy = false;
    let _isAdminCache = null;
    function requireMovePaths(src, dst) {
        if (typeof src !== 'string' || typeof dst !== 'string' || !src.trim() || !dst.trim()) {
            throw new Error('源目录和目标目录都必须是非空路径');
        }
        if (pathGuard.isDriveRelativePath(src) || pathGuard.isDriveRelativePath(dst)) {
            throw new Error('盘符相对路径有歧义（如 D:foo 指 D 盘当前目录），请写成 D:\\... 这样的完整路径');
        }
        return { srcRaw: src.trim(), dstRaw: dst.trim() };
    }
    async function probeLockedPaths(root, given) {
        const probe = given || await collectLockProbe(root);
        if (probe.error)
            return { lockedPaths: [], lockCheckError: null, probeError: probe.error };
        if (!probe.files.length)
            return { lockedPaths: [], lockCheckError: null, probeError: null };
        try {
            const lr = await rmQueryLockers(probe.files);
            const lockedPaths = [];
            if (lr && lr.lockers && lr.lockers.length) {
                for (const x of lr.lockers)
                    lockedPaths.push((x.pid || 0) + ':' + (x.name || x.procName || ''));
            }
            return { lockedPaths, lockCheckError: null, probeError: null };
        }
        catch (err) {
            return { lockedPaths: [], lockCheckError: err.message, probeError: null };
        }
    }
    async function dirMoveRun(opts) {
        const { src, dst, jobId: clientJob } = opts || {};
        const { srcRaw, dstRaw } = requireMovePaths(src, dst);
        const id = clientJob || nextJobId('dirmv');
        const srcAbs = path.resolve(srcRaw);
        const dstAbs = path.resolve(dstRaw);
        const emit = (stage, extra) => {
            try {
                send('job:stream', { id, data: JSON.stringify(Object.assign({ stage }, extra || {})) });
            }
            catch (err) { }
        };
        let innerLinkCheckList = [];
        let dstOwned = false;
        const rollbackDst = async () => {
            if (!dstOwned)
                return; // 不是我们建的，绝不删
            dstOwned = false;
            try {
                await fsp.rm(dstAbs, { recursive: true, force: true });
            }
            catch (e2) { }
        };
        const bakPath = tempNames.dirmoveBak(srcAbs);
        async function measurePrecheckBytes(srcDirReal, hasStat) {
            let needBytes = null;
            if (srcDirReal) {
                try {
                    const ds = await links.dirSize(srcAbs);
                    needBytes = ds.truncated ? null : ds.bytes;
                }
                catch (err) { }
            }
            else if (hasStat)
                needBytes = 0;
            return needBytes;
        }
        async function runPrecheck() {
            const sst = await fsp.stat(srcAbs).catch(() => null);
            const lst = links.linkStat(srcAbs);
            const dstExists = await pathExists(dstAbs);
            const freeBytes = getFreeBytes(dstAbs);
            const srcDirReal = !!(sst && sst.isDirectory() && !lst.isLink);
            const needBytes = await measurePrecheckBytes(srcDirReal, !!sst);
            let lockedPaths = [];
            if (srcDirReal) {
                const lp = await probeLockedPaths(srcAbs);
                lockedPaths = lp.lockedPaths;
                if (lp.lockCheckError)
                    emit('check', { ok: true, lockCheckError: lp.lockCheckError });
            }
            const v = dirMove.validateMove({
                src: srcAbs, dst: dstAbs,
                srcExists: !!sst, srcIsDir: !!sst && sst.isDirectory(),
                srcIsLink: lst.isLink, srcIsRoot: links.isVolumeRootOnly(String(src || '')) || links.isVolumeRootOnly(srcAbs),
                srcIsCritical: pathGuard.isProtectedForModify(srcAbs).protected,
                srcProtectedReason: pathGuard.isProtectedForModify(srcAbs).reason || '',
                srcProtectedKind: pathGuard.isProtectedForModify(srcAbs).kind || '',
                dstExists, needBytes, freeBytes, lockedPaths,
                allowSameVolume: false,
                bakExists: await pathExists(bakPath),
                bakPath,
                dstProtected: pathGuard.isProtectedForModify(dstAbs).protected,
                dstProtectedReason: pathGuard.isProtectedForModify(dstAbs).reason || '',
            });
            if (!v.ok) {
                emit('check', { ok: false, error: v.reason });
                throw new Error(v.reason);
            }
        }
        async function copyToTarget() {
            emit('copy', { ok: null, started: true });
            try {
                if (await pathExists(dstAbs))
                    throw new Error('目标位置已存在，为避免覆盖已拒绝：' + dstAbs);
                try {
                    await fsp.mkdir(path.dirname(dstAbs), { recursive: true });
                    await fsp.mkdir(dstAbs);
                    dstOwned = true;
                }
                catch (e) {
                    if (e && e.code === 'EEXIST')
                        throw new Error('目标位置已存在，为避免覆盖已拒绝：' + dstAbs);
                    throw new Error('创建目标目录失败：' + (e && e.message ? e.message : e));
                }
                const treeLinks = await collectLinks(srcAbs);
                const cpStats = await copyTreeExcludingLinks(srcAbs, dstAbs, treeLinks.links);
                const mergedLinks = [];
                const seenLinkKey = new Set();
                for (const l of treeLinks.links.concat(cpStats.links || [])) {
                    const k = String(l).toLowerCase();
                    if (seenLinkKey.has(k))
                        continue;
                    seenLinkKey.add(k);
                    mergedLinks.push(l);
                }
                const ln = await linkNatures(mergedLinks);
                if (ln.error)
                    emit('check', { ok: true, linkNaturesError: ln.error });
                const linkRestore = await restoreLinksIntoTarget(srcAbs, dstAbs, mergedLinks, ln.natures);
                innerLinkCheckList = linkRestore.srcReadableLinks || [];
                if (linkRestore.failed && linkRestore.failed.length) {
                    const first = linkRestore.failed[0];
                    throw new Error('目标侧重建链接失败（' + linkRestore.failed.length + ' 个）：' +
                        path.basename(first.link) + ' —— ' + first.error);
                }
                emit('copy', { ok: true, links: mergedLinks.length, fileLinks: linkRestore.fileLinks,
                    innerRewritten: linkRestore.innerRewritten,
                    files: cpStats.files, dirs: cpStats.dirs,
                    skippedDisappeared: cpStats.skippedDisappeared,
                    skippedFiles: cpStats.skippedFiles, skippedDirs: cpStats.skippedDirs,
                    skippedExamples: cpStats.disappeared });
                return cpStats;
            }
            catch (err) {
                await rollbackDst();
                emit('copy', { ok: false, error: err.message });
                throw new Error('复制失败（源目录未受影响）：' + err.message);
            }
        }
        async function verifyCopied(cpStats) {
            emit('verify', { ok: null, started: true });
            try {
                const vr = await verifyCopy(srcAbs, dstAbs);
                if (!vr.ok)
                    throw new Error(vr.reason);
                const goneFiles = ((cpStats && cpStats.skippedFiles) || 0) + (vr.skippedFiles || 0);
                const goneDirs = ((cpStats && cpStats.skippedDirs) || 0) + (vr.skippedDirs || 0);
                emit('verify', {
                    ok: true, files: vr.files, hashed: vr.hashed, bytes: vr.bytes,
                    skippedFiles: goneFiles, skippedDirs: goneDirs,
                    skippedDisappeared: goneFiles + goneDirs,
                    skippedExamples: ((cpStats && cpStats.disappeared) || []).concat(vr.skippedList || []).slice(0, 20),
                });
            }
            catch (err) {
                await rollbackDst();
                emit('verify', { ok: false, error: err.message });
                throw new Error('校验失败（已删除目标副本，源目录未受影响）：' + err.message);
            }
        }
        async function renameSourceToBak() {
            try {
                emit('rename', { ok: null, started: true });
                await fsp.rename(srcAbs, bakPath);
                emit('rename', { ok: true });
            }
            catch (err) {
                await rollbackDst();
                emit('rename', { ok: false, error: err.message });
                throw new Error('源目录改名失败（已删除目标副本，源目录未变）：' + err.message);
            }
        }
        async function createJunction() {
            try {
                emit('link', { ok: null, started: true });
                await fsp.symlink(dstAbs, srcAbs, 'junction');
                if (!(await pathExists(srcAbs)))
                    throw new Error('创建目录联接后路径仍不存在：' + srcAbs);
                emit('link', { ok: true });
            }
            catch (err) {
                const back = await restoreBak(bakPath, srcAbs);
                emit('link', { ok: false, error: err.message, restored: back.ok });
                throw new Error('建链接失败' + (back.ok
                    ? '（已把源目录改回原名，原路径可正常打开，数据未丢）'
                    : '（且回退失败：原始数据完整保存在 ' + bakPath + '，请手动把它改名为 ' + srcAbs + '）') +
                    '：' + err.message);
            }
        }
        async function checkMoveLinks() {
            try {
                emit('linkcheck', { ok: null, started: true });
                const r = await verifyLinkReadable(srcAbs, dstAbs);
                if (!r.ok)
                    throw new Error(r.reason);
                const inner = await verifyInnerLinksReadable(dstAbs, srcAbs, innerLinkCheckList);
                if (!inner.ok)
                    throw new Error(inner.reason);
                emit('linkcheck', { ok: true, sampled: r.sampled, innerSampled: inner.sampled });
            }
            catch (err) {
                let linkRemoved = false;
                try {
                    await links.removeLinkOnly(srcAbs);
                    linkRemoved = true;
                }
                catch (e2) { }
                const back = await restoreBak(bakPath, srcAbs);
                emit('linkcheck', { ok: false, error: err.message, linkRemoved, restored: back.ok });
                throw new Error('链接验证未通过' + (back.ok
                    ? '（已拆除链接并把源目录改回原名，原路径可正常打开）'
                    : '（且回退失败：数据完整保存在 ' + bakPath + '，请手动改名为 ' + srcAbs + '）') +
                    '：' + err.message);
            }
        }
        await runPrecheck();
        const moveCtx = { srcPath: srcAbs, dstPath: dstAbs, bakPath, linkPath: srcAbs };
        void moveCtx;
        emit('check', { ok: true });
        const cpStats = await copyToTarget();
        await verifyCopied(cpStats);
        await renameSourceToBak();
        await createJunction();
        await checkMoveLinks();
        emit('dropbak', { ok: true, retained: true, bakPath });
        emit('done', { ok: true });
        return {
            ok: true, src: srcAbs, dst: dstAbs, bakRemoved: false, bakRetained: true, bakPath,
            advice: '搬家完成：原路径现在是指向新位置的目录联接，打开它看到的就是新位置的内容。' +
                '源备份已保留在 ' + bakPath + '，用于保护搬家期间的修改。请关闭相关程序并核对数据，确认无误后手动删除备份以释放源盘空间。',
        };
    }
    async function isRunningAsAdmin() {
        if (_isAdminCache != null)
            return _isAdminCache;
        try {
            const r = await ps(`$id=[Security.Principal.WindowsIdentity]::GetCurrent();` +
                `$p=New-Object Security.Principal.WindowsPrincipal($id);` +
                `if($p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){'1'}else{'0'}`, 15000);
            const v = String(r.stdout || '').trim();
            if (v === '1' || v === '0') {
                _isAdminCache = (v === '1');
                return _isAdminCache;
            }
            return null; // 输出不是预期的 0/1：当作未知，不缓存
        }
        catch (err) {
            return null;
        }
    }
    handle(dirMoveCh.ACL_LINKS.WHO_LOCKS, async (e, paths) => {
        const r = await rmQueryLockers(paths);
        if (!r.lockers.length) {
            return Object.assign(r, { advice: '没有进程占用这些文件。若仍然删不掉，可能是权限不足或路径被其它程序（如杀软）临时拦截。' });
        }
        const names = [...new Set(r.lockers.map((x) => x.name || x.procName || ('PID ' + x.pid)))];
        return Object.assign(r, {
            advice: '被以下进程占用：' + names.join('、') + '。确认是你自己的程序后可以结束它；系统服务请勿随意结束。',
        });
    });
    handle(dirMoveCh.ACL_LINKS.WHO_LOCKS_DIR, async (e, dir) => {
        if (!(await pathExists(dir)))
            throw new Error('目录不存在：' + dir);
        const st = await fsp.stat(dir).catch(() => null);
        if (!st || !st.isDirectory())
            throw new Error('不是目录：' + dir);
        let files = [];
        let skipped = 0;
        let total = 0;
        try {
            const raw = await fsp.readdir(dir, { withFileTypes: true });
            total = raw.length;
            for (const ent of raw) {
                if (files.length >= 200)
                    break;
                /* 用 Dirent 判断：不额外 stat，也不会跟随链接 */
                if (!ent.isFile()) {
                    skipped++;
                    continue;
                }
                files.push(path.join(dir, ent.name));
            }
        }
        catch (err) {
            throw new Error('读取目录失败：' + err.message);
        }
        if (!files.length) {
            return {
                paths: [], missing: [], lockers: [], scanned: 0, total, skipped,
                advice: total
                    ? '目录内没有可查询的普通文件（共 ' + total + ' 项，其中 ' + skipped +
                        ' 项是子目录或链接）。'
                    : '目录是空的，没有被占用的文件。',
            };
        }
        const r = await rmQueryLockers(files);
        return Object.assign(r, {
            scanned: files.length, total, skipped,
            advice: r.lockers.length
                ? '目录内有 ' + r.lockers.length + ' 个进程占用的文件。' +
                    (skipped ? '（另有 ' + skipped + ' 项子目录/链接未纳入查询）' : '')
                : '目录内没有检测到文件被占用（已检查 ' + files.length + ' 个普通文件' +
                    (skipped ? '，跳过 ' + skipped + ' 项子目录/链接' : '') + '）。',
        });
    });
    handle(dirMoveCh.ACL_LINKS.UNLOCK, async (e, payload) => {
        const o = (payload || {});
        const paths = (Array.isArray(o.paths) ? o.paths : [o.path]).filter((x) => typeof x === 'string' && x.trim());
        const wantPids = (Array.isArray(o.pids) ? o.pids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
        if (!paths.length)
            throw new Error("没有要解锁的路径");
        if (!wantPids.length)
            throw new Error("没有指定要结束的进程");
        if (typeof killProc !== "function")
            throw new Error("结束进程的能力未注入（内部错误）");
        async function collectParentChain() {
            const parentChain = [];
            let pp = process.ppid;
            for (let i = 0; i < 8 && pp && pp > 0; i++) {
                parentChain.push(pp);
                try {
                    const r = await ps(`(Get-CimInstance Win32_Process -Filter "ProcessId=${pp}").ParentProcessId`, 5000);
                    const nxt = parseInt(String(r.stdout || "").trim(), 10);
                    if (!Number.isFinite(nxt) || nxt === pp || parentChain.includes(nxt))
                        break;
                    pp = nxt;
                }
                catch (err) {
                    break;
                }
            }
            return parentChain;
        }
        async function killTargets(killable) {
            const killed = [];
            const failed = [];
            for (const it of killable) {
                try {
                    await killProc(it.pid);
                    killed.push({ pid: it.pid, name: it.procName || it.name || ("PID " + it.pid) });
                }
                catch (err) {
                    failed.push({ pid: it.pid, name: it.procName || it.name || ("PID " + it.pid), error: shortErr(err) });
                }
            }
            return { killed, failed };
        }
        async function recheckAfterKill(targetPaths) {
            let remaining = [];
            let stillLocked = false;
            let recheckFailed = false;
            await new Promise((r) => setTimeout(r, 350)); // 给系统一点回收句柄的时间
            try {
                const after = await rmQueryLockers(targetPaths);
                remaining = after.lockers || [];
                stillLocked = remaining.length > 0;
            }
            catch (err) {
                try {
                    await new Promise((r) => setTimeout(r, 500));
                    const after2 = await rmQueryLockers(targetPaths);
                    remaining = after2.lockers || [];
                    stillLocked = remaining.length > 0;
                }
                catch (err2) {
                    recheckFailed = true;
                }
            }
            return { remaining, stillLocked, recheckFailed };
        }
        /* 重新查一遍占用：不接受渲染层"我查过了"的结论 */
        const cur = await rmQueryLockers(paths);
        const present = new Map();
        for (const l of (cur.lockers || []))
            present.set(Number(l.pid), l);
        const missing = wantPids.filter((pid) => !present.has(pid));
        const targets = wantPids.filter((pid) => present.has(pid));
        if (!targets.length) {
            return {
                ok: false,
                killed: [], failed: [], blocked: [], missing,
                stillLocked: (cur.lockers || []).length > 0,
                reason: missing.length
                    ? "这些进程已经不在占用列表里了（可能已自行退出）：" + missing.join("、")
                    : "没有可结束的进程",
            };
        }
        const parentChain = await collectParentChain();
        const { killable, blocked } = unlockSafety.partitionLockers(targets.map((pid) => present.get(pid)), { selfPid: process.pid, parentChain });
        const { killed, failed } = await killTargets(killable);
        let stillLocked = false;
        let remaining = [];
        let recheckFailed = false;
        if (killed.length) {
            const rc = await recheckAfterKill(paths);
            remaining = rc.remaining;
            stillLocked = rc.stillLocked;
            recheckFailed = rc.recheckFailed;
        }
        return {
            ok: killed.length > 0 && !stillLocked && !recheckFailed,
            killed, failed, blocked, missing,
            stillLocked,
            recheckFailed,
            remaining: remaining.map((x) => ({ pid: x.pid, name: x.procName || x.name })),
            summary: unlockSafety.unlockSummary({ killed, failed, blocked, stillLocked, recheckFailed }),
        };
    });
    handle(dirMoveCh.ACL_LINKS.LINK_SCAN, async (e, root, opts = {}) => {
        if (!(await pathExists(root)))
            throw new Error('目录不存在：' + root);
        const r0 = await fsp.stat(root).catch(() => null);
        if (!r0 || !r0.isDirectory())
            throw new Error('不是目录：' + root);
        const { links: found, scanned, truncated } = await collectLinks(root, opts);
        const targetByName = readLinkTargets(found);
        const typed = await queryLinkTypes(found, targetByName);
        const typeByName = typed.typeByName;
        const typeQueryError = typed.typeQueryError;
        const items = [];
        for (const p of found) {
            const key = p.toLowerCase();
            const info = { type: typeByName.get(key) || '', target: targetByName.get(key) || '' };
            const cls = links.classifyLink(p, info);
            items.push({ path: p, kind: cls.kind, reason: cls.reason, target: cls.target || info.target || null, linkType: info.type || null, notLink: !!cls.notLink, crossVolume: !!cls.crossVolume });
        }
        const groups = buildLinkGroups(items);
        const counts = {};
        for (const k of Object.keys(groups))
            counts[k] = groups[k].length;
        return { root, scanned, truncated, total: items.length, counts, groups, kinds: links.LINK_KINDS, typeQueryError,
            advice: items.length ? '共 ' + items.length + ' 个链接：' + Object.entries(counts).filter(([, n]) => n).map(([k, n]) => links.LINK_KINDS[k].label + ' ' + n).join('、') : '这个目录里没有找到任何链接（目录联接或符号链接）。' };
    });
    handle(dirMoveCh.ACL_LINKS.LINK_REMOVE, async (e, paths, opts = {}) => {
        const list = (Array.isArray(paths) ? paths : [paths]).filter((p) => typeof p === 'string' && p);
        if (!list.length)
            throw new Error('没有要清理的链接');
        const removed = [];
        const skipped = [];
        const failed = [];
        for (const p of list) {
            let target = '';
            try {
                target = fs.readlinkSync(p);
            }
            catch (err) {
                target = '';
            }
            const info = { target };
            const cls = links.classifyLink(p, info);
            if (cls.kind !== 'dead') {
                skipped.push({ path: p, kind: cls.kind, reason: cls.reason });
                continue;
            }
            if (opts.dryRun) {
                removed.push({ path: p, dryRun: true, target: cls.target });
                continue;
            }
            try {
                const r = await links.removeLinkOnly(p);
                removed.push({ path: p, target: r.target, method: r.method });
            }
            catch (err) {
                failed.push({ path: p, target: cls.target, error: shortErr(err) });
            }
        }
        const failNote = failed.length
            ? '；' + failed.length + ' 个失败（多为被程序占用或权限不足，可关闭相关程序后重试）'
            : '';
        return {
            removed, skipped, failed,
            advice: removed.length
                ? '已清理 ' + removed.length + ' 个僵尸链接（只删链接本身，未触碰任何目标数据）' +
                    failNote +
                    (skipped.length ? '；跳过 ' + skipped.length + ' 个非僵尸链接' : '')
                : (failed.length
                    ? '没能清理任何链接' + failNote
                    : '没有可清理的僵尸链接' + (skipped.length ? '（' + skipped.length + ' 个链接不属于僵尸类）' : '')),
        };
    });
    handle(dirMoveCh.DIR_MOVE.PRECHECK, async (e, opts) => {
        async function collectPrecheckTree(srcAbs, srcExists, srcIsDir, isLink) {
            let needBytes = null;
            let treeLinks = [];
            if (srcExists && srcIsDir && !isLink) {
                try {
                    const walk = await collectLinks(srcAbs, { wantSize: true });
                    needBytes = walk.truncated ? null : walk.bytes;
                    treeLinks = walk.links;
                }
                catch (err) {
                    needBytes = null;
                }
            }
            return { needBytes, treeLinks };
        }
        async function summarizePrecheckLinks(treeLinks, srcAbs) {
            let fileLinkCount = 0;
            let linkNaturesError = null;
            try {
                const ln = await linkNatures(treeLinks);
                linkNaturesError = ln.error;
                for (const [, n] of ln.natures)
                    if (n === 'file')
                        fileLinkCount++;
            }
            catch (err) {
                linkNaturesError = err.message;
            }
            let innerLinkCount = 0;
            for (const l of treeLinks) {
                try {
                    if (isInsideTree(linkTargetAbs(l), srcAbs))
                        innerLinkCount++;
                }
                catch (err) { /* 读不到的链接不计数 */ }
            }
            return { fileLinkCount, linkNaturesError, innerLinkCount };
        }
        async function lockStateForPrecheck(srcAbs, srcExists, srcIsDir, isLink) {
            if (!(srcExists && srcIsDir && !isLink))
                return { lockedPaths: [], lockCheckError: null };
            const p = await probeLockedPaths(srcAbs, await collectLockProbe(srcAbs));
            if (p.probeError)
                return { lockedPaths: [], lockCheckError: p.probeError };
            return { lockedPaths: p.lockedPaths, lockCheckError: p.lockCheckError };
        }
        const { src, dst } = (opts || {});
        if (!dirMove)
            throw new Error('内部错误：搬家模块未加载');
        const { srcRaw, dstRaw } = requireMovePaths(src, dst);
        const srcAbs = path.resolve(srcRaw);
        const dstAbs = path.resolve(dstRaw);
        const sst = await fsp.stat(srcAbs).catch(() => null);
        const lst = links.linkStat(srcAbs);
        const srcExists = !!sst;
        const srcIsDir = !!sst && sst.isDirectory();
        const srcIsRoot = links.isVolumeRootOnly(String(src || '')) || links.isVolumeRootOnly(srcAbs);
        const protectedMod = pathGuard.isProtectedForModify(srcAbs);
        const srcIsCritical = protectedMod.protected;
        const dstProtectedMod = pathGuard.isProtectedForModify(dstAbs);
        const dstExists = await pathExists(dstAbs);
        const freeBytes = getFreeBytes(dstAbs);
        const treeSummary = await collectPrecheckTree(srcAbs, srcExists, srcIsDir, lst.isLink);
        const needBytes = treeSummary.needBytes;
        const treeLinks = treeSummary.treeLinks;
        const linkSummary = await summarizePrecheckLinks(treeLinks, srcAbs);
        const lockState = await lockStateForPrecheck(srcAbs, srcExists, srcIsDir, lst.isLink);
        const lockedPaths = lockState.lockedPaths;
        const lockCheckError = lockState.lockCheckError;
        const verdict = dirMove.validateMove({
            src: srcAbs, dst: dstAbs,
            srcExists, srcIsDir, srcIsLink: lst.isLink, srcIsRoot, srcIsCritical,
            srcProtectedReason: protectedMod.protected ? protectedMod.reason : '',
            srcProtectedKind: protectedMod.protected ? protectedMod.kind : '',
            dstExists, needBytes, freeBytes, lockedPaths,
            allowSameVolume: false,
            bakExists: await pathExists(tempNames.dirmoveBak(srcAbs)),
            bakPath: tempNames.dirmoveBak(srcAbs),
            dstProtected: dstProtectedMod.protected,
            dstProtectedReason: dstProtectedMod.protected ? dstProtectedMod.reason : '',
        });
        return Object.assign(verdict, {
            src: srcAbs, dst: dstAbs, srcExists, srcIsDir, srcIsLink: lst.isLink, srcIsRoot, srcIsCritical,
            srcProtectedKind: protectedMod.protected ? protectedMod.kind : null, srcProtectedReason: protectedMod.protected ? protectedMod.reason : null,
            dstProtected: dstProtectedMod.protected, dstProtectedKind: dstProtectedMod.protected ? dstProtectedMod.kind : null, dstProtectedReason: dstProtectedMod.protected ? dstProtectedMod.reason : null,
            lockCheckError, linkCount: treeLinks.length, fileLinkCount: linkSummary.fileLinkCount, innerLinkCount: linkSummary.innerLinkCount,
            linkNaturesError: linkSummary.linkNaturesError, dstExists, needBytes, freeBytes, lockedPaths, plan: dirMove.movePlan(srcAbs, dstAbs),
        });
    });
    handle(dirMoveCh.DIR_MOVE.MOVE, async (e, opts) => {
        const { src, dst, jobId: clientJob } = (opts || {});
        if (dirMoveBusy)
            throw new Error('已有搬家任务在进行，请等待它完成后再试（或重启应用）。');
        dirMoveBusy = true;
        try {
            return await dirMoveRun({ src, dst, jobId: clientJob });
        }
        finally {
            /* 必须无条件复位：失败、成功、抛异常都要能再次搬家 */
            dirMoveBusy = false;
        }
    });
    handle(dirMoveCh.ACL_LINKS.ACL_DIAGNOSE, async (e, target) => {
        async function inspectDiagTarget(p) {
            const exists = await pathExists(p);
            let isDir = false, childCount = -1;
            if (exists) {
                const st = await fsp.stat(p).catch(() => null);
                isDir = !!st && st.isDirectory();
                if (isDir) {
                    try {
                        childCount = (await fsp.readdir(p)).length;
                    }
                    catch (err) {
                        childCount = -1;
                    }
                }
            }
            return { exists, isDir, childCount };
        }
        async function queryDiagLocks(p, exists, isDir) {
            let lockedPaths = [];
            let lockCheckError = null;
            if (exists && !isDir) {
                try {
                    const lr = await rmQueryLockers([p]);
                    if (lr && lr.lockers && lr.lockers.length)
                        lockedPaths = lr.lockers.map((x) => x.pid + ':' + (x.name || ''));
                }
                catch (err) {
                    lockCheckError = err.message;
                }
            }
            return { lockedPaths, lockCheckError };
        }
        const p = String(target || '');
        if (!p)
            throw new Error('没有指定路径');
        const { exists, isDir, childCount } = await inspectDiagTarget(p);
        const facts = exists ? await readAclFacts(p) : { owner: null, ownerIsMe: null, acl: null };
        const isAdmin = await isRunningAsAdmin();
        const lockInfo = await queryDiagLocks(p, exists, isDir);
        const lockedPaths = lockInfo.lockedPaths;
        const lockCheckError = lockInfo.lockCheckError;
        const diag = aclRepair.diagnose({ exists, isDir, childCount, ownerIsMe: facts.ownerIsMe, ownerName: facts.owner, acl: facts.acl, isAdmin, lockedPaths, accessError: '' });
        return Object.assign({ path: p, isAdmin, lockCheckError,
            owner: facts.owner, me: facts.me || null, ownerIsMe: facts.ownerIsMe,
            aclEntries: (facts.acl && facts.acl.entries || []).slice(0, 20), hasFull: !!(facts.acl && facts.acl.hasFull), hasDeny: !!(facts.acl && facts.acl.hasDeny),
        }, diag);
    });
    handle(dirMoveCh.ACL_LINKS.ACL_REPAIR, async (e, opts = {}) => {
        const target = String(opts.target || '');
        if (!target)
            throw new Error('没有指定路径');
        if (!(await pathExists(target)))
            throw new Error('路径不存在：' + target);
        const blockedMsg = protectedRepairMessage(pathGuard.isProtectedForModify(target));
        if (blockedMsg)
            throw new Error(blockedMsg);
        const st = await fsp.stat(target).catch(() => null);
        const isDir = !!st && st.isDirectory();
        const recursive = !!opts.recursive && isDir;
        const admin = await isRunningAsAdmin();
        if (admin === false) {
            throw new Error('修复权限需要管理员权限。请右键「以管理员身份运行」核核工具箱后重试。' + '（改所有者 takeown 这一步普通权限做不了）');
        }
        if (admin === null) {
            throw new Error('无法确认当前是否以管理员身份运行（权限查询失败），已拒绝执行以免白跑一趟。' + '请确认核核工具箱是「以管理员身份运行」后重试；若反复失败，可能是 PowerShell 被安全策略限制。');
        }
        const me = (await ps(`[Security.Principal.WindowsIdentity]::GetCurrent().Name`, 10000).then((r) => String(r.stdout || '').trim()).catch(() => '')) || '';
        if (!me)
            throw new Error('无法取得当前用户名，已放弃修复');
        const plan = aclRepair.buildRepairCommands({ path: target, isDir, recursive, user: me });
        const run = await runRepairPlan(plan.steps, me);
        if (run.failure)
            return run.failure;
        const log = run.log;
        /* 复核：修完再读一遍 ACL，确认真的拿到了完全控制 */
        const after = await readAclFacts(target).catch(() => null);
        return buildRepairResult(after, me, recursive, log);
    });
    return { isRunningAsAdmin };
};
