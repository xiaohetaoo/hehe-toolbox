"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ZIP_WORKER_MIN_BYTES = void 0;
exports.runZipWorker = runZipWorker;
/* 压缩包 worker 执行器：封装 worker_threads 的启动、超时、错误还原与终止。
 * worker 不可用（无 worker_threads、环境禁用或构造失败）返回 null，由调用方
 * 回退到原主线程实现；真正执行中的错误则把原始错误码与中文提示带回主线程。 */
const path = require("path");
function loadWorkerThreads() {
    try {
        return require('worker_threads');
    }
    catch (e) {
        return null;
    }
}
function isObject(v) {
    return !!v && typeof v === 'object';
}
function codedError(message, code) {
    const err = new Error(message);
    if (typeof code === 'string' && code)
        return Object.assign(err, { code });
    return err;
}
function runZipWorker(workerData, opts = {}) {
    if (opts.useWorker === false)
        return Promise.resolve(null);
    if (process.env.HEHE_ZIP_WORKER === '0')
        return Promise.resolve(null);
    const WT = loadWorkerThreads();
    if (!WT)
        return Promise.resolve(null);
    const script = path.join(__dirname, 'zip-worker.js');
    const timeoutMs = Number.isFinite(opts.timeoutMs) ? Math.max(1, Number(opts.timeoutMs)) : 10 * 60 * 1000;
    return new Promise((resolve, reject) => {
        let worker;
        try {
            worker = new WT.Worker(script, { workerData });
        }
        catch (e) {
            resolve(null);
            return;
        }
        let settled = false;
        let timer = null;
        const finish = (err, value) => {
            if (settled)
                return;
            settled = true;
            if (timer !== null) {
                clearTimeout(timer);
                timer = null;
            }
            try {
                void worker.terminate();
            }
            catch (e) { /* 忽略终止错误 */ }
            if (err)
                reject(err);
            else
                resolve(value || null);
        };
        timer = setTimeout(() => {
            finish(codedError('压缩包处理超时（' + Math.round(timeoutMs / 1000) + ' 秒），已终止后台任务', 'ZIP_WORKER_TIMEOUT'));
        }, timeoutMs);
        worker.on('message', (raw) => {
            if (!isObject(raw) || typeof raw.type !== 'string')
                return;
            if (raw.type === 'result' && isObject(raw.result)) {
                const result = raw.result;
                finish(null, { ...result, engine: 'worker' });
                return;
            }
            if (raw.type === 'error') {
                finish(codedError(typeof raw.message === 'string' ? raw.message : '压缩包处理失败', raw.code));
            }
        });
        worker.on('error', (err) => {
            finish(codedError(err && err.message ? err.message : '压缩包处理失败'));
        });
        worker.on('exit', (code) => {
            if (!settled)
                finish(codedError('压缩包后台任务提前退出（代码 ' + code + '）', 'ZIP_WORKER_EXIT'));
        });
    });
}
exports.ZIP_WORKER_MIN_BYTES = 2 * 1024 * 1024;
