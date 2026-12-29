import fs = require('fs');
import path = require('path');
import childProcess = require('child_process');
import guard = require('./archive-guard');

interface DirEntryLike {
  name: string;
  isSymbolicLink(): boolean;
  isDirectory(): boolean;
  isFile(): boolean;
}

interface ChildLike {
  stdout: { on(event: 'data', cb: (chunk: unknown) => void): unknown };
  stderr: { on(event: 'data', cb: (chunk: unknown) => void): unknown };
  once(event: 'error', cb: (error: Error) => void): unknown;
  once(event: 'close', cb: (code: number | null) => void): unknown;
  kill(signal?: string): unknown;
}

export interface ExtractOptions {
  root: string;
  limits?: Partial<guard.ArchiveLimits>;
  timeout?: number;
  pollMs?: number;
  spawnImpl?: (bin: string, args: readonly string[], opts: { windowsHide: boolean }) => ChildLike;
}

async function safeLstat(file: string): Promise<fs.Stats | null> {
  try { return await fs.promises.lstat(file); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; }
}

async function readOutputDir(dir: string, allowMissingRoot: boolean): Promise<DirEntryLike[] | null> {
  try {
    return await fs.promises.readdir(dir, { withFileTypes: true });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT' && allowMissingRoot) return null;
    throw e;
  }
}

async function readEntrySize(file: string, dir: string, entry: DirEntryLike, depth: number, cap: guard.ArchiveLimits, state: { count: number; total: number }, pending: Array<[string, number]>): Promise<void> {
  if (entry.isSymbolicLink()) throw guard.err('SYMLINK', '拒绝解压链接条目');
  if (entry.isDirectory()) { pending.push([file, depth + 1]); return; }
  const stat = await safeLstat(file);
  if (!stat) return;
  if (!stat.isFile()) throw guard.err('SPECIAL_ENTRY', '拒绝解压特殊条目');
  state.total += stat.size;
  if (stat.size > cap.maxEntryBytes || state.total > cap.maxTotalBytes) throw guard.err('TOO_LARGE', '实际解压数据超过安全上限，已停止解压');
}

export async function checkOutput(root: string, limits: Partial<guard.ArchiveLimits> = {}, opts: { allowMissingRoot?: boolean } = {}): Promise<{ bytes: number; entries: number }> {
  const allowMissingRoot = !!(opts && opts.allowMissingRoot);
  const cap: guard.ArchiveLimits = { ...guard.DEFAULT_LIMITS, ...limits };
  const pending: Array<[string, number]> = [[root, 0]];
  const state = { count: 0, total: 0 };
  while (pending.length) {
    const item = pending.pop();
    if (!item) break;
    const [dir, depth] = item;
    if (depth > cap.maxDepth) throw guard.err('TOO_DEEP', '解压目录层级超过上限');
    const entries = await readOutputDir(dir, allowMissingRoot);
    if (!entries) continue;
    for (const entry of entries) {
      state.count++;
      if (state.count > cap.maxEntries) throw guard.err('TOO_MANY_ENTRIES', '实际解压条目数超过上限');
      await readEntrySize(path.join(dir, entry.name), dir, entry, depth, cap, state, pending);
    }
  }
  return { bytes: state.total, entries: state.count };
}

export function extractLimited(bin: string, args: readonly string[], options: ExtractOptions): Promise<{ code: number | null; stdout: string; stderr: string }> {
  const { root, limits, timeout = 600000, pollMs = 100, spawnImpl = childProcess.spawn as unknown as ExtractOptions['spawnImpl'] } = options;
  return new Promise((resolve, reject) => {
    let child: ChildLike;
    try {
      child = (spawnImpl as NonNullable<ExtractOptions['spawnImpl']>)(bin, args, { windowsHide: true });
    } catch (e) {
      reject(e);
      return;
    }
    let failure: Error | null = null, stdout = '', stderr = '', closed = false, checking = false;
    let currentCheck: Promise<void> = Promise.resolve();
    const stop = (error: Error): void => {
      if (failure) return;
      failure = error;
      try { child.kill('SIGKILL'); } catch (e) {}
    };
    const interval = setInterval(() => {
      if (checking || closed) return;
      checking = true;
      currentCheck = checkOutput(root, limits, { allowMissingRoot: true }).then(() => {}, stop).finally(() => { checking = false; });
    }, pollMs);
    const deadline = setTimeout(() => stop(guard.err('TIMEOUT', '解压超时，已停止')), timeout);
    child.stdout.on('data', (data) => { stdout = (stdout + String(data)).slice(-16000); });
    child.stderr.on('data', (data) => { stderr = (stderr + String(data)).slice(-16000); });
    child.once('error', (error) => {
      failure = error;
      try { child.kill('SIGKILL'); } catch (e) {}
      clearInterval(interval); clearTimeout(deadline);
      reject(error);
    });
    child.once('close', async (code) => {
      closed = true; clearInterval(interval); clearTimeout(deadline);
      try {
        await currentCheck;
        if (failure) throw failure;
        if (code === 0) await checkOutput(root, limits);
        resolve({ code, stdout, stderr });
      } catch (e) { reject(e); }
    });
  });
}