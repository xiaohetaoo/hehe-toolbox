'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["Diff3Align"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  /* 三栏对比的对齐算法（纯函数）。
   *
   * 对 base→A、base→B 各算一次 LCS，得到基准行与两侧行号的映射以及插入行，
   * 再按基准顺序拼成槽位。行数过多（n×m > MAX_CELLS）时退回按行号对齐并返回
   * approx=true，调用方据此提示用户“未做内容对齐”。
   */
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.MAX_CELLS = void 0;
  exports.matchLines = matchLines;
  exports.kindOf = kindOf;
  exports.align3 = align3;
  exports.MAX_CELLS = 4000000;
  /** 基准行 → 另一份的行号映射：map[k] 为对应行号（-1 表示无），inserts[k] 为插入行号。 */
  function matchLines(base, other) {
      const n = base.length, m = other.length;
      const inserts = [];
      for (let k = 0; k <= n; k++)
          inserts.push([]);
      const map = new Array(n).fill(-1);
      if (n * m > exports.MAX_CELLS) {
          for (let k = 0; k < n && k < m; k++)
              map[k] = k;
          for (let k = n; k < m; k++)
              inserts[n].push(k);
          return { map, inserts, approx: true };
      }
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
          if (base[i] === other[j]) {
              map[i] = j;
              i++;
              j++;
          }
          else if (dp[(i + 1) * w + j] >= dp[i * w + (j + 1)])
              i++;
          else {
              inserts[i].push(j);
              j++;
          }
      }
      while (j < m) {
          inserts[i].push(j);
          j++;
      }
      return { map, inserts, approx: false };
  }
  function kindWithoutBase(a, c) {
      if (a != null && c != null)
          return a === c ? 'both-same' : 'both';
      if (a != null)
          return 'a';
      return 'b';
  }
  function kindWithBase(b, a, c) {
      if (a == null && c == null)
          return 'base-only';
      if (a == null)
          return c === b ? 'a' : 'both';
      if (c == null)
          return a === b ? 'b' : 'both';
      if (a === b && c === b)
          return 'same';
      if (a === c)
          return a === b ? 'same' : 'both-same';
      if (a === b)
          return 'b';
      if (c === b)
          return 'a';
      return 'both';
  }
  /** 判断一个槽位的状态。对齐之后不再产生 miss，保留该名字兼容旧样式兜底。 */
  function kindOf(b, a, c) {
      if (b == null)
          return kindWithoutBase(a, c);
      return kindWithBase(b, a, c);
  }
  function slotValue(rows, map, k) {
      const idx = map[k];
      return idx >= 0 ? rows[idx] ?? null : null;
  }
  function pushInsertSlots(slots, ia, ic, A, C) {
      const len = Math.max(ia.length, ic.length);
      for (let t = 0; t < len; t++) {
          const a = t < ia.length ? A[ia[t]] ?? null : null;
          const c = t < ic.length ? C[ic[t]] ?? null : null;
          slots.push({ baseNo: null, base: null, a, b: c, kind: kindOf(null, a, c) });
      }
  }
  /** 三方对齐。 */
  function align3(base, aLines, bLines) {
      const B = Array.isArray(base) ? base : [];
      const A = Array.isArray(aLines) ? aLines : [];
      const C = Array.isArray(bLines) ? bLines : [];
      const ma = matchLines(B, A);
      const mc = matchLines(B, C);
      const slots = [];
      for (let k = 0; k <= B.length; k++) {
          pushInsertSlots(slots, ma.inserts[k] || [], mc.inserts[k] || [], A, C);
          if (k >= B.length)
              continue;
          const a = slotValue(A, ma.map, k);
          const c = slotValue(C, mc.map, k);
          const b = B[k] ?? null;
          slots.push({ baseNo: k + 1, base: b, a, b: c, kind: kindOf(b, a, c) });
      }
      return { slots, approx: ma.approx || mc.approx };
  }

  return exports;
});
