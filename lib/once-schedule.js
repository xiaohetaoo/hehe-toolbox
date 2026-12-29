"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.fireAtOf = fireAtOf;
exports.decideOnce = decideOnce;
function fireAtOf(item) {
    const rec = (item && typeof item === 'object' ? item : null);
    const raw = rec && rec.fireAt;
    if (raw == null)
        return null;
    if (typeof raw === 'string' && !raw.trim())
        return null;
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0)
        return null;
    return n;
}
function decideOnce(item, now, catchupMs) {
    const rec = (item && typeof item === 'object' ? item : null);
    if (!rec || !rec.id)
        return { kind: 'drop' };
    const fireAt = fireAtOf(rec);
    if (fireAt == null)
        return { kind: 'drop' };
    const n = Number(now);
    const base = Number.isFinite(n) ? n : Date.now();
    if (fireAt <= base) {
        const catchup = Number(catchupMs);
        const limit = Number.isFinite(catchup) && catchup > 0 ? catchup : 0;
        return (base - fireAt <= limit) ? { kind: 'run', fireAt } : { kind: 'drop', fireAt };
    }
    return { kind: 'keep', fireAt };
}
