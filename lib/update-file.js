'use strict';
const fs = require('fs');
const crypto = require('crypto');

/** Validate against release metadata. 更新元数据必须包含 SHA-256；缺失拒绝安装。 */
async function verifyUpdateFile(file, metadata) {
  const expectedSize = Number(metadata && metadata.assetSize);
  if (!Number.isSafeInteger(expectedSize) || expectedSize < 64) throw new Error('缺少可信的更新文件大小，请重新检查更新');
  const expected = metadata && metadata.assetSha256;
  if (typeof expected !== 'string' || !/^[a-f0-9]{64}$/i.test(expected)) {
    throw new Error('更新发布缺少 SHA-256 校验值，已拒绝安装，请等待发布方补齐摘要后重试');
  }
  const stat = await fs.promises.lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== expectedSize) throw new Error('更新文件体积不符，请重新下载');
  const handle = await fs.promises.open(file, 'r');
  let digest;
  try {
    const header = Buffer.alloc(64);
    if ((await handle.read(header, 0, 64, 0)).bytesRead !== 64 || header.toString('ascii', 0, 2) !== 'MZ') {
      throw new Error('更新文件不是有效的 Windows 可执行文件');
    }
    const offset = header.readUInt32LE(0x3c);
    if (offset < 64 || offset > stat.size - 4) throw new Error('更新文件 PE 头无效');
    const signature = Buffer.alloc(4);
    await handle.read(signature, 0, 4, offset);
    if (!signature.equals(Buffer.from([0x50, 0x45, 0, 0]))) throw new Error('更新文件 PE 签名无效');
    /* 必须用同一个已打开的句柄做摘要：先按路径校验 PE、再按路径重新
     * createReadStream，中间存在替换窗口（重新打开的是另一个文件）。
     * 旧 Release 没有 assetSha256 时尤其危险——校验的 PE 与实际拿去
     * 替换的内容可能不是同一个。 */
    const hash = crypto.createHash('sha256');
    const chunk = Buffer.alloc(1024 * 1024);
    let pos = 0;
    while (pos < stat.size) {
      const n = (await handle.read(chunk, 0, Math.min(chunk.length, stat.size - pos), pos)).bytesRead;
      if (!n) break;
      hash.update(chunk.subarray(0, n));
      pos += n;
    }
    digest = hash.digest('hex');
  } finally { await handle.close(); }
  if (digest !== expected.toLowerCase()) {
    throw new Error('更新文件 SHA-256 不符，请重新下载');
  }
  return { size: stat.size, sha256: digest };
}

/**
 * 这个路径是不是「本项目自己的更新包」。
 *
 * 用途：net:download 有一条「目标已存在就拒绝，避免覆盖用户文件」的闸门。
 * 但更新包下载的目标固定是 `<userData>/update/<assetName>` —— 同一版本
 * 反复下载会撞上自己上次留下的那份，于是被闸门挡住，且界面此时已经没有
 * 下载/安装按钮，形成「下载过一次、没装、就再也装不了」的死锁（第四轮审查）。
 *
 * 判据必须严格：只有「在 userData/update 目录下 + 文件名是更新包的资产名」
 * 才算我们自己的；其它路径继续走原来的拒绝逻辑，绝不放宽用户文件的保护。
 *
 * @param {string} filePath 待判断的下载目标
 * @param {string} userDataDir app.getPath('userData')
 * @returns {boolean}
 */
function isOwnUpdateArtifact(filePath, userDataDir) {
  const p = String(filePath == null ? '' : filePath);
  const base = String(userDataDir == null ? '' : userDataDir);
  if (!p || !base) return false;
  const path = require('path');
  const updateDir = path.join(path.resolve(base), 'update');
  if (path.dirname(path.resolve(p)).toLowerCase() !== updateDir.toLowerCase()) return false;
  /* 资产名在发布侧固定为英文（中文名会被 GitHub 剥离），这里只认这个形态 */
  return /^hehe-toolbox-Portable-[\w.-]+\.exe$/i.test(path.basename(p));
}

module.exports = { verifyUpdateFile, isOwnUpdateArtifact };
