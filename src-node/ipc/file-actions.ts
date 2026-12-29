/* 超级拖拽的主进程能力：读文件信息、检测已安装软件、打开、winget 安装。
 *
 * ============ 为什么单独一个 IPC 域 ============
 * drop-open.js 是渲染层路由，不能直接碰 fs / shell / 子进程。超级拖拽需要
 * 「看文件 → 判断类型 → 找本机软件 → 打开/安装」这一整条链，全部放在主进程
 * 才能保证：
 *   · 渲染层不能传任意 exe 路径来执行（只认 lib/app-catalog.js 的白名单）；
 *   · winget 安装只认目录里的 appId，不能变成任意包安装入口；
 *   · 文件信息与预览地址由主进程统一生成，避免渲染层自己拼 file:// 出错。
 *
 * ============ 安全边界 ============
 *   · SUPER.OPEN 的 appId 必须是 APPS 里的键；exe 路径只从检测结果里取，
 *     不接受渲染层传路径（自定义程序例外：路径必须已在设置里保存）。
 *   · SUPER.INSTALL 的 appId 同上；winget 优先，没装 winget 时只下载目录里
 *     登记过固定版本与 SHA-256 的官方安装包，其余回退官网。
 *   · 检测只查目录登记的固定路径与 App Paths 注册表键，不扫全盘。
 *   · SUPER.OPEN_WITH_DIALOG 只打开 Windows 的「打开方式」对话框，不直接执行。
 *   · 不自动运行 exe/msi/bat/ps1；界面层负责二次确认。
 */

import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import { pathToFileURL } from 'url';
import { CUSTOM, SYSTEM, normalize, isValidFor, isCustom, type CustomApp } from '../lib/super-drop-prefs';
import { installFromOfficial, cancelOfficial, type ProgressEvent } from '../lib/app-installer';

const CH = require('../lib/channels').CHANNELS as {
  SUPER: {
    INFO: string; DETECT: string; OPEN: string; OPEN_WITH_DIALOG: string;
    INSTALL: string; INSTALL_CANCEL: string; INSTALL_PROGRESS: string; OPEN_APP: string;
  };
};
interface FileKindInfo {
  id: string;
  ext?: string;
  risk?: string;
  appId?: string;
  altApps?: string[];
  preview?: string;
  unsafeDefault?: boolean;
}
interface AppInfo {
  id?: string;
  nameZh?: string;
  nameEn?: string;
  noteZh?: string;
  noteEn?: string;
  sizeZh?: string;
  sizeEn?: string;
  officialUrl?: string;
  wingetId?: string | null;
  builtin?: boolean;
  alwaysAvailable?: boolean;
  discontinued?: boolean;
  direct?: Record<string, unknown> | null;
  paths?: string[];
}
interface ChoiceInfo {
  recommendedId?: string | null;
  primaryId?: string | null;
  installed?: boolean;
  system?: unknown;
  custom?: CustomApp | null;
}
interface AppInfoView {
  id: string;
  nameZh?: string;
  nameEn?: string;
  noteZh?: string;
  noteEn?: string;
  sizeZh?: string;
  sizeEn?: string;
  officialUrl?: string;
  wingetId?: string | null;
  canInstall?: boolean;
  builtin?: boolean;
  alwaysAvailable?: boolean;
  discontinued?: boolean;
  installed?: boolean;
  exePath?: string | null;
  custom?: { type: string; path: string; name: string };
  system?: boolean;
}
interface FileStat { size: number; mtimeMs: number; isDirectory(): boolean; isFile(): boolean }
interface FileActionsDeps {
  handle: (channel: string, listener: (...args: never[]) => unknown) => void;
  send: (channel: string, data?: unknown) => void;
  fs: { existsSync(p: string): boolean; statSync(p: string): { isFile(): boolean } };
  fsp: { stat(p: string): Promise<FileStat> };
  path: { basename(p: string): string; resolve(p: string): string; isAbsolute(p: string): boolean; join(...parts: string[]): string };
  shell: { openPath(p: string): Promise<string> };
  getStore: () => unknown;
}
interface InstalledProcess { pid?: number }

const FileKind = require('../lib/file-kind') as {
  kindOf(p: string, opts: { isDir: boolean }): FileKindInfo;
  isUnsafeDefault(p: string, opts: { isDir: boolean }): boolean;
};
const AppCatalog = require('../lib/app-catalog') as {
  appPathsOf?: (id: string) => string[];
  all(): string[];
  get(id: string): AppInfo | null;
  directOf(id: string): Record<string, unknown> | null;
};
const OpenCheck = require('../lib/open-check') as {
  choosePrimary(kind: FileKindInfo, detected: Record<string, string | null>, getApp: (id: string) => AppInfo | null, preferred: unknown): ChoiceInfo;
};
const { spawnChecked } = require('../lib/spawn-detached') as {
  spawnChecked(cmd: string, args: string[], opts: Record<string, unknown>): Promise<InstalledProcess | null | undefined>;
};

function errText(e: unknown): string {
  const m = e && typeof e === 'object' ? (e as { message?: unknown }).message : undefined;
  return (m ? String(m) : '') || String(e);
}

export = function register(deps: FileActionsDeps) {
  const { handle, send, fs, fsp, path, shell, getStore } = deps;

  /* 每个进程只检测一次，安装成功后 force 重探。 */
  let detectCache: { at: number; map: Record<string, string | null> | null } = { at: 0, map: null };
  const DETECT_TTL = 30 * 1000;
  const installing = new Set<string>();
  /* 注册表预热不阻塞启动；由首屏可交互后的空闲预热调度触发，
   * 检测函数只读当前缓存；缓存没就绪时先按固定路径返回。 */

  function envVal(name: string): string {
    const k = Object.keys(process.env).find((x) => x.toLowerCase() === String(name).toLowerCase());
    return k ? (process.env[k] || '') : '';
  }

  /* 展开 %ProgramFiles% / %LOCALAPPDATA% 这类变量。值里的变量名大小写
   * 不固定（Windows 环境变量本身不区分大小写），所以不能直接 process.env[k]。 */
  function expandPath(p: unknown): string {
    return String(p || '').replace(/%([^%]+)%/g, (_m, k: string) => envVal(k));
  }

  function firstExisting(paths: unknown): string | null {
    for (const raw of ((paths || []) as unknown[])) {
      const p = expandPath(raw);
      if (!p) continue;
      try { if (fs.existsSync(p)) return p; } catch (e) { /* 忽略不可访问路径 */ }
    }
    return null;
  }

  /* 注册表 App Paths：很多程序允许装到 D 盘或自定义目录，固定 paths
   * 检测不到并不代表没装。这里不是逐个程序查（19 个程序 × 3 个根会
   * 让「打开检查」页首屏多等一两秒），而是对三个根各跑一次
   * `reg query /s`，把 <exe 名> → 默认值 一次收齐。
   *
   * 【必须异步预热】reg.exe 在 Electron 子进程里单次可能几百毫秒；
   * 同步跑三个根会把拖入文件时的主进程卡住。这里在模块加载后异步
   * 预热，检测函数只读当前缓存；缓存没就绪时先按固定路径返回，
   * 最多下一次「重新检查」就带上注册表结果。 */
  const REG_ROOTS = [
    'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths',
    'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\App Paths',
    'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths',
  ];
  let registryCache: { at: number; map: Record<string, string> | null } = { at: 0, map: null };
  let registryWarming = false;
  let registryWarmPromise: Promise<void> | null = null;
  function parseRegistryOutput(out: unknown, map: Record<string, string>): void {
    let current: string | null = null;
    for (const rawLine of String(out || '').split(/\r?\n/)) {
      const line = rawLine.trim();
      const keyMatch = line.match(/\\App Paths\\([^\\]+)$/i);
      if (keyMatch) { current = keyMatch[1].toLowerCase(); continue; }
      if (!current) continue;
      const valueMatch = line.match(/^\(Default\)\s+REG_SZ\s+(.+)$/i);
      if (!valueMatch) continue;
      const p = expandPath(valueMatch[1].trim().replace(/^"(.*)"$/, '$1'));
      if (!p || path.basename(p).toLowerCase() !== current) continue;
      try {
        if (fs.existsSync(p) && fs.statSync(p).isFile() && !map[current]) map[current] = p;
      } catch (e) { /* 键存在但文件已删 */ }
    }
  }
  function warmRegistry(): Promise<void> {
    if (process.platform !== 'win32') return Promise.resolve();
    /* 已经在预热就复用同一份完成信号：安装成功后需要等它落地再判断，
     * 不能因为上一次预热还没结束就立刻返回旧缓存。 */
    if (registryWarming) return registryWarmPromise || Promise.resolve();
    registryWarming = true;
    const map: Record<string, string> = Object.create(null) as Record<string, string>;
    let pending = REG_ROOTS.length;
    let resolveWarm: (() => void) | null = null;
    const promise = new Promise<void>((resolve) => { resolveWarm = resolve; });
    registryWarmPromise = promise;
    const done = (): void => {
      if (--pending > 0) return;
      registryWarming = false;
      registryCache = { at: Date.now(), map };
      /* 预热期间可能有 SUPER.INFO 用固定路径算过一次并缓存 30 秒；
       * 注册表结果到达后必须让检测缓存失效，否则用户要等半分钟
       * 才能在拖拽卡片里看到装在自定义目录的软件。 */
      detectCache = { at: 0, map: null };
      if (resolveWarm) resolveWarm();
    };
    for (const root of REG_ROOTS) {
      try {
        execFile('reg.exe', ['query', root, '/s'], {
          encoding: 'utf8', windowsHide: true, timeout: 2500,
          maxBuffer: 8 * 1024 * 1024,
        }, (err, stdout) => {
          if (!err) parseRegistryOutput(stdout, map);
          done();
        });
      } catch (e) {
        done();
      }
    }
    /* 同步异常也走 done()，promise 已经 resolve；finally 只负责把共享句柄
     * 释放掉，避免下一次预热拿到一个已完成的旧 Promise。 */
    promise.finally(() => {
      if (registryWarmPromise === promise) registryWarmPromise = null;
    });
    return promise;
  }
  function registryAppPath(exeName: unknown): string | null {
    if (process.platform !== 'win32' || !exeName || !registryCache.map) return null;
    return registryCache.map[String(exeName).toLowerCase()] || null;
  }

  function detectApp(id: string, app: AppInfo | null): string | null {
    const direct = firstExisting(app && app.paths);
    if (direct) return direct;
    for (const exe of ((AppCatalog.appPathsOf && AppCatalog.appPathsOf(id)) || [])) {
      const hit = registryAppPath(exe);
      if (hit) return hit;
    }
    return null;
  }

  /* 只查目录里登记过的路径与已预热的 App Paths 缓存，不扫盘。
   * 返回 appId → 可执行文件路径（检测不到就是 null）。 */
  function detectAll(force: boolean): Record<string, string | null> {
    /* 安装成功后强制重探时，也要让 App Paths 注册表缓存重新预热。
     * 只在固定目录里找会漏掉“装到自定义目录但注册了 App Paths”的软件，
     * 用户会看到 winget 成功、随后一直报“找不到路径”。 */
    if (force) {
      registryCache = { at: 0, map: null };
      try { warmRegistry(); } catch (e) { /* 注册表不可用时继续用固定路径 */ }
    }
    const now = Date.now();
    if (!force && detectCache.map && now - detectCache.at < DETECT_TTL) return detectCache.map;
    const map: Record<string, string | null> = {};
    for (const id of AppCatalog.all()) {
      const app = AppCatalog.get(id);
      map[id] = detectApp(id, app);
    }
    detectCache = { at: now, map };
    return map;
  }

  /* 用户保存过的自定义程序路径。渲染层不能随便传一个 exe 来执行；
   * SUPER.OPEN 只接受 store 里确实存在的自定义路径。 */
  function savedCustomPaths(): string[] {
    let settings: { superDropApps?: unknown } | null = null;
    try {
      const s = (typeof getStore === 'function' ? getStore() : null) as { settings?: { superDropApps?: unknown } } | null;
      settings = s && s.settings ? s.settings : null;
    } catch (e) { settings = null; }
    const map = settings && settings.superDropApps;
    const values: unknown[] = map && typeof map === 'object' && !Array.isArray(map) ? Object.values(map as Record<string, unknown>) : [];
    const out: string[] = [];
    for (const v of values) {
      if (v && typeof v === 'object' && (v as { type?: unknown }).type === 'custom' && typeof (v as { path?: unknown }).path === 'string') {
        try { out.push(path.resolve((v as { path: string }).path).toLowerCase()); } catch (e) { /* 忽略坏路径 */ }
      }
    }
    return out;
  }

  function isSavedCustomPath(exe: string): boolean {
    try {
      const want = path.resolve(exe).toLowerCase();
      return savedCustomPaths().indexOf(want) !== -1;
    } catch (e) { return false; }
  }

  /* 自定义程序还必须属于目标文件的类型：用户给图片选了 Honeyview，
   * 不能拿同一个 exe 去打开一个文档。这样即使渲染层被注入，也无法
   * 借用某个已保存程序去启动另一类文件。 */
  function savedCustomPathForFile(filePath: string, isDir: unknown): string | null {
    try {
      const kind = FileKind.kindOf(filePath, { isDir: !!isDir });
      const store = (getStore() || {}) as { settings?: { superDropApps?: unknown } };
      const map = normalize(store.settings && store.settings.superDropApps);
      const value = map[kind && kind.id];
      if (!isValidFor(kind, value)) return null;
      return isCustom(value) ? path.resolve(value.path).toLowerCase() : null;
    } catch (e) { return null; }
  }

  /* 程序/安装包只做介绍：渲染层用 isIntroOnly 隐藏了打开入口，但 IPC 是
   * 另一条通路，必须在主进程再拦一次。否则注入一个 SUPER.OPEN 就能让
   * 资源管理器 shell.openPath 直接执行 exe，绕过“只介绍”的承诺。 */
  function assertNotIntroOnly(filePath: string, isDir: boolean): void {
    let kind: FileKindInfo | null = null;
    try { kind = FileKind.kindOf(filePath, { isDir: !!isDir }); } catch (e) { kind = null; }
    if (kind && kind.risk === 'executable') {
      throw new Error('程序/安装包只做介绍，核核工具箱不会直接运行它');
    }
  }

  /* builtin 应用（照片、播放器）没有独立 exe 时走 shell.openPath。
   * 对脚本/代码文件，shell.openPath 会交给关联程序执行，而不是当文本打开；
   * 这里再拦一次，避免恶意 appId 绕过渲染层的「记事本优先」安全路径。 */
  function assertShellBuiltinSafe(filePath: string): void {
    let kind: FileKindInfo | null = null;
    try { kind = FileKind.kindOf(filePath, { isDir: false }); } catch (e) { kind = null; }
    if (!kind) return;
    if (kind.risk === 'script'
      || /^(?:js|jse|py|pyw|pl|rb|php|inf|scf|msc)$/i.test(kind.ext || '')) {
      throw new Error('这个文件是脚本/代码，不能用系统默认关联直接执行');
    }
  }

  function customAppInfo(custom: CustomApp, installed: boolean): AppInfoView {
    return {
      id: CUSTOM,
      nameZh: custom.name,
      nameEn: custom.name,
      noteZh: custom.path,
      noteEn: custom.path,
      sizeZh: '',
      sizeEn: '',
      officialUrl: '',
      wingetId: null,
      canInstall: false,
      builtin: false,
      alwaysAvailable: false,
      discontinued: false,
      installed: !!installed,
      exePath: installed ? custom.path : null,
      custom: { type: 'custom', path: custom.path, name: custom.name },
    };
  }

  function systemAppInfo(): AppInfoView {
    return {
      id: SYSTEM,
      nameZh: '系统默认程序',
      nameEn: 'System default',
      noteZh: '由 Windows 按文件关联选择',
      noteEn: 'Chosen by Windows file association',
      sizeZh: '',
      sizeEn: '',
      officialUrl: '',
      wingetId: null,
      canInstall: false,
      builtin: true,
      alwaysAvailable: true,
      discontinued: false,
      installed: true,
      exePath: null,
      system: true,
    };
  }


  function appInfo(id: string): AppInfoView | null {
    const a = AppCatalog.get(id);
    if (!a) return null;
    return {
      id,
      nameZh: a.nameZh,
      nameEn: a.nameEn,
      noteZh: a.noteZh,
      noteEn: a.noteEn,
      sizeZh: a.sizeZh,
      sizeEn: a.sizeEn,
      officialUrl: a.officialUrl,
      wingetId: a.wingetId || null,
      canInstall: !!(a.wingetId || a.direct),
      builtin: !!a.builtin,
      /* 没有固定 exe、但系统一定可用的项目（目前是 Windows 照片）。
       * 渲染层用它决定“能打开”而不是“建议安装”；它不会被写进 detected，
       * 避免 SUPER.OPEN 拿到一个假路径去 spawn。 */
      alwaysAvailable: !!a.alwaysAvailable,
      discontinued: !!a.discontinued,
    };
  }

  function withAlternatives(kind: FileKindInfo, detected: Record<string, string | null>): AppInfoView[] {
    const ids: string[] = [];
    if (kind.appId) ids.push(kind.appId);
    for (const id of (kind.altApps || [])) if (ids.indexOf(id) === -1) ids.push(id);
    const out: Array<AppInfoView | null> = ids.map((id) => {
      const info = appInfo(id);
      if (!info) return null;
      const installed = !!detected[id] || !!info.alwaysAvailable;
      return Object.assign(info, { installed, exePath: detected[id] || null });
    });
    return out.filter(Boolean) as AppInfoView[];
  }

  async function resolvePrimaryChoice(p: string, kind: ReturnType<typeof FileKind.kindOf>, detected: Record<string, string | null>, preferred: unknown) {
    const choice = OpenCheck.choosePrimary(kind, detected, (id) => AppCatalog.get(id), preferred);
    const recommended = choice.recommendedId ? appInfo(choice.recommendedId) : null;
    let primary = choice.primaryId ? appInfo(choice.primaryId) : null;
    let installed = choice.installed;
    let customMissing = false;
    if (choice.system) {
      primary = systemAppInfo();
      installed = true;
    } else if (choice.custom) {
      let customExists = false;
      try { customExists = (await fsp.stat(choice.custom.path)).isFile(); } catch (err) { customExists = false; }
      primary = customAppInfo(choice.custom, customExists);
      installed = customExists;
      customMissing = !customExists;
    }
    return { choice, recommended, primary, installed, customMissing };
  }

  function previewUrlFor(p: string, isDir: boolean, kind: ReturnType<typeof FileKind.kindOf>): string | null {
    if (isDir || (kind.preview !== 'image' && kind.preview !== 'video' && kind.preview !== 'audio')) return null;
    try { return pathToFileURL(p).href; } catch (err) { return null; }
  }

  async function describeSuperEntry(p: unknown, detected: Record<string, string | null>, preferred: unknown): Promise<unknown> {
    if (typeof p !== 'string' || !path.isAbsolute(p)) return { path: p, error: '需要绝对路径' };
    let st: FileStat | null = null;
    try { st = await fsp.stat(p); } catch (err) { st = null; }
    if (!st) return { path: p, error: '文件不存在或无法访问' };
    const isDir = st.isDirectory();
    const kind = FileKind.kindOf(p, { isDir });
    const resolved = await resolvePrimaryChoice(p, kind, detected, preferred);
    const { choice, recommended, primary, installed, customMissing } = resolved;
    const exePath = installed
      ? (choice.custom ? choice.custom.path : (choice.system ? null : (primary ? (detected[primary.id] || null) : null)))
      : null;
    return {
      path: p, name: path.basename(p), ext: kind.ext, size: st.size, mtime: st.mtimeMs, isDir, kind,
      recommended, primary, installed, system: !!choice.system, customMissing, exePath,
      alternatives: withAlternatives(kind, detected),
      previewUrl: previewUrlFor(p, isDir, kind),
    };
  }

  /* 批量取文件说明。上限 500：多文件总览够用，也防止一次拖整个盘进来
   * 把主进程的 stat 队列占满。 */
  handle(CH.SUPER.INFO, async (e: unknown, paths: unknown, preferred: unknown) => {
    const list: unknown[] = Array.isArray(paths) ? paths : [paths];
    if (list.length > 500) throw new Error('一次最多查看 500 个文件，请分批拖入');
    const detected = detectAll(false);
    const out: unknown[] = new Array(list.length);
    let idx = 0;
    async function worker(): Promise<void> {
      while (true) {
        const i = idx++;
        if (i >= list.length) return;
        out[i] = await describeSuperEntry(list[i], detected, preferred);
      }
    }
    const workers = Array.from({ length: Math.min(8, list.length) }, () => worker());
    await Promise.all(workers);
    return out;
  });

  handle(CH.SUPER.DETECT, async () => {
    /* 用户点「重新检测」时要等注册表那一路真正完成，不能只返回
     * 固定路径的结果；否则装在自定义目录的软件会一直显示未找到。 */
    let detected = detectAll(true);
    if (process.platform === 'win32') {
      try {
        await warmRegistry();
        detected = detectAll(false);
      } catch (e) { /* 注册表不可用时保留固定路径结果 */ }
    }
    return { detected };
  });

  async function openCustomTarget(p: string, isDir: boolean, customExe: unknown): Promise<Record<string, unknown>> {
    if (typeof customExe !== 'string' || !path.isAbsolute(customExe) || !/\.(?:exe|com)$/i.test(customExe)) {
      throw new Error('自定义打开方式必须是绝对路径的 exe 程序');
    }
    const savedForKind = savedCustomPathForFile(p, isDir);
    if (!isSavedCustomPath(customExe) || !savedForKind
      || savedForKind !== path.resolve(customExe).toLowerCase()) {
      throw new Error('这个程序还没有保存为打开方式，请先在设置里重新选择');
    }
    let exeStat: FileStat | null = null;
    try { exeStat = await fsp.stat(customExe); } catch (err) { exeStat = null; }
    if (!exeStat || !exeStat.isFile()) throw new Error('自定义打开方式不存在：' + customExe);
    const child = await spawnChecked(customExe, [p], { detached: true, stdio: 'ignore' });
    return { ok: true, custom: true, exe: customExe, pid: child && child.pid ? child.pid : null };
  }

  function assertAppAllowedForFile(p: string, st: FileStat, appId: string): void {
    const kindForApp = FileKind.kindOf(p, { isDir: st.isDirectory() });
    const allowedAppIds = [kindForApp.appId].concat(kindForApp.altApps || []).filter(Boolean);
    if (appId !== 'explorer' && appId !== 'notepad' && allowedAppIds.indexOf(appId) === -1) {
      throw new Error('这个应用不是该文件类型的推荐或备选打开方式：' + appId);
    }
  }

  async function openExplorerTarget(p: string, st: FileStat, appId: string): Promise<Record<string, unknown>> {
    const kind = FileKind.kindOf(p, { isDir: st.isDirectory() });
    if (!st.isDirectory() && kind.id !== 'disk') throw new Error('资源管理器只能打开文件夹或磁盘镜像');
    const err = await shell.openPath(p);
    if (err) throw new Error(err);
    return { ok: true, appId, default: true };
  }

  async function openMissingCatalogExe(p: string, app: { builtin?: boolean; nameZh?: string }, appId: string): Promise<Record<string, unknown>> {
    if (appId === 'notepad') {
      const child = await spawnChecked('notepad.exe', [p], { detached: true, stdio: 'ignore' });
      return { ok: true, appId, exe: 'notepad.exe', pid: child && child.pid ? child.pid : null };
    }
    if (app.builtin) {
      assertShellBuiltinSafe(p);
      const err = await shell.openPath(p);
      if (err) throw new Error(err);
      return { ok: true, appId, default: true };
    }
    throw new Error('没有找到 ' + (app.nameZh || appId) + '，请先安装');
  }

  async function openCatalogTarget(p: string, st: FileStat, appId: string): Promise<Record<string, unknown>> {
    const app = AppCatalog.get(appId);
    if (!app) throw new Error('不在推荐软件目录里的应用：' + appId);
    assertAppAllowedForFile(p, st, appId);
    if (appId === 'explorer') return openExplorerTarget(p, st, appId);
    const detected = detectAll(false);
    const exe = detected[appId];
    if (!exe) return openMissingCatalogExe(p, app, appId);
    const child = await spawnChecked(exe, [p], { detached: true, stdio: 'ignore' });
    return { ok: true, appId, exe, pid: child && child.pid ? child.pid : null };
  }

  async function openDefaultTarget(p: string, st: FileStat): Promise<Record<string, unknown>> {
    /* 没有指定软件时，最后会走 shell.openPath 的系统关联。.js/.py 这类
     * 代码的默认关联在 Windows 上可能是 WSH/Python，点「打开」就会执行；
     * 必须阻止这条路径，让用户改用编辑器（notepad/VSCode）或显式选择其他应用。 */
    if (FileKind.isUnsafeDefault(p, { isDir: st.isDirectory() })) {
      throw new Error('这类代码文件不能用系统默认程序打开，请选择编辑器打开');
    }
    assertShellBuiltinSafe(p);
    const err = await shell.openPath(p);
    if (err) throw new Error(err);
    return { ok: true, default: true };
  }

  handle(CH.SUPER.OPEN, async (e: unknown, p: unknown, appIdRaw: unknown, customExe: unknown) => {
    if (typeof p !== 'string' || !path.isAbsolute(p)) throw new Error('需要绝对路径');
    const st = await fsp.stat(p);
    assertNotIntroOnly(p, st.isDirectory());
    let appId = appIdRaw as string | null | undefined;
    if (appId === SYSTEM) appId = null;
    if (customExe) return openCustomTarget(p, st.isDirectory(), customExe);
    if (!appId) return openDefaultTarget(p, st);
    return openCatalogTarget(p, st, appId);
  });

  handle(CH.SUPER.OPEN_WITH_DIALOG, async (e: unknown, p: unknown) => {
    if (typeof p !== 'string' || !path.isAbsolute(p)) throw new Error('需要绝对路径');
    const st = await fsp.stat(p);
    assertNotIntroOnly(p, st.isDirectory());
    await spawnChecked('rundll32.exe', ['shell32.dll,OpenAs_RunDLL', p], { detached: true, stdio: 'ignore' });
    return true;
  });

  /* winget 位置：优先标准别名，再用 where.exe 兜底。
   * 打包成 MSIX 时 PATH 可能不完整，所以不能只依赖 spawn('winget')。 */
  let wingetPathCache: string | null = null;
  async function findWinget(): Promise<string | null> {
    if (wingetPathCache) return wingetPathCache;
    const localBase = envVal('LOCALAPPDATA');
    const local = localBase
      ? path.join(localBase, 'Microsoft', 'WindowsApps', 'winget.exe')
      : '';
    if (local && fs.existsSync(local)) { wingetPathCache = local; return local; }
    const found = await new Promise<string | null>((resolve) => {
      const child = spawn('where.exe', ['winget'], { windowsHide: true });
      let out = '';
      child.stdout.on('data', (d: Buffer) => { out += d.toString('utf8'); });
      child.on('error', () => resolve(null));
      child.on('close', (code) => {
        if (code !== 0) return resolve(null);
        const first = out.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
        resolve(first || null);
      });
    });
    /* 只缓存成功路径：用户中途装好 App Installer 后，下次点安装还能找到。 */
    if (found) wingetPathCache = found;
    return found;
  }

  function stripAnsi(s: unknown): string {
    return String(s || '').replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '');
  }

  function emitInstall(appId: string, data: Record<string, unknown>): void {
    try { send(CH.SUPER.INSTALL_PROGRESS, Object.assign({ appId }, data)); } catch (err) { /* 窗口关了就不推 */ }
  }

  /* winget 输出不稳定（有时有百分比，有时只有转圈），能解析到百分比就发
   * percent，否则只发阶段文案。安装可能弹 UAC，所以有 10 分钟超时。 */
  function runWingetInstall(
    appId: string,
    winget: string,
    wingetId: string,
    emit: (data: Record<string, unknown>) => void,
  ): Promise<{ code: number | null; tail: string; error?: string }> {
    const args = [
      'install', '--id', wingetId, '--exact',
      '--silent', '--accept-package-agreements', '--accept-source-agreements',
      '--disable-interactivity',
    ];
    return new Promise((resolve) => {
      let tail = '';
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const done = (r: { code: number | null; error?: string }): void => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        resolve({ code: r.code, tail, error: r.error });
      };
      let child: ChildProcessWithoutNullStreams;
      try {
        child = spawn(winget, args, { windowsHide: true });
      } catch (err) {
        done({ code: -1, error: errText(err) });
        return;
      }
      /* UAC 弹窗可能一直等用户点“是”，没有超时会让 installing 集合永远占着。 */
      timer = setTimeout(() => {
        try { child.kill(); } catch (err) { /* 已经退出 */ }
        done({ code: -1, error: '安装超时（10 分钟）；如果弹出了系统权限窗口，请允许后重试' });
      }, 10 * 60 * 1000);
      let lastEmit = 0;
      const onData = (buf: Buffer): void => {
        const text = stripAnsi(buf.toString('utf8'));
        tail = (tail + text).slice(-4000);
        const now = Date.now();
        const m = text.match(/(\d{1,3})\s*%/);
        if (now - lastEmit > 250) {
          lastEmit = now;
          if (m) emit({ phase: 'installing', percent: Math.max(0, Math.min(100, Number(m[1]))) });
          else emit({ phase: 'installing', message: '正在安装，请稍候…' });
        }
      };
      child.stdout.on('data', onData);
      child.stderr.on('data', onData);
      child.on('error', (err) => done({ code: -1, error: errText(err) }));
      child.on('close', (code) => done({ code }));
    });
  }

  async function finalizeWingetInstall(
    appId: string,
    officialUrl: string,
    result: { code: number | null; tail: string; error?: string },
    emit: (data: Record<string, unknown>) => void,
  ): Promise<Record<string, unknown>> {
    detectCache = { at: 0, map: null };
    let detected = detectAll(true);
    /* 安装成功的软件可能把路径注册到 App Paths，而不是装进固定目录。
     * detectAll(true) 只是启动预热，不能假设它已经完成；这里等一次
     * 注册表查询落地再判断，否则会把装好的软件误报成“找不到路径”。 */
    if (result.code === 0 && !detected[appId]) {
      try {
        await warmRegistry();
        detected = detectAll(false);
      } catch (err) { /* 注册表不可用时仍按固定路径判断 */ }
    }
    if (result.code === 0 && detected[appId]) {
      emit({ phase: 'done', percent: 100, message: '安装完成' });
      return { ok: true, installed: true, exePath: detected[appId] };
    }
    if (result.code === 0) {
      emit({ phase: 'done', message: '安装完成，但没有找到程序路径' });
      return { ok: true, installed: false, needsCheck: true, error: '安装完成，但没有找到程序路径；请重试打开' };
    }
    const err = result.error || result.tail.trim().split(/\r?\n/).slice(-3).join('\n') || '安装失败';
    emit({ phase: 'error', message: err });
    return { ok: false, fallback: true, officialUrl, error: err };
  }

  async function finishDirectInstall(
    appId: string,
    app: AppInfo,
    emit: (data: Record<string, unknown>) => void,
  ): Promise<Record<string, unknown>> {
    const spec = AppCatalog.directOf(appId);
    if (!spec) return { ok: false, fallback: true, officialUrl: app.officialUrl, error: '这个软件需要从官网下载' };
    emit({ phase: 'starting', message: '正在准备下载官方安装包…' });
    const result = await installFromOfficial(appId, spec, {
      emit: (ev: ProgressEvent) => emit(ev as unknown as Record<string, unknown>),
    });
    const out: Record<string, unknown> = {
      ok: result.ok, cancelled: result.cancelled === true,
      installerLaunched: result.installerLaunched === true,
      interactive: result.interactive === true,
      fileName: result.fileName, version: result.version, size: result.size,
      error: result.error, appId, officialUrl: app.officialUrl, fallback: false,
    };
    if (result.ok) {
      detectCache = { at: 0, map: null };
      return out;
    }
    emit({ phase: result.cancelled ? 'cancelled' : 'error', message: result.error || '下载失败' });
    return out;
  }

  /* 安装推荐软件。只接受目录里的 appId；winget 优先，没有 winget 时对登记了
   * 官方安装包的软件走受控直下（固定版本 + SHA-256 校验），其余回退官网。 */
  handle(CH.SUPER.INSTALL, async (e: unknown, appId: string) => {
    const app = AppCatalog.get(appId);
    if (!app) throw new Error('不在推荐软件目录里的应用：' + appId);
    if (detectAll(false)[appId]) return { ok: true, installed: true, already: true };
    if (installing.has(appId)) return { ok: false, busy: true, error: '这个软件正在安装，请稍候' };
    installing.add(appId);
    const emit = (data: Record<string, unknown>): void => emitInstall(appId, data);
    try {
      if (app.wingetId) {
        const winget = await findWinget();
        if (winget) {
          emit({ phase: 'starting', message: '正在准备安装…' });
          const result = await runWingetInstall(appId, winget, app.wingetId, emit);
          return await finalizeWingetInstall(appId, app.officialUrl || '', result, emit);
        }
        if (!app.direct) {
          return { ok: false, fallback: true, officialUrl: app.officialUrl, error: '这台电脑没有可用的 winget，请从官网下载' };
        }
        emit({ phase: 'starting', message: '没有找到 winget，改用官方安装包下载…' });
      }
      if (app.direct) return await finishDirectInstall(appId, app, emit);
      return { ok: false, fallback: true, officialUrl: app.officialUrl, error: '这个软件需要从官网下载' };
    } finally {
      installing.delete(appId);
    }
  });

  handle(CH.SUPER.INSTALL_CANCEL, async (e: unknown, appId: string) => {
    const cancelled = cancelOfficial(appId);
    return { ok: cancelled, cancelled };
  });

  function launchDetected(exePath: string): Promise<void> {
    return new Promise((resolve, reject) => {
      let done = false;
      let child: ReturnType<typeof spawn>;
      try {
        child = spawn(exePath, [], { detached: true, stdio: 'ignore', windowsHide: false });
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
        return;
      }
      child.once('error', (err) => {
        if (done) return;
        done = true;
        reject(err);
      });
      child.once('spawn', () => {
        if (done) return;
        done = true;
        try { child.unref(); } catch (err) { /* ignore */ }
        resolve();
      });
    });
  }

  /* 只打开检测到的白名单软件，不接受渲染层传 exe 路径。 */
  handle(CH.SUPER.OPEN_APP, async (e: unknown, appId: string) => {
    const app = AppCatalog.get(appId);
    if (!app) throw new Error('不在推荐软件目录里的应用：' + appId);
    detectCache = { at: 0, map: null };
    let exePath = detectAll(false)[appId];
    if (!exePath && process.platform === 'win32') {
      /* 刚用安装向导装完就点「打开」时，固定目录可能对不上（装在自定义目录），
       * 等一次 App Paths 注册表查询落地再判定，避免误报找不到。 */
      try {
        await warmRegistry();
        exePath = detectAll(false)[appId];
      } catch (err) { /* 注册表不可用时仍按固定路径判断 */ }
    }
    if (!exePath) return { ok: false, error: '没有检测到软件安装位置，请确认已经安装后重新检测' };
    try {
      await launchDetected(exePath);
    } catch (err) {
      throw new Error('打开失败：' + errText(err));
    }
    return { ok: true, appId, exePath };
  });

  return { warm: () => warmRegistry().catch(() => {}) };
};