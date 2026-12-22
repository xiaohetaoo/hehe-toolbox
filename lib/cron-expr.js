'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["CronExpr"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  /* Cron 表达式解析与下次触发时间计算（标准 5 段：分 时 日 月 周）。
   * 支持星号、星号加步长、区间、区间加步长、逗号列表、英文月份/星期缩写、周字段 0/7 表示周日，
   * 以及 @hourly/@daily/@weekly/@monthly/@yearly/@annually 宏。
   * 日与周同时受限时按 Vixie cron 语义取“或”，否则取“且”。时间按本地时区计算。
   */
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.parse = parse;
  exports.nextRuns = nextRuns;
  const MONTH_NAMES = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const DOW_NAMES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  const MACROS = {
      '@yearly': '0 0 1 1 *',
      '@annually': '0 0 1 1 *',
      '@monthly': '0 0 1 * *',
      '@weekly': '0 0 * * 0',
      '@daily': '0 0 * * *',
      '@midnight': '0 0 * * *',
      '@hourly': '0 * * * *',
  };
  function parseNumber(token, min, max, names, label) {
      if (/^\d+$/.test(token)) {
          const n = Number(token);
          if (n < min || n > max)
              throw new Error(label + '超出范围 ' + min + '–' + max + '：' + token);
          return n;
      }
      if (names) {
          const idx = names.indexOf(token.toUpperCase());
          if (idx >= 0) {
              const n = names === MONTH_NAMES ? idx + 1 : idx;
              if (n < min || n > max)
                  throw new Error(label + '超出范围：' + token);
              return n;
          }
      }
      throw new Error(label + '无法识别：' + token);
  }
  function parseField(raw, min, max, names, label) {
      const text = String(raw ?? '').trim();
      if (!text)
          throw new Error(label + '不能为空');
      const values = new Set();
      for (const part of text.split(',')) {
          const item = part.trim();
          if (!item)
              throw new Error(label + '有空的列表项');
          let range = item, step = 1;
          const slash = item.indexOf('/');
          if (slash >= 0) {
              range = item.slice(0, slash).trim();
              const stepText = item.slice(slash + 1).trim();
              if (!/^\d+$/.test(stepText) || Number(stepText) <= 0)
                  throw new Error(label + '的步长必须是正整数：' + stepText);
              step = Number(stepText);
          }
          let start, end;
          if (range === '*') {
              start = min;
              end = max;
          }
          else if (range.includes('-')) {
              const seg = range.split('-');
              if (seg.length !== 2)
                  throw new Error(label + '的区间格式错误：' + range);
              start = parseNumber(seg[0].trim(), min, max, names, label);
              end = parseNumber(seg[1].trim(), min, max, names, label);
              if (start > end)
                  throw new Error(label + '的区间起点大于终点：' + range);
          }
          else {
              start = parseNumber(range, min, max, names, label);
              end = slash >= 0 ? max : start;
          }
          for (let v = start; v <= end; v += step)
              values.add(v);
      }
      if (label === '周' && values.has(7)) {
          values.add(0);
          values.delete(7);
      }
      return [...values].sort((a, b) => a - b);
  }
  function parse(expr) {
      let text = String(expr == null ? '' : expr).trim();
      if (!text)
          throw new Error('Cron 表达式不能为空');
      if (text.startsWith('@')) {
          const mapped = MACROS[text.toLowerCase()];
          if (!mapped)
              throw new Error('不支持的 Cron 宏：' + text);
          text = mapped;
      }
      const parts = text.split(/\s+/);
      if (parts.length !== 5) {
          throw new Error('Cron 需要 5 段（分 时 日 月 周），当前有 ' + parts.length + ' 段');
      }
      const fields = {
          minute: parseField(parts[0], 0, 59, null, '分钟'),
          hour: parseField(parts[1], 0, 23, null, '小时'),
          dom: parseField(parts[2], 1, 31, null, '日'),
          month: parseField(parts[3], 1, 12, MONTH_NAMES, '月'),
          dow: parseField(parts[4], 0, 7, DOW_NAMES, '周'),
      };
      const domRestricted = !parts[2].trim().startsWith('*');
      const dowRestricted = !parts[4].trim().startsWith('*');
      return { text, fields, domRestricted, dowRestricted, domWildcard: !domRestricted, dowWildcard: !dowRestricted };
  }
  function dayMatches(parsed, date) {
      const { fields, domRestricted, dowRestricted } = parsed;
      const domOk = fields.dom.includes(date.getDate());
      const dowOk = fields.dow.includes(date.getDay());
      if (domRestricted && dowRestricted)
          return domOk || dowOk;
      if (domRestricted)
          return domOk;
      if (dowRestricted)
          return dowOk;
      return true;
  }
  function nextRuns(expr, count, fromDate) {
      const parsed = typeof expr === 'string' ? parse(expr) : expr;
      const want = count != null && Number.isInteger(count) && count > 0 ? count : 5;
      const from = fromDate instanceof Date && !isNaN(fromDate.getTime()) ? fromDate : new Date();
      const hours = parsed.fields.hour;
      const minutes = parsed.fields.minute;
      const out = [];
      const start = new Date(from.getTime());
      start.setSeconds(0, 0);
      start.setMinutes(start.getMinutes() + 1);
      const maxDays = 366 * 9;
      const baseY = start.getFullYear(), baseM = start.getMonth(), baseD = start.getDate();
      for (let offset = 0; offset < maxDays && out.length < want; offset++) {
          const day = new Date(baseY, baseM, baseD + offset);
          if (!parsed.fields.month.includes(day.getMonth() + 1))
              continue;
          if (!dayMatches(parsed, day))
              continue;
          const y = day.getFullYear(), m = day.getMonth(), d = day.getDate();
          for (const hh of hours) {
              if (offset === 0 && (hh < start.getHours()))
                  continue;
              for (const mm of minutes) {
                  if (offset === 0 && hh === start.getHours() && mm < start.getMinutes())
                      continue;
                  const cand = new Date(y, m, d, hh, mm, 0, 0);
                  if (cand.getFullYear() !== y || cand.getMonth() !== m || cand.getDate() !== d
                      || cand.getHours() !== hh || cand.getMinutes() !== mm)
                      continue;
                  if (cand.getTime() < start.getTime())
                      continue;
                  out.push(cand);
                  if (out.length >= want)
                      break;
              }
              if (out.length >= want)
                  break;
          }
      }
      return out;
  }

  return exports;
});
