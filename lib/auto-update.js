"use strict";
/* 自动更新的纯逻辑部分：状态机、自动更新前提、安装确认与版本比较。 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.TRANSITIONS = exports.STATES = void 0;
exports.canTransition = canTransition;
exports.shouldApplyUpdateState = shouldApplyUpdateState;
exports.shouldAutoUpdate = shouldAutoUpdate;
exports.statusText = statusText;
exports.canInstall = canInstall;
exports.cmpVersion = cmpVersion;
exports.STATES = ['idle', 'checking', 'available', 'downloading', 'downloaded', 'error'];
exports.TRANSITIONS = {
    idle: ['checking'],
    checking: ['available', 'idle', 'error'],
    available: ['downloading', 'idle', 'error'],
    downloading: ['downloaded', 'error'],
    downloaded: ['idle', 'error'],
    error: ['checking', 'idle'],
};
function canTransition(from, to) {
    const allowed = exports.TRANSITIONS[from];
    return !!allowed && allowed.includes(to);
}
function shouldApplyUpdateState(from, to) {
    if (from === to)
        return true;
    return canTransition(from, to);
}
function shouldAutoUpdate(env) {
    const e = env || {};
    if (e.isStore)
        return { ok: false, reason: 'store' };
    if (!e.isPackaged)
        return { ok: false, reason: 'dev' };
    if (e.isPortable)
        return { ok: false, reason: 'portable' };
    if (!e.hasUpdateYml)
        return { ok: false, reason: 'no-metadata' };
    if (!e.enabled)
        return { ok: false, reason: 'disabled' };
    if (e.online === false)
        return { ok: false, reason: 'offline' };
    return { ok: true, reason: 'ok' };
}
function statusText(state, info, lang) {
    const i = info || {};
    const en = lang === 'en';
    switch (state) {
        case 'idle':
            return '';
        case 'checking':
            return en ? 'Checking for updates…' : '正在检查更新…';
        case 'available':
            return en
                ? 'Version ' + (i.version || '?') + ' is available'
                : '发现新版本 ' + (i.version || '?');
        case 'downloading': {
            const p = typeof i.percent === 'number' ? Math.round(i.percent) : null;
            if (p == null)
                return en ? 'Downloading update…' : '正在下载更新…';
            return en ? 'Downloading update… ' + p + '%' : '正在下载更新… ' + p + '%';
        }
        case 'downloaded':
            return en
                ? 'Version ' + (i.version || '?') + ' is ready. Restart to install.'
                : '新版本 ' + (i.version || '?') + ' 已下载完成，重启后安装';
        case 'error':
            return (en ? 'Update failed: ' : '更新失败：') + (i.error || (en ? 'unknown reason' : '未知原因'));
        default:
            return '';
    }
}
function canInstall(env) {
    const e = env || {};
    if (!e.downloaded)
        return { ok: false, reason: 'not-downloaded' };
    if (!e.userConfirmed)
        return { ok: false, reason: 'needs-confirm' };
    if (e.busy)
        return { ok: false, reason: 'busy' };
    return { ok: true, reason: 'ok' };
}
function cmpVersion(a, b) {
    const pa = String(a || '').replace(/^v/, '').split('.').map((x) => parseInt(x, 10) || 0);
    const pb = String(b || '').replace(/^v/, '').split('.').map((x) => parseInt(x, 10) || 0);
    const n = Math.max(pa.length, pb.length);
    for (let i = 0; i < n; i++) {
        const x = pa[i] || 0;
        const y = pb[i] || 0;
        if (x > y)
            return 1;
        if (x < y)
            return -1;
    }
    return 0;
}
