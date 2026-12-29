function validDate(d?: Date): Date {
  return (d instanceof Date && !isNaN(d.getTime())) ? d : new Date();
}

export function localStamp(d?: Date): string {
  const t = validDate(d);
  const p = (n: number): string => String(n).padStart(2, '0');
  return t.getFullYear() + '-' + p(t.getMonth() + 1) + '-' + p(t.getDate())
    + '_' + p(t.getHours()) + p(t.getMinutes()) + p(t.getSeconds());
}

export function localStampMs(d?: Date): string {
  const t = validDate(d);
  const p = (n: number, w?: number): string => String(n).padStart(w || 2, '0');
  return t.getFullYear() + '-' + p(t.getMonth() + 1) + '-' + p(t.getDate())
    + '_' + p(t.getHours()) + p(t.getMinutes()) + p(t.getSeconds())
    + '_' + p(t.getMilliseconds(), 3);
}

export function localStampDash(d?: Date): string {
  return localStamp(d).replace('_', '-');
}

export function localStampDashMs(d?: Date): string {
  return localStampMs(d).replace('_', '-').replace('_', '-');
}

export function localStampCompact(d?: Date): string {
  return localStamp(d).replace(/[-_]/g, '');
}