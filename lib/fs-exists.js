'use strict';
/* 「路径是否存在」的唯一判定实现。
 *
 * 原来的 fs:exists handler 是 `try { await fsp.access(p); return true; } catch { return false; }`。
 * 这把 EACCES / EPERM / EBUSY 等「访问被拒绝」也当成了「不存在」——
 * 调用方据此跳过覆盖确认，可能在同名文件其实存在、只是暂时读不到时直接写入。
 * 笔记保存（js/tools/text-tools.js）正是这样的调用方。
 *
 * 语义收紧为：
 *   · 存在且可访问            → true
 *   · ENOENT / ENOTDIR        → false（路径确实不存在）
 *   · 其它错误（权限/占用/IO）→ 原样抛出，让调用方明确失败而不是猜「没有」
 *
 * 单独成模块是为了能在纯 Node 测试里注入假的 fsp，不启动 Electron。
 */

/**
 * @param {{ access: (p: string) => Promise<any> }} fsp
 * @param {string} p
 * @returns {Promise<boolean>}
 */
async function exists(fsp, p) {
  try {
    await fsp.access(p);
    return true;
  } catch (err) {
    const code = err && err.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return false;
    throw err;
  }
}

module.exports = { exists, lstatExists };

/* 「条目本身是否存在」的判定：用于覆盖/改名/输出命名等不能跟随符号链接的场景。
 * 与 exists() 的区别是使用 lstat：
 *   · 断链/指向别处的链接仍算存在，避免把链接当空位后 copyFile 沿链接覆盖目标；
 *   · ENOENT / ENOTDIR 才是真的不存在；
 *   · EACCES / EPERM / EBUSY 等一律抛出，不能当成「不存在」继续写。 */
/**
 * @param {{ lstat: (p: string) => Promise<any> }} fsp
 * @param {string} p
 * @returns {Promise<boolean>}
 */
async function lstatExists(fsp, p) {
  try {
    await fsp.lstat(p);
    return true;
  } catch (err) {
    const code = err && err.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return false;
    throw err;
  }
}