/* 屏幕录制（REC）IPC：从 media-ffmpeg.ts 拆出，保持原会话状态、分段拼接与降级语义。 */
import type { ChildProcess, ChildProcessWithoutNullStreams } from 'child_process';

type Rec = Record<string, unknown>;
interface RecOpts { fps: number; rect: { x: number; y: number; w: number; h: number } | null; audio: string | null; camera: string | null; camPos: string; camScale: number }
interface RecDeath { code: number | null; signal: string | null; seg: string | null; forced?: boolean }
interface RectLike { x: number; y: number; w: number; h: number; [k: string]: unknown }
interface RecStartPayload { outPath: unknown; fps?: unknown; rect?: RectLike | null; audio?: unknown; camera?: unknown; camPos?: unknown; camScale?: unknown; overwrite?: unknown }
interface PathProblem { code: string; reason: string }
interface PathGuardLike { checkOverwritable(p: unknown): PathProblem | null; err(code: string, reason: string, advice?: string): Error }
interface TempNamesLike { recSegDir(o: { tempDir: string }): string }
interface RunResult { code: number | null; stdout: string; stderr: string }
interface RunOpts { timeout?: number; allowNonZero?: boolean; throwOnNonZero?: boolean }

export interface RecApi {
  handle: (channel: string, listener: (...args: never[]) => unknown) => void;
  CH: { REC: Record<string, string> };
  findFfmpeg: () => string | null | undefined;
  killFfmpegTree: (proc: ChildProcess | null | undefined) => void;
  spawn: (cmd: string, args: string[], opts: Record<string, unknown>) => ChildProcessWithoutNullStreams;
  spawnDetached: (cmd: string, args: string[], opts?: Rec) => unknown;
  runCmd: (cmd: string, args: string[], opts?: RunOpts) => Promise<RunResult>;
  pathExists: (p: string) => Promise<boolean>;
  concatFileLine: (p: string) => string;
  pathGuard: PathGuardLike;
  tempNames: TempNamesLike;
  tempDir: () => string;
  fs: typeof import('fs');
  fsp: typeof import('fs').promises;
  path: typeof import('path');
}

export function registerRec(api: RecApi): void {
  const { handle, CH, findFfmpeg, killFfmpegTree, spawn, spawnDetached, runCmd, pathExists, concatFileLine, pathGuard, tempNames, tempDir, fs, fsp, path } = api;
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
  let audioIdx = -1;
  if (o.camera) { args.push('-f', 'dshow', '-rtbufsize', '64M', '-i', `video=${o.camera}`); camIdx = nextIdx++; }
  if (o.audio) { args.push('-f', 'dshow', '-rtbufsize', '64M', '-i', `audio=${o.audio}`); audioIdx = nextIdx++; }
  const fps = o.fps || 30;
  if (camIdx >= 0) {
    const scale = Math.min(Math.max(o.camScale || 0.25, 0.1), 0.5);
    const pos = pipPosition(o.camPos || 'rb');
    args.push('-filter_complex',
      `[${camIdx}:v]fps=${fps}[camf];[camf][0:v]scale2ref=w=trunc(main_w*${scale}/2)*2:h=-2[cams][basem];[basem][cams]overlay=${pos}:format=auto[vout]`,
      '-map', '[vout]');
  }
  if (audioIdx >= 0) args.push('-map', `${audioIdx}:a`);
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
}
