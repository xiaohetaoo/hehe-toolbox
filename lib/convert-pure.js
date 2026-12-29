'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["ConvertPure"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.CALC_VAL_MAX = exports.CALC_EXPR_MAX = exports.CALC_HISTORY_MAX = exports.CALC_HISTORY_KEY = exports.UNIT_CATS = void 0;
  exports.radixValueOf = radixValueOf;
  exports.radixValues = radixValues;
  exports.formatDateParts = formatDateParts;
  exports.formatDateInput = formatDateInput;
  exports.formatLocalDateTime = formatLocalDateTime;
  exports.formatUtcDateTime = formatUtcDateTime;
  exports.timezoneOffsetText = timezoneOffsetText;
  exports.resolveTimestamp = resolveTimestamp;
  exports.formatRelativeSeconds = formatRelativeSeconds;
  exports.parseTimestampInput = parseTimestampInput;
  exports.dateInputToTimestamp = dateInputToTimestamp;
  exports.tempConvert = tempConvert;
  exports.convertUnit = convertUnit;
  exports.formatUnitValue = formatUnitValue;
  exports.sanitizeCalcHistory = sanitizeCalcHistory;
  exports.formatCalcValue = formatCalcValue;
  function assertRadixRaw(raw, from, invalidMessage) {
      if (!raw || !/^[0-9a-fA-F]+$/.test(raw))
          throw new Error(invalidMessage);
      const baseOk = from === 2 ? /^[01]+$/ : from === 8 ? /^[0-7]+$/ : from === 10 ? /^[0-9]+$/ : /^[0-9a-fA-F]+$/;
      if (!baseOk.test(raw))
          throw new Error(invalidMessage);
  }
  function radixValueOf(val, from, invalidMessage) {
      const msg = invalidMessage || '包含非法字符';
      const neg = val.startsWith('-');
      let raw = neg ? val.slice(1) : val;
      const prefix = from === 16 ? /^0x/i : from === 8 ? /^0o/i : from === 2 ? /^0b/i : null;
      if (prefix && prefix.test(raw))
          raw = raw.slice(2);
      assertRadixRaw(raw, from, msg);
      const abs = BigInt((from === 16 ? '0x' : from === 8 ? '0o' : from === 2 ? '0b' : '') + raw);
      return neg ? -abs : abs;
  }
  function radixValues(val, from, invalidMessage) {
      const big = radixValueOf(val, from, invalidMessage);
      return {
          dec: big.toString(10),
          bin: big.toString(2),
          oct: big.toString(8),
          hex: big.toString(16).toUpperCase(),
      };
  }
  function p2(n) {
      return String(n).padStart(2, '0');
  }
  function formatDateParts(date, useUTC) {
      if (useUTC) {
          return `${date.getUTCFullYear()}-${p2(date.getUTCMonth() + 1)}-${p2(date.getUTCDate())} ${p2(date.getUTCHours())}:${p2(date.getUTCMinutes())}:${p2(date.getUTCSeconds())}`;
      }
      return `${date.getFullYear()}-${p2(date.getMonth() + 1)}-${p2(date.getDate())} ${p2(date.getHours())}:${p2(date.getMinutes())}:${p2(date.getSeconds())}`;
  }
  function formatDateInput(date, utc) {
      if (utc) {
          return `${date.getUTCFullYear()}-${p2(date.getUTCMonth() + 1)}-${p2(date.getUTCDate())}T${p2(date.getUTCHours())}:${p2(date.getUTCMinutes())}:${p2(date.getUTCSeconds())}`;
      }
      return `${date.getFullYear()}-${p2(date.getMonth() + 1)}-${p2(date.getDate())}T${p2(date.getHours())}:${p2(date.getMinutes())}:${p2(date.getSeconds())}`;
  }
  function formatLocalDateTime(date) {
      return `${date.getFullYear()}-${p2(date.getMonth() + 1)}-${p2(date.getDate())} ${p2(date.getHours())}:${p2(date.getMinutes())}:${p2(date.getSeconds())}`;
  }
  function formatUtcDateTime(date) {
      return date.toISOString().replace('T', ' ').replace('Z', '');
  }
  function timezoneOffsetText(date) {
      const offMin = -date.getTimezoneOffset();
      const offAbs = Math.abs(offMin);
      return `UTC${offMin >= 0 ? '+' : '-'}${p2(Math.floor(offAbs / 60))}:${p2(offAbs % 60)}`;
  }
  function resolveTimestamp(ms, nowMs) {
      const d = new Date(ms);
      if (Number.isNaN(d.getTime()))
          return null;
      return {
          localText: formatLocalDateTime(d),
          utcText: formatUtcDateTime(d),
          tzText: timezoneOffsetText(d),
          diffSec: Math.floor((nowMs - ms) / 1000),
      };
  }
  function formatRelativeSeconds(diffSec, fmtNum, T) {
      return diffSec >= 0
          ? T('{v0} 秒前', { v0: fmtNum(diffSec) })
          : T('{v0} 秒后', { v0: fmtNum(-diffSec) });
  }
  function parseTimestampInput(raw, unit) {
      const v = String(raw || '').trim();
      if (!v || !/^-?\d+$/.test(v))
          return null;
      let ms = parseInt(v, 10);
      if (unit === 's')
          ms *= 1000;
      return Number.isNaN(new Date(ms).getTime()) ? null : ms;
  }
  function dateInputToTimestamp(dateInput, useUTC, unit) {
      if (!dateInput)
          return '';
      const d = new Date(dateInput + (useUTC ? 'Z' : ''));
      if (Number.isNaN(d.getTime()))
          return '';
      return unit === 's' ? String(Math.floor(d.getTime() / 1000)) : String(d.getTime());
  }
  exports.UNIT_CATS = {
      length: { name: '长度', units: { 毫米: 0.001, 厘米: 0.01, 米: 1, 千米: 1000, 英寸: 0.0254, 英尺: 0.3048, 码: 0.9144, 英里: 1609.344, 海里: 1852, 尺: 1 / 3, 里: 500 } },
      weight: { name: '重量', units: { 毫克: 1e-6, 克: 0.001, 千克: 1, 吨: 1000, 两: 0.05, 斤: 0.5, 磅: 0.45359237, 盎司: 0.028349523 } },
      area: { name: '面积', units: { 平方毫米: 1e-6, 平方厘米: 1e-4, 平方米: 1, 平方千米: 1e6, 公顷: 1e4, 亩: 666.6667, 平方英尺: 0.09290304, 平方英寸: 0.00064516 } },
      volume: { name: '体积', units: { 毫升: 0.001, 升: 1, 立方米: 1000, 加仑美: 3.785412, 加仑英: 4.546092, 品脱美: 0.4731765 } },
      storage: { name: '存储', units: { bit: 1 / 8, Byte: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4, PB: 1024 ** 5 } },
      time: { name: '时间', units: { 毫秒: 0.001, 秒: 1, 分钟: 60, 小时: 3600, 天: 86400, 周: 604800, 月: 2592000, 年: 31536000 } },
      speed: { name: '速度', units: { '米/秒': 1, '千米/时': 1 / 3.6, '英里/时': 0.44704, 节: 0.5144444, '英尺/秒': 0.3048 } },
      temp: { name: '温度', units: { '°C': 1, '°F': 1, K: 1 }, special: true },
  };
  function tempConvert(v, from, to) {
      let c = v;
      if (from === '°F')
          c = (v - 32) * 5 / 9;
      else if (from === 'K')
          c = v - 273.15;
      let r = c;
      if (to === '°F')
          r = c * 9 / 5 + 32;
      else if (to === 'K')
          r = c + 273.15;
      return r;
  }
  function convertUnit(catKey, v, from, to) {
      const cat = exports.UNIT_CATS[catKey];
      if (!cat)
          return null;
      if (cat.special)
          return tempConvert(v, from, to);
      const a = cat.units[from];
      const b = cat.units[to];
      if (typeof a !== 'number' || typeof b !== 'number')
          return null;
      return v * a / b;
  }
  function formatUnitValue(r) {
      return Math.abs(r) >= 1e10 || (Math.abs(r) < 1e-6 && r !== 0)
          ? r.toExponential(6)
          : parseFloat(r.toPrecision(12)).toString();
  }
  exports.CALC_HISTORY_KEY = 'calcHistory';
  exports.CALC_HISTORY_MAX = 30;
  exports.CALC_EXPR_MAX = 500;
  exports.CALC_VAL_MAX = 200;
  function sanitizeCalcHistory(raw) {
      if (!Array.isArray(raw))
          return [];
      const out = [];
      const seen = new Set();
      for (const item of raw) {
          if (!item || typeof item !== 'object' || Array.isArray(item))
              continue;
          const rec = item;
          const expr = typeof rec.expr === 'string' ? rec.expr.trim().slice(0, exports.CALC_EXPR_MAX) : '';
          const val = typeof rec.val === 'string' ? rec.val.trim().slice(0, exports.CALC_VAL_MAX) : '';
          if (!expr || !val)
              continue;
          const key = JSON.stringify([expr, val]);
          if (seen.has(key))
              continue;
          seen.add(key);
          out.push({ expr, val });
          if (out.length >= exports.CALC_HISTORY_MAX)
              break;
      }
      return out;
  }
  function formatCalcValue(v) {
      if (!isFinite(v))
          return v > 0 ? '∞' : '-∞';
      if (Number.isInteger(v) && Math.abs(v) < 1e15)
          return String(v);
      return parseFloat(v.toPrecision(12)).toString();
  }

  return exports;
});
