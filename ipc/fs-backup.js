'use strict';
const CH = require('../lib/channels').CHANNELS;
module.exports = function register(deps) {
    const { handle, jobs, send, setLatestCancelable, nextJobSeq, fs, fsp, path, pathGuard, normalizeRootForScan, } = deps;
    /* ======================= 定时备份：递归复制目录 =======================
     *
     * 【为什么需要它】「定时任务」原本只能发通知/清理临时文件，用户最想要的
     * 「每天把某个目录备一份」做不了。这条通道就是补这个能力。
     *
     * 【关键设计：失败不留半套】
     * 复制到一半失败（磁盘满、某个文件被占用）时，**不能**把半套结果留在目标
     * 位上让用户以为备份成功了。做法：先复制到 `.hehe-bak-<ts>` 临时目录，
     * 全部成功后再改成正式名；中途失败就删掉临时目录。用户要么拿到完整备份，
     * 要么什么都没有 —— 不会拿到一份缺文件的。
     *
     * 【抽成独立函数而不是只写在 handler 里】
     * 定时备份（main.js 的 schedFire）也要用它。如果定时那条另写一份复制逻辑，
     * 「手动备份成功、定时备份失败」会变成最难查的一类 bug。 */
    /* 正在备份的目标（小写绝对路径）。copyTree 入口登记、两个出口释放，
     * 用来挡住「定时备份与手动备份同时写同一个目标」—— 见函数内的说明。 */
    const activeCopyTrees = new Set();
    /**
     * 整树复制（备份用）。
     *
     * @param {string} srcDir
     * @param {string} destDir
     * @param {{cancel?:Function, onProgress?:Function, incremental?:boolean}} [hooks]
     *   incremental=true 时：若 destDir 已存在，则跳过「大小与 mtime 都没变」的文件。
     * @returns {Promise<object>}
     */
    async function copyTree(srcDir, destDir, hooks) {
        const hk = hooks || {};
        const src = normalizeRootForScan(srcDir);
        const destRoot = normalizeRootForScan(destDir);
        function getLocks() { return typeof activeCopyTrees !== 'undefined' ? activeCopyTrees : new Set(); }
        function isCanceled() { return typeof hk.cancel === 'function' && hk.cancel(); }
        function errorText(err) {
            const e = err;
            return String((e && e.message) || String(err));
        }
        async function detectDestExists(incrementalMode) {
            if (!incrementalMode)
                return false;
            try {
                const d = await fsp.lstat(destRoot);
                return d.isDirectory() && !d.isSymbolicLink();
            }
            catch (e) {
                return false;
            }
        }
        function relInsideParent(relPath) {
            return relPath !== '..' && !relPath.startsWith('..' + path.sep) && !path.isAbsolute(relPath);
        }
        function sameOrInsideParent(base, candidate) {
            return base.startsWith(candidate.replace(/[\\/]+$/, '') + path.sep);
        }
        async function validateDestRoot() {
            if (pathGuard.isProtectedForModify(destRoot).protected)
                throw new Error('目标位置受系统保护，不能作为备份位置');
            /* 目标必须是真实目录或不存在；文件/链接会被“旧目录让位”替换掉。 */
            const lst = await fsp.lstat(destRoot).catch(() => null);
            if (lst && (lst.isSymbolicLink() || !lst.isDirectory()))
                throw new Error('备份目标必须是目录（或尚不存在的新目录），当前路径不是目录：' + destRoot);
            const rel = path.relative(src, destRoot);
            if (!rel)
                throw new Error('源目录与目标目录不能是同一个');
            if (relInsideParent(rel))
                throw new Error('目标目录不能放在源目录里面（会导致无限递归）');
            if (sameOrInsideParent(src, destRoot))
                throw new Error('源目录不能放在目标目录里面（会连带替换掉源目录）');
            const relReal = path.relative(pathGuard.resolveReal(src), pathGuard.resolveReal(destRoot));
            if (!relReal || relInsideParent(relReal))
                throw new Error('目标目录不能放在源目录里面（或经链接指回源目录）');
            if (sameOrInsideParent(pathGuard.resolveReal(src), pathGuard.resolveReal(destRoot)))
                throw new Error('源目录不能放在目标目录里面（或经链接指回源目录）');
            return lst;
        }
        const destLst = await validateDestRoot();
        /* ============ 增量模式 ============
         * 【为什么增量要单独一套目录语义】
         * 全量是「复制到 tmp，成功后整体改名为 destRoot」—— 干净、失败不留半套。
         * 但增量必须**在已有备份上叠加**：destRoot 里已经有上次的文件，
         * 我们要往里补新的。若还走 tmp，就得先把 destRoot 整份拷进 tmp（比全量还慢），
         * 或者只把变化的部分写进 tmp 再合并 —— 后者一旦合并失败，
         * destRoot 会变成新旧混杂的状态，比"什么都没有"更难排查。
         *
         * 所以增量**直接在 destRoot 上写**，但保证：
         *   · 每个文件都是「先写 .hehe-part 临时名，成功后改名」—— 单个文件不会半截；
         *   · 不删除 destRoot 里多出来的文件（那是历史备份的一部分，删了就回不到过去）；
         *   · 任一文件失败 → 整体报错，但已写入的文件保留（它们都是完整文件）。
         * 这个取舍写在函数注释里，避免以后有人误以为它和全量一样"失败无残留"。
         */
        const incremental = hk.incremental === true;
        const destExists = await detectDestExists(incremental);
        /* 【随机段必须补齐 5 位】Math.random().toString(36).slice(2, 7) 在极小概率下
         * 只有 1–4 位（如 0.5 → "i"），而 lib/temp-names.js 的白名单要求恰好 5 位，
         * 于是这种残留永远匹配不上「清理临时文件」。补零后形态恒定。 */
        const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 17) + '-' + (Math.random().toString(36) + '00000').slice(2, 7); /* 残留/并发同毫秒不撞名 */
        const tmpDir = destRoot + '.hehe-bak-' + stamp;
        /* 增量的写入根就是 destRoot；全量先写 tmp */
        const writeRoot = (incremental && destExists) ? destRoot : tmpDir;
        if (writeRoot === tmpDir && await fsp.lstat(tmpDir).catch(() => null))
            throw new Error('临时备份目录已存在，请稍后重试：' + tmpDir); /* 临时目录若是旧残留/链接，mkdir recursive 会直接复用或跟进链接，必须拒绝 */
        /* 同一目标必须互斥；锁放在临时目录检查之后，确保之后所有出口都释放。 */
        const locks = getLocks();
        const destKey = destRoot.toLowerCase();
        if (locks.has(destKey))
            throw new Error('该备份目标正在备份中，请等待完成或先停止当前任务：' + destRoot);
        locks.add(destKey);
        let copied = 0, bytes = 0, skippedLinks = 0, skippedSpecial = 0, lastEmit = 0, failed = null, oldDirLeft = null;
        /* 【底层 errno 要翻成中文】界面直接收到 "EPERM: operation not permitted,
         * mkdir 'D:\Backup\照片'" 时用户不知道该怎么办。只翻译已知码，未知码保留原文
         * （原文里至少有 code，便于排查）。定义在函数体内，与 copyTree 一起被
         * scripts/test-backup-*.js 的 new Function 抽取执行。 */
        function fsErrText(err) {
            const code = err?.code;
            const map = {
                EACCES: '没有权限写入', EPERM: '没有权限写入', ENOSPC: '磁盘空间不足', ENOENT: '路径不存在',
                EBUSY: '文件被占用', EROFS: '目标磁盘是只读的', EISDIR: '目标是一个目录',
                ENOTDIR: '路径中有一段不是目录', EEXIST: '同名文件已存在',
                EMFILE: '文件句柄不足，请稍后重试', ENFILE: '文件句柄不足，请稍后重试',
            };
            if (code && Object.prototype.hasOwnProperty.call(map, code))
                return map[code];
            return code || err?.message || String(err);
        }
        /* 【旧快照残留在下次备份开始时自愈】三步换位成功后删旧目录失败会被保留下来
         * （见函数末尾的 oldDirLeft），名字是 <dest>.hehe-old-<ts>。这里在复制前
         * 按同一前缀清一遍：只删「本目标自己的」残留，形态固定，不碰用户同名目录。
         * 清理失败不影响本次备份（占用中的文件下次还会再试）。 */
        async function sweepOldSnapshots() {
            try {
                const parent = path.dirname(destRoot);
                const base = path.basename(destRoot);
                const prefix = base + '.hehe-old-';
                const ents = await fsp.readdir(parent, { withFileTypes: true });
                for (const e of ents) {
                    if (!e.name.startsWith(prefix))
                        continue;
                    /* 【不能只按前缀删】用户完全可能在备份目录旁边放一个
                     * 「照片.hehe-old-personal」这样的目录；旧实现会把它当成
                     * 本程序的残留递归删掉。只有本程序生成的时间戳+随机段形态
                     * （17 位数字-5 位 base36）且确实是目录（不是链接）才允许清。 */
                    const suffix = e.name.slice(prefix.length);
                    if (!/^\d{17}-[a-z0-9]{5}$/.test(suffix))
                        continue;
                    if (!e.isDirectory() || e.isSymbolicLink())
                        continue;
                    await fsp.rm(path.join(parent, e.name), { recursive: true, force: true }).catch(() => { });
                }
            }
            catch (e) { /* 上级目录不可读：跳过，不影响本次备份 */ }
        }
        await sweepOldSnapshots();
        /* 增量专有计数：跳过了多少"没变"的文件、更新了多少"变了"的文件 */
        let skippedUnchanged = 0, updated = 0;
        /** 判断目标文件是否可以跳过（大小与 mtime 都一致） */
        async function isUnchanged(srcPath, destPath, srcStat) {
            try {
                const d = await fsp.lstat(destPath);
                if (d.isSymbolicLink())
                    return false;
                /* 必须是普通文件：目标同名目录/特殊文件大小与 mtime 凑巧一致时不能当“没变”跳过，
                 * 否则备份会漏掉这个条目却仍报告成功。 */
                if (!d.isFile())
                    return false;
                /* 【只比大小与 mtime，不比内容哈希】哈希要完整读两个文件，
                 * 时间开销和直接复制差不多，失去了增量的意义。
                 * 大小+mtime 是 rsync 默认的判据，实际够用；
                 * 极少数"内容变了但大小和 mtime 都没变"的情况会漏 —— 这种
                 * 只能靠 --checksum 级别的比对，对备份工具来说不值得。 */
                return d.size === srcStat.size
                    && Math.floor(d.mtimeMs / 1000) === Math.floor(srcStat.mtimeMs / 1000);
            }
            catch (e) {
                return false; // 目标不存在或读不到 → 需要复制
            }
        }
        /** 复制后把目标的时间戳设回源文件的。
         *
         * ============ 锁的是哪个回归 ============
         * 增量靠「dest 的 mtime 与源一致」判断"这个文件没变"。而 fs.copyFile
         * 在 **Windows 上**走 CopyFileW，会连时间戳一起复制；在 **Linux / macOS**
         * 上只写内容，目标 mtime 是"现在"。
         * 于是同一个函数在两边的行为完全不同：
         *   · Windows → 第二次运行能跳过没变的文件（测试 I2 绿）；
         *   · Linux   → 每次都判定"变了"，把整棵树重拷一遍 —— 增量退化成全量，
         *     而且是静默的（进度条照走，只是慢得没道理）。
         * 显式 utimes 让平台差异消失。失败时忽略：个别文件系统（FAT32、
         * 部分网络盘）不支持设置时间戳，那种环境下退回"每次都重拷"也比报错好。 */
        async function keepTimes(destPath, srcStat) {
            try {
                await fsp.utimes(destPath, srcStat.atime, srcStat.mtime);
            }
            catch (e) { /* 不支持时间戳的文件系统：跳过，不影响复制本身 */ }
        }
        async function ensureBackupDir(to) {
            const toLst = await fsp.lstat(to).catch(() => null);
            if (toLst && (toLst.isSymbolicLink() || !toLst.isDirectory()))
                throw new Error('备份目标路径已被占用：' + to);
            try {
                await fsp.mkdir(to, { recursive: true });
            }
            catch (err) {
                throw new Error('无法创建备份目录：' + to + '（' + fsErrText(err) + '）');
            }
        }
        async function readDirEntries(from) {
            try {
                return await fsp.readdir(from, { withFileTypes: true });
            }
            catch (err) {
                throw new Error('无法读取目录：' + from + '（' + fsErrText(err) + '）');
            }
        }
        async function readSourceFileStat(f) {
            return fsp.lstat(f).catch((err) => {
                if (err?.code === 'ENOENT')
                    return null;
                throw new Error('无法读取文件：' + f + '（' + fsErrText(err) + '）');
            });
        }
        async function copyIncrementalFile(f, t, srcStat) {
            const part = t + '.hehe-part-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
            try {
                await fsp.copyFile(f, part, fs.constants.COPYFILE_EXCL);
                await keepTimes(part, srcStat);
                await fsp.rename(part, t);
                updated++;
            }
            catch (err) {
                /* EEXIST 说明撞上的不是本次创建的文件，不能删；其它失败清理本轮临时件。 */
                const code = err?.code;
                if (code !== 'EEXIST')
                    await fsp.rm(part, { force: true }).catch(() => { });
                throw err;
            }
        }
        async function copyRegularFile(f, t, srcStat, incrementalMode) {
            try {
                if (incrementalMode)
                    await copyIncrementalFile(f, t, srcStat);
                else {
                    await fsp.copyFile(f, t);
                    await keepTimes(t, srcStat);
                }
                const st = await fsp.stat(t).catch(() => null);
                if (st) {
                    bytes += st.size;
                    copied++;
                }
            }
            catch (err) {
                throw new Error('复制失败：' + f + '（' + fsErrText(err) + '）');
            }
        }
        function emitBackupProgress() {
            const now = Date.now();
            if (now - lastEmit <= 300)
                return;
            lastEmit = now;
            if (typeof hk.onProgress !== 'function')
                return;
            try {
                hk.onProgress({ copied, bytes, skippedUnchanged, updated });
            }
            catch (err2) { }
        }
        async function walk(from, to) {
            await ensureBackupDir(to);
            const entries = await readDirEntries(from);
            for (const ent of entries) {
                if (typeof hk.cancel === 'function' && hk.cancel())
                    throw new Error('已取消');
                const f = path.join(from, ent.name);
                const t = path.join(to, ent.name);
                /* 符号链接一律跳过并计数；非普通文件单独计数。 */
                if (ent.isSymbolicLink()) {
                    skippedLinks++;
                    continue;
                }
                if (ent.isDirectory()) {
                    await walk(f, t);
                    continue;
                }
                if (!ent.isFile()) {
                    skippedSpecial++;
                    continue;
                }
                const srcStat = await readSourceFileStat(f);
                if (!srcStat || !srcStat.isFile()) {
                    skippedSpecial++;
                    continue;
                }
                if (incremental && await isUnchanged(f, t, srcStat)) {
                    skippedUnchanged++;
                    copied++;
                    continue;
                }
                await copyRegularFile(f, t, srcStat, incremental);
                emitBackupProgress();
            }
        }
        function destChanged(now, old) {
            return !now || !now.isDirectory() || now.dev !== old.dev || now.ino !== old.ino || now.mtimeMs !== old.mtimeMs;
        }
        async function moveDestToOld(oldDir) {
            try {
                await fsp.rename(destRoot, oldDir);
            }
            catch (err) {
                const e = err;
                throw new Error('无法替换旧备份（目录可能正被占用）：'
                    + ((e && e.code) || (e && e.message)) + '。旧备份未被改动。');
            }
            const movedLst = await fsp.lstat(oldDir).catch(() => null);
            if (!destChanged(movedLst, destLst))
                return;
            try {
                await fsp.rename(oldDir, destRoot);
            }
            catch (e3) {
                throw new Error('备份期间目标目录被替换且无法恢复，原目录已保全在：' + oldDir);
            }
            throw new Error('备份期间目标目录被替换或修改，已中止，未覆盖：' + destRoot);
        }
        async function rollbackOldAfterRenameFail(hadDest, oldDir, err) {
            if (!hadDest)
                return;
            try {
                await fsp.rename(oldDir, destRoot);
            }
            catch (e3) {
                const detail = err?.message || err;
                throw Object.assign(new Error('新备份未能就位，且旧备份无法改回原名。旧备份已保全在：'
                    + oldDir + '（请手动改回原名；原始错误：' + detail + '）'), { code: 'BACKUP_ROLLBACK_FAILED' });
            }
        }
        async function cleanupOldSnapshot(oldDir) {
            const oldLst = await fsp.lstat(oldDir).catch(() => null);
            try {
                if (oldLst && oldLst.isSymbolicLink())
                    await fsp.unlink(oldDir);
                else
                    await fsp.rm(oldDir, { recursive: true, force: true });
            }
            catch (err) {
                oldDirLeft = oldDir;
                console.warn('[backup] 旧快照未能删除，已保留（下次备份开始时会重试）：'
                    + oldDir + '（' + fsErrText(err) + '）');
            }
        }
        async function finalizeFullSwap() {
            /* 全量：旧目录改名让位 → 新目录上位 → 删旧目录，避免先删后改名的毁数据窗口。 */
            const oldDir = destRoot + '.hehe-old-' + stamp;
            const hadDest = !!destLst;
            if (!hadDest && await fsp.lstat(destRoot).catch(() => null))
                throw new Error('备份期间目标位置出现了新文件/目录，已中止，未覆盖：' + destRoot);
            if (hadDest) {
                const nowDest = await fsp.lstat(destRoot).catch(() => null);
                if (destChanged(nowDest, destLst))
                    throw new Error('备份期间目标目录被替换或修改，已中止，未覆盖：' + destRoot);
                await moveDestToOld(oldDir);
            }
            try {
                await fsp.rename(tmpDir, destRoot);
            }
            catch (err) {
                await rollbackOldAfterRenameFail(hadDest, oldDir, err);
                throw err;
            }
            if (hadDest)
                await cleanupOldSnapshot(oldDir);
        }
        let failedCode = null;
        try {
            await walk(src, writeRoot);
            if (isCanceled())
                throw new Error('已取消');
            if (writeRoot === tmpDir)
                await finalizeFullSwap();
            /* 增量：writeRoot 就是 destRoot，文件已经就位，不需要改名 */
        }
        catch (err) {
            failed = errorText(err);
            failedCode = err?.code || null;
            /* 全量失败要删掉 tmp；增量失败不能删 destRoot（里面是上次完整备份与本次已成功文件）。 */
            if (writeRoot === tmpDir) {
                await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => { });
            }
        }
        if (failed) {
            locks.delete(destKey);
            const outErr = Object.assign(new Error(failed), failedCode ? { code: failedCode } : {});
            throw outErr;
        }
        locks.delete(destKey);
        return {
            ok: true, src, dest: destRoot, copied, bytes, skippedLinks, skippedSpecial,
            incremental, skippedUnchanged, updated, oldDirLeft,
        };
    }
    /* 【第三个参数 incremental】true 时在已有备份上叠加，只复制变化的文件。
     * 默认 false（全量）—— 全量"失败不留半套"的语义更可信，所以不是默认值。 */
    handle(CH.FS.COPY_TREE, async (e, srcDir, destDir, incremental) => {
        const id = 'bak' + nextJobSeq();
        const cancelRef = { canceled: false };
        jobs.set(id, { cancel: () => { cancelRef.canceled = true; } });
        setLatestCancelable(() => { cancelRef.canceled = true; });
        /* 【用显式 hooks 对象，不给函数挂属性】
         * 挂属性虽然能跑，但 tsc 认不到、多任务并发时也是隐患
         * （_cancel 是函数级共享状态，两个备份同时跑会互相覆盖）。 */
        const hooks = {
            cancel: () => cancelRef.canceled,
            onProgress: (p) => {
                try {
                    send('job:progress', { id, kind: 'backup', files: p.copied, size: p.bytes });
                }
                catch (err) { }
            },
            incremental: incremental === true,
        };
        try {
            /* 【开头先发一条 0 进度】渲染层拿不到 job id（它只从事件里认领），
             * 而 copyTree 的首个 onProgress 要等**扫描完**才来 —— 大目录要几十秒。
             * 这期间用户点「停止」时页面还没认领到 id，杀不掉任务，界面却已经
             * 写着「已停止」。所以这里先发一条空进度，让页面立刻认领。 */
            try {
                send('job:progress', { id, kind: 'backup', files: 0, size: 0 });
            }
            catch (err) { }
            const r = await copyTree(srcDir, destDir, hooks);
            return Object.assign({ id }, r);
        }
        finally {
            jobs.delete(id);
        }
    });
    return { copyTree };
};
