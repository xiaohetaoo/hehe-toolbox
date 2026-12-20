/* 渲染层性能观测（无依赖，常驻约 1KB）：
 *  - 记录导航关键时间（DOMContentLoaded / load / 首帧）
 *  - 记录 >50ms 的 longtask（主线程阻塞）
 *  - 记录 pointerdown 到下一帧 >80ms 的慢交互
 * 只保留最近 50 条，供排查卡顿时在控制台调用 PerfMetrics.snapshot() 查看。 */
(function () {
  'use strict';
  const w = /** @type {any} */ (window);
  const longTasks = [];
  const slowInputs = [];
  const marks = [];
  const LIMIT = 50;

  function pushCapped(arr, item) {
    arr.push(item);
    if (arr.length > LIMIT) arr.shift();
  }

  if (typeof w.PerformanceObserver === 'function') {
    try {
      const obs = new w.PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          pushCapped(longTasks, { start: Math.round(e.startTime), dur: Math.round(e.duration) });
        }
      });
      obs.observe({ entryTypes: ['longtask'] });
    } catch (e) { /* 旧内核不支持 longtask */ }
  }

  /* 慢交互：pointerdown 到下一个绘制帧超过 80ms，记下耗时与目标标签。 */
  document.addEventListener('pointerdown', (ev) => {
    const start = w.performance.now();
    const target = /** @type {any} */ (ev.target);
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
    mark(name) {
      pushCapped(marks, { name: String(name || 'mark'), at: Math.round(w.performance.now()) });
    },
    snapshot() {
      let nav = null;
      try {
        const n = w.performance.getEntriesByType('navigation')[0];
        if (n) {
          nav = {
            dcl: Math.round(n.domContentLoadedEventEnd || 0),
            load: Math.round(n.loadEventEnd || 0),
            firstPaint: Math.round((w.performance.getEntriesByType('paint')[0] || {}).startTime || 0),
          };
        }
      } catch (e) { /* 忽略 */ }
      return { navigation: nav, marks: marks.slice(), longTasks: longTasks.slice(), slowInputs: slowInputs.slice() };
    },
  };
})();