/* 原子写文件：写同目录临时文件 → 校验目标未被替换 → 原子改名；失败时回滚并保留证据。 */

interface StatsLike {
  isDirectory(): boolean;
  dev: number;
  ino: number;
  size: number;
  mtimeMs: number;
}
interface FspLike {
  lstat(p: string): Promise<StatsLike>;
  mkdir(p: string, opts: { recursive: boolean }): Promise<unknown>;
  writeFile(p: string, data: unknown, encoding?: string): Promise<unknown>;
  rm(p: string, opts: { force: boolean }): Promise<unknown>;
  rename(a: string, b: string): Promise<unknown>;
}
interface PathLike {
  basename(p: string): string;
  dirname(p: string): string;
}
interface PathGuardLike {
  checkOverwritable(dest: unknown): { code: string; reason: string } | null;
  checkFileName(name: unknown): { code: string; reason: string } | null;
  err(code: string, message: string, advice?: string): Error;
}
interface TempNamesLike {
  writeTmp(dest: string, tag: string): string;
  writeBak(dest: string, tag: string): string;
}
interface CryptoLike {
  randomBytes(n: number): { toString(enc: string): string };
}
interface CodedError extends Error { code?: string }
interface Deps {
  fsp: FspLike;
  path: PathLike;
  crypto: CryptoLike;
  pathGuard: PathGuardLike;
  tempNames: TempNamesLike;
}

function codeOf(e: unknown): string | undefined {
  if (e && typeof e === 'object' && 'code' in e) {
    const code = (e as { code?: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

function createAtomicWrite({ fsp, path, crypto, pathGuard, tempNames }: Deps): (dest: string, data: unknown, encoding?: string) => Promise<string> {
  return async function writeFileAtomic(dest: string, data: unknown, encoding?: string): Promise<string> {
    async function lstatIfExists(p: string): Promise<StatsLike | null> {
      try { return await fsp.lstat(p); }
      catch (e) {
        const code = codeOf(e);
        if (code === 'ENOENT' || code === 'ENOTDIR') return null;
        throw e;
      }
    }
    const bad = pathGuard.checkOverwritable(dest);
    if (bad) throw pathGuard.err(bad.code, bad.reason);
    const nameBad = pathGuard.checkFileName(path.basename(String(dest || '')));
    if (nameBad) throw pathGuard.err(nameBad.code, nameBad.reason);
    const dir = path.dirname(dest);
    await fsp.mkdir(dir, { recursive: true });
    let dstStat: StatsLike | null = null;
    try {
      dstStat = await fsp.lstat(dest);
      if (dstStat.isDirectory()) {
        throw pathGuard.err('DEST_IS_DIR', '目标是目录，不能写入文件：' + dest, '请换一个文件名');
      }
    } catch (e) {
      if (codeOf(e) === 'DEST_IS_DIR') throw e;
      const code = codeOf(e);
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw e;
      dstStat = null;
    }
    const tag = process.pid + '-' + Date.now() + '-' + crypto.randomBytes(3).toString('hex');
    const tmp = tempNames.writeTmp(dest, tag);
    try {
      if (encoding) await fsp.writeFile(tmp, data, encoding);
      else await fsp.writeFile(tmp, data);
    } catch (err) { await fsp.rm(tmp, { force: true }).catch(() => {}); throw err; }
    try {
      const now = await lstatIfExists(dest);
      const changed = !dstStat
        ? !!now
        : (!now || now.isDirectory() || now.dev !== dstStat.dev || now.ino !== dstStat.ino || now.size !== dstStat.size || now.mtimeMs !== dstStat.mtimeMs);
      if (changed) {
        await fsp.rm(tmp, { force: true }).catch(() => {});
        throw new Error('写入期间目标位置出现了新文件/目录或被替换，已中止，未覆盖：' + dest);
      }
      await fsp.rename(tmp, dest);
      return dest;
    } catch (err) {
      if (!dstStat) { await fsp.rm(tmp, { force: true }).catch(() => {}); throw err; }
      const cur = await lstatIfExists(dest);
      if (cur && (cur.isDirectory() || cur.dev !== dstStat.dev || cur.ino !== dstStat.ino || cur.size !== dstStat.size || cur.mtimeMs !== dstStat.mtimeMs)) {
        await fsp.rm(tmp, { force: true }).catch(() => {});
        throw new Error('写入期间目标文件被替换或修改，已中止，未覆盖：' + dest);
      }
      const bak = tempNames.writeBak(dest, tag);
      let moved = false;
      try {
        await fsp.rename(dest, bak);
        moved = true;
      } catch (e2) { /* 目标不存在或无法改名，直接尝试下一步 */ }
      if (moved) {
        const m = await lstatIfExists(bak);
        if (!m || m.isDirectory() || m.dev !== dstStat.dev || m.ino !== dstStat.ino || m.size !== dstStat.size || m.mtimeMs !== dstStat.mtimeMs) {
          try {
            await fsp.rename(bak, dest);
          } catch (e4) {
            await fsp.rm(tmp, { force: true }).catch(() => {});
            throw Object.assign(new Error('写入失败且原文件回滚失败。原文件已保全在：' + bak + '（请手动改回原名）'), { code: 'ROLLBACK_FAILED' });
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
        if (moved) {
          try {
            await fsp.rename(bak, dest);
          } catch (e3) {
            await fsp.rm(tmp, { force: true }).catch(() => {});
            throw Object.assign(new Error('写入失败且原文件回滚失败。原文件已保全在：' + bak + '（请手动改回原名）'), { code: 'ROLLBACK_FAILED' });
          }
        }
        await fsp.rm(tmp, { force: true }).catch(() => {});
        throw err2;
      }
    }
  };
}

export = createAtomicWrite;