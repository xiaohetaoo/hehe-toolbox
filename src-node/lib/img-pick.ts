/* 图片压缩「该不该采用候选」判据（TypeScript 源）。 */
export function shouldKeepOriginal(origBytes: unknown, targetBytes: unknown): boolean {
  const o = Number(origBytes);
  const t = Number(targetBytes);
  if (!Number.isFinite(o) || o <= 0) return false;
  if (!Number.isFinite(t) || t <= 0) return false;
  return o <= t;
}

/**
 * smart 模式：在若干候选里挑一个「确实比原图小」的，否则返回 null。
 *
 * 候选按「体积从小到大」挑 —— smart 的目标是瘦身，同等画质档里
 * 优先给更小的结果。但**质量优先于体积**：调用方传进来的通常是
 * q80 与 q60 两个候选，若 q60 反而更大（罕见但不无可能，例如
 * 高频噪点图在低质量下反而膨胀），要选 q80。
 *
 * @param {Array<{bytes:number}>} candidates 候选列表（每项至少含 bytes）
 * @param {number} origBytes 原图字节数
 * @returns {object|null} 选中的候选；都不比原图小时返回 null
 */
export interface ImgCandidate { bytes: number; [key: string]: unknown }
export function chooseCandidate<T extends ImgCandidate>(candidates: T[] | null | undefined, origBytes: unknown): T | null {
  const o = Number(origBytes);
  if (!Number.isFinite(o) || o <= 0) return null;
  const list = Array.isArray(candidates) ? candidates : [];
  let best: T | null = null;
  for (const c of list) {
    if (!c) continue;
    const b = Number(c.bytes);
    if (!Number.isFinite(b) || b <= 0) continue;
    if (b >= o) continue;                 // 不小于原图：不要
    if (!best || b < Number(best.bytes)) best = c;
  }
  return best;
}

/**
 * 统一出口：给定原图与编码结果，决定最终写盘用哪一份。
 *
 * @param {object} p
 * @param {number} p.origBytes 原图字节数
 * @param {string} [p.mode] 压缩模式：target / smart / custom
 * @param {number} [p.targetBytes] target 模式的目标上限
 * @param {object} [p.candidate] 编码出来的候选（{bytes, dataUrl}）
 * @param {string} [p.origDataUrl] 原图的 dataUrl（保留原图时要用）
 * @param {boolean} [p.alreadyFits] 调用方已知原图达标
 * @returns {{useOriginal:boolean, alreadyFits:boolean, reason:string}}
 */
export interface DecideOutcomeInput { origBytes?: number; mode?: string; targetBytes?: number; candidate?: { bytes?: number; [key: string]: unknown } | null; origDataUrl?: string; alreadyFits?: boolean }
export interface DecideOutcome { useOriginal: boolean; alreadyFits: boolean; reason: string }
export function decideOutcome(p?: DecideOutcomeInput | null): DecideOutcome {
  const x = p || {};
  const orig = Number(x.origBytes);
  const mode = String(x.mode || '');
  const cand = x.candidate || null;
  const candBytes = cand ? Number(cand.bytes) : NaN;

  /* target 模式：先把「原图本来就达标」这条判掉 —— 此时不该有任何编码 */
  if (mode === 'target' && shouldKeepOriginal(orig, x.targetBytes)) {
    return { useOriginal: true, alreadyFits: true, reason: '源图已符合目标上限' };
  }
  if (x.alreadyFits) {
    return { useOriginal: true, alreadyFits: true, reason: '源图已符合目标上限' };
  }
  /* 没有候选（编码失败）：保留原图 */
  if (!cand || !Number.isFinite(candBytes) || candBytes <= 0) {
    return { useOriginal: true, alreadyFits: false, reason: '没有可用的编码结果' };
  }
  /* 候选不比原图小：保留原图。这条同时覆盖 target 压不下去、
   * smart 的两个候选都膨胀、以及 custom 选了极高质量的情况。 */
  if (Number.isFinite(orig) && orig > 0 && candBytes >= orig) {
    return { useOriginal: true, alreadyFits: false, reason: '编码结果不比原图小' };
  }
  return { useOriginal: false, alreadyFits: false, reason: '' };
}

/* 【顶层标识符必须带模块前缀】理由同 lib/run-token.js：经典脚本共享全局
 * 词法环境，`const API` / `const root` 这种通用名一旦撞上，后加载的整份
 * 脚本直接 SyntaxError、模块永久缺失。 */
