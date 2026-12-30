/* 设计说明与历史注记见 docs/dev-notes/ipc-fs-ops.md */

type Rec = Record<string, unknown>;
type Group = Record<string, string>;
interface ChannelsLike { FS: Group; SHELL: Group; ZIP: Group }
interface Cancellable { canceled: boolean }
interface JobLike { cancel: () => void; label?: string }
interface PathGuardLike {
  isProtectedForModify(p: string): { protected: boolean; reason?: string };
  isProtectedOutputDir(p: unknown): { protected: boolean; reason?: string };
  isDriveRelativePath(p: string): boolean;
  err(code: string, reason: string, hint?: string): Error;
  checkFileName(name: string): { code: string; reason: string } | null;
  checkDeletable(p: string, recursive: boolean): { code: string; reason: string } | null;
  checkOverwritable(p: string): { code: string; reason: string } | null;
  canonical(p: string): string;
  resolveInside(dir: string, rel: string): string;
  ensureDirectoryInsideTracked(outDir: string, rel: string, createdDirs: string[]): Promise<string>;
}
interface TempNamesLike { cryptTmp(outPath: string): string; tempPathFor(outPath: string, tag: string): string }
interface FsOpsLike { uniquePath(p: string): Promise<string>; tempPathFor(outPath: string, tag: string): string }
interface ArchiveGuardLike {
  normalizeName(n: string): string;
  inspectEntries(raw: unknown[]): { ok: boolean; [k: string]: unknown };
}
interface ZipLargeLike {
  compressIfNeeded(o: { paths: string[]; outZip: string; fsp: FspLike; path: PathLike; tempNames: TempNamesLike }): Promise<unknown>;
  extractInWorker?(o: { zipPath: string; outDir: string }): Promise<{ outDir: string; entries: number; engine?: string } | null>;
}
interface ZipExtractCtxLike {
  writtenPaths: string[];
  createdDirs: string[];
}
interface ZipExtractModuleLike {
  createZipExtractContext(o: {
    outDir: string;
    fs: typeof import('fs');
    fsp: FspLike;
    pathGuard: PathGuardLike;
    archiveGuard: ArchiveGuardLike;
    uniqueTarget: (dir: string, name: string) => Promise<string>;
  }): Promise<ZipExtractCtxLike>;
  extractZipEntries(ctx: ZipExtractCtxLike, entries: AdmZipEntry[]): Promise<number>;
  rollbackZipExtract(ctx: ZipExtractCtxLike): Promise<void>;
}
interface AdmZipEntry {
  entryName: string;
  isDirectory: boolean;
  header: { size?: number; compressedSize?: number };
  getData(): Buffer;
}
interface AdmZipInstance {
  getEntries(): AdmZipEntry[];
  addLocalFolderPromise(p: string, o: { zipPath: string }): Promise<void>;
  addLocalFileAsync(o: { localPath: string; zipPath: string; zipName: string }, cb: (err: Error | null, done?: boolean) => void): void;
  writeZipPromise(path: string): Promise<void>;
}
type AdmZipCtor = new (file?: string) => AdmZipInstance;
type FspLike = typeof import('fs').promises;
type PathLike = typeof import('path');
interface ShellLike {
  openPath(p: string): Promise<string>;
  openExternal(u: string): Promise<void>;
  showItemInFolder(p: string): void;
}
interface FileKindLike { kindOf(p: string, opts: { isDir: boolean }): { unsafeDefault?: boolean; risk?: string } }
interface WalkItemDir { type: 'dir'; path: string; depth: number }
interface WalkItemFile { type: 'file'; path: string; size: number; depth: number }
type WalkItem = WalkItemDir | WalkItemFile;
interface WalkOpts { _cancelRef?: Cancellable; maxDepth?: unknown }
interface DirChild { name: string; path: string; isDir: boolean; size: number; files: number; mtime: number; sizeTruncated?: boolean }
type DirSizeFn = (p: string) => Promise<{ size: number; files: number; truncated?: boolean }>;
interface DirEntry { name: string; path: string; isDir: boolean; isLink: boolean; size: number; mtime: number }
interface JunkCand {
  id: string; label: string; path: string;
  ownOnly?: boolean; pattern?: RegExp; filePattern?: RegExp; depth?: number;
  defaultOff?: boolean; needsAdmin?: boolean; hint?: string;
}
interface FsOpsDeps {
  handle: (channel: string, listener: (...args: never[]) => unknown) => void;
  send: (channel: string, data?: unknown) => void;
  jobs: Map<string, JobLike>;
  fmtErr: (e: unknown) => string;
  setLatestCancelable: (fn: () => void) => void;
  fs: typeof import('fs');
  fsp: FspLike;
  path: PathLike;
  os: typeof import('os');
  crypto: typeof import('crypto');
  shell: ShellLike;
  AdmZip?: AdmZipCtor | null;
  pathGuard: PathGuardLike;
  tempNames: TempNamesLike;
  fsOps: FsOpsLike;
  archiveGuard: ArchiveGuardLike;
  uniqueTarget: (dir: string, name: string) => Promise<string>;
  isOwnTempName: (name: string) => boolean;
  zipLarge?: ZipLargeLike;
}
interface FsOpsCtx { nextJobSeq(): number }
const lazyRequire = require('../lib/lazy-require');
const CH = (require('../lib/channels') as { CHANNELS: ChannelsLike }).CHANNELS;
const { withFlow } = require('../lib/flow-state') as { withFlow: (name: string, fn: (flow: { dispatch: (event: string) => { ok: boolean }; can: (event: string) => boolean }) => Promise<Rec | { outDir: string; entries: number }>) => Promise<Rec | { outDir: string; entries: number }> };
const { makeUniqueZipEntryName } = require('../lib/zip-entry-names') as { makeUniqueZipEntryName: () => { uniqEntryDir: (base: string) => string; uniqueFileName: (base: string) => string } };
const FileKind = require('../lib/file-kind') as FileKindLike;
/* 祖先体积聚合独立成文件：见 lib/scan-tree-agg.js 头部说明（M3 巨型文件棘轮）。 */
/* fs-ops 不再直接做 scan-tree 聚合，聚合由 lib/scan-tree-run 与 worker 共用 lib/scan-tree-agg。 */
const { statSizes, statEach } = require('../lib/stat-batch') as {
  statSizes: (fsp: FspLike, paths: string[], concurrency?: number, shouldStop?: () => boolean) => Promise<Map<string, number>>;
  statEach: (fsp: FspLike, paths: string[], concurrency?: number, shouldStop?: () => boolean) => Promise<Map<string, { size: number; mtimeMs: number } | null>>;
};
const { buildDirEntries } = require('../lib/dir-entries') as {
  buildDirEntries: (entries: import('fs').Dirent[], fulls: string[], stats: Map<string, { size: number; mtimeMs: number } | null>) => DirEntry[];
};
const fsExists = require('../lib/fs-exists') as { exists(fsp: FspLike, p: string): Promise<boolean> };
const zipExtract = require('../lib/zip-extract') as ZipExtractModuleLike;

export = function register(ctx: FsOpsCtx, deps: FsOpsDeps) {
  const {
    handle, send, jobs, fmtErr, setLatestCancelable,
    fs, fsp, path, os, crypto, shell,
    AdmZip, pathGuard, tempNames, fsOps, archiveGuard,
    uniqueTarget, isOwnTempName, zipLarge,
  } = deps;

  /* 定时备份独立成模块；这里只负责把共享能力注入并取回 copyTree。 */
  const backupIpc = require('./fs-backup')({
    handle, jobs, send, setLatestCancelable,
    nextJobSeq: () => ctx.nextJobSeq(),
    fs, fsp, path, pathGuard,
    normalizeRootForScan,
  });
  const { copyTree } = backupIpc;

  /* ======================= 以下为逐字搬来的实现 ======================= */
/* ================= IPC: fs ================= */
const TEXT_LIMIT = 8 * 1024 * 1024, BIN_LIMIT = 64 * 1024 * 1024;
function decodeTextFileBuffer(buf: Buffer): { content: string; encoding: string } {
  if (buf.length >= 2 && buf[0] === 0xFF && buf[1] === 0xFE) {
    try { return { content: new TextDecoder('utf-16le').decode(buf.subarray(2)), encoding: 'utf16le' }; } catch (err) {}
  }
  if (buf.length >= 2 && buf[0] === 0xFE && buf[1] === 0xFF) {
    try { return { content: new TextDecoder('utf-16be').decode(buf.subarray(2)), encoding: 'utf16be' }; } catch (err) {}
  }
  const body = (buf.length >= 3 && buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) ? buf.subarray(3) : buf;
  let content = body.toString('utf8');
  if (content.includes('\uFFFD')) {
    try { content = new TextDecoder('gbk').decode(body); return { content, encoding: 'gbk' }; } catch (err) {}
  }
  return { content, encoding: 'utf8' };
}

handle(CH.FS.READ_TEXT, async (e: unknown, p: string) => {
  const st = await fsp.stat(p);
  if (st.size > TEXT_LIMIT) throw new Error('文件超过 8MB，请使用文本分批读取或文件处理工具');
  const decoded = decodeTextFileBuffer(await fsp.readFile(p));
  return { content: decoded.content, size: st.size, encoding: decoded.encoding };
});
// 写文件（覆盖式）的原子替换实现见 lib/atomic-write.js。
// 这里只负责把注入的 fsp/pathGuard/tempNames 交给它，避免巨型文件继续变长。
const createAtomicWrite = require('../lib/atomic-write');
const writeFileAtomic = createAtomicWrite({ fsp, path, crypto, pathGuard, tempNames });
handle(CH.FS.WRITE_TEXT, async (e: unknown, p: string, content: string | Buffer) => { await writeFileAtomic(p, content, 'utf8'); return true; });
handle(CH.FS.READ_FILE_B64, async (e: unknown, p: string, maxBytes?: unknown) => {
  const st = await fsp.stat(p);
  if (st.size > BIN_LIMIT) throw new Error('文件超过 64MB 限制');
  const want = Number(maxBytes);
  const head = Number.isFinite(want) && want > 0 ? Math.min(Math.floor(want), st.size) : 0;
  if (!head || head >= st.size) {
    return { b64: (await fsp.readFile(p)).toString('base64'), size: st.size };
  }
  const fh = await fsp.open(p, 'r');
  try {
    const buf = Buffer.alloc(head);
    const { bytesRead } = await fh.read(buf, 0, head, 0);
    return { b64: buf.subarray(0, bytesRead).toString('base64'), size: st.size };
  } finally {
    await fh.close();
  }
});
/* v0.12.5：按字节区间读文件（大 PDF 分片预览）。不整读大文件，单次上限 4MB。 */
const READ_RANGE_LIMIT = 4 * 1024 * 1024;
handle(CH.FS.READ_RANGE, async (e: unknown, p: unknown, start: unknown, length: unknown) => {
  if (typeof p !== 'string' || !p.trim()) throw new Error('缺少路径');
  const st = await fsp.stat(p);
  if (!st.isFile()) throw new Error('只能读取文件');
  const s = Math.max(0, Math.floor(Number(start) || 0));
  const want = Math.floor(Number(length) || 0);
  if (!Number.isFinite(want) || want <= 0) throw new Error('读取长度必须为正数');
  if (want > READ_RANGE_LIMIT) throw new Error('单次读取不能超过 4MB');
  if (s >= st.size) return { b64: '', size: st.size, start: s, bytesRead: 0 };
  const n = Math.min(want, st.size - s);
  const fh = await fsp.open(p, 'r');
  try {
    const buf = Buffer.alloc(n);
    const { bytesRead } = await fh.read(buf, 0, n, s);
    return { b64: buf.subarray(0, bytesRead).toString('base64'), size: st.size, start: s, bytesRead };
  } finally {
    await fh.close();
  }
});
handle(CH.FS.WRITE_FILE_B64, async (e: unknown, p: string, b64: unknown) => {
  if (typeof b64 !== 'string') {
    throw new Error('写入内容无效：需要 base64 字符串，实际收到 ' + (b64 === null ? 'null' : typeof b64));
  }
  if (!b64) throw new Error('写入内容为空：转换没有产出数据（画布或源文件过大、编码失败时会这样）');
  await writeFileAtomic(p, Buffer.from(b64, 'base64'));
  return true;
});
handle(CH.FS.STAT, async (e: unknown, p: string) => { const st = await fsp.stat(p); return { size: st.size, mtime: st.mtimeMs, isDir: st.isDirectory() }; });
handle(CH.FS.STAT_MULTI, async (e: unknown, paths: unknown) => {
  const list: string[] = Array.isArray(paths) ? paths as string[] : [];
  const MAX_STAT_BATCH = 2000;
  if (list.length > MAX_STAT_BATCH) {
    throw new Error('批量查询文件信息一次最多 ' + MAX_STAT_BATCH + ' 个，收到 ' + list.length + ' 个');
  }
  const CONCURRENCY = 8;
  const out: Array<{ size: number; mtime: number; isDir: boolean } | null> = new Array(list.length).fill(null);
  let idx = 0;
  async function worker(): Promise<void> {
    while (true) {
      const i = idx++;
      if (i >= list.length) return;
      try {
        const st = await fsp.stat(list[i]);
        out[i] = { size: st.size, mtime: st.mtimeMs, isDir: st.isDirectory() };
      } catch (err) {
        out[i] = null; // 不存在/无权限：只影响这一项
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, list.length || 1) }, worker));
  return out;
});
handle(CH.FS.EXISTS, async (e: unknown, p: string) => fsExists.exists(fsp, p));
handle(CH.FS.LIST, async (e: unknown, p: string) => {
  const names = await fsp.readdir(p, { withFileTypes: true });
  const fulls = names.map((d) => path.join(p, d.name));
  const out = buildDirEntries(names, fulls, await statEach(fsp, fulls));
  out.sort((a, b) => ((b.isDir ? 1 : 0) - (a.isDir ? 1 : 0)) || a.name.localeCompare(b.name, 'zh'));
  return out;
});
handle(CH.FS.MKDIR, async (e: unknown, p: unknown) => {
  if (typeof p !== 'string' || !p.trim()) throw new Error('缺少目录路径');
  const prot = pathGuard.isProtectedOutputDir(p);
  if (prot.protected) {
    throw new Error('该位置受系统保护，不能创建目录：' + (prot.reason || p));
  }
  await fsp.mkdir(p, { recursive: true });
  return true;
});
// Unix 的 rename() 目标存在就覆盖，Windows 上 Node 也照这个语义走：
// 批量改名/改后缀撞上已存在的同名文件时，会把别人的文件悄无声息地抹掉。
// 这里默认拒绝覆盖（overwrite 需显式传 true），把“静默毁文件”变成可见的错误。
handle(CH.FS.RENAME, async (e: unknown, from: unknown, to: unknown, overwrite?: unknown) => {
  if (typeof from !== 'string' || !from.trim() || typeof to !== 'string' || !to.trim()) throw new Error('缺少重命名路径');
  for (const [label, raw] of [['源路径', from], ['目标路径', to]] as Array<[string, string]>) {
    if (pathGuard.isDriveRelativePath(raw.trim())) {
      throw pathGuard.err('DRIVE_RELATIVE', label + '是盘符相对路径（如 D:foo），含义不明确，请使用 D:\\... 这样的完整路径');
    }
  }
  const rf = path.resolve(from), rt = path.resolve(to);
  if (rf === rt) return true;
  if (path.dirname(rf).toLowerCase() !== path.dirname(rt).toLowerCase()) {
    throw new Error('重命名只允许在同一目录内修改文件名，不能移动到其它目录：' + to);
  }
  const renameNameBad = pathGuard.checkFileName(path.basename(rt));
  if (renameNameBad) throw pathGuard.err(renameNameBad.code, renameNameBad.reason);
  const srcGuard = pathGuard.checkDeletable(rf, false);
  if (srcGuard) throw pathGuard.err(srcGuard.code, srcGuard.reason, '请换一个源路径（不要指向系统目录或盘符根）');
  const guard = pathGuard.checkOverwritable(rt);
  if (guard) {
    throw pathGuard.err(guard.code, guard.reason, '请换一个目标路径（不要指向系统目录或盘符根）');
  }
  if (rf.toLowerCase() === rt.toLowerCase()) {
    await fsp.rename(rf, rt);
    return true;
  }
  if (!overwrite && fs.existsSync(rt)) {
    throw new Error('目标文件已存在，为避免覆盖已拒绝：' + rt);
  }
  await fsp.rename(rf, rt);
  return true;
});
// 删除文件/目录。路径来自渲染层，必须设闸门：
//   - 递归删除整个磁盘根目录、系统关键目录、用户主目录 -> 直接拒绝
//   - 非递归删除单个文件时，仍然要挡住关键目录里的文件
// 原实现是 fsp.rm(p, {recursive, force:true}) 裸调用，
// 配合高危开关「文件删除」一旦开启，构造路径就能删掉 C:\Users 或整个 C 盘。
handle(CH.FS.DELETE, async (e: unknown, p: string, recursive: boolean) => {
  const bad = pathGuard.checkDeletable(p, recursive);
  if (bad) throw pathGuard.err(bad.code, bad.reason, '如确需删除该路径，请手动在资源管理器中操作');
  await fsp.rm(p, { recursive: !!recursive, force: true });
  return true;
});
handle(CH.FS.OPEN_PATH, async (e: unknown, p: unknown, opts?: unknown) => {
  if (typeof p !== 'string' || !p.trim() || !path.isAbsolute(p)) throw new Error('需要绝对路径');
  const allowUnsafe = !!(opts && (opts as { allowUnsafe?: unknown }).allowUnsafe === true);
  if (!allowUnsafe) {
    let isDir = false;
    try { isDir = (await fsp.lstat(p)).isDirectory(); } catch (err) { /* 不存在时交给 shell 给出更具体的错误 */ }
    const kind = FileKind.kindOf(p, { isDir });
    if (kind.unsafeDefault || kind.risk === 'script') {
      throw new Error('这是代码或脚本文件，系统默认打开可能直接执行；请用编辑器或「快捷启动」明确打开');
    }
  }
  const err = await shell.openPath(p);
  if (err) throw new Error(err);
  return true;
});
handle(CH.FS.SHOW_ITEM, (e: unknown, p: unknown) => { if (typeof p !== 'string' || !p.trim() || !path.isAbsolute(p.trim())) throw new Error('需要绝对路径'); shell.showItemInFolder(p.trim()); return true; });
// 只允许 http/https：shell.openExternal 会把任意协议交给系统处理，
// file:// 能直接打开本地文件，smb:// / ms-msdt: 等还能被系统协议处理器放大成提权或 RCE 链。
handle(CH.SHELL.OPEN_URL, async (e: unknown, url: unknown) => {
  const s = String(url || '').trim();
  let u: URL;
  try { u = new URL(s); } catch (err) { throw new Error('网址格式不正确'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('只允许打开 http/https 网址');
  await shell.openExternal(u.toString());
  return true;
});
handle(CH.FS.UNIQUE_PATH, async (e: unknown, p: string) => fsOps.uniquePath(p));

/* recursive walk with cancel + progress */
async function walkDir(root: string, opts: WalkOpts | null | undefined, onItem?: (item: WalkItem) => unknown): Promise<{ dirs: number; files: number; total: number }> {
  const cancel = opts && opts._cancelRef;
  const maxDepthRaw = Number(opts && opts.maxDepth);
  const maxDepth = Number.isFinite(maxDepthRaw) ? Math.max(0, Math.floor(maxDepthRaw)) : 64;
  let dirs = 0, files = 0, total = 0;
  const canceled = () => (cancel ? cancel.canceled : false);
  async function rec(dir: string, depth: number, isRoot: boolean): Promise<void> {
    if (canceled()) return;
    if (depth > maxDepth) return;
    let entries: import('fs').Dirent[];
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); }
    catch (err) {
      /* 子目录读不了可以跳过；根目录不存在/无权读取必须抛给调用方，
       * 否则内容搜索与查重会把「路径打错/盘拔了」当成「扫完了，0 结果」。 */
      if (isRoot) throw err;
      return;
    }
    const sizes = await statSizes(fsp, entries.filter((d) => !d.isSymbolicLink() && d.isFile()).map((d) => path.join(dir, d.name)), undefined, canceled);
    if (canceled()) return;
    for (const d of entries) {
      if (canceled()) return;
      const full = path.join(dir, d.name);
      if (d.isSymbolicLink()) continue;
      if (d.isDirectory()) {
        dirs++;
        if (onItem) await onItem({ type: 'dir', path: full, depth });
        await rec(full, depth + 1, false);
      } else if (d.isFile()) {
        const size = sizes.get(full) || 0;
        files++; total += size;
        if (onItem) await onItem({ type: 'file', path: full, size, depth });
      }
    }
  }
  await rec(root, 0, true);
  return { dirs, files, total };
}

/* disk/tree analysis job */
handle(CH.FS.SCAN_TREE, async (e: unknown, root: unknown, opts: Rec = {}) => {
  opts = opts || {};
  const scanRoot = normalizeRootForScan(root);
  const rawDepth = Number(opts.maxDepth);
  const maxDepth = Number.isFinite(rawDepth) ? Math.max(0, Math.floor(rawDepth)) : 64;
  const id = 'scan' + ctx.nextJobSeq();
  type ScanCancel = { canceled: boolean; worker: { terminate(): Promise<number> } | null };
  const cancelRef: ScanCancel = { canceled: false, worker: null };
  const cancel = () => { cancelRef.canceled = true; const w = cancelRef.worker; if (w) { try { void w.terminate(); } catch (err) {} } };
  jobs.set(id, { cancel });
  setLatestCancelable(cancel);
  const { runScanTree } = require('../lib/scan-tree-run') as {
    runScanTree: (deps: { root: string; maxDepth: number; id: string; cancelRef: ScanCancel; send: (ch: string, payload: unknown) => void }) => Promise<{ totalSize: number; files: number; dirCount: number; topFiles: Array<{ path: string; size: number }>; topDirs: Array<{ path: string; size: number }> }>;
  };
  try {
    const r = await runScanTree({ root: scanRoot, maxDepth, id, cancelRef, send });
    if (cancelRef.canceled) throw new Error('已取消');
    return { id, root: scanRoot, totalSize: r.totalSize, files: r.files, dirCount: r.dirCount, topFiles: r.topFiles, topDirs: r.topDirs };
  } finally { jobs.delete(id); }
});

async function describeDirChild(abs: string, ent: import('fs').Dirent, dirSizeFast: DirSizeFn): Promise<DirChild | null> {
  const full = path.join(abs, ent.name);
  let size = 0, n = 0, isDir = false, mtime = 0, trunc = false;
  try {
    if (ent.isDirectory()) {
      isDir = true;
      const r = await dirSizeFast(full);
      size = r.size; n = r.files; trunc = !!r.truncated;
      try { const st = await fsp.stat(full); mtime = st.mtimeMs || 0; } catch (err) {}
    } else if (ent.isFile()) {
      const st = await fsp.stat(full);
      size = st.size; n = 1; mtime = st.mtimeMs || 0;
    } else {
      return null;
    }
  } catch (err) { return null; }
  const child: DirChild = { name: ent.name, path: full, isDir, size, files: n, mtime };
  if (trunc) child.sizeTruncated = true;
  return child;
}

handle(CH.FS.DIR_CHILDREN, async (e: unknown, dir: unknown, opts: Rec = {}) => {
  const abs = normalizeRootForScan(dir);
  const id = 'dirscan' + ctx.nextJobSeq();
  const cancelRef: Cancellable = { canceled: false };
  jobs.set(id, { cancel: () => { cancelRef.canceled = true; } });
  setLatestCancelable(() => { cancelRef.canceled = true; });
  const limit = Math.min(500, Math.max(1, Number(opts && opts.limit) || 200));
  let children: DirChild[] = [];
  let files = 0, totalSize = 0, lastEmit = 0;
  let volume: { total: number; free: number } | null = null;
  try {
    const st = await fsp.statfs(abs);
    volume = { total: Number(st.bsize) * Number(st.blocks), free: Number(st.bsize) * Number(st.bavail) };
  } catch (err) { volume = null; }
  try {
    let entries: import('fs').Dirent[];
    try { entries = await fsp.readdir(abs, { withFileTypes: true }); }
    catch (err) { throw new Error('无法读取目录（可能没有权限）：' + abs + '（' + (err as { code?: string }).code + '）'); }
    for (const ent of entries) {
      if (cancelRef.canceled) break;
      const child = await describeDirChild(abs, ent, dirSizeFast);
      if (!child) continue;
      files += child.files; totalSize += child.size;
      children.push(child);
      const now = Date.now();
      if (now - lastEmit > 200) {
        lastEmit = now;
        try { send('job:progress', { id, kind: 'dirscan', files, size: totalSize }); } catch (err) {}
      }
    }
  } finally { jobs.delete(id); }
  if (cancelRef.canceled) throw new Error('已取消');
  children.sort((a, b) => b.size - a.size);
  const truncated = children.length > limit;
  if (truncated) children = children.slice(0, limit);
  return { id, dir: abs, parent: path.dirname(abs), totalSize, files, children, truncated, volume };
});

/* 扫描用的根路径归一：绝对化 + 去尾随分隔符（盘符根本身保留 'X:\' 形态）。 */
function normalizeRootForScan(root: unknown): string {
  if (typeof root !== 'string' || !root.trim()) throw new Error('扫描根目录不能为空');
  const rawRoot = root.trim();
  if (/^[A-Za-z]:(?![\\/])/.test(rawRoot)) throw new Error('盘符相对路径有歧义，请使用 D:\\... 这样的完整路径');
  let s = path.resolve(rawRoot);
  const volRoot = path.parse(s).root;
  if (s.length > volRoot.length && /[\\/]$/.test(s)) s = s.slice(0, -1);
  return s;
}

/* empty dirs */
handle(CH.FS.SCAN_EMPTY_DIRS, async (e: unknown, root: unknown) => {
  const scanRoot = normalizeRootForScan(root);
  const id = 'empty' + ctx.nextJobSeq();
  const cancelRef: Cancellable = { canceled: false };
  jobs.set(id, { cancel: () => { cancelRef.canceled = true; } });
  setLatestCancelable(() => { cancelRef.canceled = true; });
  const empty: Array<{ path: string; depth: number }> = [];
  const isScanRoot = (p: string): boolean => path.resolve(p) === scanRoot;
  async function rec(dir: string, depth: number): Promise<boolean> {
    if (cancelRef.canceled) return false;
    let entries: import('fs').Dirent[];
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch (err) { return false; }
    if (entries.length === 0) {
      if (!isScanRoot(dir)) empty.push({ path: dir, depth });
      return true;
    }
    let hasFile = false;
    for (const d of entries) {
      const full = path.join(dir, d.name);
      if (d.isSymbolicLink()) { hasFile = true; continue; }
      if (d.isDirectory()) { const childEmpty = await rec(full, depth + 1); if (!childEmpty) hasFile = true; }
      else hasFile = true;
    }
    if (!hasFile && !cancelRef.canceled && !isScanRoot(dir)) { empty.push({ path: dir, depth }); return true; }
    return false;
  }
  try { await rec(scanRoot, 0); } finally { jobs.delete(id); }
  if (cancelRef.canceled) throw new Error('已取消');
  empty.sort((a, b) => b.depth - a.depth);
  return { dirs: empty };
});
handle(CH.FS.DELETE_EMPTY, async (e: unknown, dirs: unknown) => {
  let deleted = 0; const errors: string[] = [];
  if (!Array.isArray(dirs)) return { deleted: 0, errors: ['参数必须是路径数组'] };
  for (const p of dirs as unknown[]) { // deepest first (caller sorts)
    if (typeof p !== 'string' || !p.trim()) {
      errors.push(`非法参数：${typeof p === 'object' ? JSON.stringify(p) : String(p)}（路径必须是字符串）`);
      continue;
    }
    // 闸门：不允许删系统关键目录 / 盘符根 / 用户主目录本身
    const bad = pathGuard.checkDeletable(p, false);
    if (bad) { errors.push(`${p}: ${bad.reason}`); continue; }
    try {
      if (typeof fsp.rmdir === 'function') {
        await fsp.rmdir(p);
      } else {
        // 降级：先读目录，确认确实是空的再删（绝不用 recursive:true）
        const ents = await fsp.readdir(p);
        if (ents.length !== 0) throw new Error('目录非空，跳过');
        await fsp.rm(p); // recursive 默认为 false，只删这个空目录
      }
      deleted++;
    } catch (err) { if ((err as { code?: string }).code !== 'ENOENT') errors.push(`${p}: ${fmtErr(err)}`); }
  }
  return { deleted, errors };
});

/* junk scan：目录体积统计已抽到 lib/dir-size.js（同一套口径 + 同层并发 stat）。 */
const dirSizeFast: DirSizeFn = require('../lib/dir-size').makeDirSize({ fsp, path });
/* @@companion */



/* zip */
handle(CH.ZIP.COMPRESS, async (e: unknown, paths: unknown, outZip: unknown) => {
  async function addZipSource(zip: AdmZipInstance, p: unknown, names: { uniqEntryDir: (base: string) => string; uniqueFileName: (base: string) => string }): Promise<void> {
    if (typeof p !== 'string' || !p.trim()) throw new Error('压缩源路径必须是非空字符串');
    const st = await fsp.stat(p);
    if (st.isDirectory()) {
      await zip.addLocalFolderPromise(p, { zipPath: names.uniqEntryDir(path.basename(p)) });
      return;
    }
    const entryName = names.uniqueFileName(path.basename(p));
    await new Promise<void>((resolve, reject) => {
      zip.addLocalFileAsync({ localPath: p, zipPath: '', zipName: entryName }, (err, done) => {
        if (err) return reject(err);
        if (done === false) return reject(new Error('无法读取要压缩的文件：' + p));
        resolve();
      });
    });
  }

  if (!Array.isArray(paths) || !paths.length) throw new Error('请选择要压缩的文件或文件夹');
  if (typeof outZip !== 'string' || !outZip.trim()) throw new Error('压缩输出路径不能为空');
  const bad = pathGuard.checkOverwritable(outZip);
  if (bad) throw pathGuard.err(bad.code, bad.reason);
  const outNameBad = pathGuard.checkFileName(path.basename(outZip));
  if (outNameBad) throw pathGuard.err(outNameBad.code, outNameBad.reason);
  if (fs.existsSync(outZip)) throw new Error('输出文件已存在，为避免覆盖已拒绝：' + outZip);
  const largeZip = await zipLarge!.compressIfNeeded({ paths: paths as string[], outZip, fsp, path, tempNames });
  if (largeZip) return largeZip;
  const zip: AdmZipInstance = new (AdmZip || lazyRequire('adm-zip'))();
  const names = makeUniqueZipEntryName();
  for (const p of paths as unknown[]) await addZipSource(zip, p, names);
  if (!zip.getEntries().length) throw new Error('没有可压缩的文件');
  const zipTmp = tempNames.tempPathFor(outZip, 'ziptmp');
  try {
    await zip.writeZipPromise(zipTmp).catch((err: unknown) => {
      throw err instanceof Error ? err : new Error(typeof err === 'string' ? err : '压缩失败');
    });
    if (fs.existsSync(outZip)) throw new Error('输出文件已存在，为避免覆盖已拒绝：' + outZip);
    await fsp.rename(zipTmp, outZip);
  } catch (err) {
    await fsp.rm(zipTmp, { force: true }).catch(() => {});
    throw err;
  }
  return { outZip, size: (await fsp.stat(outZip)).size };
});
handle(CH.ZIP.EXTRACT, async (e: unknown, zipPath: string, outDir: unknown) => withFlow('archive-extract', async (flow) => {
  flow.dispatch('validate');
  if (typeof outDir !== 'string' || !outDir.trim()) throw new Error('解压目标目录不能为空');
  const outProtected = pathGuard.isProtectedForModify(outDir);
  if (outProtected.protected) throw pathGuard.err('PROTECTED_TARGET', '拒绝解压到受保护位置：' + outProtected.reason);
  if (zipLarge && typeof zipLarge.extractInWorker === 'function') {
    flow.dispatch('extract');
    const workerOut = await zipLarge.extractInWorker({ zipPath, outDir });
    if (workerOut) { flow.dispatch('verify'); flow.dispatch('complete'); return workerOut; }
  }
  const zip: AdmZipInstance = new (AdmZip || require('adm-zip'))(zipPath);
  const raw = zip.getEntries().map((en) => ({
    name: en.entryName,
    isDir: en.isDirectory,
    size: en.header && typeof en.header.size === 'number' ? en.header.size : undefined,
    compressedSize: en.header && typeof en.header.compressedSize === 'number' ? en.header.compressedSize : 0,
    isSymlink: false,
    isHardLink: false
  }));
  const verdict = archiveGuard.inspectEntries(raw);
  if (!verdict.ok) throw new Error('压缩包预检未通过');
  flow.dispatch('extract');
  const extractCtx = await zipExtract.createZipExtractContext({ outDir, fs, fsp, pathGuard, archiveGuard, uniqueTarget });
  flow.dispatch('verify');
  try {
    const written = await zipExtract.extractZipEntries(extractCtx, zip.getEntries());
    flow.dispatch('complete');
    return { outDir, entries: written };
  } catch (err) {
    await zipExtract.rollbackZipExtract(extractCtx);
    throw err;
  }
}));
  const { registerFsCrypt } = require('./fs-ops-crypt') as { registerFsCrypt: (api: import('./fs-ops-crypt').FsCryptApi) => void };
  registerFsCrypt({ handle, CH, fs, fsp, path, crypto, jobs, setLatestCancelable, send, ctx, pathGuard, tempNames });
  const { registerFsSplit } = require('./fs-ops-split') as { registerFsSplit: (api: import('./fs-ops-split').FsSplitApi) => void };
  registerFsSplit({ handle, CH, ctx, jobs, setLatestCancelable, pathGuard, fsp, fs, path, send, writeFileAtomic, fsOps });
  const { registerFsJunk } = require('./fs-ops-junk') as { registerFsJunk: (api: import('./fs-ops-junk').FsJunkApi) => void };
  registerFsJunk({ handle, CH, fsp, path, os, pathGuard, dirSizeFast, isOwnTempName, fmtErr });
  const { registerFsDedupe } = require('./fs-ops-dedupe') as { registerFsDedupe: (api: import('./fs-ops-dedupe').FsDedupeApi) => void };
  registerFsDedupe({ handle, CH, fs, fsp, path, crypto, jobs, setLatestCancelable, send, ctx, walkDir, normalizeRootForScan, statSizes });
/* ======================= 定时备份（已搬到 ipc/fs-backup.js） ======================= */
  return {
    writeFileAtomic, dirSizeFast, walkDir, uniqueTarget, isOwnTempName,
    copyTree,
  };
};