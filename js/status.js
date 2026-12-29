/* 状态行的语义状态（渲染层，TypeScript 源）。 */
(function () {
    'use strict';
    const STATES = ['idle', 'running', 'done', 'error', 'cancelled', 'left'];
    const isName = (v) => !!v && STATES.includes(v);
    function set(el, state, text) {
        if (!el)
            return el;
        el.setAttribute('data-state', isName(state) ? state : 'idle');
        if (text !== undefined)
            el.textContent = text;
        return el;
    }
    function get(el) {
        if (!el)
            return 'idle';
        const v = el.getAttribute('data-state');
        return isName(v) ? v : 'idle';
    }
    function is(el, ...states) {
        return states.includes(get(el));
    }
    function isRunning(el) { return get(el) === 'running'; }
    function isFinished(el) { return is(el, 'done', 'error', 'cancelled'); }
    function clear(el) {
        if (!el)
            return el;
        el.textContent = '';
        el.setAttribute('data-state', 'idle');
        return el;
    }
    Object(window).Status = { STATES, set, get, is, isRunning, isFinished, clear };
})();
