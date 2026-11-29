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
   * @param {string} name
   * @param {{killJob?:Function, onLeave?:Function, onEnter?:Function}} [opts]
   */
  function bootstrapPageLifecycle(name, opts) {
    const L = root.PageLifecycle;
    if (L && typeof L.create === 'function') {
      return L.create(name, opts || {});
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
    const App = root.App;
    if (App && typeof App.onCleanup === 'function') {
      App.onCleanup(() => lc.leave());
    }
    if (App && typeof App.onEnter === 'function') {
      App.onEnter(() => lc.enter());
    }
    return lc;
  }

  /** @type {any} */
  const g = root;
  g.bootstrapPageLifecycle = bootstrapPageLifecycle;
  g.registerPageLifecycle = registerPageLifecycle;
})(typeof globalThis !== 'undefined' ? globalThis : this);
