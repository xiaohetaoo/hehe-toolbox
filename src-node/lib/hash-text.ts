/* 多算法文本哈希（TypeScript 源）。 */
import crypto = require('crypto');
const CHUNK = 256 * 1024;
interface Hasher { algo: string; h: crypto.Hash }
function addHasher(hashers: Hasher[], algo: string, allowed: string[]): void {
  if (!allowed.includes(algo) || hashers.some((x) => x.algo === algo)) return;
  hashers.push({ algo, h: crypto.createHash(algo) });
}
function digestAll(hashers: Hasher[], input: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const x of hashers) out[x.algo] = x.h.update(input, 'utf8').digest('hex');
  return out;
}
function yieldTick(): Promise<void> {
  return new Promise<void>((resolve) => {
    if (typeof globalThis.setImmediate === 'function') globalThis.setImmediate(resolve);
    else setTimeout(resolve, 0);
  });
}
function chunkEnd(str: string, end: number, len: number): number {
  if (end < len) {
    const code = str.charCodeAt(end - 1);
    if (code >= 0xD800 && code <= 0xDBFF) return end + 1;
  }
  return end;
}
export async function hashTextMulti(text: unknown, algos?: unknown, allowed?: unknown): Promise<Record<string, string>> {
  const str = String(text == null ? '' : text);
  const list: unknown[] = Array.isArray(algos) && algos.length ? algos : ['sha256'];
  const ok: string[] = Array.isArray(allowed) ? allowed.map(String) : ['md5', 'sha1', 'sha256', 'sha512'];
  const hashers: Hasher[] = [];
  for (const algo of list) addHasher(hashers, String(algo), ok);
  if (!str.length || str.length <= CHUNK) return digestAll(hashers, str);
  let off = 0;
  const len = str.length;
  while (off < len) {
    const end = chunkEnd(str, Math.min(len, off + CHUNK), len);
    for (const x of hashers) x.h.update(str.slice(off, end), 'utf8');
    off = end;
    if (off < len) await yieldTick();
  }
  return digestAll(hashers, '');
}