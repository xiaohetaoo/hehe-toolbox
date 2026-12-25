'use strict';
/* 系统工具域行为测试：WiFi 配置解析、TTS 文本/音色转义与参数夹取、导出临时文件与受保护目录闸门、服务启停保护、电源计划解析。 */
const assert = require('assert');
const path = require('path');
const os = require('os');
const { t, done } = require('./lib/harness');
const register = require('../ipc/system-tools');
const CH = require('../lib/channels').CHANNELS;

function makeCtx(over = {}) {
  const handlers = new Map();
  const calls = { ps: [], runCmd: [], spawn: [], spawnDetached: [], sends: [], jobs: [], writeAtomic: [], fsp: [], cached: [] };
  const jobsMap = new Map();
  const events = {};
  const child = {
    pid: 77,
    on(ev, fn) { events[ev] = fn; return child; },
  };
  const ctx = {
    handle(ch, fn) { handlers.set(ch, fn); },
    ps: async (script, timeout) => { calls.ps.push({ script, timeout }); return { stdout: '[]', stderr: '' }; },
    runCmd: async (cmd, args, opts) => { calls.runCmd.push({ cmd, args, opts }); return { code: 0, stdout: '', stderr: '' }; },
    jobs: {
      set(id, job) { jobsMap.set(id, job); calls.jobs.push(id); },
      delete(id) { jobsMap.delete(id); calls.deleted = (calls.deleted || []).concat(id); },
    },
    nextJobSeq: () => 1,
    send: (ev, data) => calls.sends.push({ ev, data }),
    spawn: (cmd, args, opts) => { calls.spawn.push({ cmd, args, opts }); return child; },
    spawnDetached: (cmd, args) => { calls.spawnDetached.push({ cmd, args }); return true; },
    path,
    fsp: {
      mkdir: async (p, o) => { calls.fsp.push(['mkdir', p]); return true; },
      readFile: async (p) => { calls.fsp.push(['readFile', p]); return Buffer.from('RIFF'); },
      rm: async (p, o) => { calls.fsp.push(['rm', p]); return true; },
    },
    crypto: { randomBytes: () => Buffer.from([1, 2, 3]) },
    pathGuard: { checkOverwritable: () => null, err: (code, reason, advice) => Object.assign(new Error(reason + ' ' + (advice || '')), { code }) },
    tempNames: { writeTmp: (out) => path.join(path.dirname(out), '.hehe-w-test') },
    writeFileAtomic: async (out, buf) => { calls.writeAtomic.push({ out, buf }); return true; },
    pathExists: async () => true,
    makeCached: (fn) => {
      let val = null;
      const get = async (force) => { if (force || val === null) { val = await fn(); calls.cached.push(!!force); } return val; };
      return { get };
    },
    dangerousEnabled: () => false,
    dangerousDenied: (cap) => `未开启危险能力：${cap}`,
    ...over,
  };
  const api = register(ctx);
  return { handlers, calls, jobsMap, events, api };
}

t('ST1 WiFi 配置列表解析中英文输出，空列表报错；查看密码逐行解析关键内容与身份验证', async () => {
  let runOutput = '    所有用户配置文件 : Home 5G\r\n    All User Profile     : Cafe\n';
  const { handlers, calls } = makeCtx({ runCmd: async (cmd, args, opts) => { calls.runCmd.push({ cmd, args, opts }); return { code: 0, stdout: runOutput, stderr: '' }; } });
  const r = await handlers.get(CH.WIFI.PROFILES)();
  assert.deepStrictEqual(r.names, ['Home 5G', 'Cafe']);
  assert.deepStrictEqual(calls.runCmd[0].args, ['wlan', 'show', 'profiles']);
  assert.strictEqual(calls.runCmd[0].opts.encoding, 'gbk');
  runOutput = '没有配置文件';
  await assert.rejects(() => handlers.get(CH.WIFI.PROFILES)(), /未找到已保存的 WiFi 配置文件/);

  const raw = '    关键内容            : secret123\n    身份验证            : WPA2-Personal\n';
  const ctx2 = makeCtx({ runCmd: async (cmd, args) => { calls.runCmd.push({ cmd, args }); return { code: 0, stdout: raw, stderr: '' }; } });
  const k = await ctx2.handlers.get(CH.WIFI.KEY)(null, 'Home 5G');
  assert.deepStrictEqual(k, { key: 'secret123', auth: 'WPA2-Personal', raw });
  const keyCall = calls.runCmd.find((x) => Array.isArray(x.args) && x.args.includes('name=Home 5G'));
  assert.ok(keyCall, '应以 name= 参数调用 netsh 查看配置');
  assert.ok(keyCall.args.includes('key=clear'));
});

t('ST2 TTS 音色列表解析单对象/数组/坏 JSON，force 透传缓存', async () => {
  let out = '"Microsoft Huihui"';
  const { handlers, calls } = makeCtx({ ps: async (script, timeout) => { calls.ps.push({ script, timeout }); return { stdout: out, stderr: '' }; } });
  const get = handlers.get(CH.TTS.VOICES);
  assert.deepStrictEqual(await get(null), { voices: ['Microsoft Huihui'] });
  assert.deepStrictEqual(await get(null), { voices: ['Microsoft Huihui'] });
  assert.strictEqual(calls.ps.length, 1, '未 force 时应命中缓存');
  out = '["A","B",null]';
  assert.deepStrictEqual(await get(null, { force: true }), { voices: ['A', 'B'] });
  assert.strictEqual(calls.ps.length, 2);
  out = '{bad json';
  const ctx2 = makeCtx({ ps: async () => ({ stdout: out, stderr: '' }) });
  assert.deepStrictEqual(await ctx2.handlers.get(CH.TTS.VOICES)(null), { voices: [] });
});

t('ST3 TTS 朗读校验 5000 字上限、转义引号、夹取语速/音量，任务可取消且 error/exit 都清理并通知完成', async () => {
  const { handlers, calls, jobsMap, events } = makeCtx();
  const speak = handlers.get(CH.TTS.SPEAK);
  assert.throws(() => speak(null, { text: 'x'.repeat(5001) }), /文本过长/);
  const r = speak(null, { text: "it's ok", voice: "A'B", rate: 99, volume: 'abc' });
  assert.strictEqual(r.id, 'tts1');
  const script = calls.spawn[0].args[calls.spawn[0].args.length - 1];
  assert.ok(script.includes("SelectVoice('A''B')"));
  assert.ok(script.includes("Speak('it''s ok')"));
  assert.ok(script.includes('$p.Rate=[int]10'));
  assert.ok(script.includes('$p.Volume=[int]100'));
  assert.strictEqual(jobsMap.has('tts1'), true);
  jobsMap.get('tts1').cancel();
  assert.deepStrictEqual(calls.spawnDetached[0], { cmd: 'taskkill', args: ['/pid', '77', '/t', '/f'] });
  events.exit();
  assert.strictEqual(jobsMap.has('tts1'), false);
  assert.strictEqual(calls.sends.filter((x) => x.ev === 'job:stream' && x.data.data === JSON.stringify({ done: true })).length, 1);

  const ctx2 = makeCtx();
  ctx2.handlers.get(CH.TTS.SPEAK)(null, { text: 'hi', rate: -20, volume: -5 });
  const script2 = ctx2.calls.spawn[0].args[ctx2.calls.spawn[0].args.length - 1];
  assert.ok(script2.includes('$p.Rate=[int]-10'));
  assert.ok(script2.includes('$p.Volume=[int]0'));
  ctx2.events.error();
  assert.strictEqual(ctx2.jobsMap.size, 0);
  assert.strictEqual(ctx2.calls.sends.length, 1);
});

t('ST4 TTS 导出 WAV：路径/字数/受保护目录闸门前置拒绝，成功写临时文件再原子替换并清理', async () => {
  const { handlers, calls } = makeCtx();
  const wav = handlers.get(CH.TTS.WAV);
  const out = path.join(os.tmpdir(), 'hehe-tts-out.wav');
  await assert.rejects(() => wav(null, { text: 'a', out: '' }), /导出路径无效/);
  await assert.rejects(() => wav(null, { text: 'x'.repeat(5001), out }), /文本过长/);
  const ctxP = makeCtx({ pathGuard: { checkOverwritable: () => ({ code: 'PROTECTED_TARGET', reason: '系统目录' }), err: (code, reason, advice) => Object.assign(new Error(reason + ' ' + advice), { code }) } });
  await assert.rejects(() => ctxP.handlers.get(CH.TTS.WAV)(null, { text: 'a', out }), (e) => e.code === 'PROTECTED_TARGET' && /请换一个导出路径/.test(e.message));
  assert.strictEqual(ctxP.calls.ps.length, 0, '受保护路径不得提前合成');

  const ok = await wav(null, { text: 'hello', out, voice: 'V', rate: 5, volume: 20 });
  assert.deepStrictEqual(ok, { out, size: 4 });
  const script = calls.ps[0].script;
  assert.ok(script.includes("SetOutputToWaveFile('" + path.join(path.dirname(out), '.hehe-w-test') + ".wav')"));
  assert.ok(script.includes('$p.Rate=[int]5'));
  assert.ok(script.includes('$p.Volume=[int]20'));
  assert.strictEqual(calls.writeAtomic.length, 1);
  assert.strictEqual(calls.writeAtomic[0].out, out);
  assert.ok(calls.fsp.some((x) => x[0] === 'rm' && x[1].endsWith('.wav')));

  const ctxM = makeCtx({ pathExists: async () => false, ps: async () => ({ stdout: '', stderr: 'voice missing' }) });
  await assert.rejects(() => ctxM.handlers.get(CH.TTS.WAV)(null, { text: 'a', out }), /导出失败：voice missing/);
  assert.ok(ctxM.calls.fsp.some((x) => x[0] === 'rm'), '失败也必须清理临时文件');
});

t('ST5 服务列表把数字状态映射为字符串并补全显示名；单对象和坏 JSON 均可处理', async () => {
  const { handlers } = makeCtx({
    ps: async () => ({ stdout: JSON.stringify([{ Name: 'Spooler', Status: 4, StartType: 2 }, { Name: 'Foo', DisplayName: 'Foo 服务', Status: 'Stopped' }, { Name: 3, Status: 99 }]) }),
  });
  const list = await handlers.get(CH.SVC.LIST)();
  assert.strictEqual(list[0].Status, 'Running');
  assert.strictEqual(list[0].DisplayName, 'Spooler');
  assert.strictEqual(list[1].Status, 'Stopped');
  assert.strictEqual(list[1].DisplayName, 'Foo 服务');
  assert.strictEqual(list[2].Status, '99');
  const ctx2 = makeCtx({ ps: async () => ({ stdout: JSON.stringify({ Name: 'Single', Status: 1 }) }) });
  assert.deepStrictEqual((await ctx2.handlers.get(CH.SVC.LIST)()), [{ Name: 'Single', DisplayName: 'Single', Status: 'Stopped', StartType: undefined }]);
  const ctx3 = makeCtx({ ps: async () => ({ stdout: '{bad' }) });
  assert.deepStrictEqual(await ctx3.handlers.get(CH.SVC.LIST)(), []);
});

t('ST6 服务启停：动作/服务名/停止授权/关键服务黑名单拦截；sc 非零与输出含失败均报错，启动放行', async () => {
  const { handlers } = makeCtx();
  const act = handlers.get(CH.SVC.ACTION);
  await assert.rejects(() => act(null, 'Foo', 'restart'), /不支持的操作/);
  await assert.rejects(() => act(null, 'Foo\nbar', 'start'), /服务名无效/);
  await assert.rejects(() => act(null, 'Foo', 'stop'), /未开启危险能力：service-stop/);
  const ctxAuth = makeCtx({ dangerousEnabled: () => true });
  await assert.rejects(() => ctxAuth.handlers.get(CH.SVC.ACTION)(null, 'RPCSS', 'stop'), /拒绝停止系统关键服务/);
  const ctxOk = makeCtx({ dangerousEnabled: () => true, runCmd: async (cmd, args) => { ctxOk.calls.runCmd.push({ cmd, args }); return { code: 0, stdout: '', stderr: '' }; } });
  assert.strictEqual(await ctxOk.handlers.get(CH.SVC.ACTION)(null, 'Spooler', 'stop'), true);
  assert.deepStrictEqual(ctxOk.calls.runCmd[0].args, ['stop', 'Spooler']);
  const ctxFail = makeCtx({ runCmd: async () => ({ code: 1, stdout: 'line1\n[SC] OpenService 失败 5:', stderr: '' }) });
  await assert.rejects(() => ctxFail.handlers.get(CH.SVC.ACTION)(null, 'Foo', 'start'), /失败 5/);
  const ctxOutFail = makeCtx({ runCmd: async () => ({ code: 0, stdout: 'FAILED 1062', stderr: '' }) });
  await assert.rejects(() => ctxOutFail.handlers.get(CH.SVC.ACTION)(null, 'Foo', 'start'), /FAILED 1062/);
});

t('ST7 电源计划解析 GUID/名称/活动星号；切换透传 /setactive 与 GUID', async () => {
  const txt = '电源计划\r\nGUID 1: 381b4222-f694-41f0-9685-ff5bb260df2e  (平衡) *\r\nGUID 2: 8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c  高性能\r\n';
  const { handlers, calls } = makeCtx({ runCmd: async (cmd, args, opts) => { calls.runCmd.push({ cmd, args, opts }); return { code: 0, stdout: txt, stderr: '' }; } });
  const plans = await handlers.get(CH.POWER.LIST)();
  assert.deepStrictEqual(plans, [
    { guid: '381b4222-f694-41f0-9685-ff5bb260df2e', name: '(平衡)', active: true },
    { guid: '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c', name: '高性能', active: false },
  ]);
  const ok = await handlers.get(CH.POWER.SET)(null, '381b4222-f694-41f0-9685-ff5bb260df2e');
  assert.strictEqual(ok, true);
  assert.deepStrictEqual(calls.runCmd[1], { cmd: 'powercfg', args: ['/setactive', '381b4222-f694-41f0-9685-ff5bb260df2e'], opts: { timeout: 15000, encoding: 'gbk' } });
});

t('ST8 空文本/无匹配 WiFi 字段与取消进程异常时的清理兜底', async () => {
  const base = makeCtx();
  const r = base.handlers.get(CH.TTS.SPEAK)(null, { text: null, voice: null });
  assert.ok(/^tts\d+$/.test(r.id));
  const killFail = makeCtx({ spawnDetached: () => { throw new Error('already dead'); } });
  const r2 = killFail.handlers.get(CH.TTS.SPEAK)(null, { text: 'x' });
  killFail.jobsMap.get(r2.id).cancel();
  const wifi = makeCtx({ runCmd: async () => ({ code: 0, stdout: 'irrelevant lines only', stderr: '' }) });
  const k = await wifi.handlers.get(CH.WIFI.KEY)(null, 'Net');
  assert.deepStrictEqual({ key: k.key, auth: k.auth }, { key: '', auth: '' });
});

t('ST9 WAV 导出：空文本/无 stderr 失败提示与临时文件清理失败不掩盖主流程', async () => {
  const out = path.join(os.tmpdir(), 'hehe-tts-st6.wav');
  const fail = makeCtx({ ps: async () => ({ code: 0, stdout: '', stderr: '' }), pathExists: async () => false });
  await assert.rejects(() => fail.handlers.get(CH.TTS.WAV)(null, { text: null, out }), /导出失败$/);
  const ok = makeCtx({
    pathExists: async () => true,
    writeFileAtomic: async (o, b) => ({ out: o, size: b.length }),
    fsp: {
      mkdir: async () => true,
      readFile: async () => Buffer.from('RIFF'),
      rm: async () => { throw new Error('cleanup busy'); },
    },
  });
  const r = await ok.handlers.get(CH.TTS.WAV)(null, { text: 'hi', out });
  assert.deepStrictEqual(r, { out, size: 4 });
});
done();
