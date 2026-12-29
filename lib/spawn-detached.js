"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.spawnDetached = spawnDetached;
exports.spawnChecked = spawnChecked;
/* 火后不理的子进程统一入口（TypeScript 源）。 */
const childProcess = require("child_process");
function spawnDetached(cmd, args, opts) {
    try {
        const child = childProcess.spawn(cmd, args || [], Object.assign({ windowsHide: true }, opts || {}));
        child.on('error', () => { });
        try {
            child.unref();
        }
        catch (e) { /* 已退出/无句柄时忽略 */ }
        return child;
    }
    catch (e) {
        return null;
    }
}
function spawnChecked(cmd, args, opts) {
    return new Promise((resolve, reject) => {
        let child;
        try {
            child = childProcess.spawn(cmd, args || [], Object.assign({ windowsHide: false }, opts || {}));
        }
        catch (e) {
            reject(e);
            return;
        }
        let settled = false;
        let timer = null;
        const finish = (err) => {
            if (settled)
                return;
            settled = true;
            if (timer) {
                clearTimeout(timer);
                timer = null;
            }
            child.on('error', () => { });
            if (err)
                reject(err);
            else {
                try {
                    child.unref();
                }
                catch (e) { /* 已退出/无句柄时忽略 */ }
                resolve(child);
            }
        };
        child.once('spawn', () => finish(null));
        child.once('error', (err) => finish(err));
        timer = setTimeout(() => finish(null), 1200);
    });
}
