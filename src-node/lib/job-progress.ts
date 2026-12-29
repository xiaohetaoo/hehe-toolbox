interface ProgressLike {
  percent?: unknown;
  pct?: unknown;
  progress?: unknown;
  done?: unknown;
  total?: unknown;
  files?: unknown;
  totalFiles?: unknown;
  id?: unknown;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function percentOf(event: unknown): number | null {
  if (!event || typeof event !== 'object') return null;
  const e = event as ProgressLike;
  const clamp = (n: number): number => Math.max(0, Math.min(100, Math.round(n)));

  const percent = finiteNumber(e.percent);
  if (percent !== null) return clamp(percent);
  const pct = finiteNumber(e.pct);
  if (pct !== null) return clamp(pct);
  const progress = finiteNumber(e.progress);
  if (progress !== null) return clamp(progress);

  const done = finiteNumber(e.done);
  const total = finiteNumber(e.total);
  if (done !== null && total !== null && total > 0) {
    return clamp((done / total) * 100);
  }
  const files = finiteNumber(e.files);
  const totalFiles = finiteNumber(e.totalFiles);
  if (files !== null && totalFiles !== null && totalFiles > 0) {
    return clamp((files / totalFiles) * 100);
  }
  return null;
}

export function idOf(event: unknown): string | null {
  if (!event || typeof event !== 'object') return null;
  const id = (event as ProgressLike).id;
  return (typeof id === 'string' && id) ? id : null;
}