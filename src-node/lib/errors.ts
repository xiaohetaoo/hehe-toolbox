/* 结构化错误：稳定的错误码 + 友好说明 + 建议操作（TypeScript 源）。 */
export interface ErrorCodeSpec {
  code: string;
  advice: string;
}

export interface ErrorPayload {
  code: string;
  message: string;
  advice: string;
  detail: string;
  [key: string]: unknown;
}

interface ErrorLike {
  code?: unknown;
  errno?: unknown;
  message?: unknown;
  stack?: unknown;
  advice?: unknown;
}

export const CODES: Record<string, ErrorCodeSpec> = {
  DISK_FULL: { code: 'DISK_FULL', advice: '清理目标磁盘空间后重试，或换一个输出目录' },
  PERMISSION: { code: 'PERMISSION', advice: '换到有写入权限的目录，或以管理员身份运行' },
  FILE_LOCKED: { code: 'FILE_LOCKED', advice: '关闭正在占用该文件的程序后重试' },
  NOT_FOUND: { code: 'NOT_FOUND', advice: '确认文件仍然存在、路径未被移动' },
  INVALID_INPUT: { code: 'INVALID_INPUT', advice: '检查输入格式是否符合该工具要求' },
  ENGINE_MISSING: { code: 'ENGINE_MISSING', advice: '先到「FFmpeg 环境」或相应设置页安装所需引擎' },
  TOO_LARGE: { code: 'TOO_LARGE', advice: '目标体积过小，换更大的目标或缩短内容' },
  CANCELLED: { code: 'CANCELLED', advice: '任务已按你的操作停止' },
  UNKNOWN: { code: 'UNKNOWN', advice: '可展开技术详情用于排查' },
};

const ERRNO_MAP: Record<number, string> = {
  1: 'EPERM', 2: 'ENOENT', 5: 'EACCES', 13: 'EACCES', 16: 'EBUSY',
  28: 'ENOSPC', 32: 'EBUSY', 110: 'ETIMEDOUT',
  4058: 'ENOENT', 112: 'ENOSPC',
};

function asErrorLike(err: unknown): ErrorLike | null {
  return err && typeof err === 'object' ? err as ErrorLike : null;
}

function rawErrorCode(err: unknown): string {
  const rec = asErrorLike(err);
  const raw = (rec && rec.code) ? String(rec.code) : '';
  if (raw) return raw;
  if (!rec || !Number.isFinite(Number(rec.errno))) return '';
  return ERRNO_MAP[Math.abs(Number(rec.errno))] || '';
}

export function classify(err: unknown): ErrorCodeSpec {
  const raw = rawErrorCode(err);
  const rec = asErrorLike(err);
  const msg = String((rec && rec.message) || err || '');
  if (/ENOSPC/.test(raw) || /no space left/i.test(msg)) return CODES.DISK_FULL;
  if (/EACCES|EPERM/.test(raw) || /permission denied|拒绝访问/i.test(msg)) return CODES.PERMISSION;
  if (/EBUSY/.test(raw) || /resource busy|being used by another|正被占用/i.test(msg)) return CODES.FILE_LOCKED;
  if (/ENOENT/.test(raw) || /no such file|找不到/i.test(msg)) return CODES.NOT_FOUND;
  if (/已取消|ABORTED|cancel/i.test(msg)) return CODES.CANCELLED;
  if (/未找到 ffmpeg|未找到 ffprobe|未找到 7z/i.test(msg)) return CODES.ENGINE_MISSING;
  if (/目标体积|码率仅剩|无法压到目标/i.test(msg)) return CODES.TOO_LARGE;
  return CODES.UNKNOWN;
}

export function toPayload(err: unknown, extra: Record<string, unknown> = {}): ErrorPayload {
  const base = classify(err);
  const e = err instanceof Error ? err : null;
  const message = (e && e.message) || String(err || '未知错误');
  const rec = asErrorLike(err);
  const ownCode = (rec && typeof rec.code === 'string') ? rec.code : null;
  const code = (base.code === CODES.UNKNOWN.code && ownCode) ? ownCode : base.code;
  const ownAdvice = (rec && typeof rec.advice === 'string') ? rec.advice : null;
  return Object.assign({
    code,
    message,
    advice: ownAdvice || base.advice,
    detail: (e && e.stack) ? String(e.stack).split('\n').slice(0, 6).join('\n') : message,
  }, extra);
}

export function format(payload?: Partial<ErrorPayload> | null): string {
  const p = payload || {};
  let s = p.message || '操作失败';
  if (p.advice) s += '\n建议：' + p.advice;
  return s;
}