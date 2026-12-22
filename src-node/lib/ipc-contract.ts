/* IPC 端到端契约的单一登记处：通道、参数规格、返回结构、事件载荷与错误码。
 * 通道名来自 channels.ts，参数形状来自 ipc-arg-specs.ts，错误目录来自 ipc-errors.ts；
 * 本模块只补充返回值与事件载荷的运行时形状，并把它们汇成一份可供主进程、
 * preload 与契约测试共同引用的注册表。 */

import { CHANNELS, EVENTS, PUSH_ONLY, flatten } from './channels';
import { specByChannel } from './ipc-arg-specs';
import { IPC_ERROR_CODES } from './ipc-errors';

export type ValueSpec =
  | 'x' | 's' | 'n' | 'b' | 'o' | 'a' | 'null'
  | { keys?: Record<string, ValueSpec>; optional?: Record<string, ValueSpec> };

export interface ValidationResult {
  ok: boolean;
  error?: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

type ValueChecker = (value: unknown, label: string) => string | null;

const SIMPLE_CHECKS: Record<string, ValueChecker> = {
  x: () => null,
  null: (v, label) => (v === null ? null : label + ' 必须是 null'),
  s: (v, label) => (typeof v === 'string' ? null : label + ' 必须是字符串'),
  n: (v, label) => (typeof v === 'number' && Number.isFinite(v) ? null : label + ' 必须是有限数字'),
  b: (v, label) => (typeof v === 'boolean' ? null : label + ' 必须是布尔值'),
  a: (v, label) => (Array.isArray(v) ? null : label + ' 必须是数组'),
  o: (v, label) => (isPlainObject(v) ? null : label + ' 必须是对象'),
};

function validateObjectSpec(
  spec: { keys?: Record<string, ValueSpec>; optional?: Record<string, ValueSpec> },
  value: unknown,
  label: string
): string | null {
  if (!isPlainObject(value)) return label + ' 必须是对象';
  for (const [key, child] of Object.entries(spec.keys || {})) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) return label + ' 缺少字段 ' + key;
    const err = validateValueSpec(child, value[key], label + '.' + key);
    if (err) return err;
  }
  for (const [key, child] of Object.entries(spec.optional || {})) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
    const err = validateValueSpec(child, value[key], label + '.' + key);
    if (err) return err;
  }
  return null;
}

/** 校验一个值是否符合契约描述；通过返回 null，失败返回中文原因。 */
export function validateValueSpec(spec: ValueSpec, value: unknown, label = '返回值'): string | null {
  if (typeof spec === 'string') {
    const check = SIMPLE_CHECKS[spec];
    return check ? check(value, label) : null;
  }
  return validateObjectSpec(spec, value, label);
}

/* 已明确校验返回结构的通道。未登记的通道保持透明（'x' 语义），
 * 新通道接入时应优先在这里补一行，避免返回值漂移无人发现。 */
export const RESULT_SPECS: Record<string, ValueSpec> = {
  [CHANNELS.APP.GET_INFO]: { keys: { appVersion: 's', platform: 's' } },
  [CHANNELS.APP.GET_AUTOSTART]: 'b',
  [CHANNELS.STORE.SET]: 'b',
  [CHANNELS.CLIP.READ_TEXT]: 's',
  [CHANNELS.FS.READ_TEXT]: { keys: { content: 's', size: 'n', encoding: 's' } },
  [CHANNELS.FS.WRITE_TEXT]: 'b',
  [CHANNELS.FS.EXISTS]: 'b',
  [CHANNELS.DIR_MOVE.PRECHECK]: 'o',
  [CHANNELS.BOOT.SNAPSHOT]: 'o',
  [CHANNELS.FFMPEG.STATUS]: 'o',
  [CHANNELS.SUPER.DETECT]: { keys: { detected: 'x' } },
};

export function validateResult(channel: string, value: unknown): ValidationResult {
  const spec = RESULT_SPECS[channel];
  if (!spec) return { ok: true };
  const error = validateValueSpec(spec, value, '返回结构');
  return error ? { ok: false, error } : { ok: true };
}

/* 推送事件的载荷契约。主进程 send、preload 的 on 包装与契约测试共用这一份；
 * 普通对象/字符串等明确的载荷先收紧，其余以 'x' 保持兼容。 */
export const EVENT_PAYLOAD_SPECS: Record<string, ValueSpec> = {
  [EVENTS.JOB.PROGRESS]: 'o',
  [EVENTS.JOB.STREAM]: 'o',
  [EVENTS.JOB.EXIT]: 'o',
  [EVENTS.SYS.STATS]: 'o',
  [EVENTS.SNIP.OCR]: 's',
  [EVENTS.SNIP.REGION]: 'x',
  [EVENTS.APP.OPEN_TOOL]: 's',
  [EVENTS.APP.ALREADY_RUNNING]: 'x',
  [EVENTS.APP.UI_PREFS_CHANGED]: { keys: { lang: 's', accent: 's', theme: 's' } },
  [EVENTS.APP.STORE_FAIL]: 'o',
  [EVENTS.SCHED.FIRE]: 'o',
  [EVENTS.SCHED.ONCE_FIRED]: 'o',
  [EVENTS.TRAY.ERR]: 's',
  [EVENTS.SERVER.LOG]: { keys: { time: 'n', text: 's' } },
  [EVENTS.WIN.MAXIMIZED]: 'x',
  [EVENTS.HOTKEY.PRESSED]: 'x',
  [EVENTS.SETTINGS.THEME_CHANGED]: 'b',
  [EVENTS.UPDATE.AVAILABLE]: 'o',
  [EVENTS.UPDATE.AUTO_STATE_PUSH]: 'o',
  [EVENTS.SUPER.INSTALL_PROGRESS]: 'o',
  [EVENTS.AUX.ACCENT]: 's',
  [EVENTS.SPLASH.STEP]: 'x',
  [EVENTS.SPLASH.DONE]: 'o',
};

export function validateEventPayload(event: string, payload: unknown): ValidationResult {
  const spec = EVENT_PAYLOAD_SPECS[event];
  if (!spec) return { ok: false, error: '未登记的推送事件：' + event };
  const error = validateValueSpec(spec, payload, '事件载荷');
  return error ? { ok: false, error } : { ok: true };
}

export const IPC_CONTRACT = Object.freeze({
  channels: CHANNELS,
  events: EVENTS,
  pushOnly: PUSH_ONLY,
  argSpecs: specByChannel,
  resultSpecs: RESULT_SPECS,
  eventPayloadSpecs: EVENT_PAYLOAD_SPECS,
  errorCodes: IPC_ERROR_CODES,
});

export function listRegisteredChannels(): string[] {
  return Object.values(flatten(CHANNELS));
}

export function listRegisteredEvents(): string[] {
  return Object.values(flatten(EVENTS));
}