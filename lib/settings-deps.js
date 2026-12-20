'use strict';
/* 设置页「超级拖拽」与「依赖安装」两个分区（从 lib/settings-panel.js 拆出，UMD）。
 * 两块合计 600 余行，搬出后设置页只保留分区分发与轻量渲染入口。
 * 所有依赖通过 ctx / extra 传入，不直接引用设置面板的内部状态。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SettingsDeps = api;
})(/** @type {any} */ (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  async function drawSuperDrop(ctx, body, token, extra) {
    const { T, div, h, icon, btn, invoke, Channels, isDesktop, toast, confirmBox, render } = ctx;
    const lang = ctx.langGetter();
    const { installCatalogApp } = extra;
    const win = (typeof window !== 'undefined') ? window : {};

    const FK = win.FileKind;
    if (!FK || !FK.KINDS || !FK.EXT_KIND) {
      body.appendChild(div('empty-tip', T('settings.superDropUnavailable')));
      return;
    }
    const loading = div('empty-tip dep-loading', T('settings.superDropLoading'));
    body.appendChild(loading);
    let detected = {};
    let detectOk = true;
    if (isDesktop) {
      try {
        const r = await invoke(Channels.CHANNELS.SUPER.DETECT);
        detected = (r && r.detected) || {};
      } catch (e) {
        detected = {};
        detectOk = false;
      }
    }
    let preferred = {};
    let prefReadOk = true;
    try {
      const SDP = win.SuperDropPrefs;
      const raw = await invoke(Channels.CHANNELS.STORE.GET,
        (SDP && SDP.KEY) || 'settings.superDropApps', {});
      preferred = SDP ? SDP.normalize(raw) : (raw && typeof raw === 'object' ? raw : {});
    } catch (e) {
      preferred = {};
      prefReadOk = false;
    }
    if (token !== undefined && token !== extra.getToken()) return;
    if (loading.isConnected) loading.remove();

    const catalog = win.AppCatalog;
    const appName = (id) => (catalog && catalog.nameOf ? catalog.nameOf(id, lang) : id);
    const appMeta = (id) => (catalog && catalog.get ? catalog.get(id) : null);

    /* 扩展名按类型归组。EXT_KIND 是唯一真相来源，KINDS 只提供显示名与软件。 */
    const extsByKind = {};
    for (const ext of Object.keys(FK.EXT_KIND)) {
      const id = FK.EXT_KIND[ext];
      if (!Object.prototype.hasOwnProperty.call(FK.KINDS, id)) continue;
      (extsByKind[id] = extsByKind[id] || []).push(ext);
    }
    for (const id of Object.keys(extsByKind)) extsByKind[id].sort();

    const ORDER = ['video', 'image', 'vector', 'audio', 'pdf', 'word',
      'spreadsheet', 'slides', 'text', 'code', 'script', 'archive',
      'executable', 'font', 'ebook', 'cad', 'model3d', 'disk'];
    const kinds = [];
    for (const id of ORDER) {
      if (FK.KINDS[id] && extsByKind[id] && extsByKind[id].length) kinds.push(id);
    }
    for (const id of Object.keys(FK.KINDS)) {
      if (id === 'unknown' || id === 'folder' || ORDER.indexOf(id) !== -1) continue;
      if (extsByKind[id] && extsByKind[id].length) kinds.push(id);
    }

    const refreshBtn = btn(T('settings.depsRefresh'), 'btn-sm btn-text', () => render());
    body.appendChild(div('set-row', div('',
      div('set-label', T('settings.superDrop')),
      div('set-desc', T('settings.superDropDesc'))), div('set-control', refreshBtn)));
    body.appendChild(div('sdg-intro',
      T('settings.superDropCount', {
        kinds: kinds.length,
        exts: Object.keys(FK.EXT_KIND).length,
      })));
    if (!detectOk) {
      body.appendChild(div('field-hint dep-detect-warn', T('settings.superDropDetectFail')));
    }
    if (!prefReadOk) {
      body.appendChild(div('field-hint dep-detect-warn', T('settings.superDropPrefReadFail')));
    }

    const searchRow = div('sdg-tools');
    const search = h('input', {
      class: 'input input-sm sdg-search',
      type: 'search',
      placeholder: T('settings.superDropSearch'),
      'aria-label': T('settings.superDropSearch'),
    });
    searchRow.appendChild(search);
    body.appendChild(searchRow);

    const grid = div('sdg-grid');
    const noMatch = div('empty-tip sdg-empty', T('settings.superDropNoMatch'));
    noMatch.style.display = 'none';
    const filterCards = () => {
      const q = String(search.value || '').trim().toLowerCase().replace(/^[\s.]+/, '');
      let visible = 0;
      for (const card of grid.querySelectorAll('.sdg-card')) {
        const hit = !q || String(card.dataset.search || '').indexOf(q) !== -1;
        card.style.display = hit ? '' : 'none';
        if (hit) visible += 1;
      }
      noMatch.style.display = visible ? 'none' : '';
    };
    search.addEventListener('input', filterCards);
    for (const id of kinds) {
      const kind = FK.KINDS[id];
      const card = div('sdg-card');
      card.dataset.kind = id;
      card.dataset.search = [id, kind.labelZh, kind.labelEn]
        .concat(extsByKind[id])
        .join(' ')
        .toLowerCase();
      card.appendChild(div('sdg-card-head',
        div('sdg-icon', icon(kind.icon || 'file')),
        div('sdg-title', lang === 'en' ? (kind.labelEn || kind.labelZh) : (kind.labelZh || kind.labelEn))));
      const extList = extsByKind[id];
      const shownExts = extList.slice(0, 12);
      const extNodes = shownExts.map((ext) => h('span', { class: 'sdg-ext' }, '.' + ext));
      if (extList.length > shownExts.length) {
        extNodes.push(h('span', {
          class: 'sdg-ext sdg-ext-more',
          title: extList.join(' '),
        }, '+' + (extList.length - shownExts.length)));
      }
      card.appendChild(div('sdg-exts', ...extNodes));

      const apps = div('sdg-apps');
      const P = win.SuperDropPrefs;
      const appIds = (P ? P.appIds(kind) : [kind.appId].concat(kind.altApps || [])
        .filter((appId, i, arr) => appId && arr.indexOf(appId) === i))
        /* 资源管理器不是压缩包阅读器；与卡片、OpenCheck 的安全边界保持一致。 */
        .filter((appId) => !(id === 'archive' && appId === 'explorer'));
      const stateOf = (appId, app) => {
        if (isDesktop && detected[appId]) {
          return { installed: true, text: T('settings.superDropDetected') };
        }
        if (isDesktop && app && app.alwaysAvailable) {
          return { installed: true, text: T('settings.superDropBuiltin') };
        }
        if (app && !app.builtin) {
          return { installed: false, text: T('settings.superDropNotDetected') };
        }
        if (app && app.builtin) {
          return { installed: false, text: T('settings.superDropNotDetected') };
        }
        return { installed: false, text: '' };
      };
      const appText = (appId, app, appState) => {
        const role = appId === kind.appId
          ? T('settings.superDropRecommended')
          : T('settings.superDropAlternative');
        return role + ' · ' + appName(appId) + (appState.text ? ' · ' + appState.text : '');
      };
      const kindForPref = Object.assign({}, kind, { id });
      const canPick = P ? P.canChoose(kindForPref)
        : (kind.risk !== 'script' && kind.risk !== 'executable' && id !== 'archive');

      if (!canPick) {
        if (id === 'archive') {
          const archiveApps = appIds
            .map((appId) => ({ id: appId, app: appMeta(appId) }))
            .filter((x) => x.app);
          for (const { id: appId, app } of archiveApps) {
            const appState = stateOf(appId, app);
            const primary = appId === kind.appId;
            const stateEl = div(
              'sdg-state' + (appState.installed ? ' sdg-ok' : ' sdg-missing'),
              appState.text
            );
            const row = div('sdg-app-row');
            const box = div('sdg-app' + (primary ? ' sdg-app-primary' : ''),
              div('sdg-role', primary ? T('settings.superDropRecommended') : T('settings.superDropAlternative')),
              div('sdg-name', appName(appId)),
              stateEl);
            const actions = div('sdg-app-actions');
            if (!appState.installed && app.wingetId) {
              const installBtn = btn(T('settings.depsInstallShort'), 'btn-sm btn-text', async () => {
                await installCatalogApp(appId, stateEl, installBtn, (r) => {
                  if (r && r.installed) {
                    stateEl.textContent = T('settings.superDropDetected');
                    stateEl.className = 'sdg-state sdg-ok';
                  } else {
                    stateEl.textContent = T('settings.depsInstalledNoPath');
                  }
                  if (installBtn) installBtn.remove();
                });
              });
              installBtn.title = T('settings.depsInstall');
              actions.appendChild(installBtn);
            }
            if (app.officialUrl) {
              const officialBtn = btn(
                T('settings.depsOfficialShort'),
                'btn-sm btn-text',
                () => {
                  invoke(Channels.CHANNELS.SHELL.OPEN_URL, app.officialUrl)
                    .catch((e) => toast((e && e.message) || String(e), 'error'));
                }
              );
              officialBtn.title = appState.installed ? T('settings.depsOfficialOpen') : T('settings.depsOfficial');
              actions.appendChild(officialBtn);
            }
            row.appendChild(box);
            row.appendChild(actions);
            apps.appendChild(row);
          }
          apps.appendChild(div('sdg-none', T('settings.superDropArchiveFixed')));
        } else if (appIds.length) {
          const app = appMeta(kind.appId);
          const appState = stateOf(kind.appId, app);
          apps.appendChild(div('sdg-app sdg-app-primary',
            div('sdg-role', T('settings.superDropRecommended')),
            div('sdg-name', appName(kind.appId)),
            appState.text ? div('sdg-state' + (appState.installed ? ' sdg-ok' : ''), appState.text) : null));
          apps.appendChild(div('sdg-none', T('settings.superDropFixed')));
        } else {
          apps.appendChild(div('sdg-app sdg-none', T('settings.superDropIntroOnly')));
        }
      } else {
        const savedVal = preferred[id];
        const savedValid = P ? P.isValidFor(kindForPref, savedVal) : false;
        const selected = savedValid
          ? (typeof savedVal === 'string' ? savedVal : (P ? P.CUSTOM : '__custom__'))
          : (appIds.indexOf(kind.appId) !== -1 ? kind.appId
            : (P ? P.SYSTEM : '__system__'));
        const pick = div('sdg-pick');
        const sel = h('select', {
          class: 'select sdg-app-select',
          'aria-label': T('settings.superDropPick'),
        });
        sel.dataset.kind = id;
        sel.dataset.recommended = kind.appId || '';
        for (const appId of appIds) {
          const app = appMeta(appId);
          const appState = stateOf(appId, app);
          const text = appText(appId, app, appState);
          const opt = h('option', {
            value: appId,
            title: text,
            selected: appId === selected ? 'selected' : undefined,
          }, text);
          sel.appendChild(opt);
        }
        const systemValue = P ? P.SYSTEM : '__system__';
        const customValue = P ? P.CUSTOM : '__custom__';
        sel.appendChild(h('option', {
          value: systemValue,
          selected: selected === systemValue ? 'selected' : undefined,
        }, T('settings.superDropSystem')));
        const customName = P && P.isCustom(savedVal) ? savedVal.name : '';
        const customOpt = h('option', {
          value: customValue,
          selected: selected === customValue ? 'selected' : undefined,
        }, customName
          ? T('settings.superDropCustomSaved', { app: customName })
          : T('settings.superDropCustom'));
        sel.appendChild(customOpt);
        sel.value = selected;
        if (!prefReadOk) sel.disabled = true;
        pick.appendChild(sel);

        const download = btn(T('settings.superDropDownload'), 'btn-text btn-sm sdg-download', async () => {
          const app = appMeta(sel.value);
          if (!app || !app.officialUrl) return;
          try {
            await invoke(Channels.CHANNELS.SHELL.OPEN_URL, app.officialUrl);
            toast(T('settings.superDropDownloadHint'), 'info', 2200);
          } catch (e) {
            toast(e && e.message ? e.message : String(e), 'error');
          }
        }, 'download');
        const refreshDownload = () => {
          const app = appMeta(sel.value);
          const appState = stateOf(sel.value, app);
          download.style.display = (app && !appState.installed && app.officialUrl) ? '' : 'none';
          download.title = app
            ? T('settings.superDropDownloadApp', { app: appName(sel.value) })
            : '';
        };
        async function pickCustomApp() {
          try {
            const picked = await win.api.invoke(Channels.CHANNELS.DIALOG.OPEN, {
              title: T('settings.superDropCustomTitle'),
              properties: ['openFile'],
              filters: [{ name: T('settings.superDropProgramFilter'), extensions: ['exe', 'com'] }],
            });
            const file = Array.isArray(picked) ? picked[0] : picked;
            if (typeof file !== 'string' || !file) return null;
            if (P && !P.isCustom(P.custom(file))) {
              toast(T('settings.superDropCustomInvalid'), 'error', 2400);
              return null;
            }
            return file;
          } catch (e) { return null; }
        }
        let lastValue = selected;
        sel.addEventListener('change', async () => {
          const previous = lastValue;
          const previousPreferred = preferred;
          const previousCustomText = customOpt.textContent;
          let stored = sel.value;
          if (sel.value === customValue) {
            const picked = await pickCustomApp();
            if (!picked) {
              sel.value = previous;
              return;
            }
            stored = P ? P.custom(picked) : { type: 'custom', path: picked, name: 'Program' };
            customOpt.textContent = T('settings.superDropCustomSaved', {
              app: stored.name || picked,
            });
          }
          lastValue = sel.value;
          preferred = P
            ? P.set(preferred, id, stored, kind.appId)
            : Object.assign({}, preferred, { [id]: stored });
          refreshDownload();
          try {
            await invoke(Channels.CHANNELS.STORE.SET,
              (P && P.KEY) || 'settings.superDropApps', preferred);
            toast(T('settings.superDropSaved'), 'success', 1600);
          } catch (e) {
            preferred = previousPreferred;
            sel.value = previous;
            lastValue = previous;
            customOpt.textContent = previousCustomText;
            refreshDownload();
            toast(T('settings.superDropSaveFail'), 'error', 2600);
          }
        });
        refreshDownload();
        pick.appendChild(download);
        apps.appendChild(pick);
      }
      card.appendChild(apps);
      grid.appendChild(card);
    }
    body.appendChild(grid);
    body.appendChild(noMatch);
    body.appendChild(div('field-hint', { style: { marginTop: '10px' } },
      T('settings.superDropPickHint')));
    body.appendChild(div('field-hint', { style: { marginTop: '4px' } },
      T('settings.superDropUnsafeCodeNote')));
    body.appendChild(div('field-hint', { style: { marginTop: '4px' } },
      T('settings.superDropStatusNote')));
    body.appendChild(div('field-hint', { style: { marginTop: '4px' } },
      T('settings.superDropFolderNote')));
    body.appendChild(div('field-hint', { style: { marginTop: '4px' } },
      T('settings.superDropUnknownNote')));
    const resetRow = div('set-row', div('',
      div('set-label', T('settings.superDropReset')),
      div('set-desc', T('settings.superDropResetDesc'))));
    const resetBtn = btn(T('settings.superDropResetBtn'),
      'btn btn-secondary btn-sm sdg-reset', async () => {
        if (!(await confirmBox({
          title: T('settings.superDropReset'),
          message: T('settings.superDropResetDesc'),
          okText: T('settings.superDropResetBtn'),
        }))) return;
        try {
          await invoke(Channels.CHANNELS.STORE.SET,
            (win.SuperDropPrefs && win.SuperDropPrefs.KEY) || 'settings.superDropApps', {});
          preferred = {};
          toast(T('settings.superDropResetDone'), 'success', 1800);
          render();
        } catch (e) {
          toast(T('settings.superDropSaveFail'), 'error', 2600);
        }
      });
    if (!prefReadOk) resetBtn.disabled = true;
    resetRow.appendChild(div('set-control', resetBtn));
    body.appendChild(resetRow);
  }

  async function drawDeps(ctx, body, token, extra) {
    const { T, div, h, icon, btn, invoke, Channels, isDesktop, toast, render } = ctx;
    const lang = ctx.langGetter();
    const { installCatalogApp } = extra;
    const win = (typeof window !== 'undefined') ? window : {};

    const DC = win.DependencyCatalog;
    if (!DC || typeof DC.items !== 'function') {
      body.appendChild(div('empty-tip', T('settings.depsUnavailable')));
      return;
    }
    const catalog = win.AppCatalog;
    const items = DC.items();
    const coreItems = items.filter((x) => x.required);
    const optionalItems = items.filter((x) => !x.required);
    const loading = div('empty-tip dep-loading', T('settings.depsLoading'));
    body.appendChild(loading);
    let detected = {};
    let ffmpeg = null;
    let office = null;
    let envPath = null;
    let detectOk = true;
    if (isDesktop) {
      try {
        const [d, f, env] = await Promise.all([
          invoke(Channels.CHANNELS.SUPER.DETECT).catch((e) => { detectOk = false; return null; }),
          invoke(Channels.CHANNELS.FFMPEG.STATUS).catch((e) => { detectOk = false; return null; }),
          invoke(Channels.CHANNELS.APP.ENV_HEALTH).catch(() => null),
        ]);
        detected = (d && d.detected) || {};
        ffmpeg = f || null;
        envPath = env || null;
        if (!detected.libreoffice) {
          const officeByPath = !!(detected['office-word'] || detected['office-excel']
            || detected['office-powerpoint']);
          if (officeByPath) {
            office = { office: true, soffice: null };
          } else {
            const officeProbe = invoke(Channels.CHANNELS.OFFICE.STATUS).catch(() => null);
            let officeTimer = null;
            office = await Promise.race([
              officeProbe,
              new Promise((resolve) => {
                officeTimer = setTimeout(() => resolve(null), 2500);
              }),
            ]);
            if (officeTimer) clearTimeout(officeTimer);
          }
        }
      } catch (e) {
        detectOk = false;
      }
    }
    if (token !== undefined && token !== extra.getToken()) return;
    if (loading.isConnected) loading.remove();

    const appName = (id) => (catalog && catalog.nameOf ? catalog.nameOf(id, lang) : id);
    const appMeta = (id) => (catalog && catalog.get ? catalog.get(id) : null);
    const officeReady = !!(detected.libreoffice || (office && (office.soffice || office.office)));
    const isReady = (item) => {
      if (item.id === 'libreoffice') return officeReady;
      return item.kind === 'engine'
        ? !!(ffmpeg && ffmpeg.ffmpeg)
        : !!(item.appId && detected[item.appId]);
    };
    const label = (item, zhKey, enKey) => (lang === 'en' ? item[enKey] : item[zhKey]);
    let coreReady = coreItems.filter(isReady).length;
    const summaryEl = h('span', {
      class: 'tag ' + (coreReady === coreItems.length ? 'tag-green' : 'tag-orange'),
    }, T('settings.depsSummary', { ready: coreReady, total: coreItems.length }));
    const updateSummary = () => {
      summaryEl.textContent = T('settings.depsSummary', { ready: coreReady, total: coreItems.length });
      summaryEl.className = 'tag ' + (coreReady === coreItems.length ? 'tag-green' : 'tag-orange');
    };

    const refreshBtn = btn(T('settings.depsRefresh'), 'btn-sm btn-text', () => render());
    body.appendChild(div('set-row', div('',
      div('set-label', T('settings.deps')),
      div('set-desc', T('settings.depsDesc'))), div('set-control', refreshBtn)));
    if (!detectOk) body.appendChild(div('field-hint dep-detect-warn', T('settings.depsDetectFail')));
    body.appendChild(div('dep-summary', summaryEl,
      h('span', { class: 'dep-summary-note' }, T('settings.depsStatusNote'))));

    /* ---- 环境体检（实现与卡片样式在 lib/settings-extra.js） ---- */
    if (win.EnvHealth && win.EnvHealth.summarize && win.SettingsExtra) {
      const healthDeps = items.map((it) => ({
        id: it.id,
        name: it.kind === 'engine' ? label(it, 'nameZh', 'nameEn') : appName(it.appId),
        required: it.required,
        ok: isReady(it),
        note: label(it, 'noteZh', 'noteEn'),
      }));
      const card = win.SettingsExtra.envHealthCard(ctx, {
        healthDeps, envPath, items, isDesktop,
        installFfmpegEngine, installCatalogApp, render,
      });
      if (card) body.appendChild(card);
    }

    function makeSection(title, desc, list, sectionIcon) {
      const card = div('card dep-section');
      card.appendChild(div('card-title', icon(sectionIcon), ' ' + title));
      card.appendChild(div('set-desc dep-section-desc', desc));
      const grid = div('dep-grid');
      for (const item of list) grid.appendChild(makeCard(item));
      card.appendChild(grid);
      return card;
    }

    function makeCard(item) {
      const app = item.appId ? appMeta(item.appId) : null;
      let ready = isReady(item);
      const name = item.kind === 'engine' ? label(item, 'nameZh', 'nameEn') : appName(item.appId);
      const size = item.sizeZh
        ? label(item, 'sizeZh', 'sizeEn')
        : (app ? (lang === 'en' ? app.sizeEn : app.sizeZh) : '');
      const note = label(item, 'noteZh', 'noteEn');
      const officialUrl = item.officialUrl || (app && app.officialUrl);
      const card = div('dep-card');
      const readyText = item.id === 'libreoffice' && office && office.office && !office.soffice
        ? T('settings.depsOfficeCom')
        : T('settings.depsReady');
      const tag = h('span', { class: 'tag ' + (ready ? 'tag-green' : 'tag-gray') },
        ready ? readyText : T('settings.depsMissing'));
      card.appendChild(div('dep-head',
        div('dep-icon', icon(item.icon || 'box')),
        div('dep-title',
          div('dep-name', name),
          div('dep-meta', (item.required ? T('settings.depsRequiredTag') : T('settings.depsOptionalTag'))
            + (size ? ' · ' + size : ''))),
        tag));
      card.appendChild(div('dep-note', note));

      const actions = div('dep-actions');
      const stateEl = div('dep-status', '');
      let progress = null;
      if (win.ui && typeof win.ui.progressEl === 'function') {
        progress = win.ui.progressEl();
        progress.hide();
      }
      let installBtn = null;
      const canInstall = item.kind === 'engine' || (app && app.wingetId);
      if (!ready && canInstall && isDesktop) {
        installBtn = btn(T('settings.depsInstall'), 'btn-sm btn-text', async () => {
          if (item.kind === 'engine') {
            await installFfmpegEngine(item, stateEl, tag, installBtn, progress, () => {
              if (!ready && item.required) {
                ready = true;
                coreReady += 1;
                updateSummary();
              }
            });
          } else {
            await installCatalogApp(item.appId, stateEl, installBtn, (r) => {
              if (r && r.installed) {
                tag.textContent = T('settings.depsReady');
                tag.className = 'tag tag-green';
                if (!ready && item.required) {
                  ready = true;
                  coreReady += 1;
                  updateSummary();
                }
              } else if (r && r.needsCheck) {
                tag.textContent = T('settings.depsInstalledNoPath');
                tag.className = 'tag tag-orange';
              }
              if (installBtn) installBtn.remove();
            });
          }
        });
        actions.appendChild(installBtn);
      }
      if (officialUrl) {
        actions.appendChild(btn(
          ready ? T('settings.depsOfficialOpen') : T('settings.depsOfficial'),
          'btn-sm btn-text',
          () => {
            invoke(Channels.CHANNELS.SHELL.OPEN_URL, officialUrl)
              .catch((e) => toast((e && e.message) || String(e), 'error'));
          }
        ));
      }
      card.appendChild(actions);
      if (progress) card.appendChild(progress.el);
      card.appendChild(stateEl);
      return card;
    }

    async function installFfmpegEngine(item, stateEl, tagEl, buttonEl, progress, onReady) {
      if (!isDesktop) {
        toast(T('settings.depsDesktopOnly'), 'warn');
        return;
      }
      const seq = String(Math.floor(Math.random() * 10000)).padStart(4, '0');
      const reqId = String(Date.now()) + seq;
      const jobId = 'dl' + reqId;
      let unsub = null;
      if (buttonEl) buttonEl.disabled = true;
      if (progress) { progress.show(); progress.set(0); }
      stateEl.textContent = T('settings.depsFfmpegDownload');
      const alive = () => stateEl.isConnected !== false;
      unsub = win.JobPrefix && win.JobPrefix.subscribe
        ? win.JobPrefix.subscribe('dl', (d) => {
          if (!alive()) return;
          try {
            const j = JSON.parse(d.data || '{}');
            if (j.stage === 'extract') {
              stateEl.textContent = T('settings.depsFfmpegExtract');
              return;
            }
            if (j.totalMB) {
              stateEl.textContent = T('settings.depsFfmpegProgress', {
                a: (Number(j.mb) || 0).toFixed(1),
                b: (Number(j.totalMB) || 0).toFixed(1),
                c: Math.round(Number(j.pct) || 0),
              });
              if (progress) progress.set(Number(j.pct) || 0);
            }
          } catch (e) { /* 单条进度解析失败不能打断下载 */ }
        }, { claimId: jobId })
        : null;
      try {
        const r = await invoke(Channels.CHANNELS.FFMPEG.DOWNLOAD, 'npmmirror', reqId);
        if (!alive()) return;
        if (r && r.ffmpeg) {
          if (progress) progress.set(100);
          stateEl.textContent = T('settings.depsFfmpegDone');
          tagEl.textContent = T('settings.depsReady');
          tagEl.className = 'tag tag-green';
          if (buttonEl) buttonEl.remove();
          if (typeof onReady === 'function') onReady();
          toast(T('settings.depsInstallDone', { app: 'FFmpeg' }), 'success', 2600);
        } else {
          stateEl.textContent = T('settings.depsFfmpegFail');
        }
      } catch (e) {
        if (!alive()) return;
        const msg = (win.api && win.api.errText) ? win.api.errText(e) : String(e);
        stateEl.textContent = T('settings.depsFfmpegFail');
        toast(T('settings.depsInstallFail', { err: msg }), 'error', 5200);
      } finally {
        try { if (unsub) unsub(); } catch (e) { /* ignore */ }
        if (progress) progress.hide();
        if (buttonEl) buttonEl.disabled = false;
      }
    }

    body.appendChild(makeSection(T('settings.depsCore'), T('settings.depsCoreDesc'), coreItems, 'download'));
    body.appendChild(makeSection(T('settings.depsOptional'), T('settings.depsOptionalDesc'), optionalItems, 'box'));
    body.appendChild(div('field-hint dep-footnote', T('settings.depsFootnote')));
  }

  return { drawSuperDrop, drawDeps };
});
