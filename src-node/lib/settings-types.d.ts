/* 设置页模块共享类型（仅类型，编译后无运行时代码）。 */
export interface SwitchHandle extends HTMLElement {
  set: (v: boolean) => void;
  setDisabled?: (v: boolean) => void;
}

export type ToastFn = (msg: string, type?: string, ms?: number) => void;
export type BtnFn = (label: string, cls?: string, fn?: ((ev?: MouseEvent) => unknown) | null, icon?: string | null) => HTMLButtonElement;
export type UiEl = HTMLElement & { value: string; disabled: boolean; checked: boolean; open: boolean };
export type HFn = <T extends HTMLElement = UiEl>(tag: string, attrs?: Record<string, unknown> | null, ...children: unknown[]) => T;
export type DivFn = (cls?: unknown, ...children: unknown[]) => UiEl;
export type InvokeFn = (channel: string, ...args: unknown[]) => Promise<unknown>;

export interface SettingsCtx {
  T: (key: string, vars?: Record<string, unknown> | string) => string;
  Channels: { CHANNELS: Record<string, Record<string, string>> };
  state: Record<string, unknown>;
  render: () => void;
  applyLang: (v: string) => void;
  applyLangLabels: () => void;
  KEEPALIVE_MIN: number;
  KEEPALIVE_MAX_LIMIT: number;
  applyKeepAliveLimit: (v: unknown) => number;
  Prefs: { get: (key: string) => unknown; set: (key: string, v: unknown) => Promise<unknown> };
  MN: (m: { id: string; name?: string }) => string;
  changeTheme: (id: string, opts?: { x?: number; y?: number }) => Promise<void>;
  ACCENTS: Array<{ id: string; name: string; desc: string }>;
  setAccent: (id: string) => void;
  syncDangerousState?: () => Promise<void> | void;
  showView: (v: { type: string }) => void;
  makeButtonLike: (el: HTMLElement, label: string) => void;
  invoke: InvokeFn;
  isDesktop: boolean;
  on: (event: string, cb: (d: Record<string, unknown>) => void) => () => void;
  div: DivFn;
  iconLg: (name: string) => HTMLElement;
  h: HFn;
  icon: (name: string) => HTMLElement;
  toast: ToastFn;
  switchEl: (value: boolean, fn: ((v: boolean) => unknown) | null, label?: string) => SwitchHandle;
  btn: BtnFn;
  confirmBox: (opts: Record<string, unknown>) => Promise<boolean>;
  requestAnimationFrame: (fn: () => void) => number;
  fmtBytes: (n: number) => string;
  settingsSectionGetter: () => string;
  settingsSectionSetter: (sid: string) => void;
  currentAccentGetter: () => string;
  langGetter: () => string;
}

export type LooseFn = (...args: unknown[]) => unknown;

export interface SettingsWindow {
  [key: string]: unknown;
  Channels: { CHANNELS: Record<string, Record<string, string>> };
  SettingsSpec?: Record<string, LooseFn>;
  SettingsFormat?: Record<string, LooseFn>;
  SettingsDeps?: { drawSuperDrop: DrawSectionFn; drawDeps: DrawSectionFn };
  SettingsExtra?: Record<string, LooseFn>;
  SettingsSections?: Record<string, LooseFn>;
  SettingsFeedback?: Record<string, LooseFn>;
  SettingsCatalogInstall?: Record<string, LooseFn>;
  CardMenu?: Record<string, LooseFn>;
  TrayActions?: Record<string, LooseFn>;
  PrefsSpec?: Record<string, LooseFn>;
  Hotkey?: Record<string, LooseFn>;
  AppExtras?: Record<string, LooseFn>;
  EnvHealth?: Record<string, LooseFn>;
  ConfigBundle?: Record<string, unknown>;
  StartupReport?: Record<string, LooseFn>;
  LazyLib?: Record<string, LooseFn>;
  OnboardingEntry?: Record<string, LooseFn>;
  FileKind?: Record<string, unknown>;
  AppCatalog?: Record<string, LooseFn>;
  SuperDropPrefs?: Record<string, LooseFn>;
  DependencyCatalog?: Record<string, LooseFn>;
  JobPrefix?: Record<string, LooseFn>;
  App?: Record<string, LooseFn>;
  ui?: Record<string, LooseFn>;
  api?: { errText: (e: unknown) => string; invoke: InvokeFn; on: (event: string, cb: (...args: unknown[]) => void) => () => void };
  i18n?: Record<string, LooseFn>;
  performance?: Performance;
  location?: Location;
  marked?: { parse: (s: string) => string };
  DOMPurify?: { sanitize: (s: string) => string };
  __clipPaused?: boolean;
}

export interface InstallCatalogAppOpts {
  getToken: () => number;
  installCatalogApp: (
    appId: string,
    stateEl: HTMLElement,
    buttonEl: HTMLButtonElement | null,
    onInstalled?: (r: Record<string, unknown>) => void
  ) => Promise<void>;
}

export type DrawSectionFn = (
  ctx: SettingsCtx,
  body: HTMLElement,
  token: number | undefined,
  extra: InstallCatalogAppOpts
) => void | Promise<void>;

export interface SettingsSectionsDeps {
  ctx: SettingsCtx;
  win: SettingsWindow;
  T: SettingsCtx['T'];
  Channels: SettingsCtx['Channels'];
  render: SettingsCtx['render'];
  Prefs: SettingsCtx['Prefs'];
  PREF_GROUPS: Array<{ title: string; keys: string[] }>;
  MN: SettingsCtx['MN'];
  changeTheme: SettingsCtx['changeTheme'];
  ACCENTS: SettingsCtx['ACCENTS'];
  setAccent: SettingsCtx['setAccent'];
  syncDangerousState?: SettingsCtx['syncDangerousState'];
  invoke: InvokeFn;
  isDesktop: boolean;
  div: DivFn;
  h: HFn;
  icon: SettingsCtx['icon'];
  btn: BtnFn;
  toast: ToastFn;
  switchEl: SettingsCtx['switchEl'];
  confirmBox: SettingsCtx['confirmBox'];
  requestAnimationFrame: SettingsCtx['requestAnimationFrame'];
  fmtBytes: SettingsCtx['fmtBytes'];
  installCatalogApp: InstallCatalogAppOpts['installCatalogApp'];
  drawGeneralBasics: (body: HTMLElement, token?: number) => Promise<void> | void;
  drawGeneralTuning: (body: HTMLElement, token?: number) => Promise<void> | void;
  drawGeneralHotkeys: (body: HTMLElement, token?: number) => Promise<void> | void;
  flashSaved: (el: HTMLElement) => void;
  makeResetBtn: (fn: () => Promise<void> | void) => HTMLButtonElement;
  getDrawToken: () => number;
  getCurrentAccent: () => string;
  peekFocusDangerCap: () => string | null;
  clearFocusDangerCap: () => void;
}

export interface SettingsSectionsApi {
  drawGeneral: (body: HTMLElement, token?: number) => void | Promise<void>;
  drawTray: (body: HTMLElement, token?: number) => void | Promise<void>;
  drawSuperDrop: (body: HTMLElement, token?: number) => void | Promise<void>;
  drawDeps: (body: HTMLElement, token?: number) => void | Promise<void>;
  drawDefaults: (body: HTMLElement, token?: number) => void | Promise<void>;
  drawAppearance: (body: HTMLElement, token?: number) => void | Promise<void>;
  drawDanger: (body: HTMLElement, token?: number) => void | Promise<void>;
  drawData: (body: HTMLElement, token?: number) => void | Promise<void>;
  drawHidden: (body: HTMLElement, token?: number) => void | Promise<void>;
  drawCrashSection: (body: HTMLElement, token?: number) => void | Promise<void>;
  drawFactorySection: (body: HTMLElement, token?: number) => void | Promise<void>;
}