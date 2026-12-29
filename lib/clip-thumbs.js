'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["ClipThumbs"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.THUMB_MAX_EDGE = exports.THUMB_DIR_NAME = void 0;
  exports.isImageName = isImageName;
  exports.thumbDirOf = thumbDirOf;
  exports.thumbPathFor = thumbPathFor;
  exports.isThumbPath = isThumbPath;
  exports.mimeOfExt = mimeOfExt;
  exports.thumbStemOf = thumbStemOf;
  exports.usedThumbNames = usedThumbNames;
  exports.ensureThumb = ensureThumb;
  exports.sweepThumbDir = sweepThumbDir;
  exports.removeThumb = removeThumb;
  /* 剪贴板历史图片缩略图（TypeScript 源）。 */
  const path = require("path");
  exports.THUMB_DIR_NAME = 'thumbs';
  exports.THUMB_MAX_EDGE = 320;
  const IMG_EXT_RE = /\.(?:png|jpe?g|webp|gif)$/i;
  function isImageName(name) { return IMG_EXT_RE.test(String(name || '')); }
  function thumbDirOf(clipImgDir) { return path.join(clipImgDir, exports.THUMB_DIR_NAME); }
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
      }
      catch (e) {
          return false;
      }
  }
  function mimeOfExt(p) {
      const ext = path.extname(String(p || '')).toLowerCase();
      if (ext === '.jpg' || ext === '.jpeg')
          return 'image/jpeg';
      if (ext === '.webp')
          return 'image/webp';
      if (ext === '.gif')
          return 'image/gif';
      return 'image/png';
  }
  function thumbStemOf(name) {
      const base = path.basename(String(name || ''));
      const ext = path.extname(base);
      return (ext ? base.slice(0, base.length - ext.length) : base).toLowerCase();
  }
  function usedThumbNames(usedFiles) {
      const set = new Set();
      const iterable = (usedFiles && typeof usedFiles === 'object' && Symbol.iterator in usedFiles) ? usedFiles : [];
      for (const p of iterable) {
          try {
              set.add(path.basename(thumbPathFor('', p)).toLowerCase());
          }
          catch (e) { /* 忽略坏路径 */ }
      }
      return set;
  }
  async function hasExistingThumb(fsp, out) {
      try {
          const st = await fsp.stat(out);
          return Boolean(st && st.size > 0);
      }
      catch (e) {
          return false;
      }
  }
  function decodeThumbImage(nativeImage, file, maxEdge) {
      let img = typeof nativeImage.createFromPath === 'function' ? nativeImage.createFromPath(file) : undefined;
      if (!img || (typeof img.isEmpty === 'function' && img.isEmpty()))
          throw new Error('无法解码剪贴板图片');
      const size = (typeof img.getSize === 'function' ? img.getSize() : null) || { width: 0, height: 0 };
      const longest = Math.max(size.width || 0, size.height || 0);
      if (longest > maxEdge && typeof img.resize === 'function') {
          const scale = maxEdge / longest;
          img = img.resize({ width: Math.max(1, Math.round((size.width || 0) * scale)), height: Math.max(1, Math.round((size.height || 0) * scale)), quality: 'good' });
      }
      return img;
  }
  function encodeThumbImage(img, out) {
      const isJpg = path.extname(out).toLowerCase() === '.jpg';
      const buf = isJpg ? (img.toJPEG ? img.toJPEG(80) : null) : (img.toPNG ? img.toPNG() : null);
      if (!buf || !buf.length)
          throw new Error('缩略图生成为空');
      return buf;
  }
  async function ensureThumb(deps) {
      const d = deps || {};
      const { nativeImage, fsp, clipImgDir, file } = d;
      const maxEdge = (d.maxEdge && d.maxEdge > 0) ? d.maxEdge : exports.THUMB_MAX_EDGE;
      if (!nativeImage || !fsp || !clipImgDir || !file)
          throw new Error('缩略图依赖不完整');
      const out = thumbPathFor(clipImgDir, file);
      if (await hasExistingThumb(fsp, out))
          return out;
      const img = decodeThumbImage(nativeImage, file, maxEdge);
      const buf = encodeThumbImage(img, out);
      await fsp.mkdir(thumbDirOf(clipImgDir), { recursive: true });
      await fsp.writeFile(out, buf);
      return out;
  }
  async function sweepThumbDir(fsp, thumbDir, usedFiles) {
      let names = [];
      try {
          names = await fsp.readdir(thumbDir);
      }
      catch (e) {
          return 0;
      }
      const used = usedThumbNames(usedFiles);
      let removed = 0;
      for (const n of names) {
          if (!isImageName(n))
              continue;
          if (used.has(String(n).toLowerCase()))
              continue;
          try {
              await fsp.unlink(path.join(thumbDir, n));
              removed++;
          }
          catch (e) { /* 清理失败不阻断启动 */ }
      }
      return removed;
  }
  async function removeThumb(fsp, clipImgDir, file) {
      if (!fsp || !clipImgDir || !file)
          return false;
      const tp = thumbPathFor(clipImgDir, file);
      try {
          await fsp.unlink(tp);
          return true;
      }
      catch (e) {
          return false;
      }
  }

  return exports;
});
