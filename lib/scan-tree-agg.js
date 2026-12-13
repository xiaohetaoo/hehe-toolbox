'use strict';
/* 目录树扫描（fs:scan-tree）的祖先体积聚合。
 *
 * 【为什么单独成文件】ipc/fs-ops.js 已经触到巨型文件棘轮（test-maintainability
 * ratchets 的 M3「巨型文件不再变长」），再往里加判断就会被门禁拦下。这段聚合
 * 是纯字符串与 Map 运算（不碰 fs、不碰 Electron），抽出来既能压住文件长度，
 * 也能单独写行为测试 —— 盘符根那条缺陷就是纯逻辑，用不到真实磁盘。
 */

const path = require('path');

/* 【前缀必须只拼一次分隔符】
 * normalizeRootForScan 对盘符根**刻意保留**尾分隔符（返回 "D:\"），普通目录
 * 则是去掉尾分隔符的形态。若在循环里写 `cur.startsWith(root + path.sep)`，
 * 盘符根就会拼成双分隔符 "D:\\" —— "D:\Windows" 永远匹配不上，祖先聚合
 * 一次都不进：topDirs 全是 0 B，文件总数与总体积却正常。扫 C:\ / D:\ 是首页
 * 宣传的典型用法，实测必现，所以前缀在这里算一次，循环里只做字符串比较。 */
function sepPrefixOf(root) {
  return root.endsWith(path.sep) ? root : root + path.sep;
}

/* 把一个文件的体积累加进它自己与所有祖先目录，直到根。
 * 只累加 dirSize 里**已经存在**的键 —— 目录键由遍历阶段（item.type === 'dir'）
 * 先建好；这里凭空 set 会让 topDirs 冒出「不存在的目录」。
 * 三个终止条件与原实现一致：到达 scanRoot、到达盘符根、dirname 不再变化。 */
function addFileSizeToAncestors(dirSize, scanRoot, filePath, size) {
  const sepPrefix = sepPrefixOf(scanRoot);
  let cur = path.dirname(filePath);
  while (cur === scanRoot || cur.startsWith(sepPrefix) || cur === path.parse(cur).root) {
    if (dirSize.has(cur)) dirSize.set(cur, dirSize.get(cur) + size);
    if (cur === path.parse(cur).root || cur === scanRoot) break;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
}

module.exports = { sepPrefixOf, addFileSizeToAncestors };
