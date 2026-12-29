import fs = require('fs');
import crypto = require('crypto');

export interface ZipEntryLike {
  entryName?: unknown;
  header?: { size?: unknown };
}

export function sha256File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    const s = fs.createReadStream(file);
    s.on('error', reject);
    s.on('data', (d: Buffer | string) => h.update(d));
    s.on('end', () => resolve(h.digest('hex')));
  });
}

export async function verifyDownloadedSha256(file: string, expected: unknown, label?: string): Promise<string> {
  const want = String(expected || '').toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(want)) throw new Error('下载源缺少有效的 SHA-256 校验值，已拒绝安装');
  const got = await sha256File(file);
  if (got !== want) throw new Error((label || '下载文件') + ' SHA-256 校验失败，文件可能损坏或被替换，已拒绝安装');
  return got;
}

function entryName(entry: unknown): string {
  const rec = entry as ZipEntryLike | null | undefined;
  return String((rec && rec.entryName) || '').replace(/\\/g, '/');
}

function isUnsafePath(n: string): boolean {
  return n.startsWith('/') || /^[A-Za-z]:/.test(n) || n.split('/').includes('..');
}

function declaredSize(entry: unknown): number {
  const rec = entry as ZipEntryLike | null | undefined;
  const d = Number(rec && rec.header && rec.header.size);
  if (!Number.isFinite(d) || d < 0 || d > 300 * 1024 * 1024) throw new Error('ffmpeg 安装包条目大小异常，已拒绝解压');
  return d;
}

function targetBase(lower: string): string {
  if (lower === 'ffmpeg.exe' || lower === 'ffprobe.exe') return lower;
  if (lower.endsWith('/ffmpeg.exe')) return 'ffmpeg.exe';
  if (lower.endsWith('/ffprobe.exe')) return 'ffprobe.exe';
  return '';
}

export function collectZipTargets<T extends ZipEntryLike>(entries: readonly T[] | null | undefined): T[] {
  const list: readonly T[] = Array.isArray(entries) ? entries : [];
  if (list.length > 5000) throw new Error('ffmpeg 安装包条目过多，已拒绝解压');
  let totalDeclared = 0;
  const seen = new Set<string>();
  const targets: T[] = [];
  for (const entry of list) {
    const n = entryName(entry);
    if (!n) continue;
    if (isUnsafePath(n)) throw new Error('ffmpeg 安装包包含不安全路径：' + n);
    totalDeclared += declaredSize(entry);
    if (totalDeclared > 1024 * 1024 * 1024) throw new Error('ffmpeg 安装包解压总量异常，已拒绝解压');
    const baseName = targetBase(n.toLowerCase());
    if (!baseName) continue;
    if (seen.has(baseName)) throw new Error('ffmpeg 安装包包含重复的 ' + baseName);
    seen.add(baseName);
    targets.push(entry);
  }
  return targets;
}