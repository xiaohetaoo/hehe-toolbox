'use strict';
/* 多算法文本哈希：大文本分片 update，片间让出事件循环。
 * crypto.createHash().update() 对几十 MB 文本是同步 CPU 计算，
 * 一次算 md5/sha1/sha256 会卡住主进程数百毫秒；分片后 IPC/窗口保持响应。 */
const crypto = require('crypto');

const CHUNK = 256 * 1024;

async function hashTextMulti(text, algos, allowed) {
  const str = String(text == null ? '' : text);
  const list = Array.isArray(algos) && algos.length ? algos : ['sha256'];
  const ok = Array.isArray(allowed) ? allowed : ['md5', 'sha1', 'sha256', 'sha512'];
  const hashers = [];
  for (const algo of list) {
    if (!ok.includes(algo)) continue;
    if (hashers.some((x) => x.algo === algo)) continue;
    hashers.push({ algo, h: crypto.createHash(algo) });
  }
  if (!str.length) {
    const out = {};
    for (const x of hashers) out[x.algo] = x.h.update('', 'utf8').digest('hex');
    return out;
  }
  if (str.length <= CHUNK) {
    const out = {};
    for (const x of hashers) out[x.algo] = x.h.update(str, 'utf8').digest('hex');
    return out;
  }
  let off = 0;
  const len = str.length;
  while (off < len) {
    let end = Math.min(len, off + CHUNK);
    if (end < len) {
      const code = str.charCodeAt(end - 1);
      if (code >= 0xD800 && code <= 0xDBFF) end++;
    }
    const part = str.slice(off, end);
    for (const x of hashers) x.h.update(part, 'utf8');
    off = end;
    if (off < len) await new Promise((resolve) => {
      if (typeof globalThis.setImmediate === 'function') globalThis.setImmediate(resolve);
      else setTimeout(resolve, 0);
    });
  }
  const out = {};
  for (const x of hashers) out[x.algo] = x.h.digest('hex');
  return out;
}

module.exports = { hashTextMulti };