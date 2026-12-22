/* 自动更新的纯逻辑部分：状态机、自动更新前提、安装确认与版本比较。 */

export const STATES = ['idle', 'checking', 'available', 'downloading', 'downloaded', 'error'] as const;
export type UpdateState = typeof STATES[number];

export const TRANSITIONS: Record<UpdateState, UpdateState[]> = {
  idle: ['checking'],
  checking: ['available', 'idle', 'error'],
  available: ['downloading', 'idle', 'error'],
  downloading: ['downloaded', 'error'],
  downloaded: ['idle', 'error'],
  error: ['checking', 'idle'],
};

export function canTransition(from: string, to: string): boolean {
  const allowed = (TRANSITIONS as Record<string, UpdateState[] | undefined>)[from];
  return !!allowed && allowed.includes(to as UpdateState);
}

export function shouldApplyUpdateState(from: string, to: string): boolean {
  if (from === to) return true;
  return canTransition(from, to);
}

export interface AutoUpdateEnv {
  enabled?: boolean;
  isPackaged?: boolean;
  isPortable?: boolean;
  isStore?: boolean;
  hasUpdateYml?: boolean;
  online?: boolean;
}
export interface Decision { ok: boolean; reason: string }

export function shouldAutoUpdate(env: AutoUpdateEnv | null | undefined): Decision {
  const e: AutoUpdateEnv = env || {};
  if (e.isStore) return { ok: false, reason: 'store' };
  if (!e.isPackaged) return { ok: false, reason: 'dev' };
  if (e.isPortable) return { ok: false, reason: 'portable' };
  if (!e.hasUpdateYml) return { ok: false, reason: 'no-metadata' };
  if (!e.enabled) return { ok: false, reason: 'disabled' };
  if (e.online === false) return { ok: false, reason: 'offline' };
  return { ok: true, reason: 'ok' };
}

export interface StatusInfo { version?: string; percent?: number; error?: string }

function downloadProgressText(i: StatusInfo, en: boolean): string {
  const p = typeof i.percent === 'number' ? Math.round(i.percent) : null;
  if (p == null) return en ? 'Downloading update…' : '正在下载更新…';
  return en ? 'Downloading update… ' + p + '%' : '正在下载更新… ' + p + '%';
}

export function statusText(state: string, info?: StatusInfo | null, lang?: string): string {
  const i: StatusInfo = info || {};
  const en = lang === 'en';
  const handlers: Record<string, () => string> = {
    checking: () => (en ? 'Checking for updates…' : '正在检查更新…'),
    available: () => (en
      ? 'Version ' + (i.version || '?') + ' is available'
      : '发现新版本 ' + (i.version || '?')),
    downloading: () => downloadProgressText(i, en),
    downloaded: () => (en
      ? 'Version ' + (i.version || '?') + ' is ready. Restart to install.'
      : '新版本 ' + (i.version || '?') + ' 已下载完成，重启后安装'),
    error: () => (en ? 'Update failed: ' : '更新失败：') + (i.error || (en ? 'unknown reason' : '未知原因')),
  };
  const handler = handlers[state];
  return handler ? handler() : '';
}

export interface InstallEnv { downloaded?: boolean; userConfirmed?: boolean; busy?: boolean }

export function canInstall(env: InstallEnv | null | undefined): Decision {
  const e: InstallEnv = env || {};
  if (!e.downloaded) return { ok: false, reason: 'not-downloaded' };
  if (!e.userConfirmed) return { ok: false, reason: 'needs-confirm' };
  if (e.busy) return { ok: false, reason: 'busy' };
  return { ok: true, reason: 'ok' };
}

export function cmpVersion(a: unknown, b: unknown): number {
  const pa = String(a || '').replace(/^v/, '').split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b || '').replace(/^v/, '').split('.').map((x) => parseInt(x, 10) || 0);
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}