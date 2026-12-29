/* 环境体检汇总（TypeScript 源）。 */
export function normPath(p: unknown): string {
  return String(p == null ? '' : p).trim().replace(/^"|"$/g, '').replace(/[\\/]+$/, '').toLowerCase();
}
export interface PathEntry { path?: unknown; exists?: unknown }
export function analyzePath(entries: PathEntry[] | null | undefined): { total: number; valid: number; duplicates: string[]; missing: string[]; ok: boolean } {
  const list = Array.isArray(entries) ? entries : [];
  const seen = new Map<string, boolean>();
  const duplicates: string[] = [];
  const missing: string[] = [];
  let valid = 0;
  for (const e of list) {
    const p = e && typeof e.path === 'string' ? e.path.trim() : '';
    if (!p) continue;
    const key = normPath(p);
    if (!key) continue;
    if (seen.has(key)) { duplicates.push(p); continue; }
    seen.set(key, true);
    if (e.exists === false) missing.push(p);
    else valid++;
  }
  return { total: seen.size, valid, duplicates: Array.from(new Set(duplicates)), missing: Array.from(new Set(missing)), ok: duplicates.length === 0 && missing.length === 0 };
}
export interface HealthDep { id?: unknown; name?: unknown; required?: unknown; ok?: unknown; note?: unknown }
export function summarize(input?: { deps?: HealthDep[]; pathEntries?: PathEntry[] } | null): { deps: { total: number; required: number; ready: number; missing: HealthDep[] }; optionalMissing: HealthDep[]; path: ReturnType<typeof analyzePath>; ok: boolean } {
  const source = input || {};
  const deps = Array.isArray(source.deps) ? source.deps : [];
  const path = analyzePath(source.pathEntries);
  const required = deps.filter((d) => d && d.required);
  const ready = required.filter((d) => d && d.ok).length;
  const missing = required.filter((d) => d && !d.ok);
  const optionalMissing = deps.filter((d) => d && !d.required && !d.ok);
  return { deps: { total: deps.length, required: required.length, ready, missing }, optionalMissing, path, ok: missing.length === 0 && path.ok };
}