/**
 * 纯状态机：用显式状态集合 + 转移表约束流程，不依赖 Electron、文件系统或全局状态。
 * 非法转移不改变当前状态，返回稳定错误码并触发 onIllegal 记录，供诊断日志或测试观察。
 */
export interface TransitionInfo<S extends string, E extends string> {
  from: S;
  to: S;
  event: E;
  seq: number;
}

export interface IllegalTransitionInfo<S extends string, E extends string> {
  from: S;
  event: E;
  code: 'ILLEGAL_TRANSITION';
}

export interface StateMachineSpec<S extends string, E extends string> {
  initial: S;
  states: readonly S[];
  transitions: Partial<Record<S, Partial<Record<E, S>>>>;
  onTransition?: (info: TransitionInfo<S, E>) => void;
  onIllegal?: (info: IllegalTransitionInfo<S, E>) => void;
}

export type SendResult<S extends string, E extends string> =
  | { ok: true; from: S; to: S; event: E }
  | { ok: false; from: S; event: E; code: 'ILLEGAL_TRANSITION' };

export interface StateMachine<S extends string, E extends string> {
  current(): S;
  can(event: E): boolean;
  send(event: E): SendResult<S, E>;
  reset(): void;
  history(): TransitionInfo<S, E>[];
}

export function createStateMachine<S extends string, E extends string>(spec: StateMachineSpec<S, E>): StateMachine<S, E> {
  if (!spec || !spec.states || !spec.states.length) throw new Error('状态机缺少状态集合');
  const states: readonly S[] = spec.states;
  const known = new Set<S>(states);
  if (!known.has(spec.initial)) throw new Error('状态机初始状态未登记：' + String(spec.initial));
  for (const from of states) {
    const row = spec.transitions[from];
    if (!row) continue;
    for (const event of Object.keys(row) as E[]) {
      const to = row[event];
      if (to !== undefined && !known.has(to)) {
        throw new Error('状态机转移目标未登记：' + String(from) + ' --' + String(event) + '--> ' + String(to));
      }
    }
  }
  let state: S = spec.initial;
  let seq = 0;
  const log: TransitionInfo<S, E>[] = [];

  function reportIllegal(from: S, event: E): void {
    if (typeof spec.onIllegal !== 'function') return;
    try { spec.onIllegal({ from, event, code: 'ILLEGAL_TRANSITION' }); } catch (e) { /* 日志回调不能破坏状态机 */ }
  }

  function targetOf(from: S, event: E): S | undefined {
    const row = spec.transitions[from];
    if (!row) return undefined;
    return row[event];
  }

  function can(event: E): boolean {
    return targetOf(state, event) !== undefined;
  }

  function send(event: E): SendResult<S, E> {
    const from = state;
    const to = targetOf(from, event);
    if (to === undefined) {
      reportIllegal(from, event);
      return { ok: false, from, event, code: 'ILLEGAL_TRANSITION' };
    }
    state = to;
    seq += 1;
    const info: TransitionInfo<S, E> = { from, to, event, seq };
    log.push(info);
    if (typeof spec.onTransition === 'function') {
      try { spec.onTransition(info); } catch (e) { /* 监听器异常不能回滚已提交的状态 */ }
    }
    return { ok: true, from, to, event };
  }

  function reset(): void {
    state = spec.initial;
  }

  function history(): TransitionInfo<S, E>[] {
    return log.map((x) => ({ from: x.from, to: x.to, event: x.event, seq: x.seq }));
  }

  return { current: () => state, can, send, reset, history };
}