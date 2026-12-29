'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["SettingsCatalogInstall"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.createFlow = createFlow;
  function createFlow(deps) {
      const { T, win, invoke, Channels, on, toast, h, langGetter, isDesktop } = deps;
      function setCatalogState(stateEl, text) {
          if (!stateEl)
              return;
          stateEl.textContent = text;
      }
      function showInstallProgress(stateEl, text, canCancel, appId) {
          if (!stateEl)
              return;
          /* 下载时每几百毫秒刷新一次进度；不能整块重建，否则用户按住取消按钮的
           * 瞬间按钮被替换，click 事件就丢了。文字和取消按钮各自复用节点。 */
          let txt = stateEl.querySelector('.lib-progress-text');
          if (!txt) {
              stateEl.textContent = '';
              txt = h('span', { class: 'lib-progress-text' }, text);
              stateEl.appendChild(txt);
          }
          else if (txt.textContent !== text) {
              txt.textContent = text;
          }
          let cancel = stateEl.querySelector('.lib-cancel-btn');
          if (canCancel && !cancel) {
              const btn = h('button', {
                  class: 'btn-ghost lib-cancel-btn', type: 'button',
              }, T('settings.depsCancelDownload'));
              btn.onclick = async () => {
                  btn.disabled = true;
                  try {
                      await invoke(Channels.CHANNELS.SUPER.INSTALL_CANCEL, appId);
                  }
                  catch (e) { /* 主进程会回结果 */ }
              };
              cancel = btn;
              stateEl.appendChild(cancel);
          }
          else if (!canCancel && cancel) {
              cancel.remove();
          }
      }
      function applySuccessResult(r, stateEl, onInstalled, appId) {
          if (r.installed) {
              setCatalogState(stateEl, T('settings.depsReady'));
              if (onInstalled)
                  onInstalled(r);
              const catalog = win.AppCatalog;
              const appName = catalog ? catalog.nameOf(appId, langGetter()) : appId;
              toast(T('settings.depsInstallDone', { app: appName }), 'success', 2600);
              return true;
          }
          if (r.installerLaunched) {
              setCatalogState(stateEl, T('settings.depsInstallerOpenedHint'));
              toast(T('settings.depsInstallerOpenedToast'), 'success', 4200);
              return true;
          }
          if (r.needsCheck) {
              setCatalogState(stateEl, T('settings.depsInstalledNoPath'));
              if (onInstalled)
                  onInstalled(r);
              toast(T('settings.depsInstalledNoPath'), 'warn', 5000);
              return true;
          }
          return false;
      }
      async function applyCatalogInstallResult(raw, stateEl, onInstalled, appId) {
          const r = raw && typeof raw === 'object' ? raw : {};
          /* 成功、取消、失败都要把结果写回状态区：只弹 toast 的话，卡片会一直停在「正在安装」。 */
          if (r.cancelled) {
              setCatalogState(stateEl, T('settings.depsCancelled'));
              toast(T('settings.depsCancelled'), 'info', 2600);
              return;
          }
          if (r.ok && applySuccessResult(r, stateEl, onInstalled, appId))
              return;
          if (r.busy) {
              setCatalogState(stateEl, T('settings.depsBusy'));
              toast(T('settings.depsBusy'), 'warn', 3600);
              return;
          }
          const msg = r.error || T('settings.depsInstallFail', { err: '' });
          setCatalogState(stateEl, r.fallback ? T('settings.depsManual') : T('settings.depsInstallFail', { err: msg }));
          toast(msg, r.fallback ? 'warn' : 'error', 5200);
          if (r.fallback && r.officialUrl) {
              try {
                  await invoke(Channels.CHANNELS.SHELL.OPEN_URL, r.officialUrl);
              }
              catch (e) { /* 用户可手动点官网 */ }
          }
      }
      function onInstallProgress(stateEl, appId, directKnown) {
          return (d) => {
              /* alive 在每次事件里重新判断：stateEl 被换掉或页面离开后不再写旧节点。 */
              const alive = () => !stateEl || stateEl.isConnected !== false;
              if (!d || d.appId !== appId || !stateEl || !alive())
                  return;
              const phase = String(d.phase || '');
              if (phase === 'connecting') {
                  showInstallProgress(stateEl, T('settings.depsDirectConnecting'), directKnown, appId);
              }
              else if (phase === 'downloading') {
                  const pct = d.percent != null ? Math.max(0, Math.min(100, d.percent)) : '';
                  showInstallProgress(stateEl, T('settings.depsDirectDownloading', { n: pct }), directKnown, appId);
              }
              else if (phase === 'verifying') {
                  showInstallProgress(stateEl, T('settings.depsDirectVerifying'), false, appId);
              }
              else if (phase === 'launching') {
                  showInstallProgress(stateEl, T('settings.depsDirectLaunching'), false, appId);
              }
              else if (phase === 'installer-opened') {
                  showInstallProgress(stateEl, T('settings.depsInstallerOpenedHint'), false, appId);
              }
              else if (d.percent != null) {
                  showInstallProgress(stateEl, T('settings.depsInstallingPct', { n: Math.max(0, Math.min(100, d.percent)) }), false, appId);
              }
              else {
                  showInstallProgress(stateEl, T('settings.depsInstalling'), false, appId);
              }
          };
      }
      async function installCatalogApp(appId, stateEl, buttonEl, onInstalled) {
          if (!isDesktop) {
              toast(T('settings.depsDesktopOnly'), 'warn');
              return;
          }
          const catalog = win.AppCatalog;
          const app = catalog && catalog.get(appId);
          if (!app) {
              toast(T('settings.depsUnknownApp'), 'error');
              return;
          }
          if (buttonEl)
              buttonEl.disabled = true;
          showInstallProgress(stateEl, T('settings.depsInstalling'), false, appId);
          const alive = () => !stateEl || stateEl.isConnected !== false;
          const directKnown = !!(app && (app.direct || (catalog && catalog.installModeOf && catalog.installModeOf(appId) === 'direct')));
          const off = on(Channels.CHANNELS.SUPER.INSTALL_PROGRESS, onInstallProgress(stateEl, appId, directKnown));
          try {
              const r = await invoke(Channels.CHANNELS.SUPER.INSTALL, appId);
              if (!alive())
                  return;
              await applyCatalogInstallResult(r, stateEl, onInstalled, appId);
          }
          catch (e) {
              if (!alive())
                  return;
              const msg = e instanceof Error ? e.message : String(e);
              setCatalogState(stateEl, T('settings.depsInstallFail', { err: msg }));
              toast(T('settings.depsInstallFail', { err: msg }), 'error', 5200);
          }
          finally {
              try {
                  off();
              }
              catch (e) { /* ignore */ }
              if (buttonEl)
                  buttonEl.disabled = false;
          }
      }
      return { installCatalogApp };
  }

  return exports;
});
