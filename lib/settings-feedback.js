/* 设置页共用交互小件：行内“已保存/已恢复默认”提示、单项恢复默认按钮、
 * 全局热键应用的校验/回滚流程。从 lib/settings-panel.js 拆出以控制面板体积。 */
'use strict';
(function (root) {
  function createFeedback(deps) {
    const { T, div, btn, toast } = deps;
    /* 1.5 秒后自动淡出，不打断操作。 */
    function flashSaved(row, text) {
      if (!row) return;
      let el = row.querySelector('.set-saved');
      if (!el) {
        el = div('set-saved');
        const ctrl = row.querySelector('.set-control') || row;
        ctrl.appendChild(el);
      }
      el.textContent = text || T('settings.savedInline');
      el.classList.add('show');
      if (el._savedTimer) clearTimeout(el._savedTimer);
      el._savedTimer = setTimeout(() => el.classList.remove('show'), 1500);
    }
    /* onReset 返回 false 表示失败，不提示“已恢复默认”。 */
    function makeResetBtn(onReset, label) {
      const b = btn(label || T('settings.resetThis'), 'btn-sm btn-text set-reset', async (e) => {
        if (e && e.stopPropagation) e.stopPropagation();
        try {
          const ok = await onReset(e);
          if (ok !== false) flashSaved(b.closest('.set-row'), T('settings.resetDone'));
        } catch (err) {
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
        } catch (err) {
          try { await invoke(Channels.CHANNELS.APP.SET_HOTKEY, previous); } catch (e) { /* 回滚失败无法补救，已有提示 */ }
          hkInput.value = previous;
          toast(T('settings.hotkeySaveFail', { err: (err && err.message) || String(err) }), 'error');
          return false;
        }
        setPrev(v);
        if (onApplied) onApplied();
        toast(T('settings.hotkeyOk'), 'success');
        return true;
      } catch (e) {
        /* IPC 直接拒绝注册时同样把输入框拨回旧键，不能让界面显示未生效值。 */
        hkInput.value = previous;
        toast(e.message, 'error');
        return false;
      }
    };
  }

  const api = { createFeedback, createHotkeyApplier };
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root) /** @type {any} */ (root).SettingsFeedback = api;
})(typeof window !== 'undefined' ? window : this);