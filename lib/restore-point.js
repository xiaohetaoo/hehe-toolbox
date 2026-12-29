"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.asArray = asArray;
exports.parseDmtfTime = parseDmtfTime;
exports.normalizePoints = normalizePoints;
exports.parseSizeToken = parseSizeToken;
exports.parseVssStorage = parseVssStorage;
function asArray(v) {
    if (Array.isArray(v))
        return v;
    return v == null || v === '' ? [] : [v];
}
function parseDmtfTime(input) {
    const s = String(input == null ? '' : input).trim();
    const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\.(\d+))?(?:[+-]\d{3})?$/.exec(s);
    if (!m)
        return null;
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    const h = Number(m[4]), mi = Number(m[5]), se = Number(m[6]);
    const frac = m[7] ? Number((m[7] + '000').slice(0, 3)) : 0;
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || se > 59)
        return null;
    const dt = new Date(y, mo - 1, d, h, mi, se, frac);
    if (dt.getMonth() !== mo - 1 || dt.getDate() !== d)
        return null;
    const ms = dt.getTime();
    return Number.isFinite(ms) ? ms : null;
}
function normalizePoints(rows) {
    const pick = (r, a, b) => {
        if (!r || typeof r !== 'object')
            return undefined;
        const rec = r;
        return rec[a] != null ? rec[a] : rec[b];
    };
    return asArray(rows)
        .map((r) => ({
        seq: Number(pick(r, 'SequenceNumber', 'seq')) || 0,
        description: String(pick(r, 'Description', 'description') || ''),
        time: parseDmtfTime(pick(r, 'CreationTime', 'time')),
        eventType: Number(pick(r, 'EventType', 'eventType')) || 0,
    }))
        .filter((p) => p.seq > 0 || p.time != null)
        .sort((a, b) => (b.time || 0) - (a.time || 0));
}
const UNITS = {
    'b': 1, 'byte': 1, 'bytes': 1, '字节': 1,
    'kb': 1024, '千字节': 1024,
    'mb': 1024 ** 2, '兆字节': 1024 ** 2,
    'gb': 1024 ** 3, '吉字节': 1024 ** 3,
    'tb': 1024 ** 4,
};
function parseSizeToken(numText, unitText) {
    const n = Number(String(numText || '').replace(/,/g, ''));
    if (!Number.isFinite(n) || n < 0)
        return null;
    const unit = String(unitText || '').toLowerCase();
    const mul = UNITS[unit];
    return mul ? Math.round(n * mul) : null;
}
function parseVssStorage(text) {
    const s = String(text == null ? '' : text);
    if (!s.trim())
        return null;
    const usedRe = /(?:已用|已使用的|Used)\s*(?:卷影副本|Shadow Copy)?\s*(?:存储空间|Storage space)\s*[:：]\s*([\d.,]+)\s*([A-Za-z\u4e00-\u9fa5]+)(?:\s*\((\d+)%\))?/i;
    const maxRe = /(?:最大|Maximum)\s*(?:卷影副本|Shadow Copy)?\s*(?:存储空间|Storage space)\s*[:：]\s*([\d.,]+)\s*([A-Za-z\u4e00-\u9fa5]+)(?:\s*\((\d+)%\))?/i;
    const mu = usedRe.exec(s);
    const mm = maxRe.exec(s);
    const used = mu ? parseSizeToken(mu[1], mu[2]) : null;
    const max = mm ? parseSizeToken(mm[1], mm[2]) : null;
    let pct = mu && mu[3] != null ? Number(mu[3]) : null;
    if (pct == null && used != null && max)
        pct = Math.round(used / max * 100);
    if (used == null && max == null)
        return null;
    return { used, max, pct };
}
