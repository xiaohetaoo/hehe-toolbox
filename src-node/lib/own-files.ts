/* 本应用自产出文件登记表（TypeScript 源）。 */
import path = require('path');
const tempNames = require('./temp-names') as { isOwnTempName(name: string): boolean };
export const MAX_ENTRIES = 5000;
const OWN = new Map<string, boolean>();
export function keyOf(p: unknown): string | null {
  try { return path.resolve(String(p)).toLowerCase(); } catch (e) { return null; }
}
export function mark(p: unknown): boolean {
  const k = keyOf(p);
  if (!k) return false;
  if (OWN.has(k)) OWN.delete(k);
  OWN.set(k, true);
  while (OWN.size > MAX_ENTRIES) OWN.delete(OWN.keys().next().value as string);
  return true;
}
export function forget(p: unknown): boolean {
  const k = keyOf(p);
  if (k) OWN.delete(k);
  return !!k;
}
export interface OwnOptions { tempRoots?: string[]; ownDirs?: string[] }
export function isOwn(p: unknown, o?: OwnOptions | null): boolean {
  const k = keyOf(p);
  if (!k) return false;
  if (OWN.has(k)) return true;
  const opt = o || {};
  const inside = (roots: string[] | undefined): boolean => (Array.isArray(roots) ? roots : [])
    .map((x) => keyOf(x)).filter((r): r is string => Boolean(r))
    .some((r) => k === r || k.startsWith(r + path.sep) || k.startsWith(r + '/'));
  if (inside(opt.ownDirs)) return true;
  if (!tempNames.isOwnTempName(path.basename(k))) return false;
  return inside(opt.tempRoots);
}
export function size(): number { return OWN.size; }