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
  let inflight = null;/* 正在进行的查询（并发合并） */
  let hits = 0, misses = 0, errors = 0;

  const fresh = () => at > 0 && (Date.now() - at) < ttlMs;

  /**
   * 取数据。缓存新鲜就直接返回；否则现查。
   * 【并发合并】多个调用同时进来只发一次查询 —— 否则用户连点两次按钮
   * 会同时跑两个 PowerShell，反而更慢。
   */
  async function get(force) {
    if (!force && fresh()) { hits++; return value; }

    if (inflight) { /* 已有查询在跑，等它 */ return inflight; }

    misses++;
    inflight = (async () => {
      try {
        const v = await loader();
        value = v;
        at = Date.now();
        return v;
      } catch (e) {
        errors++;
        /* 【失败不写缓存】否则一次临时失败（比如 PowerShell 忙）会污染 60 秒。
         * 但保留旧值 —— 有旧数据总比报错好。 */
        if (at > 0) return value;
        throw e;
      } finally {
        inflight = null;
      }
    })();

    return inflight;
  }

  /** 强制作废（界面上"刷新"按钮用） */
  function invalidate() { at = 0; value = undefined; }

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
