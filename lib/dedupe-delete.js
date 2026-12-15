'use strict';
/* 重复文件页的「逐个删除」流程。
 *
 * ============ 为什么抽到 lib ============
 * js/tools/file-tools.js 顶到了巨型文件棘轮（基线 1554 行），
 * 加防重入 + 进度 + 汇总 toast 会直接撞红。抽出来还顺手得到：
 *   · 可用假 invoke 在 Node 里单测（不必启动 Electron）
 *   · 与调用方（渲染层）解耦，进度节流与汇总文案可单独验证
 *
 * ============ 它解决的三件事 ============
 * ① 防重入：串行删除 100 个文件要等 100 次 IPC 往返，期间按钮仍可点。
 *    旧实现两处删除入口各写一遍循环、都没有守卫 —— 连点两次会并发删同一批。
 *    这里用 makeGuardedDelete 生成带共享 busy 状态的函数，两处共用。
 * ② toast 叠加：旧实现每个失败弹一条 toast，50 个失败 = 50 条刷屏。
 *    现在只记第一个失败原因，最后一条汇总带上。
 * ③ 无进度反馈：旧实现删除期间界面静止。现在每 STEP 个刷新一次进度。
 *
 * 依赖全部注入（invoke / toast / statusEl / onDone），模块本身不碰 DOM 全局。
 */

/**
 * 逐个删除文件并报告进度。
 *
 * @param {object} deps
 * @param {(ch: string, path: string) => Promise<any>} deps.invoke
 * @param {string} deps.channel             FS.DELETE 通道名
 * @param {string[]} deps.files
 * @param {string} deps.label               进度的名词（如「删除」）
 * @param {{textContent: string, isConnected?: boolean}|null} deps.statusEl
 * @param {(msg: string, type: string) => void} deps.toast
 * @param {number} [deps.step]              每几个刷新一次进度（默认 5）
 * @returns {Promise<{ok: number, fail: number, firstErr: string}>}
 */
async function deleteFiles(deps) {
  const { invoke, channel, files, label, statusEl, toast } = deps;
  const step = deps.step > 0 ? deps.step : 5;
  const list = Array.isArray(files) ? files : [];
  const total = list.length;
  let ok = 0, fail = 0, firstErr = '';

  for (const f of list) {
    try { await invoke(channel, f); ok++; }
    catch (e) { fail++; if (!firstErr) firstErr = errText(e); }
    /* 每 step 个刷新一次进度，不必每个都写 DOM */
    if (statusEl && statusEl.isConnected !== false && ((ok + fail) % step === 0 || ok + fail === total)) {
      statusEl.textContent = `正在${label || '处理'}… ${ok + fail}/${total}`;
    }
  }

  const msg = fail
    ? `已删除 ${ok} 个，失败 ${fail} 个` + (firstErr ? `（首个原因：${firstErr}）` : '')
    : `已删除 ${ok} 个`;
  if (typeof toast === 'function') toast(msg, fail ? 'warn' : 'success');
  return { ok, fail, firstErr };
}

/** 把 invoke 抛出的错误翻成可读文本；没有 errText 时退回 message */
function errText(e) {
  if (e && typeof e === 'object') {
    if (typeof /** @type {any} */ (e).message === 'string' && /** @type {any} */ (e).message) return /** @type {any} */ (e).message;
    if (typeof e === 'string') return e;
  }
  return String(e);
}

/**
 * 生成带共享 busy 状态的「防重入」包装器。
 *
 * 【为什么不直接用 ui.guard】ui.guard 也能做（传 opts.state），但那样
 * 渲染层还要 import 它并把 state 传给两处入口；这个模块被 Node 单测时
 * 不需要 window.ui。语义与 ui.guard 相同：busy 时直接 return，
 * 任何 return/throw 都在 finally 复位。
 *
 * @param {object} state  共享对象 { busy: boolean }，两个入口传同一个
 * @param {Function} fn
 * @returns {Function}
 */
function makeGuarded(state, fn) {
  if (!state || typeof state !== 'object') throw new TypeError('state 必须是对象');
  return async function guarded(...args) {
    if (state.busy) return undefined;
    state.busy = true;
    try { return await fn.apply(this, args); }
    finally { state.busy = false; }
  };
}

/* UMD 双环境导出（与本项目其它 lib/ 模块一致）：
 *   · Node：module.exports —— 供 scripts/test-dedupe-delete.js 直接 require
 *   · 浏览器：挂 window.DedupeDelete —— 渲染进程没有 require（nodeIntegration 关着）
 *
 * 【必须包进 IIFE】index.html 用 <script> 把几十个 lib 文件平铺进同一个全局
 * 作用域，顶层 `const` 会撞名（实测：这里和 lib/onboarding-entry.js 都用
 * `const api`，后加载的整份脚本 SyntaxError，整个功能静默消失）。
 * 本项目既有守卫 test-lib-umd 会抓这个，所以这里按它要求的形态包起来。 */
(function () {
  const api = { deleteFiles, makeGuarded, errText };
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (typeof globalThis !== 'undefined') globalThis.DedupeDelete = api;
})();
