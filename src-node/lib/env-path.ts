/* 用户级 PATH 的纯字符串操作（TypeScript 源）。 */
export interface PrependResult { value: string; added: string[] }
export interface RemoveResult { value: string; removed: string[] }

export function splitPath(value: unknown): string[] {
  return String(value == null ? '' : value)
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function dedupe(entries: unknown[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const e of entries) {
    const k = String(e).toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(String(e));
  }
  return out;
}

export function normalizeForCompare(p: unknown): string {
  const s = String(p == null ? '' : p).trim();
  const slashed = s.replace(/\//g, '\\');
  const driveWithSep = /^(?:\\\\\?\\)?[A-Za-z]:\\+$/.exec(slashed);
  if (driveWithSep) return slashed.replace(/\\+$/, '').toLowerCase() + '\\';
  if (/^(?:\\\\\?\\)?[A-Za-z]:$/.test(slashed)) return slashed.toLowerCase();
  return slashed.replace(/\\+$/, '').toLowerCase();
}

function stripTrailingSep(p: unknown): string {
  const s = String(p == null ? '' : p).trim();
  const driveRoot = /^(?:\\\\\?\\)?[A-Za-z]:[\\/]?$/.exec(s);
  if (driveRoot) {
    const drive = /^(?:\\\\\?\\)?[A-Za-z]:/.exec(s);
    return (drive ? drive[0] : s.slice(0, 2)) + '\\';
  }
  if (/^[\\/]+$/.test(s)) return s[0] || '\\';
  return s.replace(/[\\/]+$/, '');
}

export function hasEntry(current: unknown, entry: unknown): boolean {
  const key = normalizeForCompare(entry);
  return splitPath(current).some((e) => normalizeForCompare(e) === key);
}

export function prependEntries(current: unknown, entries: unknown[] | null | undefined): PrependResult {
  const raw = String(current == null ? '' : current);
  const trailing = /;\s*$/.test(raw);
  const currentList = splitPath(raw);
  const existing = new Set(currentList.map(normalizeForCompare));
  const wanted: string[] = [];
  const wantedKeys = new Set<string>();
  for (const item of (entries || [])) {
    const s = String(item == null ? '' : item).trim();
    if (!s) continue;
    const e = stripTrailingSep(s);
    const k = normalizeForCompare(e);
    if (wantedKeys.has(k)) continue;
    wantedKeys.add(k);
    wanted.push(e);
  }
  const added: string[] = [];
  for (const e of wanted) {
    const k = normalizeForCompare(e);
    if (existing.has(k)) continue;
    existing.add(k);
    added.push(e);
  }
  if (!added.length) return { value: raw, added: [] };
  const tail = currentList.join(';');
  return { value: added.join(';') + (tail ? ';' + tail : '') + (trailing ? ';' : ''), added };
}

export function removeEntries(current: unknown, entries: unknown[] | null | undefined): RemoveResult {
  const raw = String(current == null ? '' : current);
  const trailing = /;\s*$/.test(raw);
  const keys = new Set((entries || []).map(normalizeForCompare));
  const before = splitPath(raw);
  const kept = before.filter((e) => !keys.has(normalizeForCompare(e)));
  const removed = before.filter((e) => keys.has(normalizeForCompare(e)));
  if (!kept.length) return { value: '', removed };
  return { value: kept.join(';') + (trailing ? ';' : ''), removed };
}

export function pathTooLong(value: unknown, limit?: unknown): boolean {
  return String(value == null ? '' : value).length > (Number(limit) || 2000);
}