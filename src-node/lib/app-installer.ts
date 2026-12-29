import fs = require('fs');
import path = require('path');
import os = require('os');
import https = require('https');
import crypto = require('crypto');
import { spawn } from 'child_process';
import { URL } from 'url';
import type { Readable } from 'stream';

export interface DirectInstallSpec {
  version: string;
  url: string;
  sha256: string;
  size: number;
  fileName: string;
  interactive?: boolean;
}

export interface HttpResponseLike extends Readable {
  statusCode?: number;
  headers: Record<string, string | string[] | undefined>;
}

export interface PendingHttpRequest {
  cancel: () => void;
}

export type RequestFn = (
  url: URL,
  onResponse: (res: HttpResponseLike) => void,
  onError: (err: Error) => void,
) => PendingHttpRequest;

export type SpawnFn = (
  file: string,
  args: string[],
  options: { detached: boolean; stdio: 'ignore'; shell: false; windowsHide: boolean },
) => Promise<void>;

export interface ProgressEvent {
  phase: string;
  appId?: string;
  percent?: number;
  received?: number;
  total?: number;
  version?: string;
  fileName?: string;
  message?: string;
}

export interface InstallOptions {
  emit?: (ev: ProgressEvent) => void;
  requestFn?: RequestFn;
  spawnFn?: SpawnFn;
  tempRoot?: string;
  now?: () => number;
}

export interface DirectInstallResult {
  ok: boolean;
  cancelled?: boolean;
  installerLaunched?: boolean;
  interactive?: boolean;
  fileName?: string;
  version?: string;
  size?: number;
  error?: string;
}

export const ALLOWED_DOWNLOAD_HOSTS: readonly string[] = Object.freeze([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'freefilesync.org',
  'www.freefilesync.org',
]);

const MAX_REDIRECTS = 5;
const MAX_INSTALLER_SIZE = 4 * 1024 * 1024 * 1024;
const PROGRESS_INTERVAL_MS = 250;
const TEMP_PREFIX = 'hehe-installer-';
const TEMP_KEEP_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 30000;

class CancelledError extends Error {
  constructor(message = 'cancelled') { super(message); this.name = 'CancelledError'; }
}

interface ActiveState {
  cancelled: boolean;
  currentRes: HttpResponseLike | null;
  cancelRequest: (() => void) | null;
}

const ACTIVE = new Map<string, ActiveState>();

export function isAllowedDownloadHost(hostname: unknown): boolean {
  const host = String(hostname || '').toLowerCase();
  return ALLOWED_DOWNLOAD_HOSTS.indexOf(host) >= 0;
}

function validateSpecFields(src: Record<string, unknown>): Omit<DirectInstallSpec, 'url'> {
  const version = String(src.version || '').trim();
  const fileName = String(src.fileName || '').trim();
  const sha256 = String(src.sha256 || '').trim().toLowerCase();
  const size = Number(src.size);
  if (!version) throw new Error('缺少安装包版本号');
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.(exe|msi)$/i.test(fileName)) {
    throw new Error('安装包文件名不合法，只支持 .exe 或 .msi');
  }
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error('安装包缺少有效的 SHA-256 校验值');
  if (!Number.isInteger(size) || size <= 0 || size > MAX_INSTALLER_SIZE) {
    throw new Error('安装包体积登记不合法');
  }
  return { version, fileName, sha256, size, interactive: src.interactive === true };
}

function validateDownloadUrl(rawUrl: unknown): string {
  let parsed: URL;
  try { parsed = new URL(String(rawUrl || '')); } catch (e) { throw new Error('安装包下载地址不合法'); }
  if (parsed.protocol !== 'https:') throw new Error('安装包只允许通过 HTTPS 下载');
  if (parsed.port && parsed.port !== '443') throw new Error('安装包下载地址不能使用自定义端口');
  if (!isAllowedDownloadHost(parsed.hostname)) throw new Error('安装包下载地址不在官方域名白名单内');
  return parsed.toString();
}

export function validateDirectSpec(raw: unknown): DirectInstallSpec {
  if (!raw || typeof raw !== 'object') throw new Error('缺少官方安装包信息');
  const src = raw as Record<string, unknown>;
  const fields = validateSpecFields(src);
  return { ...fields, url: validateDownloadUrl(src.url) };
}

export function resolveRedirectUrl(currentUrl: string, location: string): string {
  if (!location || typeof location !== 'string') throw new Error('下载服务器返回了无效的重定向地址');
  let next: URL;
  try { next = new URL(location, currentUrl); } catch (e) { throw new Error('下载服务器返回了无法解析的重定向地址'); }
  if (next.protocol !== 'https:') throw new Error('重定向后的下载地址不是 HTTPS，已拒绝');
  if (next.port && next.port !== '443') throw new Error('重定向后的下载地址使用了非标准端口，已拒绝');
  if (!isAllowedDownloadHost(next.hostname)) throw new Error('下载被重定向到非官方域名（' + next.hostname + '），已拒绝');
  return next.toString();
}

function headerText(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] || '';
  return value || '';
}

function defaultRequest(
  url: URL,
  onResponse: (res: HttpResponseLike) => void,
  onError: (err: Error) => void,
): PendingHttpRequest {
  let resRef: HttpResponseLike | null = null;
  const req = https.get(url, {
    headers: { 'User-Agent': 'hehe-toolbox-installer', 'Accept-Encoding': 'identity' },
  }, (res) => {
    resRef = res as unknown as HttpResponseLike;
    onResponse(resRef);
  });
  req.setTimeout(TIMEOUT_MS, () => {
    req.destroy(new Error('下载超时，请检查网络后重试'));
  });
  req.on('error', (err: Error) => {
    if (resRef) resRef.destroy(err);
    else onError(err);
  });
  return {
    cancel: () => {
      const err = new CancelledError('cancelled');
      if (resRef) resRef.destroy(err);
      req.destroy(err);
    },
  };
}

function requestOnce(
  url: URL,
  requestFn: RequestFn,
  state: ActiveState,
): Promise<HttpResponseLike> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const handle = requestFn(
      url,
      (res) => {
        if (settled) { res.destroy(); return; }
        settled = true;
        state.currentRes = res;
        resolve(res);
      },
      (err) => {
        if (settled) return;
        settled = true;
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
    state.cancelRequest = handle && typeof handle.cancel === 'function' ? handle.cancel : null;
  });
}

function friendlyNetworkError(err: unknown): Error {
  if (err instanceof CancelledError) return err;
  const e = err as { code?: string; message?: string } | null;
  const code = e && e.code ? String(e.code) : '';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return new Error('无法连接下载服务器，请检查网络后重试');
  if (code === 'ETIMEDOUT' || code === 'ESOCKETTIMEDOUT') return new Error('下载超时，请检查网络后重试');
  if (code === 'ECONNRESET') return new Error('下载连接被中断，请重试');
  return err instanceof Error ? err : new Error(String(err));
}

function emitProgress(opts: InstallOptions, ev: ProgressEvent): void {
  if (typeof opts.emit !== 'function') return;
  try { opts.emit(ev); } catch (e) { /* 窗口关闭或监听器异常不影响下载 */ }
}

function writeChunk(
  ws: fs.WriteStream,
  res: HttpResponseLike,
  chunk: Buffer,
  state: ActiveState,
): boolean {
  if (state.cancelled) return false;
  if (!ws.write(chunk)) {
    res.pause();
    ws.once('drain', () => { res.resume(); });
  }
  return true;
}

function streamToFile(
  res: HttpResponseLike,
  partPath: string,
  spec: DirectInstallSpec,
  appId: string,
  state: ActiveState,
  opts: InstallOptions,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const ws = fs.createWriteStream(partPath, { flags: 'w' });
    let received = 0;
    let settled = false;
    let lastEmit = 0;
    let wsClosed = false;
    ws.once('close', () => { wsClosed = true; });
    const fail = (err: unknown): void => {
      if (settled) return;
      settled = true;
      const rejectNow = (): void => { reject(friendlyNetworkError(err)); };
      try { ws.destroy(); } catch (e) { /* ignore */ }
      try { res.destroy(); } catch (e) { /* ignore */ }
      /* Windows 上文件句柄关闭前删目录会 EPERM，必须等写入流真正关闭再交出失败结果 */
      if (wsClosed || ws.closed) rejectNow();
      else {
        ws.once('close', rejectNow);
        setTimeout(rejectNow, 1500);
      }
    };
    ws.on('error', fail);
    res.on('error', fail);
    res.on('data', (chunk: Buffer | string) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (state.cancelled) { fail(new CancelledError('cancelled')); return; }
      received += buf.length;
      if (received > spec.size) {
        try { res.destroy(); } catch (e) { /* ignore */ }
        fail(new Error('安装包大小超过登记值，已停止下载'));
        return;
      }
      if (!writeChunk(ws, res, buf, state)) { fail(new CancelledError('cancelled')); return; }
      const now = Date.now();
      if (now - lastEmit >= PROGRESS_INTERVAL_MS || received === spec.size) {
        lastEmit = now;
        emitProgress(opts, {
          phase: 'downloading', appId, received, total: spec.size,
          percent: Math.min(100, Math.round((received / spec.size) * 100)),
          version: spec.version, fileName: spec.fileName,
        });
      }
    });
    res.on('end', () => {
      if (settled) return;
      if (state.cancelled) { fail(new CancelledError('cancelled')); return; }
      if (received !== spec.size) {
        fail(new Error('安装包大小与登记值不一致，已停止安装'));
        return;
      }
      ws.end(() => {
        if (settled) return;
        settled = true;
        resolve();
      });
    });
    res.on('aborted', () => fail(new Error('下载连接被中断，请重试')));
  });
}

async function requestWithCancel(rawUrl: string, requestFn: RequestFn, state: ActiveState): Promise<HttpResponseLike> {
  try {
    return await requestOnce(new URL(rawUrl), requestFn, state);
  } catch (e) {
    if (state.cancelled) throw new CancelledError('cancelled');
    throw friendlyNetworkError(e);
  }
}

function nextRedirectTarget(current: string, location: string, redirects: number): string {
  if (!location) throw new Error('下载服务器返回了空的重定向地址');
  if (redirects === MAX_REDIRECTS) throw new Error('下载重定向次数过多，已停止');
  return resolveRedirectUrl(current, location);
}

function assertDownloadableResponse(res: HttpResponseLike, status: number, spec: DirectInstallSpec): void {
  if (status !== 200) {
    res.resume();
    throw new Error('下载失败（服务器返回 HTTP ' + (status || '未知') + '）');
  }
  const lenText = headerText(res.headers && res.headers['content-length']);
  if (!lenText) return;
  const len = Number(lenText);
  if (Number.isFinite(len) && len !== spec.size) {
    res.destroy();
    throw new Error('安装包大小与登记值不一致，可能已更新或被替换，已停止安装');
  }
}

async function fetchVerifiedSpec(
  spec: DirectInstallSpec,
  partPath: string,
  appId: string,
  state: ActiveState,
  opts: InstallOptions,
): Promise<void> {
  const requestFn = opts.requestFn || defaultRequest;
  let current = spec.url;
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    if (state.cancelled) throw new CancelledError('cancelled');
    emitProgress(opts, { phase: 'connecting', appId, version: spec.version, fileName: spec.fileName });
    const res = await requestWithCancel(current, requestFn, state);
    const status = Number(res.statusCode || 0);
    if (status >= 300 && status < 400) {
      const loc = headerText(res.headers && res.headers.location);
      res.resume();
      current = nextRedirectTarget(current, loc, redirects);
      state.currentRes = null;
      continue;
    }
    assertDownloadableResponse(res, status, spec);
    await streamToFile(res, partPath, spec, appId, state, opts);
    return;
  }
  throw new Error('下载重定向次数过多，已停止');
}

function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const rs = fs.createReadStream(filePath);
    rs.on('error', reject);
    rs.on('data', (chunk: Buffer | string) => hash.update(chunk));
    rs.on('end', () => resolve(hash.digest('hex')));
  });
}

function removeDirSafe(dir: string): void {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 2 }); } catch (e) { /* ignore */ }
}

export function cleanupOldInstallers(tempRoot?: string, nowMs?: number): number {
  const root = tempRoot || os.tmpdir();
  const now = typeof nowMs === 'number' ? nowMs : Date.now();
  let removed = 0;
  let entries: fs.Dirent[] = [];
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch (e) { return 0; }
  for (const ent of entries) {
    if (!ent.isDirectory() || !ent.name.startsWith(TEMP_PREFIX)) continue;
    const full = path.join(root, ent.name);
    try {
      const st = fs.statSync(full);
      if (now - st.mtimeMs > TEMP_KEEP_MS) {
        fs.rmSync(full, { recursive: true, force: true });
        removed++;
      }
    } catch (e) { /* 目录可能正被其他进程使用，跳过 */ }
  }
  return removed;
}

function defaultSpawn(
  file: string,
  args: string[],
  options: { detached: boolean; stdio: 'ignore'; shell: false; windowsHide: boolean },
): Promise<void> {
  return new Promise((resolve, reject) => {
    let done = false;
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(file, args, options);
    } catch (e) {
      reject(e instanceof Error ? e : new Error(String(e)));
      return;
    }
    child.once('error', (err: Error) => {
      if (done) return;
      done = true;
      reject(err);
    });
    child.once('spawn', () => {
      if (done) return;
      done = true;
      try { child.unref(); } catch (e) { /* ignore */ }
      resolve();
    });
  });
}

function cancelState(state: ActiveState): void {
  state.cancelled = true;
  const res = state.currentRes;
  const reqCancel = state.cancelRequest;
  state.currentRes = null;
  state.cancelRequest = null;
  try { if (res) res.destroy(new CancelledError('cancelled')); } catch (e) { /* ignore */ }
  try { if (reqCancel) reqCancel(); } catch (e) { /* ignore */ }
}

export function cancelOfficial(appId: unknown): boolean {
  const key = String(appId || '');
  const state = ACTIVE.get(key);
  if (!state) return false;
  cancelState(state);
  return true;
}

function resultError(error: unknown): DirectInstallResult {
  if (error instanceof CancelledError) return { ok: false, cancelled: true, error: '已取消下载' };
  return { ok: false, error: error instanceof Error ? error.message : String(error) };
}

export async function installFromOfficial(
  appIdRaw: unknown,
  rawSpec: unknown,
  opts: InstallOptions = {},
): Promise<DirectInstallResult> {
  const appId = String(appIdRaw || '');
  if (!appId) return { ok: false, error: '缺少软件标识' };
  if (ACTIVE.has(appId)) return { ok: false, error: '这个软件正在下载或安装，请稍候' };
  let spec: DirectInstallSpec;
  try { spec = validateDirectSpec(rawSpec); } catch (e) { return resultError(e); }
  const state: ActiveState = { cancelled: false, currentRes: null, cancelRequest: null };
  ACTIVE.set(appId, state);
  const tempRoot = opts.tempRoot || os.tmpdir();
  let dir = '';
  try {
    cleanupOldInstallers(tempRoot, typeof opts.now === 'function' ? opts.now() : Date.now());
    dir = fs.mkdtempSync(path.join(tempRoot, TEMP_PREFIX + appId + '-'));
    const partPath = path.join(dir, spec.fileName + '.part');
    const finalPath = path.join(dir, spec.fileName);
    emitProgress(opts, {
      phase: 'connecting', appId, version: spec.version,
      fileName: spec.fileName, percent: 0, received: 0, total: spec.size,
    });
    await fetchVerifiedSpec(spec, partPath, appId, state, opts);
    if (state.cancelled) throw new CancelledError('cancelled');
    emitProgress(opts, {
      phase: 'verifying', appId, version: spec.version, fileName: spec.fileName,
      percent: 100, received: spec.size, total: spec.size,
      message: '正在校验安装包完整性',
    });
    const actualHash = await sha256File(partPath);
    if (actualHash !== spec.sha256) {
      throw new Error('安装包校验失败（SHA-256 不一致），已停止，不会运行该文件');
    }
    fs.renameSync(partPath, finalPath);
    emitProgress(opts, {
      phase: 'launching', appId, version: spec.version, fileName: spec.fileName,
      message: spec.interactive ? '校验通过，正在打开安装向导' : '校验通过，正在启动安装程序',
    });
    const spawnFn = opts.spawnFn || defaultSpawn;
    await spawnFn(finalPath, [], { detached: true, stdio: 'ignore', shell: false, windowsHide: false });
    emitProgress(opts, {
      phase: 'installer-opened', appId, version: spec.version, fileName: spec.fileName,
      message: '安装向导已打开，请完成安装后回来重新检测',
    });
    return {
      ok: true, installerLaunched: true, interactive: spec.interactive !== false,
      fileName: spec.fileName, version: spec.version, size: spec.size,
    };
  } catch (e) {
    if (dir) removeDirSafe(dir);
    if (state.cancelled) return { ok: false, cancelled: true, error: '已取消下载' };
    return resultError(e);
  } finally {
    ACTIVE.delete(appId);
  }
}