/* 设置页模块的类型契约（从 settings-panel.ts 抽出，运行时无产物）。 */
import type { SettingsCtx, SettingsWindow, InstallCatalogAppOpts, InvokeFn, DivFn, BtnFn, ToastFn } from './settings-types';
import type { HistoryDeps } from './settings-panel-history';

export interface HistoryModule {
  createHistory: (d: HistoryDeps) => { openUpdateHistory: (versions: Array<Record<string, unknown>>, currentVersion?: string) => void };
}

export interface FeedbackModule {
  createFeedback: (o: { T: SettingsCtx['T']; div: DivFn; btn: BtnFn; toast: ToastFn }) => { flashSaved: (el: HTMLElement) => void; makeResetBtn: (fn: () => Promise<void> | void) => HTMLButtonElement };
  createHotkeyApplier: (o: { T: SettingsCtx['T']; invoke: InvokeFn; Channels: SettingsCtx['Channels']; hkInput: HTMLElement & { value: string }; toast: ToastFn; getPrev: () => string; setPrev: (v: string) => void; onApplied: () => void }) => (v: string) => Promise<void> | void;
}

export interface I18nLike { normalize: (s: string) => string; detect: () => string }
export interface WinExtra {
  SettingsFormat: SettingsFormatModule;
  i18n: I18nLike;
  Hotkey: HotkeyModule;
  ui: { modal: (o: { title: string; body: (b: HTMLElement) => void; width?: number }) => void; kvGrid: (rows: unknown[][]) => HTMLElement };
  api: { errText: (e: unknown) => string; invoke: InvokeFn; on: (event: string, cb: (...args: unknown[]) => void) => () => void };
  AppExtras?: { ensureLangReady?: (v: string) => Promise<void> | void };
}
export interface AppInfo { appVersion: string; electron: string; chrome: string; username: string; hostname: string; userData: string }
export interface UpdateCheckResult { throttled?: boolean; retryAfter?: number; hasUpdate?: boolean; latest?: string; current?: string; assetUrl?: string; assetName?: string; htmlUrl?: string }
export interface AutoUpdateState { state?: string; readyToInstall?: boolean; text?: string }
export interface StreamEvent { id?: string; data?: string }

export interface SettingsSpecModule {
  sections: (T: SettingsCtx['T']) => Array<{ id: string; name: string; icon: string }>;
  prefGroups: (T: SettingsCtx['T']) => Array<{ title: string; keys: string[] }>;
}
export interface HotkeyModule {
  normalize: (e: KeyboardEvent) => string;
  validate: (map: Record<string, string>) => { ok: boolean; errors: unknown[] };
  display: (combo: string) => string;
}
export interface SettingsFormatModule {
  hotkeyErrorText: (errors: unknown[], T: SettingsCtx['T']) => string;
}
export interface SettingsPanelModuleApi {
  openSettings: (section?: string, capId?: string | null) => void;
  renderSettings: (page: HTMLElement) => void;
  redrawSection: () => boolean;
  drawGeneral: (body: HTMLElement, token?: number) => void | Promise<void>;
  drawDefaults: (body: HTMLElement, token?: number) => void | Promise<void>;
  drawAppearance: (body: HTMLElement, token?: number) => void | Promise<void>;
  drawDanger: (body: HTMLElement, token?: number) => void | Promise<void>;
  drawData: (body: HTMLElement, token?: number) => void | Promise<void>;
  drawCrashSection: (body: HTMLElement, token?: number) => void | Promise<void>;
  drawAbout: (body: HTMLElement, token?: number) => void | Promise<void>;
  installCatalogApp: InstallCatalogAppOpts['installCatalogApp'];
}