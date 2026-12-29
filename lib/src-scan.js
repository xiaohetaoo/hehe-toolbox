"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.regexAllowed = regexAllowed;
exports.stripComments = stripComments;
exports.scanBrace = scanBrace;
exports.extractFn = extractFn;
/* 源码文本分析小工具（TypeScript 源）。 */
function regexAllowed(prefix) {
    let k = prefix.length - 1;
    while (k >= 0 && /\s/.test(prefix[k]))
        k--;
    if (k < 0)
        return true;
    const ch = prefix[k];
    if (/[a-zA-Z0-9_$\]\)}]/.test(ch)) {
        const tail = prefix.slice(Math.max(0, k - 10), k + 1);
        if (/(return|typeof|instanceof|case|in|of|new|delete|void|do|else|yield|await)$/.test(tail))
            return true;
        return false;
    }
    return true;
}
function countNewlines(s) {
    let n = 0;
    for (let k = 0; k < s.length; k++)
        if (s.charCodeAt(k) === 10)
            n++;
    return n;
}
function skipLineComment(text, i) {
    const nl = text.indexOf('\n', i);
    return nl === -1 ? text.length : nl;
}
function skipBlockCommentEnd(text, i) {
    const end = text.indexOf('*/', i + 2);
    return end === -1 ? text.length : end + 2;
}
function skipQuotedBody(text, start, quote) {
    let j = start;
    while (j < text.length) {
        if (text[j] === '\\') {
            j += 2;
            continue;
        }
        if (text[j] === quote)
            return j + 1;
        j++;
    }
    return j;
}
function scanRegexEnd(text, i) {
    let j = i + 1;
    let inClass = false;
    while (j < text.length) {
        const d = text[j];
        if (d === '\\') {
            j += 2;
            continue;
        }
        if (d === '\n')
            break;
        if (d === '[')
            inClass = true;
        else if (d === ']')
            inClass = false;
        else if (d === '/' && !inClass) {
            j++;
            break;
        }
        j++;
    }
    while (j < text.length && /[gimsuyd]/.test(text[j]))
        j++;
    return j;
}
function stripComments(text) {
    let out = '';
    let i = 0;
    while (i < text.length) {
        const c = text[i];
        if (c === '/' && text[i + 1] === '/') {
            i = skipLineComment(text, i);
            continue;
        }
        if (c === '/' && text[i + 1] === '*') {
            const end = text.indexOf('*/', i + 2);
            const stop = end === -1 ? text.length : end + 2;
            out += ' ' + '\n'.repeat(countNewlines(text.slice(i, stop)));
            i = stop;
            continue;
        }
        if (c === '/' && regexAllowed(out)) {
            const j = scanRegexEnd(text, i);
            out += text.slice(i, j);
            i = j;
            continue;
        }
        if (c === "'" || c === '"' || c === '`') {
            const j = skipQuotedBody(text, i + 1, c);
            out += text.slice(i, j);
            i = j;
            continue;
        }
        out += c;
        i++;
    }
    return out;
}
function scanBrace(text, open) {
    let depth = 0, i = open;
    while (i < text.length) {
        const c = text[i];
        if (c === '/' && text[i + 1] === '/') {
            i = skipLineComment(text, i);
            continue;
        }
        if (c === '/' && text[i + 1] === '*') {
            i = skipBlockCommentEnd(text, i);
            continue;
        }
        if (c === '/' && regexAllowed(text.slice(Math.max(0, i - 40), i))) {
            i = scanRegexEnd(text, i);
            continue;
        }
        if (c === "'" || c === '"' || c === '`') {
            i = skipQuotedBody(text, i + 1, c);
            continue;
        }
        if (c === '{')
            depth++;
        else if (c === '}') {
            depth--;
            if (depth === 0)
                return i + 1;
        }
        i++;
    }
    return -1;
}
function extractFn(src, needle, label) {
    const name = label || needle;
    const i = src.indexOf(needle);
    if (i < 0)
        throw new Error('找不到 ' + name);
    const open = src.indexOf('{', i);
    if (open < 0)
        throw new Error(name + ' 没有函数体');
    const end = scanBrace(src, open);
    if (end < 0)
        throw new Error(name + ' 括号不配平');
    return src.slice(i, end);
}
