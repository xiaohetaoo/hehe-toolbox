export interface CmdError extends Error {
  code?: string | number;
  timedOut?: boolean;
  stdout?: string;
  stderr?: string;
}

function maskInlineArgs(s: string, args?: readonly unknown[]): string {
  for (const a of (args || [])) {
    const v = String(a);
    if (v.length <= 2) continue;
    if (/^-p./i.test(v)) { if (s.includes(v)) s = s.split(v).join('-p***'); continue; }
    const mPwd = /^(--pass(?:word)?=)(.+)$/i.exec(v);
    if (mPwd && mPwd[2] && s.includes(v)) s = s.split(v).join(mPwd[1] + '***');
  }
  return s;
}

function maskFlagPairs(s: string, args?: readonly unknown[]): string {
  const SENSITIVE_FLAGS = /^(?:-p|--pass(?:word)?|--token|--secret|--api-?key)$/i;
  const escRe = (x: string): string => String(x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const list = args || [];
  for (let i = 0; i < list.length - 1; i++) {
    const flag = String(list[i]), val = String(list[i + 1]);
    if (!SENSITIVE_FLAGS.test(flag) || !val) continue;
    s = s.replace(new RegExp('(' + escRe(flag) + '\\s+)' + escRe(val), 'g'), '$1***');
  }
  return s;
}

function maskPatterns(s: string): string {
  return s
    .replace(/\s-p\S+/g, ' -p***')
    .replace(/\s--password[=\s]\S+/gi, ' --password=***')
    .replace(/(password|passwd|token|secret|apikey|api_key)\s*[=:]\s*\S+/gi, '$1=***');
}

function maskLongArgs(s: string, args?: readonly unknown[]): string {
  for (const a of (args || [])) {
    const v = String(a);
    if (v.length >= 6 && /^[A-Za-z0-9!@#$%^&*()_+\-=\[\]{};:'",.<>\/?\\|`~]{6,}$/.test(v) && s.includes(v)) s = s.split(v).join('***');
  }
  return s;
}

export function sanitizeCmdError(err: unknown, args?: readonly unknown[]): CmdError {
  const rec = (err && typeof err === 'object' ? err : null) as { message?: unknown; code?: unknown; stack?: unknown } | null;
  const msg = String((rec && rec.message) || err || '');
  const mask = (text: unknown): string => {
    let s = String(text == null ? '' : text);
    s = maskInlineArgs(s, args);
    s = maskFlagPairs(s, args);
    s = maskPatterns(s);
    return maskLongArgs(s, args);
  };
  /** @type {Error & { code?: string | number, timedOut?: boolean, stdout?: string, stderr?: string }} */
  const e = new Error(mask(msg)) as CmdError;
  e.code = (rec && typeof rec.code === 'string' || rec && typeof rec.code === 'number') ? rec.code : 'CMD_FAILED';
  if (rec && typeof rec.stack === 'string') e.stack = mask(rec.stack);
  return e;
}