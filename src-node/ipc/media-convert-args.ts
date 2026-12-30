/* 音视频转换参数组装（从 ipc/media-ffmpeg.ts 拆出的纯逻辑，依赖由调用方注入）。 */

interface EncodeArgs { args: string[]; hw: boolean; encoder: string; family: string | null }
interface ConvertOpts {
  ss?: unknown; to?: unknown; fps?: unknown; gifWidth?: unknown;
  format?: string; mute?: unknown; acodec?: string; vcodec?: string;
  crf?: unknown; scale?: unknown;
  [k: string]: unknown;
}
export interface ConvertArgsDeps {
  parseTimeSpec: (v: unknown, label: string) => number;
  crfOrDefault: (v: unknown, fallback: number) => number;
  videoEncodeArgs: (o: { vcodec?: string; crf?: unknown; preset?: string }) => Promise<EncodeArgs>;
}

export function createConvertArgs(deps: ConvertArgsDeps) {
  const { parseTimeSpec, crfOrDefault, videoEncodeArgs } = deps;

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
  function appendConvertScaleFps(args: string[], opts: ConvertOpts): void {
    const t = Number(opts.scale);
    if (opts.scale && Number.isFinite(t) && t > 0) args.push('-vf', `scale=w='min(${t},iw)':h='min(${t},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`);
    if (opts.fps) args.push('-r', String(opts.fps));
  }
  async function appendConvertVideoArgs(args: string[], opts: ConvertOpts, isAudioOut: boolean): Promise<EncodeArgs | null> {
    let enc: EncodeArgs | null = null;
    if (!isAudioOut) {
      if (opts.vcodec === 'copy') args.push('-c:v', 'copy');
      else if (opts.format === 'webm') {
        args.push('-c:v', 'libvpx-vp9', '-crf', String(crfOrDefault(opts.crf, 34)), '-b:v', '0', '-row-mt', '1');
        appendConvertScaleFps(args, opts);
      } else if (opts.format === 'gif') { args.push('-an', '-vf', `fps=${opts.fps || 12},scale=${opts.gifWidth}:-2:flags=lanczos`); }
      else {
        enc = await videoEncodeArgs({ vcodec: opts.vcodec, crf: opts.crf, preset: 'veryfast' });
        args.push(...enc.args);
        appendConvertScaleFps(args, opts);
      }
      if (opts.format === 'mp4') args.push('-movflags', '+faststart');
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

  return { normalizeConvertOpts, buildConvertArgs };
}