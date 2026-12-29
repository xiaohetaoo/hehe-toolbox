export interface DatePoint {
  y: number;
  m: number;
  d: number;
}

export interface LunarInfo {
  lMonth?: number;
  lDay?: number;
  isLeap?: boolean;
  isTerm?: boolean;
  term?: string;
  [key: string]: unknown;
}

interface BaseFestival {
  id: string;
  zh: string;
  en: string;
  greetZh: string;
  greetEn: string;
  rgb: string;
}

interface DatedFestival extends BaseFestival {
  m: number;
  d: number;
}

interface TermFestivalDef extends BaseFestival {
  term: string;
}

export type Festival =
  | (DatedFestival & { kind: 'solar' | 'lunar' })
  | (TermFestivalDef & { kind: 'term' });

export interface AnniversaryItem {
  id: string;
  name: string;
  m: number;
  d: number;
}

export interface UpcomingAnniversary {
  item: AnniversaryItem & { id?: string };
  days: number;
}

export interface UpcomingDay extends DatePoint {
  days: number;
}

export interface UpcomingHoliday extends UpcomingDay {
  fest: Festival;
}

export interface WhenKey {
  key: string;
  n?: number;
}

export const SOLAR: DatedFestival[] = [
  { m: 1, d: 1, id: 'new-year', zh: '元旦', en: "New Year's Day", greetZh: '新的一年，先把要做的事排个序', greetEn: 'A new year — line up what matters first', rgb: '214,69,69' },
  { m: 2, d: 14, id: 'valentine', zh: '情人节', en: "Valentine's Day", greetZh: '记得给在意的人说句话', greetEn: 'Say something kind to someone you care about', rgb: '219,88,138' },
  { m: 3, d: 8, id: 'womens-day', zh: '妇女节', en: "Women's Day", greetZh: '今天适合早点收工', greetEn: 'A good day to wrap up early', rgb: '198,102,160' },
  { m: 4, d: 1, id: 'april-fool', zh: '愚人节', en: "April Fools' Day", greetZh: '玩笑归玩笑，文件别乱删', greetEn: 'Joke around — but do not delete files', rgb: '120,140,200' },
  { m: 5, d: 1, id: 'labour-day', zh: '劳动节', en: 'Labour Day', greetZh: '假期愉快，出门前记得备份', greetEn: 'Enjoy the break — back up before you go', rgb: '72,150,120' },
  { m: 5, d: 4, id: 'youth-day', zh: '青年节', en: 'Youth Day', greetZh: '还年轻，就还有得折腾', greetEn: 'Still young, still room to tinker', rgb: '72,140,180' },
  { m: 6, d: 1, id: 'childrens-day', zh: '儿童节', en: "Children's Day", greetZh: '给自己也买点好吃的', greetEn: 'Get yourself a treat too', rgb: '236,150,70' },
  { m: 9, d: 10, id: 'teachers-day', zh: '教师节', en: "Teachers' Day", greetZh: '给老师发条消息', greetEn: 'Drop your teacher a message', rgb: '120,160,90' },
  { m: 10, d: 1, id: 'national-day', zh: '国庆节', en: 'National Day', greetZh: '假期愉快，重要文件先备份', greetEn: 'Happy holiday — back up important files first', rgb: '214,69,69' },
  { m: 12, d: 24, id: 'christmas-eve', zh: '平安夜', en: 'Christmas Eve', greetZh: '记得吃个苹果', greetEn: 'Have an apple', rgb: '90,160,120' },
  { m: 12, d: 25, id: 'christmas', zh: '圣诞节', en: 'Christmas', greetZh: '给自己放半天假', greetEn: 'Take half a day off', rgb: '200,80,80' },
];

export const LUNAR: DatedFestival[] = [
  { m: 1, d: 1, id: 'spring-festival', zh: '春节', en: 'Spring Festival', greetZh: '新年好，愿你今年顺顺利利', greetEn: 'Happy New Year — may it go smoothly', rgb: '214,69,69' },
  { m: 1, d: 15, id: 'lantern', zh: '元宵节', en: 'Lantern Festival', greetZh: '吃碗汤圆，年就算过完了', greetEn: 'A bowl of tangyuan closes the season', rgb: '226,120,80' },
  { m: 2, d: 2, id: 'dragon-head', zh: '龙抬头', en: 'Dragon Head Raising', greetZh: '今天宜剪头发', greetEn: 'A good day for a haircut', rgb: '90,140,170' },
  { m: 5, d: 5, id: 'dragon-boat', zh: '端午节', en: 'Dragon Boat Festival', greetZh: '粽子甜咸都行，别吵', greetEn: 'Sweet or savoury — both are fine', rgb: '70,150,120' },
  { m: 7, d: 7, id: 'qixi', zh: '七夕', en: 'Qixi Festival', greetZh: '该说的话今天就说了吧', greetEn: 'Say it today', rgb: '200,110,160' },
  { m: 8, d: 15, id: 'mid-autumn', zh: '中秋节', en: 'Mid-Autumn Festival', greetZh: '月亮很圆，记得抬头看一眼', greetEn: 'The moon is full — look up', rgb: '214,150,70' },
  { m: 9, d: 9, id: 'double-ninth', zh: '重阳节', en: 'Double Ninth', greetZh: '给家里打个电话', greetEn: 'Call home', rgb: '180,120,90' },
  { m: 12, d: 8, id: 'laba', zh: '腊八', en: 'Laba Festival', greetZh: '喝碗腊八粥', greetEn: 'Have some Laba porridge', rgb: '170,120,80' },
  { m: 12, d: 23, id: 'xiaonian', zh: '小年', en: 'Little New Year', greetZh: '开始收拾屋子了', greetEn: 'Time to tidy up', rgb: '200,100,80' },
];

export const TERMS: TermFestivalDef[] = [
  { term: '清明', id: 'qingming', zh: '清明', en: 'Qingming', greetZh: '适合出去走走', greetEn: 'A good day for a walk', rgb: '90,150,120' },
];

export const ALL: Festival[] = ([] as Festival[]).concat(
  SOLAR.map((x) => Object.assign({}, x, { kind: 'solar' as const })),
  LUNAR.map((x) => Object.assign({}, x, { kind: 'lunar' as const })),
  TERMS.map((x) => Object.assign({}, x, { kind: 'term' as const })),
);

function pad2(n: number): string { return (n < 10 ? '0' : '') + n; }

function solarFestival(date: DatePoint): Festival | null {
  for (const f of SOLAR) {
    if (f.m === date.m && f.d === date.d) return Object.assign({}, f, { kind: 'solar' as const });
  }
  return null;
}

function termFestival(lunar: LunarInfo): Festival | null {
  if (!lunar.isTerm) return null;
  for (const f of TERMS) if (f.term === lunar.term) return Object.assign({}, f, { kind: 'term' as const });
  return null;
}

function lunarFestival(lunar: LunarInfo): Festival | null {
  if (lunar.isLeap) return null;
  for (const f of LUNAR) {
    if (f.m === lunar.lMonth && f.d === lunar.lDay) return Object.assign({}, f, { kind: 'lunar' as const });
  }
  return null;
}

export function detect(date: unknown, lunar?: unknown): Festival | null {
  if (!date || typeof date !== 'object') return null;
  const dt = date as DatePoint;
  if (!isFinite(dt.y) || !isFinite(dt.m) || !isFinite(dt.d)) return null;
  const solar = solarFestival(dt);
  if (solar) return solar;
  if (!lunar || typeof lunar !== 'object') return null;
  const l = lunar as LunarInfo;
  return termFestival(l) || lunarFestival(l);
}

function dayIndex(y: number, m: number, d: number): number {
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

export function daysInMonth(m: number, y?: number): number {
  return new Date(Date.UTC(y || 2001, m, 0)).getUTCDate();
}

export function anniversaryDays(base: DatePoint, m: number, d: number): number {
  const t = dayIndex(base.y, base.m, base.d);
  let days = dayIndex(base.y, m, d) - t;
  if (days < 0) days = dayIndex(base.y + 1, m, d) - t;
  return days;
}

export function upcoming(list: unknown, base: unknown, horizon?: unknown): UpcomingAnniversary[] {
  const span = typeof horizon === 'number' && Number.isFinite(horizon) ? horizon : 30;
  if (!Array.isArray(list) || !base || typeof base !== 'object') return [];
  const b = base as DatePoint;
  const items = list as UpcomingAnniversary['item'][];
  return items
    .map((item) => ({ item, days: anniversaryDays(b, item.m, item.d) }))
    .filter((x) => x.days >= 0 && x.days <= span)
    .sort((a, b2) => a.days - b2.days);
}

const MAX_ITEMS = 40;
const NAME_MAX = 24;

export function normalize(raw: unknown): AnniversaryItem[] {
  if (!Array.isArray(raw)) return [];
  const out: AnniversaryItem[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const it = entry as Record<string, unknown>;
    const name = String(it.name == null ? '' : it.name)
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, NAME_MAX);
    if (!name) continue;
    const m = Math.round(Number(it.m));
    const d = Math.round(Number(it.d));
    if (!(m >= 1 && m <= 12)) continue;
    const max = m === 2 ? 29 : daysInMonth(m, 2001);
    if (!(d >= 1 && d <= max)) continue;
    const key = m + '-' + d + '-' + name;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id: String(it.id || ('a-' + m + '-' + d + '-' + out.length)), name: name, m: m, d: d });
    if (out.length >= MAX_ITEMS) break;
  }
  return out;
}

export function whenKey(days: unknown): WhenKey {
  const n = Math.round(Number(days) || 0);
  if (n <= 0) return { key: 'today' };
  if (n === 1) return { key: 'tomorrow' };
  return { key: 'inDays', n: n };
}

export function dateText(m: number, d: number, lang?: string): string {
  if (lang === 'en') return ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1] + ' ' + d;
  return m + ' 月 ' + d + ' 日';
}

export function today(now?: unknown): DatePoint {
  const t = now instanceof Date ? now : new Date();
  return { y: t.getFullYear(), m: t.getMonth() + 1, d: t.getDate() };
}

export function nextDays(base: unknown, horizon?: unknown): UpcomingDay[] {
  if (!base || typeof base !== 'object') return [];
  const b = base as Partial<DatePoint>;
  const y = Number(b.y), m = Number(b.m), d = Number(b.d);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)
    || y < 1 || m < 1 || m > 12 || d < 1 || d > daysInMonth(m, y)) return [];
  const n = typeof horizon === 'number' && Number.isFinite(horizon)
    ? Math.max(0, Math.min(3660, Math.floor(horizon)))
    : 30;
  const out: UpcomingDay[] = [];
  for (let i = 0; i <= n; i++) {
    const t = new Date(0);
    t.setUTCFullYear(y, m - 1, d + i);
    out.push({ y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), days: i });
  }
  return out;
}

export function upcomingHolidays(
  base: unknown,
  horizon: unknown,
  getLunar: (y: number, m: number, d: number) => unknown,
): UpcomingHoliday[] {
  const out: UpcomingHoliday[] = [];
  for (const day of nextDays(base, horizon)) {
    const fest = detect({ y: day.y, m: day.m, d: day.d }, getLunar(day.y, day.m, day.d));
    if (fest) out.push({ y: day.y, m: day.m, d: day.d, days: day.days, fest });
  }
  return out;
}

export function ymd(date: DatePoint): string {
  return date.y + '-' + pad2(date.m) + '-' + pad2(date.d);
}