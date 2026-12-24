/* 主进程 store 运行时：加载/恢复、只读态判定、合并写盘与偏好读取。 */

type StoreData = Record<string, unknown>;
interface StoreLoadResult {
  data: StoreData;
  loadFailed: boolean;
  corruptCopy: string | null;
  futureVersion: number;
  fixed: string[];
  readOnly: boolean;
  error: Error | null;
}
interface StoreLoadLike {
  loadWithRecovery(file: string, defaults: StoreData): StoreLoadResult;
  assertWritable(loadFailed: boolean, futureVersion: number): void;
  getOwnPath(data: StoreData, key: string, def: unknown): unknown;
}
interface StoreMigrationsLike { CURRENT_SCHEMA_VERSION: number }
interface PrefsSpecItem { def: unknown }
interface PrefsSpecLike {
  SPECS: Record<string, PrefsSpecItem>;
  normalize(key: string, raw: unknown): unknown;
}
interface StoreWriterLike {
  schedule(): void;
  flush(): Promise<void>;
  flushSync(): void;
}
interface PathLike { join(...parts: string[]): string }
interface AppLike { getPath(name: string): string }
interface ChannelsLike { APP: { STORE_FAIL: string } }
interface StoreRuntimeDeps {
  app: AppLike;
  path: PathLike;
  send: (event: string, data?: unknown) => void;
  fmtErr: (e: unknown) => string;
  CH: ChannelsLike;
}
interface StoreDefaultsLike { makeDefaultStore(schemaVersion: number): StoreData }

const storeLoad = require('../lib/store-load') as StoreLoadLike;
const storeMigrations = require('../lib/store-migrations') as StoreMigrationsLike;
const prefsSpec = require('../lib/prefs-spec') as PrefsSpecLike;
const StoreSchema = require('../lib/store-schema') as Record<string, unknown>;
const { createStoreWriter } = require('../lib/store-persist') as { createStoreWriter(opts: { getFile: () => string; getData: () => StoreData; debounceMs: number; onError: (e: unknown) => void }): StoreWriterLike };

export = function createStoreRuntime({ app, path, send, fmtErr, CH }: StoreRuntimeDeps) {
  const storeFile = (): string => path.join(app.getPath('userData'), 'hehe-data.json');
  let storeData: StoreData = (require('../lib/store-defaults') as StoreDefaultsLike).makeDefaultStore(storeMigrations.CURRENT_SCHEMA_VERSION);
  /* 页面可写的 store 键白名单（store:set 的门禁）。见 lib/store-schema.js。 */
  // 记录 store 是否加载成功。损坏的 hehe-data.json 会让 loadStore 静默回退默认值，
  // 此时 clipHistory 是空的——若照常跑清扫，clip-img 里的所有图片都会被当孤儿删光。
  let storeLoadFailed = false;
  /* 数据文件来自更高版本时只读打开：保留数据、阻断写盘，避免旧程序把新字段写没。 */
  let storeFutureVersion = 0;
  /* 加载失败时保存的原始损坏文件副本路径（供界面提示用户「原文件在这里」）。 */
  let storeCorruptCopy: string | null = null;
  /* 写盘失败只提示一次（理由见 reportStoreFail） */
  let storeFailNotified = false;
  /* 损坏态下「已停写」只提示一次（理由见 publishStoreWriteBlocked） */
  let storeWriteBlockedNotified = false;
  let factoryResetPending = false;
  function loadStore(): void {
    const r = storeLoad.loadWithRecovery(storeFile(), storeData);
    storeData = r.data;
    if (r.fixed.length) console.error('[store] 数据结构异常，已规整：' + r.fixed.join(', '));
    if (r.loadFailed) {
      storeLoadFailed = true;
      storeFutureVersion = r.futureVersion || 0;
      storeCorruptCopy = r.corruptCopy;
      console.error(r.readOnly
        ? '[store] 数据文件来自更高版本（' + r.futureVersion + '），本次只读打开，已停止写入'
        : '[store] 读取失败，本次禁用依赖 store 的清扫：' + (r.error && r.error.message));
      if (r.corruptCopy) console.error('[store] 原文件已另存为', r.corruptCopy);
      else if (r.error) console.error('[store] 另存损坏文件失败（原文件仍在原位）');
    }
  }
  function reportStoreFail(e: unknown): void {
    console.error('store save failed', e);
    if (storeFailNotified) return;
    storeFailNotified = true;
    try { send(CH.APP.STORE_FAIL, { message: fmtErr(e) }); } catch (e2) { /* 窗口已销毁 */ }
  }
  /* 损坏/未来版本态必须停写，否则第一次变更就会把原文件换成空数据。只提示一次。 */
  function publishStoreWriteBlocked(): void {
    if (storeWriteBlockedNotified) return;
    storeWriteBlockedNotified = true;
    console.error(storeFutureVersion
      ? '[store] 数据文件来自更高版本（' + storeFutureVersion + '），已停止写入；请升级程序后再修改数据'
      : '[store] 数据文件损坏，已停止写入：删除损坏的数据文件或用副本覆盖后重启即可恢复');
  }
  /* 大数组拆入侧车文件 + 350ms 合并 + 异步写盘，见 lib/store-persist.js。 */
  const storeWriter = createStoreWriter({
    getFile: storeFile,
    getData: () => storeData,
    debounceMs: 350,
    onError: reportStoreFail,
  });
  function saveStore(): void {
    if (factoryResetPending) return;
    if (storeLoadFailed) { publishStoreWriteBlocked(); return; }
    storeWriter.schedule();
  }
  function flushStore(): Promise<void> | undefined {
    if (factoryResetPending) return undefined;
    if (storeLoadFailed) { publishStoreWriteBlocked(); return undefined; }
    return storeWriter.flush().catch(reportStoreFail);
  }
  /* 退出与恢复出厂设置前同步落盘；会作废在飞异步写，见 store-persist 说明。 */
  function flushStoreSync(): boolean {
    if (factoryResetPending) return true;
    if (storeLoadFailed) { publishStoreWriteBlocked(); return true; }
    try { storeWriter.flushSync(); return true; }
    catch (e) { reportStoreFail(e); return false; }
  }
  function storeGet(key: string, def: unknown): unknown {
    return storeLoad.getOwnPath(storeData, key, def);
  }
  function storeSet(key: string, val: unknown): boolean {
    const parts = String(key).split('.');
    let cur: Record<string, unknown> = storeData;
    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i];
      const next = cur[part];
      if (typeof next !== 'object' || next === null) cur[part] = {};
      cur = cur[part] as Record<string, unknown>;
    }
    cur[parts[parts.length - 1]] = val;
    saveStore();
    return true;
  }
  /** 读一项用户偏好（带区间夹取），主进程侧用。
   *
   *  【为什么不像渲染层那样缓存】
   *  主进程用到的地方只有三处（标尺最小长度、崩溃日志份数、更新缓存时长），
   *  都是低频路径（开标尺、写日志、点检查更新）。每次现读 storeData 更简单，
   *  也不会出现"渲染层改了、主进程缓存没更新"的不一致。
   *
   *  @param {string} key SPECS 里的键
   *  @returns {number|boolean} 已夹到合法区间的值；键不存在时返回 undefined
   */
  function prefsGet(key: string): unknown {
    const spec = prefsSpec.SPECS[key];
    if (!spec) return undefined;
    const all = storeGet('settings.prefs', null);
    const raw = (all && typeof all === 'object' && (all as Record<string, unknown>)[key] !== undefined)
      ? (all as Record<string, unknown>)[key]
      : spec.def;
    return prefsSpec.normalize(key, raw);
  }
  function beginFactoryReset(): void { flushStoreSync(); factoryResetPending = true; }
  function endFactoryReset(): void { factoryResetPending = false; }
  function diagnostics(): { loadFailed: boolean; futureVersion: number; corruptCopy: string | null } {
    return {
      loadFailed: storeLoadFailed,
      futureVersion: storeFutureVersion,
      corruptCopy: storeCorruptCopy,
    };
  }
  function assertWritable(): void {
    storeLoad.assertWritable(storeLoadFailed, storeFutureVersion);
  }
  return {
    StoreSchema, storeFile, loadStore, saveStore, flushStore, flushStoreSync,
    storeGet, storeSet, prefsGet, beginFactoryReset, endFactoryReset,
    diagnostics, assertWritable, getStoreData: () => storeData,
  };
};