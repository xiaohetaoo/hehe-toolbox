/* 恢复出厂设置入口：只编排顺序，文件操作在 lib/factory-reset.js。 */

import path = require('path');
import { CHANNELS } from '../lib/channels';

interface FactoryResetLike {
  cleanupTrash(userData: string): { failed: string[] };
  backupUserData(userData: string): { dir: string } | null;
  pruneBackups(userData: string, keep: number, currentDir: string): { failed: string[] };
  removeStoreFile(userData: string): void;
  removeCorruptCopies(userData: string): string[];
  clearCacheDirs(userData: string): string[];
  removeUserDataDirs(userData: string): string[];
}

const factoryReset = require('../lib/factory-reset') as FactoryResetLike;

interface SessionLike {
  clearStorageData(): Promise<void>;
  clearCache(): Promise<void>;
}
interface ResetDeps {
  handle: (channel: string, listener: (...args: unknown[]) => unknown) => void;
  app: {
    setLoginItemSettings(opts: { openAtLogin: boolean }): void;
    relaunch(): void;
    exit(code: number): void;
    getPath(name: string): string;
  };
  session?: { defaultSession?: SessionLike } | null;
  beginReset: () => void;
  endReset?: () => void;
  log?: (msg: string) => void;
  relaunch?: () => void;
  exit?: (code: number) => void;
}

function disableAutostart(app: ResetDeps['app'], log: (msg: string) => void): void {
  try {
    if (process.platform === 'win32' || process.platform === 'darwin') {
      app.setLoginItemSettings({ openAtLogin: false });
    }
  } catch (err) {
    log('[factory-reset] 关闭开机自启失败：' + (errMessage(err) || String(err)));
  }
}

function errMessage(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err) {
    const m = (err as { message?: unknown }).message;
    if (m) return String(m);
  }
  return '';
}

export = function register(deps: ResetDeps): void {
  const { handle, app, session, beginReset, endReset } = deps;
  const log: (msg: string) => void = deps.log || ((m: string) => console.error(m));
  const relaunchApp = typeof deps.relaunch === 'function' ? deps.relaunch : () => app.relaunch();
  const exitApp = typeof deps.exit === 'function' ? deps.exit : (code: number) => app.exit(code);
  let resetting = false;

  async function clearSessionData(): Promise<string[]> {
    const s = session && session.defaultSession;
    if (!s) return [];
    const failed: string[] = [];
    const tasks: Array<{ name: string; run: () => Promise<void> }> = [
      { name: 'storage', run: () => s.clearStorageData() },
      { name: 'cache', run: () => s.clearCache() },
    ];
    for (const task of tasks) {
      try { await task.run(); } catch (e) { failed.push(task.name); }
    }
    return failed;
  }

  handle(CHANNELS.APP.FACTORY_RESET, async (_e: unknown, confirmation: unknown) => {
    if (confirmation !== 'RESET') throw new Error('恢复出厂设置需要明确确认');
    if (resetting) throw new Error('恢复出厂设置正在进行中，请稍候');
    resetting = true;
    let backup: { dir: string } | null = null;
    try {
      const userData = app.getPath('userData');
      beginReset();
      const trashClean = factoryReset.cleanupTrash(userData);
      if (trashClean.failed.length) log('[factory-reset] 旧 trash 残留未能清理：' + trashClean.failed.join(', '));
      backup = factoryReset.backupUserData(userData);
      if (backup) {
        const pruned = factoryReset.pruneBackups(userData, 3, backup.dir);
        if (pruned.failed.length) log('[factory-reset] 旧备份未能清理：' + pruned.failed.join(', '));
      }
      factoryReset.removeStoreFile(userData);
      const corruptFailed = factoryReset.removeCorruptCopies(userData);
      if (corruptFailed.length) log('[factory-reset] 损坏副本未能清理：' + corruptFailed.join(', '));
      const failed = [
        ...factoryReset.clearCacheDirs(userData),
        ...factoryReset.removeUserDataDirs(userData),
      ];
      if (failed.length) log('[factory-reset] 以下目录未能清理：' + failed.join(', '));
      const sessionFailed = await clearSessionData();
      if (sessionFailed.length) log('[factory-reset] 以下会话数据未能清理：' + sessionFailed.join(', '));
      disableAutostart(app, log);
      setTimeout(() => {
        try { relaunchApp(); } catch (err) { log('[factory-reset] 重启失败：' + (errMessage(err) || String(err))); }
        let exited = false;
        try { exitApp(0); exited = true; } catch (err) { log('[factory-reset] 退出失败：' + (errMessage(err) || String(err))); }
        if (!exited && typeof endReset === 'function') { endReset(); resetting = false; }
      }, 250);
      return { ok: true, backup: backup ? path.basename(backup.dir) : null, restarting: true };
    } catch (err) {
      if (typeof endReset === 'function') endReset();
      resetting = false;
      throw err;
    }
  });
};