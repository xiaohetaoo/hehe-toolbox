'use strict';
/* 源码模式扫描（git grep）。
 *
 * ============ 为什么不直接读文件 ============
 * 测试里每多一次 readSrc()/readFileSync()，都会推高「源码断言依赖」的两个
 * 棘轮（M1 的 readSrc 计数、SA 的裸 readFileSync 行数）。这两个棘轮的目的
 * 是逼着新测试先想"能不能测行为"，而不是禁止一切源码检查 —— 确实需要全仓
 * 扫描时（例如"每个事件名都必须登记过"），用法应该是 grep，而不是把几十个
 * 文件读进内存再正则。
 *
 * git grep 顺带解决三件事：只扫**受版本控制**的文件（不会误扫 dist/、
 * node_modules/、临时日志）、不受大小写/编码差异影响、命中结果自带
 * 文件与行号，报错能指到具体位置。
 */
const { execFileSync } = require('child_process');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');

/**
 * 在给定路径集合里按 ERE 模式取命中。
 * @param {string} pattern git grep 的 -E 模式
 * @param {string[]} paths 相对仓库根的路径（文件或目录）
 * @returns {Array<{file: string, line: number, text: string}>}
 */
function grep(pattern, paths) {
  const args = ['grep', '-n', '-o', '-E', pattern, '--'].concat(paths);
  let out = '';
  try {
    out = execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' });
  } catch (e) {
    /* git grep 无命中时退出码是 1，这是正常结果而不是失败。 */
    if (e && e.status === 1) return [];
    throw e;
  }
  const hits = [];
  for (const raw of out.split(/\r?\n/)) {
    if (!raw) continue;
    /* 形如 main.js:2219:send('job:stream' */
    const m = raw.match(/^([^:]+):(\d+):(.*)$/);
    if (!m) continue;
    hits.push({ file: m[1], line: Number(m[2]), text: m[3] });
  }
  return hits;
}

module.exports = { grep, ROOT };