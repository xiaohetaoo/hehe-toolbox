'use strict';
/* 批量 stat：把「一个目录里几百上千个文件逐个 await stat」改成有界并发。
 *
 * ============ 为什么要单独一个模块 ============
 * walkDir（空间分析、内容搜索、目录搬家）与 dirSizeFast（目录体积）在
 * 同一个目录里都是这样写的：
 *     for (const d of entries) size = (await fsp.stat(full)).size;
 * 每次 stat 都是一次系统调用 + 一次事件循环往返，串行做 1 万个文件光等待
 * 就要几百毫秒（实测 12478 个文件的空间分析约 970ms，stat 占大头）。
 * stat 只读元数据、不改任何状态，并发 16 路既安全又能把等待叠起来。
 *
 * ============ 契约 ============
 *   · 结果按入参顺序放进 Map（path → size / Stats），调用方仍可按原顺序遍历；
 *   · 单个文件 stat 失败记 0（原实现就是 catch 后当 0），不抛；statEach 记 null；
 *   · 并发数夹在 1..64，默认 16：再高在机械盘/网络盘上只会增加排队；
 *   · 可选 shouldStop：每批开始前问一次，返回 true 就提前收工并把已完成的
 *     部分返回 —— 大目录里取消不必等剩下几万次 stat 全跑完。
 */
const DEFAULT_CONCURRENCY = 16;

/**
 * 批量 stat，返回完整 Stat（size / mtimeMs / isDirectory 等随 fsp.stat 原样给）。
 * 失败记 null —— 调用方据此区分「0 字节」与「读不到」。
 * @param {{stat: (p: string) => Promise<any>}} fsp
 * @param {string[]} paths
 * @param {number} [concurrency]
 * @param {(() => boolean)|null} [shouldStop]
 * @returns {Promise<Map<string, any|null>>}
 */
async function statEach(fsp, paths, concurrency, shouldStop) {
  const list = Array.isArray(paths) ? paths : [];
  const out = new Map();
  if (!list.length) return out;
  const raw = Number(concurrency);
  const n = Number.isFinite(raw) ? Math.max(1, Math.min(64, Math.floor(raw))) : DEFAULT_CONCURRENCY;
  for (let i = 0; i < list.length; i += n) {
    if (typeof shouldStop === 'function' && shouldStop()) break;
    const slice = list.slice(i, i + n);
    /* 单个失败不拖垮整批：失败记 null，由调用方决定按 0 还是跳过 */
    const stats = await Promise.all(slice.map((p) => fsp.stat(p).then((st) => st, () => null)));
    for (let k = 0; k < slice.length; k++) out.set(slice[k], stats[k]);
  }
  return out;
}

/**
 * @param {{stat: (p: string) => Promise<{size: number}>}} fsp
 * @param {string[]} paths 绝对路径（由调用方拼好，模块不引入 path 依赖）
 * @param {number} [concurrency]
 * @param {(() => boolean)|null} [shouldStop]
 * @returns {Promise<Map<string, number>>}
 */
async function statSizes(fsp, paths, concurrency, shouldStop) {
  const all = await statEach(fsp, paths, concurrency, shouldStop);
  const out = new Map();
  for (const [p, st] of all) out.set(p, st ? st.size : 0);
  return out;
}

module.exports = { statSizes, statEach, DEFAULT_CONCURRENCY };