/* 主进程 IPC 运行时：AsyncLocalStorage 上下文、send 路由、偏好广播与 handle 统一包装。 */
import { AsyncLocalStorage } from 'async_hooks';
import type { IpcFailurePayload, IpcLang } from '../lib/ipc-errors';

interface SenderLike {
  id?: number;
  send(channel: string, payload?: unknown): void;
  isDestroyed?(): boolean;
}
interface WindowLike {
  isDestroyed(): boolean;
  webContents: SenderLike;
}
interface ThemeLike {
  shouldUseDarkColors: boolean;
}
interface IpcMainLike {
  handle(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown): void;
}
interface WindowSecurityLike {
  isTrustedSender(event: unknown, appDir: string): boolean;
}
interface ChannelsLike {
  APP: { UI_PREFS_CHANGED: string };
}
interface IpcCtxLike {
  send(event: string, data?: unknown): void;
}
interface IpcRuntimeDeps {
  ipcMain: IpcMainLike;
  windowSecurity: WindowSecurityLike;
  pickSendTarget: (target: SenderLike | null) => string;
  CH: ChannelsLike;
  appDir: string;
  getWin: () => WindowLike | null;
  getJobs: () => unknown;
  nextJobSeq: () => number;
  getIsWin: () => boolean;
  getIsMac: () => boolean;
  getUiLang: () => string;
  getAccent: () => string;
  getStorePrefs: () => unknown;
  getToolWindows: () => Array<WindowLike | null>;
  getAuxWindows: () => Array<WindowLike | null>;
  getNativeTheme: () => ThemeLike;
  dangerousEnabled: (cap: string) => boolean;
  dangerousDenied: (cap: string) => string;
  dangerousDeniedAdvice: (cap: string) => string;
  getCapGatedChannels: () => Record<string, string | undefined>;
}
interface ValidateArgsResult {
  ok: boolean;
  code?: string;
  error?: string;
}
interface IpcSchemasLike {
  validateArgs(channel: string, args: unknown[]): ValidateArgsResult;
}
interface IpcContractLike {
  validateEventPayload(event: string, payload: unknown): { ok: boolean };
  validateResult(channel: string, value: unknown): { ok: boolean };
}
interface IpcErrorsLike {
  makeFailure(code: string, lang: IpcLang, overrides?: { message?: string; advice?: string }): IpcFailurePayload;
  toFailure(err: unknown, lang: IpcLang): IpcFailurePayload;
}

type IpcResult<T> = { ok: true; data: T } | IpcFailurePayload;
/* 校验/契约/错误目录只在首次处理 IPC 时用到：原先在模块顶层 require 会占掉
 * 建窗前约 8ms 的主线程时间；改为首次使用时加载，并在建窗后的 finishMainSetup
 * 里预热，与渲染进程启动并行。 */
let validateArgsRef: IpcSchemasLike['validateArgs'] | null = null;
let ipcErrorsRef: IpcErrorsLike | null = null;
let ipcContractRef: IpcContractLike | null = null;
function warmIpcValidationDeps(): void {
  if (!validateArgsRef) validateArgsRef = (require('../lib/ipc-schemas') as IpcSchemasLike).validateArgs;
  if (!ipcErrorsRef) ipcErrorsRef = require('../lib/ipc-errors') as IpcErrorsLike;
  if (!ipcContractRef) ipcContractRef = require('../lib/ipc-contract') as IpcContractLike;
}
function validationDeps(): { validateArgs: IpcSchemasLike['validateArgs']; errors: IpcErrorsLike; contract: IpcContractLike } {
  warmIpcValidationDeps();
  return {
    validateArgs: validateArgsRef as IpcSchemasLike['validateArgs'],
    errors: ipcErrorsRef as IpcErrorsLike,
    contract: ipcContractRef as IpcContractLike,
  };
}

function messageOf(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err) {
    const msg = (err as { message?: unknown }).message;
    if (msg) return String(msg);
  }
  return String(err);
}

export = function createIpcRuntime({
  ipcMain, windowSecurity, pickSendTarget, CH, appDir,
  getWin, getJobs, nextJobSeq, getIsWin, getIsMac,
  getUiLang, getAccent, getStorePrefs, getToolWindows, getAuxWindows, getNativeTheme,
  dangerousEnabled, dangerousDenied, dangerousDeniedAdvice, getCapGatedChannels,
}: IpcRuntimeDeps) {
  interface AlsStore { sender: SenderLike | null }
  const als = new AsyncLocalStorage<AlsStore>();
  /* 当前 handler 调用来自哪个 webContents。没有上下文时返回 null。 */
  function currentSender(): SenderLike | null {
    const st = als.getStore();
    return (st && st.sender) || null;
  }
  /* ipcCtx 只在 send 或 handler 内需要发送时用到；首次 send 前延迟加载。 */
  let ipcCtxRef: IpcCtxLike | null = null;
  function ipcCtx(): IpcCtxLike {
    if (!ipcCtxRef) {
      ipcCtxRef = require('../ipc/ctx').createIpcCtx({
        getWin,
        getJobs,
        nextJobSeq,
        getIsWin,
        getIsMac,
      }) as IpcCtxLike;
    }
    return ipcCtxRef;
  }
  function send(ev: string, data?: unknown): void {
    const { contract } = validationDeps();
    const payloadCheck = contract.validateEventPayload(ev, data);
    if (!payloadCheck.ok) {
      console.warn('[ipc] 推送载荷不符合契约，已丢弃 ' + String(ev));
      return;
    }
    const target = currentSender();
    switch (pickSendTarget(target)) {
      case 'sender':
        if (!target) {
          console.warn('[ipc] 推送目标缺失，已丢弃 ' + ev);
          return;
        }
        try { target.send(ev, data); return; } catch (e) {
          console.warn('[ipc] 推送失败，已丢弃 ' + ev + '：' + messageOf(e));
          return;
        }
      case 'drop':
        console.warn('[ipc] 丢弃推送 ' + ev + '：发起它的窗口已关闭（不回退主窗口，避免串到别人的任务）');
        return;
      default:
        break;
    }
    ipcCtx().send(ev, data);
  }
  function broadcastUiPrefs(): void {
    const uiLang = getUiLang();
    const payload = {
      lang: uiLang,
      accent: getAccent(),
      theme: getNativeTheme().shouldUseDarkColors ? 'dark' : 'light',
      prefs: getStorePrefs(),
    };
    const w0 = getWin();
    const targets = [w0, ...getToolWindows(), ...getAuxWindows()];
    for (const w of targets) {
      if (!w || w.isDestroyed()) continue;
      try { w.webContents.send(CH.APP.UI_PREFS_CHANGED, payload); } catch (e) { /* 窗口刚销毁，忽略 */ }
    }
  }
  function fmtErr(e: unknown): string { return messageOf(e); }
  /* dangerGates 在 ipcRuntime 之后创建；用 Proxy 延迟到每次查表时取值，既保留测试可替换的字面查表，又不产生初始化顺序耦合。 */
  const CAP_GATED_CHANNELS = new Proxy({} as Record<string, string | undefined>, {
    get(_, ch) { return typeof ch === 'string' ? getCapGatedChannels()[ch] : undefined; },
  });
  const handle = (ch: string, fn: (e: unknown, ...args: unknown[]) => unknown): void => {
    ipcMain.handle(ch, async (e: unknown, ...args: unknown[]) => {
      const { validateArgs, errors: IpcErrors, contract: IpcContract } = validationDeps();
      const lang: IpcLang = getUiLang() === 'en' ? 'en' : 'zh';
      if (!windowSecurity.isTrustedSender(e, appDir)) {
        return IpcErrors.makeFailure('UNTRUSTED_SENDER', lang);
      }
      // 高危能力门禁：未在设置里开启的能力，其 IPC 一律拒绝。
      // 放在统一包装里而不是逐个 handler 里，避免以后新增 handler 时忘了加。
      // sys:power / svc:action 由各自 handler 按 action 精细判定（锁屏、启动服务无害）。
      const cap = CAP_GATED_CHANNELS[ch];
      if (cap && !dangerousEnabled(cap)) {
        const capPayload = IpcErrors.makeFailure('CAP_DENIED', lang, {
          message: dangerousDenied(cap),
          advice: dangerousDeniedAdvice(cap),
        });
        return {
          ok: false as const,
          code: 'CAP_DENIED',
          error: capPayload.error,
          advice: dangerousDeniedAdvice(cap),
          messageKey: capPayload.messageKey,
        };
      }
      const argCheck = validateArgs(ch, args);
      if (!argCheck.ok) {
        return IpcErrors.makeFailure(argCheck.code || 'BAD_ARGS', lang, { message: argCheck.error });
      }
      return als.run({ sender: e && typeof e === 'object' && 'sender' in e ? (e as { sender?: SenderLike }).sender || null : null }, async (): Promise<IpcResult<unknown>> => {
        try {
          const data = await fn(e, ...args);
          const resultCheck = IpcContract.validateResult(ch, data);
          if (!resultCheck.ok) {
            console.warn('[ipc] 返回结构不符合契约：' + String(ch));
            return IpcErrors.makeFailure('IPC_INTERNAL', lang);
          }
          return { ok: true as const, data };
        } catch (err) {
          return IpcErrors.toFailure(err, lang);
        }
      });
    });
  };
  return { als, currentSender, getIpcCtx: ipcCtx, send, broadcastUiPrefs, fmtErr, handle, warm: warmIpcValidationDeps };
};