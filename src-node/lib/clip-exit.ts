/* 退出时清空剪贴板历史（TypeScript 源）。 */
import path = require('path');
import ClipThumbs = require('./clip-thumbs');
interface HistoryItem { type?: string; file?: string }
interface FsUnlink { unlinkSync(p: string): void }
export interface ClearExitDeps { storeGet?: (key: string, def?: unknown) => unknown; storeSet?: (key: string, value: unknown) => unknown; fs?: FsUnlink; clipImgDir?: string }

function isClipImgPath(clipImgDir: unknown, p: unknown): boolean {
  const dir = typeof clipImgDir === 'string' && clipImgDir ? path.resolve(clipImgDir).toLowerCase() : '';
  if (!dir) return false;
  try {
    const abs = path.resolve(String(p)).toLowerCase();
    return abs.startsWith(dir + path.sep) && /\.(?:png|jpe?g|webp|gif)$/i.test(abs);
  } catch (e) { return false; }
}
function removeClipImages(hist: HistoryItem[], clipImgDir: string | undefined, nodeFs: FsUnlink): void {
  for (const it of hist) {
    if (!it || it.type !== 'image' || !it.file) continue;
    if (!isClipImgPath(clipImgDir, it.file)) continue;
    try { nodeFs.unlinkSync(it.file); } catch (e) { /* 已被用户删掉或占用 */ }
    try { nodeFs.unlinkSync(ClipThumbs.thumbPathFor(clipImgDir || '', it.file)); } catch (e) { /* 没有缩略图/已删 */ }
  }
}
export function clearHistoryOnExit(deps?: ClearExitDeps | null): void {
  const { storeGet, storeSet, fs: nodeFs, clipImgDir } = deps || {};
  if (typeof storeGet !== 'function' || typeof storeSet !== 'function' || !nodeFs) return;
  if (storeGet('settings.clipClearOnExit', false) !== true) return;
  let hist: unknown = [];
  try { hist = storeGet('clipHistory', []); } catch (e) { hist = []; }
  if (Array.isArray(hist)) removeClipImages(hist as HistoryItem[], clipImgDir, nodeFs);
  try { storeSet('clipHistory', []); } catch (e) { /* 退出流程继续 */ }
}