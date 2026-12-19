'use strict';
/* 命令行错误脱敏：execFile 的 err.message 是完整命令行，7z 密码会出现在 argv 中。
 * 把 -p<密码>、--password=...、--token/--secret 等值以及长随机串统一抹成 ***。
 * 从 main.js 拆出，避免主进程入口继续变长。 */
function sanitizeCmdError(err, args) {
  const msg = String((err && err.message) || err || '');
  const mask = (text) => {
    let s = String(text == null ? '' : text);
    /* 【顺序是硬的：先按 args 原文精确替换，再跑正则】
     * 反过来的话，`\s-p\S+` 会先把 `-pmy secret pass` 啃成 `-p*** secret pass`，
     * 之后 `s.includes('-pmy secret pass')` 永远为假 —— 补丁看着写了、实际无效。 */
    for (const a of (args || [])) {
      const v = String(a);
      if (v.length <= 2) continue;
      if (/^-p./i.test(v)) {
        if (s.includes(v)) s = s.split(v).join('-p***');
        continue;
      }
      const mPwd = /^(--pass(?:word)?=)(.+)$/i.exec(v);
      if (mPwd && mPwd[2] && s.includes(v)) s = s.split(v).join(mPwd[1] + '***');
    }
    /* 【分离形态：`['--password', 'my secret pass']`】值里有空格，正则只吃第一个词；
     * 只在值紧跟在开关后面时替换，避免误抹普通词。 */
    const SENSITIVE_FLAGS = /^(?:-p|--pass(?:word)?|--token|--secret|--api-?key)$/i;
    const escRe = (x) => String(x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    for (let i = 0; i < (args || []).length - 1; i++) {
      const flag = String(args[i]);
      const val = String(args[i + 1]);
      if (!SENSITIVE_FLAGS.test(flag) || !val) continue;
      s = s.replace(new RegExp('(' + escRe(flag) + '\\s+)' + escRe(val), 'g'), '$1***');
    }
    s = s
      .replace(/\s-p\S+/g, ' -p***')                       // 7z 密码
      .replace(/\s--password[=\s]\S+/gi, ' --password=***')
      .replace(/(password|passwd|token|secret|apikey|api_key)\s*[=:]\s*\S+/gi, '$1=***');
    // 参数里若有长字符串（>=6 位）也抹掉，防止未命中上面模式的传递方式
    for (const a of (args || [])) {
      const v = String(a);
      if (v.length >= 6 && /^[A-Za-z0-9!@#$%^&*()_+\-=\[\]{};:'",.<>\/?\\|`~]{6,}$/.test(v) && s.includes(v)) {
        s = s.split(v).join('***');
      }
    }
    return s;
  };
  const clean = mask(msg);
  const e = /** @type {Error & {code?: string|number}} */ (new Error(clean));
  e.code = (err && err.code) || 'CMD_FAILED';
  if (err && err.stack) e.stack = mask(err.stack);
  return e;
}

module.exports = { sanitizeCmdError };