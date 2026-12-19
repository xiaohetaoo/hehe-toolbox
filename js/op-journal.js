/* 操作记录运行时：读写 store.opHistory，并执行各类可逆操作的撤销。
 * 纯逻辑在 lib/op-journal.js（window.OpJournalCore）。 */
(function () {
  const w = /** @type {any} */ (window);
  const Core = w.OpJournalCore;
  const Channels = w.Channels;
  const { invoke } = w.api;
  let chain = Promise.resolve();

  function hasCore() { return !!(Core && Channels); }

  async function load() {
    if (!hasCore()) return [];
    try {
      const raw = await invoke(Channels.CHANNELS.STORE.GET, 'opHistory', []);
      return Core.normalize(raw);
    } catch (e) { return []; }
  }

  function mutate(fn) {
    if (!hasCore()) return Promise.resolve([]);
    chain = chain.then(async () => {
      const cur = Core.normalize(await invoke(Channels.CHANNELS.STORE.GET, 'opHistory', []));
      const next = fn(cur);
      await invoke(Channels.CHANNELS.STORE.SET, 'opHistory', next);
      return next;
    }).catch(() => load());
    return chain;
  }

  async function record(entry) {
    try { return await mutate((cur) => Core.push(cur, entry, Date.now())); }
    catch (e) { return []; }
  }

  async function clear() {
    try { return await mutate(() => []); }
    catch (e) { return []; }
  }

  async function undo(id) {
    if (!hasCore()) throw new Error('操作记录模块未加载');
    const list = await load();
    const entry = list.find((e) => e.id === id);
    if (!entry) throw new Error('找不到这条操作记录');
    if (!Core.canUndo(entry)) throw new Error('这条记录不支持一键撤销');
    const p = entry.payload || {};
    switch (entry.undoKind) {
      case 'hosts-restore':
        await invoke(Channels.CHANNELS.HOSTS.RESTORE, p.backupPath);
        break;
      case 'autostart-enable':
        await invoke(Channels.CHANNELS.AUTOSTART.ENABLE, p.item);
        break;
      case 'ctxmenu-toggle':
        await invoke(Channels.CHANNELS.CTXMENU.TOGGLE, p.item, !!p.disable);
        break;
      case 'classic-menu':
        /* 传 restart=true 让资源管理器立即重载，否则注册表虽已改回但桌面右键外观看起来没变 */
        await invoke(Channels.CHANNELS.CTXMENU.CLASSIC, !!p.on, true);
        break;
      default:
        throw new Error('不支持撤销这类操作');
    }
    return mutate((cur) => Core.markUndone(cur, id, Date.now()));
  }

  w.OpJournal = { load, record, clear, undo };
})();