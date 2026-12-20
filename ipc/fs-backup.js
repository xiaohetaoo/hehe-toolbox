'use strict';
/* 定时备份域：fs:copy-tree 与可复用的 copyTree。
 *
 * 从 ipc/fs-ops.js 搬出，避免文件读写域继续膨胀。copyTree 仍只有这一份实现：
 * 手动备份（本模块 handler）与定时备份（scheduler 通过 fs-ops 反向导出）共用。
 */
const CH = require('../lib/channels').CHANNELS;

module.exports = function register(deps) {
  const {
    handle, jobs, send, setLatestCancelable, nextJobSeq,
    fs, fsp, path, pathGuard, normalizeRootForScan,
  } = deps;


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
    const src = normalizeRootForScan(srcDir); const destRoot = normalizeRootForScan(destDir);
    if (pathGuard.isProtectedForModify(destRoot).protected) throw new Error('目标位置受系统保护，不能作为备份位置');
    /* 目标必须是真实目录或不存在；文件/链接会被“旧目录让位”替换掉。 */
    const destLst = await fsp.lstat(destRoot).catch(() => null); if (destLst && (destLst.isSymbolicLink() || !destLst.isDirectory())) throw new Error('备份目标必须是目录（或尚不存在的新目录），当前路径不是目录：' + destRoot);
    const rel = path.relative(src, destRoot); // 空串同一目录；`..backup` 仍在源内，父目录只有 `..`/`..\`。
    if (!rel) throw new Error('源目录与目标目录不能是同一个');
    if (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel)) throw new Error('目标目录不能放在源目录里面（会导致无限递归）');
    if (src.startsWith(destRoot.replace(/[\\/]+$/, '') + path.sep)) throw new Error('源目录不能放在目标目录里面（会连带替换掉源目录）');
    const relReal = path.relative(pathGuard.resolveReal(src), pathGuard.resolveReal(destRoot));
    if (!relReal || (relReal !== '..' && !relReal.startsWith('..' + path.sep) && !path.isAbsolute(relReal))) throw new Error('目标目录不能放在源目录里面（或经链接指回源目录）');
    if (pathGuard.resolveReal(src).startsWith(pathGuard.resolveReal(destRoot).replace(/[\\/]+$/, '') + path.sep)) throw new Error('源目录不能放在目标目录里面（或经链接指回源目录）');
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
    let destExists = false;
    if (incremental) {
      /* lstat 而不是 stat：目标若是指向用户目录的 junction，stat 会把它当普通目录，copyFile 直接写进链接目标，覆盖同名文件；链接按「不存在」处理，走 tmp + 整体替换。 */
      try { const d = await fsp.lstat(destRoot); destExists = d.isDirectory() && !d.isSymbolicLink(); } catch (e) { destExists = false; }
    }

    /* 【随机段必须补齐 5 位】Math.random().toString(36).slice(2, 7) 在极小概率下
     * 只有 1–4 位（如 0.5 → "i"），而 lib/temp-names.js 的白名单要求恰好 5 位，
     * 于是这种残留永远匹配不上「清理临时文件」。补零后形态恒定。 */
    const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 17) + '-' + (Math.random().toString(36) + '00000').slice(2, 7); /* 残留/并发同毫秒不撞名 */
    const tmpDir = destRoot + '.hehe-bak-' + stamp;
    /* 增量的写入根就是 destRoot；全量先写 tmp */
    const writeRoot = (incremental && destExists) ? destRoot : tmpDir; if (writeRoot === tmpDir && await fsp.lstat(tmpDir).catch(() => null)) throw new Error('临时备份目录已存在，请稍后重试：' + tmpDir); /* 临时目录若是旧残留/链接，mkdir recursive 会直接复用或跟进链接，必须拒绝 */
    /* 【同一目标必须互斥】增量直接往 destRoot 里写，且临时名固定为 `<文件>.hehe-part`：
     * 两个任务同时跑（定时备份刚好触发 + 用户手动点了一次）会互相 `rm(part)` /
     * `rename(part)`，结果是其中一个整轮报「复制失败」并留下半截 .hehe-part。
     * 全量有 destRoot 的 dev/ino/mtime 校验会安全中止，增量没有 —— 所以按目标加锁。
     * 锁放在上面那句 throw 之后：此后唯一的抛错出口是 failed（已释放）与 return。
     * **新增出口时必须同样释放，否则该目标会被永久锁死。**
     * 【为什么用 typeof 兜底】scripts/test-backup-*.js 会把 copyTree 的函数体单独抽出来
     * new Function 执行（只注入 fsp/path/normalizeRootForScan/pathGuard），模块级的
     * activeCopyTrees 不在那个作用域里 —— 直接引用会 ReferenceError，12 条用例全红。
     * typeof 对未声明标识符不抛错，测试里退化成「每次调用一把新锁」（并发保护不生效，
     * 但那两套测试本来就串行跑），主进程里用的仍是模块级那把共享锁。 */
    const locks = typeof activeCopyTrees !== 'undefined' ? activeCopyTrees : new Set();
    const destKey = destRoot.toLowerCase();
    if (locks.has(destKey)) throw new Error('该备份目标正在备份中，请等待完成或先停止当前任务：' + destRoot);
    locks.add(destKey);
    let copied = 0, bytes = 0, skippedLinks = 0, skippedSpecial = 0, lastEmit = 0, failed = null, oldDirLeft = null;
    /* 【底层 errno 要翻成中文】界面直接收到 "EPERM: operation not permitted,
     * mkdir 'D:\Backup\照片'" 时用户不知道该怎么办。只翻译已知码，未知码保留原文
     * （原文里至少有 code，便于排查）。定义在函数体内，与 copyTree 一起被
     * scripts/test-backup-*.js 的 new Function 抽取执行。 */
    function fsErrText(err) {
      const code = err && err.code;
      if (code === 'EACCES' || code === 'EPERM') return '没有权限写入';
      if (code === 'ENOSPC') return '磁盘空间不足';
      if (code === 'ENOENT') return '路径不存在';
      if (code === 'EBUSY') return '文件被占用';
      if (code === 'EROFS') return '目标磁盘是只读的';
      if (code === 'EISDIR') return '目标是一个目录';
      if (code === 'ENOTDIR') return '路径中有一段不是目录';
      if (code === 'EEXIST') return '同名文件已存在';
      if (code === 'EMFILE' || code === 'ENFILE') return '文件句柄不足，请稍后重试';
      return code || (err && err.message) || String(err);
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
          if (!e.name.startsWith(prefix)) continue;
          /* 【不能只按前缀删】用户完全可能在备份目录旁边放一个
           * 「照片.hehe-old-personal」这样的目录；旧实现会把它当成
           * 本程序的残留递归删掉。只有本程序生成的时间戳+随机段形态
           * （17 位数字-5 位 base36）且确实是目录（不是链接）才允许清。 */
          const suffix = e.name.slice(prefix.length);
          if (!/^\d{17}-[a-z0-9]{5}$/.test(suffix)) continue;
          if (!e.isDirectory() || e.isSymbolicLink()) continue;
          await fsp.rm(path.join(parent, e.name), { recursive: true, force: true }).catch(() => {});
        }
      } catch (e) { /* 上级目录不可读：跳过，不影响本次备份 */ }
    }
    await sweepOldSnapshots();
    /* 增量专有计数：跳过了多少"没变"的文件、更新了多少"变了"的文件 */
    let skippedUnchanged = 0, updated = 0;

    /** 判断目标文件是否可以跳过（大小与 mtime 都一致） */
    async function isUnchanged(srcPath, destPath, srcStat) {
      try {
        const d = await fsp.lstat(destPath); if (d.isSymbolicLink()) return false;
        /* 必须是普通文件：目标同名目录/特殊文件大小与 mtime 凑巧一致时不能当“没变”跳过，
         * 否则备份会漏掉这个条目却仍报告成功。 */
        if (!d.isFile()) return false;
        /* 【只比大小与 mtime，不比内容哈希】哈希要完整读两个文件，
         * 时间开销和直接复制差不多，失去了增量的意义。
         * 大小+mtime 是 rsync 默认的判据，实际够用；
         * 极少数"内容变了但大小和 mtime 都没变"的情况会漏 —— 这种
         * 只能靠 --checksum 级别的比对，对备份工具来说不值得。 */
        return d.size === srcStat.size
          && Math.floor(d.mtimeMs / 1000) === Math.floor(srcStat.mtimeMs / 1000);
      } catch (e) {
        return false;   // 目标不存在或读不到 → 需要复制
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
      } catch (e) { /* 不支持时间戳的文件系统：跳过，不影响复制本身 */ }
    }

    async function walk(from, to) {
      const toLst = await fsp.lstat(to).catch(() => null); if (toLst && (toLst.isSymbolicLink() || !toLst.isDirectory())) throw new Error('备份目标路径已被占用：' + to);
      try { await fsp.mkdir(to, { recursive: true }); }
      catch (err) { throw new Error('无法创建备份目录：' + to + '（' + fsErrText(err) + '）'); }
      let entries;
      try { entries = await fsp.readdir(from, { withFileTypes: true }); }
      catch (err) { throw new Error('无法读取目录：' + from + '（' + fsErrText(err) + '）'); }
      for (const ent of entries) {
        if (typeof hk.cancel === 'function' && hk.cancel()) throw new Error('已取消');
        const f = path.join(from, ent.name);
        const t = path.join(to, ent.name);
        /* 【符号链接一律跳过并计数】链接可能指向目录外，跟进去会备份到
         * 不相干的东西；跳过并如实报告"有 N 个链接没备"，比静默跟随安全。 */
        if (ent.isSymbolicLink()) { skippedLinks++; continue; }
        if (ent.isDirectory()) { await walk(f, t); continue; }
        /* 【非普通文件单独计数】原来和符号链接共用 skippedLinks，结果界面写
         * 「跳过 3 个链接」而实际是两个设备文件 + 一个链接，用户按文案去排查
         * 会找错方向。 */
        if (!ent.isFile()) { skippedSpecial++; continue; }

        const srcStat = await fsp.lstat(f).catch((err) => {
          /* 源文件在 readdir 之后消失：按跳过处理（文件已经不在了）。
           * 权限/占用/IO 错误不能跟着算「特殊文件」静默跳过 —— 那会产出一份
           * 看起来成功、实际少了文件的备份。 */
          if (err && err.code === 'ENOENT') return null;
          throw new Error('无法读取文件：' + f + '（' + fsErrText(err) + '）');
        });
        if (!srcStat || !srcStat.isFile()) { skippedSpecial++; continue; }

        /* 增量：没变就跳过 */
        if (incremental && await isUnchanged(f, t, srcStat)) {
          skippedUnchanged++;
          copied++;
          continue;
        }

        try {
          if (incremental) {
            /* 先写唯一临时名再改名：单个文件不会留半截。
             * 不能固定叫 `<文件>.hehe-part`：目标目录里若恰好有用户自己
             * 同名的 `.hehe-part` 文件，先 rm 再写会把它永久删掉。 */
            const part = t + '.hehe-part-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
            try {
              await fsp.copyFile(f, part, fs.constants.COPYFILE_EXCL);
              await keepTimes(part, srcStat);
              await fsp.rename(part, t);
            } catch (err) {
              /* EEXIST 说明撞上的不是本次创建的文件，不能删；其它失败清理本轮临时件。 */
              if (!err || err.code !== 'EEXIST') await fsp.rm(part, { force: true }).catch(() => {});
              throw err;
            }
            updated++;
          } else {
            await fsp.copyFile(f, t);
            await keepTimes(t, srcStat);
          }
          const st = await fsp.stat(t).catch(() => null);
          if (st) { bytes += st.size; copied++; }
        } catch (err) {
          /* 【单个文件失败就整体失败】备份的意义是"完整"，少一个文件就不该
           * 报告成功。 */
          throw new Error('复制失败：' + f + '（' + fsErrText(err) + '）');
        }
        const now = Date.now();
        if (now - lastEmit > 300) {
          lastEmit = now;
          if (typeof hk.onProgress === 'function') {
            try { hk.onProgress({ copied, bytes, skippedUnchanged, updated }); } catch (err2) {}
          }
        }
      }
    }
    try {
      await walk(src, writeRoot); if (typeof hk.cancel === 'function' && hk.cancel()) throw new Error('已取消');
      if (writeRoot === tmpDir) {
        /* ============ 全量：三步换位，不能"先删后改名" ============
         * 原实现是 `rm(destRoot) → rename(tmpDir, destRoot)`。看着干净，
         * 实际有两个毁数据的窗口：① rm 失败被 `.catch(() => {})` 吞掉（目录里有被占用的文件时，
         * Windows 会留下一半已删的目录），随后 rename 因为目标非空而失败；
         *   ② 失败分支（下面 catch）会把**刚复制好的 tmpDir 删掉**。
         * 合起来：用户的旧备份被删残、新备份也被删 —— 一次清理不掉的占用就能让"备份"变成"两份都没了"。
         * 现在改成"旧目录改名让位 → 新目录上位 → 删旧目录"。 */
        const oldDir = destRoot + '.hehe-old-' + stamp;
        const hadDest = !!destLst; /* 用开始时的存在性：结束时再 stat 会把复制期间新出现的目录当旧备份删掉 */
        if (!hadDest && await fsp.lstat(destRoot).catch(() => null)) throw new Error('备份期间目标位置出现了新文件/目录，已中止，未覆盖：' + destRoot);
        if (hadDest) {
          const nowDest = await fsp.lstat(destRoot).catch(() => null);
          if (!nowDest || !nowDest.isDirectory() || nowDest.dev !== destLst.dev || nowDest.ino !== destLst.ino || nowDest.mtimeMs !== destLst.mtimeMs) throw new Error('备份期间目标目录被替换或修改，已中止，未覆盖：' + destRoot);
          try {
            await fsp.rename(destRoot, oldDir);
          } catch (err) {
            throw new Error('无法替换旧备份（目录可能正被占用）：'
              + (err.code || err.message) + '。旧备份未被改动。');
          }
          const movedLst = await fsp.lstat(oldDir).catch(() => null); if (!movedLst || !movedLst.isDirectory() || movedLst.dev !== destLst.dev || movedLst.ino !== destLst.ino || movedLst.mtimeMs !== destLst.mtimeMs) { try { await fsp.rename(oldDir, destRoot); } catch (e3) { throw new Error('备份期间目标目录被替换且无法恢复，原目录已保全在：' + oldDir); } throw new Error('备份期间目标目录被替换或修改，已中止，未覆盖：' + destRoot); }
        }
        try {
          await fsp.rename(tmpDir, destRoot);
        } catch (err) {
          /* 新目录没上位：把旧目录改回原名，保证"看到的还是原来那份"。
           * 回滚也可能失败（旧目录被杀软/索引器占用），此时旧备份仍在
           * .hehe-old-* 下，但按原路径看不到。不能只把 rename 的原始错误
           * 抛给用户 —— 必须给出 oldDir，否则用户会以为旧备份已经没了。 */
          if (hadDest) {
            try {
              await fsp.rename(oldDir, destRoot);
            } catch (e3) {
              const e = /** @type {Error & {code?:string}} */ (new Error(
                '新备份未能就位，且旧备份无法改回原名。旧备份已保全在：'
                + oldDir + '（请手动改回原名；原始错误：' + (err && err.message || err) + '）'));
              e.code = 'BACKUP_ROLLBACK_FAILED';
              throw e;
            }
          }
          throw err;
        }
        if (hadDest) {
          const oldLst = await fsp.lstat(oldDir).catch(() => null);
          /* 【删不掉要留证据，不能静默吞掉】原来这里是 .catch(() => {})：
           * 旧快照（用户的整份旧备份）删不掉时留下 <dest>.hehe-old-<ts>，
           * 磁盘空间缓慢泄漏，用户完全不知道。现在记 oldDirLeft 随结果返回，
           * 界面提示「旧备份未能删除」，下次备份开始时会重试（sweepOldSnapshots）。 */
          try {
            if (oldLst && oldLst.isSymbolicLink()) await fsp.unlink(oldDir); /* 旧目录是链接时只删链接，不递归目标 */
            else await fsp.rm(oldDir, { recursive: true, force: true });
          } catch (err) {
            oldDirLeft = oldDir;
            console.warn('[backup] 旧快照未能删除，已保留（下次备份开始时会重试）：'
              + oldDir + '（' + fsErrText(err) + '）');
          }
        }
      }
      /* 增量：writeRoot 就是 destRoot，文件已经就位，不需要改名 */
    } catch (err) {
      failed = (err && err.message) || String(err);
      /* 全量失败要删掉 tmp；增量失败**不能删 destRoot** ——
       * 那里面是上一次的完整备份，加上这次已成功的部分文件。 */
      if (writeRoot === tmpDir) {
        await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
      }
    }
    if (failed) { locks.delete(destKey); throw new Error(failed); }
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
        try { send('job:progress', { id, kind: 'backup', files: p.copied, size: p.bytes }); } catch (err) {}
      },
      incremental: incremental === true,
    };
    try {
      /* 【开头先发一条 0 进度】渲染层拿不到 job id（它只从事件里认领），
       * 而 copyTree 的首个 onProgress 要等**扫描完**才来 —— 大目录要几十秒。
       * 这期间用户点「停止」时页面还没认领到 id，杀不掉任务，界面却已经
       * 写着「已停止」。所以这里先发一条空进度，让页面立刻认领。 */
      try { send('job:progress', { id, kind: 'backup', files: 0, size: 0 }); } catch (err) {}
      const r = await copyTree(srcDir, destDir, hooks);
      return Object.assign({ id }, r);
    } finally {
      jobs.delete(id);
    }
  });

  return { copyTree };
};
