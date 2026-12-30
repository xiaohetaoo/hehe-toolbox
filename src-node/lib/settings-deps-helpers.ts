/* 设置页超级拖拽分区的纯函数辅助（从 settings-deps.ts 抽出）。 */
import type { SettingsCtx, SettingsWindow, InstallCatalogAppOpts, InvokeFn, HFn, DivFn, BtnFn, ToastFn } from './settings-types';
import type { AppsModule, FileKindDef, FileKindLike, AppEntryLike, PrefModule, PrefsMap, AppStateLike, CatalogLike, SelectLike, SdBindBag, DepItem, ProgressLike, SdHealthOpts, SdCardEnv, SdEnv, SdExtra } from './settings-deps-types';

export function sdKindData(appsModule: AppsModule, FK: FileKindLike): { extsByKind: Record<string, string[]>; kinds: string[] } {
  return appsModule.kindData(FK);
}

export function sdAppIds(P: PrefModule | null | undefined, kind: FileKindDef, id: string): string[] {
  const raw = P ? P.appIds(kind) : [kind.appId].concat(kind.altApps || [])
    .filter((appId, i, arr) => appId && arr.indexOf(appId) === i);
  return raw.filter((appId) => !(id === 'archive' && appId === 'explorer'));
}

export function sdAppState(T: SettingsCtx['T'], isDesktop: boolean, detected: Record<string, boolean> | null | undefined, appId: string, app: AppEntryLike | null | undefined): AppStateLike {
  if (isDesktop && detected && detected[appId]) return { installed: true, text: T('settings.superDropDetected') };
  if (isDesktop && app && app.alwaysAvailable) return { installed: true, text: T('settings.superDropBuiltin') };
  if (app && !app.builtin) return { installed: false, text: T('settings.superDropNotDetected') };
  if (app && app.builtin) return { installed: false, text: T('settings.superDropNotDetected') };
  return { installed: false, text: '' };
}

export function sdAppLabel(T: SettingsCtx['T'], appId: string, kind: FileKindDef, appState: AppStateLike, appName: (id: string) => string): string {
  const role = appId === kind.appId
    ? T('settings.superDropRecommended')
    : T('settings.superDropAlternative');
  return role + ' · ' + appName(appId) + (appState.text ? ' · ' + appState.text : '');
}

export function sdSelectedValue(P: PrefModule | null | undefined, savedValid: boolean, savedVal: unknown, appIds: string[], kind: FileKindDef): string {
  if (savedValid) {
    return typeof savedVal === 'string' ? savedVal : (P ? P.CUSTOM : '__custom__');
  }
  return appIds.indexOf(kind.appId) !== -1 ? kind.appId : (P ? P.SYSTEM : '__system__');
}
