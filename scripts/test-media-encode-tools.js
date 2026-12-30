'use strict';
/* media-encode-tools：PRESS / FRAMES / TRIM / AUDIO_CUT 的行为测试（注入假 ffmpeg，不启动真实进程）。 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { createSuite, assert } = require('./lib/harness');
const { t, done } = createSuite({ order: 'sequential' });
const CH = require('../lib/channels').CHANNELS;
const { registerEncodeTools } = require('../ipc/media-encode-tools');

function makeFixture(overrides = {}) {
  const handlers = {};
  const streams = [];
  const runCmds = [];
  const encodes = [];
  const jobs = new Map();
  let seq = 0;
  const api = {
    handle: (ch, fn) => { handlers[ch] = fn; },
    CH: { FFMPEG: CH.FFMPEG },
    ctx: { jobs, nextJobSeq: () => ++seq },
    findFfmpeg: () => 'ffmpeg',
    killFfmpegTree: () => {},
    assertOutDir: (dir) => dir,
    send: (ch, data) => {
      const p = typeof data === 'string' ? JSON.parse(data) : data;
      if (p && typeof p.data === 'string') { try { p.data = JSON.parse(p.data); } catch (e) {} }
      streams.push({ ch, data: p });
    },
    setLatestCancelable: () => {},
    parseTimeSpec: (v) => {
      if (v == null || String(v).trim() === '') return 0;
      const s = String(v).trim();
      if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
      const parts = s.split(':').map(Number);
      if (parts.length >= 2 && parts.every((n) => Number.isFinite(n) && n >= 0)) return parts.reduce((a, n) => a * 60 + n, 0);
      throw new Error('时间格式无效');
    },
    probeDurationSec: async () => 2,
    makeProgressGate: () => () => true,
    crfOrDefault: (v, fallback) => {
      if (v == null || String(v).trim() === '') return fallback;
      const n = Number(v);
      return Number.isFinite(n) ? n : fallback;
    },
    videoEncodeArgs: async () => ({ args: ['-c:v', 'libx264', '-crf', '23'], hw: false, encoder: 'libx264', family: null }),
    runEncodeWithFallback: async (o) => {
      encodes.push(o);
      if (overrides.encode) return overrides.encode(o);
      fs.writeFileSync(o.out, 'encoded');
      return { code: 0, errOut: '', usedHw: false, fellBack: false };
    },
    pathExists: async (p) => fs.existsSync(p),
    pathGuard: {
      canonical: (p) => path.resolve(String(p)),
      checkOverwritable: () => null,
      err: (code, reason) => new Error(code + ':' + reason),
    },
    runCmd: async (bin, args) => {
      runCmds.push(args);
      if (overrides.runCmd) return overrides.runCmd(args);
      const last = args[args.length - 1];
      if (last.endsWith('.jpg')) {
        if (!last.includes('%03d')) fs.writeFileSync(last, 'jpg');
        else {
          for (let i = 1; i <= 3; i++) fs.writeFileSync(last.replace('%03d', String(i).padStart(3, '0')), 'jpg');
        }
      } else if (last.endsWith('.mp4') || last.endsWith('.mp3') || last.endsWith('.m4a')) {
        fs.writeFileSync(last, 'out');
      }
      return { code: 0, stdout: '{"format":{"duration":"2"}}', stderr: '' };
    },
    spawn: (bin, args) => {
      const proc = new EventEmitter();
      proc.pid = 43210;
      proc.exitCode = null;
      proc.stdout = new EventEmitter();
      proc.stderr = new EventEmitter();
      proc.kill = () => { proc.exitCode = 1; proc.emit('exit', 1); return true; };
      setImmediate(() => {
        const last = args[args.length - 1];
        if (last && last.endsWith('.mp4')) fs.writeFileSync(last, 'trimmed');
        proc.exitCode = 0;
        proc.emit('exit', 0);
      });
      return proc;
    },
    fsp: fs.promises,
    path,
    ...overrides,
  };
  registerEncodeTools(api);
  return { handlers, jobs, streams, runCmds, encodes };
}

function makeTmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-media-encode-'));
}
function cleanup(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
}

t('MET1 FRAMES 单帧：参数、宽度归一与返回首帧路径', async () => {
  const root = makeTmp();
  try {
    const input = path.join(root, 'clip.mp4');
    fs.writeFileSync(input, 'src');
    const outDir = path.join(root, 'frames');
    const fx = makeFixture();
    const r = await fx.handlers[CH.FFMPEG.FRAMES]({}, { input, outDir, mode: 'single', ss: 1.5, width: 320, every: 1, count: 1 });
    assert.strictEqual(r.count, 1);
    assert.strictEqual(r.first, path.join(outDir, 'clip_frame.jpg'));
    assert.ok(fx.runCmds[0].includes('-frames:v'));
    assert.ok(fx.runCmds[0].includes('1'));
    assert.ok(fx.runCmds[0].includes('-vf'));
    assert.ok(fx.runCmds[0].includes('scale=320:-2'));
    assert.ok(fs.existsSync(r.first));
  } finally { cleanup(root); }
});

t('MET2 FRAMES 多帧：按间隔反算 fps、清理旧帧并统计覆盖数', async () => {
  const root = makeTmp();
  try {
    const input = path.join(root, 'clip.mp4');
    fs.writeFileSync(input, 'src');
    const outDir = path.join(root, 'frames');
    fs.mkdirSync(outDir);
    const stale = path.join(outDir, 'clip_004.jpg');
    fs.writeFileSync(stale, 'old');
    const old = new Date(Date.now() - 60000);
    fs.utimesSync(stale, old, old);
    const fx = makeFixture({
      runCmd: async (bin, args) => {
        for (let i = 1; i <= 2; i++) fs.writeFileSync(path.join(outDir, `clip_00${i}.jpg`), 'new');
        fx.runCmds.push(args);
        return { code: 0, stdout: '', stderr: '' };
      },
    });
    const r = await fx.handlers[CH.FFMPEG.FRAMES]({}, { input, outDir, every: 0.5, count: 2 });
    assert.strictEqual(r.count, 2);
    assert.ok(fx.runCmds[0].some((a) => a.includes('fps=2')));
    assert.strictEqual(fs.existsSync(stale), false, '上次留下的旧帧应被清掉');
  } finally { cleanup(root); }
});

t('MET3 FRAMES/AUDIO_CUT 参数校验与失败清理', async () => {
  const root = makeTmp();
  try {
    const input = path.join(root, 'clip.mp4');
    fs.writeFileSync(input, 'src');
    const fx = makeFixture();
    await assert.rejects(() => fx.handlers[CH.FFMPEG.FRAMES]({}, { input, outDir: path.join(root, 'f'), width: 8 }), /宽度/);
    await assert.rejects(() => fx.handlers[CH.FFMPEG.FRAMES]({}, { input, outDir: path.join(root, 'f'), every: 0 }), /间隔/);
    await assert.rejects(() => fx.handlers[CH.FFMPEG.FRAMES]({}, { input, outDir: path.join(root, 'f'), count: 0 }), /数量/);
    await assert.rejects(() => fx.handlers[CH.FFMPEG.AUDIO_CUT]({}, { input, out: input, ss: 1, dur: 2 }), /不能与源文件相同/);
    await assert.rejects(() => fx.handlers[CH.FFMPEG.AUDIO_CUT]({}, { input, out: path.join(root, 'a.mp3'), ss: 1, dur: 2, gain: 100 }), /增益超出范围/);
    const out = path.join(root, 'a.mp3');
    const bad = makeFixture({
      runCmd: async (bin, args) => {
        fs.writeFileSync(args[args.length - 1], 'partial');
        return { code: 1, stdout: '', stderr: 'boom line' };
      },
    });
    await assert.rejects(() => bad.handlers[CH.FFMPEG.AUDIO_CUT]({}, { input, out, ss: 1, dur: 2, fadeIn: 0.5, fadeOut: 0.5, gain: -3, format: 'mp3' }), /剪辑失败/);
    assert.strictEqual(fs.existsSync(out), false, '失败后半成品应删除');
  } finally { cleanup(root); }
});

t('MET4 AUDIO_CUT 成功：输出、滤镜与成功路径', async () => {
  const root = makeTmp();
  try {
    const input = path.join(root, 'clip.mp4');
    fs.writeFileSync(input, 'src');
    const out = path.join(root, 'a.mp3');
    const fx = makeFixture();
    const r = await fx.handlers[CH.FFMPEG.AUDIO_CUT]({}, { input, out, ss: '00:02', dur: 3, fadeIn: 1, fadeOut: 1, gain: 3, format: 'mp3' });
    assert.strictEqual(r.out, out);
    assert.ok(r.size > 0);
    const args = fx.runCmds[0];
    assert.ok(args.includes('libmp3lame'));
    assert.ok(args.join(' ').includes('afade=t=in:st=0:d=1'));
    assert.ok(args.join(' ').includes('afade=t=out'));
    assert.ok(args.join(' ').includes('volume=3dB'));
  } finally { cleanup(root); }
});

t('MET5 TRIM 复制模式成功与校验失败', async () => {
  const root = makeTmp();
  try {
    const input = path.join(root, 'clip.mp4');
    fs.writeFileSync(input, 'src');
    const out = path.join(root, 'trim.mp4');
    const fx = makeFixture();
    const r = await fx.handlers[CH.FFMPEG.TRIM]({}, { input, out, start: 1, duration: 2, mode: 'copy' });
    assert.strictEqual(r.out, out);
    assert.strictEqual(r.mode, 'copy');
    assert.strictEqual(r.duration, 2);
    assert.ok(fs.existsSync(out));
    assert.ok(fx.streams.some((s) => s.data && s.data.data && s.data.data.done === true));
    await assert.rejects(() => fx.handlers[CH.FFMPEG.TRIM]({}, { input, out, start: '', duration: 2, mode: 'copy' }), /缺少起点/);
    await assert.rejects(() => fx.handlers[CH.FFMPEG.TRIM]({}, { input, out, start: 1, duration: '', mode: 'copy' }), /缺少时长/);
    await assert.rejects(() => fx.handlers[CH.FFMPEG.TRIM]({}, { input, out: input, start: 1, duration: 2, mode: 'copy' }), /不能与源文件相同/);
  } finally { cleanup(root); }
});

t('MET5b TRIM 编码模式走 runEncodeWithFallback，CPU 回退参数保留音频与进度输出', async () => {
  const root = makeTmp();
  try {
    const input = path.join(root, 'clip2.mp4');
    fs.writeFileSync(input, 'src');
    const out = path.join(root, 'trim-enc.mp4');
    const fx = makeFixture({
      encode: (o) => {
        assert.ok(o.args.includes('-progress') && o.args.includes('pipe:1'), '编码裁剪应保留进度输出');
        assert.ok(o.args.includes('-c:a') && o.args.includes('aac'), '编码裁剪应保留音频参数');
        assert.strictEqual(o.hw, false);
        assert.strictEqual(typeof o.rebuildCpu, 'function', '必须提供 CPU 回退参数构造器');
        const cpu = o.rebuildCpu();
        assert.ok(cpu.includes('libx264') && cpu.includes('-crf'), 'CPU 回退必须显式指定 libx264');
        assert.ok(cpu.includes('-c:a') && cpu.includes('-progress'), 'CPU 回退不能漏掉音频/进度参数');
        fs.writeFileSync(o.out, 'encoded');
        return { code: 0, errOut: '', usedHw: false, fellBack: false };
      },
    });
    const r = await fx.handlers[CH.FFMPEG.TRIM]({}, { input, out, start: 1, duration: 2, mode: 'encode' });
    assert.strictEqual(r.mode, 'encode');
    assert.strictEqual(r.out, out);
    assert.ok(fs.existsSync(out));
    assert.strictEqual(fx.jobs.size, 0, '任务完成后应清理 jobs');
  } finally { cleanup(root); }
});

t('MET6 PRESS 成功：回退/进度/体积统计与缺失参数', async () => {
  const root = makeTmp();
  try {
    const input = path.join(root, 'clip.mp4');
    fs.writeFileSync(input, 'src');
    const outDir = path.join(root, 'out');
    const fx = makeFixture({
      encode: async (o) => {
        o.onProc && o.onProc({});
        o.onLine && o.onLine('out_time_us=1000000');
        fs.writeFileSync(o.out, 'pressed');
        return { code: 0, errOut: '', usedHw: false, fellBack: false };
      },
    });
    const r = await fx.handlers[CH.FFMPEG.PRESS]({}, { items: [input], outDir, opts: { fps: 24, audio: '96k', vcodec: 'libx264' } });
    assert.strictEqual(r.results.length, 1);
    assert.strictEqual(r.results[0].ok, true);
    assert.strictEqual(r.results[0].inSize, 3);
    assert.strictEqual(r.results[0].outSize, 7);
    assert.ok(fx.encodes[0].args.join(' ').includes('-b:a 96k'));
    assert.ok(fx.streams.some((s) => s.data && s.data.data && s.data.data.stage === 'accepted'));
    assert.ok(fx.streams.some((s) => s.data && s.data.data && s.data.data.done === true && s.data.data.ok === true));
    await assert.rejects(() => fx.handlers[CH.FFMPEG.PRESS]({}, { items: [], outDir, opts: {} }), /请选择/);
    await assert.rejects(() => fx.handlers[CH.FFMPEG.PRESS]({}, { items: [input], outDir, opts: { fps: 200 } }), /帧率/);
  } finally { cleanup(root); }
});

t('MET7 PRESS 取消：清半成品并返回 canceled', async () => {
  const root = makeTmp();
  try {
    const input = path.join(root, 'clip.mp4');
    fs.writeFileSync(input, 'src');
    const outDir = path.join(root, 'out');
    const fx = makeFixture({
      encode: async (o) => {
        fs.writeFileSync(o.out, 'partial');
        const job = [...fx.jobs.values()][0];
        if (job && job.cancel) job.cancel();
        return { code: 1, errOut: 'killed', usedHw: false, fellBack: false };
      },
    });
    const r = await fx.handlers[CH.FFMPEG.PRESS]({}, { items: [input], outDir, opts: {} });
    assert.strictEqual(r.canceled, true);
    assert.strictEqual(r.results[0].canceled, true);
    assert.strictEqual(fs.existsSync(path.join(outDir, 'clip_pressed.mp4')), false);
  } finally { cleanup(root); }
});

done();