/* Cron 表达式解析与下次触发时间计算（标准 5 段：分 时 日 月 周）。
 * 支持星号、星号加步长、区间、区间加步长、逗号列表、英文月份/星期缩写、周字段 0/7 表示周日，
 * 以及 @hourly/@daily/@weekly/@monthly/@yearly/@annually 宏。
 * 日与周同时受限时按 Vixie cron 语义取“或”，否则取“且”。时间按本地时区计算。
 */

export interface CronFields {
  minute: number[];
  hour: number[];
  dom: number[];
  month: number[];
  dow: number[];
}

export interface ParsedCron {
  text: string;
  fields: CronFields;
  domRestricted: boolean;
  dowRestricted: boolean;
  domWildcard: boolean;
  dowWildcard: boolean;
}

const MONTH_NAMES = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const DOW_NAMES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const MACROS: Record<string, string> = {
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
  '@monthly': '0 0 1 * *',
  '@weekly': '0 0 * * 0',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@hourly': '0 * * * *',
};

function parseNumber(token: string, min: number, max: number, names: string[] | null, label: string): number {
  if (/^\d+$/.test(token)) {
    const n = Number(token);
    if (n < min || n > max) throw new Error(label + '超出范围 ' + min + '–' + max + '：' + token);
    return n;
  }
  if (names) {
    const idx = names.indexOf(token.toUpperCase());
    if (idx >= 0) {
      const n = names === MONTH_NAMES ? idx + 1 : idx;
      if (n < min || n > max) throw new Error(label + '超出范围：' + token);
      return n;
    }
  }
  throw new Error(label + '无法识别：' + token);
}

function splitStep(item: string, label: string): { range: string; step: number } {
  const slash = item.indexOf('/');
  if (slash < 0) return { range: item, step: 1 };
  const range = item.slice(0, slash).trim();
  const stepText = item.slice(slash + 1).trim();
  if (!/^\d+$/.test(stepText) || Number(stepText) <= 0) throw new Error(label + '的步长必须是正整数：' + stepText);
  return { range, step: Number(stepText) };
}

function parseFieldRange(range: string, hasStep: boolean, min: number, max: number, names: string[] | null, label: string): [number, number] {
  if (range === '*') return [min, max];
  if (!range.includes('-')) {
    const start = parseNumber(range, min, max, names, label);
    return [start, hasStep ? max : start];
  }
  const seg = range.split('-');
  if (seg.length !== 2) throw new Error(label + '的区间格式错误：' + range);
  const start = parseNumber(seg[0]!.trim(), min, max, names, label);
  const end = parseNumber(seg[1]!.trim(), min, max, names, label);
  if (start > end) throw new Error(label + '的区间起点大于终点：' + range);
  return [start, end];
}

function parseField(raw: unknown, min: number, max: number, names: string[] | null, label: string): number[] {
  const text = String(raw ?? '').trim();
  if (!text) throw new Error(label + '不能为空');
  const values = new Set<number>();
  for (const part of text.split(',')) {
    const item = part.trim();
    if (!item) throw new Error(label + '有空的列表项');
    const { range, step } = splitStep(item, label);
    const [start, end] = parseFieldRange(range, item.includes('/'), min, max, names, label);
    for (let v = start; v <= end; v += step) values.add(v);
  }
  if (label === '周' && values.has(7)) {
    values.add(0);
    values.delete(7);
  }
  return [...values].sort((a, b) => a - b);
}

export function parse(expr: unknown): ParsedCron {
  let text = String(expr == null ? '' : expr).trim();
  if (!text) throw new Error('Cron 表达式不能为空');
  if (text.startsWith('@')) {
    const mapped = MACROS[text.toLowerCase()];
    if (!mapped) throw new Error('不支持的 Cron 宏：' + text);
    text = mapped;
  }
  const parts = text.split(/\s+/);
  if (parts.length !== 5) {
    throw new Error('Cron 需要 5 段（分 时 日 月 周），当前有 ' + parts.length + ' 段');
  }
  const fields: CronFields = {
    minute: parseField(parts[0], 0, 59, null, '分钟'),
    hour: parseField(parts[1], 0, 23, null, '小时'),
    dom: parseField(parts[2], 1, 31, null, '日'),
    month: parseField(parts[3], 1, 12, MONTH_NAMES, '月'),
    dow: parseField(parts[4], 0, 7, DOW_NAMES, '周'),
  };
  const domRestricted = !parts[2]!.trim().startsWith('*');
  const dowRestricted = !parts[4]!.trim().startsWith('*');
  return { text, fields, domRestricted, dowRestricted, domWildcard: !domRestricted, dowWildcard: !dowRestricted };
}

function dayMatches(parsed: ParsedCron, date: Date): boolean {
  const { fields, domRestricted, dowRestricted } = parsed;
  const domOk = fields.dom.includes(date.getDate());
  const dowOk = fields.dow.includes(date.getDay());
  if (domRestricted && dowRestricted) return domOk || dowOk;
  if (domRestricted) return domOk;
  if (dowRestricted) return dowOk;
  return true;
}

function validDateParts(date: Date, y: number, m: number, d: number): boolean {
  return date.getFullYear() === y && date.getMonth() === m && date.getDate() === d;
}

function collectDayRuns(parsed: ParsedCron, day: Date, offset: number, start: Date, out: Date[], want: number): void {
  const hours = parsed.fields.hour;
  const minutes = parsed.fields.minute;
  const y = day.getFullYear(), m = day.getMonth(), d = day.getDate();
  for (const hh of hours) {
    for (const mm of minutes) {
      if (out.length >= want) return;
      if (offset === 0 && (hh < start.getHours() || (hh === start.getHours() && mm < start.getMinutes()))) continue;
      const cand = new Date(y, m, d, hh, mm, 0, 0);
      if (!validDateParts(cand, y, m, d) || cand.getHours() !== hh || cand.getMinutes() !== mm) continue;
      if (cand.getTime() < start.getTime()) continue;
      out.push(cand);
    }
  }
}

export function nextRuns(expr: string | ParsedCron, count?: number, fromDate?: Date): Date[] {
  const parsed = typeof expr === 'string' ? parse(expr) : expr;
  const want = count != null && Number.isInteger(count) && count > 0 ? count : 5;
  const from = fromDate instanceof Date && !isNaN(fromDate.getTime()) ? fromDate : new Date();
  const out: Date[] = [];
  const start = new Date(from.getTime());
  start.setSeconds(0, 0);
  start.setMinutes(start.getMinutes() + 1);
  const maxDays = 366 * 9;
  const baseY = start.getFullYear(), baseM = start.getMonth(), baseD = start.getDate();
  for (let offset = 0; offset < maxDays && out.length < want; offset++) {
    const day = new Date(baseY, baseM, baseD + offset);
    if (!parsed.fields.month.includes(day.getMonth() + 1)) continue;
    if (!dayMatches(parsed, day)) continue;
    collectDayRuns(parsed, day, offset, start, out, want);
  }
  return out;
}