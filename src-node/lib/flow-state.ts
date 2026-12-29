import {
  createStateMachine,
  type IllegalTransitionInfo,
  type SendResult,
  type TransitionInfo,
} from './state-machine';

export type FlowName = 'card-drag' | 'fs-tx' | 'dir-move' | 'archive-extract' | 'auto-update';

export interface FlowSpec {
  states: readonly string[];
  initial: string;
  transitions: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

export interface FlowViolation {
  flow: string;
  from: string;
  event: string;
  code: 'ILLEGAL_TRANSITION';
}

export interface FlowOptions {
  logger?: (line: string) => void;
  quiet?: boolean;
  onTransition?: (info: TransitionInfo<string, string>) => void;
}

export interface Flow {
  flow: string;
  current: () => string;
  can: (event: string) => boolean;
  dispatch: (event: string) => SendResult<string, string>;
  reset: () => void;
  history: () => TransitionInfo<string, string>[];
  violations: () => FlowViolation[];
}

export const FLOW_SPECS: Record<FlowName, FlowSpec> = {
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

function specOf(flow: string): FlowSpec | undefined {
  return (FLOW_SPECS as Record<string, FlowSpec | undefined>)[flow];
}

export function formatIllegal(flow: string, info: { from: string; event: string }): string {
  return '[flow:' + flow + '] 拒绝非法状态转移：' + info.from + ' --' + info.event + '--> (该事件在当前状态不可用)';
}

export function createFlow(flow: FlowName | string, opts?: FlowOptions): Flow {
  const spec = specOf(flow);
  if (!spec) throw new Error('未登记的状态机链路：' + String(flow));
  const o: FlowOptions = opts || {};
  const violations: FlowViolation[] = [];
  const logger = typeof o.logger === 'function' ? o.logger : null;
  const machine = createStateMachine<string, string>({
    states: spec.states.slice(),
    initial: spec.initial,
    transitions: spec.transitions as Readonly<Record<string, Readonly<Record<string, string>>>>,
    onIllegal: (info: IllegalTransitionInfo<string, string>) => {
      const entry: FlowViolation = { flow, from: info.from, event: info.event, code: info.code };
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

export function transitionMap(flow: string): Record<string, string[]> {
  const spec = specOf(flow);
  const out: Record<string, string[]> = {};
  if (!spec) return out;
  for (const from of spec.states) {
    const row = spec.transitions[from] || {};
    out[from] = Object.values(row).filter((to, i, arr) => arr.indexOf(to) === i);
  }
  return out;
}

export async function withFlow<T>(
  flow: FlowName | string,
  fn: (state: Flow) => T | Promise<T>,
  opts?: FlowOptions,
): Promise<T> {
  const f = createFlow(flow, opts);
  try {
    return await fn(f);
  } catch (err) {
    if (f.can('fail')) f.dispatch('fail');
    throw err;
  }
}