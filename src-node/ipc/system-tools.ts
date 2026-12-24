/* 系统工具域：WiFi 密码 / 本地 TTS / 服务与电源计划。
 *
 * 从 main.js 搬出。所有能力（handle / ps / runCmd / jobs / spawn …）由调用方注入，
 * 模块不 require main.js，避免循环依赖，也便于单独加载测试。
 * 高危门禁仍由 main.js 包装后的 handle 负责，这里不重复实现。
 */
import pathModule = require('path');

interface ChannelsLike {
  WIFI: { PROFILES: string; KEY: string };
  TTS: { VOICES: string; SPEAK: string; WAV: string };
  SVC: { LIST: string; ACTION: string };
  POWER: { LIST: string; SET: string };
}
const CH = require('../lib/channels').CHANNELS as ChannelsLike;
const { psExe } = require('../lib/ps-path') as { psExe(): string };

interface RunCmdResult { code: number; stdout: string; stderr: string }
interface RunCmdOpts { timeout?: number; encoding?: string; allowNonZero?: boolean }
interface CmdResult { stdout?: string; stderr?: string; code?: number }
interface ChildProcLike {
  pid?: number;
  on(event: string, fn: () => void): unknown;
}
interface JobsLike { set(id: string, job: { cancel: () => void }): unknown; delete(id: string): unknown }
interface PathGuardLike {
  checkOverwritable(p: string): { code: string; reason: string } | null;
  err(code: string, reason: string, advice?: string): Error;
}
interface TempNamesLike { writeTmp(out: string, tag: string): string }
interface CachedLike<T> { get(force?: boolean): Promise<T> }
interface FspLike {
  mkdir(p: string, opts: { recursive: boolean }): Promise<unknown>;
  readFile(p: string): Promise<Buffer>;
  rm(p: string, opts: { force: boolean }): Promise<unknown>;
}
interface CryptoLike { randomBytes(n: number): Buffer }
interface SystemToolsDeps {
  handle: <A extends unknown[]>(channel: string, fn: (e: unknown, ...args: A) => unknown) => void;
  ps: (script: string, timeout?: number) => Promise<CmdResult>;
  runCmd: (cmd: string, args: string[], opts?: RunCmdOpts) => Promise<RunCmdResult>;
  jobs: JobsLike;
  nextJobSeq: () => number;
  send: (event: string, data?: unknown) => void;
  spawn: (cmd: string, args: string[], opts?: { windowsHide?: boolean }) => ChildProcLike;
  spawnDetached: (cmd: string, args: string[], opts?: Record<string, unknown>) => unknown;
  path: typeof pathModule;
  fsp: FspLike;
  crypto: CryptoLike;
  pathGuard: PathGuardLike;
  tempNames: TempNamesLike;
  writeFileAtomic: (file: string, data: Buffer | string) => Promise<unknown>;
  pathExists: (p: string) => Promise<boolean>;
  makeCached: <T>(fn: () => Promise<T>, opts: { ttlMs: number; name: string }) => CachedLike<T>;
  dangerousEnabled: (cap: string) => boolean;
  dangerousDenied: (cap: string) => string;
}
interface TtsSpeakPayload { text?: unknown; voice?: unknown; rate?: unknown; volume?: unknown }
interface TtsWavPayload extends TtsSpeakPayload { out?: unknown }
interface SvcRow { Name?: string; DisplayName?: string; Status?: number | string; StartType?: unknown }

function ttsEsc(s: unknown): string { return String(s == null ? '' : s).replace(/'/g, "''"); }
/** 把界面传来的数值夹到合法范围；非数字回落到默认值。
 * 旧写法直接 `[int]${Math.max(..., volume)}`，volume 是 "abc" 时会生成
 * `[int]NaN` —— PowerShell 抛错，用户只看到一句看不懂的异常。 */
function ttsInt(v: unknown, min: number, max: number, def: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export = function register(deps: SystemToolsDeps) {
  const {
    handle, ps, runCmd, jobs, nextJobSeq, send, spawn, spawnDetached,
    path, fsp, crypto, pathGuard, tempNames, writeFileAtomic, pathExists,
    makeCached, dangerousEnabled, dangerousDenied,
  } = deps;


/* ================= IPC: WiFi 密码查看 ================= */
handle(CH.WIFI.PROFILES, async () => {
  const r = await runCmd('netsh', ['wlan', 'show', 'profiles'], { timeout: 15000, encoding: 'gbk', allowNonZero: true });
  const names: string[] = [];
  for (const line of r.stdout.split(/\r?\n/)) {
    const m = line.match(/(?:所有用户配置文件|All User Profile)\s*:\s*(.+)$/);
    if (m) names.push(m[1].trim());
  }
  if (!names.length) throw new Error('未找到已保存的 WiFi 配置文件（可能没有无线网卡或未连接过 WiFi）');
  return { names };
});
handle(CH.WIFI.KEY, async (e, name: unknown) => {
  const r = await runCmd('netsh', ['wlan', 'show', 'profile', 'name=' + String(name), 'key=clear'], { timeout: 15000, encoding: 'gbk' });
  const out = r.stdout;
  /* 【必须逐行取，不能对整段跑 /...$/】 */
  const kvOf = (re: RegExp): string => {
    const line = String(out || '').split(/\r?\n/).find((l) => re.test(l)) || '';
    const m = line.match(/[:：]\s*(.*)$/);
    return m ? m[1].trim() : '';
  };
  const key = kvOf(/关键内容|Key Content/i);
  const auth = kvOf(/身份验证|Authentication/i);
  return { key, auth, raw: out };
});

/* ================= IPC: 文本朗读（System.Speech 本地 TTS） ================= */
/* 【慢查询加缓存】实测单次 tts:voices 在本机要数秒，
 * 而它只是只读查询、结果变化慢。缓存 300 秒，
 * 并发调用会合并成一次。渲染层传 { force: true } 可绕过（刷新按钮）。 */
const cTtsVoices = makeCached(async () => {
  const r = await ps(`Add-Type -AssemblyName System.Speech; $p=New-Object System.Speech.Synthesis.SpeechSynthesizer; @($p.GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Name }) | ConvertTo-Json -Compress`, 25000);
  let arr: unknown;
  try { arr = JSON.parse(r.stdout || '[]'); } catch (e) { arr = []; }
  if (!Array.isArray(arr)) arr = [arr];
  return { voices: (arr as unknown[]).filter(Boolean) };
}, { ttlMs: 300000, name: 'tts:voices' });
handle(CH.TTS.VOICES, (e, p?: { force?: unknown }) => cTtsVoices.get(!!(p && p.force)));
handle(CH.TTS.SPEAK, (e, payload: TtsSpeakPayload) => {
  const { text, voice, rate, volume } = payload;
  const id = 'tts' + nextJobSeq();
  /* 渲染层已经拦 5000 字，但 IPC 不能只靠界面：整段一次性 Speak 会把
   * 主进程锁在语音引擎里，停止按钮也要等它自己结束。 */
  if (String(text == null ? '' : text).length > 5000) throw new Error('文本过长（>5000 字），请分段朗读');
  const safeRate = ttsInt(rate, -10, 10, 0);
  const safeVolume = ttsInt(volume, 0, 100, 100);
  const script = `Add-Type -AssemblyName System.Speech; $p=New-Object System.Speech.Synthesis.SpeechSynthesizer;` +
    (voice ? `try{$p.SelectVoice('${ttsEsc(voice)}')}catch{};` : '') +
    `$p.Rate=[int]${safeRate};$p.Volume=[int]${safeVolume};$p.Speak('${ttsEsc(text)}')|Out-Null`;
  const proc = spawn(psExe(), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { windowsHide: true });
  const kill = (): void => { try { spawnDetached('taskkill', ['/pid', String(proc.pid), '/t', '/f']); } catch (e) { /* 进程已退出 */ } };
  jobs.set(id, { cancel: kill });
  /* 【必须挂 error 监听】powershell.exe 起不来时（被安全软件拦住、PATH 被改）
   * 这个 spawn 会 emit 'error'，而这里原来只有 'exit' ——
   * 没有 error 监听时它会升级成 uncaughtException，用户点「朗读」
   * 换来的是整个程序崩掉 + 下次启动标「上次异常退出」。 */
  proc.on('error', () => { jobs.delete(id); send('job:stream', { id, data: JSON.stringify({ done: true }) }); });
  proc.on('exit', () => { jobs.delete(id); send('job:stream', { id, data: JSON.stringify({ done: true }) }); });
  return { id };
});
handle(CH.TTS.WAV, async (e, payload: TtsWavPayload) => {
  const { text, out, voice, rate, volume } = payload;
  if (!out || typeof out !== 'string') throw new Error('导出路径无效');
  /* 导出会先在目标同目录写 .hehe-w-* 临时 WAV，再原子替换。临时文件
   * 也属于「往这个目录写」，所以覆盖闸门必须在 mkdir/合成**之前**：
   * 原实现只靠最后的 writeFileAtomic 兜底，保护目录里仍会被创建临时文件
   * （甚至先白白合成整段语音）。 */
  const outBad = pathGuard.checkOverwritable(out);
  if (outBad) throw pathGuard.err(outBad.code, outBad.reason, '请换一个导出路径（不要指向系统目录或盘符根）');
  if (String(text == null ? '' : text).length > 5000) throw new Error('文本过长（>5000 字），请分段导出');
  /* 【先写临时文件，成功后再原子替换】SetOutputToWaveFile 是直接创建/截断
   * 目标文件的：语音合成到一半失败（音色不可用、磁盘满、进程被杀）时，
   * 用户原有的同名 WAV 已经被截断成半截。 */
  const tag = process.pid + '-' + Date.now() + '-' + crypto.randomBytes(3).toString('hex');
  const tmp = tempNames.writeTmp(out, tag) + '.wav';
  await fsp.mkdir(path.dirname(tmp), { recursive: true });
  const safeRate = ttsInt(rate, -10, 10, 0);
  /* 【导出要跟试听一致】旧实现只传 rate，界面上的音量滑杆对导出的 WAV
   * 完全无效：用户把音量调到 20 导出，文件仍是 100。这里补 Volume。 */
  const safeVolume = ttsInt(volume, 0, 100, 100);
  const script = `Add-Type -AssemblyName System.Speech; $p=New-Object System.Speech.Synthesis.SpeechSynthesizer;` +
    (voice ? `try{$p.SelectVoice('${ttsEsc(voice)}')}catch{};` : '') +
    `$p.Rate=[int]${safeRate};$p.Volume=[int]${safeVolume};$p.SetOutputToWaveFile('${ttsEsc(tmp)}');$p.Speak('${ttsEsc(text)}');$p.Dispose();Write-Output OK`;
  try {
    const r = await ps(script, 300000);
    if (!(await pathExists(tmp))) throw new Error('导出失败' + (r.stderr ? '：' + r.stderr.slice(0, 200) : ''));
    /* writeFileAtomic 自带覆盖闸门（关键目录 / 其他用户目录），并在
     * Windows rename 失败时走「备份 → 就位 → 删备份」的可回滚流程。 */
    const buf = await fsp.readFile(tmp);
    await writeFileAtomic(out, buf);
    return { out, size: buf.length };
  } finally {
    try { await fsp.rm(tmp, { force: true }); } catch (err) { /* 临时文件清理失败忽略 */ }
  }
});

/* ================= IPC: 服务与电源计划 ================= */
// ServiceControllerStatus 枚举：1=Stopped 2=StartPending 3=StopPending 4=Running 5=ContinuePending 6=PausePending 7=Paused
// ConvertTo-Json 会把枚举序列化成数字，直接传给渲染端会与字符串 'Running' 比对不上，
// 导致所有服务都显示成「已停止」、「停止」按钮永远不出现。这里统一转成字符串。
const SVC_STATUS: Record<number, string> = { 1: 'Stopped', 2: 'StartPending', 3: 'StopPending', 4: 'Running', 5: 'ContinuePending', 6: 'PausePending', 7: 'Paused' };
handle(CH.SVC.LIST, async () => {
  const r = await ps(`@(Get-Service | Select-Object Name,DisplayName,Status,StartType | ConvertTo-Json -Compress)`, 30000);
  let arr: unknown;
  try { arr = JSON.parse(r.stdout || '[]'); } catch (e) { arr = []; }
  if (!Array.isArray(arr)) arr = [arr];
  return (arr as SvcRow[]).map(s => ({
    Name: s.Name,
    DisplayName: s.DisplayName || s.Name,
    Status: typeof s.Status === 'number' ? (SVC_STATUS[s.Status] || String(s.Status)) : String(s.Status || ''),
    StartType: s.StartType,
  }));
});
/* 关键服务黑名单：停掉它们会造成难以察觉的长期系统损坏
 *   rpcss/dcomlaunch -> RPC 与 COM 基础，停掉大量程序立即失效
 *   eventsystem/eventlog -> 事件日志，丢了就查不到故障记录
 *   bits -> 后台传输，停掉 Windows Update / 商店更新全挂
 *   windefend -> Defender，停掉等于裸奔
 *   schedule -> 任务计划，所有计划任务失效
 *   plugplay / power -> 设备即插即用与电源管理
 *   cryptsvc -> 加密服务，证书/HTTPS 相关全线异常
 *   wuauserv -> Windows Update
 *   msiserver -> Windows Installer，装/卸软件会失败 */
const PROTECTED_SVCS = new Set([
  'rpcss', 'dcomlaunch', 'eventsystem', 'eventlog', 'bits', 'windefend',
  'schedule', 'plugplay', 'power', 'cryptsvc', 'wuauserv', 'msiserver',
  'lsm', 'samss', 'winmgmt', 'themes', 'audiosrv', 'dhcp', 'dnscache',
  'lanmanworkstation', 'nsi',
]);
handle(CH.SVC.ACTION, async (e, name: string, action: string) => {
  if (!['start', 'stop'].includes(action)) throw new Error('不支持的操作');
  if (typeof name !== 'string' || !name.trim() || /[\r\n]/.test(name)) throw new Error('服务名无效');
  // 启动服务是无害的恢复操作；停止服务会让依赖它的程序异常退出，才需要高危授权
  if (action === 'stop' && !dangerousEnabled('service-stop')) throw new Error(dangerousDenied('service-stop'));
  if (action === 'stop' && PROTECTED_SVCS.has(String(name || '').toLowerCase())) {
    throw new Error(`拒绝停止系统关键服务：${name}。停止它会导致系统功能异常（网络/DNS/更新/安全组件等），且难以察觉。`);
  }
  const r = await runCmd('sc.exe', [action, name], { timeout: 30000, encoding: 'gbk', allowNonZero: true });
  /* 【sc.exe 的失败信息会走 stdout，不能只看 stderr】 */
  const text = [String(r.stdout || ''), String(r.stderr || '')].filter((s) => s.trim()).join('\n');
  if (r.code !== 0) {
    const tail = text.split(/\r?\n/).filter((l) => l.trim()).slice(-3).join(' ');
    throw new Error(tail || '操作失败（启动/停止服务通常需要管理员权限）');
  }
  /* 退出码为 0 但输出里带「失败」的情形（少见但确实有过）也算失败 */
  if (/失败\s*\d+|FAILED\s+\d+/i.test(text)) {
    const tail = text.split(/\r?\n/).filter((l) => l.trim()).slice(-3).join(' ');
    throw new Error(tail);
  }
  return true;
});
handle(CH.POWER.LIST, async () => {
  const r = await runCmd('powercfg', ['/list'], { timeout: 15000, encoding: 'gbk', allowNonZero: true });
  const plans: Array<{ guid: string; name: string; active: boolean }> = [];
  for (const line of r.stdout.split(/\r?\n/)) {
    const m = line.match(/([0-9a-fA-F-]{36})\s+(.+?)\s*(\*)?\s*$/);
    if (m) plans.push({ guid: m[1], name: m[2].trim(), active: !!m[3] });
  }
  return plans;
});
handle(CH.POWER.SET, async (e, guid: unknown) => {
  await runCmd('powercfg', ['/setactive', String(guid)], { timeout: 15000, encoding: 'gbk' });
  return true;
});

/* 主进程启动预热用：只读 TTS 音色缓存，失败由调用方吞掉。 */
return { warm: () => cTtsVoices.get().catch(() => {}) };
};