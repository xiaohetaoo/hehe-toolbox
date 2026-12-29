/* 操作记录运行时（渲染层，TypeScript 源）。 */
(function () {
    const w = Object(window);
    const Core = w.OpJournalCore;
    const Channels = w.Channels;
    let chain = Promise.resolve([]);
    function hasCore() { return !!(Core && Channels && w.api); }
    async function load() {
        if (!hasCore() || !Core || !Channels || !w.api)
            return [];
        try {
            const raw = await w.api.invoke(Channels.CHANNELS.STORE.GET, 'opHistory', []);
            return Core.normalize(raw);
        }
        catch (e) {
            return [];
        }
    }
    function mutate(fn) {
        if (!hasCore() || !Core || !Channels || !w.api)
            return Promise.resolve([]);
        const core = Core, api = w.api, ch = Channels.CHANNELS;
        chain = chain.then(async () => {
            const cur = core.normalize(await api.invoke(ch.STORE.GET, 'opHistory', []));
            const next = fn(cur);
            await api.invoke(ch.STORE.SET, 'opHistory', next);
            return next;
        }).catch(() => load());
        return chain;
    }
    async function record(entry) {
        try {
            return await mutate((cur) => Core ? Core.push(cur, entry, Date.now()) : cur);
        }
        catch (e) {
            return [];
        }
    }
    async function clear() {
        try {
            return await mutate(() => []);
        }
        catch (e) {
            return [];
        }
    }
    async function undo(id) {
        if (!hasCore() || !Core || !Channels || !w.api)
            throw new Error('操作记录模块未加载');
        const list = await load();
        const entry = list.find((e) => e.id === id);
        if (!entry)
            throw new Error('找不到这条操作记录');
        if (!Core.canUndo(entry))
            throw new Error('这条记录不支持一键撤销');
        const p = entry.payload || {};
        switch (entry.undoKind) {
            case 'hosts-restore':
                await w.api.invoke(Channels.CHANNELS.HOSTS.RESTORE, p.backupPath);
                break;
            case 'autostart-enable':
                await w.api.invoke(Channels.CHANNELS.AUTOSTART.ENABLE, p.item);
                break;
            case 'ctxmenu-toggle':
                await w.api.invoke(Channels.CHANNELS.CTXMENU.TOGGLE, p.item, !!p.disable);
                break;
            case 'classic-menu':
                await w.api.invoke(Channels.CHANNELS.CTXMENU.CLASSIC, !!p.on, true);
                break;
            default: throw new Error('不支持撤销这类操作');
        }
        return mutate((cur) => Core ? Core.markUndone(cur, id, Date.now()) : cur);
    }
    w.OpJournal = { load, record, clear, undo };
})();
