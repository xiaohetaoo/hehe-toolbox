'use strict';
/* 页面生命周期：把「进页/离页/本轮是否还有效」收成一处。
 *
 * ============ 为什么需要它 ============
 * 从 R16 到 R31，约 170 项修复里有 **42 项（25%）** 是同一类问题：
 *   · 用户切走页面，后台任务还在跑（没人能停，也没人看得见）
 *   · 切回来时上一轮的 await 才返回，把旧结果写进新界面
 *   · 旧轮的 finally 误退新轮的订阅 / 误点亮新轮的按钮
 *
 * 根因不是"某处写错了"，而是**每个页面各写一份**：
 *     let runSeq = 0, disposed = false, jobId = null;
 *     App.onCleanup(() => { runSeq++; disposed = true; kill(); });
 *     App.onEnter(() => { disposed = false; });
 *     // 然后每个 await 后面手写 if (runToken !== runSeq) return;
 * 42 次修复证明「靠人记得写」不可靠。
 *
 * ============ 这个模块做什么 ============
 * 把上面那套模式收成对象：
 *     const page = Lifecycle.create('video-press');
 *     const run = page.beginRun();          // 领号（自动判废）
 *     await something();
 *     if (run.stale()) return;              // 统一判据
 *     const id = await startJob(...);
 *     run.trackJob(id);                     // 离页自动 kill
 *     run.finally(() => btn.disabled = false);  // 只在没过期时执行
 *
 * ============ 不做什么（重要）============
 * · **不碰 DOM、不碰 IPC**：kill 与复位都由调用方通过回调注入。
 *   这样它能在 node 里完整测试，也不会因为 UI 细节变化而失效。
 * · **不替调用方决定策略**：是"离页即杀"还是"后台续跑"，由
 *   create() 的 onLeave 选项决定。本模块只保证"过期的东西不许改状态"。
 *
 * 【接线状态】生产页面目前只用 registerPageLifecycle 的 leave/enter；
 * beginRun/trackJob/killJobs 仍只有测试调用。接入前不要把本模块当成
 * “所有长任务已有统一保护”——见 docs/known-issues.md 第 17 条。
 */

(function (root, factory) {
  /* 【把 root 传进 factory】leave() 里要看 JobQueue 的分级判据，
   * 而那个模块挂在全局上。直接把 root 传进去，factory 里就能读到。 */
  const API = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = API;
  else {
    /** @type {any} */
    const g = root;
    g.PageLifecycle = API;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  /**
   * 创建一个页面生命周期控制器。
   * @param {string} name 页面名（只用于诊断，不参与逻辑）
   * @param {object} [opts]
   * @param {(jobId:string)=>void} [opts.killJob]   离页/作废时如何杀掉任务
   * @param {()=>void} [opts.onLeave]  离页时的额外清理
   * @param {()=>void} [opts.onEnter]  回页时的额外恢复
   * @param {(jobId:string)=>boolean} [opts.continuesOnLeave] 判某个任务离页后是否继续
   *   （默认取全局 JobQueue.continuesOnLeave；注入是为了在 node 里可测）
   * @returns {object} 控制器
   */
  function create(name, opts) {
    const o = opts || {};
    let seq = 0;          // 当前轮次
    let alive = true;     // 页面是否在前台
    const liveJobs = new Set();

    /** 领一个新轮次。返回该轮的句柄。 */
    function beginRun() {
      const my = ++seq;
      const jobs = new Set();
      let finished = false;

      const run = {
        /** 这一轮是否已作废（页面离开过，或有更新的一轮开始了） */
        stale() { return my !== seq || !alive; },
        /** 这一轮是否仍然是"当前且在页面上"——写界面前应该查这个 */
        current() { return my === seq && alive; },
        /** 登记一个可杀的任务 id；离页/作废时会被 kill */
        trackJob(id) {
          if (id == null) return id;
          jobs.add(id);
          liveJobs.add(id);
          return id;
        },
        /** 任务正常结束：从登记表里摘掉（不用再 kill） */
        forgetJob(id) {
          jobs.delete(id);
          liveJobs.delete(id);
        },
        /**
         * 只在「这一轮仍然有效」时执行 fn。
         * 用于 finally 里的界面复位 —— 旧轮不许碰新轮的按钮。
         * @returns {boolean} 是否真的执行了
         */
        finally(fn) {
          if (finished) return false;
          finished = true;
          if (run.stale()) return false;
          try { fn(); } catch (e) { /* 复位失败不能拖垮后续 */ }
          return true;
        },
        /** 把所有还没结束的任务交给 killJob 杀掉 */
        killJobs() {
          /* 【只摘自己这一轮】原来这里对 liveJobs 做了一次「全部删除」。
           * 同一个页面上可能同时存在两轮（例如用户中途「停止」后立刻再开一轮），
           * 停止那一轮调 killJobs 会把新一轮登记在案的 id 也从 liveJobs 里抹掉 ——
           * 之后页面离开时就不会再 kill 它，后台任务成了没人管的孤儿。
           * 所以只删 jobs（本轮）里的 id。 */
          for (const id of jobs) {
            if (typeof o.killJob === 'function') {
              try { o.killJob(id); } catch (e) {}
            }
            liveJobs.delete(id);
          }
          jobs.clear();
        },
      };
      return run;
    }

    /**
     * 页面离开：作废当前轮、处理在跑的任务、执行额外清理。
     *
     * 【任务杀还是留 —— 这是「任务续跑」的开关】
     * 原来无差别全杀。现在按 lib/job-queue 的分级：
     *   · kill 档（Ping/搜索，重跑成本低）→ 杀掉，释放资源
     *   · bg/long 档（压缩/OCR/备份/压制，重跑成本高）→ **留着继续跑**
     * 留下的任务会出现在顶栏的任务指示器里（job:list 只报 bg/long），
     * 用户能看见进度并随时取消 —— 这比"切页就白跑二十分钟"合理。
     *
     * 【判据从哪来】create() 的 opts.continuesOnLeave 注入（默认取
     * 全局 JobQueue.continuesOnLeave）。注入而不是直接读全局，是为了
     * 在 node 里可测 —— 不需要真的挂一个 window.JobQueue。
     *
     * 【判据缺失时的兜底是"杀"】
     * 如果判据没注入且 JobQueue 也没加载，按 kill 处理。
     * 理由：留下的任务没人能停才是最糟的；杀掉至少是可控的。
     */
    function leave() {
      alive = false;
      seq++;                       // 让所有在飞的 await 变成"过期"
      const judge = typeof o.continuesOnLeave === 'function'
        ? o.continuesOnLeave
        : (typeof root !== 'undefined' && root.JobQueue && typeof root.JobQueue.continuesOnLeave === 'function'
          ? root.JobQueue.continuesOnLeave
          : null);
      for (const id of liveJobs) {
        /* 分级判据：能查出"离页该继续"的就留，否则一律杀 */
        let keep = false;
        try { keep = !!(judge && judge(id)); } catch (e) { keep = false; }
        if (keep) continue;
        if (typeof o.killJob === 'function') {
          try { o.killJob(id); } catch (e) {}
        }
        liveJobs.delete(id);
      }
      if (typeof o.onLeave === 'function') {
        try { o.onLeave(); } catch (e) {}
      }
    }

    /** 页面回来：恢复"在页面"状态。上一轮已经作废，不会复活。 */
    function enter() {
      alive = true;
      seq++;                       // 再次递增：连离开期间派的活也不算数
      if (typeof o.onEnter === 'function') {
        try { o.onEnter(); } catch (e) {}
      }
    }

    return {
      name,
      beginRun,
      leave,
      enter,
      /** 当前是否在前台 */
      isAlive() { return alive; },
      /** 当前轮次号（调试用） */
      seq() { return seq; },
      /** 还有几个任务没结束 */
      pending() { return liveJobs.size; },
    };
  }

  return { create };
});
