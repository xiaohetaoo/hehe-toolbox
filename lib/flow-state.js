"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.FLOW_SPECS = void 0;
exports.formatIllegal = formatIllegal;
exports.createFlow = createFlow;
exports.transitionMap = transitionMap;
exports.withFlow = withFlow;
const state_machine_1 = require("./state-machine");
exports.FLOW_SPECS = {
    'card-drag': {
        states: ['idle', 'pressing', 'dragging', 'dropped', 'cancelled'],
        initial: 'idle',
        transitions: {
            idle: { press: 'pressing' },
            pressing: { start: 'dragging', release: 'idle', cancel: 'idle' },
            dragging: { drop: 'dropped', cancel: 'cancelled' },
            dropped: { settle: 'idle' },
            cancelled: { settle: 'idle' },
        },
    },
    'fs-tx': {
        states: ['pending', 'staging', 'staged', 'committing', 'committed', 'restored', 'blocked'],
        initial: 'pending',
        transitions: {
            pending: { staging: 'staging' },
            staging: { staged: 'staged', pending: 'pending' },
            staged: { committing: 'committing', restored: 'restored', blocked: 'blocked' },
            committing: { committed: 'committed', staged: 'staged' },
            committed: { restored: 'restored', staged: 'staged' },
            restored: {},
            blocked: { staged: 'staged', committed: 'committed' },
        },
    },
    'dir-move': {
        states: ['idle', 'planning', 'moving', 'rollingBack', 'done', 'failed', 'cancelled'],
        initial: 'idle',
        transitions: {
            idle: { plan: 'planning' },
            planning: { move: 'moving', fail: 'failed', cancel: 'cancelled' },
            moving: { rollback: 'rollingBack', complete: 'done', fail: 'failed' },
            rollingBack: { fail: 'failed', complete: 'done' },
            done: {},
            failed: {},
            cancelled: {},
        },
    },
    'archive-extract': {
        states: ['idle', 'validating', 'extracting', 'verifying', 'done', 'failed', 'cancelled'],
        initial: 'idle',
        transitions: {
            idle: { validate: 'validating' },
            validating: { extract: 'extracting', fail: 'failed', cancel: 'cancelled' },
            extracting: { verify: 'verifying', fail: 'failed', cancel: 'cancelled' },
            verifying: { complete: 'done', fail: 'failed' },
            done: {},
            failed: {},
            cancelled: {},
        },
    },
    'auto-update': {
        states: ['idle', 'checking', 'available', 'downloading', 'downloaded', 'error'],
        initial: 'idle',
        transitions: {
            idle: { checking: 'checking' },
            checking: { available: 'available', idle: 'idle', error: 'error' },
            available: { downloading: 'downloading', idle: 'idle', error: 'error' },
            downloading: { downloaded: 'downloaded', error: 'error' },
            downloaded: { idle: 'idle', error: 'error' },
            error: { checking: 'checking', idle: 'idle' },
        },
    },
};
function specOf(flow) {
    return exports.FLOW_SPECS[flow];
}
function formatIllegal(flow, info) {
    return '[flow:' + flow + '] 拒绝非法状态转移：' + info.from + ' --' + info.event + '--> (该事件在当前状态不可用)';
}
function createFlow(flow, opts) {
    const spec = specOf(flow);
    if (!spec)
        throw new Error('未登记的状态机链路：' + String(flow));
    const o = opts || {};
    const violations = [];
    const logger = typeof o.logger === 'function' ? o.logger : null;
    const machine = (0, state_machine_1.createStateMachine)({
        states: spec.states.slice(),
        initial: spec.initial,
        transitions: spec.transitions,
        onIllegal: (info) => {
            const entry = { flow, from: info.from, event: info.event, code: info.code };
            violations.push(entry);
            if (!o.quiet) {
                const line = formatIllegal(flow, info);
                if (logger)
                    logger(line);
                else
                    console.warn(line);
            }
        },
        onTransition: o.onTransition,
    });
    return {
        flow,
        current: machine.current,
        can: machine.can,
        dispatch: machine.send,
        reset: machine.reset,
        history: machine.history,
        violations: () => violations.slice(),
    };
}
function transitionMap(flow) {
    const spec = specOf(flow);
    const out = {};
    if (!spec)
        return out;
    for (const from of spec.states) {
        const row = spec.transitions[from] || {};
        out[from] = Object.values(row).filter((to, i, arr) => arr.indexOf(to) === i);
    }
    return out;
}
async function withFlow(flow, fn, opts) {
    const f = createFlow(flow, opts);
    try {
        return await fn(f);
    }
    catch (err) {
        if (f.can('fail'))
            f.dispatch('fail');
        throw err;
    }
}
