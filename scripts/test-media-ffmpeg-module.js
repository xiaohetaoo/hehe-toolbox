'use strict';
/* media-ffmpeg 核心模块（STATUS / HW_PROBE / PICK / DOWNLOAD / PROBE / CONVERT / TARGET）行为测试。
 * 通过 Module._load 注入假 electron / child_process / spawn-detached / ffmpeg-integrity / hw-encode，
 * 仍用 require 加载目标模块，因此变异测试能作用于真实实现；不启动真实 ffmpeg。 */
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const Module = require('module');
const realChild = require('child_process');
const { EventEmitter } = require('events');
const { createSuite, assert, ROOT } = require('./lib/harness');
const { rmDir } = require('./lib/test-fs');
const CH = require('../lib/channels').CHANNELS;
const realHw = require('../lib/hw-encode');
const realIntegrity = require('../lib/ffmpeg-integrity');
const realPathGuard = require('../lib/path-guard');
const { t, done } = createSuite({ order: 'sequential' });

let procSeq = 0;
const MAIN_FILE = path.join(ROOT, 'ipc/media-ffmpeg.js');
const TARGET_FILE = require.resolve('../ipc/media-ffmpeg');

function loadFreshMain(fx) {
  delete require.cache[TARGET_FILE];
  // 打开捕获模式时：register(ctx, deps) 内部才 require('./media-encode-tools')，
  // 因此钩子必须一直挂到 freshRegister 执行完 register() 之后再恢复（finally 只包住 require 会过早还原）。
  if (fx.captureEncodeApi) {
    const ModuleLoad = Module._load;
    Module._load = function patchedLoad(request, parent, isMain) {
      const fromMain = parent && parent.filename === MAIN_FILE;
      if (fromMain && request === 'electron') return { dialog: fx.dialog };
      if (fromMain && request === 'child_process') return Object.assign({}, realChild, { spawn: fx.spawn, spawnSync: fx.spawnSync });
      if (fromMain && request === '../lib/spawn-detached') return { spawnDetached: fx.spawnDetached };
      if (fromMain && request === '../lib/ffmpeg-integrity') return fx.integrity;
      if (fromMain && request === '../lib/hw-encode') return fx.hw;
      if (fromMain && request === './media-encode-tools') {
        const realExports = ModuleLoad.apply(this, arguments);
        return Object.assign({}, realExports, {
          registerEncodeTools: (api) => { fx.capturedEncodeApi = api; return realExports.registerEncodeTools(api); },
        });
      }
      return ModuleLoad.apply(this, arguments);
    };
    fx.restoreModuleLoad = () => { Module._load = ModuleLoad; };
    return require('../ipc/media-ffmpeg');
  }
  const origLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    const fromMain = parent && parent.filename === MAIN_FILE;
    if (fromMain && request === 'electron') return { dialog: fx.dialog };
    if (fromMain && request === 'child_process') {
      return Object.assign({}, realChild, { spawn: fx.spawn, spawnSync: fx.spawnSync });
    }
    if (fromMain && request === '../lib/spawn-detached') return { spawnDetached: fx.spawnDetached };
    if (fromMain && request === '../lib/ffmpeg-integrity') return fx.integrity;
    if (fromMain && request === '../lib/hw-encode') return fx.hw;
    return origLoad.apply(this, arguments);
  };
  try {
    return require('../ipc/media-ffmpeg');
  } finally {
    Module._load = origLoad;
  }
}

function makeProc() {
  const proc = new EventEmitter();
  proc.pid = 70000 + (++procSeq);
  proc.exitCode = null;
  proc.stdout = new EventEmitter();
  proc.stderr = new EventEmitter();
  proc.kill = () => {
    if (proc.exitCode !== null) return true;
    proc.exitCode = 1;
    setImmediate(() => proc.emit('exit', 1));
    return true;
  };
  return proc;
}

function events(fx) {
  return fx.streams.filter((s) => s.ev === 'job:stream').map((s) => {
    const payload = s.payload || {};
    let body = {};
    try { body = typeof payload.data === 'string' ? JSON.parse(payload.data) : (payload.data || {}); } catch (e) { body = { bad: payload.data }; }
    return Object.assign({ id: payload.id }, body);
  });
}

function makeFixture(o = {}) {
  const opts = o || {};
  const root = o.root || fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-media-core-'));
  const tmpDir = o.tempDir || path.join(root, 'tmp');
  fs.mkdirSync(tmpDir, { recursive: true });
  const handlers = new Map();
  const streams = [];
  const jobs = new Map();
  const storeData = Object.assign({}, o.store || {});
  const storeSets = [];
  const cmds = [];
  const spawns = [];
  const spawnDetachedCalls = [];
  const dialogCalls = [];
  const latest = { fn: null };
  const state = {
    root, tmpDir, handlers, streams, jobs, storeData, storeSets, cmds, spawns,
    spawnDetachedCalls, dialogCalls, latest,
    downloadCalls: [], verifyCalls: [], hwDetectCalls: [], extracted: [], zipInstances: [],
    dialog: { showOpenDialog: async (win, opts) => { dialogCalls.push({ win, opts }); return { canceled: true, filePaths: [] }; } },
    hw: Object.assign({}, realHw, {
      detectEncoder: (ffmpeg, cands) => {
        state.hwDetectCalls.push({ ffmpeg, cands });
        if (typeof o.hwDetect === 'function') return o.hwDetect(ffmpeg, cands, state);
        return o.hwDetect || { available: false, family: null, name: null, encoders: {}, probed: [] };
      },
    }),
    integrity: {
      verifyDownloadedSha256: async (file, sha, label) => {
        state.verifyCalls.push({ file, sha, label });
        if (o.verifyError) throw o.verifyError;
        if (typeof o.verify === 'function') return o.verify(file, sha, label, state);
      },
      collectZipTargets: realIntegrity.collectZipTargets,
    },
    spawnDetached: (...args) => {
      spawnDetachedCalls.push(args);
      if (typeof o.spawnDetached === 'function') return o.spawnDetached(...args, state);
    },
    spawn: (bin, args, opts) => {
      spawns.push({ bin, args, opts });
      if (typeof o.spawn === 'function') return o.spawn(bin, args, opts, state);
      throw new Error('测试未提供 spawn 假实现');
    },
    spawnSync: o.spawnSync || (() => ({ status: 1, stdout: '', stderr: '' })),
  };
  if (o.dialogResult) state.dialog.showOpenDialog = async (win, opts) => { dialogCalls.push({ win, opts }); return o.dialogResult; };
  if (o.zipClass) {
    state.AdmZip = o.zipClass;
  } else {
    state.AdmZip = function FakeZip(file) {
      this.file = file;
      this.entries = o.zipEntries || [{ entryName: 'ffmpeg.exe', header: { size: 10 } }, { entryName: 'ffprobe.exe', header: { size: 10 } }];
      state.zipInstances.push(this);
    };
    state.AdmZip.prototype.getEntries = function getEntries() { return this.entries; };
    state.AdmZip.prototype.extractEntryTo = function extractEntryTo(entry, dir, keepPath, overwrite) {
      state.extracted.push({ entry, dir, keepPath, overwrite });
      fs.mkdirSync(dir, { recursive: true });
      const name = path.basename(String(entry.entryName || entry));
      fs.writeFileSync(path.join(dir, name), 'zip-exe');
    };
  }
  let seq = 0;
  const ctx = {
    jobs,
    isWin: o.isWin !== undefined ? o.isWin : true,
    nextJobSeq: () => ++seq,
    win: o.win || null,
  };
  const pathGuard = o.pathGuard || realPathGuard;
  const deps = {
    handle: (ch, fn) => { handlers.set(ch, fn); },
    runCmd: async (bin, args, opts) => {
      cmds.push({ bin, args, opts });
      if (typeof o.runCmd === 'function') return o.runCmd(bin, args, opts, state);
      return { code: 0, stdout: '', stderr: '' };
    },
    pathExists: async (p) => fs.existsSync(p),
    fmtErr: (e) => String((e && e.message) || e),
    send: (ev, payload) => { streams.push({ ev, payload }); },
    storeGet: (k, fallback) => {
      if (typeof o.storeGet === 'function') return o.storeGet(k, fallback, state);
      return k in storeData ? storeData[k] : fallback;
    },
    storeSet: (k, v) => {
      storeSets.push({ k, v });
      storeData[k] = v;
      if (typeof o.storeSet === 'function') o.storeSet(k, v, state);
      return true;
    },
    moveFile: async (src, dst) => {
      if (typeof o.moveFile === 'function') return o.moveFile(src, dst, state);
      await fsp.rename(src, dst);
    },
    uniqueTarget: async (dir, name) => {
      if (typeof o.uniqueTarget === 'function') return o.uniqueTarget(dir, name, state);
      let p = path.join(dir, name);
      let k = 1;
      while (fs.existsSync(p)) {
        const ext = path.extname(name);
        p = path.join(dir, path.basename(name, ext) + '(' + k + ')' + ext);
        k++;
      }
      return p;
    },
    setLatestCancelable: (fn) => { latest.fn = fn; },
    tempDir: () => tmpDir,
    userDataDir: () => (o.userDataDir ? o.userDataDir(state) : root),
    pathGuard,
    tempNames: require('../lib/temp-names'),
    targetSize: require('../lib/target-size'),
    AdmZip: state.AdmZip,
    downloadToFile: async (url, tmp, id, ctrl, label) => {
      state.downloadCalls.push({ url, tmp, id, ctrl, label });
      if (typeof o.downloadToFile === 'function') return o.downloadToFile(url, tmp, id, ctrl, label, state);
      await fsp.writeFile(tmp, 'fake-archive');
    },
  };
  if (o.withFfmpeg !== false) {
    fs.mkdirSync(path.join(root, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(root, 'bin', 'ffmpeg.exe'), 'ffmpeg');
    if (o.withFfprobe !== false) fs.writeFileSync(path.join(root, 'bin', 'ffprobe.exe'), 'ffprobe');
  }
  const fx = {
    root, tmpDir, handlers, streams, jobs, storeData, storeSets, cmds, spawns,
    spawnDetachedCalls, dialogCalls, latest, ctx, deps, dialog: state.dialog,
    verifyCalls: state.verifyCalls, hwDetectCalls: state.hwDetectCalls,
    downloadCalls: state.downloadCalls, extracted: state.extracted, zipInstances: state.zipInstances,
    state, cleanup: () => rmDir(root),
  };
  state.fx = fx;
  state.captureEncodeApi = !!opts.captureEncodeApi;
  freshRegister(fx, ctx, deps);
  return fx;
}

function freshRegister(fx, ctx, deps) {
  const register = loadFreshMain(fx.state);
  try {
    register(ctx, deps);
  } finally {
    if (typeof fx.restoreModuleLoad === 'function') { fx.restoreModuleLoad(); delete fx.restoreModuleLoad; }
  }
}

function withFixture(o, fn) {
  const ownRoot = !o.root;
  const root = o.root || fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-media-core-'));
  const fx = makeFixture(Object.assign({}, o, { root }));
  const run = Promise.resolve().then(() => fn(fx));
  return run.finally(() => { if (ownRoot) fx.cleanup(); });
}

function procSuccess(handler) {
  return (bin, args, opts, state) => {
    const proc = makeProc();
    setImmediate(async () => {
      try {
        const r = typeof handler === 'function' ? await handler(proc, args, state) : {};
        if (proc.exitCode === null) {
          proc.exitCode = r && r.code !== undefined ? r.code : 0;
          proc.emit('exit', proc.exitCode);
        }
      } catch (e) {
        proc.stderr.emit('data', String((e && e.message) || e));
        proc.exitCode = -1;
        proc.emit('exit', -1);
      }
    });
    return proc;
  };
}

/* ============ STATUS / HW_PROBE / REMOVE / PROBE ============ */
t('MFM1 STATUS 无 ffmpeg 时返回空路径并缓存结果', () => withFixture({ withFfmpeg: false }, async (fx) => {
  const r1 = await fx.handlers.get(CH.FFMPEG.STATUS)({}, null);
  assert.deepStrictEqual(r1, { ffmpeg: null, ffprobe: null, binDir: path.join(fx.root, 'bin'), version: null });
  const r2 = await fx.handlers.get(CH.FFMPEG.STATUS)({}, null);
  assert.strictEqual(r2.ffmpeg, null);
  assert.strictEqual(fx.cmds.length, 0);
}));

t('MFM2 STATUS 读取版本首行并复用状态缓存', () => withFixture({ runCmd: async (bin, args) => ({ code: 0, stdout: 'ffmpeg version 9.0\r\nbuilt with gcc', stderr: '' }) }, async (fx) => {
  const r1 = await fx.handlers.get(CH.FFMPEG.STATUS)({}, null);
  assert.strictEqual(r1.ffmpeg, path.join(fx.root, 'bin', 'ffmpeg.exe'));
  assert.strictEqual(r1.ffprobe, path.join(fx.root, 'bin', 'ffprobe.exe'));
  assert.strictEqual(r1.version, 'ffmpeg version 9.0');
  const r2 = await fx.handlers.get(CH.FFMPEG.STATUS)({}, null);
  assert.strictEqual(r2.version, 'ffmpeg version 9.0');
  assert.strictEqual(fx.cmds.filter((c) => c.args[0] === '-version').length, 1);
  assert.strictEqual(fx.cmds[0].opts.timeout, 8000);
}));

t('MFM3 STATUS 版本命令抛错时 version 为 null', () => withFixture({ runCmd: async () => { throw new Error('boom'); } }, async (fx) => {
  const r = await fx.handlers.get(CH.FFMPEG.STATUS)({}, null);
  assert.strictEqual(r.version, null);
  assert.ok(r.ffmpeg);
}));

t('MFM4 HW_PROBE 无 ffmpeg / 无候选 / 探测抛错三条回退', () => withFixture({ withFfmpeg: false }, async (fx) => {
  const noFfmpeg = await fx.handlers.get(CH.FFMPEG.HW_PROBE)({}, null);
  assert.strictEqual(noFfmpeg.reason, 'NO_FFMPEG');
  assert.strictEqual(noFfmpeg.available, false);
  fx.cleanup();
  return withFixture({ runCmd: async (bin, args) => ({ code: 0, stdout: ' V..... h264_nvenc', stderr: '' }) }, async (fx2) => {
    const r = await fx2.handlers.get(CH.FFMPEG.HW_PROBE)({}, null);
    assert.strictEqual(r.available, false);
    assert.strictEqual(r.enabled, false);
    assert.strictEqual(r.family, null);
    assert.strictEqual(fx2.hwDetectCalls.length, 1);
    assert.strictEqual(fx2.hwDetectCalls[0].cands[0].encoder, 'h264_nvenc');
  });
}));

t('MFM5 HW_PROBE 候选为空不调用 detectEncoder；无可用编码器输出空结果', () => withFixture({ runCmd: async () => ({ code: 0, stdout: ' V..... libx264', stderr: '' }) }, async (fx) => {
  const r = await fx.handlers.get(CH.FFMPEG.HW_PROBE)({}, null);
  assert.strictEqual(r.available, false);
  assert.deepStrictEqual(r.encoders, {});
  assert.strictEqual(fx.hwDetectCalls.length, 0);
  assert.strictEqual(r.enabled, false);
}));

t('MFM6 HW_PROBE 成功探测、按设置返回 enabled 并缓存避重复探测', () => withFixture({
  store: { 'settings.hwAccel': true },
  runCmd: async (bin, args) => ({ code: 0, stdout: ' V..... h264_nvenc hevc_nvenc', stderr: '' }),
  hwDetect: { available: true, family: 'nvenc', name: 'NVIDIA NVENC', encoders: { h264: 'h264_nvenc', hevc: 'hevc_nvenc' }, probed: ['h264_nvenc'] },
}, async (fx) => {
  const r1 = await fx.handlers.get(CH.FFMPEG.HW_PROBE)({}, null);
  assert.strictEqual(r1.available, true);
  assert.strictEqual(r1.enabled, true);
  assert.strictEqual(r1.ffmpeg, path.join(fx.root, 'bin', 'ffmpeg.exe'));
  assert.strictEqual(r1.name, 'NVIDIA NVENC');
  fx.storeData['settings.hwAccel'] = false;
  const r2 = await fx.handlers.get(CH.FFMPEG.HW_PROBE)({}, null);
  assert.strictEqual(r2.enabled, false);
  assert.strictEqual(fx.hwDetectCalls.length, 1);
  assert.strictEqual(fx.cmds.filter((c) => c.args.includes('-encoders')).length, 1);
}));

t('MFM7 HW_PROBE storeGet 抛错按未开启处理，探测失败回退空结果', () => withFixture({
  runCmd: async (bin, args) => {
    if (args.includes('-encoders')) return { code: 0, stdout: ' h264_nvenc', stderr: '' };
    return { code: 0, stdout: '', stderr: '' };
  },
  storeGet: (k, fallback) => { if (k === 'settings.hwAccel') throw new Error('store broken'); return fallback; },
  hwDetect: () => { throw new Error('probe failed'); },
}, async (fx) => {
  const old = console.error;
  const logs = [];
  console.error = (...a) => logs.push(a.join(' '));
  try {
    const r = await fx.handlers.get(CH.FFMPEG.HW_PROBE)({}, null);
    assert.strictEqual(r.available, false);
    assert.strictEqual(r.enabled, false);
    assert.ok(logs.some((l) => l.includes('探测失败')));
  } finally { console.error = old; }
}));

t('MFM8 REMOVE 删除 bin 目录、清空设置并刷新定位缓存', () => withFixture({}, async (fx) => {
  const bin = path.join(fx.root, 'bin');
  const before = await fx.handlers.get(CH.FFMPEG.STATUS)({}, null);
  assert.ok(before.ffmpeg);
  const r = await fx.handlers.get(CH.FFMPEG.REMOVE)({}, null);
  assert.strictEqual(r, true);
  assert.strictEqual(fs.existsSync(bin), false);
  assert.deepStrictEqual(fx.storeSets, [
    { k: 'settings.ffmpegPath', v: undefined },
    { k: 'settings.ffprobePath', v: undefined },
  ]);
  const after = await fx.handlers.get(CH.FFMPEG.STATUS)({}, null);
  assert.strictEqual(after.ffmpeg, null);
}));

t('MFM9 PROBE 无 ffprobe 报错、成功解析 JSON、坏输出报最后一行错误', async () => {
  await withFixture({ withFfprobe: false }, async (fx) => {
    await assert.rejects(() => fx.handlers.get(CH.FFMPEG.PROBE)({}, path.join(fx.root, 'a.mp4')), /未找到 ffprobe/);
  });
  let bad = 0;
  await withFixture({
    runCmd: async () => {
      if (bad === 0) return { code: 0, stdout: JSON.stringify({ format: { duration: '3.5' }, streams: [] }), stderr: '' };
      if (bad === 1) return { code: 1, stdout: 'not-json', stderr: 'line1\r\nlast error line\r\n' };
      return { code: 1, stdout: 'not-json', stderr: '' };
    },
  }, async (fx) => {
    const input = path.join(fx.root, 'a.mp4');
    const ok = await fx.handlers.get(CH.FFMPEG.PROBE)({}, input);
    assert.strictEqual(ok.format.duration, '3.5');
    bad = 1;
    await assert.rejects(() => fx.handlers.get(CH.FFMPEG.PROBE)({}, input), /last error line/);
    bad = 2;
    await assert.rejects(() => fx.handlers.get(CH.FFMPEG.PROBE)({}, input), /ffprobe 没有输出任何元信息/);
    assert.strictEqual(fx.cmds[0].args[0], '-v');
    assert.strictEqual(fx.cmds[0].opts.timeout, 30000);
  });
});

t('MFM10 TARGET.PLAN_IMAGE / EVAL_IMAGE 包装目标体积算法', () => withFixture({}, async (fx) => {
  const plan = await fx.handlers.get(CH.TARGET.PLAN_IMAGE)({}, { round: 5 });
  const tgt = require('../lib/target-size');
  assert.deepStrictEqual(plan, { quality: tgt.planImageQuality(5).quality, scale: tgt.planImageQuality(5).scale, round: 5, maxRounds: tgt.MAX_ROUNDS });
  assert.deepStrictEqual(await fx.handlers.get(CH.TARGET.EVAL_IMAGE)({}, { outBytes: 50, targetBytes: 100, round: 0 }), { done: true, ok: true, needMore: false });
  const bad = await fx.handlers.get(CH.TARGET.EVAL_IMAGE)({}, { outBytes: 200, targetBytes: 100, round: 0 });
  assert.strictEqual(bad.done, false);
}));

/* ============ 参数校验与 CONVERT 参数组装 ============ */
t('MFM11 CONVERT 前置校验：无 ffmpeg / 空 items / 非法 opts / 时间与帧率与宽度校验', () => withFixture({ withFfmpeg: false }, async (fx) => {
  const ch = CH.FFMPEG.CONVERT;
  await assert.rejects(() => fx.handlers.get(ch)({}, { items: ['a'], outDir: fx.root, opts: {} }), /未找到 ffmpeg/);
  fx.cleanup();
  return withFixture({}, async (fx2) => {
    const h = fx2.handlers.get(ch);
    await assert.rejects(() => h({}, { items: [], outDir: fx2.root, opts: {} }), /请选择/);
    await assert.rejects(() => h({}, { items: ['a'], outDir: fx2.root, opts: null }), /转换参数无效/);
    await assert.rejects(() => h({}, { items: ['a'], outDir: fx2.root, opts: { ss: 'abc' } }), /开始时间格式无效/);
    await assert.rejects(() => h({}, { items: ['a'], outDir: fx2.root, opts: { to: '1:2:3:4' } }), /时长格式无效/);
    await assert.rejects(() => h({}, { items: ['a'], outDir: fx2.root, opts: { fps: 121 } }), /帧率必须在 0–120/);
    await assert.rejects(() => h({}, { items: ['a'], outDir: fx2.root, opts: { fps: 'x' } }), /帧率必须在 0–120/);
    await assert.rejects(() => h({}, { items: ['a'], outDir: fx2.root, opts: { gifWidth: 15 } }), /GIF 宽度必须是 16–8192/);
    await assert.rejects(() => h({}, { items: ['a'], outDir: fx2.root, opts: { gifWidth: 'x' } }), /GIF 宽度必须是 16–8192/);
  });
}));

t('MFM12 CONVERT 输出目录校验受保护位置与空值', () => withFixture({}, async (fx) => {
  const h = fx.handlers.get(CH.FFMPEG.CONVERT);
  const input = path.join(fx.root, 'clip.mp4');
  fs.writeFileSync(input, 'src');
  await assert.rejects(() => h({}, { items: [input], outDir: '', opts: {} }), /输出目录不能为空/);
  await assert.rejects(() => h({}, { items: [input], outDir: '   ', opts: {} }), /输出目录不能为空/);
  fx.cleanup();
  const fakeGuard = { isProtectedForModify: () => ({ protected: true, reason: '系统目录' }), isProtectedOutputDir: () => ({ protected: true, reason: '系统目录' }) };
  return withFixture({ pathGuard: fakeGuard }, async (fx2) => {
    const input2 = path.join(fx2.root, 'clip.mp4');
    fs.writeFileSync(input2, 'src');
    await assert.rejects(() => fx2.handlers.get(CH.FFMPEG.CONVERT)({}, { items: [input2], outDir: path.join(fx2.root, 'out'), opts: {} }), /受保护位置.*系统目录/);
  });
}));

t('MFM13 CONVERT 成功（CPU 软编码 + 进度跨块 + 输出命名冲突）', () => withFixture({
  runCmd: async (bin, args) => ({ code: 0, stdout: '{"format":{"duration":"10"}}', stderr: '' }),
  spawn: procSuccess((proc, args) => {
    const out = args[args.length - 1];
    proc.stdout.emit('data', 'out_time_us=1000000\nout_time_');
    proc.stdout.emit('data', 'us=5000000\n');
    fs.writeFileSync(out, 'converted');
  }),
}, async (fx) => {
  const input = path.join(fx.root, 'clip.mp4');
  fs.writeFileSync(input, 'src');
  const outDir = path.join(fx.root, 'out');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'clip.mp4'), 'existing');
  const r = await fx.handlers.get(CH.FFMPEG.CONVERT)({}, {
    items: [input], outDir,
    opts: { format: 'mp4', vcodec: 'copy', ss: '00:01.5', to: '1:02', fps: 24, scale: 720, crf: 20 },
  });
  assert.strictEqual(r.canceled, false);
  assert.strictEqual(r.results.length, 1);
  assert.strictEqual(r.results[0].ok, true);
  assert.strictEqual(r.results[0].out, path.join(outDir, 'clip(1).mp4'));
  assert.strictEqual(fs.existsSync(r.results[0].out), true);
  const args = fx.spawns[0].args;
  assert.deepStrictEqual(args.slice(0, 8), ['-hide_banner', '-y', '-nostats', '-ss', '1.5', '-i', input, '-t']);
  assert.strictEqual(args[args.indexOf('-t') + 1], '62');
  assert.ok(args.includes('-c:v'));
  assert.strictEqual(args[args.indexOf('-c:v') + 1], 'copy');
  assert.ok(args.includes('-c:a'));
  assert.strictEqual(args[args.indexOf('-c:a') + 1], 'aac');
  assert.ok(args.includes('-movflags') && args.includes('+faststart'), 'copy 模式 mp4 也要启用 faststart');
  assert.ok(!args.includes('-vf') && !args.includes('-r'), 'copy 模式不重编码，不应追加 scale/fps');
  assert.ok(args.includes('-progress'));
  const evs = events(fx);
  assert.ok(evs.some((e) => e.stage === 'start' && e.encoder === 'copy' && e.hw === false));
  assert.ok(evs.some((e) => typeof e.pct === 'number' && e.pct > 0 && e.pct < 100));
  assert.ok(evs.some((e) => e.done === true && e.ok === true));
  assert.strictEqual(fx.jobs.size, 0);
}));

t('MFM14 CONVERT 音频格式编码器选择与静音/纯音频流处理', () => withFixture({
  runCmd: async () => ({ code: 0, stdout: '', stderr: '' }),
  spawn: procSuccess((proc, args) => { fs.writeFileSync(args[args.length - 1], 'ok'); }),
}, async (fx) => {
  const input = path.join(fx.root, 'v.mp4');
  fs.writeFileSync(input, 'src');
  const formats = ['mp3', 'wav', 'flac', 'm4a', 'webm', 'mp4'];
  const results = [];
  for (const format of formats) {
    const outDir = path.join(fx.root, 'o-' + format);
    results.push(await fx.handlers.get(CH.FFMPEG.CONVERT)({}, { items: [input], outDir, opts: { format, vcodec: (format === 'webm' || format === 'mp4') ? undefined : 'copy', fps: 30, scale: 640, crf: 21 } }));
  }
  formats.forEach((format, idx) => {
    assert.strictEqual(results[idx].results[0].ok, true);
    assert.strictEqual(results[idx].results[0].out, path.join(fx.root, 'o-' + format, 'v.' + format));
  });
  const all = fx.spawns.map((s) => s.args);
  const find = (f) => all[formats.indexOf(f)];
  assert.ok(find('mp3').includes('-vn'));
  assert.ok(find('mp3').join(' ').includes('-c:a libmp3lame -q:a 2'));
  assert.ok(find('wav').join(' ').includes('-c:a pcm_s16le'));
  assert.ok(find('flac').join(' ').includes('-c:a flac'));
  assert.ok(find('m4a').join(' ').includes('-c:a aac -b:a 160k'));
  assert.ok(find('webm').join(' ').includes('-c:v libvpx-vp9 -crf 21 -b:v 0 -row-mt 1'));
  assert.ok(find('webm').join(' ').includes('-c:a libopus -b:a 128k'));
  assert.ok(find('webm').includes('-r') && find('webm').includes('30'), 'webm 必须应用帧率选项');
  assert.ok(find('webm').join(' ').includes("scale=w='min(640,iw)':h='min(640,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2"),
    'webm 必须应用分辨率选项');
  assert.ok(find('mp4').includes('-movflags') && find('mp4').includes('+faststart'));
  assert.ok(find('mp4').includes('-r') && find('mp4').includes('30'));
  assert.ok(find('mp4').join(' ').includes("scale=w='min(640,iw)':h='min(640,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2"));
  /* 静音 + 自定义音频编码 + 无效 scale 被忽略 */
  const outDir = path.join(fx.root, 'silent');
  const silentRes = await fx.handlers.get(CH.FFMPEG.CONVERT)({}, { items: [input], outDir, opts: { format: 'mkv', mute: true, acodec: 'aac', scale: -3, vcodec: 'libx265' } });
  assert.strictEqual(silentRes.results[0].out, path.join(outDir, 'v.mkv'));
  const silent = fx.spawns[fx.spawns.length - 1].args;
  assert.ok(silent.includes('-an'));
  assert.strictEqual(silent.includes('-c:a'), false);
  assert.strictEqual(silent.includes('-vf'), false);
  assert.ok(silent.join(' ').includes('-c:v libx265'));
  /* webm 未给 crf 使用默认 34 */
  await fx.handlers.get(CH.FFMPEG.CONVERT)({}, { items: [input], outDir: path.join(fx.root, 'webm-default'), opts: { format: 'webm' } });
  assert.ok(fx.spawns[fx.spawns.length - 1].args.join(' ').includes('-c:v libvpx-vp9 -crf 34 -b:v 0 -row-mt 1'));
}));

t('MFM15 CONVERT GIF 参数：fps 默认 12、宽度默认 480、关闭音频', () => withFixture({
  spawn: procSuccess((proc, args) => { fs.writeFileSync(args[args.length - 1], 'gif'); }),
}, async (fx) => {
  const input = path.join(fx.root, 'anim.mp4');
  fs.writeFileSync(input, 'src');
  const g1 = await fx.handlers.get(CH.FFMPEG.CONVERT)({}, { items: [input], outDir: path.join(fx.root, 'g1'), opts: { format: 'gif' } });
  assert.strictEqual(g1.results[0].out, path.join(fx.root, 'g1', 'anim.gif'));
  let args = fx.spawns[0].args;
  assert.ok(args.join(' ').includes('-an -vf fps=12,scale=480:-2:flags=lanczos'));
  const g2 = await fx.handlers.get(CH.FFMPEG.CONVERT)({}, { items: [input], outDir: path.join(fx.root, 'g2'), opts: { format: 'gif', fps: 7.6, gifWidth: 320.6 } });
  assert.strictEqual(g2.results[0].out, path.join(fx.root, 'g2', 'anim.gif'));
  args = fx.spawns[1].args;
  assert.ok(args.join(' ').includes('-vf fps=8,scale=321:-2:flags=lanczos'));
  const start = events(fx).find((e) => e.stage === 'start');
  assert.strictEqual(start.encoder, null);
  assert.strictEqual(start.hw, false);
}));

t('MFM16 CONVERT 硬件编码选择：默认探测自动开启、显式开启、关闭与 HEVC 能力匹配', () => withFixture({
  store: {},
  hwDetect: { available: true, family: 'nvenc', name: 'NVIDIA NVENC', encoders: { h264: 'h264_nvenc', hevc: 'hevc_nvenc' }, probed: [] },
  runCmd: async (bin, args) => ({ code: 0, stdout: args.includes('-encoders') ? ' h264_nvenc hevc_nvenc' : '', stderr: '' }),
  spawn: procSuccess((proc, args) => { fs.writeFileSync(args[args.length - 1], 'ok'); }),
}, async (fx) => {
  const input = path.join(fx.root, 'clip.mp4');
  fs.writeFileSync(input, 'src');
  const out = path.join(fx.root, 'out');
  await fx.handlers.get(CH.FFMPEG.CONVERT)({}, { items: [input], outDir: out, opts: { format: 'mp4', crf: 23 } });
  let args = fx.spawns[0].args;
  assert.ok(args.join(' ').includes('-c:v h264_nvenc'));
  assert.strictEqual(args.includes('-movflags'), true);
  let start = events(fx).find((e) => e.stage === 'start');
  assert.strictEqual(start.encoder, 'h264_nvenc');
  assert.strictEqual(start.hw, true);
  /* libx265 使用 hevc_nvenc */
  await fx.handlers.get(CH.FFMPEG.CONVERT)({}, { items: [input], outDir: out, opts: { format: 'mp4', vcodec: 'libx265', crf: 25 } });
  args = fx.spawns[1].args;
  assert.ok(args.join(' ').includes('-c:v hevc_nvenc'));
  assert.ok(args.join(' ').includes('-cq 32'));
  assert.strictEqual(fx.hwDetectCalls.length, 1);
  /* storeGet hwAccel 抛错时仍走探测分支，缓存复用 */
  const stateStore = {};
  const fx2 = makeFixture({
    storeGet: (k, fallback) => {
      if (k === 'settings.hwAccel') throw new Error('broken');
      return k in stateStore ? stateStore[k] : fallback;
    },
    hwDetect: { available: true, family: 'nvenc', name: 'NVIDIA NVENC', encoders: { h264: 'h264_nvenc' }, probed: [] },
    runCmd: async (bin, args) => ({ code: 0, stdout: args.includes('-encoders') ? ' h264_nvenc' : '', stderr: '' }),
    spawn: procSuccess((proc, args) => { fs.writeFileSync(args[args.length - 1], 'ok'); }),
  });
  try {
    const i2 = path.join(fx2.root, 'c.mp4');
    fs.writeFileSync(i2, 'src');
    await fx2.handlers.get(CH.FFMPEG.CONVERT)({}, { items: [i2], outDir: path.join(fx2.root, 'o2'), opts: { format: 'mp4' } });
    assert.ok(fx2.spawns[0].args.join(' ').includes('-c:v h264_nvenc'));
  } finally { fx2.cleanup(); }
}));

t('MFM17 CONVERT 显式 hwAccel 开关：false 不探测、true 探测无可用回退 CPU 默认参数', () => withFixture({
  store: { 'settings.hwAccel': false },
  runCmd: async () => { throw new Error('不应探测'); },
  spawn: procSuccess((proc, args) => { fs.writeFileSync(args[args.length - 1], 'ok'); }),
}, async (fx) => {
  const input = path.join(fx.root, 'clip.mp4');
  fs.writeFileSync(input, 'src');
  const out = path.join(fx.root, 'o');
  await fx.handlers.get(CH.FFMPEG.CONVERT)({}, { items: [input], outDir: out, opts: { format: 'mp4', crf: 'bad' } });
  assert.strictEqual(fx.hwDetectCalls.length, 0);
  assert.strictEqual(fx.cmds.filter((c) => c.args.includes('-encoders')).length, 0);
  assert.ok(fx.cmds.every((c) => !c.args.includes('-encoders')));
  assert.ok(fx.spawns[0].args.join(' ').includes('-c:v libx264 -crf 23 -preset veryfast'));
  fx.storeData['settings.hwAccel'] = true;
  const fx2 = makeFixture({
    store: { 'settings.hwAccel': true },
    runCmd: async (bin, args) => ({ code: 0, stdout: ' h264_nvenc', stderr: '' }),
    hwDetect: { available: false, family: null, name: null, encoders: {}, probed: [] },
    spawn: procSuccess((proc, args) => { fs.writeFileSync(args[args.length - 1], 'ok'); }),
  });
  try {
    const i2 = path.join(fx2.root, 'clip.mp4');
    fs.writeFileSync(i2, 'src');
    await fx2.handlers.get(CH.FFMPEG.CONVERT)({}, { items: [i2], outDir: path.join(fx2.root, 'o2'), opts: { format: 'mp4', crf: 28 } });
    assert.ok(fx2.spawns[0].args.join(' ').includes('-c:v libx264 -crf 28 -preset veryfast'));
    assert.strictEqual(fx2.hwDetectCalls.length, 1);
  } finally { fx2.cleanup(); }
}));

t('MFM18 CONVERT 失败：退出码非零、输出缺失、只剩最后两行错误与多文件继续', () => withFixture({
  spawn: (bin, args, opts, state) => {
    const proc = makeProc();
    const n = state.spawns.length;
    setImmediate(() => {
      if (n === 1) {
        fs.writeFileSync(args[args.length - 1], 'partial-fail');
        proc.stderr.emit('data', 'noise\nline a\nline b\n');
        proc.exitCode = 2;
        proc.emit('exit', 2);
      } else if (n === 2) {
        proc.exitCode = 0;
        proc.emit('exit', 0);
      } else {
        fs.writeFileSync(args[args.length - 1], 'ok');
        proc.exitCode = 0;
        proc.emit('exit', 0);
      }
    });
    return proc;
  },
}, async (fx) => {
  const in1 = path.join(fx.root, 'a.mp4');
  const in2 = path.join(fx.root, 'b.mp4');
  const in3 = path.join(fx.root, 'c.mp4');
  for (const p of [in1, in2, in3]) fs.writeFileSync(p, 'src');
  const outDir = path.join(fx.root, 'out');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'a.mp4'), 'partial');
  const r = await fx.handlers.get(CH.FFMPEG.CONVERT)({}, { items: [in1, in2, in3], outDir, opts: { format: 'mp4', vcodec: 'copy' } });
  assert.strictEqual(r.results.length, 3);
  assert.strictEqual(r.results[0].ok, false);
  assert.strictEqual(r.results[0].out, null);
  assert.strictEqual(r.results[0].err, 'line a line b');
  assert.strictEqual(fs.existsSync(path.join(outDir, 'a(1).mp4')), false);
  assert.strictEqual(fs.existsSync(path.join(outDir, 'a.mp4')), true);
  assert.strictEqual(r.results[1].ok, false);
  assert.strictEqual(r.results[1].err, '退出码 0');
  assert.strictEqual(r.results[2].ok, true);
  assert.strictEqual(r.results[2].out, path.join(outDir, 'c.mp4'));
}));

t('MFM19 CONVERT spawn error 事件记 -1；取消时清理半成品并停止后续项', () => withFixture({
  spawn: (bin, args, opts, state) => {
    const proc = makeProc();
    const n = state.spawns.length;
    setImmediate(() => {
      if (n === 1) {
        fs.writeFileSync(args[args.length - 1], 'half');
        proc.emit('error', new Error('spawn ENOENT'));
      } else {
        fs.writeFileSync(args[args.length - 1], 'half');
        state.latest.fn();
      }
    });
    return proc;
  },
}, async (fx) => {
  const input = path.join(fx.root, 'x.mp4');
  fs.writeFileSync(input, 'src');
  const outDir = path.join(fx.root, 'o');
  const r1 = await fx.handlers.get(CH.FFMPEG.CONVERT)({}, { items: [input], outDir, opts: { format: 'mp4', vcodec: 'copy' } });
  assert.strictEqual(r1.results[0].ok, false);
  assert.ok(r1.results[0].err.includes('spawn ENOENT'));
  const in2 = path.join(fx.root, 'y.mp4');
  const in3 = path.join(fx.root, 'z.mp4');
  fs.writeFileSync(in2, 'src'); fs.writeFileSync(in3, 'src');
  const r2 = await fx.handlers.get(CH.FFMPEG.CONVERT)({}, { items: [in2, in3], outDir: path.join(fx.root, 'o2'), opts: { format: 'mp4', vcodec: 'copy' } });
  assert.strictEqual(r2.canceled, true);
  assert.strictEqual(r2.results.length, 1);
  assert.strictEqual(r2.results[0].canceled, true);
  assert.strictEqual(r2.results[0].out, null);
  assert.strictEqual(fs.existsSync(path.join(fx.root, 'o2', 'y.mp4')), false);
  assert.strictEqual(fx.jobs.size, 0);
  assert.ok(fx.spawnDetachedCalls.some((c) => c[0] === 'taskkill' && c[1].length === 4 && c[1][0] === '/pid' && /^\d+$/.test(c[1][1]) && c[1][2] === '/t' && c[1][3] === '/f'));
}));

/* ============ PICK ============ */
t('MFM20 PICK 取消、命名 exe 复制、fallback 覆盖/跳过/无效源/仅 ffprobe/复制失败清理', async () => {
  let mode = 'valid';
  await withFixture({
    withFfmpeg: false,
    runCmd: async (bin, args) => {
      if (args.includes('-version')) {
        if (mode === 'throw') throw new Error('bad exe');
        if (mode === 'source-invalid') return { code: 0, stdout: 'hello world', stderr: '' };
        if (mode === 'dest-throw' && path.basename(bin).toLowerCase() === 'ffmpeg.exe') throw new Error('old broken');
        if (mode === 'ffprobe') return { code: 0, stdout: 'ffprobe version 7.1', stderr: '' };
        if (mode === 'dest-invalid' && path.basename(bin).toLowerCase() === 'ffmpeg.exe') return { code: 0, stdout: 'not ffmpeg', stderr: '' };
        return { code: 0, stdout: 'ffmpeg version 7.1', stderr: '' };
      }
      return { code: 0, stdout: '', stderr: '' };
    },
  }, async (fx) => {
    const h = fx.handlers.get(CH.FFMPEG.PICK);
    const bin = path.join(fx.root, 'bin');
    const fakeWin = { id: 'win-1' };
    fx.ctx.win = fakeWin;
    const pickedCancel = await h({}, null);
    assert.deepStrictEqual(pickedCancel, { picked: [] });
    assert.strictEqual(fx.dialogCalls.length, 1);
    assert.strictEqual(fx.dialogCalls[0].win, fakeWin);
    assert.strictEqual(fx.dialogCalls[0].opts.properties.includes('multiSelections'), true);
    const setDialog = (files) => {
      fx.dialog.showOpenDialog = async (win, opts) => { fx.dialogCalls.push({ win, opts }); return { canceled: false, filePaths: files }; };
    };
    const tools = path.join(fx.root, 'tools');
    fs.mkdirSync(tools, { recursive: true });
    const ffSrc = path.join(tools, 'FFMPEG.EXE');
    const fpSrc = path.join(tools, 'ffprobe.exe');
    const txtSrc = path.join(tools, 'readme.txt');
    fs.writeFileSync(ffSrc, 'new-ffmpeg');
    fs.writeFileSync(fpSrc, 'new-ffprobe');
    fs.writeFileSync(txtSrc, 'ignore');
    setDialog([ffSrc, txtSrc, fpSrc]);
    const named = await h({}, null);
    assert.deepStrictEqual(named, { picked: ['ffmpeg.exe', 'ffprobe.exe'], binDir: bin });
    assert.strictEqual(await fsp.readFile(path.join(bin, 'ffmpeg.exe'), 'utf8'), 'new-ffmpeg');
    assert.strictEqual(await fsp.readFile(path.join(bin, 'ffprobe.exe'), 'utf8'), 'new-ffprobe');

    /* 已有可用 ffmpeg：自定义名可执行文件不覆盖 */
    const custom = path.join(tools, 'custom.exe');
    fs.writeFileSync(custom, 'custom-ffmpeg');
    setDialog([custom]);
    mode = 'valid';
    const skipped = await h({}, null);
    assert.deepStrictEqual(skipped, { picked: [], binDir: bin, skipped: '已有可用的 ffmpeg，未覆盖' });
    assert.strictEqual(await fsp.readFile(path.join(bin, 'ffmpeg.exe'), 'utf8'), 'new-ffmpeg');

    /* 已有 ffmpeg 不可用：覆盖安装 */
    mode = 'dest-invalid';
    const replaced = await h({}, null);
    assert.deepStrictEqual(replaced, { picked: ['ffmpeg.exe'], binDir: bin });
    assert.strictEqual(await fsp.readFile(path.join(bin, 'ffmpeg.exe'), 'utf8'), 'custom-ffmpeg');

    /* 不是 ffmpeg 的可执行文件保持原状 */
    fs.rmSync(bin, { recursive: true, force: true });
    const badSrc = path.join(tools, 'bad.exe');
    fs.writeFileSync(badSrc, 'bad');
    setDialog([badSrc]);
    mode = 'source-invalid';
    const invalid = await h({}, null);
    assert.deepStrictEqual(invalid, { picked: [], binDir: bin });
    assert.strictEqual(fs.existsSync(path.join(bin, 'ffmpeg.exe')), false);

    /* 已有 ffmpeg 的版本检查抛错：视为不可用并覆盖 */
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, 'ffmpeg.exe'), 'old-broken');
    setDialog([custom]);
    mode = 'dest-throw';
    const replacedBroken = await h({}, null);
    assert.deepStrictEqual(replacedBroken, { picked: ['ffmpeg.exe'], binDir: bin });
    assert.strictEqual(await fsp.readFile(path.join(bin, 'ffmpeg.exe'), 'utf8'), 'custom-ffmpeg');

    /* 自定义名可执行文件校验命令抛错同样保持原状 */
    fs.rmSync(bin, { recursive: true, force: true });
    const badSrc2 = path.join(tools, 'bad2.exe');
    fs.writeFileSync(badSrc2, 'bad2');
    setDialog([badSrc2]);
    mode = 'throw';
    const thrown = await h({}, null);
    assert.deepStrictEqual(thrown, { picked: [], binDir: bin });
    assert.strictEqual(fs.existsSync(path.join(bin, 'ffmpeg.exe')), false);

    /* 只选了 ffprobe：只复制 ffprobe，不把 ffprobe 当 ffmpeg */
    setDialog([fpSrc]);
    mode = 'ffprobe';
    const onlyProbe = await h({}, null);
    assert.deepStrictEqual(onlyProbe, { picked: ['ffprobe.exe'], binDir: bin });
    assert.strictEqual(fs.existsSync(path.join(bin, 'ffmpeg.exe')), false);
    assert.strictEqual(await fsp.readFile(path.join(bin, 'ffprobe.exe'), 'utf8'), 'new-ffprobe');

    /* 原子复制失败：中间文件被清理且异常向上抛 */
    fs.rmSync(bin, { recursive: true, force: true });
    fs.mkdirSync(path.join(bin, 'ffmpeg.exe'), { recursive: true });
    setDialog([ffSrc]);
    await assert.rejects(() => h({}, null));
    assert.deepStrictEqual(await fsp.readdir(bin), ['ffmpeg.exe']);
    assert.strictEqual(fs.statSync(path.join(bin, 'ffmpeg.exe')).isDirectory(), true);
  });
});

/* ============ DOWNLOAD ============ */
t('MFM21 DOWNLOAD gz-pair 成功：sha 校验、解压写入、事件、临时文件清理、请求 id 与冲突避让', () => withFixture({
  withFfmpeg: false,
  verify: async () => undefined,
  downloadToFile: async (url, tmp, id, ctrl, label, state) => {
    const payload = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(100, state.downloadCalls.length + 1)]);
    await fsp.mkdir(path.dirname(tmp), { recursive: true });
    await fsp.writeFile(tmp, zlib.gzipSync(payload));
  },
}, async (fx) => {
  const h = fx.handlers.get(CH.FFMPEG.DOWNLOAD);
  const r = await h({}, 'npmmirror', '1234567890123');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.found, 2);
  assert.strictEqual(r.ffmpeg, path.join(fx.root, 'bin', 'ffmpeg.exe'));
  assert.strictEqual(r.ffprobe, path.join(fx.root, 'bin', 'ffprobe.exe'));
  assert.strictEqual(fx.verifyCalls.length, 2);
  assert.strictEqual(fx.verifyCalls[0].label, 'ffmpeg.exe');
  assert.strictEqual(fx.verifyCalls[1].label, 'ffprobe.exe');
  assert.ok(/^[a-f0-9]{64}$/.test(fx.verifyCalls[0].sha));
  const binF = await fsp.readFile(path.join(fx.root, 'bin', 'ffmpeg.exe'));
  const binP = await fsp.readFile(path.join(fx.root, 'bin', 'ffprobe.exe'));
  assert.strictEqual(binF.length, 102);
  assert.strictEqual(binF[0], 0x4d); assert.strictEqual(binF[1], 0x5a);
  assert.strictEqual(binP.length, 102);
  const evs = events(fx);
  assert.ok(evs.some((e) => e.stage === 'label' && e.label.includes('文件 1/2')));
  assert.ok(evs.some((e) => e.stage === 'label' && e.label.includes('文件 2/2')));
  assert.ok(evs.some((e) => e.stage === 'verify' && e.label.includes('ffprobe.exe')));
  assert.ok(evs.some((e) => e.stage === 'extract' && e.label.includes('ffmpeg.exe')));
  assert.ok(evs.some((e) => e.stage === 'done'));
  assert.ok(evs.every((e) => e.id === 'dl1234567890123'));
  assert.strictEqual(fx.jobs.size, 0);
  assert.deepStrictEqual(await fsp.readdir(fx.tmpDir), []);
  assert.strictEqual(typeof fx.latest.fn, 'function');

  /* 请求 id 冲突：dl42 与 dl42.1 都被占用时改用 dl42.2，且不删除已有任务 */
  fx.jobs.set('dl42', { cancel: () => {} });
  fx.jobs.set('dl42.1', { cancel: () => {} });
  const r2 = await h({}, 'npmmirror', '42');
  assert.strictEqual(r2.ok, true);
  const evs2 = events(fx).filter((e) => e.id === 'dl42.2');
  assert.ok(evs2.length >= 5);
  assert.ok(fx.jobs.has('dl42'));
  assert.ok(fx.jobs.has('dl42.1'));
  assert.strictEqual(fx.jobs.size, 2);
  assert.deepStrictEqual(await fsp.readdir(fx.tmpDir), []);

  /* 非数字 requestId 走 nextJobSeq */
  const r3 = await h({}, 'npmmirror', 'abc');
  assert.strictEqual(r3.ok, true);
  assert.ok(events(fx).some((e) => e.id === 'dl1'));
}));

t('MFM22 DOWNLOAD 失败分支：非 MZ、坏 gzip、校验失败、AbortError、普通异常、zip 成功/空包/清理、受保护目录', async () => {
  const runGz = async (o, action) => {
    const fx = makeFixture(Object.assign({ withFfmpeg: false }, o));
    try { return await action(fx); } finally { fx.cleanup(); }
  };
  await runGz({
    downloadToFile: async (url, tmp) => { await fsp.writeFile(tmp, zlib.gzipSync(Buffer.from('NOT_MZ'))); },
  }, async (fx) => {
    await assert.rejects(() => fx.handlers.get(CH.FFMPEG.DOWNLOAD)({}, 'npmmirror', '1'), /不是有效的 Windows 可执行文件/);
    assert.strictEqual(fx.jobs.size, 0);
    assert.deepStrictEqual(await fsp.readdir(fx.tmpDir), []);
    assert.strictEqual(fs.existsSync(path.join(fx.root, 'bin', 'ffmpeg.exe')), false);
  });
  await runGz({
    downloadToFile: async (url, tmp) => { await fsp.writeFile(tmp, 'not-a-gzip'); },
  }, async (fx) => {
    await assert.rejects(() => fx.handlers.get(CH.FFMPEG.DOWNLOAD)({}, 'npmmirror', '2'));
    assert.strictEqual(fx.jobs.size, 0);
    assert.deepStrictEqual(await fsp.readdir(fx.tmpDir), []);
  });
  await runGz({
    verifyError: new Error('SHA-256 校验失败'),
    downloadToFile: async (url, tmp) => { await fsp.writeFile(tmp, zlib.gzipSync(Buffer.concat([Buffer.from('MZ'), Buffer.alloc(80)]))); },
  }, async (fx) => {
    await assert.rejects(() => fx.handlers.get(CH.FFMPEG.DOWNLOAD)({}, 'npmmirror', '3'), /SHA-256 校验失败/);
    assert.strictEqual(fx.jobs.size, 0);
    assert.deepStrictEqual(await fsp.readdir(fx.tmpDir), []);
  });
  await runGz({
    downloadToFile: async () => { const e = new Error('aborted'); e.name = 'AbortError'; throw e; },
  }, async (fx) => {
    await assert.rejects(() => fx.handlers.get(CH.FFMPEG.DOWNLOAD)({}, 'npmmirror', '4'), /下载已取消/);
    assert.strictEqual(fx.jobs.size, 0);
  });
  await runGz({
    downloadToFile: async () => { throw new Error('network down'); },
  }, async (fx) => {
    await assert.rejects(() => fx.handlers.get(CH.FFMPEG.DOWNLOAD)({}, 'npmmirror', '5'), /network down/);
    assert.strictEqual(fx.jobs.size, 0);
  });
  await runGz({
    pathGuard: { isProtectedForModify: () => ({ protected: true, reason: '受保护' }), isProtectedOutputDir: () => ({ protected: true, reason: '受保护' }) },
  }, async (fx) => {
    await assert.rejects(() => fx.handlers.get(CH.FFMPEG.DOWNLOAD)({}, 'npmmirror', '6'), /安装目录位于受保护位置.*受保护/);
    assert.strictEqual(fx.jobs.size, 0);
    assert.strictEqual(fx.downloadCalls.length, 0);
  });
  /* zip 成功 */
  await runGz({
    downloadToFile: async (url, tmp) => { await fsp.writeFile(tmp, 'zip-bytes'); },
  }, async (fx) => {
    const r = await fx.handlers.get(CH.FFMPEG.DOWNLOAD)({}, 'gyan', '7');
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.found, 2);
    assert.strictEqual(fx.zipInstances.length, 1);
    assert.strictEqual(fx.extracted.length, 2);
    assert.strictEqual(fx.extracted[0].dir, path.join(fx.root, 'bin'));
    assert.strictEqual(fx.extracted[0].keepPath, false);
    assert.strictEqual(fx.extracted[0].overwrite, true);
    assert.strictEqual(fx.extracted[0].entry.entryName, 'ffmpeg.exe');
    assert.strictEqual(fx.verifyCalls[0].label, 'FFmpeg 安装包');
    assert.ok(fx.verifyCalls[0].sha.length === 64);
    assert.ok(events(fx).some((e) => e.stage === 'extract'));
    assert.ok(events(fx).some((e) => e.stage === 'done'));
    assert.strictEqual(fx.jobs.size, 0);
    assert.deepStrictEqual(await fsp.readdir(fx.tmpDir), []);
  });
  /* zip 无目标 exe */
  await runGz({
    zipEntries: [{ entryName: 'readme.txt', header: { size: 3 } }],
    downloadToFile: async (url, tmp) => { await fsp.writeFile(tmp, 'zip-bytes'); },
  }, async (fx) => {
    await assert.rejects(() => fx.handlers.get(CH.FFMPEG.DOWNLOAD)({}, 'btbn', '8'), /压缩包中未找到 ffmpeg\.exe \/ ffprobe\.exe/);
    assert.strictEqual(fx.jobs.size, 0);
    assert.deepStrictEqual(await fsp.readdir(fx.tmpDir), []);
  });
});

/* ============ TARGET.COMPRESS_AV ============ */
t('MFM23 TARGET.COMPRESS_AV 入口校验、缺源、已达标另存、保存失败、非法目标与无时长', async () => {
  let failUnique = false;
  let probeMode = 'ok';
  await withFixture({
    pathGuard: {
      isProtectedForModify: (d) => (String(d).includes('blocked') ? { protected: true, reason: '系统目录' } : { protected: false }),
      isProtectedOutputDir: (d) => (String(d).includes('blocked') ? { protected: true, reason: '系统目录' } : { protected: false }),
    },
    uniqueTarget: async (dir, name) => {
      if (failUnique) throw new Error('disk full');
      return path.join(dir, name);
    },
    runCmd: async (bin, args) => {
      if (args.includes('-show_format')) {
        if (probeMode === 'zero') return { code: 0, stdout: JSON.stringify({ format: { duration: '0' }, streams: [] }), stderr: '' };
        return { code: 0, stdout: JSON.stringify({ format: { duration: '10' }, streams: [{ codec_type: 'audio' }] }), stderr: '' };
      }
      return { code: 0, stdout: '', stderr: '' };
    },
  }, async (fx) => {
    const h = fx.handlers.get(CH.TARGET.COMPRESS_AV);
    const out = path.join(fx.root, 'out');
    const good = path.join(fx.root, 'good.mp4');
    fs.writeFileSync(good, 'small');
    await assert.rejects(() => h({}, { items: [good], outDir: path.join(fx.root, 'blocked'), targetBytes: 20, mode: 'bytes' }), /受保护位置.*系统目录/);
    assert.strictEqual(fx.jobs.size, 0);

    const missing = path.join(fx.root, 'missing.mp4');
    const rMiss = await h({}, { items: [missing], outDir: out, targetBytes: 20, mode: 'bytes' });
    assert.strictEqual(rMiss.canceled, false);
    assert.strictEqual(rMiss.results.length, 1);
    assert.strictEqual(rMiss.results[0].ok, false);
    assert.ok(rMiss.results[0].err.startsWith('无法读取源文件：'));
    assert.ok(events(fx).some((e) => e.error === '无法读取源文件' && e.done === true && e.ok === false));
    assert.strictEqual(fx.jobs.size, 0);

    /* 已达标：原样另存，不调用 ffprobe/spawn */
    const rFit = await h({}, { items: [good], outDir: out, targetBytes: 20, mode: 'bytes' });
    assert.strictEqual(rFit.results[0].ok, true);
    assert.strictEqual(rFit.results[0].alreadyFits, true);
    assert.strictEqual(rFit.results[0].rounds, 0);
    assert.strictEqual(rFit.results[0].srcSize, 5);
    assert.strictEqual(await fsp.readFile(rFit.results[0].out, 'utf8'), 'small');
    assert.ok(events(fx).some((e) => e.alreadyFits === true && e.ok === true && e.done === true));
    assert.strictEqual(fx.spawns.length, 0);

    /* 恰好等于目标体积也走已达标另存 */
    const exact = path.join(fx.root, 'exact.mp4');
    fs.writeFileSync(exact, Buffer.alloc(20, 2));
    const rExact = await h({}, { items: [exact], outDir: out, targetBytes: 20, mode: 'bytes' });
    assert.strictEqual(rExact.results[0].ok, true);
    assert.strictEqual(rExact.results[0].alreadyFits, true);
    assert.strictEqual(rExact.results[0].outSize, 20);
    assert.strictEqual(fx.spawns.length, 0);

    /* 另存复制失败 */
    failUnique = true;
    const rCopyFail = await h({}, { items: [good], outDir: out, targetBytes: 20, mode: 'bytes' });
    assert.strictEqual(rCopyFail.results[0].ok, false);
    assert.strictEqual(rCopyFail.results[0].err, '保存失败：disk full');
    assert.strictEqual(rCopyFail.results[0].out, null);
    failUnique = false;

    /* 目标体积非法：runRounds 首轮即因 plan 失败退出 */
    const big = path.join(fx.root, 'big.mp4');
    fs.writeFileSync(big, Buffer.alloc(100, 1));
    const rInvalidTarget = await h({}, { items: [big], outDir: out, targetBytes: -1, mode: 'bytes' });
    assert.strictEqual(rInvalidTarget.results[0].ok, false);
    assert.strictEqual(rInvalidTarget.results[0].err, '目标体积无效');
    assert.strictEqual(rInvalidTarget.results[0].rounds, 1);
    assert.strictEqual(fx.spawns.length, 0);

    /* 无法获取时长 */
    probeMode = 'zero';
    const rZero = await h({}, { items: [big], outDir: out, targetBytes: 50, mode: 'bytes' });
    assert.strictEqual(rZero.results[0].ok, false);
    assert.strictEqual(rZero.results[0].err, '无法获取媒体时长，无法按体积反推码率');
    assert.strictEqual('rounds' in rZero.results[0], false);
    assert.ok(events(fx).some((e) => e.ok === false && e.done === true));
    assert.strictEqual(fx.spawns.length, 0);
    assert.strictEqual(fx.jobs.size, 0);
    assert.strictEqual(fx.cmds.filter((c) => c.args.includes('-show_format')).length, 2);
  });
  /* 没有 ffprobe 时直接判定无法获取时长 */
  await withFixture({ withFfprobe: false }, async (fx) => {
    const input = path.join(fx.root, 'clip.mp4');
    fs.writeFileSync(input, Buffer.alloc(100, 1));
    const r = await fx.handlers.get(CH.TARGET.COMPRESS_AV)({}, { items: [input], outDir: path.join(fx.root, 'out'), targetBytes: 50, mode: 'bytes' });
    assert.strictEqual(r.results[0].ok, false);
    assert.strictEqual(r.results[0].err, '无法获取媒体时长，无法按体积反推码率');
    assert.strictEqual(fx.spawns.length, 0);
  });
  await withFixture({ withFfmpeg: false }, async (fx) => {
    await assert.rejects(() => fx.handlers.get(CH.TARGET.COMPRESS_AV)({}, { items: [], outDir: path.join(fx.root, 'out'), targetBytes: 1, mode: 'bytes' }), /未找到 ffmpeg/);
  });
});

t('MFM24 TARGET.COMPRESS_AV 两遍法成功：ratio 目标、视频流时长回退、进度事件与临时目录清理', () => withFixture({
  runCmd: async (bin, args) => {
    if (args.includes('-show_format')) {
      return { code: 0, stdout: JSON.stringify({
        format: {},
        streams: [
          { codec_type: 'video', disposition: { attached_pic: 1 }, duration: '5', width: 10, height: 10 },
          { codec_type: 'video', duration: '2', width: 640, height: 360 },
          { codec_type: 'audio' },
        ],
      }), stderr: '' };
    }
    return { code: 0, stdout: '', stderr: '' };
  },
  spawn: (bin, args, opts, state) => {
    const proc = makeProc();
    setImmediate(() => {
      const passIdx = args.indexOf('-pass');
      if (passIdx >= 0 && args[passIdx + 1] === '1') {
        const log = args[args.indexOf('-passlogfile') + 1];
        fs.writeFileSync(log + '-0.log', 'stats');
        proc.exitCode = 0;
        proc.emit('exit', 0);
        return;
      }
      proc.stdout.emit('data', 'out_time_us=1000000\nout_time_us=1000000\n');
      const out = args[args.length - 1];
      fs.writeFileSync(out, Buffer.alloc(90000, 7));
      proc.exitCode = 0;
      proc.emit('exit', 0);
    });
    return proc;
  },
}, async (fx) => {
  const input = path.join(fx.root, 'clip.mp4');
  fs.writeFileSync(input, Buffer.alloc(200000, 1));
  const outDir = path.join(fx.root, 'out');
  const r = await fx.handlers.get(CH.TARGET.COMPRESS_AV)({}, { items: [input], outDir, mode: 'ratio', ratio: 0.6 });
  assert.strictEqual(r.canceled, false);
  assert.strictEqual(r.results.length, 1);
  const res = r.results[0];
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.srcSize, 200000);
  assert.strictEqual(res.target, 120000);
  assert.strictEqual(res.outSize, 90000);
  assert.strictEqual(res.rounds, 1);
  assert.strictEqual(res.out, path.join(outDir, 'clip.mp4'));
  assert.strictEqual(fs.statSync(res.out).size, 90000);
  assert.strictEqual(fx.spawns.length, 2);
  const p1 = fx.spawns[0].args;
  const p2 = fx.spawns[1].args;
  assert.strictEqual(p1[p1.indexOf('-pass') + 1], '1');
  assert.strictEqual(p2[p2.indexOf('-pass') + 1], '2');
  assert.ok(p2.join(' ').includes('-c:a aac'));
  assert.ok(p2.includes('-movflags') && p2.includes('+faststart'));
  const evs = events(fx);
  assert.ok(evs.some((e) => e.stage === 'accepted'));
  assert.ok(evs.some((e) => e.stage === 'probe' && e.pct === 1));
  assert.ok(evs.some((e) => e.stage === 'analyze'));
  const prog = evs.find((e) => e.round === 1 && typeof e.pct === 'number' && e.pct < 100);
  assert.ok(prog, '应发出第二遍进度事件');
  assert.strictEqual(prog.i, 0);
  assert.strictEqual(prog.name, 'clip.mp4');
  assert.strictEqual(prog.pct, 6.25);
  assert.ok(evs.some((e) => e.done === true && e.ok === true && e.pct === 100));
  assert.strictEqual(fx.jobs.size, 0);
  assert.deepStrictEqual(await fsp.readdir(fx.tmpDir), []);
  assert.strictEqual(fx.cmds.filter((c) => c.args.includes('-show_format')).length, 1);
  assert.strictEqual(fx.cmds.find((c) => c.args.includes('-show_format')).opts.timeout, 30000);
}));

t('MFM25 TARGET.COMPRESS_AV 单遍兜底：两遍分析失败/无 passlog 都改走单遍，无音轨自动 -an', () => withFixture({
  runCmd: async (bin, args) => {
    const input = args[args.length - 1];
    if (args.includes('-show_format')) {
      const streams = input.endsWith('b.mp4')
        ? [{ codec_type: 'video', duration: '2', width: 640, height: 360 }]
        : [{ codec_type: 'video', duration: '2', width: 640, height: 360 }, { codec_type: 'audio' }];
      return { code: 0, stdout: JSON.stringify({ format: { duration: '2' }, streams }), stderr: '' };
    }
    return { code: 0, stdout: '', stderr: '' };
  },
  spawn: (bin, args, opts, state) => {
    const proc = makeProc();
    setImmediate(() => {
      const passIdx = args.indexOf('-pass');
      if (passIdx >= 0) {
        const input = args[args.indexOf('-i') + 1];
        if (input.endsWith('a.mp4')) {
          proc.stderr.emit('data', 'two pass failed\n');
          proc.exitCode = 1;
          proc.emit('exit', 1);
        } else {
          proc.exitCode = 0;
          proc.emit('exit', 0);
        }
        return;
      }
      fs.writeFileSync(args[args.length - 1], Buffer.alloc(90000, 3));
      proc.exitCode = 0;
      proc.emit('exit', 0);
    });
    return proc;
  },
}, async (fx) => {
  const a = path.join(fx.root, 'a.mp4');
  const b = path.join(fx.root, 'b.mp4');
  fs.writeFileSync(a, Buffer.alloc(200000, 1));
  fs.writeFileSync(b, Buffer.alloc(200000, 2));
  const outDir = path.join(fx.root, 'out');
  const r = await fx.handlers.get(CH.TARGET.COMPRESS_AV)({}, { items: [a, b], outDir, targetBytes: 120000, mode: 'bytes' });
  assert.strictEqual(r.results.length, 2);
  assert.strictEqual(r.results[0].ok, true);
  assert.strictEqual(r.results[0].rounds, 1);
  assert.strictEqual(r.results[1].ok, true);
  assert.strictEqual(r.results[1].rounds, 1);
  assert.strictEqual(fx.spawns.length, 4);
  const aSingle = fx.spawns[1].args;
  const bSingle = fx.spawns[3].args;
  assert.strictEqual(aSingle.includes('-pass'), false);
  assert.strictEqual(bSingle.includes('-pass'), false);
  assert.ok(aSingle.join(' ').includes('-c:a aac'));
  assert.ok(bSingle.includes('-an'));
  assert.strictEqual(fs.existsSync(r.results[0].out), true);
  assert.strictEqual(fs.existsSync(r.results[1].out), true);
  assert.strictEqual(fx.jobs.size, 0);
  assert.deepStrictEqual(await fsp.readdir(fx.tmpDir), []);
}));

t('MFM26 TARGET.COMPRESS_AV 多轮逼近与八轮仍超限失败', async () => {
  const makeSpawn = (sizes) => {
    let round = 0;
    return (bin, args, opts, state) => {
      const proc = makeProc();
      setImmediate(() => {
        const passIdx = args.indexOf('-pass');
        if (passIdx >= 0 && args[passIdx + 1] === '1') {
          fs.writeFileSync(args[args.indexOf('-passlogfile') + 1] + '-0.log', 'stats');
          proc.exitCode = 0;
          proc.emit('exit', 0);
          return;
        }
        const size = sizes[Math.min(round, sizes.length - 1)];
        round++;
        proc.stdout.emit('data', 'out_time_us=1000000\n');
        fs.writeFileSync(args[args.length - 1], Buffer.alloc(size, 5));
        proc.exitCode = 0;
        proc.emit('exit', 0);
      });
      return proc;
    };
  };
  const probeCmd = async (bin, args) => (args.includes('-show_format')
    ? { code: 0, stdout: JSON.stringify({ format: { duration: '2' }, streams: [{ codec_type: 'video', duration: '2' }, { codec_type: 'audio' }] }), stderr: '' }
    : { code: 0, stdout: '', stderr: '' });
  await withFixture({ runCmd: probeCmd, spawn: makeSpawn([130000, 100000]) }, async (fx) => {
    const input = path.join(fx.root, 'clip.mp4');
    fs.writeFileSync(input, Buffer.alloc(200000, 1));
    const outDir = path.join(fx.root, 'out');
    const r = await fx.handlers.get(CH.TARGET.COMPRESS_AV)({}, { items: [input], outDir, targetBytes: 120000, mode: 'bytes' });
    assert.strictEqual(r.results[0].ok, true);
    assert.strictEqual(r.results[0].rounds, 2);
    assert.strictEqual(r.results[0].outSize, 100000);
    assert.strictEqual(fx.spawns.length, 3);
    assert.ok(fx.spawns[1].args[fx.spawns[1].args.length - 1].endsWith('r0.mp4'));
    assert.ok(fx.spawns[2].args[fx.spawns[2].args.length - 1].endsWith('r1.mp4'));
    const evs = events(fx);
    assert.ok(evs.some((e) => e.round === 1 && typeof e.pct === 'number'));
    assert.ok(evs.some((e) => e.round === 2 && typeof e.pct === 'number'));
    assert.deepStrictEqual(await fsp.readdir(fx.tmpDir), []);
  });
  await withFixture({ runCmd: probeCmd, spawn: makeSpawn([130000]) }, async (fx) => {
    const input = path.join(fx.root, 'clip.mp4');
    fs.writeFileSync(input, Buffer.alloc(200000, 1));
    const outDir = path.join(fx.root, 'out');
    const r = await fx.handlers.get(CH.TARGET.COMPRESS_AV)({}, { items: [input], outDir, targetBytes: 120000, mode: 'bytes' });
    assert.strictEqual(r.results[0].ok, false);
    assert.strictEqual(r.results[0].rounds, 8);
    assert.ok(r.results[0].err.includes('已尝试 8 轮仍无法压到目标体积'));
    assert.strictEqual(r.results[0].out, null);
    assert.strictEqual(fx.spawns.length, 9);
    assert.deepStrictEqual(await fsp.readdir(fx.tmpDir), []);
    assert.strictEqual(fs.existsSync(outDir) ? fs.readdirSync(outDir).length : 0, 0);
    assert.strictEqual(fx.jobs.size, 0);
  });
});

t('MFM27 TARGET.COMPRESS_AV 失败：退出码错误摘要、保存失败、取消清理与任务表', async () => {
  const probeCmd = async (bin, args) => (args.includes('-show_format')
    ? { code: 0, stdout: JSON.stringify({ format: { duration: '2' }, streams: [{ codec_type: 'video', duration: '2' }, { codec_type: 'audio' }] }), stderr: '' }
    : { code: 0, stdout: '', stderr: '' });
  const passOne = (proc, args) => {
    const passIdx = args.indexOf('-pass');
    if (passIdx >= 0 && args[passIdx + 1] === '1') {
      fs.writeFileSync(args[args.indexOf('-passlogfile') + 1] + '-0.log', 'stats');
      proc.exitCode = 0;
      proc.emit('exit', 0);
      return true;
    }
    return false;
  };
  await withFixture({
    runCmd: probeCmd,
    spawn: (bin, args) => {
      const proc = makeProc();
      setImmediate(() => {
        if (passOne(proc, args)) return;
        proc.stderr.emit('data', 'noise\nlast error one\nlast error two\n');
        proc.exitCode = 2;
        proc.emit('exit', 2);
      });
      return proc;
    },
  }, async (fx) => {
    const input = path.join(fx.root, 'clip.mp4');
    fs.writeFileSync(input, Buffer.alloc(200000, 1));
    const outDir = path.join(fx.root, 'out');
    const r = await fx.handlers.get(CH.TARGET.COMPRESS_AV)({}, { items: [input], outDir, targetBytes: 120000, mode: 'bytes' });
    assert.strictEqual(r.results[0].ok, false);
    assert.strictEqual(r.results[0].rounds, 1);
    assert.strictEqual(r.results[0].err, 'last error one last error two');
    assert.ok(events(fx).some((e) => e.done === true && e.ok === false));
    assert.strictEqual(fx.jobs.size, 0);
  });
  await withFixture({
    runCmd: probeCmd,
    moveFile: async () => { throw new Error('rename failed'); },
    spawn: (bin, args) => {
      const proc = makeProc();
      setImmediate(() => {
        if (passOne(proc, args)) return;
        fs.writeFileSync(args[args.length - 1], Buffer.alloc(90000, 4));
        proc.exitCode = 0;
        proc.emit('exit', 0);
      });
      return proc;
    },
  }, async (fx) => {
    const input = path.join(fx.root, 'clip.mp4');
    fs.writeFileSync(input, Buffer.alloc(200000, 1));
    const outDir = path.join(fx.root, 'out');
    const r = await fx.handlers.get(CH.TARGET.COMPRESS_AV)({}, { items: [input], outDir, targetBytes: 120000, mode: 'bytes' });
    assert.strictEqual(r.results[0].ok, false);
    assert.strictEqual(r.results[0].out, null);
    assert.strictEqual(r.results[0].err, '保存失败：rename failed');
    assert.strictEqual(r.results[0].rounds, 1);
    assert.ok(events(fx).some((e) => e.done === true && e.ok === false));
    assert.deepStrictEqual(await fsp.readdir(fx.tmpDir), []);
  });
  await withFixture({
    runCmd: probeCmd,
    spawn: (bin, args, opts, state) => {
      const proc = makeProc();
      setImmediate(() => {
        if (passOne(proc, args)) return;
        setImmediate(() => state.latest.fn());
      });
      return proc;
    },
  }, async (fx) => {
    const input = path.join(fx.root, 'clip.mp4');
    fs.writeFileSync(input, Buffer.alloc(200000, 1));
    const outDir = path.join(fx.root, 'out');
    const r = await fx.handlers.get(CH.TARGET.COMPRESS_AV)({}, { items: [input], outDir, targetBytes: 120000, mode: 'bytes' });
    assert.strictEqual(r.canceled, true);
    assert.strictEqual(r.results[0].ok, false);
    assert.strictEqual(r.results[0].canceled, true);
    assert.strictEqual(r.results[0].err, '已取消');
    assert.strictEqual(r.results[0].out, null);
    assert.ok(events(fx).some((e) => e.done === true && e.ok === false && e.canceled === true));
    assert.ok(fx.spawnDetachedCalls.some((c) => c[0] === 'taskkill' && c[1].length === 4 && c[1][0] === '/pid' && /^\d+$/.test(c[1][1]) && c[1][2] === '/t' && c[1][3] === '/f'));
    assert.strictEqual(fx.jobs.size, 0);
    assert.deepStrictEqual(await fsp.readdir(fx.tmpDir), []);
  });
});

/* ============ PRESS 经主模块走 runEncodeWithFallback ============ */
t('MFM28 PRESS 硬件编码失败自动回退 CPU：通知事件、重建参数、结果与任务清理', () => withFixture({
  store: { 'settings.hwAccel': true },
  runCmd: async (bin, args) => {
    if (args.includes('-encoders')) return { code: 0, stdout: ' h264_nvenc', stderr: '' };
    if (args.includes('-show_entries')) return { code: 0, stdout: JSON.stringify({ format: { duration: '2' } }), stderr: '' };
    return { code: 0, stdout: '', stderr: '' };
  },
  hwDetect: { available: true, family: 'nvenc', name: 'NVIDIA NVENC', encoders: { h264: 'h264_nvenc' }, probed: [] },
  spawn: (bin, args, opts, state) => {
    const proc = makeProc();
    const n = state.spawns.length;
    setImmediate(() => {
      if (n === 1) {
        proc.stderr.emit('data', 'noise\nhw failed\n');
        proc.exitCode = 1;
        proc.emit('exit', 1);
      } else {
        proc.stdout.emit('data', 'out_time_us=1000000\n');
        fs.writeFileSync(args[args.length - 1], 'pressed-cpu');
        proc.exitCode = 0;
        proc.emit('exit', 0);
      }
    });
    return proc;
  },
}, async (fx) => {
  const input = path.join(fx.root, 'clip.mp4');
  fs.writeFileSync(input, 'src');
  const outDir = path.join(fx.root, 'out');
  const r = await fx.handlers.get(CH.FFMPEG.PRESS)({}, { items: [input], outDir, opts: { fps: 24, audio: '96k', vcodec: 'libx264', crf: 23 } });
  assert.strictEqual(r.results.length, 1);
  assert.strictEqual(r.results[0].ok, true);
  assert.strictEqual(r.results[0].encoder, 'libx264');
  assert.strictEqual(r.results[0].fellBack, true);
  assert.strictEqual(r.results[0].hw, false);
  assert.strictEqual(fx.spawns.length, 2);
  assert.ok(fx.spawns[0].args.join(' ').includes('-c:v h264_nvenc'));
  assert.ok(fx.spawns[1].args.join(' ').includes('-c:v libx264 -crf 23 -preset veryfast'));
  assert.ok(fx.spawns[1].args.join(' ').includes('-c:a aac -b:a 96k'));
  const evs = events(fx);
  assert.ok(evs.some((e) => e.notice === 'hw-fallback'));
  assert.ok(evs.some((e) => e.stage === 'start' && e.hw === true && e.encoder === 'h264_nvenc'));
  assert.ok(evs.some((e) => e.pct === 100 && e.done === true && e.ok === true));
  assert.strictEqual(fx.jobs.size, 0);
}));

t('MFM29 PRESS 硬件首跑成功与首跑失败后已取消：runEncodeWithFallback 两条提前返回路径', async () => {
  await withFixture({
    store: { 'settings.hwAccel': true },
    runCmd: async (bin, args) => {
      if (args.includes('-encoders')) return { code: 0, stdout: ' h264_nvenc hevc_nvenc', stderr: '' };
      if (args.includes('-show_entries')) return { code: 0, stdout: JSON.stringify({ format: { duration: '2' } }), stderr: '' };
      return { code: 0, stdout: '', stderr: '' };
    },
    hwDetect: { available: true, family: 'nvenc', name: 'NVIDIA NVENC', encoders: { h264: 'h264_nvenc', hevc: 'hevc_nvenc' }, probed: [] },
    spawn: (bin, args) => {
      const proc = makeProc();
      setImmediate(() => {
        proc.stderr.emit('data', 'x'.repeat(21000));
        proc.stdout.emit('data', 'out_time_us=1000000\n');
        fs.writeFileSync(args[args.length - 1], 'pressed-hw');
        proc.exitCode = 0;
        proc.emit('exit', 0);
      });
      return proc;
    },
  }, async (fx) => {
    const input = path.join(fx.root, 'clip.mp4');
    fs.writeFileSync(input, 'src');
    const outDir = path.join(fx.root, 'out');
    const r = await fx.handlers.get(CH.FFMPEG.PRESS)({}, { items: [input], outDir, opts: { fps: 24, audio: 'copy', vcodec: 'libx265', crf: 24 } });
    assert.strictEqual(r.results[0].ok, true);
    assert.strictEqual(r.results[0].hw, true);
    assert.strictEqual(r.results[0].encoder, 'hevc_nvenc');
    assert.strictEqual(r.results[0].fellBack, false);
    assert.strictEqual(fx.spawns.length, 1);
    assert.ok(fx.spawns[0].args.join(' ').includes('-tag:v hvc1'));
    assert.ok(fx.spawns[0].args.join(' ').includes('-c:a copy'));
    assert.ok(events(fx).some((e) => typeof e.pct === 'number' && e.pct > 0 && e.pct < 100));
    assert.strictEqual(fx.jobs.size, 0);
  });
  await withFixture({
    store: { 'settings.hwAccel': true },
    runCmd: async (bin, args) => {
      if (args.includes('-encoders')) return { code: 0, stdout: ' h264_nvenc', stderr: '' };
      if (args.includes('-show_entries')) return { code: 0, stdout: JSON.stringify({ format: { duration: '2' } }), stderr: '' };
      return { code: 0, stdout: '', stderr: '' };
    },
    hwDetect: { available: true, family: 'nvenc', name: 'NVIDIA NVENC', encoders: { h264: 'h264_nvenc' }, probed: [] },
    spawn: (bin, args, opts, state) => {
      const proc = makeProc();
      setImmediate(() => { state.latest.fn(); });
      return proc;
    },
  }, async (fx) => {
    const input = path.join(fx.root, 'clip.mp4');
    fs.writeFileSync(input, 'src');
    const outDir = path.join(fx.root, 'out');
    const r = await fx.handlers.get(CH.FFMPEG.PRESS)({}, { items: [input], outDir, opts: { vcodec: 'libx264' } });
    assert.strictEqual(r.canceled, true);
    assert.strictEqual(r.results[0].canceled, true);
    assert.strictEqual(r.results[0].ok, false);
    assert.strictEqual(fx.spawns.length, 1);
    assert.ok(fx.spawnDetachedCalls.some((c) => c[0] === 'taskkill'));
    assert.strictEqual(fx.jobs.size, 0);
  });
});

t('MFM30 parseTimeSpec 小数/时分秒与空串；COMPRESS_AV 探测异常回退时长 0', () => withFixture({
  runCmd: async (bin, args) => {
    if (args.includes('-show_format')) throw new Error('probe crashed');
    if (args.includes('-show_entries')) return { code: 0, stdout: JSON.stringify({ format: { duration: '2' } }), stderr: '' };
    return { code: 0, stdout: '', stderr: '' };
  },
  spawn: procSuccess((proc, args) => { fs.writeFileSync(args[args.length - 1], 'ok'); }),
}, async (fx) => {
  const input = path.join(fx.root, 'clip.mp4');
  fs.writeFileSync(input, 'src');
  const outDir = path.join(fx.root, 'out');
  await fx.handlers.get(CH.FFMPEG.CONVERT)({}, { items: [input], outDir, opts: { format: 'mp4', vcodec: 'copy', ss: '2.5', to: '1:00:01', fps: 0 } });
  let args = fx.spawns[0].args;
  assert.strictEqual(args[args.indexOf('-ss') + 1], '2.5');
  assert.strictEqual(args[args.indexOf('-t') + 1], '3601');
  assert.strictEqual(args.includes('-r'), false);
  await fx.handlers.get(CH.FFMPEG.CONVERT)({}, { items: [input], outDir, opts: { format: 'mp4', vcodec: 'copy', ss: '   ', to: '' } });
  args = fx.spawns[1].args;
  assert.strictEqual(args.includes('-ss'), false);
  assert.strictEqual(args.includes('-t'), false);

  const big = path.join(fx.root, 'big.mp4');
  fs.writeFileSync(big, Buffer.alloc(100, 1));
  const r = await fx.handlers.get(CH.TARGET.COMPRESS_AV)({}, { items: [big], outDir, targetBytes: 50, mode: 'bytes' });
  assert.strictEqual(r.results[0].ok, false);
  assert.strictEqual(r.results[0].err, '无法获取媒体时长，无法按体积反推码率');
  assert.strictEqual(fx.spawns.length, 2);
}));

t('MFM31 DOWNLOAD gz 写入目标失败：清理半成品临时 exe 与下载临时文件', () => withFixture({
  withFfmpeg: false,
  verify: async () => undefined,
  downloadToFile: async (url, tmp) => { await fsp.writeFile(tmp, zlib.gzipSync(Buffer.concat([Buffer.from('MZ'), Buffer.alloc(80, 1)]))); },
}, async (fx) => {
  const bin = path.join(fx.root, 'bin');
  fs.mkdirSync(path.join(bin, 'ffmpeg.exe'), { recursive: true });
  await assert.rejects(() => fx.handlers.get(CH.FFMPEG.DOWNLOAD)({}, 'npmmirror', '9'));
  assert.deepStrictEqual(await fsp.readdir(bin), ['ffmpeg.exe']);
  assert.strictEqual(fs.statSync(path.join(bin, 'ffmpeg.exe')).isDirectory(), true);
  assert.deepStrictEqual(await fsp.readdir(fx.tmpDir), []);
  assert.strictEqual(fx.jobs.size, 0);
}));

t('MFM32 runEncodeWithFallback 未提供 rebuildCpu 时硬件失败不做 CPU 回退', async () => {
  await withFixture({
    captureEncodeApi: true,
    spawn: (bin, args, opts, state) => {
      const proc = makeProc();
      const n = state.spawns.length;
      setImmediate(() => {
        if (n === 1) {
          proc.stderr.emit('data', 'hw failed\n');
          proc.exitCode = 1;
        } else {
          proc.exitCode = 0;
        }
        proc.emit('exit', proc.exitCode);
      });
      return proc;
    },
  }, async (fx) => {
    const encApi = fx.state.capturedEncodeApi;
    assert.ok(encApi && typeof encApi.runEncodeWithFallback === 'function', '捕获到真实的 runEncodeWithFallback');
    const out = path.join(fx.root, 'partial.mp4');
    fs.writeFileSync(out, 'partial');
    const beforeSpawns = fx.spawns.length;
    const r = await encApi.runEncodeWithFallback({ args: ['-i', 'in.mp4', out], out, hw: true });
    assert.strictEqual(r.code, 1, '返回硬件首跑的非零退出码');
    assert.strictEqual(r.usedHw, true);
    assert.strictEqual(r.fellBack, false, '无 rebuildCpu 时不回退 CPU');
    assert.ok(!fs.existsSync(out), '首跑半成品已清理');
    assert.strictEqual(fx.spawns.length, beforeSpawns + 1, '只跑了一次硬件编码，没有再启动 CPU 进程');
  });
});

t('MFM33 COMPRESS_AV 第一遍分析期间被取消时，runRounds 入口直接按已取消结束', async () => {
  await withFixture({
    runCmd: async (bin, args) => (args.includes('-show_format')
      ? { code: 0, stdout: JSON.stringify({ format: { duration: '2' }, streams: [{ codec_type: 'video', duration: '2' }, { codec_type: 'audio' }] }), stderr: '' }
      : { code: 0, stdout: '', stderr: '' }),
    spawn: (bin, args, opts, state) => {
      const proc = makeProc();
      setImmediate(() => {
        const passIdx = args.indexOf('-pass');
        if (passIdx >= 0 && args[passIdx + 1] === '1') {
          const log = args[args.indexOf('-passlogfile') + 1];
          fs.writeFileSync(log + '-0.log', 'stats');
          proc.exitCode = 0;
          // 在第一遍分析 exit 的同步派发里取消：runRounds 启动时 state.cancel 即为 true
          state.latest.fn();
          proc.emit('exit', 0);
          return;
        }
        proc.exitCode = 0;
        proc.emit('exit', 0);
      });
      return proc;
    },
  }, async (fx) => {
    const input = path.join(fx.root, 'clip.mp4');
    fs.writeFileSync(input, Buffer.alloc(200000, 1));
    const outDir = path.join(fx.root, 'out');
    const r = await fx.handlers.get(CH.TARGET.COMPRESS_AV)({}, { items: [input], outDir, targetBytes: 120000, mode: 'bytes' });
    assert.strictEqual(r.canceled, true);
    assert.strictEqual(r.results.length, 1);
    assert.strictEqual(r.results[0].ok, false);
    assert.strictEqual(r.results[0].canceled, true);
    assert.strictEqual(r.results[0].err, '已取消');
    assert.strictEqual(r.results[0].rounds, 1);
    assert.strictEqual(r.results[0].out, null);
    assert.strictEqual(fx.spawns.length, 1, '第一遍分析后已取消，runRounds 不应再启动压缩轮次');
    assert.strictEqual(fx.jobs.size, 0);
    assert.deepStrictEqual(await fsp.readdir(fx.tmpDir), []);
  });
});

done();