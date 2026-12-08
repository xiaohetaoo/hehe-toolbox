'use strict';
/* 把「正则匹配偏移」还原成「行号 + 行文本」。
 *
 * ============ 为什么单独一个模块 ============
 * 内容搜索的正则现在跑在 worker 里（lib/regex-worker），回传的是文件内字节偏移，
 * 而界面要的是「第几行、那一行长什么样」。这段映射是纯计算：
 *   · 行号按 **偏移之前** 的换行数算（匹配落在 \n 上时属于上一行）；
 *   · 同一行多次命中只报一条（与逐行 test 的口径一致，否则一行里
 *     出现十个关键词就在列表里重复十次）；
 *   · 行文本截断到固定长度，避免整行几十万字符塞进表格。
 * 它出错的表现都是"看起来对但不准"：行号差一行、结果重复、行文本截半，
 * 没有异常、没有日志。所以放成纯函数，由单测逐条钉住。
 */

/**
 * 取 offset 所在行的文本（去掉行尾 \r）。
 * @param {string} text
 * @param {number} offset
 * @param {number} [maxLen] 超长时截断并加省略号，默认 300
 * @returns {string}
 */
function lineTextAt(text, offset, maxLen) {
  const s = String(text == null ? '' : text);
  const idx = Math.max(0, Math.min(s.length, Number(offset) || 0));
  let a = idx;
  while (a > 0 && s.charCodeAt(a - 1) !== 10) a--;
  let b = idx;
  while (b < s.length && s.charCodeAt(b) !== 10) b++;
  const line = s.slice(a, b).replace(/\r$/, '');
  const cap = Number.isFinite(maxLen) && maxLen > 0 ? Math.floor(maxLen) : 300;
  return line.length > cap ? line.slice(0, cap) + '…' : line;
}

/**
 * 把按偏移增序的匹配列表还原成「每行一条」的命中。
 * @param {string} text
 * @param {Array<{i:number}>} matches
 * @param {number} [maxLen]
 * @returns {Array<{line:number, text:string}>} line 从 1 开始
 */
function hitsByLine(text, matches, maxLen) {
  const s = String(text == null ? '' : text);
  const out = [];
  if (!s) return out;   /* 空文本不可能有匹配：宁可返回空，也不报一条假的行 */
  if (!Array.isArray(matches) || !matches.length) return out;
  let pos = 0;
  let line = 0;
  let lastLine = -1;
  for (const m of matches) {
    const idx = m && Number(m.i);
    /* 乱序或非法偏移直接跳过：worker 回传的是增序，但这里不信任输入，
     * 因为"往回退"会让 pos 停在原地空转（while 不推进 → 死循环）。 */
    if (!Number.isFinite(idx) || idx < pos || idx > s.length) continue;
    /* 只数**偏移之前**的换行：匹配正好落在 \n 上时，它属于上一行 */
    while (pos < idx) {
      if (s.charCodeAt(pos) === 10) line++;
      pos++;
    }
    if (line === lastLine) continue;
    lastLine = line;
    out.push({ line: line + 1, text: lineTextAt(s, idx, maxLen) });
  }
  return out;
}

module.exports = { lineTextAt, hitsByLine };
