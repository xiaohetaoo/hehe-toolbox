'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["FileToolsUtil"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.canWriteOnPage = canWriteOnPage;
  exports.snapMatches = snapMatches;
  exports.txFailures = txFailures;
  exports.collectFiles = collectFiles;
  exports.runLimited = runLimited;
  exports.buildRenamePlan = buildRenamePlan;
  exports.finishBatchOnPage = finishBatchOnPage;
  function canWriteOnPage(pg, v) { return v && pg.isConnected !== false; }
  function snapMatches(s, d, f, t, r) {
      return !!(s && s.dir === d && s.from === f && s.to === t && s.rec === r);
  }
  function txFailures(r, T, firstFrom) {
      const list = (r.failures || []).map((f) => ({ from: f.from, to: f.to, err: f.err + (f.phase === 'stage' ? T('（暂存阶段）') : T('（提交阶段）')) }));
      if (r.rollbackFailures && r.rollbackFailures.length) {
          list.push({ from: firstFrom || '', to: '', err: T('回滚时有 ') + r.rollbackFailures.length + T(' 个文件未能还原，请重新打开本工具尝试自动恢复') });
      }
      return list;
  }
  async function collectFiles(invoke, listChannel, rootDir, recursive, alive) {
      const dirs = [rootDir];
      const items = [];
      let cursor = 0, active = 0;
      await new Promise((resolve, reject) => {
          let settled = false;
          const done = () => { settled = true; resolve(); };
          const fail = (e) => { settled = true; reject(e); };
          const pump = () => {
              if (settled)
                  return;
              if (!alive()) {
                  if (active === 0)
                      done();
                  return;
              }
              while (active < 4 && cursor < dirs.length) {
                  const d = dirs[cursor++];
                  if (d === undefined)
                      break;
                  active++;
                  invoke(listChannel, d).then((list) => {
                      active--;
                      if (settled)
                          return;
                      if (!alive()) {
                          if (active === 0)
                              done();
                          return;
                      }
                      for (const item of list) {
                          if (item.isLink)
                              continue;
                          if (item.isDir) {
                              if (recursive)
                                  dirs.push(item.path);
                              continue;
                          }
                          items.push(item);
                      }
                      pump();
                  }, fail);
              }
              if (active === 0 && cursor >= dirs.length)
                  done();
          };
          pump();
      });
      return items;
  }
  async function runLimited(items, limit, worker, shouldStop) {
      let next = 0;
      const runner = async () => {
          while (next < items.length) {
              if (shouldStop && shouldStop())
                  return;
              const item = items[next++];
              await worker(item);
          }
      };
      const runners = [];
      const n = Math.max(1, Math.min(limit || 4, items.length));
      for (let i = 0; i < n; i++)
          runners.push(runner());
      await Promise.all(runners);
  }
  function buildRenamePlan(list, from, to, alive) {
      const nextPlan = [];
      for (const item of list) {
          if (!alive())
              return null;
          const dot = item.name.lastIndexOf('.');
          const hasExt = dot > 0;
          const ext = hasExt ? item.name.slice(dot + 1).toLowerCase() : '';
          if (from && ext !== from)
              continue;
          const base = hasExt ? item.path.slice(0, item.path.length - ext.length - 1) : item.path;
          nextPlan.push({ path: item.path, newPath: base + '.' + to, size: item.size, noExt: !hasExt });
      }
      return nextPlan;
  }
  async function finishBatchOnPage(page, ok, failures, report, toast, T) {
      if (page.isConnected === false)
          return false;
      if (failures.length)
          await report();
      else
          toast(T('完成：成功 {v0} 个', { v0: ok }), 'success');
      return true;
  }

  return exports;
});
