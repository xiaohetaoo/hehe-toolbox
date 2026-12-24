/* 进程执行域：运行命令 / 结束进程 / 进程快照 / 电源命令门禁。
 *
 * 【从 main.js 搬出来的原因】
 * main.js 一度 6000+ 行、20+ 个 IPC 域挤在一个文件里。这一批是「执行外部命令
 * 与管理进程」的一组，与系统信息、文件操作都不重叠。
 *
 * 【拆分纪律】与已拆的 net-lan / fs-ops / sys-info 等一致：
 * · 整段照抄，只做机械替换（外部能力通过 ctx 注入）
 * · handle 必须用注入的那个 —— CAP_GATED_CHANNELS 门禁只在 main.js 的包装层里
 * · 被其他域共用的实现（killProcessChecked 等）由本模块反向导出
 * · 电源命令判据来自 lib/power-gate.js，不在这里重写一遍
 */

const { spawn } = require('child_process') as {
  spawn(cmd: string, args: string[], opts: { windowsHide: boolean; cwd?: string }): ChildProcLike;
};
import path = require('path');
const powerGate = require('../lib/power-gate') as {
  isPowerCommand(cmd: string): boolean;
  checkPowerGate(cmd: string, allowed: boolean): string | null | undefined;
};
const netParse = require('../lib/net-parse') as {
  parseNetstat(stdout: string): unknown;
  connectionsOf(parsed: unknown, pid: number): Record<string, unknown>;
};
const jobId = require('../lib/job-id') as { labelFor(id: string): string };
interface ChannelsLike {
  EXEC: { RUN: string; STREAM: string };
  JOB: { KILL: string; LIST: string };
  PROC: { LIST: string; DETAIL: string; KILL: string };
}
const CH = require('../lib/channels').CHANNELS as ChannelsLike;
const { normalizePowerShell } = require('../lib/ps-path') as { normalizePowerShell(cmd: string): string };

interface CodedError extends Error { code?: string }
interface CmdResult { code?: number; stdout?: string; stderr?: string }
interface PsResult { stdout?: string; stderr?: string }
interface ChildProcLike {
  pid?: number;
  stdout: { on(event: 'data', cb: (d: Buffer) => void): unknown };
  stderr: { on(event: 'data', cb: (d: Buffer) => void): unknown };
  on(event: 'error', cb: (err: unknown) => void): unknown;
  on(event: 'exit', cb: (code: number | null) => void): unknown;
  kill(signal?: string): void;
}
interface JobHandle { cancel: () => void }
interface JobsLike {
  set(id: string, job: JobHandle & Record<string, unknown>): unknown;
  delete(id: string): unknown;
  get(id: string): ({ cancel?: () => void } & Record<string, unknown>) | undefined;
  entries(): IterableIterator<[string, unknown]>;
  cancelIfOwnedBy?(id: string, caller: number | null): unknown;
}
interface ProcSnapEntry { cpu?: number | null }
interface ProcSnap { t: number; map: Map<number, ProcSnapEntry> }
interface ExecProcessDeps {
  handle: <A extends unknown[]>(channel: string, fn: (e: unknown, ...args: A) => unknown) => void;
  send: (event: string, data?: unknown) => void;
  runCmd: (cmd: string, args: string[], opts?: { cwd?: string; timeout?: number; encoding?: string; allowNonZero?: boolean }) => Promise<CmdResult>;
  ps: (script: string, timeout?: number, cwd?: string) => Promise<PsResult>;
  fmtErr: (err: unknown) => string;
  spawnDetached: (cmd: string, args: string[]) => unknown;
  dangerousEnabled: (cap: string) => boolean;
  dangerousDenied: (cap: string) => string;
  isWin: boolean;
  cpuCoreCount: () => number;
  als: { getStore(): { sender?: { id?: number } } | undefined };
  jobQueue: { showsInIndicator(id: string): boolean; tierOf(id: string): string };
  jobs: JobsLike;
  jobSeqRef: { get(): number; inc(): number };
  lastProcSnapRef: { get(): ProcSnap | null; set(v: ProcSnap): void };
}

function cpuPercentOf(snapNow: ProcSnap | null, rowId: number, rowCpu: number | null | undefined, now: number, cores: number): number | null {
  if (!snapNow || rowCpu == null) return null;
  const prevRec = snapNow.map.get(rowId);
  if (!prevRec || prevRec.cpu == null) return null;
  const dCpu = rowCpu - prevRec.cpu;
  const dt = (now - snapNow.t) / 1000;
  if (!(dt > 0 && dCpu >= 0)) return null;
  return Math.round(Math.min(100, (dCpu / dt / cores) * 100) * 10) / 10;
}

export = function register(ctx: ExecProcessDeps) {
  const {
    handle, send, runCmd, ps,
    fmtErr, spawnDetached,
    dangerousEnabled, dangerousDenied, isWin, cpuCoreCount,
    als, jobQueue, jobs, jobSeqRef, lastProcSnapRef,
  } = ctx;

  /* 【jobSeq 是 let 不是对象】域内代码相应改用 nextJobSeq()。 */
  const nextJobSeq = (): number => jobSeqRef.inc();

  /* ================= IPC: exec / process ================= */
  /* 危险系统命令的识别：EXEC.RUN / EXEC.STREAM 是受控的命令入口。 */
  function isPowerCommand(cmd: string): boolean {
    return powerGate.isPowerCommand(cmd);
  }
  function assertPowerAllowed(cmd: string): void {
    const denyMsg = powerGate.checkPowerGate(cmd, dangerousEnabled('system-power'));
    if (denyMsg) {
      /* 【文案由这里生成，不用 lib 里那句】 */
      throw Object.assign(new Error(dangerousDenied('system-power')), { code: 'CAP_DENIED' });
    }
  }
  const DIRECT_EXEC_ALLOW = new Set(['ping', 'tracert', 'taskmgr', 'netstat', 'shutdown']);
  function denyShellCommand(): never {
    throw Object.assign(new Error(dangerousDenied('shell-command')), { code: 'CAP_DENIED' });
  }
  /* 校验并规范化命令；返回可直接交给 runCmd/spawn 的系统可执行文件绝对路径。
   * 允许列表外的命令、带路径的疑似伪装程序、shellType 一律要求 shell-command 能力。 */
  function assertExecAllowed(rawCmd: unknown, shellType: unknown): string {
    const allowShell = dangerousEnabled('shell-command');
    const raw = String(rawCmd == null ? '' : rawCmd).trim();
    if (shellType) {
      if (!allowShell) denyShellCommand();
      return raw;
    }
    const base = (raw.replace(/\\/g, '/').split('/').pop() || '').toLowerCase().replace(/\.exe$/i, '');
    if (DIRECT_EXEC_ALLOW.has(base)) {
      const sysDir = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
      const sysExe = path.join(sysDir, base + '.exe');
      const hasSep = /[\\/]/.test(raw);
      if (!hasSep) return sysExe;
      try {
        if (path.dirname(path.resolve(raw)).toLowerCase() === path.dirname(sysExe).toLowerCase()) return raw;
      } catch (e) { /* 非法路径交给后续白名单拒绝 */ }
    }
    if (!allowShell) denyShellCommand();
    return raw;
  }
  handle(CH.EXEC.RUN, async (e, payload: { cmd?: string; args?: string[]; shellType?: string; cwd?: string; timeoutMs?: number; allowNonZero?: unknown }) => {
    const { cmd, args, shellType, cwd, timeoutMs, allowNonZero } = payload;
    /* 关机/重启/休眠必须先在设置里开启「系统电源操作」。 */
    const flatArgs = Array.isArray(args) ? args.map((a) => String(a == null ? '' : a)) : [];
    assertPowerAllowed([String(cmd == null ? '' : cmd), ...flatArgs].join(' '));
    const execCmd = assertExecAllowed(cmd, shellType);
    /* 【allowNonZero：让调用方自己看退出码】 */
    const nn = !!allowNonZero;
    if (shellType === 'ps') return await ps(cmd || '', timeoutMs || 30000, cwd);
    if (shellType === 'cmd') {
      return await runCmd('cmd.exe', ['/c', cmd || ''], { cwd, timeout: timeoutMs || 30000, encoding: 'gbk', allowNonZero: nn });
    }
    return await runCmd(execCmd, args || [], { cwd, timeout: timeoutMs || 30000, encoding: 'gbk', allowNonZero: nn });
  });
  handle(CH.EXEC.STREAM, (e, payload: { command?: unknown; args?: string[]; cwd?: string }) => {
    const { command, args, cwd } = payload;
    // 流式通道同样要过电源门禁与可执行文件白名单（理由见 exec:run 上方注释）
    const flatArgs = Array.isArray(args) ? args.map((a) => String(a == null ? '' : a)) : [];
    assertPowerAllowed([String(command == null ? '' : command), ...flatArgs].join(' '));
    const execCmd = assertExecAllowed(command, '');
    /* 【不要复用 'job' 前缀】 */
    const id = 'exec' + nextJobSeq();
    const proc = spawn(normalizePowerShell(execCmd), args || [], { windowsHide: true, cwd });
    jobs.set(id, {
      /* proc.pid 在 spawn 失败（ENOENT）时是 undefined */
      cancel: () => {
        try {
          if (!proc.pid) { try { proc.kill(); } catch (e2) { /* 已退出 */ } return; }
          if (isWin) spawnDetached('taskkill', ['/pid', String(proc.pid), '/t', '/f']);
          else proc.kill('SIGKILL');
        } catch (err) { /* 已退出 */ }
      },
    });
    // 每个任务持有自己的解码器（stream:true 保留跨块的多字节字符）
    let outDec: TextDecoder, errDec: TextDecoder;
    try { outDec = new TextDecoder('gbk'); errDec = new TextDecoder('gbk'); } catch (e) { outDec = errDec = new TextDecoder(); }
    proc.stdout.on('data', (d: Buffer) => { send('job:stream', { id, data: outDec.decode(d, { stream: true }) }); });
    proc.stderr.on('data', (d: Buffer) => { send('job:stream', { id, data: errDec.decode(d, { stream: true }), err: true }); });
    proc.on('exit', (code: number | null) => { jobs.delete(id); send('job:exit', { id, code }); });
    proc.on('error', (err: unknown) => { jobs.delete(id); send('job:exit', { id, code: -1, error: fmtErr(err) }); });
    return id;
  });
  /* job:cancel-latest 已移除：全项目没有调用方 —— 渲染层的取消按钮一律走
   * job:kill <id>（带归属校验，不会误杀别人的任务）。 */
  /* 【取消任务必须核对归属】 */
  handle(CH.JOB.KILL, (e, id: string) => {
    const st = als.getStore();
    const caller = (st && st.sender && typeof st.sender.id === 'number') ? st.sender.id : null;
    if (jobs && typeof jobs.cancelIfOwnedBy === 'function') return jobs.cancelIfOwnedBy(id, caller);
    /* 兜底：jobs 若不是 OwnerJobMap（测试桩等）就退回旧行为 */
    const j = jobs.get(id);
    if (j && typeof j.cancel === 'function') j.cancel();
    return { ok: true, cancelled: !!j };
  });

  /* 【任务指示器】查询当前运行中的任务。 */
    handle(CH.JOB.LIST, () => {
      const out: Array<{ id: string; label: string; startedAt: number; tier: string }> = [];
      try {
        for (const [id, job] of jobs.entries()) {
          if (!job || typeof job !== 'object') continue;
          /* 只报「该显示的」：分级由 jobQueue 统一判，主进程不另写一套 */
          if (!jobQueue.showsInIndicator(id)) continue;
          const jb = job as { label?: unknown; startedAt?: unknown };
          out.push({
            id,
            label: (typeof jb.label === 'string' && jb.label) || jobId.labelFor(id),
            startedAt: Number(jb.startedAt) || 0,
            tier: jobQueue.tierOf(id),
          });
        }
      } catch (e) { /* 坏条目跳过，不能因一条坏数据让整个指示器失效 */ }
      /* 按开始时间排：早开始的在前（用户最关心跑了最久的那个） */
      out.sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0));
      return out;
    });

  /* process list with cpu% (PS based) */
  handle(CH.PROC.LIST, async () => {
    const r = await ps(`@(Get-Process | ForEach-Object { $p=$_; $path=''; try{$path=$p.Path}catch{}; [pscustomobject]@{id=$p.Id;name=$p.ProcessName;cpu=$p.CPU;ws=[math]::Round($p.WorkingSet64/1KB,0)} }) | ConvertTo-Json -Compress`, 20000);
    let rows: unknown;
    try { rows = JSON.parse(r.stdout || '[]'); } catch (err) { throw new Error('进程查询失败：' + (r.stderr || (err as Error).message)); }
    if (!Array.isArray(rows)) rows = [rows];
    const now = Date.now();
    const out: Array<{ pid: number; name?: string; cpu?: number | null; memKB: number; cpuPct: number | null }> = [];
    const snapNow = lastProcSnapRef.get();
    const newMap = new Map<number, ProcSnapEntry>();
    for (const row of rows as Array<{ id?: number | null; name?: string; cpu?: number | null; ws?: number }>) {
      if (row.id == null) continue;
      // 用缓存的核数：进程列表每轮都会调到这里，没必要每次都枚举 CPU
      const cpuPct = cpuPercentOf(snapNow, row.id, row.cpu, now, cpuCoreCount());
      newMap.set(row.id, { cpu: row.cpu });
      out.push({ pid: row.id, name: row.name, cpu: row.cpu, memKB: row.ws || 0, cpuPct });
    }
    lastProcSnapRef.set({ t: now, map: newMap });
    out.sort((a, b) => (b.cpuPct || 0) - (a.cpuPct || 0) || b.memKB - a.memKB);
    return out;
  });
  handle(CH.PROC.DETAIL, async (e, pid: unknown) => {
    const n = Number(pid);
    if (!Number.isInteger(n) || n <= 0) throw new Error('进程 ID 无效');
    const r = await ps(`Get-CimInstance Win32_Process -Filter "ProcessId=${n}" | Select-Object ExecutablePath,CommandLine,Name,ParentProcessId,CreationDate | ConvertTo-Json -Compress`, 15000);
    /* 【端口查询与进程信息分开做，互不拖累】 */
    let conns: Record<string, unknown> = { listening: [], outgoing: [], total: 0 };
    try {
      const nr = await runCmd('netstat', ['-ano'], { timeout: 15000, encoding: 'utf8', allowNonZero: true });
      const parsed = netParse.parseNetstat(nr.stdout || '');
      conns = netParse.connectionsOf(parsed, n);
    } catch (err) { /* 查不到端口不算失败：进程可能刚好退出，可能没有网络连接 */ }

    if (!(r.stdout || '').trim()) return { path: '', cmdline: '', name: '', ppid: 0, startedAt: '', ...conns };
    let j: Record<string, unknown> = {};
    try { j = JSON.parse(r.stdout || '{}') as Record<string, unknown>; } catch (err) { j = {}; }
    return {
      path: j.ExecutablePath || '',
      cmdline: j.CommandLine || '',
      name: j.Name || '',
      ppid: Number(j.ParentProcessId) || 0,
      startedAt: j.CreationDate || '',
      ...conns,
    };
  });
  /* 系统关键进程黑名单：结束它们会导致蓝屏 / 强制重启 / 会话崩溃。 */
  const PROTECTED_PROC_NAMES = new Set([
    'system', 'registry', 'smss', 'csrss', 'wininit', 'services', 'winlogon', 'lsass',
    'lsaiso', 'fontdrvhost', 'dwm', 'memory compression', 'secure system', 'msmpeng',
    'svchost', 'explorer',
  ]);
  const PROTECTED_PROC_PID_MAX = 1000;   // 低 PID 区几乎全是系统进程，保守拦截

  /* 【结束进程的唯一实现：PROC.KILL 与「文件占用解锁」共用】 */
  async function killProcessChecked(pid: unknown): Promise<true> {
    const n = Number(pid);
    if (!Number.isInteger(n) || n <= 0) throw new Error('进程 ID 无效');
    // 不能杀自己：主进程被杀会导致正在进行的录制/下载/写盘中断
    if (n === process.pid) throw new Error('不能结束本程序自身的进程');
    /* 查进程名，命中系统关键进程直接拒绝。 */
    let pname = '';
    try {
      const r = await ps(`try{(Get-Process -Id ${n} -ErrorAction Stop).ProcessName}catch{''}`, 10000);
      pname = String(r.stdout || '').trim().toLowerCase();
    } catch (err) {
      throw new Error('无法确认 PID ' + n + ' 是不是系统关键进程（进程查询失败：' + fmtErr(err) +
        '），已拒绝结束它。请用任务管理器确认后再操作。');
    }
    if (pname && PROTECTED_PROC_NAMES.has(pname)) {
      throw new Error(`拒绝结束系统关键进程：${pname}（ID ${n}）。结束它会导致系统蓝屏或强制重启。`);
    }
    if (n <= PROTECTED_PROC_PID_MAX) {
      throw new Error(`拒绝结束 PID ${n}：低 PID 区（≤${PROTECTED_PROC_PID_MAX}）通常是系统进程，误杀会造成不可逆损坏。如确认无误请用任务管理器操作。`);
    }
    await runCmd('taskkill', ['/pid', String(n), '/f'], { timeout: 10000 });
    return true;
  }
  handle(CH.PROC.KILL, async (e, pid) => killProcessChecked(pid));

  /* 【反向导出】被其他域共用的实现。 */
  return { killProcessChecked, isPowerCommand };
};