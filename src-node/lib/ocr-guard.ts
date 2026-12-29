/* OCR 的「别让用户永远等」守卫：超时 + 失败原因归因（TypeScript 源）。 */
export const DEFAULT_TIMEOUT_MS = 60000;

export interface PendingDeps {
  invoke: (channel: string, p: string) => unknown;
  deleteChannel: string;
  isPageGone: () => boolean;
  isConnected: () => boolean;
  nextSeq: () => number;
  currentSeq: () => number;
  open: (p: string) => unknown;
  onError: (e: unknown) => void;
}

export interface PendingController {
  consume: (delay?: number) => void;
  drop: (needRequeue?: boolean) => void;
  release: (p?: string | null) => void;
}

interface PendingRoot {
  __ocrPendingPath?: string | null;
  __ocrPendingOwner?: object | null;
}

interface PendingTimer {
  t: ReturnType<typeof setTimeout> | null;
  p: string;
  token: object;
  my: number;
}

export function createPending(d: PendingDeps): PendingController {
  const root = globalThis as typeof globalThis & PendingRoot;
  let timer: PendingTimer | null = null;

  const release = (p?: string | null): void => {
    if (!p) return;
    try { Promise.resolve(d.invoke(d.deleteChannel, p)).catch(() => {}); } catch (e) { /* ignore */ }
  };

  const requeue = (p: string | null | undefined, token: object | null): void => {
    if (!p) return;
    if (token && root.__ocrPendingOwner && root.__ocrPendingOwner !== token) { release(p); return; }
    if (!root.__ocrPendingPath) { root.__ocrPendingPath = p; return; }
    release(p);
  };

  const drop = (needRequeue?: boolean): void => {
    const it = timer;
    if (!it) return;
    timer = null;
    if (it.t) clearTimeout(it.t);
    if (needRequeue) requeue(it.p, it.token); else release(it.p);
  };

  const afterLoad = (p: string, token: object): void => {
    if (d.isPageGone() || !d.isConnected()) { requeue(p, token); return; }
    release(p);
  };

  const consume = (delay?: number): void => {
    if (d.isPageGone()) return;
    const p = root.__ocrPendingPath;
    if (!p) return;
    drop(false);
    root.__ocrPendingPath = null;
    const token = {};
    root.__ocrPendingOwner = token;
    const my = d.nextSeq();
    const it: PendingTimer = {
      t: null,
      p,
      token,
      my,
      // 定时器在下面赋值
    };
    it.t = setTimeout(() => {
      if (timer === it) timer = null;
      if (d.isPageGone() || !d.isConnected()) { requeue(p, token); return; }
      if (my !== d.currentSeq()) { release(p); return; }
      Promise.resolve(d.open(p)).then(() => afterLoad(p, token)).catch((e: unknown) => {
        if (!d.isPageGone() && d.isConnected()) d.onError(e);
        release(p);
      });
    }, typeof delay === 'number' ? delay : 200);
    timer = it;
  };

  return { consume, drop, release };
}

export interface OcrTimeoutError extends Error {
  code: string;
}

export function withTimeout<T>(p: Promise<T> | T, ms?: number, timeoutMsg?: string): Promise<T> {
  const n = Number(ms);
  const limit = (Number.isFinite(n) && n > 0 && n <= 0x7fffffff) ? n : DEFAULT_TIMEOUT_MS;
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      const err = Object.assign(new Error(timeoutMsg || '识别超时'), { code: 'OCR_TIMEOUT' });
      reject(err);
    }, limit);
    Promise.resolve(p).then(
      (v) => { if (settled) return; settled = true; clearTimeout(timer); resolve(v); },
      (e: unknown) => { if (settled) return; settled = true; clearTimeout(timer); reject(e); }
    );
  });
}

export function failReason(e: unknown): string {
  if (!e) return '识别失败（原因未知）';
  const rec = typeof e === 'object' ? e as { code?: unknown; message?: unknown } : null;
  if (rec && rec.code === 'OCR_TIMEOUT') {
    return '识别超时，引擎没有响应。可能是语言包下载被拦截，或程序文件缺失；'
      + '请检查网络（首次识别需联网下载约 10MB 语言包），或重启应用后再试';
  }
  const msg = String((rec && rec.message) || e);
  if (/WebAssembly|wasm|Compiling or instantiating/i.test(msg)) {
    return 'OCR 引擎初始化失败：WebAssembly 被安全策略阻止。'
      + '这是程序配置问题，请更新到最新版本';
  }
  if (/lang|traineddata|download|fetch|network|Failed to fetch/i.test(msg)) {
    return '语言包下载失败。首次识别需联网下载约 10MB 语言包，'
      + '请检查网络或安全软件是否拦截；下载成功后之后可离线使用';
  }
  if (/worker/i.test(msg)) {
    return 'OCR 后台线程启动失败（' + msg + '）。可能被安全软件拦截，请重启应用';
  }
  return msg;
}