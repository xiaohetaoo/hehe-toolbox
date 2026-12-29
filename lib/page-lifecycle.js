'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["PageLifecycle"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.create = create;
  function create(name, opts) {
      const o = opts || {};
      let seq = 0;
      let alive = true;
      const liveJobs = new Set();
      function beginRun() {
          const my = ++seq;
          const jobs = new Set();
          let finished = false;
          const run = {
              stale() { return my !== seq || !alive; },
              current() { return my === seq && alive; },
              trackJob(id) {
                  if (id == null)
                      return id;
                  jobs.add(id);
                  liveJobs.add(id);
                  return id;
              },
              forgetJob(id) {
                  jobs.delete(id);
                  liveJobs.delete(id);
              },
              finally(fn) {
                  if (finished)
                      return false;
                  finished = true;
                  if (run.stale())
                      return false;
                  try {
                      fn();
                  }
                  catch (e) { /* 复位失败不能拖垮后续 */ }
                  return true;
              },
              killJobs() {
                  for (const id of jobs) {
                      if (typeof o.killJob === 'function') {
                          try {
                              o.killJob(id);
                          }
                          catch (e) { /* ignore */ }
                      }
                      liveJobs.delete(id);
                  }
                  jobs.clear();
              },
          };
          return run;
      }
      function leave() {
          alive = false;
          seq++;
          const root = globalThis;
          const judge = typeof o.continuesOnLeave === 'function'
              ? o.continuesOnLeave
              : (root.JobQueue && typeof root.JobQueue.continuesOnLeave === 'function'
                  ? root.JobQueue.continuesOnLeave
                  : null);
          for (const id of liveJobs) {
              let keep = false;
              try {
                  keep = !!(judge && judge(id));
              }
              catch (e) {
                  keep = false;
              }
              if (keep)
                  continue;
              if (typeof o.killJob === 'function') {
                  try {
                      o.killJob(id);
                  }
                  catch (e) { /* ignore */ }
              }
              liveJobs.delete(id);
          }
          if (typeof o.onLeave === 'function') {
              try {
                  o.onLeave();
              }
              catch (e) { /* ignore */ }
          }
      }
      function enter() {
          alive = true;
          seq++;
          if (typeof o.onEnter === 'function') {
              try {
                  o.onEnter();
              }
              catch (e) { /* ignore */ }
          }
      }
      return {
          name,
          beginRun,
          leave,
          enter,
          isAlive() { return alive; },
          seq() { return seq; },
          pending() { return liveJobs.size; },
      };
  }

  return exports;
});
