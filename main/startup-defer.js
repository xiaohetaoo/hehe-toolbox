'use strict';
Object.defineProperty(exports, "__esModule", { value: true });
exports.createStartupDefer = createStartupDefer;
exports.createHomeInteractiveGate = createHomeInteractiveGate;
function createStartupDefer() {
    let started = false;
    let ready = false;
    const queue = [];
    function safeRun(fn) {
        try {
            fn();
        }
        catch (e) { /* 启动延迟回调失败不影响主流程 */ }
    }
    return {
        begin() {
            if (started)
                return false;
            started = true;
            return true;
        },
        run(fn) {
            if (ready)
                safeRun(fn);
            else
                queue.push(fn);
        },
        markReady() {
            ready = true;
            const pending = queue.splice(0);
            for (const fn of pending)
                safeRun(fn);
        },
    };
}
function createHomeInteractiveGate() {
    let seen = false;
    const waiters = [];
    function safeRun(fn) { try {
        fn();
    }
    catch (e) { /* 单个延后任务失败不能影响首屏 */ } }
    return {
        onReady(fn) {
            if (seen) {
                safeRun(fn);
                return;
            }
            waiters.push(fn);
        },
        notify() {
            if (seen)
                return;
            seen = true;
            for (const fn of waiters.splice(0))
                safeRun(fn);
        },
        armFallback(ms) {
            const timer = setTimeout(() => { if (seen)
                return; seen = true; for (const fn of waiters.splice(0))
                safeRun(fn); }, ms);
            if (timer && typeof timer.unref === 'function')
                timer.unref();
        },
    };
}
