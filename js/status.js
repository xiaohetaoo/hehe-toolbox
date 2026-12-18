/* 状态行的语义状态（渲染层）。
 *
 * ============ 为什么需要 ============
 * 各工具页的「状态行」是同一个 `div.field-hint`，它的生命周期状态（正在跑 /
 * 已完成 / 失败 / 已离开页面）此前**只能从中文文案里反推**：
 *
 *   if (/生成中|读取中/.test(status.textContent)) status.textContent = '已离开页面…';
 *   if (!/^完成|^✗/.test(status.textContent || '')) …
 *
 * 这有三个后果：
 *   ① 文案一改，状态判断就静默失效（这是 i18n 推进不下去的直接原因 ——
 *      翻译成英文以后所有 `/^完成/` 都不再匹配）；
 *   ② 判断依赖"当前显示的是哪句话"，而进度行会不停改写文案；
 *   ③ 阅读代码时看到正则只能猜：这页现在到底在跑什么？
 *
 * 现在把状态挂在元素上（`data-state`），文案只负责显示：
 *   S.set(status, 'running', '生成中…')   // 状态 + 文案一起写
 *   if (S.isRunning(status)) …             // 只读状态，不看文案
 *
 * ============ 状态取值（固定枚举，不许自由发挥）============
 *   idle      没有任务（初始/清空）
 *   running   任务进行中
 *   done      正常完成
 *   error     失败
 *   cancelled 用户取消 / 离开页面导致中断
 *   left      离开页面留下的提示（与 cancelled 区分：它还会被 onEnter 复位）
 *
 * 只挂 `data-state`、不挂 class：样式仍由文案与既有 class 决定，视觉零改动。
 */
(function () {
  'use strict';

  const STATES = ['idle', 'running', 'done', 'error', 'cancelled', 'left'];

  /** 写状态；text 省略时只改状态、不动文案。 */
  function set(el, state, text) {
    if (!el) return el;
    el.setAttribute('data-state', STATES.includes(state) ? state : 'idle');
    if (text !== undefined) el.textContent = text;
    return el;
  }

  /** 读状态（未设置一律视为 idle，避免各处 `|| ''` 与 undefined 比较）。 */
  function get(el) {
    if (!el) return 'idle';
    const v = el.getAttribute ? el.getAttribute('data-state') : '';
    return STATES.includes(v) ? v : 'idle';
  }

  /** 是否处于其中任一状态。 */
  function is(el, ...states) {
    return states.includes(get(el));
  }

  /** 正在进行：清理时要主动收掉临时文案。 */
  function isRunning(el) { return get(el) === 'running'; }

  /** 已有终态（完成 / 失败 / 取消）：不要再改写结果文案。 */
  function isFinished(el) { return is(el, 'done', 'error', 'cancelled'); }

  /** 清空文案并回到 idle。 */
  function clear(el) {
    if (!el) return el;
    el.textContent = '';
    el.setAttribute('data-state', 'idle');
    return el;
  }

  window.Status = { STATES, set, get, is, isRunning, isFinished, clear };
})();