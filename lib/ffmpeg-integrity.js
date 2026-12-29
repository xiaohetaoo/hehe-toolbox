"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.sha256File = sha256File;
exports.verifyDownloadedSha256 = verifyDownloadedSha256;
exports.collectZipTargets = collectZipTargets;
const fs = require("fs");
const crypto = require("crypto");
function sha256File(file) {
    return new Promise((resolve, reject) => {
        const h = crypto.createHash('sha256');
        const s = fs.createReadStream(file);
        s.on('error', reject);
        s.on('data', (d) => h.update(d));
        s.on('end', () => resolve(h.digest('hex')));
    });
}
async function verifyDownloadedSha256(file, expected, label) {
    const want = String(expected || '').toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(want))
        throw new Error('下载源缺少有效的 SHA-256 校验值，已拒绝安装');
    const got = await sha256File(file);
    if (got !== want)
        throw new Error((label || '下载文件') + ' SHA-256 校验失败，文件可能损坏或被替换，已拒绝安装');
    return got;
}
function entryName(entry) {
    const rec = entry;
    return String((rec && rec.entryName) || '').replace(/\\/g, '/');
}
function isUnsafePath(n) {
    return n.startsWith('/') || /^[A-Za-z]:/.test(n) || n.split('/').includes('..');
}
function declaredSize(entry) {
    const rec = entry;
    const d = Number(rec && rec.header && rec.header.size);
    if (!Number.isFinite(d) || d < 0 || d > 300 * 1024 * 1024)
        throw new Error('ffmpeg 安装包条目大小异常，已拒绝解压');
    return d;
}
function targetBase(lower) {
    if (lower === 'ffmpeg.exe' || lower === 'ffprobe.exe')
        return lower;
    if (lower.endsWith('/ffmpeg.exe'))
        return 'ffmpeg.exe';
    if (lower.endsWith('/ffprobe.exe'))
        return 'ffprobe.exe';
    return '';
}
function collectZipTargets(entries) {
    const list = Array.isArray(entries) ? entries : [];
    if (list.length > 5000)
        throw new Error('ffmpeg 安装包条目过多，已拒绝解压');
    let totalDeclared = 0;
    const seen = new Set();
    const targets = [];
    for (const entry of list) {
        const n = entryName(entry);
        if (!n)
            continue;
        if (isUnsafePath(n))
            throw new Error('ffmpeg 安装包包含不安全路径：' + n);
        totalDeclared += declaredSize(entry);
        if (totalDeclared > 1024 * 1024 * 1024)
            throw new Error('ffmpeg 安装包解压总量异常，已拒绝解压');
        const baseName = targetBase(n.toLowerCase());
        if (!baseName)
            continue;
        if (seen.has(baseName))
            throw new Error('ffmpeg 安装包包含重复的 ' + baseName);
        seen.add(baseName);
        targets.push(entry);
    }
    return targets;
}
