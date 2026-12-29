'use strict';
/* 页面生命周期辅助（渲染层，TypeScript 源）。 */
(function () {
    const root = Object(globalThis);
    function bootstrapPageLifecycle(name, opts) {
        const L = root.PageLifecycle;
        const o = opts || {};
        const merged = Object.assign({}, o);
        if (typeof merged.continuesOnLeave !== 'function'
            && root.JobQueue && typeof root.JobQueue.continuesOnLeave === 'function') {
            merged.continuesOnLeave = root.JobQueue.continuesOnLeave;
        }
        if (L && typeof L.create === 'function')
            return L.create(name, merged);
        const noop = () => { };
        return {
            name,
            beginRun() {
                return {
                    stale: () => false,
                    current: () => true,
                    trackJob: (id) => id,
                    forgetJob: noop,
                    finally(fn) { try {
                        fn();
                    }
                    catch (e) { } return true; },
                    killJobs: noop,
                };
            },
            leave() {
                if (opts && typeof opts.onLeave === 'function') {
                    try {
                        opts.onLeave();
                    }
                    catch (e) { }
                }
            },
            enter() {
                if (opts && typeof opts.onEnter === 'function') {
                    try {
                        opts.onEnter();
                    }
                    catch (e) { }
                }
            },
            isAlive: () => true,
            seq: () => 0,
            pending: () => 0,
        };
    }
    function registerPageLifecycle(name, opts) {
        const lc = bootstrapPageLifecycle(name, opts);
        const App = root.App;
        if (App && typeof App.onCleanup === 'function')
            App.onCleanup(() => lc.leave());
        if (App && typeof App.onEnter === 'function')
            App.onEnter(() => lc.enter());
        return lc;
    }
    function shouldKillJob(jobId) {
        if (!jobId)
            return false;
        const Q = root.JobQueue;
        if (!Q || typeof Q.continuesOnLeave !== 'function')
            return true;
        try {
            return !Q.continuesOnLeave(jobId);
        }
        catch (e) {
            return true;
        }
    }
    const g = root;
    g.bootstrapPageLifecycle = bootstrapPageLifecycle;
    g.registerPageLifecycle = registerPageLifecycle;
    g.shouldKillJob = shouldKillJob;
})();
