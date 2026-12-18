'use strict';
/* PDF 分片读取的纯逻辑（UMD：渲染层挂 window.PdfRange，Node 单测直接 require）。
 *
 * 背景：文档预览原来用 fs:read-file-b64 整读 PDF，再交给 pdf.js；
 * 文件超过 64MB 会被主进程直接拒绝，几百页的文档也会把整份字节常驻渲染层。
 * 这里把「按需取一段」抽成 pdf.js 的 PDFDataRangeTransport：
 *   · 首块（CHUNK 字节）用于识别文件头；
 *   · 后续由 pdf.js 通过 requestDataRange(begin,end) 按页/按对象取；
 *   · 主进程 fs:read-range 只读请求区间，单次有上限，不整读文件。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else {
    /** @type {any} */
    const g = root;
    g.PdfRange = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const CHUNK = 256 * 1024;     // 首块体积；也是 pdf.js rangeChunkSize 的推荐值
  const MAX_CHUNK = 4 * 1024 * 1024; // 主进程单次读取硬上限（与 ipc/fs-ops.js 对齐）

  /**
   * base64 → Uint8Array。渲染层用 atob，Node 单测用 Buffer。
   * @param {string} b64
   * @returns {Uint8Array}
   */
  function b64ToBytes(b64) {
    const s = String(b64 || '');
    if (!s) return new Uint8Array(0);
    if (typeof globalThis.atob === 'function') {
      let bin;
      try { bin = globalThis.atob(s); } catch (e) { return new Uint8Array(0); }
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    const buf = Buffer.from(s, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }

  /**
   * 越界/非法的读取区间归一成合法范围；空范围返回 {start, len:0}。
   * @param {number} begin
   * @param {number} end
   * @param {number} size
   * @returns {{start:number, len:number}}
   */
  function clampRange(begin, end, size) {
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

  /**
   * 创建 pdf.js 的 RangeTransport（调用方需传入 pdfjsLib 与 readRange）。
   * @param {any} pdfjsLib
   * @param {{ size:number, initialData:Uint8Array|null, readRange:(begin:number,len:number)=>Promise<Uint8Array> }} opts
   * @returns {any|null}
   */
  function createTransport(pdfjsLib, opts) {
    if (!pdfjsLib || typeof pdfjsLib.PDFDataRangeTransport !== 'function') return null;
    const o = /** @type {any} */ (opts) || {};
    const size = Math.max(0, Math.floor(Number(o.size) || 0));
    const tr = new pdfjsLib.PDFDataRangeTransport(size, o.initialData || null, false);
    let aborted = false;
    tr.abort = function () { aborted = true; };
    tr.requestDataRange = function (begin, end) {
      if (aborted) return;
      const r = clampRange(begin, end, size);
      if (!r.len) { try { tr.onDataRange(begin, new Uint8Array(0)); } catch (e) {} return; }
      Promise.resolve().then(() => o.readRange(r.start, r.len)).then((bytes) => {
        if (aborted) return;
        tr.onDataRange(begin, bytes instanceof Uint8Array ? bytes : b64ToBytes(''));
      }, () => {
        if (aborted) return;
        // 读区间失败：给一个空块让 pdf.js 以解析错误结束，而不是永久挂起。
        try { tr.onDataRange(begin, new Uint8Array(0)); } catch (e) {}
      });
    };
    return tr;
  }

  return { CHUNK, MAX_CHUNK, b64ToBytes, clampRange, createTransport };
});