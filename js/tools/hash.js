/* 模块：文件处理 —— 文件哈希校验
 *
 * 【文案已迁到双语（任务 4 的样板之二）】
 * 用户可见文字走 TT('hash', '中文原文')，英文表在 js/tools/i18n.js。
 * 中文模式下 TT 直接返回字面量、不查表 —— 「中文零行为改动」是结构上保证的。 */
(function () {
    const Channels = window.Channels; // IPC 通道名常量（见 lib/channels.js）
    const { register } = window.Registry;
    const { div, btn, toast, copyText, filePicker } = window.ui;
    const { on } = window.api;
    const T = (zh, vars) => (typeof TT === 'function' ? TT('hash', zh, vars) : zh);
    register({
        id: 'hash-tool', name: '哈希校验', nameEn: 'Hash Check', module: 'file', icon: 'hash', i18n: true,
        desc: 'MD5 / SHA1 / SHA256 / SHA512，支持文件拖拽与文本计算', descEn: 'MD5 / SHA1 / SHA256 / SHA512 for files and text, via drag and drop',
        keywords: ['hash', 'md5', 'sha256', '校验', '哈希'],
        render(page) {
            let tab = 'file';
            const tabFile = btn(T('文件校验'), 'btn-sm btn-primary', () => switchTab('file'));
            /* 点当前已选中的标签页不应该把界面切回另一个标签。
             * 原来这里写的是 `switchTab('file' === tab ? 'text' : 'file')`，
             * 于是在「文本校验」页再点一次「文本校验」，画面跳回「文件校验」——
             * 用户只会以为点错了或界面在抽风。两个标签页各自只负责切到自己。 */
            const tabText = btn(T('文本校验'), 'btn-sm btn-secondary', () => switchTab('text'));
            tabFile.classList.add('btn-seg');
            tabText.classList.add('btn-seg');
            function switchTab(t) {
                if (tab === t)
                    return; // 已经在目标标签页：什么都不用做
                tab = t;
                fileCard.style.display = t === 'file' ? '' : 'none';
                textCard.style.display = t === 'text' ? '' : 'none';
                tabFile.className = 'btn btn-sm btn-seg ' + (t === 'file' ? 'btn-primary' : 'btn-secondary');
                tabText.className = 'btn btn-sm btn-seg ' + (t === 'text' ? 'btn-primary' : 'btn-secondary');
            }
            /* 文件模式 */
            /* 一个文件一行，摘要算完直接填进该行下方，不再另建结果区。
             * 加入列表即自动计算；已算过的路径不重复算（删掉再拖回来会重算，符合直觉）。
             *
             * 【结果必须按路径存，不能挂在行元素上】
             * 早期 hashFile 里 `const row = picker.list.rowAt(idx)` 抓住行元素，
             * 算完 row.appendChild(box) —— 而 filePicker 的 refresh() 会
             * `body.innerHTML = ''` 重建所有行。于是只要用户在算的过程中或算完之后
             * 再添加/删除任何一个文件：
             *   · 之前那行成了游离节点，摘要被追加到看不见的地方；
             *   · hashed 这个 Set 仍记着该路径，onChange 里 `if (hashed.has(...)) continue`
             *     直接跳过 → 永远不会重算，只能把文件删掉重加。
             * 现在：结果存 results（path → {hex} 或 {err}），用 filePicker 的 rowEnd
             * 回调在**每次建行**时按路径重画。hashed 只负责「别重复算」，不负责回填。 */
            const expectedIn = h('input', { class: 'input mono', placeholder: T('粘贴期望的校验值（MD5/SHA1/SHA256/SHA512，可选）'), style: { flex: '1' } });
            const expHint = div('field-hint hash-exp-hint');
            function readExpected() {
                let s = String(expectedIn.value || '').trim().toLowerCase();
                if (!s)
                    return { empty: true };
                let algo = '';
                const m = s.match(/^(md5|sha1|sha256|sha512)\s*[:=]\s*(.+)$/);
                if (m) {
                    algo = m[1];
                    s = m[2].trim();
                }
                s = s.replace(/[\s-]/g, '');
                if (!s)
                    return { empty: true };
                if (!/^[0-9a-f]+$/.test(s))
                    return { error: T('校验值只能包含十六进制字符 0-9、a-f') };
                const LEN = { 32: 'md5', 40: 'sha1', 64: 'sha256', 128: 'sha512' };
                const byLen = LEN[s.length];
                if (!byLen)
                    return { error: T('长度应为 32（MD5）/40（SHA1）/64（SHA256）/128（SHA512）位十六进制（当前 {n} 位）', { n: s.length }) };
                if (algo && algo !== byLen)
                    return { error: T('前缀标注为 {a}，但长度对应 {b}', { a: algo.toUpperCase(), b: byLen.toUpperCase() }) };
                return { hex: s, algo: algo || byLen };
            }
            function updateExpHint() {
                const e = readExpected();
                expHint.className = 'field-hint hash-exp-hint';
                if (e.empty) {
                    expHint.textContent = T('可选：粘贴官方校验值（32/40/64/128 位十六进制），算完自动比对');
                    return;
                }
                if (e.error) {
                    expHint.textContent = e.error;
                    expHint.classList.add('err');
                    return;
                }
                expHint.textContent = T('已识别 {algo}（{n} 位十六进制）', { algo: e.algo.toUpperCase(), n: e.hex.length });
                expHint.classList.add('ok');
            }
            function renderMatch(hexMap) {
                const e = readExpected();
                if (e.empty || e.error || !hexMap)
                    return null;
                const got = hexMap[e.algo];
                if (!got) {
                    if (e.algo === 'sha512' && hexMap.sha256)
                        return div('hash-match err', T('文本模式不计算 SHA512，请切到文件校验'));
                    return null;
                }
                const ok = String(got).toLowerCase() === e.hex;
                return div('hash-match ' + (ok ? 'ok' : 'err'), ok
                    ? T('✓ 校验一致（{algo}）', { algo: e.algo.toUpperCase() })
                    : T('✗ 与期望值不一致（{algo}）', { algo: e.algo.toUpperCase() }));
            }
            const hashed = new Set();
            const results = new Map(); // path → { hex: {md5,sha1,…} } 或 { err: '…' }
            /* 在飞进度按路径记（0..1），独立于 DOM 行：分批渲染时行可能尚未追加。 */
            const inflight = new Map();
            /* 【同一路径的在飞计算要带序号】删掉再拖回同一文件（内容可能已改）会再算一遍；
             * 两次流式哈希并发时，先发起的那次可能后返回，不能让它把后发起的新结果覆盖成旧摘要。
             * 移出列表时也把序号 +1，让仍在飞的旧结果直接作废。 */
            const hashSeq = new Map();
            const picker = filePicker({
                text: T('拖入文件进行校验，或点击选择'),
                emptyText: T('还没有添加文件'),
                rowEnd: (it, i, row) => { paintResult(row, it.path); if (inflight.has(it.path))
                    paintProgress(row, it.path); },
                onChange: (items) => {
                    const present = new Set(items.map((x) => x.path));
                    // 移出列表的路径从「已算过」集合里摘掉，重新加入时才会重算
                    for (const k of [...hashed])
                        if (!present.has(k)) {
                            hashed.delete(k);
                            results.delete(k);
                            inflight.delete(k);
                            hashSeq.set(k, (hashSeq.get(k) || 0) + 1);
                        }
                    for (const it of items) {
                        if (hashed.has(it.path))
                            continue;
                        hashed.add(it.path);
                        hashFile(it.path);
                    }
                }
            });
            /* 把某个路径的结果画到给定行上（行是新建的，所以每次都是全新画一遍）。
             * 没有结果就什么都不画（还在算或算失败且未记录）。 */
            function paintProgress(row, p) {
                const old = row.querySelector('.hash-progress');
                if (old)
                    old.remove();
                const v = inflight.get(p);
                if (v == null)
                    return;
                const box = div('progress hash-progress', div('progress-fill'));
                box.style.margin = '6px 0';
                box.firstChild.style.width = (v * 100) + '%';
                row.appendChild(box);
            }
            function paintResult(row, p) {
                const old = row.querySelector('.hash-result');
                if (old)
                    old.remove();
                const bar = row.querySelector('.hash-progress');
                if (bar)
                    bar.remove();
                const r = results.get(p);
                if (!r || !row)
                    return;
                const box = h('div', { class: 'hash-result', style: { flexBasis: '100%', marginTop: '2px' } });
                if (r.err)
                    box.appendChild(div('field-err', T('计算失败: {e}', { e: r.err })));
                else {
                    for (const [algo, hex] of Object.entries(r.hex || {})) {
                        box.appendChild(div('form-row', h('span', { class: 'form-label', style: { minWidth: '70px', textTransform: 'uppercase' } }, algo), h('span', { class: 'mono', style: { flex: '1', userSelect: 'text', wordBreak: 'break-all', fontSize: '12px' } }, hex), btn(T('复制'), 'btn-sm btn-text', () => copyText(hex))));
                    }
                    const matchEl = renderMatch(r.hex);
                    if (matchEl)
                        box.appendChild(matchEl);
                }
                row.appendChild(box);
            }
            async function hashFile(p) {
                const seq = (hashSeq.get(p) || 0) + 1;
                hashSeq.set(p, seq);
                inflight.set(p, 0);
                // 每行只保留一份摘要块：重复计算同一文件时先清掉旧的
                const idx = picker.paths.indexOf(p);
                const peek = (i) => (picker.list.peekRow ? picker.list.peekRow(i) : picker.list.rowAt(i));
                const row = idx >= 0 ? peek(idx) : null;
                const progress = div('progress hash-progress', div('progress-fill'));
                progress.style.margin = '6px 0';
                /* 进度条只画在「当前确实有这一行」的时候；行尚未追加时由 rowEnd 按 inflight 补画。 */
                if (row) {
                    const oldRes = row.querySelector('.hash-result');
                    if (oldRes)
                        oldRes.remove();
                    const oldBar = row.querySelector('.hash-progress');
                    if (oldBar)
                        oldBar.remove();
                    row.appendChild(progress);
                }
                const unsub = on('job:progress', (d) => {
                    /* 【按 file 认自己的进度】主进程现在把哈希登记成任务：事件的 id 是任务 id
                     * （任务指示器 / job:kill 用），源路径改放 file 字段。 */
                    if (d.kind !== 'hash' || d.file !== p || hashSeq.get(p) !== seq)
                        return;
                    const ratio = d.total ? Math.max(0, Math.min(1, d.done / d.total)) : 0;
                    inflight.set(p, ratio);
                    if (progress.firstChild)
                        progress.firstChild.style.width = (ratio * 100) + '%';
                    const r = peek(picker.paths.indexOf(p));
                    const fill = r && r.querySelector('.hash-progress .progress-fill');
                    if (fill && fill !== progress.firstChild)
                        fill.style.width = (ratio * 100) + '%';
                });
                const algos = ['md5', 'sha1', 'sha256', 'sha512'];
                /* 【一次读盘】原来对同一个文件连续调用 4 次 fs:hash-file，
                 * 每次主进程都要完整读一遍盘 —— 校验 1GB 文件要读 4GB。
                 * 改用 fs:hash-file-multi 一次流式读取同时算 4 个摘要，IO 降到 1/4。 */
                try {
                    const r = await window.api.invoke(Channels.CHANNELS.FS.HASH_FILE_MULTI, p, algos);
                    if (hashSeq.get(p) !== seq) {
                        unsub();
                        return;
                    }
                    const hex = {};
                    for (const algo of algos)
                        hex[algo] = r.hex[algo];
                    results.set(p, { hex });
                }
                catch (e) {
                    if (hashSeq.get(p) !== seq) {
                        unsub();
                        return;
                    }
                    results.set(p, { err: window.api.errText(e) });
                }
                progress.remove();
                unsub();
                if (hashSeq.get(p) !== seq)
                    return;
                inflight.delete(p);
                /* 结果按路径存好后重画当前行；行尚未建好时由 rowEnd 在下次建行时画出来。 */
                const curRow = peek(picker.paths.indexOf(p));
                if (curRow)
                    paintResult(curRow, p);
            }
            const fileCard = div('card', div('card-title', T('文件校验')), picker.el);
            /* 文本模式 */
            const ta = h('textarea', { class: 'pane-ta', placeholder: T('输入文本…'), style: { minHeight: '100px' } });
            const textOut = div('');
            /* 文本防抖期间可能有多次请求在飞（长文本算得慢）；只认最后一次，
             * 否则清空输入后早先那次的结果仍会被追加到空页面上。 */
            let textSeq = 0;
            async function hashText() {
                const seq = ++textSeq;
                textOut.innerHTML = '';
                if (!ta.value)
                    return;
                // 一次 IPC 拿回多个算法，避免 3 次往返
                let res;
                try {
                    res = await window.api.invoke(Channels.CHANNELS.FS.HASH_TEXT_MULTI, ta.value, ['md5', 'sha1', 'sha256']);
                }
                catch (e) {
                    /* 文本哈希失败时结果区已清空；再静默 return 用户会以为按钮没反应（R24-32）。 */
                    /* 【文案要跟表里那条对上】原来这里写成 '计算失败：' + e.message（全角冒号 + 拼接），
                     * 与 TOOL_TEXT.hash 的 '计算失败: {e}' 不是同一个键，英文模式下会回退成中文。
                     * 统一走带占位符的那条，中文输出不变。 */
                    if (seq !== textSeq)
                        return;
                    if (e?.message)
                        toast(T('计算失败: {e}', { e: window.api.errText(e) }), 'error');
                    return;
                } // browser mode
                if (seq !== textSeq)
                    return;
                for (const algo of ['md5', 'sha1', 'sha256']) {
                    const hex = res && res[algo];
                    if (!hex)
                        continue;
                    textOut.appendChild(div('form-row', h('span', { class: 'form-label', style: { minWidth: '70px', textTransform: 'uppercase' } }, algo), h('span', { class: 'mono', style: { flex: '1', userSelect: 'text', wordBreak: 'break-all', fontSize: '12px' } }, hex), btn(T('复制'), 'btn-sm btn-text', () => copyText(hex))));
                }
                const tm = renderMatch(res);
                if (tm)
                    textOut.appendChild(tm);
            }
            const textCard = div('card', div('card-title', T('文本校验')), ta, textOut);
            textCard.style.display = 'none';
            ta.addEventListener('input', window.ui.debounce(hashText, 400));
            const expCard = div('card', div('card-title', T('期望校验值（可选）')), div('form-row', expectedIn), expHint);
            expectedIn.addEventListener('input', window.ui.debounce(() => {
                updateExpHint();
                for (let i = 0; i < picker.paths.length; i++) {
                    const row = picker.list.rowAt(i);
                    if (row)
                        paintResult(row, picker.paths[i]);
                }
                if (tab === 'text' && ta.value)
                    hashText();
            }, 150));
            page.appendChild(div('card', div('card-title', T('模式'), tabFile, ' ', tabText)));
            page.appendChild(expCard);
            page.appendChild(fileCard);
            page.appendChild(textCard);
            updateExpHint();
        }
    });
})();
