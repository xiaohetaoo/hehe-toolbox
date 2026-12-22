'use strict';
/* 剪贴板历史图片缩略图（主进程侧）。
 *
 * 为什么放在主进程：历史页以前通过 fs:read-file-b64 读整张原图（1080p 截图
 * base64 约 1~3MB）再缩到 160px 显示，图片一多内存与滚动都发卡。
 * 现在保存时顺手生成 320px 缩略图放到 clip-img/thumbs/，列表只读缩略图，
 * 只有点「复制图片」时才读原图；旧数据在首次读取时懒生成缩略图。
 *
 * 路径约定：缩略图与原图同名同 stem，png/gif/webp 保持 .png，
 * jpg/jpeg 用 .jpg；清理原图时同步删对应缩略图。
 */
const path = require('path');

const THUMB_DIR_NAME = 'thumbs';
const THUMB_MAX_EDGE = 320;
const IMG_EXT_RE = /\.(?:png|jpe?g|webp|gif)$/i;

function isImageName(name) {
  return IMG_EXT_RE.test(String(name || ''));
}
function thumbDirOf(clipImgDir) {
  return path.join(clipImgDir, THUMB_DIR_NAME);
}
function thumbPathFor(clipImgDir, file) {
  const base = path.basename(String(file || ''));
  const ext = path.extname(base).toLowerCase();
  const stem = base.slice(0, base.length - ext.length) || base;
  const outExt = (ext === '.jpg' || ext === '.jpeg') ? '.jpg' : '.png';
  return path.join(thumbDirOf(clipImgDir), stem + outExt);
}
function isThumbPath(clipImgDir, p) {
  try {
    const dir = path.resolve(thumbDirOf(clipImgDir)).toLowerCase();
    const abs = path.resolve(String(p)).toLowerCase();
    return abs.startsWith(dir + path.sep) && IMG_EXT_RE.test(abs);
  } catch (e) { return false; }
}
function mimeOfExt(p) {
  const ext = path.extname(String(p || '')).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  return 'image/png';
}

/* 缩略图文件名对应的原图 stem（用于清扫：历史里已无引用的缩略图）。 */
function thumbStemOf(name) {
  const base = path.basename(String(name || ''));
  const ext = path.extname(base);
  return (ext ? base.slice(0, base.length - ext.length) : base).toLowerCase();
}
function usedThumbNames(usedFiles) {
  const set = new Set();
  for (const p of usedFiles || []) {
    try { set.add(path.basename(thumbPathFor('', p)).toLowerCase()); } catch (e) { /* 忽略坏路径 */ }
  }
  return set;
}

async function hasExistingThumb(fsp, out) {
  try {
    const st = await fsp.stat(out);
    return Boolean(st && st.size > 0);
  } catch (e) {
    return false;
  }
}

function decodeThumbImage(nativeImage, file, maxEdge) {
  let img = nativeImage.createFromPath(file);
  if (!img || (typeof img.isEmpty === 'function' && img.isEmpty())) throw new Error('无法解码剪贴板图片');
  const size = (typeof img.getSize === 'function' ? img.getSize() : null) || { width: 0, height: 0 };
  const longest = Math.max(size.width || 0, size.height || 0);
  if (longest > maxEdge && typeof img.resize === 'function') {
    const scale = maxEdge / longest;
    img = img.resize({
      width: Math.max(1, Math.round(size.width * scale)),
      height: Math.max(1, Math.round(size.height * scale)),
      quality: 'good',
    });
  }
  return img;
}

function encodeThumbImage(img, out) {
  const isJpg = path.extname(out).toLowerCase() === '.jpg';
  const buf = isJpg ? (img.toJPEG ? img.toJPEG(80) : null) : (img.toPNG ? img.toPNG() : null);
  if (!buf || !buf.length) throw new Error('缩略图生成为空');
  return buf;
}

/**
 * 确保缩略图存在并返回缩略图路径。失败抛错由调用方决定回退。
 * @param {{nativeImage:any, fsp:any, clipImgDir:string, file:string, maxEdge?:number}} deps
 */
async function ensureThumb(deps) {
  const { nativeImage, fsp, clipImgDir, file } = deps || {};
  const maxEdge = (deps && deps.maxEdge > 0) ? deps.maxEdge : THUMB_MAX_EDGE;
  if (!nativeImage || !fsp || !clipImgDir || !file) throw new Error('缩略图依赖不完整');
  const out = thumbPathFor(clipImgDir, file);
  if (await hasExistingThumb(fsp, out)) return out;
  const img = decodeThumbImage(nativeImage, file, maxEdge);
  const buf = encodeThumbImage(img, out);
  await fsp.mkdir(thumbDirOf(clipImgDir), { recursive: true });
  await fsp.writeFile(out, buf);
  return out;
}

/* 清扫缩略图目录：只保留 usedFiles 对应的缩略图。
 * 目录不存在（从未生成过缩略图）直接返回 0。 */
async function sweepThumbDir(fsp, thumbDir, usedFiles) {
  let names = [];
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

async function removeThumb(fsp, clipImgDir, file) {
  if (!fsp || !clipImgDir || !file) return false;
  const tp = thumbPathFor(clipImgDir, file);
  try { await fsp.unlink(tp); return true; } catch (e) { return false; }
}

module.exports = {
  THUMB_DIR_NAME,
  THUMB_MAX_EDGE,
  isImageName,
  thumbDirOf,
  thumbPathFor,
  isThumbPath,
  mimeOfExt,
  thumbStemOf,
  usedThumbNames,
  ensureThumb,
  removeThumb,
  sweepThumbDir,
};