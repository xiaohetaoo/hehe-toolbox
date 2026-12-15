'use strict';
/* 启动耗时打点：内存里始终保留一份，设置页的「启动性能」面板靠它解释
 * "为什么这次打开慢"。只有显式设置 HEHE_BOOTTIME 时才额外写文件
 * （测试/性能分析用），正常用户不产生任何磁盘写入。
 *
 * 注意：写文件必须现场 require('fs')。main.js 顶部的 const fs 还没初始化
 * （TDZ），bootMark 里的 try/catch 会默默吞掉 ReferenceError，导致最靠前
 * 的 main-start / electron-loaded 两条打点永远丢失。
 */
function create(opts) {
  const t0 = Number(opts && opts.t0) || Date.now();
  const file = (opts && opts.file) || null;
  const marks = [];
  function mark(name) {
    const at = Date.now();
    marks.push({ name: String(name), at, ms: at - t0 });
    if (!file) return;
    try {
      require('fs').appendFileSync(file, name + '\t' + (at - t0) + '\n');
    } catch (e) { /* 打点失败不能影响启动 */ }
  }
  return { mark, list: () => marks.slice() };
}

module.exports = { create };