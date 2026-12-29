/* 剪贴板历史图片缩略图（TypeScript 源）。 */
import path = require('path');
export interface NativeImageLike {
  createFromPath?: (p: string) => NativeImageLike;
  isEmpty?: () => boolean;
  getSize?: () => { width?: number; height?: number };
  resize?: (opts: { width: number; height: number; quality?: string }) => NativeImageLike;
  toJPEG?: (quality: number) => Buffer | null;
  toPNG?: () => Buffer | null;
}
export interface FspLike {
  stat(p: string): Promise<{ size: number }>;
  mkdir(p: string, opts?: { recursive?: boolean }): Promise<unknown>;
  writeFile(p: string, data: Buffer): Promise<unknown>;
  readdir(p: string): Promise<string[]>;
  unlink(p: string): Promise<unknown>;
}
export interface EnsureThumbDeps { nativeImage?: NativeImageLike; fsp?: FspLike; clipImgDir?: string; file?: string; maxEdge?: number }

export const THUMB_DIR_NAME = 'thumbs';
export const THUMB_MAX_EDGE = 320;
const IMG_EXT_RE = /\.(?:png|jpe?g|webp|gif)$/i;

export function isImageName(name: unknown): boolean { return IMG_EXT_RE.test(String(name || '')); }
export function thumbDirOf(clipImgDir: string): string { return path.join(clipImgDir, THUMB_DIR_NAME); }
export function thumbPathFor(clipImgDir: string, file: unknown): string {
  const base = path.basename(String(file || ''));
  const ext = path.extname(base).toLowerCase();
  const stem = base.slice(0, base.length - ext.length) || base;
  const outExt = (ext === '.jpg' || ext === '.jpeg') ? '.jpg' : '.png';
  return path.join(thumbDirOf(clipImgDir), stem + outExt);
}
export function isThumbPath(clipImgDir: string, p: unknown): boolean {
  try {
    const dir = path.resolve(thumbDirOf(clipImgDir)).toLowerCase();
    const abs = path.resolve(String(p)).toLowerCase();
    return abs.startsWith(dir + path.sep) && IMG_EXT_RE.test(abs);
  } catch (e) { return false; }
}
export function mimeOfExt(p: unknown): string {
  const ext = path.extname(String(p || '')).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  return 'image/png';
}
export function thumbStemOf(name: unknown): string {
  const base = path.basename(String(name || ''));
  const ext = path.extname(base);
  return (ext ? base.slice(0, base.length - ext.length) : base).toLowerCase();
}
export function usedThumbNames(usedFiles: unknown): Set<string> {
  const set = new Set<string>();
  const iterable = (usedFiles && typeof usedFiles === 'object' && Symbol.iterator in usedFiles) ? usedFiles as Iterable<unknown> : [];
  for (const p of iterable) {
    try { set.add(path.basename(thumbPathFor('', p)).toLowerCase()); } catch (e) { /* 忽略坏路径 */ }
  }
  return set;
}

async function hasExistingThumb(fsp: FspLike, out: string): Promise<boolean> {
  try { const st = await fsp.stat(out); return Boolean(st && st.size > 0); } catch (e) { return false; }
}
function decodeThumbImage(nativeImage: NativeImageLike, file: string, maxEdge: number): NativeImageLike {
  let img: NativeImageLike | undefined = typeof nativeImage.createFromPath === 'function' ? nativeImage.createFromPath(file) : undefined;
  if (!img || (typeof img.isEmpty === 'function' && img.isEmpty())) throw new Error('无法解码剪贴板图片');
  const size = (typeof img.getSize === 'function' ? img.getSize() : null) || { width: 0, height: 0 };
  const longest = Math.max(size.width || 0, size.height || 0);
  if (longest > maxEdge && typeof img.resize === 'function') {
    const scale = maxEdge / longest;
    img = img.resize({ width: Math.max(1, Math.round((size.width || 0) * scale)), height: Math.max(1, Math.round((size.height || 0) * scale)), quality: 'good' });
  }
  return img;
}
function encodeThumbImage(img: NativeImageLike, out: string): Buffer {
  const isJpg = path.extname(out).toLowerCase() === '.jpg';
  const buf = isJpg ? (img.toJPEG ? img.toJPEG(80) : null) : (img.toPNG ? img.toPNG() : null);
  if (!buf || !buf.length) throw new Error('缩略图生成为空');
  return buf;
}

export async function ensureThumb(deps: EnsureThumbDeps | null | undefined): Promise<string> {
  const d = deps || {};
  const { nativeImage, fsp, clipImgDir, file } = d;
  const maxEdge = (d.maxEdge && d.maxEdge > 0) ? d.maxEdge : THUMB_MAX_EDGE;
  if (!nativeImage || !fsp || !clipImgDir || !file) throw new Error('缩略图依赖不完整');
  const out = thumbPathFor(clipImgDir, file);
  if (await hasExistingThumb(fsp, out)) return out;
  const img = decodeThumbImage(nativeImage, file, maxEdge);
  const buf = encodeThumbImage(img, out);
  await fsp.mkdir(thumbDirOf(clipImgDir), { recursive: true });
  await fsp.writeFile(out, buf);
  return out;
}

export async function sweepThumbDir(fsp: FspLike, thumbDir: string, usedFiles: unknown): Promise<number> {
  let names: string[] = [];
  try { names = await fsp.readdir(thumbDir); } catch (e) { return 0; }
  const used = usedThumbNames(usedFiles);
  let removed = 0;
  for (const n of names) {
    if (!isImageName(n)) continue;
    if (used.has(String(n).toLowerCase())) continue;
    try { await fsp.unlink(path.join(thumbDir, n)); removed++; } catch (e) { /* 清理失败不阻断启动 */ }
  }
  return removed;
}

export async function removeThumb(fsp: FspLike | null | undefined, clipImgDir: string | null | undefined, file: string | null | undefined): Promise<boolean> {
  if (!fsp || !clipImgDir || !file) return false;
  const tp = thumbPathFor(clipImgDir, file);
  try { await fsp.unlink(tp); return true; } catch (e) { return false; }
}
