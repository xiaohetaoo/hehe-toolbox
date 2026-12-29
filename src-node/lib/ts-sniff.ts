/* .ts 扩展名消歧（TypeScript 源）。 */
export function isMpegTs(bytes: Uint8Array | null | undefined): boolean {
  if (!bytes || bytes.length < 189) return false;
  let total = 0, hits = 0;
  for (let off = 0; off + 188 < bytes.length; off += 188) { total++; if (bytes[off] === 0x47) hits++; }
  if (total < 2) return false;
  return hits >= Math.min(3, total) && hits / total >= 0.8;
}
export function looksLikeText(bytes: Uint8Array | null | undefined): boolean {
  if (!bytes || !bytes.length) return false;
  const sample = Math.min(bytes.length, 512);
  let text = 0;
  for (let i = 0; i < sample; i++) {
    const b = bytes[i];
    if (b === 9 || b === 10 || b === 13 || (b >= 32 && b < 127) || b >= 0xC2) text++;
  }
  return text / sample >= 0.85;
}
export function kindFromBytes(bytes: Uint8Array | null | undefined): 'video' | 'code' | 'unknown' {
  if (isMpegTs(bytes)) return 'video';
  if (looksLikeText(bytes)) return 'code';
  return 'unknown';
}
export function fromBase64(b64: unknown): Uint8Array {
  if (!b64) return new Uint8Array(0);
  const g = typeof window !== 'undefined' ? Object(window) as { atob?: (s: string) => string } : Object(globalThis) as { atob?: (s: string) => string };
  if (g && typeof g.atob === 'function') {
    const bin = g.atob(String(b64));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  const nodeBuffer = (globalThis as unknown as { Buffer?: { from(s: string, enc: string): Uint8Array } }).Buffer;
  if (nodeBuffer) return new Uint8Array(nodeBuffer.from(String(b64), 'base64'));
  return new Uint8Array(0);
}
export async function sniffPath(invoke: (channel: string, p: string, start: number, len: number) => Promise<{ b64?: unknown } | null | undefined>, readRangeChannel: string, p: string): Promise<'video' | 'code' | 'unknown'> {
  try {
    const r = await invoke(readRangeChannel, p, 0, 1024);
    return kindFromBytes(fromBase64(r && r.b64));
  } catch (e) { return 'unknown'; }
}