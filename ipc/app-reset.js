'use strict';
/* 恢复出厂设置入口：只编排顺序，文件操作在 lib/factory-reset.js。
 * 顺序：停写盘→备份→删数据→清目录→清会话→关自启→重启；备份失败绝不继续。 */
const path = require('path');
const CH = require('../lib/channels').CHANNELS;
const factoryReset = require('../lib/factory-reset');

function disableAutostart(app, log) {
  try {
    if (process.platform === 'win32' || process.platform === 'darwin') {
      app.setLoginItemSettings({ openAtLogin: false });
    }
  } catch (err) {
    log('[factory-reset] 关闭开机自启失败：' + ((err && err.message) || err));
  }
}

module.exports = function register(deps) {
  const { handle, app, session, beginReset, endReset, log = console.error } = deps;
  /* 重启/退出可注入：端到端测试用桩验证「删除后确实请求重启」。 */
  const relaunchApp = typeof deps.relaunch === 'function' ? deps.relaunch : () => app.relaunch();
  const exitApp = typeof deps.exit === 'function' ? deps.exit : (code) => app.exit(code);
  let resetting = false;

  /** 清 Chromium 会话数据；失败不回滚文件重置，只回报失败项。 */
  async function clearSessionData() {
    const s = session && session.defaultSession;
    if (!s) return [];
    const failed = [];
    const tasks = [
      { name: 'storage', run: () => s.clearStorageData() },
      { name: 'cache', run: () => s.clearCache() },
    ];
    for (const task of tasks) {
      try { await task.run(); } catch (e) { failed.push(task.name); }
    }
    return failed;
  }

  handle(CH.APP.FACTORY_RESET, async (e, confirmation) => {
    if (confirmation !== 'RESET') throw new Error('恢复出厂设置需要明确确认');
    if (resetting) throw new Error('恢复出厂设置正在进行中，请稍候');
    resetting = true;
    let backup = null;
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
      /* 延迟退出，让 invoke 返回值先回到渲染层；若连 exit 都抛错则解除写盘封锁。 */
      setTimeout(() => {
        try { relaunchApp(); } catch (err) { log('[factory-reset] 重启失败：' + ((err && err.message) || err)); }
        let exited = false;
        try { exitApp(0); exited = true; } catch (err) { log('[factory-reset] 退出失败：' + ((err && err.message) || err)); }
        if (!exited && typeof endReset === 'function') { endReset(); resetting = false; }
      }, 250);
      return { ok: true, backup: backup ? path.basename(backup.dir) : null, restarting: true };
    } catch (err) {
      /* 备份失败 / 数据文件删不掉：解除写盘封锁，以旧数据继续运行。 */
      endReset();
      resetting = false;
      throw err;
    }
  });
};