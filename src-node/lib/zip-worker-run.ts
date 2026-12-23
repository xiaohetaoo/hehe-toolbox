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

/* 仅识别「worker 入口脚本本身加载失败」：这类错误返回 null 让调用方回退主线程；
 * 业务错误（压缩包损坏、路径穿越、目标已存在）一律走 reject 原样抛出。 */
function isWorkerStartupFailure(err: unknown): boolean {
  const e = (err && typeof err === 'object') ? err as { code?: unknown; message?: unknown } : {};
  const code = typeof e.code === 'string' ? e.code : '';
  const msg = typeof e.message === 'string' ? e.message : '';
  if (code.startsWith('ERR_WORKER') || code === 'MODULE_NOT_FOUND') return true;
  return /Cannot find module .*zip-worker|worker_threads is not supported/i.test(msg);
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
      /* 必须等 terminate() 真正结束再向上 reject/resolve：worker 被强杀后退出前仍可能握着
       * 正在写的文件句柄，调用方（如超时回滚清理 outDir）若立刻删文件会撞 EBUSY/EPERM。 */
      const done = () => { if (err) reject(err); else resolve(value || null); };
      try {
        const t = worker.terminate();
        if (t && typeof (t as Promise<number>).then === 'function') void (t as Promise<number>).then(done, done);
        else done();
      } catch (e) { done(); }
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
      const e = err as Error & { code?: unknown };
      if (isWorkerStartupFailure(e)) { finish(null, null); return; }
      finish(codedError(err && err.message ? err.message : '压缩包处理失败', e.code));
    });
    worker.on('exit', (code: number) => {
      /* exit 事件触发时 worker 已退出：这里不能再调 terminate 等 Promise 死等（部分 Node 版本在 exit 后 terminate 不 resolve），直接收尾。 */
      if (!settled) {
        settled = true;
        if (timer !== null) { clearTimeout(timer); timer = null; }
        reject(codedError('压缩包后台任务提前退出（代码 ' + code + '）', 'ZIP_WORKER_EXIT'));
      }
    });
  });
}

export const ZIP_WORKER_MIN_BYTES = 2 * 1024 * 1024;