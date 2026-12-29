/* 首次使用引导的状态判定（纯逻辑，无 DOM；TypeScript 源）。 */
export const GUIDE_VERSION = 1;

export interface OnboardingRecord {
  v: number;
  done: boolean;
  skipped: boolean;
  at: string;
}

export function normalize(raw: unknown): OnboardingRecord {
  const rec = (raw && typeof raw === 'object') ? raw as Record<string, unknown> : null;
  if (!rec) return { v: 0, done: false, skipped: false, at: '' };
  const v = Math.round(Number(rec.v));
  return {
    v: v > 0 && v < 1000 ? v : 0,
    done: rec.done === true,
    skipped: rec.skipped === true,
    at: typeof rec.at === 'string' ? rec.at.slice(0, 32) : '',
  };
}

export function shouldShow(raw: unknown, opts?: { standalone?: boolean }): boolean {
  const o = opts || {};
  if (o.standalone) return false;
  const rec = normalize(raw);
  if (!rec.done) return true;
  return rec.v < GUIDE_VERSION;
}

export function markDone(raw: unknown, opts?: { skipped?: boolean; now?: Date }): OnboardingRecord {
  const o = opts || {};
  const t = o.now instanceof Date ? o.now : new Date();
  const p = (n: number): string => (n < 10 ? '0' : '') + n;
  return {
    v: GUIDE_VERSION,
    done: true,
    skipped: o.skipped === true,
    at: t.getFullYear() + '-' + p(t.getMonth() + 1) + '-' + p(t.getDate())
      + ' ' + p(t.getHours()) + ':' + p(t.getMinutes()),
  };
}