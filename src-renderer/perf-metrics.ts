/* 渲染层性能观测（TypeScript 源）。 */
(function () {
  'use strict';
  interface MarkRec { name: string; at: number }
  interface LongTaskRec { start: number; dur: number }
  interface SlowInputRec { at: number; ms: number; tag: string }
  interface NavRec { dcl: number; load: number; firstPaint: number }
  const w = Object(window) as unknown as {
    PerformanceObserver?: new (cb: (list: { getEntries: () => Array<{ startTime: number; duration: number }> }) => void) => { observe: (o: { entryTypes: string[] }) => void };
    performance: Performance;
    requestAnimationFrame: (cb: FrameRequestCallback) => number;
    addEventListener: (t: string, cb: () => void, o?: AddEventListenerOptions) => void;
    PerfMetrics?: unknown;
  };
  const longTasks: LongTaskRec[] = [];
  const slowInputs: SlowInputRec[] = [];
  const marks: MarkRec[] = [];
  const LIMIT = 50;
  function pushCapped<T>(arr: T[], item: T): void {
    arr.push(item);
    if (arr.length > LIMIT) arr.shift();
  }
  if (typeof w.PerformanceObserver === 'function') {
    try {
      const Obs = w.PerformanceObserver;
      const obs = new Obs((list) => {
        for (const e of list.getEntries()) pushCapped(longTasks, { start: Math.round(e.startTime), dur: Math.round(e.duration) });
      });
      obs.observe({ entryTypes: ['longtask'] });
    } catch (e) { /* 旧内核不支持 longtask */ }
  }
  document.addEventListener('pointerdown', (ev) => {
    const start = w.performance.now();
    const target = Object(ev.target) as { tagName?: unknown } | null;
    const tag = target && target.tagName ? String(target.tagName).toLowerCase() : '';
    w.requestAnimationFrame(() => {
      const dt = Math.round(w.performance.now() - start);
      if (dt > 80) pushCapped(slowInputs, { at: Math.round(start), ms: dt, tag });
    });
  }, { capture: true, passive: true });
  w.addEventListener('DOMContentLoaded', () => {
    pushCapped(marks, { name: 'domcontentloaded', at: Math.round(w.performance.now()) });
  }, { once: true });
  w.addEventListener('load', () => {
    pushCapped(marks, { name: 'load', at: Math.round(w.performance.now()) });
  }, { once: true });
  w.PerfMetrics = {
    mark(name: unknown) {
      pushCapped(marks, { name: String(name || 'mark'), at: Math.round(w.performance.now()) });
    },
    snapshot() {
      let nav: NavRec | null = null;
      try {
        const navEntries = w.performance.getEntriesByType('navigation') as Array<{ domContentLoadedEventEnd?: number; loadEventEnd?: number }>;
        const n = navEntries[0];
        if (n) {
          const paints = w.performance.getEntriesByType('paint') as Array<{ startTime?: number }>;
          nav = {
            dcl: Math.round(n.domContentLoadedEventEnd || 0),
            load: Math.round(n.loadEventEnd || 0),
            firstPaint: Math.round((paints[0] || {}).startTime || 0),
          };
        }
      } catch (e) { /* 忽略 */ }
      return { navigation: nav, marks: marks.slice(), longTasks: longTasks.slice(), slowInputs: slowInputs.slice() };
    },
  };
})();
