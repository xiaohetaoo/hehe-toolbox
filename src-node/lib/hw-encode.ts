import cp = require('child_process');

export interface HwEncoderDef {
  id: string;
  name: string;
  encoders: Record<string, string>;
  qualityArgs: (q: number) => string[];
}

export interface EncoderCandidate {
  id: string;
  name: string;
  encoder: string;
  codec: string;
}

export interface HwProbe {
  available?: boolean;
  family?: string | null;
  encoders?: Record<string, string>;
}

const HW_ENCODERS: HwEncoderDef[] = [
  {
    id: 'nvenc',
    name: 'NVIDIA NVENC',
    encoders: { h264: 'h264_nvenc', hevc: 'hevc_nvenc', av1: 'av1_nvenc' },
    qualityArgs: (cq) => ['-preset', 'p5', '-rc', 'vbr', '-cq', String(cq), '-b:v', '0'],
  },
  {
    id: 'qsv',
    name: 'Intel Quick Sync',
    encoders: { h264: 'h264_qsv', hevc: 'hevc_qsv', av1: 'av1_qsv' },
    qualityArgs: (q) => ['-preset', 'veryfast', '-global_quality', String(q)],
  },
  {
    id: 'amf',
    name: 'AMD AMF',
    encoders: { h264: 'h264_amf', hevc: 'hevc_amf', av1: 'av1_amf' },
    qualityArgs: (q) => ['-quality', 'balanced', '-rc', 'cqp', '-qp_i', String(q), '-qp_p', String(q)],
  },
];

const CQ_OFFSET = 7;
const CQ_MIN = 18;
const CQ_MAX = 40;
const CQ_FALLBACK_CRF = 23;

export function cqFor(crf: unknown): number {
  const n = Number(crf);
  if (!Number.isFinite(n)) return CQ_MIN > CQ_FALLBACK_CRF + CQ_OFFSET
    ? CQ_MIN : Math.min(CQ_MAX, CQ_FALLBACK_CRF + CQ_OFFSET);
  const v = Math.round(n) + CQ_OFFSET;
  if (v < CQ_MIN) return CQ_MIN;
  if (v > CQ_MAX) return CQ_MAX;
  return v;
}

export function pickVideoEncoder(o?: { enabled?: boolean; probe?: HwProbe | null; codec?: string; forceCpu?: boolean } | null): { name: string; hw: boolean; family: string | null } {
  const opts = o || {};
  const family = opts.codec === 'hevc' ? 'hevc' : 'h264';
  const cpu = { name: family === 'hevc' ? 'libx265' : 'libx264', hw: false, family: null };
  if (!opts.enabled || opts.forceCpu) return cpu;
  const probe = opts.probe || {};
  if (!probe.available) return cpu;
  const enc = (probe.encoders || {})[family];
  if (!enc) return cpu;
  return { name: enc, hw: true, family: probe.family || familyOfEncoder(enc) };
}

export function hwQualityArgs(encoderId: unknown, crf: unknown): string[] {
  const fam = HW_ENCODERS.find((e) => e.id === encoderId);
  if (!fam) return ['-cq', String(cqFor(crf))];
  return fam.qualityArgs(cqFor(crf));
}

export function familyOfEncoder(encoder: unknown): string | null {
  const s = String(encoder || '').toLowerCase();
  for (const f of HW_ENCODERS) {
    if (Object.values(f.encoders).includes(s)) return f.id;
  }
  return null;
}

export function listCandidates(encodersOutput: unknown): EncoderCandidate[] {
  const text = String(encodersOutput || '');
  const out: EncoderCandidate[] = [];
  for (const fam of HW_ENCODERS) {
    for (const codec of ['h264', 'hevc', 'av1']) {
      const enc = fam.encoders[codec];
      if (new RegExp('\\b' + enc + '\\b').test(text)) {
        out.push({ id: fam.id, name: fam.name, encoder: enc, codec });
      }
    }
  }
  return out;
}

interface SpawnSyncResultLike {
  status?: number | null;
  stderr?: unknown;
}

interface ProbeDeps {
  spawnSync?: (command: string, args: readonly string[], options: { windowsHide: boolean; timeout: number; encoding: string }) => SpawnSyncResultLike | null | undefined;
}

export function probeEncoder(ffmpeg: string, encoder: string, deps?: ProbeDeps | null): boolean {
  if (!ffmpeg || !encoder) return false;
  const spawnSync = (deps && deps.spawnSync) || (cp.spawnSync as unknown as NonNullable<ProbeDeps['spawnSync']>);
  let r: SpawnSyncResultLike | null | undefined;
  try {
    r = spawnSync(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'color=black:s=256x144:r=10:d=0.2',
      '-c:v', encoder, '-f', 'null', '-',
    ], { windowsHide: true, timeout: 15000, encoding: 'utf8' });
  } catch (e) {
    return false;
  }
  if (!r || r.status !== 0) return false;
  const err = String(r.stderr || '');
  if (/Error while opening encoder|Cannot load|failed to open|not supported/i.test(err)) return false;
  return true;
}

function groupEncodersByFamily(list: EncoderCandidate[]): Map<string, EncoderCandidate[]> {
  const byFamily = new Map<string, EncoderCandidate[]>();
  for (const c of list) {
    const group = byFamily.get(c.id);
    if (!group) byFamily.set(c.id, [c]);
    else group.push(c);
  }
  return byFamily;
}

function probeEncoderFamily(
  group: EncoderCandidate[],
  ffmpeg: string,
  probeFn: (ffmpeg: string, encoder: string) => boolean,
  probed: Array<{ encoder: string; codec: string; usable: boolean }>,
): { usable: Record<string, string>; anyOk: boolean } {
  const usable: Record<string, string> = {};
  let anyOk = false;
  for (const c of group) {
    const ok = probeFn(ffmpeg, c.encoder);
    probed.push({ encoder: c.encoder, codec: c.codec, usable: !!ok });
    if (ok) { usable[c.codec] = c.encoder; anyOk = true; }
  }
  return { usable, anyOk };
}

function skippedAfterFamily(familyId: string, byFamily: Map<string, EncoderCandidate[]>): string[] {
  const skipped: string[] = [];
  let reached = false;
  for (const f2 of HW_ENCODERS) {
    if (f2.id === familyId) { reached = true; continue; }
    if (!reached) continue;
    for (const c of (byFamily.get(f2.id) || [])) skipped.push(c.encoder);
  }
  return skipped;
}

export function detectEncoder(
  ffmpeg: string,
  candidates: unknown,
  deps?: { probeEncoder?: (f: string, e: string) => boolean } | null,
): { available: boolean; family: string | null; name: string | null; encoders: Record<string, string>; probed: Array<{ encoder: string; codec: string; usable: boolean }>; skipped: string[] } {
  const probeFn = (deps && deps.probeEncoder) || ((f: string, e: string) => probeEncoder(f, e));
  const list: EncoderCandidate[] = Array.isArray(candidates) ? candidates as EncoderCandidate[] : [];
  const probed: Array<{ encoder: string; codec: string; usable: boolean }> = [];
  const byFamily = groupEncodersByFamily(list);
  for (const fam of HW_ENCODERS) {
    const group = byFamily.get(fam.id);
    if (!group || !group.length) continue;
    const { usable, anyOk } = probeEncoderFamily(group, ffmpeg, probeFn, probed);
    if (anyOk) {
      return { available: true, family: fam.id, name: fam.name, encoders: usable, probed, skipped: skippedAfterFamily(fam.id, byFamily) };
    }
  }
  return { available: false, family: null, name: null, encoders: {}, probed, skipped: [] };
}

export { HW_ENCODERS, CQ_OFFSET, CQ_MIN, CQ_MAX };