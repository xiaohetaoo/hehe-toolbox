/* 「这份异步结果还算不算数」的判据（TypeScript 源）。 */
export interface StaleCleanupInput {
  capturedAt?: unknown;
  current?: unknown;
  jobId?: JobId | null;
}

export type JobId = string | number;

export interface StaleCleanupPlan {
  stale: boolean;
  killJobId: JobId | null;
  touchUi: boolean;
  toast: boolean;
}

export function isCurrentRun(capturedAt: unknown, current: unknown): boolean {
  const a = Number(capturedAt);
  const b = Number(current);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  return a === b;
}

export function planStaleCleanup(p?: StaleCleanupInput | null): StaleCleanupPlan {
  const x = p || {};
  const stale = !isCurrentRun(x.capturedAt, x.current);
  if (!stale) {
    return { stale: false, killJobId: null, touchUi: true, toast: true };
  }
  return {
    stale: true,
    killJobId: x.jobId == null ? null : x.jobId,
    touchUi: false,
    toast: false,
  };
}