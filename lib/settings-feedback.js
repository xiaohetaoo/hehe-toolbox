'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["SettingsFeedback"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.createFeedback = createFeedback;
  exports.createHotkeyApplier = createHotkeyApplier;
  function createFeedback(deps) {
      const { T, div, btn, toast } = deps;
      function flashSaved(row, text) {
          if (!row)
              return;
          let el = row.querySelector('.set-saved');
          if (!el) {
              el = div('set-saved');
              const ctrl = row.querySelector('.set-control') || row;
              ctrl.appendChild(el);
          }
          el.textContent = text ? String(text) : T('settings.savedInline');
          el.classList.add('show');
          if (el._savedTimer)
              clearTimeout(el._savedTimer);
          el._savedTimer = setTimeout(() => el.classList.remove('show'), 1500);
      }
      function makeResetBtn(onReset, label) {
          const b = btn(label || T('settings.resetThis'), 'btn-sm btn-text set-reset', async (e) => {
              if (e && e.stopPropagation)
                  e.stopPropagation();
              try {
                  const ok = await onReset(e);
                  if (ok !== false)
                      flashSaved(b.closest('.set-row'), T('settings.resetDone'));
              }
              catch (err) {
                  toast((err && err.message) || String(err), 'error');
              }
          });
          b.title = T('settings.resetThisTitle');
          b.setAttribute('aria-label', T('settings.resetThisTitle'));
          return b;
      }
      return { flashSaved, makeResetBtn };
  }
  function createHotkeyApplier(deps) {
      const { T, invoke, Channels, hkInput, toast, getPrev, setPrev, onApplied } = deps;
      return async function applyHotkeyValue(v) {
          const previous = getPrev();
          try {
              const ok = await invoke(Channels.CHANNELS.APP.SET_HOTKEY, v);
              if (!ok) {
                  hkInput.value = previous;
                  toast(T('settings.hotkeyFail'), 'error');
                  return false;
              }
              try {
                  await invoke(Channels.CHANNELS.STORE.SET, 'settings.hotkey', v);
              }
              catch (err) {
                  try {
                      await invoke(Channels.CHANNELS.APP.SET_HOTKEY, previous);
                  }
                  catch (e) { /* 回滚失败无法补救 */ }
                  hkInput.value = previous;
                  toast(T('settings.hotkeySaveFail', { err: (err && err.message) || String(err) }), 'error');
                  return false;
              }
              setPrev(v);
              if (onApplied)
                  onApplied();
              toast(T('settings.hotkeyOk'), 'success');
              return true;
          }
          catch (e) {
              hkInput.value = previous;
              toast((e && e.message) || String(e), 'error');
              return false;
          }
      };
  }

  return exports;
});
