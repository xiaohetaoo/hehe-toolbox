/* 更新文件校验（TypeScript 源）。 */
import fs = require('fs');
import crypto = require('crypto');
import path = require('path');
interface UpdateMeta { assetSize?: unknown; assetSha256?: unknown }
interface StatLike { size: number; isFile(): boolean; isSymbolicLink(): boolean }
interface ReadHandleLike { read(buf: Buffer, offset: number, len: number, pos: number): Promise<{ bytesRead: number }> }
export function updateMeta(metadata: UpdateMeta | null | undefined): { expectedSize: number; expected: string } {
  const expectedSize = Number(metadata && metadata.assetSize);
  if (!Number.isSafeInteger(expectedSize) || expectedSize < 64) throw new Error('缺少可信的更新文件大小，请重新检查更新');
  const expected = metadata && metadata.assetSha256;
  if (typeof expected !== 'string' || !/^[a-f0-9]{64}$/i.test(expected)) throw new Error('更新发布缺少 SHA-256 校验值，已拒绝安装，请等待发布方补齐摘要后重试');
  return { expectedSize, expected };
}
async function assertPeExecutable(handle: ReadHandleLike, stat: StatLike): Promise<void> {
  const header = Buffer.alloc(64);
  if ((await handle.read(header, 0, 64, 0)).bytesRead !== 64 || header.toString('ascii', 0, 2) !== 'MZ') throw new Error('更新文件不是有效的 Windows 可执行文件');
  const offset = header.readUInt32LE(0x3c);
  if (offset < 64 || offset > stat.size - 4) throw new Error('更新文件 PE 头无效');
  const signature = Buffer.alloc(4);
  await handle.read(signature, 0, 4, offset);
  if (!signature.equals(Buffer.from([0x50, 0x45, 0, 0]))) throw new Error('更新文件 PE 签名无效');
}
async function hashHandle(handle: ReadHandleLike, size: number): Promise<string> {
  const hash = crypto.createHash('sha256');
  const chunk = Buffer.alloc(1024 * 1024);
  let pos = 0;
  while (pos < size) {
    const n = (await handle.read(chunk, 0, Math.min(chunk.length, size - pos), pos)).bytesRead;
    if (!n) break;
    hash.update(chunk.subarray(0, n));
    pos += n;
  }
  return hash.digest('hex');
}
export async function verifyUpdateFile(file: string, metadata?: UpdateMeta | null): Promise<{ size: number; sha256: string }> {
  const { expectedSize, expected } = updateMeta(metadata);
  const stat = await fs.promises.lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== expectedSize) throw new Error('更新文件体积不符，请重新下载');
  const handle = await fs.promises.open(file, 'r');
  let digest = '';
  try {
    await assertPeExecutable(handle, stat);
    digest = await hashHandle(handle, stat.size);
  } finally { await handle.close(); }
  if (digest !== expected.toLowerCase()) throw new Error('更新文件 SHA-256 不符，请重新下载');
  return { size: stat.size, sha256: digest };
}
export function isOwnUpdateArtifact(filePath: unknown, userDataDir: unknown): boolean {
  const p = String(filePath == null ? '' : filePath);
  const base = String(userDataDir == null ? '' : userDataDir);
  if (!p || !base) return false;
  const updateDir = path.join(path.resolve(base), 'update');
  if (path.dirname(path.resolve(p)).toLowerCase() !== updateDir.toLowerCase()) return false;
  return /^hehe-toolbox-Portable-[\w.-]+\.exe$/i.test(path.basename(p));
}