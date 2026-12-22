/* 设计说明与历史注记见 docs/dev-notes/lib-settings-panel.md */
'use strict';
(function (root) {
/** 【window 的类型声明在 js/ 下，lib/ 里看不到】用 any 别名取，
 * 与 lib/ 下其他双环境模块的写法一致（它们要么不碰 window，
 * 要么在注释里说明为什么需要断言）。 */
/** @type {any} */
const win = (typeof window !== 'undefined') ? window : {};
async function ensureMarkdownLib() { const L = win.LazyLib; if (L && typeof L.ensure === 'function') await L.ensure('markdown').catch(() => {}); }

/**
 * @param {{T: any, Channels: any, state: any, render: any, applyLang: any,
 *   applyLangLabels: any, KEEPALIVE_MIN: any, KEEPALIVE_MAX_LIMIT: any,
 *   applyKeepAliveLimit: any, Prefs: any, MN: any, changeTheme: any,
 *   ACCENTS: any, setAccent: any, syncDangerousState: any, showView: any,
 *   makeButtonLike: any, invoke: any, isDesktop: any, on: any,
 *   div: any, iconLg: any, h: any, icon: any,
 *   toast: any, switchEl: any, btn: any, confirmBox: any,
 *   requestAnimationFrame: any, fmtBytes: any,
 *   settingsSectionGetter: Function, settingsSectionSetter: Function,
 *   currentAccentGetter: Function, langGetter: Function}} ctx
 */
function register(ctx) {
  const {
    T, Channels, state, render,
    applyLang, applyLangLabels, KEEPALIVE_MIN, KEEPALIVE_MAX_LIMIT,
    applyKeepAliveLimit, Prefs, MN, changeTheme,
    ACCENTS, setAccent, syncDangerousState, showView,
    makeButtonLike, invoke, isDesktop, on,
    div, iconLg, h, icon,
    toast, switchEl, btn, confirmBox,
    requestAnimationFrame, fmtBytes,
    settingsSectionGetter, settingsSectionSetter,
    currentAccentGetter, langGetter,
  } = ctx;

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
    if (!fn) return;
    try { fn(); } catch (e) { /* 旧订阅已失效 */ }
  }
  let settingsSection = 'general';
  let currentAccent = '';
  let lang = 'zh';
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
      if (!body.isConnected) return false;
      const sc = body.closest ? body.closest('.content') : null, top = sc ? sc.scrollTop : 0;
      syncCrossState(); const done = drawBody(); const myToken = drawToken;
      const restore = () => { if (myToken === drawToken && sc && sc.isConnected) sc.scrollTop = top; };
      restore(); Promise.resolve(done).then(restore, restore); return true;
    };
    for (const s of sections) {
      const item = div('settings-nav-item', icon(s.icon), ' ' + s.name);
      makeButtonLike(item, s.name);
      item.dataset.sid = s.id;
      item.addEventListener('click', () => {
        current = s.id;
        settingsSection = s.id;
        settingsSectionSetter(s.id);
        const sc = body.closest ? body.closest('.content') : null; if (sc) sc.scrollTop = 0;
        drawBody();
      });
      nav.appendChild(item);
    }
    wrap.appendChild(nav); wrap.appendChild(body);
    page.appendChild(wrap);
    drawBody();
  }
  function hotkeyErrorText(errors) { return (/** @type {any} */ (window)).SettingsFormat.hotkeyErrorText(errors, T); }
  async function drawGeneralBasics(body, token) {
    const langRow = div('set-row', div('',
      div('set-label', T('settings.language')),
      div('set-desc', T('settings.languageDesc'))));
    const langSel = h('select', { class: 'select input-sm', 'aria-label': T('settings.language') },
      h('option', { value: 'zh' }, '简体中文'),
      h('option', { value: 'en' }, 'English'));
    let curLang = 'zh';
    try { curLang = (await invoke(Channels.CHANNELS.STORE.GET, 'settings.lang', null)) || (win.i18n ? win.i18n.detect() : 'zh'); }
    catch (e) { curLang = 'zh'; }
    langSel.value = (function () {
      const norm = win.i18n && win.i18n.normalize ? win.i18n.normalize(curLang) : 'zh';
      return norm === 'en' ? 'en' : 'zh';
    })();
    langSel.addEventListener('change', async () => {
      const v = langSel.value;
      const prev = (win.i18n && win.i18n.normalize ? win.i18n.normalize(curLang) : 'zh') === 'en' ? 'en' : 'zh';
      try {
        await invoke(Channels.CHANNELS.STORE.SET, 'settings.lang', v);
      } catch (e) {
        if (isDesktop) {
          langSel.value = prev;
          toast(T('settings.langSaveFail', {
            err: (e && e.message) || String(e),
          }), 'error', 2600);
          return;
        }
      }
      curLang = v; if (win.AppExtras && win.AppExtras.ensureLangReady) await win.AppExtras.ensureLangReady(v);
      applyLang(v);
      settingsSectionSetter('general');
      applyLangLabels();
      toast(T('settings.langSwitched.' + (v === 'en' ? 'en' : 'zh')), 'success', 1600);
    });
    langRow.appendChild(div('set-control', langSel));
    if (token !== undefined && token !== drawToken) return;
    body.appendChild(langRow);

    const row1 = div('set-row', div('', div('set-label', T('settings.autostart')), div('set-desc', T('settings.autostartDesc'))));
    try {
      const enabled = await invoke(Channels.CHANNELS.APP.GET_AUTOSTART);
      const sw = switchEl(enabled, async (v) => { try { await invoke(Channels.CHANNELS.APP.SET_AUTOSTART, v); toast(v ? T('settings.autostartOn') : T('settings.autostartOff'), 'success'); } catch (e) { toast(e.message, 'error'); sw.set(!v); } }, T('settings.autostart'));
      row1.appendChild(div('set-control', sw));
    } catch (e) { row1.appendChild(div('set-control', h('span', { class: 'field-hint' }, T(isDesktop ? 'settings.autostartReadFail' : 'settings.browserNA')))); }

    // 后两项的 await 也要各自兜底：任一 IPC 拒绝都会让整个「通用」面板空白，
    // 而且是以 unhandled rejection 形式静默失败。失败时降级成一行提示即可。
    let closeToTray = true;
    try { closeToTray = await invoke(Channels.CHANNELS.STORE.GET, 'settings.closeToTray', true); } catch (e) { console.error('读取托盘设置失败', e); }
    const row2 = div('set-row', div('', div('set-label', T('settings.tray')), div('set-desc', T('settings.trayDesc'))));
    const closeSwitch = switchEl(closeToTray, async (v) => {
      try {
        await invoke(Channels.CHANNELS.STORE.SET, 'settings.closeToTray', v);
      } catch (e) {
        /* 写盘失败要拨回开关：只弹错误而保持新状态，会让用户以为设置已生效。 */
        closeSwitch.set(!v);
        toast(e.message, 'error');
      }
    }, T('settings.tray'));
    row2.appendChild(div('set-control', closeSwitch));

    const row3 = div('set-row', div('', div('set-label', T('settings.hotkey')), div('set-desc', T('settings.hotkeyDesc'))));
    let hotkey = 'Alt+Shift+H';
    try { hotkey = await invoke(Channels.CHANNELS.STORE.GET, 'settings.hotkey', 'Alt+Shift+H'); } catch (e) { console.error('读取热键设置失败', e); }
    const hkInput = h('input', { class: 'input input-sm', value: hotkey, 'aria-label': T('settings.hotkey'), style: { width: '140px', textAlign: 'center' } });
    const hkBtn = btn(T('settings.apply'), 'btn-sm btn-primary', async () => {
      const v = hkInput.value.trim();
      const previous = hotkey;
      try {
        const ok = await invoke(Channels.CHANNELS.APP.SET_HOTKEY, v);
        if (!ok) {
          hkInput.value = previous;
          toast(T('settings.hotkeyFail'), 'error');
          return;
        }
        try {
          await invoke(Channels.CHANNELS.STORE.SET, 'settings.hotkey', v);
        } catch (err) {
          try { await invoke(Channels.CHANNELS.APP.SET_HOTKEY, previous); } catch (e) { /* 回滚失败也无法再补救，至少提示已给 */ }
          hkInput.value = previous;
          toast(T('settings.hotkeySaveFail', { err: (err && err.message) || String(err) }), 'error');
          return;
        }
        hotkey = v;
        toast(T('settings.hotkeyOk'), 'success');
      } catch (e) {
        /* IPC 直接拒绝注册时同样把输入框拨回旧键，不能让界面显示未生效值。 */
        hkInput.value = previous;
        toast(e.message, 'error');
      }
    });
    row3.appendChild(div('set-control', hkInput, ' ', hkBtn));

    if (token !== undefined && token !== drawToken) return; // 分区已切换，丢弃过期绘制
    body.appendChild(row1); body.appendChild(row2); body.appendChild(row3);

  }

  async function drawGeneralTuning(body, token) {
    /* ---- 硬件加速：视频编码用显卡 ---- */
    let hwPref = null;
    try { hwPref = await invoke(Channels.CHANNELS.STORE.GET, 'settings.hwAccel', null); }
    catch (e) { console.error('读取硬件加速设置失败', e); }
    const hwStatus = div('field-hint set-status', T('settings.hwDetect'));
    const hwRow = div('set-row', div('',
      div('set-label', T('settings.hwAccel')),
      div('set-desc', T('settings.hwAccelDesc')),
      hwStatus,
      div('set-desc set-why', T('settings.hwWhy'))));
    let hwTouched = false;
    const hwSwitch = switchEl(hwPref === true, async (v) => {
      hwTouched = true;
      try {
        await invoke(Channels.CHANNELS.STORE.SET, 'settings.hwAccel', v);
        toast(v ? T('settings.hwAccelOn') : T('settings.hwAccelOff'), 'success');
      } catch (e) { toast(e.message, 'error'); hwSwitch.set(!v); }
    }, T('settings.hwAccel'));
    hwRow.appendChild(div('set-control', hwSwitch));
    if (token !== undefined && token !== drawToken) return;
    body.appendChild(hwRow);

    /* 状态分色：需要用户动手的状态（没装 ffmpeg / 没可用编码器）用警告色，中性信息留灰字。 */
    const setHwStatus = (text, tone) => { hwStatus.textContent = text; hwStatus.className = 'field-hint set-status' + (tone ? ' set-status-' + tone : ''); };
    invoke(Channels.CHANNELS.FFMPEG.HW_PROBE).then((p) => {
      if (token !== undefined && token !== drawToken) return; // 分区切走了，别写进已丢弃的 DOM
      if (!p || p.reason === 'NO_FFMPEG') { setHwStatus(T('settings.hwNoFfmpeg'), 'warn'); return; }
      if (p.available) setHwStatus(T('settings.hwFound', { name: p.name || p.family || 'GPU' }));
      else setHwStatus(T('settings.hwNone'), 'warn');
      if ((hwPref === null || hwPref === undefined) && !hwTouched) hwSwitch.set(!!p.available);
      if (!p.available && hwSwitch && typeof hwSwitch.setDisabled === 'function') hwSwitch.setDisabled(true);
    }).catch((e) => {
      console.error('硬件编码探测失败', e);
      if (token !== undefined && token !== drawToken) return;
      setHwStatus(T('settings.hwNone'), 'warn');
    });

    /* ---- 标签页保活上限 ---- */
    let kaLimit = 6;
    try { kaLimit = await invoke(Channels.CHANNELS.STORE.GET, 'settings.keepAlive', 6); }
    catch (e) { console.error('读取保活上限失败', e); }
    if (token !== undefined && token !== drawToken) return;
    const kaRow = div('set-row', div('',
      div('set-label', T('settings.keepAlive')),
      div('set-desc', T('settings.keepAliveDesc'))));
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
        toast(T('settings.keepAliveOk', { n }), 'success', 1600);
      } catch (e) {
        /* 写盘失败把选择与实际上限都退回旧值，避免“界面显示 8，重启变 6”。 */
        kaSel.value = previous;
        applyKeepAliveLimit(previous);
        toast(e.message, 'error');
      } finally {
        kaSel.disabled = false;
      }
    });
    kaRow.appendChild(div('set-control', kaSel));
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
    try { const rawHk = await invoke(Channels.CHANNELS.STORE.GET, 'settings.hotkeys', {}); hkMap = (rawHk && typeof rawHk === 'object' && !Array.isArray(rawHk)) ? rawHk : {}; } catch (e) { hkMap = {}; }
    if (token !== undefined && token !== drawToken) return;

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
        if (!hkRecording) return;
        hkRecording = false;
        const back = hkMap[act.id] || act.def;
        hkBox.value = win.Hotkey ? win.Hotkey.display(back) : back;
        hkBox.style.color = '';
      });
      hkBox.addEventListener('keydown', async (e) => {
        if (!hkRecording) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'Escape') { hkBox.blur(); return; }
        const HK = win.Hotkey;
        const combo = HK ? HK.normalize(e) : '';
        if (!combo) return;   // 只按了修饰键：继续等主键
        const trial = {};
        for (const a of HKEY_ACTIONS) trial[a.id] = hkMap[a.id] || a.def;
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
        } catch (err) {
          hkRecording = false;
          hkBox.value = HK ? HK.display(previousHk) : previousHk;
          hkBox.style.color = '';
          toast(T('settings.hotkeySaveFail', { err: (err && err.message) || String(err) }), 'error');
          return;
        }
        hkMap = nextHkMap;
        state.hotkeys = Object.assign({}, hkMap);   // 让 onDocKey 立刻生效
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
          for (const a of HKEY_ACTIONS) trial[a.id] = nextHkMap[a.id] || a.def;
          const vh = win.Hotkey.validate(trial);
          if (!vh.ok) {
            toast(hotkeyErrorText(vh.errors), 'warn', 4000);
            return;
          }
        }
        try {
          await invoke(Channels.CHANNELS.STORE.SET, 'settings.hotkeys', nextHkMap);
        } catch (err) {
          toast(T('settings.hotkeySaveFail', { err: (err && err.message) || String(err) }), 'error');
          return;
        }
        hkMap = nextHkMap;
        state.hotkeys = Object.assign({}, hkMap);   // 让 onDocKey 立刻生效
        hkBox.value = win.Hotkey ? win.Hotkey.display(act.def) : act.def;
        toast(T('settings.hotkeySaved'), 'success', 1600);
      });

      hkCard.appendChild(div('set-row',
        div('', div('set-label', actLabel)),
        div('set-control', hkBox, ' ', hkReset)));
    }
    body.appendChild(hkCard);

  }

  async function drawGeneral(body, token) {
    await drawGeneralBasics(body, token);
    if (token !== undefined && token !== drawToken) return;
    await drawGeneralTuning(body, token);
    if (token !== undefined && token !== drawToken) return;
    await drawGeneralHotkeys(body, token);
    if (win.SettingsExtra) body.appendChild(win.SettingsExtra.startupCard(ctx));
  }
  /* ---- 托盘快捷项 ---- */
  async function drawTray(body, token) {
    const TA = win.TrayActions;
    if (!TA || !TA.all) {
      body.appendChild(div('empty-tip', T('settings.trayUnavailable')));
      return;
    }
    let stored = null;
    let readFailed = false;
    try { stored = await invoke(Channels.CHANNELS.STORE.GET, 'settings.trayActions', null); }
    catch (e) { readFailed = true; console.error('读取托盘快捷项失败', e); }
    if (token !== undefined && token !== drawToken) return;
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
      const row = h('label', { class: 'tray-item' },
        cb,
        h('span', { class: 'tray-item-name' }, T('settings.trayAction.' + item.id)));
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
        } catch (e) {
          toast(e.message, 'error');
          cb.checked = !cb.checked;
        } finally {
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
        for (const x of inputs) x.cb.checked = def.indexOf(x.id) !== -1;
        toast(T('settings.trayResetDone'), 'success', 1600);
      } catch (e) { toast(e.message, 'error'); }
    });
    card.appendChild(div('set-row', div('', div('set-desc', T('settings.trayResetDesc'))), div('set-control', reset)));
    body.appendChild(card);
  }

  function setCatalogState(stateEl, text) {
    if (stateEl) stateEl.textContent = text;
  }

  async function applyCatalogInstallResult(r, stateEl, onInstalled, appId) {
    if (!r) r = {};
    const target = r.ok ? stateEl : null;
    if (r.ok) {
      if (r.installed) {
        setCatalogState(target, T('settings.depsReady'));
        if (onInstalled) onInstalled(r);
        toast(T('settings.depsInstallDone', { app: win.AppCatalog.nameOf(appId, lang) }), 'success', 2600);
        return;
      }
      if (r.needsCheck) {
        setCatalogState(target, T('settings.depsInstalledNoPath'));
        if (onInstalled) onInstalled(r);
        toast(T('settings.depsInstalledNoPath'), 'warn', 5000);
        return;
      }
    }
    if (r.busy) {
      setCatalogState(target, T('settings.depsBusy'));
      toast(T('settings.depsBusy'), 'warn', 3600);
      return;
    }
    const msg = r.error || T('settings.depsInstallFail', { err: '' });
    let failText = T('settings.depsInstallFail', { err: msg });
    if (r.fallback) failText = T('settings.depsManual');
    setCatalogState(target, failText);
    toast(msg, 'warn', 5200);
    if (r.fallback && r.officialUrl) {
      try { await invoke(Channels.CHANNELS.SHELL.OPEN_URL, r.officialUrl); } catch (e) { /* 用户可手动点官网 */ }
    }
  }

  async function installCatalogApp(appId, stateEl, buttonEl, onInstalled) {
    if (!isDesktop) {
      toast(T('settings.depsDesktopOnly'), 'warn');
      return;
    }
    const app = win.AppCatalog && win.AppCatalog.get(appId);
    if (!app) {
      toast(T('settings.depsUnknownApp'), 'error');
      return;
    }
    if (buttonEl) buttonEl.disabled = true;
    setCatalogState(stateEl, T('settings.depsInstalling'));
    const alive = () => !stateEl || stateEl.isConnected !== false;
    const off = on(Channels.CHANNELS.SUPER.INSTALL_PROGRESS, (d) => {
      if (!d || d.appId !== appId || !stateEl || !alive()) return;
      stateEl.textContent = d.percent != null
        ? T('settings.depsInstallingPct', { n: Math.max(0, Math.min(100, d.percent)) })
        : T('settings.depsInstalling');
    });
    try {
      const r = await invoke(Channels.CHANNELS.SUPER.INSTALL, appId);
      if (!alive()) return;
      await applyCatalogInstallResult(r, stateEl, onInstalled, appId);
    } catch (e) {
      if (!alive()) return;
      const msg = (e && e.message) || String(e);
      setCatalogState(stateEl, T('settings.depsInstallFail', { err: msg }));
      toast(T('settings.depsInstallFail', { err: msg }), 'error', 5200);
    } finally {
      try { off(); } catch (e) { /* ignore */ }
      if (buttonEl) buttonEl.disabled = false;
    }
  }

  /* 超级拖拽分区实现见 lib/settings-deps.js。 */
  async function drawSuperDrop(body, token) {
    if (!win.SettingsDeps) return;
    return win.SettingsDeps.drawSuperDrop(ctx, body, token, { getToken: () => drawToken, installCatalogApp });
  }
  const PREF_GROUPS = (win.SettingsSpec && win.SettingsSpec.prefGroups)
    ? win.SettingsSpec.prefGroups()
    : [];

  /* 依赖安装分区实现见 lib/settings-deps.js。 */
  async function drawDeps(body, token) {
    if (!win.SettingsDeps) return;
    return win.SettingsDeps.drawDeps(ctx, body, token, { getToken: () => drawToken, installCatalogApp });
  }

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
        if (!spec) continue;   // 规格表改了名字时不会整页炸
        const row = div('set-row', div('',
          div('set-label', T('pref.' + key)),
          div('set-desc', T('pref.' + key + '.desc'))));
        const cur = Prefs.get(key);
        let ctrl;
        if (spec.type === 'bool') {
          /* 布尔项用开关；回调里写 store 并提示。 */
          ctrl = switchEl(cur === true, async (v) => {
            try {
              await Prefs.set(key, v);
              if (key === 'liteMode' && win.AppExtras && win.AppExtras.applyLiteMode) win.AppExtras.applyLiteMode(v);
              toast(T('settings.prefSaved'), 'success', 1400);
            } catch (e) { toast(e.message, 'error'); ctrl.set(!v); }
          }, T('pref.' + key));
        } else {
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
              toast(T('settings.prefSaved'), 'success', 1400);
            } catch (e) {
              ctrl.value = String(Prefs.get(key));
              toast(e.message, 'error');
            }
          });
        }
        row.appendChild(div('set-control', ctrl));
        card.appendChild(row);
      }
      body.appendChild(card);
    }
    if (token !== undefined && token !== drawToken) return;
  }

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
          line.style.height = '16px'; line.style.borderRadius = '4px'; line.style.width = '70%';
        } else {
          line.style.background = i === 1 ? v.line : v2.line;
        }
        content.appendChild(line);
      }
      bodyEl.appendChild(side); bodyEl.appendChild(content);
      pv.appendChild(bar); pv.appendChild(bodyEl);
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
        if (token !== undefined && token !== drawToken) return;
        let savedMode = m.id;
        try { savedMode = await invoke(Channels.CHANNELS.STORE.GET, 'settings.theme', m.id); }
        catch (err) { savedMode = m.id; }
        if (token !== undefined && token !== drawToken) return;
        currentMode = savedMode || m.id;
        refreshSelected();
      });
      cards.push({ el: card, mode: m.id });
      grid.appendChild(card);
    }
    invoke(Channels.CHANNELS.STORE.GET, 'settings.theme', 'system').then(m => {
      if (token !== undefined && token !== drawToken) return;
      currentMode = m || 'system'; refreshSelected();
    }).catch(() => { /* 读不到就保持未选中，别让设置页因一次读失败空白 */ });
    // 主题卡片放在标题下方独立区域
    row.style.display = 'block';
    row.appendChild(grid);

    /* ---- 第二块：配色主题 ---- */
    const row2 = div('set-row', div('', div('set-label', T('settings.accent')), div('set-desc', T('settings.accentDesc'))));
    body.appendChild(row2);

    const accentGrid = div('accent-grid');
    const accentSwatches = [];
    function refreshAccent() {
      accentSwatches.forEach(sw => sw.el.classList.toggle('selected', sw.id === currentAccent));
    }
    for (const a of ACCENTS) {
      const card = div('accent-card');
      card.dataset.accent = a.id; // 预览块用 data-accent 取到该套主题的 CSS 变量
      const sw = div('accent-swatches');
      // 上下两个色点分别取该主题的浅色主色与深色主色
      const lightDot = div('accent-dot light');
      const darkDot = div('accent-dot dark');
      sw.appendChild(lightDot); sw.appendChild(darkDot);
      card.appendChild(sw);
      card.appendChild(div('tc-name2', a.name));
      card.appendChild(div('accent-desc', a.desc));
      card.addEventListener('click', async () => {
        try {
          await invoke(Channels.CHANNELS.STORE.SET, 'settings.accent', a.id);
        } catch (e) {
          if (isDesktop) {
            toast(T('settings.accentFail', { err: (e && e.message) || String(e) }), 'error');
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
    // 侧边栏收起已由侧栏底部按钮提供，此处不再重复放开关
  }
  /* 高危功能：默认全部关闭，逐项开启。开启任一项都会二次确认。 */
  async function drawDanger(body, token) {
    let info;
    try { info = await invoke(Channels.CHANNELS.DANGEROUS.LIST); } catch (e) {
      if (token !== undefined && token !== drawToken) return;
      body.appendChild(div('field-err', T('danger.readFail', { err: e.message }))); return;
    }
    if (token !== undefined && token !== drawToken) return;

    const caps = Array.isArray(info.caps) ? info.caps : [];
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
          if (!ok) { sw.set(false); return; }
        }
        try {
          await invoke(Channels.CHANNELS.DANGEROUS.SET, c.id, v);
          c.enabled = v; updateDangerBanner();
          if (typeof syncDangerousState === 'function') { try { await syncDangerousState(); } catch (e) {} }
          toast(v ? T('danger.enabled', { name: c.name }) : T('danger.disabledToast', { name: c.name }), v ? 'warn' : 'success');
        } catch (e) { sw.set(!v); toast(e.message, 'error'); }
      }, c.name);
      row.appendChild(div('set-control', sw));
      body.appendChild(row);

      if (focusDangerCap === c.id) {
        focusDangerCap = null;   // 只消费一次：之后的重绘不再抢焦点
        row.classList.add('danger-row-focus');
        setTimeout(() => row.classList.remove('danger-row-focus'), 1600);
        requestAnimationFrame(() => {
          try { row.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { row.scrollIntoView(); }
          try { const swEl = row.querySelector('.switch'); if (swEl) swEl.focus(); } catch (e) {}
        });
      }
    }

    const tip = div('field-hint', { style: { marginTop: '14px' } }, T('danger.tip'));
    body.appendChild(tip);
    const envNote = div('field-hint', { style: { marginTop: '4px' } }, T('danger.envNote'));
    body.appendChild(envNote);
  }
  /* 数据分区（迁移/隐私开关）实现在 lib/settings-extra.js。 */
  async function drawData(body, token) {
    if (!win.SettingsExtra) return;
    return win.SettingsExtra.drawData(ctx, body, token, {
      getToken: () => drawToken,
      drawCrashSection,
      drawFactorySection,
    });
  }
  function drawHidden(body) {
    const cm = win.CardMenu;
    if (!cm || typeof cm.renderHiddenSection !== 'function') {
      body.appendChild(div('empty-tip', T('settings.hiddenEmpty')));
      return;
    }
    cm.renderHiddenSection(body);
  }

  async function drawCrashSection(body, token) {
    let info = null;
    try { info = await invoke(Channels.CHANNELS.APP.CRASH_INFO); } catch (e) { info = null; }
    if (token !== undefined && token !== drawToken) return;

    // 读不到（浏览器模式 / 老版本主进程）就整块不显示，不占位、不报错
    if (!info) return;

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
          } else {
            if (r.truncated) detail.appendChild(div('field-hint', T('crash.truncated')));
            // 用 <pre> 而不是 div：日志里的缩进与换行必须原样保留，
            // 堆栈一旦折行就没法看了。用户选择复制，所以不设 user-select:none。
            const pre = h('pre', { class: 'crash-log' }, r.text);
            detail.appendChild(pre);
          }
        } catch (e) {
          detail.innerHTML = '';
          detail.appendChild(div('field-err', T('crash.readFail', { err: (e && e.message) || String(e) })));
        }
        detail.style.display = 'block';
      } else {
        detail.style.display = 'none';
      }
    });
    viewBtn.dataset.crashView = '1';

    const row = div('set-row', div('',
      div('set-label', hasLog || crashed ? T('crash.title') : T('crash.titleEmpty')),
      div('set-desc', hasLog
        ? T('crash.descCount', { n: info.count, size: fmtBytes(info.totalBytes) })
        : T('crash.descNone')),
      // 上次异常退出是一次性提示：这次启动告诉用户，之后就该消失
      crashed ? div('set-desc', { style: { color: 'var(--warning-text)', marginTop: '2px' } }, icon('alert'), T('crash.lastAbnormal')) : null
    ));
    const ctl = div('set-control', { style: { display: 'flex', gap: '6px' } });
    if (hasLog) ctl.appendChild(viewBtn);
    ctl.appendChild(btn(T('crash.openDir'), 'btn-sm btn-text', async () => {
      try { await invoke(Channels.CHANNELS.APP.CRASH_REVEAL); } catch (e) { toast(e.message, 'error'); }
    }));
    if (hasLog) {
      ctl.appendChild(btn(T('crash.clear'), 'btn-sm btn-text', async () => {
        if (!(await confirmBox({ title: T('crash.clear'), message: T('crash.clearConfirm'), okText: T('crash.clear') }))) return;
        try {
          const n = await invoke(Channels.CHANNELS.APP.CRASH_CLEAR);
          toast(T('crash.cleared', { n: n }), 'success');
          render();
        } catch (e) { toast(e.message, 'error'); }
      }));
    }
    row.appendChild(ctl);
    body.appendChild(row);
    body.appendChild(detail);
  }

  function drawFactorySection(body, token) {
    if (token !== undefined && token !== drawToken) return;
    const resetBtn = btn(T('data.factoryBtn'), 'btn-sm btn-danger-plain', async () => {
      if (!isDesktop) return toast(T('data.factoryBrowser'), 'warn');
      if (!(await confirmBox({
        title: T('data.factory'),
        message: T('data.factoryConfirm'),
        danger: true,
        okText: T('data.factoryBtn'),
      }))) return;
      resetBtn.disabled = true;
      resetBtn.textContent = T('data.factoryBusy');
      try {
        await invoke(Channels.CHANNELS.APP.FACTORY_RESET, 'RESET');
        toast(T('data.factoryOk'), 'success');
      } catch (e) {
        resetBtn.disabled = false;
        resetBtn.textContent = T('data.factoryBtn');
        toast(T('data.factoryFail') + ((e && e.message) || e), 'error');
      }
    });
    if (!isDesktop) {
      resetBtn.disabled = true;
      resetBtn.title = T('data.factoryBrowser');
    }
    const row = div('set-row factory-reset-row',
      div('', div('set-label', T('data.factory')), div('set-desc', T('data.factoryDesc'))),
      div('set-control', resetBtn));
    body.appendChild(row);
  }

  function openUpdateHistory(versions, currentVersion) {
    const hint = div('field-hint', T('about.historyHint', { n: versions.length }));
    const list = div('release-history-list');

    for (let i = 0; i < versions.length; i++) {
      const entry = versions[i] || {};
      const isCurrent = !!currentVersion && entry.version === currentVersion;
      const item = h('details', {
        class: 'release-history-item' + (isCurrent ? ' is-current' : ''),
        open: i === 0,
      });
      const summary = h('summary', { class: 'release-history-summary' });
      summary.appendChild(h('span', { class: 'release-history-version' }, 'v' + entry.version));
      summary.appendChild(h('span', {
        class: 'release-history-name',
        title: entry.title || entry.summary || '',
      }, entry.title || entry.summary || T('about.historyUntitled')));
      if (isCurrent) {
        summary.appendChild(h('span', { class: 'release-history-badge' }, T('about.historyCurrent')));
      }
      item.appendChild(summary);

      const content = div('release-history-content');
      item.appendChild(content);
      let loaded = false;
      let loading = false;
      const fill = async () => {
        if (loaded || loading) return;
        if (!content.isConnected) return;
        loading = true;
        content.textContent = '';
        content.appendChild(div('field-hint', T('about.historyLoading')));
        try {
          const r = await invoke(Channels.CHANNELS.APP.UPDATE_HISTORY, entry.version);
          if (!content.isConnected) return; // 弹窗已关，不再改动已丢弃的 DOM
          content.textContent = '';
          const md = r && r.markdown ? String(r.markdown) : '';
          if (!md) throw new Error(T('about.historyUntitled'));
          await ensureMarkdownLib(); if (!content.isConnected) return;
          /* 有 marked + DOMPurify 才渲染 HTML，缺一个退回纯文本，绝不把未净化 HTML 塞进 DOM。 */
          if (!win.marked || !win.DOMPurify) {
            content.appendChild(h('pre', { class: 'release-history-raw' }, md));
          } else {
            const view = div('md-view release-history-md');
            view.innerHTML = win.DOMPurify.sanitize(win.marked.parse(md));
            content.appendChild(view);
          }
          loaded = true;
        } catch (e) {
          if (!content.isConnected) return;
          content.textContent = '';
          content.appendChild(div('field-err', T('about.historyLoadFail', {
            err: (e && e.message) || String(e),
          })));
        } finally {
          loading = false;
        }
      };
      item.addEventListener('toggle', () => { if (item.open) fill(); });
      list.appendChild(item);
      if (item.open) setTimeout(fill, 0);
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
    if (!isDesktop) return;

    const meta = div('set-desc', T('about.historyLoading'));
    const row = div('set-row',
      div('', div('set-label', T('about.history')), meta));
    const openBtn = btn(T('about.historyOpen'), 'btn-sm btn-secondary', () => {});
    openBtn.dataset.releaseHistory = '1';
    openBtn.disabled = true;
    row.appendChild(div('set-control', openBtn));
    body.appendChild(row);

    let data;
    try {
      data = await invoke(Channels.CHANNELS.APP.UPDATE_HISTORY);
    } catch (e) {
      if (token !== undefined && token !== drawToken) return;
      meta.textContent = T('about.historyLoadFail', { err: (e && e.message) || String(e) });
      return;
    }
    if (token !== undefined && token !== drawToken) return;

    const versions = data && Array.isArray(data.versions) ? data.versions : [];
    if (!versions.length) {
      meta.textContent = T('about.historyEmpty');
      return;
    }
    meta.textContent = T('about.historyCount', { n: versions.length });
    openBtn.disabled = false;
    openBtn.onclick = () => openUpdateHistory(versions, data.currentVersion || '');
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
        if (fn) { try { fn(); } catch (e) {} }
      });
    }
    let info;
    try { info = await invoke(Channels.CHANNELS.APP.GET_INFO); } catch (e) {
      if (token !== undefined && token !== drawToken) return;
      body.appendChild(div('field-hint', T('settings.readInfoFail', { err: (e && e.message || e) }))); return;
    }
    if (token !== undefined && token !== drawToken) return;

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
      } catch (e) {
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
      } catch (e) {
        /* 查状态失败不打扰用户：这块本来就是可选的 */
        autoUpdLine.style.display = 'none';
        installNowBtn.style.display = 'none';
      }
    }

    try {
      autoUpdUnsub = win.api.on(Channels.CHANNELS.UPDATE.STATE_PUSH, () => { refreshAutoUpdate(); });
    } catch (e) { autoUpdUnsub = null; }
    refreshAutoUpdate();

    const cleanupAbout = () => {
      if (updUnsub) { try { updUnsub(); } catch (e) {} updUnsub = null; }

      if (autoUpdUnsub) { try { autoUpdUnsub(); } catch (e) {} autoUpdUnsub = null; }
    };
    aboutCleanupLive = cleanupAbout;

    // 顶部品牌行：图标 + 名称 + 版本号，右侧放「检查更新」
    const head = div('about-head');
    head.appendChild(h('img', { src: 'assets/icon.png', alt: '' }));
    head.appendChild(div('',
      div('about-name', T('about.brand')),
      div('set-desc', (lang === 'en' ? 'HeHe Toolbox' : 'HeHe Toolbox') + ' v' + info.appVersion)));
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
    body.appendChild(win.OnboardingEntry && win.OnboardingEntry.build({ ui: { div, btn }, T, win })); // 新手引导入口（lib/onboarding-entry.js）
    body.appendChild(updLine);
    body.appendChild(updActions);
    body.appendChild(autoUpdLine);
    body.appendChild(installNowBtn);
    await drawUpdateHistory(body, token);

    // 清理「已经应用过」的旧安装包（刚下载、还没装的新包会被主进程按版本号豁免）
    // 同时回收 exe 旁的历史 .bak：每次升级会留两套备份（.bak + .bak.<时间戳>），
    // 时间戳那套以前从不清理，升几次就在用户目录里堆几份 100MB。
    invoke(Channels.CHANNELS.UPDATE.CLEANUP).then((r) => {
      if (r && r.removed) console.log('[update] 清理旧安装包', r.removed, '个', (r.bytes / 1048576).toFixed(1) + 'MB', '保留', r.kept || 0, '个');
      if (r && r.bakRemoved) console.log('[update] 回收历史备份', r.bakRemoved, '个', (r.bakBytes / 1048576).toFixed(1) + 'MB');
    }).catch(() => {});

    async function checkUpdate(ev) {
      const runToken = token;
      const stillHere = () => runToken === undefined || runToken === drawToken;
      const trigger = ev && (ev.currentTarget || ev.target);
      if (trigger && trigger.disabled) return;
      if (trigger) trigger.disabled = true;
      updLine.textContent = T('update.checking');
      updActions.innerHTML = '';
      if (updUnsub) { try { updUnsub(); } catch (e) {} updUnsub = null; }
      async function beginUpdateDownload(r) {
        const out = info.userData + '/update/' + r.assetName;
        const pendingEvents = [];
        let dlId = null;
        let unsub = on('job:stream', (d) => {
          if (!stillHere()) {
            if (unsub) { unsub(); unsub = null; }
            return;
          }
          if (!dlId) { pendingEvents.push(d); return; }
          handleStream(d);
        });
        updUnsub = unsub;
        function handleStream(d) {
          if (!stillHere()) {
            if (unsub) { unsub(); unsub = null; }
            return;
          }
          if (!d || d.id !== dlId) return;
          try {
            const j = JSON.parse(d.data);
            if (j.pct != null) updLine.textContent = T('update.downloading', { latest: r.latest, pct: (j.pct || 0).toFixed(0), mb: (j.mb || 0).toFixed(1) });
            if (!j.done) return;
            if (unsub) { unsub(); unsub = null; }
            if (!j.ok) { updLine.textContent = T('update.downloadFail', { err: (j.error || '') }); return; }
            updLine.textContent = T('update.downloaded', { v: r.latest, path: out });
            toast(T('update.readyToast'), 'success');
            updActions.appendChild(btn(T('update.confirmOk'), 'btn-sm btn-primary', async () => {
              if (!(await confirmBox({ title: T('update.confirmTitle'), message: T('update.confirmMsg', { v: r.latest }), okText: T('update.confirmOk') }))) return;
              try {
                const ap = await invoke(Channels.CHANNELS.UPDATE.APPLY, { newExe: out });
                updLine.textContent = T('update.applying');
                if (ap && ap.rollbackScript) updActions.appendChild(div('field-hint', T('update.rollbackScript', { path: ap.rollbackScript })));
              } catch (e) { updLine.textContent = T('update.applyFail', { err: (e && e.message) || String(e) }); }
            }, 'send'));
            updActions.appendChild(btn(T('update.openDir'), 'btn-sm btn-secondary', () => invoke(Channels.CHANNELS.FS.SHOW_ITEM, out).catch(() => {})));
          } catch (e) {}
        }
        try {
          await invoke(Channels.CHANNELS.UPDATE.MARK_PENDING, r.assetName).catch(() => {});
          if (!stillHere()) return;
          const dl = await invoke(Channels.CHANNELS.NET.DOWNLOAD, { url: r.assetUrl, out });
          if (!stillHere()) return;
          if (!dl || !dl.id) {
            updLine.textContent = T('update.startFail');
            return;
          }
          dlId = dl.id;
          const buffered = pendingEvents.splice(0);
          for (const d of buffered) handleStream(d);
        } finally {
          if (!dlId) {
            if (unsub) { try { unsub(); } catch (e) {} }
            if (updUnsub === unsub) updUnsub = null;
          }
        }
      }
    async function runUpdateCheck() {
      try {
        const r = await invoke(Channels.CHANNELS.UPDATE.CHECK, { force: true });
        if (!stillHere()) return;
        if (r.throttled) { updLine.textContent = T('update.throttled', { s: r.retryAfter, v: r.latest }); return; }
        if (!r.hasUpdate) { updLine.textContent = T('update.latest', { v: r.current }); return; }
        updLine.textContent = T('update.found', { latest: r.latest, current: r.current });
        if (!r.assetUrl) { updLine.textContent = T('update.manual', { latest: r.latest, url: r.htmlUrl || 'https://github.com/xiaohetaoo/hehe-toolbox/releases/latest' }); return; }
        await beginUpdateDownload(r);
      } catch (e) { updLine.textContent = T('update.checkFail', { err: (e && e.message) || String(e) }); }
    }
      await runUpdateCheck();
      if (trigger) trigger.disabled = false;
      if (updUnsub && !stillHere()) { try { updUnsub(); } catch (e) {} updUnsub = null; }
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

  const api = { register };
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  /** @type {any} */
  const g = root;
  if (g) g.SettingsPanel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
