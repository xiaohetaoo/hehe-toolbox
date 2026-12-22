'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["JwtDebug"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  /* JWT 调试器纯逻辑：解析 Header / Payload、检查时间声明、验签 HS/RS/ES/PS。
   * 签名验证使用 WebCrypto（Electron 渲染层与 Node 均内置），不把密钥或令牌发到任何网络。
   * 不支持 alg=none（会明确拒绝）；证书/私钥 PEM 会提示改贴公钥。
   */
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.ALGS = void 0;
  exports.b64urlEncode = b64urlEncode;
  exports.b64urlDecode = b64urlDecode;
  exports.parse = parse;
  exports.inspectClaims = inspectClaims;
  exports.verify = verify;
  const ALGS = Object.assign(Object.create(null), {
      HS256: { kind: 'hmac', hash: 'SHA-256' },
      HS384: { kind: 'hmac', hash: 'SHA-384' },
      HS512: { kind: 'hmac', hash: 'SHA-512' },
      RS256: { kind: 'rsa', hash: 'SHA-256' },
      RS384: { kind: 'rsa', hash: 'SHA-384' },
      RS512: { kind: 'rsa', hash: 'SHA-512' },
      PS256: { kind: 'pss', hash: 'SHA-256', salt: 32 },
      PS384: { kind: 'pss', hash: 'SHA-384', salt: 48 },
      PS512: { kind: 'pss', hash: 'SHA-512', salt: 64 },
      ES256: { kind: 'ec', hash: 'SHA-256', curve: 'P-256' },
      ES384: { kind: 'ec', hash: 'SHA-384', curve: 'P-384' },
      ES512: { kind: 'ec', hash: 'SHA-512', curve: 'P-521' },
  });
  exports.ALGS = ALGS;
  function errMsg(e) {
      return e && typeof e === 'object' && 'message' in e ? String(e.message) : String(e);
  }
  function utf8Bytes(s) {
      if (typeof TextEncoder !== 'undefined')
          return new TextEncoder().encode(String(s));
      return Uint8Array.from(Buffer.from(String(s), 'utf8'));
  }
  function utf8Text(bytes) {
      if (typeof TextDecoder !== 'undefined')
          return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      return Buffer.from(bytes).toString('utf8');
  }
  function b64urlEncode(bytes) {
      let bin = '';
      for (let i = 0; i < bytes.length; i++)
          bin += String.fromCharCode(bytes[i]);
      let b64;
      const g = globalThis;
      if (typeof g.btoa === 'function')
          b64 = g.btoa(bin);
      else
          b64 = Buffer.from(bytes).toString('base64');
      return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }
  function b64urlDecode(text) {
      const s = String(text || '');
      if (!/^[A-Za-z0-9_-]*$/.test(s))
          throw new Error('不是合法的 Base64URL 字符串');
      let b64 = s.replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4)
          b64 += '=';
      let bin;
      const g = globalThis;
      if (typeof g.atob === 'function') {
          try {
              bin = g.atob(b64);
          }
          catch (e) {
              throw new Error('Base64URL 解码失败');
          }
      }
      else {
          try {
              bin = Buffer.from(b64, 'base64').toString('binary');
          }
          catch (e) {
              throw new Error('Base64URL 解码失败');
          }
      }
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++)
          out[i] = bin.charCodeAt(i);
      return out;
  }
  function parsePart(text, label) {
      if (!text)
          throw new Error(label + '为空');
      const bytes = b64urlDecode(text);
      let textValue;
      try {
          textValue = utf8Text(bytes);
      }
      catch (e) {
          throw new Error(label + '不是合法的 UTF-8 文本');
      }
      let value;
      try {
          value = JSON.parse(textValue);
      }
      catch (e) {
          throw new Error(label + '不是合法的 JSON：' + errMsg(e));
      }
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
          throw new Error(label + '必须是 JSON 对象');
      }
      return value;
  }
  function parse(token) {
      const raw = String(token == null ? '' : token).trim().replace(/^Bearer\s+/i, '');
      if (!raw)
          throw new Error('请输入 JWT');
      const parts = raw.split('.');
      if (parts.length !== 3)
          throw new Error('JWT 必须由三段组成（用两个点号分隔），当前有 ' + parts.length + ' 段');
      const header = parsePart(parts[0], 'Header');
      const payload = parsePart(parts[1], 'Payload');
      let signature;
      if (parts[2] === '')
          signature = new Uint8Array(0);
      else
          signature = b64urlDecode(parts[2]);
      return {
          header, payload, signature,
          headerB64: parts[0], payloadB64: parts[1],
          signingInput: parts[0] + '.' + parts[1],
      };
  }
  function inspectClaims(payload, nowMs) {
      const nowSec = Math.floor((typeof nowMs === 'number' ? nowMs : Date.now()) / 1000);
      const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.floor(v) : null);
      const exp = num(payload && payload.exp);
      const iat = num(payload && payload.iat);
      const nbf = num(payload && payload.nbf);
      const expired = exp !== null && nowSec >= exp;
      const notYetValid = nbf !== null && nowSec < nbf;
      let status = 'valid';
      if (expired)
          status = 'expired';
      else if (notYetValid)
          status = 'not-yet-valid';
      else if (exp === null)
          status = 'no-expiry';
      return { nowSec, exp, iat, nbf, expired, notYetValid, status };
  }
  function pemToDer(pem) {
      const text = String(pem || '').trim();
      const m = /-----BEGIN ([A-Z ]+)-----([\s\S]*?)-----END \1-----/.exec(text);
      if (!m)
          throw new Error('PEM 格式不正确（缺少 BEGIN/END 头尾）');
      const label = m[1];
      if (label === 'CERTIFICATE')
          throw new Error('暂不支持证书 PEM，请导出公钥 PEM 或改用 JWK');
      if (label === 'PRIVATE KEY' || label === 'RSA PRIVATE KEY' || label === 'EC PRIVATE KEY') {
          throw new Error('这里需要公钥：请贴 PUBLIC KEY 或 JWK，不要贴私钥');
      }
      if (label !== 'PUBLIC KEY' && label !== 'RSA PUBLIC KEY') {
          throw new Error('不支持的 PEM 类型：' + label);
      }
      const b64 = m[2].replace(/\s+/g, '').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
      const bytes = b64urlDecode(b64.replace(/\+/g, '-').replace(/\//g, '_'));
      if (label === 'PUBLIC KEY')
          return bytes;
      return wrapPkcs1Rsa(bytes);
  }
  function derLen(n) {
      if (n < 128)
          return [n];
      const bytes = [];
      let v = n;
      while (v > 0) {
          bytes.unshift(v & 0xff);
          v >>= 8;
      }
      return [0x80 | bytes.length, ...bytes];
  }
  function derWrap(tag, content) {
      return Uint8Array.from([tag, ...derLen(content.length), ...content]);
  }
  function wrapPkcs1Rsa(pkcs1) {
      const algId = Uint8Array.from([0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00]);
      const bitString = Uint8Array.from([0x00, ...pkcs1]);
      return derWrap(0x30, Uint8Array.from([...algId, ...derWrap(0x03, bitString)]));
  }
  function subtleCrypto() {
      const c = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
      if (!c || !c.subtle)
          throw new Error('当前环境不支持 WebCrypto，无法验签');
      return c.subtle;
  }
  async function importVerifyKey(meta, keyInput) {
      const subtle = subtleCrypto();
      const text = String(keyInput == null ? '' : keyInput).trim();
      if (!text)
          throw new Error('请输入验签密钥（公钥或 HMAC 密钥）');
      if (meta.kind === 'hmac') {
          const raw = utf8Bytes(text);
          return subtle.importKey('raw', raw, { name: 'HMAC', hash: meta.hash }, false, ['verify']);
      }
      let keyData;
      if (text.startsWith('{')) {
          let parsed;
          try {
              parsed = JSON.parse(text);
          }
          catch (e) {
              throw new Error('JWK 不是合法 JSON：' + errMsg(e));
          }
          if (!parsed || typeof parsed !== 'object')
              throw new Error('JWK 必须是 JSON 对象');
          const jwk = parsed;
          if (jwk.kty !== 'RSA' && jwk.kty !== 'EC')
              throw new Error('JWK 的 kty 必须是 RSA 或 EC');
          if (jwk.d)
              throw new Error('JWK 里包含私钥参数 d，请改用公钥 JWK');
          keyData = parsed;
      }
      else {
          keyData = pemToDer(text);
      }
      const isJwk = text.startsWith('{');
      const keyAs = keyData;
      if (meta.kind === 'rsa') {
          const alg = { name: 'RSASSA-PKCS1-v1_5', hash: meta.hash };
          return isJwk ? subtle.importKey('jwk', keyData, alg, false, ['verify'])
              : subtle.importKey('spki', keyAs, alg, false, ['verify']);
      }
      if (meta.kind === 'pss') {
          const alg = { name: 'RSA-PSS', hash: meta.hash };
          return isJwk ? subtle.importKey('jwk', keyData, alg, false, ['verify'])
              : subtle.importKey('spki', keyAs, alg, false, ['verify']);
      }
      const alg = { name: 'ECDSA', namedCurve: meta.curve };
      return isJwk ? subtle.importKey('jwk', keyData, alg, false, ['verify'])
          : subtle.importKey('spki', keyAs, alg, false, ['verify']);
  }
  async function verify(token, keyInput, opts) {
      const options = opts || {};
      let parsed;
      try {
          parsed = parse(token);
      }
      catch (e) {
          return { ok: false, alg: '', header: null, payload: null, reason: 'bad-token',
              message: '令牌无法解析：' + (e && typeof e === 'object' && 'message' in e ? String(e.message) : String(e)) };
      }
      const alg = parsed.header.alg;
      const meta = typeof alg === 'string' ? ALGS[alg] : undefined;
      if (typeof alg !== 'string' || !meta) {
          return { ok: false, alg: String(alg || ''), header: parsed.header, payload: parsed.payload, reason: 'unsupported-alg',
              message: alg === 'none' ? '不接受 alg=none 的未签名令牌' : '不支持的签名算法：' + String(alg || '(缺失)') };
      }
      if (options.expectedAlg && options.expectedAlg !== alg) {
          return { ok: false, alg, header: parsed.header, payload: parsed.payload, reason: 'alg-mismatch',
              message: '令牌声明算法 ' + alg + ' 与预期 ' + options.expectedAlg + ' 不一致' };
      }
      if (!parsed.signature.length) {
          return { ok: false, alg, header: parsed.header, payload: parsed.payload, reason: 'no-signature', message: '令牌没有签名段' };
      }
      try {
          const key = await importVerifyKey(meta, keyInput);
          const subtle = subtleCrypto();
          const data = utf8Bytes(parsed.signingInput);
          const sigBytes = parsed.signature;
          let params;
          let ok;
          if (meta.kind === 'hmac') {
              params = { name: 'HMAC', hash: meta.hash };
              ok = await subtle.verify(params, key, sigBytes, data);
          }
          else if (meta.kind === 'rsa') {
              params = { name: 'RSASSA-PKCS1-v1_5' };
              ok = await subtle.verify(params, key, sigBytes, data);
          }
          else if (meta.kind === 'pss') {
              params = { name: 'RSA-PSS', saltLength: meta.salt };
              ok = await subtle.verify(params, key, sigBytes, data);
          }
          else {
              params = { name: 'ECDSA', hash: meta.hash };
              ok = await subtle.verify(params, key, sigBytes, data);
          }
          return { ok: Boolean(ok), alg, header: parsed.header, payload: parsed.payload,
              reason: ok ? '' : 'bad-signature',
              message: ok ? '签名验证通过' : '签名不匹配：密钥不对，或令牌被篡改' };
      }
      catch (e) {
          return { ok: false, alg, header: parsed.header, payload: parsed.payload,
              reason: 'key-error', message: '验签失败：' + (e && typeof e === 'object' && 'message' in e ? String(e.message) : String(e)) };
      }
  }

  return exports;
});
