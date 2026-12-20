'use strict';
/* .ts 扩展名消歧（UMD，挂 window.TsSniff）。
 * .ts 既是 TypeScript 源代码，也是 MPEG-TS 视频容器。只看扩展名会把源码送进视频工具，
 * 或把录像送进代码编辑器。这里用文件头判：MPEG-TS 每隔 188 字节有一个 0x47 同步字节；
 * TypeScript 源码是可打印文本。无法判断时返回 unknown，交给原流程。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root) root.TsSniff = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  function isMpegTs(bytes) {
    if (!bytes || bytes.length < 189) return false;
    let total = 0, hits = 0;
    for (let off = 0; off + 188 < bytes.length; off += 188) {
      total++;
      if (bytes[off] === 0x47) hits++;
    }
    if (total < 2) return false;
    return hits >= Math.min(3, total) && hits / total >= 0.8;
  }
  function looksLikeText(bytes) {
    if (!bytes || !bytes.length) return false;
    const sample = Math.min(bytes.length, 512);
    let text = 0;
    for (let i = 0; i < sample; i++) {
      const b = bytes[i];
      if (b === 9 || b === 10 || b === 13 || (b >= 32 && b < 127) || b >= 0xC2) text++;
    }
    return text / sample >= 0.85;
  }
  function kindFromBytes(bytes) {
    if (isMpegTs(bytes)) return 'video';
    if (looksLikeText(bytes)) return 'code';
    return 'unknown';
  }
  function fromBase64(b64) {
    if (!b64) return new Uint8Array(0);
    const g = typeof window !== 'undefined' ? window : globalThis;
    if (g && typeof g.atob === 'function') {
      const bin = g.atob(b64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
    return new Uint8Array(0);
  }
  async function sniffPath(invoke, readRangeChannel, p) {
    try {
      const r = await invoke(readRangeChannel, p, 0, 1024);
      return kindFromBytes(fromBase64(r && r.b64));
    } catch (e) { return 'unknown'; }
  }
  return { isMpegTs, looksLikeText, kindFromBytes, fromBase64, sniffPath };
});
