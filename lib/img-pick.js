'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["ImgPick"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.shouldKeepOriginal = shouldKeepOriginal;
  exports.chooseCandidate = chooseCandidate;
  exports.decideOutcome = decideOutcome;
  /* 图片压缩「该不该采用候选」判据（TypeScript 源）。 */
  function shouldKeepOriginal(origBytes, targetBytes) {
      const o = Number(origBytes);
      const t = Number(targetBytes);
      if (!Number.isFinite(o) || o <= 0)
          return false;
      if (!Number.isFinite(t) || t <= 0)
          return false;
      return o <= t;
  }
  function chooseCandidate(candidates, origBytes) {
      const o = Number(origBytes);
      if (!Number.isFinite(o) || o <= 0)
          return null;
      const list = Array.isArray(candidates) ? candidates : [];
      let best = null;
      for (const c of list) {
          if (!c)
              continue;
          const b = Number(c.bytes);
          if (!Number.isFinite(b) || b <= 0)
              continue;
          if (b >= o)
              continue; // 不小于原图：不要
          if (!best || b < Number(best.bytes))
              best = c;
      }
      return best;
  }
  function decideOutcome(p) {
      const x = p || {};
      const orig = Number(x.origBytes);
      const mode = String(x.mode || '');
      const cand = x.candidate || null;
      const candBytes = cand ? Number(cand.bytes) : NaN;
      /* target 模式：先把「原图本来就达标」这条判掉 —— 此时不该有任何编码 */
      if (mode === 'target' && shouldKeepOriginal(orig, x.targetBytes)) {
          return { useOriginal: true, alreadyFits: true, reason: '源图已符合目标上限' };
      }
      if (x.alreadyFits) {
          return { useOriginal: true, alreadyFits: true, reason: '源图已符合目标上限' };
      }
      /* 没有候选（编码失败）：保留原图 */
      if (!cand || !Number.isFinite(candBytes) || candBytes <= 0) {
          return { useOriginal: true, alreadyFits: false, reason: '没有可用的编码结果' };
      }
      /* 候选不比原图小：保留原图。这条同时覆盖 target 压不下去、
       * smart 的两个候选都膨胀、以及 custom 选了极高质量的情况。 */
      if (Number.isFinite(orig) && orig > 0 && candBytes >= orig) {
          return { useOriginal: true, alreadyFits: false, reason: '编码结果不比原图小' };
      }
      return { useOriginal: false, alreadyFits: false, reason: '' };
  }
  /* 【顶层标识符必须带模块前缀】理由同 lib/run-token.js：经典脚本共享全局
   * 词法环境，`const API` / `const root` 这种通用名一旦撞上，后加载的整份
   * 脚本直接 SyntaxError、模块永久缺失。 */

  return exports;
});
