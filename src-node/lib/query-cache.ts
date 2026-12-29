/* 只读查询的 TTL 缓存 + 后台预热（TypeScript 源）。 */
export const DEFAULT_TTL_MS = 60000;

export interface CacheOptions {
  ttlMs?: number;
  name?: string;
}

export interface CachePeek<T> {
  has: boolean;
  age: number;
  fresh: boolean;
  value: T | undefined;
}

export interface CacheStats {
  name: string;
  hits: number;
  misses: number;
  errors: number;
  hasValue: boolean;
  ageMs: number;
}

export interface CachedQuery<T> {
  get: (force?: boolean) => Promise<T>;
  invalidate: () => void;
  peek: () => CachePeek<T>;
  stats: () => CacheStats;
}

interface Inflight<T> {
  gen: number;
  p: Promise<T>;
}

export function makeCached<T>(loader: () => Promise<T> | T, opts?: CacheOptions): CachedQuery<T> {
  const ttlMs = (opts && opts.ttlMs) || DEFAULT_TTL_MS;
  const name = (opts && opts.name) || 'cache';

  let value: T | undefined;
  let at = 0;
  let gen = 0;
  let inflight: Inflight<T> | null = null;
  let hits = 0;
  let misses = 0;
  let errors = 0;

  const fresh = (): boolean => at > 0 && (Date.now() - at) < ttlMs;

  async function get(force?: boolean): Promise<T> {
    if (!force && fresh()) { hits++; return value as T; }

    if (force) gen++;
    else if (inflight && inflight.gen === gen) return inflight.p;

    misses++;
    const myGen = gen;
    const token: Inflight<T> = { gen: myGen, p: Promise.resolve() as unknown as Promise<T> };
    token.p = Promise.resolve()
      .then(() => loader())
      .then((v) => {
        if (myGen === gen) { value = v; at = Date.now(); }
        return v;
      })
      .catch((e: unknown) => {
        errors++;
        if (at > 0) return value as T;
        throw e;
      })
      .finally(() => {
        if (inflight === token) inflight = null;
      });
    inflight = token;

    return token.p;
  }

  function invalidate(): void { gen++; at = 0; value = undefined; }

  function peek(): CachePeek<T> {
    return { has: at > 0, age: at > 0 ? Date.now() - at : -1, fresh: fresh(), value };
  }

  function stats(): CacheStats {
    return { name, hits, misses, errors, hasValue: at > 0, ageMs: at > 0 ? Date.now() - at : -1 };
  }

  return { get, invalidate, peek, stats };
}

export interface WarmTask {
  name: string;
  warm: () => Promise<void> | void;
}

export interface WarmResult {
  started: boolean;
  done: string[];
  failed: { name: string; err: string }[];
  cancel: () => void;
}

export interface WarmOptions {
  startDelayMs?: number;
  gapMs?: number;
  onDone?: (result: WarmResult) => void;
}

export function warmUp(tasks: WarmTask[], opts?: WarmOptions): WarmResult {
  const startDelay = (opts && opts.startDelayMs) || 3000;
  const gap = (opts && opts.gapMs) || 300;
  const onDone = (opts && opts.onDone) || (() => {});

  const result: WarmResult = { started: false, done: [], failed: [], cancel: () => {} };

  const timer = setTimeout(async () => {
    result.started = true;
    for (const t of tasks) {
      try {
        await t.warm();
        result.done.push(t.name);
      } catch (e: unknown) {
        const err = e && typeof e === 'object' && 'message' in e ? String((e as { message?: unknown }).message || e) : String(e);
        result.failed.push({ name: t.name, err: err.slice(0, 60) });
      }
      await new Promise((r) => setTimeout(r, gap));
    }
    onDone(result);
  }, startDelay);

  const handle = timer as { unref?: () => void };
  if (typeof handle.unref === 'function') handle.unref();

  result.cancel = () => { clearTimeout(timer); };
  return result;
}