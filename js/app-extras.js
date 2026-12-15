/* 外壳的启动附加项：轻量模式、剪贴板暂停标记、顶栏功能入口。
 *
 * 这些逻辑都只碰 DOM / localStorage / IPC，不参与路由与状态机；从 app.js
 * 抽出来可以把巨型文件压回棘轮基线以内，也避免每次加一个顶栏按钮就往
 * app.js 里塞几行。所有入口都做存在性检查，模块缺失时外壳仍能启动。
 */
(function () {
  'use strict';

  function applyLiteMode(enabled) {
    /* 只挂一个类，样式见 css/app.css 的 html.lite-mode。幂等。 */
    try { document.documentElement.classList.toggle('lite-mode', enabled === true); } catch (e) {}
  }

  function mountTitlebar(host) {
    if (!host) return;
    if (window.JobIndicator) window.JobIndicator.mount(host);
    if (window.InputHub) window.InputHub.mount(host);
  }

  function init(deps) {
    const { Prefs, invoke, Channels } = deps || {};
    /* 首帧前应用轻量模式：类早一点挂上，首帧就不会先播一遍动画再关。 */
    try { if (Prefs) applyLiteMode(Prefs.get('liteMode') === true); } catch (e) {}
    /* 剪贴板暂停是全局开关：工具页只读 window.__clipPaused，先按存储恢复一次。 */
    if (typeof invoke === 'function' && Channels) {
      invoke(Channels.CHANNELS.STORE.GET, 'settings.clipPaused', false)
        .then((v) => { window.__clipPaused = v === true; })
        .catch(() => {});
    }
  }

  window.AppExtras = { applyLiteMode, mountTitlebar, init };
})();