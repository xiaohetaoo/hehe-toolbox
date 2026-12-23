/* ZIP 解压共享实现：主线程与 zip-worker 共用同一套条目校验、排他建文件与
 * 失败回滚逻辑，避免两处实现漂移。不依赖 Electron，文件系统能力由调用方注入。 */
import path = require('path');

export interface ZipEntryLike {
  entryName: string;
  isDirectory: boolean;
  header: { size?: number };
  getData(): Buffer;
}

interface FspLike {
  mkdir(p: string, opts: { recursive: boolean }): Promise<unknown>;
  open(p: string, flags: string): Promise<{ writeFile(data: Buffer): Promise<void>; close(): Promise<void> }>;
  rm(p: string, opts: { force: boolean }): Promise<unknown>;
  rmdir(p: string): Promise<unknown>;
  access(p: string): Promise<unknown>;
}

interface PathGuardLike {
  resolveInside(dir: string, rel: string): string;
  ensureDirectoryInsideTracked(outDir: string, rel: string, createdDirs: string[]): Promise<string>;
}

interface ArchiveGuardLike {
  normalizeName(n: string): string;
}

interface FsLike {
  existsSync(p: string): boolean;
}

export interface ZipExtractContext {
  archiveGuard: ArchiveGuardLike;
  dirFor: (rel: string) => Promise<string>;
  writtenPaths: string[];
  createdDirs: string[];
  uniqueTarget: (dir: string, name: string) => Promise<string>;
  fsp: FspLike;
}

export interface ZipExtractContextOpts {
  outDir: string;
  fs: FsLike;
  fsp: FspLike;
  pathGuard: PathGuardLike;
  archiveGuard: ArchiveGuardLike;
  uniqueTarget: (dir: string, name: string) => Promise<string>;
}

async function pathExists(fsp: FspLike, p: string): Promise<boolean> {
  try { await fsp.access(p); return true; } catch (e) { return false; }
}

/** 与主线程 uniqueTarget 同口径的排他命名实现，供 worker 线程使用。 */
export function makeUniqueTarget(pathGuard: PathGuardLike, fsp: FspLike): (dir: string, name: string) => Promise<string> {
  return async function uniqueTarget(dir: string, name: string): Promise<string> {
    const base = pathGuard.resolveInside(dir, name);
    if (!(await pathExists(fsp, base))) return base;
    const parent = path.dirname(base);
    const ext = path.extname(base);
    const stem = path.basename(base, ext);
    for (let i = 1; i < 10000; i++) {
      const cand = path.join(parent, `${stem}(${i})${ext}`);
      if (!(await pathExists(fsp, cand))) return cand;
    }
    throw new Error('无法生成不重名的目标路径');
  };
}

export async function createZipExtractContext(opts: ZipExtractContextOpts): Promise<ZipExtractContext> {
  const { outDir, fs, fsp, pathGuard, archiveGuard, uniqueTarget } = opts;
  const existed = fs.existsSync(outDir);
  await fsp.mkdir(outDir, { recursive: true });
  const createdDirs: string[] = [];
  if (!existed) createdDirs.push(path.resolve(outDir));
  const dirFor = (rel: string): Promise<string> => pathGuard.ensureDirectoryInsideTracked(outDir, rel, createdDirs);
  return { archiveGuard, dirFor, writtenPaths: [], createdDirs, uniqueTarget, fsp };
}

async function openExclusiveExtractFile(
  ctx: ZipExtractContext,
  parentAbs: string,
  name: string,
): Promise<{ file: Awaited<ReturnType<FspLike['open']>>; target: string }> {
  let target = '';
  let file: Awaited<ReturnType<FspLike['open']>> | null = null;
  let attempts = 0;
  let candidateName = path.basename(name);
  while (!file && attempts < 10000) {
    target = await ctx.uniqueTarget(parentAbs, candidateName);
    try {
      file = await ctx.fsp.open(target, 'wx');
    } catch (e) {
      if ((e as { code?: string }).code !== 'EEXIST') throw e;
      const ext = path.extname(name);
      const stem = path.basename(name, ext);
      candidateName = `${stem}(${++attempts})${ext}`;
    }
  }
  if (!file) throw new Error('无法创建不重名的解压文件：' + name);
  return { file, target };
}

async function extractZipEntry(ctx: ZipExtractContext, en: ZipEntryLike): Promise<number> {
  const name = ctx.archiveGuard.normalizeName(en.entryName);
  if (!name || name === '.' || name === './') return 0;
  if (en.isDirectory) { await ctx.dirFor(name); return 0; }
  const parentAbs = await ctx.dirFor(path.dirname(name) || '.');
  const data = en.getData();
  if (data.length !== en.header.size) throw new Error('解压数据大小与条目声明不一致：' + name);
  const opened = await openExclusiveExtractFile(ctx, parentAbs, name);
  ctx.writtenPaths.push(opened.target);
  try { await opened.file.writeFile(data); }
  finally { await opened.file.close(); }
  return 1;
}

export async function extractZipEntries(ctx: ZipExtractContext, entries: ZipEntryLike[]): Promise<number> {
  let written = 0;
  for (const en of entries) written += await extractZipEntry(ctx, en);
  return written;
}

export async function rollbackZipExtract(ctx: ZipExtractContext): Promise<void> {
  for (const p of ctx.writtenPaths) {
    try { await ctx.fsp.rm(p, { force: true }); } catch (e) { /* 清理尽量继续 */ }
  }
  for (let i = ctx.createdDirs.length - 1; i >= 0; i--) {
    try { await ctx.fsp.rmdir(ctx.createdDirs[i]); } catch (e) { /* 非空或已删除 */ }
  }
}