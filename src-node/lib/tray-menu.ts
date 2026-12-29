/* 托盘菜单创建与重建（TypeScript 源）。 */
const TrayMenuItems = require('./tray-menu-items') as { build: (deps: Record<string, unknown>) => TrayTemplateItem[] };
export interface TrayTemplateItem { label?: unknown; type?: string; click?: (...args: unknown[]) => unknown }
export interface TrayLike {
  setToolTip(v: unknown): void;
  setContextMenu(menu: unknown): void;
  on(event: string, cb: (...args: unknown[]) => unknown): void;
}
interface TrayDeps {
  Tray: new (iconPath: unknown) => TrayLike;
  Menu: { buildFromTemplate: (template: TrayTemplateItem[]) => unknown };
  iconPath?: unknown; tooltip?: unknown; showLabel?: unknown; quitLabel?: unknown;
  showMainWindow: (...args: unknown[]) => unknown;
  quit: () => void;
  TrayActions?: unknown; stored?: unknown; lang?: unknown; snipStart?: unknown; pinClipboardImage?: unknown;
  send?: unknown; clipboard?: unknown; fsp?: unknown; snipTmp?: unknown; noClipImg?: unknown; onError?: unknown;
}
export function errorHandler(showMainWindow: () => unknown, send: (channel: string, msg: unknown) => unknown): (e: unknown) => void {
  return function (e: unknown): void {
    const notify = (): unknown => send('tray:err', (e && (e as { message?: unknown }).message) || String(e));
    let r: unknown;
    try { r = showMainWindow(); } catch (err) { notify(); return; }
    const thenable = r as { then?: (cb: (ok: unknown) => void) => { catch: (cb: (err: unknown) => void) => void } } | null;
    if (r && typeof (thenable as { then?: unknown }).then === 'function') {
      (thenable as { then: (cb: (ok: unknown) => void) => { catch: (cb: (err: unknown) => void) => void } }).then((ok) => { if (ok !== false) notify(); }).catch(() => {});
    } else {
      notify();
    }
  };
}
export function create(deps?: TrayDeps | null): TrayLike | null {
  const d = deps || ({} as TrayDeps);
  try {
    const tray = new d.Tray(d.iconPath);
    tray.setToolTip(d.tooltip);
    const quick = TrayMenuItems.build({
      TrayActions: d.TrayActions, stored: d.stored, lang: d.lang, snipStart: d.snipStart, pinClipboardImage: d.pinClipboardImage,
      showMainWindow: d.showMainWindow, send: d.send, clipboard: d.clipboard, fsp: d.fsp, snipTmp: d.snipTmp, noClipImg: d.noClipImg, onError: d.onError,
    }) as TrayTemplateItem[];
    const template: TrayTemplateItem[] = [
      { label: d.showLabel, click: d.showMainWindow },
      { type: 'separator' },
      ...quick,
    ];
    if (quick.length) template.push({ type: 'separator' });
    template.push({ label: d.quitLabel, click: () => { d.quit(); } });
    tray.setContextMenu(d.Menu.buildFromTemplate(template));
    tray.on('double-click', d.showMainWindow);
    return tray;
  } catch (e) {
    console.error('tray failed', e);
    return null;
  }
}