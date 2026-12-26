'use strict';
/* 五条高风险链路的显式状态转移表与非法转移记录。
 *
 * ============ 为什么需要 ============
 * 卡片拖拽、文件事务、目录搬家、归档解压、自动更新都曾出现「异步完成后
 * 回调晚到 / 重复取消 / 乱序事件」导致的界面或台账状态错乱。把合法转移
 * 写成表，非法事件当场拒绝并留痕，比在业务代码里散落 if 判断更容易验收。
 *
 * ============ 设计 ============
 * 复用 lib/state-machine.js 的通用引擎；本模块只维护五张表和统一日志格式。
 * 其中文件事务与自动更新在各自模块里已有运行中的转移表，这里保留同构
 * 规格用于统一校验（scripts/test-flow-state-machines.js 会对照防止漂移）。
 */
const { createStateMachine } = require('./state-machine');

const FLOW_SPECS = {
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

function formatIllegal(flow, info) {
  return '[flow:' + flow + '] 拒绝非法状态转移：' + info.from + ' --' + info.event + '--> (该事件在当前状态不可用)';
}

/**
 * 创建某条链路的状态机。
 * @param {string} flow
 * @param {{ logger?: (line: string) => void, quiet?: boolean, onTransition?: (info: any) => void }} [opts]
 */
function createFlow(flow, opts) {
  const spec = FLOW_SPECS[flow];
  if (!spec) throw new Error('未登记的状态机链路：' + String(flow));
  const o = opts || {};
  const violations = [];
  const logger = typeof o.logger === 'function' ? o.logger : null;
  const machine = createStateMachine({
    states: spec.states.slice(),
    initial: spec.initial,
    transitions: spec.transitions,
    onIllegal: (info) => {
      const entry = { flow, from: info.from, event: info.event, code: info.code };
      violations.push(entry);
      if (!o.quiet) {
        const line = formatIllegal(flow, info);
        if (logger) logger(line);
        else console.warn(line);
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

/** 把规格转成与 fs-tx / auto-update 运行表同形状的 from → targets[] 映射。 */
function transitionMap(flow) {
  const spec = FLOW_SPECS[flow];
  const out = {};
  if (!spec) return out;
  for (const from of spec.states) {
    const row = spec.transitions[from] || {};
    out[from] = Object.values(row).filter((to, i, arr) => arr.indexOf(to) === i);
  }
  return out;
}

/** 运行一步状态机流程：fn 收到 flow；抛错时自动补 fail 并原样抛出。 */
async function withFlow(flow, fn, opts) {
  const f = createFlow(flow, opts);
  try {
    return await fn(f);
  } catch (err) {
    if (f.can('fail')) f.dispatch('fail');
    throw err;
  }
}

module.exports = { FLOW_SPECS, createFlow, withFlow, transitionMap, formatIllegal };