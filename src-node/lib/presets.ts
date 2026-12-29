/* 参数方案纯数据逻辑（TypeScript 源）。 */
export type PresetValue = string | number | boolean;
export interface Preset { name: string; values: Record<string, PresetValue>; at: number }
export interface CleanResult { clean: Record<string, PresetValue>; dropped: string[] }
export interface UpsertResult { list: Preset[]; error: string }
export const MAX_PRESETS = 20;
export const MAX_NAME_LEN = 40;
const MAX_VALUE_LEN = 500;

export function normalizeName(name: unknown, fallback?: unknown): string {
  const s = String(name == null ? '' : name).trim().replace(/\s+/g, ' ');
  if (!s) return String(fallback || '').slice(0, MAX_NAME_LEN);
  return s.slice(0, MAX_NAME_LEN);
}

export function cleanValues(values: unknown, allowed: unknown): CleanResult {
  const out: Record<string, PresetValue> = {};
  const dropped: string[] = [];
  const allow: unknown[] = Array.isArray(allowed) ? allowed : [];
  if (!values || typeof values !== 'object' || Array.isArray(values)) return { clean: out, dropped };
  for (const [k, v] of Object.entries(values as Record<string, unknown>)) {
    if (allow.indexOf(k) < 0) { dropped.push(k); continue; }
    if (v == null) continue;
    if (typeof v === 'object') { dropped.push(k); continue; }
    if (typeof v === 'string' && v.length > MAX_VALUE_LEN) { out[k] = v.slice(0, MAX_VALUE_LEN); continue; }
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') out[k] = v;
  }
  return { clean: out, dropped };
}

export function upsert(list: unknown, name: unknown, values: unknown, allowed: unknown): UpsertResult {
  const arr: Preset[] = Array.isArray(list) ? list.slice() as Preset[] : [];
  const nm = normalizeName(name);
  if (!nm) return { list: arr, error: 'name-empty' };
  const clean = cleanValues(values, allowed).clean;
  if (!Object.keys(clean).length) return { list: arr, error: 'no-values' };
  const at = arr.findIndex((p) => p && p.name === nm);
  const entry: Preset = { name: nm, values: clean, at: Date.now() };
  if (at >= 0) { arr[at] = entry; return { list: arr, error: '' }; }
  if (arr.length >= MAX_PRESETS) return { list: arr, error: 'too-many' };
  arr.push(entry);
  return { list: arr, error: '' };
}

export function remove(list: unknown, name: unknown): Preset[] {
  const arr: Preset[] = Array.isArray(list) ? list as Preset[] : [];
  return arr.filter((p) => p && p.name !== name);
}

export function valuesToApply(preset: unknown, allowed: unknown): Record<string, PresetValue> {
  const p = (preset && typeof preset === 'object' ? preset : null) as { values?: unknown } | null;
  if (!p || !p.values) return {};
  return cleanValues(p.values, allowed).clean;
}

export function sanitizeList(raw: unknown, allowed: unknown): Preset[] {
  const arr: unknown[] = Array.isArray(raw) ? raw : [];
  const out: Preset[] = [];
  for (const item of arr) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const p = item as { name?: unknown; values?: unknown; at?: unknown };
    const nm = normalizeName(p.name);
    if (!nm) continue;
    const clean = cleanValues(p.values, allowed).clean;
    if (!Object.keys(clean).length) continue;
    out.push({ name: nm, values: clean, at: Number(p.at) || 0 });
    if (out.length >= MAX_PRESETS) break;
  }
  return out;
}
