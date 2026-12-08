'use strict';
/* 只读查询的 TTL 缓存 + 后台预热。
 *
 * ============ 解决什么问题（实测） ============
 * 这几个通道单次调用就要秒级，而用户点进工具页时是空白等待：
 *
 *     autostart:inventory    4468 ms   遍历启动目录 + 查 Run 注册表
 *     sys:restore-list       2985 ms   PowerShell Get-ComputerRestorePoint
 *     winmgr:list            2651 ms   PowerShell Win32 窗口枚举
 *     search:env             2195 ms   查卷 + net session + 找 es.exe
 *     tts:voices             1858 ms   PowerShell 加载 System.Speech
 *     sys:restore-storage    1788 ms   PowerShell 查卷影存储
 *
 * ============ 为什么可以缓存 ============
 * 这六个都是**只读查询**，没有副作用（改了不会影响系统状态）。
 * 而它们的结果变化很慢：
 *   · 启动项：用户装软件时才变
 *   · 还原点：建/删还原点时才变
 *   · 窗口列表：窗口开关时才变（这个较短）
 *   · TTS 语音：几乎不变
 * 所以 30~60 秒的缓存对用户体验没有负面影响。
 *
 * ============ 为什么还要「预热」 ============
 * 光有缓存不够：**第一次调用仍然是慢的**。而用户第一次点进工具页
 * 恰恰是最需要"快"的时候（第一印象）。
 * 所以在应用启动后、界面空闲时主动跑一遍，等用户点进去时缓存已有数据。
 *
 * 预热用串行 + 间隔，避免启动瞬间抢 CPU：
 * 这六个加起来约 16 秒，必须错开，不能同时跑（会互相拖慢并阻塞事件循环）。
 */

/** 默认缓存时长：60 秒。这几个查询的结果都不是秒级变化的。 */
const DEFAULT_TTL_MS = 60000;

/**
 * 造一个「带 TTL 的只读查询器」。
 *
 * @param {Function} loader 真正的查询函数（返回 Promise）
 * @param {{ttlMs?: number, name?: string}} [opts]
 * @returns {{get: Function, invalidate: Function, peek: Function, stats: Function}}
 */
function makeCached(loader, opts) {
  const ttlMs = (opts && opts.ttlMs) || DEFAULT_TTL_MS;
  const name = (opts && opts.name) || 'cache';

  let value;          /* 缓存的值 */
  let at = 0;         /* 写入时刻 */
  /* 【inflight 必须带上"第几代"】invalidate() 之后，如果还有一次旧查询在跑，
   * 它完成时会把旧结果写回缓存、并把 at 推到当下 —— 用户刚点「刷新」看到
   * 的仍是作废前那份数据，而且接下来 TTL 内都是它。带上代号后：作废会 +1，
   * 旧代查询既不复用（新的 get 会重新发起），也不回写。 */
  let gen = 0;        /* 缓存代号：invalidate() 时递增 */
  let inflight = null;/* { gen, p }：正在进行的查询（并发合并） */
  let hits = 0, misses = 0, errors = 0;

  const fresh = () => at > 0 && (Date.now() - at) < ttlMs;

  /**
   * 取数据。缓存新鲜就直接返回；否则现查。
   * 【并发合并】多个调用同时进来只发一次查询 —— 否则用户连点两次按钮
   * 会同时跑两个 PowerShell，反而更慢。
   */
  async function get(force) {
    if (!force && fresh()) { hits++; return value; }

    /* 【force 不能复用「作废前」的在飞查询】刷新按钮的语义是「以现在为准」：
     * 后台预热可能正跑着一次 4.5 秒的枚举（用户刚在启动文件夹里放了东西），
     * 直接 join 它拿到的还是变更前的快照，而且它完成后会把这份快照写进缓存、
     * 再锁 TTL 60 秒 —— 用户点了刷新，结果两分钟内都不会变。
     * 处理：force 先作废当前代号，旧查询完成后既不回写、也不再被复用；
     * 新查询立刻发起（不强制合并，刷新本来就是低频显式动作）。 */
    if (force) gen++;
    else if (inflight && inflight.gen === gen) { /* 同代已有查询在跑，等它 */ return inflight.p; }

    misses++;
    const myGen = gen;
    const token = { gen: myGen, p: /** @type {any} */ (null) };
    token.p = Promise.resolve()
      .then(() => loader())
      .then((v) => {
        /* 这一代已被 invalidate 作废：结果不回写，交给新的那代去查。 */
        if (myGen === gen) { value = v; at = Date.now(); }
        return v;
      })
      .catch((e) => {
        errors++;
        /* 【失败不写缓存】否则一次临时失败（比如 PowerShell 忙）会污染 60 秒。
         * 但保留旧值 —— 有旧数据总比报错好。 */
        if (at > 0) return value;
        throw e;
      })
      .finally(() => {
        /* 【只清自己这一代】旧代查询收尾时不能把新代刚建好的 inflight 清掉，
         * 否则并发的第二波又各自发起一次查询。 */
        if (inflight === token) inflight = null;
      });
    inflight = token;

    return token.p;
  }

  /** 强制作废（界面上"刷新"按钮用） */
  function invalidate() { gen++; at = 0; value = undefined; }

  /** 不触发查询地看一眼缓存（预热调度器用） */
  function peek() { return { has: at > 0, age: at > 0 ? Date.now() - at : -1, fresh: fresh(), value }; }

  function stats() { return { name, hits, misses, errors, hasValue: at > 0, ageMs: at > 0 ? Date.now() - at : -1 }; }

  return { get, invalidate, peek, stats };
}

/**
 * 后台预热：串行、带间隔地跑一遍所有 loader。
 *
 * 【为什么串行 + 间隔】这六个查询加起来约 16 秒。如果同时发起，
 * 会瞬间起 6 个 PowerShell 进程互相抢 CPU，**反而比串行更慢**，
 * 而且主进程事件循环会被拖出长任务（实测已有 20 次 >20ms 的卡顿）。
 *
 * 【为什么延迟开始】启动后前几秒用户正在看首屏，不该抢资源。
 *
 * @param {Array<{name: string, warm: Function}>} tasks
 * @param {{startDelayMs?: number, gapMs?: number, onDone?: Function}} [opts]
 */
function warmUp(tasks, opts) {
  const startDelay = (opts && opts.startDelayMs) || 3000;
  const gap = (opts && opts.gapMs) || 300;
  const onDone = (opts && opts.onDone) || (() => {});

  const result = { started: false, done: [], failed: [] };

  const timer = setTimeout(async () => {
    result.started = true;
    for (const t of tasks) {
      try {
        await t.warm();
        result.done.push(t.name);
      } catch (e) {
        result.failed.push({ name: t.name, err: String((e && e.message) || e).slice(0, 60) });
      }
      /* 间隔，让出事件循环 */
      await new Promise((r) => setTimeout(r, gap));
    }
    onDone(result);
  }, startDelay);

  /* 让主进程退出时不被这个定时器挂住 */
  if (timer.unref) timer.unref();

  result.cancel = () => { clearTimeout(timer); };
  return result;
}

module.exports = { makeCached, warmUp, DEFAULT_TTL_MS };
