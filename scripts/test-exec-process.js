'use strict';
/* exec-process 行为测试：EXEC 命令白名单/外壳与电源门禁、流式任务解码与清理、任务取消归属、进程列表 CPU% 差分、进程详情与结束进程保护。 */
const assert = require('assert');
const { t, done } = require('./lib/harness');
const register = require('../ipc/exec-process');
const CH = require('../lib/channels').CHANNELS;

function makeCtx(over = {}) {
  const handlers = new Map();
  const onHandle = over.onHandle;
  delete over.onHandle;
  const calls = { runCmd: [], ps: [], spawnDetached: [], sends: [], killed: [] };
  const jobsMap = new Map();
  const jobs = {
    set(id, job) { jobsMap.set(id, job); },
    delete(id) { jobsMap.delete(id); },
    get(id) { return jobsMap.get(id); },
    entries() { return jobsMap.entries(); },
  };
  const ctx = {
    handle(ch, fn) { handlers.set(ch, fn); if (onHandle) onHandle(ch, fn); },
    send(ev, data) { calls.sends.push({ ev, data }); },
    runCmd: async (cmd, args, opts) => { calls.runCmd.push({ cmd, args, opts }); return { code: 0, stdout: 'ok', stderr: '' }; },
    ps: async (script) => { calls.ps.push(script); return { stdout: 'notepad' }; },
    fmtErr: (e) => String(e && e.message || e),
    spawnDetached: (cmd, args) => { calls.spawnDetached.push({ cmd, args }); return true; },
    dangerousEnabled: () => false,
    dangerousDenied: (cap) => `未开启危险能力：${cap}`,
    isWin: process.platform === 'win32',
    cpuCoreCount: () => 4,
    als: { getStore: () => ({ sender: { id: 5 } }) },
    jobQueue: { showsInIndicator: () => true, tierOf: () => 'normal' },
    jobs,
    jobSeqRef: { get: () => 1, inc: () => { ctx._seq += 1; return ctx._seq; } },
    lastProcSnapRef: { get: () => ctx._snap, set: (v) => { ctx._snap = v; } },
    _seq: 0,
    _snap: null,
    ...over,
  };
  const api = register(ctx);
  return { ctx, handlers, calls, jobsMap, api };
}

t('EP1 EXEC.RUN 允许列表直连系统可执行文件；带路径伪装、未开启 shell 的任意命令与电源命令被拒', async () => {
  const { handlers, calls } = makeCtx();
  const run = handlers.get(CH.EXEC.RUN);
  await run(null, { cmd: 'ping', args: ['-n', '1', '127.0.0.1'], timeoutMs: 5000 });
  assert.strictEqual(calls.runCmd.length, 1);
  assert.ok(/System32[\\/]ping\.exe$/i.test(calls.runCmd[0].cmd));
  assert.deepStrictEqual(calls.runCmd[0].args, ['-n', '1', '127.0.0.1']);
  assert.strictEqual(calls.runCmd[0].opts.encoding, 'gbk');
  assert.strictEqual(calls.runCmd[0].opts.allowNonZero, false);

  await run(null, { cmd: 'C:\\Windows\\System32\\ping.exe', args: [] });
  assert.strictEqual(calls.runCmd.length, 2);
  await assert.rejects(() => run(null, { cmd: 'C:\\tmp\\ping.exe', args: [] }), (e) => e.code === 'CAP_DENIED' && /shell-command/.test(e.message));
  await assert.rejects(() => run(null, { cmd: 'whoami', args: [] }), (e) => e.code === 'CAP_DENIED');
  await assert.rejects(() => run(null, { cmd: 'shutdown', args: ['/s'] }), (e) => e.code === 'CAP_DENIED' && /system-power/.test(e.message));
  await assert.rejects(() => run(null, { cmd: 'whoami', shellType: 'cmd' }), (e) => e.code === 'CAP_DENIED');
});

t('EP2 EXEC.RUN 开启能力后放行 shell/PS/CMD，并透传 cwd、timeout 与 allowNonZero', async () => {
  const { handlers, calls } = makeCtx({ dangerousEnabled: (cap) => cap === 'shell-command' || cap === 'system-power' });
  const run = handlers.get(CH.EXEC.RUN);
  await run(null, { cmd: 'echo hi', shellType: 'cmd', cwd: 'C:\\work', timeoutMs: 1234, allowNonZero: true });
  assert.strictEqual(calls.runCmd[0].cmd, 'cmd.exe');
  assert.deepStrictEqual(calls.runCmd[0].args, ['/c', 'echo hi']);
  assert.strictEqual(calls.runCmd[0].opts.cwd, 'C:\\work');
  assert.strictEqual(calls.runCmd[0].opts.timeout, 1234);
  assert.strictEqual(calls.runCmd[0].opts.allowNonZero, true);
  await run(null, { cmd: 'Get-Date', shellType: 'ps' });
  assert.strictEqual(calls.ps[0], 'Get-Date');
  await run(null, { cmd: 'shutdown', args: ['/s'] });
  assert.ok(/System32[\\/]shutdown\.exe$/i.test(calls.runCmd[1].cmd));
  await run(null, { cmd: 'whoami', args: ['/all'] });
  assert.strictEqual(calls.runCmd[2].cmd, 'whoami');
});

t('EP3 EXEC.STREAM 流式任务 GBK 分块解码、退出清理并发送 job:stream/job:exit', async () => {
  const { handlers, calls, jobsMap } = makeCtx({ dangerousEnabled: (cap) => cap === 'shell-command' || cap === 'system-power' });
  const stream = handlers.get(CH.EXEC.STREAM);
  const id = stream(null, { command: process.execPath, args: ['-e', 'process.stdout.write(Buffer.from([0xd6,0xd0]))'] });
  assert.ok(/^exec\d+$/.test(id), '任务 ID 必须以 exec 开头且带序号');
  await new Promise((resolve) => {
    const timer = setInterval(() => {
      if (calls.sends.some((x) => x.ev === 'job:exit' && x.data.id === id)) { clearInterval(timer); clearTimeout(guard); resolve(); }
    }, 10);
    const guard = setTimeout(() => { clearInterval(timer); resolve(); }, 8000);
  });
  const out = calls.sends.filter((x) => x.ev === 'job:stream' && x.data.id === id).map((x) => x.data.data).join('');
  assert.strictEqual(out, '中');
  const exit = calls.sends.find((x) => x.ev === 'job:exit' && x.data.id === id);
  assert.ok(exit, '必须收到 job:exit');
  assert.strictEqual(exit.data.code, 0);
  assert.strictEqual(jobsMap.has(id), false, '退出后任务必须从 jobs 清理');
});

t('EP4 JOB.KILL 走归属校验并传调用窗口；JOB.LIST 过滤隐藏任务并按开始时间排序', () => {
  let ownedArgs = null;
  const jobs = {
    set() {}, delete() {}, get() { return undefined; }, entries() { return [][Symbol.iterator](); },
    cancelIfOwnedBy(id, caller) { ownedArgs = { id, caller }; return { ok: true, own: true }; },
  };
  const { handlers } = makeCtx({ jobs });
  assert.deepStrictEqual(handlers.get(CH.JOB.KILL)(null, 'exec9'), { ok: true, own: true });
  assert.deepStrictEqual(ownedArgs, { id: 'exec9', caller: 5 });

  const jobs2 = {
    set() {}, delete() {}, get() { return undefined; },
    entries() {
      return [
        ['exec2', { label: '导出', startedAt: 200 }],
        ['exec1', { startedAt: 100 }],
        ['bg1', { label: '后台', startedAt: 50 }],
        [null, null],
      ][Symbol.iterator]();
    },
  };
  const regHandlers = makeCtx({ jobs: jobs2, jobQueue: { showsInIndicator: (id) => id !== 'bg1', tierOf: (id) => (id === 'exec2' ? 'urgent' : 'normal') } });
  const list = regHandlers.handlers.get(CH.JOB.LIST)();
  assert.deepStrictEqual(list.map((x) => x.id), ['exec1', 'exec2']);
  assert.strictEqual(list[0].label.length > 0, true);
  assert.strictEqual(list[1].tier, 'urgent');
});

t('EP5 PROC.LIST 解析进程并按 CPU% 差分排序；首次采样 cpuPct 为空，第二次按增量计算', async () => {
  let cpu = 10;
  const { handlers } = makeCtx({
    ps: async () => ({ stdout: JSON.stringify([
      { id: 100, name: 'a', cpu, ws: 1024 },
      { id: 200, name: 'b', cpu: 0, ws: 2048 },
      { name: 'no-id', ws: 1 },
    ]) }),
  });
  const list = handlers.get(CH.PROC.LIST);
  const first = await list(null);
  assert.deepStrictEqual(first.map((x) => x.pid), [200, 100]);
  assert.strictEqual(first[0].cpuPct, null);
  await new Promise((r) => setTimeout(r, 25));
  cpu = 110;
  const second = await list(null);
  assert.ok(second[0].cpuPct > 0 && second[0].cpuPct <= 100, '第二次应按 CPU 增量计算百分比');
  assert.strictEqual(second[0].pid, 100);
  assert.strictEqual(second[1].cpuPct, 0);
  const { handlers: h2 } = makeCtx({ ps: async () => ({ stdout: '{bad json', stderr: 'parse-error' }) });
  await assert.rejects(() => h2.get(CH.PROC.LIST)(null), /进程查询失败/);
});

t('EP6 PROC.DETAIL 拒绝非法 PID，返回进程信息与连接摘要；空输出时返回默认结构与连接', async () => {
  const { handlers } = makeCtx({
    ps: async () => ({ stdout: JSON.stringify({ ExecutablePath: 'C:\\a.exe', CommandLine: 'a -x', Name: 'a.exe', ParentProcessId: 4, CreationDate: '2026-01-01' }) }),
    runCmd: async () => ({ stdout: '  TCP    127.0.0.1:8080    0.0.0.0:0    LISTENING    4242\n' }),
  });
  await assert.rejects(() => handlers.get(CH.PROC.DETAIL)(null, 'abc'), /进程 ID 无效/);
  await assert.rejects(() => handlers.get(CH.PROC.DETAIL)(null, 0), /进程 ID 无效/);
  const d = await handlers.get(CH.PROC.DETAIL)(null, 4242);
  assert.strictEqual(d.path, 'C:\\a.exe');
  assert.strictEqual(d.cmdline, 'a -x');
  assert.strictEqual(d.name, 'a.exe');
  assert.strictEqual(d.ppid, 4);
  assert.strictEqual(d.startedAt, '2026-01-01');
  assert.ok(Array.isArray(d.listening));
  const { handlers: h2 } = makeCtx({ ps: async () => ({ stdout: '' }), runCmd: async () => { throw new Error('netstat down'); } });
  const e = await h2.get(CH.PROC.DETAIL)(null, 5555);
  assert.strictEqual(e.path, '');
  assert.deepStrictEqual(e.listening, []);
  assert.strictEqual(e.total, 0);
});

t('EP7 PROC.KILL 保护自身/低 PID/系统关键进程/查询失败，普通进程才调用 taskkill', async () => {
  const { handlers } = makeCtx();
  const kill = handlers.get(CH.PROC.KILL);
  await assert.rejects(() => kill(null, -1), /进程 ID 无效/);
  await assert.rejects(() => kill(null, process.pid), /不能结束本程序自身/);
  await assert.rejects(() => kill(null, 200), /低 PID 区/);
  const ctxP = makeCtx({ ps: async () => ({ stdout: 'explorer' }) });
  await assert.rejects(() => ctxP.handlers.get(CH.PROC.KILL)(null, 5000), /系统关键进程：explorer/);
});

t('EP8 PROC.KILL 系统进程名与查询失败拒绝，正常进程 5000 放行并执行 taskkill', async () => {
  const ctxA = makeCtx({ ps: async () => ({ stdout: 'explorer' }) });
  await assert.rejects(() => ctxA.handlers.get(CH.PROC.KILL)(null, 5000), /系统关键进程：explorer/);
  const ctxB = makeCtx({ ps: async () => { throw new Error('ps timeout'); } });
  await assert.rejects(() => ctxB.handlers.get(CH.PROC.KILL)(null, 5000), /无法确认 PID 5000/);
  const ctxC = makeCtx({ ps: async () => ({ stdout: 'notepad' }), runCmd: async (cmd, args) => { ctxC.calls.runCmd.push({ cmd, args }); return { code: 0 }; } });
  assert.strictEqual(await ctxC.handlers.get(CH.PROC.KILL)(null, 5000), true);
  assert.strictEqual(ctxC.calls.runCmd[0].cmd, 'taskkill');
  assert.deepStrictEqual(ctxC.calls.runCmd[0].args, ['/pid', '5000', '/f']);
});

t('EP9 电源判决导出、空参数归一、JOB.KILL 兜底与 JOB.LIST 异常保护', async () => {
  const { handlers, calls, api } = makeCtx({ dangerousEnabled: (cap) => cap === 'shell-command', als: { getStore: () => null } });
  assert.strictEqual(api.isPowerCommand('shutdown /s'), true);
  assert.strictEqual(api.isPowerCommand('whoami'), false);
  const run = handlers.get(CH.EXEC.RUN);
  await run(null, { cmd: null, args: null, shellType: 'cmd' });
  assert.deepStrictEqual(calls.runCmd[0].args, ['/c', '']);
  let cancelled = 0;
  const job = { cancel: () => { cancelled++; } };
  const ctxF = makeCtx({
    als: { getStore: () => null },
    jobs: { set() {}, delete() {}, get: (id) => (id === 'x' ? job : undefined), entries() { return [][Symbol.iterator](); } },
  });
  assert.deepStrictEqual(ctxF.handlers.get(CH.JOB.KILL)(null, 'x'), { ok: true, cancelled: true });
  assert.strictEqual(cancelled, 1);
  assert.deepStrictEqual(ctxF.handlers.get(CH.JOB.KILL)(null, 'missing'), { ok: true, cancelled: false });
  const ctxBoom = makeCtx({ jobs: { set() {}, delete() {}, get() {}, entries() { throw new Error('bad map'); } } });
  assert.deepStrictEqual(ctxBoom.handlers.get(CH.JOB.LIST)(), []);
});

t('EP10 EXEC.STREAM 启动失败、无 PID 取消与运行中取消清理', async () => {
  const { handlers, calls, jobsMap } = makeCtx({ dangerousEnabled: (cap) => cap === 'shell-command' });
  const stream = handlers.get(CH.EXEC.STREAM);
  const badId = stream(null, { command: 'Z:\\definitely-missing-dir\\no-such-exec.exe', args: [] });
  const badJob = jobsMap.get(badId);
  if (badJob) badJob.cancel();
  for (let i = 0; i < 200 && !calls.sends.some((x) => x.ev === 'job:exit' && x.data.id === badId); i++) {
    await new Promise((r) => setTimeout(r, 25));
  }
  const badExit = calls.sends.find((x) => x.ev === 'job:exit' && x.data.id === badId);
  assert.ok(badExit && badExit.data.code === -1, '启动失败必须回传 job:exit(-1)');
  assert.strictEqual(jobsMap.has(badId), false);

  const runId = stream(null, { command: process.execPath, args: ['-e', 'setTimeout(()=>{}, 4000)'] });
  await new Promise((r) => setTimeout(r, 120));
  const job = jobsMap.get(runId);
  assert.ok(job && typeof job.cancel === 'function');
  job.cancel();
  for (let i = 0; i < 200 && !calls.sends.some((x) => x.ev === 'job:exit' && x.data.id === runId); i++) {
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.ok(calls.sends.some((x) => x.ev === 'job:exit' && x.data.id === runId), '取消后必须收到 job:exit');
  assert.strictEqual(jobsMap.has(runId), false);
});

t('EP11 PROC.LIST 单对象/负增量/时间不前进与 PROC.DETAIL 坏 JSON 回退', async () => {
  let out = { id: 77, name: 'solo', cpu: 5, ws: 2048 };
  const { handlers } = makeCtx({ ps: async () => ({ stdout: JSON.stringify(out) }) });
  const list = handlers.get(CH.PROC.LIST);
  const first = await list(null);
  assert.strictEqual(first.length, 1);
  await new Promise((r) => setTimeout(r, 15));
  out = { id: 77, name: 'solo', cpu: 3, ws: 2048 };
  const second = await list(null);
  assert.strictEqual(second[0].cpuPct, null, 'CPU 负增量按无百分比处理');
  const { handlers: h2 } = makeCtx({
    ps: async () => ({ stdout: '{bad-json' }),
    runCmd: async () => ({ stdout: '' }),
  });
  const detail = await h2.get(CH.PROC.DETAIL)(null, 9000);
  assert.deepStrictEqual({ path: detail.path, cmdline: detail.cmdline, name: detail.name, ppid: detail.ppid }, { path: '', cmdline: '', name: '', ppid: 0 });
  const { handlers: h3 } = makeCtx({ ps: async () => ({ stdout: '{bad-json', stderr: '' }) });
  await assert.rejects(() => h3.get(CH.PROC.LIST)(null), /进程查询失败/);
});

t('EP12 EXEC.STREAM 非数组 args 归一与非 Windows 取消走进程 kill', async () => {
  const c1 = makeCtx({ dangerousEnabled: () => true });
  const badId = c1.handlers.get(CH.EXEC.STREAM)(null, { command: 'Z:\\\\no-such-dir\\\\missing.exe', args: null });
  for (let i = 0; i < 120 && !c1.calls.sends.some((x) => x.ev === 'job:exit' && x.data.id === badId); i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(c1.calls.sends.some((x) => x.ev === 'job:exit' && x.data.id === badId));
  const c2 = makeCtx({ dangerousEnabled: () => true, isWin: false });
  const id = c2.handlers.get(CH.EXEC.STREAM)(null, { command: process.execPath, args: ['-e', 'setTimeout(()=>{}, 4000)'] });
  await new Promise((r) => setTimeout(r, 100));
  const job = c2.jobsMap.get(id);
  assert.ok(job);
  job.cancel();
  for (let i = 0; i < 120 && !c2.calls.sends.some((x) => x.ev === 'job:exit' && x.data.id === id); i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(c2.calls.sends.some((x) => x.ev === 'job:exit' && x.data.id === id));
});
done();
