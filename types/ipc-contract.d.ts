/* 共享 IPC 契约类型：主进程、预加载与契约测试统一引用。
 * 仅类型声明，不进入运行产物；运行期形状校验见 src-node/lib/ipc-contract.ts。 */

export interface IpcOk<T> { ok: true; data: T }
export interface IpcFail {
  ok: false;
  error: string;
  code: string;
  advice: string;
  messageKey: string;
}
export type IpcResult<T> = IpcOk<T> | IpcFail;

export type AsyncState = 'idle' | 'running' | 'success' | 'error' | 'cancelled';

/* 关键通道的强类型签名的单一来源。新增或修改这些通道时与
 * src-node/lib/ipc-contract.ts 的 RESULT_SPECS 保持同步。 */
export interface IpcInvokeMap {
  'app:get-info': { args: []; result: { appVersion: string; platform: string; [key: string]: unknown } };
  'app:get-autostart': { args: []; result: boolean };
  'store:get': { args: [key?: string, def?: unknown]; result: unknown };
  'store:set': { args: [key: string, value: unknown]; result: boolean };
  'clip:read-text': { args: []; result: string };
  'fs:read-text': { args: [path: string]; result: { content: string; size: number; encoding: string } };
  'fs:write-text': { args: [path: string, content: string]; result: boolean };
  'fs:exists': { args: [path: string]; result: boolean };
  'dir:move-precheck': { args: [options: { src: string; dst: string }]; result: Record<string, unknown> };
  'dir:move': { args: [options: { src: string; dst: string; jobId?: string | number }]; result: Record<string, unknown> };
  'boot:snapshot': { args: []; result: Record<string, unknown> };
  'ffmpeg:status': { args: []; result: Record<string, unknown> };
  'super:detect': { args: []; result: { detected: unknown } };
}

export interface IpcEventMap {
  'job:progress': Record<string, unknown>;
  'job:stream': Record<string, unknown>;
  'job:exit': Record<string, unknown>;
  'sys:stats': Record<string, unknown>;
  'app:ui-prefs-changed': { lang: string; accent: string; theme: string };
  'server:log': { time: number; text: string };
  'settings.theme-changed': boolean;
  'snip:ocr': string;
  'app:open-tool': string;
  'aux:accent': string;
}

export interface IpcBridge {
  invoke<C extends keyof IpcInvokeMap>(channel: C, ...args: IpcInvokeMap[C]['args']): Promise<IpcResult<IpcInvokeMap[C]['result']>>;
  invoke(channel: string, ...args: unknown[]): Promise<IpcResult<unknown>>;
  bootSnapshot(): Promise<unknown>;
  on<E extends keyof IpcEventMap>(event: E, cb: (payload: IpcEventMap[E]) => void): () => void;
  on(event: string, cb: (payload: unknown) => void): () => void;
  getPathForFile(file: File): string;
  platform: string;
  isDev: boolean;
  evalExpr(expr: string): { ok: boolean; value?: unknown; error?: string };
  versions: { electron: string; node: string; chrome: string };
}

export interface IpcInvokeMapIndex {
  [channel: string]: { args: unknown[]; result: unknown };
}

export interface IpcContract<M extends IpcInvokeMapIndex> {
  channel<K extends keyof M & string>(name: K): K;
  result<K extends keyof M & string>(name: K, value: M[K]['result']): M[K]['result'];
}