/* PDF 分片读取纯逻辑（TypeScript 源）。 */
export const CHUNK = 256 * 1024;
export const MAX_CHUNK = 4 * 1024 * 1024;
export function b64ToBytes(b64: unknown): Uint8Array {
  const s = String(b64 || '');
  if (!s) return new Uint8Array(0);
  const g = globalThis as unknown as { atob?: (s: string) => string };
  if (typeof g.atob === 'function') {
    let bin = '';
    try { bin = g.atob(s); } catch (e) { return new Uint8Array(0); }
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  const buf = Buffer.from(s, 'base64');
  return new Uint8Array(buf);
}
export function clampRange(begin: unknown, end: unknown, size: unknown): { start: number; len: number } {
  const total = Math.max(0, Math.floor(Number(size) || 0));
  let s = Math.floor(Number(begin) || 0);
  let e = Math.floor(Number(end) || 0);
  if (s < 0) s = 0;
  if (e < s) e = s;
  if (s > total) s = total;
  if (e > total) e = total;
  const len = Math.min(e - s, MAX_CHUNK);
  return { start: s, len };
}
interface RangeTransportLike {
  abort: () => void;
  requestDataRange: (begin: number, end: number) => void;
  onDataRange: (begin: number, bytes: Uint8Array) => void;
}
interface PdfJsLike { PDFDataRangeTransport?: new (size: number, initial: Uint8Array | null, progressive: boolean) => RangeTransportLike }
interface TransportOpts { size?: unknown; initialData?: Uint8Array | null; readRange?: (begin: number, len: number) => Promise<Uint8Array> }
export function createTransport(pdfjsLib: unknown, opts: unknown): RangeTransportLike | null {
  const lib = pdfjsLib as PdfJsLike | null | undefined;
  if (!lib || typeof lib.PDFDataRangeTransport !== 'function') return null;
  const o = (opts as TransportOpts | null | undefined) || {};
  const size = Math.max(0, Math.floor(Number(o.size) || 0));
  const tr = new lib.PDFDataRangeTransport(size, o.initialData || null, false);
  let aborted = false;
  tr.abort = function (): void { aborted = true; };
  tr.requestDataRange = function (begin: number, end: number): void {
    if (aborted) return;
    const r = clampRange(begin, end, size);
    if (!r.len) { try { tr.onDataRange(begin, new Uint8Array(0)); } catch (e) { /* 忽略空块通知失败 */ } return; }
    Promise.resolve().then(() => (o.readRange as (b: number, l: number) => Promise<Uint8Array>)(r.start, r.len)).then((bytes) => {
      if (aborted) return;
      tr.onDataRange(begin, bytes instanceof Uint8Array ? bytes : b64ToBytes(''));
    }, () => {
      if (aborted) return;
      try { tr.onDataRange(begin, new Uint8Array(0)); } catch (e) { /* 让解析流程自行收尾 */ }
    });
  };
  return tr;
}