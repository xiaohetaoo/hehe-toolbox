'use strict';
/* 主进程延迟装配协调器：主窗 dom-ready 前到达的预热/定时器请求先排队，
 * 等剩余 IPC 与清扫装配完成后再按到达顺序执行；回调异常不影响启动流程。 */
export interface StartupDefer {
  begin(): boolean;
  run(fn: () => void): void;
  markReady(): void;
}
export function createStartupDefer(): StartupDefer {
  let started = false;
  let ready = false;
  const queue: Array<() => void> = [];
  function safeRun(fn: () => void): void {
    try { fn(); } catch (e) { /* 启动延迟回调失败不影响主流程 */ }
  }
  return {
    begin(): boolean {
      if (started) return false;
      started = true;
      return true;
    },
    run(fn: () => void): void {
      if (ready) safeRun(fn);
      else queue.push(fn);
    },
    markReady(): void {
      ready = true;
      const pending = queue.splice(0);
      for (const fn of pending) safeRun(fn);
    },
  };
}
export interface HomeInteractiveGate {
  onReady(fn: () => void): void;
  notify(): void;
  armFallback(ms: number): void;
}
export function createHomeInteractiveGate(): HomeInteractiveGate {
  let seen = false;
  const waiters: Array<() => void> = [];
  function safeRun(fn: () => void): void { try { fn(); } catch (e) { /* 单个延后任务失败不能影响首屏 */ } }
  return {
    onReady(fn: () => void): void {
      if (seen) { safeRun(fn); return; }
      waiters.push(fn);
    },
    notify(): void {
      if (seen) return;
      seen = true;
      for (const fn of waiters.splice(0)) safeRun(fn);
    },
    armFallback(ms: number): void {
      const timer = setTimeout(() => { if (seen) return; seen = true; for (const fn of waiters.splice(0)) safeRun(fn); }, ms);
      if (timer && typeof timer.unref === 'function') timer.unref();
    },
  };
}
