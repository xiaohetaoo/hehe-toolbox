'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["DedupeDelete"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.errText = errText;
  exports.deleteFiles = deleteFiles;
  exports.makeGuarded = makeGuarded;
  function errText(e) {
      if (e && typeof e === 'object') {
          const rec = e;
          if (typeof rec.message === 'string' && rec.message)
              return rec.message;
      }
      if (typeof e === 'string')
          return e;
      return String(e);
  }
  function reportDeleteProgress(statusEl, label, done, total, step) {
      if (statusEl && statusEl.isConnected !== false && (done % step === 0 || done === total)) {
          statusEl.textContent = `正在${label || '处理'}… ${done}/${total}`;
      }
  }
  async function deleteFiles(deps) {
      const { invoke, channel, files, label, statusEl, toast } = deps;
      const step = deps.step && deps.step > 0 ? deps.step : 5;
      const list = Array.isArray(files) ? files : [];
      const total = list.length;
      let ok = 0, fail = 0, firstErr = '';
      for (const f of list) {
          try {
              await invoke(channel, f);
              ok++;
          }
          catch (e) {
              fail++;
              if (!firstErr)
                  firstErr = errText(e);
          }
          reportDeleteProgress(statusEl, label, ok + fail, total, step);
      }
      const msg = fail
          ? `已删除 ${ok} 个，失败 ${fail} 个` + (firstErr ? `（首个原因：${firstErr}）` : '')
          : `已删除 ${ok} 个`;
      if (typeof toast === 'function')
          toast(msg, fail ? 'warn' : 'success');
      return { ok, fail, firstErr };
  }
  function makeGuarded(state, fn) {
      if (!state || typeof state !== 'object')
          throw new TypeError('state 必须是对象');
      return async function guarded(...args) {
          if (state.busy)
              return undefined;
          state.busy = true;
          try {
              return await fn.apply(this, args);
          }
          finally {
              state.busy = false;
          }
      };
  }

  return exports;
});
