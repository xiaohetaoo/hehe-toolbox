/* 设计说明与历史注记见 docs/dev-notes/ipc-media-ffmpeg.md */

import type { ChildProcess, ChildProcessWithoutNullStreams, SpawnOptionsWithoutStdio } from 'child_process';

type Rec = Record<string, unknown>;
interface RunResult { code: number | null; stdout: string; stderr: string }
interface RunOpts { timeout?: number; allowNonZero?: boolean; throwOnNonZero?: boolean }
type RunCmd = (cmd: string, args: string[], opts?: RunOpts) => Promise<RunResult>;
interface RunOnceResult { code: number | null; errOut: string }

interface DialogLike {
  showOpenDialog(win: unknown, opts: Rec): Promise<{ canceled: boolean; filePaths: string[] }>;
}
interface HwCandidate { [k: string]: unknown }
interface HwProbe { available: boolean; family: string | null; name: string | null; encoders: Record<string, unknown>; probed?: unknown[] }
interface HwPick { hw: boolean; name: string; family: string | null }
interface HwEncodeLike {
  listCandidates(stdout: string): HwCandidate[];
  detectEncoder(ffmpeg: string, cands: HwCandidate[]): Promise<HwProbe>;
  pickVideoEncoder(o: { enabled: boolean; probe: { available: boolean; encoders: Record<string, unknown> }; codec: string }): HwPick;
  hwQualityArgs(family: string | null, crf: unknown): string[];
}
interface EncodeArgs { args: string[]; hw: boolean; encoder: string; family: string | null }
interface EncodeFallbackOpts {
  args: string[];
  out: string;
  hw: boolean;
  isCancelled?: () => boolean;
  onProc?: (proc: ChildProcess) => void;
  onLine?: (line: string) => void;
  rebuildCpu?: () => string[] | null;
  notify?: () => void;
}
interface MediaLocatorLike {
  findFfmpeg: () => string | null | undefined;
  findFfprobe: () => string | null | undefined;
  invalidate: () => void;
  cachedStatus: () => Rec | null | undefined;
  rememberStatus: (data: Rec) => void;
}
interface MediaDetectLike {
  makeProgressGate: () => (pct: number) => boolean;
  makeMediaLocator: (o: { storeGet: (k: string, d?: unknown) => unknown; binDir: () => string; fs: typeof import('fs'); spawnSync: unknown }) => MediaLocatorLike;
}
interface PathProblem { code: string; reason: string }
interface PathGuardLike {
  isProtectedForModify(dir: string): { protected: boolean; reason?: string };
  isCriticalPath(dir: string): boolean;
  canonical(p: string): string;
  checkOverwritable(p: unknown): PathProblem | null;
  err(code: string, reason: string, advice?: string): Error;
}
interface TempNamesLike {
  writeTmp(dest: string, tag: string): string;
  tempPathFor(p: string, tag: string): string;
  tgtTmpDir(o: { tempDir: string }): string;
  recSegDir(o: { tempDir: string }): string;
}
interface ZipEntry { entryName?: string; [k: string]: unknown }
interface AdmZipInstance {
  getEntries(): ZipEntry[];
  extractEntryTo(entry: ZipEntry, target: string, maintainEntryPath: boolean, overwrite: boolean): unknown;
}
type AdmZipCtor = new (p?: string) => AdmZipInstance;
interface TargetPlan { ok: boolean; videoKbps: number; audioKbps: number; reason: string }
interface RoundVerdict { ok: boolean; done?: boolean; reason: string }
interface TargetSizeLike {
  MAX_ROUNDS: number;
  tierTargetBytes(srcSize: number, ratio: unknown): number;
  planBitrates(o: { targetBytes: number; durationSec: number; hasAudio: boolean; round: number }): TargetPlan;
  buildPass1Args(o: { input: string; videoKbps: number; passlogFile: string }): string[];
  buildPass2Args(o: { input: string; output: string; videoKbps: number; audioKbps: number; hasAudio: boolean; passlogFile: string }): string[];
  buildSinglePassArgs(o: { input: string; output: string; videoKbps: number; audioKbps: number; hasAudio: boolean }): string[];
  evaluateRound(o: { outBytes: number; targetBytes: number; round: number }): RoundVerdict;
  planImageQuality(round: number): { quality: number; scale: number };
}
interface FfmpegIntegrityLike {
  verifyDownloadedSha256(file: string, sha256: string, label: string): Promise<unknown>;
  collectZipTargets(entries: ZipEntry[]): ZipEntry[];
}
interface SpawnDetachedLike { spawnDetached(cmd: string, args: string[], opts?: Rec): unknown }
type Group = Record<string, string>;
interface ChannelsLike { FFMPEG: Group; TARGET: Group; REC: Group }
interface MediaCtx {
  win?: unknown;
  jobs: Map<string, { cancel?: () => void }>;
  isWin: boolean;
  nextJobSeq(): number;
}
interface MediaDeps {
  handle: (channel: string, listener: (...args: never[]) => unknown) => void;
  send: (channel: string, data?: unknown) => void;
  runCmd: RunCmd;
  pathExists: (p: string) => Promise<boolean>;
  fmtErr: (e: unknown) => string;
  shortErr?: unknown;
  storeGet: (key: string, def?: unknown) => unknown;
  storeSet: (key: string, val: unknown) => void;
  moveFile: (from: string, to: string) => Promise<unknown>;
  uniqueTarget: (dir: string, name: string) => Promise<string>;
  setLatestCancelable: (fn: () => void) => void;
  tempDir: () => string;
  userDataDir: () => string;
  pathGuard: PathGuardLike;
  tempNames: TempNamesLike;
  targetSize: TargetSizeLike;
  AdmZip?: AdmZipCtor;
  downloadToFile: (url: string, dest: string, id: string, ctrl: AbortController, label: string) => Promise<unknown>;
}
interface FfmpegFileItem { url: string; exe: string; sha256: string }
interface FfmpegSource { name: string; type: string; url?: string; sha256?: string; items?: FfmpegFileItem[] }
interface MediaInfo { duration: number; hasAudio: boolean; width: number; height: number }
interface ConvertOpts {
  ss?: unknown; to?: unknown; fps?: unknown; gifWidth?: unknown;
  format?: string; mute?: unknown; acodec?: string; vcodec?: string;
  crf?: unknown; scale?: unknown;
  [k: string]: unknown;
}
interface PressOpts {
  fps?: unknown; vcodec?: string; crf?: unknown; preset?: string;
  scale?: unknown; stripMeta?: unknown; audio?: string;
  [k: string]: unknown;
}
interface RectLike { x: number; y: number; w: number; h: number; [k: string]: unknown }
interface RecOpts { fps: number; rect: { x: number; y: number; w: number; h: number } | null; audio: string | null; camera: string | null; camPos: string; camScale: number }
interface RecDeath { code: number | null; signal: string | null; seg: string | null; forced?: boolean }
interface RecStartPayload {
  outPath: unknown; fps?: unknown; rect?: RectLike | null; audio?: unknown; camera?: unknown;
  camPos?: unknown; camScale?: unknown; overwrite?: unknown;
}

const lazyRequire = require('../lib/lazy-require') as (name: string) => AdmZipCtor;
const fs = require('fs') as typeof import('fs');
const fsp = fs.promises;
const path = require('path') as typeof import('path');
const zlib = require('zlib') as typeof import('zlib');
const childProc = require('child_process') as {
  spawn(cmd: string, args: string[], opts: SpawnOptionsWithoutStdio): ChildProcessWithoutNullStreams;
  spawnSync(cmd: string, args: string[], opts?: Rec): { stdout?: string | Buffer | null; stderr?: string | Buffer | null; status?: number | null; error?: Error };
};
const { spawn, spawnSync } = childProc;
const { verifyDownloadedSha256, collectZipTargets } = require('../lib/ffmpeg-integrity') as FfmpegIntegrityLike;
const { spawnDetached } = require('../lib/spawn-detached') as SpawnDetachedLike;
const { dialog } = require('electron') as { dialog: DialogLike };
const CH = require('../lib/channels').CHANNELS as ChannelsLike;   // IPC 通道名唯一来源
const hwEncode = require('../lib/hw-encode') as HwEncodeLike;
/* concat 清单行的转义（单引号路径）：纯函数，与测试共享同一份。 */
const { concatFileLine } = require('../lib/fs-ops') as { concatFileLine: (p: string) => string };

const DECIMAL_RE = /^(?:\d+(?:\.\d*)?|\.\d+)$/;
function parseTimeSpec(v: unknown, label: string): number {
  const s = v == null ? '' : String(v).trim();
  if (!s) return 0;
  if (DECIMAL_RE.test(s)) {
    const n = Number(s);
    if (Number.isFinite(n)) return n;
  }
  const parts = s.split(':');
  if (parts.length === 2 || parts.length === 3) {
    if (parts.every((p) => DECIMAL_RE.test(p.trim()))) {
      const nums = parts.map((p) => Number(p));
      if (nums.every((n) => Number.isFinite(n) && n >= 0)) {
        return nums.reduce((total, n) => total * 60 + n, 0);
      }
    }
  }
  throw new Error(label + '格式无效，请填秒数或 mm:ss（如 00:30）');
}

export = function register(ctx: MediaCtx, deps: MediaDeps) {
  const {
    handle, runCmd, pathExists, fmtErr, send,
    storeGet, storeSet, moveFile, uniqueTarget, setLatestCancelable,
    tempDir, userDataDir, pathGuard, tempNames, targetSize, AdmZip, downloadToFile,
  } = deps;

  const { jobs, isWin } = ctx;

  function assertOutDir(dir: unknown, label = '输出目录'): string {
    if (typeof dir !== 'string' || !dir.trim()) throw new Error(label + '不能为空');
    const prot = pathGuard.isProtectedForModify(dir);
    if (prot.protected || pathGuard.isCriticalPath(dir)) {
      throw new Error(label + '位于受保护位置，已拒绝：' + (prot.reason || dir));
    }
    return dir;
  }

  let hwCache: { ffmpeg: string | null; promise: Promise<HwProbe> | null } = { ffmpeg: null, promise: null };

  function getHwProbe(): Promise<HwProbe> {
    const ffmpeg = findFfmpeg();
    if (!ffmpeg) return Promise.resolve({ available: false, family: null, name: null, encoders: {}, probed: [] });
    if (hwCache.ffmpeg === ffmpeg && hwCache.promise) return hwCache.promise;
    const p = (async (): Promise<HwProbe> => {
      try {
        const r = await runCmd(ffmpeg, ['-hide_banner', '-encoders'], { timeout: 15000 });
        const cands = hwEncode.listCandidates(r.stdout);
        if (!cands.length) return { available: false, family: null, name: null, encoders: {}, probed: [] };
        return hwEncode.detectEncoder(ffmpeg, cands);
      } catch (e) {
        console.error('[hw-encode] 探测失败，回退 CPU：', e && (e as { message?: unknown }).message);
        return { available: false, family: null, name: null, encoders: {}, probed: [] };
      }
    })();
    hwCache = { ffmpeg, promise: p };
    return p;
  }

  function crfOrDefault(v: unknown, fallback: number): number {
    if (v == null || String(v).trim() === '') return fallback;
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  /* 组装视频编码参数（CPU 或硬件）；三条回退路径都在这里显式返回 hw:false，调用方据此在进度里告知用户。 */
  async function videoEncodeArgs(o: { vcodec?: string; crf?: unknown; preset?: string }): Promise<EncodeArgs> {
    const want = o && o.vcodec === 'libx265' ? 'hevc' : 'h264';
    let pref: unknown = null;
    try { pref = await storeGet('settings.hwAccel', null); } catch (e) { pref = null; }
    let enabled: boolean;
    let probe: { available: boolean; encoders: Record<string, unknown> } = { available: false, encoders: {} };
    if (pref === null || pref === undefined) {
      probe = await getHwProbe();
      enabled = !!probe.available;
    } else {
      enabled = pref === true;
      if (enabled) probe = await getHwProbe();
    }
    const pick = hwEncode.pickVideoEncoder({ enabled, probe, codec: want });
    if (pick.hw) {
      return {
        args: ['-c:v', pick.name, ...hwEncode.hwQualityArgs(pick.family, o.crf)],
        hw: true, encoder: pick.name, family: pick.family,
      };
    }
    const name = want === 'hevc' ? 'libx265' : 'libx264';
    return { args: ['-c:v', name, '-crf', String(crfOrDefault(o.crf, 23)), '-preset', String(o.preset || 'veryfast')], hw: false, encoder: name, family: null };
  }

  async function runEncodeWithFallback(o: EncodeFallbackOpts): Promise<RunOnceResult & { usedHw: boolean; fellBack: boolean }> {
    const once = (args: string[]) => new Promise<RunOnceResult>((resolve) => {
      const proc = spawn(findFfmpeg() as string, args, { windowsHide: true });
      o.onProc && o.onProc(proc);
      let errOut = '', progBuf = '';
      proc.stdout.on('data', (d) => {
        progBuf += String(d);
        const lines = progBuf.split('\n');
        progBuf = lines.pop() || '';
        for (const line of lines) o.onLine && o.onLine(line);
      });
      proc.stderr.on('data', (d) => { errOut += String(d); if (errOut.length > 20000) errOut = errOut.slice(-8000); });
      proc.on('exit', (code) => resolve({ code, errOut }));
      proc.on('error', (err) => resolve({ code: -1, errOut: err.message }));
    });

    const first = await once(o.args);
    if (first.code === 0 || !o.hw) return { ...first, usedHw: !!o.hw, fellBack: false };
    if (o.isCancelled && o.isCancelled()) return { ...first, usedHw: true, fellBack: false };
    try { await fsp.rm(o.out, { force: true }); } catch (e) {}
    const cpuArgs = typeof o.rebuildCpu === 'function' ? o.rebuildCpu() : null;
    if (!cpuArgs) return { ...first, usedHw: true, fellBack: false };
    if (o.notify) o.notify();
    const second = await once(cpuArgs);
    return { ...second, usedHw: false, fellBack: true };
  }

  function killFfmpegTree(proc: ChildProcess | null | undefined): void {
    if (!proc) return;
    try { if (typeof proc.kill === 'function') proc.kill(); } catch (err) { /* 已退出 */ }
    if (isWin && proc.pid) {
      try { spawnDetached('taskkill', ['/pid', String(proc.pid), '/t', '/f']); } catch (err) { /* 进程可能刚好自己退了 */ }
    }
  }


function binDir(): string { return path.join(userDataDir(), 'bin'); }
const { makeProgressGate, makeMediaLocator } = require('../lib/media-detect') as MediaDetectLike;
const mediaLoc = makeMediaLocator({ storeGet, binDir, fs, spawnSync });
const { findFfmpeg, findFfprobe } = mediaLoc;
const invalidateFfmpegCache = mediaLoc.invalidate;
async function probeDurationSec(input: string): Promise<number> {
  try {
    const ffprobe = findFfprobe();
    if (!ffprobe) return 0;
    const r = await runCmd(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', input], { timeout: 15000 });
    return parseFloat((JSON.parse(r.stdout).format || {}).duration) || 0;
  } catch (err) {
    return 0;
  }
}

handle(CH.FFMPEG.STATUS, async () => {
  const cached = mediaLoc.cachedStatus();
  if (cached) return Object.assign({}, cached, { binDir: binDir() });
  const ffmpeg = findFfmpeg(), ffprobe = findFfprobe();
  let version: string | null = null;
  if (ffmpeg) {
    try { version = ((await runCmd(ffmpeg, ['-version'], { timeout: 8000 })).stdout || '').split(/\r?\n/)[0]; } catch (e) {}
  }
  const data = { ffmpeg, ffprobe, binDir: binDir(), version };
  mediaLoc.rememberStatus(data);
  return data;
});

handle(CH.FFMPEG.HW_PROBE, async () => {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) return { available: false, family: null, name: null, encoders: {}, probed: [], reason: 'NO_FFMPEG' };
  const probe = await getHwProbe();
  let enabled = false;
  try { enabled = (await storeGet('settings.hwAccel', false)) === true; } catch (e) {}
  return { ...probe, enabled, ffmpeg };
});
handle(CH.FFMPEG.PICK, async (e: unknown) => {
  async function atomicCopyExe(src: string, dest: string, tmp: string): Promise<void> {
    try { await fsp.copyFile(src, tmp); await fsp.rename(tmp, dest); }
    catch (err) { await fsp.rm(tmp, { force: true }).catch(() => {}); throw err; }
  }
  async function copyNamedExes(filePaths: string[]): Promise<string[]> {
    const copied: string[] = [];
    for (const src of filePaths) {
      const name = path.basename(src).toLowerCase();
      if (name !== 'ffmpeg.exe' && name !== 'ffprobe.exe') continue;
      const dest = path.join(binDir(), name);
      await atomicCopyExe(src, dest, tempNames.writeTmp(dest, 'ffpick' + process.pid + '-' + Date.now()));
      copied.push(name);
    }
    return copied;
  }
  async function copyFallbackFfmpeg(first: string, copied: string[]): Promise<string | null> {
    try {
      const r = await runCmd(first, ['-version'], { timeout: 8000, throwOnNonZero: true });
      const ver = String(r.stdout || '') + String(r.stderr || '');
      if (!/ffmpeg version/i.test(ver)) throw new Error('输出里没有 ffmpeg version，不是 ffmpeg');
      const dest = path.join(binDir(), 'ffmpeg.exe');
      if (fs.existsSync(dest)) {
        const old = await runCmd(dest, ['-version'], { timeout: 8000 }).catch(() => null);
        if (old && /ffmpeg version/i.test(String(old.stdout || ''))) {
          return '已有可用的 ffmpeg，未覆盖';
        }
      }
      await atomicCopyExe(first, dest, tempNames.writeTmp(dest, 'ffpick2-' + process.pid + '-' + Date.now()));
      copied.push('ffmpeg.exe');
      return null;
    } catch (err) { /* 不是 ffmpeg：保持原状，不复制 */
      return null;
    }
  }
  invalidateFfmpegCache();
  /* ctx.win 是 getter，每次读都是当前主窗（见上方解构处的说明） */
  const picked = await dialog.showOpenDialog(ctx.win || null, {
    title: '选择 ffmpeg.exe（可多选，同时选上 ffprobe.exe）',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: '可执行文件', extensions: ['exe'] }]
  });
  if (picked.canceled || !picked.filePaths.length) return { picked: [] };
  await fsp.mkdir(binDir(), { recursive: true });
  const copied = await copyNamedExes(picked.filePaths);
  if (!copied.includes('ffmpeg.exe')) {
    const skipped = await copyFallbackFfmpeg(picked.filePaths[0], copied);
    if (skipped) return { picked: copied, binDir: binDir(), skipped };
  }
  return { picked: copied, binDir: binDir() };
});
const FFMPEG_SOURCES: Record<string, FfmpegSource> = {
  npmmirror: { name: 'npmmirror 国内镜像（推荐，约 59MB，含 ffprobe）', type: 'gz-pair', items: [
    { url: 'https://registry.npmmirror.com/-/binary/ffmpeg-static/b6.1.1/ffmpeg-win32-x64.gz', exe: 'ffmpeg.exe', sha256: '8883a3dffbd0a16cf4ef95206ea05283f78908dbfb118f73c83f4951dcc06d77' },
    { url: 'https://registry.npmmirror.com/-/binary/ffmpeg-static/b6.1.1/ffprobe-win32-x64.gz', exe: 'ffprobe.exe', sha256: 'f309e6223ad89d2fe54bccd420a7709b66fd27540674e92309578ed491a43c8d' } ] },
  gyan: { name: 'gyan.dev 官方 9.0.2 整合包（约 109MB，含 ffprobe）', type: 'zip',
    url: 'https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-9.0.2-essentials_build.zip', sha256: '60f467265b1e312373dbcd92200c2618a74850f98d3d078e94296bb3fa2047ba' },
  btbn: { name: 'BtbN 固定构建（约 196MB，含 ffprobe）', type: 'zip',
    url: 'https://github.com/BtbN/FFmpeg-Builds/releases/download/autobuild-2026-12-17-12-44/ffmpeg-N-130109-g56e11dfd4e-win64-gpl.zip', sha256: 'd2dc94a644b9f9fbaa443c6eae7672af47ed34c7dfd4d2ec5f1889d83c7a614b' },
};
handle(CH.FFMPEG.DOWNLOAD, async (e: unknown, sourceId: string, requestId: unknown) => {
  const src = FFMPEG_SOURCES[sourceId] || FFMPEG_SOURCES.npmmirror;
  const reqId = String(requestId || '');
  let id = /^\d{1,18}$/.test(reqId) ? 'dl' + reqId : 'dl' + (ctx.nextJobSeq());
  if (jobs.has(id)) {
    let n = 0;
    do {
      n++;
      id = 'dl' + reqId + '.' + n;
    } while (jobs.has(id) && n < 1000);
    if (jobs.has(id)) id = 'dl' + (ctx.nextJobSeq());
  }
  const ctrl = new AbortController();
  const bin = assertOutDir(binDir(), '安装目录');
  fs.mkdirSync(bin, { recursive: true });
  jobs.set(id, { cancel: () => ctrl.abort() });
  setLatestCancelable(() => ctrl.abort());
  try {
    async function installGzPair(): Promise<{ ok: boolean; ffmpeg: string | null | undefined; ffprobe: string | null | undefined; found: number }> {
      const files = src.items || [];
      let idx = 0;
      for (const item of files) {
        idx++;
        const exeName = item.exe;
        const gzName = String(item.url || '').split('/').pop() as string;
        const tmp = tempNames.tempPathFor(path.join(tempDir(), gzName), 'ffdl' + id);
        const emitLabel = () => send('job:stream', { id, data: JSON.stringify({ stage: 'label', label: `文件 ${idx}/2：${exeName}` }) });
        emitLabel();
        await downloadToFile(item.url, tmp, id, ctrl, `文件 ${idx}/2：${exeName}`);
        send('job:stream', { id, data: JSON.stringify({ stage: 'verify', label: `校验 ${exeName} 完整性` }) });
        try {
          await verifyDownloadedSha256(tmp, item.sha256, exeName);
          send('job:stream', { id, data: JSON.stringify({ stage: 'extract', label: `解压 ${exeName}` }) });
          const gz = await fsp.readFile(tmp);
          const MAX_EXE_BYTES = 300 * 1024 * 1024;
          const out = await new Promise<Buffer>((res, rej) => zlib.gunzip(gz, { maxOutputLength: MAX_EXE_BYTES }, (e, d) => (e ? rej(e) : res(d))));
          if (!out || out.length < 64 || out[0] !== 0x4d || out[1] !== 0x5a) {
            throw new Error(exeName + ' 解压结果不是有效的 Windows 可执行文件，已拒绝写入');
          }
          /* 先写同目录临时名再改名：半截 exe 会被 findFfmpeg 认成可用；rename 只动元数据，保持同步 */
          const dest = path.join(binDir(), exeName);
          const wtmp = tempNames.writeTmp(dest, 'ffdl' + process.pid + '-' + Date.now());
          try {
            await fsp.writeFile(wtmp, out);
            fs.renameSync(wtmp, dest);
          } catch (e) {
            try { fs.rmSync(wtmp, { force: true }); } catch (e2) {}
            throw e;
          }
        } finally { fs.rmSync(tmp, { force: true }); }
      }
      invalidateFfmpegCache();
      const ffmpeg = findFfmpeg();
      send('job:stream', { id, data: JSON.stringify({ stage: 'done' }) });
      return { ok: true, ffmpeg, ffprobe: findFfprobe(), found: 2 };
    }
    async function installZipPack(): Promise<{ ok: boolean; ffmpeg: string | null | undefined; ffprobe: string | null | undefined; found: number }> {
      const zipPath = tempNames.tempPathFor(path.join(tempDir(), 'ffmpeg-pack.zip'), 'ffdl' + id);
      try {
        await downloadToFile(src.url as string, zipPath, id, ctrl, '整合包');
        send('job:stream', { id, data: JSON.stringify({ stage: 'verify', label: '校验安装包完整性' }) });
        await verifyDownloadedSha256(zipPath, src.sha256 as string, 'FFmpeg 安装包');
        send('job:stream', { id, data: JSON.stringify({ stage: 'extract' }) });
        const zip = new (AdmZip || lazyRequire('adm-zip'))(zipPath);
        const targets = collectZipTargets(zip.getEntries());
        for (const entry of targets) zip.extractEntryTo(entry, binDir(), false, true);
        if (!targets.length) throw new Error('压缩包中未找到 ffmpeg.exe / ffprobe.exe');
        invalidateFfmpegCache();
        const ffmpeg = findFfmpeg();
        send('job:stream', { id, data: JSON.stringify({ stage: 'done' }) });
        return { ok: true, ffmpeg, ffprobe: findFfprobe(), found: targets.length };
      } finally { await fsp.rm(zipPath, { force: true }).catch(() => {}); }
    }
    if (src.type === 'gz-pair') return await installGzPair();
    return await installZipPack();
  } catch (err) {
    if ((err as { name?: string }).name === 'AbortError') throw new Error('下载已取消');
    throw err;
  } finally { jobs.delete(id); }
});
handle(CH.FFMPEG.REMOVE, async () => {
  await fsp.rm(binDir(), { recursive: true, force: true });
  storeSet('settings.ffmpegPath', undefined);
  storeSet('settings.ffprobePath', undefined);
  invalidateFfmpegCache();
  return true;
});
handle(CH.FFMPEG.PROBE, async (e: unknown, p: string) => {
  const ffprobe = findFfprobe();
  if (!ffprobe) throw new Error('未找到 ffprobe，请先在「FFmpeg 环境」中安装');
  const r = await runCmd(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', p], { timeout: 30000 });
  try {
    return JSON.parse(r.stdout);
  } catch (err) {
    const why = String((r && r.stderr) || '').trim().split(/\r?\n/).pop() || 'ffprobe 没有输出任何元信息';
    throw new Error('无法解析该文件的音视频信息（文件可能已损坏或不是音视频）：' + why);
  }
});

handle(CH.TARGET.COMPRESS_AV, async (e: unknown, { items, outDir, targetBytes, mode, ratio }: { items: string[]; outDir: string; targetBytes: number; mode?: string; ratio?: unknown }) => {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) throw new Error('未找到 ffmpeg，请先在「FFmpeg 环境」中安装');
  const ffprobe = findFfprobe();
  const id = 'tgt' + (ctx.nextJobSeq());
  const state: { cancel: boolean; proc: ChildProcess | null } = { cancel: false, proc: null };
  const killProc = () => killFfmpegTree(state.proc);
  assertOutDir(outDir);
  await fsp.mkdir(outDir, { recursive: true });
  jobs.set(id, { cancel: () => { state.cancel = true; killProc(); } });
  setLatestCancelable(() => { state.cancel = true; killProc(); });
  send('job:stream', { id, data: JSON.stringify({ stage: 'accepted' }) });
  const results: Rec[] = [];

  async function probeMedia(p: string): Promise<MediaInfo> {
    if (!ffprobe) return { duration: 0, hasAudio: false, width: 0, height: 0 };
    try {
      const r = await runCmd(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', p], { timeout: 30000 });
      const j = JSON.parse(r.stdout) as {
        streams?: Array<{ codec_type?: string; duration?: string; width: number; height: number; disposition?: { attached_pic?: unknown } }>;
        format?: { duration?: string };
      };
      const v = (j.streams || []).find(s => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic));
      const a = (j.streams || []).find(s => s.codec_type === 'audio');
      return {
        duration: parseFloat(((j.format || {}) as { duration?: string }).duration as string) || (v && parseFloat(v.duration as string)) || 0,
        hasAudio: !!a,
        width: v ? v.width : 0,
        height: v ? v.height : 0
      };
    } catch (err) { return { duration: 0, hasAudio: false, width: 0, height: 0 }; }
  }

  async function runRounds(input: string, want: number, media: MediaInfo, i: number, tmpDir: string, passlogFile: string,
    pass1Done: boolean, runFfmpeg: (args: string[], round: number) => Promise<RunOnceResult>): Promise<{ finalOut: { file: string; size: number } | null; lastErr: string; usedRounds: number }> {
    let finalOut: { file: string; size: number } | null = null;
    let lastErr = state.cancel ? '已取消' : '', usedRounds = 0;
    for (let round = 0; round < targetSize.MAX_ROUNDS; round++) {
      usedRounds = round + 1;
      if (state.cancel) break;
      const plan = targetSize.planBitrates({
        targetBytes: want, durationSec: media.duration,
        hasAudio: media.hasAudio, round
      });
      if (!plan.ok) { lastErr = plan.reason; break; }
      const cand = path.join(tmpDir, `r${round}.mp4`);
      const args = pass1Done
        ? targetSize.buildPass2Args({
            input, output: cand, videoKbps: plan.videoKbps,
            audioKbps: plan.audioKbps, hasAudio: media.hasAudio, passlogFile
          })
        : targetSize.buildSinglePassArgs({
            input, output: cand, videoKbps: plan.videoKbps,
            audioKbps: plan.audioKbps, hasAudio: media.hasAudio
          });
      const r = await runFfmpeg(args, round);
      if (state.cancel) { lastErr = '已取消'; break; }
      if (r.code !== 0) {
        lastErr = r.errOut.split(/\r?\n/).filter(l => l.trim()).slice(-2).join(' ') || ('退出码 ' + r.code);
        break;
      }
      let outBytes = 0;
      try { outBytes = (await fsp.stat(cand)).size; } catch (err) {}
      const verdict = targetSize.evaluateRound({ outBytes, targetBytes: want, round });
      if (verdict.ok) { finalOut = { file: cand, size: outBytes }; break; }
      if (verdict.done) { lastErr = verdict.reason; break; }
      try { await fsp.unlink(cand); } catch (err) {} // 未达标候选立刻删掉，省磁盘
    }
    return { finalOut, lastErr, usedRounds };
  }

  async function compressOneMedia(input: string, i: number, srcSize: number, want: number, media: MediaInfo, base: string): Promise<void> {
    const tmpDir = tempNames.tgtTmpDir({ tempDir: tempDir() });
    await fsp.mkdir(tmpDir, { recursive: true });
    const passlogFile = path.join(tmpDir, 'x264pass').replace(/\\/g, '/');
    let pass1Done = false;
    try {
      const progressOf = (round: number, inRound: number) => Math.min(99, ((i + (round + inRound) / targetSize.MAX_ROUNDS) / items.length) * 100);
      const runFfmpeg = (args: string[], round: number) => new Promise<RunOnceResult>((resolve) => {
        const proc = spawn(ffmpeg as string, args, { windowsHide: true });
        state.proc = proc;
        let buf = '', errOut = '';
        const allowProgress = makeProgressGate();
        proc.stdout.on('data', (d) => {
          buf += String(d);
          const lines = buf.split('\n'); buf = lines.pop() || '';
          for (const line of lines) {
            const m = line.match(/out_time_us=(\d+)/);
            if (m && media.duration > 0) {
              const inRound = Math.min(1, parseInt(m[1]) / 1e6 / media.duration);
              const pct = progressOf(round, inRound);
              if (!allowProgress(pct)) continue;
              send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct, round: round + 1 }) });
            }
          }
        });
        proc.stderr.on('data', (d) => { errOut += String(d); if (errOut.length > 20000) errOut = errOut.slice(-8000); });
        proc.on('exit', (code) => resolve({ code, errOut }));
        proc.on('error', (err) => resolve({ code: -1, errOut: err.message }));
      });
      const plan0 = targetSize.planBitrates({
        targetBytes: want, durationSec: media.duration,
        hasAudio: media.hasAudio, round: 0
      });
      if (plan0.ok) {
        send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), stage: 'analyze', pct: 0 }) });
        const p1 = await runFfmpeg(targetSize.buildPass1Args({
          input, videoKbps: plan0.videoKbps, passlogFile
        }), 0);
        if (p1.code === 0 && fs.existsSync(passlogFile + '-0.log')) pass1Done = true;
      }
      const { finalOut, lastErr, usedRounds } = await runRounds(input, want, media, i, tmpDir, passlogFile, pass1Done, runFfmpeg);
      if (finalOut) {
        try {
          const dst = await uniqueTarget(outDir, base + '.mp4');
          await moveFile(finalOut.file, dst);
          results.push({ input, out: dst, ok: true, srcSize, outSize: finalOut.size, target: want, rounds: usedRounds });
          send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct: 100, done: true, ok: true }) });
        } catch (commitErr) {
          results.push({ input, out: null, ok: false, srcSize, target: want, rounds: usedRounds, err: '保存失败：' + fmtErr(commitErr) });
          send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct: 100, done: true, ok: false }) });
        }
      } else {
        results.push({ input, out: null, ok: false, srcSize, target: want, rounds: usedRounds, canceled: state.cancel && lastErr === '已取消', err: lastErr || '未能压到目标体积' });
        send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct: 100, done: true, ok: false, canceled: state.cancel && lastErr === '已取消' }) });
      }
    } finally {
      try { await fsp.rm(tmpDir, { recursive: true, force: true }); } catch (err) {}
    }
  }

  try {
    for (let i = 0; i < items.length; i++) {
      if (state.cancel) break;
      const input = items[i];
      let srcSize = 0;
      try {
        srcSize = (await fsp.stat(input)).size;
      } catch (err) {
        results.push({ input, out: null, ok: false, srcSize: 0, target: 0, err: '无法读取源文件：' + fmtErr(err) });
        send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(String(input || '')), pct: 100, done: true, ok: false, error: '无法读取源文件' }) });
        continue;
      }
      const want = mode === 'ratio'
        ? targetSize.tierTargetBytes(srcSize, ratio)
        : Math.floor(targetBytes);
      const base = path.basename(input).replace(/\.[^.]+$/, '');
      send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), stage: 'probe', pct: 1 }) });
      if (srcSize <= want) {
        try {
          const dst = await uniqueTarget(outDir, base + path.extname(input));
          await fsp.copyFile(input, dst);
          results.push({ input, out: dst, ok: true, srcSize, outSize: srcSize, target: want, alreadyFits: true, rounds: 0 });
          send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct: 100, done: true, ok: true, alreadyFits: true }) });
        } catch (err) {
          results.push({ input, out: null, ok: false, srcSize, target: want, err: '保存失败：' + fmtErr(err) });
          send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct: 100, done: true, ok: false }) });
        }
        continue;
      }
      const media = await probeMedia(input);
      if (!(media.duration > 0)) {
        results.push({ input, out: null, ok: false, srcSize, target: want, err: '无法获取媒体时长，无法按体积反推码率' });
        send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct: 100, done: true, ok: false }) });
        continue;
      }
      await compressOneMedia(input, i, srcSize, want, media, base);
    }
  } finally { jobs.delete(id); }
  return { id, results, canceled: state.cancel };
});

handle(CH.TARGET.PLAN_IMAGE, (e: unknown, { round }: { round: number }) => {
  const q = targetSize.planImageQuality(round);
  return { quality: q.quality, scale: q.scale, round, maxRounds: targetSize.MAX_ROUNDS };
});
handle(CH.TARGET.EVAL_IMAGE, (e: unknown, { outBytes, targetBytes, round }: { outBytes: number; targetBytes: number; round: number }) => {
  return targetSize.evaluateRound({ outBytes, targetBytes, round });
});

handle(CH.FFMPEG.CONVERT, async (e: unknown, { items, outDir, opts }: { items: unknown; outDir: string; opts: ConvertOpts | null | undefined }) => {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) throw new Error('未找到 ffmpeg，请先在「FFmpeg 环境」中安装');
  if (!Array.isArray(items) || !items.length) throw new Error('请选择要转换的文件');
  if (!opts || typeof opts !== 'object') throw new Error('转换参数无效');
  const opt = normalizeConvertOpts(opts);
  const id = 'avc' + (ctx.nextJobSeq());
  const state: { cancel: boolean; proc: ChildProcess | null } = { cancel: false, proc: null };
  const extMap: Record<string, string> = { mp4: 'mp4', webm: 'webm', mkv: 'mkv', mp3: 'mp3', wav: 'wav', flac: 'flac', gif: 'gif', m4a: 'm4a' };
  assertOutDir(outDir);
  await fsp.mkdir(outDir, { recursive: true });
  jobs.set(id, { cancel: () => { state.cancel = true; killFfmpegTree(state.proc); } });
  setLatestCancelable(() => { state.cancel = true; killFfmpegTree(state.proc); });
  send('job:stream', { id, data: JSON.stringify({ stage: 'accepted' }) });
  const results: Rec[] = [];
  function runConvertProcess(input: string, i: number, args: string[], dur: number): Promise<RunOnceResult> {
    return new Promise<RunOnceResult>((resolve) => {
      const proc = spawn(ffmpeg as string, args, { windowsHide: true });
      state.proc = proc;
      let lastPct = 0, errOut = '', progBuf = '';
      const allowProgress = makeProgressGate();
      proc.stdout.on('data', (d) => {
        progBuf += String(d);
        const lines = progBuf.split('\n');
        progBuf = lines.pop() || ''; // 保留末行未完结部分，数字跨块分裂时不丢进度
        for (const line of lines) {
          const m = line.match(/out_time_us=(\d+)/);
          if (m && dur > 0) {
            lastPct = Math.min(99, parseInt(m[1]) / 1e6 / dur * 100);
            if (!allowProgress(lastPct)) continue;
            send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct: lastPct }) });
          }
        }
      });
      proc.stderr.on('data', (d) => { errOut += String(d); if (errOut.length > 20000) errOut = errOut.slice(-8000); });
      proc.on('exit', (code) => resolve({ code, errOut }));
      proc.on('error', (err) => resolve({ code: -1, errOut: err.message }));
    });
  }
  async function convertOne(input: string, i: number, o: ConvertOpts): Promise<boolean> {
    const base = path.basename(input).replace(/\.[^.]+$/, '');
    const ext = extMap[o.format as string] || 'mp4';
    let out = path.join(outDir, `${base}.${ext}`);
    for (let k = 1; await pathExists(out); k++) out = path.join(outDir, `${base}(${k}).${ext}`);
    const dur = await probeDurationSec(input);
    const built = await buildConvertArgs(input, out, o);
    if (state.cancel) return true;
    send('job:stream', { id, data: JSON.stringify({
      i, name: path.basename(input), stage: 'start',
      encoder: built.enc ? built.enc.encoder : (o.vcodec === 'copy' ? 'copy' : null),
      hw: built.enc ? built.enc.hw : false,
    }) });
    const r = await runConvertProcess(input, i, built.args, dur);
    if (state.cancel) {
      try { await fsp.rm(out, { force: true }); } catch (err) {}
      results.push({ input, out: null, ok: false, canceled: true, err: '已取消' });
      return true;
    }
    const ok = r.code === 0 && await pathExists(out);
    if (!ok) { try { await fsp.rm(out, { force: true }); } catch (err) {} } // 清理半成品
    results.push({ input, out: ok ? out : null, ok, err: ok ? '' : (r.errOut.split(/\r?\n/).filter(l => l.trim()).slice(-2).join(' ') || ('退出码 ' + r.code)) });
    send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct: 100, done: true, ok }) });
    return false;
  }
  try {
    for (let i = 0; i < items.length; i++) {
      if (state.cancel) break;
      if (await convertOne(items[i] as string, i, opt)) break;
    }
  } finally { jobs.delete(id); }
  return { id, results, canceled: state.cancel };
});

function normalizeConvertOpts(opts: ConvertOpts): ConvertOpts {
  const ssRaw = parseTimeSpec(opts.ss, '开始时间');
  const toRaw = parseTimeSpec(opts.to, '时长');
  const fpsRaw = (opts.fps == null || String(opts.fps).trim() === '') ? 0 : Number(opts.fps);
  if (!Number.isFinite(fpsRaw) || fpsRaw < 0 || fpsRaw > 120) throw new Error('帧率必须在 0–120 之间');
  const gifWidthRaw = (opts.gifWidth == null || String(opts.gifWidth).trim() === '') ? 480 : Number(opts.gifWidth);
  if (!Number.isFinite(gifWidthRaw) || gifWidthRaw < 16 || gifWidthRaw > 8192) throw new Error('GIF 宽度必须是 16–8192 之间的数字');
  return Object.assign({}, opts, { ss: ssRaw, to: toRaw, fps: Math.round(fpsRaw), gifWidth: Math.round(gifWidthRaw) });
}
function appendConvertAudio(args: string[], opts: ConvertOpts, isAudioOut: boolean): void {
  if (isAudioOut) args.push('-vn');
  if (opts.mute && !isAudioOut) { args.push('-an'); }
  else {
    // 音频编码按容器选择：wav→PCM、flac→无损 flac（aac 进这两个容器会被拒绝/非标）
    const ac = opts.acodec || (opts.format === 'webm' ? 'libopus' : opts.format === 'mp3' ? 'libmp3lame' : opts.format === 'wav' ? 'pcm_s16le' : opts.format === 'flac' ? 'flac' : 'aac');
    args.push('-c:a', ac);
    if (ac === 'aac') args.push('-b:a', '160k');
    if (ac === 'libmp3lame') args.push('-q:a', '2');
    if (ac === 'libopus') args.push('-b:a', '128k');
  }
}
async function appendConvertVideoArgs(args: string[], opts: ConvertOpts, isAudioOut: boolean): Promise<EncodeArgs | null> {
  let enc: EncodeArgs | null = null;
  if (!isAudioOut) {
    if (opts.vcodec === 'copy') args.push('-c:v', 'copy');
    else if (opts.format === 'webm') { args.push('-c:v', 'libvpx-vp9', '-crf', String(crfOrDefault(opts.crf, 34)), '-b:v', '0', '-row-mt', '1'); }
    else if (opts.format === 'gif') { args.push('-an', '-vf', `fps=${opts.fps || 12},scale=${opts.gifWidth}:-2:flags=lanczos`); }
    else {
      enc = await videoEncodeArgs({ vcodec: opts.vcodec, crf: opts.crf, preset: 'veryfast' });
      args.push(...enc.args);
      if (opts.scale) {
        const t = Number(opts.scale);
        if (Number.isFinite(t) && t > 0) {
          args.push('-vf', `scale=w='min(${t},iw)':h='min(${t},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`);
        }
      }
      if (opts.fps) args.push('-r', String(opts.fps));
      if (opts.format === 'mp4') args.push('-movflags', '+faststart');
    }
  }
  return enc;
}
async function buildConvertArgs(input: string, out: string, opts: ConvertOpts): Promise<{ args: string[]; enc: EncodeArgs | null }> {
  const args = ['-hide_banner', '-y', '-nostats'];
  if (opts.ss) args.push('-ss', String(opts.ss));
  args.push('-i', input);
  if (opts.to) args.push('-t', String(opts.to));
  const isAudioOut = ['mp3', 'm4a', 'wav', 'flac'].includes(opts.format as string);
  appendConvertAudio(args, opts, isAudioOut);
  const enc = await appendConvertVideoArgs(args, opts, isAudioOut);
  args.push('-progress', 'pipe:1', out);
  return { args, enc };
}
handle(CH.FFMPEG.PRESS, async (e: unknown, { items, outDir, opts: topOpts }: { items: unknown; outDir: string; opts: PressOpts | null | undefined }) => {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) throw new Error('未找到 ffmpeg，请先在「FFmpeg 环境」中安装');
  if (!Array.isArray(items) || !items.length) throw new Error('请选择要压制的文件');
  if (!topOpts || typeof topOpts !== 'object') throw new Error('压制参数无效');
  const fpsRaw = (topOpts.fps == null || String(topOpts.fps).trim() === '') ? 0 : Number(topOpts.fps);
  if (!Number.isFinite(fpsRaw) || fpsRaw < 0 || fpsRaw > 120) throw new Error('帧率必须在 0–120 之间');
  topOpts = Object.assign({}, topOpts, { fps: Math.round(fpsRaw) });
  const id = 'prs' + (ctx.nextJobSeq());
  const state: { cancel: boolean; proc: ChildProcess | null } = { cancel: false, proc: null };
  const killProc = () => killFfmpegTree(state.proc);
  assertOutDir(outDir);
  await fsp.mkdir(outDir, { recursive: true });
  jobs.set(id, { cancel: () => { state.cancel = true; killProc(); } });
  setLatestCancelable(() => { state.cancel = true; killProc(); });
  /* 尽早广播 id，确保压制开始前的探测窗口也能被取消。 */ send('job:stream', { id, data: JSON.stringify({ stage: 'accepted' }) });
  const results: Rec[] = [];
  async function finalizePressResult(input: string, i: number, out: string, ok: boolean, pressEnc: EncodeArgs, r: RunOnceResult & { usedHw: boolean; fellBack: boolean }, opts: PressOpts): Promise<void> {
    let inSize = 0, outSize = 0;
    try { inSize = (await fsp.stat(input)).size; if (ok) outSize = (await fsp.stat(out)).size; } catch (err) {}
    results.push({
      input, out: ok ? out : null, ok, inSize, outSize,
      encoder: r.fellBack ? (opts.vcodec === 'libx265' ? 'libx265' : 'libx264') : pressEnc.encoder,
      hw: r.usedHw && !r.fellBack,
      fellBack: r.fellBack,
      err: ok ? '' : (r.errOut.split(/\r?\n/).filter(l => l.trim()).slice(-2).join(' ') || ('退出码 ' + r.code)),
    });
    send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct: 100, done: true, ok }) });
  }
  async function pressOne(input: string, i: number, opts: PressOpts): Promise<boolean> {
    const base = path.basename(input).replace(/\.[^.]+$/, '');
    let out = path.join(outDir, `${base}_pressed.mp4`);
    for (let k = 1; await pathExists(out); k++) out = path.join(outDir, `${base}_pressed(${k}).mp4`);
    const dur = await probeDurationSec(input);
    const pressEnc = await videoEncodeArgs({ vcodec: opts.vcodec, crf: opts.crf, preset: opts.preset || 'veryfast' });
    const buildArgs = (videoArgs: string[]) => {
      const a = ['-hide_banner', '-y', '-nostats', '-i', input,
        ...videoArgs,
        '-pix_fmt', 'yuv420p'];
      if (opts.vcodec === 'libx265') a.push('-tag:v', 'hvc1');
      if (opts.scale) {
        const target = Number(opts.scale);
        if (Number.isFinite(target) && target > 0) {
          a.push('-vf', `scale=w='min(${target},iw)':h='min(${target},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`);
        }
      }
      if (opts.fps) a.push('-r', String(opts.fps));
      if (opts.stripMeta !== false) a.push('-map_metadata', '-1');
      if (opts.audio === 'mute') a.push('-an');
      else if (opts.audio === 'copy') a.push('-c:a', 'copy');
      else a.push('-c:a', 'aac', '-b:a', opts.audio === '96k' ? '96k' : '128k');
      a.push('-movflags', '+faststart', '-progress', 'pipe:1', out);
      return a;
    };
    const args = buildArgs(pressEnc.args);
    if (state.cancel) return true;
    send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), stage: 'start', encoder: pressEnc.encoder, hw: pressEnc.hw }) });
    let lastPct = 0;
    const allowProgress = makeProgressGate();
    const r = await runEncodeWithFallback({
      args,
      hw: pressEnc.hw,
      out,
      isCancelled: () => state.cancel,
      onProc: (proc) => { state.proc = proc; },
      onLine: (line) => {
        const m = line.match(/out_time_us=(\d+)/);
        if (m && dur > 0) {
          lastPct = Math.min(99, parseInt(m[1]) / 1e6 / dur * 100);
          if (allowProgress(lastPct)) {
            send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), pct: lastPct }) });
          }
        }
      },
      rebuildCpu: () => {
        const cpuName = opts.vcodec === 'libx265' ? 'libx265' : 'libx264';
        const fallback = ['-c:v', cpuName, '-crf', String(crfOrDefault(opts.crf, 23)), '-preset', String(opts.preset || 'veryfast')];
        return buildArgs(fallback);
      },
      notify: () => send('job:stream', { id, data: JSON.stringify({ i, name: path.basename(input), notice: 'hw-fallback' }) }),
    });
    if (state.cancel) { try { await fsp.rm(out, { force: true }); } catch (err) {} results.push({ input, out: null, ok: false, canceled: true, err: '已取消' }); return true; }
    const ok = r.code === 0 && await pathExists(out);
    if (!ok) { try { await fsp.rm(out, { force: true }); } catch (err) {} } // 清理半成品
    await finalizePressResult(input, i, out, ok, pressEnc, r, opts);
    return false;
  }
  try {
    for (let i = 0; i < items.length; i++) {
      if (state.cancel) break;
      if (await pressOne(items[i] as string, i, topOpts)) break;
    }
  } finally { jobs.delete(id); }
  return { id, results, canceled: state.cancel };
});

function normalizeFramesWidth(width: unknown): number {
  const widthRaw = (width == null || String(width).trim() === '') ? 0 : Number(width);
  if (width != null && String(width).trim() !== '' &&
      (!Number.isFinite(widthRaw) || widthRaw < 16 || widthRaw > 8192)) {
    throw new Error('输出宽度必须是 16–8192 之间的数字');
  }
  return Math.round(widthRaw);
}
function normalizeFramesParams(every: unknown, count: unknown): { everyRaw: number; countNum: number } {
  const everyRaw = (every == null || String(every).trim() === '') ? 1 : Number(every);
  if (!Number.isFinite(everyRaw) || everyRaw <= 0) throw new Error('截帧间隔必须是正数（秒）');
  const countRaw = (count == null || String(count).trim() === '') ? 20 : Number(count);
  if (!Number.isFinite(countRaw) || countRaw < 1) throw new Error('截帧数量必须是正整数');
  const countNum = Math.min(500, Math.floor(countRaw));
  return { everyRaw, countNum };
}
handle(CH.FFMPEG.FRAMES, async (e: unknown, { input, outDir, mode, ss, every, count, width }: { input: string; outDir: string; mode?: string; ss?: unknown; every?: unknown; count?: unknown; width?: unknown }) => {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) throw new Error('未找到 ffmpeg，请先在「FFmpeg 环境」中安装');
  assertOutDir(outDir);
  async function collectFrameStats(rootDir: string, base: string, before: Set<string>, startedAt: number): Promise<{ n: number; overwritten: number }> {
    let n = 0, overwritten = 0;
    try {
      const after = await fsp.readdir(rootDir);
      const mine = after.filter((f) => f.startsWith(base + '_') && f.endsWith('.jpg'));
      for (const f of mine) {
        const p = path.join(rootDir, f);
        const isNew = !before.has(f);
        let fresh = isNew;
        if (!isNew) {
          try { fresh = (await fsp.stat(p)).mtimeMs >= startedAt; } catch (err) { fresh = false; }
        }
        if (fresh) {
          n++;
        } else {
          try { await fsp.rm(p, { force: true }); } catch (err) {}
        }
        if (before.has(f)) overwritten++;
      }
    } catch (e) { /* 目录读不到就报 0，不编数字 */ }
    return { n, overwritten };
  }
  const widthNum = normalizeFramesWidth(width);
  const { everyRaw, countNum } = normalizeFramesParams(every, count);
  const ssNum = parseTimeSpec(ss, '开始时间');
  await fsp.mkdir(outDir, { recursive: true });
  const base = path.basename(input).replace(/\.[^.]+$/, '');
  const args = ['-hide_banner', '-y'];
  let out: string;
  if (mode === 'single') {
    if (ssNum > 0) args.push('-ss', String(ssNum));
    args.push('-i', input, '-frames:v', '1', '-q:v', '2');
    if (widthNum) args.push('-vf', `scale=${widthNum}:-2`);
    out = path.join(outDir, `${base}_frame.jpg`);
    args.push(out);
  } else {
    const fps = Math.min(50, Math.max(0.001, 1 / everyRaw));
    args.push('-i', input, '-vf', `fps=${fps}${widthNum ? `,scale=${widthNum}:-2` : ''}`, '-frames:v', String(countNum), '-q:v', '3');
    out = path.join(outDir, `${base}_%03d.jpg`);
    args.push(out);
  }
  let before = new Set<string>();
  try { before = new Set(await fsp.readdir(outDir)); } catch (e) { before = new Set(); }
  const startedAt = Date.now() - 2000;
  const r = await runCmd(ffmpeg, args, { timeout: 300000, allowNonZero: true });
  if (r.code !== 0) throw new Error('截帧失败：' + (r.stderr || r.stdout).split(/\r?\n/).filter(l => l.trim()).slice(-2).join(' '));
  const stats = await collectFrameStats(outDir, base, before, startedAt);
  return {
    outDir, count: stats.n, overwritten: stats.overwritten,
    first: path.join(outDir, mode === 'single' ? `${base}_frame.jpg` : `${base}_001.jpg`),
  };
});

function parseAndGuardTrim(input: string, out: string, start: unknown, duration: unknown): { st: number; du: number } {
  const isBlank = (v: unknown): boolean => v == null || (typeof v === 'string' && v.trim() === '');
  if (isBlank(start)) throw new Error('缺少起点');
  if (isBlank(duration)) throw new Error('缺少时长');
  const st = parseTimeSpec(start, '起点');
  const du = parseTimeSpec(duration, '时长');
  if (!isFinite(st) || st < 0) throw new Error('起点无效');
  if (!isFinite(du) || du <= 0) throw new Error('时长必须大于 0');
  if (path.resolve(String(out)) === path.resolve(String(input))) throw new Error('输出文件不能与源文件相同');
  try {
    if (pathGuard.canonical(input) === pathGuard.canonical(out)) throw new Error('输出文件不能与源文件相同（指向同一文件）');
  } catch (err) {
    if (String((err && (err as { message?: unknown }).message) || '').includes('输出文件不能')) throw err;
  }
  const bad = pathGuard.checkOverwritable(out);
  if (bad) throw pathGuard.err(bad.code, bad.reason);
  return { st, du };
}
handle(CH.FFMPEG.TRIM, async (e: unknown, { input, out, start, duration, mode }: { input: string; out: string; start?: unknown; duration?: unknown; mode?: string }) => {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) throw new Error('未找到 ffmpeg，请先在「FFmpeg 环境」中安装');
  const { st, du } = parseAndGuardTrim(input, out, start, duration);

  const encode = mode !== 'copy';
  const args = ['-hide_banner', '-y', '-nostats'];
  args.push('-ss', st.toFixed(3));
  args.push('-i', input);
  args.push('-t', du.toFixed(3));

  const id = 'vtr' + (ctx.nextJobSeq());
  const state: { cancel: boolean; proc: ChildProcess | null } = { cancel: false, proc: null };
  const killProc = () => killFfmpegTree(state.proc);
  jobs.set(id, { cancel: () => { state.cancel = true; killProc(); } });
  setLatestCancelable(() => { state.cancel = true; killProc(); });
  /* 编码器探测期间也要能取消。 */ send('job:stream', { id, data: JSON.stringify({ stage: 'accepted' }) });

  if (encode) {
    if (state.cancel) { jobs.delete(id); throw new Error('已取消'); }
    const trimEnc = await videoEncodeArgs({ vcodec: 'libx264', crf: 20, preset: 'veryfast' })
      .catch((err: unknown) => { jobs.delete(id); throw err; });
    args.push(...trimEnc.args);
    args.push('-pix_fmt', 'yuv420p');
    args.push('-c:a', 'aac', '-b:a', '160k');
    args.push('-movflags', '+faststart');
  } else {
    args.push('-c', 'copy');
    args.push('-avoid_negative_ts', 'make_zero');
  }
  args.push('-stats_period', '0.2');
  args.push('-progress', 'pipe:1');
  args.push(out);

  if (state.cancel) { jobs.delete(id); throw new Error('已取消'); }
  try {
    const r = await new Promise<RunOnceResult>((resolve) => {
      const proc = spawn(ffmpeg, args, { windowsHide: true });
      state.proc = proc;
      let errOut = '', progBuf = '';
      const allowProgress = makeProgressGate();
      proc.stdout.on('data', (d) => {
        progBuf += String(d);
        const lines = progBuf.split('\n');
        progBuf = lines.pop() || '';
        for (const line of lines) {
          const m = line.match(/out_time_us=(\d+)/);
          if (m && du > 0) {
            const pct = Math.min(99, parseInt(m[1], 10) / 1e6 / du * 100);
            if (allowProgress(pct)) send('job:stream', { id, data: JSON.stringify({ pct }) });
          }
        }
      });
      proc.stderr.on('data', (d) => { errOut += String(d); if (errOut.length > 20000) errOut = errOut.slice(-8000); });
      proc.on('exit', (code) => resolve({ code, errOut }));
      proc.on('error', (err) => resolve({ code: -1, errOut: err.message }));
    });

    if (state.cancel) {
      try { await fsp.rm(out, { force: true }); } catch (err) {}
      throw new Error('已取消');
    }
    if (r.code !== 0 || !(await pathExists(out))) {
      try { await fsp.rm(out, { force: true }); } catch (err) {}
      throw new Error('裁剪失败：' + (r.errOut.split(/\r?\n/).filter((l) => l.trim()).slice(-2).join(' ') || ('退出码 ' + r.code)));
    }

    let size = 0;
    try { size = (await fsp.stat(out)).size; } catch (err) {}
    const outDur = await probeDurationSec(out);
    send('job:stream', { id, data: JSON.stringify({ pct: 100, done: true }) });
    return { out, size, duration: outDur, mode: encode ? 'encode' : 'copy' };
  } finally {
    jobs.delete(id);
  }
});

function normalizeAudioParams(ss: unknown, dur: unknown, fadeIn: unknown, fadeOut: unknown, format?: string): { ac: string; ssNum: number; durNum: number; fadeInNum: number; fadeOutNum: number } {
  const ac = format === 'mp3' ? 'libmp3lame' : format === 'wav' ? 'pcm_s16le' : format === 'flac' ? 'flac' : 'aac';
  const ssNum = parseTimeSpec(ss, '开始时间');
  const durNum = parseTimeSpec(dur, '截取时长');
  const fadeInNum = (fadeIn == null || String(fadeIn).trim() === '') ? 0 : Number(fadeIn);
  if (!Number.isFinite(fadeInNum) || fadeInNum < 0) throw new Error('淡入时长必须是非负数字（秒）');
  const fadeOutNum = (fadeOut == null || String(fadeOut).trim() === '') ? 0 : Number(fadeOut);
  if (!Number.isFinite(fadeOutNum) || fadeOutNum < 0) throw new Error('淡出时长必须是非负数字（秒）');
  return { ac, ssNum, durNum, fadeInNum, fadeOutNum };
}
function normalizeAudioGain(gain: unknown): number {
  if (gain !== undefined && gain !== null && String(gain).trim() !== '') {
    const gainNum = Number(gain);
    if (!Number.isFinite(gainNum)) throw new Error('音量增益必须是数字（dB）');
    if (gainNum < -96 || gainNum > 60) throw new Error('音量增益超出范围（-96 ~ 60 dB）');
    return gainNum;
  }
  return 0;
}
async function buildAudioFilters(input: string, durNum: number, fadeInNum: number, fadeOutNum: number, gainNum: number): Promise<string[]> {
  const filters: string[] = [];
  if (fadeInNum > 0) filters.push(`afade=t=in:st=0:d=${fadeInNum}`);
  if (fadeOutNum > 0) {    // 淡出起点取「截取时长」或源时长减淡出长度
    let total = durNum > 0 ? durNum : 0;
    if (total <= 0) total = await probeDurationSec(input);
    const st = Math.max(0, total - fadeOutNum);
    filters.push(`afade=t=out:st=${st.toFixed(2)}:d=${fadeOutNum}`);
  }
  if (gainNum) filters.push(`volume=${gainNum}dB`);
  return filters;
}
handle(CH.FFMPEG.AUDIO_CUT, async (e: unknown, { input, out, ss, dur, fadeIn, fadeOut, gain, format }: { input: string; out: string; ss?: unknown; dur?: unknown; fadeIn?: unknown; fadeOut?: unknown; gain?: unknown; format?: string }) => {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) throw new Error('未找到 ffmpeg，请先在「FFmpeg 环境」中安装');
  // 输出路径不允许等于输入路径（否则会把源文件覆盖成剪辑结果）
  if (path.resolve(String(out)) === path.resolve(String(input))) throw new Error('输出文件不能与源文件相同');
  let sameCanon = false;
  try { sameCanon = pathGuard.canonical(input) === pathGuard.canonical(out); } catch (err) {}
  if (sameCanon) throw new Error('输出文件不能与源文件相同（指向同一文件）');
  const badOut = pathGuard.checkOverwritable(out);
  if (badOut) throw pathGuard.err(badOut.code, badOut.reason);
  const { ac, ssNum, durNum, fadeInNum, fadeOutNum } = normalizeAudioParams(ss, dur, fadeIn, fadeOut, format);
  const gainNum = normalizeAudioGain(gain);
  const args = ['-hide_banner', '-y'];
  if (ssNum > 0) args.push('-ss', String(ssNum));
  args.push('-i', input);
  if (durNum > 0) args.push('-t', String(durNum));
  const filters = await buildAudioFilters(input, durNum, fadeInNum, fadeOutNum, gainNum);
  args.push('-vn', '-c:a', ac);
  if (ac === 'aac') args.push('-b:a', '192k');
  if (filters.length) args.push('-af', filters.join(','));
  args.push(out);
  const r = await runCmd(ffmpeg, args, { timeout: 300000, allowNonZero: true });
  if (r.code !== 0 || !(await pathExists(out))) {
    try { await fsp.rm(out, { force: true }); } catch (err) {}
    throw new Error('剪辑失败：' + (r.stderr || r.stdout).split(/\r?\n/).filter(l => l.trim()).slice(-2).join(' '));
  }
  return { out, size: (await fsp.stat(out)).size };
});
let recProc: ChildProcessWithoutNullStreams | null = null, recOut: string | null = null, recSegs: string[] = [], recSegDir: string | null = null, recOpts: RecOpts | null = null;
let recBusy = false, recOwner: number | null = null;
let recDeath: RecDeath | null = null;
const recExpectedStop = new WeakSet<ChildProcess>();
function recordingOwner(e: unknown): number | null {
  return e && (e as { sender?: { id?: number } }).sender ? ((e as { sender: { id: number } }).sender.id as number) : null;
}
async function withRecordingOperation<T>(e: unknown, operation: () => Promise<T>): Promise<T> {
  if (recBusy) throw new Error('录制操作正在进行，请稍候');
  if (recOpts && recOwner !== recordingOwner(e)) throw new Error('该录制会话属于另一个窗口');
  recBusy = true;
  try { return await operation(); }
  finally { recBusy = false; }
}
function fmtDur(segs: string[] | null | undefined): string { return (segs || []).length + ' 段'; }
const { parseDshowDevices } = require('../lib/dshow-parse') as { parseDshowDevices: (out: string) => { audio: unknown[]; video: unknown[] } };
const DSHOW_LIST_TIMEOUT_MS = 15000;

async function listDshowDevices(): Promise<{ audio: unknown[]; video: unknown[] }> {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) return { audio: [], video: [] };
  const r = await new Promise<string>((resolve) => {
    let out = '';
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settle = (val: string | null, proc: ChildProcess): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (val === null) {
        killFfmpegTree(proc);
        resolve('');
        return;
      }
      resolve(val);
    };
    const p = spawn(ffmpeg, ['-hide_banner', '-list_devices', 'true', '-f', 'dshow', '-i', 'dummy'], { windowsHide: true });
    timer = setTimeout(() => settle(null, p), DSHOW_LIST_TIMEOUT_MS);
    if (timer && typeof timer.unref === 'function') timer.unref();
    p.stderr.on('data', d => { out += String(d); });
    p.on('exit', () => settle(out, p));
    p.on('error', () => settle('', p));
  });
  return parseDshowDevices(r);
}
handle(CH.REC.AUDIO_DEVICES, async () => {
  const d = await listDshowDevices();
  return { devices: d.audio, audio: d.audio, video: d.video };
});
function pipPosition(pos: string | undefined): string {
  const pad = 16;
  switch (pos) {
    case 'lt': return '16:16';
    case 'rt': return `W-w-${pad}:16`;
    case 'lb': return `16:H-h-${pad}`;
    default: return `W-w-${pad}:H-h-${pad}`; // rb 默认
  }
}
function recSpawnSeg(segPath: string): { proc: ChildProcessWithoutNullStreams; args: string[] } {
  const ffmpeg = findFfmpeg() as string;
  const o = recOpts as RecOpts;
  const args = ['-y', '-hide_banner', '-f', 'gdigrab', '-framerate', String(o.fps || 30)];
  if (o.rect) args.push('-offset_x', String(o.rect.x), '-offset_y', String(o.rect.y), '-video_size', `${o.rect.w}x${o.rect.h}`);
  args.push('-i', 'desktop');
  let nextIdx = 1;
  let camIdx = -1;
  if (o.camera) { args.push('-f', 'dshow', '-rtbufsize', '64M', '-i', `video=${o.camera}`); camIdx = nextIdx++; }
  if (o.audio) args.push('-f', 'dshow', '-rtbufsize', '64M', '-i', `audio=${o.audio}`);
  const fps = o.fps || 30;
  if (camIdx >= 0) {
    const scale = Math.min(Math.max(o.camScale || 0.25, 0.1), 0.5);
    const pos = pipPosition(o.camPos || 'rb');
    args.push('-filter_complex',
      `[${camIdx}:v]fps=${fps}[camf];[camf][0:v]scale2ref=w=trunc(main_w*${scale}/2)*2:h=-2[cams][basem];[basem][cams]overlay=${pos}:format=auto[vout]`,
      '-map', '[vout]');
    if (o.audio) args.push('-map', `${camIdx + 1}:a`);
  }
  args.push('-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p');
  if (o.audio) args.push('-c:a', 'aac', '-b:a', '128k');
  args.push('-movflags', '+faststart', segPath);
  const proc = spawn(ffmpeg, args, { windowsHide: true });
  proc.on('error', () => {});
  return { proc, args };
}
function guardRecOutput(outPath: unknown, overwrite: unknown): string {
  if (typeof outPath !== 'string' || !outPath.trim()) throw new Error('录制输出路径无效');
  const recBad = pathGuard.checkOverwritable(outPath);
  if (recBad) throw pathGuard.err(recBad.code, recBad.reason);
  if (fs.existsSync(outPath) && !overwrite) {
    throw new Error('目标文件已存在，为避免覆盖已拒绝：' + outPath);
  }
  return outPath;
}
function normalizeRecFpsCam(fps: unknown, camScale: unknown): { fpsNum: number; camScaleNum: number } {
  const fpsNum = (fps == null || String(fps).trim() === '') ? 30 : Number(fps);
  if (!Number.isFinite(fpsNum) || fpsNum < 1 || fpsNum > 120) throw new Error('录制帧率必须在 1–120 之间');
  const camScaleNum = (camScale == null || String(camScale).trim() === '') ? 0.25 : Number(camScale);
  if (!Number.isFinite(camScaleNum)) throw new Error('摄像头缩放比例无效');
  return { fpsNum, camScaleNum };
}
function normalizeRecDevices(audio: unknown, camera: unknown, camPos: unknown): { audio: string | null; camera: string | null; camPosSafe: string } {
  if (audio != null && audio !== '' && typeof audio !== 'string') throw new Error('音频设备名无效');
  if (camera != null && camera !== '' && typeof camera !== 'string') throw new Error('摄像头设备名无效');
  const camPosSafe = ['lt', 'rt', 'lb', 'rb'].includes(camPos as string) ? (camPos as string) : 'rb';
  return { audio: (audio as string) || null, camera: (camera as string) || null, camPosSafe };
}
function normalizeRecRect(rect: RectLike | null | undefined): { x: number; y: number; w: number; h: number } | null {
  if (rect && typeof rect === 'object') {
    const nums = ['x', 'y', 'w', 'h'].map((k) => Number(rect[k]));
    if (nums.some((n) => !Number.isFinite(n))) throw new Error('录制区域坐标无效');
    const [rx, ry, rw, rh] = nums;
    if (rx < 0 || ry < 0 || rw <= 0 || rh <= 0) throw new Error('录制区域宽高必须为正数');
    return { x: Math.max(0, Math.round(rx)) & ~1, y: Math.max(0, Math.round(ry)) & ~1,
      w: Math.max(64, Math.round(rw)) & ~1, h: Math.max(64, Math.round(rh)) & ~1 };
  }
  return null;
}
handle(CH.REC.START, async (e: unknown, { outPath, fps, rect, audio, camera, camPos, camScale, overwrite }: RecStartPayload) => {
  if (recBusy || recOpts || (recProc && recProc.exitCode === null)) throw new Error('已有录制会话进行中（包括暂停的会话），请先停止');
  recBusy = true;
  try {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) throw new Error('未找到 ffmpeg，请先在「FFmpeg 环境」中安装');
  if (recProc && recProc.exitCode === null) throw new Error('已有录制进行中');
  const safeOut = guardRecOutput(outPath, overwrite);
  const { fpsNum, camScaleNum } = normalizeRecFpsCam(fps, camScale);
  const devices = normalizeRecDevices(audio, camera, camPos);
  recOpts = { fps: Math.round(fpsNum), rect: normalizeRecRect(rect), audio: devices.audio, camera: devices.camera, camPos: devices.camPosSafe,
    camScale: Math.min(Math.max(camScaleNum, 0.1), 0.5) };
  recOut = safeOut;
  recOwner = recordingOwner(e);
  recSegs = [];
  recDeath = null;
  recSegDir = tempNames.recSegDir({ tempDir: tempDir() });
  try {
    await fsp.mkdir(recSegDir, { recursive: true });
    return await recStartSeg();
  } catch (err) {
    // 启动失败必须回滚状态：否则临时目录泄漏，且下次 resume 会误判会话仍在
    const dir = recSegDir;
    recOpts = null; recSegs = []; recSegDir = null; recProc = null; recOwner = null; recDeath = null; recOut = null;
    if (dir) await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
  } finally { recBusy = false; }
});
async function recStartSeg(): Promise<{ ok: boolean; paused: boolean }> {
  const seg = path.join(recSegDir as string, `seg-${recSegs.length + 1}.mp4`);
  const { proc } = recSpawnSeg(seg);
  recProc = proc;
  proc.once('exit', (code, signal) => {
    if (recExpectedStop.has(proc)) return;
    recDeath = { code: typeof code === 'number' ? code : null, signal: signal || null, seg };
  });
  let errOut = '';
  /** @type {(Error & { code?: string }) | null} */
  let spawnErr: (Error & { code?: string }) | null = null;
  proc.on('error', (err) => { spawnErr = err; });
  proc.stderr.on('data', (d) => { errOut += String(d); if (errOut.length > 12000) errOut = errOut.slice(-6000); });
  await new Promise<void>(r => setTimeout(r, 1200));
  if (spawnErr || proc.exitCode !== null) {
    recProc = null;
    const spawnCode = spawnErr ? (spawnErr as unknown as { code?: string }).code : undefined;
    const spawnErrValue = spawnErr as unknown as Error | null;
    const reason = spawnErrValue ? ('无法启动 ffmpeg：' + (spawnErrValue.message || spawnCode)) : errOut.split(/\r?\n/).filter(l => l.trim()).slice(-2).join(' ');
    throw new Error('录制启动失败：' + reason);
  }
  recSegs.push(seg);
  return { ok: true, paused: false };
}
async function recStopSeg(): Promise<boolean> {
  const proc = recProc;
  recProc = null;
  if (!proc) return false;
  recExpectedStop.add(proc);
  if (proc.exitCode !== null) return false;
  const forced = await new Promise<boolean>((resolve) => {
    let killed = false;
    let done = false;
    const finish = (v: boolean) => { if (done) return; done = true; clearTimeout(timer); clearTimeout(hardTimer); resolve(v); };
    const timer = setTimeout(() => {
      if (proc.exitCode === null) {
        killed = true;
        try { spawnDetached('taskkill', ['/pid', String(proc.pid), '/t', '/f']); } catch (err) {}
      }
    }, 5000);
    const hardTimer = setTimeout(() => finish(true), 9000);
    proc.once('exit', () => finish(killed));
    try { proc.stdin.write('q'); } catch (e) {}
  });
  await new Promise<void>(r => setTimeout(r, 300));
  if (forced) {
    if (!recDeath) {
      recDeath = { code: null, signal: 'taskkill', seg: recSegs[recSegs.length - 1] || null, forced: true };
    }
    console.warn('[rec] ffmpeg 未响应停止请求，已强制结束：' + (recSegs[recSegs.length - 1] || ''));
  }
  return forced;
}
handle(CH.REC.PAUSE, (e: unknown) => withRecordingOperation(e, async () => {
  if (!recOpts || !recSegDir) throw new Error('没有进行中的录制会话');
  await recStopSeg();
  return { ok: true, paused: true };
}));
handle(CH.REC.RESUME, (e: unknown) => withRecordingOperation(e, async () => {
  if (!recOpts || !recSegDir) throw new Error('没有进行中的录制会话');
  if (recProc && recProc.exitCode === null) throw new Error('当前已经在录制');
  return await recStartSeg();
}));
handle(CH.REC.STOP, (e: unknown, makeGif: unknown) => withRecordingOperation(e, async () => {
  await recStopSeg();
  if (!recSegs.length) {
    const emptyDir = recSegDir;
    const emptyOut = recOut;
    recOpts = null; recSegs = []; recSegDir = null; recOwner = null; recDeath = null; recOut = null;
    if (emptyDir) await fsp.rm(emptyDir, { recursive: true, force: true }).catch(() => {});
    return { ok: true, size: 0, outPath: emptyOut };
  }
  // 拼接失败时的降级标记：必须如实告诉用户只拿到了第一段，
  // 否则“暂停过的录制”会静默丢掉后半段，用户还以为完整。
  let degraded: string | null = null;
  function buildDegradedReason(): string | null {
    if (recDeath) {
      if (recDeath.forced) {
        return '录制进程未响应停止请求、已被强制结束，最后一段可能无法播放，建议先试播确认；分段保留在 ' + recSegDir;
      }
      const code = recDeath.code == null ? '未知' : String(recDeath.code);
      return '录制进程中途退出（退出码 ' + code + '），已保存的文件可能不完整，建议先试播确认；分段保留在 ' + recSegDir;
    }
    return null;
  }
  degraded = buildDegradedReason();
  async function mergeRecSegments(): Promise<void> {
    try {
      if (recSegs.length === 1 && recSegs[0]) {
        await fsp.copyFile(recSegs[0], recOut as string);
      } else {
        const listFile = path.join(recSegDir as string, 'list.txt');
        await fsp.writeFile(listFile, recSegs.map(concatFileLine).join('\n'), 'utf8');
        const ffmpeg = findFfmpeg();
        const r = await runCmd(ffmpeg as string, ['-y', '-hide_banner', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', '-movflags', '+faststart', recOut as string], { timeout: 120000, allowNonZero: true });
        if (r.code !== 0) throw new Error('分段拼接失败：' + ((r.stderr || '').split(/\r?\n/).filter(l => l.trim()).slice(-2).join(' ')));
      }
    } catch (err) {
      try {
        if (recSegs[0]) await fsp.copyFile(recSegs[0], recOut as string);
        degraded = `分段合并失败（${String((err as { message?: unknown }).message)}），已保存第一段共 ${fmtDur(recSegs)}；其余 ${recSegs.length - 1} 段未能合并`;
        console.warn('[rec] ' + degraded);
      } catch (e2) {
        degraded = `分段合并失败且无法保存任何分段：${String((err as { message?: unknown }).message)}`;
        throw err;
      }
      degraded += `；剩余分段保留在 ${recSegDir}`;
    }
  }
  try {
    await mergeRecSegments();
    let gifOut: string | null = null;
    let gifError = '';
    if (makeGif) {
      const REC_VIDEO_EXT = /^\.(mp4|mkv|avi|mov|webm|m4v|flv|wmv|ts)$/i;
      const recExt = path.extname(recOut as string);
      let gifTarget = REC_VIDEO_EXT.test(recExt)
        ? (recOut as string).slice(0, -recExt.length) + '.gif'
        : (recOut as string) + '.gif';
      if (path.resolve(gifTarget).toLowerCase() === path.resolve(recOut as string).toLowerCase()) {
        gifTarget = (recOut as string) + '.gif';   // 兜底：绝不能与录像同路径
      }
      const gifPreexisted = await pathExists(gifTarget);
      if (gifPreexisted) {
        const stem = gifTarget.slice(0, -'.gif'.length);
        for (let i = 1; i < 1000 && await pathExists(gifTarget); i++) gifTarget = `${stem}(${i}).gif`;
      }
      try {
        const ffmpeg = findFfmpeg();
        const r = await runCmd(ffmpeg as string, ['-y', '-hide_banner', '-i', recOut as string, '-vf', 'fps=10,scale=480:-2:flags=lanczos', gifTarget], { timeout: 300000, allowNonZero: true });
        if (r.code !== 0) throw new Error('GIF 转码失败');
        gifOut = gifTarget;
      } catch (err) {
        // 失败时 ffmpeg 会留下体积不足的残缺 .gif，必须删掉，
        // 否则用户看到「录制完成」却发现目录里多了一个打不开的文件。
        // 但**只删我们自己新建的**：万一目标名撞上了用户既有文件，删了就是毁数据。
        if (!gifPreexisted) await fsp.rm(gifTarget, { force: true }).catch(() => {});
        gifOut = null;
        gifError = (err as { message?: string }).message || 'GIF 转码失败';
      }
    }
    let size = 0;
    try { size = (await fsp.stat(recOut as string)).size; } catch (e) {}
    return { ok: true, size, outPath: recOut, gif: gifOut, gifError, degraded };
  } finally {
    // 降级（拼接失败、只保住第一段）时**不删**分段目录：
    // 用户可能想手工合并剩下的分段，无条件删掉等于把后半段录像永久销毁。
    // 只有完整成功才清理。
    if (!degraded) {
      await fsp.rm(recSegDir as string, { recursive: true, force: true }).catch(() => {});
    } else {
      console.warn('[rec] 保留分段目录以便手工恢复：' + recSegDir);
    }
    recOpts = null; recSegs = []; recSegDir = null; recOwner = null; recDeath = null; recOut = null;
  }
}));
};
