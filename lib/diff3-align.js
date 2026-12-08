'use strict';
/* 三栏对比的对齐算法（纯函数）。
 *
 * ============ 为什么需要它 ============
 * diff3 页原来「按行号对齐」：第 i 行比第 i 行。只要有一边在中间插入或删除
 * 一行，后面所有行都会整体错位 —— 表现是：
 *   · 只改了一行的地方，后面几十行全被标成「冲突」；
 *   · 更糟的是合并模式：A 删掉中间一行、B 没动，导出结果末尾会**多出一行**
 *     （前面按 A 的错位行取内容，最后一行又按「基准」补回来）；
 *     A 插入一行则**丢掉最后一行**。
 * 这类错误不会报错，用户拿到的是一份看起来正常的错文本。
 *
 * ============ 做法 ============
 * 对 base→A、base→B 各算一次 LCS（最长公共子序列），得到「基准的哪一行
 * 对应另一份的哪一行」，以及「在基准第 k 行之前插入了哪几行」。然后按
 * 基准顺序拼成槽位（slot），每槽三方各占一格或为空。这就是 git diff3
 * 的前半段（只做对齐，不做自动合并决定）。
 *
 * ============ 边界 ============
 * · LCS 是 O(n·m) 的 DP。行数太多（n×m 超过 400 万）时不做 DP，退回
 *   按行号对齐并返回 approx=true —— 页面据此提示「行数过多、未做内容对齐」，
 *   而不是悄悄给出一份错位的表。
 * · 相同行重复出现时，LCS 的对齐可能有多种同样合法的答案，这里取 DP 的
 *   一种（先删后插的走法），结果稳定可复现。
 */

(function (root, factory) {
  const API = factory();
  if (typeof module === 'object' && module.exports) module.exports = API;
  else {
    /** @type {any} */
    const g = root;
    g.Diff3Align = API;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const MAX_CELLS = 4000000;

  /**
   * 基准行 → 另一份的行号映射。
   * @param {string[]} base
   * @param {string[]} other
   * @returns {{map:number[], inserts:number[][], approx:boolean}}
   *   map[k] = 另一份里对应的行号，-1 表示这一行在另一份里没有
   *   inserts[k] = 在基准第 k 行之前，另一份多出来的行号
   */
  function matchLines(base, other) {
    const n = base.length, m = other.length;
    const inserts = [];
    for (let k = 0; k <= n; k++) inserts.push([]);
    const map = new Array(n).fill(-1);

    if (n * m > MAX_CELLS) {
      /* 太大：按行号对齐。这是旧的（有缺陷的）行为，但比卡死浏览器好，
       * 且调用方会拿到 approx=true 去提示用户。 */
      for (let k = 0; k < n && k < m; k++) map[k] = k;
      for (let k = n; k < m; k++) inserts[n].push(k);
      return { map, inserts, approx: true };
    }

    /* DP：dp[i][j] = base[i..] 与 other[j..] 的 LCS 长度 */
    const w = m + 1;
    const dp = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i * w + j] = base[i] === other[j]
          ? dp[(i + 1) * w + (j + 1)] + 1
          : Math.max(dp[(i + 1) * w + j], dp[i * w + (j + 1)]);
      }
    }
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (base[i] === other[j]) { map[i] = j; i++; j++; }
      else if (dp[(i + 1) * w + j] >= dp[i * w + (j + 1)]) i++;
      else { inserts[i].push(j); j++; }
    }
    /* 剩下的：base 尾部全部未匹配，other 尾部全部是插入 */
    while (j < m) { inserts[i].push(j); j++; }
    return { map, inserts, approx: false };
  }

  /**
   * 判断一个槽位的状态。与页面原来的 7 种状态同名，避免界面文案大改：
   *   same / base-only / a / b / both / both-same / miss
   * 对齐之后不再产生 miss（那是"按行号对齐"的产物），保留这个名字只是
   * 为了兼容旧样式的兜底。
   * @param {string|null} b 基准
   * @param {string|null} a A 侧
   * @param {string|null} c B 侧
   */
  function kindOf(b, a, c) {
    const hasB = b != null, hasA = a != null, hasC = c != null;
    if (!hasB) {
      /* 基准没有：两边插入。A、B 插了同一行才算「两边改成一样」。 */
      if (hasA && hasC) return a === c ? 'both-same' : 'both';
      if (hasA) return 'a';
      return 'b';
    }
    if (!hasA && !hasC) return 'base-only';        // 两边都删了
    if (!hasA) return c === b ? 'a' : 'both';      // A 删了 / A 删了而 B 改了
    if (!hasC) return a === b ? 'b' : 'both';      // B 删了 / B 删了而 A 改了
    if (a === b && c === b) return 'same';
    if (a === c) return a === b ? 'same' : 'both-same';
    if (a === b) return 'b';
    if (c === b) return 'a';
    return 'both';
  }

  /**
   * 三方对齐。
   * @param {string[]} base
   * @param {string[]} aLines
   * @param {string[]} bLines
   * @returns {{slots:Array<{baseNo:number|null, base:string|null, a:string|null,
   *   b:string|null, kind:string}>, approx:boolean}}
   */
  function align3(base, aLines, bLines) {
    const B = Array.isArray(base) ? base : [];
    const A = Array.isArray(aLines) ? aLines : [];
    const C = Array.isArray(bLines) ? bLines : [];
    const ma = matchLines(B, A);
    const mc = matchLines(B, C);
    const slots = [];
    for (let k = 0; k <= B.length; k++) {
      const ia = ma.inserts[k] || [];
      const ic = mc.inserts[k] || [];
      const len = Math.max(ia.length, ic.length);
      for (let t = 0; t < len; t++) {
        const a = t < ia.length ? A[ia[t]] : null;
        const c = t < ic.length ? C[ic[t]] : null;
        slots.push({ baseNo: null, base: null, a, b: c, kind: kindOf(null, a, c) });
      }
      if (k < B.length) {
        const a = ma.map[k] >= 0 ? A[ma.map[k]] : null;
        const c = mc.map[k] >= 0 ? C[mc.map[k]] : null;
        slots.push({ baseNo: k + 1, base: B[k], a, b: c, kind: kindOf(B[k], a, c) });
      }
    }
    return { slots, approx: ma.approx || mc.approx };
  }

  return { matchLines, kindOf, align3, MAX_CELLS };
});
