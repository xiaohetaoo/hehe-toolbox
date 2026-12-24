'use strict';
/* 命令行错误脱敏：先按 args 原文精确替换，再跑正则；顺序反了会漏抹。 */
function maskInlineArgs(s, args) {
  for (const a of (args || [])) {
    const v = String(a);
    if (v.length <= 2) continue;
    if (/^-p./i.test(v)) { if (s.includes(v)) s = s.split(v).join('-p***'); continue; }
    const mPwd = /^(--pass(?:word)?=)(.+)$/i.exec(v);
    if (mPwd && mPwd[2] && s.includes(v)) s = s.split(v).join(mPwd[1] + '***');
  }
  return s;
}
function maskFlagPairs(s, args) {
  const SENSITIVE_FLAGS = /^(?:-p|--pass(?:word)?|--token|--secret|--api-?key)$/i;
  const escRe = (x) => String(x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (let i = 0; i < (args || []).length - 1; i++) {
    const flag = String(args[i]), val = String(args[i + 1]);
    if (!SENSITIVE_FLAGS.test(flag) || !val) continue;
    s = s.replace(new RegExp('(' + escRe(flag) + '\\s+)' + escRe(val), 'g'), '$1***');
  }
  return s;
}
function maskPatterns(s) {
  return s
    .replace(/\s-p\S+/g, ' -p***')
    .replace(/\s--password[=\s]\S+/gi, ' --password=***')
    .replace(/(password|passwd|token|secret|apikey|api_key)\s*[=:]\s*\S+/gi, '$1=***');
}
function maskLongArgs(s, args) {
  for (const a of (args || [])) {
    const v = String(a);
    if (v.length >= 6 && /^[A-Za-z0-9!@#$%^&*()_+\-=\[\]{};:'",.<>\/?\\|`~]{6,}$/.test(v) && s.includes(v)) s = s.split(v).join('***');
  }
  return s;
}
/**
 * @param {any} err
 * @param {string[]} [args]
 * @returns {Error & { code?: string|number, timedOut?: boolean, stdout?: string, stderr?: string }}
 */
function sanitizeCmdError(err, args) {
  const msg = String((err && err.message) || err || '');
  const mask = (text) => {
    let s = String(text == null ? '' : text);
    s = maskInlineArgs(s, args);
    s = maskFlagPairs(s, args);
    s = maskPatterns(s);
    return maskLongArgs(s, args);
  };
  const e = /** @type {Error & { code?: string|number, timedOut?: boolean, stdout?: string, stderr?: string }} */ (new Error(mask(msg)));
  e.code = (err && err.code) || 'CMD_FAILED';
  if (err && err.stack) e.stack = mask(err.stack);
  return e;
}
module.exports = { sanitizeCmdError };