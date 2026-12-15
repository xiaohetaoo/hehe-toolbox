'use strict';
/* 退出时清空剪贴板历史（设置 → 数据 → 「退出时清空剪贴板」）。
 *
 * 顺序不能反：先按历史里的 file 删图片，再清空数组。先清数组就拿不到
 * 文件列表，那些 png 会永久留在磁盘上。所有失败都吞掉：退出流程不能
 * 因为一个删不掉的临时图片而卡住或报错。
 */
function clearHistoryOnExit(deps) {
  const { storeGet, storeSet, fs } = deps || {};
  if (typeof storeGet !== 'function' || typeof storeSet !== 'function') return;
  if (storeGet('settings.clipClearOnExit', false) !== true) return;

  let hist = [];
  try { hist = storeGet('clipHistory', []); } catch (e) { hist = []; }
  if (Array.isArray(hist)) {
    for (const it of hist) {
      if (!it || it.type !== 'image' || !it.file) continue;
      try { fs.unlinkSync(it.file); } catch (e) { /* 已被用户删掉或占用 */ }
    }
  }
  try { storeSet('clipHistory', []); } catch (e) { /* 退出流程继续 */ }
}

module.exports = { clearHistoryOnExit };