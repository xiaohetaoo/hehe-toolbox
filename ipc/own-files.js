'use strict';
/* 「本应用自己产出的文件」域：fs:own-delete / fs:own-rename。
 *
 * 【为什么单独成域】这两个通道的判据（lib/own-files.js）与实现都很小，
 * 但它们是**唯一**不走高危门禁却能删文件的一对通道 —— 判据写错的后果是
 * 「渲染层能删掉用户的东西」，所以单独成文、便于评审。
 *
 * 【从 main.js 搬出来的原因】main.js 有一道「巨型文件不再变长」的棘轮；
 * 这一段约 55 行，与其它域没有状态交叉。
 *
 * 【拆分纪律】与 net-lan / fs-ops / static-server 一致：
 * · handle 必须用注入的那个 —— CAP_GATED_CHANNELS 门禁只在 main.js 的包装层里
 * · 判据本身在 lib/own-files.js，这里只做参数校验与实际删除/改名
 */

const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const CH = require('../lib/channels').CHANNELS;

module.exports = function register(ctx) {
  const { handle, pathGuard, ownFiles, ownFileOpts } = ctx;

  handle(CH.FS.OWN_DELETE, async (e, p, recursive) => {
    if (typeof p !== 'string' || !p.trim()) throw new Error('缺少路径');
    if (!ownFiles.isOwn(p, ownFileOpts())) throw new Error('只能删除本应用自己生成的文件');
    const st = await fsp.stat(p).catch(() => null);
    if (!st) { ownFiles.forget(p); return true; }
    if (st.isDirectory() && !recursive) throw new Error('目标是目录，需要 recursive=true');
    await fsp.rm(p, { recursive: !!recursive, force: true });
    ownFiles.forget(p);
    return true;
  });

  handle(CH.FS.OWN_RENAME, async (e, from, to) => {
    if (typeof from !== 'string' || !from.trim() || typeof to !== 'string' || !to.trim()) throw new Error('缺少重命名路径');
    if (!ownFiles.isOwn(from, ownFileOpts())) throw new Error('只能重命名本应用自己生成的文件');
    const rf = path.resolve(from), rt = path.resolve(to);
    if (rf === rt) return true;
    /* 与 fs:rename 同口径：只能在同目录内改名，且目标要过覆盖闸门 */
    if (path.dirname(rf).toLowerCase() !== path.dirname(rt).toLowerCase()) {
      throw new Error('重命名只允许在同一目录内修改文件名，不能移动到其它目录：' + to);
    }
    const nameBad = pathGuard.checkFileName(path.basename(rt));
    if (nameBad) throw pathGuard.err(nameBad.code, nameBad.reason);
    const guard = pathGuard.checkOverwritable(rt);
    if (guard) throw pathGuard.err(guard.code, guard.reason, '请换一个目标路径（不要指向系统目录或盘符根）');
    if (rf.toLowerCase() !== rt.toLowerCase() && fs.existsSync(to)) {
      throw new Error('目标文件已存在，为避免覆盖已拒绝：' + to);
    }
    await fsp.rename(from, to);
    ownFiles.forget(from);
    ownFiles.mark(to);
    return true;
  });
};
