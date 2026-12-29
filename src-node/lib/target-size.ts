const AUDIO_BITRATES = [192, 160, 128, 96, 64, 48, 32];
const MIN_VIDEO_KBPS = 120;
const MAX_ROUNDS = 8;

export interface BitratePlan {
  videoKbps: number | null;
  audioKbps: number | null;
  ok: boolean;
  reason?: string;
}

export function planBitrates(input: { targetBytes: unknown; durationSec: unknown; hasAudio?: boolean; round?: number }): BitratePlan {
  const { targetBytes, durationSec, hasAudio = true, round = 0 } = input;
  const tb = Number(targetBytes);
  if (!Number.isFinite(tb) || tb <= 0) return { videoKbps: null, audioKbps: null, ok: false, reason: '目标体积无效' };
  const dur = Number(durationSec);
  if (!Number.isFinite(dur) || dur <= 0) {
    return { videoKbps: null, audioKbps: null, ok: false, reason: '无法获取时长，无法按体积反推码率' };
  }

  const totalKbps = (tb * 8) / dur / 1000;
  const overhead = 1 - Math.min(0.30, 0.04 * (round + 1));
  let budgetKbps = totalKbps * overhead;

  let audioKbps = 0;
  if (hasAudio) {
    const cap = Math.max(32, budgetKbps * 0.25);
    audioKbps = AUDIO_BITRATES.find((b) => b <= cap) || AUDIO_BITRATES[AUDIO_BITRATES.length - 1];
    budgetKbps -= audioKbps;
  }

  const videoKbps = Math.floor(budgetKbps);
  if (videoKbps < MIN_VIDEO_KBPS) {
    const totalKbpsForMsg = (tb * 8) / dur / 1000;
    const reason = budgetKbps < 0 && hasAudio
      ? `目标体积太小：按 ${dur.toFixed(0)} 秒时长折算，总预算仅 ${Math.round(totalKbpsForMsg)}kbps，` +
        `连音频最低档（${audioKbps}kbps）都放不下`
      : `目标体积太小：按 ${dur.toFixed(0)} 秒时长折算，视频码率仅剩 ${Math.max(0, videoKbps)}kbps（下限 ${MIN_VIDEO_KBPS}kbps）`;
    return { videoKbps: null, audioKbps, ok: false, reason };
  }
  return { videoKbps, audioKbps, ok: true };
}

export function planImageQuality(round: number): { quality: number; scale: number } {
  const q = Math.max(0.45, 0.9 - round * 0.08);
  let scale = 1;
  if (round >= 4) {
    scale = Math.max(0.15, Math.pow(0.85, round - 3));
  }
  return { quality: Number(q.toFixed(2)), scale: Number(scale.toFixed(3)) };
}

export function evaluateRound(input: { outBytes: number; targetBytes: number; round: number }): { done: boolean; ok: boolean; needMore: boolean; reason?: string } {
  const { outBytes, targetBytes, round } = input;
  if (!(outBytes > 0)) return { done: true, ok: false, needMore: false, reason: '输出文件为空' };
  if (outBytes <= targetBytes) return { done: true, ok: true, needMore: false };
  if (round + 1 >= MAX_ROUNDS) {
    return {
      done: true, ok: false, needMore: false,
      reason: `已尝试 ${MAX_ROUNDS} 轮仍无法压到目标体积（最后 ${fmtBytes(outBytes)}，目标 ${fmtBytes(targetBytes)}）`,
    };
  }
  return { done: false, ok: false, needMore: true };
}

export function buildPass1Args(input: { input: string; videoKbps: number; passlogFile: string }): string[] {
  const { input: inputFile, videoKbps, passlogFile } = input;
  return [
    '-hide_banner', '-y', '-nostats',
    '-i', inputFile,
    '-c:v', 'libx264', '-preset', 'medium', '-pix_fmt', 'yuv420p',
    '-b:v', Math.round(videoKbps) + 'k',
    '-pass', '1', '-passlogfile', passlogFile,
    '-an',
    '-progress', 'pipe:1',
    '-f', 'null', '-',
  ];
}

export function buildPass2Args(input: { input: string; output: string; videoKbps: number; audioKbps?: number; hasAudio?: boolean; passlogFile: string }): string[] {
  const { input: inputFile, output, videoKbps, audioKbps, hasAudio, passlogFile } = input;
  const a = [
    '-hide_banner', '-y', '-nostats',
    '-i', inputFile,
    '-c:v', 'libx264', '-preset', 'medium', '-pix_fmt', 'yuv420p',
    '-b:v', Math.round(videoKbps) + 'k',
    '-pass', '2', '-passlogfile', passlogFile,
  ];
  if (hasAudio && audioKbps) a.push('-c:a', 'aac', '-b:a', Math.round(audioKbps) + 'k');
  else a.push('-an');
  a.push('-movflags', '+faststart', '-progress', 'pipe:1', output);
  return a;
}

export function buildSinglePassArgs(input: { input: string; output: string; videoKbps: number; audioKbps?: number; hasAudio?: boolean }): string[] {
  const { input: inputFile, output, videoKbps, audioKbps, hasAudio } = input;
  const a = [
    '-hide_banner', '-y', '-nostats',
    '-i', inputFile,
    '-c:v', 'libx264', '-b:v', Math.round(videoKbps) + 'k',
    '-maxrate', Math.round(videoKbps * 1.5) + 'k',
    '-bufsize', Math.round(videoKbps * 2) + 'k',
    '-preset', 'medium', '-pix_fmt', 'yuv420p',
  ];
  if (hasAudio && audioKbps) a.push('-c:a', 'aac', '-b:a', Math.round(audioKbps) + 'k');
  else a.push('-an');
  a.push('-movflags', '+faststart', '-progress', 'pipe:1', output);
  return a;
}

const QUICK_TIERS = [
  { id: 'large', label: '大（原体积 80%）', ratio: 0.80 },
  { id: 'medium', label: '中（原体积 50%）', ratio: 0.50 },
  { id: 'small', label: '小（原体积 30%）', ratio: 0.30 },
  { id: 'tiny', label: '超小（原体积 15%）', ratio: 0.15 },
];

export function tierTargetBytes(srcBytes: unknown, ratio: unknown): number {
  const r = Number(ratio);
  const safe = Number.isFinite(r) && r > 0 ? Math.min(r, 1) : 1;
  const src = Number(srcBytes);
  if (!Number.isFinite(src) || src <= 0) return 1;
  const n = Math.floor(src * safe);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

export function fmtBytes(n: unknown): string {
  if (n == null) return '-';
  const v0 = Number(n);
  if (!Number.isFinite(v0) || v0 < 0) return '-';
  if (v0 < 1024) return v0 + ' B';
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = v0, i = -1;
  do { v /= 1024; i++; } while (v >= 1024 && i < units.length - 1);
  return v.toFixed(v >= 100 ? 0 : 1) + ' ' + units[i];
}

export { QUICK_TIERS, AUDIO_BITRATES, MIN_VIDEO_KBPS, MAX_ROUNDS };