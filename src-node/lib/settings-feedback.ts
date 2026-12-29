/* 设置页共用交互小件（TypeScript 源）。 */
interface ClassListLike { add(cls: string): void; remove(cls: string): void }
interface ElLike {
  querySelector(sel: string): ElLike | null;
  appendChild(el: ElLike): void;
  textContent: string | null;
  classList: ClassListLike;
  _savedTimer?: ReturnType<typeof setTimeout>;
  closest(sel: string): ElLike | null;
  title?: string;
  setAttribute(k: string, v: string): void;
}
interface FeedbackDeps {
  T: (key: string, params?: Record<string, unknown>) => string;
  div: (cls: string) => ElLike;
  btn: (label: unknown, cls: string, onClick: (e: unknown) => Promise<void> | void) => ElLike;
  toast: (msg: unknown, type?: string) => void;
}
interface HotkeyDeps {
  T: (key: string, params?: Record<string, unknown>) => string;
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>;
  Channels: { CHANNELS: { APP: { SET_HOTKEY: string }; STORE: { SET: string } } };
  hkInput: { value: string };
  toast: (msg: unknown, type?: string) => void;
  getPrev: () => string;
  setPrev: (v: unknown) => void;
  onApplied?: () => void;
}
export function createFeedback(deps: FeedbackDeps): { flashSaved: (row: ElLike | null | undefined, text?: unknown) => void; makeResetBtn: (onReset: (e: unknown) => unknown, label?: unknown) => ElLike } {
  const { T, div, btn, toast } = deps;
  function flashSaved(row: ElLike | null | undefined, text?: unknown): void {
    if (!row) return;
    let el = row.querySelector('.set-saved');
    if (!el) {
      el = div('set-saved');
      const ctrl = row.querySelector('.set-control') || row;
      ctrl.appendChild(el);
    }
    el.textContent = text ? String(text) : T('settings.savedInline');
    el.classList.add('show');
    if (el._savedTimer) clearTimeout(el._savedTimer);
    el._savedTimer = setTimeout(() => el.classList.remove('show'), 1500);
  }
  function makeResetBtn(onReset: (e: unknown) => unknown, label?: unknown): ElLike {
    const b = btn(label || T('settings.resetThis'), 'btn-sm btn-text set-reset', async (e: unknown) => {
      if (e && (e as { stopPropagation?: () => void }).stopPropagation) (e as { stopPropagation: () => void }).stopPropagation();
      try {
        const ok = await onReset(e);
        if (ok !== false) flashSaved(b.closest('.set-row'), T('settings.resetDone'));
      } catch (err) {
        toast((err && (err as { message?: unknown }).message) || String(err), 'error');
      }
    });
    b.title = T('settings.resetThisTitle');
    b.setAttribute('aria-label', T('settings.resetThisTitle'));
    return b;
  }
  return { flashSaved, makeResetBtn };
}
export function createHotkeyApplier(deps: HotkeyDeps): (v: unknown) => Promise<boolean> {
  const { T, invoke, Channels, hkInput, toast, getPrev, setPrev, onApplied } = deps;
  return async function applyHotkeyValue(v: unknown): Promise<boolean> {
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
        try { await invoke(Channels.CHANNELS.APP.SET_HOTKEY, previous); } catch (e) { /* 回滚失败无法补救 */ }
        hkInput.value = previous;
        toast(T('settings.hotkeySaveFail', { err: (err && (err as { message?: unknown }).message) || String(err) }), 'error');
        return false;
      }
      setPrev(v);
      if (onApplied) onApplied();
      toast(T('settings.hotkeyOk'), 'success');
      return true;
    } catch (e) {
      hkInput.value = previous;
      toast((e && (e as { message?: unknown }).message) || String(e), 'error');
      return false;
    }
  };
}