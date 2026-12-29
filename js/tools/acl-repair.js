/* 模块：文件处理 —— 权限修复与取得所有权 */
(function () {
    const Channels = window.Channels; // IPC 通道名常量表（见 lib/channels.js）
    const { register } = window.Registry;
    const { div, btn, toast, confirmBox, renderTable, filePicker, guard } = window.ui;
    const { invoke } = window.api;
    const MOD = 'file';
    const T = (zh, vars) => (typeof TT === 'function' ? TT('aclrepair', zh, vars) : zh);
    register({ i18n: true,
        id: 'acl-repair',
        name: '权限修复', nameEn: 'Permission Repair',
        module: MOD,
        icon: 'shield',
        desc: '文件删不掉、提示拒绝访问时，查清缺哪条权限，并可取得所有权（需管理员）', descEn: 'When a file cannot be deleted or says access denied, find which permission is missing and optionally take ownership (needs admin)',
        keywords: ['权限', '拒绝访问', '所有权', 'takeown', 'icacls', 'ACL', '删不掉', '访问被拒绝'],
        render(page) {
            /* 【state.repair 存在的理由】
             * 修复完成后要「再诊断一次」看是否真的修好，而诊断的第一步就是
             * resultBox.innerHTML = '诊断中…' —— 整个修复卡（含命令输出）被清掉。
             * 早期实现是「先 renderRepairResult 再 diagBtn.click()」，于是用户
             * 只看到界面闪一下又回到诊断卡，takeown/icacls 的输出和
             * 「已取得完全控制」的结论永远看不到。
             * 把修复结果存进 state，让 render() 在重建页面时一并画出来。 */
            const state = { target: null, diag: null, recursive: false, repair: null };
            /* 操作代数：换目标/重新诊断会让在飞的旧响应作废，避免旧目标的结果
             * 画到新目标页面上（或迟到的失败提示盖住当前状态）。 */
            let opSeq = 0;
            page.appendChild(div('card', div('card-title', T('删不掉的两种原因')), div('field-hint', T('① 文件被别的程序占用 —— 用「文件占用解锁」查是谁占着。')), div('field-hint', { style: { marginTop: '3px' } }, T('② 你没有权限 —— 就是这个工具。表现为「拒绝访问」「需要权限」或删除按钮灰掉。')), div('field-hint', { style: { marginTop: '6px', color: 'var(--text-2)' } }, T('本工具只处理你显式选中的那一个路径，不会全盘扫描、不会批量套用。') +
                T('修复会放宽该路径（以及它的子项）的访问权限，请确认这确实是你要的。'))));
            /* ---------------- 选择目标 ---------------- */
            const picker = filePicker({
                text: T('选择或拖入那个删不掉的 文件 / 目录'),
                multiple: false,
                single: true,
                directory: false,
                emptyText: T('还没有选择目标'),
                onChange: (items) => {
                    /* 换了目标 → 勾选状态复位：递归是针对「这一个目录」的授权，
                     * 换到别的路径上沿用上一次的勾选是危险的默认值。 */
                    state.target = items.length ? items[0].path : null;
                    opSeq++;
                    state.diag = null;
                    state.repair = null;
                    state.recursive = false;
                    resultBox.innerHTML = '';
                },
            });
            const dirInput = h('input', { class: 'input input-sm', placeholder: T('或者直接填路径（目录也行）'), style: { flex: '1' } });
            const usePathBtn = btn(T('用这个路径'), 'btn-sm btn-secondary', () => {
                const v = dirInput.value.trim();
                if (!v)
                    return toast(T('请填写路径'), 'warn');
                state.target = v;
                opSeq++;
                state.diag = null;
                state.repair = null;
                state.recursive = false; // 换路径 → 勾选复位（同上）
                resultBox.innerHTML = '';
                toast(T('已选定：') + v, 'info', 1600);
            });
            const resultBox = div('');
            let pageAlive = true, repairing = false;
            const lcAcl = window.registerPageLifecycle
                ? window.registerPageLifecycle('acl-repair', {
                    onLeave() {
                        /* 离页后旧诊断/修复结果不再回写，也不再自动发起下一轮诊断。 */
                        opSeq++;
                        pageAlive = false;
                        try {
                            picker.setLocked(false);
                        }
                        catch (e) { }
                    },
                    onEnter() {
                        pageAlive = true;
                        /* 修复仍在跑时不重建卡片（会提前放开按钮）；诊断中离页返回后
                         * 不能永远停在「诊断中…」。 */
                        if (repairing)
                            return;
                        if (state.diag)
                            render();
                        else {
                            try {
                                resultBox.innerHTML = '';
                            }
                            catch (e) { }
                        }
                    },
                })
                : null;
            if (!lcAcl)
                window.App.onCleanup(() => {
                    opSeq++;
                    pageAlive = false;
                    try {
                        picker.setLocked(false);
                    }
                    catch (e) { }
                });
            /* 【诊断的防重入收口】
             * acl:diagnose 要起 3 次 PowerShell（取用户名 / Get-Acl / icacls），
             * 每次约 0.3~1 秒。双击「诊断缺什么权限」会并发两轮，两轮结果互相覆盖。
             * 统一走 ui.guard()：并发挡掉、任何 return/throw 都复位。
             * 修复完成后的自动重查走 diagBtn.click()，同样受这层保护。 */
            const diagBtn = btn(T('诊断缺什么权限'), 'btn-primary', guard(diagRun), 'search');
            async function diagRun() {
                if (!state.target)
                    return toast(T('请先选择文件/目录，或填一个路径'), 'warn');
                const target = state.target;
                const my = ++opSeq;
                resultBox.innerHTML = '<div class="card"><div class="field-hint">' + T('诊断中…') + '</div></div>';
                try {
                    const d = await invoke(Channels.CHANNELS.ACL_LINKS.ACL_DIAGNOSE, target);
                    if (my !== opSeq || state.target !== target || !pageAlive)
                        return;
                    state.diag = d;
                    render();
                }
                catch (e) {
                    if (my !== opSeq || state.target !== target || !pageAlive)
                        return;
                    resultBox.innerHTML = '';
                    resultBox.appendChild(div('card', div('card-title', T('诊断失败')), div('field-err', '✗ ' + window.api.errText(e))));
                }
            }
            function codeLabel(c) {
                return {
                    OWNER: T('所有者不是你'), DENY: T('存在拒绝权限'), NO_WRITE: T('缺少写入权限'),
                    LOCKED: T('被进程占用'), UNKNOWN: T('原因未定'), NOT_EXIST: T('路径不存在'),
                }[c] || c;
            }
            function buildSummaryCard(d) {
                const card = div('card');
                card.appendChild(div('card-title', T('当前状况')));
                card.appendChild(renderTable({
                    columns: [
                        { key: 'k', title: T('项目'), width: '130px' },
                        { key: 'v', title: T('值'), render: (row) => h('span', { style: { fontSize: '12px', wordBreak: 'break-all', userSelect: 'text' } }, row.v) },
                    ],
                    rows: [
                        { k: T('目标路径'), v: d.path },
                        { k: T('所有者'), v: d.owner || T('（读不到）') },
                        { k: T('当前用户'), v: d.me || T('（读不到）') },
                        { k: T('所有者是你吗'), v: d.ownerIsMe == null ? T('（未知）') : (d.ownerIsMe ? T('是') : T('否')) },
                        { k: T('完全控制'), v: d.hasFull ? T('有') : T('没有') },
                        { k: T('管理员运行'), v: d.isAdmin ? T('是') : T('否') },
                    ],
                    rowKey: (row) => row.k,
                    empty: T('无'),
                }));
                if (d.codes && d.codes.length) {
                    const codes = div('form-row', { style: { marginTop: '8px' } });
                    for (const c of d.codes) {
                        codes.appendChild(h('span', { class: 'tag ' + (c === 'LOCKED' ? 'tag-orange' : 'tag-red') }, codeLabel(c)));
                    }
                    card.appendChild(codes);
                }
                for (const m of (d.messages || [])) {
                    card.appendChild(div('field-hint', { style: { marginTop: '4px' } }, m));
                }
                if (d.codes && d.codes.indexOf('LOCKED') !== -1) {
                    card.appendChild(div('form-row', { style: { marginTop: '8px' } }, btn(T('去查是谁占用着 →'), 'btn-sm btn-secondary', () => window.App.openTool('file-unlock'))));
                }
                return card;
            }
            function renderRepairResult(box, r) {
                box.innerHTML = '';
                if (!r)
                    return;
                const done = div('', { style: { marginTop: '10px' } });
                done.appendChild(div('', {
                    style: { fontWeight: 600, fontSize: '13px', color: r.ok ? 'var(--success-text, #046B2A)' : 'var(--danger-text, #C62828)' },
                }, r.ok ? (r.gained ? T('✓ 修复成功，已取得完全控制') : T('命令已执行，但复核未通过')) : T('✗ 修复中止')));
                done.appendChild(div('field-hint', { style: { marginTop: '4px' } }, r.advice || ''));
                if (r.steps && r.steps.length) {
                    done.appendChild(renderTable({
                        columns: [
                            { key: 'tool', title: T('命令'), width: '90px' },
                            { key: 'ok', title: T('结果'), width: '70px', render: (row) => h('span', { class: 'tag ' + (row.ok ? 'tag-green' : 'tag-red') }, row.ok ? T('成功') : T('失败')) },
                            { key: 'text', title: T('输出'), render: (row) => h('span', { style: { fontSize: '11px', wordBreak: 'break-all' } }, (row.text || '').slice(0, 200)) },
                        ],
                        rows: r.steps,
                        rowKey: (row) => row.tool,
                        empty: T('无'),
                    }));
                }
                box.appendChild(done);
            }
            async function confirmRepair(d, isRec) {
                return confirmBox({
                    title: T('确认修复权限'),
                    message: T('目标：') + d.path + '\n\n' +
                        (isRec ? T('⚠ 已勾选递归：会改动该目录下每一个条目。\n\n') : T('只作用于这一个路径。\n\n')) +
                        T('将执行两步：\n') +
                        T('  1. takeown —— 把所有者改成你\n') +
                        T('  2. icacls —— 给你授予完全控制（含继承标记）\n\n') +
                        T('这会让该路径对当前用户完全开放。确认继续？'),
                    danger: true, okText: T('确认修复'),
                });
            }
            async function runRepair(d, fixCard, runBtn, isRec) {
                if (!await confirmRepair(d, isRec))
                    return;
                const target = d.path;
                const my = ++opSeq;
                repairing = true;
                runBtn.disabled = true;
                diagBtn.disabled = true;
                usePathBtn.disabled = true;
                try {
                    picker.setLocked(true);
                }
                catch (e) { }
                try {
                    const r = await invoke(Channels.CHANNELS.ACL_LINKS.ACL_REPAIR, { target, recursive: isRec });
                    if (my !== opSeq || state.target !== target || !pageAlive)
                        return;
                    state.repair = r;
                    render();
                    diagBtn.click();
                }
                catch (e) {
                    if (my !== opSeq || state.target !== target || !pageAlive)
                        return;
                    toast(window.api.errText(e), 'error');
                    fixCard.appendChild(div('field-err', { style: { marginTop: '6px' } }, '✗ ' + window.api.errText(e)));
                }
                finally {
                    repairing = false;
                    usePathBtn.disabled = false;
                    diagBtn.disabled = false;
                    runBtn.disabled = false;
                    try {
                        picker.setLocked(false);
                    }
                    catch (e) { }
                }
            }
            function buildRecursiveRow(d) {
                const recRow = div('form-row');
                if (!/目录/.test(d.risk || ''))
                    return recRow;
                const chk = h('input', { type: 'checkbox', id: 'acl-rec' });
                chk.checked = !!state.recursive;
                chk.addEventListener('change', () => { state.recursive = chk.checked; });
                const lab = h('label', { for: 'acl-rec', style: { display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '13px' } });
                lab.appendChild(chk);
                lab.appendChild(h('span', null, T('递归到该目录下的所有子项（危险，仅在确实需要整棵树时勾选）')));
                recRow.appendChild(lab);
                return recRow;
            }
            function buildFixCard(d) {
                const fixCard = div('card');
                fixCard.appendChild(div('card-title', T('修复')));
                const riskRow = div('', {
                    style: {
                        padding: '8px 10px', borderRadius: '6px', marginBottom: '10px',
                        background: 'color-mix(in srgb, var(--warning) 12%, transparent)',
                        border: '1px solid var(--warning)',
                    },
                });
                riskRow.appendChild(div('', { style: { fontWeight: 600, fontSize: '13px' } }, T('⚠ 影响范围')));
                riskRow.appendChild(div('field-hint', { style: { marginTop: '2px' } }, d.risk || ''));
                fixCard.appendChild(riskRow);
                if (d.isAdmin === false) {
                    fixCard.appendChild(div('field-err', T('当前不是管理员运行 —— 改所有者（takeown）这一步普通权限做不了。') +
                        T('请关闭本程序，右键「以管理员身份运行」后重试。')));
                }
                fixCard.appendChild(buildRecursiveRow(d));
                const repairBox = div('');
                const runBtn = btn(T('取得所有权并授予完全控制'), 'btn-danger', () => {
                    const isRec = state.recursive && /目录/.test(d.risk || '');
                    runRepair(d, fixCard, runBtn, isRec);
                });
                fixCard.appendChild(div('form-row', { style: { marginTop: '8px' } }, runBtn));
                fixCard.appendChild(repairBox);
                if (state.repair)
                    renderRepairResult(repairBox, state.repair);
                return fixCard;
            }
            function buildAclCard(d) {
                if (!d.aclEntries || !d.aclEntries.length)
                    return null;
                const aclCard = div('card');
                aclCard.appendChild(div('card-title', T('权限条目（最多显示 20 条）')));
                aclCard.appendChild(renderTable({
                    columns: [
                        { key: 'principal', title: T('账号'), render: (row) => h('span', { style: { fontSize: '12px', wordBreak: 'break-all' } }, row.principal) },
                        { key: 'perms', title: T('权限'), width: '90px' },
                        { key: 'deny', title: T('类型'), width: '70px', render: (row) => h('span', { class: 'tag ' + (row.deny ? 'tag-red' : 'tag-green') }, row.deny ? T('拒绝') : T('允许')) },
                    ],
                    rows: d.aclEntries,
                    rowKey: (row) => row.principal + row.perms,
                    empty: T('无'),
                }));
                return aclCard;
            }
            function render() {
                resultBox.innerHTML = '';
                const d = state.diag;
                if (!d)
                    return;
                resultBox.appendChild(buildSummaryCard(d));
                if (d.codes && d.codes.indexOf('NOT_EXIST') !== -1)
                    return;
                resultBox.appendChild(buildFixCard(d));
                const aclCard = buildAclCard(d);
                if (aclCard)
                    resultBox.appendChild(aclCard);
            }
            page.appendChild(div('card', div('card-title', T('选择目标')), picker.el, div('form-row', { style: { marginTop: '8px' } }, dirInput, ' ', usePathBtn), div('form-row', { style: { marginTop: '8px' } }, diagBtn, ' ', btn(T('清空'), 'btn-sm btn-secondary', () => {
                state.target = null;
                state.diag = null;
                state.repair = null;
                state.recursive = false;
                resultBox.innerHTML = '';
                if (picker.clear)
                    picker.clear();
            }))));
            page.appendChild(resultBox);
        },
    });
})();
