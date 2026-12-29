/* 渲染层全局对象的类型补充。
 *
 * js/ 下的脚本是浏览器 <script> 加载的 IIFE，不是 ES module：它们通过
 * window.api / window.ui / window.Channels 等共享能力。tsc 的 DOM lib
 * 不知道这些自定义属性，会把每一次访问都报成 TS2339；类型棘轮就会把
 * 「新增一个正常使用全局能力的页面」误判成新增错误。
 *
 * 这里只声明实际存在的桥接对象，不用 `[key: string]: any` 一把抓，
 * 这样拼错属性名仍然能暴露出来。
 */
/* 辅助窗口是独立的 HTML 页面，同一个 id 在不同页面里类型固定。
 * 这些重载只补 tsc 的静态窄化，不改变运行时的 getElementById。 */
interface Document {
  getElementById(elementId: 'c'): HTMLCanvasElement;
  getElementById(elementId: 'pic'): HTMLImageElement;
  getElementById(elementId: 'textInput'): HTMLTextAreaElement;
  getElementById(elementId: 'bar'): HTMLElement;
  getElementById(elementId: 'stage'): HTMLElement;
  getElementById(elementId: 'tip'): HTMLElement;
  getElementById(elementId: 'sizeTip'): HTMLElement;
  getElementById(elementId: 'hint'): HTMLElement;
}

/* IPC 桥（preload.js 通过 contextBridge 暴露为 window.hehe）。
 * 只声明渲染层实际会调用到的成员，不用 `[key: string]: any` 一把抓。 */
interface HeheBridge {
  invoke(channel: string, ...args: any[]): Promise<any>;
  on(event: string, cb: (data: any) => void): () => void;
  getPathForFile(file: File): string;
  platform: string;
  isDev: boolean;
  evalExpr(expr: string): { ok: boolean; value?: any; error?: string };
  versions: { electron: string; node: string; chrome: string };
}

/* window.App 的公开面（js/app.js 末尾挂载）。工具页只通过这些方法
 * 参与页面生命周期，不直接改 app.js 内部状态。 */
interface AppBridge {
  openTool(id: string): void;
  showView(view: any): void;
  toggleFavorite(id: string): void;
  setStatus(text: string): void;
  state: any;
  refresh(): void;
  onCleanup(fn: () => void): void;
  onEnter(fn: () => void): void;
  dropKeptPage(toolId: string): boolean;
  applyLang(lang: string): string;
  openSettings(section?: string, capId?: string | null): void;
  ensureSettings(): Promise<any>;
  toggleTheme(): Promise<void>;
  toggleLang(): Promise<void>;
}

declare function accentPrimary(): string;

interface Window {
  api: any;
  hehe: HeheBridge;
  App: AppBridge;
  ui: any;
  UiFormat: any;
  Canvas2d: { get(canvas: any): any };
  TsSniff: any;
  UiTable: any;
  SearchHighlight: any;
  SysFormat: any;
  SettingsFormat: any;
  FileToolsUtil: any;
  i18n: any;
  Channels: any;
  Registry: any;
  TOOL_MANIFEST: any[];
  ToolLoader: any;
  LazyLib: any;
  FavBatchUI: any;
  AppCatalog: any;
  OpenCheck: any;
  FileKind: any;
  /* 全局拖拽路由（js/drop-open.js）：压缩工具页要在两个入口之间分流
   * 待处理文件，需要直接调用它暴露的 takePending。 */
  DropOpen: any;
  /* 压缩包工具（js/tools/archive-tools.js）：ZIP 页与 7z 页共用的拖拽分流器。 */
  ArchiveTools: any;
  OpJournal: any;
  OpJournalCore: any;
  SuperDrop: any;
  pdfjsLib: any;
  /* 启动快照清洗（js/boot-apply.js）：app.js 只通过它写回状态。 */
  BootApply: any;
  /* 偏好缓存（app.js 内定义）：启动快照落地与广播对齐都用。 */
  Prefs: any;
  /* 卡片右键菜单（lib/card-menu.js）：启动快照直接替换隐藏列表。 */
  CardMenu: any;
  /* 任务指示器（js/job-indicator.js）：app.js 只调用它的公开方法。 */
  JobIndicator: any;
  /* 任务进度归一（lib/job-progress.js）：主窗与独立窗的指示器共用。 */
  JobProgress: any;
  /* 分批渲染长列表（lib/chunk-render.js）：文件列表与剪贴板历史共用。 */
  ChunkRender: any;
  /* 输入 / 结果中转站（js/input-hub.js）：app.js 只负责挂载入口。 */
  InputHub: any;
  /* 顶栏扩展（js/app-extras.js）：任务中心/中转站挂载、轻量模式、剪贴板暂停。 */
  AppExtras: any;
  /* 设置页扩展（lib/settings-extra.js）：启动性能卡、环境体检、数据分区。 */
  SettingsExtra: any;
  /* 词典数据（js/i18n-dict.js）与拆分出的视图/拖拽模块（R319）。 */
  I18N_DICT: any;
  PerfMetrics: { mark(name: string): void; snapshot(): any };
  TabDrag: any;
  AppViews: any;
  /* 参数记忆、统一结果操作条与最近目录记忆（js/tool-params.js / result-actions.js / recent-dirs.js）。 */
  ToolParams: any;
  ResultActions: any;
  A11yEnhance: any;
  RecentDirs: any;
  SettingsFeedback: any;
  /* 剪贴板隐私暂停的全局标记：设置页写，剪贴板历史页读。 */
  __clipPaused?: boolean;
  /* 截图 OCR 的跨窗口临时状态（js/tools/media/screenshot-ocr.js）：
   * 由截屏辅助窗口写入，app.js 在主窗口恢复时读取。 */
  __ocrPendingPath?: string | null;
  /* 截图 OCR 页面暴露的消费钩子：已在 OCR 页保活时，app.js 收到新的 snip:ocr 立刻取图。 */
  __heheOcrConsume?: (() => void) | null;
  /* 录屏区域选择结果：同样是跨窗口临时状态。 */
  __recRegion?: any;
  /* 页面内快捷键表（js/page-hotkeys.js）与全局快捷键/命令面板桥。 */
  PageHotkeys: any;
  Hotkey: any;
  CmdPalette: any;
  /* 页面生命周期与任务归属（js/page-lifecycle*.js、js/job-indicator.js）。 */
  registerPageLifecycle: any;
  shouldKillJob: any;
  PageLifecycle: any;
  JobPrefix: any;
  JobQueue: any;
  /* 超级拖拽 / 剪贴板 / 路径文本等共享桥。 */
  SuperDropPrefs: any;
  SuperDropParts: any;
  UiFiles: any;
  Vendor: any;
  PrefsSpec: any;
  MediaShared: any;
  ClipActions: any;
  ClipAnalyze: any;
  Presets: any;
  RegexWorker: any;
  SafeName: any;
  PathText: any;
  /* 工具名按当前语言显示（js/tool-name.js），拖拽面板与中转站共用。 */
  TN: any;
  ImgPick: any;
  SettingsPanel: any;
  /* R240 新增的五项功能，各自是一个全局对象：
   *   · SettingsPanel.installCatalogApp 被软件库页复用 → AppSettings 是
   *     app.js 里 settings 面板实例的同名出口（软件库通过它调安装）；
   *   · Holidays / AppGroups / DiagReport 是 lib 下三个纯逻辑模块；
   *   · HolidayBanner / Onboarding 是首页横幅与首次引导的入口；
   *   · OnboardingState 只被 onboarding.js 用来读写「看过没有」。 */
  AppSettings: any;
  /* 软件库与需求词推荐：lib/intent-catalog.js 提供检索，js/intent-ui.js 负责卡片与跳转，
   * js/tools/app-library.js 暴露 AppLibraryUI 供命令面板/首页搜索定位软件与搜索词。 */
  SettingsCatalogInstall: any;
  IntentCatalog: any;
  IntentUI: any;
  AppLibraryUI: any;
  Holidays: any;
  AppGroups: any;
  DiagReport: any;
  HolidayBanner: any;
  Onboarding: any;
  OnboardingState: any;
  /* 新手引导的两个配套模块：
   *   · OnboardingEntry —— 设置 → 关于 里的「查看引导」入口（lib/onboarding-entry.js）
   *   · DedupeDelete   —— 重复文件页的批量删除流程（lib/dedupe-delete.js） */
  OnboardingEntry: any;
  DedupeDelete: any;
  TimeStamp: any;
  marked: any;
  Tesseract: any;
  jsQR: any;
  __pendingDrop?: any;
  __pendingClip?: any;
  __dropOpenBound?: any;
  __renderingTool?: any;
  __heheTest?: any;
  __picker?: any;
  __bound?: any;
  __fl?: any;
  __clipActionsBound?: any;
  __drawn?: any;
  accentPrimary?: () => string;
  __snipTest?: any;
  TabOrder: any;
  /* 标签栏键盘语义（role=tab / roving tabindex / ←→ Home End Delete），见 js/tab-keys.js。 */
  TabKeys: any;
  /* 状态行语义状态：把「在跑 / 完成 / 失败 / 已离开」挂在 data-state 上，见 js/status.js。 */
  Status: any;
  DropRoute: any;
  Pinyin: any;
  PasteDrop: any;
  PdfRange: any;
  YamlCodec: any;
  TomlCodec: any;
  JsonPath: any;
  JwtDebug: any;
  SubnetCalc: any;
  CronExpr: any;
  ColorUtils: any;
  ChainEngine: any;
  Diff3Align: any;
  ExifLib: any;
  RunToken: any;
  FailText: any;
  OcrGuard: any;
  NetError: any;
  CsvTable: any;
  OpenCC: any;
  LayoutCalc: any;
  PdfPages: any;
  PDFLib: any;
  Sensitive: any;
  iconSvg: any;
  iconSvgLg: any;
  t: any;
  DOMPurify: any;
}

/* 工具页把待处理文件的入口挂在 picker DOM 上（app.js 保活复用时要取回）。 */
interface Element {
  __picker?: any;
}

/* 回车提交判定（js/ui.js 挂到全局）：必须识别输入法组词，不能把选词回车
 * 当成提交。app.js 与多个工具页直接调用。 */
declare function isEnterCommit(e: KeyboardEvent): boolean;

/* 全局 DOM 构建函数（js/ui.js 末尾 `window.h = h`）。
 * 工具页大量直接写 h('div', ...)，这是项目约定，不是漏写 window.ui.h。
 * 用标签名映射返回具体元素类型，h('input').value / h('canvas').getContext
 * 才有类型；自定义标签退回 HTMLElement。 */
declare function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Record<string, any> | null,
  ...children: any[]
): HTMLElementTagNameMap[K];
declare function h(tag: string, attrs?: Record<string, any> | null, ...children: any[]): HTMLElement;

/* 同上：js/app.js 末尾 `window.App = {...}`。部分工具页在
 * `window.App && App.onCleanup` 的守卫里直接引用裸标识符；
 * 浏览器里全局属性可解析，tsc 需要显式声明。 */
declare const App: AppBridge;

/* preload.js 的桥接对象。工具页偶尔在守卫后直接写 hehe.invoke(...)。 */
declare const hehe: HeheBridge;

/* DOMPurify 由 vendor 脚本加载，不参与模块解析。 */
declare const DOMPurify: any;

/* UMD 包（solarlunar）在 Node 下探测 AMD 时会引用 define。
 * 只为让 tsc 不把第三方 UMD 探针报成应用错误。 */
declare const define: any;

/* 工具页的双语取词函数：由 js/tools/i18n.js 挂到全局。
 * 这里声明成函数，工具页里直接写 TT('opencheck', '中文原文') 才有类型；
 * 参数保持宽松，避免为每个域单独生成类型。 */
declare function TT(domain: string, zh: string, vars?: Record<string, any>): string;

/* js/i18n.js 在旧测试沙箱里直接引用全局词典变量。 */
declare var I18N_DICT: any;
