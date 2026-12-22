'use strict';
/* 后台任务的归属表：记下「这个任务是哪个窗口发起的」，窗口关闭时连带取消。
 *
 * ============ 为什么需要它 ============
 * jobs 是全项目共用的任务表（id → { cancel }），渲染层靠 job id 认领进度。
 * 但它从来没记过「谁发起的」。于是有这样一条路径（v0.6.0 多窗口之后才存在）：
 *   独立工具窗口里跑着 ffmpeg 转换 → 用户直接关掉那个窗口
 *   → 任务还在后台跑（没有任何人取消它）
 *   → 之后每条 job:stream 都按 send 的兜底逻辑发到主窗口
 *   → 主窗口若开着同一个工具页，JobPrefix.subscribe 的「首次匹配即认领」
 *     会把这个外来任务当成自己的：进度条乱跳、结束时弹「完成」
 * 用户手里那个 jobId 已经随窗口一起消失，连取消都做不到。
 *
 * ============ 为什么是 Map 子类，而不是给每个 jobs.set 补一个字段 ============
 * 全项目有 20 多处 jobs.set，分布在 main.js / ipc/fs-ops.js /
 * ipc/media-ffmpeg.js / ipc/net-lan.js。逐处补 ownerWC，漏一处就是一条
 * 静默的孤儿任务路径，而且以后新写的任务默认又会忘。
 * 收在 set() 里，新增任务自动带上归属，调用点一处都不用改。
 *
 * ============ 为什么发起者是由外部传进来的 ============
 * 主进程用 AsyncLocalStorage 把「本次 IPC 调用来自哪个 webContents」带在
 * 上下文里（见 main.js 的 als）。这个模块不去读它 —— 读了就依赖 Electron，
 * 于是这件本来很纯粹的事（记一个数字、关窗时按数字清账）就只能起 Electron 才测得了。
 * 传一个 getOwner 进来，它就是一个能被单测直接跑的普通类。
 */

/**
 * 带归属的任务表。
 * @extends {Map<string, any>}
 */
class OwnerJobMap extends Map {
  /**
   * @param {() => (number|null)} [getOwner] 返回「发起当前任务的 webContents id」，
   *   没有调用者时返回 null（托盘 / 定时任务 / 启动期发起的任务）。
   */
  constructor(getOwner) {
    super();
    this._getOwner = typeof getOwner === 'function' ? getOwner : () => null;
    this._center = null;
  }

  /** 绑定统一任务中心：现有任务立即镜像，之后 set/delete/取消自动同步。 */
  attachCenter(center) {
    this._center = center && typeof center.adopt === 'function' ? center : null;
    if (!this._center) return this;
    for (const [id, job] of this.entries()) this._adopt(id, job);
    return this;
  }

  _adopt(id, job) {
    if (!this._center || !job || typeof job !== 'object') return;
    try {
      this._center.adopt({
        id,
        ownerId: job.ownerWC == null ? 'global' : job.ownerWC,
        label: typeof job.label === 'string' ? job.label : '',
        cancel: () => {
          if (typeof job.cancel === 'function') job.cancel();
        },
      });
    } catch (e) { /* 镜像失败不能影响原有任务登记 */ }
  }

  /**
   * 登记任务。除了原样存进去，还会补两个字段：
   *   ownerWC    —— 发起者的 webContents id（用于关窗时清账）
   *   startedAt  —— 开始时间戳（任务指示器要算"已经跑了多久"）
   * 已经显式带这两个字段的条目不会被覆盖 —— 少数迁移期代码会自己指定。
   * @param {string} id
   * @param {any} job 形如 { cancel(), label? }
   * @returns {this}
   */
  set(id, job) {
    if (job && typeof job === 'object' && !('ownerWC' in job)) {
      let owner = null;
      try { owner = this._getOwner(); } catch (e) { owner = null; }
      job.ownerWC = owner == null ? null : owner;
    }
    /* 【startedAt 在登记时打点，不靠调用方传】
     * 让几十个 handler 各自记得传一个时间戳是不现实的；漏掉的后果是
     * 任务指示器显示"已运行 0 秒"或"NaN 分钟"——那种小错误会让整个
     * 功能显得不可靠。在唯一的登记入口打点，天然不会有漏。 */
    if (job && typeof job === 'object' && !('startedAt' in job)) {
      job.startedAt = Date.now();
    }
    const result = super.set(id, job);
    this._adopt(id, job);
    return result;
  }

  /**
   * 删除任务并通知任务中心收敛为成功态。
   * @param {string} id
   * @returns {boolean}
   */
  delete(id) {
    const existed = super.has(id);
    const ok = super.delete(id);
    if (existed && this._center) {
      try { this._center.complete(id); } catch (e) { /* 镜像失败不阻断清理 */ }
    }
    return ok;
  }

  /**
   * 取消某个窗口发起的全部任务，并把它们从表里删掉。
   * @param {number|null} ownerWC webContents id
   * @returns {number} 实际取消的任务数
   */
  cancelOwnedBy(ownerWC) {
    /* ownerWC 为 null 时直接返回：那是「没有窗口拥有」的任务
     * （托盘/定时/启动期发起的），不该被任何一个窗口的关闭牵连。
     * 用 null 当查询条件去遍历，只会把这一批无辜的任务全杀掉。 */
    if (ownerWC == null) return 0;
    let n = 0;
    /* 先取快照再遍历：cancel() 可能同步触发 handler 的 finally → jobs.delete，
     * 边遍历边删会漏掉后面的条目。 */
    for (const [id, job] of Array.from(this.entries())) {
      if (!job || job.ownerWC !== ownerWC) continue;
      /* cancel 抛异常也要继续清账：漏一个任务在表里，比少杀一个更麻烦 ——
       * 它会在主窗口那边冒充成别人的任务。 */
      /* 优先让任务中心标为 cancelled 并只回调一次 job.cancel；没有中心记录时退回原路径。 */
      let handled = false;
      if (this._center && typeof this._center.cancel === 'function') {
        try { handled = this._center.cancel(id); } catch (e) { handled = false; }
      }
      if (!handled) {
        try { if (typeof job.cancel === 'function') job.cancel(); } catch (e) { /* 尽力而为 */ }
      }
      if (this.has(id)) this.delete(id);
      n++;
    }
    return n;
  }

  /**
   * 取消指定 id 的任务，**且**要求它确实属于 ownerWC。
   *
   * 【为什么不能只靠 jobs.get(id).cancel()】
   * jobs 的 id 是「前缀 + 序号」的全局序列（job1 / dlg3 / dirmv7…）。
   * 渲染层只按前缀认领，并不校验"这个 id 是不是我这个窗口起的"。
   * v0.6.0 有了独立工具窗口之后，A 窗口只要猜/记到一个 id，
   * 就能把 B 窗口正在跑的任务杀掉 —— 而 job:kill 原来的实现
   * 就是 `const j = jobs.get(id); if (j) j.cancel();`，一句校验都没有，
   * 紧邻的注释却写着"带归属校验，不会误杀别人的任务"。
   *
   * 返回值也区分开：
   *   { ok: true,  cancelled: true }   —— 真的取消了
   *   { ok: true,  cancelled: false }  —— 任务不存在
   *   { ok: false, cancelled: false, reason: 'not-owner' } —— 存在但不是你的
   * 原来对任何 id 都返回 true，调用方没法区分"我取消了"和"我什么都没做"。
   *
   * @param {string} id
   * @param {number|null} ownerWC 调用方 webContents id
   * @returns {{ok:boolean, cancelled:boolean, reason?:string}}
   */
  cancelIfOwnedBy(id, ownerWC) {
    const job = this.get(id);
    if (!job) return { ok: true, cancelled: false };
    /* ownerWC 为 null = 没有调用者（托盘/定时/启动期）。那种情况下
     * 任务本身的 ownerWC 也是 null，两者相等即放行；
     * 而不是「null 一律拒绝」—— 否则托盘发起的任务永远取消不掉。 */
    const jobOwner = job.ownerWC === undefined ? null : job.ownerWC;
    const caller = ownerWC === undefined ? null : ownerWC;
    if (jobOwner !== caller) {
      return { ok: false, cancelled: false, reason: 'not-owner' };
    }
    if (this._center && typeof this._center.cancel === 'function') {
      /* 任务中心内部会回调一次 job.cancel，避免重复触发。 */
      if (this._center.cancel(id)) return { ok: true, cancelled: true };
    }
    try { if (typeof job.cancel === 'function') job.cancel(); } catch (e) { /* 尽力而为 */ }
    return { ok: true, cancelled: true };
  }
}

module.exports = { OwnerJobMap };

