export const STAGE_KEYS: Record<string, string> = {
  'main-start': 'startup.mark.mainStart',
  'electron-loaded': 'startup.mark.electronLoaded',
  'deps-loaded': 'startup.mark.depsLoaded',
  'create-window-start': 'startup.mark.createWindowStart',
  'window-created': 'startup.mark.windowCreated',
  'renderer-loaded': 'startup.mark.rendererLoaded',
  'ready-to-show': 'startup.mark.readyToShow',
  'app-ready': 'startup.mark.appReady',
  'store-loaded': 'startup.mark.storeLoaded',
  'dom-interactive': 'startup.mark.domInteractive',
  'dom-content-loaded': 'startup.mark.domContentLoaded',
  'page-load': 'startup.mark.pageLoad',
};

export function migrationErrorText(T: (key: string) => string, code: unknown): string {
  const map: Record<string, string> = {
    BAD_FORMAT: T('migrate.errFormat'),
    BAD_VERSION: T('migrate.errVersion'),
    FUTURE_VERSION: T('migrate.errFuture'),
    NO_DATA: T('migrate.errData'),
    BAD_FIELD: T('migrate.errField'),
    NEED_PASSPHRASE: T('migrate.errPass'),
    BAD_PASSPHRASE_OR_DATA: T('migrate.errPassBad'),
    TOO_LARGE: T('migrate.errLarge'),
    WEAK_PASSPHRASE: T('migrate.errWeak'),
    NO_WEBCRYPTO: T('migrate.errCrypto'),
  };
  return map[String(code)] || T('migrate.errGeneric');
}

export function exportConfigFileName(now?: Date): string {
  const d = now instanceof Date ? now : new Date();
  const stamp = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  return 'hehe-config-' + stamp + '.json';
}

export function collectClipImages(prevClip: unknown): string[] {
  const out: string[] = [];
  if (!Array.isArray(prevClip)) return out;
  for (const it of prevClip) {
    if (!it || typeof it !== 'object') continue;
    const rec = it as Record<string, unknown>;
    if (rec.type === 'image' && typeof rec.file === 'string' && rec.file) out.push(rec.file);
  }
  return out;
}