'use strict';
/* 首次使用引导的状态判定（纯逻辑，无 DOM）。
 *
 * ============ 为什么要单独一个文件 ============
 * 「什么时候该弹、什么时候不该弹」有三条容易写错的规则，而它们都只
 * 在特定数据下才出错，靠手点一遍基本发现不了：
 *   ① 用户点了「跳过」之后不能再弹（否则每次启动都被拦一次，比不做还烦）；
 *   ② 独立工具窗口（index.html?tool=x&standalone=1）里不能弹 ——
 *      那个窗口只有一个工具页，弹出来会盖住用户刚双击打开的东西，
 *      而且它的「打开某个工具」按钮在那个窗口里也没有意义；
 *   ③ 引导本身改版（GUIDE_VERSION +1）时，老用户要能再看到一次新增的那几步，
 *      但不能因此把「跳过」变成「永远看得到」。
 * 这三条在 lib/onboarding-state.js 里各是一个 if，测试直接喂四种记录即可。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else {
    /** @type {any} */
    const g = root;
    g.OnboardingState = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* 引导内容的版本。**改动引导步骤时 +1**：已看过的用户会被再引导一次
   * （只一次），没看过的人本来就会看到。 */
  const GUIDE_VERSION = 1;

  /**
   * 把 store 里读出来的记录规整成固定形状。
   * 旧版本可能只存了一个布尔、或者存了脏数据 —— 一律当成「没看过」，
   * 而不是当成「看过了」。宁可多引导一次，也别让新用户错过。
   * @param {any} raw
   * @returns {{v:number, done:boolean, skipped:boolean, at:string}}
   */
  function normalize(raw) {
    const rec = (raw && typeof raw === 'object') ? raw : null;
    if (!rec) return { v: 0, done: false, skipped: false, at: '' };
    const v = Math.round(Number(rec.v));
    return {
      v: v > 0 && v < 1000 ? v : 0,
      done: rec.done === true,
      skipped: rec.skipped === true,
      at: typeof rec.at === 'string' ? rec.at.slice(0, 32) : '',
    };
  }

  /**
   * 这次启动要不要弹引导。
   * @param {any} raw store 里的原始记录
   * @param {{standalone?:boolean}} [opts] 当前窗口是否独立工具窗口
   * @returns {boolean}
   */
  function shouldShow(raw, opts) {
    const o = opts || {};
    /* 独立窗口里一律不弹：它没有首页、没有设置，引导里的三步有一半用不上。 */
    if (o.standalone) return false;
    const rec = normalize(raw);
    if (!rec.done) return true;
    /* 看过了，但引导改版了 —— 再给一次（用户仍然可以跳过）。 */
    return rec.v < GUIDE_VERSION;
  }

  /**
   * 标记「已经走过/跳过」，写回 store 用。
   * @param {any} raw
   * @param {{skipped?:boolean, now?:Date}} [opts]
   * @returns {{v:number, done:boolean, skipped:boolean, at:string}}
   */
  function markDone(raw, opts) {
    const o = opts || {};
    const t = o.now instanceof Date ? o.now : new Date();
    const p = (n) => (n < 10 ? '0' : '') + n;
    return {
      v: GUIDE_VERSION,
      done: true,
      skipped: o.skipped === true,
      at: t.getFullYear() + '-' + p(t.getMonth() + 1) + '-' + p(t.getDate())
        + ' ' + p(t.getHours()) + ':' + p(t.getMinutes()),
    };
  }

  return { GUIDE_VERSION, normalize, shouldShow, markDone };
});