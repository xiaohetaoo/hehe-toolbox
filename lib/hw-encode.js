"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CQ_MAX = exports.CQ_MIN = exports.CQ_OFFSET = exports.HW_ENCODERS = void 0;
exports.cqFor = cqFor;
exports.pickVideoEncoder = pickVideoEncoder;
exports.hwQualityArgs = hwQualityArgs;
exports.familyOfEncoder = familyOfEncoder;
exports.listCandidates = listCandidates;
exports.probeEncoder = probeEncoder;
exports.detectEncoder = detectEncoder;
const cp = require("child_process");
const HW_ENCODERS = [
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
exports.HW_ENCODERS = HW_ENCODERS;
const CQ_OFFSET = 7;
exports.CQ_OFFSET = CQ_OFFSET;
const CQ_MIN = 18;
exports.CQ_MIN = CQ_MIN;
const CQ_MAX = 40;
exports.CQ_MAX = CQ_MAX;
const CQ_FALLBACK_CRF = 23;
function cqFor(crf) {
    const n = Number(crf);
    if (!Number.isFinite(n))
        return CQ_MIN > CQ_FALLBACK_CRF + CQ_OFFSET
            ? CQ_MIN : Math.min(CQ_MAX, CQ_FALLBACK_CRF + CQ_OFFSET);
    const v = Math.round(n) + CQ_OFFSET;
    if (v < CQ_MIN)
        return CQ_MIN;
    if (v > CQ_MAX)
        return CQ_MAX;
    return v;
}
function pickVideoEncoder(o) {
    const opts = o || {};
    const family = opts.codec === 'hevc' ? 'hevc' : 'h264';
    const cpu = { name: family === 'hevc' ? 'libx265' : 'libx264', hw: false, family: null };
    if (!opts.enabled || opts.forceCpu)
        return cpu;
    const probe = opts.probe || {};
    if (!probe.available)
        return cpu;
    const enc = (probe.encoders || {})[family];
    if (!enc)
        return cpu;
    return { name: enc, hw: true, family: probe.family || familyOfEncoder(enc) };
}
function hwQualityArgs(encoderId, crf) {
    const fam = HW_ENCODERS.find((e) => e.id === encoderId);
    if (!fam)
        return ['-cq', String(cqFor(crf))];
    return fam.qualityArgs(cqFor(crf));
}
function familyOfEncoder(encoder) {
    const s = String(encoder || '').toLowerCase();
    for (const f of HW_ENCODERS) {
        if (Object.values(f.encoders).includes(s))
            return f.id;
    }
    return null;
}
function listCandidates(encodersOutput) {
    const text = String(encodersOutput || '');
    const out = [];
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
function probeEncoder(ffmpeg, encoder, deps) {
    if (!ffmpeg || !encoder)
        return false;
    const spawnSync = (deps && deps.spawnSync) || cp.spawnSync;
    let r;
    try {
        r = spawnSync(ffmpeg, [
            '-hide_banner', '-loglevel', 'error', '-y',
            '-f', 'lavfi', '-i', 'color=black:s=256x144:r=10:d=0.2',
            '-c:v', encoder, '-f', 'null', '-',
        ], { windowsHide: true, timeout: 15000, encoding: 'utf8' });
    }
    catch (e) {
        return false;
    }
    if (!r || r.status !== 0)
        return false;
    const err = String(r.stderr || '');
    if (/Error while opening encoder|Cannot load|failed to open|not supported/i.test(err))
        return false;
    return true;
}
function groupEncodersByFamily(list) {
    const byFamily = new Map();
    for (const c of list) {
        const group = byFamily.get(c.id);
        if (!group)
            byFamily.set(c.id, [c]);
        else
            group.push(c);
    }
    return byFamily;
}
function probeEncoderFamily(group, ffmpeg, probeFn, probed) {
    const usable = {};
    let anyOk = false;
    for (const c of group) {
        const ok = probeFn(ffmpeg, c.encoder);
        probed.push({ encoder: c.encoder, codec: c.codec, usable: !!ok });
        if (ok) {
            usable[c.codec] = c.encoder;
            anyOk = true;
        }
    }
    return { usable, anyOk };
}
function skippedAfterFamily(familyId, byFamily) {
    const skipped = [];
    let reached = false;
    for (const f2 of HW_ENCODERS) {
        if (f2.id === familyId) {
            reached = true;
            continue;
        }
        if (!reached)
            continue;
        for (const c of (byFamily.get(f2.id) || []))
            skipped.push(c.encoder);
    }
    return skipped;
}
function detectEncoder(ffmpeg, candidates, deps) {
    const probeFn = (deps && deps.probeEncoder) || ((f, e) => probeEncoder(f, e));
    const list = Array.isArray(candidates) ? candidates : [];
    const probed = [];
    const byFamily = groupEncodersByFamily(list);
    for (const fam of HW_ENCODERS) {
        const group = byFamily.get(fam.id);
        if (!group || !group.length)
            continue;
        const { usable, anyOk } = probeEncoderFamily(group, ffmpeg, probeFn, probed);
        if (anyOk) {
            return { available: true, family: fam.id, name: fam.name, encoders: usable, probed, skipped: skippedAfterFamily(fam.id, byFamily) };
        }
    }
    return { available: false, family: null, name: null, encoders: {}, probed, skipped: [] };
}
