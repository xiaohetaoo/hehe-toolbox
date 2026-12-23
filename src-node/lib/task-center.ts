/* 统一任务中心：任务 ID、所属窗口、取消令牌、超时、并发上限与 100ms 进度合并。
 * 纯运行时模块，不依赖 Electron / 文件系统，主进程与测试可共用。 */

export type TaskState = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'timed_out';

export interface TaskSnapshot {
  id: string;
  ownerId: string;
  label: string;
  state: TaskState;
  createdAt: number;
  startedAt: number | null;
  endedAt: number | null;
  progress: number | null;
  errorCode: string | null;
}

export interface TaskProgressData { percent: number | null; data?: unknown; at: number }
export type TaskEvent =
  | { type: 'task:state'; task: TaskSnapshot }
  | { type: 'task:progress'; taskId: string; ownerId: string; percent: number | null; data?: unknown; at: number };

export interface StartTaskOptions<T> {
  id?: string;
  ownerId: string | number;
  label?: string;
  timeoutMs?: number;
  run: (signal: AbortSignal, progress: (percent: number, data?: unknown) => void) => Promise<T>;
}
export interface TaskHandle<T> {
  id: string;
  promise: Promise<T>;
  cancel(): void;
  snapshot(): TaskSnapshot;
}
export interface TaskCenterOptions {
  maxConcurrent?: number;
  progressIntervalMs?: number;
  /** 终态快照最多保留多少条（仅淘汰已结束任务，运行中/排队任务永不淘汰），默认 500。 */
  maxHistory?: number;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  onEvent?: (ev: TaskEvent) => void;
}

interface InternalTask {
  id: string;
  ownerId: string;
  label: string;
  state: TaskState;
  createdAt: number;
  startedAt: number | null;
  endedAt: number | null;
  progress: number | null;
  errorCode: string | null;
  controller: AbortController;
  slotUsed: boolean;
  latestProgress: { percent: number | null; data?: unknown } | null;
  progressTimer: unknown;
  timeoutTimer: unknown;
  lastProgressAt: number;
  externalCancel: (() => void) | null;
  resolve?: (value: unknown) => void;
  reject?: (err: unknown) => void;
}

interface QueuedTask {
  rec: InternalTask;
  run: (signal: AbortSignal, progress: (percent: number, data?: unknown) => void) => Promise<unknown>;
  timeoutMs: number;
}

export interface AdoptTaskOptions {
  id: string;
  ownerId: string | number;
  label?: string;
  cancel?: () => void;
  timeoutMs?: number;
}

export const TASK_TRANSITIONS: Record<TaskState, readonly TaskState[]> = {
  queued: ['running', 'cancelled', 'failed', 'timed_out'],
  running: ['succeeded', 'failed', 'cancelled', 'timed_out'],
  succeeded: [],
  failed: [],
  cancelled: [],
  timed_out: [],
};

export function isAllowedTaskTransition(from: TaskState, to: TaskState): boolean {
  return TASK_TRANSITIONS[from].includes(to);
}

export interface TaskCenter {
  start<T>(opts: StartTaskOptions<T>): TaskHandle<T>;
  adopt(opts: AdoptTaskOptions): TaskSnapshot;
  complete(id: string): boolean;
  cancel(id: string): boolean;
  cancelByOwner(ownerId: string | number): number;
  reportProgress(id: string, percent: number, data?: unknown): boolean;
  get(id: string): TaskSnapshot | null;
  list(ownerId?: string | number): TaskSnapshot[];
  stats(): { total: number; active: number; queued: number; running: number };
  dispose(): void;
}

export interface ProgressCoalescerOptions {
  intervalMs?: number;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  emit: (data: unknown) => void;
}

export interface ProgressCoalescer {
  push(data: unknown): void;
  flush(id?: string): void;
  /** 正常完成：先把合并窗口里最后一笔 pending 进度发出去，再封存 id（拒绝迟到旧进度）。 */
  finish(id: string): void;
  /** 取消/异常：丢弃未发进度并封存 id（迟到旧进度不再发送）。 */
  drop(id: string): void;
  stats(): { sent: number; merged: number; pending: number };
  dispose(): void;
}

function taskError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

function clampPercent(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function defaultTimer(fn: () => void, ms: number): unknown {
  const h = setTimeout(fn, ms);
  const u = h as { unref?: () => void };
  if (typeof u.unref === 'function') u.unref();
  return h;
}

function defaultClearTimer(handle: unknown): void { clearTimeout(handle as NodeJS.Timeout); }

function snapshotOf(rec: InternalTask): TaskSnapshot {
  return {
    id: rec.id,
    ownerId: rec.ownerId,
    label: rec.label,
    state: rec.state,
    createdAt: rec.createdAt,
    startedAt: rec.startedAt,
    endedAt: rec.endedAt,
    progress: rec.progress,
    errorCode: rec.errorCode,
  };
}

function isTerminal(state: TaskState): boolean {
  return state === 'succeeded' || state === 'failed' || state === 'cancelled' || state === 'timed_out';
}

export function createTaskCenter(opts: TaskCenterOptions = {}): TaskCenter {
  const maxConcurrent = Math.max(1, Math.min(64, Number(opts.maxConcurrent) || 4));
  const progressIntervalMs = Math.max(0, Number(opts.progressIntervalMs) || 100);
  const now = typeof opts.now === 'function' ? opts.now : Date.now;
  const setTimer = typeof opts.setTimer === 'function' ? opts.setTimer : defaultTimer;
  const clearTimer = typeof opts.clearTimer === 'function' ? opts.clearTimer : defaultClearTimer;
  const onEvent = typeof opts.onEvent === 'function' ? opts.onEvent : () => {};
  const maxHistory = Math.max(50, Number(opts.maxHistory) || 500);
  const records = new Map<string, InternalTask>();
  const queue: QueuedTask[] = [];
  let running = 0;
  let seq = 0;

  /* 终态记录有界保留：Map 迭代顺序即插入顺序，只删最早的终态任务。
   * 原实现 records 只进不出，长跑几万个任务后内存单调上涨。 */
  function pruneRecords(): void {
    if (records.size <= maxHistory) return;
    for (const [id, rec] of records) {
      if (records.size <= maxHistory) break;
      if (isTerminal(rec.state)) records.delete(id);
    }
  }

  const emit = (ev: TaskEvent): void => {
    try { onEvent(ev); } catch (e) { /* 监听器异常不能拖垮任务 */ }
  };

  function clearRecordTimers(rec: InternalTask): void {
    if (rec.progressTimer !== null) { clearTimer(rec.progressTimer); rec.progressTimer = null; }
    if (rec.timeoutTimer !== null) { clearTimer(rec.timeoutTimer); rec.timeoutTimer = null; }
  }

  function releaseSlot(rec: InternalTask): void {
    if (!rec.slotUsed) return;
    rec.slotUsed = false;
    running = Math.max(0, running - 1);
  }

  function flushProgress(rec: InternalTask): void {
    if (rec.progressTimer !== null) { clearTimer(rec.progressTimer); rec.progressTimer = null; }
    if (isTerminal(rec.state) || !rec.latestProgress) return;
    if (records.get(rec.id) !== rec) return;
    const p = rec.latestProgress;
    rec.latestProgress = null;
    rec.lastProgressAt = now();
    if (typeof p.percent === 'number') rec.progress = clampPercent(p.percent);
    emit({ type: 'task:progress', taskId: rec.id, ownerId: rec.ownerId, percent: p.percent, data: p.data, at: now() });
  }

  function pushProgress(rec: InternalTask, percent: number, data?: unknown): void {
    if (isTerminal(rec.state) || records.get(rec.id) !== rec) return;
    const clean = clampPercent(percent);
    rec.latestProgress = { percent: clean, data };
    if (rec.progressTimer !== null) return;
    const delay = Math.max(0, progressIntervalMs - (now() - rec.lastProgressAt));
    rec.progressTimer = setTimer(() => {
      rec.progressTimer = null;
      flushProgress(rec);
    }, delay);
  }

  function settle(rec: InternalTask, state: TaskState, ok: boolean, value: unknown, errorCode: string | null): void {
    if (isTerminal(rec.state)) return;
    if (!isAllowedTaskTransition(rec.state, state)) {
      console.warn('[task-center] 拒绝非法状态转移：' + rec.state + ' → ' + state);
      return;
    }
    rec.state = state;
    rec.endedAt = now();
    rec.errorCode = errorCode;
    clearRecordTimers(rec);
    releaseSlot(rec);
    const snap = snapshotOf(rec);
    emit({ type: 'task:state', task: snap });
    pruneRecords();
    if (ok) rec.resolve?.(value);
    else rec.reject?.(value);
    rec.resolve = undefined;
    rec.reject = undefined;
    pump();
  }

  function finishSuccess(rec: InternalTask, value: unknown): void {
    settle(rec, 'succeeded', true, value, null);
  }

  function invokeExternalCancel(rec: InternalTask): void {
    const externalFn = rec.externalCancel;
    rec.externalCancel = null;
    if (typeof externalFn === 'function') {
      try { externalFn(); } catch (e) { /* 旧任务取消回调异常不能阻断状态收敛 */ }
    }
  }

  function finishFailure(rec: InternalTask, err: unknown): void {
    const code = err && typeof err === 'object' && typeof (err as { code?: unknown }).code === 'string'
      ? String((err as { code?: unknown }).code) : 'TASK_FAILED';
    if (rec.state === 'running') {
      if (code === 'TASK_TIMEOUT' || code === 'TASK_CANCELLED') rec.controller.abort();
    }
    settle(rec, code === 'TASK_TIMEOUT' ? 'timed_out' : code === 'TASK_CANCELLED' ? 'cancelled' : 'failed', false, err, code);
    if (code === 'TASK_TIMEOUT') invokeExternalCancel(rec);
  }

  function startQueued(slot: QueuedTask): void {
    const rec = slot.rec;
    if (isTerminal(rec.state)) return;
    rec.state = 'running';
    rec.startedAt = now();
    rec.slotUsed = true;
    running += 1;
    emit({ type: 'task:state', task: snapshotOf(rec) });
    if (rec.timeoutTimer === null && slot.timeoutMs > 0) {
      rec.timeoutTimer = setTimer(() => {
        rec.timeoutTimer = null;
        if (!isTerminal(rec.state)) finishFailure(rec, taskError('TASK_TIMEOUT', '任务执行超时'));
      }, slot.timeoutMs);
    }
    let p: Promise<unknown>;
    try {
      p = Promise.resolve(slot.run(rec.controller.signal, (percent, data) => pushProgress(rec, percent, data)));
    } catch (err) {
      p = Promise.reject(err);
    }
    p.then((value) => {
      if (!isTerminal(rec.state)) finishSuccess(rec, value);
    }, (err) => {
      if (!isTerminal(rec.state)) finishFailure(rec, err);
    });
  }

  function pump(): void {
    while (running < maxConcurrent && queue.length > 0) {
      const next = queue.shift();
      if (!next) break;
      if (isTerminal(next.rec.state)) continue;
      startQueued(next);
    }
  }

  function removeFromQueue(id: string): boolean {
    const idx = queue.findIndex((q) => q.rec.id === id);
    if (idx < 0) return false;
    queue.splice(idx, 1);
    return true;
  }

  function cancelRecord(rec: InternalTask): boolean {
    if (isTerminal(rec.state)) return false;
    const err = taskError('TASK_CANCELLED', '任务已取消');
    rec.controller.abort();
    settle(rec, 'cancelled', false, err, 'TASK_CANCELLED');
    invokeExternalCancel(rec);
    return true;
  }

  function start<T>(optsIn: StartTaskOptions<T>): TaskHandle<T> {
    const id = optsIn.id ? String(optsIn.id) : 'task' + (++seq);
    const existing = records.get(id);
    if (existing && !isTerminal(existing.state)) {
      throw taskError('TASK_DUPLICATE', '任务 ID 已在使用：' + id);
    }
    const rec: InternalTask = {
      id,
      ownerId: String(optsIn.ownerId),
      label: String(optsIn.label || ''),
      state: 'queued',
      createdAt: now(),
      startedAt: null,
      endedAt: null,
      progress: null,
      errorCode: null,
      controller: new AbortController(),
      slotUsed: false,
      latestProgress: null,
      progressTimer: null,
      timeoutTimer: null,
      lastProgressAt: now(),
      externalCancel: null,
    };
    records.set(id, rec);
    const promise = new Promise<T>((resolve, reject) => {
      rec.resolve = (v) => resolve(v as T);
      rec.reject = (e) => reject(e);
    });
    const item: QueuedTask = {
      rec,
      run: optsIn.run as (signal: AbortSignal, progress: (percent: number, data?: unknown) => void) => Promise<unknown>,
      timeoutMs: Number(optsIn.timeoutMs) || 0,
    };
    queue.push(item);
    emit({ type: 'task:state', task: snapshotOf(rec) });
    pump();
    return {
      id,
      promise,
      cancel: () => { removeFromQueue(rec.id); cancelRecord(rec); },
      snapshot: () => snapshotOf(rec),
    };
  }

  function adopt(optsIn: AdoptTaskOptions): TaskSnapshot {
    const id = String(optsIn.id || '');
    if (!id) throw taskError('BAD_ARGS', '缺少任务 ID');
    const existing = records.get(id);
    if (existing && !isTerminal(existing.state)) throw taskError('TASK_DUPLICATE', '任务 ID 已在使用：' + id);
    const startAt = now();
    const rec: InternalTask = {
      id,
      ownerId: String(optsIn.ownerId == null ? 'global' : optsIn.ownerId),
      label: String(optsIn.label || ''),
      state: 'running',
      createdAt: startAt,
      startedAt: startAt,
      endedAt: null,
      progress: null,
      errorCode: null,
      controller: new AbortController(),
      slotUsed: false,
      latestProgress: null,
      progressTimer: null,
      timeoutTimer: null,
      lastProgressAt: startAt,
      externalCancel: typeof optsIn.cancel === 'function' ? optsIn.cancel : null,
    };
    records.set(id, rec);
    emit({ type: 'task:state', task: snapshotOf(rec) });
    const timeoutMs = Number(optsIn.timeoutMs) || 0;
    if (timeoutMs > 0) {
      rec.timeoutTimer = setTimer(() => {
        rec.timeoutTimer = null;
        if (!isTerminal(rec.state)) finishFailure(rec, taskError('TASK_TIMEOUT', '任务执行超时'));
      }, timeoutMs);
    }
    return snapshotOf(rec);
  }

  function complete(id: string): boolean {
    const rec = records.get(String(id));
    if (!rec || isTerminal(rec.state)) return false;
    settle(rec, 'succeeded', true, undefined, null);
    return true;
  }

  function cancel(id: string): boolean {
    const rec = records.get(String(id));
    if (!rec) return false;
    removeFromQueue(rec.id);
    return cancelRecord(rec);
  }

  function cancelByOwner(ownerId: string | number): number {
    const owner = String(ownerId);
    let n = 0;
    for (const rec of records.values()) {
      if (rec.ownerId !== owner || isTerminal(rec.state)) continue;
      removeFromQueue(rec.id);
      if (cancelRecord(rec)) n += 1;
    }
    return n;
  }

  function reportProgress(id: string, percent: number, data?: unknown): boolean {
    const rec = records.get(String(id));
    if (!rec || isTerminal(rec.state)) return false;
    pushProgress(rec, percent, data);
    return true;
  }

  function list(ownerId?: string | number): TaskSnapshot[] {
    const owner = ownerId === undefined ? null : String(ownerId);
    const out: TaskSnapshot[] = [];
    for (const rec of records.values()) {
      if (owner !== null && rec.ownerId !== owner) continue;
      out.push(snapshotOf(rec));
    }
    return out.sort((a, b) => a.createdAt - b.createdAt);
  }

  function dispose(): void {
    for (const rec of Array.from(records.values())) {
      if (!isTerminal(rec.state)) cancelRecord(rec);
      clearRecordTimers(rec);
    }
    queue.length = 0;
  }

  return {
    start,
    adopt,
    complete,
    cancel,
    cancelByOwner,
    reportProgress,
    get(id: string): TaskSnapshot | null {
      const rec = records.get(String(id));
      return rec ? snapshotOf(rec) : null;
    },
    list,
    stats(): { total: number; active: number; queued: number; running: number } {
      let active = 0;
      for (const rec of records.values()) if (!isTerminal(rec.state)) active += 1;
      return { total: records.size, active, queued: queue.length, running };
    },
    dispose,
  };
}

export interface TaskProgressReporter {
  reportProgress(id: string, percent: number, data?: unknown): boolean;
}

function jobProgressId(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const id = (data as { id?: unknown }).id;
  return typeof id === 'string' && id ? id : null;
}

/** 把主进程 job:progress 事件折算为任务中心进度；缺 id 或无法折算时静默忽略，
 * 保留任务上一次可信进度，绝不把进度条打回 0。 */
export function reportJobProgress(
  center: TaskProgressReporter | null | undefined,
  percentOf: (event: unknown) => number | null,
  data: unknown,
): boolean {
  if (!center || typeof center.reportProgress !== 'function') return false;
  const id = jobProgressId(data);
  if (!id) return false;
  let pct: number | null = null;
  try { pct = percentOf(data); } catch (e) { pct = null; }
  if (typeof pct !== 'number' || !Number.isFinite(pct)) return false;
  try { return center.reportProgress(id, pct, data); } catch (e) { return false; }
}

export function createProgressCoalescer(opts: ProgressCoalescerOptions): ProgressCoalescer {
  const intervalMs = Math.max(0, Number(opts.intervalMs) || 100);
  const now = typeof opts.now === 'function' ? opts.now : Date.now;
  const setTimer = typeof opts.setTimer === 'function' ? opts.setTimer : defaultTimer;
  const clearTimer = typeof opts.clearTimer === 'function' ? opts.clearTimer : defaultClearTimer;
  const emit = opts.emit;
  const entries = new Map<string, { lastSentAt: number; pending: unknown; hasPending: boolean; timer: unknown }>();
  const dropped = new Set<string>();
  let sent = 0;
  let merged = 0;

  function sendNow(id: string, entry: { lastSentAt: number; pending: unknown; hasPending: boolean; timer: unknown }): void {
    if (!entry.hasPending) return;
    const data = entry.pending;
    entry.pending = undefined;
    entry.hasPending = false;
    entry.lastSentAt = now();
    sent += 1;
    emit(data);
  }

  function push(data: unknown): void {
    const id = data && typeof data === 'object' && typeof (data as { id?: unknown }).id === 'string'
      ? String((data as { id?: unknown }).id) : '';
    if (!id) { sent += 1; emit(data); return; }
    if (dropped.has(id)) return;
    let entry = entries.get(id);
    if (!entry) {
      entry = { lastSentAt: now(), pending: undefined, hasPending: false, timer: null };
      entries.set(id, entry);
      sent += 1;
      emit(data);
      return;
    }
    entry.pending = data;
    entry.hasPending = true;
    merged += 1;
    if (entry.timer !== null) return;
    const delay = Math.max(0, intervalMs - (now() - entry.lastSentAt));
    entry.timer = setTimer(() => {
      entry.timer = null;
      if (!entry.hasPending) return;
      sendNow(id, entry);
    }, delay);
  }

  function flush(id?: string): void {
    if (id !== undefined) {
      const entry = entries.get(String(id));
      if (!entry) return;
      if (entry.timer !== null) { clearTimer(entry.timer); entry.timer = null; }
      sendNow(String(id), entry);
      return;
    }
    for (const key of Array.from(entries.keys())) flush(key);
  }

  function seal(id: string, discardPending: boolean): void {
    const key = String(id);
    const entry = entries.get(key);
    if (entry) {
      if (entry.timer !== null) { clearTimer(entry.timer); entry.timer = null; }
      /* 正常完成（finish）必须先把窗口内最后一笔进度发出去——否则像 dedupe/lan/dirscan 这类
       * 只发 job:progress 的任务，最后一笔合并中的进度会被静默吞掉（实测复现）。 */
      if (!discardPending && entry.hasPending) sendNow(key, entry);
    }
    entries.delete(key);
    if (dropped.size >= 1000) {
      const first = dropped.values().next().value;
      if (first !== undefined) dropped.delete(first);
    }
    dropped.add(key);
  }

  function finish(id: string): void { seal(id, false); }
  function drop(id: string): void { seal(id, true); }

  function dispose(): void {
    for (const entry of entries.values()) {
      if (entry.timer !== null) { clearTimer(entry.timer); entry.timer = null; }
    }
    entries.clear();
    dropped.clear();
  }

  return {
    push,
    flush,
    finish,
    drop,
    stats(): { sent: number; merged: number; pending: number } {
      let pending = 0;
      for (const entry of entries.values()) if (entry.hasPending) pending += 1;
      return { sent, merged, pending };
    },
    dispose,
  };
}