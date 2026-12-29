'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["SettingsDepsApps"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.appendFixedApps = appendFixedApps;
  exports.appendArchiveApps = appendArchiveApps;
  exports.kindData = kindData;
  function kindData(FK) {
      const extsByKind = {};
      for (const ext of Object.keys(FK.EXT_KIND)) {
          const id = FK.EXT_KIND[ext];
          if (!Object.prototype.hasOwnProperty.call(FK.KINDS, id))
              continue;
          (extsByKind[id] = extsByKind[id] || []).push(ext);
      }
      for (const id of Object.keys(extsByKind))
          extsByKind[id].sort();
      const ORDER = ['video', 'image', 'vector', 'audio', 'qqmusic-audio', 'netease-audio',
          'kugou-audio', 'kuwo-audio', 'protected-audio', 'protected-video', 'flash', 'playlist', 'subtitle',
          'pdf', 'ofd', 'word', 'spreadsheet', 'slides', 'onenote', 'text', 'code', 'script', 'design-file', 'diagram',
          'archive', 'backup', 'executable', 'font', 'ebook', 'literature', 'help-file', 'cad', 'model3d', 'gcode',
          'data', 'disk', 'torrent', 'mail', 'certificate'];
      const kinds = [];
      for (const id of ORDER) {
          if (FK.KINDS[id] && extsByKind[id] && extsByKind[id].length)
              kinds.push(id);
      }
      for (const id of Object.keys(FK.KINDS)) {
          if (id === 'unknown' || id === 'folder' || ORDER.indexOf(id) !== -1)
              continue;
          if (extsByKind[id] && extsByKind[id].length)
              kinds.push(id);
      }
      return { extsByKind, kinds };
  }
  function errMsg(e) {
      if (e && typeof e === 'object' && 'message' in e)
          return String(e.message || '');
      return String(e);
  }
  function appendFixedApps(apps, env, kind, appIds) {
      const { T, div, appMeta, appName, stateOf } = env;
      if (appIds.length) {
          const app = appMeta(kind.appId);
          const appState = stateOf(kind.appId, app);
          apps.appendChild(div('sdg-app sdg-app-primary', div('sdg-role', T('settings.superDropRecommended')), div('sdg-name', appName(kind.appId)), appState.text ? div('sdg-state' + (appState.installed ? ' sdg-ok' : ''), appState.text) : null));
          apps.appendChild(div('sdg-none', T('settings.superDropFixed')));
      }
      else {
          apps.appendChild(div('sdg-app sdg-none', T('settings.superDropIntroOnly')));
      }
  }
  function appendArchiveApps(apps, env, kind, appIds) {
      const { T, div, btn, invoke, Channels, toast, appMeta, appName, stateOf, installCatalogApp } = env;
      const archiveApps = appIds.map((appId) => ({ id: appId, app: appMeta(appId) })).filter((x) => x.app);
      for (const { id: appId, app } of archiveApps) {
          if (!app)
              continue;
          const appState = stateOf(appId, app);
          const primary = appId === kind.appId;
          const stateEl = div('sdg-state' + (appState.installed ? ' sdg-ok' : ' sdg-missing'), appState.text);
          const row = div('sdg-app-row');
          const box = div('sdg-app' + (primary ? ' sdg-app-primary' : ''), div('sdg-role', primary ? T('settings.superDropRecommended') : T('settings.superDropAlternative')), div('sdg-name', appName(appId)), stateEl);
          const actions = div('sdg-app-actions');
          if (!appState.installed && app.wingetId) {
              const installBtn = btn(T('settings.depsInstallShort'), 'btn-sm btn-text', async () => {
                  await installCatalogApp(appId, stateEl, installBtn, (r) => {
                      if (r && r.installed) {
                          stateEl.textContent = T('settings.superDropDetected');
                          stateEl.className = 'sdg-state sdg-ok';
                      }
                      else {
                          stateEl.textContent = T('settings.depsInstalledNoPath');
                      }
                      if (installBtn)
                          installBtn.remove();
                  });
              });
              installBtn.title = T('settings.depsInstall');
              actions.appendChild(installBtn);
          }
          if (app.officialUrl) {
              const officialBtn = btn(T('settings.depsOfficialShort'), 'btn-sm btn-text', () => {
                  invoke(Channels.CHANNELS.SHELL.OPEN_URL, app.officialUrl)
                      .catch((e) => toast(errMsg(e), 'error'));
              });
              officialBtn.title = appState.installed ? T('settings.depsOfficialOpen') : T('settings.depsOfficial');
              actions.appendChild(officialBtn);
          }
          row.appendChild(box);
          row.appendChild(actions);
          apps.appendChild(row);
      }
      apps.appendChild(div('sdg-none', T('settings.superDropArchiveFixed')));
  }

  return exports;
});
