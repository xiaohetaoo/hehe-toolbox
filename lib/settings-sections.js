'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["SettingsSections"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.createSections = createSections;
  function errMsg(e) {
      if (e && typeof e === 'object' && 'message' in e)
          return String(e.message || '');
      return String(e);
  }
  function createSections(deps) {
      const { ctx, win, T, Channels, render, Prefs, PREF_GROUPS, MN, changeTheme, ACCENTS, setAccent, syncDangerousState, invoke, isDesktop, div, h, icon, btn, toast, switchEl, confirmBox, requestAnimationFrame, fmtBytes, installCatalogApp, drawGeneralBasics, drawGeneralTuning, drawGeneralHotkeys, flashSaved, makeResetBtn, getDrawToken, getCurrentAccent, peekFocusDangerCap, clearFocusDangerCap, } = deps;
      /* 来自 lib/settings-panel.js 的设置分区实现（R411 拆分，逐字迁移并改为显式依赖）。 */
      async function drawTray(body, token) {
          const TA = win.TrayActions;
          if (!TA || !TA.all) {
              body.appendChild(div('empty-tip', T('settings.trayUnavailable')));
              return;
          }
          let stored = null;
          let readFailed = false;
          try {
              stored = await invoke(Channels.CHANNELS.STORE.GET, 'settings.trayActions', null);
          }
          catch (e) {
              readFailed = true;
              console.error('读取托盘快捷项失败', e);
          }
          if (token !== undefined && token !== getDrawToken())
              return;
          if (readFailed) {
              body.appendChild(div('empty-tip', T('settings.trayUnavailable')));
              return;
          }
          const actions = TA.all();
          const visible = new Set(TA.normalize(stored));
          const card = div('card');
          card.appendChild(div('card-title', T('settings.trayMenu')));
          card.appendChild(div('field-hint', T('settings.trayMenuDesc')));
          const list = div('tray-list');
          const inputs = [];
          for (const item of actions) {
              const cb = h('input', { class: 'checkbox', type: 'checkbox' });
              cb.checked = visible.has(item.id);
              const row = h('label', { class: 'tray-item' }, cb, h('span', { class: 'tray-item-name' }, T('settings.trayAction.' + item.id)));
              cb.addEventListener('change', async () => {
                  const next = actions
                      .filter((a) => {
                      const input = inputs.find((x) => x.id === a.id);
                      return input && input.cb.checked;
                  })
                      .map((a) => a.id);
                  list.querySelectorAll('input').forEach((x) => { x.disabled = true; });
                  try {
                      await invoke(Channels.CHANNELS.APP.SET_TRAY_ACTIONS, next);
                      toast(T('settings.traySaved'), 'success', 1600);
                  }
                  catch (e) {
                      toast(errMsg(e), 'error');
                      cb.checked = !cb.checked;
                  }
                  finally {
                      list.querySelectorAll('input').forEach((x) => { x.disabled = false; });
                  }
              });
              inputs.push({ id: item.id, cb });
              list.appendChild(row);
          }
          card.appendChild(list);
          card.appendChild(div('field-hint', T('settings.trayFixed')));
          const reset = btn(T('settings.trayReset'), 'btn-sm', async () => {
              const def = TA.defaults();
              try {
                  /* 同勾选逻辑：由主进程统一写 store 并重建菜单，避免双写半成功。 */
                  await invoke(Channels.CHANNELS.APP.SET_TRAY_ACTIONS, def);
                  for (const x of inputs)
                      x.cb.checked = def.indexOf(x.id) !== -1;
                  toast(T('settings.trayResetDone'), 'success', 1600);
              }
              catch (e) {
                  toast(errMsg(e), 'error');
              }
          });
          card.appendChild(div('set-row', div('', div('set-desc', T('settings.trayResetDesc'))), div('set-control', reset)));
          body.appendChild(card);
      }
      /* 来自 lib/settings-panel.js 的设置分区实现（R411 拆分，逐字迁移并改为显式依赖）。 */
      async function drawSuperDrop(body, token) {
          if (!win.SettingsDeps)
              return;
          return win.SettingsDeps.drawSuperDrop(ctx, body, token, { getToken: () => getDrawToken(), installCatalogApp });
      }
      /* 来自 lib/settings-panel.js 的设置分区实现（R411 拆分，逐字迁移并改为显式依赖）。 */
      async function drawDeps(body, token) {
          if (!win.SettingsDeps)
              return;
          return win.SettingsDeps.drawDeps(ctx, body, token, { getToken: () => getDrawToken(), installCatalogApp });
      }
      /* 来自 lib/settings-panel.js 的设置分区实现（R411 拆分，逐字迁移并改为显式依赖）。 */
      function drawDefaults(body, token) {
          if (!win.PrefsSpec) {
              body.appendChild(div('set-row', div('', div('set-desc', T('settings.prefGroup.unavailable')))));
              return;
          }
          const SPECS = win.PrefsSpec.SPECS;
          for (const g of PREF_GROUPS) {
              const card = div('card');
              card.appendChild(div('card-title', T(g.title)));
              for (const key of g.keys) {
                  const spec = SPECS[key];
                  if (!spec)
                      continue; // 规格表改了名字时不会整页炸
                  const row = div('set-row', div('', div('set-label', T('pref.' + key)), div('set-desc', T('pref.' + key + '.desc'))));
                  const cur = Prefs.get(key);
                  let ctrl;
                  if (spec.type === 'bool') {
                      /* 布尔项用开关；回调里写 store 并提示。 */
                      ctrl = switchEl(cur === true, async (v) => {
                          try {
                              await Prefs.set(key, v);
                              if (key === 'liteMode' && win.AppExtras && win.AppExtras.applyLiteMode)
                                  win.AppExtras.applyLiteMode(v);
                              flashSaved(row);
                              toast(T('settings.prefSaved'), 'success', 1400);
                          }
                          catch (e) {
                              toast(errMsg(e), 'error');
                              ctrl.set(!v);
                          }
                      }, T('pref.' + key));
                  }
                  else {
                      ctrl = h('select', { class: 'select input-sm', 'aria-label': T('pref.' + key) });
                      for (let n = spec.min; n <= spec.max; n += spec.step) {
                          const label = spec.unit ? (n + ' ' + spec.unit) : String(n);
                          ctrl.appendChild(h('option', { value: String(n) }, label));
                      }
                      ctrl.value = String(win.PrefsSpec.normalize(key, cur));
                      ctrl.addEventListener('change', async () => {
                          try {
                              const n = await Prefs.set(key, ctrl.value);
                              ctrl.value = String(n);
                              flashSaved(row);
                              toast(T('settings.prefSaved'), 'success', 1400);
                          }
                          catch (e) {
                              ctrl.value = String(Prefs.get(key));
                              toast(errMsg(e), 'error');
                          }
                      });
                  }
                  const resetBtn = makeResetBtn(async () => {
                      if (spec.type === 'bool') {
                          const v = spec.def === true;
                          await Prefs.set(key, v);
                          ctrl.set(v);
                          if (key === 'liteMode' && win.AppExtras && win.AppExtras.applyLiteMode)
                              win.AppExtras.applyLiteMode(v);
                      }
                      else {
                          const n = await Prefs.set(key, spec.def);
                          ctrl.value = String(n);
                      }
                  });
                  row.appendChild(div('set-control', ctrl, resetBtn));
                  card.appendChild(row);
              }
              body.appendChild(card);
          }
          if (token !== undefined && token !== getDrawToken())
              return;
      }
      /* 来自 lib/settings-panel.js 的设置分区实现（R411 拆分，逐字迁移并改为显式依赖）。 */
      function drawAppearance(body, token) {
          /* ---- 第一块：明暗模式 ---- */
          const row = div('set-row', div('', div('set-label', T('settings.mode')), div('set-desc', T('settings.appearanceDesc'))));
          body.appendChild(row);
          const grid = div('theme-cards');
          const MODES = [
              { id: 'light', name: T('settings.mode.light') },
              { id: 'dark', name: T('settings.mode.dark') },
              { id: 'system', name: T('settings.mode.system') }
          ];
          let currentMode = null;
          const cards = [];
          const MODE_VARS = {
              light: { page: 'var(--l-page-bg)', card: 'var(--l-card-bg)', line: 'var(--l-border)', primary: 'var(--l-primary)' },
              dark: { page: 'var(--d-page-bg)', card: 'var(--d-card-bg)', line: 'var(--d-border)', primary: 'var(--d-primary)' }
          };
          function preview(m) {
              const pv = div('theme-preview');
              const isSystem = m.id === 'system';
              // 跟随系统：左浅右深拼接
              pv.style.background = isSystem
                  ? 'linear-gradient(115deg, var(--l-page-bg) 49.5%, var(--d-page-bg) 50.5%)'
                  : MODE_VARS[m.id].page;
              const v = MODE_VARS[isSystem ? 'light' : m.id];
              const v2 = MODE_VARS[isSystem ? 'dark' : m.id];
              const bar = div('tp-titlebar');
              bar.style.background = isSystem
                  ? 'linear-gradient(115deg, var(--l-card-bg) 49.5%, var(--d-card-bg) 50.5%)'
                  : v.card;
              const bodyEl = div('tp-body');
              const side = div('tp-side');
              side.style.background = isSystem
                  ? 'linear-gradient(115deg, var(--l-card-bg) 49.5%, var(--d-card-bg) 50.5%)'
                  : v.card;
              const content = div('tp-content');
              for (let i = 0; i < 3; i++) {
                  const line = div('tp-line');
                  if (i === 0) {
                      // 第一根用主题主色，让预览体现当前配色
                      line.style.background = isSystem
                          ? 'linear-gradient(115deg, var(--l-primary) 49.5%, var(--d-primary) 50.5%)'
                          : v.primary;
                      line.style.height = '16px';
                      line.style.borderRadius = '4px';
                      line.style.width = '70%';
                  }
                  else {
                      line.style.background = i === 1 ? v.line : v2.line;
                  }
                  content.appendChild(line);
              }
              bodyEl.appendChild(side);
              bodyEl.appendChild(content);
              pv.appendChild(bar);
              pv.appendChild(bodyEl);
              const check = div('tc-check', icon('check'));
              check.style.position = 'absolute';
              pv.style.position = 'relative';
              pv.appendChild(check);
              return pv;
          }
          function refreshSelected() {
              cards.forEach(c => c.el.classList.toggle('selected', c.mode === currentMode));
          }
          for (const m of MODES) {
              const card = div('theme-card');
              card.appendChild(preview(m));
              card.appendChild(div('tc-name2', MN(m) + (m.id === 'system' ? T('settings.mode.auto') : '')));
              card.addEventListener('click', async (e) => {
                  const rect = card.getBoundingClientRect();
                  await changeTheme(m.id, { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
                  /* 分区已切走时这张卡属于已丢弃的 DOM，别再改 currentMode（R24-33）。 */
                  if (token !== undefined && token !== getDrawToken())
                      return;
                  let savedMode = m.id;
                  try {
                      savedMode = await invoke(Channels.CHANNELS.STORE.GET, 'settings.theme', m.id);
                  }
                  catch (err) {
                      savedMode = m.id;
                  }
                  if (token !== undefined && token !== getDrawToken())
                      return;
                  currentMode = savedMode || m.id;
                  refreshSelected();
              });
              cards.push({ el: card, mode: m.id });
              grid.appendChild(card);
          }
          invoke(Channels.CHANNELS.STORE.GET, 'settings.theme', 'system').then((m) => {
              const modeVal = (typeof m === 'string' && m) ? m : 'system';
              if (token !== undefined && token !== getDrawToken())
                  return;
              currentMode = modeVal;
              refreshSelected();
          }).catch(() => { });
          // 主题卡片放在标题下方独立区域
          row.style.display = 'block';
          row.appendChild(grid);
          row.appendChild(div('set-control', makeResetBtn(async () => {
              await changeTheme('system');
              currentMode = 'system';
              refreshSelected();
          })));
          /* ---- 第二块：配色主题 ---- */
          const row2 = div('set-row', div('', div('set-label', T('settings.accent')), div('set-desc', T('settings.accentDesc'))));
          body.appendChild(row2);
          const accentGrid = div('accent-grid');
          const accentSwatches = [];
          function refreshAccent() {
              accentSwatches.forEach(sw => sw.el.classList.toggle('selected', sw.id === getCurrentAccent()));
          }
          for (const a of ACCENTS) {
              const card = div('accent-card');
              card.dataset.accent = a.id; // 预览块用 data-accent 取到该套主题的 CSS 变量
              const sw = div('accent-swatches');
              // 上下两个色点分别取该主题的浅色主色与深色主色
              const lightDot = div('accent-dot light');
              const darkDot = div('accent-dot dark');
              sw.appendChild(lightDot);
              sw.appendChild(darkDot);
              card.appendChild(sw);
              card.appendChild(div('tc-name2', a.name));
              card.appendChild(div('accent-desc', a.desc));
              card.addEventListener('click', async () => {
                  try {
                      await invoke(Channels.CHANNELS.STORE.SET, 'settings.accent', a.id);
                  }
                  catch (e) {
                      if (isDesktop) {
                          toast(T('settings.accentFail', { err: errMsg(e) }), 'error');
                          return;
                      }
                  }
                  setAccent(a.id);
                  refreshAccent();
                  toast(T('settings.accentOk', { name: a.name }), 'success', 1200);
              });
              accentSwatches.push({ el: card, id: a.id });
              accentGrid.appendChild(card);
          }
          refreshAccent();
          row2.style.display = 'block';
          row2.appendChild(accentGrid);
          row2.appendChild(div('set-control', makeResetBtn(async () => {
              try {
                  await invoke(Channels.CHANNELS.STORE.SET, 'settings.accent', 'polar');
              }
              catch (e) {
                  if (isDesktop)
                      throw e;
              }
              setAccent('polar');
              refreshAccent();
          })));
          // 侧边栏收起已由侧栏底部按钮提供，此处不再重复放开关
      }
      /* 来自 lib/settings-panel.js 的设置分区实现（R411 拆分，逐字迁移并改为显式依赖）。 */
      async function drawDanger(body, token) {
          let info = null;
          try {
              info = await invoke(Channels.CHANNELS.DANGEROUS.LIST);
          }
          catch (e) {
              if (token !== undefined && token !== getDrawToken())
                  return;
              body.appendChild(div('field-err', T('danger.readFail', { err: errMsg(e) })));
              return;
          }
          if (token !== undefined && token !== getDrawToken())
              return;
          const infoObj = info;
          const caps = (infoObj && Array.isArray(infoObj.caps)) ? infoObj.caps : [];
          const banner = div('danger-banner');
          const bannerTitleEl = div('danger-banner-title', icon('alert'), h('span', null, ''));
          const bannerTextEl = div('danger-banner-text');
          // 原地更新横幅，不重建整页：否则页面闪一下，异步绘制期间滚动也会被重置回顶部
          const updateDangerBanner = () => {
              const enabledCount = caps.filter((c) => c && c.enabled).length;
              const title = enabledCount === 0 ? T('danger.disabled')
                  : (caps.length > 0 && enabledCount >= caps.length) ? T('danger.allEnabled')
                      : T('danger.partial', { n: enabledCount });
              bannerTitleEl.lastChild.textContent = title;
              bannerTextEl.textContent = enabledCount === 0 ? T('danger.text', { name: T('danger.category') })
                  : T('danger.partialText', { n: enabledCount });
          };
          updateDangerBanner();
          banner.append(bannerTitleEl, bannerTextEl);
          body.appendChild(banner);
          for (const c of caps) {
              const row = div('set-row danger-row');
              row.dataset.cap = c.id;
              const left = div('');
              left.appendChild(div('set-label', c.name));
              left.appendChild(div('set-desc', c.desc));
              row.appendChild(left);
              const sw = switchEl(c.enabled, async (v) => {
                  // 开启高危能力必须二次确认，且要复述具体是哪个能力
                  if (v) {
                      const ok = await confirmBox({
                          title: T('danger.enableTitle'),
                          message: T('danger.enableMsg', { name: c.name, desc: c.desc }),
                          danger: true, okText: T('danger.enableOk')
                      });
                      if (!ok) {
                          sw.set(false);
                          return;
                      }
                  }
                  try {
                      await invoke(Channels.CHANNELS.DANGEROUS.SET, c.id, v);
                      c.enabled = v;
                      updateDangerBanner();
                      if (typeof syncDangerousState === 'function') {
                          try {
                              await syncDangerousState();
                          }
                          catch (e) { }
                      }
                      toast(v ? T('danger.enabled', { name: c.name }) : T('danger.disabledToast', { name: c.name }), v ? 'warn' : 'success');
                  }
                  catch (e) {
                      sw.set(!v);
                      toast(errMsg(e), 'error');
                  }
              }, c.name);
              row.appendChild(div('set-control', sw));
              body.appendChild(row);
              if (peekFocusDangerCap() === c.id) {
                  clearFocusDangerCap(); // 只消费一次：之后的重绘不再抢焦点
                  row.classList.add('danger-row-focus');
                  setTimeout(() => row.classList.remove('danger-row-focus'), 1600);
                  requestAnimationFrame(() => {
                      try {
                          row.scrollIntoView({ block: 'center', behavior: 'smooth' });
                      }
                      catch (e) {
                          row.scrollIntoView();
                      }
                      try {
                          const swEl = row.querySelector('.switch');
                          if (swEl)
                              swEl.focus();
                      }
                      catch (e) { }
                  });
              }
          }
          const tip = div('field-hint', { style: { marginTop: '14px' } }, T('danger.tip'));
          body.appendChild(tip);
          const envNote = div('field-hint', { style: { marginTop: '4px' } }, T('danger.envNote'));
          body.appendChild(envNote);
      }
      /* 来自 lib/settings-panel.js 的设置分区实现（R411 拆分，逐字迁移并改为显式依赖）。 */
      async function drawData(body, token) {
          if (!win.SettingsExtra)
              return;
          return win.SettingsExtra.drawData(ctx, body, token, {
              getToken: () => getDrawToken(),
              drawCrashSection,
              drawFactorySection,
          });
      }
      /* 来自 lib/settings-panel.js 的设置分区实现（R411 拆分，逐字迁移并改为显式依赖）。 */
      function drawHidden(body, _token) {
          const cm = win.CardMenu;
          if (!cm || typeof cm.renderHiddenSection !== 'function') {
              body.appendChild(div('empty-tip', T('settings.hiddenEmpty')));
              return;
          }
          cm.renderHiddenSection(body);
      }
      /* 来自 lib/settings-panel.js 的设置分区实现（R411 拆分，逐字迁移并改为显式依赖）。 */
      async function drawCrashSection(body, token) {
          let info = null;
          try {
              info = await invoke(Channels.CHANNELS.APP.CRASH_INFO);
          }
          catch (e) {
              info = null;
          }
          if (token !== undefined && token !== getDrawToken())
              return;
          // 读不到（浏览器模式 / 老版本主进程）就整块不显示，不占位、不报错
          if (!info)
              return;
          const crashed = !!info.lastSessionCrashed;
          const hasLog = info.count > 0;
          const detail = div('set-row-detail');
          detail.style.display = 'none';
          detail.style.marginTop = '8px';
          const viewBtn = btn(T('crash.view'), 'btn-sm btn-secondary', async () => {
              if (detail.style.display === 'none') {
                  try {
                      const r = await invoke(Channels.CHANNELS.APP.CRASH_READ, 32 * 1024);
                      detail.innerHTML = '';
                      if (!r || !r.text) {
                          detail.appendChild(div('field-hint', T('crash.empty')));
                      }
                      else {
                          if (r.truncated)
                              detail.appendChild(div('field-hint', T('crash.truncated')));
                          // 用 <pre> 而不是 div：日志里的缩进与换行必须原样保留，
                          // 堆栈一旦折行就没法看了。用户选择复制，所以不设 user-select:none。
                          const pre = h('pre', { class: 'crash-log' }, r.text);
                          detail.appendChild(pre);
                      }
                  }
                  catch (e) {
                      detail.innerHTML = '';
                      detail.appendChild(div('field-err', T('crash.readFail', { err: errMsg(e) })));
                  }
                  detail.style.display = 'block';
              }
              else {
                  detail.style.display = 'none';
              }
          });
          viewBtn.dataset.crashView = '1';
          const row = div('set-row', div('', div('set-label', hasLog || crashed ? T('crash.title') : T('crash.titleEmpty')), div('set-desc', hasLog
              ? T('crash.descCount', { n: info.count, size: fmtBytes(info.totalBytes) })
              : T('crash.descNone')), 
          // 上次异常退出是一次性提示：这次启动告诉用户，之后就该消失
          crashed ? div('set-desc', { style: { color: 'var(--warning-text)', marginTop: '2px' } }, icon('alert'), T('crash.lastAbnormal')) : null));
          const ctl = div('set-control', { style: { display: 'flex', gap: '6px' } });
          if (hasLog)
              ctl.appendChild(viewBtn);
          ctl.appendChild(btn(T('crash.openDir'), 'btn-sm btn-text', async () => {
              try {
                  await invoke(Channels.CHANNELS.APP.CRASH_REVEAL);
              }
              catch (e) {
                  toast(errMsg(e), 'error');
              }
          }));
          if (hasLog) {
              ctl.appendChild(btn(T('crash.clear'), 'btn-sm btn-text', async () => {
                  if (!(await confirmBox({ title: T('crash.clear'), message: T('crash.clearConfirm'), okText: T('crash.clear') })))
                      return;
                  try {
                      const n = await invoke(Channels.CHANNELS.APP.CRASH_CLEAR);
                      toast(T('crash.cleared', { n: n }), 'success');
                      render();
                  }
                  catch (e) {
                      toast(errMsg(e), 'error');
                  }
              }));
          }
          row.appendChild(ctl);
          body.appendChild(row);
          body.appendChild(detail);
      }
      /* 来自 lib/settings-panel.js 的设置分区实现（R411 拆分，逐字迁移并改为显式依赖）。 */
      function drawFactorySection(body, token) {
          if (token !== undefined && token !== getDrawToken())
              return;
          const resetBtn = btn(T('data.factoryBtn'), 'btn-sm btn-danger-plain', async () => {
              if (!isDesktop)
                  return toast(T('data.factoryBrowser'), 'warn');
              if (!(await confirmBox({
                  title: T('data.factory'),
                  message: T('data.factoryConfirm'),
                  danger: true,
                  okText: T('data.factoryBtn'),
              })))
                  return;
              resetBtn.disabled = true;
              resetBtn.textContent = T('data.factoryBusy');
              try {
                  await invoke(Channels.CHANNELS.APP.FACTORY_RESET, 'RESET');
                  toast(T('data.factoryOk'), 'success');
              }
              catch (e) {
                  resetBtn.disabled = false;
                  resetBtn.textContent = T('data.factoryBtn');
                  toast(T('data.factoryFail') + errMsg(e), 'error');
              }
          });
          if (!isDesktop) {
              resetBtn.disabled = true;
              resetBtn.title = T('data.factoryBrowser');
          }
          const row = div('set-row factory-reset-row', div('', div('set-label', T('data.factory')), div('set-desc', T('data.factoryDesc'))), div('set-control', resetBtn));
          body.appendChild(row);
      }
      async function drawGeneral(body, token) {
          await drawGeneralBasics(body, token);
          if (token !== undefined && token !== getDrawToken())
              return;
          await drawGeneralTuning(body, token);
          if (token !== undefined && token !== getDrawToken())
              return;
          await drawGeneralHotkeys(body, token);
          if (win.SettingsExtra)
              body.appendChild(win.SettingsExtra.startupCard(ctx));
      }
      return {
          drawGeneral, drawTray, drawSuperDrop, drawDeps, drawDefaults, drawAppearance,
          drawDanger, drawData, drawHidden, drawCrashSection, drawFactorySection,
      };
  }

  return exports;
});
