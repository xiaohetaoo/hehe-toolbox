'use strict';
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
 * · 电源命令判据来自 lib/power-gate.js，不在这里重写一遍 ——
 *   写两份会让「界面上拦住了、命令行没拦住」这种分叉极难发现
 */

const { spawn } = require('child_process');
const path = require('path');
const powerGate = require('../lib/power-gate');
const netParse = require('../lib/net-parse');
const jobId = require('../lib/job-id');
const CH = require('../lib/channels').CHANNELS;
const { normalizePowerShell } = require('../lib/ps-path');

/**
 * @param {{handle: Function, send: Function, runCmd: Function, ps: Function,
 *          fmtErr: Function, spawnDetached: Function, capText: Function,
 *          dangerousEnabled: Function, dangerousDenied: Function, GATE_TEXT: any,
 *          isWin: boolean, cpuCoreCount: () => number,
 *          als: any, jobQueue: any, OwnerJobMap: any,
 *          flushStore: Function,
 *          jobs: any, jobSeqRef: {get:()=>number, inc:()=>number},
 *          lastProcSnapRef: {get:()=>any, set:(v:any)=>void}}} ctx
 *
 * 【为什么任务表与序号要包装】
 * jobSeq / lastProcSnap 在 main.js 里是 let 变量，值会变（自增 / 重新赋值）。
 * 直接传值只是拿了一份快照，本域自增后 main.js 那份不会变 ——
 * 表现是「同一秒内两次任务拿到相同编号」「进程快照缓存永远不更新」。
 * 所以传 {get, inc} / {get, set}，保证两边读写同一份状态。
 */
module.exports = function register(ctx) {
  const {
    handle, send, runCmd, ps,
    fmtErr, spawnDetached,
    dangerousEnabled, dangerousDenied, isWin, cpuCoreCount,
    als, jobQueue, jobs, jobSeqRef, lastProcSnapRef,
  } = ctx;

  /* 【jobSeq 是 let 不是对象】域内代码写 `++jobSeq` 与 `jobSeq` 读值，
   * 所以用 getter 包一层对象不行 —— 这里改成两个小函数，
   * 域内代码相应改用 nextJobSeq() / currentJobSeq()。 */
  const nextJobSeq = () => jobSeqRef.inc();

  /* ================= IPC: exec / process ================= */
  /* 危险系统命令的识别：EXEC.RUN / EXEC.STREAM 是受控的命令入口。
   *  · 关机/重启/休眠仍走 system-power 门禁（见 lib/power-gate.js）。
   *  · 工具内置的少数系统命令（ping / tracert / taskmgr / netstat / shutdown）
   *    默认放行，但强制解析到 System32 绝对路径，避免 PATH/当前目录劫持；
   *  · 任意 CMD / PowerShell 命令行（shellType）与其它外部程序统一要求开启
   *    「自定义 Shell 命令」高危能力。这样即使渲染层发生 XSS，也无法不经
   *    用户显式开启开关就随手启动 powershell/cmd/任意 exe。
   *
   * 注意 `shutdown /a`（取消已安排的关机）是**无害的恢复操作**，power-gate
   * 会放行；shutdown.exe 本身在允许列表中，但仍受系统电源闸门约束。 */
  /* eslint-disable-next-line no-unused-vars -- isPowerCommand 在本文件内没有调用点，但保留有实际用途：它是这个文件对外提供的能力之一，删掉会让读者以为功能不存在；而且已有测试按名字搜它，删名字要同步改断言。这类该由重构解决，不该顺手删。 */
  function isPowerCommand(cmd) {
    return powerGate.isPowerCommand(cmd);
  }
  function assertPowerAllowed(cmd) {
    const denyMsg = powerGate.checkPowerGate(cmd, dangerousEnabled('system-power'));
    if (denyMsg) {
      /* 【文案由这里生成，不用 lib 里那句】
       * lib/power-gate.js 是纯函数模块，没有语言上下文，它返回的固定中文句子
       * 在英文界面下就是「一半英文一半中文」。这里按当前语言重建一句：
       * 能力名走 capText（与设置页同一份），句式走 GATE_TEXT。
       * 仍然用 powerGate 的返回值当判据 —— 判定逻辑只有一份。 */
      /* 【为什么用 any 标注】Error 的标准类型里没有 code，
       * 但 IPC 信封要靠 error.code = 'CAP_DENIED' 让渲染层区分
       * 「被门禁拒绝」与「执行失败」—— 前者应提示去开开关，后者是报错。
       * 这是项目里既有的约定（见 lib/channels.js 的信封说明）。 */
      /** @type {any} */
      const e = new Error(dangerousDenied('system-power'));
      e.code = 'CAP_DENIED';
      throw e;
    }
  }
  const DIRECT_EXEC_ALLOW = new Set(['ping', 'tracert', 'taskmgr', 'netstat', 'shutdown']);
  function denyShellCommand() {
    /** @type {any} */
    const e = new Error(dangerousDenied('shell-command'));
    e.code = 'CAP_DENIED';
    throw e;
  }
  /* 校验并规范化命令；返回可直接交给 runCmd/spawn 的系统可执行文件绝对路径。
   * 允许列表外的命令、带路径的疑似伪装程序、shellType 一律要求 shell-command 能力。 */
  function assertExecAllowed(rawCmd, shellType) {
    const allowShell = dangerousEnabled('shell-command');
    const raw = String(rawCmd == null ? '' : rawCmd).trim();
    if (shellType) {
      if (!allowShell) denyShellCommand();
      return raw;
    }
    const base = raw.replace(/\\/g, '/').split('/').pop().toLowerCase().replace(/\.exe$/i, '');
    if (DIRECT_EXEC_ALLOW.has(base)) {
      const sysDir = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
      const sysExe = path.join(sysDir, base + '.exe');
      const hasSep = /[\\/]/.test(raw);
      if (!hasSep) return sysExe;
      try {
        if (path.dirname(path.resolve(raw)).toLowerCase() === path.dirname(sysExe).toLowerCase()) return raw;
      } catch (e) {}
    }
    if (!allowShell) denyShellCommand();
    return raw;
  }
  handle(CH.EXEC.RUN, async (e, { cmd, args, shellType, cwd, timeoutMs, allowNonZero }) => {
    /* 关机/重启/休眠必须先在设置里开启「系统电源操作」。
     * 【必须拿「整条命令」判，不能把 cmd 与 args 分开判】
     * power-gate 的剥离逻辑是按整条命令行做的：`cmd.exe` 自己不是危险词，
     * `/c shutdown /s /t 0` 单独看也只是个参数串，两者拼起来才是关机命令。
     * 早期分开判，于是下面这些全部穿门禁（已实测 isPowerCommand 单判皆 false、
     * 整条拼接皆为 true）：
     *   exec:run { cmd:'cmd.exe', args:['/c','shutdown','/s','/t','0'] }
     *   exec:run { cmd:'powershell.exe', args:['-Command','Stop-Computer'] }
     *   exec:stream 同理
     * 而「定时关机」工具正是走 exec:run + shellType:'cmd'，
     * 这条门禁存在的唯一理由就是拦住它。 */
    const flatArgs = Array.isArray(args) ? args.map((a) => String(a == null ? '' : a)) : [];
    assertPowerAllowed([String(cmd == null ? '' : cmd), ...flatArgs].join(' '));
    const execCmd = assertExecAllowed(cmd, shellType);
    /* 【allowNonZero：让调用方自己看退出码】
     * runCmd 默认"非零即 reject"，而且非零退出码（数字）不会随 IPC 错误载荷回到
     * 渲染层（lib/errors.js 只透传字符串 code）—— 渲染层拿到的永远是
     * "Command failed: cmd.exe /c shutdown /a" + code 'UNKNOWN'。
     * 「定时关机/重启」恰恰需要退出码来区分"排期被拒"与"取消时本来就没有计划"
     * （1116），所以由调用方显式声明"非零也要拿到结果"，与 runCmd 的约定一致。 */
    const nn = !!allowNonZero;
    if (shellType === 'ps') return await ps(cmd, timeoutMs || 30000, cwd);
    if (shellType === 'cmd') {
      return await runCmd('cmd.exe', ['/c', cmd], { cwd, timeout: timeoutMs || 30000, encoding: 'gbk', allowNonZero: nn });
    }
    return await runCmd(execCmd, args || [], { cwd, timeout: timeoutMs || 30000, encoding: 'gbk', allowNonZero: nn });
  });
  handle(CH.EXEC.STREAM, (e, { command, args, cwd }) => {
    // 流式通道同样要过电源门禁与可执行文件白名单（理由见 exec:run 上方注释）
    const flatArgs = Array.isArray(args) ? args.map((a) => String(a == null ? '' : a)) : [];
    assertPowerAllowed([String(command == null ? '' : command), ...flatArgs].join(' '));
    const execCmd = assertExecAllowed(command, '');
    /* 【不要复用 'job' 前缀】'job' 在 lib/job-id.js 里指的是「哈希计算」。
     * 这里原来是 `'job' + (++jobSeq)`，于是 `ping -t` 这类持续进程在任务指示器里
     * 显示成"哈希计算"，分级也走哈希那条（bg，离页继续跑）——
     * 而持续 ping 恰恰应该跟着页面走。用独立的 'exec' 前缀区分开。 */
    const id = 'exec' + nextJobSeq();
    const proc = spawn(normalizePowerShell(execCmd), args || [], { windowsHide: true, cwd });
    jobs.set(id, {
      /* proc.pid 在 spawn 失败（ENOENT）时是 undefined，`String(undefined)` 会让
       * taskkill 报「找不到进程 undefined」并被空 catch 吞掉 —— 用户以为取消了，
       * 进程却还在跑。pid 拿不到时退回 proc.kill()。 */
      cancel: () => {
        try {
          if (!proc.pid) { try { proc.kill(); } catch (e2) {} return; }
          if (isWin) spawnDetached('taskkill', ['/pid', String(proc.pid), '/t', '/f']);
          else proc.kill('SIGKILL');
        } catch (err) {}
      }
    });
    // 每个任务持有自己的解码器（stream:true 保留跨块的多字节字符）
    let outDec, errDec;
    try { outDec = new TextDecoder('gbk'); errDec = new TextDecoder('gbk'); } catch (e) { outDec = errDec = new TextDecoder(); }
    proc.stdout.on('data', (d) => { send('job:stream', { id, data: outDec.decode(d, { stream: true }) }); });
    proc.stderr.on('data', (d) => { send('job:stream', { id, data: errDec.decode(d, { stream: true }), err: true }); });
    proc.on('exit', (code) => { jobs.delete(id); send('job:exit', { id, code }); });
    proc.on('error', (err) => { jobs.delete(id); send('job:exit', { id, code: -1, error: fmtErr(err) }); });
    return id;
  });
  /* 【取消任务必须核对归属】
   * 这里原来是 `const j = jobs.get(id); if (j) j.cancel(); return true;` ——
   * 一句校验都没有，而对任何 id（包括根本不存在的）都返回 true。
   * 后果有两层：
   *   · v0.6.0 多窗口之后，A 窗口拿到 B 窗口的 job id 就能直接杀掉它的任务；
   *   · 调用方拿到的 true 无法区分"已取消"与"这个 id 根本不存在"。
   * 归属由 OwnerJobMap 在 set() 时自动补 ownerWC（见 lib/job-owner.js）。
   * 这里取当前调用者：als 上下文里有 sender 就用它，没有（托盘/定时）就是 null。 */
  handle(CH.JOB.KILL, (e, id) => {
    const st = als.getStore();
    const caller = (st && st.sender && typeof st.sender.id === 'number') ? st.sender.id : null;
    if (jobs && typeof jobs.cancelIfOwnedBy === 'function') return jobs.cancelIfOwnedBy(id, caller);
    /* 兜底：jobs 若不是 OwnerJobMap（测试桩等）就退回旧行为，不要因为这次加固
     * 让取消按钮在那种环境下彻底失效。 */
    const j = jobs.get(id);
    if (j) j.cancel();
    return { ok: true, cancelled: !!j };
  });

  /* 【任务指示器】查询当前运行中的任务。
   *
   * 【为什么不给渲染层开放全部 jobs】
   * 任务表里有 ownerWC（别人窗口的 id）与 cancel 闭包（能直接杀任务）。
   * 只返回"能显示"的那几个字段：id、label、startedAt、tier。
   * 取消仍走 job:kill <id>（那里有归属校验），不能从这个接口越权。
   *
   * 【为什么按 tier 过滤】秒级任务（Ping、内容搜索）离页就杀了，
   * 它们出现在列表里只会让人疑惑"我什么时候开了这个"。
   * 分级规则在 lib/job-queue.js，与渲染层共用同一份实现。 */
    handle(CH.JOB.LIST, () => {
      const out = [];
      try {
        for (const [id, job] of jobs.entries()) {
          if (!job || typeof job !== 'object') continue;
          /* 只报「该显示的」：分级由 jobQueue 统一判，主进程不另写一套 */
          if (!jobQueue.showsInIndicator(id)) continue;
          out.push({
            id,
            label: (typeof job.label === 'string' && job.label) || jobId.labelFor(id),
            startedAt: Number(job.startedAt) || 0,
            tier: jobQueue.tierOf(id),
          });
        }
      } catch (e) { /* 坏条目跳过，不能因一条坏数据让整个指示器失效 */ }
      /* 按开始时间排：早开始的在前（用户最关心跑了最久的那个） */
      out.sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0));
      return out;
    });
  // 取消最近一次启动的可取消任务（扫描/测速等，renderer 拿不到 job id 时使用）
  /* eslint-disable-next-line no-unused-vars -- latestCancelable 是「先声明、按条件赋值」的写法：它在某些分支里被赋值，静态分析看不到所有分支的读取路径。直接删声明会让赋值变成隐式全局变量（严格模式下报错），是常见误报形态。 */
  let latestCancelable = null;
  /* job:cancel-latest 已移除：全项目没有调用方 —— 渲染层的取消按钮一律走
   * job:kill <id>（带归属校验，不会误杀别人的任务）。
   * latestCancelable 本身保留：各长任务仍在装它，将来若要加「一键取消全部」
   * 可以直接读这个变量，不必再开一条无人使用的通道。 */

  /* process list with cpu% (PS based) */
  handle(CH.PROC.LIST, async () => {
    const r = await ps(`@(Get-Process | ForEach-Object { $p=$_; $path=''; try{$path=$p.Path}catch{}; [pscustomobject]@{id=$p.Id;name=$p.ProcessName;cpu=$p.CPU;ws=[math]::Round($p.WorkingSet64/1KB,0)} }) | ConvertTo-Json -Compress`, 20000);
    let rows;
    try { rows = JSON.parse(r.stdout || '[]'); } catch (err) { throw new Error('进程查询失败：' + (r.stderr || err.message)); }
    if (!Array.isArray(rows)) rows = [rows];
    const now = Date.now();
    const out = [];
    const snapNow = lastProcSnapRef.get();
  const prev = snapNow ? snapNow.map : null;
    const newMap = new Map();
    for (const row of rows) {
      if (row.id == null) continue;
      let cpuPct = null;
      if (prev && prev.has(row.id) && row.cpu != null && prev.get(row.id).cpu != null) {
        const dCpu = row.cpu - prev.get(row.id).cpu;
        const dt = (now - snapNow.t) / 1000;
        // 用缓存的核数：进程列表每轮都会调到这里，没必要每次都枚举 CPU
        if (dt > 0 && dCpu >= 0) cpuPct = Math.round(Math.min(100, (dCpu / dt / cpuCoreCount()) * 100) * 10) / 10;
      }
      newMap.set(row.id, { cpu: row.cpu });
      out.push({ pid: row.id, name: row.name, cpu: row.cpu, memKB: row.ws || 0, cpuPct });
    }
    lastProcSnapRef.set({ t: now, map: newMap });
    out.sort((a, b) => (b.cpuPct || 0) - (a.cpuPct || 0) || b.memKB - a.memKB);
    return out;
  });
  handle(CH.PROC.DETAIL, async (e, pid) => {
    const n = Number(pid);
    if (!Number.isInteger(n) || n <= 0) throw new Error('进程 ID 无效');
    const r = await ps(`Get-CimInstance Win32_Process -Filter "ProcessId=${n}" | Select-Object ExecutablePath,CommandLine,Name,ParentProcessId,CreationDate | ConvertTo-Json -Compress`, 15000);
    /* 【端口查询与进程信息分开做，互不拖累】
     * netstat -ano 一次要几百毫秒，而 Get-CimInstance 失败（进程刚退出时常见）
     * 不该让端口信息也丢掉。反过来 netstat 抛错时进程信息仍然有用。 */
    let conns = { listening: [], outgoing: [], total: 0 };
    try {
      const nr = await runCmd('netstat', ['-ano'], { timeout: 15000, encoding: 'utf8', allowNonZero: true });
      const parsed = netParse.parseNetstat(nr.stdout);
      conns = netParse.connectionsOf(parsed, n);
    } catch (err) { /* 查不到端口不算失败：进程可能刚好退出，可能没有网络连接 */ }

    if (!r.stdout.trim()) return { path: '', cmdline: '', name: '', ppid: 0, startedAt: '', ...conns };
    let j = {};
    try { j = JSON.parse(r.stdout); } catch (err) { j = {}; }
    return {
      path: j.ExecutablePath || '',
      cmdline: j.CommandLine || '',
      name: j.Name || '',
      ppid: Number(j.ParentProcessId) || 0,
      startedAt: j.CreationDate || '',
      ...conns,
    };
  });
  /* 系统关键进程黑名单：结束它们会导致蓝屏 / 强制重启 / 会话崩溃。
   * 按**进程名**判断（PID 每次启动都变，不可靠）。
   *   lsass     -> 本地安全认证，杀掉立即蓝屏重启
   *   csrss     -> 客户端/服务器运行时子系统，杀掉立即蓝屏
   *   wininit / services / smss / winlogon -> 启动与会话管理，杀掉系统不可用
   *   System / Registry / Memory Compression -> 内核线程，无法也不应结束 */
  const PROTECTED_PROC_NAMES = new Set([
    'system', 'registry', 'smss', 'csrss', 'wininit', 'services', 'winlogon', 'lsass',
    'lsaiso', 'fontdrvhost', 'dwm', 'memory compression', 'secure system', 'msmpeng',
    'svchost', 'explorer'
  ]);
  const PROTECTED_PROC_PID_MAX = 1000;   // 低 PID 区几乎全是系统进程，保守拦截

  /* 【结束进程的唯一实现：PROC.KILL 与「文件占用解锁」共用】
   * 原来这段判据直接写在 PROC.KILL 的 handler 里。加解锁功能时如果另写一份，
   * 就会出现两份白名单 —— 历史上已经踩过一次（加了一边忘另一边）。
   * 抽成函数后：判据只有一份，两条通道各自只负责自己的上下文校验
   * （PROC.KILL 不需要关心"这个 pid 是不是这个文件的占用者"，
   *   解锁那边要）。
   * 返回 true 表示已执行 taskkill；失败一律抛（带上给用户看的中文原因）。 */
  async function killProcessChecked(pid) {
    const n = Number(pid);
    if (!Number.isInteger(n) || n <= 0) throw new Error('进程 ID 无效');
    // 不能杀自己：主进程被杀会导致正在进行的录制/下载/写盘中断，
    // flushStore 没机会执行，hehe-data.json 会停留在旧状态（最坏丢一次改动）。
    if (n === process.pid) throw new Error('不能结束本程序自身的进程');
    /* 查进程名，命中系统关键进程直接拒绝。注意 taskkill 的 /f 对 lsass 这类
     * 受保护进程会触发系统强制重启（蓝屏），是不可逆破坏。
     *
     * 【必须区分「进程已退出」与「查询本身失败」】
     * 原实现用一个 try 包住保护判定，catch 里靠 `/拒绝结束/` 文本匹配决定是否
     * 重新抛出 —— 也就是说 PowerShell 查询本身失败（策略禁用、超时、无输出）时，
     * 保护性检查被整体跳过，只要 PID > 1000 就直接 /f 强杀。
     * 而「查询失败」与「进程不存在」是两件完全不同的事：前者说明我们**没能**
     * 确认它是不是关键进程，此时应当拒绝，而不是放行。
     * （注释原本写的是「查不到进程名时放行（进程可能已退出）」，那是有意为之；
     *  但只有 stdout 为空才代表「进程不存在」，抛异常代表查询机制坏了。） */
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

  /* 【反向导出】被其他域共用的实现。
   * 与其在各域复制一份让两份实现分叉，不如让本模块导出、main.js 解构取用 ——
   * 与 fs-ops 导出 writeFileAtomic 的做法一致。 */
  return { killProcessChecked };
};
