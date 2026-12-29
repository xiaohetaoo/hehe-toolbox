function errMessage(e: unknown): string {
  if (e && typeof e === 'object' && 'message' in e) {
    const msg = (e as { message?: unknown }).message;
    if (msg !== undefined && msg !== null && String(msg)) return String(msg);
  }
  return String(e ?? '');
}

export function utf8ToBytes(str: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(str);
}

export function bytesToUtf8Strict(bytes: Uint8Array<ArrayBuffer> | Uint8Array<ArrayBufferLike>): string {
  const view = bytes instanceof Uint8Array ? new Uint8Array(bytes) : bytes;
  return new TextDecoder('utf-8', { fatal: true }).decode(view);
}

export function decodeErrHint(e: unknown, T: (zh: string, vars?: Record<string, string>) => string): string {
  const msg = errMessage(e);
  if (/not valid|malformed|invalid|encodingerror/i.test(msg)) {
    return T('这串字节不是合法的 UTF-8。如果原文是中文，多半是 GBK 编码（抓包、旧系统、记事本「ANSI」另存都是 GBK），本工具只做 UTF-8。');
  }
  return msg;
}

export function decodeBase64ToBytes(text: string): Uint8Array<ArrayBuffer> {
  const b64 = text.replace(/[\s\r\n]+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  const bin = globalThis.atob(b64);
  return Uint8Array.from(bin, (c: string) => c.charCodeAt(0));
}

export function decodeBase64ToText(text: string): string {
  return bytesToUtf8Strict(decodeBase64ToBytes(text));
}

export function encodeBase64Text(text: string): string {
  const bytes = utf8ToBytes(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 0x8000)));
  }
  return globalThis.btoa(bin);
}

export function base64ErrorHint(e: unknown, T: (zh: string, vars?: Record<string, string>) => string): string {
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

export function encodeUrlText(t: string, full: boolean): string {
  if (!full) return encodeURIComponent(t);
  return [...utf8ToBytes(t)].map((b: number) => '%' + b.toString(16).toUpperCase().padStart(2, '0')).join('');
}

export function decodeUrlText(t: string): string {
  return decodeURIComponent(t.replace(/\+/g, ' '));
}

export function urlErrorHint(e: unknown, T: (zh: string, vars?: Record<string, string>) => string): string {
  if (e && typeof e === 'object' && 'name' in e && (e as { name?: unknown }).name === 'URIError') {
    return T('URL 解码失败：百分号转义不完整或字节序列不是合法的 UTF-8（例如 %ZZ，或 % 后不足两位十六进制数）。');
  }
  return decodeErrHint(e, T);
}

export function escapeUnicodeChar(c: string): string {
  const cp = c.codePointAt(0);
  if (cp === undefined) return c;
  if (cp > 0xffff) {
    const hi = Math.floor((cp - 0x10000) / 0x400) + 0xd800;
    const lo = ((cp - 0x10000) % 0x400) + 0xdc00;
    return '\\u' + hi.toString(16) + '\\u' + lo.toString(16);
  }
  return '\\u' + cp.toString(16).padStart(4, '0');
}

export function decodeUnicode(t: string): string {
  const s0 = String(t).replace(/\\u([0-9a-fA-F]{4})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
  return s0.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, (pair: string) =>
    String.fromCodePoint((pair.charCodeAt(0) - 0xd800) * 0x400 + (pair.charCodeAt(1) - 0xdc00) + 0x10000));
}

export function encodeUnicode(t: string): string {
  return [...t].map((c: string) => {
    const cp = c.codePointAt(0);
    return (cp !== undefined && cp > 127) || /[\u0000-\u001f]/.test(c) ? escapeUnicodeChar(c) : c;
  }).join('');
}

const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(t: string): string {
  return t.replace(/[&<>"']/g, (c: string) => HTML_ESCAPE_MAP[c] || c);
}

export function parseHexBytes(t: string): Uint8Array<ArrayBuffer> {
  const clean = t.replace(/0x/gi, '').replace(/\\x/g, '').replace(/[\s,]/g, '');
  if (!clean) return new Uint8Array(0);
  if (!/^[0-9a-fA-F]*$/.test(clean) || clean.length % 2) throw new Error('无效的十六进制输入');
  const pairs = clean.match(/.{2}/g) || [];
  return new Uint8Array(pairs.map((x: string) => parseInt(x, 16)));
}

export function hexDecodeToText(t: string): string {
  const clean = t.replace(/0x/gi, '').replace(/\\x/g, '').replace(/[\s,]/g, '');
  if (!clean) return '';
  return bytesToUtf8Strict(parseHexBytes(t));
}

export function encodeHexText(t: string, sep: string, prefixX: boolean): string {
  const arr = [...utf8ToBytes(t)];
  if (prefixX) return arr.map((b: number) => '\\x' + b.toString(16).padStart(2, '0')).join('');
  return arr.map((b: number) => b.toString(16).padStart(2, '0').toUpperCase()).join(sep);
}