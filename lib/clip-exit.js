'use strict';
/* 退出时清空剪贴板历史（设置 → 数据 → 「退出时清空剪贴板历史」）。
 *
 * 顺序不能反：先按历史里的 file 删图片，再清空数组。先清数组就拿不到
 * 文件列表，那些 png 会永久留在磁盘上。所有失败都吞掉：退出流程不能
 * 因为一个删不掉的临时图片而卡住或报错。
 *
 * ============ 删除路径必须校验 ============
 * 【为什么不能直接 unlinkSync(it.file)】it.file 来自 clipHistory，是磁盘上的
 * JSON（可被手改、旧版本遗留、别的工具污染）。ipc/system-extra.js 的
 * CLIP.REMOVE_IMAGES 专门有 isClipImgPath() 守卫（只允许删 clip-img 目录内、
 * .png 结尾的文件，防越权删除任意路径）；退出清理这条路径原来漏了同样
 * 的校验。这里要求调用方注入 clipImgDir（userData/clip-img 的绝对路径）——
 * 由模块自己按同一规则（resolve 后小写前缀 + 目录分隔符 + .png）判断；
 * 没注入目录时一律不删（宁可留几个 png，也不能删本应用目录外的文件）。
 */
const path = require('path');
const ClipThumbs = require('./clip-thumbs');

/**
 * @param {{storeGet: Function, storeSet: Function, fs: any, clipImgDir?: string}} deps
 */
function clearHistoryOnExit(deps) {
  const { storeGet, storeSet, fs, clipImgDir } = deps || {};
  if (typeof storeGet !== 'function' || typeof storeSet !== 'function') return;
  if (storeGet('settings.clipClearOnExit', false) !== true) return;

  let hist = [];
  try { hist = storeGet('clipHistory', []); } catch (e) { hist = []; }
  if (Array.isArray(hist)) {
    /* 与 ipc/system-extra.js 的 isClipImgPath 同一判据 */
    const dir = typeof clipImgDir === 'string' && clipImgDir ? path.resolve(clipImgDir).toLowerCase() : '';
    const isClipImgPath = (p) => {
      if (!dir) return false;
      try {
        const abs = path.resolve(String(p)).toLowerCase();
        return abs.startsWith(dir + path.sep) && /\.(?:png|jpe?g|webp|gif)$/i.test(abs);
      } catch (e) { return false; }
    };
    for (const it of hist) {
      if (!it || it.type !== 'image' || !it.file) continue;
      if (!isClipImgPath(it.file)) continue;
      try { fs.unlinkSync(it.file); } catch (e) { /* 已被用户删掉或占用 */ }
      /* 同步删除列表缩略图（clip-img/thumbs 下同名文件） */
      try { fs.unlinkSync(ClipThumbs.thumbPathFor(clipImgDir, it.file)); } catch (e) { /* 没有缩略图/已删 */ }
    }
  }
  try { storeSet('clipHistory', []); } catch (e) { /* 退出流程继续 */ }
}

module.exports = { clearHistoryOnExit };