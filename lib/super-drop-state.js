'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["SuperDropState"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.createSuperDropState = createSuperDropState;
  function createSuperDropState(deps) {
      const { T, lang, prefs, catalogNameOf, fmtSize: depsFmtSize, fmtDate: depsFmtDate } = deps;
      function appName(id) {
          return catalogNameOf ? catalogNameOf(id, lang()) || id : id;
      }
      function appOf(info) { return info.primary || info.recommended; }
      function isCustomApp(app) {
          const a = app;
          return !!(a && a.custom && typeof a.custom.path === 'string');
      }
      function isSystemChoice(info) {
          return !!(info && (info.system || (info.primary && info.primary.system)));
      }
      function appDisplayName(app) {
          if (!app)
              return '';
          if (app.custom && app.custom.name)
              return app.custom.name;
          return app.nameZh || app.nameEn || appName(app.id || '');
      }
      function customPref(pathValue, name) {
          return prefs ? prefs.custom(pathValue, name) : { type: 'custom', path: pathValue, name: name || '程序' };
      }
      function validCustomPref(pathValue, name) {
          const pref = customPref(pathValue, name);
          if (prefs && !prefs.isCustom(pref))
              return null;
          return pref;
      }
      function appPool(info) {
          const out = [];
          const push = (app) => {
              if (!app || !app.id)
                  return;
              const i = out.findIndex((x) => x.id === app.id);
              if (i >= 0) {
                  if (app.installed !== undefined && out[i].installed === undefined)
                      out[i] = app;
                  return;
              }
              out.push(app);
          };
          push(info.recommended);
          for (const app of (info.alternatives || []))
              push(app);
          return out;
      }
      function appById(info, appId) {
          for (const app of appPool(info))
              if (app.id === appId)
                  return app;
          return null;
      }
      function applyApp(info, appId) {
          const app = appById(info, appId);
          if (!app)
              return false;
          info.primary = app;
          info.installed = !!app.installed;
          info.exePath = app.exePath || null;
          info.selectedAppId = appId;
          info.system = false;
          info.customMissing = false;
          return true;
      }
      function applySystem(info) {
          info.primary = null;
          info.system = true;
          info.installed = true;
          info.exePath = null;
          info.customMissing = false;
          info.selectedAppId = prefs ? prefs.SYSTEM : '__system__';
      }
      function applyCustom(info, custom) {
          const c = customPref(custom.path, custom.name);
          info.primary = {
              id: prefs ? prefs.CUSTOM : '__custom__',
              nameZh: c.name,
              nameEn: c.name,
              noteZh: c.path,
              noteEn: c.path,
              officialUrl: '',
              installed: true,
              exePath: c.path,
              custom: c,
          };
          info.system = false;
          info.installed = true;
          info.exePath = c.path;
          info.customMissing = false;
          info.selectedAppId = info.primary.id;
      }
      function appStateText(app) {
          if (app && app.installed)
              return T('super.appFound', '已找到');
          if (app && app.alwaysAvailable)
              return T('super.appBuiltin', '系统自带');
          return T('super.appMissing', '未找到');
      }
      function appRoleText(info, app) {
          return app && info.recommended && app.id === info.recommended.id
              ? T('super.appRecommended', '推荐')
              : T('super.appAlternative', '备选');
      }
      function kindLabel(k) { return lang() === 'en' ? k.labelEn : k.labelZh; }
      function kindDesc(k) { return lang() === 'en' ? k.descEn : k.descZh; }
      function fmtSize(n) { return depsFmtSize ? depsFmtSize(n) : String(n || 0); }
      function fmtDate(ms) { return depsFmtDate ? depsFmtDate(ms) : ''; }
      function metaLine(info) {
          if (info.isDir)
              return T('super.folderMeta', '文件夹');
          const bits = [kindLabel(info.kind)];
          if (info.size)
              bits.push(fmtSize(info.size));
          if (info.mtime)
              bits.push(fmtDate(info.mtime));
          return bits.join(' · ');
      }
      function statusFromMap(entry) {
          return { kind: entry[0], text: T(entry[1], entry[2]) };
      }
      function statusSpecial(info) {
          const riskMap = {
              executable: ['danger', 'super.dangerExec', '这是程序或安装包，运行可能改变电脑设置；请只运行你信任来源的文件。'],
              script: ['warn', 'super.dangerScript', '这是脚本文件，里面是会自动执行的命令。默认用记事本打开，不要直接运行不认识的脚本。'],
              macro: ['warn', 'super.dangerMacro', '这个文档带有宏。打开前请确认来源可信。'],
              link: ['warn', 'super.dangerLink', '这是一个快捷方式或链接文件，可能指向别的位置。'],
          };
          const risk = info.kind.risk;
          if (risk && Object.prototype.hasOwnProperty.call(riskMap, risk))
              return statusFromMap(riskMap[risk]);
          if (info.kind.id === 'archive') {
              return { kind: 'warn', text: T('super.archiveStatus', '这是一个压缩包。点下面的「解压到旁边文件夹」，先解压再使用里面的文件。') };
          }
          if (isSystemChoice(info)) {
              return { kind: 'ok', text: T('super.systemStatus', '将交给 Windows 的默认关联程序打开。') };
          }
          if (info.customMissing) {
              return { kind: 'danger', text: T('super.customMissing', '之前选择的程序已经不在了，请在「打开方式」里重新选择。') };
          }
          return null;
      }
      function statusForApp(info) {
          const app = appOf(info);
          if (isCustomApp(app)) {
              return { kind: 'ok', text: T('super.customStatus', '将用 {app} 打开。', { app: appDisplayName(app) }) };
          }
          if (app && info.installed) {
              return { kind: 'ok', text: T('super.installed', '已经找到 {app}，可以直接打开。', { app: appDisplayName(app) }) };
          }
          if (!app)
              return { kind: 'warn', text: T('super.noApp', '暂时没有找到合适的软件。可以先在文件夹里看看，或选择其他应用。') };
          if (app.canInstall) {
              return { kind: 'warn', text: T('super.notInstalled', '没有找到能打开它的软件。建议安装 {app}（{size}）。', { app: appDisplayName(app), size: (lang() === 'en' ? app.sizeEn : app.sizeZh) || '' }) };
          }
          if (app.builtin) {
              return { kind: 'warn', text: T('super.tryDefault', '没有找到 {app}，先试着用电脑上已有的软件打开。', { app: appDisplayName(app) }) };
          }
          return { kind: 'warn', text: T('super.notInstalledManual', '没有找到能打开它的软件。可以打开官网下载，或选择其他应用。') };
      }
      function statusFor(info) {
          if (info.isDir)
              return { kind: 'ok', text: T('super.folderStatus', '这是一个文件夹，点下面的按钮打开。') };
          const special = statusSpecial(info);
          return special || statusForApp(info);
      }
      function isIntroOnly(info) {
          return !!(info && info.kind && info.kind.risk === 'executable');
      }
      function primaryLabel(info) {
          if (info.isDir)
              return T('super.openFolder', '打开文件夹');
          if (info.kind.id === 'archive')
              return T('super.extract', '解压到旁边文件夹');
          if (info.kind.risk === 'script') {
              const app = appOf(info);
              if (!app || !info.installed)
                  return T('super.reveal', '在文件夹中显示');
              return T('super.openInNotepad', '用记事本打开');
          }
          if (isSystemChoice(info))
              return T('super.open', '打开');
          const app = appOf(info);
          if (isCustomApp(app)) {
              return info.customMissing
                  ? T('super.chooseOther', '选择其他程序…')
                  : T('super.open', '打开');
          }
          if (app && !info.installed) {
              if (app.canInstall)
                  return T('super.installAndOpen', '安装 {app} 并打开', { app: appDisplayName(app) });
              if (app.builtin)
                  return T('super.open', '打开');
              return T('super.official', '打开官网下载');
          }
          return T('super.open', '打开');
      }
      return {
          appName, appOf, isCustomApp, isSystemChoice, appDisplayName, validCustomPref,
          appPool, appById, applyApp, applySystem, applyCustom, appStateText, appRoleText,
          kindLabel, kindDesc, metaLine, statusFor, isIntroOnly, primaryLabel,
      };
  }

  return exports;
});
