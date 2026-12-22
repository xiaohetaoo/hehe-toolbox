'use strict';
/* 文件工具页的批量收尾助手（从 js/tools/file-tools.js 拆出，UMD）。 */
(function (root, api) {
  /** @type {any} */
  const out = api;
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  const g = /** @type {any} */ (root);
  if (g) g.FileToolsUtil = api;
  out.canWriteOnPage = (pg, v) => v && pg.isConnected !== false;
  out.snapMatches = (s, d, f, t, r) => !!(s && s.dir === d && s.from === f && s.to === t && s.rec === r);
  out.txFailures = function (r, T, firstFrom) {
    const list = (r.failures || []).map((f) => ({ from: f.from, to: f.to, err: f.err + (f.phase === 'stage' ? T('（暂存阶段）') : T('（提交阶段）')) }));
    if (r.rollbackFailures && r.rollbackFailures.length) {
      list.push({ from: firstFrom || '', to: '', err: T('回滚时有 ') + r.rollbackFailures.length + T(' 个文件未能还原，请重新打开本工具尝试自动恢复') });
    }
    return list;
  };
  /* 目录扫描：最多 4 个 FS.LIST 同时在途（有限并发减少串行 IPC 往返），
   * 返回所有非目录项；链接不参与改后缀（junction 的 isDir 可能为 false）。
   * alive 返回 false 时不再领取新目录，已发出请求自然收尾后返回。 */
  out.collectFiles = async function (invoke, listChannel, rootDir, recursive, alive) {
    const dirs = [rootDir];
    const items = [];
    let cursor = 0, active = 0;
    await new Promise((resolve, reject) => {
      let settled = false;
      const done = () => { settled = true; resolve(); };
      const fail = (e) => { settled = true; reject(e); };
      const pump = () => {
        if (settled) return;
        if (!alive()) { if (active === 0) done(); return; }
        while (active < 4 && cursor < dirs.length) {
          const d = dirs[cursor++];
          active++;
          invoke(listChannel, d).then((list) => {
            active--;
            if (settled) return;
            if (!alive()) { if (active === 0) done(); return; }
            for (const item of list) {
              if (item.isLink) continue;
              if (item.isDir) { if (recursive) dirs.push(item.path); continue; }
              items.push(item);
            }
            pump();
          }, fail);
        }
        if (active === 0 && cursor >= dirs.length) done();
      };
      pump();
    });
    return items;
  };
  /* 有限并发执行器：批量 IO 用固定并发（默认 4）替代串行 await 往返，
   * 同时不把成百上千个 IPC 一次性压给主进程。worker 自己负责业务错误，
   * shouldStop 返回 true 时不再领取新任务（正在跑的任务会自然收尾）。 */
  out.runLimited = async function (items, limit, worker, shouldStop) {
    let next = 0;
    const runner = async () => {
      while (next < items.length) {
        if (shouldStop && shouldStop()) return;
        const item = items[next++];
        await worker(item);
      }
    };
    const runners = [];
    const n = Math.max(1, Math.min(limit || 4, items.length));
    for (let i = 0; i < n; i++) runners.push(runner());
    await Promise.all(runners);
  };
  /* 批量改后缀：把扫描到的文件列表按原后缀过滤并算出新路径；中途离页返回 null。 */
  out.buildRenamePlan = function (list, from, to, alive) {
    const nextPlan = [];
    for (const item of list) {
      if (!alive()) return null;
      const dot = item.name.lastIndexOf('.');
      const hasExt = dot > 0;
      const ext = hasExt ? item.name.slice(dot + 1).toLowerCase() : '';
      if (from && ext !== from) continue;
      const base = hasExt ? item.path.slice(0, item.path.length - ext.length - 1) : item.path;
      nextPlan.push({ path: item.path, newPath: base + '.' + to, size: item.size, noExt: !hasExt });
    }
    return nextPlan;
  };
  out.finishBatchOnPage = async function (page, ok, failures, report, toast, T) {
    if (page.isConnected === false) return false;
    if (failures.length) await report();
    else toast(T('完成：成功 {v0} 个', { v0: ok }), 'success');
    return true;
  };
})(typeof globalThis !== 'undefined' ? globalThis : this, {});