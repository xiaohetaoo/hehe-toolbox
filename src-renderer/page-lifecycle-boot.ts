'use strict';
/* 页面生命周期辅助（渲染层，TypeScript 源）。 */
(function () {
  interface RunHandle {
    stale: () => boolean;
    current: () => boolean;
    trackJob: (id: unknown) => unknown;
    forgetJob: () => void;
    finally: (fn: () => void) => boolean;
    killJobs: () => void;
  }
  interface LcLike {
    name?: string;
    beginRun: () => RunHandle;
    leave: () => void;
    enter: () => void;
    isAlive?: () => boolean;
    seq?: () => number;
    pending?: () => number;
  }
  interface LifecycleOpts {
    killJob?: (...args: unknown[]) => unknown;
    onLeave?: () => void;
    onEnter?: () => void;
    continuesOnLeave?: (jobId: string) => boolean;
    [key: string]: unknown;
  }
  interface RootShape {
    PageLifecycle?: { create: (name: string, opts: Record<string, unknown>) => LcLike };
    JobQueue?: { continuesOnLeave?: (jobId: string) => boolean };
    App?: { onCleanup?: (fn: () => void) => void; onEnter?: (fn: () => void) => void };
    bootstrapPageLifecycle?: unknown;
    registerPageLifecycle?: unknown;
    shouldKillJob?: unknown;
  }
  const root = Object(globalThis) as unknown as RootShape;
  function bootstrapPageLifecycle(name: string, opts?: LifecycleOpts | null): LcLike {
    const L = root.PageLifecycle;
    const o = opts || {};
    const merged: Record<string, unknown> = Object.assign({}, o);
    if (typeof merged.continuesOnLeave !== 'function'
      && root.JobQueue && typeof root.JobQueue.continuesOnLeave === 'function') {
      merged.continuesOnLeave = root.JobQueue.continuesOnLeave;
    }
    if (L && typeof L.create === 'function') return L.create(name, merged);
    const noop = (): void => {};
    return {
      name,
      beginRun(): RunHandle {
        return {
          stale: () => false,
          current: () => true,
          trackJob: (id: unknown) => id,
          forgetJob: noop,
          finally(fn: () => void) { try { fn(); } catch (e) {} return true; },
          killJobs: noop,
        };
      },
      leave(): void {
        if (opts && typeof opts.onLeave === 'function') {
          try { opts.onLeave(); } catch (e) {}
        }
      },
      enter(): void {
        if (opts && typeof opts.onEnter === 'function') {
          try { opts.onEnter(); } catch (e) {}
        }
      },
      isAlive: () => true,
      seq: () => 0,
      pending: () => 0,
    };
  }
  function registerPageLifecycle(name: string, opts?: LifecycleOpts | null): LcLike {
    const lc = bootstrapPageLifecycle(name, opts);
    const App = root.App;
    if (App && typeof App.onCleanup === 'function') App.onCleanup(() => lc.leave());
    if (App && typeof App.onEnter === 'function') App.onEnter(() => lc.enter());
    return lc;
  }
  function shouldKillJob(jobId: string | null | undefined): boolean {
    if (!jobId) return false;
    const Q = root.JobQueue;
    if (!Q || typeof Q.continuesOnLeave !== 'function') return true;
    try { return !Q.continuesOnLeave(jobId); } catch (e) { return true; }
  }
  const g = root;
  g.bootstrapPageLifecycle = bootstrapPageLifecycle;
  g.registerPageLifecycle = registerPageLifecycle;
  g.shouldKillJob = shouldKillJob;
})();
