/* 界面格式化小工具（TypeScript 源）。 */
interface I18nLike { t(key: string): string }
interface ToastElLike {
  setAttribute(k: string, v: string): void;
  style: { cursor: string };
  title: string;
  addEventListener(type: string, cb: () => void): void;
  remove(): void;
}
const host = (typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : {})) as unknown as { i18n?: I18nLike };
function TT(key: string, fallback: string): string {
  try {
    if (host.i18n && host.i18n.t) {
      const v = host.i18n.t(key);
      return (v && v !== key) ? v : fallback;
    }
  } catch (e) { /* 回退原文案 */ }
  return fallback;
}
export function fmtBytes(n: unknown, digits = 1): string {
  if (n == null) return '-';
  const num = Number(n);
  if (!isFinite(num) || num < 0) return '-';
  if (num < 1024) return num + ' B';
  const units = ['KB', 'MB', 'GB', 'TB'];
  let i = -1; let v = num;
  do { v /= 1024; i++; } while (v >= 1024 && i < units.length - 1);
  return v.toFixed(v >= 100 ? 0 : digits) + ' ' + units[i];
}
export function fmtNum(n: unknown): string { return (Number(n) || 0).toLocaleString('zh-CN'); }
export function pad2(n: number): string { return String(n).padStart(2, '0'); }
export function fmtTime(ms: unknown): string {
  if (ms == null) return '-';
  const val = Number(ms);
  if (!isFinite(val)) return '-';
  const v = val < 0 ? 0 : val;
  const s = Math.floor(v / 1000);
  const U_SEC = TT('unit.sec', '秒');
  const U_MIN = TT('unit.min', '分');
  const U_HOUR = TT('unit.hour', '时');
  if (s < 60) return s + ' ' + U_SEC;
  const m = Math.floor(s / 60);
  if (m < 60) return m + ' ' + U_MIN + ' ' + (s % 60) + ' ' + U_SEC;
  return Math.floor(m / 60) + ' ' + U_HOUR + ' ' + (m % 60) + ' ' + U_MIN;
}
export function fmtDate(ts: unknown, withTime = true): string {
  if (ts == null || ts === '') return '-';
  const d = new Date(ts as string | number);
  if (Number.isNaN(d.getTime())) return '-';
  const base = d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  return withTime ? base + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()) : base;
}
export function debounce(fn: (...a: unknown[]) => unknown, ms: number): (...a: unknown[]) => void {
  let t: ReturnType<typeof setTimeout> | undefined;
  return (...a: unknown[]) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}
export function escapeHtml(s: unknown): string {
  const map: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(s).replace(/[&<>"']/g, (c) => map[c]);
}
export function decorateToast(el: ToastElLike, type: string, text: unknown, ms: number, copy: (t: unknown) => void): number {
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  if (type !== 'error') return ms;
  el.style.cursor = 'pointer';
  const tip = TT('common.clickCopyError', '点击复制错误信息');
  el.title = tip;
  el.addEventListener('click', () => { try { copy(text); } catch (e) { /* 忽略复制失败 */ } el.remove(); });
  return ms < 6000 ? 6000 : ms;
}