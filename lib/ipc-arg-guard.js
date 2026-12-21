'use strict';
/* 全通道 IPC 参数的通用守卫与形状校验（契约数据见 ipc-arg-specs.js）。
 * 锁住四件事：体积/深度/节点数上限、只接受有限数字与普通可序列化对象、
 * 拒绝原型污染键、按通道契约校验位置参数的类型与元数。 */

const { specByChannel } = require('./ipc-arg-specs');

const MAX_ARGS_TOTAL = 64 * 1024 * 1024;
const MAX_STRING = 32 * 1024 * 1024;
const MAX_ARRAY = 200000;
const MAX_DEPTH = 10;
const MAX_NODES = 500000;
const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function chargeBytes(state, n, label) {
  state.bytes += n;
  if (state.bytes > MAX_ARGS_TOTAL) throw new Error(label + ' 总体积过大');
}

function checkPrimitive(v, label, depth, state, seen) {
  const t = typeof v;
  if (t === 'string') {
    if (v.length > MAX_STRING) throw new Error(label + ' 字符串过长');
    chargeBytes(state, v.length, label);
    return true;
  }
  if (t === 'number') {
    if (!Number.isFinite(v)) throw new Error(label + ' 必须是有限数字');
    return true;
  }
  if (t === 'boolean') return true;
  if (t === 'object') return false;
  throw new Error(label + ' 类型不支持');
}

function checkBinary(v, label, state) {
  if (!ArrayBuffer.isView(v) && !(v instanceof ArrayBuffer)) return false;
  chargeBytes(state, v.byteLength || 0, label);
  return true;
}

function checkObject(v, label, depth, state, seen) {
  if (seen.has(v)) return;
  seen.add(v);
  if (Array.isArray(v)) {
    if (v.length > MAX_ARRAY) throw new Error(label + ' 项数过多');
    for (let i = 0; i < v.length; i++) checkValue(v[i], label + '[' + i + ']', depth + 1, state, seen);
    return;
  }
  const keys = Object.keys(v);
  if (keys.length > 10000) throw new Error(label + ' 字段过多');
  for (const k of keys) {
    if (BAD_KEYS.has(k)) throw new Error('参数包含非法键：' + k);
    checkValue(v[k], label + '.' + k, depth + 1, state, seen);
  }
}

function checkValue(v, label, depth, state, seen) {
  if (depth > MAX_DEPTH) throw new Error(label + ' 嵌套过深');
  if (++state.nodes > MAX_NODES) throw new Error(label + ' 结构过大');
  if (v === null || v === undefined) return;
  if (checkPrimitive(v, label, depth, state, seen)) return;
  if (checkBinary(v, label, state)) return;
  checkObject(v, label, depth, state, seen);
}

function isPlain(v) {
  if (!v || typeof v !== 'object') return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function typeOk(v, t) {
  if (t === 'x') return true;
  if (t === 'n') return typeof v === 'number' && Number.isFinite(v);
  if (t === 'o') return isPlain(v);
  const map = { s: 'string', b: 'boolean' };
  if (map[t]) return typeof v === map[t];
  if (t === 'a') return Array.isArray(v);
  return false;
}

function checkToken(tok, v, index) {
  const pos = index + 1;
  if (v === undefined || v === null) {
    if (tok.optional) return null;
    return v === undefined ? '缺少第 ' + pos + ' 个参数' : '第 ' + pos + ' 个参数不能为空';
  }
  if (tok.types.some((t) => typeOk(v, t))) return null;
  return '第 ' + pos + ' 个参数类型不符（需要 ' + tok.types.join('|') + '）';
}

function trimTrailingUndefined(list) {
  let n = list.length;
  while (n && list[n - 1] === undefined) n--;
  return list.slice(0, n);
}

/* 校验一个通道的参数列表；返回 null 表示通过，否则返回错误文案。
 * 未登记通道也走通用检查（防未来新增通道绕过），但不做形状约束。 */
function validateArgSpec(channel, args) {
  const list = Array.isArray(args) ? args : [];
  try {
    checkValue(list, '参数', 0, { bytes: 0, nodes: 0 }, new Set());
    const spec = specByChannel[channel];
    if (!spec) return null;
    const usable = trimTrailingUndefined(list);
    if (usable.length > spec.length) return '参数个数过多';
    for (let i = 0; i < spec.length; i++) {
      const err = checkToken(spec[i], usable[i], i);
      if (err) return err;
    }
    return null;
  } catch (err) {
    return (err && err.message) || '参数无效';
  }
}

module.exports = { validateArgSpec };