/* 保活策略的纯逻辑：上限夹取、淘汰顺序、哪些视图值得保活（TypeScript 源）。 */
export interface ClampOptions {
  min?: number;
  max?: number;
  fallback?: number;
}

export interface KeepAliveRecord {
  stamp?: number;
}

export function clampLimit(value: unknown, opts?: ClampOptions): number {
  const o = opts || {};
  const min = typeof o.min === 'number' && Number.isFinite(o.min) ? o.min : 1;
  const max = typeof o.max === 'number' && Number.isFinite(o.max) ? o.max : 10;
  const fallback = typeof o.fallback === 'number' && Number.isFinite(o.fallback) ? o.fallback : 6;
  let n = (value === null || value === undefined || value === '') ? NaN : Number(value);
  if (!Number.isFinite(n)) n = fallback;
  n = Math.round(n);
  if (n < min) n = min;
  if (n > max) n = max;
  return n;
}

export function oldestKey(records: Map<string, KeepAliveRecord> | Record<string, KeepAliveRecord> | null | undefined): string | null {
  let oldest: string | null = null;
  let oldestStamp = Infinity;
  const entries: Iterable<[string, KeepAliveRecord | undefined]> = records instanceof Map
    ? records.entries()
    : Object.entries(records || {});
  for (const [key, rec] of entries) {
    const stamp = rec && typeof rec.stamp === 'number' && Number.isFinite(rec.stamp) ? rec.stamp : 0;
    if (oldest === null || stamp < oldestStamp) {
      oldest = key;
      oldestStamp = stamp;
    }
  }
  return oldest;
}

export interface KeepAliveView {
  type?: string;
  toolId?: string;
}

export function shouldKeepAlive(view?: KeepAliveView | null): boolean {
  return !!(view && view.type === 'tool' && view.toolId);
}