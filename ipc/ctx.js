"use strict";
/* 主进程 IPC 域的显式上下文：用实时 getter 把闭包状态委托给 main.js 的同一份变量。 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createIpcCtx = createIpcCtx;
function createIpcCtx(hosts) {
    for (const k of ['getWin', 'getJobs', 'nextJobSeq', 'getIsWin', 'getIsMac']) {
        if (typeof hosts[k] !== 'function')
            throw new TypeError('createIpcCtx: 缺少访问器 ' + k);
    }
    return {
        get win() { return hosts.getWin(); },
        get jobs() { return hosts.getJobs(); },
        get isWin() { return hosts.getIsWin(); },
        get isMac() { return hosts.getIsMac(); },
        send(ev, data) {
            const w = hosts.getWin();
            if (w && !w.isDestroyed())
                w.webContents.send(ev, data);
        },
        nextJobSeq() { return hosts.nextJobSeq(); },
    };
}
