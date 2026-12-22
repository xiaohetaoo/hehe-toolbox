"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createHashFileMulti = createHashFileMulti;
/* 多算法文件哈希（从 ipc/fs-ops.js 拆出）：优先在 worker_threads 中流式计算，
 * worker 不可用时回退到主线程流式读取；保留进度、可取消与任务表登记语义。 */
const nodePath = require("path");
function isWorkerMessage(v) {
    return !!v && typeof v === 'object';
}
function loadWorkerThreads() {
    try {
        return require('worker_threads');
    }
    catch (e) {
        return null;
    }
}
function createHashFileMulti(deps) {
    const { fs, fsp, path, crypto, jobs, setLatestCancelable, send, nextJobSeq, HASH_ALGOS } = deps;
    function runInline(p, uniq, size, id, cancelRef) {
        const hashers = {};
        for (const a of uniq)
            hashers[a] = crypto.createHash(a);
        return new Promise((resolve, reject) => {
            let done = 0;
            let last = 0;
            let settled = false;
            if (typeof fs.createReadStream !== 'function') {
                reject(new Error('当前环境不支持流式读取'));
                return;
            }
            const rs = fs.createReadStream(p, { highWaterMark: 1 << 20 });
            const finish = (err, val) => {
                if (settled)
                    return;
                settled = true;
                try {
                    if (rs.destroy)
                        rs.destroy();
                }
                catch (e) { /* 忽略销毁错误 */ }
                if (err)
                    reject(err);
                else
                    resolve(val);
            };
            rs.on('data', (chunk) => {
                if (cancelRef.canceled)
                    return finish(new Error('已取消'));
                const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                for (const a of uniq)
                    hashers[a].update(buf);
                done += buf.length;
                const now = Date.now();
                if (now - last >= 100) {
                    last = now;
                    send('job:progress', { id, kind: 'hash', file: p, done, total: size });
                }
            });
            rs.on('end', () => {
                const hex = {};
                for (const a of uniq)
                    hex[a] = hashers[a].digest('hex');
                finish(null, { hex, size });
            });
            rs.on('error', (err) => finish(err));
        });
    }
    function runWorker(p, uniq, size, id, cancelRef) {
        const WT = loadWorkerThreads();
        if (!WT || deps.useWorker === false)
            return Promise.reject(new Error('WORKER_UNAVAILABLE'));
        const workerScript = nodePath.join(__dirname, 'hash-worker.js');
        return new Promise((resolve, reject) => {
            let settled = false;
            let worker;
            try {
                worker = new WT.Worker(workerScript, { workerData: { file: p, algos: uniq } });
            }
            catch (e) {
                reject(new Error('WORKER_UNAVAILABLE'));
                return;
            }
            cancelRef.worker = worker;
            cancelRef.reject = reject;
            const finish = (err, val) => {
                if (settled)
                    return;
                settled = true;
                cancelRef.worker = null;
                cancelRef.reject = null;
                try {
                    void worker.terminate();
                }
                catch (e) { /* 忽略终止错误 */ }
                if (err)
                    reject(err);
                else
                    resolve(val);
            };
            worker.on('message', (raw) => {
                if (!isWorkerMessage(raw))
                    return;
                if (raw.type === 'progress' && typeof raw.done === 'number') {
                    if (cancelRef.canceled)
                        return;
                    send('job:progress', { id, kind: 'hash', file: p, done: raw.done, total: size });
                    return;
                }
                if (raw.type === 'result' && raw.hex && typeof raw.hex === 'object') {
                    finish(null, { hex: raw.hex, size: typeof raw.size === 'number' ? raw.size : size });
                }
            });
            worker.on('error', (err) => {
                if (cancelRef.canceled)
                    finish(new Error('已取消'));
                else
                    finish(err);
            });
            worker.on('exit', (code) => {
                if (settled)
                    return;
                if (cancelRef.canceled)
                    finish(new Error('已取消'));
                else
                    finish(new Error('哈希 worker 异常退出（' + code + '）'));
            });
        });
    }
    return async function hashFileMulti(p, algos) {
        const list = (Array.isArray(algos) && algos.length ? algos : ['sha256']);
        for (const a of list)
            if (!HASH_ALGOS.includes(a))
                throw new Error('不支持的算法: ' + a);
        const uniq = [...new Set(list)];
        const st = await fsp.stat(p);
        const id = 'job' + nextJobSeq();
        const cancelRef = { canceled: false, worker: null, reject: null };
        const cancel = () => {
            cancelRef.canceled = true;
            if (cancelRef.worker) {
                try {
                    void cancelRef.worker.terminate();
                }
                catch (e) { /* 忽略终止错误 */ }
            }
            if (cancelRef.reject)
                cancelRef.reject(new Error('已取消'));
        };
        jobs.set(id, { cancel, label: '哈希计算：' + path.basename(p) });
        setLatestCancelable(cancel);
        try {
            if (cancelRef.canceled)
                throw new Error('已取消');
            try {
                return await runWorker(p, uniq, st.size, id, cancelRef);
            }
            catch (err) {
                const code = err instanceof Error ? err.message : '';
                if (code !== 'WORKER_UNAVAILABLE' || cancelRef.canceled)
                    throw err;
                return await runInline(p, uniq, st.size, id, cancelRef);
            }
        }
        finally {
            cancelRef.worker = null;
            cancelRef.reject = null;
            jobs.delete(id);
        }
    };
}
