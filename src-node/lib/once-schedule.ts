/* 一次性定时任务时间戳解析与去留判定（TypeScript 源）。 */
export interface OnceDecision { kind: 'run' | 'keep' | 'drop'; fireAt?: number }
export function fireAtOf(item: unknown): number | null {
  const rec = (item && typeof item === 'object' ? item : null) as { fireAt?: unknown } | null;
  const raw = rec && rec.fireAt;
  if (raw == null) return null;
  if (typeof raw === 'string' && !raw.trim()) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n;
}
export function decideOnce(item: unknown, now: unknown, catchupMs?: unknown): OnceDecision {
  const rec = (item && typeof item === 'object' ? item : null) as { id?: unknown } | null;
  if (!rec || !rec.id) return { kind: 'drop' };
  const fireAt = fireAtOf(rec);
  if (fireAt == null) return { kind: 'drop' };
  const n = Number(now);
  const base = Number.isFinite(n) ? n : Date.now();
  if (fireAt <= base) {
    const catchup = Number(catchupMs);
    const limit = Number.isFinite(catchup) && catchup > 0 ? catchup : 0;
    return (base - fireAt <= limit) ? { kind: 'run', fireAt } : { kind: 'drop', fireAt };
  }
  return { kind: 'keep', fireAt };
}