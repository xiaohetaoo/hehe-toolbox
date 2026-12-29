"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PERMISSION_ALLOWED = exports.PAGE_SET = exports.PAGES = void 0;
exports.isPageUnder = isPageUnder;
exports.isTrustedPage = isTrustedPage;
exports.isTrustedSender = isTrustedSender;
exports.isMainAppPage = isMainAppPage;
exports.permissionAllowed = permissionAllowed;
exports.bindSessionPermissions = bindSessionPermissions;
exports.clampCaptureRect = clampCaptureRect;
const urlMod = require("url");
const PAGES = ['index.html', 'index.bundled.html', 'splash.html', 'ruler.html', 'pin.html', 'snip.html'];
exports.PAGES = PAGES;
const PAGE_SET = new Set(PAGES.map((p) => p.toLowerCase()));
exports.PAGE_SET = PAGE_SET;
function norm(p) {
    let s = String(p).replace(/\\/g, '/');
    s = s.replace(/\/+/g, '/');
    s = s.replace(/^\/([a-z]):/i, '$1:');
    s = s.replace(/\/$/, '');
    return s.toLowerCase();
}
function stripDrive(s) {
    return s.replace(/^[a-z]:\//i, '');
}
const JUNCTION_PREFIXES = ['program files', 'program files (x86)', 'progra~1', 'progra~2'];
function hasWindowsApps(s) {
    return String(s).split('/').includes('windowsapps');
}
function isPageUnder(filePath, appRoot) {
    const f = norm(filePath);
    const r = norm(appRoot);
    if (!f || !r || f === r)
        return false;
    let page = null;
    for (const p of PAGES) {
        if (f.endsWith('/' + p)) {
            page = p;
            break;
        }
    }
    if (!page)
        return false;
    const fileDir = f.slice(0, -(page.length + 1));
    const dirNoDrive = stripDrive(fileDir);
    const rootNoDrive = stripDrive(r);
    if (!dirNoDrive || !rootNoDrive)
        return false;
    if (dirNoDrive === rootNoDrive)
        return true;
    if (!hasWindowsApps(dirNoDrive) || !hasWindowsApps(rootNoDrive))
        return false;
    const withPrefix = (long, short) => JUNCTION_PREFIXES.some((p) => long === p + '/' + short);
    return withPrefix(dirNoDrive, rootNoDrive) || withPrefix(rootNoDrive, dirNoDrive);
}
function isTrustedPage(url, appRoot) {
    try {
        const parsed = new urlMod.URL(String(url));
        if (parsed.protocol !== 'file:' || parsed.host)
            return false;
        const filePath = urlMod.fileURLToPath(parsed);
        return isPageUnder(filePath, appRoot);
    }
    catch (e) {
        return false;
    }
}
function isTrustedSender(event, appRoot) {
    try {
        const ev = event;
        const frame = ev && ev.senderFrame;
        return !!frame && frame === (ev && ev.sender && ev.sender.mainFrame) && isTrustedPage(frame.url, appRoot);
    }
    catch (e) {
        return false;
    }
}
const PERMISSION_ALLOWED = Object.freeze(['media', 'notifications', 'fullscreen']);
exports.PERMISSION_ALLOWED = PERMISSION_ALLOWED;
const PERMISSION_SET = new Set(PERMISSION_ALLOWED);
function isMainAppPage(u, appRoot) {
    if (!u || !isTrustedPage(u, appRoot))
        return false;
    try {
        const p = new urlMod.URL(String(u)).pathname.toLowerCase();
        return p.endsWith('/index.html') || p.endsWith('/index.bundled.html');
    }
    catch (e) {
        return false;
    }
}
function permissionAllowed(wc, permission, requestingUrl, mediaTypes, appRoot) {
    if (!wc || typeof wc.getURL !== 'function')
        return false;
    if (!PERMISSION_SET.has(permission))
        return false;
    const pageUrl = wc.getURL();
    if (!isMainAppPage(pageUrl, appRoot))
        return false;
    if (requestingUrl && !isMainAppPage(requestingUrl, appRoot))
        return false;
    if (permission === 'media' && Array.isArray(mediaTypes) && mediaTypes.length) {
        if (mediaTypes.some((t) => String(t).toLowerCase() !== 'video'))
            return false;
    }
    return true;
}
function bindSessionPermissions(ses, appRoot) {
    ses.setPermissionRequestHandler((wc, permission, callback, details) => {
        const d = details || {};
        const requestingUrl = typeof d.requestingUrl === 'string' ? d.requestingUrl : '';
        const mediaTypes = Array.isArray(d.mediaTypes) ? d.mediaTypes : [];
        const granted = permissionAllowed(wc, permission, requestingUrl, mediaTypes, appRoot);
        if (!granted)
            console.warn('[security] 拒绝权限请求：', permission, requestingUrl || (wc && wc.getURL && wc.getURL()));
        callback(granted);
    });
    ses.setPermissionCheckHandler((wc, permission, requestingOrigin, details) => {
        const d = details || {};
        const requestingUrl = (typeof d.requestingUrl === 'string' && d.requestingUrl) ? d.requestingUrl : '';
        const mediaTypes = Array.isArray(d.mediaTypes) ? d.mediaTypes : [];
        return permissionAllowed(wc, permission, requestingUrl, mediaTypes, appRoot);
    });
}
function clampCaptureRect(contentSize, rect) {
    if (!rect)
        return { opts: undefined };
    const r = rect;
    const rx = Number(r.x), ry = Number(r.y), rw = Number(r.width), rh = Number(r.height);
    if (![rx, ry, rw, rh].every(Number.isFinite))
        return { invalid: true };
    const cw = Math.max(0, Math.floor(Number(contentSize && contentSize[0]) || 0));
    const ch = Math.max(0, Math.floor(Number(contentSize && contentSize[1]) || 0));
    if (cw <= 0 || ch <= 0)
        return { invalid: true };
    const fx = Math.floor(rx), fy = Math.floor(ry), fw = Math.floor(rw), fh = Math.floor(rh);
    if (fx >= cw || fy >= ch || fx + fw <= 0 || fy + fh <= 0)
        return { invalid: true };
    const x = Math.max(0, Math.min(cw - 1, fx));
    const y = Math.max(0, Math.min(ch - 1, fy));
    const width = Math.min(cw - x, fw);
    const height = Math.min(ch - y, fh);
    if (!(width > 0) || !(height > 0))
        return { invalid: true };
    return { opts: { x, y, width, height } };
}
