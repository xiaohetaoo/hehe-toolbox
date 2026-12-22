"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createStateMachine = createStateMachine;
function createStateMachine(spec) {
    if (!spec || !spec.states || !spec.states.length)
        throw new Error('状态机缺少状态集合');
    const states = spec.states;
    const known = new Set(states);
    if (!known.has(spec.initial))
        throw new Error('状态机初始状态未登记：' + String(spec.initial));
    for (const from of states) {
        const row = spec.transitions[from];
        if (!row)
            continue;
        for (const event of Object.keys(row)) {
            const to = row[event];
            if (to !== undefined && !known.has(to)) {
                throw new Error('状态机转移目标未登记：' + String(from) + ' --' + String(event) + '--> ' + String(to));
            }
        }
    }
    let state = spec.initial;
    let seq = 0;
    const log = [];
    function reportIllegal(from, event) {
        if (typeof spec.onIllegal !== 'function')
            return;
        try {
            spec.onIllegal({ from, event, code: 'ILLEGAL_TRANSITION' });
        }
        catch (e) { /* 日志回调不能破坏状态机 */ }
    }
    function targetOf(from, event) {
        const row = spec.transitions[from];
        if (!row)
            return undefined;
        return row[event];
    }
    function can(event) {
        return targetOf(state, event) !== undefined;
    }
    function send(event) {
        const from = state;
        const to = targetOf(from, event);
        if (to === undefined) {
            reportIllegal(from, event);
            return { ok: false, from, event, code: 'ILLEGAL_TRANSITION' };
        }
        state = to;
        seq += 1;
        const info = { from, to, event, seq };
        log.push(info);
        if (typeof spec.onTransition === 'function') {
            try {
                spec.onTransition(info);
            }
            catch (e) { /* 监听器异常不能回滚已提交的状态 */ }
        }
        return { ok: true, from, to, event };
    }
    function reset() {
        state = spec.initial;
    }
    function history() {
        return log.map((x) => ({ from: x.from, to: x.to, event: x.event, seq: x.seq }));
    }
    return { current: () => state, can, send, reset, history };
}
