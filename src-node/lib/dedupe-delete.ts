export interface DeleteDeps {
  invoke: (ch: string, file: string) => Promise<unknown>;
  channel: string;
  files: readonly string[];
  label?: string;
  statusEl: { textContent: string; isConnected?: boolean } | null;
  toast: (msg: string, type: string) => void;
  step?: number;
}

export function errText(e: unknown): string {
  if (e && typeof e === 'object') {
    const rec = e as { message?: unknown };
    if (typeof rec.message === 'string' && rec.message) return rec.message;
  }
  if (typeof e === 'string') return e;
  return String(e);
}

function reportDeleteProgress(statusEl: DeleteDeps['statusEl'], label: string | undefined, done: number, total: number, step: number): void {
  if (statusEl && statusEl.isConnected !== false && (done % step === 0 || done === total)) {
    statusEl.textContent = `正在${label || '处理'}… ${done}/${total}`;
  }
}

export async function deleteFiles(deps: DeleteDeps): Promise<{ ok: number; fail: number; firstErr: string }> {
  const { invoke, channel, files, label, statusEl, toast } = deps;
  const step = deps.step && deps.step > 0 ? deps.step : 5;
  const list = Array.isArray(files) ? files : [];
  const total = list.length;
  let ok = 0, fail = 0, firstErr = '';

  for (const f of list) {
    try { await invoke(channel, f); ok++; }
    catch (e) { fail++; if (!firstErr) firstErr = errText(e); }
    reportDeleteProgress(statusEl, label, ok + fail, total, step);
  }

  const msg = fail
    ? `已删除 ${ok} 个，失败 ${fail} 个` + (firstErr ? `（首个原因：${firstErr}）` : '')
    : `已删除 ${ok} 个`;
  if (typeof toast === 'function') toast(msg, fail ? 'warn' : 'success');
  return { ok, fail, firstErr };
}

export function makeGuarded<TArgs extends unknown[], TResult>(
  state: { busy?: boolean },
  fn: (...args: TArgs) => TResult | Promise<TResult>,
): (...args: TArgs) => Promise<TResult | undefined> {
  if (!state || typeof state !== 'object') throw new TypeError('state 必须是对象');
  return async function guarded(this: unknown, ...args: TArgs): Promise<TResult | undefined> {
    if (state.busy) return undefined;
    state.busy = true;
    try { return await fn.apply(this, args); }
    finally { state.busy = false; }
  };
}