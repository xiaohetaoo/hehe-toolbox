/* 「本应用自己产出的文件」域：fs:own-delete / fs:own-rename。 */

import path = require('path');
import fs = require('fs');
import { CHANNELS } from '../lib/channels';

const fsp = fs.promises;

interface PathProblem { code: string; reason: string }
interface PathGuardLike {
  checkFileName(name: unknown): PathProblem | null;
  checkOverwritable(dest: unknown): PathProblem | null;
  err(code: string, message: string, advice?: string): Error;
}
interface OwnFilesLike {
  isOwn(p: string, opts: unknown): boolean;
  forget(p: string): void;
  mark(p: string): void;
}
interface OwnFilesDeps {
  handle: (channel: string, listener: (...args: unknown[]) => unknown) => void;
  pathGuard: PathGuardLike;
  ownFiles: OwnFilesLike;
  ownFileOpts: () => unknown;
}

export = function register(ctx: OwnFilesDeps): void {
  const { handle, pathGuard, ownFiles, ownFileOpts } = ctx;

  handle(CHANNELS.FS.OWN_DELETE, async (_e: unknown, p: unknown, recursive?: unknown) => {
    if (typeof p !== 'string' || !p.trim()) throw new Error('缺少路径');
    if (!ownFiles.isOwn(p, ownFileOpts())) throw new Error('只能删除本应用自己生成的文件');
    const st = await fsp.stat(p).catch(() => null);
    if (!st) { ownFiles.forget(p); return true; }
    if (st.isDirectory() && !recursive) throw new Error('目标是目录，需要 recursive=true');
    await fsp.rm(p, { recursive: !!recursive, force: true });
    ownFiles.forget(p);
    return true;
  });

  handle(CHANNELS.FS.OWN_RENAME, async (_e: unknown, from: unknown, to: unknown) => {
    if (typeof from !== 'string' || !from.trim() || typeof to !== 'string' || !to.trim()) throw new Error('缺少重命名路径');
    if (!ownFiles.isOwn(from, ownFileOpts())) throw new Error('只能重命名本应用自己生成的文件');
    const rf = path.resolve(from), rt = path.resolve(to);
    if (rf === rt) return true;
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