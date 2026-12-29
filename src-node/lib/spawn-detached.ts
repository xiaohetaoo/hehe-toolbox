/* 火后不理的子进程统一入口（TypeScript 源）。 */
import childProcess = require('child_process');
export function spawnDetached(cmd: string, args?: string[], opts?: childProcess.SpawnOptions | null): childProcess.ChildProcess | null {
  try {
    const child = childProcess.spawn(cmd, args || [], Object.assign({ windowsHide: true }, opts || {}));
    child.on('error', () => { /* 忽略异步启动失败 */ });
    try { child.unref(); } catch (e) { /* 已退出/无句柄时忽略 */ }
    return child;
  } catch (e) {
    return null;
  }
}
export function spawnChecked(cmd: string, args?: string[], opts?: childProcess.SpawnOptions | null): Promise<childProcess.ChildProcess> {
  return new Promise((resolve, reject) => {
    let child: childProcess.ChildProcess;
    try {
      child = childProcess.spawn(cmd, args || [], Object.assign({ windowsHide: false }, opts || {}));
    } catch (e) {
      reject(e);
      return;
    }
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = (err: Error | null): void => {
      if (settled) return;
      settled = true;
      if (timer) { clearTimeout(timer); timer = null; }
      child.on('error', () => { /* 错误已由 Promise 返回 */ });
      if (err) reject(err);
      else {
        try { child.unref(); } catch (e) { /* 已退出/无句柄时忽略 */ }
        resolve(child);
      }
    };
    child.once('spawn', () => finish(null));
    child.once('error', (err: Error) => finish(err));
    timer = setTimeout(() => finish(null), 1200);
  });
}