export interface OpenKind {
  id?: string;
  risk?: string;
  appId?: string;
  unsafeDefault?: boolean;
  altApps?: string[];
  [key: string]: unknown;
}

export interface OpenApp {
  wingetId?: unknown;
  alwaysAvailable?: unknown;
  builtin?: unknown;
  officialUrl?: unknown;
  nameZh?: unknown;
  nameEn?: unknown;
  noteZh?: unknown;
  noteEn?: unknown;
  [key: string]: unknown;
}

export interface CustomApp {
  type: 'custom';
  path: string;
  name: string;
}

export interface PrimaryChoice {
  recommendedId: string | null;
  primaryId: string | null;
  installed: boolean;
  alternative: boolean;
  system: boolean;
  custom: CustomApp | null;
}

export interface FormatDef {
  id: string;
  group: string;
  kindId: string;
  ext: string;
  exts: string[];
}

export interface OpenCheckRow {
  id: string;
  group: string;
  kindId: unknown;
  exts: string[];
  labelZh: unknown;
  labelEn: unknown;
  icon: unknown;
  status: string;
  customMissing: boolean;
  builtinArchive: boolean;
  appId: string | null;
  recommendedId: string | null;
  alternative: boolean;
  system: boolean;
  custom: CustomApp | null;
  alwaysAvailable: boolean;
  canInstall: boolean;
  officialUrl: unknown;
  appNameZh: unknown;
  appNameEn: unknown;
  appNoteZh: unknown;
  appNoteEn: unknown;
}

const FORMATS: FormatDef[] = [
  { id: 'pdf', group: 'docs', kindId: 'pdf', ext: 'pdf', exts: ['pdf'] },
  { id: 'word', group: 'docs', kindId: 'word', ext: 'docx', exts: ['docx', 'doc'] },
  { id: 'spreadsheet', group: 'docs', kindId: 'spreadsheet', ext: 'xlsx', exts: ['xlsx', 'xls', 'csv'] },
  { id: 'slides', group: 'docs', kindId: 'slides', ext: 'pptx', exts: ['pptx', 'ppt'] },
  { id: 'image', group: 'images', kindId: 'image', ext: 'jpg', exts: ['jpg', 'png', 'webp'] },
  { id: 'vector', group: 'images', kindId: 'vector', ext: 'svg', exts: ['svg'] },
  { id: 'video', group: 'media', kindId: 'video', ext: 'mp4', exts: ['mp4', 'mkv', 'mov'] },
  { id: 'audio', group: 'media', kindId: 'audio', ext: 'mp3', exts: ['mp3', 'wav', 'flac'] },
  { id: 'archive', group: 'archives', kindId: 'archive', ext: 'zip', exts: ['zip', '7z', 'rar'] },
  { id: 'text', group: 'text', kindId: 'text', ext: 'txt', exts: ['txt', 'md', 'log'] },
  { id: 'code', group: 'text', kindId: 'code', ext: 'js', exts: ['json', 'js', 'ts'] },
  { id: 'ebook', group: 'books', kindId: 'ebook', ext: 'epub', exts: ['epub', 'mobi'] },
];

const GROUPS = ['docs', 'images', 'media', 'archives', 'text', 'books'];
const SYSTEM = '__system__';
const PATH_RE = /^(?:[A-Za-z]:[\\/]|\\\\)/;
const EXE_RE = /\.(?:exe|com)$/i;

function customOf(value: unknown): CustomApp | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const rec = value as Record<string, unknown>;
  const path = rec.path;
  const name = rec.name;
  return rec.type === 'custom'
    && typeof path === 'string'
    && path.length <= 1024
    && PATH_RE.test(path)
    && EXE_RE.test(path)
    && typeof name === 'string'
    && name.trim().length > 0
    && name.length <= 80
    ? { type: 'custom', path, name }
    : null;
}

function appCanInstall(app: OpenApp | null | undefined): boolean {
  return !!(app && app.wingetId);
}

function appAvailable(app: OpenApp | null | undefined, detected: Record<string, unknown>, id: string): boolean {
  return !!(id && (detected[id] || (app && app.alwaysAvailable)));
}

function canChoosePreferred(kind: OpenKind | null | undefined): boolean {
  return !!kind && kind.risk !== 'script' && kind.risk !== 'executable'
    && kind.id !== 'archive' && kind.id !== 'folder';
}

function specialPreference(kind: OpenKind | null | undefined, prefValue: unknown): { system: boolean; custom: CustomApp | null } | null {
  const canChoose = canChoosePreferred(kind);
  const unsafeDefault = !!(kind && kind.unsafeDefault);
  if (canChoose && prefValue === SYSTEM && !unsafeDefault) return { system: true, custom: null };
  const custom = canChoose ? customOf(prefValue) : null;
  return custom ? { system: false, custom } : null;
}

function preferredCandidate(
  kind: OpenKind | null | undefined,
  prefValue: unknown,
  recommendedId: string | null,
  get: (id: string) => OpenApp | null | undefined,
): string | null {
  const preferredId = kind && kind.id && typeof prefValue === 'string' ? prefValue : null;
  if (!preferredId) return null;
  if (!canChoosePreferred(kind)) return null;
  if (preferredId !== recommendedId && (kind!.altApps || []).indexOf(preferredId) === -1) return null;
  return get(preferredId) ? preferredId : null;
}

function chooseAlternative(
  kind: OpenKind,
  recommendedId: string | null,
  map: Record<string, unknown>,
  get: (id: string) => OpenApp | null | undefined,
): string | null {
  if (!recommendedId || kind.risk === 'script' || kind.risk === 'executable') return null;
  for (const id of (kind.altApps || [])) {
    if (!id || id === recommendedId || !get(id) || !appAvailable(get(id), map, id)) continue;
    if (kind.id === 'archive' && id === 'explorer') continue;
    return id;
  }
  return null;
}

function pickRecommendedId(kind: OpenKind | null | undefined, get: (id: string) => OpenApp | null | undefined): string | null {
  if (!kind || !kind.appId) return null;
  return get(kind.appId) ? kind.appId : null;
}

function baseChoice(
  kind: OpenKind | null | undefined,
  map: Record<string, unknown>,
  get: (id: string) => OpenApp | null | undefined,
): { recommendedId: string | null; installed: boolean } {
  const recommendedId = pickRecommendedId(kind, get);
  const installed = !!(recommendedId && appAvailable(get(recommendedId), map, recommendedId));
  return { recommendedId, installed };
}

export function choosePrimary(
  kind: OpenKind | null | undefined,
  detected: Record<string, unknown> | null | undefined,
  appOf: ((id: string) => OpenApp | null | undefined) | null | undefined,
  preferred?: Record<string, unknown> | null,
): PrimaryChoice {
  const map = detected || {};
  const get: (id: string) => OpenApp | null | undefined = typeof appOf === 'function' ? appOf : () => null;
  const base = baseChoice(kind, map, get);
  const recommendedId = base.recommendedId;
  const installed = base.installed;
  const pref = preferred && typeof preferred === 'object' ? preferred : {};
  const prefValue = kind && kind.id ? pref[kind.id] : null;

  const special = specialPreference(kind, prefValue);
  if (special) {
    return {
      recommendedId, primaryId: null, installed: true,
      alternative: false, system: special.system, custom: special.custom,
    };
  }

  const preferredId = preferredCandidate(kind, prefValue, recommendedId, get);
  if (preferredId) {
    return {
      recommendedId, primaryId: preferredId,
      installed: appAvailable(get(preferredId), map, preferredId),
      alternative: preferredId !== recommendedId, system: false, custom: null,
    };
  }

  if (!installed && kind) {
    const altId = chooseAlternative(kind, recommendedId, map, get);
    if (altId) {
      return { recommendedId, primaryId: altId, installed: true, alternative: true, system: false, custom: null };
    }
  }
  return { recommendedId, primaryId: recommendedId, installed, alternative: false, system: false, custom: null };
}

function statusOf(kind: OpenKind | null | undefined, choice: PrimaryChoice, app: OpenApp | null | undefined, customMissing: boolean): string {
  if (customMissing) return 'manual';
  if (kind && kind.id === 'archive') return 'ok';
  if (choice.system) return 'default';
  if (choice.custom) return 'ok';
  if (!app) return 'unknown';
  if (choice.installed) return 'ok';
  if (appCanInstall(app)) return 'install';
  return app.builtin ? 'default' : 'manual';
}

function valueOf(obj: Record<string, unknown> | OpenApp | OpenKind | null | undefined, key: string, fallback: unknown): unknown {
  const v = obj ? obj[key] : undefined;
  return v || fallback;
}

function appNameOf(custom: CustomApp | null, app: OpenApp | null | undefined, key: string): unknown {
  if (custom) return custom.name;
  return valueOf(app, key, '');
}

function rowOf(
  f: FormatDef,
  kind: OpenKind | null | undefined,
  choice: PrimaryChoice,
  app: OpenApp | null | undefined,
  status: string,
  customMissing: boolean,
): OpenCheckRow {
  const custom = choice.custom || null;
  return {
    id: f.id,
    group: f.group,
    kindId: valueOf(kind, 'id', f.kindId),
    exts: f.exts.slice(),
    labelZh: valueOf(kind, 'labelZh', f.id),
    labelEn: valueOf(kind, 'labelEn', f.id),
    icon: valueOf(kind, 'icon', 'file'),
    status,
    customMissing,
    builtinArchive: !!(kind && kind.id === 'archive'),
    appId: choice.primaryId,
    recommendedId: choice.recommendedId,
    alternative: choice.alternative,
    system: !!choice.system,
    custom: custom ? { type: 'custom', path: custom.path, name: custom.name } : null,
    alwaysAvailable: !!(app && app.alwaysAvailable),
    canInstall: appCanInstall(app),
    officialUrl: valueOf(app, 'officialUrl', ''),
    appNameZh: appNameOf(custom, app, 'nameZh'),
    appNameEn: appNameOf(custom, app, 'nameEn'),
    appNoteZh: valueOf(app, 'noteZh', ''),
    appNoteEn: valueOf(app, 'noteEn', ''),
  };
}

function tally(summary: { total: number; ready: number; default: number; install: number; manual: number; unknown: number }, status: string): void {
  summary.total++;
  if (status === 'ok') summary.ready++;
  else if (status === 'default') summary.default++;
  else if (status === 'install') summary.install++;
  else if (status === 'manual') summary.manual++;
  else summary.unknown++;
}

export function report(
  detected: Record<string, unknown> | null | undefined,
  deps: { kindOf?: (name: string) => OpenKind | null | undefined; appOf?: (id: string) => OpenApp | null | undefined } | null | undefined,
  preferred?: Record<string, unknown> | null,
  opts?: { missingCustom?: Record<string, unknown> } | null,
): { rows: OpenCheckRow[]; summary: { total: number; ready: number; default: number; install: number; manual: number; unknown: number } } {
  const kindOf = deps && deps.kindOf;
  const appOf = deps && deps.appOf;
  if (typeof kindOf !== 'function' || typeof appOf !== 'function') {
    throw new Error('OpenCheck.report 需要 kindOf 与 appOf');
  }
  const missingCustom = (opts && opts.missingCustom) || {};
  const rows: OpenCheckRow[] = [];
  const summary = { total: 0, ready: 0, default: 0, install: 0, manual: 0, unknown: 0 };

  for (const f of FORMATS) {
    const kind = kindOf('demo.' + f.ext);
    const choice = choosePrimary(kind, detected, appOf, preferred);
    const app = choice.primaryId ? appOf(choice.primaryId) : null;
    const kindId = kind && kind.id;
    const customMissing = !!(choice.custom && kindId && missingCustom[kindId]);
    const status = statusOf(kind, choice, app, customMissing);
    const row = rowOf(f, kind, choice, app, status, customMissing);
    row.builtinArchive = !!(kind && kind.id === 'archive');
    rows.push(row);
    tally(summary, status);
  }
  return { rows, summary };
}

export { FORMATS, GROUPS };