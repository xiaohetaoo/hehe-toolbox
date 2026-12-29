"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.LEGACY_ENCODINGS = exports.UTF_FAMILY = exports.PS_CODEPAGE = exports.EXTERNAL_CHAINS = exports.FALLBACK_HANZI = exports.COMMON_HANZI = exports.LABELS = exports.ENCODINGS = void 0;
exports.scoreText = scoreText;
exports.looksLikeKuen = looksLikeKuen;
exports.detectEncodings = detectEncodings;
exports.analyzeMojibake = analyzeMojibake;
exports.decodeBy = decodeBy;
exports.encodeBy = encodeBy;
exports.normEnc = normEnc;
exports.tryReencode = tryReencode;
exports.encodeTextMany = encodeTextMany;
exports.reencodeCandidates = reencodeCandidates;
exports.analyzeWithEncoder = analyzeWithEncoder;
exports.orderCandidates = orderCandidates;
exports.acceptable = acceptable;
exports.isPlausibleChain = isPlausibleChain;
exports.isForwardLossless = isForwardLossless;
exports.reencodeEligible = reencodeEligible;
const ENCODINGS = ['utf-8', 'gb18030', 'gbk', 'big5', 'utf-16le', 'utf-16be', 'shift_jis'];
exports.ENCODINGS = ENCODINGS;
const LABELS = {
    'utf-8': 'UTF-8',
    'gb18030': 'GB18030',
    'gbk': 'GBK',
    'big5': 'Big5（繁体）',
    'utf-16le': 'UTF-16 LE',
    'utf-16be': 'UTF-16 BE',
    'shift_jis': 'Shift-JIS（日文）',
};
exports.LABELS = LABELS;
const KUEN_KUEN = ['锟', '斤', '拷'];
const FALLBACK_HANZI = '的一是不了在人有我他这为之大来以个中上们到说国和地也子时道出而要于就下得可你年生自会那后能对着事其里所去行过家十用发天如然作方成者多日都三小军二无同么经法当起与好看学进种将还分此心前面又定见只主没公从知';
exports.FALLBACK_HANZI = FALLBACK_HANZI;
function buildCommonHanzi() {
    const bytes = [];
    for (let hi = 0xB0; hi <= 0xD7; hi++) {
        for (let lo = 0xA1; lo <= 0xFE; lo++) {
            if (hi === 0xD7 && lo > 0xF9)
                continue;
            bytes.push(hi, lo);
        }
    }
    let text = '';
    try {
        text = new TextDecoder('gbk', { fatal: false }).decode(new Uint8Array(bytes));
    }
    catch (e) {
        text = '';
    }
    const usable = text.length >= 3755 && text.indexOf('\uFFFD') === -1;
    return usable ? text : FALLBACK_HANZI;
}
const COMMON_HANZI = buildCommonHanzi();
exports.COMMON_HANZI = COMMON_HANZI;
const COMMON_SET = new Set([...COMMON_HANZI]);
function countCharClasses(s) {
    let bad = 0, ctrl = 0, hanzi = 0, ascii = 0;
    for (let i = 0; i < s.length; i++) {
        const code = s.charCodeAt(i);
        if (code === 0xFFFD) {
            bad++;
            continue;
        }
        if ((code < 0x20 && code !== 0x9 && code !== 0xA && code !== 0xD) || (code >= 0x7F && code < 0xA0)) {
            ctrl++;
            continue;
        }
        if (code >= 0x4E00 && code <= 0x9FFF) {
            hanzi++;
            continue;
        }
        if (code >= 0x20 && code < 0x7F)
            ascii++;
    }
    return { bad, ctrl, hanzi, ascii };
}
function scoreText(s) {
    let str;
    if (s == null)
        str = '';
    else if (typeof s === 'string')
        str = s;
    else
        str = String(s);
    if (!str)
        return -1000;
    let score = 0;
    const { bad, ctrl, hanzi, ascii } = countCharClasses(str);
    let common = 0;
    for (const ch of str) {
        if (COMMON_SET.has(ch))
            common++;
    }
    const len = str.length;
    const hanziRatio = hanzi / len;
    score += hanziRatio * 120;
    score += (common / Math.max(1, hanzi)) * 30;
    score += (ascii / len) * 20;
    score -= (bad / len) * 400;
    score -= (ctrl / len) * 300;
    const other = len - bad - ctrl - hanzi - ascii;
    score -= (other / len) * 60;
    if (hanzi > 0) {
        const commonRatio = common / hanzi;
        if (commonRatio < 0.7) {
            score -= (0.7 - commonRatio) * 160;
        }
    }
    return score;
}
function looksLikeKuen(s) {
    if (!s)
        return false;
    const total = s.length;
    let cnt = 0;
    for (const ch of s)
        if (KUEN_KUEN.indexOf(ch) !== -1)
            cnt++;
    if (s.indexOf('锟斤拷') !== -1)
        return true;
    return cnt >= 3 && cnt / total > 0.05;
}
function normEnc(e) {
    const k = String(e || '').toLowerCase().replace(/_/g, '').replace(/-/g, '');
    if (k === 'utf8')
        return 'utf-8';
    if (k === 'gb18030')
        return 'gb18030';
    if (k === 'gbk' || k === 'gb2312' || k === 'cp936')
        return 'gbk';
    if (k === 'big5' || k === 'cp950')
        return 'big5';
    if (k === 'utf16le')
        return 'utf-16le';
    if (k === 'utf16be')
        return 'utf-16be';
    if (k === 'shiftjis' || k === 'sjis' || k === 'cp932')
        return 'shift_jis';
    return k;
}
function decodeBy(bytes, enc) {
    const e = normEnc(enc);
    try {
        if (e === 'utf-8') {
            return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
        }
        return new TextDecoder(e, { fatal: false }).decode(bytes);
    }
    catch (err) {
        try {
            return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
        }
        catch (e2) {
            return '';
        }
    }
}
function encodeBy(str, enc) {
    const e = normEnc(enc);
    try {
        if (e === 'utf-8')
            return Buffer.from(String(str), 'utf8');
        if (e === 'utf-16le')
            return Buffer.from(String(str), 'utf16le');
        if (e === 'utf-16be') {
            const le = Buffer.from(String(str), 'utf16le');
            const be = Buffer.alloc(le.length);
            for (let i = 0; i + 1 < le.length; i += 2) {
                be[i] = le[i + 1];
                be[i + 1] = le[i];
            }
            return be;
        }
        return null;
    }
    catch (err) {
        return null;
    }
}
function tryReencode(s, fromEnc, toEnc) {
    try {
        const bytes = encodeBy(s, fromEnc);
        if (!bytes)
            return { text: '', ok: false, from: fromEnc, to: toEnc };
        const out = decodeBy(bytes, toEnc);
        return { text: out, ok: out.length > 0, from: fromEnc, to: toEnc };
    }
    catch (e) {
        return { text: '', ok: false, from: fromEnc, to: toEnc };
    }
}
const UTF_FAMILY = ['utf-8', 'utf-16le', 'utf-16be'];
exports.UTF_FAMILY = UTF_FAMILY;
const LEGACY_ENCODINGS = ['gbk', 'gb18030', 'big5', 'shift_jis'];
exports.LEGACY_ENCODINGS = LEGACY_ENCODINGS;
function isPlausibleChain(from, to) {
    const f = normEnc(from), t = normEnc(to);
    if (f === t)
        return false;
    if (UTF_FAMILY.indexOf(f) !== -1 && LEGACY_ENCODINGS.indexOf(t) !== -1)
        return false;
    return true;
}
function isForwardLossless(input, from, bytes) {
    if (!bytes || !bytes.length)
        return false;
    return decodeBy(bytes, normEnc(from)) === input;
}
function detectEncodings(bytes) {
    if (!bytes || !bytes.length)
        return [];
    const results = [];
    for (const enc of ENCODINGS) {
        const text = decodeBy(bytes, enc);
        if (!text)
            continue;
        results.push({ encodings: enc, label: LABELS[enc] || enc, text, score: scoreText(text) });
    }
    results.sort((a, b) => b.score - a.score);
    return results;
}
function buildReencodeCandidates(s) {
    const FROM = ['gbk', 'gb18030', 'big5', 'utf-8', 'utf-16le'];
    const TO = ['utf-8', 'gb18030', 'gbk', 'big5'];
    const out = [];
    for (const from of FROM) {
        const bytes = encodeBy(s, from);
        if (!isForwardLossless(s, from, bytes))
            continue;
        for (const to of TO) {
            if (!isPlausibleChain(from, to))
                continue;
            const text = decodeBy(bytes, to);
            if (text)
                out.push({ from: LABELS[from] || from, to: LABELS[to] || to, text, score: scoreText(text) });
        }
    }
    return out;
}
function appendLatin1Candidates(candidates, s, hasLostBytes) {
    const hasNonAscii = /[^\x00-\x7F]/.test(s);
    const isLatin1Bytes = hasNonAscii && s.length >= 8 && !hasLostBytes && !/[^\u0000-\u00FF]/.test(s);
    if (!isLatin1Bytes)
        return;
    const byteCands = detectEncodings(Buffer.from(s, 'latin1'));
    const SKIP = ['utf-16le', 'utf-16be', 'big5'];
    for (const bc of byteCands.filter((x) => SKIP.indexOf(x.encodings) === -1).slice(0, 2)) {
        candidates.push({ from: 'latin1 字节', to: bc.label, text: bc.text, score: bc.score });
    }
}
function buildMojibakeNote(kuen, hasLostBytes) {
    let note = '';
    if (kuen) {
        note = '检测到「锟斤拷」特征：这是 UTF-8 文本被按 GBK 解码后再转 UTF-8 产生的，' +
            '原始内容多半已不可逆（替换字符丢掉的信息回不来）。下面给出仍可恢复的部分。';
    }
    if (hasLostBytes) {
        const base = '文本里含替换字符（U+FFFD）—— 说明原始字节在解码时就已经丢了，' +
            '把字符「编回字节」这条路无法还原（本工具不会为了凑一个结果去编造内容）。';
        note = (note ? note + ' ' : '') + base + ' 如果原文还在文件里，请改用「从文件分析」：' +
            '那里是按真实字节逐个编码探测，不受这个限制。';
    }
    return note;
}
function hasUnacceptableChars(v) {
    if (v.indexOf('\uFFFD') !== -1)
        return true;
    if (/[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(v))
        return true;
    if (/[\x7F-\x9F]/.test(v))
        return true;
    if (/[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/.test(v))
        return true;
    if (/[\uE000-\uF8FF]/.test(v))
        return true;
    return /[\uDB80-\uDBFF][\uDC00-\uDFFF]/.test(v);
}
function acceptable(t, keepText) {
    const v = String(t || '');
    if (hasUnacceptableChars(v))
        return false;
    if (typeof keepText !== 'string')
        return true;
    const qa = (v.match(/\?/g) || []).length / Math.max(1, v.length);
    const qb = (keepText.match(/\?/g) || []).length / Math.max(1, keepText.length);
    if (qa >= 0.3 && qa > qb)
        return false;
    const isLatin1Shape = keepText.length >= 8 &&
        /[^\u0000-\u007F]/.test(keepText) && !/[^\u0000-\u00FF]/.test(keepText);
    if (isLatin1Shape)
        return true;
    const a = v.replace(/\s+/g, '').length;
    const b = keepText.replace(/\s+/g, '').length;
    return !(b >= 8 && a / b < 0.6);
}
function orderCandidates(cands) {
    const list = Array.isArray(cands) ? cands.slice() : [];
    const keep = list.find((c) => c.to === '（不转换）');
    const others = list.filter((c) => c.to !== '（不转换）' && acceptable(c.text, keep && keep.text))
        .sort((a, b) => b.score - a.score);
    const seen = new Set();
    const uniq = [];
    if (keep)
        seen.add(keep.text);
    for (const c of others) {
        const key = c.text;
        if (seen.has(key))
            continue;
        seen.add(key);
        uniq.push(c);
    }
    if (!keep)
        return uniq;
    const better = uniq.filter((c) => c.score > keep.score);
    const rest = uniq.filter((c) => c.score <= keep.score);
    return [...better, keep, ...rest];
}
function analyzeMojibake(input) {
    const s = String(input == null ? '' : input);
    if (!s)
        return { best: null, candidates: [], kuen: false, note: '输入为空' };
    const kuen = looksLikeKuen(s);
    const hasLostBytes = s.indexOf('\uFFFD') !== -1;
    const candidates = [{ from: '（原样）', to: '（不转换）', text: s, score: scoreText(s) }];
    if (!hasLostBytes)
        candidates.push(...buildReencodeCandidates(s));
    appendLatin1Candidates(candidates, s, hasLostBytes);
    candidates.sort((a, b) => b.score - a.score);
    const ordered = orderCandidates(candidates);
    const best = ordered[0] || null;
    return { best, candidates: ordered, kuen, note: buildMojibakeNote(kuen, hasLostBytes) };
}
const EXTERNAL_CHAINS = [
    ['gbk', 'utf-8'],
    ['gb18030', 'utf-8'],
    ['big5', 'utf-8'],
    ['shift_jis', 'utf-8'],
    ['gbk', 'big5'],
    ['big5', 'gbk'],
];
exports.EXTERNAL_CHAINS = EXTERNAL_CHAINS;
const PS_CODEPAGE = { gbk: 936, gb18030: 54936, big5: 950, shift_jis: 932, 'utf-16be': 1201, 'utf-16le': 1200 };
exports.PS_CODEPAGE = PS_CODEPAGE;
async function encodeTextMany(text, encs, psRunner) {
    const out = {};
    if (typeof psRunner !== 'function' || !text)
        return out;
    const want = (Array.isArray(encs) ? encs : []).map(normEnc).filter((e) => PS_CODEPAGE[e]);
    if (!want.length)
        return out;
    const b64 = Buffer.from(String(text), 'utf8').toString('base64');
    const stmts = want.map((e) => `$m['${e}']=[Convert]::ToBase64String([Text.Encoding]::GetEncoding(${PS_CODEPAGE[e]}).GetBytes($s))`);
    const script = `$s=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}'));` +
        `$m=@{};` + stmts.join(';') + `;$m|ConvertTo-Json -Compress`;
    let obj = {};
    try {
        const runner = psRunner;
        const r = await runner(script, 30000);
        const raw = String((r && r.stdout) || '').trim();
        obj = raw ? JSON.parse(raw) : {};
    }
    catch (e) {
        return out;
    }
    for (const e of want) {
        const v = obj[e];
        if (typeof v === 'string' && v) {
            try {
                out[e] = Buffer.from(v, 'base64');
            }
            catch (err) { }
        }
    }
    return out;
}
async function reencodeCandidates(s, psRunner) {
    const out = [];
    if (typeof psRunner !== 'function' || !s)
        return out;
    if (String(s).indexOf('\uFFFD') !== -1)
        return out;
    const froms = [...new Set(EXTERNAL_CHAINS.map(([f]) => f))];
    const bytesMap = await encodeTextMany(s, froms, psRunner);
    for (const [from, to] of EXTERNAL_CHAINS) {
        const bytes = bytesMap[from];
        if (!isForwardLossless(s, from, bytes))
            continue;
        if (!isPlausibleChain(from, to))
            continue;
        const text = decodeBy(bytes, to);
        if (!text)
            continue;
        out.push({ from: LABELS[from] || from, to: LABELS[to] || to, text, score: scoreText(text) });
    }
    return out;
}
function reencodeEligible(s) {
    return String(s || '').indexOf('\uFFFD') === -1;
}
async function analyzeWithEncoder(input, psRunner) {
    const base = analyzeMojibake(input);
    const s = String(input == null ? '' : input);
    const extra = await reencodeCandidates(s, psRunner);
    if (!extra.length) {
        return Object.assign({}, base, {
            externalTried: reencodeEligible(s),
            note: base.note || '',
        });
    }
    const merged = base.candidates.concat(extra);
    const candidates = orderCandidates(merged);
    const best = candidates[0] || null;
    let note = base.note;
    if (base.kuen) {
        note = '检测到「锟斤拷」特征：已借助系统编码器（.NET CP936）把文本按 GBK 编回字节、再按 UTF-8 解。' +
            '原本解码时丢掉的字节（U+FFFD）无法找回，所以结果里若还残留「\uFFFD」是正常现象，不是没修好。';
    }
    return Object.assign({}, base, { best, candidates, note, externalTried: true });
}
