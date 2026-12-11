'use strict';
/* 「本应用自己产出的文件」登记表 —— fs:own-delete / fs:own-rename 的唯一判据。
 *
 * ============ 为什么需要它 ============
 * 渲染层有一批「清理自己刚写出来的东西」的动作：
 *   · 图片压缩：结果比原图还大 → 删掉刚写的那个文件
 *   · 目标体积压缩：候选文件没达标 → 删掉；达标 → 改名成正式名
 *   · Office 预览：转换完删掉 preview-tmp/run-*
 *   · 截图 OCR：读完删掉主进程写的那张临时 PNG
 * 它们原来走 fs:delete / fs:rename，而这两个通道被「文件删除」高危门禁管着
 * （默认关闭）。于是**默认配置下这些清理全部静默失败**：用户目录里留下
 * 一堆没用的候选文件、输出文件名带着 (ts3) 后缀、%TEMP% 里堆满截图。
 *
 * 把它们放进高危门禁是错的（那是给「删用户的东西」用的），
 * 完全不设防也是错的（等于给渲染层一个任意删除的入口）。
 * 所以判据收紧成：**只能动本应用自己写出来的东西** ——
 *   ① 本次进程里由本应用的写盘通道写出的路径（writeFileAtomic 之后登记）
 *   ② 或者名字命中 lib/temp-names.js 的白名单、且落在临时根目录下
 *   ③ 或者位于「整棵子树都归本应用」的目录里（userData/preview-tmp）
 * 三条都不满足的路径一律拒绝，所以它不需要高危开关。
 */

const path = require('path');
const tempNames = require('./temp-names');

/** 登记项上限。超过就丢最旧的 —— 登记只是「证明这是我写的」，
 *  几万条历史路径留着既占内存也没意义（进程重启后本来就全部作废）。 */
const MAX_ENTRIES = 5000;

/** 归一化键：解析成绝对路径 + 小写（Windows 文件系统大小写不敏感）。 */
function keyOf(p) {
  try { return path.resolve(String(p)).toLowerCase(); } catch (e) { return null; }
}

/** 路径 → true。Map 保留插入顺序，超限时淘汰最早的一条。 */
const OWN = new Map();

/** 登记「这个路径是本应用写的」。 */
function mark(p) {
  const k = keyOf(p);
  if (!k) return false;
  if (OWN.has(k)) OWN.delete(k);
  OWN.set(k, true);
  while (OWN.size > MAX_ENTRIES) OWN.delete(OWN.keys().next().value);
  return true;
}

/** 注销（删掉/改名之后调用，避免登记表无限增长）。 */
function forget(p) {
  const k = keyOf(p);
  if (k) OWN.delete(k);
  return !!k;
}

/**
 * 这个路径是不是「本应用自己的东西」。
 *
 * @param {string} p  待判断路径
 * @param {{tempRoots?: string[], ownDirs?: string[]}} [o]
 *   tempRoots —— 允许放临时产物的根目录（%TEMP%、userData）
 *   ownDirs   —— 整棵子树都归本应用所有的目录（目前只有 userData/preview-tmp：
 *                Office 预览的转换产物，每次预览换一个 run-* 子目录）
 * @returns {boolean}
 */
function isOwn(p, o) {
  const k = keyOf(p);
  if (!k) return false;
  if (OWN.has(k)) return true;
  const opt = o || {};
  const inside = (roots) => (Array.isArray(roots) ? roots : [])
    .map(keyOf).filter(Boolean)
    .some((r) => k === r || k.startsWith(r + path.sep) || k.startsWith(r + '/'));
  /* 第三条：整棵子树都归本应用（Office 预览的 run-* 目录名字不在临时白名单里，
   * 但它 100% 是我们自己建的，而且每次预览都会换一个新的）。 */
  if (inside(opt.ownDirs)) return true;
  /* 第二条：名字命中临时产物白名单，且确实落在临时根目录里。
   * 只看名字不够 —— 用户自己建一个叫 hehe-snip-1.png 的文件放在桌面，
   * 不该因为名字像就被删。 */
  if (!tempNames.isOwnTempName(path.basename(k))) return false;
  return inside(opt.tempRoots);
}

module.exports = { mark, forget, isOwn, keyOf, size: () => OWN.size, MAX_ENTRIES };
