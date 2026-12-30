/* 设置页「超级拖拽」「依赖安装」分区类型契约（从 settings-deps.ts 抽出，运行时无产物）。 */
import type { SettingsCtx, SettingsWindow, InstallCatalogAppOpts, InvokeFn, HFn, DivFn, BtnFn, ToastFn } from './settings-types';
import type { FixedEnv, ArchiveEnv, KindLike } from './settings-deps-apps';

export interface AppsModule {
  appendFixedApps: (apps: HTMLElement, env: FixedEnv, kind: KindLike, appIds: string[]) => void;
  appendArchiveApps: (apps: HTMLElement, env: ArchiveEnv, kind: KindLike, appIds: string[]) => void;
  kindData: (FK: FileKindLike) => { extsByKind: Record<string, string[]>; kinds: string[] };
}

export interface FileKindDef {
  id?: string;
  appId: string;
  altApps?: string[];
  risk?: string;
  icon?: string;
  labelZh: string;
  labelEn: string;
  [key: string]: unknown;
}

export interface FileKindLike {
  KINDS: Record<string, FileKindDef>;
  EXT_KIND: Record<string, string>;
}

export interface AppEntryLike {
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

export interface PrefModule {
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

export type PrefsMap = Record<string, unknown>;

export interface AppStateLike {
  installed: boolean;
  text: string;
}

export interface CatalogLike {
  nameOf: (id: string, lang?: string) => string;
  get: (id: string) => AppEntryLike | null;
}

export interface SelectLike extends HTMLSelectElement {
  dataset: DOMStringMap;
}

export interface SdBindBag {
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

export interface DepItem {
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

export interface ProgressLike {
  el: HTMLElement;
  show: () => void;
  hide: () => void;
  set: (n: number) => void;
}

export interface SdHealthOpts {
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

export interface SdCardEnv {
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


export interface SdEnv {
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

export interface SdExtra {
  getToken: () => number;
  installCatalogApp: InstallCatalogAppOpts['installCatalogApp'];
}
