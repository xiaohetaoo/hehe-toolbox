/* 主进程 IPC 注册编排：app/window/store、文件、执行、网络、媒体、系统工具等域。 */

interface SenderWc { isDestroyed(): boolean }
interface CaptureImg {
  isEmpty(): boolean;
  getSize(): { width: number; height: number };
  resize(opts: { width: number; height: number }): CaptureImg;
  toDataURL(): string;
}
interface ToolWin {
  __heheToolId?: string;
  id: number;
  webContents: { id: number; capturePage(opts: unknown): Promise<CaptureImg | null>; send(ev: string, data?: unknown): void };
  isDestroyed(): boolean;
  isMinimized(): boolean;
  restore(): void;
  focus(): void;
  minimize(): void;
  maximize(): void;
  unmaximize(): void;
  isMaximized(): boolean;
  close(): void;
  hide(): void;
  show(): void;
  setProgressBar?(value: number, opts?: { mode?: string }): void;
  flashFrame?(flag: boolean): void;
  isFocused?(): boolean;
  loadFile(file: string, opts?: { query?: Record<string, string> }): void;
  on(event: string, listener: (...args: never[]) => void): void;
  once(event: string, listener: (...args: never[]) => void): void;
  getContentSize(): number[];
}
interface BrowserWindowCtor {
  new (opts: Record<string, unknown>): ToolWin;
  fromWebContents(wc: unknown): ToolWin | null;
}
interface AppLike {
  isPackaged?: boolean;
  getPath(name: string): string;
  setLoginItemSettings(opts: { openAtLogin: boolean }): void;
  getLoginItemSettings(): { openAtLogin: boolean };
}
interface DialogLike {
  showOpenDialog(win: unknown, opts: Record<string, unknown>): Promise<{ canceled: boolean; filePaths: string[] }>;
  showSaveDialog(win: unknown, opts: Record<string, unknown>): Promise<{ canceled: boolean; filePath?: string }>;
}
interface FsLike {
  mkdirSync(p: string, opts?: { recursive?: boolean }): unknown;
  rmSync(p: string, opts?: { force?: boolean }): unknown;
}
interface FspLike {
  stat(p: string): Promise<{ size: number }>;
  readFile(p: string): Promise<unknown>;
}
interface StoreDiagnostics { loadFailed?: boolean; corruptCopy?: string | null; futureVersion?: number | null }
interface LogEntry { name: string; size: number; mtime: unknown; path: string }
interface CrashLogLike {
  listLogs(dir: string): LogEntry[];
  describeGone(reason: unknown, exitCode: unknown): string;
  tail(dir: string, n: number): unknown;
}
interface EncodingCand { label?: string; encodings?: string; [key: string]: unknown }
interface MojibakeLike {
  detectEncodings(buf: unknown): EncodingCand[];
  analyzeWithEncoder(text: string, ps: unknown): Record<string, unknown>;
  analyzeMojibake(text: string): { note?: string } & Record<string, unknown>;
  normEnc(enc: string): string;
}
interface DownloadLibLike {
  download(url: string, dest: string, id: unknown, ctrl: unknown, label: unknown, opts: { send: unknown }): unknown;
}
interface WindowSecurityLike {
  clampCaptureRect(size: number[], rect: unknown): { invalid?: boolean; opts: unknown };
}
interface BootMarksLike { list(): unknown }
interface BootSnapshotLike { handler(opts: Record<string, unknown>): (...args: unknown[]) => unknown }
interface OwnFilesLike { mark(p: string): void }
interface SuperDropPrefsLike { normalizeStoreWrite(key: unknown, val: unknown): unknown }
interface ToolNamesLike { toolTitle(id: string, lang: string): string }
interface WindowShowLike { showWhenReady(w: ToolWin): void }
interface StoreSchemaLike { writableKeyParts(key: unknown): unknown }
interface JobsLike { cancelOwnedBy(id: number | null): number }
interface DialogOpts { title?: string; defaultPath?: string; properties?: string[]; filters?: unknown }
interface DetectOpts { isFile?: boolean }
type Group = Record<string, string>;
interface ChannelsLike { WIN: Group; STORE: Group; BOOT: Group; APP: Group; DIALOG: Group; TEXT: Group; FS: Group }
interface IpcRegisterCtx {
  app: AppLike;
  BrowserWindow: BrowserWindowCtor;
  dialog: DialogLike;
  shell: { openPath(p: string): Promise<string> };
  clipboard: unknown;
  nativeImage: unknown;
  screen: unknown;
  nativeTheme: { shouldUseDarkColors: boolean; themeSource: string };
  desktopCapturer: unknown;
  session: unknown;
  path: { join(...parts: string[]): string };
  fs: FsLike;
  fsp: FspLike;
  os: unknown;
  crypto: unknown;
  spawn: unknown;
  runCmd: unknown;
  ps: unknown;
  fmtErr: unknown;
  send: unknown;
  handle: (channel: string, listener: (...args: unknown[]) => unknown) => void;
  ipcCtx: unknown;
  als: unknown;
  currentSender: () => SenderWc | null | undefined;
  jobs: JobsLike;
  nextJobSeq: unknown;
  jobSeqRef: unknown;
  jobQueue: unknown;
  OwnerJobMap: unknown;
  pathGuard: unknown;
  tempNames: unknown;
  fsOps: unknown;
  archiveGuard: unknown;
  uniqueTarget: unknown;
  isOwnTempName: unknown;
  pathExists: unknown;
  moveFile: unknown;
  targetSize: unknown;
  prefsGet: unknown;
  storeGet: (key: unknown, def?: unknown) => unknown;
  storeSet: (key: unknown, val: unknown) => unknown;
  StoreSchema: StoreSchemaLike;
  assertWritable: () => void;
  storeFile: () => string;
  storeMigrations: { CURRENT_SCHEMA_VERSION: number | string };
  flushStore: unknown;
  beginReset: unknown;
  endReset: unknown;
  getStoreDiagnostics: () => StoreDiagnostics;
  getStoreData: () => unknown;
  getWin: () => ToolWin | null | undefined;
  getUiLang: () => string;
  getLastSessionCrashed: () => unknown;
  lastProcSnapRef: unknown;
  isQuittingRef: unknown;
  hardenWindow: (w: ToolWin) => unknown;
  broadcastUiPrefs: () => void;
  WindowShow: WindowShowLike;
  applyHotkey: (acc: unknown) => unknown;
  isWin: boolean;
  isMac: boolean;
  cpuCoreCount: unknown;
  capText: unknown;
  ownFiles: OwnFilesLike;
  crashLog: CrashLogLike;
  crashLogDir: () => string;
  makeCached: unknown;
  downloadLib: DownloadLibLike;
  bootMarks: BootMarksLike;
  bootSnapshot: BootSnapshotLike;
  windowSecurity: WindowSecurityLike;
  SuperDropPrefs: SuperDropPrefsLike;
  toolNames: ToolNamesLike;
  mojibake: MojibakeLike;
  RegexWorker: unknown;
  searchLines: unknown;
  CH: ChannelsLike;
  DANGEROUS_CAP_IDS: unknown;
  DANGEROUS_CAPS: unknown;
  DANGEROUS_POWER_ACTIONS: unknown;
  TOOL_DANGEROUS_CAPS: unknown;
  dangerousEnabled: unknown;
  dangerousDenied: unknown;
  GATE_TEXT: unknown;
  spawnDetached: unknown;
  appDir: string;
  PS_PATH_BATCH: unknown;
  psSoft: unknown;
}

function applyTaskProgress(w: ToolWin, d: Record<string, unknown>): boolean {
  if (typeof d.progress !== 'number' || !Number.isFinite(d.progress) || typeof w.setProgressBar !== 'function') return false;
  try {
    if (d.progress < 0) w.setProgressBar(-1);
    else if (d.mode === 'indeterminate') w.setProgressBar(2, { mode: 'indeterminate' });
    else w.setProgressBar(Math.max(0, Math.min(1, d.progress)), { mode: 'normal' });
    return true;
  } catch (err) { return false; /* 某些 Linux 桌面不支持任务栏进度 */ }
}
function applyTaskFlash(w: ToolWin, d: Record<string, unknown>): boolean {
  if (d.flash !== true || typeof w.flashFrame !== 'function') return false;
  let focused = false;
  try { focused = typeof w.isFocused === 'function' ? w.isFocused() : false; } catch (err) { focused = false; }
  if (focused) return false;
  try { w.flashFrame(true); return true; } catch (err) { return false; }
}
/* 后台任务系统级反馈：任务栏进度 + 窗口不在前台时闪烁。 */
function applyTaskFeedback(w: ToolWin | null, opts: unknown): boolean {
  if (!w) return false;
  const d = (opts && typeof opts === 'object') ? (opts as Record<string, unknown>) : {};
  const a = applyTaskProgress(w, d);
  const b = applyTaskFlash(w, d);
  return a || b;
}

export = function registerIpc(ctx: IpcRegisterCtx) {
  const toolWindows: ToolWin[] = [];
  const {
    app, BrowserWindow, dialog, shell, clipboard, nativeImage, screen, nativeTheme, desktopCapturer, session,
  path, fs, fsp, os, crypto, spawn, runCmd, ps, fmtErr, send, handle, ipcCtx, als, currentSender,
  jobs, nextJobSeq, jobSeqRef, jobQueue, OwnerJobMap, pathGuard, tempNames, fsOps, archiveGuard, uniqueTarget,
  isOwnTempName, pathExists, moveFile, targetSize, prefsGet, storeGet, storeSet, StoreSchema, assertWritable,
  storeFile, storeMigrations, flushStore, beginReset, endReset, getStoreDiagnostics, getStoreData, getWin,
  getUiLang, getLastSessionCrashed, lastProcSnapRef, isQuittingRef, hardenWindow, broadcastUiPrefs,
  WindowShow, applyHotkey, isWin, isMac, cpuCoreCount, capText, ownFiles, crashLog, crashLogDir,
  makeCached, downloadLib, bootMarks, bootSnapshot, windowSecurity, SuperDropPrefs, toolNames, mojibake,
  RegexWorker, searchLines, CH, DANGEROUS_CAP_IDS, DANGEROUS_CAPS, DANGEROUS_POWER_ACTIONS,
  TOOL_DANGEROUS_CAPS, dangerousEnabled, dangerousDenied, GATE_TEXT, spawnDetached, appDir, PS_PATH_BATCH, psSoft,
  } = ctx;
/* ================= IPC: app / window / store ================= */
function senderWindow(): ToolWin | null {
  const wc = currentSender();
  if (wc && !wc.isDestroyed()) {
    try { const w = BrowserWindow.fromWebContents(wc); if (w && !w.isDestroyed()) return w; } catch (e) { /* 已销毁 */ }
  }
  const w0 = getWin(); return (w0 && !w0.isDestroyed()) ? w0 : null;
}
handle(CH.WIN.MINIMIZE, () => { const w = senderWindow(); if (w) w.minimize(); });
handle(CH.WIN.MAXIMIZE, () => {
  const w = senderWindow();
  if (!w) return;
  w.isMaximized() ? w.unmaximize() : w.maximize();
});
handle(CH.WIN.CLOSE, () => { const w = senderWindow(); if (w) w.close(); });
handle(CH.WIN.THUMBNAIL, async (e: unknown, rect: unknown) => {
  const w = senderWindow();
  if (!w) return null;
  try {
    const cr = windowSecurity.clampCaptureRect(w.getContentSize(), rect);
    if (cr.invalid) return null;
    const img = await w.webContents.capturePage(cr.opts);
    if (!img || img.isEmpty()) return null;
    const sz = img.getSize();
    const targetW = 360;
    const scaled = sz.width > targetW
      ? img.resize({ width: targetW, height: Math.round(sz.height * targetW / sz.width) })
      : img;
    return scaled.toDataURL();
  } catch (err) {
    return null;
  }
});
const storeHealthReport = () => ({
  ok: !getStoreDiagnostics().loadFailed,
  corruptCopy: getStoreDiagnostics().corruptCopy,
  file: storeFile(),
  writeBlocked: getStoreDiagnostics().loadFailed,
  /* 区分「文件损坏」与「文件来自更高版本」：后者不应该建议删除数据。 */
  reason: getStoreDiagnostics().loadFailed ? (getStoreDiagnostics().futureVersion ? 'future' : 'corrupt') : '',
  futureVersion: getStoreDiagnostics().futureVersion || 0,
  schemaVersion: storeMigrations.CURRENT_SCHEMA_VERSION,
});
handle(CH.STORE.HEALTH, storeHealthReport);
require('../ipc/app-health')({ handle, app, bootMarks: () => bootMarks.list(), os, screen });
handle(CH.STORE.GET, (e: unknown, key: unknown, def: unknown) => storeGet(key, def));
handle(CH.BOOT.SNAPSHOT, bootSnapshot.handler({ get: storeGet, capIds: DANGEROUS_CAP_IDS, caps: DANGEROUS_CAPS, isEnabled: dangerousEnabled, toolCaps: TOOL_DANGEROUS_CAPS, health: storeHealthReport }));
handle(CH.STORE.SET, (e: unknown, key: unknown, rawVal: unknown) => {
  assertWritable(); // 只读态连 IPC 一起拒绝，不能只靠 flushStore 停写
  StoreSchema.writableKeyParts(key);
  /* superDropApps 子路径拒绝、整表写入先经白名单归一化（防绕过 UI 注入）。 */
  const val = SuperDropPrefs.normalizeStoreWrite(key, rawVal);
  const r = storeSet(key, val);
  if (typeof key === 'string' && key.startsWith('settings.prefs')) broadcastUiPrefs();
  return r;
});


function openToolWindow(toolId: unknown): { focused: boolean; id: number } {
  if (!toolId || typeof toolId !== 'string') throw new Error('缺少工具 id');
  for (const w of toolWindows) {
    if (w && !w.isDestroyed() && w.__heheToolId === toolId) {
      try { if (w.isMinimized()) w.restore(); w.focus(); } catch (e) { /* 窗口可能已销毁 */ }
      return { focused: true, id: w.id };
    }
  }
  const packagedArg = '--hehe-packaged=' + (app.isPackaged ? '1' : '0');
  const w = new BrowserWindow({
    width: 900, height: 640, minWidth: 560, minHeight: 420,
    frame: false, show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#202020' : '#F2F3F5',
    icon: path.join(appDir, 'assets', 'icon.png'),
    title: toolNames.toolTitle(toolId, getUiLang()),
    webPreferences: {
      preload: path.join(appDir, 'preload.bundle.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      additionalArguments: [packagedArg],
      spellcheck: false,
    }
  });
  hardenWindow(w);
  w.__heheToolId = toolId;
  let wcId: number | null = null;
  try { wcId = w.webContents.id; } catch (e) { wcId = null; }
  w.loadFile('index.bundled.html', { query: { tool: toolId, standalone: '1' } });
  WindowShow.showWhenReady(w);
  w.on('closed', () => {
    const idx = toolWindows.indexOf(w); if (idx !== -1) toolWindows.splice(idx, 1);
    const killed = jobs.cancelOwnedBy(wcId);
    if (killed > 0) console.warn('[job] 独立窗口关闭，已取消它启动的 ' + killed + ' 个任务');
  });
  toolWindows.push(w);
  return { focused: false, id: w.id };
}

handle(CH.APP.OPEN_TOOL_WINDOW, (e: unknown, toolId: unknown) => openToolWindow(toolId));
handle(CH.APP.SET_THEME, (e: unknown, mode: unknown) => {
  nativeTheme.themeSource = (mode === 'light' || mode === 'dark' || mode === 'system') ? mode : 'system';
  broadcastUiPrefs();
  return nativeTheme.shouldUseDarkColors;
});
handle(CH.APP.SET_AUTOSTART, (e: unknown, enable: unknown) => {
  if (isWin || isMac) app.setLoginItemSettings({ openAtLogin: !!enable });
  return app.getLoginItemSettings().openAtLogin;
});
handle(CH.APP.GET_AUTOSTART, () => (isWin || isMac) ? app.getLoginItemSettings().openAtLogin : false);
handle(CH.APP.SET_HOTKEY, (e: unknown, acc: unknown) => applyHotkey(acc));
handle(CH.APP.TASK_FEEDBACK, (e: unknown, opts: unknown) => applyTaskFeedback(senderWindow(), opts));

/* 只写不读：各 ipc 模块通过 setLatestCancelable 回调写入，注册编排层只负责持有引用。 */
let latestCancelable: unknown = null;
void latestCancelable;

handle(CH.APP.CRASH_INFO, () => {
  const logs = crashLog.listLogs(crashLogDir());
  return {
    lastSessionCrashed: getLastSessionCrashed(),
    dir: crashLogDir(),
    count: logs.length,
    totalBytes: logs.reduce((a, b) => a + b.size, 0),
    latest: logs.length ? { name: logs[0].name, size: logs[0].size, mtime: logs[0].mtime } : null
  };
});
handle(CH.APP.CRASH_READ, (e: unknown, maxBytes: unknown) => {
  // 上限夹一下：渲染层传大值也不能让它把几 MB 文本塞进 IPC
  const n = Math.min(64 * 1024, Math.max(1024, Number(maxBytes) || 16 * 1024));
  return crashLog.tail(crashLogDir(), n);
});
handle(CH.APP.CRASH_REVEAL, async () => {
  const dir = crashLogDir();
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { /* 目录已存在 */ }
  // showItemInFolder 需要文件路径；目录直接 openPath 更稳
  try { await shell.openPath(dir); return true; } catch (e) { return false; }
});
handle(CH.APP.CRASH_CLEAR, () => {
  // 清空日志：删除所有 crash*.log。会话标记不动（那是另一套语义）
  const logs = crashLog.listLogs(crashLogDir());
  let n = 0;
  for (const l of logs) {
    try { fs.rmSync(l.path, { force: true }); n++; } catch (e) { /* 删不掉就跳过 */ }
  }
  return n;
});

/* ================= IPC: dialog ================= */
handle(CH.DIALOG.OPEN, async (e: unknown, rawOpts: unknown = {}) => {
  const opts = rawOpts as DialogOpts;
  const r = await dialog.showOpenDialog(senderWindow(), {
    title: opts.title, defaultPath: opts.defaultPath,
    properties: opts.properties || ['openFile'],
    filters: opts.filters
  });
  return r.canceled ? null : r.filePaths;
});
handle(CH.DIALOG.SAVE, async (e: unknown, rawOpts: unknown = {}) => {
  const opts = rawOpts as DialogOpts;
  const r = await dialog.showSaveDialog(senderWindow(), { title: opts.title, defaultPath: opts.defaultPath, filters: opts.filters });
  return r.canceled ? null : r.filePath;
});

handle(CH.TEXT.DETECT_ENCODING, async (e: unknown, input: unknown, rawOpts: unknown = {}) => {
  const o = (rawOpts || {}) as DetectOpts;
  if (!input) throw new Error('没有要分析的内容');

  /* 文件形态：直接读字节，交给编码探测（最准，因为拿的是原始数据） */
  if (o.isFile) {
    const filePath = input as string;
    const st = await fsp.stat(filePath).catch(() => null);
    if (!st) throw new Error('文件不存在：' + filePath);
    if (st.size > 16 * 1024 * 1024) throw new Error('文件过大（>16MB），请改用「文件编码转换」');
    const buf = await fsp.readFile(filePath);
    const cands = mojibake.detectEncodings(buf);
    const shaped = cands.slice(0, 6).map((c) => Object.assign({}, c, {
      from: '原始字节',
      to: c.label || c.encodings || '?',
    }));
    return {
      source: 'file', path: filePath, size: st.size,
      best: shaped[0] || null,
      candidates: shaped,
      kuen: false,
      note: cands.length ? '' : '这个运行时缺少可用的编码解码器',
    };
  }

  const textIn = String(input);
  const canUsePs = textIn.length <= 6000;
  if (canUsePs) {
    const r = await mojibake.analyzeWithEncoder(textIn, ps);
    return Object.assign({ source: 'text' }, r);
  }
  const r = mojibake.analyzeMojibake(textIn);
  return Object.assign({ source: 'text' }, r, {
    externalTried: false,
    note: (r.note ? r.note + ' ' : '') +
      '（文本较长，未尝试借助系统编码器的 GBK 修复；把内容拆短一些再试。）',
  });
});

handle(CH.TEXT.CAN_REENCODE, async (e: unknown, text: unknown, enc: unknown) => {
  const target = String(enc || '');
  const lossy = /[\uFFFD]/.test(String(text || ''));
  const supported = ['utf-8', 'utf-16le', 'utf-16be'].indexOf(mojibake.normEnc(target)) !== -1;
  return {
    ok: true, supported, lossy,
    note: lossy
      ? '文本里含替换字符（U+FFFD），说明原始字节已经丢失，任何转码都无法完全还原'
      : (supported
        ? '可以转换'
        : '这个编码要靠系统工具（.NET 编码器）完成 —— 本应用在乱码修复时已经在用；' +
          '但目前不提供「另存为该编码」'),
  };
});
require('../ipc/app-reset')({
  handle, app, session,
  beginReset, endReset,
});
const OWN_WRITE_CHANNELS: Record<string, number> = { [CH.FS.WRITE_TEXT]: 0, [CH.FS.WRITE_FILE_B64]: 0, [CH.FS.MERGE_PARTS]: 1 };
const handleFs = (ch: string, fn: (...args: unknown[]) => unknown) => handle(ch, async (e: unknown, ...args: unknown[]) => {
  const data = await fn(e, ...args);
  const i = OWN_WRITE_CHANNELS[ch];
  if (i != null && typeof args[i] === 'string') ownFiles.mark(args[i] as string);
  return data;
});
const fsIpc = require('../ipc/fs-ops')(ipcCtx, {
  handle: handleFs, send, jobs, fmtErr,
  setLatestCancelable: (fn: unknown) => { latestCancelable = fn; },
  fs, fsp, path, os, crypto, shell,
  pathGuard, tempNames, fsOps, archiveGuard,
  uniqueTarget, isOwnTempName, zipLarge: require('../lib/zip-large'),
});
/* 从模块取回被其他域共用的实现（见上面那段说明） */
const { writeFileAtomic, dirSizeFast, walkDir, copyTree } = fsIpc;
const txRenameIpc = require('../ipc/fs-tx-rename').register({ handle, fsp, path, pathGuard, userDataDir: () => app.getPath('userData') });
/* 超级拖拽 IPC：安全边界见 ipc/file-actions.js。 */
const fileActionsIpc = require('../ipc/file-actions')({ handle, send, fs, fsp, path, shell, getStore: () => getStoreData() });
/* ================= IPC: 本应用自己产出的文件（不进门禁）================= */
/* fs:own-delete / fs:own-rename 的判据与说明见 ipc/own-files.js 与 lib/own-files.js。 */
require('../ipc/own-files')({
  handle, pathGuard, ownFiles,
  ownFileOpts: () => ({
    tempRoots: [app.getPath('temp'), app.getPath('userData')],
    ownDirs: [path.join(app.getPath('userData'), 'preview-tmp')],
  }),
});

const copyTreeImpl = copyTree;

function psSingleQuote(s: unknown): string { return "'" + String(s).replace(/'/g, "''") + "'"; }

/* ================= IPC: 开发环境（便携运行时） ================= */
require('../ipc/env-manager')(ipcCtx, {
  handle, send, jobs,
  nextJobSeq,
  setLatestCancelable: (fn: unknown) => { latestCancelable = fn; },
  downloadToFile,
  userDataDir: () => app.getPath('userData'),
  runCmd, storeGet, storeSet, psSingleQuote, moveFile,
});

/* ================= IPC: exec / process ================= */
const execIpc = require('../ipc/exec-process')({
  handle, send, runCmd, ps,
  fmtErr, spawnDetached, capText,
  dangerousEnabled, dangerousDenied, GATE_TEXT, isWin, cpuCoreCount,
  als, jobQueue, OwnerJobMap, jobs,
  jobSeqRef,
  lastProcSnapRef,
  flushStore,
});
const { killProcessChecked } = execIpc;

/* ================= IPC: network（已搬到 ipc/net-lan.js）================= */
require('../ipc/net-lan')({
  handle, runCmd, jobs,
  // 拆分纪律：这些能力必须注入，模块不能自己实现（见 ipc/net-lan.js 头部）
  nextJobSeq,
  setLatestCancelable: (fn: unknown) => { latestCancelable = fn; },
  send,
  ps,
});
/* ================= IPC: 静态文件服务（已搬到 ipc/static-server.js）================= */
require('../ipc/static-server')({
  handle, send,
});

let snipWin: ToolWin | null = null;
let snipSrcFile: string | null = null;

const ACCENT_IDS = ['polar', 'mist', 'jade', 'violet', 'rose', 'gold', 'teal', 'sand', 'mono'];
let currentAccent = 'polar';
function auxWindows(): ToolWin[] {
  const list: ToolWin[] = [];
  const rw = windowManagerIpc.getRulerWin();
  if (rw && !rw.isDestroyed()) list.push(rw);
  for (const bw of windowManagerIpc.pinWindows()) if (bw && !bw.isDestroyed()) list.push(bw);
  if (snipWin && !snipWin.isDestroyed()) list.push(snipWin);
  return list;
}
function broadcastAccent(id: string): void {
  for (const w of auxWindows()) {
    try { w.webContents.send('aux:accent', id); } catch (e) { /* 辅助窗口可能已销毁 */ }
  }
}
handle(CH.APP.SET_ACCENT, (e: unknown, id: unknown) => {
  const accent = typeof id === 'string' && ACCENT_IDS.indexOf(id) !== -1 ? id : 'polar';
  currentAccent = accent;
  broadcastAccent(accent);
  broadcastUiPrefs();
  return accent;
});

/* 屏幕/剪贴板/农历/二维码已拆到 ipc/system-basics.js。 */
require('../ipc/system-basics')({ handle, ps, screen, desktopCapturer, clipboard, nativeImage });

const mediaIpc = require('../ipc/media-ffmpeg')(ipcCtx, {
  handle,
  send,
  runCmd,
  pathExists,
  shortErr,
  fmtErr,
  storeGet,
  storeSet,
  moveFile,
  uniqueTarget,
  setLatestCancelable: (fn: unknown) => { latestCancelable = fn; },
  /* app.getPath 只能在主进程取；这两个取值与搬走前的调用完全等价。 */
  tempDir: () => app.getPath('temp'),
  userDataDir: () => app.getPath('userData'),
  pathGuard,
  tempNames,
  targetSize,
  downloadToFile,
});
void mediaIpc;

/* ================= Office 文档转换（LibreOffice  Office COM 双引擎） ================= */
require('../ipc/office-convert')({
  handle, runCmd, fmtErr, pathExists, ps,
  tempNames, uniqueTarget, moveFile,
});

/* 右键菜单管理已拆到 ipc/context-menu.js；注册表路径白名单也在该模块内。 */
require('../ipc/context-menu')({ handle, runCmd });

/* ================= 全局文件搜索（NTFS USN 索引  es.exe  快速扫描） ================= */
const fileSearchIpc = require('../ipc/file-search')({
  handle, send, runCmd, ps, spawnDetached, jobs,
  jobSeqRef,
  setLatestCancelable: (fn: unknown) => { latestCancelable = fn; },
});

require('../ipc/content-search')({
  handle, jobs, send, walkDir, fsp, RegexWorker, searchLines,
  nextJobSeq,
  setLatestCancelable: (fn: unknown) => { latestCancelable = fn; },
});
/* 标尺/贴图窗口与通用窗口管理共用 ipc/window-manager.js。 */
const windowManagerIpc = require('../ipc/window-manager')({
  handle, ps, makeCached, BrowserWindow, path, appDir, app, screen, hardenWindow, prefsGet,
  nativeImage, tempNames, fs,
  getAccent: () => currentAccent, getLang: () => getUiLang(),
});
const { createPinWindow } = windowManagerIpc;
/* 已搬出的文件占用/链接/目录搬家/ACL 设计说明存档在 docs/legacy-main-notes.md；main.js 不再保留无对应实现的死注释。 */

function shortErr(err: unknown): string {
  const e = (err && typeof err === 'object' ? err : {}) as { code?: unknown; message?: unknown };
  const code = String(e.code || '').trim();
  const msg = String(e.message || err || '').replace(/\s+/g, ' ').trim();
  const head = msg.length > 100 ? msg.slice(0, 100) + '…' : msg;
  return code && msg.indexOf(code) === -1 ? code + ' ' + head : head;
}

require('../ipc/seven-zip')({
  handle,
  runCmd,
});

/* ================= IPC: WiFi / TTS / 服务与电源（已搬到 ipc/system-tools.js） ================= */
const systemToolsIpc = require('../ipc/system-tools')({
  handle, ps, runCmd, jobs, send, spawn, spawnDetached,
  nextJobSeq,
  path, fsp, crypto, pathGuard, tempNames, writeFileAtomic, pathExists, makeCached,
  dangerousEnabled, dangerousDenied,
});

/* ================= IPC: 区域截图 + 标注（已搬到 ipc/snip.js） ================= */
const snipIpc = require('../ipc/snip')({
  handle, send, createPinWindow, hardenWindow,
  snipWinRef: { get: () => snipWin, set: (v: unknown) => { snipWin = v as ToolWin | null; } },
  snipSrcFileRef: { get: () => snipSrcFile, set: (v: unknown) => { snipSrcFile = v as string | null; } },
  currentAccent: () => currentAccent,
  uiLang: () => getUiLang(),
  winRef: { get: () => getWin() },
});
/* 取回被其他域共用的实现（见模块头注释） */
const { snipStart, pinClipboardImage, snipTmp } = snipIpc;
function downloadToFile(url: string, dest: string, id: unknown, ctrl: unknown, label: unknown): unknown { return downloadLib.download(url, dest, id, ctrl, label, { send }); }
/* ================= 检查更新（GitHub Releases；NSIS 安装版走 electron-updater） ================= */
const updateIpc = require('../ipc/update')({
  handle, send, prefsGet, psSingleQuote, spawnDetached, storeGet, storeSet, jobs,
  nextJobSeq,
  setLatestCancelable: (fn: unknown) => { latestCancelable = fn; },
  crashLogDir,
  isQuittingRef,
});
/* 取回被其他域共用的实现（见模块头注释） */
const { updateCheckImpl, autoUpdateMaybeDownload } = updateIpc;

/* ================= 周期任务（主进程持久化调度） ================= */
const schedulerIpc = require('../ipc/scheduler')({
  handle, send, storeGet, storeSet,
  fmtErr, spawnDetached, isOwnTempName, dirSizeFast, copyTreeImpl,
});
const { armAllSchedules, armOnceAll } = schedulerIpc;

/* ================= 笔记 PDF / 剪贴板图片 / Win11 右键菜单（已搬到 ipc/system-extra.js） ================= */
require('../ipc/system-extra')({
  handle, app, BrowserWindow, dialog, hardenWindow, senderWindow,
  pathGuard, fs, fsp, path, writeFileAtomic, runCmd, spawnDetached, nativeImage,
});

const aclLinks = require('../ipc/dir-acl-links')(ipcCtx, {
  handle,
  send,
  ps,
  runCmd,
  pathExists,
  shortErr,
  PS_PATH_BATCH,
  killProc: killProcessChecked,
});
const isRunningAsAdmin = aclLinks.isRunningAsAdmin;

/* ================= IPC: system（系统信息）================= */
const sysInfoIpc = require('../ipc/sys-info')({
  handle, runCmd, ps,
  psSoft, psSingleQuote, fmtErr, spawnDetached, pathExists, isRunningAsAdmin,
  storeGet, storeSet,
  dangerousEnabled, dangerousDenied, DANGEROUS_POWER_ACTIONS,
});
  return {
    toolWindows, auxWindows,
    snipStart, pinClipboardImage, snipTmp,
    updateCheckImpl, autoUpdateMaybeDownload,
    armAllSchedules, armOnceAll,
    recoverPendingTx: txRenameIpc && typeof txRenameIpc.recoverPending === 'function'
      ? () => txRenameIpc.recoverPending()
      : () => Promise.resolve({ ok: true, restored: 0, failed: [], remaining: [] }),
    fileSearchIpc, windowManagerIpc, systemToolsIpc, sysInfoIpc, fileActionsIpc,
    getAccent: () => currentAccent,
  };
};