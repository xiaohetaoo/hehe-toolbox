"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.parsePyLauncher = parsePyLauncher;
exports.parseWherePaths = parseWherePaths;
exports.parseNodeVersion = parseNodeVersion;
exports.parseJavaVersion = parseJavaVersion;
exports.parseGccVersion = parseGccVersion;
exports.summarize = summarize;
function parsePyLauncher(text) {
    const out = [];
    for (const raw of String(text == null ? '' : text).split(/\r?\n/)) {
        const line = raw.trim();
        if (!line)
            continue;
        const m = /^-V:(\d+(?:\.\d+)*)\s*(\*)?\s+(.+)$/.exec(line) || /^-(\d+(?:\.\d+)*)(?:-\d+)?\s*(\*)?\s+(.+)$/.exec(line);
        if (!m)
            continue;
        const exe = m[3].trim().replace(/^"(.*)"$/, '$1');
        if (!/python\.exe$/i.test(exe))
            continue;
        out.push({ version: m[1], path: exe, isDefault: !!m[2] });
    }
    return out;
}
function parseWherePaths(text) {
    return String(text == null ? '' : text).split(/\r?\n/).map((s) => s.trim().replace(/^"(.*)"$/, '$1')).filter((s) => s && /^[A-Za-z]:[\\/]/.test(s));
}
function parseNodeVersion(text) {
    const m = /v?(\d+\.\d+\.\d+)/.exec(String(text == null ? '' : text));
    return m ? m[1] : '';
}
function parseJavaVersion(text) {
    const s = String(text == null ? '' : text);
    const m = /(?:openjdk|java)\s+version\s+"([^"]+)"/i.exec(s) || /version\s+"([^"]+)"/i.exec(s);
    return m ? m[1].trim() : '';
}
function parseGccVersion(text) {
    const m = /(\d+\.\d+\.\d+)/.exec(String(text == null ? '' : text));
    return m ? m[1] : '';
}
function summarize(id, facts) {
    const paths = (facts && facts.paths) || [];
    const version = String((facts && facts.version) || '').trim();
    const found = !!(paths.length || version);
    return { id, found, version, path: paths[0] || '', paths, source: String((facts && facts.source) || '') };
}
