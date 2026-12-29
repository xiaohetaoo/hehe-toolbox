/* 超级拖拽：给「不知道文件怎么打开」的人一张卡（TypeScript 源）。 */
(function () {
  interface SDApp {
    id?: string;
    nameZh?: string;
    nameEn?: string;
    noteZh?: string;
    noteEn?: string;
    officialUrl?: string;
    installed?: boolean;
    canInstall?: boolean;
    builtin?: boolean;
    alwaysAvailable?: boolean;
    exePath?: string | null;
    sizeZh?: string;
    sizeEn?: string;
    custom?: { path: string; name?: string; type?: string };
    system?: boolean;
    [key: string]: unknown;
  }
  interface SDKind {
    id: string;
    labelZh: string;
    labelEn: string;
    descZh: string;
    descEn: string;
    icon?: string;
    risk?: string;
    appId?: string;
    [key: string]: unknown;
  }
  interface SDInfo {
    path: string;
    name?: string;
    isDir?: boolean;
    size?: number;
    mtime?: number;
    kind: SDKind;
    recommended?: SDApp | null;
    primary?: SDApp | null;
    alternatives?: SDApp[];
    installed?: boolean;
    exePath?: string | null;
    system?: boolean;
    selectedAppId?: string;
    customMissing?: boolean;
    error?: string;
    preferred?: Record<string, SDApp>;
    ext?: string;
    [key: string]: unknown;
  }
  interface SDPref {
    type?: string;
    path: string;
    name?: string;
    [key: string]: unknown;
  }
  interface SDPrefModule {
    KEY: string;
    SYSTEM: string;
    CUSTOM: string;
    canChoose?: (kind: SDKind) => boolean;
    custom: (pathValue: string, name?: string) => SDPref;
    isCustom: (value: unknown) => boolean;
    normalize: (raw: unknown) => Record<string, SDApp>;
    set: (prefs: Record<string, SDApp>, kindId: string, stored: unknown, appId?: string) => Record<string, SDApp>;
  }
  interface SDModal { close: () => void }
  interface ActiveCard { m: SDModal; offProgress: (() => void) | null }
  interface StatusObj { kind: string; text: string }
  interface PickerApi { row: HTMLElement; refreshOptions: () => void }
  interface PartsApi {
    makeAppPicker: (info: SDInfo, statusEl: HTMLElement, getPrimaryBtn: () => HTMLElement, onDownloaded?: () => void, onSelected?: () => void) => PickerApi | null;
    previewBox: () => HTMLElement;
    mountPreview: (wrap: HTMLElement, info: SDInfo | null | undefined) => void;
    makeMore: (info: SDInfo, statusEl: HTMLElement, onRecheck?: (() => Promise<void>) | null) => HTMLElement;
    makeLegacy: (opts?: { onToolbox?: () => void } | null) => HTMLElement | null;
    installApp: (info: SDInfo, statusEl: HTMLElement, primaryBtn: HTMLElement, progressEl: HTMLElement, setRecheck?: (v: boolean) => void, isOpen?: () => boolean) => Promise<void>;
  }
  interface PartsDeps {
    T: (key: string, fallbackOrVars?: unknown, vars?: Record<string, string | number>) => string;
    lang: () => string;
    appName: (id: string) => string;
    appOf: (info: SDInfo) => SDApp | null | undefined;
    isCustomApp: (app: unknown) => boolean;
    isSystemChoice: (info: SDInfo) => boolean;
    appDisplayName: (app: SDApp | null | undefined) => string;
    validCustomPref: (path: string, name?: string) => SDPref | null;
    appPool: (info: SDInfo) => SDApp[];
    appById: (info: SDInfo, id: string) => SDApp | null | undefined;
    applyApp: (info: SDInfo, id: string) => boolean;
    applySystem: (info: SDInfo) => void;
    applyCustom: (info: SDInfo, pref: SDPref) => void;
    appRoleText: (info: SDInfo, app: SDApp) => string;
    appStateText: (app: SDApp | null | undefined) => string;
    primaryLabel: (info: SDInfo) => string;
    statusFor: (info: SDInfo) => StatusObj;
    showStatus: (el: HTMLElement, status: StatusObj) => void;
    openUrl: (url?: string) => Promise<unknown>;
    reveal: (path: string) => Promise<void>;
    openDefault: (info: SDInfo) => Promise<unknown>;
    openWith: (info: SDInfo, id?: string | null, customPath?: string) => Promise<unknown>;
    toast: (msg: string, type?: string) => void;
    showError: (el: HTMLElement, e: unknown, prefix?: string) => void;
    setText: (el: HTMLElement, text: string) => void;
    setBtnLabel: (btn: HTMLElement, label: string) => void;
    disabled: (btn: HTMLElement, v: boolean) => void;
    closeActive: () => void;
    invoke: (ch: string, ...args: unknown[]) => Promise<unknown>;
    on: (event: string, cb: (d: unknown) => void) => () => void;
    getActive: () => ActiveCard | null;
  }
  interface SDWindow extends Window {
    SuperDropPrefs?: SDPrefModule;
    SuperDropParts?: { createParts: (deps: PartsDeps) => PartsApi | null };
  }

  const w = window as unknown as SDWindow;
  const SDW = window as unknown as SDWindow;
  const invoke = window.api.invoke;
  const on = (window.api.on || (() => () => {})) as (event: string, cb: (d: unknown) => void) => () => void;
  let active: ActiveCard | null = null;
  let openSeq = 0;

  const partsFactory = w.SuperDropParts;
  const partsApi = partsFactory && partsFactory.createParts({
    T, lang, appName, appOf, isCustomApp, isSystemChoice, appDisplayName, validCustomPref,
    appPool, appById, applyApp, applySystem, applyCustom, appRoleText, appStateText, primaryLabel,
    statusFor, showStatus, openUrl, reveal, openDefault, openWith, toast, showError, setText, setBtnLabel,
    disabled, closeActive, invoke, on,
    getActive: () => active,
  } as unknown as PartsDeps);
  if (!partsApi) throw new Error('SuperDropParts 未加载');
  const { makeAppPicker, previewBox, mountPreview, makeMore, makeLegacy, installApp } = partsApi;

  function T(key: string, fallback?: unknown, vars?: Record<string, string | number>): string {
    try {
      if (window.i18n && window.i18n.t) {
        const v = window.i18n.t(key, vars);
        if (v && v !== key) return v;
      }
    } catch (e) { /* 语言模块还没加载时用 fallback */ }
    return fallback as string;
  }
  function lang(): string {
    try { return window.i18n && window.i18n.lang === 'en' ? 'en' : 'zh'; } catch (e) { return 'zh'; }
  }
  function appName(id: string): string {
    return window.AppCatalog && window.AppCatalog.nameOf ? window.AppCatalog.nameOf(id, lang()) || id : id;
  }
  function appOf(info: SDInfo): SDApp | null | undefined { return info.primary || info.recommended; }

  function isCustomApp(app: unknown): boolean {
    const a = app as { custom?: { path?: unknown } } | null | undefined;
    return !!(a && a.custom && typeof a.custom.path === 'string');
  }

  function isSystemChoice(info: SDInfo): boolean {
    return !!(info && (info.system || (info.primary && info.primary.system)));
  }

  function appDisplayName(app: SDApp | null | undefined): string {
    if (!app) return '';
    if (app.custom && app.custom.name) return app.custom.name;
    return app.nameZh || app.nameEn || appName(app.id || '');
  }

  function customPref(pathValue: string, name?: string): SDPref {
    return SDW.SuperDropPrefs
      ? SDW.SuperDropPrefs.custom(pathValue, name)
      : { type: 'custom', path: pathValue, name: name || '程序' };
  }

  function validCustomPref(pathValue: string, name?: string): SDPref | null {
    const pref = customPref(pathValue, name);
    if (SDW.SuperDropPrefs && !SDW.SuperDropPrefs.isCustom(pref)) return null;
    return pref;
  }

  async function loadPreferred(): Promise<Record<string, SDApp>> {
    try {
      const raw = await invoke(window.Channels.CHANNELS.STORE.GET,
        (SDW.SuperDropPrefs && SDW.SuperDropPrefs.KEY) || 'settings.superDropApps', {});
      return SDW.SuperDropPrefs ? SDW.SuperDropPrefs.normalize(raw) : {};
    } catch (e) {
      return {};
    }
  }

  function appPool(info: SDInfo): SDApp[] {
    const out: SDApp[] = [];
    const push = (app: SDApp | null | undefined): void => {
      if (!app || !app.id) return;
      const i = out.findIndex((x) => x.id === app.id);
      if (i >= 0) {
        if (app.installed !== undefined && out[i].installed === undefined) out[i] = app;
        return;
      }
      out.push(app);
    };
    push(info.recommended);
    for (const app of (info.alternatives || [])) push(app);
    return out;
  }

  function appById(info: SDInfo, appId: string): SDApp | null {
    for (const app of appPool(info)) if (app.id === appId) return app;
    return null;
  }

  function applyApp(info: SDInfo, appId: string): boolean {
    const app = appById(info, appId);
    if (!app) return false;
    info.primary = app;
    info.installed = !!app.installed;
    info.exePath = app.exePath || null;
    info.selectedAppId = appId;
    info.system = false;
    info.customMissing = false;
    return true;
  }

  function applySystem(info: SDInfo): void {
    info.primary = null;
    info.system = true;
    info.installed = true;
    info.exePath = null;
    info.customMissing = false;
    info.selectedAppId = SDW.SuperDropPrefs ? SDW.SuperDropPrefs.SYSTEM : '__system__';
  }

  function applyCustom(info: SDInfo, custom: SDPref): void {
    const c = customPref(custom.path, custom.name);
    info.primary = {
      id: SDW.SuperDropPrefs ? SDW.SuperDropPrefs.CUSTOM : '__custom__',
      nameZh: c.name,
      nameEn: c.name,
      noteZh: c.path,
      noteEn: c.path,
      officialUrl: '',
      installed: true,
      exePath: c.path,
      custom: c as { path: string; name?: string; type?: string },
    };
    info.system = false;
    info.installed = true;
    info.exePath = c.path;
    info.customMissing = false;
    info.selectedAppId = info.primary.id;
  }

  function appStateText(app: SDApp | null | undefined): string {
    if (app && app.installed) return T('super.appFound', '已找到');
    if (app && app.alwaysAvailable) return T('super.appBuiltin', '系统自带');
    return T('super.appMissing', '未找到');
  }

  function appRoleText(info: SDInfo, app: SDApp): string {
    return app && info.recommended && app.id === info.recommended.id
      ? T('super.appRecommended', '推荐')
      : T('super.appAlternative', '备选');
  }
  function kindLabel(k: SDKind): string { return lang() === 'en' ? k.labelEn : k.labelZh; }
  function kindDesc(k: SDKind): string { return lang() === 'en' ? k.descEn : k.descZh; }
  function fmtSize(n: number): string { return (window.ui && window.ui.fmtBytes) ? window.ui.fmtBytes(n) : String(n || 0); }
  function fmtDate(ms: number): string { return (window.ui && window.ui.fmtDate) ? window.ui.fmtDate(ms) : ''; }
  function setText(el: HTMLElement | null | undefined, text: string): void { if (el) el.textContent = text; }
  function setBtnLabel(btn: HTMLElement | null | undefined, text: string): void {
    if (!btn) return;
    const label = btn.querySelector('.btn-label');
    if (label) label.textContent = text;
    else btn.textContent = text;
  }
  function disabled(btn: HTMLElement | null | undefined, v: boolean): void {
    if (!btn) return;
    (btn as HTMLButtonElement).disabled = !!v;
    btn.classList.toggle('disabled', !!v);
  }

  function closeActive(): void {
    openSeq += 1;
    if (!active) return;
    const a = active;
    active = null;
    try { if (a.offProgress) a.offProgress(); } catch (e) { /* ignore */ }
    try { a.m.close(); } catch (e) { /* already closed */ }
  }

  function metaLine(info: SDInfo): string {
    if (info.isDir) return T('super.folderMeta', '文件夹');
    const bits = [kindLabel(info.kind)];
    if (info.size) bits.push(fmtSize(info.size));
    if (info.mtime) bits.push(fmtDate(info.mtime));
    return bits.join(' · ');
  }

  function statusFromMap(entry: [string, string, string]): StatusObj {
    return { kind: entry[0], text: T(entry[1], entry[2]) };
  }

  function statusSpecial(info: SDInfo): StatusObj | null {
    const riskMap: Record<string, [string, string, string]> = {
      executable: ['danger', 'super.dangerExec', '这是程序或安装包，运行可能改变电脑设置；请只运行你信任来源的文件。'],
      script: ['warn', 'super.dangerScript', '这是脚本文件，里面是会自动执行的命令。默认用记事本打开，不要直接运行不认识的脚本。'],
      macro: ['warn', 'super.dangerMacro', '这个文档带有宏。打开前请确认来源可信。'],
      link: ['warn', 'super.dangerLink', '这是一个快捷方式或链接文件，可能指向别的位置。'],
    };
    const risk = info.kind.risk;
    if (risk && riskMap[risk]) return statusFromMap(riskMap[risk]);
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

  function statusForApp(info: SDInfo): StatusObj {
    const app = appOf(info);
    if (isCustomApp(app)) {
      return { kind: 'ok', text: T('super.customStatus', '将用 {app} 打开。', { app: appDisplayName(app) }) };
    }
    if (app && info.installed) {
      return { kind: 'ok', text: T('super.installed', '已经找到 {app}，可以直接打开。', { app: appDisplayName(app) }) };
    }
    if (!app) return { kind: 'warn', text: T('super.noApp', '暂时没有找到合适的软件。可以先在文件夹里看看，或选择其他应用。') };
    if (app.canInstall) {
      return { kind: 'warn', text: T('super.notInstalled', '没有找到能打开它的软件。建议安装 {app}（{size}）。', { app: appDisplayName(app), size: (lang() === 'en' ? app.sizeEn : app.sizeZh) || '' }) };
    }
    if (app.builtin) {
      return { kind: 'warn', text: T('super.tryDefault', '没有找到 {app}，先试着用电脑上已有的软件打开。', { app: appDisplayName(app) }) };
    }
    return { kind: 'warn', text: T('super.notInstalledManual', '没有找到能打开它的软件。可以打开官网下载，或选择其他应用。') };
  }

  function statusFor(info: SDInfo): StatusObj {
    if (info.isDir) return { kind: 'ok', text: T('super.folderStatus', '这是一个文件夹，点下面的按钮打开。') };
    const special = statusSpecial(info);
    return special || statusForApp(info);
  }

  function isIntroOnly(info: SDInfo | null | undefined): boolean {
    return !!(info && info.kind && info.kind.risk === 'executable');
  }

  function primaryLabel(info: SDInfo): string {
    if (info.isDir) return T('super.openFolder', '打开文件夹');
    if (info.kind.id === 'archive') return T('super.extract', '解压到旁边文件夹');
    if (info.kind.risk === 'script') {
      const app = appOf(info);
      if (!app || !info.installed) return T('super.reveal', '在文件夹中显示');
      return T('super.openInNotepad', '用记事本打开');
    }
    if (isSystemChoice(info)) return T('super.open', '打开');
    const app = appOf(info);
    if (isCustomApp(app)) {
      return info.customMissing
        ? T('super.chooseOther', '选择其他程序…')
        : T('super.open', '打开');
    }
    if (app && !info.installed) {
      if (app.canInstall) return T('super.installAndOpen', '安装 {app} 并打开', { app: appDisplayName(app) });
      if (app.builtin) return T('super.open', '打开');
      return T('super.official', '打开官网下载');
    }
    return T('super.open', '打开');
  }

  function showStatus(el: HTMLElement | null | undefined, status: StatusObj): void {
    if (!el) return;
    el.className = 'sd-status ' + (status.kind || 'warn');
    el.textContent = status.text;
  }

  function openUrl(url?: string): Promise<unknown> {
    if (!url) return Promise.resolve();
    return invoke(window.Channels.CHANNELS.SHELL.OPEN_URL, url);
  }

  async function reveal(path: string): Promise<void> {
    try { await invoke(window.Channels.CHANNELS.FS.SHOW_ITEM, path); } catch (e) { /* 仅提示，不阻断 */ }
  }

  async function openDefault(info: SDInfo): Promise<unknown> {
    return invoke(window.Channels.CHANNELS.SUPER.OPEN, info.path);
  }

  async function openWith(info: SDInfo, appId?: string | null, customPath?: string): Promise<unknown> {
    if (customPath) return invoke(window.Channels.CHANNELS.SUPER.OPEN, info.path, undefined, customPath);
    return invoke(window.Channels.CHANNELS.SUPER.OPEN, info.path, appId);
  }

  function archiveOutDir(p: string): string {
    const s = String(p || '');
    const slash = Math.max(s.lastIndexOf('\\'), s.lastIndexOf('/'));
    if (slash <= 0) return s + '_解压';
    const dir = s.slice(0, slash);
    const file = s.slice(slash + 1);
    const base = (file.replace(/\.[^.]+$/, '') || '解压').replace(/\.tar$/i, '');
    return dir + s.charAt(slash) + base;
  }

  async function extractArchive(info: SDInfo, statusEl: HTMLElement, primaryBtn: HTMLElement): Promise<string | null> {
    const outDir = archiveOutDir(info.path);
    showStatus(statusEl, { kind: 'warn', text: T('super.extracting', '正在解压到旁边文件夹…') });
    disabled(primaryBtn, true);
    try {
      const r = await invoke(window.Channels.CHANNELS.SEVEN.EXTRACT, {
        archive: info.path,
        outDir,
        uniqueOutDir: true,
      }) as { outDir?: string } | null;
      const actual = (r && r.outDir) || outDir;
      showStatus(statusEl, { kind: 'ok', text: T('super.extracted', '已解压到 {dir}', { dir: actual }) });
      setBtnLabel(primaryBtn, T('super.openExtractDir', '打开解压后的文件夹'));
      toast(T('super.extractedToast', '解压完成'), 'success');
      return actual;
    } catch (e) {
      const errText = window.api.errText ? window.api.errText(e) : String((e && (e as { message?: unknown }).message) || e);
      showError(statusEl, e, T('super.extractFailed', '解压失败：{err}', { err: errText }));
      return null;
    } finally {
      disabled(primaryBtn, false);
    }
  }

  function toast(msg: string, type?: string): void {
    if (window.ui && window.ui.toast) window.ui.toast(msg, type || 'info');
  }

  function showError(statusEl: HTMLElement, err: unknown, prefix?: string): void {
    const msg = window.api.errText ? window.api.errText(err) : String((err && (err as { message?: unknown }).message) || err);
    showStatus(statusEl, { kind: 'danger', text: (prefix || T('super.openFailed', '打开失败：{err}', { err: msg })) });
  }

  async function detectForRecheck(info: SDInfo, statusEl: HTMLElement, getPrimaryBtn: () => HTMLElement, onDetected?: (detected: Record<string, string | boolean>) => void): Promise<void> {
    try {
      const r = await invoke(window.Channels.CHANNELS.SUPER.DETECT) as { detected?: Record<string, string | boolean> } | null;
      const detected = (r && r.detected) || {};
      const app = appOf(info);
      const appId = app ? app.id || '' : '';
      const available = !!(app && (detected[appId] || app.alwaysAvailable));
      info.installed = available;
      info.exePath = available && detected[appId] ? String(detected[appId]) : null;
      if (typeof onDetected === 'function') onDetected(detected);
      if (info.installed) {
        showStatus(statusEl, { kind: 'ok', text: T('super.installed', '已经找到 {app}，可以直接打开。', { app: appName(appId) }) });
        setBtnLabel(getPrimaryBtn(), T('super.open', '打开'));
      } else {
        showStatus(statusEl, { kind: 'warn', text: T('super.recheckFail', '还是没有找到，可能安装没有完成。') });
      }
    } catch (e) {
      showError(statusEl, e);
    }
  }

  function makeRecheck(info: SDInfo, statusEl: HTMLElement, getPrimaryBtn: () => HTMLElement, onDetected?: (detected: Record<string, string | boolean>) => void): () => Promise<void> {
    return async () => {
      if (isSystemChoice(info)) {
        showStatus(statusEl, { kind: 'ok', text: T('super.systemStatus', '将交给 Windows 的默认关联程序打开。') });
        setBtnLabel(getPrimaryBtn(), T('super.open', '打开'));
        return;
      }
      if (isCustomApp(appOf(info))) {
        if (info.customMissing) {
          showStatus(statusEl, statusFor(info));
          setBtnLabel(getPrimaryBtn(), T('super.chooseOther', '选择其他程序…'));
          return;
        }
        showStatus(statusEl, { kind: 'ok', text: T('super.customStatus', '将用 {app} 打开。', { app: appDisplayName(appOf(info)) }) });
        setBtnLabel(getPrimaryBtn(), T('super.open', '打开'));
        return;
      }
      await detectForRecheck(info, statusEl, getPrimaryBtn, onDetected);
    };
  }

  function showSingle(info: SDInfo | null | undefined, opts?: { onToolbox?: () => void } | null): void {
    closeActive();
    if (!info) return;
    const body = window.ui.div('super-drop');
    const head = window.ui.div('sd-head');
    const iconWrap = window.ui.div('sd-icon', window.ui.icon(info.kind.icon || 'file'));
    const infoWrap = window.ui.div('sd-info');
    const name = window.ui.div('sd-name', info.name || info.path || '');
    const meta = window.ui.div('sd-meta', metaLine(info));
    infoWrap.appendChild(name);
    infoWrap.appendChild(meta);
    head.appendChild(iconWrap);
    head.appendChild(infoWrap);
    body.appendChild(head);

    body.appendChild(window.ui.div('sd-desc', kindDesc(info.kind)));

    const statusEl = window.ui.div('sd-status');
    const status = statusFor(info);
    showStatus(statusEl, status);
    body.appendChild(statusEl);

    let primaryBtn!: HTMLButtonElement;
    let recheckMode = false;
    let appPicker: PickerApi | null = null;
    let extractedDir: string | null = null;

    if (isIntroOnly(info)) {
      body.appendChild(window.ui.div(
        'sd-readonly-note',
        T('super.introOnly', '这类文件只做介绍，核核工具箱不会运行或打开它。')
      ));
      let m: SDModal | undefined;
      const closeBtn = window.ui.btn(T('super.close', '关闭'), 'btn-secondary', () => {
        if (m) m.close();
      });
      m = window.ui.modal!({
        title: T('super.title', '这个文件是什么？'),
        width: 560,
        body,
        foot: [closeBtn],
        onClose: () => { if (active && active.m === m) active = null; },
      });
      active = { m, offProgress: null };
      setTimeout(() => { try { closeBtn.focus(); } catch (e) { /* ignore */ } }, 0);
      return;
    }

    if (!info.isDir && info.kind.risk !== 'script' && info.kind.id !== 'archive') {
      appPicker = makeAppPicker(info, statusEl, () => primaryBtn, () => {
        recheckMode = true;
        setBtnLabel(primaryBtn, T('super.retry', '重新检查'));
      }, () => { recheckMode = false; });
      if (appPicker) body.appendChild(appPicker.row);
    }

    const preview = previewBox();
    body.appendChild(preview);

    const progressEl = window.ui.div('sd-progress');
    progressEl.style.display = 'none';
    progressEl.appendChild(window.ui.div('sd-progress-fill'));
    body.appendChild(progressEl);

    let more: HTMLElement;
    const recheck = makeRecheck(info, statusEl, () => primaryBtn, (detected) => {
      if (!appPicker) return;
      for (const app of appPool(info)) {
        app.installed = !!(detected[app.id || ''] || app.alwaysAvailable);
        app.exePath = String(detected[app.id || ''] || '') || null;
      }
      appPicker.refreshOptions();
    });
    more = makeMore(info, statusEl, info.kind.id === 'archive' ? null : recheck);
    body.appendChild(more);
    const legacy = makeLegacy(opts);
    if (legacy) body.appendChild(legacy);

    const moreBtn = window.ui.btn(T('super.more', '更多'), 'btn-secondary', () => {
      const isOpen = more.style.display !== 'none';
      more.style.display = isOpen ? 'none' : '';
    }, 'chev-down');
    async function handleRecheckPrimary(): Promise<boolean> {
      if (!recheckMode) return false;
      if (info!.installed) {
        recheckMode = false;
        return false;
      }
      await recheck();
      return true;
    }
    async function openExplorerPrimary(): Promise<void> {
      try { await openWith(info!, 'explorer'); closeActive(); } catch (e) { showError(statusEl, e); }
    }
    async function handleArchivePrimary(): Promise<void> {
      if (extractedDir) {
        try { await invoke(window.Channels.CHANNELS.FS.OPEN_PATH, extractedDir); closeActive(); } catch (e) { showError(statusEl, e); }
        return;
      }
      extractedDir = await extractArchive(info!, statusEl, primaryBtn);
    }
    async function handleSystemPrimary(): Promise<void> {
      try { await openDefault(info!); closeActive(); }
      catch (e) { showError(statusEl, e); more.style.display = ''; }
    }
    async function handleCustomPrimary(): Promise<void> {
      if (info!.customMissing) {
        showStatus(statusEl, statusFor(info!));
        const sel = appPicker && appPicker.row.querySelector('.sd-app-select');
        if (sel) (sel as HTMLElement).focus();
        return;
      }
      const custom = appOf(info!)!.custom!;
      try { await openWith(info!, null, custom.path); closeActive(); }
      catch (e) { showError(statusEl, e); more.style.display = ''; }
    }
    async function handleScriptPrimary(): Promise<void> {
      if (!appOf(info!) || !info!.installed) {
        showStatus(statusEl, { kind: 'warn', text: T('super.scriptNoEditor', '没有找到记事本，已阻止直接运行。可以先在文件夹里查看。') });
        await reveal(info!.path);
        return;
      }
      try { await openWith(info!, 'notepad'); closeActive(); }
      catch (e) { showError(statusEl, e); more.style.display = ''; }
    }
    async function handleAppPrimary(): Promise<void> {
      const app = appOf(info!);
      if (app && !info!.installed) {
        if (app.canInstall) {
          await installApp(info!, statusEl, primaryBtn, progressEl,
            (v) => { recheckMode = v; }, () => !!(active && active.m === m));
        } else if (app.builtin) {
          try { await openDefault(info!); closeActive(); }
          catch (e) { showError(statusEl, e); more.style.display = ''; }
        } else {
          try {
            await openUrl(app.officialUrl);
            showStatus(statusEl, { kind: 'warn', text: T('super.downloadHint', '下载安装后，回到这里点“重新检查”。') });
            setBtnLabel(primaryBtn, T('super.retry', '重新检查'));
            recheckMode = true;
          } catch (e) { showError(statusEl, e); }
        }
        return;
      }
      try {
        if (app) await openWith(info!, app.id);
        else await openDefault(info!);
        closeActive();
      } catch (e) {
        showError(statusEl, e);
        more.style.display = '';
      }
    }
    async function handlePrimaryClick(): Promise<void> {
      if (await handleRecheckPrimary()) return;
      if (info!.isDir) return openExplorerPrimary();
      if (info!.kind.id === 'archive') return handleArchivePrimary();
      if (isSystemChoice(info!)) return handleSystemPrimary();
      if (isCustomApp(appOf(info!))) return handleCustomPrimary();
      if (info!.kind.risk === 'script') return handleScriptPrimary();
      return handleAppPrimary();
    }
    primaryBtn = window.ui.btn(primaryLabel(info), 'btn-primary btn-lg', handlePrimaryClick,
      info.isDir ? 'folder' : (info.kind.risk === 'script' ? 'file-text' : 'external'));

    const m = window.ui.modal!({
      title: T('super.title', '这个文件是什么？'),
      width: 560,
      body,
      foot: [moreBtn, primaryBtn],
      onClose: () => {
        if (!active || active.m !== m) return;
        const off = active.offProgress;
        active = null;
        if (off) { try { off(); } catch (e) { /* ignore */ } }
      },
    });
    active = { m, offProgress: null };
    setTimeout(() => { try { primaryBtn.focus(); } catch (e) { /* ignore */ } }, 0);
    mountPreview(preview, info);
  }

  function buildManyMeta(info: SDInfo): string {
    let meta = info.error ? info.error : metaLine(info);
    const mainApp = appOf(info);
    if (mainApp && !info.installed && !info.isDir
      && !(info.kind && info.kind.id === 'archive')) {
      meta += ' · ' + T('super.needApp', '需要 {app}', { app: appName(mainApp.id || '') });
    }
    return meta;
  }

  function needsSingleCard(info: SDInfo, introOnly: boolean, mainApp: SDApp | null | undefined): boolean {
    if (introOnly) return true;
    return info.kind.risk === 'script'
      || info.kind.risk === 'macro'
      || info.kind.risk === 'link'
      || info.kind.id === 'archive'
      || (mainApp && !info.installed) as boolean;
  }

  async function handleManyRowClick(info: SDInfo, opts: { onToolbox?: () => void } | null | undefined, introOnly: boolean, mainApp: SDApp | null | undefined): Promise<void> {
    if (!info || info.error) return;
    if (info.isDir) {
      try { await openWith(info, 'explorer'); closeActive(); } catch (e) { toast(window.api.errText ? window.api.errText(e) : String(e), 'error'); }
      return;
    }
    if (needsSingleCard(info, introOnly, mainApp)) {
      closeActive();
      showSingle(info, opts);
      return;
    }
    try {
      if (isSystemChoice(info)) await openDefault(info);
      else if (isCustomApp(mainApp)) await openWith(info, null, mainApp!.custom!.path);
      else if (mainApp) await openWith(info, mainApp.id);
      else await openDefault(info);
      closeActive();
    } catch (e) {
      closeActive();
      showSingle(info, opts);
    }
  }

  function appendManyRow(list: HTMLElement, info: SDInfo, opts: { onToolbox?: () => void } | null | undefined): void {
    const row = window.ui.div('sd-file-row');
    row.appendChild(window.ui.div('sd-file-icon', window.ui.icon(info.kind ? info.kind.icon || 'file' : 'file')));
    const infoEl = window.ui.div('sd-file-info');
    infoEl.appendChild(window.ui.div('sd-file-name', info.name || info.path || ''));
    infoEl.appendChild(window.ui.div('sd-file-meta', buildManyMeta(info)));
    row.appendChild(infoEl);

    const introOnly = isIntroOnly(info);
    const mainApp = appOf(info);
    const action = window.ui.btn(
      introOnly ? T('super.viewInfo', '查看说明') : T('super.open', '打开'),
      'btn-text btn-sm',
      () => handleManyRowClick(info, opts, introOnly, mainApp),
      info.isDir ? 'folder' : (introOnly ? 'info' : 'external')
    );
    if (info.error) {
      action.disabled = true;
      action.classList.add('disabled');
      action.setAttribute('aria-label', T('super.unavailable', '这个文件暂时打不开'));
    }
    row.appendChild(action);
    list.appendChild(row);
  }

  function showMany(infos: SDInfo[], opts?: { onToolbox?: () => void } | null): void {
    closeActive();
    const body = window.ui.div('super-drop');
    const head = window.ui.div('sd-head sd-head-many');
    const iconWrap = window.ui.div('sd-icon', window.ui.icon('grid'));
    const infoWrap = window.ui.div('sd-info');
    infoWrap.appendChild(window.ui.div('sd-name', T('super.multiTitle', '你拖入了 {n} 个项目', { n: infos.length })));
    infoWrap.appendChild(window.ui.div('sd-meta', T('super.multiHint', '先看看每个是什么，再决定打开哪个；也可以交给工具箱批量处理。')));
    head.appendChild(iconWrap);
    head.appendChild(infoWrap);
    body.appendChild(head);

    const list = window.ui.div('sd-file-list');
    for (const info of infos) appendManyRow(list, info, opts);
    body.appendChild(list);

    const statusEl = window.ui.div('sd-status warn', T('super.multiStatus', '先看看每个是什么；能打开的直接打开，只能介绍的点「查看说明」。'));
    body.appendChild(statusEl);
    const legacy = makeLegacy(opts);
    if (legacy) body.appendChild(legacy);

    const foot: HTMLElement[] = [];
    foot.push(window.ui.btn(T('super.close', '关闭'), 'btn-secondary', () => closeActive()));

    const m = window.ui.modal!({
      title: T('super.multiTitle', '你拖入了 {n} 个项目', { n: infos.length }),
      width: 620,
      body,
      foot,
      onClose: () => { if (active && active.m === m) active = null; },
    });
    active = { m, offProgress: null };
  }

  function attachPreferred(infos: SDInfo[], preferred: Record<string, SDApp>): void {
    for (const info of infos) {
      if (info && typeof info === 'object') info.preferred = preferred;
    }
  }

  async function fetchOpenInfos(list: string[], preferred: Record<string, SDApp>, seq: number): Promise<SDInfo[] | null> {
    try {
      const infos = await invoke(window.Channels.CHANNELS.SUPER.INFO, list, preferred);
      if (seq !== openSeq) return null;
      if (!Array.isArray(infos) || !infos.length) return null;
      return infos as SDInfo[];
    } catch (e) {
      if (seq === openSeq) {
        toast(window.api.errText ? window.api.errText(e) : String((e && (e as { message?: unknown }).message) || e), 'error');
      }
      return null;
    }
  }

  function hasSingleError(infos: SDInfo[]): boolean {
    return !!(infos.length === 1 && infos[0] && infos[0].error);
  }

  function presentInfos(infos: SDInfo[], opts?: { onToolbox?: () => void } | null): void {
    if (infos.length === 1) showSingle(infos[0], opts);
    else showMany(infos, opts);
  }

  async function open(paths: string | string[], opts?: { onToolbox?: () => void }): Promise<boolean> {
    const list = (Array.isArray(paths) ? paths : [paths]).filter((p) => typeof p === 'string' && p);
    if (!list.length) return false;
    const seq = ++openSeq;
    const preferred = await loadPreferred();
    if (seq !== openSeq) return false;
    const infos = await fetchOpenInfos(list, preferred, seq);
    if (!infos) return false;
    attachPreferred(infos, preferred);
    if (hasSingleError(infos)) {
      toast(infos[0].error || '', 'error');
      return false;
    }
    presentInfos(infos, opts);
    return true;
  }

  window.SuperDrop = { open, close: closeActive };
})();
