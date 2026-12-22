"use strict";
/* 全通道 IPC 参数的通用守卫与形状校验（契约数据见 ipc-arg-specs.ts）。 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.validateArgSpec = validateArgSpec;
const ipc_arg_specs_1 = require("./ipc-arg-specs");
const MAX_ARGS_TOTAL = 64 * 1024 * 1024;
const MAX_STRING = 32 * 1024 * 1024;
const MAX_ARRAY = 200000;
const MAX_DEPTH = 10;
const MAX_NODES = 500000;
const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
function chargeBytes(state, n, label) {
    state.bytes += n;
    if (state.bytes > MAX_ARGS_TOTAL)
        throw new Error(label + ' 总体积过大');
}
function checkPrimitive(v, label, _depth, state, _seen) {
    const t = typeof v;
    if (t === 'string') {
        const s = v;
        if (s.length > MAX_STRING)
            throw new Error(label + ' 字符串过长');
        chargeBytes(state, s.length, label);
        return true;
    }
    if (t === 'number') {
        if (!Number.isFinite(v))
            throw new Error(label + ' 必须是有限数字');
        return true;
    }
    if (t === 'boolean')
        return true;
    if (t === 'object')
        return false;
    throw new Error(label + ' 类型不支持');
}
function checkBinary(v, label, state) {
    if (!ArrayBuffer.isView(v) && !(v instanceof ArrayBuffer))
        return false;
    chargeBytes(state, v.byteLength || 0, label);
    return true;
}
function checkValue(v, label, depth, state, seen) {
    if (depth > MAX_DEPTH)
        throw new Error(label + ' 嵌套过深');
    if (++state.nodes > MAX_NODES)
        throw new Error(label + ' 结构过大');
    if (v === null || v === undefined)
        return;
    if (checkPrimitive(v, label, depth, state, seen))
        return;
    if (checkBinary(v, label, state))
        return;
    checkObject(v, label, depth, state, seen);
}
function checkObject(v, label, depth, state, seen) {
    if (seen.has(v))
        return;
    seen.add(v);
    if (Array.isArray(v)) {
        if (v.length > MAX_ARRAY)
            throw new Error(label + ' 项数过多');
        for (let i = 0; i < v.length; i++)
            checkValue(v[i], label + '[' + i + ']', depth + 1, state, seen);
        return;
    }
    const rec = v;
    const keys = Object.keys(rec);
    if (keys.length > 10000)
        throw new Error(label + ' 字段过多');
    for (const k of keys) {
        if (BAD_KEYS.has(k))
            throw new Error('参数包含非法键：' + k);
        checkValue(rec[k], label + '.' + k, depth + 1, state, seen);
    }
}
function isPlain(v) {
    if (!v || typeof v !== 'object')
        return false;
    const proto = Object.getPrototypeOf(v);
    return proto === Object.prototype || proto === null;
}
function typeOk(v, t) {
    if (t === 'x')
        return true;
    if (t === 'n')
        return typeof v === 'number' && Number.isFinite(v);
    if (t === 'o')
        return isPlain(v);
    const map = { s: 'string', b: 'boolean' };
    if (map[t])
        return typeof v === map[t];
    if (t === 'a')
        return Array.isArray(v);
    return false;
}
function checkToken(tok, v, index) {
    const pos = index + 1;
    if (v === undefined || v === null) {
        if (tok.optional)
            return null;
        return v === undefined ? '缺少第 ' + pos + ' 个参数' : '第 ' + pos + ' 个参数不能为空';
    }
    if (tok.types.some((t) => typeOk(v, t)))
        return null;
    return '第 ' + pos + ' 个参数类型不符（需要 ' + tok.types.join('|') + '）';
}
function trimTrailingUndefined(list) {
    let n = list.length;
    while (n && list[n - 1] === undefined)
        n--;
    return list.slice(0, n);
}
function errMessage(err) {
    if (err && typeof err === 'object' && 'message' in err) {
        const m = err.message;
        if (m)
            return String(m);
    }
    return '参数无效';
}
function validateArgSpec(channel, args) {
    const list = Array.isArray(args) ? args : [];
    try {
        checkValue(list, '参数', 0, { bytes: 0, nodes: 0 }, new Set());
        const spec = ipc_arg_specs_1.specByChannel[channel];
        if (!spec)
            return null;
        const usable = trimTrailingUndefined(list);
        if (usable.length > spec.length)
            return '参数个数过多';
        for (let i = 0; i < spec.length; i++) {
            const slot = spec[i];
            if (!slot)
                continue;
            const err = checkToken(slot, usable[i], i);
            if (err)
                return err;
        }
        return null;
    }
    catch (err) {
        return errMessage(err);
    }
}
