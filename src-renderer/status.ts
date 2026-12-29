/* 状态行的语义状态（渲染层，TypeScript 源）。 */
(function () {
  'use strict';
  type StatusName = 'idle' | 'running' | 'done' | 'error' | 'cancelled' | 'left';
  type StatusEl = (HTMLElement & { textContent: string | null }) | null | undefined;
  const STATES: StatusName[] = ['idle', 'running', 'done', 'error', 'cancelled', 'left'];
  const isName = (v: string | null): v is StatusName => !!v && (STATES as string[]).includes(v);
  function set(el: StatusEl, state: string, text?: string): StatusEl {
    if (!el) return el;
    el.setAttribute('data-state', isName(state) ? state : 'idle');
    if (text !== undefined) el.textContent = text;
    return el;
  }
  function get(el: StatusEl): StatusName {
    if (!el) return 'idle';
    const v = el.getAttribute('data-state');
    return isName(v) ? v : 'idle';
  }
  function is(el: StatusEl, ...states: StatusName[]): boolean {
    return states.includes(get(el));
  }
  function isRunning(el: StatusEl): boolean { return get(el) === 'running'; }
  function isFinished(el: StatusEl): boolean { return is(el, 'done', 'error', 'cancelled'); }
  function clear(el: StatusEl): StatusEl {
    if (!el) return el;
    el.textContent = '';
    el.setAttribute('data-state', 'idle');
    return el;
  }
  Object(window).Status = { STATES, set, get, is, isRunning, isFinished, clear };
})();
