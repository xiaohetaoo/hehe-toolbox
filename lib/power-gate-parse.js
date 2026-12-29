'use strict';
Object.defineProperty(exports, "__esModule", { value: true });
exports.extractParens = extractParens;
exports.extractBraces = extractBraces;
exports.stripIfCondition = stripIfCondition;
exports.splitSegments = splitSegments;
exports.tokenizeArgs = tokenizeArgs;
exports.cmdStartInner = cmdStartInner;
exports.psStartInner = psStartInner;
exports.isVariableHead = isVariableHead;
/* 电源门禁的纯文本解析工具：括号/花括号提取、if 条件剥离、命令分段与启动器参数切词。
 * 由 lib/power-gate.js 引用；不依赖 Electron、文件系统或全局状态。 */
/* 取出文本里所有最外层括号组的内容（只覆盖常见写法，不做完整解析）。 */
function extractParens(text) {
    const s = String(text == null ? '' : text);
    const out = [];
    let depth = 0, start = -1;
    for (let i = 0; i < s.length; i++) {
        if (s[i] === '(') {
            if (depth === 0)
                start = i + 1;
            depth++;
        }
        else if (s[i] === ')') {
            if (depth > 0) {
                depth--;
                if (depth === 0 && start > 0)
                    out.push(s.slice(start, i));
            }
        }
    }
    return out;
}
/* 取出所有最外层花括号组的内容 —— PowerShell 的语句块定界符。
 *
 * 【为什么必须和 extractParens 分开】两种括号在不同 shell 里语义不同，
 * 混在一个扫描里会把 `if (1) { x }` 的括号与花括号交替配错。
 * extractParens 已经服务于 cmd 的 `( … )` 组，这里只管 PS 的 `{ … }`。
 *
 * 【不做完整解析】与 extractParens 同样的取舍：只取最外层、
 * 不处理引号内的花括号（引号内是字面量，本来就不执行）。
 * 漏掉的极端写法（嵌套引号再嵌花括号）不影响 fail-closed 方向 ——
 * 那段内容仍会作为整段的一部分被 execHeads 看过首词。 */
function extractBraces(text) {
    const s = String(text == null ? '' : text);
    const out = [];
    let depth = 0, start = -1;
    let quote = '';
    for (let i = 0; i < s.length; i++) {
        const c = s[i];
        /* 引号内的花括号是字面量，不参与配对 */
        if (quote) {
            if (c === quote)
                quote = '';
            continue;
        }
        if (c === '"' || c === "'") {
            quote = c;
            continue;
        }
        if (c === '{') {
            if (depth === 0)
                start = i + 1;
            depth++;
        }
        else if (c === '}') {
            if (depth > 0) {
                depth--;
                if (depth === 0 && start >= 0) {
                    out.push(s.slice(start, i));
                    start = -1;
                }
            }
        }
    }
    return out;
}
/* 剥掉 cmd / PowerShell 的 `if [not] [/i] <条件>` 前缀，返回条件之后那部分。 */
function stripIfCondition(seg) {
    let s = String(seg || '').trim();
    const m = s.match(/^if\b\s*/i);
    if (!m)
        return '';
    s = s.slice(m[0].length);
    /* 可选的 not 与比较开关 /i */
    s = s.replace(/^not\b\s*/i, '');
    s = s.replace(/^\/i\b\s*/i, '');
    /* PS 的括号条件：整体跳过（配平扫描，允许嵌套） */
    if (s[0] === '(')
        return stripParenCondition(s);
    /* cmd 条件按真实语法剥：关键字 + 一个操作数，或操作数 == 操作数。 */
    const kw = s.match(/^(exist|defined|errorlevel|cmdextversion)\b\s*/i);
    if (kw)
        return skipQuotedToken(s.slice(kw[0].length)).trim();
    const eq = findUnquotedCompare(s);
    if (eq >= 0)
        return skipQuotedToken(s.slice(eq + 2).trim()).trim();
    /* 找不到 ==：整段交给递归判定，绝不返回空串让后面的命令蒸发。 */
    return s;
}
function stripParenCondition(s) {
    let depth = 0;
    for (let i = 0; i < s.length; i++) {
        if (s[i] === '(')
            depth++;
        else if (s[i] === ')') {
            depth--;
            if (depth === 0)
                return s.slice(i + 1).trim();
        }
    }
    return s;
}
function findUnquotedCompare(s) {
    let quote = '';
    for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (quote) {
            if (c === quote)
                quote = '';
            continue;
        }
        if (c === '"' || c === "'") {
            quote = c;
            continue;
        }
        if (c === '=' && s[i + 1] === '=')
            return i;
    }
    return -1;
}
/* 跳过开头的一个操作数（引号感知）：带引号就扫到配对引号，否则扫到空白。 */
function skipQuotedToken(s) {
    const t = String(s || '');
    if (!t)
        return '';
    if (t[0] === '"' || t[0] === "'") {
        const q = t[0];
        for (let i = 1; i < t.length; i++) {
            if (t[i] === q)
                return t.slice(i + 1);
        }
        return '';
    }
    const sp = t.search(/\s/);
    return sp < 0 ? '' : t.slice(sp);
}
/* 把命令按管道/串接符切成子命令（引号感知，换行永远算分隔符）。 */
function splitSegments(text) {
    const s = String(text == null ? '' : text);
    const out = [];
    let cur = '';
    let quote = '';
    for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (quote) {
            cur += c;
            if (c === quote)
                quote = '';
            continue;
        }
        if (c === '"' || c === "'") {
            quote = c;
            cur += c;
            continue;
        }
        if (c === '\n' || c === '\r') {
            out.push(cur);
            cur = '';
            continue;
        }
        if (c === '|' || c === '&' || c === ';') {
            out.push(cur);
            cur = '';
            /* || && 这类双写算一个分隔符 */
            while (i + 1 < s.length && (s[i + 1] === '|' || s[i + 1] === '&'))
                i++;
            continue;
        }
        cur += c;
    }
    out.push(cur);
    return out.map((x) => x.trim()).filter(Boolean);
}
/* 把启动器后面的参数切成词，成对引号内的空白保留在一个词里。 */
function tokenizeArgs(text) {
    const out = [];
    let cur = '', quote = '';
    const s = String(text || '');
    for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (quote) {
            if (c === quote) {
                quote = '';
                continue;
            }
            cur += c;
            continue;
        }
        if (c === '"' || c === "'") {
            quote = c;
            continue;
        }
        if (/\s/.test(c)) {
            if (cur) {
                out.push({ value: cur });
                cur = '';
            }
            continue;
        }
        cur += c;
    }
    if (cur)
        out.push({ value: cur });
    return out;
}
/* 把 Start-Process / start 段还原成「内层真正执行的命令」。 */
function cmdStartInner(toks) {
    let i = 0;
    while (i < toks.length) {
        const v = toks[i].value;
        if (!v || /^\/[a-z]/i.test(v)) {
            i++;
            continue;
        }
        break;
    }
    if (i >= toks.length)
        return null;
    return toks.slice(i).map((t) => t.value).join(' ');
}
function psStartInner(toks) {
    let program = '', payload = '';
    for (let i = 0; i < toks.length; i++) {
        const v = toks[i].value;
        if (/^-filepath$/i.test(v)) {
            program = (toks[i + 1] || { value: '' }).value || '';
            i++;
            continue;
        }
        if (/^-argumentlist$/i.test(v)) {
            payload = toks.slice(i + 1).map((t) => t.value).join(' ');
            break;
        }
        if (/^-/.test(v))
            continue;
        if (!program) {
            program = v;
            continue;
        }
    }
    if (!program)
        return null;
    payload = payload.trim();
    /* powershell/pwsh 的第一个位置参数等价于 -Command，补上后交给剥壳逻辑。 */
    if (/^(?:powershell|pwsh)(?:\.exe)?$/i.test(program)
        && payload && !/^-(?:c|command|encodedcommand)\b/i.test(payload)) {
        payload = '-c ' + payload;
    }
    return (program + ' ' + payload).trim();
}
/* 首词是不是「一个变量」。cmd 有四种变量形态，都会被展开成程序名：
 *   %i / %%i        for 循环变量（不带闭合 %）
 *   %FOO%           环境变量（hasUnknownVar 已单独兜住，这里也认）
 *   !FOO!           延迟展开（/v:on 下才生效）
 *   %~dp0xxx        批处理参数修饰符（形如 %~i）；保守起见一并视作变量。
 * 判据只作用于「整个首词」，所以 `%PATH%;x` 之类的参数位不会命中。
 * 复现见 scripts/test-powergate.js 的 36a/36b。 */
function isVariableHead(head) {
    const h = String(head || '');
    if (!h)
        return false;
    if (/^%+[A-Za-z0-9_]+$/.test(h))
        return true; // %i / %%i
    if (/^%[^%\s]+%$/.test(h))
        return true; // %FOO%
    if (/^![^!\s]+!$/.test(h))
        return true; // !FOO!
    if (/^%~?[A-Za-z0-9_]+$/.test(h))
        return true; // %~i / %i~ 之类
    return false;
}
