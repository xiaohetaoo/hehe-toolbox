/* 页面生命周期：把「进页/离页/本轮是否还有效」收成一处（TypeScript 源）。 */
export type JobId = string | number;

export interface PageLifecycleOptions {
  killJob?: (jobId: JobId) => void;
  onLeave?: () => void;
  onEnter?: () => void;
  continuesOnLeave?: (jobId: JobId) => boolean;
}

export interface RunHandle {
  stale: () => boolean;
  current: () => boolean;
  trackJob: <T extends JobId | null | undefined>(id: T) => T;
  forgetJob: (id: JobId) => void;
  finally: (fn: () => void) => boolean;
  killJobs: () => void;
}

export interface PageLifecycle {
  name: string;
  beginRun: () => RunHandle;
  leave: () => void;
  enter: () => void;
  isAlive: () => boolean;
  seq: () => number;
  pending: () => number;
}

interface JobQueueLike {
  continuesOnLeave?: (jobId: JobId) => boolean;
}

interface LifecycleRoot {
  JobQueue?: JobQueueLike;
}

export function create(name: string, opts?: PageLifecycleOptions): PageLifecycle {
  const o = opts || {};
  let seq = 0;
  let alive = true;
  const liveJobs = new Set<JobId>();

  function beginRun(): RunHandle {
    const my = ++seq;
    const jobs = new Set<JobId>();
    let finished = false;

    const run: RunHandle = {
      stale(): boolean { return my !== seq || !alive; },
      current(): boolean { return my === seq && alive; },
      trackJob<T extends JobId | null | undefined>(id: T): T {
        if (id == null) return id;
        jobs.add(id);
        liveJobs.add(id);
        return id;
      },
      forgetJob(id: JobId): void {
        jobs.delete(id);
        liveJobs.delete(id);
      },
      finally(fn: () => void): boolean {
        if (finished) return false;
        finished = true;
        if (run.stale()) return false;
        try { fn(); } catch (e) { /* 复位失败不能拖垮后续 */ }
        return true;
      },
      killJobs(): void {
        for (const id of jobs) {
          if (typeof o.killJob === 'function') {
            try { o.killJob(id); } catch (e) { /* ignore */ }
          }
          liveJobs.delete(id);
        }
        jobs.clear();
      },
    };
    return run;
  }

  function leave(): void {
    alive = false;
    seq++;
    const root = globalThis as typeof globalThis & LifecycleRoot;
    const judge = typeof o.continuesOnLeave === 'function'
      ? o.continuesOnLeave
      : (root.JobQueue && typeof root.JobQueue.continuesOnLeave === 'function'
        ? root.JobQueue.continuesOnLeave
        : null);
    for (const id of liveJobs) {
      let keep = false;
      try { keep = !!(judge && judge(id)); } catch (e) { keep = false; }
      if (keep) continue;
      if (typeof o.killJob === 'function') {
        try { o.killJob(id); } catch (e) { /* ignore */ }
      }
      liveJobs.delete(id);
    }
    if (typeof o.onLeave === 'function') {
      try { o.onLeave(); } catch (e) { /* ignore */ }
    }
  }

  function enter(): void {
    alive = true;
    seq++;
    if (typeof o.onEnter === 'function') {
      try { o.onEnter(); } catch (e) { /* ignore */ }
    }
  }

  return {
    name,
    beginRun,
    leave,
    enter,
    isAlive(): boolean { return alive; },
    seq(): number { return seq; },
    pending(): number { return liveJobs.size; },
  };
}