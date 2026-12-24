/* 主进程通用系统助手：命令执行（UTF-8/GBK）、PowerShell 封装、路径与跨盘搬运。 */
import { execFile } from 'child_process';
import type { ExecFileException, ExecFileOptions } from 'child_process';
import fs = require('fs');
import path = require('path');
import pathGuard = require('../lib/path-guard');

const fsp = fs.promises;
const { normalizePowerShell } = require('../lib/ps-path') as { normalizePowerShell(cmd: string): string };
const { sanitizeCmdError } = require('../lib/cmd-sanitize') as { sanitizeCmdError(err: unknown, args: string[]): Error };
const fsExists = require('../lib/fs-exists') as { lstatExists(p: typeof fs.promises, target: string): Promise<boolean> };
const tempNames = require('../lib/temp-names') as { isOwnTempName(name: string): boolean };

interface RunCmdOptions {
  timeout?: number;
  cwd?: string;
  encoding?: string;
  throwOnNonZero?: boolean;
  allowNonZero?: boolean;
}
interface RunCmdResult {
  stdout: string;
  stderr: string;
  code: number;
  timedOut: boolean;
}
interface CmdError extends Error {
  code?: string | number;
  timedOut?: boolean;
  stdout?: string;
  stderr?: string;
}
interface PsSoftResult {
  stdout: string;
  stderr: string;
  code: number;
  failed?: boolean;
  error?: string;
}
interface MoveResult {
  moved: boolean;
  copied: boolean;
  srcLeftBehind?: boolean;
}

function errorCode(err: unknown): string | number | undefined {
  if (err && typeof err === 'object' && 'code' in err) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === 'string' || typeof code === 'number') return code;
  }
  return undefined;
}
function errorLabel(err: unknown): string {
  const code = errorCode(err);
  if (code !== undefined) return String(code);
  if (err && typeof err === 'object' && 'message' in err) return String((err as { message?: unknown }).message || '');
  return String(err);
}
function errorText(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err) {
    return String((err as { message?: unknown }).message || '');
  }
  return String(err);
}

function runCmd(cmd: string, args: string[], opts: RunCmdOptions = {}): Promise<RunCmdResult> {
  function decodeRunOutput(enc: string, stdout: string | Buffer, stderr: string | Buffer): { stdout: string; stderr: string } {
    if (enc !== 'gbk') {
      return {
        stdout: typeof stdout === 'string' ? stdout : stdout.toString('utf8'),
        stderr: typeof stderr === 'string' ? stderr : stderr.toString('utf8'),
      };
    }
    const dec = new TextDecoder('gbk');
    return {
      stdout: dec.decode(typeof stdout === 'string' ? Buffer.from(stdout) : stdout),
      stderr: dec.decode(typeof stderr === 'string' ? Buffer.from(stderr) : stderr),
    };
  }

  function runCmdFailure(err: ExecFileException | null, args2: string[], code: number, timedOut: boolean, opts2: RunCmdOptions, out: { stdout: string; stderr: string }): CmdError | null {
    if (opts2.throwOnNonZero && err) {
      const e0 = sanitizeCmdError(err, args) as CmdError;
      if (timedOut) { e0.code = 'CMD_TIMEOUT'; e0.timedOut = true; }
      return e0;
    }
    if (code !== 0 && !opts2.allowNonZero) {
      const e2 = sanitizeCmdError(err, args) as CmdError;
      e2.stdout = out.stdout || '';
      e2.stderr = out.stderr || '';
      e2.code = timedOut ? 'CMD_TIMEOUT' : code;
      e2.timedOut = timedOut;
      return e2;
    }
    return null;
  }

  cmd = normalizePowerShell(cmd);
  const enc = opts.encoding || 'utf8';
  return new Promise((resolve, reject) => {
    const execOpts = {
      windowsHide: true,
      timeout: opts.timeout || 30000,
      maxBuffer: 32 * 1024 * 1024,
      cwd: opts.cwd,
      encoding: enc === 'gbk' ? 'buffer' : enc,
    } as ExecFileOptions;
    execFile(cmd, args, execOpts, (err: ExecFileException | null, stdout: string | Buffer, stderr: string | Buffer) => {
      const out = decodeRunOutput(enc, stdout, stderr);
      const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0;
      const timedOut = Boolean(err && (err.killed || err.signal === 'SIGTERM'));
      const failure = runCmdFailure(err, args, code, timedOut, opts, out);
      if (failure) { reject(failure); return; }
      resolve({ stdout: out.stdout || '', stderr: out.stderr || '', code, timedOut });
    });
  });
}
// Windows PowerShell 输出默认是 OEM 代码页（GBK），强制其以 UTF-8 输出，避免中文乱码
function ps(script: string, timeout = 30000, cwd?: string): Promise<RunCmdResult> {
  return runCmd('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; ' + script], { timeout, encoding: 'utf8', cwd });
}

async function psSoft(script: string, timeout = 30000): Promise<PsSoftResult> {
  try {
    return await ps(script, timeout);
  } catch (err) {
    return { stdout: '', stderr: '', code: -1, failed: true, error: errorText(err) };
  }
}
// 异步存在性判断：只有 ENOENT/ENOTDIR 算不存在，权限/占用错误必须抛出。
async function pathExists(p: string): Promise<boolean> { return fsExists.lstatExists(fsp, p); }

async function uniqueTarget(root: string, relName: string): Promise<string> {
  const base = pathGuard.resolveInside(root, relName);
  if (!(await pathExists(base))) return base;
  const dir = path.dirname(base);
  const ext = path.extname(base);
  const stem = path.basename(base, ext);
  for (let i = 1; i < 10000; i++) {
    const cand = path.join(dir, `${stem}(${i})${ext}`);
    if (!(await pathExists(cand))) return cand;
  }
  throw new Error('无法生成不重名的目标路径：' + relName);
}

async function moveFile(src: string, dst: string): Promise<MoveResult> {
  try {
    await fsp.rename(src, dst);
    return { moved: true, copied: false };
  } catch (err) {
    if (errorCode(err) === 'EXDEV') {
      const st = await fsp.stat(src);
      if (st.isDirectory()) {
        await fsp.cp(src, dst, { recursive: true, force: true });
        const dstSt = await fsp.stat(dst).catch(() => null);
        if (!dstSt || !dstSt.isDirectory()) {
          await fsp.rm(dst, { recursive: true, force: true }).catch(() => {});
          throw new Error('跨盘搬运失败：目录复制后目标不存在');
        }
        const rmErr = await fsp.rm(src, { recursive: true, force: true }).catch((e: unknown) => e);
        if (rmErr) console.warn('[fs] 跨盘搬运：目标已就位但源删除失败，源仍保留：' + src + '（' + errorLabel(rmErr) + '）');
        return { moved: true, copied: true, srcLeftBehind: Boolean(rmErr) };
      }
      await fsp.copyFile(src, dst);
      const dstSt = await fsp.stat(dst).catch(() => null);
      if (!dstSt || dstSt.size !== st.size) {
        // 复制不完整：删掉半成品，源保持不动，让调用方看到真实失败
        await fsp.rm(dst, { force: true }).catch(() => {});
        throw new Error('跨盘搬运失败：复制后大小不符（源 ' + st.size + ' / 目标 ' + (dstSt ? dstSt.size : 0) + '）');
      }
      const rmErr2 = await fsp.rm(src, { force: true }).catch((e: unknown) => e);
      if (rmErr2) console.warn('[fs] 跨盘搬运：目标已就位但源删除失败，源仍保留：' + src + '（' + errorLabel(rmErr2) + '）');
      return { moved: true, copied: true, srcLeftBehind: Boolean(rmErr2) };
    }
    throw err;
  }
}

function isOwnTempName(name: string): boolean { return tempNames.isOwnTempName(name); }

const PS_PATH_BATCH = 60;

export = {
  runCmd, ps, psSoft, pathExists, uniqueTarget, moveFile, isOwnTempName, PS_PATH_BATCH,
};