"use strict";
/* 高危 IPC 通道的统一参数校验：显式 schema + 全通道形状契约。 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.SCHEMAS = exports.POWER_ACTIONS = void 0;
exports.validateArgs = validateArgs;
const ipc_arg_guard_1 = require("./ipc-arg-guard");
const MAX_PATH_LEN = 32767;
const MAX_CONTENT_LEN = 4 * 1024 * 1024;
const MAX_LIST = 10000;
const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
exports.POWER_ACTIONS = ['lock', 'sleep', 'hibernate', 'restart', 'shutdown'];
function fail(message) {
    throw Object.assign(new Error(message), { code: 'BAD_ARGS' });
}
function reqStr(v, label, opts = {}) {
    const max = opts.max || MAX_PATH_LEN;
    if (typeof v !== 'string')
        fail(label + ' 必须是字符串');
    if (v.length > max)
        fail(label + ' 过长（上限 ' + max + ' 字符）');
    if (v.includes('\0'))
        fail(label + ' 不能包含空字符');
    if (!opts.allowEmpty && !v.trim())
        fail(label + ' 不能为空');
    if (opts.noNewline && /[\r\n]/.test(v))
        fail(label + ' 不能包含换行');
    return v;
}
function isPlainObject(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v))
        return false;
    const proto = Object.getPrototypeOf(v);
    return proto === Object.prototype || proto === null;
}
function checkKeys(v, depth) {
    if (depth > 8)
        fail('参数嵌套过深');
    if (Array.isArray(v)) {
        for (const x of v)
            checkKeys(x, depth + 1);
        return;
    }
    if (!v || typeof v !== 'object')
        return;
    const rec = v;
    for (const k of Object.keys(rec)) {
        if (BAD_KEYS.has(k))
            fail('参数包含非法键：' + k);
        checkKeys(rec[k], depth + 1);
    }
}
function reqObj(v, label) {
    if (!isPlainObject(v))
        fail(label + ' 必须是对象');
    return v;
}
function rejectUnknownKeys(o, allowed, label) {
    const allow = new Set(allowed);
    for (const k of Object.keys(o)) {
        if (!allow.has(k))
            fail(label + ' 包含未知字段：' + k);
    }
}
function optObj(v, label) {
    if (v === undefined)
        return undefined;
    return reqObj(v, label);
}
function optBool(v, label) {
    if (v !== undefined && typeof v !== 'boolean')
        fail(label + ' 必须是布尔值');
    return v;
}
function reqBool(v, label) {
    if (typeof v !== 'boolean')
        fail(label + ' 必须是布尔值');
    return v;
}
function reqList(v, label, opts = {}) {
    if (!Array.isArray(v))
        fail(label + ' 必须是数组');
    if (v.length > (opts.max || MAX_LIST))
        fail(label + ' 项数过多');
    for (let i = 0; i < v.length; i++)
        reqStr(v[i], label + '[' + i + ']', opts);
    return v;
}
function scalarOrList(v, label, opts = {}) {
    if (typeof v === 'string') {
        reqStr(v, label, opts);
        return;
    }
    reqList(v, label, opts);
}
function pidValue(v, label) {
    const n = typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : v;
    if (typeof n !== 'number' || !Number.isInteger(n) || n <= 0) {
        fail(label + ' 必须是正整数');
    }
}
function autostartItem(v, label) {
    const it = reqObj(v, label);
    reqStr(it.key, label + '.key', { max: 512 });
    reqStr(it.name, label + '.name', { max: 1024, noNewline: true });
}
function unlockPayload(v) {
    const o = reqObj(v, '参数');
    rejectUnknownKeys(o, ['paths', 'path', 'pids'], '参数');
    if (o.paths !== undefined)
        reqList(o.paths, 'paths');
    if (o.path !== undefined)
        reqStr(o.path, 'path');
    if (o.pids === undefined)
        fail('pids 必须是数组');
    if (!Array.isArray(o.pids))
        fail('pids 必须是数组');
    if (o.pids.length > 1000)
        fail('pids 项数过多');
    for (let i = 0; i < o.pids.length; i++)
        pidValue(o.pids[i], 'pids[' + i + ']');
}
exports.SCHEMAS = {
    'fs:delete': (a) => {
        reqStr(a[0], '路径');
        optBool(a[1], 'recursive');
    },
    'fs:delete-empty': (a) => {
        reqList(a[0], '目录列表', { max: 5000 });
    },
    'fs:rename': (a) => {
        reqStr(a[0], '源路径');
        reqStr(a[1], '目标路径');
        optBool(a[2], 'overwrite');
    },
    'clip:remove-images': (a) => {
        scalarOrList(a[0], '图片路径列表');
    },
    'fs:clean-junk': (a) => {
        reqList(a[0], '清理目标', { max: 50000 });
        optBool(a[1], 'keepRoot');
    },
    'sys:recycle-empty': (a) => {
        if (a.length)
            fail('该操作不接受参数');
    },
    'proc:kill': (a) => {
        pidValue(a[0], '进程 ID');
    },
    'file:unlock': (a) => {
        unlockPayload(a[0]);
    },
    'svc:action': (a) => {
        reqStr(a[0], '服务名', { max: 512, noNewline: true });
        if (a[1] !== 'start' && a[1] !== 'stop')
            fail('不支持的操作');
    },
    'hosts:write': (a) => {
        reqStr(a[0], 'hosts 内容', { max: MAX_CONTENT_LEN, allowEmpty: true });
    },
    'hosts:restore': (a) => {
        reqStr(a[0], '备份路径');
    },
    'autostart:delete': (a) => {
        autostartItem(a[0], '自启项');
        optBool(a[1], 'permanent');
    },
    'autostart:enable': (a) => {
        autostartItem(a[0], '自启项');
    },
    'ctxmenu:classic': (a) => {
        reqBool(a[0], 'on');
        optBool(a[1], 'restart');
    },
    'ctxmenu:toggle': (a) => {
        const it = reqObj(a[0], '菜单项');
        reqStr(it.keyPath, '菜单项.keyPath', { max: 1024 });
        optBool(a[1], 'disable');
    },
    'link:remove': (a) => {
        scalarOrList(a[0], '链接路径列表');
        const o = optObj(a[1], '选项');
        if (o) {
            rejectUnknownKeys(o, ['dryRun'], '选项');
            optBool(o.dryRun, 'dryRun');
        }
    },
    'dir:move': (a) => {
        const o = reqObj(a[0], '搬家参数');
        rejectUnknownKeys(o, ['src', 'dst', 'jobId'], '搬家参数');
        reqStr(o.src, 'src');
        reqStr(o.dst, 'dst');
        if (o.jobId !== undefined && typeof o.jobId !== 'string' && typeof o.jobId !== 'number') {
            fail('jobId 必须是字符串或数字');
        }
    },
    'acl:repair': (a) => {
        const o = reqObj(a[0], '修复参数');
        rejectUnknownKeys(o, ['target', 'recursive'], '修复参数');
        reqStr(o.target, 'target');
        optBool(o.recursive, 'recursive');
    },
    'sys:restore-delete': (a) => {
        if (a[0] !== 'all' && a[0] !== 'oldest')
            fail('mode 只允许 all 或 oldest');
    },
    'sys:power': (a) => {
        if (!exports.POWER_ACTIONS.includes(String(a[0])))
            fail('不支持的电源操作');
    },
};
function errMessage(err) {
    if (err && typeof err === 'object' && 'message' in err) {
        const m = err.message;
        if (m)
            return String(m);
    }
    return '参数无效';
}
function validateArgs(channel, args) {
    const list = Array.isArray(args) ? args : [];
    const schema = exports.SCHEMAS[channel];
    if (schema) {
        try {
            checkKeys(list, 0);
            schema(list);
        }
        catch (err) {
            return { ok: false, code: 'BAD_ARGS', error: errMessage(err) };
        }
    }
    const shapeErr = (0, ipc_arg_guard_1.validateArgSpec)(channel, list);
    if (shapeErr)
        return { ok: false, code: 'BAD_ARGS', error: shapeErr };
    return { ok: true };
}
