'use strict';
/* ipc/media-rec.js 行为回归：设备枚举、启动参数校验与拼装、暂停/继续/停止、
 * 分段合并失败降级、GIF 输出冲突改名与失败清理。使用假 ffmpeg 进程与临时目录。 */
const { createSuite, assert } = require('./lib/harness');
const { t, done } = createSuite({ order: 'sequential' });
const { EventEmitter } = require('events');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const { CHANNELS: CH } = require('../lib/channels');
const { registerRec } = require('../ipc/media-rec');

function makeFakeProc(opts) {
  const o = opts || {};
  const p = new EventEmitter();
  p.stderr = new EventEmitter();
  p.stdin = { write: (s) => { if (s === 'q' && o.exitOnQ !== false) setImmediate(() => { p.exitCode = 0; p.emit('exit', 0, null); }); } };
  p.exitCode = null;
  p.pid = 4242;
  if (o.spawnError) process.nextTick(() => p.emit('error', o.spawnError));
  if (o.exitImmediate) { p.exitCode = 1; }
  if (o.stderrText) process.nextTick(() => p.stderr.emit('data', o.stderrText));
  return p;
}

function setup(opts) {
  const o = opts || {};
  if (o.dir === undefined) o.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-recrec-'));
  const handlers = {};
  let lastArgs = [];
  let lastProc = null;
  let spawnCount = 0;
  const calls = [];
  const api = {
    handle: (ch, fn) => { handlers[ch] = fn; },
    CH,
    findFfmpeg: () => (o.noFfmpeg ? null : 'ffmpeg'),
    killFfmpegTree: (p) => calls.push(['kill', p]),
    spawn: (cmd, args) => {
      lastArgs = args; spawnCount++;
      const outArg = args[args.length - 1];
      if (typeof outArg === 'string' && /\.mp4$/i.test(outArg)) { try { fs.mkdirSync(path.dirname(outArg), { recursive: true }); fs.writeFileSync(outArg, 'seg'); } catch (e) {} }
      const p = makeFakeProc(typeof o.proc === 'function' ? o.proc(spawnCount) : o.proc);
      lastProc = p; return p;
    },
    spawnDetached: (cmd, args) => calls.push(['detached', cmd, args]),
    runCmd: async (cmd, args) => {
      calls.push(['runCmd', args]);
      const r = typeof o.runCmd === 'function' ? o.runCmd(args) : { code: 0, stderr: '' };
      const outArg = args[args.length - 1];
      if (r && r.code === 0 && typeof outArg === 'string' && /\.gif$/i.test(outArg)) { try { fs.writeFileSync(outArg, 'gif'); } catch (e) {} }
      return r;
    },
    pathExists: async (p) => fs.existsSync(p),
    concatFileLine: (p) => "file '" + p.replace(/\\/g, '/') + "'",
    pathGuard: { checkOverwritable: (p) => (o.blockPath ? { code: 'DENY', reason: 'blocked' } : null), err: (code, reason) => Object.assign(new Error(reason), { code }) },
    tempNames: { recSegDir: () => path.join(o.dir, 'rec-segs') },
    tempDir: () => o.dir, fs, fsp, path,
  };
  registerRec(api);
  return { dir: o.dir, handlers, calls, getArgs: () => lastArgs, getProc: () => lastProc, getSpawnCount: () => spawnCount };
}

function cleanup(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {} }

t('media-rec：设备枚举无 ffmpeg 返回空，有 ffmpeg 解析 stderr 输出，错误事件返回空', async () => {
  const h = setup({ noFfmpeg: true });
  try {
    assert.deepStrictEqual(await h.handlers[CH.REC.AUDIO_DEVICES]({}), { devices: [], audio: [], video: [] });
  } finally { cleanup(h.dir); }
  const h2 = setup({ proc: { stderrText: 'DirectShow video devices (some)\n  "Integrated Camera" (video)\nDirectShow audio devices\n  "Microphone (Realtek)" (audio)\n' }, exitOnQ: false });
  try {
    // rec 进程不会自己退出，手动触发 exit 事件
    setImmediate(() => { const p = h2.getProc(); if (p) { p.exitCode = 0; p.emit('exit', 0, null); } });
    const r = await h2.handlers[CH.REC.AUDIO_DEVICES]({});
    assert.ok(Array.isArray(r.devices));
    assert.ok(r.audio.includes('Microphone (Realtek)'));
    assert.ok(r.video.includes('Integrated Camera'));
  } finally { cleanup(h2.dir); }
  const h3 = setup({ proc: { exitOnQ: false } });
  try {
    setImmediate(() => { const p = h3.getProc(); if (p) p.emit('error', new Error('spawn bad')); });
    const r = await h3.handlers[CH.REC.AUDIO_DEVICES]({});
    assert.deepStrictEqual(r, { devices: [], audio: [], video: [] });
  } finally { cleanup(h3.dir); }
});

t('media-rec：启动校验覆盖缺 ffmpeg、输出路径、帧率、设备、区域与并发会话', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-recrec-'));
  try {
    const hNo = setup({ noFfmpeg: true, dir });
    await assert.rejects(hNo.handlers[CH.REC.START]({}, { outPath: path.join(dir, 'a.mp4') }), /未找到 ffmpeg/);
    const h = setup({ dir });
    await assert.rejects(h.handlers[CH.REC.START]({}, { outPath: '  ' }), /输出路径无效/);
    await assert.rejects(h.handlers[CH.REC.START]({}, { outPath: path.join(dir, 'a.mp4'), fps: 0 }), /帧率/);
    await assert.rejects(h.handlers[CH.REC.START]({}, { outPath: path.join(dir, 'a.mp4'), fps: 121 }), /帧率/);
    await assert.rejects(h.handlers[CH.REC.START]({}, { outPath: path.join(dir, 'a.mp4'), fps: 'abc' }), /帧率/);
    await assert.rejects(h.handlers[CH.REC.START]({}, { outPath: path.join(dir, 'a.mp4'), camScale: 'x' }), /缩放比例/);
    await assert.rejects(h.handlers[CH.REC.START]({}, { outPath: path.join(dir, 'a.mp4'), audio: 5 }), /音频设备名/);
    await assert.rejects(h.handlers[CH.REC.START]({}, { outPath: path.join(dir, 'a.mp4'), camera: 5 }), /摄像头设备名/);
    await assert.rejects(h.handlers[CH.REC.START]({}, { outPath: path.join(dir, 'a.mp4'), rect: { x: 'a', y: 0, w: 10, h: 10 } }), /区域坐标/);
    await assert.rejects(h.handlers[CH.REC.START]({}, { outPath: path.join(dir, 'a.mp4'), rect: { x: -1, y: 0, w: 10, h: 10 } }), /宽高必须为正数/);
    const existing = path.join(dir, 'exists.mp4');
    fs.writeFileSync(existing, 'x');
    await assert.rejects(h.handlers[CH.REC.START]({}, { outPath: existing }), /已存在/);
    const hBlock = setup({ blockPath: true, dir });
    await assert.rejects(hBlock.handlers[CH.REC.START]({}, { outPath: path.join(dir, 'b.mp4') }), /blocked/);
    await assert.rejects(h.handlers[CH.REC.PAUSE]({}), /没有进行中的录制/);
    await assert.rejects(h.handlers[CH.REC.RESUME]({}), /没有进行中的录制/);
  } finally { cleanup(dir); }
});

t('media-rec：成功后参数包含摄像头画中画与音频映射，暂停/继续/停止分段合并', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-recrec-'));
  const out = path.join(dir, 'out.mp4');
  const h = setup({ dir });
  const origSetTimeout = global.setTimeout;
  global.setTimeout = (fn, ms, ...args) => origSetTimeout(fn, ms === 1200 || ms === 300 ? 0 : ms, ...args);
  try {
    const e = { sender: { id: 1 } };
    const r = await h.handlers[CH.REC.START](e, { outPath: out, fps: 24, rect: { x: 3, y: 5, w: 127, h: 71 }, audio: 'Mic', camera: 'Cam', camPos: 'lt', camScale: 0.99, overwrite: true });
    assert.deepStrictEqual(r, { ok: true, paused: false });
    const args = h.getArgs();
    assert.ok(args.includes('gdigrab') && args.includes('-offset_x') && args.includes('2') && args.includes('126x70'), JSON.stringify(args));
    assert.ok(args.includes('-filter_complex'));
    assert.ok(args.some((a) => String(a).includes('overlay=16:16')));
    assert.ok(args.includes('128k'));
    await assert.rejects(h.handlers[CH.REC.START](e, { outPath: path.join(dir, 'x.mp4') }), /已有录制会话/);
    await assert.rejects(h.handlers[CH.REC.PAUSE]({ sender: { id: 2 } }), /属于另一个窗口/);
    assert.deepStrictEqual(await h.handlers[CH.REC.PAUSE](e), { ok: true, paused: true });
    assert.deepStrictEqual(await h.handlers[CH.REC.PAUSE](e), { ok: true, paused: true });
    await assert.rejects(h.handlers[CH.REC.START](e, { outPath: path.join(dir, 'y.mp4'), overwrite: true }), /已有录制会话/);
    assert.deepStrictEqual(await h.handlers[CH.REC.RESUME](e), { ok: true, paused: false });
    await assert.rejects(h.handlers[CH.REC.RESUME](e), /当前已经在录制/);
    await assert.rejects(h.handlers[CH.REC.STOP]({ sender: { id: 2 } }), /属于另一个窗口/);
    const stopR = await h.handlers[CH.REC.STOP](e, false);
    assert.strictEqual(stopR.ok, true);
    assert.strictEqual(stopR.outPath, out);
    assert.strictEqual(stopR.degraded, null);
    assert.strictEqual(stopR.gif, null);
    assert.ok(!fs.existsSync(path.join(dir, 'rec-segs')));
  } finally { global.setTimeout = origSetTimeout; cleanup(dir); }
});

t('media-rec：仅录麦克风（无摄像头）时音频映射使用音频输入自己的索引', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-recrec-'));
  const out = path.join(dir, 'mic.mp4');
  const h = setup({ dir });
  const origSetTimeout = global.setTimeout;
  global.setTimeout = (fn, ms, ...args) => origSetTimeout(fn, ms === 1200 || ms === 300 ? 0 : ms, ...args);
  try {
    const e = { sender: { id: 1 } };
    await h.handlers[CH.REC.START](e, { outPath: out, fps: 24, audio: 'Mic' });
    const args = h.getArgs();
    const mapAt = args.indexOf('-map');
    assert.ok(mapAt >= 0, '有音频时必须显式 map 音频流：' + JSON.stringify(args));
    assert.strictEqual(args[mapAt + 1], '1:a',
      '桌面输入占 0，麦克风输入是 1，不能映射到 0:a：' + JSON.stringify(args));
    assert.ok(!args.includes('-filter_complex'), '无摄像头时不需要画中画滤镜');
    await h.handlers[CH.REC.STOP](e, false);
  } finally { global.setTimeout = origSetTimeout; cleanup(dir); }
});

t('media-rec：单段停止开启 GIF 时冲突自动改名；空分段停止直接清理', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-recrec-'));
  const out = path.join(dir, 'out.mp4');
  const h = setup({ dir });
  const origSetTimeout = global.setTimeout;
  global.setTimeout = (fn, ms, ...args) => origSetTimeout(fn, ms === 1200 || ms === 300 ? 0 : ms, ...args);
  try {
    const e = { sender: { id: 1 } };
    fs.writeFileSync(path.join(dir, 'out.gif'), 'old');
    await h.handlers[CH.REC.START](e, { outPath: out });
    const stopR = await h.handlers[CH.REC.STOP](e, true);
    assert.strictEqual(stopR.ok, true);
    assert.ok(fs.existsSync(out));
    assert.strictEqual(stopR.gif, path.join(dir, 'out(1).gif'));
    assert.strictEqual(stopR.gifError, '');
    assert.strictEqual(fs.readFileSync(path.join(dir, 'out.gif'), 'utf8'), 'old');
  } finally { global.setTimeout = origSetTimeout; cleanup(dir); }
});

t('media-rec：分段合并失败降级保留第一段与分段目录，GIF 转码失败删除新文件', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-recrec-'));
  const out = path.join(dir, 'out.mp4');
  let failCmd = false;
  const h = setup({ dir, runCmd: (args) => {
    if (args.includes('-f') && args.includes('concat')) return { code: failCmd ? 1 : 0, stderr: 'concat bad' };
    return { code: 1, stderr: 'gif bad' };
  } });
  const origSetTimeout = global.setTimeout;
  global.setTimeout = (fn, ms, ...args) => origSetTimeout(fn, ms === 1200 || ms === 300 ? 0 : ms, ...args);
  try {
    const e = { sender: { id: 1 } };
    await h.handlers[CH.REC.START](e, { outPath: out });
    await h.handlers[CH.REC.PAUSE](e);
    await h.handlers[CH.REC.RESUME](e);
    failCmd = true;
    const r = await h.handlers[CH.REC.STOP](e, true);
    assert.ok(r.degraded && /分段合并失败/.test(r.degraded));
    assert.ok(fs.existsSync(path.join(dir, 'rec-segs')));
    assert.ok(r.gifError);
    assert.strictEqual(r.gif, null);
    // 再跑一次单段且 GIF 失败，新文件要删除
    await h.handlers[CH.REC.START](e, { outPath: out, overwrite: true });
    const r2 = await h.handlers[CH.REC.STOP](e, true);
    assert.strictEqual(r2.degraded, null);
    assert.ok(r2.gifError);
    assert.ok(!fs.existsSync(path.join(dir, 'out.gif')));
  } finally { global.setTimeout = origSetTimeout; cleanup(dir); }
});

done();