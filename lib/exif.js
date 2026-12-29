'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["ExifLib"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.TAGS = void 0;
  exports.parseExif = parseExif;
  exports.parseTiff = parseTiff;
  exports.parseExifDate = parseExifDate;
  exports.pickShotTime = pickShotTime;
  const TAGS = {
      0x010F: '相机制造商',
      0x0110: '相机型号',
      0x0112: '方向',
      0x0132: '拍摄时间',
      0x8827: 'ISO',
      0x829A: '曝光时间',
      0x829D: '光圈值(F)',
      0x920A: '焦距(mm)',
      0xA002: '图像宽度',
      0xA003: '图像高度',
      0x9003: '原始时间',
  };
  exports.TAGS = TAGS;
  function parseExif(buf) {
      try {
          let offset = 2;
          const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
          while (offset < buf.length) {
              if (buf[offset] !== 0xFF) {
                  offset++;
                  continue;
              }
              const marker = buf[offset + 1];
              const size = dv.getUint16(offset + 2);
              if (marker === 0xE1 && offset + 4 < buf.length) {
                  let head = '';
                  for (let i = 0; i < 6 && offset + 4 + i < buf.length; i++)
                      head += String.fromCharCode(buf[offset + 4 + i]);
                  if (head.slice(0, 4) === 'Exif')
                      return parseTiff(buf, offset + 10);
              }
              if (marker === 0xDA)
                  break;
              offset += 2 + size;
          }
          return null;
      }
      catch (e) {
          return null;
      }
  }
  function parseTiff(buf, start) {
      const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      const base = start;
      const little = dv.getUint16(base) === 0x4949;
      const g16 = (o) => dv.getUint16(base + o, little);
      const g32 = (o) => dv.getUint32(base + o, little);
      const ifd = g32(4);
      const out = {};
      let guard = 0;
      function readAsciiValue(e, num) {
          const len = num;
          const valOff = num <= 4 ? base + e + 8 : base + g32(e + 8);
          let s = '';
          for (let j = 0; j < len && j < 64; j++) {
              const pos = valOff + j;
              if (pos >= buf.length)
                  break;
              const code = dv.getUint8(pos);
              if (code === 0)
                  break;
              s += String.fromCharCode(code);
          }
          return s;
      }
      function readRationalValue(e) {
          const vOff = base + g32(e + 8);
          const rNum = vOff + 8 <= buf.length ? dv.getUint32(vOff, little) : 0;
          const rDen = vOff + 8 <= buf.length ? dv.getUint32(vOff + 4, little) : 0;
          return (rNum && rDen) ? (rNum / rDen).toFixed(2) : '-';
      }
      function readTagValue(e, type, num) {
          if (type === 2)
              return readAsciiValue(e, num);
          if (type === 3)
              return g16(e + 8);
          if (type === 4)
              return g32(e + 8);
          if (type === 5)
              return readRationalValue(e);
          return g32(e + 8);
      }
      function readIFD(off) {
          if (guard++ > 16)
              return;
          const count = g16(off);
          if (!isFinite(count) || count < 0 || count > 4096)
              return;
          for (let i = 0; i < count; i++) {
              const e = off + 2 + i * 12;
              if (base + e + 12 > buf.length)
                  return;
              const tag = g16(e), type = g16(e + 2), num = g32(e + 4);
              if (tag === 0x8769) {
                  const sub = g32(e + 8);
                  if (sub > 0 && base + sub < buf.length)
                      readIFD(sub);
                  continue;
              }
              const name = TAGS[tag];
              if (!name)
                  continue;
              const val = readTagValue(e, type, num);
              if (val !== '' && val != null)
                  out[name] = String(val);
          }
      }
      readIFD(ifd);
      return out;
  }
  function parseExifDate(s) {
      if (!s || typeof s !== 'string')
          return null;
      const m = /^(\d{4})[:\-](\d{2})[:\-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(s.trim());
      if (!m)
          return null;
      const parts = m.slice(1).map(Number);
      const y = parts[0], mo = parts[1], d = parts[2], hh = parts[3], mm = parts[4], ss = parts[5];
      if (mo < 1 || mo > 12 || d < 1 || d > 31 || hh > 23 || mm > 59 || ss > 60)
          return null;
      const dt = new Date(y, mo - 1, d, hh, mm, ss);
      if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d)
          return null;
      return dt;
  }
  function pickShotTime(exif) {
      if (!exif)
          return null;
      return parseExifDate(exif['原始时间']) || parseExifDate(exif['拍摄时间']) || null;
  }

  return exports;
});
