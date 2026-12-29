/* 超级拖拽设置卡片的固定软件 / 压缩包备选软件行（TypeScript 源）。
 * 从 lib/settings-deps.js 拆出，保持原有 DOM 结构、文案与安装流程不变。 */
import type { SettingsCtx, InvokeFn, HFn, DivFn, BtnFn, ToastFn, InstallCatalogAppOpts } from './settings-types';

interface FixedEnv {
  T: SettingsCtx['T'];
  div: DivFn;
  appMeta: (id: string) => { wingetId?: string | null; officialUrl?: string } | null | undefined;
  appName: (id: string) => string;
  stateOf: (appId: string, app: { [key: string]: unknown } | null | undefined) => { installed: boolean; text: string };
}

interface ArchiveEnv extends FixedEnv {
  btn: BtnFn;
  invoke: InvokeFn;
  Channels: SettingsCtx['Channels'];
  toast: ToastFn;
  installCatalogApp: InstallCatalogAppOpts['installCatalogApp'];
}

interface KindLike { appId: string; [key: string]: unknown }
interface KindMapLike { KINDS: Record<string, KindLike>; EXT_KIND: Record<string, string> }

function kindData(FK: KindMapLike): { extsByKind: Record<string, string[]>; kinds: string[] } {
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

function errMsg(e: unknown): string {
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message?: unknown }).message || '');
  return String(e);
}

function appendFixedApps(apps: HTMLElement, env: FixedEnv, kind: KindLike, appIds: string[]): void {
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

function appendArchiveApps(apps: HTMLElement, env: ArchiveEnv, kind: KindLike, appIds: string[]): void {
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

export { appendFixedApps, appendArchiveApps, kindData };
export type { FixedEnv, ArchiveEnv, KindLike };