/* 系统信息页启动时间格式化（TypeScript 源）。 */
export function fmtBoot(v: unknown, fmtDate: (ms: number) => string): string {
  if (v == null || v === '') return '-';
  let ms: number;
  if (typeof v === 'number') ms = v;
  else {
    const s = String(v).trim();
    const m = s.match(/^\/Date\(([-+]?\d+)\)\/$/);
    ms = m ? Number(m[1]) : new Date(s).getTime();
  }
  if (!Number.isFinite(ms)) return '-';
  return fmtDate(ms);
}