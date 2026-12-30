interface I18nLike {
  t: (key: string, vars?: Record<string, string | number>) => string;
  lang?: string;
  ensureZh?: () => Promise<unknown>;
  ensureLang?: (lang: string) => Promise<unknown>;
  isReady?: (lang: string) => boolean;
  setLang?: (lang: string) => string;
  detect?: () => string;
  normalize?: (lang: string) => string;
}

interface ApiLike {
  invoke: <T = unknown>(ch: string, ...args: unknown[]) => Promise<T>;
  isDesktop: boolean;
  isDev?: boolean;
  errText: (e: unknown) => string;
  on: <T = unknown>(event: string, cb: (data: T) => void) => () => void;
  getPathForFile?: (file: File) => string;
  evalExpr?: (expr: string) => { ok: boolean; value?: unknown; error?: string };
}

interface UiModal {
  close: () => void;
}

interface ClipLike {
  text?: string;
  isImage?: boolean;
  dataUrl?: string;
  imageSize?: { w: number; h: number } | null;
}

interface ClipActionDef {
  label: string;
  icon?: string;
  [key: string]: unknown;
}

interface ClipAnalysisLike {
  kind?: string;
  actions: string[];
  [key: string]: unknown;
}

interface ClipAnalyzeLike {
  ACTIONS: Record<string, ClipActionDef>;
  analyze: (clip: ClipLike) => ClipAnalysisLike;
}

interface ClipActionsLike {
  readClipboard?: () => Promise<ClipLike | null>;
  runAction: (id: string, clip: ClipLike, analysis: ClipAnalysisLike) => Promise<void> | void;
  takePendingClip?: (toolId: string, maxAgeMs?: number) => { text?: string; dataUrl?: string } | null;
}

interface UiEl extends HTMLElement {
  value: string;
  options: HTMLOptionsCollection;
  srcObject: MediaStream | null;
  set: (v: boolean) => void;
  src: string;
  checked: boolean;
  disabled: boolean;
  open: boolean;
  files: FileList;
  selectedIndex: number;
  selectionStart: number | null;
  selectionEnd: number | null;
  setSelectionRange: (start: number, end: number) => void;
  select: () => void;
  min: string;
  max: string;
  accept: string;
  multiple: boolean;
  placeholder: string;
}
interface FileListHandle {
  remove: (path: string) => Promise<void>;
  rowAt: (i: number) => UiEl;
  refresh: () => void;
  peekRow?: (i: number) => UiEl;
  add: (paths: Array<string | Record<string, unknown>>) => { added: number; dup: number };
  items: Array<{ path: string }>;
  count: number;
}
interface FilePickerHandle {
  dz: UiEl;
  el: UiEl;
  paths: string[];
  count: number;
  list: FileListHandle;
  setLocked: (v: boolean) => void;
  sortBy: (fn: (a: { path: string; name?: string }, b: { path: string; name?: string }) => number) => void;
  move: (i: number, delta: number) => boolean;
  clear: () => void;
  add: (paths: string[]) => unknown;
  setPaths?: (paths: string[]) => void;
  getFiles?: () => Promise<string[]>;
}
interface ProgressHandle {
  el: UiEl;
  hide: () => void;
  show: () => void;
  set: (pct: number) => void;
}
interface StatusLike {
  is: (el: UiEl, ...states: string[]) => boolean;
  isRunning: (el: UiEl) => boolean;
  isFinished: (el: UiEl) => boolean;
  get: (el: UiEl) => string;
  set: (el: UiEl, state: string, text?: string) => void;
  clear: (el: UiEl) => void;
}
interface MediaSharedLike {
  IMG_EXT: string[];
  isImgPath: (p: string) => boolean;
  IMG_FILTER: { name: string; extensions: string[] };
  loadImg: (path: string, blob?: Blob | null) => Promise<HTMLImageElement>;
  imgDataUrl: (path: string, b64: string) => string;
  [key: string]: unknown;
}
type UiChild = unknown;

interface UiFactory {
  lineChart: (canvas: UiEl, opts?: { max?: number | null }) => { draw: (samples: number[], opts?: { max?: number }) => void };
  convertLayout?: (opts: Record<string, unknown>, io?: unknown) => PaneResult;
  div: (cls?: string, ...children: UiChild[]) => UiEl;
  h: (tag: string, attrs?: Record<string, unknown> | null, ...children: UiChild[]) => UiEl;
  filePicker: (opts?: Record<string, unknown>) => FilePickerHandle;
  progressEl: () => ProgressHandle;
  dropzone: (...args: unknown[]) => UiEl;
  fileList: (opts?: Record<string, unknown>) => FileListHandle;
  confirmBox: (opts: Record<string, unknown>) => Promise<boolean>;
  alertBox: (msg: string, title?: string) => Promise<void>;
  debounce: (fn: (...args: unknown[]) => void, ms: number) => (...args: unknown[]) => void;
  loadingBlock: (...args: unknown[]) => HTMLElement;
  switchEl: (checked: boolean, onChange: (v: boolean) => void, label?: string) => UiEl;
  btn: (label: string, cls?: string, fn?: ((ev?: MouseEvent) => void) | null, iconName?: string | null) => HTMLButtonElement;
  icon: (name: string, cls?: string | Record<string, unknown>) => HTMLElement;
  focusable: (el: UiEl) => void;
  iconLg: (name: string) => HTMLElement;
  toast: (msg: string, type?: string, ms?: number) => void;
  renderTable: (opts: unknown) => HTMLElement;
  escapeHtml: (s: string) => string;
  placeholder: (...args: unknown[]) => HTMLElement;
  isEnterCommit?: (ev: KeyboardEvent) => boolean;
  focusToolInput?: (page: HTMLElement, toolId: string) => void;
  resetShellForRebuild?: () => void;
  guard: <F extends (...args: never[]) => unknown>(fn: F, opts?: Record<string, unknown>) => (...args: Parameters<F>) => Promise<unknown>;
  copyText: (s: string) => void;
  fmtNum: (n: number) => string;
  pad2: (n: number) => string;
  fieldRow: (label: unknown, control: HTMLElement, hint?: unknown) => HTMLElement;
  fmtBytes: (n: number) => string;
  fmtDate: (ms: number | string, withTime?: boolean) => string;
  fmtTime: (ms: number) => string;
  modal: (opts: { title: string; width?: number; body: HTMLElement; foot?: HTMLElement[]; onClose?: () => void }) => UiModal;
  promptBox: (opts: Record<string, unknown>) => Promise<string | null>;
  nextId: (prefix?: string) => string;
  makeButtonLike: (el: HTMLElement, label: string) => void;
  kvGrid: (rows: Array<[unknown, unknown]>) => HTMLElement;
  expandDroppedPaths: (paths: string[]) => Promise<{ files?: string[]; dirs?: number; truncated?: boolean } | null>;
  expandNotice: (expanded: { files?: string[]; dirs?: number; truncated?: boolean }) => string;
}

interface RegistryToolLike {
  id: string;
  name?: string;
  desc?: string;
  icon?: string;
  [key: string]: unknown;
}

interface RegistryLike {
  get: (id: string) => RegistryToolLike | undefined;
  register: (def: ToolDefLike) => void;
  toolName?: (t: RegistryToolLike | undefined) => string;
  toolDesc?: (t: RegistryToolLike | undefined) => string;
  [key: string]: unknown;
}

interface ToolDefLike {
  id: string;
  name: string;
  nameEn?: string;
  module?: string;
  icon?: string;
  i18n?: boolean;
  desc?: string;
  descEn?: string;
  keywords?: string[];
  render: (page: HTMLElement) => void;
  [key: string]: unknown;
}

interface PendingDrop {
  toolId?: string;
  paths: string[];
  exts: string[];
  at: number;
}

interface DropRouteResult {
  candidates: string[];
  exts: string[];
  byExt: Record<string, string[]>;
}

interface DropRouteLike {
  route: (paths: string[]) => DropRouteResult;
}

interface SuperDropLike {
  open: (paths: string | string[], opts?: { onToolbox?: () => void }) => Promise<boolean | undefined>;
  close: () => void;
}

interface ChannelsLike {
  CHANNELS: Record<string, Record<string, string>>;
}

interface AppDirectSpecLike {
  version: string;
  url: string;
  sha256: string;
  size: number;
  fileName: string;
  interactive?: boolean;
}

interface AppCatalogEntryLike {
  nameZh: string;
  nameEn: string;
  noteZh: string;
  noteEn: string;
  sizeZh: string;
  sizeEn: string;
  wingetId?: string | null;
  officialUrl?: string;
  discontinued?: boolean;
  direct?: AppDirectSpecLike;
}

interface AppCatalogLike {
  get: (id: string) => AppCatalogEntryLike | null;
  all: () => string[];
  installModeOf?: (id: string) => string | null;
  licenseOf?: (id: string, lang?: string) => string;
  riskOf?: (id: string, lang?: string) => string;
  directOf?: (id: string) => AppDirectSpecLike | null;
  nameOf?: (id: string, lang?: string) => string;
}

interface AppGroupLike {
  id: string;
  zh: string;
  en: string;
  icon: string;
  descZh: string;
  descEn: string;
  apps: string[];
}

interface AppGroupsLike {
  GROUPS: AppGroupLike[];
}

interface SettingsPanelLike {
  redrawSection?: () => boolean;
  installCatalogApp: (
    appId: string,
    stateEl: HTMLElement,
    buttonEl: HTMLButtonElement,
    onInstalled?: () => void
  ) => Promise<void>;
}

interface IntentEntryLike {
  appId?: string;
  guideId?: string;
  reasonZh: string;
  reasonEn: string;
}

interface IntentLike {
  id: string;
  titleZh: string;
  titleEn: string;
  warningZh?: string;
  warningEn?: string;
  aliases?: string[];
  entries: IntentEntryLike[];
}

interface IntentGuideLike {
  id: string;
  nameZh: string;
  nameEn: string;
  url: string;
  reqZh: string;
  reqEn: string;
  kind: string;
}

interface IntentCatalogLike {
  get: (id: string) => IntentLike | null;
  guideOf: (id: string) => IntentGuideLike | null;
  search?: (query: string, limit?: number) => unknown[];
  hasSharedExactAlias?: (matches: unknown[], query: string) => boolean;
}

interface AppLibraryCardOptions {
  compact?: boolean;
  query?: string;
  noHeading?: boolean;
  onApp?: (appId: string, intentId: string) => void;
  onGuide?: (guideId: string) => void;
}

interface PendingLibraryTarget {
  appId?: string;
  intentId?: string;
  query?: string;
}

interface AppLibraryUiLike {
  focusApp?: (appId: string, intentId?: string) => void;
  focusSearch?: (query: string) => void;
  consumePending?: () => PendingLibraryTarget | null;
}

interface PresetItem { name: string; values: Record<string, unknown>; [key: string]: unknown }
interface PresetsLike {
  MAX_PRESETS: number;
  sanitizeList: (raw: unknown, fields: string[]) => PresetItem[];
  upsert: (list: PresetItem[], name: string, values: Record<string, unknown>, fields: string[]) => { list: PresetItem[]; error?: string };
  valuesToApply: (item: PresetItem, fields: string[]) => Record<string, unknown>;
  remove: (list: PresetItem[], name: string) => PresetItem[];
}

interface OcrResultLike { data: { text?: string; confidence?: number } }
interface OcrWorkerLike { recognize: (img: string | Blob | HTMLImageElement) => Promise<OcrResultLike>; terminate: () => unknown }
interface TesseractLike { createWorker: (lang: string, oem: number, opts?: Record<string, unknown>) => Promise<OcrWorkerLike> }
interface OcrPendingLike { drop: (del: boolean) => void; consume: (delay: number) => void }
interface OcrGuardLike { DEFAULT_TIMEOUT_MS: number; withTimeout: <T>(p: Promise<T>, ms: number) => Promise<T>; failReason: (e: unknown) => string; createPending: (opts: Record<string, unknown>) => OcrPendingLike }
interface MarkedLike { parse: (s: string) => string }
interface DOMPurifyLike { sanitize: (s: string) => string }
interface SafeNameLike { fromTitle: (raw: unknown, ext: string) => string }
interface YamlCodecLike { parse: (text: string) => unknown; stringify: (obj: unknown, indent?: number) => string }
interface TomlCodecLike { parse: (text: string) => unknown; stringify: (obj: unknown) => string }
interface JsonPathLike { query: (obj: unknown, expr: string) => unknown[] }
interface RegexMatch { i?: number; s: string; groups?: unknown[] }
interface RegexRunResult { ok: boolean; matches?: RegexMatch[]; truncated?: boolean; timeout?: boolean; err?: string }
interface RegexReplaceResult { timeout?: boolean; ok?: boolean; err?: string; text?: string }
interface RegexWorkerLike { audit: (p: string) => string[]; run: (p: string, flags: string, text: string, opts: { max: number; timeoutMs: number }) => Promise<RegexRunResult>; replace: (p: string, flags: string, text: string, repl: string, opts: { timeoutMs: number }) => Promise<RegexReplaceResult> }
interface TextStats { chars: number; noSpace: number; lines: number; paras: number; cn: number; en: number; nums: number; words: number; top: Array<[string, number]> }
interface TextToolsPureLike { applyLineOp: (op: string, lines: string[]) => string[]; addAffix: (lines: string[], prefix: string, suffix: string) => string[]; decodeJoinText: (raw: string) => string; joinLines: (lines: string[], joinText: string) => string[]; decodeSplitSep: (raw: string) => string; splitLinesBySep: (lines: string[], sep: string) => string[]; countTextStats: (text: string) => TextStats; applyCaseOp: (op: string, s: string) => string }
interface CsvTableLike { parseRows: (text: string, sep: string) => string[][]; formatRows: (rows: unknown[][], sep: string) => string; rowsToObjectsDetailed: (rows: string[][]) => { rows: Array<Record<string, string>>; renamed: Array<{ from: string; to: string }> } }
interface OpenCCConverter { (text: string): string; _mode?: string }
interface OpenCCLike { Converter: (opts: { from: string; to: string }) => OpenCCConverter }

interface ColorUtilsLike {
  clampByte(n: unknown): number;
  hexToRgb(hex: unknown): [number, number, number];
  rgbToHex(r: unknown, g: unknown, b: unknown): string;
  rgbToHsl(r: number, g: number, b: number): [number, number, number];
  hslToRgb(h: unknown, s: unknown, l: unknown): [number, number, number];
  rgbToHsv(r: number, g: number, b: number): [number, number, number];
  hsvToRgb(h: unknown, s: unknown, v: unknown): [number, number, number];
  rgbToCmyk(r: unknown, g: unknown, b: unknown): [number, number, number, number];
  cmykToRgb(c: unknown, m: unknown, y: unknown, k: unknown): [number, number, number];
  relativeLuminance(r: number, g: number, b: number): number;
  contrastRatio(a: number[], b: number[]): number;
  wcagLevels(ratio: number): { aaLarge: boolean; aaNormal: boolean; aaaLarge: boolean; aaaNormal: boolean };
  palette(baseRgb: number[]): Array<{ name: string; hex: string; rgb: number[] }>;
  simulateColorBlind(rgb: number[], type: string): [number, number, number];
  COLOR_BLIND_TYPES: string[];
}
interface PdfPageLike {
  getSize(): { width: number; height: number };
  drawText(text: string, opts: Record<string, unknown>): void;
  getTextContent(): Promise<{ items: Array<{ str?: string; hasEOL?: boolean }> }>;
}
interface PdfFontLike {
  widthOfTextAtSize(text: string, size: number): number;
  heightAtSize(size: number, opts?: Record<string, unknown>): number;
}
interface PdfDocLike {
  isEncrypted?: boolean;
  setTitle(title: string): void;
  setAuthor(author: string): void;
  setSubject(subject: string): void;
  setKeywords(keywords: string[]): void;
  setProducer(producer: string): void;
  setCreator(creator: string): void;
  getPages(): PdfPageLike[];
  embedFont(font: unknown): Promise<PdfFontLike>;
  save(opts?: Record<string, unknown>): Promise<Uint8Array>;
}
interface PDFLibLike {
  PDFDocument: { load(data: unknown, opts?: Record<string, unknown>): Promise<PdfDocLike>; create?: () => PdfDocLike };
  StandardFonts: Record<string, string>;
  rgb: (...args: number[]) => unknown;
  degrees: (n: number) => unknown;
}
interface PdfJsDocLike {
  numPages: number;
  getPage(n: number): Promise<PdfPageLike>;
  destroy(): Promise<void>;
}
interface PdfjsLibLike {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument(opts: Record<string, unknown>): { promise: Promise<PdfJsDocLike> };
}
declare const DOMPurify: DOMPurifyLike;

interface AppBootCapInfo { name?: string; desc?: string; enabled?: boolean }
interface AppBootToolDanger { enabled?: boolean; caps?: string[] }
interface AppBootDanger { enabled: string[]; info: Record<string, AppBootCapInfo>; toolCaps: Record<string, AppBootToolDanger> }
interface AppBootUser { favorites: string[]; recents: string[]; hotkeys: Record<string, unknown>; toolOrder: Record<string, unknown> }
interface AppBootHooks { keepAlive?: (v: unknown) => void; user?: (u: AppBootUser) => void; recentsPinned?: (l: string[]) => void; danger?: (d: AppBootDanger) => void }
interface AppBootApplyLike {
  userData: (fav: unknown, rec: unknown, hotkeys: unknown, toolOrder: unknown) => AppBootUser;
  snapshot: (snap: unknown, hooks?: AppBootHooks | null) => boolean;
  danger: (payload: unknown) => AppBootDanger;
}
interface AppViewsLike {
  create: (deps: Record<string, unknown>) => {
    searchResultRow: (t: RegistryToolLike, q: string) => HTMLElement;
    changeTheme: (mode: string, origin?: { x: number; y: number }) => Promise<void>;
    renderBreadcrumb: () => void;
    renderHome: (page: HTMLElement) => void;
    consumePendingClip: (page: HTMLElement, toolId: string) => void;
  };
}
interface AppTabDragDeps extends Record<string, unknown> { onBound: (fn: (el: HTMLElement) => (() => void) | null) => void }
interface AppExtrasLike {
  mountTitlebar: (host: HTMLElement) => void;
  mountJobIndicatorHost: (host: HTMLElement) => void;
  createTabDrag: (deps: AppTabDragDeps) => () => void;
  whenLazy: (name: string, fn: () => void) => Promise<unknown>;
  createPostBoot: (deps: { onDropOps?: () => boolean | void; onDragSort?: () => void }) => { schedule: () => void };
  bindDropOps: () => boolean;
  init: (deps: { Prefs?: unknown; invoke?: unknown; Channels?: unknown }) => void;
  ensureLangReady: (lang: string) => Promise<unknown>;
  applyLangWhenReady: (lang: string, fn: () => void) => void;
  bindUpdateAvailable: (deps: Record<string, unknown>) => void;
  installNumberWheelGuard: () => void;
}
interface AppPrefsSpecLike { SPECS: Record<string, { def: unknown }>; normalize: (key: string, raw: unknown) => unknown }
interface AppHotkeyLike { matches: (e: KeyboardEvent, combo: string) => boolean }
interface AppTabKeysLike { bind: (tab: HTMLElement, bar: HTMLElement, active: boolean, onSelect: (id: string) => void, onClose: () => void) => void }
interface AppCmdPaletteLike { toggle: () => void }
interface AppPerfMetricsLike { mark: (name: string) => void }
interface AppCardMenuLike { load: () => Promise<unknown>; decorate: (card: HTMLElement, t: RegistryToolLike) => void }
interface AppCardGridLike { orderedTools: (opts: Record<string, unknown>) => RegistryToolLike[]; attach: (opts: Record<string, unknown>) => unknown }
interface AppKeepAlivePolicyLike { shouldKeepAlive: (v: unknown) => boolean; clampLimit: (v: unknown, opts: Record<string, number>) => number; oldestKey: (m: Map<string, { stamp: number }>) => string | null }
interface AppCardDragLike { attach: (grid: Element | null, opts: Record<string, unknown>) => unknown }
interface AppToolLoaderLike { ensure: (file: string) => Promise<unknown> }
interface AppFavBatchLike { decorateCard: (card: HTMLElement, t: RegistryToolLike, tn: (t: RegistryToolLike) => string, mode: unknown) => HTMLElement; renderFavPage: (page: HTMLElement, opts: Record<string, unknown>) => void }
interface AppPageHotkeysLike { register: (toolId: string, keys: unknown[]) => void; handleKey: (e: KeyboardEvent) => boolean; clear: () => void }
interface AppSearchHighlightLike { highlightHit: (text: string, q: string, esc: unknown) => string }
interface AppLazyLibLike {
  ensure: (name: string) => Promise<unknown>;
  GROUPS?: Record<string, string[]>;
  attachPreload?: (el: HTMLElement, tool: unknown, delay?: number) => void;
  scheduleIdleFor: (isStandalone: boolean, favorites: string[], recents: string[], R: unknown) => void;
  bindSettings: (buildCtx: () => unknown, aliveView?: () => boolean) => {
    ensure: () => Promise<SettingsPanelLike>;
    render: (page: HTMLElement, onFail: (e: unknown) => void) => void;
    open: (section: string, capId: string | null | undefined, onFail: (e: unknown) => void) => void;
  };
  renderFavPage: (page: HTMLElement, opts: Record<string, unknown>) => void;
}

interface Window {
  ColorUtils: ColorUtilsLike;
  PDFLib?: unknown;
  pdfjsLib?: unknown;
  Presets?: PresetsLike;
  i18n?: I18nLike;
  AppCatalog?: AppCatalogLike;
  AppGroups?: AppGroupsLike;
  AppSettings?: SettingsPanelLike | null;
  SettingsPanel?: SettingsPanelLike | null;
  IntentCatalog?: IntentCatalogLike;
  AppLibraryUI?: AppLibraryUiLike;
  IntentUI?: {
    buildIntentCard: (intent: IntentLike, opts?: AppLibraryCardOptions) => HTMLElement;
    renderMatches: (container: HTMLElement | null, matches: unknown[], opts?: AppLibraryCardOptions) => number;
    openApp: (appId: string, intentId?: string) => void;
    openSearch: (query: string) => void;
    openGuide: (guideId: string) => void;
    consumePending: () => PendingLibraryTarget | null;
    setPendingForTest: (target: PendingLibraryTarget | null) => void;
    appMeta: (appId: string) => { name: string; note: string; size: string; license: string; installLabel: string; app: AppCatalogEntryLike } | null;
    nameOfIntent: (intentId: string) => string;
    L: (zh: string, en: string) => string;
  };
  TOOL_MANIFEST?: unknown[];
  Pinyin?: { toInitialKey: (s: string) => string; initialOf?: ((s: string) => string) | null };
  Registry: RegistryLike;
  Status: StatusLike;
  MediaShared: MediaSharedLike;
  PageLifecycle: { create: (name: string, opts: Record<string, unknown>) => { enter: () => void; leave: () => void } };
  PageHotkeys?: AppPageHotkeysLike;
  __renderingTool?: string;
  OpJournal?: unknown;
  OpJournalCore?: unknown;
  CronExpr?: unknown;
  SubnetCalc?: unknown;
  ArchiveTools?: unknown;
  JwtDebug?: JwtDebugLike;
  DiagReport?: { buildReport: (input: Record<string, unknown>) => string };
  ExifLib?: { parseExif: (buf: Uint8Array) => Record<string, string> | null };
  __heheTest?: Record<string, unknown>;
  __drawn?: boolean;
  iconSvgLg?: (name: string) => string;
  PdfPages?: { parseRange: (text: string, max: number) => number[] };
  LayoutCalc?: { LAYOUTS: Record<string, { label: string; slots: number[][] | null }>; computeLayout: (kind: string, area: { x: number; y: number; width: number; height: number }, count: number, gap?: number | null) => Array<{ x: number; y: number; width: number; height: number }>; LAYOUT_CS: string; layoutPreviewSvg: (kind: string, w?: number, h?: number, n?: number) => string };
  Vendor?: { ensure: (name: string) => Promise<unknown> };
  Tesseract?: TesseractLike;
  OcrGuard: OcrGuardLike;
  marked?: MarkedLike;
  DOMPurify?: DOMPurifyLike;
  SafeName?: SafeNameLike;
  YamlCodec?: YamlCodecLike;
  TomlCodec?: TomlCodecLike;
  JsonPath?: JsonPathLike;
  RegexWorker?: RegexWorkerLike;
  TextToolsPure?: TextToolsPureLike;
  CsvTable: CsvTableLike;
  OpenCC?: OpenCCLike;
  __heheOcrConsume?: (() => void) | null;
  __ocrPendingPath?: string | null;
  jsQR?: (data: Uint8ClampedArray, width: number, height: number) => { data?: string } | null;
  SuperDropPrefs?: { KEY?: string; normalize?: (raw: unknown) => Record<string, Record<string, unknown>> };
  FileKind?: { kindOf: (name: string) => { id?: string; risk?: string | null } | null };
  OpenCheck?: {
    GROUPS: string[];
    report: (detected: Record<string, unknown> | null | undefined, deps: { kindOf: (name: string) => unknown; appOf: (id: string) => unknown }, preferred: Record<string, Record<string, unknown>>, opts?: { missingCustom?: Record<string, boolean> }) => OpenCheckReport;
  };
  Canvas2d: { get: (c: HTMLCanvasElement | UiEl) => CanvasRenderingContext2D };
  ImgPick?: { decideOutcome: (o: Record<string, unknown>) => { useOriginal?: boolean; alreadyFits?: boolean; reason?: string } };
  PathText: { dirname: (p: string) => string; basename?: (p: string) => string; join?: (...p: string[]) => string };
  SysFormat: { fmtBoot: (v: unknown, fmtDate: (ms: number) => string) => string };
  CardMenu?: AppCardMenuLike | null;
  CardLayout?: Record<string, unknown>;
  CardGrid?: AppCardGridLike | null;
  toolVisible?: (t: RegistryToolLike) => boolean;
  KeepAlivePolicy?: AppKeepAlivePolicyLike | null;
  UiFiles?: Record<string, unknown>;
  SuperDropParts?: Record<string, unknown>;
  FavBatch?: Record<string, unknown>;
  FavBatchUI?: AppFavBatchLike;
  PageLifecycle?: Record<string, unknown>;
  RunToken?: Record<string, unknown>;
  DropRoute?: DropRouteLike;
  SuperDrop?: SuperDropLike;
  ClipAnalyze?: ClipAnalyzeLike;
  ClipActions?: ClipActionsLike;
  TN?: (tool: RegistryToolLike) => string;
  InputHub?: { open: () => void; close: () => void; pushResult: (item: string | Record<string, unknown>) => boolean; mount: (host: HTMLElement | null) => void };
  DropOpen?: { bind: () => void; takePending: (toolId: string, maxAge?: number) => { paths: string[]; exts: string[] } | null; showPicker: (paths: string[], r: DropRouteResult) => UiModal | undefined; openWithTool: (toolId: string, paths: string[], routeInfo: DropRouteResult) => void };
  TsSniff?: { sniffPath: (invoke: unknown, ch: string, path: string) => Promise<string> };
  JobPrefix?: { subscribe: (prefix: string, cb: (d: { data?: string; id?: string; [key: string]: unknown }) => void, opts?: { claimId?: string; filter?: (d: { data?: string; id?: string; [key: string]: unknown }) => boolean }) => (opts?: { retire?: boolean }) => void; belongsTo: (id: string, prefix: string) => boolean };
  registerPageLifecycle?: (name: string, handlers: { onLeave?: () => void; onEnter?: () => void }) => { enter?: () => void; leave?: () => void; beginRun?: () => { stale: () => boolean } | null } | null;
  shouldKillJob?: (id: string | null) => boolean;
  __pendingDrop?: PendingDrop | null;
  __dropOpenBound?: boolean;
  api: ApiLike;
  ui: UiFactory;
  Channels: ChannelsLike;
  App: {
    onCleanup: (fn: () => void) => void;
    onEnter?: (fn: (toolId: string) => void) => void;
    ensureSettings?: () => Promise<SettingsPanelLike>;
    dropKeptPage?: (name: string) => void;
    openTool: (toolId: string) => void;
  };
  RecentDirs?: {
    dirname?: (p: string) => string;
  };
  JobQueue?: {
    fmtElapsed: (sec: number, lang?: string) => string;
    summarize: (items: JobIndicatorItem[]) => JobIndicatorSummary;
  };
  JobProgress?: {
    idOf: (d: unknown) => string | null;
    percentOf: (d: unknown) => number | null;
  };
  Prefs?: {
    get: (key: string) => unknown;
    set?: (key: string, raw: unknown) => Promise<unknown>;
    applyFromStore?: (saved: Record<string, unknown> | null | undefined) => void;
    load?: () => Promise<void>;
  };
  NetError?: { text: (e: unknown) => string };
  Sensitive?: { pickExpired: <T>(history: T[], opts: { ttlMinutes: number; now: number }) => { keep: T[]; drop: T[] }; isSensitive: (text: string) => boolean; inspect: (text: string) => { why?: string }; [key: string]: unknown };
  ChunkRender?: { render: (opts: Record<string, unknown>) => void };
  TimeStamp?: {
    localStampDash: () => string;
    localStampCompact: () => string;
    [key: string]: unknown;
  };
  ToolParams?: {
    remember: (toolId: string, page: HTMLElement) => void;
  };
  ResultActions?: {
    success: (page: HTMLElement, opts?: ResultActionOptions) => HTMLElement | null;
    failure: (page: HTMLElement, opts?: ResultActionOptions) => HTMLElement | null;
    batch: (page: HTMLElement, opts?: ResultActionOptions & { skip?: boolean; done?: number }) => HTMLElement | null;
    outcome: (page: HTMLElement, opts?: ResultActionOptions) => HTMLElement | null;
    remove: (page: HTMLElement | null) => void;
    outputDirOf: (opts: ResultActionOptions, outputs: string[]) => string;
  };
  JobIndicator?: {
    mount: (host: HTMLElement | null) => void;
    refresh: () => Promise<void>;
    POLL_IDLE_MS: number;
    POLL_BUSY_MS: number;
  };
}

declare function TT(group: string, zh: string, vars?: Record<string, string | number>): string;

interface JobIndicatorItem {
  id: string;
  label?: string;
  tier?: string;
  progress?: number | null;
  elapsedSec?: number;
  startedAt?: number;
}

interface JobIndicatorSummary {
  count: number;
  items?: JobIndicatorItem[];
  summary: string;
}

interface ResultActionOptions {
  outputs?: string[];
  outputDir?: string;
  outputIsDir?: boolean;
  error?: unknown;
  onAgain?: () => void;
  onRetry?: () => void;
}

declare const h: UiFactory['h'];
declare const div: UiFactory['div'];
declare const btn: UiFactory['btn'];
declare const icon: UiFactory['icon'];
declare const iconLg: (name: string) => HTMLElement;
declare const toast: UiFactory['toast'];
declare const fmtBytes: (n: number) => string;
declare const copyText: (s: string) => void;
declare const switchEl: (checked: boolean, onChange: (v: boolean) => void, label?: string) => UiEl;
declare const confirmBox: (opts: Record<string, unknown>) => Promise<boolean>;
declare const dropzone: (...args: unknown[]) => UiEl;
declare const fileList: (opts?: Record<string, unknown>) => FileListHandle;
declare const filePicker: (opts?: Record<string, unknown>) => FilePickerHandle;
declare const progressEl: () => ProgressHandle;
declare const kvGrid: (rows: unknown[][]) => HTMLElement;
declare const makeButtonLike: (el: HTMLElement, label: string) => void;
declare const focusable: (el: HTMLElement) => void;
declare const escapeHtml: (s: string) => string;
declare const debounce: (fn: (...args: unknown[]) => void, ms: number) => (...args: unknown[]) => void;
declare const loadingBlock: (...args: unknown[]) => HTMLElement;
declare const fieldRow: (...args: unknown[]) => HTMLElement;
declare const placeholder: (...args: unknown[]) => HTMLElement;
declare const modal: UiFactory['modal'];
declare const alertBox: (msg: string, title?: string) => Promise<void>;
declare const promptBox: (opts: Record<string, unknown>) => Promise<string | null>;
declare const fmtNum: (n: number) => string;
declare const fmtTime: (sec: number) => string;
declare const fmtDate: (ms: number | string, withTime?: boolean) => string;
declare const pad2: (n: number) => string;
declare const nextId: (prefix?: string) => string;
declare const renderTable: (...args: unknown[]) => HTMLElement;

interface Window {
  LazyLib?: AppLazyLibLike;
  TabDrag?: { create: (opts: Record<string, unknown>) => { attachTabDragDelegation: unknown } };
  TabOrder?: unknown;
  PasteDrop: { attach: (host: HTMLElement, opts: Record<string, unknown>) => void; consumePending: (el: Element, toolId: string) => void };
  A11yEnhance?: ((page: HTMLElement) => void) | null;
  UiTable?: Record<string, unknown>;
  __clipPaused?: boolean;
  AppExtras?: AppExtrasLike | null;
  ToolLoader?: AppToolLoaderLike;
  HolidayBanner?: unknown;
  Onboarding?: unknown;
  PageHotkeys?: AppPageHotkeysLike;
}

interface Window {
  __pendingClip?: { toolId?: string; kind?: string; text?: string; dataUrl?: string; raw?: unknown; at?: number } | null;
  __clipActionsBound?: boolean;
}

interface JwtDebugParsed { header: Record<string, unknown>; payload: Record<string, unknown> }
interface JwtClaims { nowSec: number; exp: number | null; nbf: number | null; iat: number | null; status: string }
interface JwtVerifyResult { ok: boolean; alg?: string; reason?: string; message?: string }
interface JwtDebugLike {
  parse: (raw: string) => JwtDebugParsed;
  inspectClaims: (payload: Record<string, unknown>) => JwtClaims;
  verify: (token: string, key: string) => Promise<JwtVerifyResult>;
  b64urlEncode: (bytes: Uint8Array) => string;
}
declare const App: Window['App'];

interface TextCodecPureLike {
  decodeBase64ToText: (text: string) => string;
  encodeBase64Text: (text: string) => string;
  base64ErrorHint: (e: unknown, t: (zh: string, vars?: Record<string, string | number>) => string) => string;
  decodeUrlText: (t: string) => string;
  encodeUrlText: (t: string, full: boolean) => string;
  urlErrorHint: (e: unknown, t: (zh: string, vars?: Record<string, string | number>) => string) => string;
  decodeUnicode: (t: string) => string;
  encodeUnicode: (t: string) => string;
  escapeHtml: (t: string) => string;
  parseHexBytes: (t: string) => Uint8Array;
  hexDecodeToText: (t: string) => string;
  encodeHexText: (t: string, sep: string, prefixX: boolean) => string;
  bytesToUtf8Strict: (b: Uint8Array) => string;
  decodeErrHint: (e: unknown, t: (zh: string, vars?: Record<string, string | number>) => string) => string;
}

interface OpenCheckRow {
  id: string;
  group: string;
  kindId: string;
  exts: string[];
  labelZh: string;
  labelEn: string;
  icon: string;
  status: string;
  customMissing: boolean;
  builtinArchive: boolean;
  appId?: string;
  alternative?: boolean;
  alwaysAvailable?: boolean;
  officialUrl?: string;
  appNameZh?: string;
  appNameEn?: string;
  appNoteZh?: string;
  appNoteEn?: string;
}
interface OpenCheckReport {
  rows: OpenCheckRow[];
  summary: { total: number; ready: number; default: number; install: number; manual: number; unknown: number };
}

interface Window {
  AppViews?: AppViewsLike;
  BootApply: AppBootApplyLike;
  CardDrag?: AppCardDragLike;
  CmdPalette?: AppCmdPaletteLike;
  Hotkey?: AppHotkeyLike;
  TabKeys: AppTabKeysLike;
  PerfMetrics?: AppPerfMetricsLike;
  PrefsSpec?: AppPrefsSpecLike;
  SearchHighlight: AppSearchHighlightLike;
  __recRegion?: unknown;
  isEnterCommit: (ev: KeyboardEvent | null | undefined) => boolean;
  hehe?: { invoke: (channel: string, payload?: unknown) => Promise<unknown>; isDev?: boolean; bootSnapshot?: () => Promise<unknown> };
  accentPrimary?: () => string;
  __snipTest?: Record<string, unknown>;
}

interface ToolI18nChunkRoot {
  ToolI18n: {
    define: (domain: string, dict: Record<string, string>) => boolean;
  };
}

declare const module: { exports?: unknown } | undefined;
