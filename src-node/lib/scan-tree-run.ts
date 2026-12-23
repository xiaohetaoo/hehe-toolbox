/* 目录树扫描执行器：优先 worker_threads，worker 不可用时回退主线程异步遍历。
 * 保持原 fs:scan-tree 的进度字段（id/kind/files/size）、取消语义与结果口径。 */
import path = require('path');

interface ScanResult {
  totalSize: number;
  files: number;
  dirCount: number;
  topFiles: Array<{ path: string; size: number }>;
  topDirs: Array<{ path: string; size: number }>;
}

interface ScanCancelRef {
  canceled: boolean;
  worker: { terminate(): Promise<number> } | null;
}

interface WorkerLike {
  on(ev: 'message', cb: (raw: unknown) => void): unknown;
  on(ev: 'exit', cb: (code: number) => void): unknown;
  on(ev: 'error', cb: (err: Error) => void): unknown;
  terminate(): Promise<number>;
}

interface WorkerThreadsLike {
  Worker: new (file: string, opts: { workerData: unknown }) => WorkerLike;
}

interface RunScanDeps {
  root: string;
  maxDepth: number;
  id: string;
  cancelRef: ScanCancelRef;
  send: (channel: string, payload: unknown) => void;
  useWorker?: boolean;
  onWorker?: (worker: WorkerLike) => void;
}

interface WorkerProgress {
  type: 'progress';
  files: number;
  totalSize: number;
}

interface WorkerResult {
  type: 'result';
  result: ScanResult;
}

interface WorkerError {
  type: 'error';
  message: string;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object';
}

function loadWorkerThreads(): WorkerThreadsLike | null {
  try {
    return require('worker_threads') as WorkerThreadsLike;
  } catch (e) {
    return null;
  }
}

function runInline(
  root: string,
  maxDepth: number,
  id: string,
  cancelRef: ScanCancelRef,
  send: (channel: string, payload: unknown) => void,
): Promise<ScanResult> {
  const fsp = require('fs/promises') as {
    readdir(dir: string, opts: { withFileTypes: true }): Promise<Array<{
      name: string; isSymbolicLink(): boolean; isDirectory(): boolean; isFile(): boolean;
    }>>;
    stat(p: string): Promise<{ size: number }>;
  };
  const agg = require('./scan-tree-agg') as {
    addFileSizeToAncestors: (dirSize: Map<string, number>, root: string, filePath: string, size: number) => void;
  };
  const dirSize = new Map<string, number>();
  const topFiles: Array<{ path: string; size: number }> = [];
  let totalSize = 0;
  let files = 0;
  let dirCount = 0;
  let lastEmit = 0;
  const emit = (): void => {
    const now = Date.now();
    if (now - lastEmit > 250) {
      lastEmit = now;
      send('job:progress', { id, kind: 'scan', files, size: totalSize });
    }
  };
  async function rec(dir: string, depth: number): Promise<void> {
    if (cancelRef.canceled) throw new Error('已取消');
    if (depth > maxDepth) return;
    let entries: Array<{ name: string; isSymbolicLink(): boolean; isDirectory(): boolean; isFile(): boolean }>;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch (e) {
      return;
    }
    for (const d of entries) {
      if (cancelRef.canceled) throw new Error('已取消');
      const full = path.join(dir, d.name);
      if (d.isSymbolicLink()) continue;
      if (d.isDirectory()) {
        dirCount++;
        dirSize.set(full, 0);
        await rec(full, depth + 1);
      } else if (d.isFile()) {
        let size = 0;
        try { size = (await fsp.stat(full)).size; } catch (e) { size = 0; }
        files++;
        totalSize += size;
        topFiles.push({ path: full, size });
        if (topFiles.length > 400) {
          topFiles.sort((a, b) => b.size - a.size);
          topFiles.length = 200;
        }
        agg.addFileSizeToAncestors(dirSize, root, full, size);
        emit();
      }
    }
  }
  return rec(root, 0).then(() => {
    topFiles.sort((a, b) => b.size - a.size);
    const topDirs = [...dirSize.entries()]
      .filter(([p]) => p !== root)
      .map(([p, size]) => ({ path: p, size }))
      .sort((a, b) => b.size - a.size)
      .slice(0, 30);
    return { totalSize, files, dirCount, topFiles: topFiles.slice(0, 30), topDirs };
  });
}

/* 仅把「worker 入口未跑起来」的失败判为可回退（ERR_WORKER / MODULE_NOT_FOUND 等）；
 * 业务错误一律原样抛出，不能回退重跑掩盖真实错误。 */
function isWorkerStartupFailure(err: unknown): boolean {
  const e = (err && typeof err === 'object') ? err as { code?: unknown; message?: unknown } : {};
  const code = typeof e.code === 'string' ? e.code : '';
  const msg = typeof e.message === 'string' ? e.message : '';
  if (code.startsWith('ERR_WORKER') || code === 'MODULE_NOT_FOUND') return true;
  return /Cannot find module|worker_threads is not supported/i.test(msg);
}

function runWorker(deps: RunScanDeps, WT: WorkerThreadsLike): Promise<ScanResult> {
  const script = path.join(__dirname, 'scan-tree-worker.js');
  return new Promise((resolve, reject) => {
    let settled = false;
    let gotMessage = false;
    let worker: WorkerLike;
    try {
      worker = new WT.Worker(script, { workerData: { root: deps.root, maxDepth: deps.maxDepth } });
    } catch (e) {
      reject(new Error('WORKER_UNAVAILABLE'));
      return;
    }
    deps.cancelRef.worker = worker;
    if (deps.onWorker) deps.onWorker(worker);
    const finish = (err: Error | null, val?: ScanResult): void => {
      if (settled) return;
      settled = true;
      deps.cancelRef.worker = null;
      try { void worker.terminate(); } catch (e) { /* 忽略终止错误 */ }
      if (err) reject(err);
      else resolve(val as ScanResult);
    };
    worker.on('message', (raw: unknown) => {
      if (!isObject(raw) || typeof raw.type !== 'string') return;
      if (raw.type === 'progress' && typeof raw.files === 'number' && typeof raw.totalSize === 'number') {
        gotMessage = true;
        if (deps.cancelRef.canceled) return;
        const p = raw as unknown as WorkerProgress;
        deps.send('job:progress', { id: deps.id, kind: 'scan', files: p.files, size: p.totalSize });
        return;
      }
      if (raw.type === 'result' && isObject(raw.result)) {
        gotMessage = true;
        if (deps.cancelRef.canceled) finish(new Error('已取消'));
        else finish(null, raw.result as unknown as ScanResult);
        return;
      }
      if (raw.type === 'error') {
        const e = raw as unknown as WorkerError;
        finish(new Error(String(e.message || '目录扫描失败')));
      }
    });
    worker.on('error', (err: Error) => {
      if (deps.cancelRef.canceled) { finish(new Error('已取消')); return; }
      if (!gotMessage && isWorkerStartupFailure(err)) { finish(new Error('WORKER_UNAVAILABLE')); return; }
      finish(err);
    });
    worker.on('exit', (code: number) => {
      if (settled) return;
      if (deps.cancelRef.canceled) { finish(new Error('已取消')); return; }
      if (!gotMessage && code !== 0) { finish(new Error('WORKER_UNAVAILABLE')); return; }
      finish(new Error('目录扫描 worker 异常退出（' + code + '）'));
    });
  });
}

export async function runScanTree(deps: RunScanDeps): Promise<ScanResult> {
  if (deps.cancelRef.canceled) throw new Error('已取消');
  const WT = deps.useWorker === false ? null : loadWorkerThreads();
  if (WT) {
    try {
      return await runWorker(deps, WT);
    } catch (e) {
      const msg = e && typeof e === 'object' && 'message' in e ? String((e as { message?: unknown }).message) : '';
      if (msg !== 'WORKER_UNAVAILABLE') throw e;
    }
  }
  return runInline(deps.root, deps.maxDepth, deps.id, deps.cancelRef, deps.send);
}