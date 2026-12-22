/* 更新域：检查 GitHub Releases / electron-updater 自更新状态机 / 商店版禁用自更新。
 *
 * 【三条更新路径必须共存且互斥】
 *   · 微软商店版：**绝对不许应用内自更新**（商店硬性规定，违反会下架）
 *   · NSIS 安装版：走 electron-updater，能静默下载 + 提示安装
 *   · 便携版：只能打开 Releases 页面让用户手动换
 * 判定顺序不能乱 —— 商店判断必须排最前，否则用户开了「自动更新」开关时
 * 商店版也会去下载，那是审核红线。详见 lib/auto-update.js 的 shouldAutoUpdate。
 *
 * 【拆分纪律】与已拆的 sys-info / exec-process / net-lan 等一致：
 * · 整段照抄，只做机械替换（外部能力通过 ctx 注入）
 * · handle 必须用注入的那个 —— CAP_GATED_CHANNELS 门禁只在 main.js 的包装层里
 * · 被其他域共用的实现由本模块反向导出：updateCheckImpl / autoUpdateMaybeDownload
 */

declare global {
  namespace NodeJS {
    interface Process {
      windowsStore?: boolean;
      resourcesPath?: string;
    }
  }
}

interface SendFn { (channel: string, data?: unknown): void }
interface FsLike { existsSync(p: string): boolean }
interface PathLike {
  join(...parts: string[]): string;
  dirname(p: string): string;
  basename(p: string): string;
  resolve(...parts: string[]): string;
}
interface FspLike {
  mkdir(p: string, opts: { recursive: boolean }): Promise<unknown>;
  writeFile(p: string, data: string, encoding: string): Promise<unknown>;
  readdir(p: string): Promise<string[]>;
  stat(p: string): Promise<{ size: number }>;
  unlink(p: string): Promise<unknown>;
  rm(p: string, opts: { force: boolean }): Promise<unknown>;
}
interface ElectronAppLike {
  getVersion(): string;
  getAppPath(): string;
  isPackaged: boolean;
  getPath(name: string): string;
  quit(): void;
  exit(code: number): void;
}
interface PathProblem { code: string; reason: string }
interface PathGuardLike {
  canonical(p: string): string;
  checkOverwritable(dest: unknown): PathProblem | null;
  err(code: string, message: string, advice?: string): Error;
}
interface UpdatePayload {
  current?: string;
  latest?: string;
  hasUpdate?: boolean;
  engine?: string;
  notes?: string;
  assetUrl?: string | null;
  assetName?: string | null;
  assetSize?: number | null;
  assetSha256?: string | null;
  htmlUrl?: string;
  [key: string]: unknown;
}
interface UpdateCache {
  etag?: string | null;
  checkedAt?: number;
  payload?: UpdatePayload;
  pendingName?: string | null;
  [key: string]: unknown;
}
interface UpdateFileLike {
  verifyUpdateFile(file: string, metadata: UpdatePayload): Promise<{ sha256: string; size: number }>;
  isOwnUpdateArtifact(p: string, userData: string): boolean;
}
interface AutoUpdateEnv {
  enabled: boolean;
  isPackaged: boolean;
  isPortable: boolean;
  isStore: boolean;
  hasUpdateYml: boolean;
}
interface AutoUpdateLike {
  shouldApplyUpdateState(cur: string, next: string): boolean;
  shouldAutoUpdate(env: AutoUpdateEnv): { ok: boolean; reason?: string };
  statusText(state: string, info: Record<string, unknown>): string;
  canInstall(opts: { downloaded: boolean; userConfirmed: boolean; busy: boolean }): { ok: boolean; reason?: string };
  cmpVersion(a: unknown, b: unknown): number;
}
interface UpdateInfo { version?: string; releaseNotes?: unknown }
interface UpdaterResult { updateInfo?: UpdateInfo | null }
interface AutoUpdaterLike {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  __heheBound?: boolean;
  on(event: string, listener: (...args: never[]) => void): void;
  checkForUpdates(): Promise<UpdaterResult | null | undefined>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
}
interface SpawnedChildLike { once(event: string, cb: (...args: never[]) => void): void }
interface DownloadLibLike {
  assertHttpUrl(url: unknown): void;
  download(url: string, out: string, id: string, ctrl: AbortController, name: string, opts: { send: SendFn }): Promise<unknown>;
}
interface ReleaseNotesLike {
  list(dir: string): unknown;
  read(dir: string, version: string): unknown;
}
interface UpdateJobsLike {
  size?: number;
  set(id: string, v: { cancel(): void }): void;
  delete(id: string): void;
}
type Group = Record<string, string>;
interface ChannelsLike { APP: Group; UPDATE: Group; NET: Group }
interface UpdateDeps {
  handle: (channel: string, listener: (...args: never[]) => unknown) => void;
  prefsGet: (key: string) => unknown;
  send: SendFn;
  psSingleQuote: (s: unknown) => string;
  spawnDetached: (cmd: string, args: string[], opts: Record<string, unknown>) => SpawnedChildLike | null | undefined;
  storeGet: (key: string, def?: unknown) => unknown;
  storeSet: (key: string, val: unknown) => void;
  jobs: UpdateJobsLike;
  crashLogDir: () => string;
  isQuittingRef: { get(): boolean; set(v: boolean): void };
  nextJobSeq: () => number;
  setLatestCancelable: (fn: () => void) => void;
}
interface GitHubAsset {
  name: string;
  digest?: string;
  browser_download_url: string;
  size: number;
}
interface GitHubRelease {
  tag_name?: string;
  assets?: GitHubAsset[];
  body?: string;
  html_url?: string;
}

const fs = require('fs') as FsLike;
const path = require('path') as PathLike;
/* app.getPath / app.isPackaged 是只读的进程级 API，直接 require 即可 */
const { app } = require('electron') as { app: ElectronAppLike };
const fsp = require('fs/promises') as FspLike;
const CH = require('../lib/channels').CHANNELS as ChannelsLike;
const autoUpdate = require('../lib/auto-update') as AutoUpdateLike;
/* 纯逻辑模块：路径守卫与「更新文件替换脚本」的生成 */
const pathGuard = require('../lib/path-guard') as PathGuardLike;
const updateFile = require('../lib/update-file') as UpdateFileLike;
const psScript = require('../lib/ps-script') as { withBom(s: string): string };     // 更新/回滚脚本的 UTF-8 BOM 约定
const crashLog = require('../lib/crash-log') as { clearMarker(dir: string): void };
const releaseNotes = require('../lib/release-notes') as ReleaseNotesLike;
const downloadLib = require('../lib/download') as DownloadLibLike;

function errMsgOf(e: unknown): unknown {
  return e ? (e as { message?: unknown }).message : e;
}

export = function register(ctx: UpdateDeps) {
  const {
    handle, prefsGet, send, psSingleQuote, spawnDetached, storeGet, storeSet, jobs,
    crashLogDir, isQuittingRef, nextJobSeq, setLatestCancelable,
  } = ctx;

  /* ================= IPC: 检查更新（GitHub Releases；NSIS 安装版走 electron-updater） ================= */
  // ETag 条件请求 + 本地缓存：命中缓存/304 时不消耗匿名限流配额（60 次/时/IP）
  /* 【缓存时长可配置】设置 → 通用 → 更新检查缓存（0~72 小时）。
   * 0 表示不缓存（每次都真查），这是"我想第一时间拿到新版"的人要的。
   * 现读而不是在模块加载时算一次：设置页改完立刻生效。
   * 默认值来自 lib/prefs-spec.js 的规格表，这里不再写第二份。 */
  function updateTtlMs(): number {
    const h = prefsGet('updateTtlHours');
    const hours = (typeof h === 'number' && h >= 0) ? h : 6;
    return hours * 3600 * 1000;
  }
  const UPDATE_API = 'https://api.github.com/repos/xiaohetaoo/hehe-toolbox/releases/latest';
  /* 安装版走 electron-updater 时没有 GitHub 资产字段，但设置页在
   * 「有更新但拿不到 assetUrl」时会回退显示这个页面地址。必须给真实链接，
   * 否则文案会拼出 `请到 GitHub Releases 下载：undefined`。 */
  const RELEASES_URL = 'https://github.com/xiaohetaoo/hehe-toolbox/releases/latest';
  /* 设置 → 关于 → 更新历史。列表只回元数据，点开某一版才读正文；
   * 目录跟着 app.asar 走（package.json 的 build.files 已包含
   * docs/release-notes），开发态就是仓库根目录。 */
  handle(CH.APP.UPDATE_HISTORY, (e: unknown, version: unknown) => {
    const dir = path.join(app.getAppPath(), 'docs', 'release-notes');
    if (version === undefined || version === null || version === '') {
      return { currentVersion: app.getVersion(), versions: releaseNotes.list(dir) };
    }
    return releaseNotes.read(dir, version as string);
  });
  function updateCacheGet(): UpdateCache | null {
    const c = storeGet('updateCache', null);
    return c && typeof c === 'object' ? c as UpdateCache : null;
  }
  function updateCacheSet(patch: Partial<UpdateCache>): void {
    storeSet('updateCache', Object.assign({}, updateCacheGet() || {}, patch));
  }
  // force 节流：设置页连点「检查更新」不应连发请求（防止打满限流配额）
  const UPDATE_FORCE_MIN_GAP = 10 * 1000;
  let lastForceCheckAt = 0;
  /* 【检查更新抽成函数，供 IPC handler 与「启动时自动检查」共用】
   * 原来整段逻辑内联在 handle(CH.UPDATE.CHECK) 里；启动自动检查也要用同一套
   * （缓存、ETag、节流、双引擎），复制一份必然会漂移。
   * @param {{force?:boolean}} [opts]
   * @returns {Promise<object>} 与 IPC 返回的数据同形
   */
  function forceCheckThrottle(): Record<string, unknown> | null {
    const since = Date.now() - lastForceCheckAt;
    if (since >= UPDATE_FORCE_MIN_GAP) { lastForceCheckAt = Date.now(); return null; }
    const cached = updateCacheGet();
    if (cached && cached.payload) {
      return Object.assign({}, cached.payload, { cached: true, throttled: true, retryAfter: Math.ceil((UPDATE_FORCE_MIN_GAP - since) / 1000) });
    }
    throw new Error('检查更新太频繁，请稍后再试（' + Math.ceil((UPDATE_FORCE_MIN_GAP - since) / 1000) + ' 秒后可用）');
  }

  async function tryElectronUpdater(current: string): Promise<Record<string, unknown> | null> {
    try {
      /* 商店版最先排除；手动检查也不能碰 electron-updater。 */
      const canUseUpdater = process.windowsStore !== true &&
        process.env.HEHE_PORTABLE !== '1' && app.isPackaged &&
        fs.existsSync(path.join(process.resourcesPath || '', 'app-update.yml'));
      if (!canUseUpdater) return null;
      const { autoUpdater } = require('electron-updater') as { autoUpdater: AutoUpdaterLike };
      /* 必须显式关掉 electron-updater 默认的自动下载与退出时静默安装。 */
      autoUpdater.autoDownload = false;
      autoUpdater.autoInstallOnAppQuit = false;
      const res = await autoUpdater.checkForUpdates();
      const ver = res && res.updateInfo && res.updateInfo.version;
      if (!ver || cmpVer(ver, current) <= 0) return null;
      return {
        current, latest: ver, hasUpdate: true, engine: 'electron-updater',
        notes: String((res && res.updateInfo && res.updateInfo.releaseNotes) || '').slice(0, 4000),
        assetUrl: null, assetName: null, assetSize: null, assetSha256: null,
        htmlUrl: RELEASES_URL,
      };
    } catch (e) {
      console.warn('[update] electron-updater 不可用，回退 GitHub API：', errMsgOf(e));
      return null;
    }
  }

  function releaseAssetDigest(asset: GitHubAsset | undefined): string | null {
    const m = /^sha256:([0-9a-f]{64})$/.exec((asset && asset.digest) || '');
    return m ? m[1] : null;
  }

  function buildReleasePayload(j: GitHubRelease, current: string): UpdatePayload {
    const latest = (j.tag_name || '').replace(/^v/, '');
    const asset = (j.assets || []).find(a => /^hehe-toolbox-Portable-.*\.exe$/.test(a.name));
    return {
      current, latest, hasUpdate: cmpVer(latest, current) > 0, engine: 'github',
      notes: (j.body || '').slice(0, 4000), assetUrl: asset ? asset.browser_download_url : null, assetName: asset ? asset.name : null,
      assetSize: asset ? asset.size : null, assetSha256: releaseAssetDigest(asset), htmlUrl: j.html_url || ''
    };
  }

  async function fetchGitHubRelease(current: string, cached: UpdateCache | null): Promise<UpdatePayload> {
    const headers: Record<string, string> = { 'User-Agent': 'hehe-update', Accept: 'application/vnd.github+json' };
    if (cached && cached.etag) headers['If-None-Match'] = cached.etag;
    const r = await fetch(UPDATE_API, { headers, signal: AbortSignal.timeout(15000) });
    if (r.status === 304 && cached && cached.payload) {
      updateCacheSet({ checkedAt: Date.now() });
      return Object.assign({}, cached.payload, { cached: true, notModified: true, cacheAge: 0 });
    }
    if (!r.ok) throw new Error('GitHub API HTTP ' + r.status);
    const payload = buildReleasePayload(await r.json() as GitHubRelease, current);
    updateCacheSet({ etag: r.headers.get('etag') || null, checkedAt: Date.now(), payload });
    return payload;
  }

  function updateCheckFailure(err: unknown, cached: UpdateCache | null): Error {
    if (cached && cached.payload) {
      const age = Math.round((Date.now() - (cached.checkedAt || 0)) / 3600000);
      return new Error('检查更新失败（网络）：' + String(errMsgOf(err)) + '（已使用 ' + age + ' 小时前的缓存，当前已知最新 v' + cached.payload.latest + '）');
    }
    return new Error('检查更新失败（网络）：' + String(errMsgOf(err)));
  }

  /* 【检查更新抽成函数，供 IPC handler 与「启动时自动检查」共用】
   * @param {{force?:boolean}} [opts]
   * @returns {Promise<Record<string, unknown>>} 与 IPC 返回的数据同形 */
  async function updateCheckImpl(opts?: { force?: boolean }): Promise<Record<string, unknown>> {
    const o = opts || {};
    const current = app.getVersion();
    const force = !!o.force;
    if (force) {
      const throttled = forceCheckThrottle();
      if (throttled) return throttled;
    }
    const inst = await tryElectronUpdater(current);
    if (inst) return inst;
    // 缓存未过期且非强制刷新：直接返回，完全不发请求
    const cached = updateCacheGet();
    if (cached && cached.payload && !force && Date.now() - (cached.checkedAt || 0) < updateTtlMs()) {
      return Object.assign({}, cached.payload, { cached: true, cacheAge: Math.round((Date.now() - (cached.checkedAt as number)) / 60000) });
    }
    try {
      return await fetchGitHubRelease(current, cached);
    } catch (err) {
      throw updateCheckFailure(err, cached);
    }
  }

  handle(CH.UPDATE.CHECK, async (e: unknown, opts: unknown = {}) => updateCheckImpl(opts as { force?: boolean }));

  /* ================= 自动更新（NSIS 安装版）=================
   * 走 electron-updater 自己的下载链路，不复用手动下载那套 —— 那套是
   * 「查 GitHub API → 下载 zip 里的 exe → 校验 → spawn 替换脚本」，
   * 面向便携版；安装版的 electron-updater 有自己的差分下载与安装器调用，
   * 混用会两边都不对。
   *
   * 【关键边界】autoUpdateMaybeDownload 只**下载**，不安装。
   * 安装必须经 UPDATE.INSTALL_NOW（用户点确认）。这条由
   * lib/auto-update.js 的 canInstall 守着，有 28 条测试。 */
  let autoUpdaterRef: AutoUpdaterLike | false | null = null;
  let autoUpdateState = 'idle';
  let autoUpdateInfo: Record<string, unknown> = {};

  /** 惰性取 electron-updater；不可用时返回 null（便携版/开发模式/未装） */
  function getAutoUpdater(): AutoUpdaterLike | null {
    if (autoUpdaterRef !== null) return autoUpdaterRef || null;
    try {
      /* 【只在真正需要时才 require】开发模式下如果顶层就 require，
       * 每次启动都会加载这堆东西，而 99% 的情况用不到。 */
      const mod = require('electron-updater') as { autoUpdater?: AutoUpdaterLike | null };
      autoUpdaterRef = mod.autoUpdater || null;
    } catch (e) {
      autoUpdaterRef = false;
      console.log('[update] electron-updater 不可用：' + String(errMsgOf(e)));
    }
    return autoUpdaterRef || null;
  }

  /** 把状态变化推给渲染层（界面据此显示进度）。非法转移返回 false，成功返回 true。 */
  function pushAutoUpdateState(next: string, info?: Record<string, unknown>): boolean {
    /* 【同状态刷新也要放行】`download-progress` 每条事件都在 downloading
     * 状态下再次调用本函数更新 percent；而 canTransition('downloading',
     * 'downloading') 为 false —— 若只判 canTransition，第一次之后的进度
     * 通知会被全部丢弃，界面上的百分比永远停在 undefined（下载进度条
     * 走到 0% 卡住）。用 shouldApplyUpdateState：跨状态仍严格按状态机，
     * 同状态允许原地刷新 info。 */
    if (!autoUpdate.shouldApplyUpdateState(autoUpdateState, next)) {
      /* 非法转移直接忽略：状态机乱序比"少显示一帧"更糟 —— 用户会看到
       * 进度条从 100% 跳回 30%，以为下载重来了。 */
      return false;
    }
    autoUpdateState = next;
    autoUpdateInfo = Object.assign({}, info || {});
    try { send(CH.UPDATE.STATE_PUSH, { state: next, info: autoUpdateInfo }); } catch (e) { /* 窗口可能已销毁 */ }
    return true;
  }

  /** 判断当前环境能不能走自动更新 */
  function autoUpdateEnv(): AutoUpdateEnv {
    const resources = (process as unknown as { resourcesPath?: string }).resourcesPath || '';
    return {
      enabled: prefsGet('autoUpdate') === true,
      isPackaged: app.isPackaged === true,
      /* 便携版由 electron-builder 注入的环境变量判定 */
      isPortable: process.env.HEHE_PORTABLE === '1' || !!process.env.PORTABLE_EXECUTABLE_FILE,
      /* 【商店版】微软商店硬性规定应用内不能自更新，更新只能走商店。
       * Electron 在 MSIX/AppX 打包时会设 process.windowsStore。
       * 这个判断在 lib/auto-update.js 里排在最前面，不会被别的条件放过。 */
      isStore: (process as unknown as { windowsStore?: boolean }).windowsStore === true,
      hasUpdateYml: !!(resources && fs.existsSync(path.join(resources, 'app-update.yml'))),
    };
  }

  /**
   * 查到有新版后尝试后台下载。
   * 【失败一律静默】用户没主动点"检查更新"，后台失败了不该弹窗打扰。
   */
  async function autoUpdateMaybeDownload(info?: { latest?: unknown } | null): Promise<void> {
    const env = autoUpdateEnv();
    const verdict = autoUpdate.shouldAutoUpdate(env);
    if (!verdict.ok) {
      console.log('[update] 跳过自动更新：' + verdict.reason);
      return;
    }
    const au = getAutoUpdater();
    if (!au) return;
    /* 【必须先领 checking 再查】状态机只允许 idle→checking→available→
     * downloading→downloaded；原实现从 idle 直接推 available，被 canTransition
     * 静默拒绝，后面的 downloading/downloaded 也一并非法，AUTO_STATE 永远
     * 停在 idle，设置页看不到进度、永远拿不到安装按钮。同时把 checking 当
     * 单飞闸：已经在检查/下载中时再调直接返回。 */
    if (!pushAutoUpdateState('checking', { version: info && info.latest })) return;
    try {
      /* 【事件只绑一次】重复绑会让同一个进度推多次，界面闪。
       * au 是模块级单例，所以用标记防重入。 */
      if (!au.__heheBound) {
        au.__heheBound = true;
        au.on('download-progress', (p: { percent?: number } | null | undefined) => {
          pushAutoUpdateState('downloading', { version: autoUpdateInfo.version, percent: p && p.percent });
        });
        au.on('update-downloaded', (d: { version?: string } | null | undefined) => {
          /* 【下完不自动装】只把状态推到「等你点安装」。
           * 这里绝不能调 quitAndInstall() —— 那会在用户不知情时重启。 */
          pushAutoUpdateState('downloaded', {
            version: (d && d.version) || autoUpdateInfo.version,
          });
        });
        au.on('error', (err: { message?: unknown } | null | undefined) => {
          pushAutoUpdateState('error', { error: err && err.message });
          console.log('[update] 自动更新出错（静默）：' + (err && err.message));
        });
      }
      /* autoDownload=false：我们手动控制什么时候真正下（避免 checkForUpdates
       * 自己就下了，那样上面的状态机推不到 downloading）。 */
      au.autoDownload = false;
      au.autoInstallOnAppQuit = false;
      const res = await au.checkForUpdates();
      if (!res || !res.updateInfo) { pushAutoUpdateState('idle', {}); return; }
      /* 【再判一次版本】checkForUpdates 拿到的不一定和 GitHub API 那次一致
       * （中间可能有新版发布），以 electron-updater 的结果为准。 */
      if (autoUpdate.cmpVersion(res.updateInfo.version, app.getVersion()) <= 0) {
        pushAutoUpdateState('idle', {});
        return;
      }
      pushAutoUpdateState('available', { version: res.updateInfo.version });
      pushAutoUpdateState('downloading', { version: res.updateInfo.version });
      await au.downloadUpdate();
    } catch (e) {
      pushAutoUpdateState('error', { error: errMsgOf(e) });
      console.log('[update] 自动下载失败（静默）：' + String(errMsgOf(e)));
    }
  }

  /** 查询当前自动更新状态（渲染层订阅/刷新时用） */
  handle(CH.UPDATE.AUTO_STATE, () => ({
    state: autoUpdateState,
    info: autoUpdateInfo,
    text: autoUpdate.statusText(autoUpdateState, autoUpdateInfo),
    /* 能不能现在装 —— 由纯逻辑判，渲染层不必自己算 */
    readyToInstall: autoUpdateState === 'downloaded',
  }));

  /**
   * 用户点了「立即重启安装」。
   * 【为什么单独一个通道】下载可以静默，安装必须有明确意图。
   * 这个通道被调用本身就等于 userConfirmed = true。
   */
  handle(CH.UPDATE.INSTALL_NOW, async () => {
    if (autoUpdateState !== 'downloaded') {
      throw new Error('还没有下载好的更新包');
    }
    /* 【有任务在跑时拒绝】用户可能正在压制 20 分钟的视频，
     * 重启等于把活扔掉。让他等任务结束再装。 */
    const busy = typeof jobs.size === 'number' && jobs.size > 0;
    const verdict = autoUpdate.canInstall({ downloaded: true, userConfirmed: true, busy });
    if (!verdict.ok) {
      throw new Error(verdict.reason === 'busy'
        ? '有任务正在运行，请等它结束后再安装更新'
        : '更新尚未准备好（' + verdict.reason + '）');
    }
    const au = getAutoUpdater();
    if (!au) throw new Error('自动更新组件不可用');
    /* isSilent=false：让安装器显示界面，用户能看到发生了什么。
     * isForceRunAfter=true：装完自动启动新版本。 */
    au.quitAndInstall(false, true);
    return { ok: true };
  });

  // 便携版引导替换：下载好的新版 exe 覆盖当前 exe，随后自动重启
  // 便携版无静默自升级能力（electron-builder portable 每次启动都解压到临时目录），
  // 只能在进程退出后用外部脚本完成替换，因此走 PowerShell 脚本 + app.exit()。
  /* 【psSingleQuote 用注入的那一份，不在这里重写】
   * 域里原本有一份一模一样的本地副本，与 main.js 顶层的同名函数重复。
   * 拆出来时两者撞名（SyntaxError: Identifier has already been declared）。
   * 更要紧的是：转义规则只该有一份 —— 两份分叉就是命令注入的风险。 */
  /* 【升级应用必须单飞】
   * 这个 handler 的结尾会 spawn 一个替换脚本、1 秒后 app.exit()。
   * 渲染层那个「立即重启升级」按钮在拿到返回值之前是可以连点的（它当时还没被
   * disable），两次 IPC 会在那 1 秒窗口里都走到 spawn —— 两个 PowerShell 脚本
   * 同时 Copy-Item 同一个 target.exe，各自先写 target.bak.<时间戳>，
   * 中途可能读到半个 exe 触发「替换后大小不符」，回滚用的又是对方刚写了一半的
   * 备份。最坏结果是 target.exe 变成半截，用户再也打不开。
   * 用一个模块级标志挡住第二次即可 —— 升级本来就不可能并行。 */
  let updateApplying = false;
  let updateApplyingCommitted = false;
  handle(CH.UPDATE.APPLY, async (e: unknown, rawOpts: unknown = {}) => {
    let opts = rawOpts as Record<string, unknown>;
    if (!opts || typeof opts !== 'object') opts = {};
    if (updateApplying) throw new Error('升级已经在进行中，请稍候（应用即将自动重启）。');
    updateApplying = true;
    try {
      return await updateApplyImpl(opts);
    } catch (err) {
      /* 校验失败等「还没开始替换」的错误要把标志放开，让用户能重试；
       * 一旦走到 spawn 脚本那一步，进程 1 秒后就退出了，放不放开都无所谓。 */
      if (!updateApplyingCommitted) updateApplying = false;
      throw err;
    }
  });

  async function updateApplyImpl(opts: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const newExe = (opts && opts.newExe) as string;
    if (!newExe || !fs.existsSync(newExe)) throw new Error('新版文件不存在，请先完成下载');
    const metadata = (updateCacheGet() || {}).payload;
    const { target, verified } = await verifyUpdateSource(newExe, metadata);
    const scriptDir = path.join(app.getPath('userData'), 'update');
    await fsp.mkdir(scriptDir, { recursive: true });
    const script = path.join(scriptDir, 'apply-update.ps1');
    // 备份原 exe：升级失败时用户可双击回滚，脚本自身也会在启动失败时尝试回滚
    const backup = target + '.bak';
    const rollbackScript = path.join(scriptDir, 'rollback.ps1');
    const myPid = process.pid;
    // 注意：$PID 是 PowerShell 自动变量（只读），这里必须换个名字
    const ps = [
      '$ErrorActionPreference = "Stop"',
      /* 不能假定 Get-FileHash 一定可用：从 PowerShell 7 终端启动时继承的 PSModulePath 会让 5.1 找不到 Utility 模块。 */
      'function Get-Sha([string]$p) {',
      '  $cmd = Get-Command Get-FileHash -ErrorAction SilentlyContinue',
      '  if ($cmd) { return (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash }',
      '  $sha = [System.Security.Cryptography.SHA256]::Create()',
      '  $fs = [System.IO.File]::Open($p, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)',
      '  try { return ([BitConverter]::ToString($sha.ComputeHash($fs)) -replace "-", "") } finally { $fs.Dispose(); $sha.Dispose() }',
      '}',
      '$targetPid = ' + myPid,
      '$newExe = ' + psSingleQuote(newExe),
      '$target = ' + psSingleQuote(target),
      '$backup = ' + psSingleQuote(backup),
      '$expectedSha256 = ' + psSingleQuote(verified.sha256),
      '$expectedSize = ' + verified.size,
      '$replacing = $false',
      '$log = Join-Path $env:TEMP ("hehe-update-" + [DateTime]::Now.ToString("yyyyMMdd-HHmmss") + ".log")',
      'try {',
      '  $deadline = [DateTime]::Now.AddSeconds(90)',
      '  while ((Get-Process -Id $targetPid -ErrorAction SilentlyContinue) -and ([DateTime]::Now -lt $deadline)) { Start-Sleep -Milliseconds 300 }',
      '  Start-Sleep -Milliseconds 600',
      '  if ((Get-Item -LiteralPath $newExe).Length -ne $expectedSize -or (Get-Sha $newExe) -ne $expectedSha256) { throw "更新包在校验后发生变化，已拒绝替换" }',
      // 1) 备份旧版，但**不要覆盖上一份备份**：
      //    原实现是 Copy-Item -Force 直接盖掉 .bak，用户连续升级两次后，
      //    更早的那个版本就永久丢了（回滚只能回到上一个版本）。
      //    改成带时间戳的多份备份：target.bak（最近一次）+ target.bak.<时间戳>（历史）
      '  if (Test-Path -LiteralPath $target) {',
      '    $stamp = [DateTime]::Now.ToString("yyyyMMdd-HHmmss")',
      '    Copy-Item -LiteralPath $target -Destination ($backup + "." + $stamp) -Force',
      '    Copy-Item -LiteralPath $target -Destination $backup -Force',
      '  }',
      // 2) 记录源文件大小，替换后校验：Copy-Item 中途失败会留下半个 exe，
      //    而 target.exe 正是用户唯一的启动入口
      '  $srcLen = (Get-Item -LiteralPath $newExe).Length',
      '  $replacing = $true',
      '  Copy-Item -LiteralPath $newExe -Destination $target -Force',
      '  $dstLen = (Get-Item -LiteralPath $target).Length',
      '  if ($dstLen -ne $srcLen) { throw ("替换后大小不符：" + $dstLen + " != " + $srcLen) }',
      '  if ((Get-Sha $target) -ne $expectedSha256) { throw "替换后摘要不符" }',
      '  Add-Content -LiteralPath $log -Value ("replaced: " + $target)',
      '} catch {',
      '  Add-Content -LiteralPath $log -Value ("failed: " + $_.Exception.Message)',
      // 替换失败则把备份还原回去；还原后复核摘要，避免把半截文件当成已恢复。
      '  $restoreOk = $false',
      '  try {',
      '    if ($replacing -and (Test-Path -LiteralPath $backup)) {',
      '      Copy-Item -LiteralPath $backup -Destination $target -Force',
      '      $bh = Get-Sha $backup',
      '      $th = Get-Sha $target',
      '      if ($bh -eq $th) { $restoreOk = $true; Add-Content -LiteralPath $log -Value "restored-from-backup" }',
      '      else { Add-Content -LiteralPath $log -Value "restore-hash-mismatch" }',
      '    }',
      '  } catch { Add-Content -LiteralPath $log -Value ("restore-failed: " + $_.Exception.Message) }',
      '  if ($replacing -and -not $restoreOk) { Add-Content -LiteralPath $log -Value ("manual-restore-required: " + $backup) }',
      '  Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue',
      '  exit 1',
      '}',
      // 3) 启动新版。启动失败时**保留下载包**：用户手里还得有新版可以手动重试，
      //    原实现是无条件删除 newExe，等于把用户唯一的「新版文件」也弄没了。
      '$launched = $false',
      'try { Start-Process -FilePath $target; $launched = $true }',
      'catch { Add-Content -LiteralPath $log -Value ("launch-failed: " + $_.Exception.Message) }',
      'if (-not $launched) {',
      '  Add-Content -LiteralPath $log -Value "kept-new-exe-for-retry"',
      '} else {',
      // 新版成功拉起后删除下载包（避免每次升级都留一份 90MB+）
      '  try { if ($newExe -ne $target) { Remove-Item -LiteralPath $newExe -Force -ErrorAction SilentlyContinue } } catch {}',
      '}',
      'Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue'
    ].join('\r\n');
    // 回滚脚本：任何时候双击即可退回升级前的版本
    const rb = [
      '$ErrorActionPreference = "Stop"',
      'function Get-Sha([string]$p) {',
      '  $cmd = Get-Command Get-FileHash -ErrorAction SilentlyContinue',
      '  if ($cmd) { return (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash }',
      '  $sha = [System.Security.Cryptography.SHA256]::Create()',
      '  $fs = [System.IO.File]::Open($p, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)',
      '  try { return ([BitConverter]::ToString($sha.ComputeHash($fs)) -replace "-", "") } finally { $fs.Dispose(); $sha.Dispose() }',
      '}',
      '$target = ' + psSingleQuote(target),
      '$backup = ' + psSingleQuote(backup),
      '$log = Join-Path $env:TEMP ("hehe-rollback-" + [DateTime]::Now.ToString("yyyyMMdd-HHmmss") + ".log")',
      'try {',
      '  if (-not (Test-Path -LiteralPath $backup)) { throw "备份文件不存在：$backup" }',
      // 停进程必须按 exe 的完整路径匹配：便携版进程名是 hehe-toolbox-Portable-x.y.z
      // （即 exe 文件名），写死 "核核工具箱" 永远匹配不上 → 旧 exe 被占用 → Copy-Item 失败
      // → 回滚中止。便携版恰是主要分发形态，等于回滚脚本对绝大多数用户都不可用。
      '  Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $target } | Stop-Process -Force -ErrorAction SilentlyContinue',
      '  Start-Sleep -Milliseconds 800',
      '  Copy-Item -LiteralPath $backup -Destination $target -Force',
      '  $bh = Get-Sha $backup',
      '  $th = Get-Sha $target',
      '  if ($bh -ne $th) { throw "回滚后摘要不符：$target" }',
      '  Add-Content -LiteralPath $log -Value ("rolled-back: " + $target)',
      '} catch { Add-Content -LiteralPath $log -Value ("rollback-failed: " + $_.Exception.Message); exit 1 }',
      // 回滚本身成功后再尝试启动；启动失败只记 launch-failed，不能把已经还原成功的回滚标成失败。
      'try { Start-Process -FilePath $target } catch { Add-Content -LiteralPath $log -Value ("launch-failed: " + $_.Exception.Message) }'
    ].join('\r\n');
    /* 【必须带 BOM 写盘，否则升级永远不生效】
     * Windows PowerShell 5.1 对无 BOM 的 .ps1 按系统 ANSI 代码页解码，
     * 而脚本里嵌的 `$newExe` 恒含中文（userData = %APPDATA%\核核工具箱）：
     * 乱码 → Get-Item 抛错 → catch → exit 1，主进程此时已经 exit，用户
     * 重启回来还是旧版。实测（PS 5.1）：无 BOM 的 Test-Path 输出 MISSING，
     * 加 BOM 输出 EXISTS。rollback.ps1 同样要加，否则「双击回退」的兜底
     * 也是坏的。编码约定收在 lib/ps-script.js，有真跑 PowerShell 的测试。 */
    await fsp.writeFile(script, psScript.withBom(ps), 'utf8');
    await fsp.writeFile(rollbackScript, psScript.withBom(rb), 'utf8');
    const spawnArgs = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', script];
    if (opts && opts.dryRun) {
      updateApplying = false;   // 演练没有真的启动替换脚本，单飞标志必须复位
      return { ok: true, dryRun: true, script, rollbackScript, target, newExe, backup, args: spawnArgs };
    }
    /* 【走 spawnDetached，不要裸 spawn().unref()】
     * 这句是「让替换脚本脱离父进程活下去」的典型写法，原来只有 unref ——
     * powershell.exe 起不来时异步 emit 的 'error' 没有任何监听，
     * 会升级成 uncaughtException。而这里恰好在**即将退出**的时刻：
     * 崩溃日志会写进一份本该是「正常退出完成更新」的记录里，
     * 用户下次看到「上次异常退出」却完全找不到对应现象。
     * spawnDetached 已经挂了空 error 监听并 unref。 */
    /* 【起不来就不能假装「正在升级」】
     * 原实现把 spawnDetached 的返回值丢掉，然后无条件 1 秒后 app.exit(0)。
     * 而 powershell.exe 被杀软隔离 / AppLocker 禁掉 / PATH 异常时：
     *   · 同步失败 → spawnDetached 返回 null（已有注释说明）
     *   · 异步失败（最常见：ENOENT）→ 只 emit 'error'，返回值仍是个对象
     * 两种都不会抛，于是「包没替换、日志没写、应用已退出」，用户只会觉得
     * 升级按钮没用（与「脚本无 BOM」是同一个用户症状，排错时极易混淆）。
     *
     * 现在：① 用绝对路径调 powershell.exe，绕开 PATH；
     *      ② 等 'spawn' 或 'error'（上限 400ms）确认真的起来了；
     *      ③ 没起来就把单飞标志放开并抛错，界面能显示原因，应用不退出。 */
    const psExe = path.join(process.env.SystemRoot || 'C:\\Windows',
      'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const psStarted = await startUpdateScript(psExe, spawnArgs);
    if (!psStarted) {
      updateApplying = false;
      throw new Error('无法启动更新脚本（powershell.exe 不可用或被安全软件拦截）');
    }
    /* 替换脚本已经起来了：此后不再允许第二次 apply（标志也就不必再放开） */
    updateApplyingCommitted = true;
    /* 【退出前必须手动清会话标记】
     * 这里用的是 app.exit(0) 而不是 app.quit()：更新替换要尽快让出文件句柄，
     * 而 app.exit 会**跳过 will-quit 等所有退出钩子**（Electron 文档明确如此）。
     * 而会话标记正是在 will-quit 里删的 —— 不补这一句的话：
     *   每次自动更新重启 → 标记残留 → 下次启动误报「上次异常退出」，
     *   用户会以为程序坏了。这是最容易误报的一条路径，因为更新重启很常见。
     * （实测：app.exit 不触发 will-quit；app.quit 触发。） */
    try { crashLog.clearMarker(crashLogDir()); } catch (err) { /* 清理失败不挡升级 */ }
    // 给脚本 ~1 秒启动时间后退出，脚本会等待本进程消失再替换
    setTimeout(() => { try { isQuittingRef.set(true); app.exit(0); } catch (err) { app.quit(); } }, 1000);
    return { ok: true, target, newExe, backup, rollbackScript, script };
  }

  async function verifyUpdateSource(newExe: string, metadata: UpdatePayload | undefined): Promise<{ target: string; verified: { sha256: string; size: number } }> {
    const updateDir = path.join(app.getPath('userData'), 'update');
    if (!metadata || path.basename(newExe) !== metadata.assetName ||
        pathGuard.canonical(path.dirname(newExe)) !== pathGuard.canonical(updateDir)) {
      throw new Error('更新包与检查结果不匹配，请重新检查并下载更新');
    }
    const verified = await updateFile.verifyUpdateFile(newExe, metadata);
    /* 替换目标只认打包器注入的原始 exe 或 Electron 当前可执行文件，绝不接受渲染层参数。 */
    const target = process.env.PORTABLE_EXECUTABLE_FILE || app.getPath('exe');
    if (!/\.exe$/i.test(target)) throw new Error('目标不是可执行文件，无法自动替换：' + target);
    if (path.resolve(target).toLowerCase() === path.resolve(newExe).toLowerCase()) throw new Error('新旧文件相同，无需替换');
    return { target, verified };
  }

  async function startUpdateScript(psExe: string, spawnArgs: string[]): Promise<boolean> {
    const psChild = fs.existsSync(psExe) ? spawnDetached(psExe, spawnArgs, { detached: true, stdio: 'ignore' }) : null;
    if (!psChild) return false;
    return await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(true), 400);
      psChild.once('spawn', () => { clearTimeout(timer); resolve(true); });
      psChild.once('error', () => { clearTimeout(timer); resolve(false); });
    });
  }

  // 清理 update 下载目录里「已经应用过」的旧安装包。
  // 关键：刚下载、还没安装的新包绝不能删——它正是接下来 update:apply 要用的文件。
  // 原实现把该目录下所有 hehe-toolbox-Portable-*.exe 一律删光，于是“下载完切走再回关于页”
  // 就把 90MB+ 白下了一遍，而且没有任何提示。
  // 判据：文件名里的版本号 <= 当前运行版本，说明那份包要么是当前版本、要么早已被取代，
  // 留着纯属占地方；只有版本号 > 当前版本、且没被 update:apply 记录为已应用的，才保留。
  function updatePendingGet(): UpdateCache { return updateCacheGet() || {}; }
  /* .bak 回收：每次升级都会在 exe 旁留下两套备份
   *   <exe>.bak              最近一次（回滚用）
   *   <exe>.bak.<时间戳>      历史（防「连续升级两次把更早那版挤掉」）
   * 时间戳那套**从来没人清理**，升几次就在用户目录里堆几份 100MB。
   * 这里只保留最近 N 份时间戳备份：
   *   - 最新的 1 份一定留（万一刚升级的新版起不来，还要靠它）；
   *   - .bak 本身永远不动（那是脚本自动回滚会读的那份）。
   * 只看文件名里的时间戳（yyyyMMdd-HHmmss），不依赖文件时间 ——
   * 拷来拷去会改 mtime，但那不代表「备份的新旧顺序」。 */
  async function pruneExeBackups(exePath: string, keep = 3): Promise<{ removed: number; bytes: number }> {
    const dir = path.dirname(exePath);
    const base = path.basename(exePath);
    const prefix = base + '.bak.';
    let names: string[];
    try { names = await fsp.readdir(dir); } catch (e) { return { removed: 0, bytes: 0 }; }

    const stamped = names
      .filter((n) => n.startsWith(prefix))
      .map((n) => ({ n, stamp: n.slice(prefix.length) }))
      .filter((x) => /^\d{8}-\d{6}$/.test(x.stamp))
      // 时间戳字符串可以直接按字典序比较（定宽、从大到小 = 新到旧）
      .sort((a, b) => (a.stamp < b.stamp ? 1 : a.stamp > b.stamp ? -1 : 0));

    let removed = 0, bytes = 0;
    for (const item of stamped.slice(keep)) {
      const full = path.join(dir, item.n);
      try {
        const st = await fsp.stat(full);
        await fsp.unlink(full);
        removed++; bytes += st.size;
      } catch (e) { /* 被占用/已删除：跳过 */ }
    }
    return { removed, bytes };
  }

  handle(CH.UPDATE.CLEANUP, async () => {
    const dir = path.join(app.getPath('userData'), 'update');
    const current = app.getVersion();
    const pendingName = (updatePendingGet().pendingName || null) as string | null; // 正在等待安装的那份
    let removed = 0, bytes = 0, kept = 0;
    try {
      for (const n of await fsp.readdir(dir)) {
        if (!/^hehe-toolbox-Portable-.*\.exe$/i.test(n)) continue;
        const vm = n.match(/hehe-toolbox-Portable-(.+?)\.exe$/i);
        const ver = vm ? vm[1] : '';
        // 待安装的包一律保留，哪怕它版本号看起来不新
        if (pendingName && n === pendingName) { kept++; continue; }
        // 版本号解析不出来就保守保留，不做“猜着删”
        if (!/^\d+\.\d+\.\d+/.test(ver)) { kept++; continue; }
        if (cmpVer(ver, current) > 0) { kept++; continue; }
        const full = path.join(dir, n);
        try {
          const st = await fsp.stat(full);
          await fsp.unlink(full);
          removed++; bytes += st.size;
        } catch (e) { /* 已删除/被占用 */ }
      }
    } catch (e) { /* 目录不存在 */ }

    /* 顺手回收 exe 旁边的历史 .bak（见 pruneExeBackups 的注释）。
     * 目标取便携版原始 exe：PORTABLE_EXECUTABLE_FILE 指向用户双击的那个文件，
     * 升级脚本替换的也是它。取不到（开发态/非便携版）就跳过，不猜路径。 */
    let bakRemoved = 0, bakBytes = 0;
    const portableExe = process.env.PORTABLE_EXECUTABLE_FILE;
    if (portableExe) {
      try {
        const r = await pruneExeBackups(portableExe, 3);
        bakRemoved = r.removed; bakBytes = r.bytes;
      } catch (e) { /* 跳过回收 */ }
    }
    return { removed, bytes, kept, bakRemoved, bakBytes };
  });
  // 记下“已下载、等待安装”的那份包名，供 update:cleanup 豁免
  handle(CH.UPDATE.MARK_PENDING, (e: unknown, name: unknown) => {
    updateCacheSet({ pendingName: name ? String(name) : null });
    return true;
  });
  /* 版本号比较：只比前三段数字，返回 -1 / 0 / 1。
   *
   * 【必须剥掉预发布后缀，且不能让 NaN 参与运算】
   * 原实现是 `String(a).split('.').map(Number)`，然后 `pa[i] || 0`。
   * 遇到 `0.3.5-beta` 这种（GitHub Release 上很常见：rc / beta / hotfix 标记），
   * 第三段 parse 成 NaN，而 `NaN || 0` 得 0 —— 于是
   *   cmpVer('0.3.5-beta', '0.3.4') === -4
   * 把「比上一版新」判成了「比上一版旧」，检查更新的结论直接反过来。
   * 另外 `x - y` 返回的是差值而不是 -1/1，浮点/特殊值下调用方若写 `=== 1`
   * 就永远不成立；统一收成三态更安全。
   * @param {string} a
   * @param {string} b
   * @returns {number} a>b 返回 1，a<b 返回 -1，相等返回 0
   */
  function cmpVer(a: unknown, b: unknown): number {
    const seg = (v: unknown): number[] => String(v == null ? '' : v)
      .trim()
      .replace(/^v/i, '')            // 容忍 'v0.3.5'
      .split('.')
      .slice(0, 3)
      /* 【真正挡住 -beta 的是 parseInt，不是 split】
       * `parseInt('5-beta', 10)` 得 5（它读到非数字就停），所以后缀天生被忽略。
       * 早期写法 `.map(Number)` 才是根因：Number('5-beta') 是 NaN，而 `NaN || 0`
       * 得 0 —— 于是 `0.3.5-beta` 被当成 `0.3.0`，比 `0.3.4` 还旧。
       * 别再往这里加 split(/[-+]/) 之类的预处理：实测它一行结果都改不了，
       * 只是把「为什么对」说得更绕。（反向验证时确认过它是死代码。） */
      .map((s) => {
        const n = parseInt(s, 10);
        return Number.isFinite(n) ? n : 0;
      });
    const pa = seg(a), pb = seg(b);
    for (let i = 0; i < 3; i++) {
      const x = pa[i] || 0, y = pb[i] || 0;
      if (x !== y) return x > y ? 1 : -1;
    }
    return 0;
  }

  /* 【反向导出】被其他域共用的实现。复制一份会让两处实现分叉，
   * 所以由本模块导出、main.js 解构取用 —— 与 fs-ops 导出 writeFileAtomic 同理。 */
  /* 【反向导出】updateCheckImpl / autoUpdateMaybeDownload 是启动钩子要用的。
   * pruneExeBackups 与 updateApplyImpl 导出是给测试用的：它们原本在 main.js 里，
   * 测试靠"从源码抽函数体 + new Function"来跑；搬到这里后抽取失效（测试假红）。
   * 导出真实现比让测试再去抽源码更可靠 —— 测的是同一份代码，搬家也不会红。 */
/* ================= IPC: 通用文件下载（断点续传） ================= */
handle(CH.NET.DOWNLOAD, async (e: unknown, payload: unknown) => {
  const { url, out } = payload as { url: string; out: string };
  downloadLib.assertHttpUrl(url);
  const bad = pathGuard.checkOverwritable(out);
  if (bad) throw pathGuard.err(bad.code, bad.reason, '请换一个保存路径');
  if (fs.existsSync(out)) {
    if (updateFile.isOwnUpdateArtifact(out, app.getPath('userData'))) {
      try { await fsp.rm(out, { force: true }); } catch (err) {
        throw new Error('旧的更新包无法删除（可能被占用），请关闭杀软后重试：' + out);
      }
    } else {
      throw new Error('目标文件已存在，为避免覆盖已拒绝：' + out);
    }
  }
  const id = 'dlg' + nextJobSeq();
  const ctrl = new AbortController();
  jobs.set(id, { cancel: () => ctrl.abort() });
  setLatestCancelable(() => ctrl.abort());
  (async () => {
    try {
      await downloadLib.download(url, out, id, ctrl, path.basename(out), { send });
      send('job:stream', { id, data: JSON.stringify({ done: true, ok: true, out }) });
    } catch (err) {
      const e2 = err as { name?: unknown; message?: unknown };
      send('job:stream', { id, data: JSON.stringify({ done: true, ok: false, error: e2.name === 'AbortError' ? '已取消' : e2.message }) });
    } finally { jobs.delete(id); }
  })();
  return { id };
});

  return { updateCheckImpl, autoUpdateMaybeDownload, pruneExeBackups, updateApplyImpl };
};