'use strict';
/* 退出时清空剪贴板历史：先按校验过的路径删图片与缩略图，再清空记录；失败全部吞掉。 */
const path = require('path');
const ClipThumbs = require('./clip-thumbs');

function isClipImgPath(clipImgDir, p) {
  const dir = typeof clipImgDir === 'string' && clipImgDir ? path.resolve(clipImgDir).toLowerCase() : '';
  if (!dir) return false;
  try {
    const abs = path.resolve(String(p)).toLowerCase();
    return abs.startsWith(dir + path.sep) && /\.(?:png|jpe?g|webp|gif)$/i.test(abs);
  } catch (e) { return false; }
}

function removeClipImages(hist, clipImgDir, fs) {
  for (const it of hist) {
    if (!it || it.type !== 'image' || !it.file) continue;
    if (!isClipImgPath(clipImgDir, it.file)) continue;
    try { fs.unlinkSync(it.file); } catch (e) { /* 已被用户删掉或占用 */ }
    try { fs.unlinkSync(ClipThumbs.thumbPathFor(clipImgDir, it.file)); } catch (e) { /* 没有缩略图/已删 */ }
  }
}

/**
 * @param {{storeGet: Function, storeSet: Function, fs: any, clipImgDir?: string}} deps
 */
function clearHistoryOnExit(deps) {
  const { storeGet, storeSet, fs, clipImgDir } = deps || {};
  if (typeof storeGet !== 'function' || typeof storeSet !== 'function') return;
  if (storeGet('settings.clipClearOnExit', false) !== true) return;
  let hist = [];
  try { hist = storeGet('clipHistory', []); } catch (e) { hist = []; }
  if (Array.isArray(hist)) removeClipImages(hist, clipImgDir, fs);
  try { storeSet('clipHistory', []); } catch (e) { /* 退出流程继续 */ }
}

module.exports = { clearHistoryOnExit };