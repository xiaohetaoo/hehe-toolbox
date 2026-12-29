/* 敏感内容识别（TypeScript 源）。 */
export interface SensitivePattern { re: RegExp; why: string }
export interface InspectResult { sensitive: boolean; why: string | null }
export interface PickExpiredOpts { ttlMinutes?: number; now?: number }
export interface PickExpiredResult<T> { keep: T[]; drop: T[] }

export const PATTERNS: SensitivePattern[] = [
  { re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, why: 'PEM 私钥' },
  { re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/, why: 'GitHub 令牌' },
  { re: /\bgithub_pat_[A-Za-z0-9_]{30,}\b/, why: 'GitHub 令牌（fine-grained）' },
  { re: /\bsk-[A-Za-z0-9_-]{20,}\b/, why: 'API 密钥' },
  { re: /\bAKIA[0-9A-Z]{16}\b/, why: 'AWS 访问密钥' },
  { re: /\bey[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/, why: 'JWT 令牌' },
  { re: /(?:^|[^\d])\d{17}[\dXx](?:[^\d]|$)/, why: '身份证号' },
  { re: /^\s*\d{16}\s*$/, why: '银行卡号' },
  { re: /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^\w\s]).{12,64}$/, why: '强密码' },
  { re: /^\s*[A-Za-z0-9+/]{40,}={0,2}\s*$/, why: 'base64 密钥串' },
];
const MAX_LEN = 4096;

function looksLikeBase64Secret(s: string): boolean {
  const v = s.trim();
  if (/[+/=]/.test(v)) return true;
  return /[A-Z]/.test(v) && /[a-z]/.test(v) && /\d/.test(v);
}

export function inspect(text: unknown): InspectResult {
  const s = String(text == null ? '' : text);
  if (!s.trim()) return { sensitive: false, why: null };
  if (s.length > MAX_LEN) return { sensitive: false, why: null };
  for (const p of PATTERNS) {
    try {
      if (p.re.test(s)) {
        if (p.why === 'base64 密钥串' && !looksLikeBase64Secret(s)) continue;
        return { sensitive: true, why: p.why };
      }
    } catch (e) { /* 单条规则异常不影响其它规则 */ }
  }
  return { sensitive: false, why: null };
}

export function isSensitive(text: unknown): boolean { return inspect(text).sensitive; }

export function pickExpired<T>(list: unknown, opts?: PickExpiredOpts | null): PickExpiredResult<T> {
  const o = opts || {};
  const ttlMin = Number(o.ttlMinutes) || 0;
  const now = o.now || Date.now();
  const keep: T[] = [];
  const drop: T[] = [];
  const arr: T[] = Array.isArray(list) ? list : [];
  if (ttlMin <= 0) return { keep: arr.slice(), drop: [] };
  const ttlMs = ttlMin * 60 * 1000;
  for (const it of arr) {
    const rec = (it && typeof it === 'object' ? it : {}) as { type?: string; pinned?: boolean; content?: string; time?: number };
    if (!it || rec.type !== 'text' || rec.pinned) { keep.push(it); continue; }
    if (!isSensitive(rec.content)) { keep.push(it); continue; }
    const t = Number(rec.time) || now;
    if (now - t > ttlMs) drop.push(it);
    else keep.push(it);
  }
  return { keep, drop };
}
