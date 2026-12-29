"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.STARTUP_FILE_RE = void 0;
exports.asArray = asArray;
exports.normalizeTasks = normalizeTasks;
exports.normalizeServices = normalizeServices;
exports.normalizeStartupFolder = normalizeStartupFolder;
/* 开机自启「其他来源」归一化（TypeScript 源）。 */
const path = require("path");
const STARTUP_FILE_RE = /\.(lnk|exe|bat|cmd|vbs|js|url)$/i;
exports.STARTUP_FILE_RE = STARTUP_FILE_RE;
function asArray(v) {
    if (Array.isArray(v))
        return v;
    return v == null || v === '' ? [] : [v];
}
function pickTask(raw) {
    const t = raw;
    if (!t || !(t.TaskName || t.taskName))
        return null;
    const name = String(t.TaskName || t.taskName || '');
    const taskPath = String(t.TaskPath || t.taskPath || '\\');
    if (!name || /^\\\\?Microsoft(\\|$)/i.test(taskPath))
        return null;
    return { name, path: taskPath, state: String(t.State || t.state || '') };
}
function normalizeTasks(rows) {
    const list = [];
    for (const raw of asArray(rows)) {
        const item = pickTask(raw);
        if (item)
            list.push(item);
    }
    return list.sort((a, b) => (a.path + a.name).localeCompare(b.path + b.name));
}
function firstString(obj, keys) {
    for (const k of keys) {
        const v = obj[k];
        if (v)
            return String(v);
    }
    return '';
}
function pickService(raw) {
    const s = raw;
    if (!s)
        return null;
    const name = firstString(s, ['Name', 'name']);
    if (!name)
        return null;
    const startMode = firstString(s, ['StartMode', 'startMode']);
    if (startMode && !/^auto/i.test(startMode))
        return null;
    const displayName = firstString(s, ['DisplayName', 'displayName', 'Name', 'name']);
    return { name, displayName: displayName || name, state: firstString(s, ['State', 'state']), startMode };
}
function normalizeServices(rows) {
    const list = [];
    for (const raw of asArray(rows)) {
        const item = pickService(raw);
        if (item)
            list.push(item);
    }
    return list.sort((a, b) => a.displayName.localeCompare(b.displayName));
}
function isStartupEntry(e) {
    if (!e || !e.name || String(e.name).toLowerCase() === 'desktop.ini')
        return false;
    if (typeof e.isDirectory === 'function' && e.isDirectory())
        return false;
    if (typeof e.isFile === 'function' && !e.isFile())
        return false;
    return STARTUP_FILE_RE.test(String(e.name));
}
function normalizeStartupFolder(entries, dir) {
    const list = [];
    for (const raw of asArray(entries)) {
        const e = raw;
        if (!isStartupEntry(e))
            continue;
        list.push({ name: String(e && e.name), path: path.join(String(dir || ''), String(e && e.name)) });
    }
    return list.sort((a, b) => a.name.localeCompare(b.name));
}
