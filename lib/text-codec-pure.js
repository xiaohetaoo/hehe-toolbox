'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["TextCodecPure"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.utf8ToBytes = utf8ToBytes;
  exports.bytesToUtf8Strict = bytesToUtf8Strict;
  exports.decodeErrHint = decodeErrHint;
  exports.decodeBase64ToBytes = decodeBase64ToBytes;
  exports.decodeBase64ToText = decodeBase64ToText;
  exports.encodeBase64Text = encodeBase64Text;
  exports.base64ErrorHint = base64ErrorHint;
  exports.encodeUrlText = encodeUrlText;
  exports.decodeUrlText = decodeUrlText;
  exports.urlErrorHint = urlErrorHint;
  exports.escapeUnicodeChar = escapeUnicodeChar;
  exports.decodeUnicode = decodeUnicode;
  exports.encodeUnicode = encodeUnicode;
  exports.escapeHtml = escapeHtml;
  exports.parseHexBytes = parseHexBytes;
  exports.hexDecodeToText = hexDecodeToText;
  exports.encodeHexText = encodeHexText;
  function errMessage(e) {
      if (e && typeof e === 'object' && 'message' in e) {
          const msg = e.message;
          if (msg !== undefined && msg !== null && String(msg))
              return String(msg);
      }
      return String(e ?? '');
  }
  function utf8ToBytes(str) {
      return new TextEncoder().encode(str);
  }
  function bytesToUtf8Strict(bytes) {
      const view = bytes instanceof Uint8Array ? new Uint8Array(bytes) : bytes;
      return new TextDecoder('utf-8', { fatal: true }).decode(view);
  }
  function decodeErrHint(e, T) {
      const msg = errMessage(e);
      if (/not valid|malformed|invalid|encodingerror/i.test(msg)) {
          return T('这串字节不是合法的 UTF-8。如果原文是中文，多半是 GBK 编码（抓包、旧系统、记事本「ANSI」另存都是 GBK），本工具只做 UTF-8。');
      }
      return msg;
  }
  function decodeBase64ToBytes(text) {
      const b64 = text.replace(/[\s\r\n]+/g, '').replace(/-/g, '+').replace(/_/g, '/');
      const bin = globalThis.atob(b64);
      return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  }
  function decodeBase64ToText(text) {
      return bytesToUtf8Strict(decodeBase64ToBytes(text));
  }
  function encodeBase64Text(text) {
      const bytes = utf8ToBytes(text);
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
          bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 0x8000)));
      }
      return globalThis.btoa(bin);
  }
  function base64ErrorHint(e, T) {
      const msg = errMessage(e);
      if (/outside of the Latin1 range|not of type 'Latin1'|Latin1/i.test(msg)) {
          return T('这段内容不是 Base64（里面有中文或表情）。Base64 只包含 A-Z a-z 0-9 + / = 这些字符 —— 请确认你粘的是编码后的结果。');
      }
      if (/InvalidCharacterError|invalid character|Invalid character/i.test(msg)) {
          return T('这段内容里有不属于 Base64 的字符（只允许 A-Z a-z 0-9 + / =）。可能混入了中文标点、引号或说明文字。');
      }
      if (/不是合法的 UTF-8|UTF-8|not valid|EncodingError/i.test(msg)) {
          return decodeErrHint(msg, T);
      }
      return T('无法解码为文本。请确认内容完整的 Base64（可能把原文当成了编码结果）。') +
          (msg ? T('（原始报错：{m}）', { m: msg }) : '');
  }
  function encodeUrlText(t, full) {
      if (!full)
          return encodeURIComponent(t);
      return [...utf8ToBytes(t)].map((b) => '%' + b.toString(16).toUpperCase().padStart(2, '0')).join('');
  }
  function decodeUrlText(t) {
      return decodeURIComponent(t.replace(/\+/g, ' '));
  }
  function urlErrorHint(e, T) {
      if (e && typeof e === 'object' && 'name' in e && e.name === 'URIError') {
          return T('URL 解码失败：百分号转义不完整或字节序列不是合法的 UTF-8（例如 %ZZ，或 % 后不足两位十六进制数）。');
      }
      return decodeErrHint(e, T);
  }
  function escapeUnicodeChar(c) {
      const cp = c.codePointAt(0);
      if (cp === undefined)
          return c;
      if (cp > 0xffff) {
          const hi = Math.floor((cp - 0x10000) / 0x400) + 0xd800;
          const lo = ((cp - 0x10000) % 0x400) + 0xdc00;
          return '\\u' + hi.toString(16) + '\\u' + lo.toString(16);
      }
      return '\\u' + cp.toString(16).padStart(4, '0');
  }
  function decodeUnicode(t) {
      const s0 = String(t).replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
      return s0.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, (pair) => String.fromCodePoint((pair.charCodeAt(0) - 0xd800) * 0x400 + (pair.charCodeAt(1) - 0xdc00) + 0x10000));
  }
  function encodeUnicode(t) {
      return [...t].map((c) => {
          const cp = c.codePointAt(0);
          return (cp !== undefined && cp > 127) || /[\u0000-\u001f]/.test(c) ? escapeUnicodeChar(c) : c;
      }).join('');
  }
  const HTML_ESCAPE_MAP = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
  };
  function escapeHtml(t) {
      return t.replace(/[&<>"']/g, (c) => HTML_ESCAPE_MAP[c] || c);
  }
  function parseHexBytes(t) {
      const clean = t.replace(/0x/gi, '').replace(/\\x/g, '').replace(/[\s,]/g, '');
      if (!clean)
          return new Uint8Array(0);
      if (!/^[0-9a-fA-F]*$/.test(clean) || clean.length % 2)
          throw new Error('无效的十六进制输入');
      const pairs = clean.match(/.{2}/g) || [];
      return new Uint8Array(pairs.map((x) => parseInt(x, 16)));
  }
  function hexDecodeToText(t) {
      const clean = t.replace(/0x/gi, '').replace(/\\x/g, '').replace(/[\s,]/g, '');
      if (!clean)
          return '';
      return bytesToUtf8Strict(parseHexBytes(t));
  }
  function encodeHexText(t, sep, prefixX) {
      const arr = [...utf8ToBytes(t)];
      if (prefixX)
          return arr.map((b) => '\\x' + b.toString(16).padStart(2, '0')).join('');
      return arr.map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(sep);
  }

  return exports;
});
