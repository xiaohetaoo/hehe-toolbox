/* 启动预热包装（TypeScript 源）。 */
type WarmFn = (...args: unknown[]) => unknown;
interface WarmDomain { warm?: WarmFn }
interface WarmTask { name: string; warm: WarmFn }
interface WarmDone { done: unknown[]; failed: Array<{ name?: string }> }
interface WarmDeps {
  storeGet: (key: string, def?: unknown) => unknown;
  warmUp: (tasks: WarmTask[], opts: { startDelayMs: number; gapMs: number; onDone: (r: WarmDone) => void }) => void;
  sysInfoIpc?: WarmDomain | null;
  fileSearchIpc?: WarmDomain | null;
  windowManagerIpc?: WarmDomain | null;
  systemToolsIpc?: WarmDomain | null;
  fileActionsIpc?: WarmDomain | null;
}
function createWarmUpNow(deps: WarmDeps): () => void {
  return function warmUpNow(): void {
    if (deps.storeGet('settings.prefs.liteMode', false) === true) {
      console.log('[warmup] 轻量模式已开启，跳过预热');
      return;
    }
    const tasks: WarmTask[] = [];
    if (deps.sysInfoIpc && deps.sysInfoIpc.warm) tasks.push({ name: 'sys-info', warm: deps.sysInfoIpc.warm });
    if (deps.fileSearchIpc && deps.fileSearchIpc.warm) tasks.push({ name: 'file-search', warm: deps.fileSearchIpc.warm });
    if (deps.windowManagerIpc && deps.windowManagerIpc.warm) tasks.push({ name: 'winmgr', warm: deps.windowManagerIpc.warm });
    if (deps.systemToolsIpc && deps.systemToolsIpc.warm) tasks.push({ name: 'tts', warm: deps.systemToolsIpc.warm });
    if (deps.fileActionsIpc && deps.fileActionsIpc.warm) tasks.push({ name: 'super-drop-detect', warm: deps.fileActionsIpc.warm });
    if (!tasks.length) return;
    deps.warmUp(tasks, { startDelayMs: 6000, gapMs: 400, onDone: (r) => {
      console.log('[warmup] 完成 ' + r.done.length + '/' + tasks.length + (r.failed.length ? '，失败：' + r.failed.map((x) => x.name).join(',') : ''));
    } });
  };
}
export = createWarmUpNow;