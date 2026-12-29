/* 渲染层性能观测（TypeScript 源）。 */
(function () {
    'use strict';
    const w = Object(window);
    const longTasks = [];
    const slowInputs = [];
    const marks = [];
    const LIMIT = 50;
    function pushCapped(arr, item) {
        arr.push(item);
        if (arr.length > LIMIT)
            arr.shift();
    }
    if (typeof w.PerformanceObserver === 'function') {
        try {
            const Obs = w.PerformanceObserver;
            const obs = new Obs((list) => {
                for (const e of list.getEntries())
                    pushCapped(longTasks, { start: Math.round(e.startTime), dur: Math.round(e.duration) });
            });
            obs.observe({ entryTypes: ['longtask'] });
        }
        catch (e) { /* 旧内核不支持 longtask */ }
    }
    document.addEventListener('pointerdown', (ev) => {
        const start = w.performance.now();
        const target = Object(ev.target);
        const tag = target && target.tagName ? String(target.tagName).toLowerCase() : '';
        w.requestAnimationFrame(() => {
            const dt = Math.round(w.performance.now() - start);
            if (dt > 80)
                pushCapped(slowInputs, { at: Math.round(start), ms: dt, tag });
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
                const navEntries = w.performance.getEntriesByType('navigation');
                const n = navEntries[0];
                if (n) {
                    const paints = w.performance.getEntriesByType('paint');
                    nav = {
                        dcl: Math.round(n.domContentLoadedEventEnd || 0),
                        load: Math.round(n.loadEventEnd || 0),
                        firstPaint: Math.round((paints[0] || {}).startTime || 0),
                    };
                }
            }
            catch (e) { /* 忽略 */ }
            return { navigation: nav, marks: marks.slice(), longTasks: longTasks.slice(), slowInputs: slowInputs.slice() };
        },
    };
})();
