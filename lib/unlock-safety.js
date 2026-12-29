"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PROTECTED_PROC_PID_MAX = exports.PROTECTED_PROC_NAMES = void 0;
exports.canKillForUnlock = canKillForUnlock;
exports.partitionLockers = partitionLockers;
exports.unlockSummary = unlockSummary;
exports.PROTECTED_PROC_NAMES = new Set([
    'system', 'registry', 'smss', 'csrss', 'wininit', 'services', 'winlogon', 'lsass',
    'lsaiso', 'fontdrvhost', 'dwm', 'memory compression', 'secure system', 'msmpeng',
    'svchost', 'explorer',
]);
exports.PROTECTED_PROC_PID_MAX = 1000;
function selfOrParentReason(pid, o) {
    if (Number.isFinite(o.selfPid) && pid === Number(o.selfPid)) {
        return '这是本程序自己（结束它会中断正在进行的任务），请改为关闭占用文件的那个程序';
    }
    if (Array.isArray(o.parentChain) && o.parentChain.map(Number).includes(pid)) {
        return '这是启动本程序的上级进程，结束它会连带关闭本程序';
    }
    return '';
}
function protectedProcessReason(proc, pid) {
    if (pid <= exports.PROTECTED_PROC_PID_MAX) {
        return 'PID ' + pid + ' 落在低号段（≤' + exports.PROTECTED_PROC_PID_MAX +
            '），通常是系统进程。结束它可能造成不可逆损坏 —— 请用任务管理器确认后再操作';
    }
    const rawName = String((proc && (proc.procName || proc.name)) || '').trim();
    const name = rawName.replace(/^.*[\\/]/, '').replace(/\.exe$/i, '').trim().toLowerCase();
    if (name && exports.PROTECTED_PROC_NAMES.has(name)) {
        return '「' + name + '」是系统关键进程，结束它会导致蓝屏或强制重启';
    }
    if (proc && proc.type === 'service') {
        return '这是系统服务，请到「服务管理」里停止它（直接结束会被系统立刻拉起）';
    }
    return '';
}
function canKillForUnlock(proc, opts) {
    const o = opts || {};
    const pid = Number(proc && proc.pid);
    if (!Number.isInteger(pid) || pid <= 0) {
        return { ok: false, reason: '进程 ID 无效，无法结束' };
    }
    const selfReason = selfOrParentReason(pid, o);
    if (selfReason)
        return { ok: false, reason: selfReason };
    const protectedReason = protectedProcessReason(proc, pid);
    if (protectedReason)
        return { ok: false, reason: protectedReason };
    return { ok: true, reason: '' };
}
function partitionLockers(lockers, opts) {
    const killable = [];
    const blocked = [];
    const list = Array.isArray(lockers) ? lockers : [];
    for (const entry of list) {
        const it = entry && typeof entry === 'object' ? entry : {};
        const r = canKillForUnlock(it, opts);
        if (r.ok)
            killable.push(it);
        else {
            const rawName = it.procName || it.name;
            blocked.push({
                pid: it.pid,
                name: rawName || ('PID ' + it.pid),
                reason: r.reason,
            });
        }
    }
    return { killable, blocked };
}
function briefLabel(x) {
    return x.name || ('PID ' + x.pid);
}
function unlockSummary(r) {
    const o = r || {};
    const killed = Array.isArray(o.killed) ? o.killed : [];
    const failed = Array.isArray(o.failed) ? o.failed : [];
    const blocked = Array.isArray(o.blocked) ? o.blocked : [];
    const parts = [];
    if (killed.length)
        parts.push('已结束 ' + killed.length + ' 个进程（' + killed.map(briefLabel).join('、') + '）');
    if (failed.length)
        parts.push(failed.length + ' 个结束失败（' + failed.map((x) => briefLabel(x) + '：' + (x.error || '未知原因')).join('；') + '）');
    if (blocked.length)
        parts.push(blocked.length + ' 个不允许结束（' + blocked.map((x) => briefLabel(x) + '：' + (x.reason || '')).join('；') + '）');
    if (!parts.length)
        parts.push('没有需要结束的进程');
    if (o.stillLocked)
        parts.push('但文件仍然被占用 —— 可能还有其它进程或驱动在用它，建议重启后再试');
    if (o.recheckFailed && !o.stillLocked) {
        parts.push('但复核时没查到占用状态（Restart Manager 查询失败），是否真的解开请直接试一次删除确认');
    }
    return parts.join('；');
}
