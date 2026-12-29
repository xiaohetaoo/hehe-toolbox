"use strict";
function createWarmUpNow(deps) {
    return function warmUpNow() {
        if (deps.storeGet('settings.prefs.liteMode', false) === true) {
            console.log('[warmup] 轻量模式已开启，跳过预热');
            return;
        }
        const tasks = [];
        if (deps.sysInfoIpc && deps.sysInfoIpc.warm)
            tasks.push({ name: 'sys-info', warm: deps.sysInfoIpc.warm });
        if (deps.fileSearchIpc && deps.fileSearchIpc.warm)
            tasks.push({ name: 'file-search', warm: deps.fileSearchIpc.warm });
        if (deps.windowManagerIpc && deps.windowManagerIpc.warm)
            tasks.push({ name: 'winmgr', warm: deps.windowManagerIpc.warm });
        if (deps.systemToolsIpc && deps.systemToolsIpc.warm)
            tasks.push({ name: 'tts', warm: deps.systemToolsIpc.warm });
        if (deps.fileActionsIpc && deps.fileActionsIpc.warm)
            tasks.push({ name: 'super-drop-detect', warm: deps.fileActionsIpc.warm });
        if (!tasks.length)
            return;
        deps.warmUp(tasks, { startDelayMs: 6000, gapMs: 400, onDone: (r) => {
                console.log('[warmup] 完成 ' + r.done.length + '/' + tasks.length + (r.failed.length ? '，失败：' + r.failed.map((x) => x.name).join(',') : ''));
            } });
    };
}
module.exports = createWarmUpNow;
