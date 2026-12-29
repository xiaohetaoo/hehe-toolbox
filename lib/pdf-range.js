'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["PdfRange"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.MAX_CHUNK = exports.CHUNK = void 0;
  exports.b64ToBytes = b64ToBytes;
  exports.clampRange = clampRange;
  exports.createTransport = createTransport;
  /* PDF 分片读取纯逻辑（TypeScript 源）。 */
  exports.CHUNK = 256 * 1024;
  exports.MAX_CHUNK = 4 * 1024 * 1024;
  function b64ToBytes(b64) {
      const s = String(b64 || '');
      if (!s)
          return new Uint8Array(0);
      const g = globalThis;
      if (typeof g.atob === 'function') {
          let bin = '';
          try {
              bin = g.atob(s);
          }
          catch (e) {
              return new Uint8Array(0);
          }
          const out = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++)
              out[i] = bin.charCodeAt(i);
          return out;
      }
      const buf = Buffer.from(s, 'base64');
      return new Uint8Array(buf);
  }
  function clampRange(begin, end, size) {
      const total = Math.max(0, Math.floor(Number(size) || 0));
      let s = Math.floor(Number(begin) || 0);
      let e = Math.floor(Number(end) || 0);
      if (s < 0)
          s = 0;
      if (e < s)
          e = s;
      if (s > total)
          s = total;
      if (e > total)
          e = total;
      const len = Math.min(e - s, exports.MAX_CHUNK);
      return { start: s, len };
  }
  function createTransport(pdfjsLib, opts) {
      const lib = pdfjsLib;
      if (!lib || typeof lib.PDFDataRangeTransport !== 'function')
          return null;
      const o = opts || {};
      const size = Math.max(0, Math.floor(Number(o.size) || 0));
      const tr = new lib.PDFDataRangeTransport(size, o.initialData || null, false);
      let aborted = false;
      tr.abort = function () { aborted = true; };
      tr.requestDataRange = function (begin, end) {
          if (aborted)
              return;
          const r = clampRange(begin, end, size);
          if (!r.len) {
              try {
                  tr.onDataRange(begin, new Uint8Array(0));
              }
              catch (e) { /* 忽略空块通知失败 */ }
              return;
          }
          Promise.resolve().then(() => o.readRange(r.start, r.len)).then((bytes) => {
              if (aborted)
                  return;
              tr.onDataRange(begin, bytes instanceof Uint8Array ? bytes : b64ToBytes(''));
          }, () => {
              if (aborted)
                  return;
              try {
                  tr.onDataRange(begin, new Uint8Array(0));
              }
              catch (e) { /* 让解析流程自行收尾 */ }
          });
      };
      return tr;
  }

  return exports;
});
