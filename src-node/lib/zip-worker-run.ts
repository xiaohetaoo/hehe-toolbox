/* 压缩包 worker 执行器：封装 worker_threads 的启动、超时、错误还原与终止。
 * worker 不可用（无 worker_threads、环境禁用或构造失败）返回 null，由调用方
 * 回退到原主线程实现；真正执行中的错误则把原始错误码与中文提示带回主线程。 */
import path = require('path');

interface WorkerLike {
  on(ev: 'message', cb: (raw: unknown) => void): unknown;
  on(ev: 'error', cb: (err: Error) => void): unknown;
  on(ev: 'exit', cb: (code: number) => void): unknown;
  terminate(): Promise<number>;
}
interface WorkerThreadsLike {
  Worker: new (file: string, opts: { workerData: unknown }) => WorkerLike;
}
interface ZipWorkerResult {
  outZip?: string;
  size?: number;
  outDir?: string;
  entries?: number;
}
interface ZipWorkerOutcome extends ZipWorkerResult {
  engine: 'worker';
}
interface RunZipWorkerOpts {
  useWorker?: boolean;
  timeoutMs?: number;
}
interface CodedError extends Error {
  code?: string;
}

function loadWorkerThreads(): WorkerThreadsLike | null {
  try {
    return require('worker_threads') as WorkerThreadsLike;
  } catch (e) {
    return null;
  }
}

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object';
}

function codedError(message: string, code?: unknown): CodedError {
  const err = new Error(message);
  if (typeof code === 'string' && code) return Object.assign(err, { code });
  return err;
}

export function runZipWorker(workerData: Record<string, unknown>, opts: RunZipWorkerOpts = {}): Promise<ZipWorkerOutcome | null> {
  if (opts.useWorker === false) return Promise.resolve(null);
  if (process.env.HEHE_ZIP_WORKER === '0') return Promise.resolve(null);
  const WT = loadWorkerThreads();
  if (!WT) return Promise.resolve(null);
  const script = path.join(__dirname, 'zip-worker.js');
  const timeoutMs = Number.isFinite(opts.timeoutMs) ? Math.max(1, Number(opts.timeoutMs)) : 10 * 60 * 1000;
  return new Promise((resolve, reject) => {
    let worker: WorkerLike;
    try {
      worker = new WT.Worker(script, { workerData });
    } catch (e) {
      resolve(null);
      return;
    }
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = (err: Error | null, value?: ZipWorkerOutcome | null): void => {
      if (settled) return;
      settled = true;
      if (timer !== null) { clearTimeout(timer); timer = null; }
      try { void worker.terminate(); } catch (e) { /* 忽略终止错误 */ }
      if (err) reject(err);
      else resolve(value || null);
    };
    timer = setTimeout(() => {
      finish(codedError('压缩包处理超时（' + Math.round(timeoutMs / 1000) + ' 秒），已终止后台任务', 'ZIP_WORKER_TIMEOUT'));
    }, timeoutMs);
    worker.on('message', (raw: unknown) => {
      if (!isObject(raw) || typeof raw.type !== 'string') return;
      if (raw.type === 'result' && isObject(raw.result)) {
        const result = raw.result as ZipWorkerResult;
        finish(null, { ...result, engine: 'worker' });
        return;
      }
      if (raw.type === 'error') {
        finish(codedError(typeof raw.message === 'string' ? raw.message : '压缩包处理失败', raw.code));
      }
    });
    worker.on('error', (err: Error) => {
      finish(codedError(err && err.message ? err.message : '压缩包处理失败'));
    });
    worker.on('exit', (code: number) => {
      if (!settled) finish(codedError('压缩包后台任务提前退出（代码 ' + code + '）', 'ZIP_WORKER_EXIT'));
    });
  });
}

export const ZIP_WORKER_MIN_BYTES = 2 * 1024 * 1024;