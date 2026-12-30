/* 媒体转码 IPC 域的类型契约（从 media-ffmpeg.ts 抽出，运行时无产物）。 */
import type { ChildProcess } from 'child_process';

export type Rec = Record<string, unknown>;
export interface RunResult { code: number | null; stdout: string; stderr: string }
export interface RunOpts { timeout?: number; allowNonZero?: boolean; throwOnNonZero?: boolean }
export type RunCmd = (cmd: string, args: string[], opts?: RunOpts) => Promise<RunResult>;
export interface RunOnceResult { code: number | null; errOut: string }

export interface DialogLike {
  showOpenDialog(win: unknown, opts: Rec): Promise<{ canceled: boolean; filePaths: string[] }>;
}
export interface HwCandidate { [k: string]: unknown }
export interface HwProbe { available: boolean; family: string | null; name: string | null; encoders: Record<string, unknown>; probed?: unknown[] }
export interface HwPick { hw: boolean; name: string; family: string | null }
export interface HwEncodeLike {
  listCandidates(stdout: string): HwCandidate[];
  detectEncoder(ffmpeg: string, cands: HwCandidate[]): Promise<HwProbe>;
  pickVideoEncoder(o: { enabled: boolean; probe: { available: boolean; encoders: Record<string, unknown> }; codec: string }): HwPick;
  hwQualityArgs(family: string | null, crf: unknown): string[];
}
export interface EncodeArgs { args: string[]; hw: boolean; encoder: string; family: string | null }
export interface EncodeFallbackOpts {
  args: string[];
  out: string;
  hw: boolean;
  isCancelled?: () => boolean;
  onProc?: (proc: ChildProcess) => void;
  onLine?: (line: string) => void;
  rebuildCpu?: () => string[] | null;
  notify?: () => void;
}
export interface MediaLocatorLike {
  findFfmpeg: () => string | null | undefined;
  findFfprobe: () => string | null | undefined;
  invalidate: () => void;
  cachedStatus: () => Rec | null | undefined;
  rememberStatus: (data: Rec) => void;
}
export interface MediaDetectLike {
  makeProgressGate: () => (pct: number) => boolean;
  makeMediaLocator: (o: { storeGet: (k: string, d?: unknown) => unknown; binDir: () => string; fs: typeof import('fs'); spawnSync: unknown }) => MediaLocatorLike;
}
export interface PathProblem { code: string; reason: string }
export interface PathGuardLike {
  isProtectedOutputDir(dir: unknown): { protected: boolean; reason?: string };
  canonical(p: string): string;
  checkOverwritable(p: unknown): PathProblem | null;
  err(code: string, reason: string, advice?: string): Error;
}
export interface TempNamesLike {
  writeTmp(dest: string, tag: string): string;
  tempPathFor(p: string, tag: string): string;
  tgtTmpDir(o: { tempDir: string }): string;
  recSegDir(o: { tempDir: string }): string;
}
export interface ZipEntry { entryName?: string; [k: string]: unknown }
export interface AdmZipInstance {
  getEntries(): ZipEntry[];
  extractEntryTo(entry: ZipEntry, target: string, maintainEntryPath: boolean, overwrite: boolean): unknown;
}
export type AdmZipCtor = new (p?: string) => AdmZipInstance;
export interface TargetPlan { ok: boolean; videoKbps: number; audioKbps: number; reason: string }
export interface RoundVerdict { ok: boolean; done?: boolean; reason: string }
export interface TargetSizeLike {
  MAX_ROUNDS: number;
  tierTargetBytes(srcSize: number, ratio: unknown): number;
  planBitrates(o: { targetBytes: number; durationSec: number; hasAudio: boolean; round: number }): TargetPlan;
  buildPass1Args(o: { input: string; videoKbps: number; passlogFile: string }): string[];
  buildPass2Args(o: { input: string; output: string; videoKbps: number; audioKbps: number; hasAudio: boolean; passlogFile: string }): string[];
  buildSinglePassArgs(o: { input: string; output: string; videoKbps: number; audioKbps: number; hasAudio: boolean }): string[];
  evaluateRound(o: { outBytes: number; targetBytes: number; round: number }): RoundVerdict;
  planImageQuality(round: number): { quality: number; scale: number };
}
export interface FfmpegIntegrityLike {
  verifyDownloadedSha256(file: string, sha256: string, label: string): Promise<unknown>;
  collectZipTargets(entries: ZipEntry[]): ZipEntry[];
}
export interface SpawnDetachedLike { spawnDetached(cmd: string, args: string[], opts?: Rec): unknown }
export type Group = Record<string, string>;
export interface ChannelsLike { FFMPEG: Group; TARGET: Group; REC: Group }
export interface MediaCtx {
  win?: unknown;
  jobs: Map<string, { cancel?: () => void }>;
  isWin: boolean;
  nextJobSeq(): number;
}
export interface MediaDeps {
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
export interface FfmpegFileItem { url: string; exe: string; sha256: string }
export interface FfmpegSource { name: string; type: string; url?: string; sha256?: string; items?: FfmpegFileItem[] }
export interface MediaInfo { duration: number; hasAudio: boolean; width: number; height: number }
export interface ConvertOpts {
  ss?: unknown; to?: unknown; fps?: unknown; gifWidth?: unknown;
  format?: string; mute?: unknown; acodec?: string; vcodec?: string;
  crf?: unknown; scale?: unknown;
  [k: string]: unknown;
}
export interface PressOpts {
  fps?: unknown; vcodec?: string; crf?: unknown; preset?: string;
  scale?: unknown; stripMeta?: unknown; audio?: string;
  [k: string]: unknown;
}
export interface RectLike { x: number; y: number; w: number; h: number; [k: string]: unknown }
export interface RecOpts { fps: number; rect: { x: number; y: number; w: number; h: number } | null; audio: string | null; camera: string | null; camPos: string; camScale: number }
export interface RecDeath { code: number | null; signal: string | null; seg: string | null; forced?: boolean }
export interface RecStartPayload {
  outPath: unknown; fps?: unknown; rect?: RectLike | null; audio?: unknown; camera?: unknown;
  camPos?: unknown; camScale?: unknown; overwrite?: unknown;
}