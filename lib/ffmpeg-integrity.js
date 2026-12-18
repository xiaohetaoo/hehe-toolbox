'use strict';
/* FFmpeg 下载包完整性校验与解压前检查（从 ipc/media-ffmpeg.js 拆出：
 * 该文件受巨型文件行数棘轮约束，且这些规则可以被直接喂入参单测）。 */
const fs = require('fs');
const crypto = require('crypto');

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
  if (!/^[a-f0-9]{64}$/.test(want)) throw new Error('下载源缺少有效的 SHA-256 校验值，已拒绝安装');
  const got = await sha256File(file);
  if (got !== want) throw new Error((label || '下载文件') + ' SHA-256 校验失败，文件可能损坏或被替换，已拒绝安装');
  return got;
}

/* zip 解压前的纵深限制：条目数、单条/累计声明大小、所有条目的路径穿越，
 * 以及 exe 目标唯一性。返回要解压的 exe 条目列表；越界/重复直接抛错。 */
function collectZipTargets(entries) {
  const list = Array.isArray(entries) ? entries : [];
  if (list.length > 5000) throw new Error('ffmpeg 安装包条目过多，已拒绝解压');
  let totalDeclared = 0;
  const seen = new Set();
  const targets = [];
  for (const entry of list) {
    const n = String((entry && entry.entryName) || '').replace(/\\/g, '/');
    if (!n) continue;
    if (n.startsWith('/') || /^[A-Za-z]:/.test(n) || n.split('/').includes('..')) {
      throw new Error('ffmpeg 安装包包含不安全路径：' + n);
    }
    const declared = Number(entry.header && entry.header.size);
    if (!Number.isFinite(declared) || declared < 0 || declared > 300 * 1024 * 1024) {
      throw new Error('ffmpeg 安装包条目大小异常，已拒绝解压');
    }
    totalDeclared += declared;
    if (totalDeclared > 1024 * 1024 * 1024) throw new Error('ffmpeg 安装包解压总量异常，已拒绝解压');
    const lower = n.toLowerCase();
    if (lower === 'ffmpeg.exe' || lower === 'ffprobe.exe' || lower.endsWith('/ffmpeg.exe') || lower.endsWith('/ffprobe.exe')) {
      const baseName = lower.split('/').pop();
      if (seen.has(baseName)) throw new Error('ffmpeg 安装包包含重复的 ' + baseName);
      seen.add(baseName);
      targets.push(entry);
    }
  }
  return targets;
}

module.exports = { sha256File, verifyDownloadedSha256, collectZipTargets };