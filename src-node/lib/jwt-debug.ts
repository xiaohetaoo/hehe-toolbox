/* JWT 调试器纯逻辑：解析 Header / Payload、检查时间声明、验签 HS/RS/ES/PS。
 * 签名验证使用 WebCrypto（Electron 渲染层与 Node 均内置），不把密钥或令牌发到任何网络。
 * 不支持 alg=none（会明确拒绝）；证书/私钥 PEM 会提示改贴公钥。
 */

export type JwtAlgKind = 'hmac' | 'rsa' | 'pss' | 'ec';
export interface JwtAlgMeta { kind: JwtAlgKind; hash: string; salt?: number; curve?: string }
export type JwtObject = Record<string, unknown>;

export interface ParsedJwt {
  header: JwtObject;
  payload: JwtObject;
  signature: Uint8Array;
  headerB64: string;
  payloadB64: string;
  signingInput: string;
}

export type ClaimStatus = 'valid' | 'expired' | 'not-yet-valid' | 'no-expiry';
export interface ClaimsResult {
  nowSec: number;
  exp: number | null;
  iat: number | null;
  nbf: number | null;
  expired: boolean;
  notYetValid: boolean;
  status: ClaimStatus;
}

export interface VerifyResult {
  ok: boolean;
  alg: string;
  header: JwtObject | null;
  payload: JwtObject | null;
  reason?: string;
  message: string;
}

export interface VerifyOptions { nowMs?: number; expectedAlg?: string }

const ALGS: Record<string, JwtAlgMeta> = Object.assign(Object.create(null) as Record<string, JwtAlgMeta>, {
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

function errMsg(e: unknown): string {
  return e && typeof e === 'object' && 'message' in e ? String((e as { message?: unknown }).message) : String(e);
}

function utf8Bytes(s: unknown): Uint8Array {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(String(s));
  return Uint8Array.from(Buffer.from(String(s), 'utf8'));
}

function utf8Text(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  return Buffer.from(bytes).toString('utf8');
}

export function b64urlEncode(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  let b64: string;
  const g = globalThis as unknown as { btoa?: (s: string) => string };
  if (typeof g.btoa === 'function') b64 = g.btoa(bin);
  else b64 = Buffer.from(bytes).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function b64urlDecode(text: unknown): Uint8Array {
  const s = String(text || '');
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new Error('不是合法的 Base64URL 字符串');
  let b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4) b64 += '=';
  let bin: string;
  const g = globalThis as unknown as { atob?: (s: string) => string };
  if (typeof g.atob === 'function') {
    try { bin = g.atob(b64); } catch (e) { throw new Error('Base64URL 解码失败'); }
  } else {
    try { bin = Buffer.from(b64, 'base64').toString('binary'); } catch (e) { throw new Error('Base64URL 解码失败'); }
  }
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function parsePart(text: string | undefined, label: string): JwtObject {
  if (!text) throw new Error(label + '为空');
  const bytes = b64urlDecode(text);
  let textValue: string;
  try { textValue = utf8Text(bytes); }
  catch (e) { throw new Error(label + '不是合法的 UTF-8 文本'); }
  let value: unknown;
  try { value = JSON.parse(textValue); }
  catch (e) { throw new Error(label + '不是合法的 JSON：' + errMsg(e)); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(label + '必须是 JSON 对象');
  }
  return value as JwtObject;
}

export function parse(token: unknown): ParsedJwt {
  const raw = String(token == null ? '' : token).trim().replace(/^Bearer\s+/i, '');
  if (!raw) throw new Error('请输入 JWT');
  const parts = raw.split('.');
  if (parts.length !== 3) throw new Error('JWT 必须由三段组成（用两个点号分隔），当前有 ' + parts.length + ' 段');
  const header = parsePart(parts[0], 'Header');
  const payload = parsePart(parts[1], 'Payload');
  let signature: Uint8Array;
  if (parts[2] === '') signature = new Uint8Array(0);
  else signature = b64urlDecode(parts[2]);
  return {
    header, payload, signature,
    headerB64: parts[0]!, payloadB64: parts[1]!,
    signingInput: parts[0]! + '.' + parts[1]!,
  };
}

export function inspectClaims(payload: JwtObject | null | undefined, nowMs?: number): ClaimsResult {
  const nowSec = Math.floor((typeof nowMs === 'number' ? nowMs : Date.now()) / 1000);
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.floor(v) : null);
  const exp = num(payload && payload.exp);
  const iat = num(payload && payload.iat);
  const nbf = num(payload && payload.nbf);
  const expired = exp !== null && nowSec >= exp;
  const notYetValid = nbf !== null && nowSec < nbf;
  let status: ClaimStatus = 'valid';
  if (expired) status = 'expired';
  else if (notYetValid) status = 'not-yet-valid';
  else if (exp === null) status = 'no-expiry';
  return { nowSec, exp, iat, nbf, expired, notYetValid, status };
}

function pemToDer(pem: unknown): Uint8Array {
  const text = String(pem || '').trim();
  const m = /-----BEGIN ([A-Z ]+)-----([\s\S]*?)-----END \1-----/.exec(text);
  if (!m) throw new Error('PEM 格式不正确（缺少 BEGIN/END 头尾）');
  const label = m[1]!;
  if (label === 'CERTIFICATE') throw new Error('暂不支持证书 PEM，请导出公钥 PEM 或改用 JWK');
  if (label === 'PRIVATE KEY' || label === 'RSA PRIVATE KEY' || label === 'EC PRIVATE KEY') {
    throw new Error('这里需要公钥：请贴 PUBLIC KEY 或 JWK，不要贴私钥');
  }
  if (label !== 'PUBLIC KEY' && label !== 'RSA PUBLIC KEY') {
    throw new Error('不支持的 PEM 类型：' + label);
  }
  const b64 = m[2]!.replace(/\s+/g, '').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  const bytes = b64urlDecode(b64.replace(/\+/g, '-').replace(/\//g, '_'));
  if (label === 'PUBLIC KEY') return bytes;
  return wrapPkcs1Rsa(bytes);
}

function derLen(n: number): number[] {
  if (n < 128) return [n];
  const bytes: number[] = [];
  let v = n;
  while (v > 0) { bytes.unshift(v & 0xff); v >>= 8; }
  return [0x80 | bytes.length, ...bytes];
}

function derWrap(tag: number, content: Uint8Array): Uint8Array {
  return Uint8Array.from([tag, ...derLen(content.length), ...content]);
}

function wrapPkcs1Rsa(pkcs1: Uint8Array): Uint8Array {
  const algId = Uint8Array.from([0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00]);
  const bitString = Uint8Array.from([0x00, ...pkcs1]);
  return derWrap(0x30, Uint8Array.from([...algId, ...derWrap(0x03, bitString)]));
}

function subtleCrypto(): SubtleCrypto {
  const c = typeof globalThis !== 'undefined' ? (globalThis as unknown as { crypto?: Crypto }).crypto : undefined;
  if (!c || !c.subtle) throw new Error('当前环境不支持 WebCrypto，无法验签');
  return c.subtle;
}

type KeyInput = BufferSource | JsonWebKey;

function parseJwk(text: string): JsonWebKey {
  let parsed: unknown;
  try { parsed = JSON.parse(text); }
  catch (e) { throw new Error('JWK 不是合法 JSON：' + errMsg(e)); }
  if (!parsed || typeof parsed !== 'object') throw new Error('JWK 必须是 JSON 对象');
  const jwk = parsed as Record<string, unknown>;
  if (jwk.kty !== 'RSA' && jwk.kty !== 'EC') throw new Error('JWK 的 kty 必须是 RSA 或 EC');
  if (jwk.d) throw new Error('JWK 里包含私钥参数 d，请改用公钥 JWK');
  return parsed as JsonWebKey;
}

async function importAsymmetricKey(meta: JwtAlgMeta, keyData: KeyInput, isJwk: boolean): Promise<CryptoKey> {
  const subtle = subtleCrypto();
  const keyAs = keyData as unknown as BufferSource;
  const alg = meta.kind === 'rsa' ? { name: 'RSASSA-PKCS1-v1_5', hash: meta.hash }
    : meta.kind === 'pss' ? { name: 'RSA-PSS', hash: meta.hash }
      : { name: 'ECDSA', namedCurve: meta.curve! };
  return isJwk ? subtle.importKey('jwk', keyData as JsonWebKey, alg, false, ['verify'])
    : subtle.importKey('spki', keyAs, alg, false, ['verify']);
}

async function importVerifyKey(meta: JwtAlgMeta, keyInput: unknown): Promise<CryptoKey> {
  const text = String(keyInput == null ? '' : keyInput).trim();
  if (!text) throw new Error('请输入验签密钥（公钥或 HMAC 密钥）');
  if (meta.kind === 'hmac') {
    const raw = utf8Bytes(text);
    return subtleCrypto().importKey('raw', raw as unknown as BufferSource, { name: 'HMAC', hash: meta.hash }, false, ['verify']);
  }
  if (text.startsWith('{')) return importAsymmetricKey(meta, parseJwk(text), true);
  return importAsymmetricKey(meta, pemToDer(text) as unknown as BufferSource, false);
}

function errorMessage(e: unknown): string {
  return e && typeof e === 'object' && 'message' in e ? String((e as { message?: unknown }).message) : String(e);
}

function badTokenResult(e: unknown): VerifyResult {
  return { ok: false, alg: '', header: null, payload: null, reason: 'bad-token', message: '令牌无法解析：' + errorMessage(e) };
}

function algorithmFailure(alg: unknown, meta: JwtAlgMeta | undefined, parsed: ParsedJwt): VerifyResult | null {
  if (typeof alg !== 'string' || !meta) {
    return { ok: false, alg: String(alg || ''), header: parsed.header, payload: parsed.payload, reason: 'unsupported-alg',
      message: alg === 'none' ? '不接受 alg=none 的未签名令牌' : '不支持的签名算法：' + String(alg || '(缺失)') };
  }
  return null;
}

function verifyParams(meta: JwtAlgMeta): AlgorithmIdentifier | RsaPssParams | EcdsaParams {
  if (meta.kind === 'hmac') return { name: 'HMAC', hash: meta.hash };
  if (meta.kind === 'rsa') return { name: 'RSASSA-PKCS1-v1_5' };
  if (meta.kind === 'pss') return { name: 'RSA-PSS', saltLength: meta.salt! };
  return { name: 'ECDSA', hash: meta.hash };
}

async function verifySignature(meta: JwtAlgMeta, parsed: ParsedJwt, keyInput: unknown): Promise<boolean> {
  const key = await importVerifyKey(meta, keyInput);
  const subtle = subtleCrypto();
  const data = utf8Bytes(parsed.signingInput) as unknown as BufferSource;
  const sigBytes = parsed.signature as unknown as BufferSource;
  return Boolean(await subtle.verify(verifyParams(meta), key, sigBytes, data));
}

export async function verify(token: unknown, keyInput: unknown, opts?: VerifyOptions): Promise<VerifyResult> {
  const options = opts || {};
  let parsed: ParsedJwt;
  try { parsed = parse(token); }
  catch (e) { return badTokenResult(e); }
  const alg = parsed.header.alg;
  const meta = typeof alg === 'string' ? ALGS[alg] : undefined;
  const algError = algorithmFailure(alg, meta, parsed);
  if (algError) return algError;
  if (options.expectedAlg && options.expectedAlg !== alg) {
    return { ok: false, alg: alg as string, header: parsed.header, payload: parsed.payload, reason: 'alg-mismatch',
      message: '令牌声明算法 ' + String(alg) + ' 与预期 ' + options.expectedAlg + ' 不一致' };
  }
  if (!parsed.signature.length) {
    return { ok: false, alg: alg as string, header: parsed.header, payload: parsed.payload, reason: 'no-signature', message: '令牌没有签名段' };
  }
  try {
    const ok = await verifySignature(meta!, parsed, keyInput);
    return { ok, alg: alg as string, header: parsed.header, payload: parsed.payload,
      reason: ok ? '' : 'bad-signature',
      message: ok ? '签名验证通过' : '签名不匹配：密钥不对，或令牌被篡改' };
  } catch (e) {
    return { ok: false, alg: alg as string, header: parsed.header, payload: parsed.payload,
      reason: 'key-error', message: '验签失败：' + errorMessage(e) };
  }
}

export { ALGS };