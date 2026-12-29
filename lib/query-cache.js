"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_TTL_MS = void 0;
exports.makeCached = makeCached;
exports.warmUp = warmUp;
/* 只读查询的 TTL 缓存 + 后台预热（TypeScript 源）。 */
exports.DEFAULT_TTL_MS = 60000;
function makeCached(loader, opts) {
    const ttlMs = (opts && opts.ttlMs) || exports.DEFAULT_TTL_MS;
    const name = (opts && opts.name) || 'cache';
    let value;
    let at = 0;
    let gen = 0;
    let inflight = null;
    let hits = 0;
    let misses = 0;
    let errors = 0;
    const fresh = () => at > 0 && (Date.now() - at) < ttlMs;
    async function get(force) {
        if (!force && fresh()) {
            hits++;
            return value;
        }
        if (force)
            gen++;
        else if (inflight && inflight.gen === gen)
            return inflight.p;
        misses++;
        const myGen = gen;
        const token = { gen: myGen, p: Promise.resolve() };
        token.p = Promise.resolve()
            .then(() => loader())
            .then((v) => {
            if (myGen === gen) {
                value = v;
                at = Date.now();
            }
            return v;
        })
            .catch((e) => {
            errors++;
            if (at > 0)
                return value;
            throw e;
        })
            .finally(() => {
            if (inflight === token)
                inflight = null;
        });
        inflight = token;
        return token.p;
    }
    function invalidate() { gen++; at = 0; value = undefined; }
    function peek() {
        return { has: at > 0, age: at > 0 ? Date.now() - at : -1, fresh: fresh(), value };
    }
    function stats() {
        return { name, hits, misses, errors, hasValue: at > 0, ageMs: at > 0 ? Date.now() - at : -1 };
    }
    return { get, invalidate, peek, stats };
}
function warmUp(tasks, opts) {
    const startDelay = (opts && opts.startDelayMs) || 3000;
    const gap = (opts && opts.gapMs) || 300;
    const onDone = (opts && opts.onDone) || (() => { });
    const result = { started: false, done: [], failed: [], cancel: () => { } };
    const timer = setTimeout(async () => {
        result.started = true;
        for (const t of tasks) {
            try {
                await t.warm();
                result.done.push(t.name);
            }
            catch (e) {
                const err = e && typeof e === 'object' && 'message' in e ? String(e.message || e) : String(e);
                result.failed.push({ name: t.name, err: err.slice(0, 60) });
            }
            await new Promise((r) => setTimeout(r, gap));
        }
        onDone(result);
    }, startDelay);
    const handle = timer;
    if (typeof handle.unref === 'function')
        handle.unref();
    result.cancel = () => { clearTimeout(timer); };
    return result;
}
