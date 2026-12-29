export interface FieldInfo {
  label: string;
  reliable: boolean;
  note?: string;
}

const FIELD: Record<string, FieldInfo> = {
  model: { label: '型号', reliable: true },
  mediaType: { label: '介质类型', reliable: true },
  busType: { label: '接口', reliable: true },
  size: { label: '容量', reliable: true },
  healthStatus: { label: '系统健康状态', reliable: true, note: 'Windows 给的粗粒度状态，不是 SMART' },
  temperature: { label: '温度', reliable: false },
  powerOnHours: { label: '通电时长', reliable: false },
  wear: { label: '已用寿命', reliable: false, note: '厂商上报的磨损百分比' },
  readErrors: { label: '读错误计数', reliable: false },
  writeErrors: { label: '写错误计数', reliable: false },
  startStop: { label: '启停次数', reliable: false },
};

export interface DiskVerdict {
  level: string;
  text: string;
}

export interface ShapedDisk {
  index: number;
  model: unknown;
  mediaType: unknown;
  busType: unknown;
  size: number | null;
  healthStatus: unknown;
  operationalStatus: unknown;
  temperature: number | null;
  powerOnHours: number | null;
  wear: number | null;
  readErrors: number | null;
  writeErrors: number | null;
  startStop: number | null;
  hasSmart: boolean;
  missingFields: string[];
  verdict: DiskVerdict;
}

const SMART_KEYS = ['temperature', 'powerOnHours', 'wear', 'readErrors', 'writeErrors', 'startStop'] as const;

function numOrNull(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') {
    const s = v.trim();
    if (!s) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function shapeOne(src: unknown, i: number): ShapedDisk {
  const d: Record<string, unknown> = (src && typeof src === 'object') ? src as Record<string, unknown> : {};
  const missing: string[] = [];
  const out: ShapedDisk = {
    index: i,
    model: d.model || null,
    mediaType: d.mediaType || null,
    busType: d.busType || null,
    size: numOrNull(d.size),
    healthStatus: d.healthStatus || null,
    operationalStatus: d.operationalStatus || null,
    temperature: numOrNull(d.temperature),
    powerOnHours: numOrNull(d.powerOnHours),
    wear: numOrNull(d.wear),
    readErrors: numOrNull(d.readErrors),
    writeErrors: numOrNull(d.writeErrors),
    startStop: numOrNull(d.startStop),
    hasSmart: false,
    missingFields: missing,
    verdict: { level: 'unknown', text: '' },
  };
  for (const k of SMART_KEYS) {
    if (out[k] == null) missing.push(FIELD[k].label);
  }
  out.hasSmart = missing.length < 6;
  out.missingFields = missing;
  out.verdict = verdictOf(out);
  return out;
}

export function shape(raw: unknown): { disks: ShapedDisk[]; limitations: string[]; isAdmin: boolean } {
  const x: Record<string, unknown> = (raw && typeof raw === 'object') ? raw as Record<string, unknown> : {};
  const rawDisks = Array.isArray(x.disks) ? x.disks : [];
  const disks = rawDisks.map((src, i) => shapeOne(src, i));

  const limitations: string[] = [];
  if (!x.isAdmin) {
    limitations.push('当前不是管理员运行 —— 部分磁盘的健康数据需要提权才能读取。');
  }
  const noSmart = disks.filter((d) => !d.hasSmart);
  if (noSmart.length) {
    limitations.push(
      '有 ' + noSmart.length + ' 块盘读不到 SMART 明细（温度/通电时长/寿命）。' +
      '常见原因：SATA 盘需要特定驱动接口、厂商驱动拦截了读取、外置 USB 盘不支持，' +
      '或系统策略限制了普通权限访问。这不是程序出错，是本机确实取不到。');
  }
  if (!disks.length) {
    limitations.push('没有枚举到任何物理磁盘。若你能在「磁盘管理」里看到盘，可能是存储驱动异常。');
  }
  return { disks, limitations, isAdmin: !!x.isAdmin };
}

type DiskLike = Partial<ShapedDisk>;

function explicitBadVerdict(d: DiskLike, hs: string, op: string): DiskVerdict | null {
  if (hs === 'warning' || hs === 'unhealthy') {
    return { level: 'bad', text: '系统报告该盘状态为「' + String(d.healthStatus) + '」，建议尽快备份' };
  }
  if (op && op !== 'ok' && op !== 'healthy' && op !== 'unknown') {
    return { level: 'bad', text: '系统报告运行状态为「' + String(d.operationalStatus) + '」，建议尽快备份' };
  }
  return null;
}

function hasSmartData(d: DiskLike): boolean {
  return [d.temperature, d.powerOnHours, d.wear, d.readErrors, d.writeErrors, d.startStop]
    .some((v) => typeof v === 'number' && Number.isFinite(v));
}

function smartReadings(d: DiskLike): { wear: number | null; temp: number | null; errs: number } {
  const wear = typeof d.wear === 'number' && Number.isFinite(d.wear) ? d.wear : null;
  const temp = typeof d.temperature === 'number' && Number.isFinite(d.temperature) ? d.temperature : null;
  const readErr = typeof d.readErrors === 'number' && Number.isFinite(d.readErrors) ? d.readErrors : 0;
  const writeErr = typeof d.writeErrors === 'number' && Number.isFinite(d.writeErrors) ? d.writeErrors : 0;
  return { wear, temp, errs: readErr + writeErr };
}

function smartIssues(readings: { wear: number | null; temp: number | null; errs: number }): string[] {
  const issues: string[] = [];
  const { wear, temp, errs } = readings;
  if (wear != null && wear >= 80) issues.push('已用寿命 ' + wear + '%（接近上限）');
  else if (wear != null && wear >= 60) issues.push('已用寿命 ' + wear + '%（开始进入后半程）');
  if (temp != null && temp >= 70) issues.push('温度 ' + temp + '°C（偏高）');
  if (errs > 0) issues.push('累计读写错误 ' + errs + ' 次');
  return issues;
}

export function verdictOf(d: DiskLike): DiskVerdict {
  const hs = String(d.healthStatus || '').trim().toLowerCase();
  const op = String(d.operationalStatus || '').trim().toLowerCase();
  const bad = explicitBadVerdict(d, hs, op);
  if (bad) return bad;
  if (!hasSmartData(d)) {
    return {
      level: 'unknown',
      text: '系统状态正常。但本机读不到 SMART 明细，无法据此判断寿命 —— ' +
            '这不等于「没有问题」，只是「没有可用的数据」。',
    };
  }
  const readings = smartReadings(d);
  const issues = smartIssues(readings);
  if (issues.length) {
    return { level: 'warn', text: '系统状态正常，但注意到：' + issues.join('；') };
  }
  return {
    level: 'ok',
    text: '系统状态正常，SMART 读数未见异常' +
      (readings.wear != null ? '（已用寿命 ' + readings.wear + '%）' : ''),
  };
}

export function estimateRemaining(wear: unknown): { text: string; confidence: string; caveat?: string } | null {
  if (typeof wear !== 'number' && typeof wear !== 'string') return null;
  const raw = String(wear).trim();
  if (!raw) return null;
  const w = Number(raw);
  if (!Number.isFinite(w)) return null;
  if (w < 0) return { text: '厂商上报的磨损数据异常（负数），无法据此判断', confidence: 'none' };
  const left = Math.max(0, 100 - w);
  let rough: string;
  if (w === 0) rough = '厂商上报磨损 0%，即全新状态';
  else if (left <= 0) rough = '已达厂商标定的寿命上限，随时可能失效';
  else if (left <= 10) rough = '剩余寿命已不足 10%，请尽快备份重要数据';
  else if (left <= 30) rough = '剩余寿命约 ' + left + '%，建议开始规划更换或迁移';
  else rough = '剩余寿命约 ' + left + '%';
  return {
    text: rough,
    confidence: 'low',
    caveat: '这是厂商上报的磨损百分比换算，不代表剩余时间 —— 实际失效时间还取决于写入量、温度与运气。',
  };
}

export { FIELD };