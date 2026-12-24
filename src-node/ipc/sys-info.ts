'use strict';
/* 系统信息域：磁盘健康 / 硬件总览 / 电源 / 系统还原点 / 启动项 / hosts 编辑。
 *
 * 【从 main.js 搬出来的原因】
 * main.js 一度 5892 行、20+ 个 IPC 域挤在一个文件里。这一批是**最内聚的一块**：
 * 全部围绕「读这台机器的状态、改几处系统配置」，依赖只有
 * handle / send / runCmd / ps / store 五个外部能力。
 *
 * 【拆分纪律】与已拆的 net-lan / fs-ops / media-ffmpeg 等一致：
 * · 整段照抄，只做机械替换（外部能力通过 ctx 注入）
 * · handle 必须用注入的那个 —— CAP_GATED_CHANNELS 门禁只在 main.js 的包装层里，
 *   模块自己再定义一个 handle 会让这些通道绕过「高危功能」开关
 * · 域内定义的辅助函数（parsePsDate / collectRunItems / withHostsLock 等）一并搬来
 *
 * 【两个缓存为什么留在这里而不是 global】
 * diskHealthCache / hwCache 是「查询结果缓存」，只服务本域的两个通道。
 * 放到全局反而让缓存的生命周期变得不明确。
 */

const fs = require('fs') as typeof import('fs');
const fsp = require('fs/promises') as typeof import('fs/promises');
const path = require('path') as typeof import('path');
const os = require('os') as typeof import('os');
const crypto = require('crypto') as typeof import('crypto');
/* 【为什么直接 require('electron') 而不是注入 app】
 * app.getPath('userData') 是只读的进程级 API，不存在"各域不同实例"的问题；
 * 注入它只会让签名变长。已拆的 media-ffmpeg 也是同样处理。 */
const { app } = require('electron') as { app: { getPath(name: string): string } };
/* 【纯逻辑模块走 require】它们是 lib/ 下的独立实现，不依赖主进程状态。 */
interface DiskHealthDisk { wear?: unknown; estimate?: unknown; [key: string]: unknown }
interface DiskHealthShaped { disks: DiskHealthDisk[]; limitations: string[] }
interface DiskHealthLib {
  shape(raw: { disks: Array<Record<string, unknown>>; isAdmin: boolean }): DiskHealthShaped;
  estimateRemaining(wear: unknown): unknown;
}
const diskHealth = require('../lib/disk-health') as DiskHealthLib;
interface RestorePointLib {
  asArray(x: unknown): unknown[];
  normalizePoints(rows: unknown[]): unknown[];
  parseVssStorage(text: string): unknown | null;
}
const restorePoint = require('../lib/restore-point') as RestorePointLib;
const timeStamp = require('../lib/time-stamp') as { localStampDashMs(d: Date): string };
interface StartupInventoryLib {
  asArray(x: unknown): unknown[];
  normalizeStartupFolder(entries: unknown, dir: string): unknown[];
  normalizeTasks(x: unknown): unknown[];
  normalizeServices(x: unknown): unknown[];
}
const startupInventory = require('../lib/startup-inventory') as StartupInventoryLib;
interface ChannelsLike {
  SYS: {
    DISK_HEALTH: string; HW_INFO: string; POWER: string;
    RESTORE_LIST: string; RESTORE_STORAGE: string; RESTORE_CREATE: string;
    RESTORE_ENABLE: string; RESTORE_DELETE: string; RECYCLE_EMPTY: string;
  };
  AUTOSTART: { LIST: string; INVENTORY: string; DELETE: string; ENABLE: string; DISABLED_LIST: string };
  HOSTS: { READ: string; WRITE: string; BACKUP: string; BACKUPS: string; RESTORE: string };
}
const CH = require('../lib/channels').CHANNELS as ChannelsLike;   // IPC 通道名唯一来源
interface CachedQuery<T> { get(force?: boolean): Promise<T> }
interface QueryCacheLib {
  makeCached<T>(loader: () => Promise<T>, opts?: { ttlMs?: number; name?: string }): CachedQuery<T>;
}
const { makeCached } = require('../lib/query-cache') as QueryCacheLib;

interface CmdResult { stdout: string; stderr: string; code: number; failed?: boolean; error?: string }
interface RunOpts { timeout?: number; encoding?: string; allowNonZero?: boolean }
interface SysInfoDeps {
  handle: <A extends unknown[]>(channel: string, fn: (e: unknown, ...args: A) => unknown) => unknown;
  runCmd: (cmd: string, args: string[], opts?: RunOpts) => Promise<CmdResult>;
  ps: (script: string, timeout?: number, cwd?: string) => Promise<CmdResult>;
  psSoft: (script: string, timeout?: number) => Promise<CmdResult>;
  psSingleQuote: (s: string) => string;
  fmtErr: (err: unknown) => string;
  spawnDetached: (cmd: string, args: string[]) => unknown;
  pathExists: (p: string) => Promise<unknown>;
  isRunningAsAdmin: () => Promise<boolean> | boolean;
  storeGet: (key: string, def?: unknown) => unknown;
  storeSet: (key: string, value: unknown) => void;
  dangerousEnabled: (cap: string) => boolean;
  dangerousDenied: (cap: string) => string;
  DANGEROUS_POWER_ACTIONS: string[];
}

/**
 * @param {{handle: Function, runCmd: Function, ps: Function,
 *          psSoft: Function, psSingleQuote: Function, fmtErr: Function,
 *          spawnDetached: Function, pathExists: Function, isRunningAsAdmin: Function,
 *          storeGet: Function, storeSet: Function,
 *          dangerousEnabled: Function, dangerousDenied: Function,
 *          DANGEROUS_POWER_ACTIONS: string[]}} ctx
 *
 * 【为什么这些必须注入而不是各域自己实现】
 * · handle             —— CAP_GATED_CHANNELS 门禁只在 main.js 的包装层里
 * · psSoft             —— PowerShell 软失败封装（非零退出不算错）。
 *                         各域各写一份会让错误处理口径不一致
 * · psSingleQuote      —— PowerShell 单引号转义。写错就是命令注入
 * · fmtErr             —— 错误信息格式化，全应用要保持一致
 * · spawnDetached      —— 分离子进程（关机/重启后不能等它返回）
 * · pathExists / isRunningAsAdmin —— 全局只需一个实现
 * · dangerousEnabled / dangerousDenied / DANGEROUS_POWER_ACTIONS
 *                      —— 读主进程内存里的「高危功能开关」状态。
 *                         各域复制会导致「设置里开了、这里没生效」
 */
export = function register(ctx: SysInfoDeps) {
  const {
    handle, runCmd, ps,
    psSoft, psSingleQuote, fmtErr, spawnDetached, pathExists, isRunningAsAdmin,
    storeGet, storeSet,
    dangerousEnabled, dangerousDenied, DANGEROUS_POWER_ACTIONS,
  } = ctx;

/* ================= IPC: system ================= */

/* 磁盘健康采集。**诚实原则**见 lib/disk-health.js 顶部注释：
 * 拿不到的字段留 null，绝不填 0，绝不合成「健康度」。
 *
 * 【实测过的数据源与结果】
 *   Get-PhysicalDisk               → 可靠（型号/介质/总线/容量/系统健康状态）
 *   Get-StorageReliabilityCounter  → 本机 NVMe 拿不到（返回空）
 *   MSStorageDriver_FailurePredictStatus → 同样拿不到
 *   Win32_DiskDrive.Status         → 只有 "OK"/"Error" 粗粒度
 * 所以采集脚本要把每个能取到的值**单独 try**，任一失败就留空，
 * 而不是整段失败、也不是补 0。 */
let diskHealthCache: DiskHealthShaped | null = null, diskHealthCacheAt = 0;

handle(CH.SYS.DISK_HEALTH, async (e, force: unknown) => {
  if (!force && diskHealthCache && Date.now() - diskHealthCacheAt < 300000) return diskHealthCache;

  const isAdmin = await isRunningAsAdmin();

  /* PowerShell 侧：逐字段取值，取不到就输出空字符串。
   * 用 JSON 输出，让 Node 侧能区分「缺失」与「0」——
   * 注意 PowerShell 里的 0 会被 JSON 序列化成 0，
   * 所以取不到的字段统一用 $null（序列化成 null），不能写 0。 */
  const script = `
$ErrorActionPreference = 'SilentlyContinue'
$out = @()
$disks = Get-PhysicalDisk
foreach ($d in $disks) {
  $o = [ordered]@{}
  $o.model = [string]$d.FriendlyName
  $o.mediaType = [string]$d.MediaType
  $o.busType = [string]$d.BusType
  $o.size = if ($d.Size) { [long]$d.Size } else { $null }
  $o.healthStatus = [string]$d.HealthStatus
  $o.operationalStatus = [string]$d.OperationalStatus
  $o.temperature = $null
  $o.powerOnHours = $null
  $o.wear = $null
  $o.readErrors = $null
  $o.writeErrors = $null
  $o.startStop = $null
  # 可靠性计数器：很多机器上返回空，取到才填
  $c = $null
  try { $c = $d | Get-StorageReliabilityCounter -ErrorAction Stop } catch { $c = $null }
  if ($c) {
    if ($c.Temperature -ne $null -and $c.Temperature -gt 0) { $o.temperature = [int]$c.Temperature }
    if ($c.PowerOnHours -ne $null) { $o.powerOnHours = [long]$c.PowerOnHours }
    if ($c.Wear -ne $null) { $o.wear = [int]$c.Wear }
    if ($c.ReadErrorsTotal -ne $null) { $o.readErrors = [long]$c.ReadErrorsTotal }
    if ($c.WriteErrorsTotal -ne $null) { $o.writeErrors = [long]$c.WriteErrorsTotal }
    if ($c.StartStopCycleCount -ne $null) { $o.startStop = [long]$c.StartStopCycleCount }
  }
  $out += $o
}
@($out) | ConvertTo-Json -Depth 4 -Compress
`;

  let raw: { disks: Array<Record<string, unknown>>; error?: string } = { disks: [] };
  try {
    const r = await ps(script, 40000);
    const text = String(r.stdout || '').trim();
    if (text) {
      const parsed: unknown = JSON.parse(text);
      /* ConvertTo-Json 在只有一个元素时会输出对象而不是数组 —— 统一成数组 */
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      /* 【关键】把 PowerShell 的 null 与「空字符串」都归一成 null，
       * 绝不把空字符串当 0。 */
      raw.disks = arr.map((d) => {
        const row = d as Record<string, unknown>;
        const pick = (k: string): unknown => {
          const v = row[k];
          if (v == null) return null;
          if (typeof v === 'string' && v.trim() === '') return null;
          return v;
        };
        return {
          model: pick('model'),
          mediaType: pick('mediaType'),
          busType: pick('busType'),
          size: pick('size'),
          healthStatus: pick('healthStatus'),
          operationalStatus: pick('operationalStatus'),
          temperature: pick('temperature'),
          powerOnHours: pick('powerOnHours'),
          wear: pick('wear'),
          readErrors: pick('readErrors'),
          writeErrors: pick('writeErrors'),
          startStop: pick('startStop'),
        };
      });
    }
  } catch (err) {
    raw = { disks: [], error: (err as { message?: string }).message };
  }

  const shaped = diskHealth.shape({ disks: raw.disks, isAdmin });
  if (raw.error) shaped.limitations.push('采集过程出错：' + raw.error);
  /* 每块盘附带剩余寿命说明（拿不到 wear 就是 null，界面显示「本机取不到」） */
  for (const d of shaped.disks) d.estimate = diskHealth.estimateRemaining(d.wear);

  diskHealthCache = shaped;
  diskHealthCacheAt = Date.now();
  return shaped;
});

let hwCache: Record<string, unknown> | null = null, hwCacheAt = 0;
/* 【PowerShell 5.1 的日期形态】
 * ConvertTo-Json 会把 DateTime 写成 "/Date(1793413286500)/"（带正斜杠转义）。
 * 派生的 TimeSpan（例如 Win32_Process 的 CreationDate）会写成
 * "/Date(ms)/" 或 {"value":..,"Days":..} 这类对象，两种都要能处理。
 * 这里统一转成毫秒数字；解析不出来就置 null（界面显示「-」，绝不显示 NaN）。
 * 纯函数，供测试直接调。 */
function parsePsDate(v: unknown): number | null {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'object') {
    // TimeSpan / DateTime 的包装对象
    const o = v as { value?: unknown };
    if (typeof o.value === 'number') return o.value;
    return null;
  }
  const s = String(v).trim();
  if (!s) return null;
  // /Date(1793413286500)/ 或 /Date(1234567)/
  const m = s.match(/^\/Date\(([-+]?\d+)\)\/$/);
  if (m) {
    const n = Number(m[1]);
    return Number.isFinite(n) ? n : null;
  }
  // 已经是 ISO 或其它 new Date 可解析的形态
  const t = new Date(s).getTime();
  return Number.isFinite(t) ? t : null;
}
/* 把 os 对象里的日期字段统一成毫秒数字（另附 *Ms 形式的显式字段）。 */
function normalizeDateFields(osObj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = Object.assign({}, osObj);
  for (const k of ['LastBootUpTime', 'InstallDate']) {
    if (k in out) out[k] = parsePsDate(out[k]);
  }
  return out;
}
function toHwList(x: unknown): unknown[] {
  return x == null || x === '' ? [] : (Array.isArray(x) ? x : [x]);
}

function maybeParseJson(v: unknown): unknown {
  if (typeof v !== 'string') return v;
  try { return JSON.parse(v); } catch (e) { return v; }
}

function parseHwJson(stdout: string): Record<string, unknown> {
  if (!stdout.trim()) throw new Error('硬件信息查询失败：' + (stdout || 'PowerShell 无输出'));
  let j: unknown;
  try { j = JSON.parse(stdout); } catch (err) { throw new Error('解析硬件信息失败'); }
  const obj = j as Record<string, unknown>;
  for (const k of Object.keys(obj)) obj[k] = maybeParseJson(obj[k]);
  return obj;
}

interface LogicalDisk { drive: unknown; label: unknown; type: unknown; size: number; free: number }
async function queryLogicalDisks(): Promise<LogicalDisk[]> {
  const parts: LogicalDisk[] = [];
  try {
    const ld = await ps(`@(Get-CimInstance Win32_LogicalDisk | Select-Object DeviceID,VolumeName,DriveType,Size,FreeSpace) | ConvertTo-Json -Compress`, 15000);
    let ldArr: Array<Record<string, unknown>> = [];
    try {
      const parsed: unknown = JSON.parse(ld.stdout || '[]');
      ldArr = (Array.isArray(parsed) ? parsed : [parsed]) as Array<Record<string, unknown>>;
    } catch (err) {}
    for (const d of ldArr) parts.push({ drive: d.DeviceID, label: d.VolumeName || '', type: d.DriveType, size: Number(d.Size) || 0, free: Number(d.FreeSpace) || 0 });
  } catch (err) {}
  return parts;
}

function mergeCpuList(cpuList: Array<Record<string, unknown>>): Record<string, unknown> {
  if (cpuList.length > 1) {
    return Object.assign({}, cpuList[0], {
      Name: cpuList.map(c => c && c.Name).filter(Boolean).join(' / '),
      NumberOfCores: cpuList.reduce((s, c) => s + (Number(c && c.NumberOfCores) || 0), 0),
      NumberOfLogicalProcessors: cpuList.reduce((s, c) => s + (Number(c && c.NumberOfLogicalProcessors) || 0), 0),
    });
  }
  return cpuList[0] || {};
}

function buildHwInfo(j: Record<string, unknown>, parts: LogicalDisk[]): Record<string, unknown> {
  return {
    cpu: mergeCpuList(toHwList(j.cpu) as Array<Record<string, unknown>>),
    board: j.board || {}, bios: j.bios || {},
    gpu: toHwList(j.gpu), disks: toHwList(j.disks),
    os: normalizeDateFields((j.os || {}) as Record<string, unknown>),
    nic: (toHwList(j.nic) as Array<Record<string, unknown>>).filter(n => n.Name),
    battery: j.battery || null,
    temps: (toHwList(j.temps) as Array<Record<string, unknown>>).filter(t => t.CurrentTemperature).map(t => ({ name: t.InstanceName, celsius: Math.round(((t.CurrentTemperature as number) / 10 - 273.15) * 10) / 10 })),
    partitions: parts,
    memTotal: os.totalmem(), memFree: os.freemem(),
    host: os.hostname(), user: os.userInfo().username,
    arch: os.arch(), uptimeS: Math.floor(os.uptime())
  };
}

handle(CH.SYS.HW_INFO, async (e, force: unknown) => {
  if (!force && hwCache && Date.now() - hwCacheAt < 60000) return hwCache;
  const script = `
$ErrorActionPreference='SilentlyContinue'
$cpu = Get-CimInstance Win32_Processor | Select-Object Name,NumberOfCores,NumberOfLogicalProcessors,MaxClockSpeed,LoadPercentage | ConvertTo-Json -Compress
$board = Get-CimInstance Win32_BaseBoard | Select-Object Manufacturer,Product,Version | ConvertTo-Json -Compress
$bios = Get-CimInstance Win32_BIOS | Select-Object Manufacturer,SMBIOSBIOSVersion,ReleaseDate | ConvertTo-Json -Compress
$gpu = Get-CimInstance Win32_VideoController | Select-Object Name,DriverVersion,AdapterRAM,CurrentHorizontalResolution,CurrentVerticalResolution | ConvertTo-Json -Compress
$dd = Get-CimInstance Win32_DiskDrive | Select-Object Model,Size,InterfaceType,MediaType | ConvertTo-Json -Compress
$oss = Get-CimInstance Win32_OperatingSystem | Select-Object Caption,Version,BuildNumber,OSArchitecture,LastBootUpTime,InstallDate | ConvertTo-Json -Compress
$nic = Get-CimInstance Win32_NetworkAdapter -Filter "PhysicalAdapter=True" | Select-Object Name,MACAddress,NetEnabled | ConvertTo-Json -Compress
$battery = Get-CimInstance Win32_Battery | Select-Object EstimatedChargeRemaining,BatteryStatus,DesignVoltage | ConvertTo-Json -Compress
$tmp = Get-CimInstance -Namespace root/wmi -ClassName MSAcpi_ThermalZoneTemperature | Select-Object InstanceName,CurrentTemperature | ConvertTo-Json -Compress
[pscustomobject]@{cpu=$cpu;board=$board;bios=$bios;gpu=$gpu;disks=$dd;os=$oss;nic=$nic;battery=$battery;temps=$tmp} | ConvertTo-Json -Depth 3 -Compress
`;
  const r = await ps(script, 30000);
  const j = parseHwJson(r.stdout.trim() ? r.stdout : r.stderr);
  const parts = await queryLogicalDisks();
  const info = buildHwInfo(j, parts);
  hwCache = info; hwCacheAt = Date.now();
  return info;
});
handle(CH.SYS.POWER, async (e, action: unknown) => {
  // 关机/重启/休眠会造成数据丢失或系统状态中断，必须先在高危功能里开启；
  // 锁屏、睡眠只是待机，不丢数据，不纳入门禁。
  if (DANGEROUS_POWER_ACTIONS.includes(action as string) && !dangerousEnabled('system-power')) {
    throw new Error(dangerousDenied('system-power'));
  }
  switch (action) {
    case 'lock': await runCmd('rundll32.exe', ['user32.dll,LockWorkStation'], { timeout: 5000 }); return true;
    case 'sleep': await runCmd('rundll32.exe', ['powrprof.dll,SetSuspendState', '0,1,0'], { timeout: 5000 }); return true;
    case 'hibernate': spawnDetached('shutdown', ['/h']); return true;
    case 'restart': spawnDetached('shutdown', ['/r', '/t', '0']); return true;
    case 'shutdown': spawnDetached('shutdown', ['/s', '/t', '0']); return true;
    default: throw new Error('未知操作');
  }
});
/* ---------------- 系统还原点 ---------------- */
/* 系统盘根：与 hosts 等系统路径一样按 SystemRoot 推导，不写死 C:\ */
function systemDriveRoot(): string {
  const root = path.parse(process.env.SystemRoot || process.env.windir || 'C:\\Windows').root;
  return root || 'C:\\';
}
/* 把 PowerShell 的错误压成一行可读文本（vssadmin 的报错常带多行横幅） */
function lastErrLines(r: CmdResult | null | undefined, n?: number): string {
  const text = String((r && (r.stderr || r.stdout)) || '').trim();
  const lines = text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  return lines.slice(-(n || 2)).join(' ');
}
/* 【慢查询加缓存】实测单次 sys:restore-list 在本机要数秒，
 * 而它只是只读查询、结果变化慢。缓存 60 秒，
 * 并发调用会合并成一次。渲染层传 { force: true } 可绕过（刷新按钮）。 */
const cRestoreList = makeCached(async () => {
  /* 【查询失败不是错误，是「没有」】系统保护未启用、或本机没有还原点时，
   * Get-ComputerRestorePoint 会非零退出且没有 stdout。用 psSoft 折叠成
   * note，界面照实说，不把整条命令弹出来。 */
  const r = await psSoft(`Get-ComputerRestorePoint -ErrorAction SilentlyContinue | Select-Object SequenceNumber,Description,CreationTime,EventType | ConvertTo-Json -Compress`, 30000);
  let rows: unknown[] = [];
  try { rows = restorePoint.asArray(JSON.parse(r.stdout || '[]')); } catch (err) { rows = []; }
  return {
    points: restorePoint.normalizePoints(rows),
    systemDrive: systemDriveRoot(),
    /* 系统自带「系统还原」界面：只给路径，渲染层不猜盘符 */
    rstrui: path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'rstrui.exe'),
    note: r.failed ? '读取失败：系统保护可能未启用，或当前账户无权限（可用「打开系统还原」查看）' : '',
  };
}, { ttlMs: 60000, name: 'sys:restore-list' });
handle(CH.SYS.RESTORE_LIST, (e, p: { force?: unknown } | null | undefined) => cRestoreList.get(!!(p && p.force)));
/* 【慢查询加缓存】实测单次 sys:restore-storage 在本机要数秒，
 * 而它只是只读查询、结果变化慢。缓存 120 秒，
 * 并发调用会合并成一次。渲染层传 { force: true } 可绕过（刷新按钮）。 */
const cRestoreStorage = makeCached(async () => {
  /* vssadmin 需要管理员；非管理员会输出「没有找到…」或拒绝访问。
   * 解析不出就返回 storage:null + 一句话原因，界面如实显示，不画假进度条。 */
  const r = await psSoft('vssadmin list shadowstorage', 30000);
  const storage = restorePoint.parseVssStorage(r.stdout);
  return {
    storage,
    note: storage ? '' : (r.failed ? '需要管理员权限' : (lastErrLines(r, 2) || 'vssadmin 没有输出可解析的存储信息')),
  };
}, { ttlMs: 120000, name: 'sys:restore-storage' });
handle(CH.SYS.RESTORE_STORAGE, (e, p: { force?: unknown } | null | undefined) => cRestoreStorage.get(!!(p && p.force)));
handle(CH.SYS.RESTORE_CREATE, async (e, description: unknown) => {
  /* 描述会拼进 PowerShell 脚本，必须先净化：换行/回车会变成语句分隔符
   * （本项目在 PowerShell 换行语义上踩过坑），长度也要截断。 */
  const desc = String(description == null ? '' : description)
    .replace(/[\r\n]+/g, ' ').trim().slice(0, 100) || '核核工具箱手动还原点';
  const r = await psSoft(`Checkpoint-Computer -Description ${psSingleQuote(desc)} -RestorePointType MODIFY_SETTINGS -ErrorAction Stop`, 180000);
  if (r.failed || r.code !== 0) throw new Error('创建还原点失败：系统保护可能未启用，或需要管理员权限（可先点「启用系统保护」）');
  return true;
});
handle(CH.SYS.RESTORE_ENABLE, async () => {
  const drive = systemDriveRoot();
  const r = await psSoft(`Enable-ComputerRestore -Drive ${psSingleQuote(drive)} -ErrorAction Stop`, 60000);
  if (r.failed || r.code !== 0) throw new Error('启用系统保护失败：需要管理员权限');
  return true;
});
handle(CH.SYS.RESTORE_DELETE, async (e, mode: unknown) => {
  /* 门禁由 CAP_GATED_CHANNELS 的 sys:restore-delete → restore-point-delete 完成。
   * mode: 'oldest' = 只删最早的一个；其它值按「删全部」处理（界面只有这两个入口）。
   * 注意 /all 会删掉**该卷上的全部卷影副本**，包括备份软件/文件历史用的 ——
   * 界面文案必须把这句话说清楚，不能只说「删除还原点」。 */
  const drive = systemDriveRoot();
  /* 【mode 必须白名单，不能"非 oldest 一律 /all"】
   * 原写法 `mode === 'oldest' ? '/oldest' : '/all'` 是 fail-open 到**更破坏性**的分支：
   * 任何手误（拼错 'oldest'、传了 undefined、未来新增入口传了别的值）都会
   * 删光该卷全部卷影副本（含备份软件/文件历史用的），且不可恢复。
   * 破坏性操作的兜底必须 fail-closed —— 只认界面明确的两个值，其余一律拒绝。 */
  const flag = mode === 'oldest' ? '/oldest' : (mode === 'all' ? '/all' : null);
  if (!flag) throw new Error('删除模式无效（只支持 oldest 或 all），已拒绝操作');
  const r = await psSoft(`vssadmin delete shadows /for=${drive} ${flag} /quiet`, 120000);
  if (r.failed || r.code !== 0) throw new Error('删除还原点失败：需要以管理员身份运行');
  return true;
});
handle(CH.SYS.RECYCLE_EMPTY, async () => {
  /* 【回收站本来就是空的时候，不能报「清空失败」】
   * Clear-RecycleBin 在空回收站上会以非零码退出（"The Recycle Bin is empty"
   * / "回收站为空"）。原实现直接 await ps(...)，这条错误会原样弹到界面，
   * 用户点「清空回收站」得到的是一句红字，看起来像功能坏了。
   * 这里把「空」当成成功（目标状态已经达成），其余失败仍如实上报。 */
  const r = await psSoft('Clear-RecycleBin -Force -ErrorAction Stop', 20000);
  if (r && r.code === 0 && !r.failed) return true;
  const text = lastErrLines(r, 3);
  if (/recycle\s*bin\s+is\s+empty|回收站.*为空|没有可清除|无需清空/i.test(text)) return true;
  throw new Error('清空回收站失败：' + (text || '系统没有返回原因'));
});
/* autostart via registry */
const RUN_KEYS: Array<{ hive: string; key: string; label: string }> = [
  { hive: 'HKCU', key: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', label: '当前用户' },
  { hive: 'HKLM', key: 'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', label: '所有用户' }
];
/* 【自启项的写入/删除必须限定在 Run 白名单内】
 * 这两个通道的参数（key / name / cmd）全部来自渲染层。原实现直接把它们
 * 交给 `reg delete` / `reg add`，于是渲染层只要改一个参数就能删掉或改写
 * HKCU/HKLM 下**任意**注册表值（例如系统策略、浏览器配置），远超「管理
 * 自启项」这个功能应有的权限。list/inventory 只产出 RUN_KEYS 里的键，
 * 正常路径不会有别的值；这里做 fail-closed 校验，同时挡掉缺字段时的
 * TypeError（`item.key` 为 undefined 会抛 "Cannot read properties of undefined"）。 */
interface AutostartItem { hive: string; key: string; label: string; name: string; type: string; cmd: string }
function normAutostartItem(item: unknown): AutostartItem {
  const it = (item && typeof item === 'object') ? item as { key?: unknown; name?: unknown; type?: unknown; cmd?: unknown } : {};
  const key = String(it.key == null ? '' : it.key).trim();
  const hit = RUN_KEYS.find(k => k.key.toLowerCase() === key.toLowerCase());
  if (!hit) throw new Error('无效的自启项：注册表键不在 Run 白名单内');
  const name = String(it.name == null ? '' : it.name).trim();
  if (!name) throw new Error('无效的自启项：缺少名称');
  return { hive: hit.hive, key: hit.key, label: hit.label, name, type: String(it.type || 'REG_SZ'), cmd: String(it.cmd == null ? '' : it.cmd) };
}
/* 读注册表 Run 键。抽成函数是为了让 autostart:inventory 复用同一份实现 ——
 * 否则「自启项列表」与「自启来源汇总」里的 Run 部分会各写一遍、迟早漂移。 */
async function collectRunItems(): Promise<AutostartItem[]> {
  const out: AutostartItem[] = [];
  for (const rk of RUN_KEYS) {
    try {
      const r = await runCmd('reg', ['query', rk.key], { timeout: 10000, encoding: 'gbk', allowNonZero: true });
      for (const line of r.stdout.split(/\r?\n/)) {
        const m = line.match(/^\s{4}(.+?)\s{2,}REG_(\S+)\s{4}(.*)$/);
        if (m) out.push({ hive: rk.hive, key: rk.key, label: rk.label, name: m[1], type: 'REG_' + m[2], cmd: m[3].trim() });
      }
    } catch (err) { /* HKLM may fail silently */ }
  }
  return out;
}
handle(CH.AUTOSTART.LIST, () => collectRunItems());

/* 【其他自启来源：只读汇总】启动文件夹 / 计划任务 / 自动启动的服务。
 * 这三类只展示、不代改：
 *   · 计划任务与服务改动需要系统工具/管理员，第三方工具代改风险太高
 *     （删错计划任务能毁掉系统更新、备份、驱动安装）；
 *   · 所以界面只给「打开对应系统界面」，让用户在自己的工具里动手。
 * 归一化规则在 lib/startup-inventory.js（有单测），这里只负责取数。 */
/* 【慢查询加缓存】实测单次 autostart:inventory 在本机要数秒，
 * 而它只是只读查询、结果变化慢。缓存 120 秒，
 * 并发调用会合并成一次。渲染层传 { force: true } 可绕过（刷新按钮）。 */
const cAutostartInventory = makeCached(async () => {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const programData = process.env.ProgramData || process.env.ALLUSERSPROFILE || 'C:\\ProgramData';
  const sysRoot = process.env.SystemRoot || 'C:\\Windows';
  const run = await collectRunItems();

  const dirSpec = [
    { label: '当前用户启动文件夹', dir: path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup') },
    { label: '所有用户启动文件夹', dir: path.join(programData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup') },
  ];
  const startupDirs: Array<{ label: string; dir: string; items: unknown[]; exists: boolean }> = [];
  for (const d of dirSpec) {
    let items: unknown[] = [];
    try {
      items = startupInventory.normalizeStartupFolder(await fsp.readdir(d.dir, { withFileTypes: true }), d.dir);
    } catch (err) { items = []; }
    startupDirs.push({ label: d.label, dir: d.dir, items, exists: fs.existsSync(d.dir) });
  }

  const parseArray = (text: unknown): unknown[] => {
    try { return startupInventory.asArray(JSON.parse(String(text || '[]'))); }
    catch (err) { return []; }
  };
  /* 【两条 PowerShell 并行，且把系统自带任务在 PowerShell 侧就过滤掉】
   * 实测串行 + 全量：Get-ScheduledTask 4.7s / 19KB，服务 2s，合计 >6s；
   * 改成「服务端 Where 过滤 + 并行」后约 2.5s（19KB → 1.3KB）。
   * 页面打开后要等这么久才出内容，用户会以为卡住了。 */
  let tasks: unknown[] = [];
  let services: unknown[] = [];
  const [tasksProc, svcProc] = await Promise.all([
    psSoft(`Get-ScheduledTask -ErrorAction SilentlyContinue | Where-Object { $_.TaskPath -notlike '\\Microsoft\\*' } | Select-Object TaskName,TaskPath,State | ConvertTo-Json -Compress`, 20000),
    psSoft(`Get-CimInstance Win32_Service -Filter "StartMode='Auto'" | Select-Object Name,DisplayName,State,StartMode | ConvertTo-Json -Compress`, 20000),
  ]);
  tasks = startupInventory.normalizeTasks(parseArray(tasksProc.stdout));
  services = startupInventory.normalizeServices(parseArray(svcProc.stdout));

  return {
    run,
    startupDirs,
    tasks,
    services,
    /* 系统面板入口：由主进程给出绝对路径，渲染层不猜盘符 */
    panels: {
      tasks: path.join(sysRoot, 'System32', 'taskschd.msc'),
      services: path.join(sysRoot, 'System32', 'services.msc'),
    },
  };
}, { ttlMs: 120000, name: 'autostart:inventory' });
handle(CH.AUTOSTART.INVENTORY, (e, p: { force?: unknown } | null | undefined) => cAutostartInventory.get(!!(p && p.force)));
handle(CH.AUTOSTART.DELETE, async (e, item: unknown, permanent?: unknown) => {
  const it = normAutostartItem(item);
  if (permanent) {
    await runCmd('reg', ['delete', it.key, '/v', it.name, '/f'], { timeout: 10000 });
    return true;
  }
  // disable = backup + delete
  const cur = storeGet('autostartBackup', []);
  const bak = Array.isArray(cur) ? cur : [];   // store 损坏成 null/对象时不能 .find
  /* 【删除失败必须把刚写进去的备份撤掉】
   * 原顺序是「先登记备份、再删注册表」且不判删除结果：HKLM 的项在非管理员
   * 下一个 reg delete 就失败（runCmd 抛错），配置里却已经留下一条「已禁用」记录 ——
   * 界面把这一项列进「已禁用」列表，而它其实还在自启，用户以为已经关掉了。
   * 删除失败时回滚到操作前的数组再抛，保证「列在已禁用里」= 真的删掉了。 */
  const before = bak.slice();
  if (!bak.find(b => b && b.hive === it.hive && b.name === it.name)) { bak.push(it); storeSet('autostartBackup', bak); }
  try {
    await runCmd('reg', ['delete', it.key, '/v', it.name, '/f'], { timeout: 10000 });
  } catch (err) {
    storeSet('autostartBackup', before);
    throw err;
  }
  return true;
});
handle(CH.AUTOSTART.ENABLE, async (e, item: unknown) => {
  const it = normAutostartItem(item);
  /* /t 必须带 REG_ 前缀！实测（Windows 11 + Node 24）：
       reg add ... /t REG_SZ   -> 成功
       reg add ... /t SZ       -> "无效语法" 失败
     曾有人误以为 reg 只认 SZ，建议去掉前缀 —— 那会让「恢复启用」永远失败。
     item.type 在 autostart:list 里就是按 'REG_' + m[2] 存的，这里直接用。 */
  const rawType = it.type.trim().toUpperCase();
  const type = rawType.startsWith('REG_') ? rawType : 'REG_' + rawType;
  await runCmd('reg', ['add', it.key, '/v', it.name, '/t', type, '/d', it.cmd, '/f'], { timeout: 10000 });
  const cur = storeGet('autostartBackup', []);
  const bak = (Array.isArray(cur) ? cur : []).filter(b => b && !(b.hive === it.hive && b.name === it.name));
  storeSet('autostartBackup', bak);
  return true;
});
handle(CH.AUTOSTART.DISABLED_LIST, () => {
  const cur = storeGet('autostartBackup', []);
  return Array.isArray(cur) ? cur : [];
});

/* hosts */
const HOSTS_PATH = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'drivers', 'etc', 'hosts');
handle(CH.HOSTS.READ, async () => ({ content: await fsp.readFile(HOSTS_PATH, 'utf8'), path: HOSTS_PATH }));
/* hosts 写入/还原串行化。
 * 两个窗口（主窗 + 弹出工具窗）可以同时点「应用」。原实现共用固定的
 * `%SystemRoot%\System32\drivers\etc\hosts.hehe.tmp` / `.hehe.restore.tmp`：
 * A 刚把内容写进 tmp，B 又覆盖同一文件，随后两个 rename/rm 交错，可能把
 * 系统 hosts 短暂删掉、甚至把 B 的内容当成 A 的结果。备份名带随机后缀挡不住
 * 这个竞态 —— 必须让整段「备份 → 写 tmp → 替换 → flushdns」互斥。 */
let hostsChain: Promise<unknown> = Promise.resolve();
function withHostsLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = hostsChain.then(fn, fn);
  hostsChain = run.then(() => undefined, () => undefined);
  return run;
}
handle(CH.HOSTS.WRITE, async (e, content: unknown) => withHostsLock(async () => {
  if (typeof content !== 'string') throw new Error('hosts 内容必须是文本');
  // 直接覆盖系统 hosts 有风险（写入中途失败会留下半截文件，影响全机 DNS）。
  // 先自动备份，再写临时文件后原子替换。
  const dir = path.join(app.getPath('userData'), 'hosts-backup');
  const backupState = { backedUp: false };
  try {
    await fsp.mkdir(dir, { recursive: true });
    // 备份名精确到毫秒 + 随机后缀：只到秒的话，同一秒内连点两次保存会互相覆盖备份，
    // 第一次那份（可能才是正确的）就没了。
    const name = `hosts-${timeStamp.localStampDashMs(new Date())}-${crypto.randomBytes(2).toString('hex')}.bak`;
    await fsp.copyFile(HOSTS_PATH, path.join(dir, name));
    backupState.backedUp = true;
  } catch (err) {
    // 备份失败必须中止：没有退路时覆盖 hosts，一旦写入出问题用户无法恢复原文件。
    // 原实现是「备份失败不阻断」，等于拿用户的系统 hosts 赌一把。
    throw new Error('备份当前 hosts 失败，已中止写入（避免无法恢复）：' + fmtErr(err));
  }
  const tmp = HOSTS_PATH + '.hehe.tmp';
  try {
    await fsp.writeFile(tmp, content, 'utf8');
  } catch (err) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw new Error('写入临时文件失败，原 hosts 未被改动：' + fmtErr(err));
  }
  try {
    await fsp.rename(tmp, HOSTS_PATH);
  } catch (err) {
    // Windows 上目标存在时 rename 会失败。退化为「删旧 + 改名」，
    // 关键是不要退化成直接 writeFile(HOSTS_PATH)：那是 O_TRUNC 覆盖写，
    // 中途失败会留下半截 hosts，影响全机 DNS。
    await fsp.rm(HOSTS_PATH, { force: true }).catch(() => {});
    try {
      await fsp.rename(tmp, HOSTS_PATH);
    } catch (err2) {
      // 到这里 hosts 已被删、tmp 还在。**必须先用 tmp 把 hosts 补回来，再清理 tmp** ——
      // 顺序反了（先 rm(tmp) 再 copyFile(tmp)）就等于把系统 hosts 彻底弄丢：
      // 原文件已删、唯一副本也被删，只剩 userData 里的备份，全机 DNS 直接断。
      let restored = false;
      try {
        await fsp.copyFile(tmp, HOSTS_PATH);
        restored = true;
      } catch (e3) {
        // 连复制都失败：至少别删 tmp，让用户/运维还有机会手工恢复
        throw new Error('替换 hosts 失败且无法恢复：' + fmtErr(err2) + '；临时文件已保留在 ' + tmp + '，备份在 ' + dir);
      }
      if (restored) await fsp.rm(tmp, { force: true }).catch(() => {});
      throw new Error('替换 hosts 失败：' + fmtErr(err2) + '（原 hosts 已从临时文件恢复，已保留备份）');
    }
  }
  try { await runCmd('ipconfig', ['/flushdns'], { timeout: 10000 }); } catch (err) {}
  return true;
}));
/* 手动备份也必须并进同一把 hosts 锁：它与 WRITE/RESTORE 共用同一个
 * hosts-backup 目录，且备份要在「写之前」还是「写之后」取文件，取决于
 * 它排在哪一步。不串行的话，用户一边点备份一边写 hosts，备份里可能是
 * 半写状态的文件，真出问题时拿来还原反而把半截内容写回去。 */
handle(CH.HOSTS.BACKUP, async () => withHostsLock(async () => {
  const dir = path.join(app.getPath('userData'), 'hosts-backup');
  await fsp.mkdir(dir, { recursive: true });
  const name = `hosts-${timeStamp.localStampDashMs(new Date())}-${crypto.randomBytes(2).toString('hex')}.bak`;
  await fsp.copyFile(HOSTS_PATH, path.join(dir, name));
  return { name };
}));
handle(CH.HOSTS.BACKUPS, async () => {
  const dir = path.join(app.getPath('userData'), 'hosts-backup');
  try { return (await fsp.readdir(dir)).map(n => path.join(dir, n)).reverse(); } catch (err) { return []; }
});
async function validateHostsBackupPath(backupPath: unknown, dir: string): Promise<string> {
  const abs = path.resolve(String(backupPath || ''));
  if (!abs.startsWith(dir + path.sep) || !/\.bak$/i.test(abs)) {
    throw new Error('备份文件无效：只能还原本机生成的 hosts 备份');
  }
  if (!(await pathExists(abs))) throw new Error('备份文件不存在：' + path.basename(abs));
  let realDir = dir, realAbs = abs;
  try { realDir = fs.realpathSync.native(dir); } catch (err) {}
  try { realAbs = fs.realpathSync.native(abs); } catch (err) {}
  if (!realAbs.startsWith(realDir + path.sep) || !/\.bak$/i.test(realAbs)) {
    throw new Error('备份文件无效：只能还原本机生成的 hosts 备份');
  }
  const lst = await fsp.lstat(realAbs).catch(() => null);
  if (!lst || !lst.isFile() || lst.isSymbolicLink()) throw new Error('备份文件无效：不是普通文件');
  return realAbs;
}

async function savePreRestoreHosts(dir: string): Promise<void> {
  const stamp = timeStamp.localStampDashMs(new Date()) + '-' + crypto.randomBytes(2).toString('hex');
  try {
    await fsp.copyFile(HOSTS_PATH, path.join(dir, `hosts-prerestore-${stamp}.bak`));
  } catch (err) {
    throw new Error('备份当前 hosts 失败，已中止还原（避免无法退回）：' + fmtErr(err));
  }
}

async function replaceHostsAtomically(abs: string, tmp: string): Promise<void> {
  let tmpReady = false;
  try {
    await fsp.copyFile(abs, tmp);
    tmpReady = true;
    await fsp.rename(tmp, HOSTS_PATH);
  } catch (err) {
    if (!tmpReady) {
      await fsp.rm(tmp, { force: true }).catch(() => {});
      throw new Error('还原 hosts 失败，原 hosts 未被改动：' + fmtErr(err));
    }
    try {
      await fsp.rm(HOSTS_PATH, { force: true });
      await fsp.rename(tmp, HOSTS_PATH);
    } catch (err2) {
      try {
        await fsp.copyFile(tmp, HOSTS_PATH);
        await fsp.rm(tmp, { force: true }).catch(() => {});
      } catch (e3) {
        throw new Error('还原 hosts 失败且无法恢复：' + fmtErr(err2) +
          '；临时文件已保留在 ' + tmp + '，当前 hosts 的备份在 hosts-backup 目录');
      }
      throw new Error('还原 hosts 失败：' + fmtErr(err2) + '（原 hosts 已从临时文件恢复，已保留备份）');
    }
  }
}

handle(CH.HOSTS.RESTORE, async (e, backupPath: unknown) => withHostsLock(async () => {
  const dir = path.resolve(path.join(app.getPath('userData'), 'hosts-backup'));
  const abs = await validateHostsBackupPath(backupPath, dir);
  await savePreRestoreHosts(dir);
  const tmp = HOSTS_PATH + '.hehe.restore.tmp';
  await replaceHostsAtomically(abs, tmp);
  try { await runCmd('ipconfig', ['/flushdns'], { timeout: 10000 }); } catch (err) {}
  return true;
}));


  /* 【预热入口】启动后在后台跑一遍这三个查询，把缓存填好。
   * 这样用户点进系统工具页时是秒开，而不是等 4.5 秒。
   * 串行 + 间隔的原因见 lib/query-cache.js 的 warmUp 注释。 */
  return {
    warm: async () => {
      await cRestoreList.get().catch(() => {});
      await new Promise((r) => setTimeout(r, 200));
      await cRestoreStorage.get().catch(() => {});
      await new Promise((r) => setTimeout(r, 200));
      await cAutostartInventory.get().catch(() => {});
    },
  };
};