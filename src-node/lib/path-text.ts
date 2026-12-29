/* Windows/POSIX 路径的 dirname / basename（TypeScript 源）。 */
function isSep(ch: string): boolean { return ch === '\\' || ch === '/'; }
function stripTrailing(s: string): string { return s.replace(/[\\/]+$/, ''); }
const DRIVE_ROOT = /^(?:\\\\\?\\)?[A-Za-z]:$/;
function isDriveRoot(s: string): boolean { return DRIVE_ROOT.test(s); }
function withRootSep(s: string): string { return isDriveRoot(s) ? s + '\\' : s; }
const UNC_ROOT = /^(?:[\\/]{2}[^\\/]+[\\/][^\\/]+|\\\\\?\\UNC\\[^\\/]+[\\/][^\\/]+)$/i;
function isUncRoot(s: string): boolean { return UNC_ROOT.test(s); }
export function dirname(p: unknown): string {
  const s = String(p == null ? '' : p);
  if (!s) return '';
  if (isDriveRoot(s)) return s + '\\';
  const trimmed = stripTrailing(s);
  if (!trimmed) return s;
  if (isDriveRoot(trimmed)) return trimmed + '\\';
  if (isUncRoot(trimmed)) {
    const sep = s.slice(-1);
    return (sep === '\\' || sep === '/') ? trimmed + sep : trimmed;
  }
  let i = -1;
  for (let k = trimmed.length - 1; k >= 0; k--) {
    if (isSep(trimmed[k])) { i = k; break; }
  }
  if (i < 0) return '';
  const out = trimmed.slice(0, i);
  if (!out) return trimmed[0];
  return withRootSep(out);
}
export function basename(p: unknown): string {
  const s = String(p == null ? '' : p);
  if (!s) return '';
  if (isDriveRoot(s)) return s;
  const trimmed = stripTrailing(s);
  if (!trimmed) return '';
  if (isDriveRoot(trimmed)) return trimmed;
  let i = -1;
  for (let k = trimmed.length - 1; k >= 0; k--) {
    if (isSep(trimmed[k])) { i = k; break; }
  }
  return i < 0 ? trimmed : trimmed.slice(i + 1);
}