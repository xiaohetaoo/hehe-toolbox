/* 模块：系统与硬件 —— 操作记录与撤销
 * 把会改系统状态的操作记下来，提供统一入口查看与一键撤销。
 * 记录逻辑在 js/op-journal.js，纯函数在 lib/op-journal.js。 */
(function () {
    const { register } = window.Registry;
    const { div, btn, h, toast, confirmBox, loadingBlock } = window.ui;
    const MOD = 'system';
    const T = (zh, vars) => (typeof TT === 'function' ? TT('ophistory', zh, vars) : zh);
    function stamp(ts) {
        const d = new Date(Number(ts) || 0);
        if (!Number.isFinite(d.getTime()) || d.getTime() <= 0)
            return '-';
        const p = (n) => (n < 10 ? '0' : '') + n;
        return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
            + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
    }
    register({
        id: 'op-history', name: '操作记录与撤销', nameEn: 'Action History & Undo', module: MOD, icon: 'rotate', i18n: true,
        desc: '查看最近改动过系统设置的记录，支持一键撤销（Hosts、开机自启、右键菜单等）',
        descEn: 'Review recent system-setting changes and undo them in one click (Hosts, startup apps, context menu)',
        keywords: ['撤销', '恢复', '历史', '操作记录', '还原', '安全', 'undo', 'history'],
        render(page) {
            const J = window.OpJournal;
            const Core = window.OpJournalCore;
            if (!J || !Core) {
                page.appendChild(div('empty-tip', T('操作记录模块没有加载成功，请重启后再试。')));
                return;
            }
            const alive = () => page.isConnected !== false;
            const listBox = div('');
            async function load() {
                listBox.innerHTML = '';
                listBox.appendChild(div('card', loadingBlock(T('读取操作记录…'))));
                let list = [];
                try {
                    list = await J.load();
                }
                catch (e) {
                    list = [];
                }
                if (!alive())
                    return;
                listBox.innerHTML = '';
                if (!list.length) {
                    listBox.appendChild(div('card', div('empty-tip', T('还没有操作记录。保存 Hosts、禁用自启项、切换右键菜单等操作后会出现在这里。'))));
                    return;
                }
                for (const e of list) {
                    const card = div('card');
                    card.style.marginBottom = '8px';
                    const titleRow = div('form-row');
                    titleRow.appendChild(h('span', { style: { fontWeight: 500 } }, e.title));
                    titleRow.appendChild(h('span', { class: 'field-hint', style: { marginLeft: 'auto' } }, stamp(e.ts)));
                    card.appendChild(titleRow);
                    if (e.detail)
                        card.appendChild(div('field-hint', e.detail));
                    const actRow = div('form-row');
                    if (e.undone) {
                        actRow.appendChild(h('span', { class: 'tag tag-gray' }, T('已撤销')));
                    }
                    else if (Core.canUndo(e)) {
                        const undoBtn = btn(T('撤销'), 'btn-sm btn-secondary', async () => {
                            if (undoBtn.disabled)
                                return;
                            const ok = await confirmBox({
                                title: T('撤销这次操作'),
                                message: T('将撤销「{v0}」。确定继续？', { v0: e.title }),
                                okText: T('撤销'),
                            });
                            if (!ok)
                                return;
                            undoBtn.disabled = true;
                            try {
                                await J.undo(e.id);
                                if (alive()) {
                                    toast(T('已撤销'), 'success');
                                    load();
                                }
                            }
                            catch (err) {
                                if (undoBtn.isConnected !== false)
                                    undoBtn.disabled = false;
                                if (alive())
                                    toast(T('撤销失败：') + window.api.errText(err), 'error');
                            }
                        });
                        actRow.appendChild(undoBtn);
                    }
                    else {
                        actRow.appendChild(h('span', { class: 'field-hint' }, T('这条记录没有自动撤销，请到对应页面手动恢复')));
                    }
                    card.appendChild(actRow);
                    listBox.appendChild(card);
                }
            }
            const refreshBtn = btn(T('刷新'), 'btn-sm btn-secondary', load, 'refresh');
            const clearBtn = btn(T('清除记录'), 'btn-sm btn-text', async () => {
                const ok = await confirmBox({
                    title: T('清除操作记录'),
                    message: T('只清除这份列表，不会改动已经生效的系统设置。确定继续？'),
                    okText: T('清除'),
                });
                if (!ok)
                    return;
                try {
                    await J.clear();
                    if (alive()) {
                        toast(T('已清除'), 'success');
                        load();
                    }
                }
                catch (err) {
                    if (alive())
                        toast(T('清除失败：') + window.api.errText(err), 'error');
                }
            });
            page.appendChild(div('card', div('card-title', T('操作记录'), h('span', { class: 'field-hint', style: { marginLeft: 'auto' } }, refreshBtn, ' ', clearBtn)), div('field-hint', T('这里记录通过本工具改动过的系统设置。点「撤销」会恢复到改动前的状态；撤销前请先看清标题和时间。'))));
            page.appendChild(listBox);
            load();
        }
    });
})();
