/* 共享 IPC 契约类型：主进程、预加载与后续 TypeScript 模块统一引用。
 * 仅类型声明，不进入运行产物；渲染层的全局声明仍由 js/window-globals.d.ts 提供。 */

export interface IpcOk<T> { ok: true; data: T }
export interface IpcFail { ok: false; error: string; code?: string }
export type IpcResult<T> = IpcOk<T> | IpcFail;

export type AsyncState = 'idle' | 'running' | 'success' | 'error' | 'cancelled';

export interface IpcInvokeMap {
  [channel: string]: { args: unknown[]; result: unknown };
}

export interface IpcContract<M extends IpcInvokeMap> {
  channel<K extends keyof M & string>(name: K): K;
  result<K extends keyof M & string>(name: K, value: M[K]['result']): M[K]['result'];
}