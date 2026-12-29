/* 批量 stat：把逐文件 await stat 改成有界并发（TypeScript 源）。 */
export const DEFAULT_CONCURRENCY = 16;

export interface StatFs<T> {
  stat: (p: string) => Promise<T>;
}

export async function statEach<T>(
  fsp: StatFs<T>,
  paths: string[],
  concurrency?: number,
  shouldStop?: (() => boolean) | null
): Promise<Map<string, T | null>> {
  const list = Array.isArray(paths) ? paths : [];
  const out = new Map<string, T | null>();
  if (!list.length) return out;
  const raw = Number(concurrency);
  const n = Number.isFinite(raw) ? Math.max(1, Math.min(64, Math.floor(raw))) : DEFAULT_CONCURRENCY;
  for (let i = 0; i < list.length; i += n) {
    if (typeof shouldStop === 'function' && shouldStop()) break;
    const slice = list.slice(i, i + n);
    const stats = await Promise.all(slice.map((p) => fsp.stat(p).then((st) => st, () => null)));
    for (let k = 0; k < slice.length; k++) out.set(slice[k], stats[k]);
  }
  return out;
}

export async function statSizes(
  fsp: StatFs<{ size: number }>,
  paths: string[],
  concurrency?: number,
  shouldStop?: (() => boolean) | null
): Promise<Map<string, number>> {
  const all = await statEach(fsp, paths, concurrency, shouldStop);
  const out = new Map<string, number>();
  for (const [p, st] of all) out.set(p, st ? st.size : 0);
  return out;
}