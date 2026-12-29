interface ElectronPreloadApi {
  contextBridge: { exposeInMainWorld(key: string, api: unknown): void };
  ipcRenderer: {
    invoke(channel: string, ...args: unknown[]): Promise<unknown>;
    on(event: string, handler: (event: unknown, data: unknown) => void): void;
    removeListener(event: string, handler: (event: unknown, data: unknown) => void): void;
  };
  webUtils: { getPathForFile(file: unknown): string };
}
interface ErrWithCode extends Error { code: string; advice: string; messageKey: string }
interface ExprEvalModule { evaluate(expr: unknown): unknown }
interface LocationLike { pathname?: string; href?: string }
const { contextBridge, ipcRenderer, webUtils } = require('electron') as ElectronPreloadApi;
const { CHANNELS, EVENTS } = require('./lib/channels') as typeof import('./lib/channels');

/* ================= IPC 通道 / 事件白名单 =================
 * 原来的 bridge 直接把 channel / event 字符串透传给 ipcRenderer，任何受信任
 * 页面（包括贴图、标尺、截图、开屏等辅助页）都能调任意 IPC 通道。
 * 现在按页面角色收窄：index.html（主窗 + 独立工具窗）：允许 lib/channels.js
 * 中登记的全部 invoke 通道；pin / ruler / snip / splash 只允许自身窗口控制所需的
 * 少量通道与事件；未知页面全部拒绝（fail closed）。
 * 事件同样只放行主进程实际会推的事件。新增 IPC 后需要在这里或
 * scripts/test-security-hardening.js 同步登记，否则测试会红。 */
const ALL_CHANNELS: ReadonlyArray<string> = Object.freeze((() => {
  const out: string[] = [];
  const walk = (obj: unknown): void => {
    for (const v of Object.values((obj || {}) as Record<string, unknown>)) {
      if (typeof v === 'string') out.push(v);
      else if (v && typeof v === 'object') walk(v);
    }
  };
  walk(CHANNELS);
  return out;
})());

/* 【事件白名单由 CHANNELS.EVENTS 生成，不再手抄】原来这里是一份手写数组，
 * 和 main.js 的 send()、渲染层的 on() 三份字面量靠人眼对齐；新增一个事件
 * 忘了加这里，表现就是"订阅了但永远收不到"，没有任何测试能发现。
 * 现在只有 lib/channels.js 的 EVENTS 一份定义（见那里的说明）。 */
const MAIN_EVENTS: ReadonlyArray<string> = Object.freeze((() => {
  /* 只发给特定辅助页的三条不进主窗白名单：主窗订阅它们没有任何用途，
   * 放进去只是把攻击面做大。 */
  /** @type {string[]} */
  const AUX_ONLY: string[] = [EVENTS.AUX.ACCENT, EVENTS.SPLASH.STEP, EVENTS.SPLASH.DONE];
  const out: string[] = [];
  const walk = (obj: unknown): void => {
    for (const v of Object.values((obj || {}) as Record<string, unknown>)) {
      if (typeof v === 'string') { if (!AUX_ONLY.includes(v)) out.push(v); }
      else if (v && typeof v === 'object') walk(v);
    }
  };
  walk(EVENTS);
  return out;
})());

/* 辅助窗能收的事件：主题色 + 界面偏好广播。 */
const AUX_ACCENT_EVENTS: ReadonlyArray<string> = Object.freeze([EVENTS.AUX.ACCENT, EVENTS.APP.UI_PREFS_CHANGED]);
interface PageRule { invoke: ReadonlyArray<string>; events: ReadonlyArray<string> }
const PAGE_RULES: Record<string, PageRule> = {
  'pin.html': {
    invoke: [CHANNELS.WIN.PIN_MOVE, CHANNELS.WIN.PIN_RESIZE, CHANNELS.WIN.PIN_CLOSE],
    events: AUX_ACCENT_EVENTS,
  },
  'ruler.html': {
    invoke: [CHANNELS.WIN.RULER_RESIZE, CHANNELS.WIN.RULER_MOVE, CHANNELS.WIN.RULER_CLOSE, CHANNELS.WIN.RULER],
    events: AUX_ACCENT_EVENTS,
  },
  'snip.html': {
    invoke: [CHANNELS.SNIP.FINISH],
    events: AUX_ACCENT_EVENTS,
  },
  'splash.html': {
    invoke: [],
    events: [EVENTS.SPLASH.STEP, EVENTS.SPLASH.DONE],
  },
};
function currentPageName(): string {
  try {
    /* 在 preload 顶层求值时页面可能还处于初始导航（about:blank）或
     * location 尚未就绪；改为每次 invoke/on 时按当前文档路径解析，
     * 否则 index.html 也会被误判成未知页面而全部拒绝。 */
    const g = (typeof globalThis !== 'undefined' ? globalThis : {}) as unknown as {
      window?: { location?: LocationLike };
      location?: LocationLike;
    };
    const loc = (g.window && g.window.location) ? g.window.location : (g.location || null);
    let pn = loc ? String(loc.pathname || '') : '';
    if (!pn && loc && loc.href) pn = new URL(String(loc.href)).pathname;
    return decodeURIComponent(String(pn).replace(/\\/g, '/').split('/').pop() || '').toLowerCase();
  } catch (e) { return ''; }
}
function resolvePageRule(): { invoke: Set<string>; events: Set<string> } {
  const page = currentPageName();
  if (page === 'index.html' || page === 'index.bundled.html') {
    return { invoke: new Set(ALL_CHANNELS), events: new Set(MAIN_EVENTS) };
  }
  const aux = PAGE_RULES[page];
  if (aux) return { invoke: new Set(aux.invoke), events: new Set(aux.events) };
  return { invoke: new Set(), events: new Set() };
}
function channelDenied(channel: unknown): ErrWithCode {
  return Object.assign(new Error('未授权的功能调用：' + String(channel)), {
    code: 'CHANNEL_DENIED',
    advice: '请从应用窗口正常操作该功能',
    messageKey: 'ipcError.CHANNEL_DENIED'
  }) as ErrWithCode;
}

/* 是否为开发态（未打包）。渲染层用它决定要不要挂测试钩子。
 * process.env.HEHE_TEST_HOOKS=1 可在打包版里临时开启（供打包态 E2E 使用），
 * 默认关闭 —— 生产包里不留调试后门。
 *
 * 【为什么不能直接用 app.isPackaged】
 * preload 跑在渲染进程里，require('electron') 只给 contextBridge /
 * ipcRenderer / webUtils 这几样，拿不到 app。
 * 原来写 !app.isPackaged 会抛 TypeError: Cannot read properties of
 * undefined (reading 'isPackaged')，被 catch 兜底成 isDev = true ——
 * 于是打包版也认为自己是开发态，__snipTest / __drawn 等测试钩子照旧常驻，
 * HEHE_TEST_HOOKS 也就彻底失去意义。（已用探针实测确认：preload 里
 * typeof app === 'undefined'。）
 *
 * 正确做法：开发态由主进程判断，通过 additionalArguments 注入
 * （见 main.js 的 HEHE_PACKAGED_ARG）。preload 只读这个参数。 */
let isDev = false;
try {
  // process.argv 里会带上主进程注入的 --hehe-packaged=1 / =0
  // 沙箱 preload 的 process 是受控子集，argv/env 可能缺失，按生产态保守处理。
  const argv = Array.isArray(process.argv) ? process.argv : [];
  const arg = argv.find((a: string) => a.startsWith('--hehe-packaged='));
  const packaged = arg ? arg.split('=')[1] === '1' : null;
  if (packaged === null) {
    /* 拿不到注入参数按生产态处理：失败方向必须是关闭而不是开放。 */
    isDev = false;
  } else {
    isDev = !packaged || !!(process.env && process.env.HEHE_TEST_HOOKS === '1');
  }
} catch (e) {
  isDev = false; // 出错时按生产态处理：宁可少挂钩子，也不在包里留后门
}

/* 安全表达式求值：预加载时就把实现 require 进来。
 * 放在模块顶层做一次，避免每次调用都重新 require（也便于失败时暴露原因）。 */
function errMsg(e: unknown): string {
  const msg = (e as { message?: unknown } | null)?.message;
  return typeof msg === 'string' && msg ? msg : String(e);
}
let exprEval: ExprEvalModule | null = null;
let exprEvalError: string | null = null;
try {
  exprEval = require('./lib/expr-eval') as ExprEvalModule;
} catch (e) {
  exprEvalError = errMsg(e);
}

/* 主窗专用：预加载一开始就发起启动快照请求，与 Chromium 解析首屏脚本并行。
 * 辅助窗（贴图/标尺/开屏）没有该参数，不会触发未授权通道。 */
const earlyBootSnapshot: Promise<unknown> | null = (() => {
  try {
    const argv = Array.isArray(process.argv) ? process.argv : [];
    if (!argv.includes('--hehe-main-window=1')) return null;
    if (!CHANNELS.BOOT || typeof CHANNELS.BOOT.SNAPSHOT !== 'string') return null;
    const p = ipcRenderer.invoke(CHANNELS.BOOT.SNAPSHOT);
    if (p && typeof p.catch === 'function') p.catch(() => {});
    return p;
  } catch (e) { return null; }
})();

interface IpcBridgeLike {
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>;
  bootSnapshot: () => Promise<unknown>;
  on: (event: string, cb: (data: unknown) => void) => () => void;
  getPathForFile: (file: unknown) => string;
  platform: string;
  isDev: boolean;
  evalExpr: (expr: unknown) => { ok: boolean; value?: unknown; error?: string };
  versions: { electron: string | undefined; node: string; chrome: string | undefined };
}
const exposedApi = ({
  invoke: (channel: string, ...args: unknown[]): Promise<unknown> => {
    if (typeof channel !== 'string' || !resolvePageRule().invoke.has(channel)) {
      return Promise.reject(channelDenied(channel));
    }
    return ipcRenderer.invoke(channel, ...args);
  },
  bootSnapshot: (): Promise<unknown> => {
    if (!earlyBootSnapshot) return Promise.reject(new Error('启动快照不可用'));
    return earlyBootSnapshot.then((r: unknown) => {
      const resp = r as { ok?: boolean; error?: string; code?: string; data?: unknown } | null;
      if (!resp || resp.ok !== true) {
        /** @type {Error & { code?: string }} */
        const err: Error & { code?: string } = new Error((resp && resp.error) || '启动快照失败');
        if (resp && resp.code) err.code = resp.code;
        throw err;
      }
      return resp.data;
    });
  },
  on: (event: string, cb: (data: unknown) => void): () => void => {
    if (typeof event !== 'string' || !resolvePageRule().events.has(event)) throw channelDenied(event);
    const handler = (_e: unknown, data: unknown): void => cb(data);
    ipcRenderer.on(event, handler);
    return () => ipcRenderer.removeListener(event, handler);
  },
  getPathForFile: (file: unknown): string => webUtils.getPathForFile(file),
  platform: process.platform,
  isDev,
  /* 安全表达式求值（不依赖 eval）。渲染层在 contextIsolation 下拿不到 lib/，
   * 所以在这里桥接。求值是纯函数，无副作用。
   * 加载失败时返回明确的错误，避免"静默不可用"。 */
  evalExpr: (expr: unknown): { ok: boolean; value?: unknown; error?: string } => {
    if (!exprEval) return { ok: false, error: '求值器加载失败: ' + (exprEvalError || '未知原因') };
    try {
      return { ok: true, value: exprEval.evaluate(expr) };
    } catch (e) {
      return { ok: false, error: errMsg(e) };
    }
  },
  versions: {
    electron: process.versions.electron,
    node: process.versions.node,
    chrome: process.versions.chrome
  }
}) as IpcBridgeLike;
contextBridge.exposeInMainWorld('hehe', exposedApi);

export {};
