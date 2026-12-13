'use strict';
/* 页面生命周期的「一行接入」辅助。
 *
 * ============ 为什么需要这个 ============
 * 直接调 PageLifecycle.create() 还要写 4 行（create / onCleanup / onEnter）。
 * 更麻烦的是**回退分支**：模块没加载时要退回原实现，否则整页清理失效。
 * 项目里有几十处 `if (window.App && App.onCleanup) { ... }` 的写法，
 * 就是在做这种防御。每个页面重复一遍既啰嗦又容易漏。
 *
 * 这个辅助把它收成一行：
 *     const lc = window.bootstrapPageLifecycle('page-name', () => { ...原清理... });
 * 返回值始终可用（模块没加载时是个空壳，方法都是 no-op），
 * 调用方不需要再写 if 分支。
 *
 * ============ 为什么返回空壳而不是 null ============
 * 返回 null 会迫使每个调用点写 `if (lc) lc.leave()`，又是一处可能漏。
 * 空壳的 leave()/enter()/beginRun() 都是安全的 no-op，
 * 而且 beginRun() 返回的句柄 stale() 恒为 false —— 即"永远不过期"，
 * 与模块缺失时的实际行为一致（没人做判废）。
 */

(function (root) {
  /**
   * 创建一个页面生命周期控制器；模块缺失时返回空壳。
   *
   * 【自动注入任务分级判据】
   * 页面只要「改了任务 id」而不必自己判断杀还是留 —— 由这里统一把
   * window.JobQueue.continuesOnLeave 注入进去。这样「任务续跑」对所有
   * 已迁移的页面自动生效，不需要逐页改。
   * 调用方若显式传了 continuesOnLeave，以调用方的为准。
   * @param {string} name
   * @param {{killJob?:Function, onLeave?:Function, onEnter?:Function, continuesOnLeave?:Function}} [opts]
   */
  function bootstrapPageLifecycle(name, opts) {
    const L = root.PageLifecycle;
    const o = opts || {};
    const merged = Object.assign({}, o);
    if (typeof merged.continuesOnLeave !== 'function'
      && root.JobQueue && typeof root.JobQueue.continuesOnLeave === 'function') {
      merged.continuesOnLeave = root.JobQueue.continuesOnLeave;
    }
    if (L && typeof L.create === 'function') {
      return L.create(name, merged);
    }
    /* ---- 空壳 ---- */
    const noop = () => {};
    return {
      name,
      beginRun() {
        return {
          stale: () => false,     // 没有判废能力 → 永远不过期（行为等同缺失）
          current: () => true,
          trackJob: (id) => id,
          forgetJob: noop,
          finally(fn) { try { fn(); } catch (e) {} return true; },
          killJobs: noop,
        };
      },
      leave() {
        /* 即使没有 PageLifecycle，onLeave 也必须执行 —— 那是页面自己的清理 */
        if (opts && typeof opts.onLeave === 'function') {
          try { opts.onLeave(); } catch (e) {}
        }
      },
      enter() {
        if (opts && typeof opts.onEnter === 'function') {
          try { opts.onEnter(); } catch (e) {}
        }
      },
      isAlive: () => true,
      seq: () => 0,
      pending: () => 0,
    };
  }

  /**
   * 一行接入：创建控制器 + 注册 onCleanup/onEnter。
   * @returns {object} 始终可用的控制器（模块缺失时是空壳）
   */
  function registerPageLifecycle(name, opts) {
    const lc = bootstrapPageLifecycle(name, opts);
    const App = /** @type {any} */ (root).App;
    if (App && typeof App.onCleanup === 'function') {
      App.onCleanup(() => lc.leave());
    }
    if (App && typeof App.onEnter === 'function') {
      App.onEnter(() => lc.enter());
    }
    return lc;
  }

  /**
   * 「离页时这个任务该不该杀」的统一判据。
   *
   * ============ 为什么要有它 ============
   * 各页面在 onLeave 里是自己写 `if (jobId) invoke(JOB.KILL, jobId)` 的。
   * 要启用「任务续跑」，最直接的做法是逐页改 —— 但那些页面里 kill 与
   * 界面复位是耦合在一起的（kill 完紧接着重置按钮/状态行），改错一处
   * 就会留下"按钮还停在处理中"的死页。
   *
   * 所以给一个判据函数，页面只把 `if (jobId) invoke(...)` 换成
   * `if (shouldKillJob(jobId)) invoke(...)` —— 改动面只有一行，
   * 界面复位逻辑原样不动。
   *
   * ============ 语义 ============
   * · 有分级判据（JobQueue 已加载）→ 按分级：kill 档杀、bg/long 档留
   * · 没有判据 → **杀**（留下的任务没人能停才是最糟的）
   * · jobId 为空 → 返回 false（没东西可杀）
   * @param {string|null} jobId
   * @returns {boolean}
   */
  function shouldKillJob(jobId) {
    if (!jobId) return false;
    const Q = root.JobQueue;
    if (!Q || typeof Q.continuesOnLeave !== 'function') return true;   // 没判据 → 保守杀掉
    try {
      return !Q.continuesOnLeave(jobId);
    } catch (e) {
      return true;                                                     // 判据抛错 → 保守杀掉
    }
  }

  /** @type {any} */
  const g = root;
  g.bootstrapPageLifecycle = bootstrapPageLifecycle;
  g.registerPageLifecycle = registerPageLifecycle;
  g.shouldKillJob = shouldKillJob;
})(typeof globalThis !== 'undefined' ? globalThis : this);
