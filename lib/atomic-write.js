"use strict";
/* 原子写文件：写同目录临时文件 → 校验目标未被替换 → 原子改名；失败时回滚并保留证据。 */
function codeOf(e) {
    if (e && typeof e === 'object' && 'code' in e) {
        const code = e.code;
        return typeof code === 'string' ? code : undefined;
    }
    return undefined;
}
function sameStats(a, b) {
    if (a.isDirectory())
        return false;
    return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs;
}
async function lstatIfExists(fsp, p) {
    try {
        return await fsp.lstat(p);
    }
    catch (e) {
        const code = codeOf(e);
        if (code === 'ENOENT' || code === 'ENOTDIR')
            return null;
        throw e;
    }
}
async function inspectDestination(fsp, dest, pathGuard) {
    try {
        const st = await fsp.lstat(dest);
        if (st.isDirectory()) {
            throw pathGuard.err('DEST_IS_DIR', '目标是目录，不能写入文件：' + dest, '请换一个文件名');
        }
        return st;
    }
    catch (e) {
        if (codeOf(e) === 'DEST_IS_DIR')
            throw e;
        const code = codeOf(e);
        if (code !== 'ENOENT' && code !== 'ENOTDIR')
            throw e;
        return null;
    }
}
function changedError(dest) {
    return new Error('写入期间目标位置出现了新文件/目录或被替换，已中止，未覆盖：' + dest);
}
function replacedError(dest) {
    return new Error('写入期间目标文件被替换或修改，已中止，未覆盖：' + dest);
}
function rollbackFailedError(bak) {
    return Object.assign(new Error('写入失败且原文件回滚失败。原文件已保全在：' + bak + '（请手动改回原名）'), { code: 'ROLLBACK_FAILED' });
}
async function removeQuietly(fsp, p) {
    await fsp.rm(p, { force: true }).catch(() => { });
}
async function restoreBackup(ctx) {
    try {
        await ctx.fsp.rename(ctx.bak, ctx.dest);
    }
    catch (e4) {
        await removeQuietly(ctx.fsp, ctx.tmp);
        throw rollbackFailedError(ctx.bak);
    }
}
async function prepareBackup(ctx) {
    const cur = await ctx.lstatIfExists(ctx.dest);
    if (cur && !sameStats(cur, ctx.dstStat)) {
        await removeQuietly(ctx.fsp, ctx.tmp);
        throw replacedError(ctx.dest);
    }
    const bak = ctx.bak;
    let moved = false;
    try {
        await ctx.fsp.rename(ctx.dest, bak);
        moved = true;
    }
    catch (e2) { /* 目标不存在或无法改名，直接尝试下一步 */ }
    if (moved) {
        const m = await ctx.lstatIfExists(bak);
        if (!m || !sameStats(m, ctx.dstStat)) {
            await restoreBackup(ctx);
            await removeQuietly(ctx.fsp, ctx.tmp);
            throw replacedError(ctx.dest);
        }
    }
    return { bak, moved };
}
async function handleCommitFailure(err, ctx) {
    if (!ctx.dstStat) {
        await removeQuietly(ctx.fsp, ctx.tmp);
        throw err;
    }
    const prep = await prepareBackup(ctx);
    try {
        await ctx.fsp.rename(ctx.tmp, ctx.dest);
    }
    catch (err2) {
        if (prep.moved) {
            try {
                await ctx.fsp.rename(ctx.bak, ctx.dest);
            }
            catch (e3) {
                await removeQuietly(ctx.fsp, ctx.tmp);
                throw rollbackFailedError(ctx.bak);
            }
        }
        await removeQuietly(ctx.fsp, ctx.tmp);
        throw err2;
    }
    if (prep.moved)
        await removeQuietly(ctx.fsp, ctx.bak);
    return ctx.dest;
}
function createAtomicWrite({ fsp, path, crypto, pathGuard, tempNames }) {
    return async function writeFileAtomic(dest, data, encoding) {
        const bad = pathGuard.checkOverwritable(dest);
        if (bad)
            throw pathGuard.err(bad.code, bad.reason);
        const nameBad = pathGuard.checkFileName(path.basename(String(dest || '')));
        if (nameBad)
            throw pathGuard.err(nameBad.code, nameBad.reason);
        const dir = path.dirname(dest);
        await fsp.mkdir(dir, { recursive: true });
        const dstStat = await inspectDestination(fsp, dest, pathGuard);
        const tag = process.pid + '-' + Date.now() + '-' + crypto.randomBytes(3).toString('hex');
        const tmp = tempNames.writeTmp(dest, tag);
        const bak = tempNames.writeBak(dest, tag);
        try {
            if (encoding)
                await fsp.writeFile(tmp, data, encoding);
            else
                await fsp.writeFile(tmp, data);
        }
        catch (err) {
            await fsp.rm(tmp, { force: true }).catch(() => { });
            throw err;
        }
        const lstat = (p) => lstatIfExists(fsp, p);
        try {
            const now = await lstat(dest);
            const changed = !dstStat ? !!now : (!now || !sameStats(now, dstStat));
            if (changed) {
                await removeQuietly(fsp, tmp);
                throw changedError(dest);
            }
            await fsp.rename(tmp, dest);
            return dest;
        }
        catch (err) {
            return handleCommitFailure(err, { fsp, dest, tmp, dstStat, bak, lstatIfExists: lstat });
        }
    };
}
module.exports = createAtomicWrite;
