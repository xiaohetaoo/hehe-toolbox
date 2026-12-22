"use strict";
/* IPC 端到端契约的单一登记处：通道、参数规格、返回结构、事件载荷与错误码。
 * 通道名来自 channels.ts，参数形状来自 ipc-arg-specs.ts，错误目录来自 ipc-errors.ts；
 * 本模块只补充返回值与事件载荷的运行时形状，并把它们汇成一份可供主进程、
 * preload 与契约测试共同引用的注册表。 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.IPC_CONTRACT = exports.EVENT_PAYLOAD_SPECS = exports.RESULT_SPECS = void 0;
exports.validateValueSpec = validateValueSpec;
exports.validateResult = validateResult;
exports.validateEventPayload = validateEventPayload;
exports.listRegisteredChannels = listRegisteredChannels;
exports.listRegisteredEvents = listRegisteredEvents;
const channels_1 = require("./channels");
const ipc_arg_specs_1 = require("./ipc-arg-specs");
const ipc_errors_1 = require("./ipc-errors");
function isPlainObject(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}
const SIMPLE_CHECKS = {
    x: () => null,
    null: (v, label) => (v === null ? null : label + ' 必须是 null'),
    s: (v, label) => (typeof v === 'string' ? null : label + ' 必须是字符串'),
    n: (v, label) => (typeof v === 'number' && Number.isFinite(v) ? null : label + ' 必须是有限数字'),
    b: (v, label) => (typeof v === 'boolean' ? null : label + ' 必须是布尔值'),
    a: (v, label) => (Array.isArray(v) ? null : label + ' 必须是数组'),
    o: (v, label) => (isPlainObject(v) ? null : label + ' 必须是对象'),
};
function validateObjectSpec(spec, value, label) {
    if (!isPlainObject(value))
        return label + ' 必须是对象';
    for (const [key, child] of Object.entries(spec.keys || {})) {
        if (!Object.prototype.hasOwnProperty.call(value, key))
            return label + ' 缺少字段 ' + key;
        const err = validateValueSpec(child, value[key], label + '.' + key);
        if (err)
            return err;
    }
    for (const [key, child] of Object.entries(spec.optional || {})) {
        if (!Object.prototype.hasOwnProperty.call(value, key))
            continue;
        const err = validateValueSpec(child, value[key], label + '.' + key);
        if (err)
            return err;
    }
    return null;
}
/** 校验一个值是否符合契约描述；通过返回 null，失败返回中文原因。 */
function validateValueSpec(spec, value, label = '返回值') {
    if (typeof spec === 'string') {
        const check = SIMPLE_CHECKS[spec];
        return check ? check(value, label) : null;
    }
    return validateObjectSpec(spec, value, label);
}
/* 已明确校验返回结构的通道。未登记的通道保持透明（'x' 语义），
 * 新通道接入时应优先在这里补一行，避免返回值漂移无人发现。 */
exports.RESULT_SPECS = {
    [channels_1.CHANNELS.APP.GET_INFO]: { keys: { appVersion: 's', platform: 's' } },
    [channels_1.CHANNELS.APP.GET_AUTOSTART]: 'b',
    [channels_1.CHANNELS.STORE.SET]: 'b',
    [channels_1.CHANNELS.CLIP.READ_TEXT]: 's',
    [channels_1.CHANNELS.FS.READ_TEXT]: { keys: { content: 's', size: 'n', encoding: 's' } },
    [channels_1.CHANNELS.FS.WRITE_TEXT]: 'b',
    [channels_1.CHANNELS.FS.EXISTS]: 'b',
    [channels_1.CHANNELS.DIR_MOVE.PRECHECK]: 'o',
    [channels_1.CHANNELS.BOOT.SNAPSHOT]: 'o',
    [channels_1.CHANNELS.FFMPEG.STATUS]: 'o',
    [channels_1.CHANNELS.SUPER.DETECT]: { keys: { detected: 'x' } },
};
function validateResult(channel, value) {
    const spec = exports.RESULT_SPECS[channel];
    if (!spec)
        return { ok: true };
    const error = validateValueSpec(spec, value, '返回结构');
    return error ? { ok: false, error } : { ok: true };
}
/* 推送事件的载荷契约。主进程 send、preload 的 on 包装与契约测试共用这一份；
 * 普通对象/字符串等明确的载荷先收紧，其余以 'x' 保持兼容。 */
exports.EVENT_PAYLOAD_SPECS = {
    [channels_1.EVENTS.JOB.PROGRESS]: 'o',
    [channels_1.EVENTS.JOB.STREAM]: 'o',
    [channels_1.EVENTS.JOB.EXIT]: 'o',
    [channels_1.EVENTS.SYS.STATS]: 'o',
    [channels_1.EVENTS.SNIP.OCR]: 's',
    [channels_1.EVENTS.SNIP.REGION]: 'x',
    [channels_1.EVENTS.APP.OPEN_TOOL]: 's',
    [channels_1.EVENTS.APP.ALREADY_RUNNING]: 'x',
    [channels_1.EVENTS.APP.UI_PREFS_CHANGED]: { keys: { lang: 's', accent: 's', theme: 's' } },
    [channels_1.EVENTS.APP.STORE_FAIL]: 'o',
    [channels_1.EVENTS.SCHED.FIRE]: 'o',
    [channels_1.EVENTS.SCHED.ONCE_FIRED]: 'o',
    [channels_1.EVENTS.TRAY.ERR]: 's',
    [channels_1.EVENTS.SERVER.LOG]: { keys: { time: 'n', text: 's' } },
    [channels_1.EVENTS.WIN.MAXIMIZED]: 'x',
    [channels_1.EVENTS.HOTKEY.PRESSED]: 'x',
    [channels_1.EVENTS.SETTINGS.THEME_CHANGED]: 'b',
    [channels_1.EVENTS.UPDATE.AVAILABLE]: 'o',
    [channels_1.EVENTS.UPDATE.AUTO_STATE_PUSH]: 'o',
    [channels_1.EVENTS.SUPER.INSTALL_PROGRESS]: 'o',
    [channels_1.EVENTS.AUX.ACCENT]: 's',
    [channels_1.EVENTS.SPLASH.STEP]: 'x',
    [channels_1.EVENTS.SPLASH.DONE]: 'o',
};
function validateEventPayload(event, payload) {
    const spec = exports.EVENT_PAYLOAD_SPECS[event];
    if (!spec)
        return { ok: false, error: '未登记的推送事件：' + event };
    const error = validateValueSpec(spec, payload, '事件载荷');
    return error ? { ok: false, error } : { ok: true };
}
exports.IPC_CONTRACT = Object.freeze({
    channels: channels_1.CHANNELS,
    events: channels_1.EVENTS,
    pushOnly: channels_1.PUSH_ONLY,
    argSpecs: ipc_arg_specs_1.specByChannel,
    resultSpecs: exports.RESULT_SPECS,
    eventPayloadSpecs: exports.EVENT_PAYLOAD_SPECS,
    errorCodes: ipc_errors_1.IPC_ERROR_CODES,
});
function listRegisteredChannels() {
    return Object.values((0, channels_1.flatten)(channels_1.CHANNELS));
}
function listRegisteredEvents() {
    return Object.values((0, channels_1.flatten)(channels_1.EVENTS));
}
