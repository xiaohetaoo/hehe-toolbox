'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["SettingsPanel"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.register = register;
  const win = ((typeof window !== 'undefined') ? window : {});
  const sectionsModule = (win.SettingsSections || (typeof require === 'function' ? require('./settings-sections') : null));
  const feedbackModule = (win.SettingsFeedback || (typeof require === 'function' ? require('./settings-feedback') : null));
  const catalogFlowModule = (win.SettingsCatalogInstall || (typeof require === 'function' ? require('./catalog-install-flow') : null));
  async function ensureMarkdownLib() { const L = win.LazyLib; if (L && typeof L.ensure === 'function')
      await L.ensure('markdown').catch(() => { }); }
  function errMsg(e) {
      if (e && typeof e === 'object' && 'message' in e)
          return String(e.message || '');
      return String(e);
  }
  function register(ctx) {
      const { T, Channels, state, render, applyLang, applyLangLabels, KEEPALIVE_MIN, KEEPALIVE_MAX_LIMIT, applyKeepAliveLimit, Prefs, MN, changeTheme, ACCENTS, setAccent, syncDangerousState, showView, makeButtonLike, invoke, isDesktop, on, div, iconLg, h, icon, toast, switchEl, btn, confirmBox, requestAnimationFrame, fmtBytes, settingsSectionGetter, settingsSectionSetter, currentAccentGetter, langGetter, } = ctx;
      let drawToken = 0;
      let focusDangerCap = null;
      /* 当前设置页的局部分区重绘入口（由 renderSettings 设置），供刷新按钮与 App 调用。 */
      let redrawSettingsSection = null;
      let aboutCleanupLive = null;
      let aboutCleanupRegistered = false;
      /* 分区切换与页面离开共用：只清理当前关于分区还挂着的那一组订阅。 */
      function cleanupAboutSection() {
          const fn = aboutCleanupLive;
          aboutCleanupLive = null;
          if (!fn)
              return;
          try {
              fn();
          }
          catch (e) { /* 旧订阅已失效 */ }
      }
      let settingsSection = 'general';
      let currentAccent = '';
      let lang = 'zh';
      const { flashSaved, makeResetBtn } = feedbackModule.createFeedback({ T, div, btn, toast });
      function syncCrossState() {
          settingsSection = settingsSectionGetter();
          currentAccent = currentAccentGetter();
          lang = langGetter();
      }
      function renderSettings(page) {
          syncCrossState();
          page.appendChild(div('tool-header', div('th-icon', iconLg('settings')), div('', h('h2', null, T('settings.title')), h('div', { class: 'th-desc' }, T('settings.subtitle')))));
          const wrap = div('settings-wrap');
          const nav = div('settings-nav');
          const body = div('settings-body');
          const specifications = win.SettingsSpec;
          const sections = specifications
              ? specifications.sections(T)
              : [{ id: 'general', name: T('settings.general'), icon: 'settings' }];
          let current = sections.some(s => s.id === settingsSection) ? settingsSection : 'general';
          function drawBody() {
              const token = ++drawToken;
              cleanupAboutSection();
              body.innerHTML = '';
              nav.querySelectorAll('.settings-nav-item').forEach(el => el.classList.toggle('active', el.dataset.sid === current));
              const draws = { general: drawGeneral, tray: drawTray, superdrop: drawSuperDrop, deps: drawDeps, defaults: drawDefaults, appearance: drawAppearance, danger: drawDanger, about: drawAbout, hidden: drawHidden, data: drawData };
              return (draws[current] || drawData)(body, token);
          }
          redrawSettingsSection = () => {
              if (!body.isConnected)
                  return false;
              const sc = body.closest ? body.closest('.content') : null, top = sc ? sc.scrollTop : 0;
              syncCrossState();
              const done = drawBody();
              const myToken = drawToken;
              const restore = () => { if (myToken === drawToken && sc && sc.isConnected)
                  sc.scrollTop = top; };
              restore();
              Promise.resolve(done).then(restore, restore);
              return true;
          };
          for (const s of sections) {
              const item = div('settings-nav-item', icon(s.icon), ' ' + s.name);
              makeButtonLike(item, s.name);
              item.dataset.sid = s.id;
              item.addEventListener('click', () => {
                  current = s.id;
                  settingsSection = s.id;
                  settingsSectionSetter(s.id);
                  const sc = body.closest ? body.closest('.content') : null;
                  if (sc)
                      sc.scrollTop = 0;
                  drawBody();
              });
              nav.appendChild(item);
          }
          wrap.appendChild(nav);
          wrap.appendChild(body);
          page.appendChild(wrap);
          drawBody();
      }
      function hotkeyErrorText(errors) { return win.SettingsFormat.hotkeyErrorText(errors, T); }
      async function drawGeneralBasics(body, token) {
          const langRow = div('set-row', div('', div('set-label', T('settings.language')), div('set-desc', T('settings.languageDesc'))));
          const langSel = h('select', { class: 'select input-sm', 'aria-label': T('settings.language') }, h('option', { value: 'zh' }, '简体中文'), h('option', { value: 'en' }, 'English'));
          let curLang = 'zh';
          try {
              curLang = (await invoke(Channels.CHANNELS.STORE.GET, 'settings.lang', null)) || (win.i18n ? win.i18n.detect() : 'zh');
          }
          catch (e) {
              curLang = 'zh';
          }
          langSel.value = (function () {
              const norm = win.i18n && win.i18n.normalize ? win.i18n.normalize(curLang) : 'zh';
              return norm === 'en' ? 'en' : 'zh';
          })();
          langSel.addEventListener('change', async () => {
              const v = langSel.value;
              const prev = (win.i18n && win.i18n.normalize ? win.i18n.normalize(curLang) : 'zh') === 'en' ? 'en' : 'zh';
              try {
                  await invoke(Channels.CHANNELS.STORE.SET, 'settings.lang', v);
              }
              catch (e) {
                  if (isDesktop) {
                      langSel.value = prev;
                      toast(T('settings.langSaveFail', {
                          err: errMsg(e),
                      }), 'error', 2600);
                      return;
                  }
              }
              curLang = v;
              if (win.AppExtras && win.AppExtras.ensureLangReady)
                  await win.AppExtras.ensureLangReady(v);
              applyLang(v);
              settingsSectionSetter('general');
              applyLangLabels();
              toast(T('settings.langSwitched.' + (v === 'en' ? 'en' : 'zh')), 'success', 1600);
          });
          langRow.appendChild(div('set-control', langSel));
          if (token !== undefined && token !== drawToken)
              return;
          body.appendChild(langRow);
          const row1 = div('set-row', div('', div('set-label', T('settings.autostart')), div('set-desc', T('settings.autostartDesc'))));
          try {
              const enabled = Boolean(await invoke(Channels.CHANNELS.APP.GET_AUTOSTART));
              const sw = switchEl(enabled, async (v) => { try {
                  await invoke(Channels.CHANNELS.APP.SET_AUTOSTART, v);
                  toast(v ? T('settings.autostartOn') : T('settings.autostartOff'), 'success');
              }
              catch (e) {
                  toast(errMsg(e), 'error');
                  sw.set(!v);
              } }, T('settings.autostart'));
              row1.appendChild(div('set-control', sw));
          }
          catch (e) {
              row1.appendChild(div('set-control', h('span', { class: 'field-hint' }, T(isDesktop ? 'settings.autostartReadFail' : 'settings.browserNA'))));
          }
          // 后两项的 await 也要各自兜底：任一 IPC 拒绝都会让整个「通用」面板空白，
          // 而且是以 unhandled rejection 形式静默失败。失败时降级成一行提示即可。
          let closeToTray = true;
          try {
              closeToTray = Boolean(await invoke(Channels.CHANNELS.STORE.GET, 'settings.closeToTray', true));
          }
          catch (e) {
              console.error('读取托盘设置失败', e);
          }
          const row2 = div('set-row', div('', div('set-label', T('settings.tray')), div('set-desc', T('settings.trayDesc'))));
          const closeSwitch = switchEl(closeToTray, async (v) => {
              try {
                  await invoke(Channels.CHANNELS.STORE.SET, 'settings.closeToTray', v);
                  flashSaved(row2);
              }
              catch (e) {
                  /* 写盘失败要拨回开关：只弹错误而保持新状态，会让用户以为设置已生效。 */
                  closeSwitch.set(!v);
                  toast(errMsg(e), 'error');
              }
          }, T('settings.tray'));
          row2.appendChild(div('set-control', closeSwitch, makeResetBtn(async () => {
              await invoke(Channels.CHANNELS.STORE.SET, 'settings.closeToTray', true);
              closeSwitch.set(true);
          })));
          const row3 = div('set-row', div('', div('set-label', T('settings.hotkey')), div('set-desc', T('settings.hotkeyDesc'))));
          let hotkey = 'Alt+Shift+H';
          try {
              hotkey = String((await invoke(Channels.CHANNELS.STORE.GET, 'settings.hotkey', 'Alt+Shift+H')) || 'Alt+Shift+H');
          }
          catch (e) {
              console.error('读取热键设置失败', e);
          }
          const hkInput = h('input', { class: 'input input-sm', value: hotkey, 'aria-label': T('settings.hotkey'), style: { width: '140px', textAlign: 'center' } });
          const applyHotkeyValue = feedbackModule.createHotkeyApplier({
              T, invoke, Channels, hkInput, toast, getPrev: () => hotkey, setPrev: (v) => { hotkey = v; }, onApplied: () => flashSaved(row3),
          });
          const hkBtn = btn(T('settings.apply'), 'btn-sm btn-primary', () => applyHotkeyValue(hkInput.value.trim()));
          row3.appendChild(div('set-control', hkInput, ' ', hkBtn, makeResetBtn(async () => {
              const def = 'Alt+Shift+H';
              hkInput.value = def;
              return applyHotkeyValue(def);
          })));
          if (token !== undefined && token !== drawToken)
              return; // 分区已切换，丢弃过期绘制
          body.appendChild(row1);
          body.appendChild(row2);
          body.appendChild(row3);
      }
      async function drawGeneralTuning(body, token) {
          /* ---- 硬件加速：视频编码用显卡 ---- */
          let hwPref = null;
          try {
              const hv = await invoke(Channels.CHANNELS.STORE.GET, 'settings.hwAccel', null);
              hwPref = hv === true;
          }
          catch (e) {
              console.error('读取硬件加速设置失败', e);
          }
          const hwStatus = div('field-hint set-status', T('settings.hwDetect'));
          const hwRow = div('set-row', div('', div('set-label', T('settings.hwAccel')), div('set-desc', T('settings.hwAccelDesc')), hwStatus, div('set-desc set-why', T('settings.hwWhy'))));
          let hwTouched = false, hwAutoOn = false;
          const hwSwitch = switchEl(hwPref === true, async (v) => {
              hwTouched = true;
              try {
                  await invoke(Channels.CHANNELS.STORE.SET, 'settings.hwAccel', v);
                  flashSaved(hwRow);
                  toast(v ? T('settings.hwAccelOn') : T('settings.hwAccelOff'), 'success');
              }
              catch (e) {
                  toast(errMsg(e), 'error');
                  hwSwitch.set(!v);
              }
          }, T('settings.hwAccel'));
          hwRow.appendChild(div('set-control', hwSwitch, makeResetBtn(async () => {
              await invoke(Channels.CHANNELS.STORE.SET, 'settings.hwAccel', null);
              hwPref = null;
              hwTouched = false;
              hwSwitch.set(hwAutoOn);
          })));
          if (token !== undefined && token !== drawToken)
              return;
          body.appendChild(hwRow);
          /* 状态分色：需要用户动手的状态（没装 ffmpeg / 没可用编码器）用警告色，中性信息留灰字。 */
          const setHwStatus = (text, tone) => { hwStatus.textContent = text; hwStatus.className = 'field-hint set-status' + (tone ? ' set-status-' + tone : ''); };
          invoke(Channels.CHANNELS.FFMPEG.HW_PROBE).then((rawP) => {
              const p = rawP;
              if (token !== undefined && token !== drawToken)
                  return; // 分区切走了，别写进已丢弃的 DOM
              if (!p || p.reason === 'NO_FFMPEG') {
                  setHwStatus(T('settings.hwNoFfmpeg'), 'warn');
                  return;
              }
              if (p.available)
                  setHwStatus(T('settings.hwFound', { name: p.name || p.family || 'GPU' }));
              else
                  setHwStatus(T('settings.hwNone'), 'warn');
              hwAutoOn = !!p.available;
              if ((hwPref === null || hwPref === undefined) && !hwTouched)
                  hwSwitch.set(hwAutoOn);
              if (!p.available && hwSwitch && typeof hwSwitch.setDisabled === 'function')
                  hwSwitch.setDisabled(true);
          }).catch((e) => {
              console.error('硬件编码探测失败', e);
              if (token !== undefined && token !== drawToken)
                  return;
              setHwStatus(T('settings.hwNone'), 'warn');
          });
          /* ---- 标签页保活上限 ---- */
          let kaLimit = 6;
          try {
              kaLimit = Number(await invoke(Channels.CHANNELS.STORE.GET, 'settings.keepAlive', 6)) || 6;
          }
          catch (e) {
              console.error('读取保活上限失败', e);
          }
          if (token !== undefined && token !== drawToken)
              return;
          const kaRow = div('set-row', div('', div('set-label', T('settings.keepAlive')), div('set-desc', T('settings.keepAliveDesc'))));
          const kaSel = h('select', { class: 'select input-sm', 'aria-label': T('settings.keepAlive') });
          for (let n = KEEPALIVE_MIN; n <= KEEPALIVE_MAX_LIMIT; n++) {
              kaSel.appendChild(h('option', { value: String(n) }, T('settings.keepAliveUnit', { n })));
          }
          kaSel.value = String(applyKeepAliveLimit(kaLimit));
          let kaCurrent = kaSel.value;
          kaSel.addEventListener('change', async () => {
              const previous = kaCurrent;
              const n = applyKeepAliveLimit(kaSel.value);
              kaSel.value = String(n);
              kaSel.disabled = true;
              try {
                  await invoke(Channels.CHANNELS.STORE.SET, 'settings.keepAlive', n);
                  kaCurrent = String(n);
                  flashSaved(kaRow);
                  toast(T('settings.keepAliveOk', { n }), 'success', 1600);
              }
              catch (e) {
                  /* 写盘失败把选择与实际上限都退回旧值，避免“界面显示 8，重启变 6”。 */
                  kaSel.value = previous;
                  applyKeepAliveLimit(previous);
                  toast(errMsg(e), 'error');
              }
              finally {
                  kaSel.disabled = false;
              }
          });
          const keepReset = makeResetBtn(async () => {
              const n = applyKeepAliveLimit(6);
              await invoke(Channels.CHANNELS.STORE.SET, 'settings.keepAlive', n);
              kaSel.value = String(n);
              kaCurrent = String(n);
              toast(T('settings.keepAliveOk', { n }), 'success', 1600);
          });
          kaRow.appendChild(div('set-control', kaSel, keepReset));
          body.appendChild(kaRow);
      }
      async function drawGeneralHotkeys(body, token) {
          const hkCard = div('card', div('card-title', T('settings.hotkeys')));
          hkCard.appendChild(div('field-hint', T('settings.hotkeysDesc')));
          /* 动作清单：以后加新的可自定义快捷键，改这里就行 */
          const HKEY_ACTIONS = [
              { id: 'commandPalette', key: 'settings.hotkeyCmdPalette', def: 'Ctrl+K' },
              { id: 'clipActions', key: 'settings.hotkeyClipActions', def: 'Ctrl+Shift+V' },
          ];
          let hkMap = {};
          /* 读取快捷键期间可能已切走分区或触发局部分区重绘：复查令牌，过期绘制不得追加进新分区。 */
          try {
              const rawHk = await invoke(Channels.CHANNELS.STORE.GET, 'settings.hotkeys', {});
              hkMap = (rawHk && typeof rawHk === 'object' && !Array.isArray(rawHk)) ? rawHk : {};
          }
          catch (e) {
              hkMap = {};
          }
          if (token !== undefined && token !== drawToken)
              return;
          for (const act of HKEY_ACTIONS) {
              const curHk = hkMap[act.id] || act.def;
              const actLabel = T(act.key);
              const hkBox = h('input', {
                  class: 'input input-sm',
                  readonly: 'readonly',
                  value: win.Hotkey ? win.Hotkey.display(curHk) : curHk,
                  style: { width: '170px', textAlign: 'center', cursor: 'pointer' },
                  title: T('settings.hotkeyTip'),
              });
              let hkRecording = false;
              hkBox.addEventListener('click', () => {
                  hkRecording = true;
                  hkBox.value = T('settings.hotkeyPress');
                  hkBox.style.color = 'var(--primary-text)';
              });
              hkBox.addEventListener('blur', () => {
                  if (!hkRecording)
                      return;
                  hkRecording = false;
                  const back = hkMap[act.id] || act.def;
                  hkBox.value = win.Hotkey ? win.Hotkey.display(back) : back;
                  hkBox.style.color = '';
              });
              hkBox.addEventListener('keydown', async (e) => {
                  if (!hkRecording)
                      return;
                  e.preventDefault();
                  e.stopPropagation();
                  if (e.key === 'Escape') {
                      hkBox.blur();
                      return;
                  }
                  const HK = win.Hotkey;
                  const combo = HK ? HK.normalize(e) : '';
                  if (!combo)
                      return; // 只按了修饰键：继续等主键
                  const trial = {};
                  for (const a of HKEY_ACTIONS)
                      trial[a.id] = hkMap[a.id] || a.def;
                  trial[act.id] = combo;
                  const vh = HK ? HK.validate(trial) : { ok: true, errors: [] };
                  if (!vh.ok) {
                      toast(hotkeyErrorText(vh.errors), 'warn', 4000);
                      return;
                  }
                  const previousHk = hkMap[act.id] || act.def;
                  const nextHkMap = Object.assign({}, hkMap, { [act.id]: combo });
                  try {
                      await invoke(Channels.CHANNELS.STORE.SET, 'settings.hotkeys', nextHkMap);
                  }
                  catch (err) {
                      hkRecording = false;
                      hkBox.value = HK ? HK.display(previousHk) : previousHk;
                      hkBox.style.color = '';
                      toast(T('settings.hotkeySaveFail', { err: errMsg(err) }), 'error');
                      return;
                  }
                  hkMap = nextHkMap;
                  state.hotkeys = Object.assign({}, hkMap); // 让 onDocKey 立刻生效
                  hkRecording = false;
                  hkBox.value = HK ? HK.display(combo) : combo;
                  hkBox.style.color = '';
                  toast(T('settings.hotkeySaved'), 'success', 1600);
              });
              const hkReset = btn(T('settings.hotkeyReset'), 'btn-sm btn-text', async () => {
                  /* 同样先写盘再改本地：失败时保留原组合键，不能显示已恢复默认。 */
                  const nextHkMap = Object.assign({}, hkMap);
                  delete nextHkMap[act.id];
                  if (win.Hotkey) {
                      const trial = {};
                      for (const a of HKEY_ACTIONS)
                          trial[a.id] = nextHkMap[a.id] || a.def;
                      const vh = win.Hotkey.validate(trial);
                      if (!vh.ok) {
                          toast(hotkeyErrorText(vh.errors), 'warn', 4000);
                          return;
                      }
                  }
                  try {
                      await invoke(Channels.CHANNELS.STORE.SET, 'settings.hotkeys', nextHkMap);
                  }
                  catch (err) {
                      toast(T('settings.hotkeySaveFail', { err: errMsg(err) }), 'error');
                      return;
                  }
                  hkMap = nextHkMap;
                  state.hotkeys = Object.assign({}, hkMap); // 让 onDocKey 立刻生效
                  hkBox.value = win.Hotkey ? win.Hotkey.display(act.def) : act.def;
                  toast(T('settings.hotkeySaved'), 'success', 1600);
              });
              hkCard.appendChild(div('set-row', div('', div('set-label', actLabel)), div('set-control', hkBox, ' ', hkReset)));
          }
          body.appendChild(hkCard);
      }
      /* ---- 托盘快捷项 ---- */
      /* 安装流程拆到 lib/catalog-install-flow.js：进度/取消/结果落 UI 都在那。 */
      const catalogInstallFlow = catalogFlowModule.createFlow({
          T, win: win, invoke, Channels: Channels, on, toast, h: h, langGetter, isDesktop,
      });
      const installCatalogApp = catalogInstallFlow.installCatalogApp;
      /* 超级拖拽分区实现见 lib/settings-deps.js。 */
      const PREF_GROUPS = (win.SettingsSpec && typeof win.SettingsSpec.prefGroups === 'function')
          ? win.SettingsSpec.prefGroups()
          : [];
      /* 其余分区拆分到 lib/settings-sections.js；共享的令牌/焦点/强调色状态用 getter/setter 透传，避免快照漂移。 */
      const { drawGeneral, drawTray, drawSuperDrop, drawDeps, drawDefaults, drawAppearance, drawDanger, drawData, drawHidden, drawCrashSection, } = sectionsModule.createSections({
          ctx, win, T, Channels, render, Prefs, PREF_GROUPS, MN, changeTheme,
          ACCENTS, setAccent, syncDangerousState, invoke, isDesktop,
          div, h, icon, btn, toast, switchEl, confirmBox, requestAnimationFrame, fmtBytes,
          installCatalogApp, drawGeneralBasics, drawGeneralTuning, drawGeneralHotkeys,
          flashSaved, makeResetBtn,
          getDrawToken: () => drawToken,
          getCurrentAccent: () => currentAccent,
          peekFocusDangerCap: () => focusDangerCap,
          clearFocusDangerCap: () => { focusDangerCap = null; },
      });
      /* 依赖安装分区实现见 lib/settings-deps.js。 */
      /* 高危功能：默认全部关闭，逐项开启。开启任一项都会二次确认。 */
      /* 数据分区（迁移/隐私开关）实现在 lib/settings-extra.js。 */
      function openUpdateHistory(versions, currentVersion) {
          const hint = div('field-hint', T('about.historyHint', { n: versions.length }));
          const list = div('release-history-list');
          for (let i = 0; i < versions.length; i++) {
              const entry = versions[i] || {};
              const isCurrent = !!currentVersion && String(entry.version) === currentVersion;
              const item = h('details', {
                  class: 'release-history-item' + (isCurrent ? ' is-current' : ''),
                  open: i === 0,
              });
              const summary = h('summary', { class: 'release-history-summary' });
              summary.appendChild(h('span', { class: 'release-history-version' }, 'v' + String(entry.version)));
              summary.appendChild(h('span', {
                  class: 'release-history-name',
                  title: String(entry.title || entry.summary || ''),
              }, String(entry.title || entry.summary || T('about.historyUntitled'))));
              if (isCurrent) {
                  summary.appendChild(h('span', { class: 'release-history-badge' }, T('about.historyCurrent')));
              }
              item.appendChild(summary);
              const content = div('release-history-content');
              item.appendChild(content);
              let loaded = false;
              let loading = false;
              const fill = async () => {
                  if (loaded || loading)
                      return;
                  if (!content.isConnected)
                      return;
                  loading = true;
                  content.textContent = '';
                  content.appendChild(div('field-hint', T('about.historyLoading')));
                  try {
                      const r = await invoke(Channels.CHANNELS.APP.UPDATE_HISTORY, entry.version);
                      if (!content.isConnected)
                          return; // 弹窗已关，不再改动已丢弃的 DOM
                      content.textContent = '';
                      const md = r && typeof r === 'object' && 'markdown' in r && r.markdown ? String(r.markdown) : '';
                      if (!md)
                          throw new Error(T('about.historyUntitled'));
                      await ensureMarkdownLib();
                      if (!content.isConnected)
                          return;
                      /* 有 marked + DOMPurify 才渲染 HTML，缺一个退回纯文本，绝不把未净化 HTML 塞进 DOM。 */
                      if (!win.marked || !win.DOMPurify) {
                          content.appendChild(h('pre', { class: 'release-history-raw' }, md));
                      }
                      else {
                          const view = div('md-view release-history-md');
                          view.innerHTML = win.DOMPurify.sanitize(win.marked.parse(md));
                          content.appendChild(view);
                      }
                      loaded = true;
                  }
                  catch (e) {
                      if (!content.isConnected)
                          return;
                      content.textContent = '';
                      content.appendChild(div('field-err', T('about.historyLoadFail', {
                          err: errMsg(e),
                      })));
                  }
                  finally {
                      loading = false;
                  }
              };
              const details = item;
              details.addEventListener('toggle', () => { if (details.open)
                  fill(); });
              list.appendChild(item);
              if (details.open)
                  setTimeout(fill, 0);
          }
          win.ui.modal({
              title: T('about.historyTitle'),
              body: (b) => {
                  b.appendChild(hint);
                  b.appendChild(list);
              },
              width: 820,
          });
      }
      async function drawUpdateHistory(body, token) {
          /* 浏览器调试模式没有主进程，读不到 docs；整块不显示，不留死按钮。 */
          if (!isDesktop)
              return;
          const meta = div('set-desc', T('about.historyLoading'));
          const row = div('set-row', div('', div('set-label', T('about.history')), meta));
          const openBtn = btn(T('about.historyOpen'), 'btn-sm btn-secondary', () => { });
          openBtn.dataset.releaseHistory = '1';
          openBtn.disabled = true;
          row.appendChild(div('set-control', openBtn));
          body.appendChild(row);
          let data = null;
          try {
              data = await invoke(Channels.CHANNELS.APP.UPDATE_HISTORY);
          }
          catch (e) {
              if (token !== undefined && token !== drawToken)
                  return;
              meta.textContent = T('about.historyLoadFail', { err: errMsg(e) });
              return;
          }
          if (token !== undefined && token !== drawToken)
              return;
          const versions = data && Array.isArray(data.versions) ? data.versions : [];
          if (!versions.length) {
              meta.textContent = T('about.historyEmpty');
              return;
          }
          meta.textContent = T('about.historyCount', { n: versions.length });
          openBtn.disabled = false;
          openBtn.onclick = () => openUpdateHistory(versions, (data && data.currentVersion) || '');
      }
      async function drawAbout(body, token) {
          cleanupAboutSection();
          if (win.App && typeof win.App.onCleanup === 'function' && !aboutCleanupRegistered) {
              aboutCleanupRegistered = true;
              win.App.onCleanup(() => {
                  aboutCleanupRegistered = false;
                  drawToken += 1;
                  const fn = aboutCleanupLive;
                  aboutCleanupLive = null;
                  if (fn) {
                      try {
                          fn();
                      }
                      catch (e) { }
                  }
              });
          }
          let info;
          try {
              info = await invoke(Channels.CHANNELS.APP.GET_INFO);
          }
          catch (e) {
              if (token !== undefined && token !== drawToken)
                  return;
              body.appendChild(div('field-hint', T('settings.readInfoFail', { err: errMsg(e) })));
              return;
          }
          if (token !== undefined && token !== drawToken)
              return;
          let updUnsub = null;
          let autoUpdUnsub = null;
          const updLine = h('div', { class: 'field-hint', style: { padding: '8px 4px 0' } }, '');
          const updActions = div('', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', padding: '8px 4px 0' } });
          const checkBtn = btn(T('about.checkUpdate'), 'btn-sm btn-secondary', checkUpdate);
          const autoUpdLine = h('div', {
              class: 'field-hint',
              style: { padding: '8px 4px 0', display: 'none' },
          });
          const installNowBtn = btn(T('update.installNow'), 'btn-sm btn-primary', async () => {
              installNowBtn.disabled = true;
              try {
                  await invoke(Channels.CHANNELS.UPDATE.INSTALL_NOW);
                  autoUpdLine.textContent = T('update.installing');
              }
              catch (e) {
                  installNowBtn.disabled = false;
                  autoUpdLine.textContent = win.api.errText(e);
                  autoUpdLine.style.color = 'var(--danger-text, #C62828)';
              }
          }, 'download');
          installNowBtn.style.display = 'none';
          /* 刷新自动更新状态：主进程是唯一真相来源，渲染层不自己算 */
          async function refreshAutoUpdate() {
              try {
                  const st = await invoke(Channels.CHANNELS.UPDATE.AUTO_STATE);
                  /* idle 且没有下载好的包 → 整块不显示，不占版面 */
                  if (!st || (st.state === 'idle' && !st.readyToInstall)) {
                      autoUpdLine.style.display = 'none';
                      installNowBtn.style.display = 'none';
                      return;
                  }
                  autoUpdLine.style.display = '';
                  autoUpdLine.textContent = st.text || '';
                  autoUpdLine.style.color = st.state === 'error' ? 'var(--danger-text, #C62828)' : '';
                  /* 只有"下载完成"才给安装按钮 —— 其他状态给按钮点了也没用 */
                  installNowBtn.style.display = st.readyToInstall ? '' : 'none';
              }
              catch (e) {
                  /* 查状态失败不打扰用户：这块本来就是可选的 */
                  autoUpdLine.style.display = 'none';
                  installNowBtn.style.display = 'none';
              }
          }
          try {
              autoUpdUnsub = win.api.on(Channels.CHANNELS.UPDATE.STATE_PUSH, () => { refreshAutoUpdate(); });
          }
          catch (e) {
              autoUpdUnsub = null;
          }
          refreshAutoUpdate();
          const cleanupAbout = () => {
              if (updUnsub) {
                  try {
                      updUnsub();
                  }
                  catch (e) { }
                  updUnsub = null;
              }
              if (autoUpdUnsub) {
                  try {
                      autoUpdUnsub();
                  }
                  catch (e) { }
                  autoUpdUnsub = null;
              }
          };
          aboutCleanupLive = cleanupAbout;
          // 顶部品牌行：图标 + 名称 + 版本号，右侧放「检查更新」
          const head = div('about-head');
          head.appendChild(h('img', { src: 'assets/icon.png', alt: '' }));
          head.appendChild(div('', div('about-name', T('about.brand')), div('set-desc', (lang === 'en' ? 'HeHe Toolbox' : 'HeHe Toolbox') + ' v' + info.appVersion)));
          // 第二个参数必须是类名字符串：div(cls, ...children) 只认字符串类名，
          // 传 { class: 'x' } 这种对象会被 h() 静默丢掉（h 只处理 {style} 对象），
          // 按钮就贴不到右边了。
          head.appendChild(div('about-head-btn', checkBtn));
          body.appendChild(head);
          body.appendChild(win.ui.kvGrid([
              [T('about.os'), `Electron ${info.electron} · Chromium ${info.chrome}`],
              [T('about.userShort'), info.username + '@' + info.hostname],
              [T('data.dir'), info.userData]
          ]));
          if (win.OnboardingEntry && win.OnboardingEntry.build)
              body.appendChild(win.OnboardingEntry.build({ ui: { div, btn }, T, win })); // 新手引导入口（lib/onboarding-entry.js）
          body.appendChild(updLine);
          body.appendChild(updActions);
          body.appendChild(autoUpdLine);
          body.appendChild(installNowBtn);
          await drawUpdateHistory(body, token);
          // 清理「已经应用过」的旧安装包（刚下载、还没装的新包会被主进程按版本号豁免）
          // 同时回收 exe 旁的历史 .bak：每次升级会留两套备份（.bak + .bak.<时间戳>），
          // 时间戳那套以前从不清理，升几次就在用户目录里堆几份 100MB。
          invoke(Channels.CHANNELS.UPDATE.CLEANUP).then((rawR) => {
              const r = rawR;
              if (r && r.removed)
                  console.log('[update] 清理旧安装包', r.removed, '个', ((r.bytes || 0) / 1048576).toFixed(1) + 'MB', '保留', r.kept || 0, '个');
              if (r && r.bakRemoved)
                  console.log('[update] 回收历史备份', r.bakRemoved, '个', ((r.bakBytes || 0) / 1048576).toFixed(1) + 'MB');
          }).catch(() => { });
          async function checkUpdate(ev) {
              const runToken = token;
              const stillHere = () => runToken === undefined || runToken === drawToken;
              const trigger = ev ? (ev.currentTarget || ev.target) : null;
              if (trigger && trigger.disabled)
                  return;
              if (trigger)
                  trigger.disabled = true;
              updLine.textContent = T('update.checking');
              updActions.innerHTML = '';
              if (updUnsub) {
                  try {
                      updUnsub();
                  }
                  catch (e) { }
                  updUnsub = null;
              }
              async function beginUpdateDownload(r) {
                  const out = info.userData + '/update/' + String(r.assetName || '');
                  const pendingEvents = [];
                  let dlId = null;
                  let unsub = on('job:stream', (rawD) => {
                      const d = rawD;
                      if (!stillHere()) {
                          if (unsub) {
                              unsub();
                              unsub = null;
                          }
                          return;
                      }
                      if (!dlId) {
                          pendingEvents.push(d);
                          return;
                      }
                      handleStream(d);
                  });
                  updUnsub = unsub;
                  function handleStream(d) {
                      if (!stillHere()) {
                          if (unsub) {
                              unsub();
                              unsub = null;
                          }
                          return;
                      }
                      if (!d || String(d.id || '') !== dlId)
                          return;
                      try {
                          const j = JSON.parse(String(d.data || '{}'));
                          if (j.pct != null)
                              updLine.textContent = T('update.downloading', { latest: String(r.latest || ''), pct: (j.pct || 0).toFixed(0), mb: (j.mb || 0).toFixed(1) });
                          if (!j.done)
                              return;
                          if (unsub) {
                              unsub();
                              unsub = null;
                          }
                          if (!j.ok) {
                              updLine.textContent = T('update.downloadFail', { err: (j.error || '') });
                              return;
                          }
                          updLine.textContent = T('update.downloaded', { v: r.latest, path: out });
                          toast(T('update.readyToast'), 'success');
                          updActions.appendChild(btn(T('update.confirmOk'), 'btn-sm btn-primary', async () => {
                              if (!(await confirmBox({ title: T('update.confirmTitle'), message: T('update.confirmMsg', { v: r.latest }), okText: T('update.confirmOk') })))
                                  return;
                              try {
                                  const ap = await invoke(Channels.CHANNELS.UPDATE.APPLY, { newExe: out });
                                  updLine.textContent = T('update.applying');
                                  if (ap && ap.rollbackScript)
                                      updActions.appendChild(div('field-hint', T('update.rollbackScript', { path: ap.rollbackScript })));
                              }
                              catch (e) {
                                  updLine.textContent = T('update.applyFail', { err: errMsg(e) });
                              }
                          }, 'send'));
                          updActions.appendChild(btn(T('update.openDir'), 'btn-sm btn-secondary', () => invoke(Channels.CHANNELS.FS.SHOW_ITEM, out).catch(() => { })));
                      }
                      catch (e) { }
                  }
                  try {
                      await invoke(Channels.CHANNELS.UPDATE.MARK_PENDING, r.assetName).catch(() => { });
                      if (!stillHere())
                          return;
                      const dl = await invoke(Channels.CHANNELS.NET.DOWNLOAD, { url: r.assetUrl, out });
                      if (!stillHere())
                          return;
                      if (!dl || !dl.id) {
                          updLine.textContent = T('update.startFail');
                          return;
                      }
                      dlId = dl.id;
                      const buffered = pendingEvents.splice(0);
                      for (const d of buffered)
                          handleStream(d);
                  }
                  finally {
                      if (!dlId) {
                          if (unsub) {
                              try {
                                  unsub();
                              }
                              catch (e) { }
                          }
                          if (updUnsub === unsub)
                              updUnsub = null;
                      }
                  }
              }
              async function runUpdateCheck() {
                  try {
                      const r = await invoke(Channels.CHANNELS.UPDATE.CHECK, { force: true });
                      if (!stillHere())
                          return;
                      if (r.throttled) {
                          updLine.textContent = T('update.throttled', { s: r.retryAfter, v: r.latest });
                          return;
                      }
                      if (!r.hasUpdate) {
                          updLine.textContent = T('update.latest', { v: r.current });
                          return;
                      }
                      updLine.textContent = T('update.found', { latest: r.latest, current: r.current });
                      if (!r.assetUrl) {
                          updLine.textContent = T('update.manual', { latest: r.latest, url: r.htmlUrl || 'https://github.com/xiaohetaoo/hehe-toolbox/releases/latest' });
                          return;
                      }
                      await beginUpdateDownload(r);
                  }
                  catch (e) {
                      updLine.textContent = T('update.checkFail', { err: errMsg(e) });
                  }
              }
              await runUpdateCheck();
              if (trigger)
                  trigger.disabled = false;
              if (updUnsub && !stillHere()) {
                  try {
                      updUnsub();
                  }
                  catch (e) { }
                  updUnsub = null;
              }
          }
      }
      function openSettings(section, capId) {
          if (typeof section === 'string' && section) {
              settingsSection = section;
              settingsSectionSetter(section);
          }
          focusDangerCap = (typeof capId === 'string' && capId) ? capId : null;
          showView({ type: 'settings' });
      }
      return {
          openSettings, renderSettings, redrawSection: () => !!(redrawSettingsSection && redrawSettingsSection()),
          drawGeneral, drawDefaults, drawAppearance, drawDanger,
          /* installCatalogApp：软件库页复用同一份 winget 安装流程（这里不另写一套）。 */
          drawData, drawCrashSection, drawAbout, installCatalogApp,
      };
  }

  return exports;
});
