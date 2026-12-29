"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MAX_ROUNDS = exports.MIN_VIDEO_KBPS = exports.AUDIO_BITRATES = exports.QUICK_TIERS = void 0;
exports.planBitrates = planBitrates;
exports.planImageQuality = planImageQuality;
exports.evaluateRound = evaluateRound;
exports.buildPass1Args = buildPass1Args;
exports.buildPass2Args = buildPass2Args;
exports.buildSinglePassArgs = buildSinglePassArgs;
exports.tierTargetBytes = tierTargetBytes;
exports.fmtBytes = fmtBytes;
const AUDIO_BITRATES = [192, 160, 128, 96, 64, 48, 32];
exports.AUDIO_BITRATES = AUDIO_BITRATES;
const MIN_VIDEO_KBPS = 120;
exports.MIN_VIDEO_KBPS = MIN_VIDEO_KBPS;
const MAX_ROUNDS = 8;
exports.MAX_ROUNDS = MAX_ROUNDS;
function planBitrates(input) {
    const { targetBytes, durationSec, hasAudio = true, round = 0 } = input;
    const tb = Number(targetBytes);
    if (!Number.isFinite(tb) || tb <= 0)
        return { videoKbps: null, audioKbps: null, ok: false, reason: '目标体积无效' };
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
function planImageQuality(round) {
    const q = Math.max(0.45, 0.9 - round * 0.08);
    let scale = 1;
    if (round >= 4) {
        scale = Math.max(0.15, Math.pow(0.85, round - 3));
    }
    return { quality: Number(q.toFixed(2)), scale: Number(scale.toFixed(3)) };
}
function evaluateRound(input) {
    const { outBytes, targetBytes, round } = input;
    if (!(outBytes > 0))
        return { done: true, ok: false, needMore: false, reason: '输出文件为空' };
    if (outBytes <= targetBytes)
        return { done: true, ok: true, needMore: false };
    if (round + 1 >= MAX_ROUNDS) {
        return {
            done: true, ok: false, needMore: false,
            reason: `已尝试 ${MAX_ROUNDS} 轮仍无法压到目标体积（最后 ${fmtBytes(outBytes)}，目标 ${fmtBytes(targetBytes)}）`,
        };
    }
    return { done: false, ok: false, needMore: true };
}
function buildPass1Args(input) {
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
function buildPass2Args(input) {
    const { input: inputFile, output, videoKbps, audioKbps, hasAudio, passlogFile } = input;
    const a = [
        '-hide_banner', '-y', '-nostats',
        '-i', inputFile,
        '-c:v', 'libx264', '-preset', 'medium', '-pix_fmt', 'yuv420p',
        '-b:v', Math.round(videoKbps) + 'k',
        '-pass', '2', '-passlogfile', passlogFile,
    ];
    if (hasAudio && audioKbps)
        a.push('-c:a', 'aac', '-b:a', Math.round(audioKbps) + 'k');
    else
        a.push('-an');
    a.push('-movflags', '+faststart', '-progress', 'pipe:1', output);
    return a;
}
function buildSinglePassArgs(input) {
    const { input: inputFile, output, videoKbps, audioKbps, hasAudio } = input;
    const a = [
        '-hide_banner', '-y', '-nostats',
        '-i', inputFile,
        '-c:v', 'libx264', '-b:v', Math.round(videoKbps) + 'k',
        '-maxrate', Math.round(videoKbps * 1.5) + 'k',
        '-bufsize', Math.round(videoKbps * 2) + 'k',
        '-preset', 'medium', '-pix_fmt', 'yuv420p',
    ];
    if (hasAudio && audioKbps)
        a.push('-c:a', 'aac', '-b:a', Math.round(audioKbps) + 'k');
    else
        a.push('-an');
    a.push('-movflags', '+faststart', '-progress', 'pipe:1', output);
    return a;
}
const QUICK_TIERS = [
    { id: 'large', label: '大（原体积 80%）', ratio: 0.80 },
    { id: 'medium', label: '中（原体积 50%）', ratio: 0.50 },
    { id: 'small', label: '小（原体积 30%）', ratio: 0.30 },
    { id: 'tiny', label: '超小（原体积 15%）', ratio: 0.15 },
];
exports.QUICK_TIERS = QUICK_TIERS;
function tierTargetBytes(srcBytes, ratio) {
    const r = Number(ratio);
    const safe = Number.isFinite(r) && r > 0 ? Math.min(r, 1) : 1;
    const src = Number(srcBytes);
    if (!Number.isFinite(src) || src <= 0)
        return 1;
    const n = Math.floor(src * safe);
    return Number.isFinite(n) && n > 0 ? n : 1;
}
function fmtBytes(n) {
    if (n == null)
        return '-';
    const v0 = Number(n);
    if (!Number.isFinite(v0) || v0 < 0)
        return '-';
    if (v0 < 1024)
        return v0 + ' B';
    const units = ['KB', 'MB', 'GB', 'TB'];
    let v = v0, i = -1;
    do {
        v /= 1024;
        i++;
    } while (v >= 1024 && i < units.length - 1);
    return v.toFixed(v >= 100 ? 0 : 1) + ' ' + units[i];
}
