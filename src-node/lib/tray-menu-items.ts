/* 托盘菜单快捷项行为拼装（TypeScript 源）。 */
export interface TrayActionItem { id?: string; kind?: string; toolId?: string }
interface TrayActionsLike {
  all: () => TrayActionItem[];
  normalize: (stored: unknown) => Iterable<string>;
  label: (item: TrayActionItem, lang: unknown) => unknown;
}
interface TrayImageLike { isEmpty(): boolean; toPNG(): Buffer }
interface TrayItemsDeps {
  TrayActions?: TrayActionsLike;
  stored?: unknown; lang?: unknown;
  showMainWindow?: () => unknown;
  send?: (channel: string, ...args: unknown[]) => unknown;
  onError?: (e: unknown) => void;
  snipStart?: () => Promise<unknown>;
  pinClipboardImage?: () => Promise<unknown>;
  clipboard?: { readImage(): TrayImageLike };
  fsp?: { writeFile(file: string, data: Buffer): Promise<void>; rm(file: string, opts: { force: boolean }): Promise<void> };
  snipTmp?: () => string;
  noClipImg?: string;
}
type ClickFn = (...args: unknown[]) => unknown;
interface ClickCtx {
  showMain: () => unknown;
  send: (channel: string, ...args: unknown[]) => unknown;
  fail: (e: unknown) => void;
  snipStart: () => Promise<unknown>;
  pinImage: () => Promise<unknown>;
}
function snipClick(snipStart: () => Promise<unknown>, fail: (e: unknown) => void): ClickFn {
  return () => { snipStart().catch(fail); };
}
function pinClick(pinImage: () => Promise<unknown>, fail: (e: unknown) => void): ClickFn {
  return () => { pinImage().catch(fail); };
}
function ocrClick(d: TrayItemsDeps, showMain: () => unknown, send: (channel: string, ...args: unknown[]) => unknown, fail: (e: unknown) => void): ClickFn {
  return async () => {
    let file: string | null = null;
    let sent = false;
    try {
      const clip = d.clipboard as { readImage(): TrayImageLike };
      const img = clip.readImage();
      if (img.isEmpty()) { fail(new Error(String(d.noClipImg))); return; }
      file = (d.snipTmp as () => string)();
      await (d.fsp as { writeFile(f: string, data: Buffer): Promise<void> }).writeFile(file, img.toPNG());
      const rawReady = showMain();
      const ready = rawReady as { then?: unknown } | null | undefined;
      if (ready && typeof ready.then === 'function') { if (await rawReady === false) return; }
      else if (rawReady === false) return;
      send('snip:ocr', file);
      sent = true;
    } catch (e) {
      fail(e);
    } finally {
      if (file && !sent) {
        try { await (d.fsp as { rm(f: string, opts: { force: boolean }): Promise<void> }).rm(file, { force: true }); } catch (e2) { /* 清理失败不覆盖主错误 */ }
      }
    }
  };
}
function toolClick(toolId: string, showMain: () => unknown, send: (channel: string, ...args: unknown[]) => unknown, fail: (e: unknown) => void): ClickFn {
  return () => {
    const open = (): unknown => send('app:open-tool', toolId);
    let r: unknown;
    try { r = showMain(); } catch (e) { fail(e); return; }
    const thenable = r as { then?: (cb: (ok: unknown) => void) => { catch: (cb: (e: unknown) => void) => void } } | null;
    if (r && typeof (thenable as { then?: unknown }).then === 'function') {
      (thenable as { then: (cb: (ok: unknown) => void) => { catch: (cb: (e: unknown) => void) => void } }).then((ok) => { if (ok !== false) open(); }).catch(fail);
    } else if (r !== false) {
      open();
    }
  };
}
function clickFor(item: TrayActionItem, d: TrayItemsDeps, ctx: ClickCtx): ClickFn | null {
  if (item.kind === 'snip') return snipClick(ctx.snipStart, ctx.fail);
  if (item.kind === 'pin') return pinClick(ctx.pinImage, ctx.fail);
  if (item.kind === 'ocr') return ocrClick(d, ctx.showMain, ctx.send, ctx.fail);
  if (item.kind === 'tool' && item.toolId) return toolClick(item.toolId, ctx.showMain, ctx.send, ctx.fail);
  return null;
}
export function build(deps?: TrayItemsDeps | null): Array<{ label: unknown; click: ClickFn }> {
  const d = deps || {};
  if (!d.TrayActions || !d.TrayActions.all) return [];
  const visible = new Set<string>(d.TrayActions.normalize(d.stored));
  const ctx: ClickCtx = {
    showMain: typeof d.showMainWindow === 'function' ? d.showMainWindow : function () { return undefined; },
    send: typeof d.send === 'function' ? d.send : function () { return undefined; },
    fail: typeof d.onError === 'function' ? d.onError : function () { return undefined; },
    snipStart: typeof d.snipStart === 'function' ? d.snipStart : function () { return Promise.reject(new Error('snipStart unavailable')); },
    pinImage: typeof d.pinClipboardImage === 'function' ? d.pinClipboardImage : function () { return Promise.reject(new Error('pinClipboardImage unavailable')); },
  };
  const out: Array<{ label: unknown; click: ClickFn }> = [];
  for (const item of d.TrayActions.all()) {
    if (!visible.has(item.id || '')) continue;
    const click = clickFor(item, d, ctx);
    if (click) out.push({ label: d.TrayActions.label(item, d.lang), click });
  }
  return out;
}