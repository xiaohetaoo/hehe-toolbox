/* 压缩包 worker：在独立线程执行 ZIP 压缩/解压，避免 adm-zip 的同步压缩与
 * 解压阻塞主进程事件循环。解压的路径守卫、排他写文件与失败回滚复用
 * lib/zip-extract，与主线程保持同一口径。 */
import path = require('path');
import fs = require('fs');
import fsp = require('fs/promises');
import wt = require('worker_threads');
import { createZipExtractContext, extractZipEntries, rollbackZipExtract, makeUniqueTarget } from './zip-extract';

interface ZipEntryHeader {
  size?: number;
  compressedSize?: number;
}
interface ZipEntry {
  entryName: string;
  isDirectory: boolean;
  header: ZipEntryHeader;
  getData(): Buffer;
}
interface ZipInstance {
  getEntries(): ZipEntry[];
  addLocalFolderPromise(p: string, o: { zipPath: string }): Promise<void>;
  addLocalFileAsync(o: { localPath: string; zipPath: string; zipName: string }, cb: (err: Error | null, done?: boolean) => void): void;
  writeZipPromise(p: string): Promise<void>;
}
type ZipCtor = new (file?: string) => ZipInstance;

interface ArchiveGuardLike {
  normalizeName(n: string): string;
  inspectEntries(raw: unknown[]): { ok: boolean; code?: string; reason?: string };
}
interface PathGuardLike {
  resolveInside(dir: string, rel: string): string;
  ensureDirectoryInsideTracked(outDir: string, rel: string, createdDirs: string[]): Promise<string>;
}
interface ZipWorkerData {
  op?: string;
  paths?: string[];
  outZip?: string;
  tmpPath?: string;
  zipPath?: string;
  outDir?: string;
}
interface ZipWorkerResult {
  outZip?: string;
  size?: number;
  outDir?: string;
  entries?: number;
}
interface EntryNamer {
  uniqEntryDir(base: string): string;
  uniqueFileName(base: string): string;
}

const AdmZip = require('adm-zip') as ZipCtor;
const archiveGuard = require('./archive-guard') as ArchiveGuardLike;
const pathGuard = require('./path-guard') as PathGuardLike;
const port = wt.parentPort;
if (!port) throw new Error('zip-worker 必须由 worker_threads 启动');

function dataOf(): ZipWorkerData {
  const raw = wt.workerData as ZipWorkerData | null | undefined;
  return raw && typeof raw === 'object' ? raw : {};
}

function decodeError(err: unknown): { message: string; code?: string } {
  if (err instanceof Error) {
    const raw = Reflect.get(err, 'code');
    const code = typeof raw === 'string' ? raw : undefined;
    return { message: err.message || String(err), code };
  }
  if (typeof err === 'string') return { message: err };
  return { message: String(err) };
}

function makeEntryNamer(): EntryNamer {
  const used = new Set<string>();
  function uniqEntryDir(base: string): string {
    if (!used.has(base.toLowerCase())) { used.add(base.toLowerCase()); return base; }
    for (let i = 1; i < 10000; i++) {
      const cand = `${base}(${i})`;
      if (!used.has(cand.toLowerCase())) { used.add(cand.toLowerCase()); return cand; }
    }
    return base + '(' + Date.now() + ')';
  }
  function uniqueFileName(base: string): string {
    let entryName = base;
    const stem = path.basename(base, path.extname(base));
    const ext = path.extname(base);
    for (let i = 1; used.has(entryName.toLowerCase()); i++) entryName = `${stem}(${i})${ext}`;
    used.add(entryName.toLowerCase());
    return entryName;
  }
  return { uniqEntryDir, uniqueFileName };
}

async function addCompressSource(zip: ZipInstance, p: string, names: EntryNamer): Promise<void> {
  const st = await fsp.stat(p);
  if (st.isDirectory()) {
    await zip.addLocalFolderPromise(p, { zipPath: names.uniqEntryDir(path.basename(p)) });
    return;
  }
  const entryName = names.uniqueFileName(path.basename(p));
  await new Promise<void>((resolve, reject) => {
    zip.addLocalFileAsync({ localPath: p, zipPath: '', zipName: entryName }, (err, done) => {
      if (err) { reject(err); return; }
      if (done === false) { reject(new Error('无法读取要压缩的文件：' + p)); return; }
      resolve();
    });
  });
}

async function writeZipAtomic(zip: ZipInstance, outZip: string, tmpPath: string): Promise<void> {
  try {
    await zip.writeZipPromise(tmpPath).catch((err: unknown) => {
      throw err instanceof Error ? err : new Error(typeof err === 'string' ? err : '压缩失败');
    });
    if (fs.existsSync(outZip)) throw new Error('输出文件已存在，为避免覆盖已拒绝：' + outZip);
    await fsp.rename(tmpPath, outZip);
  } catch (err) {
    await fsp.rm(tmpPath, { force: true }).catch(() => {});
    throw err;
  }
}

async function runCompress(data: ZipWorkerData): Promise<ZipWorkerResult> {
  const paths = Array.isArray(data.paths) ? data.paths.filter((p): p is string => typeof p === 'string' && p.trim().length > 0) : [];
  const outZip = typeof data.outZip === 'string' ? data.outZip : '';
  const tmpPath = typeof data.tmpPath === 'string' ? data.tmpPath : '';
  if (!paths.length) throw new Error('请选择要压缩的文件或文件夹');
  if (!outZip.trim()) throw new Error('压缩输出路径不能为空');
  if (!tmpPath.trim()) throw new Error('压缩临时路径不能为空');
  const zip = new AdmZip();
  const names = makeEntryNamer();
  for (const p of paths) await addCompressSource(zip, p, names);
  if (!zip.getEntries().length) throw new Error('没有可压缩的文件');
  await writeZipAtomic(zip, outZip, tmpPath);
  return { outZip, size: (await fsp.stat(outZip)).size };
}

async function runExtract(data: ZipWorkerData): Promise<ZipWorkerResult> {
  const zipPath = typeof data.zipPath === 'string' ? data.zipPath : '';
  const outDir = typeof data.outDir === 'string' ? data.outDir : '';
  if (!outDir.trim()) throw new Error('解压目录不能为空');
  const zip = new AdmZip(zipPath);
  const raw = zip.getEntries().map((en) => ({
    name: en.entryName,
    isDir: en.isDirectory,
    size: en.header && typeof en.header.size === 'number' ? en.header.size : undefined,
    compressedSize: en.header && typeof en.header.compressedSize === 'number' ? en.header.compressedSize : 0,
    isSymlink: false,
    isHardLink: false,
  }));
  const verdict = archiveGuard.inspectEntries(raw);
  if (!verdict.ok) {
    const err = new Error('压缩包预检未通过');
    if (typeof verdict.code === 'string') throw Object.assign(err, { code: verdict.code });
    throw err;
  }
  const ctx = await createZipExtractContext({
    outDir, fs, fsp, pathGuard, archiveGuard, uniqueTarget: makeUniqueTarget(pathGuard, fsp),
  });
  try {
    const entries = await extractZipEntries(ctx, zip.getEntries());
    return { outDir, entries };
  } catch (err) {
    await rollbackZipExtract(ctx);
    throw err;
  }
}

async function main(): Promise<void> {
  const data = dataOf();
  try {
    const result = data.op === 'compress' ? await runCompress(data) : data.op === 'extract' ? await runExtract(data) : null;
    if (!result) throw new Error('未知的压缩包操作');
    port!.postMessage({ type: 'result', result });
  } catch (err) {
    const d = decodeError(err);
    port!.postMessage({ type: 'error', message: d.message, code: d.code });
  }
}

void main();