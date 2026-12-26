'use strict';
/* 启动预热包装：首屏加载完后延迟 6 秒串行填只读查询缓存（避开首屏后 5 秒响应性观测窗口，
 * 首个 PowerShell 预热进程的创建会带来约 100ms 主进程卡顿），轻量模式下跳过。
 * 各域的 warm 由 main.js 传入，避免本模块反向依赖 IPC 模块。 */
module.exports = function createWarmUpNow({ storeGet, warmUp, sysInfoIpc, fileSearchIpc, windowManagerIpc, systemToolsIpc, fileActionsIpc }) {
  return function warmUpNow() {
    if (storeGet('settings.prefs.liteMode', false) === true) {
      console.log('[warmup] 轻量模式已开启，跳过预热');
      return;
    }
    const tasks = [];
    if (sysInfoIpc && sysInfoIpc.warm) tasks.push({ name: 'sys-info', warm: sysInfoIpc.warm });
    if (fileSearchIpc && fileSearchIpc.warm) tasks.push({ name: 'file-search', warm: fileSearchIpc.warm });
    if (windowManagerIpc && windowManagerIpc.warm) tasks.push({ name: 'winmgr', warm: windowManagerIpc.warm });
    if (systemToolsIpc && systemToolsIpc.warm) tasks.push({ name: 'tts', warm: systemToolsIpc.warm });
    if (fileActionsIpc && fileActionsIpc.warm) tasks.push({ name: 'super-drop-detect', warm: fileActionsIpc.warm });
    if (!tasks.length) return;
    warmUp(tasks, { startDelayMs: 6000, gapMs: 400, onDone: (r) => {
      console.log('[warmup] 完成 ' + r.done.length + '/' + tasks.length
        + (r.failed.length ? '，失败：' + r.failed.map((x) => x.name).join(',') : ''));
    } });
  };
};
