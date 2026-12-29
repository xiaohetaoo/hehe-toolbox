'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["TsSniff"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.isMpegTs = isMpegTs;
  exports.looksLikeText = looksLikeText;
  exports.kindFromBytes = kindFromBytes;
  exports.fromBase64 = fromBase64;
  exports.sniffPath = sniffPath;
  /* .ts 扩展名消歧（TypeScript 源）。 */
  function isMpegTs(bytes) {
      if (!bytes || bytes.length < 189)
          return false;
      let total = 0, hits = 0;
      for (let off = 0; off + 188 < bytes.length; off += 188) {
          total++;
          if (bytes[off] === 0x47)
              hits++;
      }
      if (total < 2)
          return false;
      return hits >= Math.min(3, total) && hits / total >= 0.8;
  }
  function looksLikeText(bytes) {
      if (!bytes || !bytes.length)
          return false;
      const sample = Math.min(bytes.length, 512);
      let text = 0;
      for (let i = 0; i < sample; i++) {
          const b = bytes[i];
          if (b === 9 || b === 10 || b === 13 || (b >= 32 && b < 127) || b >= 0xC2)
              text++;
      }
      return text / sample >= 0.85;
  }
  function kindFromBytes(bytes) {
      if (isMpegTs(bytes))
          return 'video';
      if (looksLikeText(bytes))
          return 'code';
      return 'unknown';
  }
  function fromBase64(b64) {
      if (!b64)
          return new Uint8Array(0);
      const g = typeof window !== 'undefined' ? Object(window) : Object(globalThis);
      if (g && typeof g.atob === 'function') {
          const bin = g.atob(String(b64));
          const out = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++)
              out[i] = bin.charCodeAt(i);
          return out;
      }
      const nodeBuffer = globalThis.Buffer;
      if (nodeBuffer)
          return new Uint8Array(nodeBuffer.from(String(b64), 'base64'));
      return new Uint8Array(0);
  }
  async function sniffPath(invoke, readRangeChannel, p) {
      try {
          const r = await invoke(readRangeChannel, p, 0, 1024);
          return kindFromBytes(fromBase64(r && r.b64));
      }
      catch (e) {
          return 'unknown';
      }
  }

  return exports;
});
