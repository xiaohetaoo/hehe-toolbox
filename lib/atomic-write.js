'use strict';
/* 原子写文件。原实现住在 ipc/fs-ops.js 里，抽出来有两个原因：
 *   1) 它是「写用户文件」的核心不变式，独立成模块后可以直接用注入的
 *      fsp 构造 Windows rename 失败/回滚分支，不必启动整个 IPC 注册器；
 *   2) fs-ops.js 已经超过巨型文件棘轮上限，继续在文件内加校验逻辑会
 *      逼着后来的人先拆分再修 bug。
 *
 * 依赖全部由调用方注入，模块本身不 require Electron，也不碰全局状态。
 */
module.exports = function createAtomicWrite({ fsp, path, crypto, pathGuard, tempNames }) {
  // 写文件（覆盖式）。三个风险要挡住：
  //   1) 目标是系统关键目录里的文件 -> 拒绝
  //   2) 写入中途失败会留下半截文件，破坏用户原有内容
  //   3) 替换过程中目标路径出现「空窗期」，此时任何中断都会让原文件彻底消失
  // 做法：写同目录临时文件 -> 原子改名。实测（Node 24 / Windows）fsp.rename 对已存在
  // 目标是**覆盖**语义（libuv 走 MoveFileExW + MOVEFILE_REPLACE_EXISTING），所以下面那句
  // rename 就是最终路径；「原文件先改名备份 -> 新文件上位 -> 删备份」的三段式只在 rename
  // 因共享冲突/权限失败时才会进入（那种情况下把原文件改名通常同样失败），保留它是兜底。
  return async function writeFileAtomic(dest, data, encoding) {
    async function lstatIfExists(p) {
      try { return await fsp.lstat(p); }
      catch (e) {
        if (e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) return null;
        throw e;
      }
    }
    const bad = pathGuard.checkOverwritable(dest);
    if (bad) throw pathGuard.err(bad.code, bad.reason);
    // 目标文件名本身也要过一遍：挡住 NTFS ADS（file.txt:stream）等写进去
    // 却看不见的形态。目前所有调用点传的都是我们自己的文件名，属于纵深防御。
    const nameBad = pathGuard.checkFileName(path.basename(String(dest || '')));
    if (nameBad) throw pathGuard.err(nameBad.code, nameBad.reason);
    const dir = path.dirname(dest);
    await fsp.mkdir(dir, { recursive: true });
    /* 【目标是目录时必须在写之前拒绝】
     * 第四轮审查（纯函数+实测复现）：dest 若是已存在的目录，
     *   fsp.rename(tmp, dest)        → EPERM（文件不能覆盖目录）
     *   fsp.rename(dest, bak)        → **成功**（把用户的目录改成 .hehe-bak-*）
     *   fsp.rename(tmp, dest)        → 成功（原位置多出一个文本文件）
     *   fsp.rm(bak,{force:true})     → EISDIR 失败，被 .catch 吞掉
     * 最后 handler 返回成功 —— 用户的目录被藏成备份、原路径变文件，界面却报成功。
     * 不能把不变式（失败可回滚）建立在调用方的自觉上。 */
    let dstStat = null;
    try {
      dstStat = await fsp.lstat(dest);
      if (dstStat.isDirectory()) {
        throw pathGuard.err('DEST_IS_DIR', '目标是目录，不能写入文件：' + dest, '请换一个文件名');
      }
    } catch (e) {
      if (e && e.code === 'DEST_IS_DIR') throw e;
      /* ENOENT / ENOTDIR 才是「确实没有旧文件」；EACCES / EPERM / EBUSY / IO
       * 错误都必须立刻失败：把「读不到」当成「不存在」，可能在无法核对身份的
       * 情况下直接覆盖同名文件。EPERM 在 Windows 上也可能是 ACL/占用，
       * 不能假设后续 rename 一定能给出更安全的结论。 */
      const code = e && e.code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw e;
    }
    const tag = process.pid + '-' + Date.now() + '-' + crypto.randomBytes(3).toString('hex');
    const tmp = tempNames.writeTmp(dest, tag);
    try {
      if (encoding) await fsp.writeFile(tmp, data, encoding);
      else await fsp.writeFile(tmp, data);
    } catch (err) { await fsp.rm(tmp, { force: true }).catch(() => {}); throw err; }
    try {
      const now = await lstatIfExists(dest); if (!dstStat ? !!now : (!now || now.isDirectory() || now.dev !== dstStat.dev || now.ino !== dstStat.ino || now.size !== dstStat.size || now.mtimeMs !== dstStat.mtimeMs)) { await fsp.rm(tmp, { force: true }).catch(() => {}); throw new Error('写入期间目标位置出现了新文件/目录或被替换，已中止，未覆盖：' + dest); }
      await fsp.rename(tmp, dest);   // POSIX 语义：直接覆盖
      return dest;
    } catch (err) {
      if (!dstStat) { await fsp.rm(tmp, { force: true }).catch(() => {}); throw err; }
      const cur = await lstatIfExists(dest); if (cur && (cur.isDirectory() || cur.dev !== dstStat.dev || cur.ino !== dstStat.ino || cur.size !== dstStat.size || cur.mtimeMs !== dstStat.mtimeMs)) { await fsp.rm(tmp, { force: true }).catch(() => {}); throw new Error('写入期间目标文件被替换或修改，已中止，未覆盖：' + dest); }
      // Windows：目标已存在时 rename 失败。绝不能「先 rm(dest) 再 rename」——
      // 那样中途失败会留下空目录项，原文件永久丢失。
      // 改为把原文件挪到备份名，新文件就位后再删备份。
      const bak = tempNames.writeBak(dest, tag);
      let moved = false;
      try {
        await fsp.rename(dest, bak);
        moved = true;
      } catch (e2) { /* 目标不存在或无法改名，直接尝试下一步 */ }
      /* 【校验与回滚必须放在 rename 的 catch 之外】
       * 这段原来把「改名成功 → 校验 bak 是否还是原文件 → 不一致就回滚」
       * 整个塞在 try 里，外面又有一个空 catch。回滚成功后的「目标已被修改」
       * 异常、以及回滚失败抛出的 ROLLBACK_FAILED，都会被那个 catch 吞掉，
       * 然后继续执行下面的 rename(tmp, dest)：
       *   · 回滚成功时：刚还原的原文件被新内容再次覆盖；
       *   · 回滚失败时：原文件只剩 bak，紧接着 if (moved) rm(bak) 把它删掉。
       * 两种都把用户原文件弄丢，却返回成功。校验逻辑必须自己决定抛不抛。 */
      if (moved) {
        const m = await lstatIfExists(bak);
        if (!m || m.isDirectory() || m.dev !== dstStat.dev || m.ino !== dstStat.ino || m.size !== dstStat.size || m.mtimeMs !== dstStat.mtimeMs) {
          try {
            await fsp.rename(bak, dest);
          } catch (e4) {
            await fsp.rm(tmp, { force: true }).catch(() => {});
            const e = /** @type {Error & {code?:string}} */ (new Error('写入失败且原文件回滚失败。原文件已保全在：' + bak + '（请手动改回原名）'));
            e.code = 'ROLLBACK_FAILED';
            throw e;
          }
          await fsp.rm(tmp, { force: true }).catch(() => {});
          throw new Error('写入期间目标文件被替换或修改，已中止，未覆盖：' + dest);
        }
      }
      try {
        await fsp.rename(tmp, dest);
        if (moved) await fsp.rm(bak, { force: true }).catch(() => {});
        return dest;
      } catch (err2) {
        // 新文件没能就位：把原文件搬回去。若搬回**也失败**，绝不能静默吞掉 ——
        // 原文件还躺在 .hehe-bak-* 隐藏文件里，按原路径找不到，等同于丢失。
        // 必须把备份路径明确告诉用户。
        if (moved) {
          try {
            await fsp.rename(bak, dest);
          } catch (e3) {
            await fsp.rm(tmp, { force: true }).catch(() => {});
            /* code 是本项目 IPC 错误载荷的约定（见 lib/errors.js 的 toPayload），
             * 所以它挂在 Error 上；类型上要显式声明，否则 checkJs 会把
             * 「给原生 Error 加自定义字段」当成缺陷。 */
            const e = /** @type {Error & {code?:string}} */ (
              new Error('写入失败且原文件回滚失败。原文件已保全在：' + bak + '（请手动改回原名）'));
            e.code = 'ROLLBACK_FAILED';
            throw e;
          }
        }
        await fsp.rm(tmp, { force: true }).catch(() => {});
        throw err2;
      }
    }
  };
};