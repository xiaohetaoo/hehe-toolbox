/* 设置页「超级拖拽」与「依赖安装」两个分区（TypeScript 源）。 */
import type { SettingsCtx, SettingsWindow, InstallCatalogAppOpts, InvokeFn, HFn, DivFn, BtnFn, ToastFn } from './settings-types';

interface FileKindDef {
  id?: string;
  appId: string;
  altApps?: string[];
  risk?: string;
  icon?: string;
  labelZh: string;
  labelEn: string;
  [key: string]: unknown;
}

interface FileKindLike {
  KINDS: Record<string, FileKindDef>;
  EXT_KIND: Record<string, string>;
}

interface AppEntryLike {
  nameZh?: string;
  nameEn?: string;
  noteZh?: string;
  noteEn?: string;
  sizeZh?: string;
  sizeEn?: string;
  wingetId?: string | null;
  officialUrl?: string;
  builtin?: boolean;
  alwaysAvailable?: boolean;
  [key: string]: unknown;
}

interface PrefModule {
  KEY?: string;
  SYSTEM: string;
  CUSTOM: string;
  appIds: (kind: FileKindDef) => string[];
  isCustom: (v: unknown) => v is { type?: string; path: string; name: string };
  custom: (file: string) => { type: string; path: string; name: string };
  set: (map: PrefsMap, id: string, stored: unknown, recommended: string) => PrefsMap;
  isValidFor: (kind: Record<string, unknown>, val: unknown) => boolean;
  canChoose: (kind: Record<string, unknown>) => boolean;
  normalize: (raw: unknown) => PrefsMap;
}

type PrefsMap = Record<string, unknown>;

interface AppStateLike {
  installed: boolean;
  text: string;
}

interface CatalogLike {
  nameOf: (id: string, lang?: string) => string;
  get: (id: string) => AppEntryLike | null;
}

interface SelectLike extends HTMLSelectElement {
  dataset: DOMStringMap;
}

interface SdBindBag {
  T: SettingsCtx['T'];
  invoke: InvokeFn;
  Channels: SettingsCtx['Channels'];
  toast: ToastFn;
  P: PrefModule | null | undefined;
  id: string;
  kind: FileKindDef;
  sel: HTMLSelectElement;
  customOpt: HTMLOptionElement;
  customValue: string;
  refreshDownload: () => void;
  getPreferred: () => PrefsMap;
  setPreferred: (v: PrefsMap) => void;
  pickCustomApp: () => Promise<string | null>;
  selected: string;
}

interface DepItem {
  id: string;
  kind: string;
  appId?: string;
  required?: boolean;
  nameZh?: string;
  nameEn?: string;
  sizeZh?: string;
  sizeEn?: string;
  noteZh?: string;
  noteEn?: string;
  icon?: string;
  officialUrl?: string;
  [key: string]: unknown;
}

interface ProgressLike {
  el: HTMLElement;
  show: () => void;
  hide: () => void;
  set: (n: number) => void;
}

interface SdHealthOpts {
  label: (item: DepItem, zhKey: string, enKey: string) => string;
  appName: (id: string) => string;
  isReady: (item: DepItem) => boolean;
  items: DepItem[];
  envPath: unknown;
  isDesktop: boolean;
  installFfmpegEngine: (item: DepItem, stateEl: HTMLElement, tagEl: HTMLElement | null, buttonEl: HTMLButtonElement | null | undefined, progress: ProgressLike | null | undefined, onReady?: () => void) => Promise<void>;
  installCatalogApp: InstallCatalogAppOpts['installCatalogApp'];
  render: () => void;
}

interface SdCardEnv {
  win: SettingsWindow;
  T: SettingsCtx['T'];
  div: DivFn;
  h: HFn;
  btn: BtnFn;
  icon: SettingsCtx['icon'];
  invoke: InvokeFn;
  Channels: SettingsCtx['Channels'];
  toast: ToastFn;
  lang: string;
  appName: (id: string) => string;
  appMeta: (id: string) => AppEntryLike | null;
  label: (item: DepItem, zhKey: string, enKey: string) => string;
  isReady: (item: DepItem) => boolean;
  office: { office?: boolean; soffice?: string | null } | null;
  isDesktop: boolean;
  installFfmpegEngine: (item: DepItem, stateEl: HTMLElement, tagEl: HTMLElement | null, buttonEl: HTMLButtonElement | null | undefined, progress: ProgressLike | null | undefined, onReady?: () => void) => Promise<void>;
  installCatalogApp: InstallCatalogAppOpts['installCatalogApp'];
  onCoreReady: () => void;
}

function errMsg(e: unknown): string {
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message?: unknown }).message || '');
  return String(e);
}

interface SdEnv {
  win: SettingsWindow;
  T: SettingsCtx['T'];
  h: HFn;
  div: DivFn;
  btn: BtnFn;
  icon: SettingsCtx['icon'];
  invoke: InvokeFn;
  Channels: SettingsCtx['Channels'];
  toast: ToastFn;
  isDesktop: boolean;
  lang: string;
  FK: FileKindLike;
  render: () => void;
  confirmBox: SettingsCtx['confirmBox'];
  detected: Record<string, boolean>;
  detectOk: boolean;
  prefReadOk: boolean;
  extsByKind: Record<string, string[]>;
  appName: (id: string) => string;
  appMeta: (id: string) => AppEntryLike | null;
  stateOf: (appId: string, app: AppEntryLike | null | undefined) => AppStateLike;
  installCatalogApp: InstallCatalogAppOpts['installCatalogApp'];
  getPreferred: () => PrefsMap;
  setPreferred: (v: PrefsMap) => void;
}

interface SdExtra {
  getToken: () => number;
  installCatalogApp: InstallCatalogAppOpts['installCatalogApp'];
}

  function sdKindData(FK: FileKindLike): { extsByKind: Record<string, string[]>; kinds: string[] } {
    const extsByKind: Record<string, string[]> = {};
    for (const ext of Object.keys(FK.EXT_KIND)) {
      const id = FK.EXT_KIND[ext];
      if (!Object.prototype.hasOwnProperty.call(FK.KINDS, id)) continue;
      (extsByKind[id] = extsByKind[id] || []).push(ext);
    }
    for (const id of Object.keys(extsByKind)) extsByKind[id].sort();
    const ORDER = ['video', 'image', 'vector', 'audio', 'qqmusic-audio', 'netease-audio',
      'kugou-audio', 'kuwo-audio', 'protected-audio', 'protected-video', 'flash', 'playlist', 'subtitle',
      'pdf', 'ofd', 'word', 'spreadsheet', 'slides', 'onenote', 'text', 'code', 'script', 'design-file', 'diagram',
      'archive', 'backup', 'executable', 'font', 'ebook', 'literature', 'help-file', 'cad', 'model3d', 'gcode',
      'data', 'disk', 'torrent', 'mail', 'certificate'];
    const kinds: string[] = [];
    for (const id of ORDER) {
      if (FK.KINDS[id] && extsByKind[id] && extsByKind[id].length) kinds.push(id);
    }
    for (const id of Object.keys(FK.KINDS)) {
      if (id === 'unknown' || id === 'folder' || ORDER.indexOf(id) !== -1) continue;
      if (extsByKind[id] && extsByKind[id].length) kinds.push(id);
    }
    return { extsByKind, kinds };
  }

  function sdAppIds(P: PrefModule | null | undefined, kind: FileKindDef, id: string): string[] {
    const raw = P ? P.appIds(kind) : [kind.appId].concat(kind.altApps || [])
      .filter((appId, i, arr) => appId && arr.indexOf(appId) === i);
    return raw.filter((appId) => !(id === 'archive' && appId === 'explorer'));
  }

  function sdAppState(T: SettingsCtx['T'], isDesktop: boolean, detected: Record<string, boolean> | null | undefined, appId: string, app: AppEntryLike | null | undefined): AppStateLike {
    if (isDesktop && detected && detected[appId]) return { installed: true, text: T('settings.superDropDetected') };
    if (isDesktop && app && app.alwaysAvailable) return { installed: true, text: T('settings.superDropBuiltin') };
    if (app && !app.builtin) return { installed: false, text: T('settings.superDropNotDetected') };
    if (app && app.builtin) return { installed: false, text: T('settings.superDropNotDetected') };
    return { installed: false, text: '' };
  }

  function sdAppLabel(T: SettingsCtx['T'], appId: string, kind: FileKindDef, appState: AppStateLike, appName: (id: string) => string): string {
    const role = appId === kind.appId
      ? T('settings.superDropRecommended')
      : T('settings.superDropAlternative');
    return role + ' · ' + appName(appId) + (appState.text ? ' · ' + appState.text : '');
  }

  function sdFillSelect(sel: HTMLSelectElement, env: SdEnv, kind: FileKindDef, appIds: string[], selected: string, savedVal: unknown, P: PrefModule | null | undefined): { systemValue: string; customValue: string; customOpt: HTMLOptionElement } {
    const { T, h, appMeta, appName, stateOf } = env;
    for (const appId of appIds) {
      const app = appMeta(appId);
      const appState = stateOf(appId, app);
      const text = sdAppLabel(T, appId, kind, appState, appName);
      sel.appendChild(h<HTMLOptionElement>('option', {
        value: appId,
        title: text,
        selected: appId === selected ? 'selected' : undefined,
      }, text));
    }
    const systemValue = P ? P.SYSTEM : '__system__';
    const customValue = P ? P.CUSTOM : '__custom__';
    sel.appendChild(h<HTMLOptionElement>('option', {
      value: systemValue,
      selected: selected === systemValue ? 'selected' : undefined,
    }, T('settings.superDropSystem')));
    const customName = P && P.isCustom(savedVal) ? savedVal.name : '';
    const customOpt = h<HTMLOptionElement>('option', {
      value: customValue,
      selected: selected === customValue ? 'selected' : undefined,
    }, customName
      ? T('settings.superDropCustomSaved', { app: customName })
      : T('settings.superDropCustom'));
    sel.appendChild(customOpt);
    return { systemValue, customValue, customOpt };
  }

  function sdCreateDownload(env: SdEnv, sel: HTMLSelectElement): { download: HTMLButtonElement; refreshDownload: () => void } {
    const { T, btn, invoke, Channels, toast, appMeta, appName, stateOf } = env;
    const download = btn(T('settings.superDropDownload'), 'btn-text btn-sm sdg-download', async () => {
      const app = appMeta(sel.value);
      if (!app || !app.officialUrl) return;
      try {
        await invoke(Channels.CHANNELS.SHELL.OPEN_URL, app.officialUrl);
        toast(T('settings.superDropDownloadHint'), 'info', 2200);
      } catch (e) {
        toast(errMsg(e), 'error');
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
    return { download, refreshDownload };
  }

  async function sdPickCustomApp(env: SdEnv, P: PrefModule | null | undefined): Promise<string | null> {
    const { T, Channels, toast, win } = env;
    try {
      const picked = await win.api!.invoke(Channels.CHANNELS.DIALOG.OPEN, {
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

  function sdBindAppChange(bag: SdBindBag): void {
    const { T, invoke, Channels, toast, P, id, kind, sel, customOpt, customValue, refreshDownload, getPreferred, setPreferred, pickCustomApp, selected } = bag;
    let lastValue = selected;
    sel.addEventListener('change', async () => {
      const previous = lastValue;
      const previousPreferred = getPreferred();
      const previousCustomText = customOpt.textContent;
      let stored: unknown = sel.value;
      if (sel.value === customValue) {
        const picked = await pickCustomApp();
        if (!picked) {
          sel.value = previous;
          return;
        }
        stored = P ? P.custom(picked) : { type: 'custom', path: picked, name: 'Program' };
        customOpt.textContent = T('settings.superDropCustomSaved', {
          app: (stored as { name?: string }).name || picked,
        });
      }
      lastValue = sel.value;
      setPreferred(P
        ? P.set(getPreferred(), id, stored, kind.appId)
        : Object.assign({}, getPreferred(), { [id]: stored }));
      refreshDownload();
      try {
        await invoke(Channels.CHANNELS.STORE.SET,
          (P && P.KEY) || 'settings.superDropApps', getPreferred());
        toast(T('settings.superDropSaved'), 'success', 1600);
      } catch (e) {
        setPreferred(previousPreferred);
        sel.value = previous;
        lastValue = previous;
        customOpt.textContent = previousCustomText;
        refreshDownload();
        toast(T('settings.superDropSaveFail'), 'error', 2600);
      }
    });
  }

  function sdSelectedValue(P: PrefModule | null | undefined, savedValid: boolean, savedVal: unknown, appIds: string[], kind: FileKindDef): string {
    if (savedValid) {
      return typeof savedVal === 'string' ? savedVal : (P ? P.CUSTOM : '__custom__');
    }
    return appIds.indexOf(kind.appId) !== -1 ? kind.appId : (P ? P.SYSTEM : '__system__');
  }

  function sdAppendPicker(apps: HTMLElement, env: SdEnv, P: PrefModule | null | undefined, id: string, kind: FileKindDef, appIds: string[]): void {
    const { T, div, h } = env;
    const savedVal = env.getPreferred()[id];
    const kindForPref = Object.assign({}, kind, { id });
    const savedValid = P ? P.isValidFor(kindForPref, savedVal) : false;
    const selected = sdSelectedValue(P, savedValid, savedVal, appIds, kind);
    const pick = div('sdg-pick');
    const sel = h<HTMLSelectElement>('select', {
      class: 'select sdg-app-select',
      'aria-label': T('settings.superDropPick'),
    });
    sel.dataset.kind = id;
    sel.dataset.recommended = kind.appId || '';
    const fill = sdFillSelect(sel, env, kind, appIds, selected, savedVal, P);
    sel.value = selected;
    if (!env.prefReadOk) sel.disabled = true;
    pick.appendChild(sel);
    const dl = sdCreateDownload(env, sel);
    sdBindAppChange({
      T, invoke: env.invoke, Channels: env.Channels, toast: env.toast, P, id, kind, sel,
      customOpt: fill.customOpt, customValue: fill.customValue, refreshDownload: dl.refreshDownload,
      getPreferred: env.getPreferred, setPreferred: env.setPreferred,
      pickCustomApp: () => sdPickCustomApp(env, P), selected,
    });
    dl.refreshDownload();
    pick.appendChild(dl.download);
    apps.appendChild(pick);
  }

  function sdAppendFixedApps(apps: HTMLElement, env: SdEnv, kind: FileKindDef, appIds: string[]): void {
    const { T, div, appMeta, appName, stateOf } = env;
    if (appIds.length) {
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
  }

  function sdAppendArchiveApps(apps: HTMLElement, env: SdEnv, kind: FileKindDef, appIds: string[]): void {
    const { T, div, btn, invoke, Channels, toast, appMeta, appName, stateOf, installCatalogApp } = env;
    const archiveApps = appIds.map((appId: string) => ({ id: appId, app: appMeta(appId) })).filter((x) => x.app);
    for (const { id: appId, app } of archiveApps) {
      if (!app) continue;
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
          await installCatalogApp(appId, stateEl, installBtn, (r: Record<string, unknown>) => {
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
        const officialBtn = btn(T('settings.depsOfficialShort'), 'btn-sm btn-text', () => {
          invoke(Channels.CHANNELS.SHELL.OPEN_URL, app.officialUrl)
            .catch((e: unknown) => toast(errMsg(e), 'error'));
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

  function sdAppendApps(apps: HTMLElement, env: SdEnv, P: PrefModule | null | undefined, id: string, kind: FileKindDef, appIds: string[]): void {
    const kindForPref = Object.assign({}, kind, { id });
    const canPick = P ? P.canChoose(kindForPref)
      : (kind.risk !== 'script' && kind.risk !== 'executable' && id !== 'archive');
    if (!canPick) {
      if (id === 'archive') sdAppendArchiveApps(apps, env, kind, appIds);
      else sdAppendFixedApps(apps, env, kind, appIds);
      return;
    }
    sdAppendPicker(apps, env, P, id, kind, appIds);
  }

  function sdBuildCard(env: SdEnv, id: string): HTMLElement {
    const { FK, h, div, icon, lang, extsByKind } = env;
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
    const P = env.win.SuperDropPrefs ? env.win.SuperDropPrefs as unknown as PrefModule : undefined;
    const appIds = sdAppIds(P, kind, id);
    sdAppendApps(apps, env, P, id, kind, appIds);
    card.appendChild(apps);
    return card;
  }

  async function sdLoadState(win: SettingsWindow, isDesktop: boolean, invoke: InvokeFn, Channels: SettingsCtx['Channels']): Promise<{ detected: Record<string, boolean>; detectOk: boolean; preferred: PrefsMap; prefReadOk: boolean }> {
    let detected = {};
    let detectOk = true;
    if (isDesktop) {
      try {
        const r = await invoke(Channels.CHANNELS.SUPER.DETECT);
        detected = ((r && (r as { detected?: Record<string, boolean> }).detected) || {}) as Record<string, boolean>;
      } catch (e) {
        detected = {};
        detectOk = false;
      }
    }
    let preferred = {};
    let prefReadOk = true;
    try {
      const SDP = win.SuperDropPrefs ? win.SuperDropPrefs as unknown as PrefModule : null;
      const raw = await invoke(Channels.CHANNELS.STORE.GET,
        (SDP && SDP.KEY) || 'settings.superDropApps', {});
      preferred = SDP ? SDP.normalize(raw) : (raw && typeof raw === 'object' ? raw as PrefsMap : {});
    } catch (e) {
      preferred = {};
      prefReadOk = false;
    }
    return { detected, detectOk, preferred, prefReadOk };
  }

  function sdAppendHeader(body: HTMLElement, env: SdEnv, kinds: string[]): void {
    const { T, div, btn, FK, render } = env;
    const refreshBtn = btn(T('settings.depsRefresh'), 'btn-sm btn-text', () => render());
    body.appendChild(div('set-row', div('',
      div('set-label', T('settings.superDrop')),
      div('set-desc', T('settings.superDropDesc'))), div('set-control', refreshBtn)));
    body.appendChild(div('sdg-intro',
      T('settings.superDropCount', {
        kinds: kinds.length,
        exts: Object.keys(FK.EXT_KIND).length,
      })));
    if (!env.detectOk) {
      body.appendChild(div('field-hint dep-detect-warn', T('settings.superDropDetectFail')));
    }
    if (!env.prefReadOk) {
      body.appendChild(div('field-hint dep-detect-warn', T('settings.superDropPrefReadFail')));
    }
  }

  function sdBuildGrid(body: HTMLElement, env: SdEnv, kinds: string[]): void {
    const { T, div, h } = env;
    const searchRow = div('sdg-tools');
    const search = h<HTMLInputElement>('input', {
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
      Array.from(grid.querySelectorAll('.sdg-card')).forEach((el) => {
        const card = el as HTMLElement;
        const hit = !q || String(card.dataset.search || '').indexOf(q) !== -1;
        card.style.display = hit ? '' : 'none';
        if (hit) visible += 1;
      });
      noMatch.style.display = visible ? 'none' : '';
    };
    search.addEventListener('input', filterCards);
    for (const id of kinds) grid.appendChild(sdBuildCard(env, id));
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
  }

  function sdAppendResetRow(body: HTMLElement, env: SdEnv): void {
    const { T, div, btn, invoke, Channels, toast, win, render, confirmBox } = env;
    const prefReadOk = env.prefReadOk;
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
          env.setPreferred({});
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

  async function drawSuperDrop(ctx: SettingsCtx, body: HTMLElement, token: number | undefined, extra: SdExtra): Promise<void> {
    const { T, div, h, icon, btn, invoke, Channels, isDesktop, toast, confirmBox, render } = ctx;
    const lang = ctx.langGetter();
    const { installCatalogApp } = extra;
    const win = ((typeof window !== 'undefined') ? window : {}) as unknown as SettingsWindow;

    const FK = win.FileKind as unknown as FileKindLike | undefined;
    if (!FK || !FK.KINDS || !FK.EXT_KIND) {
      body.appendChild(div('empty-tip', T('settings.superDropUnavailable')));
      return;
    }
    const loading = div('empty-tip dep-loading', T('settings.superDropLoading'));
    body.appendChild(loading);
    const st = await sdLoadState(win, isDesktop, invoke, Channels);
    if (token !== undefined && token !== extra.getToken()) return;
    if (loading.isConnected) loading.remove();

    const catalog = win.AppCatalog as unknown as CatalogLike | undefined;
    const appName = (id: string): string => (catalog && catalog.nameOf ? catalog.nameOf(id, lang) : id);
    const appMeta = (id: string): AppEntryLike | null => (catalog && catalog.get ? catalog.get(id) : null);
    const { extsByKind, kinds } = sdKindData(FK);
    const stateOf = (appId: string, app: AppEntryLike | null | undefined): AppStateLike => sdAppState(T, isDesktop, st.detected, appId, app);
    let preferred = st.preferred;
    const env = {
      win, T, h, div, btn, icon, invoke, Channels, toast, isDesktop, lang, FK, render, confirmBox,
      detected: st.detected, detectOk: st.detectOk, prefReadOk: st.prefReadOk,
      extsByKind, appName, appMeta, stateOf, installCatalogApp,
      getPreferred: () => preferred, setPreferred: (v: PrefsMap) => { preferred = v; },
    };
    sdAppendHeader(body, env, kinds);
    sdBuildGrid(body, env, kinds);
    sdAppendResetRow(body, env);
  }

  async function sdLoadDepsState(win: SettingsWindow, isDesktop: boolean, invoke: InvokeFn, Channels: SettingsCtx['Channels']): Promise<{ detected: Record<string, boolean>; ffmpeg: { ffmpeg?: boolean } | null; office: { office?: boolean; soffice?: string | null } | null; envPath: unknown; detectOk: boolean }> {
    let detected: Record<string, boolean> = {};
    let ffmpeg: { ffmpeg?: boolean } | null = null;
    let office: { office?: boolean; soffice?: string | null } | null = null;
    let envPath: unknown = null;
    let detectOk = true;
    if (isDesktop) {
      try {
        const [d, f, env] = await Promise.all([
          invoke(Channels.CHANNELS.SUPER.DETECT).catch(() => { detectOk = false; return null; }),
          invoke(Channels.CHANNELS.FFMPEG.STATUS).catch(() => { detectOk = false; return null; }),
          invoke(Channels.CHANNELS.APP.ENV_HEALTH).catch(() => null),
        ]);
        detected = ((d && (d as { detected?: Record<string, boolean> }).detected) || {}) as Record<string, boolean>;
        ffmpeg = (f as { ffmpeg?: boolean } | null) || null;
        envPath = env || null;
        if (!detected.libreoffice) {
          const officeByPath = !!(detected['office-word'] || detected['office-excel']
            || detected['office-powerpoint']);
          if (officeByPath) {
            office = { office: true, soffice: null };
          } else {
            const officeProbe = invoke(Channels.CHANNELS.OFFICE.STATUS).catch(() => null);
            let officeTimer: ReturnType<typeof setTimeout> | null = null;
            office = await Promise.race([
              officeProbe,
              new Promise<unknown>((resolve) => {
                officeTimer = setTimeout(() => resolve(null), 2500);
              }),
            ]) as { office?: boolean; soffice?: string | null } | null;
            if (officeTimer) clearTimeout(officeTimer);
          }
        }
      } catch (e) {
        detectOk = false;
      }
    }
    return { detected, ffmpeg, office, envPath, detectOk };
  }

  function sdBuildDepsHealthCard(ctx: SettingsCtx, win: SettingsWindow, opts: SdHealthOpts): HTMLElement | null {
    if (!win.EnvHealth || !win.EnvHealth.summarize || !win.SettingsExtra) return null;
    const { label, appName, items, envPath } = opts;
    const healthDeps = items.map((it: DepItem) => ({
      id: it.id,
      name: it.kind === 'engine' ? label(it, 'nameZh', 'nameEn') : appName(it.appId || ''),
      required: it.required,
      ok: opts.isReady(it),
      note: label(it, 'noteZh', 'noteEn'),
    }));
    return (win.SettingsExtra as { envHealthCard: (c: SettingsCtx, o: Record<string, unknown>) => HTMLElement | null }).envHealthCard(ctx, {
      healthDeps, envPath, items, isDesktop: opts.isDesktop,
      installFfmpegEngine: opts.installFfmpegEngine, installCatalogApp: opts.installCatalogApp, render: opts.render,
    });
  }

  function sdDepCardMeta(cardEnv: SdCardEnv, item: DepItem, app: AppEntryLike | null): { name: string; size: string; note: string; officialUrl: string | undefined; readyText: string } {
    const { T, lang, appName, label, office } = cardEnv;
    const name = item.kind === 'engine' ? label(item, 'nameZh', 'nameEn') : appName(item.appId || '');
    const size = item.sizeZh
      ? label(item, 'sizeZh', 'sizeEn')
      : (app ? ((lang === 'en' ? app.sizeEn : app.sizeZh) || '') : '');
    const note = label(item, 'noteZh', 'noteEn');
    const officialUrl = item.officialUrl || (app ? app.officialUrl : undefined);
    const readyText = item.id === 'libreoffice' && office && office.office && !office.soffice
      ? T('settings.depsOfficeCom')
      : T('settings.depsReady');
    return { name, size, note, officialUrl, readyText };
  }

  function sdBuildInstallBtn(cardEnv: SdCardEnv, item: DepItem, app: AppEntryLike | null, stateEl: HTMLElement, tag: HTMLElement, progress: ProgressLike | null | undefined, markReady: () => void): HTMLButtonElement | null {
    const { T, btn, isDesktop, installFfmpegEngine, installCatalogApp } = cardEnv;
    if (!isDesktop) return null;
    const canInstall = item.kind === 'engine' || (app && app.wingetId);
    if (!canInstall) return null;
    const installBtn = btn(T('settings.depsInstall'), 'btn-sm btn-text', async () => {
      if (item.kind === 'engine') {
        await installFfmpegEngine(item, stateEl, tag, installBtn, progress, markReady);
        return;
      }
      await installCatalogApp(item.appId || '', stateEl, installBtn, (r: Record<string, unknown>) => {
        if (r && r.installed) {
          tag.textContent = T('settings.depsReady');
          tag.className = 'tag tag-green';
          markReady();
        } else if (r && r.needsCheck) {
          tag.textContent = T('settings.depsInstalledNoPath');
          tag.className = 'tag tag-orange';
        }
        if (installBtn) installBtn.remove();
      });
    });
    return installBtn;
  }

  function sdBuildDepCard(cardEnv: SdCardEnv, item: DepItem): HTMLElement {
    const { T, div, h, btn, icon, invoke, Channels, toast, win, isReady } = cardEnv;
    const app = item.appId ? cardEnv.appMeta(item.appId) : null;
    let ready = isReady(item);
    const meta = sdDepCardMeta(cardEnv, item, app);
    const card = div('dep-card');
    const tag = h('span', { class: 'tag ' + (ready ? 'tag-green' : 'tag-gray') },
      ready ? meta.readyText : T('settings.depsMissing'));
    card.appendChild(div('dep-head',
      div('dep-icon', icon(item.icon || 'box')),
      div('dep-title',
        div('dep-name', meta.name),
        div('dep-meta', (item.required ? T('settings.depsRequiredTag') : T('settings.depsOptionalTag'))
          + (meta.size ? ' · ' + meta.size : ''))),
      tag));
    card.appendChild(div('dep-note', meta.note));

    const actions = div('dep-actions');
    const stateEl = div('dep-status', '');
    let progress: ProgressLike | null = null;
    if (win.ui && typeof win.ui.progressEl === 'function') {
      progress = (win.ui as { progressEl: () => ProgressLike }).progressEl();
      progress.hide();
    }
    const markReady = () => {
      if (!ready && item.required) {
        ready = true;
        cardEnv.onCoreReady();
      }
    };
    const installBtn = sdBuildInstallBtn(cardEnv, item, app, stateEl, tag, progress, markReady);
    if (installBtn) actions.appendChild(installBtn);
    if (meta.officialUrl) {
      actions.appendChild(btn(
        ready ? T('settings.depsOfficialOpen') : T('settings.depsOfficial'),
        'btn-sm btn-text',
        () => {
          invoke(Channels.CHANNELS.SHELL.OPEN_URL, meta.officialUrl)
            .catch((e: unknown) => toast(errMsg(e), 'error'));
        }
      ));
    }
    card.appendChild(actions);
    if (progress) card.appendChild(progress.el);
    card.appendChild(stateEl);
    return card;
  }

  function sdBuildDepSection(cardEnv: SdCardEnv, title: string, desc: string, list: DepItem[], sectionIcon: string): HTMLElement {
    const { div, icon } = cardEnv;
    const card = div('card dep-section');
    card.appendChild(div('card-title', icon(sectionIcon), ' ' + title));
    card.appendChild(div('set-desc dep-section-desc', desc));
    const grid = div('dep-grid');
    for (const item of list) grid.appendChild(sdBuildDepCard(cardEnv, item));
    card.appendChild(grid);
    return card;
  }

  function sdSubscribeFfmpegProgress(win: SettingsWindow, T: SettingsCtx['T'], stateEl: HTMLElement, progress: ProgressLike | null | undefined, jobId: string): (() => void) | null {
    const JP = win.JobPrefix as unknown as { subscribe?: (ch: string, cb: (d: { data?: string }) => void, opts: Record<string, unknown>) => () => void } | undefined;
    if (!JP || !JP.subscribe) return null;
    return JP.subscribe('dl', (d) => {
      const alive = () => stateEl.isConnected !== false;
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
    }, { claimId: jobId });
  }

  function sdApplyFfmpegResult(r: unknown, env: { T: SettingsCtx['T']; stateEl: HTMLElement; tagEl: HTMLElement; buttonEl: HTMLButtonElement | null | undefined; progress: ProgressLike | null | undefined; onReady?: () => void; toast: ToastFn }): void {
    const { T, stateEl, tagEl, buttonEl, progress, onReady, toast } = env;
    if (r && (r as { ffmpeg?: boolean }).ffmpeg) {
      if (progress) progress.set(100);
      stateEl.textContent = T('settings.depsFfmpegDone');
      tagEl.textContent = T('settings.depsReady');
      tagEl.className = 'tag tag-green';
      if (buttonEl) buttonEl.remove();
      if (typeof onReady === 'function') onReady();
      toast(T('settings.depsInstallDone', { app: 'FFmpeg' }), 'success', 2600);
      return;
    }
    stateEl.textContent = T('settings.depsFfmpegFail');
  }

  async function drawDeps(ctx: SettingsCtx, body: HTMLElement, token: number | undefined, extra: SdExtra): Promise<void> {
    const { T, div, h, btn, invoke, Channels, isDesktop, toast, icon, render } = ctx;
    const lang = ctx.langGetter();
    const { installCatalogApp } = extra;
    const win = ((typeof window !== 'undefined') ? window : {}) as unknown as SettingsWindow;

    const DC = win.DependencyCatalog as unknown as { items: () => DepItem[] } | undefined;
    if (!DC || typeof DC.items !== 'function') {
      body.appendChild(div('empty-tip', T('settings.depsUnavailable')));
      return;
    }
    const catalog = win.AppCatalog as unknown as CatalogLike | undefined;
    const items = DC.items();
    const coreItems = items.filter((x) => x.required);
    const optionalItems = items.filter((x) => !x.required);
    const loading = div('empty-tip dep-loading', T('settings.depsLoading'));
    body.appendChild(loading);
    const st = await sdLoadDepsState(win, isDesktop, invoke, Channels);
    if (token !== undefined && token !== extra.getToken()) return;
    if (loading.isConnected) loading.remove();
    const { detected, ffmpeg, office, envPath, detectOk } = st;

    const appName = (id: string): string => (catalog && catalog.nameOf ? catalog.nameOf(id, lang) : id);
    const appMeta = (id: string): AppEntryLike | null => (catalog && catalog.get ? catalog.get(id) : null);
    const officeReady = !!(detected.libreoffice || (office && (office.soffice || office.office)));
    const isReady = (item: DepItem): boolean => {
      if (item.id === 'libreoffice') return officeReady;
      return item.kind === 'engine'
        ? !!(ffmpeg && ffmpeg.ffmpeg)
        : !!(item.appId && detected[item.appId]);
    };
    const label = (item: DepItem, zhKey: string, enKey: string): string => String(lang === 'en' ? item[enKey] : item[zhKey]);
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
    async function installFfmpegEngine(item: DepItem, stateEl: HTMLElement, tagEl: HTMLElement | null, buttonEl: HTMLButtonElement | null | undefined, progress: ProgressLike | null | undefined, onReady?: () => void): Promise<void> {
      if (!isDesktop) {
        toast(T('settings.depsDesktopOnly'), 'warn');
        return;
      }
      const seq = String(Math.floor(Math.random() * 10000)).padStart(4, '0');
      const reqId = String(Date.now()) + seq;
      const jobId = 'dl' + reqId;
      if (buttonEl) buttonEl.disabled = true;
      if (progress) { progress.show(); progress.set(0); }
      stateEl.textContent = T('settings.depsFfmpegDownload');
      const alive = () => stateEl.isConnected !== false;
      const unsub = sdSubscribeFfmpegProgress(win, T, stateEl, progress, jobId);
      try {
        const r = await invoke(Channels.CHANNELS.FFMPEG.DOWNLOAD, 'npmmirror', reqId);
        if (!alive()) return;
        sdApplyFfmpegResult(r, { T, stateEl, tagEl: tagEl as HTMLElement, buttonEl, progress, onReady, toast });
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

    const healthCard = sdBuildDepsHealthCard(ctx, win, {
      label, appName, isReady, items, envPath, isDesktop,
      installFfmpegEngine, installCatalogApp, render,
    });
    if (healthCard) body.appendChild(healthCard);

    const cardEnv = {
      win, T, div, h, btn, icon, invoke, Channels, toast, lang, appName, appMeta, label, isReady,
      office, isDesktop, installFfmpegEngine, installCatalogApp,
      onCoreReady: () => { coreReady += 1; updateSummary(); },
    };
    body.appendChild(sdBuildDepSection(cardEnv, T('settings.depsCore'), T('settings.depsCoreDesc'), coreItems, 'download'));
    body.appendChild(sdBuildDepSection(cardEnv, T('settings.depsOptional'), T('settings.depsOptionalDesc'), optionalItems, 'box'));
    body.appendChild(div('field-hint dep-footnote', T('settings.depsFootnote')));
  }

  export { drawSuperDrop, drawDeps };
