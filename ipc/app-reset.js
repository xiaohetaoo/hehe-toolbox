'use strict';
/* 恢复出厂设置的 IPC 入口。
 *
 * 这里只编排顺序，真正碰文件的部分在 lib/factory-reset.js（纯 Node、可单测）。
 *
 * 【为什么重置 store 用「删除数据文件」而不是写一份默认 JSON】
 * 默认结构由 store-load / store-migrations 维护；这里复制一份默认值，
 * 以后新增顶层键时就会漏掉。删除文件后重启，启动路径走 ENOENT 分支，
 * 得到的正是「全新安装」的状态。删除前数据文件已经复制进备份目录。
 *
 * 顺序是刻意安排的：
 *   1. 停掉待写盘的 store 定时器并封锁新的写盘
 *   2. 复制 hehe-data.json / notes / clip-img 到备份目录
 *   3. 删除 hehe-data.json
 *   4. 清理日志、预览临时目录、更新下载目录和已备份的用户目录
 *   5. 清 Chromium 的 localStorage / 缓存
 *   6. 关闭本应用的开机自启
 *   7. 重启应用
 * 第 2 步失败绝不允许继续 —— 否则「恢复出厂设置」会变成不可逆的数据删除。
 */
const path = require('path');
const CH = require('../lib/channels').CHANNELS;
const factoryReset = require('../lib/factory-reset');

module.exports = function register(deps) {
  const {
    handle,
    app,
    session,
    beginReset,
    endReset,
    log = console.error,
  } = deps;
  /* 重启/退出允许注入：真实主进程用 Electron 的 app.relaunch/app.exit；
   * 端到端测试注入桩，才能在不真的退出测试进程的前提下验证「删除后确实
   * 请求了重启」。默认路径与搬出前完全一致。 */
  const relaunchApp = typeof deps.relaunch === 'function' ? deps.relaunch : () => app.relaunch();
  const exitApp = typeof deps.exit === 'function' ? deps.exit : (code) => app.exit(code);

  let resetting = false;

  /** 清 Chromium 会话数据。失败不回滚已经完成的文件重置，
   * 只把失败项返回给调用方记录 —— 下次启动 Chromium 也可能自己清掉缓存。 */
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
    if (confirmation !== 'RESET') {
      throw new Error('恢复出厂设置需要明确确认');
    }
    if (resetting) {
      throw new Error('恢复出厂设置正在进行中，请稍候');
    }
    resetting = true;

    let backup = null;
    try {
      const userData = app.getPath('userData');
      /* beginReset 会先把内存里最后 200ms 的变更同步落盘，再封锁后续 flush；
       * 必须在备份之前调用：备份读的是磁盘文件，晚到的 flush 会让备份和
       * 随后删除的文件不是同一版。 */
      beginReset();
      /* 上次重置若因安全软件拦截删除而留下 .factory-reset-trash-*，
       * 这次先试着清掉；清不掉只记日志，不阻挡本次重置。 */
      const trashClean = factoryReset.cleanupTrash(userData);
      if (trashClean.failed.length) log('[factory-reset] 旧 trash 残留未能清理：' + trashClean.failed.join(', '));
      backup = factoryReset.backupUserData(userData);
      /* 只保留最近三份备份。清理失败不影响重置本身，但要留下日志：
       * 备份目录可能很大，用户至少能知道旧备份没清掉。 */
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

      try {
        if (process.platform === 'win32' || process.platform === 'darwin') {
          app.setLoginItemSettings({ openAtLogin: false });
        }
      } catch (err) {
        log('[factory-reset] 关闭开机自启失败：' + ((err && err.message) || err));
      }

      /* 延迟一点再退出：让这次 invoke 的返回值先回到渲染层，
       * 用户能看到「正在重启」而不是窗口突然消失。
       * 如果连 exit 都抛错（例如主进程已进入不可退出的状态），至少解除
       * 写盘封锁，避免应用卡在「数据已删、但永远不重启」的死状态。 */
      setTimeout(() => {
        try { relaunchApp(); } catch (err) { log('[factory-reset] 重启失败：' + ((err && err.message) || err)); }
        let exited = false;
        try { exitApp(0); exited = true; } catch (err) { log('[factory-reset] 退出失败：' + ((err && err.message) || err)); }
        if (!exited && typeof endReset === 'function') { endReset(); resetting = false; }
      }, 250);

      return {
        ok: true,
        backup: backup ? path.basename(backup.dir) : null,
        restarting: true,
      };
    } catch (err) {
      /* 备份失败 / 数据文件删不掉：解除写盘封锁，让应用继续以旧数据运行。
       * 此时原数据仍在原位（删除发生在备份成功之后），界面可以安全地报错。 */
      endReset();
      resetting = false;
      throw err;
    }
  });
};
