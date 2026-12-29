/* 模块：办公文档 —— diff3（三栏对比）
 *
 * 【为什么是"三栏对比"而不是"自动三路合并"】
 * 三路合并（git merge 那种）要决定：同一行两边都改了怎么办、
 * 一边删除一边修改怎么办、增删行交错怎么办……边界情况极多，
 * 而且**自动合并错了比不合并更糟**——用户会以为结果是可信的。
 *
 * 三栏对比解决的是 90% 的实际需求：**眼睛看冲突在哪**。
 * 基准在中间，左边是 A 的改法、右边是 B 的改法，三种状态一眼分清：
 *   · 只有 A 改 → 蓝（A 行）
 *   · 只有 B 改 → 蓝（B 行）
 *   · 两边都改 → 红（冲突，需要人判断）
 *   · 都没改     → 灰（不动）
 *
 * 【对齐方式：按内容，不按行号】
 * 对基准→A、基准→B 各算一次 LCS（lib/diff3-align.js），把「相同的行」配对、
 * 「插入的行」单独成槽。这样中间插入/删除一行不会让后面整体错位，合并模式
 * 也不会多出或丢掉首尾行。
 * 只有行数太多（DP 超过上限）时才退回按行号对齐，界面上会明确提示。
 * 仍然不做**自动**三路合并：每个冲突由用户在合并模式里逐个点选。
 */
(function () {
    const Channels = window.Channels; // IPC 通道名常量（见 lib/channels.js）
    const { register } = window.Registry;
    const { div, btn, toast, copyText, icon } = window.ui;
    const { invoke } = window.api;
    const MOD = 'office';
    /* 文案取词（与 qr / hash / exif / snip / codec 同一套约定）：中文原文作键，
     * 中文模式直接返回调用点字面量、不查表，所以中文界面零行为改动。 */
    const T = (zh, vars) => (typeof TT === 'function' ? TT('diff3', zh, vars) : zh);
    register({
        id: 'diff3',
        name: '三栏对比', nameEn: 'Three-way Compare',
        module: MOD,
        icon: 'git-compare', i18n: true,
        desc: '以基准版本为中心，并排看 A / B 两处改动，冲突行标红', descEn: 'Compare a base version against two changed versions side by side',
        keywords: ['三路', '三栏', '合并', 'merge', 'diff3', '冲突', '对比'],
        render(page) {
            const alive = () => page.isConnected !== false;
            const mk = (ph) => h('textarea', { class: 'pane-ta mono', placeholder: ph, style: { minHeight: '150px' } });
            const taBase = mk(T('基准版本（两边共同的原稿）…'));
            const taA = mk(T('A 的改法…'));
            const taB = mk(T('B 的改法…'));
            const result = div('');
            function openTo(ta) {
                return async () => {
                    try {
                        const p = await invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: ['openFile'] });
                        if (!p || !p[0] || !alive())
                            return;
                        const r = await invoke(Channels.CHANNELS.FS.READ_TEXT, p[0]);
                        if (!alive())
                            return;
                        ta.value = r.content;
                    }
                    catch (e) {
                        if (alive())
                            toast(T('读取失败：{e}', { e: window.api.errText(e) }), 'error');
                    }
                };
            }
            function lines(s) { return String(s || '').split(/\r?\n/); }
            const KIND_STYLE = {
                same: { bg: 'transparent', label: T('一致'), cls: 'tag-gray' },
                'base-only': { bg: 'rgba(245,63,63,0.12)', label: T('两边都删了'), cls: 'tag-red' },
                a: { bg: 'rgba(22,93,255,0.12)', label: T('仅 A 改'), cls: 'tag-blue' },
                b: { bg: 'rgba(22,93,255,0.12)', label: T('仅 B 改'), cls: 'tag-blue' },
                both: { bg: 'rgba(245,63,63,0.18)', label: T('冲突'), cls: 'tag-red' },
                'both-same': { bg: 'rgba(0,180,42,0.12)', label: T('两边改成一样'), cls: 'tag-green' },
                miss: { bg: 'rgba(255,125,0,0.14)', label: T('行数不一致'), cls: 'tag-orange' }
            };
            /* 【按内容对齐，不按行号】(R98-01)
             * 原来第 i 行比第 i 行。只要一边在中间插入或删除一行，后面所有行就整体
             * 错位：只改一行的地方，后面几十行全被标成冲突；更糟的是合并模式 ——
             * A 删掉中间一行、B 没动，导出结果末尾会**多出一行**；A 插入一行则
             * **丢掉最后一行**，而且不报错。
             * 对齐算法抽到 lib/diff3-align.js（LCS，可单测）。行数特别多时它会退回
             * 按行号对齐并给 approx=true，这里据此提示用户结果可能错位。 */
            function diff3LineKind(hasBase, hasA, hasB, bl, al, cl) {
                let kind;
                if (!hasA && !hasB)
                    kind = 'base-only';
                else if (!hasA || !hasB || !hasBase)
                    kind = 'miss';
                else if (al === bl && cl === bl)
                    kind = 'same';
                else if (al === cl && al !== bl)
                    kind = 'both-same';
                else if (al === bl)
                    kind = 'b';
                else if (cl === bl)
                    kind = 'a';
                else
                    kind = 'both';
                return kind;
            }
            function diff3RowsByLine(base, a, b) {
                const n = Math.max(base.length, a.length, b.length);
                const rows = [];
                for (let i = 0; i < n; i++) {
                    const bl = base[i], al = a[i], cl = b[i];
                    const hasBase = i < base.length, hasA = i < a.length, hasB = i < b.length;
                    const kind = diff3LineKind(hasBase, hasA, hasB, bl, al, cl);
                    rows.push({ i, baseNo: hasBase ? i + 1 : null, base: hasBase ? bl : null, a: hasA ? al : null, b: hasB ? cl : null, kind });
                }
                return rows;
            }
            function compare(base, a, b) {
                const Align = window.Diff3Align;
                if (Align) {
                    const r = Align.align3(base, a, b);
                    return {
                        approx: r.approx,
                        rows: r.slots.map((s, i) => ({ i, baseNo: s.baseNo, base: s.base, a: s.a, b: s.b, kind: s.kind })),
                    };
                }
                /* 兜底（理论上不会走到：index.html 里 lib 排在页面脚本之前）：
                 * 保留旧的按行号对齐，宁可错位也不能整页空白。 */
                return { approx: true, rows: diff3RowsByLine(base, a, b) };
            }
            function diff3Stats(rows) {
                return {
                    conflicts: rows.filter((r) => r.kind === 'both').length,
                    onlyA: rows.filter((r) => r.kind === 'a').length,
                    onlyB: rows.filter((r) => r.kind === 'b').length,
                    bothSame: rows.filter((r) => r.kind === 'both-same').length,
                    mismatch: rows.filter((r) => r.kind === 'miss').length,
                };
            }
            function diff3Summary(stats) {
                /* 统计：先给出结论，再给明细。用户最想知道"有几个冲突"。 */
                return div('form-row', stats.conflicts ? h('span', { class: 'tag tag-red' }, icon('alert'), T('{n} 处冲突', { n: stats.conflicts })) : h('span', { class: 'tag tag-green' }, T('无冲突')), stats.onlyA ? h('span', { class: 'tag tag-blue' }, T('仅 A 改 {n} 行', { n: stats.onlyA })) : null, stats.onlyB ? h('span', { class: 'tag tag-blue' }, T('仅 B 改 {n} 行', { n: stats.onlyB })) : null, stats.bothSame ? h('span', { class: 'tag tag-green' }, T('两边改成一样 {n} 行', { n: stats.bothSame })) : null, stats.mismatch ? h('span', { class: 'tag tag-orange' }, T('行数不一致 {n} 行', { n: stats.mismatch })) : null);
            }
            function appendDiffHints(box, stats, cmp) {
                if (stats.mismatch) {
                    box.appendChild(div('field-hint', { style: { marginTop: '4px' } }, T('三份文本的行数不同。本工具按行号对齐，行数不一致的位置已标橙——那种情况下后面的行可能整体错位，建议先让三份文本行数一致再比。')));
                }
                /* 【对齐方式变了要说明】默认按内容对齐：A/B 与基准里相同的行会自动配对，
                 * 中间插入或删除一行不再让后面整体错位。
                 * 只有行数太多（超过对齐算法上限）时才退回按行号对齐 —— 那种情况必须
                 * 明说，否则用户会以为看到的就是逐行对应关系。 */
                box.appendChild(div('field-hint', { style: { marginTop: '4px' } }, cmp.approx
                    ? T('文本行数过多，没有做内容对齐（按行号逐行比较）：插入/删除行之后的部分可能整体错位，建议拆小后再比。')
                    : T('已按内容对齐：A / B 里与基准相同的行会自动配对，某一边插入或删除一行不会让后面整体错位。')));
            }
            function diff3ShownRows(rows) {
                /* 只显示"有差异的行 + 前后各 2 行上下文"，其余折叠。
                 * 三份几十行的文本全铺出来没人看，冲突往往只有一两处。 */
                const show = new Set();
                rows.forEach((r) => {
                    if (r.kind === 'same')
                        return;
                    for (let d = -2; d <= 2; d++) {
                        const k = r.i + d;
                        if (k >= 0 && k < rows.length)
                            show.add(k);
                    }
                });
                return rows.filter((r) => show.has(r.i));
            }
            function buildDiffRow(r) {
                const st = KIND_STYLE[r.kind] || KIND_STYLE.same;
                const row = h('div', {
                    style: {
                        display: 'grid', gridTemplateColumns: '44px minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr)', gap: '6px',
                        padding: '2px 6px', background: st.bg, alignItems: 'start'
                    }
                });
                /* 行号列显示的是**基准**行号；插入行没有基准行号，显示「＋」
                 * （按内容对齐之后，行号不再是"第几槽"，用槽序号会误导）。 */
                row.appendChild(h('div', { style: { color: 'var(--text-3)', textAlign: 'right' } }, r.baseNo == null ? '＋' : String(r.baseNo)));
                const cell = (v, highlight) => {
                    const d = h('div', { style: { whiteSpace: 'pre-wrap', wordBreak: 'break-all', color: highlight ? 'var(--text-1)' : 'var(--text-3)' } }, v == null ? '' : v);
                    return d;
                };
                row.appendChild(cell(r.a, r.kind === 'a' || r.kind === 'both' || r.kind === 'miss'));
                row.appendChild(cell(r.base, r.kind !== 'same'));
                row.appendChild(cell(r.b, r.kind === 'b' || r.kind === 'both' || r.kind === 'miss'));
                return row;
            }
            function buildDiffTable(shown) {
                const table = h('div', { style: { marginTop: '10px', fontFamily: 'Consolas, monospace', fontSize: '12px' } });
                // 表头
                const head2 = h('div', { style: { display: 'grid', gridTemplateColumns: '44px minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr)', gap: '6px', color: 'var(--text-3)', padding: '4px 6px', borderBottom: '1px solid var(--border)' } }, h('div', null, T('行号')), h('div', null, 'A'), h('div', null, T('基准')), h('div', null, 'B'));
                table.appendChild(head2);
                for (const r of shown)
                    table.appendChild(buildDiffRow(r));
                return table;
            }
            function conflictText(rows) {
                return rows.filter((r) => r.kind === 'both')
                    /* 基准行号可能是空的（两边各自插入的冲突行），此时写「基准无此行」；
                     * 一律写 r.i+1 会给出一个对不上原文的行号。 */
                    .map((r) => T('第 {n} 行：\n  A: {a}\n  基准: {base}\n  B: {b}', {
                    n: r.baseNo == null ? T('（无基准行）') : r.baseNo,
                    a: r.a == null ? T('（无）') : r.a,
                    base: r.base == null ? T('（无）') : r.base,
                    b: r.b == null ? T('（无）') : r.b,
                })).join('\n\n');
            }
            function run() {
                result.innerHTML = '';
                const base = lines(taBase.value), a = lines(taA.value), b = lines(taB.value);
                if (!taBase.value && !taA.value && !taB.value) {
                    return toast(T('请至少填入基准版本与一份改法'), 'warn');
                }
                const cmp = compare(base, a, b);
                const rows = cmp.rows;
                const stats = diff3Stats(rows);
                result.appendChild(diff3Summary(stats));
                appendDiffHints(result, stats, cmp);
                const shown = diff3ShownRows(rows);
                result.appendChild(buildDiffTable(shown));
                if (shown.length < rows.length) {
                    result.appendChild(div('field-hint', { style: { marginTop: '8px' } }, T('只显示有差异的行及其前后 2 行（共 {total} 行，显示 {shown} 行）。', { total: rows.length, shown: shown.length })));
                }
                result.appendChild(div('form-row', { style: { marginTop: '10px' } }, btn(T('复制冲突行'), 'btn-sm btn-secondary', () => {
                    const txt = conflictText(rows);
                    if (!txt)
                        return toast(T('没有冲突行'), 'info');
                    copyText(txt);
                }), 
                /* 【可编辑合并】上面的表格只能"看"，看完用户还得手动去第三份文件里
                 * 一行行敲。这里给一条出路：进入合并模式，每个差异行给 A/B/基准
                 * 三个单选，选完直接导出结果。
                 *
                 * 【为什么不做三路自动合并】
                 * 那个问题（git merge 那种）的边界情况极多：一边删一边改、
                 * 增删行交错、两处改动重叠……**自动合并错了比不合并更糟**，
                 * 因为用户会以为结果可信。这里是"人做决定、工具只负责拼装"，
                 * 每个决定都由用户点出来，责任边界清楚。 */
                btn(T('进入合并模式'), 'btn-sm btn-primary', () => enterMerge(rows), 'merge')));
            }
            /* ============ 合并模式 ============
             *
             * 三段式：
             *   ① 每个差异行（kind !== 'same'）给 A / 基准 / B 三个单选；
             *   ② 结果区实时显示拼好的全文；
             *   ③ 可复制、可另存。
             *
             * 【默认选谁】
             * 按"最少惊讶"原则：
             *   · both-same（两边改成一样）→ 默认选 A（两边内容相同，选谁都一样）
             *   · a（只有 A 改）           → 默认选 A
             *   · b（只有 B 改）           → 默认选 B
             *   · both（冲突）             → 默认选**基准**，并标红提醒"这里必须人工决定"
             *   · base-only（两边都删）    → 默认删除（选"删除"而不是留空行）
             *   · miss（行数不一致）       → 默认选基准（有就用，没有就空）
             * 只有"只有一方改"才自动采信 —— 那是无争议的。冲突一律不替用户决定。 */
            function buildMergeRow(r, choice, decided, refresh) {
                const st = KIND_STYLE[r.kind] || KIND_STYLE.same;
                const row = div('merge-row');
                row.style.background = st.bg;
                const num = div('merge-num', r.baseNo == null ? '＋' : String(r.baseNo));
                row.appendChild(num);
                const opts = div('merge-opts');
                const mkChoice = (val, label, text) => {
                    const id = 'mg' + r.i + '_' + val;
                    const input = h('input', { type: 'radio', name: 'mg' + r.i, id, class: 'radio' });
                    input.checked = choice.get(r.i) === val;
                    input.addEventListener('change', () => { choice.set(r.i, val); decided.add(r.i); refresh(); });
                    /* 【不显示 null】那一方没有这一行时，选项要写"（无此行）"
                     * 而不是显示空白 —— 空白和"这一行是空字符串"看起来一样，
                     * 用户没法判断自己选的是什么。 */
                    const shown = text == null ? T('（无此行）') : text;
                    const lab = h('label', { for: id, class: 'merge-opt' }, input, h('span', { class: 'merge-tag' }, label), h('span', { class: 'merge-text' }, shown));
                    return lab;
                };
                opts.appendChild(mkChoice('a', 'A', r.a));
                opts.appendChild(mkChoice('base', T('基准'), r.base));
                opts.appendChild(mkChoice('b', 'B', r.b));
                /* "删除这一行"只对能删的行有意义（两边都没这行时没得删） */
                if (r.a != null || r.base != null || r.b != null) {
                    opts.appendChild(mkChoice('none', T('删除'), ''));
                }
                row.appendChild(opts);
                /* 冲突行额外标红，并把"必须人工决定"说清楚 */
                if (r.kind === 'both') {
                    row.appendChild(h('span', { class: 'tag tag-red merge-conflict' }, T('冲突')));
                }
                else if (r.kind === 'miss') {
                    row.appendChild(h('span', { class: 'tag tag-orange merge-conflict' }, T('行数不一致')));
                }
                return row;
            }
            function enterMerge(rows) {
                const wrap = div('');
                /* 每行当前选择：'a' | 'base' | 'b' | 'none' */
                const choice = new Map();
                /* 【"已经决定"必须单独记，不能靠"选择值不等于默认值"推断】
                 * 冲突行的默认选择就是「基准」，而「采用基准」本身是一个合法决定。
                 * 原实现用 `choice.get(i) === 'base'` 判断"还没决定"，于是用户点了
                 * 「基准」明确决定保留原稿，徽标仍显示「还有 1 行冲突未决定」——
                 * 用户会以为自己的点击没生效，反复点同一项。
                 * 这里记下用户真的动过手的行号（含「全部采用 A/B」批量操作）。 */
                const decided = new Set();
                for (const r of rows) {
                    if (r.kind === 'same') {
                        choice.set(r.i, 'base');
                        continue;
                    }
                    if (r.kind === 'a')
                        choice.set(r.i, 'a');
                    else if (r.kind === 'b')
                        choice.set(r.i, 'b');
                    else if (r.kind === 'both-same')
                        choice.set(r.i, 'a');
                    else if (r.kind === 'base-only')
                        choice.set(r.i, 'none');
                    else
                        choice.set(r.i, 'base'); // both / miss → 基准，且界面上标"待定"
                }
                const out = h('textarea', { class: 'pane-ta mono readonly', readonly: true, style: { minHeight: '200px' } });
                function buildText() {
                    const outLines = [];
                    for (const r of rows) {
                        const c = choice.get(r.i);
                        if (c === 'none')
                            continue;
                        const v = c === 'a' ? r.a : (c === 'b' ? r.b : r.base);
                        /* null 表示那一方没有这一行 —— 跳过，不要塞空字符串
                         * （否则结果里会出现凭空的空行，与原文不符）。 */
                        if (v == null)
                            continue;
                        outLines.push(v);
                    }
                    return outLines.join('\n');
                }
                function refresh() {
                    out.value = buildText();
                    /* 剩余待定冲突数：both 且用户还没做过任何选择 */
                    const pending = rows.filter((r) => r.kind === 'both' && !decided.has(r.i)
                        && r.a !== r.base && r.b !== r.base).length;
                    const badge = wrap.querySelector('.merge-pending');
                    if (badge) {
                        badge.textContent = pending ? T('还有 {n} 行冲突未决定', { n: pending }) : T('所有冲突已决定');
                        badge.className = 'tag ' + (pending ? 'tag-red' : 'tag-green') + ' merge-pending';
                    }
                }
                const listWrap = div('merge-list');
                for (const r of rows) {
                    if (r.kind === 'same')
                        continue;
                    listWrap.appendChild(buildMergeRow(r, choice, decided, refresh));
                }
                const pendingBadge = h('span', { class: 'tag merge-pending' }, '');
                wrap.appendChild(div('form-row', h('span', { class: 'form-label' }, T('合并结果')), pendingBadge, btn(T('全部采用 A'), 'btn-sm btn-secondary', () => {
                    for (const r of rows)
                        if (r.kind !== 'same' && r.a != null) {
                            choice.set(r.i, 'a');
                            decided.add(r.i);
                        }
                    /* 重新勾一遍界面上的单选，否则选择与实际状态脱节 */
                    syncRadios();
                    refresh();
                }), btn(T('全部采用 B'), 'btn-sm btn-secondary', () => {
                    for (const r of rows)
                        if (r.kind !== 'same' && r.b != null) {
                            choice.set(r.i, 'b');
                            decided.add(r.i);
                        }
                    syncRadios();
                    refresh();
                })));
                wrap.appendChild(listWrap);
                wrap.appendChild(div('form-row', { style: { marginTop: '10px' } }, h('span', { class: 'form-label' }, T('合并结果')), btn(T('复制'), 'btn-sm btn-secondary', () => { copyText(out.value); }, 'copy'), btn(T('另存为'), 'btn-sm btn-primary', async () => {
                    try {
                        const p = await invoke(Channels.CHANNELS.DIALOG.SAVE, { title: T('保存合并结果'), defaultPath: 'merged.txt' });
                        if (!p || !alive())
                            return;
                        await invoke(Channels.CHANNELS.FS.WRITE_TEXT, p, out.value);
                        if (!alive())
                            return;
                        toast(T('已保存：{p}', { p }), 'success');
                        if (window.ResultActions)
                            window.ResultActions.success(page, { outputs: [p] });
                    }
                    catch (e) {
                        if (alive()) {
                            toast(T('保存失败：{e}', { e: window.api.errText(e) }), 'error');
                            if (window.ResultActions)
                                window.ResultActions.failure(page, { error: window.api.errText(e) });
                        }
                    }
                }, 'save')));
                wrap.appendChild(out);
                function syncRadios() {
                    for (const r of rows) {
                        if (r.kind === 'same')
                            continue;
                        const v = choice.get(r.i);
                        const el = wrap.querySelector('#mg' + r.i + '_' + v);
                        if (el)
                            el.checked = true;
                    }
                }
                result.innerHTML = '';
                result.appendChild(wrap);
                refresh();
                out.value = buildText();
            }
            page.appendChild(div('card', div('card-title', T('基准版本（两边共同的原稿）'), btn(T('打开文件'), 'btn-sm btn-secondary', openTo(taBase))), taBase));
            page.appendChild(div('card', div('card-title', T('A 的改法'), btn(T('打开文件'), 'btn-sm btn-secondary', openTo(taA))), taA));
            page.appendChild(div('card', div('card-title', T('B 的改法'), btn(T('打开文件'), 'btn-sm btn-secondary', openTo(taB))), taB));
            page.appendChild(div('card', div('card-title', T('对比结果')), div('form-row', btn(T('开始对比'), 'btn-primary', run, 'git-compare')), result));
            window.PasteDrop.attach(page, {
                toolId: 'diff3',
                accept: ['txt', 'md', 'markdown', 'json', 'csv', 'log', 'js', 'ts', 'py', 'java', 'c', 'cpp', 'h', 'css', 'html', 'xml', 'yaml', 'yml', 'ini', 'conf'],
                multiple: true,
                onFiles(entries) {
                    const targets = [taBase, taA, taB];
                    let start = targets.findIndex((t) => !t.value);
                    if (start < 0)
                        start = 0;
                    for (let i = 0; i < entries.length && start + i < targets.length; i++)
                        targets[start + i].value = entries[i].text;
                    if (taBase.value && taA.value && taB.value)
                        run();
                }
            });
        }
    });
})();
