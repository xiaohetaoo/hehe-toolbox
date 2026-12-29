/* 启动阶段耗时报告（TypeScript 源）。 */
interface RawMark { name?: unknown; ms?: unknown }
export interface StartupMark { name: string; ms: number }
export interface StartupDelta extends StartupMark { delta: number }
export function normalize(marks: unknown): StartupMark[] {
  if (!Array.isArray(marks)) return [];
  const out: StartupMark[] = [];
  for (const raw of marks) {
    const m = raw as RawMark | null | undefined;
    if (!m || typeof m.name !== 'string' || !m.name) continue;
    const ms = Number(m.ms);
    if (!Number.isFinite(ms) || ms < 0) continue;
    out.push({ name: m.name, ms: Math.round(ms) });
  }
  return out;
}
export function withDeltas(marks: unknown): StartupDelta[] {
  const list = normalize(marks);
  let prev = 0;
  return list.map((m) => {
    const delta = Math.max(0, m.ms - prev);
    prev = Math.max(prev, m.ms);
    return { name: m.name, ms: m.ms, delta };
  });
}
export function slowest(marks: unknown): StartupDelta | null {
  const rows = withDeltas(marks);
  if (!rows.length) return null;
  let best = rows[0];
  for (const r of rows) if (r.delta > best.delta) best = r;
  return best;
}
export function formatMs(ms: unknown): string {
  const n = Number(ms);
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1000) return Math.round(n) + ' ms';
  return (n / 1000).toFixed(n < 10000 ? 2 : 1) + ' s';
}
export function totalMs(marks: unknown): number {
  let max = 0;
  for (const r of withDeltas(marks)) if (r.ms > max) max = r.ms;
  return max;
}
export function fromNavigation(perf: unknown): StartupMark[] {
  const p = perf as { getEntriesByType?: (type: string) => Array<{ domInteractive?: unknown; domContentLoadedEventEnd?: unknown; loadEventEnd?: unknown }> } | null | undefined;
  if (!p || typeof p.getEntriesByType !== 'function') return [];
  let nav: { domInteractive?: unknown; domContentLoadedEventEnd?: unknown; loadEventEnd?: unknown } | null = null;
  try { nav = p.getEntriesByType('navigation')[0] || null; } catch (e) { nav = null; }
  if (!nav) return [];
  const out: StartupMark[] = [];
  const push = (name: string, v: unknown): void => { const n = Number(v); if (Number.isFinite(n) && n > 0) out.push({ name, ms: Math.round(n) }); };
  push('dom-interactive', nav.domInteractive);
  push('dom-content-loaded', nav.domContentLoadedEventEnd);
  push('page-load', nav.loadEventEnd);
  return out;
}