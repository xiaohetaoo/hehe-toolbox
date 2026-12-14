'use strict';
/* 把 readdir 的 Dirent 与批量 stat 结果拼成 fs:list 的返回条目。
 *
 * 【为什么单独成文件】ipc/fs-ops.js 是巨型文件（M3 棘轮），而它的
 * M4「复杂度 >15 的函数只减不增」也把 fs:list 的旧写法钉住了：条目拼装
 * 里两个三元（size/mtime 缺失记 0）加上循环与分支，正好越过阈值。
 * 这段是纯数据变换（不碰 fs、不碰 Electron），抽出来既能压复杂度，
 * 也能单独写行为测试。
 */

/**
 * @param {Array<{name: string, isDirectory: () => boolean, isSymbolicLink: () => boolean}>} entries
 * @param {string[]} fulls 与 entries 一一对应的绝对路径
 * @param {Map<string, any|null>} stats statEach 的结果（失败项为 null）
 * @returns {Array<{name: string, path: string, isDir: boolean, isLink: boolean, size: number, mtime: number}>}
 */
function buildDirEntries(entries, fulls, stats) {
  return entries.map((d, i) => {
    const st = stats.get(fulls[i]);
    return {
      name: d.name,
      path: fulls[i],
      isDir: d.isDirectory(),
      isLink: d.isSymbolicLink(),
      size: st ? st.size : 0,
      mtime: st ? st.mtimeMs : 0,
    };
  });
}

module.exports = { buildDirEntries };