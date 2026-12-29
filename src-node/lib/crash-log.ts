import fs = require('fs');
import path = require('path');
import os = require('os');

const MAX_LOG_BYTES = 256 * 1024;
const MAX_KEEP = 5;

export interface RedactOpts {
  user?: string;
  tempDir?: string;
}

export function redact(text: unknown, opts?: RedactOpts | null): string {
  const o = opts || {};
  let s = String(text == null ? '' : text);
  const user = o.user || (() => { try { return os.userInfo().username; } catch (e) { return ''; } })();
  if (user) {
    const esc = user.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    s = s.replace(new RegExp('([\\\\/])' + esc + '(?=[\\\\/]|$)', 'g'), '$1<user>');
  }
  if (o.tempDir) {
    const t = String(o.tempDir).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    s = s.replace(new RegExp(t, 'g'), '<tmp>');
  }
  return s;
}

export function describe(err: unknown, opts?: { maxStack?: number } | null): { message: string; stack: string; code: string } {
  const o = opts || {};
  const maxStack = o.maxStack || 20;
  if (err == null) return { message: '(null)', stack: '', code: '' };

  if (!(err instanceof Error)) {
    let text: string;
    try { text = typeof err === 'object' ? JSON.stringify(err) as string : String(err); }
    catch (e) { text = Object.prototype.toString.call(err); }
    return { message: text, stack: '', code: '' };
  }

  const stack = String(err.stack || '')
    .split('\n')
    .slice(0, maxStack)
    .join('\n');
  /** @type {Error & { code?: string; errno?: number | string }} */
  const e = err as Error & { code?: string; errno?: number | string };
  return {
    message: String(err.message || err.name || 'Error'),
    stack: stack,
    code: String(e.code || e.errno || ''),
  };
}

export function formatEntry(kind: string, payload?: { err?: unknown; where?: string; detail?: unknown } | null, opts?: RedactOpts & { maxStack?: number } | null): string {
  const o = opts || {};
  const d = describe(payload && payload.err, o);
  const lines: string[] = [];
  lines.push('===== ' + new Date().toISOString() + '  ' + kind + ' =====');
  if (payload && payload.where) lines.push('where: ' + payload.where);
  if (d.code) lines.push('code: ' + d.code);
  lines.push('message: ' + d.message);
  if (payload && payload.detail) lines.push('detail: ' + payload.detail);
  if (d.stack) {
    lines.push('stack:');
    lines.push(d.stack);
  }
  return redact(lines.join('\n'), o) + '\n';
}

export function describeGone(reason: unknown, exitCode?: number | null): string {
  const map: Record<string, string> = {
    'crashed': '渲染进程崩溃（通常是内存不足或图形驱动问题）',
    'oom': '渲染进程因内存不足被终止',
    'killed': '渲染进程被外部终止（任务管理器 / 安全软件）',
    'launch-failed': '渲染进程启动失败',
    'integrity-failure': '渲染进程代码完整性校验失败（asar 可能被改动）',
  };
  const base = map[String(reason)] || ('渲染进程异常结束：' + String(reason));
  return base + (exitCode != null && exitCode !== 0 ? '（exitCode=' + exitCode + '）' : '');
}

export function markerPath(dir: string): string { return path.join(dir, 'session.lock'); }
export function logPath(dir: string): string { return path.join(dir, 'crash.log'); }

export function readMarker(dir: string): Record<string, unknown> | null {
  try {
    const raw = fs.readFileSync(markerPath(dir), 'utf8');
    const info: unknown = JSON.parse(raw);
    return (info && typeof info === 'object') ? info as Record<string, unknown> : null;
  } catch (e) { return null; }
}

export function writeMarker(dir: string, info?: unknown): boolean {
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(markerPath(dir), JSON.stringify(info || {}), 'utf8');
    return true;
  } catch (e) { return false; }
}

export function clearMarker(dir: string): boolean {
  try { fs.rmSync(markerPath(dir), { force: true }); return true; }
  catch (e) { return false; }
}

export function append(dir: string, text: string, opts?: { maxBytes?: number; keepMax?: number } | null): boolean {
  const o = opts || {};
  const maxBytes = (typeof o.maxBytes === 'number' && o.maxBytes > 0) ? o.maxBytes : MAX_LOG_BYTES;
  const keepMax = (typeof o.keepMax === 'number' && o.keepMax > 0) ? o.keepMax : MAX_KEEP;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const file = logPath(dir);
    try {
      const st = fs.statSync(file);
      if (st.size > maxBytes) rotate(dir, keepMax);
    } catch (e) {}
    fs.appendFileSync(file, text, 'utf8');
    return true;
  } catch (e) { return false; }
}

export function rotate(dir: string, keepMax?: number): void {
  const keep = (typeof keepMax === 'number' && keepMax > 0) ? keepMax : MAX_KEEP;
  try {
    for (let i = keep; i >= 1; i--) {
      const from = path.join(dir, i === 1 ? 'crash.log' : 'crash.' + (i - 1) + '.log');
      const to = path.join(dir, 'crash.' + i + '.log');
      try {
        if (fs.existsSync(from)) fs.renameSync(from, to);
      } catch (e) {}
    }
  } catch (e) {}
}

export interface CrashLogInfo {
  name: string;
  path: string;
  size: number;
  mtime: number;
}

export function listLogs(dir: string): CrashLogInfo[] {
  const out: CrashLogInfo[] = [];
  try {
    for (const name of fs.readdirSync(dir)) {
      if (!/^crash(\.\d+)?\.log$/.test(name)) continue;
      const full = path.join(dir, name);
      let size = 0, mtime = 0;
      try { const st = fs.statSync(full); size = st.size; mtime = st.mtimeMs; } catch (e) { continue; }
      out.push({ name: name, path: full, size: size, mtime: mtime });
    }
  } catch (e) { return []; }
  return out.sort((a, b) => b.mtime - a.mtime);
}

export function tail(dir: string, maxBytes?: number): { text: string; file: string | null; truncated?: boolean; error?: string } {
  const limit = maxBytes || 16 * 1024;
  const logs = listLogs(dir);
  if (!logs.length) return { text: '', file: null };
  const newest = logs[0];
  try {
    const st = fs.statSync(newest.path);
    const start = Math.max(0, st.size - limit);
    const fd = fs.openSync(newest.path, 'r');
    try {
      const buf = Buffer.alloc(Math.min(limit, st.size));
      fs.readSync(fd, buf, 0, buf.length, start);
      return {
        text: decodeFromByteBoundary(buf, start > 0),
        file: newest.path,
        truncated: start > 0,
      };
    } finally { fs.closeSync(fd); }
  } catch (e) {
    return { text: '', file: newest.path, error: String((e && (e as { message?: string }).message) || e) };
  }
}

export function decodeFromByteBoundary(buf: Buffer, mayStartMidChar: boolean): string {
  if (!mayStartMidChar || buf.length === 0) return buf.toString('utf8');
  let i = 0;
  while (i < buf.length && i < 3 && (buf[i] & 0xC0) === 0x80) i++;
  return buf.subarray(i).toString('utf8');
}

export { MAX_LOG_BYTES, MAX_KEEP };