'use strict';
/* 目录体积快速统计：垃圾扫描与「目录下钻」共用同一份口径。
 *
 * 规则（与原先写在 ipc/fs-ops.js 里的实现逐条一致，只是搬出来）：
 *   · 目标本身是文件 → 直接返回它的大小（缩略图缓存 .db 这类目标）；
 *   · 符号链接/联接点不跟随 —— 防 junction 环与跨卷重复计数；
 *   · 超过 maxFiles 立即截断并标记 truncated，files 停在 maxFiles + 1；
 *   · 单个文件 stat 失败就**跳过**（不加体积、也不计数）—— 与串行版一致。
 *     R242 第一版曾把失败按 0 计但仍 files++，会让「读不到的文件」把
 *     「N 个文件」撑大、也会提前触发 maxFiles 截断，R243 已改回串行版语义。
 *
 * 性能：同一层目录里的文件用 lib/stat-batch 有界并发 stat（默认 16 路），
 * 再按原顺序累计。1 万个文件从「逐个 await」的数百毫秒降到几十毫秒，
 * 结果与串行版逐条相同（顺序、截断点、失败跳过都不变）。
 */
const { statEach } = require('./stat-batch');

/**
 * @param {{fsp: any, path: any}} deps
 * @returns {(p: string, maxFiles?: number) => Promise<{size:number, files:number, truncated:boolean}>}
 */
function makeDirSize(deps) {
  const { fsp, path } = deps;
  return async function dirSizeFast(p, maxFiles = 50000) {
    let size = 0, files = 0;
    // 目标本身是文件时直接返回其大小（如缩略图缓存 .db 文件）
    try { const st = await fsp.stat(p); if (st.isFile()) return { size: st.size, files: 1, truncated: false }; } catch (err) { return { size: 0, files: 0, truncated: false }; }
    const stack = [p];
    while (stack.length) {
      const cur = stack.pop();
      let entries;
      try { entries = await fsp.readdir(cur, { withFileTypes: true }); } catch (err) { continue; }
      const filePaths = [];
      for (const d of entries) {
        const full = path.join(cur, d.name);
        if (d.isSymbolicLink()) continue;   // 链接不跟随：防 junction 环与跨卷重复计数
        if (d.isDirectory()) stack.push(full);
        else filePaths.push(full);
      }
      /* 同一层的文件体积并发取，再按原顺序累计；超过 maxFiles 仍在这里截断，
       * 返回的 files 与串行版一致。stat 失败的条目直接跳过，不占名额。 */
      const stats = await statEach(fsp, filePaths);
      for (const fp of filePaths) {
        const st = stats.get(fp);
        if (st) { size += st.size; files++; }
        if (files > maxFiles) return { size, files, truncated: true };
      }
    }
    return { size, files, truncated: false };
  };
}

module.exports = { makeDirSize };