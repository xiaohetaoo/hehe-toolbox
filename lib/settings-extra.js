'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["SettingsExtra"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.showStartupReport = showStartupReport;
  exports.startupCard = startupCard;
  exports.envHealthCard = envHealthCard;
  exports.drawData = drawData;
  const win = ((typeof window !== 'undefined') ? window : {});
  function errMsg(e) {
      if (e && typeof e === 'object' && 'message' in e)
          return String(e.message || '');
      return String(e);
  }
  const __root = globalThis;
  const pure = ((typeof require === 'function' ? require('./settings-extra-pure') : __root.SettingsExtraPure) || {});
  /** 主进程/页面阶段名 → 词条 key。未登记的阶段名回退显示原名。 */
  const STAGE_KEYS = pure.STAGE_KEYS || {};
  function startupCard(ctx) {
      const { T, div, btn, switchEl, Prefs, toast } = ctx;
      const card = div('card');
      card.appendChild(div('card-title', T('settings.startup')));
      card.appendChild(div('set-desc', T('settings.startupDesc')));
      card.appendChild(div('set-row', div('', div('set-label', T('settings.startupLite')), div('set-desc', T('settings.startupLiteDesc'))), div('set-control', (() => {
          let sw;
          sw = switchEl(Prefs.get('liteMode') === true, async (v) => {
              try {
                  await Prefs.set('liteMode', v);
                  if (win.AppExtras && win.AppExtras.applyLiteMode)
                      win.AppExtras.applyLiteMode(v);
                  toast(T('settings.prefSaved'), 'success', 1400);
              }
              catch (e) {
                  try {
                      sw.set(!v);
                  }
                  catch (e2) { }
                  toast(errMsg(e), 'error');
              }
          }, T('settings.startupLite'));
          return sw;
      })())));
      card.appendChild(div('set-row', div('', div('set-label', T('settings.startupView')), div('set-desc', T('settings.startupViewDesc'))), div('set-control', btn(T('settings.startupOpen'), 'btn-secondary', () => showStartupReport(ctx), 'timer'))));
      return card;
  }
  function startupRowList(SR, marks) {
      const list = marks || [];
      return SR ? SR.withDeltas(list) : list.map((m) => ({ name: m.name, ms: m.ms, delta: m.ms }));
  }
  function startupTotalMs(SR, marks, rows) {
      const list = marks || [];
      if (SR && SR.totalMs)
          return SR.totalMs(list);
      return rows.reduce((a, r) => Math.max(a, Number(r.ms) || 0), 0);
  }
  function startupFormat(SR, ms) {
      return SR ? SR.formatMs(ms) : ms + ' ms';
  }
  function startupFillWidth(total, delta) {
      if (!(total > 0))
          return '0%';
      return Math.max(2, Math.min(100, (delta / total) * 100)) + '%';
  }
  async function showStartupReport(ctx) {
      const { T, div, btn, invoke, toast } = ctx;
      const SR = win.StartupReport;
      let rep = null;
      try {
          rep = await invoke(win.Channels.CHANNELS.APP.STARTUP_REPORT);
      }
      catch (e) {
          toast(T('settings.startupFail', { e: win.api ? win.api.errText(e) : String(e) }), 'error');
          return;
      }
      const body = document.createElement('div');
      body.appendChild(div('field-hint', T('settings.startupHint')));
      const section = (title, marks, totalLabel) => {
          const rows = startupRowList(SR, marks);
          if (!rows.length)
              return;
          body.appendChild(div('startup-section-title', title));
          const slow = SR ? SR.slowest(marks || []) : null;
          /* 分母取最长的累计耗时，不能拿最后一行：最后一行可能是 0（例如页面
           * 还没 load 完时的 page-load），那样所有进度条宽度都会变成 0。 */
          const total = startupTotalMs(SR, marks, rows);
          for (const r of rows) {
              const row = div('startup-row');
              const stageKey = STAGE_KEYS[r.name];
              row.appendChild(div('startup-name', stageKey ? T(stageKey) : r.name));
              const barWrap = div('startup-bar');
              const fill = div('startup-bar-fill');
              fill.style.width = startupFillWidth(total, r.delta);
              if (slow && slow.name === r.name)
                  fill.classList.add('slow');
              barWrap.appendChild(fill);
              row.appendChild(barWrap);
              row.appendChild(div('startup-ms', startupFormat(SR, r.delta)));
              body.appendChild(row);
          }
          body.appendChild(div('field-hint', totalLabel.replace('{t}', startupFormat(SR, total))));
      };
      const mainMarks = (rep && rep.marks) || [];
      section(T('settings.startupMain'), mainMarks, T('settings.startupMainTotal'));
      const navMarks = SR ? SR.fromNavigation(win.performance) : [];
      section(T('settings.startupPage'), navMarks, T('settings.startupPageTotal'));
      const m = win.ui.modal({
          title: T('settings.startupTitle'),
          width: 600,
          body,
          foot: [btn(T('common.close'), 'btn-secondary', () => m.close())],
      });
  }
  function appendHealthDepRows(card, ctx, healthDeps) {
      const { T, div, h } = ctx;
      for (const item of healthDeps.filter((d) => d.required)) {
          const row = div('env-row');
          row.appendChild(h('span', { class: 'env-dot ' + (item.ok ? 'ok' : 'bad') }));
          row.appendChild(div('env-name', item.name));
          row.appendChild(h('span', { class: 'env-state' }, item.ok ? T('settings.envReady') : T('settings.envMissing')));
          card.appendChild(row);
      }
  }
  function appendHealthPathIssues(card, ctx, health) {
      const { T, div } = ctx;
      const dup = health.path.duplicates;
      const miss = health.path.missing;
      if (dup.length || miss.length) {
          const issues = [];
          if (dup.length)
              issues.push(T('settings.envPathDup', { n: dup.length }));
          if (miss.length)
              issues.push(T('settings.envPathMissing', { n: miss.length }));
          card.appendChild(div('field-hint', issues.join(' · ')));
          if (miss.length) {
              card.appendChild(div('field-hint mono env-path', miss.slice(0, 6).join('\n')));
          }
      }
      else if (health.path.total > 0) {
          card.appendChild(div('field-hint', T('settings.envPathOk', { n: health.path.total })));
      }
  }
  function appendHealthRepair(card, ctx, opts, health, healthStatus) {
      const { T, div, h, btn } = ctx;
      const { isDesktop, installFfmpegEngine, installCatalogApp, render } = opts;
      if (!health.deps.missing.length || !isDesktop)
          return;
      const repairBtn = btn(T('settings.envRepair'), 'btn-sm btn-secondary', async () => {
          repairBtn.disabled = true;
          for (const miss of health.deps.missing) {
              const orig = opts.items.find((x) => x.id === miss.id);
              if (!orig)
                  continue;
              healthStatus.textContent = T('settings.envRepairing', { name: miss.name });
              try {
                  if (orig.kind === 'engine') {
                      await installFfmpegEngine(orig, healthStatus, h('span'), null, null, () => { });
                  }
                  else if (orig.appId) {
                      await installCatalogApp(orig.appId, healthStatus, null, () => { });
                  }
              }
              catch (e) { /* 单个失败继续下一个；最终以重新检测为准 */ }
          }
          healthStatus.textContent = T('settings.envRepairDone');
          render();
      }, 'settings');
      card.appendChild(div('dep-actions', repairBtn));
  }
  function envHealthCard(ctx, opts) {
      const { T, div, h, icon } = ctx;
      const EH = win.EnvHealth;
      if (!EH || !EH.summarize)
          return null;
      const { healthDeps, envPath } = opts;
      const health = EH.summarize({
          deps: healthDeps,
          pathEntries: (envPath && envPath.entries) || [],
      });
      const card = div('card dep-health');
      const head = div('dep-health-head');
      head.appendChild(div('card-title', icon('activity'), ' ' + T('settings.envHealth')));
      head.appendChild(h('span', {
          class: 'tag ' + (health.ok ? 'tag-green' : 'tag-orange'),
      }, health.ok ? T('settings.envHealthOk') : T('settings.envHealthWarn')));
      card.appendChild(head);
      card.appendChild(div('set-desc', T('settings.envHealthDesc', {
          ready: health.deps.ready,
          total: health.deps.required,
          dup: health.path.duplicates.length,
          missing: health.path.missing.length,
      })));
      appendHealthDepRows(card, ctx, healthDeps);
      appendHealthPathIssues(card, ctx, health);
      const healthStatus = div('dep-status', '');
      card.appendChild(healthStatus);
      appendHealthRepair(card, ctx, opts, health, healthStatus);
      return card;
  }
  /* ============ 配置迁移 ============ */
  function migrationErrorText(T, code) {
      return pure.migrationErrorText(T, code);
  }
  async function drawData(ctx, body, token, hooks) {
      const { T, Channels, state, render, isDesktop, invoke, div, h, btn, toast, switchEl, confirmBox } = ctx;
      const getToken = hooks.getToken;
      const drawCrashSection = hooks.drawCrashSection;
      const drawFactorySection = hooks.drawFactorySection;
      async function readMigrationStore() {
          const out = {};
          for (const def of win.ConfigBundle.KEYS) {
              try {
                  out[def.key] = await invoke(Channels.CHANNELS.STORE.GET, def.key, null);
              }
              catch (e) {
                  out[def.key] = null;
              }
          }
          return out;
      }
      function passwordInput() {
          return h('input', {
              class: 'input', type: 'password', autocomplete: 'new-password',
              placeholder: T('migrate.passPlaceholder'),
          });
      }
      function exportConfig() {
          const CB = win.ConfigBundle;
          if (!CB) {
              toast(T('migrate.unavailable'), 'error');
              return;
          }
          const modalBody = document.createElement('div');
          modalBody.appendChild(div('field-hint', T('migrate.exportHint')));
          const pass = passwordInput();
          modalBody.appendChild(div('set-label', T('migrate.passLabel')));
          modalBody.appendChild(pass);
          modalBody.appendChild(div('field-hint', T('migrate.passHint')));
          const clipSwitch = switchEl(false, null, T('migrate.includeClipboard'));
          modalBody.appendChild(div('set-row', div('', div('set-label', T('migrate.includeClipboard')), div('set-desc', T('migrate.includeClipboardDesc'))), div('set-control', clipSwitch)));
          let exportBusy = false;
          let exportBtn;
          exportBtn = btn(T('migrate.exportBtn'), 'btn-primary', async () => {
              const pwd = String(pass.value || '');
              if (pwd && pwd.length < 6) {
                  toast(T('migrate.errWeak'), 'warn');
                  return;
              }
              if (exportBusy)
                  return;
              exportBusy = true;
              exportBtn.disabled = true;
              try {
                  const store = await readMigrationStore();
                  /* appVersion 来自 APP.GET_INFO，不是 App.state：
                   * state 里没有 appVersion 字段（只有 favorites/recents/tabs/view/
                   * collapsed/hotkeys/toolOrder），原来的 win.App.state.appVersion
                   * 永远是 undefined → 导出的配置包 appVersion 恒为 ''。
                   * GET_INFO 失败不阻塞导出（仅元信息缺失）。 */
                  let appVer = '';
                  try {
                      const info = await invoke(Channels.CHANNELS.APP.GET_INFO);
                      appVer = (info?.appVersion) || '';
                  }
                  catch (e) { }
                  const bundle = CB.build(store, {
                      includeClipboard: clipSwitch.classList.contains('on'),
                      appVersion: appVer,
                  });
                  let text;
                  if (pwd) {
                      const env = await CB.encrypt(bundle, pwd);
                      text = JSON.stringify(env, null, 2);
                  }
                  else {
                      text = JSON.stringify(bundle, null, 2);
                  }
                  /* FS.READ_TEXT 单次上限 8 MB，导出的包如果超过这个体积，
                   * 用户会在导入时才发现读不回来。导出时就拦住并说明。 */
                  if (new TextEncoder().encode(text).length > CB.MAX_BYTES) {
                      toast(T('migrate.errExportLarge'), 'warn', 5000);
                      return;
                  }
                  const out = await invoke(Channels.CHANNELS.DIALOG.SAVE, {
                      title: T('migrate.exportTitle'),
                      defaultPath: pure.exportConfigFileName(),
                      filters: [{ name: 'JSON', extensions: ['json'] }],
                  });
                  if (!out)
                      return;
                  await invoke(Channels.CHANNELS.FS.WRITE_TEXT, out, text);
                  m.close();
                  toast(T('migrate.exportOk', { p: out }), 'success', 4000);
              }
              catch (e) {
                  toast(T('migrate.exportFail', { e: (win.api && win.api.errText) ? win.api.errText(e) : errMsg(e) }), 'error');
              }
              finally {
                  exportBusy = false;
                  exportBtn.disabled = false;
              }
          }, 'download');
          const m = win.ui.modal({
              title: T('migrate.exportTitle'),
              width: 560,
              body: modalBody,
              foot: [btn(T('common.cancel'), 'btn-secondary', () => m.close()), exportBtn],
          });
          setTimeout(() => { try {
              pass.focus();
          }
          catch (e) { } }, 0);
      }
      function askPassword() {
          return new Promise((resolve) => {
              let done = false;
              const finish = (v) => { if (done)
                  return; done = true; resolve(v); };
              const modalBody = document.createElement('div');
              modalBody.appendChild(div('field-hint', T('migrate.importPassHint')));
              const pass = passwordInput();
              modalBody.appendChild(pass);
              const m = win.ui.modal({
                  title: T('migrate.importPassTitle'),
                  width: 460,
                  body: modalBody,
                  onClose: () => finish(null),
                  foot: [
                      btn(T('common.cancel'), 'btn-secondary', () => { finish(null); m.close(); }),
                      btn(T('migrate.importContinue'), 'btn-primary', () => { finish(String(pass.value || '')); m.close(); }, 'unlock'),
                  ],
              });
              setTimeout(() => { try {
                  pass.focus();
              }
              catch (e) { } }, 0);
          });
      }
      async function pickConfigFile() {
          try {
              const file = await invoke(Channels.CHANNELS.DIALOG.OPEN, {
                  properties: ['openFile'],
                  filters: [{ name: 'JSON', extensions: ['json'] }],
              });
              if (!file)
                  return { ok: false };
              return { ok: true, path: String(Array.isArray(file) ? file[0] : file) };
          }
          catch (e) {
              toast(T('migrate.importFail', { e: (win.api && win.api.errText) ? win.api.errText(e) : String(e) }), 'error');
              return { ok: false };
          }
      }
      async function loadConfigRaw(CB, filePath) {
          try {
              const r = await invoke(Channels.CHANNELS.FS.READ_TEXT, filePath);
              const text = (r && typeof r === 'object' && 'content' in r) ? r.content : r;
              if (!text || String(text).length > CB.MAX_BYTES) {
                  toast(T('migrate.errLarge'), 'error');
                  return { ok: false };
              }
              return { ok: true, raw: JSON.parse(String(text)) };
          }
          catch (e) {
              toast(T('migrate.importFail', { e: (win.api && win.api.errText) ? win.api.errText(e) : String(e) }), 'error');
              return { ok: false };
          }
      }
      async function importConfig() {
          const CB = win.ConfigBundle;
          if (!CB) {
              toast(T('migrate.unavailable'), 'error');
              return;
          }
          const picked = await pickConfigFile();
          if (!picked.ok)
              return;
          const path = picked.path || '';
          const loaded = await loadConfigRaw(CB, path);
          if (!loaded.ok)
              return;
          const raw = loaded.raw || {};
          let passphrase = '';
          if (raw && raw.format === CB.ENCRYPTED_FORMAT) {
              passphrase = await askPassword();
              if (passphrase == null)
                  return;
          }
          const opened = await CB.open(raw, passphrase);
          if (!opened.ok) {
              toast(migrationErrorText(T, opened.error || ''), 'error', 5000);
              return;
          }
          showImportPreview(opened.bundle || {}, path);
      }
      function showImportPreview(bundle, path) {
          const CB = win.ConfigBundle;
          const list = CB.preview(bundle);
          const modalBody = document.createElement('div');
          modalBody.appendChild(div('field-hint', T('migrate.previewHint', { p: path })));
          if (!list.length) {
              /* 校验合法但没有任何可迁移键（例如手工构造的空 data）：预览里说明，
               * 同时禁用导入按钮，别让用户确认一圈得到「导入成功」却什么都没变。 */
              modalBody.appendChild(div('empty-tip', T('migrate.empty')));
          }
          else {
              const customApps = [];
              const wrap = div('migrate-list');
              for (const it of list) {
                  wrap.appendChild(div('migrate-row', div('migrate-row-name', T('migrate.key.' + it.key, it.label)), div('migrate-row-count', T('migrate.count', { n: it.count }))));
                  if (Array.isArray(it.customApps)) {
                      for (const ca of it.customApps) {
                          customApps.push(ca);
                          const line = div('migrate-row', div('migrate-row-name', ca.name || ''), div('migrate-row-count mono', { style: { whiteSpace: 'normal', wordBreak: 'break-all', textAlign: 'left' } }, '[' + ca.kindId + '] ' + ca.path));
                          wrap.appendChild(line);
                      }
                  }
              }
              modalBody.appendChild(wrap);
              if (customApps.length) {
                  modalBody.appendChild(div('field-err', T('migrate.superDropWarn')));
              }
          }
          modalBody.appendChild(div('field-hint', T('migrate.overwriteHint')));
          const hasCustomApps = list.some((it) => Array.isArray(it.customApps) && it.customApps.length > 0);
          const importBtn = btn(T('migrate.importBtn'), 'btn-primary', async () => {
              const ok = await confirmBox({
                  title: T('migrate.importTitle'),
                  message: T('migrate.confirm') + (hasCustomApps ? '\n\n' + T('migrate.superDropConfirm') : ''),
                  danger: true,
                  okText: T('migrate.importBtn'),
              });
              if (!ok)
                  return;
              m.close();
              await applyImport(bundle);
          }, 'upload');
          if (!list.length)
              importBtn.disabled = true;
          const m = win.ui.modal({
              title: T('migrate.importTitle'),
              width: 560,
              body: modalBody,
              foot: [
                  btn(T('common.cancel'), 'btn-secondary', () => m.close()),
                  importBtn,
              ],
          });
      }
      async function backupImportKeys(keys) {
          const previous = {};
          /* 【先备份再写】任何一个键读失败就整体放弃，保证回滚一定有真原值。 */
          for (const key of keys) {
              try {
                  previous[key] = await invoke(Channels.CHANNELS.STORE.GET, key, null);
              }
              catch (e) {
                  toast(T('migrate.applyFail', { k: key, e: (win.api && win.api.errText) ? win.api.errText(e) : errMsg(e) }), 'error', 6000);
                  return { ok: false };
              }
          }
          return { ok: true, previous };
      }
      async function writeImportedKeys(keys, previous, bundle) {
          const written = [];
          const data = (bundle.data || {});
          const cfg = win.ConfigBundle;
          for (const key of keys) {
              /* settings 要合并而不是替换：包里没有的本机键不能在导入时被顺手删掉。 */
              const value = key === 'settings' && cfg && cfg.mergeSettings
                  ? cfg.mergeSettings(previous[key], data[key])
                  : data[key];
              try {
                  await invoke(Channels.CHANNELS.STORE.SET, key, value);
                  written.push(key);
              }
              catch (e) {
                  /* 写失败：把已经写进去的键恢复原值。恢复本身失败只能记录，
                   * 但必须把真实错误告诉用户，不能假装导入成功。 */
                  for (const k of written.reverse()) {
                      try {
                          await invoke(Channels.CHANNELS.STORE.SET, k, previous[k]);
                      }
                      catch (e2) { }
                  }
                  toast(T('migrate.applyFail', { k: key, e: (win.api && win.api.errText) ? win.api.errText(e) : errMsg(e) }), 'error', 6000);
                  return { ok: false };
              }
          }
          return { ok: true };
      }
      async function applyImport(bundle) {
          const keys = Object.keys((bundle && bundle.data) || {});
          if (!keys.length) {
              toast(T('migrate.empty'), 'info', 3000);
              return;
          }
          const backup = await backupImportKeys(keys);
          if (!backup.ok)
              return;
          const written = await writeImportedKeys(keys, backup.previous || {}, bundle);
          if (!written.ok)
              return;
          toast(T('migrate.applyOk'), 'success', 1800);
          setTimeout(() => { try {
              if (win.location && win.location.reload)
                  win.location.reload();
          }
          catch (e) { } }, 900);
      }
      function collectClipImages(prevClip) {
          return pure.collectClipImages(prevClip);
      }
      async function clearClipHistory(prevRecents) {
          try {
              await invoke(Channels.CHANNELS.STORE.SET, 'clipHistory', []);
              return true;
          }
          catch (e) {
              /* 两个键不是原子写入：最近使用已经清掉、剪贴板没清掉时，
               * 不能只报失败就结束，否则重启后最近使用凭空消失、剪贴板还在。 */
              try {
                  await invoke(Channels.CHANNELS.STORE.SET, 'recents', prevRecents);
              }
              catch (e2) { /* 恢复失败只能保留上一轮的值 */ }
              toast(T('data.clearFail') + errMsg(e), 'error');
              return false;
          }
      }
      async function readClipHistorySafe() {
          try {
              const oldHist = await invoke(Channels.CHANNELS.STORE.GET, 'clipHistory', []);
              return Array.isArray(oldHist) ? oldHist : [];
          }
          catch (e) {
              return [];
          }
      }
      async function clearAllData() {
          if (!(await confirmBox({ title: T('data.clear'), message: T('data.clearConfirm'), danger: true, okText: T('data.clearBtn') })))
              return;
          const prevRecents = Array.isArray(state.recents) ? state.recents.slice() : [];
          const prevClip = await readClipHistorySafe();
          try {
              await invoke(Channels.CHANNELS.STORE.SET, 'recents', []);
          }
          catch (e) {
              toast(T('data.clearFail') + errMsg(e), 'error');
              return;
          }
          if (!(await clearClipHistory(prevRecents)))
              return;
          state.recents = [];
          /* 剪贴板历史里的图片单独存在 userData/clip-img：只清数组会留下孤儿 png。 */
          const oldImgs = collectClipImages(prevClip);
          if (oldImgs.length && Channels.CHANNELS.CLIP && Channels.CHANNELS.CLIP.REMOVE_IMAGES) {
              try {
                  await invoke(Channels.CHANNELS.CLIP.REMOVE_IMAGES, oldImgs);
              }
              catch (e) { /* 尽力而为，删不掉不影响清空结果 */ }
          }
          /* 剪贴板历史页若还保活在内存里，通知应用丢掉这一页的保活快照。 */
          if (win.App && typeof win.App.dropKeptPage === 'function') {
              try {
                  win.App.dropKeptPage('clipboard-history');
              }
              catch (e) { }
          }
          toast(T('data.clearOk'), 'success');
          render();
      }
      let userData = T('settings.browserMode');
      if (isDesktop) {
          try {
              const info = await invoke(Channels.CHANNELS.APP.GET_INFO);
              userData = (info && info.userData) || userData;
          }
          catch (e) { }
      }
      if (token !== undefined && token !== getToken())
          return;
      body.appendChild(div('set-row', div('', div('set-label', T('data.dir')), div('set-desc', T('data.dirDesc')), div('set-desc mono', userData)), div('set-control', btn(T('data.openDir'), 'btn-sm btn-secondary', async () => {
          if (!isDesktop)
              return toast(T('settings.browserNA'), 'warn');
          try {
              await invoke(Channels.CHANNELS.FS.OPEN_PATH, userData);
          }
          catch (e) {
              toast(errMsg(e), 'error');
          }
      }))));
      body.appendChild(div('set-row', div('', div('set-label', T('data.clear')), div('set-desc', T('data.clearDesc'))), div('set-control', btn(T('data.clearBtn'), 'btn-sm btn-danger-plain', () => clearAllData()))));
      body.appendChild(div('set-row', div('', div('set-label', T('data.privacy')), div('set-desc', T('data.privacyDesc')))));
      /* ---- 剪贴板隐私开关 ---- */
      let clipPaused = false;
      let clipClearOnExit = false;
      try {
          clipPaused = (await invoke(Channels.CHANNELS.STORE.GET, 'settings.clipPaused', false)) === true;
          clipClearOnExit = (await invoke(Channels.CHANNELS.STORE.GET, 'settings.clipClearOnExit', false)) === true;
      }
      catch (e) { }
      if (token !== undefined && token !== getToken())
          return;
      let pauseSw;
      pauseSw = switchEl(clipPaused, async (v) => {
          try {
              await invoke(Channels.CHANNELS.STORE.SET, 'settings.clipPaused', v);
              /* 剪贴板历史页读这个全局标记；不必等它下一次 IPC 轮询。 */
              win.__clipPaused = v;
              toast(T('settings.prefSaved'), 'success', 1400);
          }
          catch (e) {
              try {
                  pauseSw.set(!v);
              }
              catch (e2) { }
              toast(errMsg(e), 'error');
          }
      }, T('data.clipPause'));
      body.appendChild(div('set-row', div('', div('set-label', T('data.clipPause')), div('set-desc', T('data.clipPauseDesc'))), div('set-control', pauseSw)));
      let clearExitSw;
      clearExitSw = switchEl(clipClearOnExit, async (v) => {
          try {
              await invoke(Channels.CHANNELS.STORE.SET, 'settings.clipClearOnExit', v);
              toast(T('settings.prefSaved'), 'success', 1400);
          }
          catch (e) {
              try {
                  clearExitSw.set(!v);
              }
              catch (e2) { }
              toast(errMsg(e), 'error');
          }
      }, T('data.clipClearExit'));
      body.appendChild(div('set-row', div('', div('set-label', T('data.clipClearExit')), div('set-desc', T('data.clipClearExitDesc'))), div('set-control', clearExitSw)));
      /* ---- 配置迁移：导出/导入 ---- */
      body.appendChild(div('set-row', div('', div('set-label', T('migrate.title')), div('set-desc', T('migrate.desc'))), div('set-control', btn(T('migrate.export'), 'btn-sm btn-secondary', () => exportConfig(), 'download'), btn(T('migrate.import'), 'btn-sm btn-secondary', () => importConfig(), 'upload'))));
      await drawCrashSection(body, token);
      if (token !== undefined && token !== getToken())
          return;
      drawFactorySection(body, token);
  }

  return exports;
});
