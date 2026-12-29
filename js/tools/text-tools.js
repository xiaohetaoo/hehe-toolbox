/* 模块：文本与编码 —— 文本批量处理 / 统计 / 大小写 / 简繁 / CSV */
(function () {
    const __root = ((typeof globalThis !== 'undefined') ? globalThis : window);
    const CP = (__root.TextToolsPure || {});
    const Channels = window.Channels; // IPC 通道名常量（见 lib/channels.js）
    const { register } = window.Registry;
    const { escapeHtml, div, btn, toast, copyText, convertLayout, renderTable, fmtNum } = window.ui;
    const { invoke } = window.api;
    const S = window.Status; // 状态行语义状态（js/status.js）
    const Vendor = window.Vendor;
    const MOD = 'text';
    const TEXT_EXTS = ['txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'jsonl', 'yaml', 'yml', 'toml', 'xml', 'html', 'htm', 'css', 'js', 'ts', 'tsx', 'jsx', 'py', 'java', 'c', 'cpp', 'h', 'log', 'ini', 'conf', 'sql', 'sh', 'bat', 'ps1'];
    const T = (zh, vars) => (typeof TT === 'function' ? TT('texttools', zh, vars) : zh);
    register({ i18n: true,
        id: 'text-batch', name: '文本批量处理', nameEn: 'Batch Text', module: MOD, icon: 'list',
        desc: '去空行、去重、排序、反转、增删前后缀、拆分合并一步到位', descEn: 'Apply find and replace or encoding changes to many text files',
        keywords: ['去重', '排序', '空行', '批处理', '行'],
        render(page) {
            const ta = h('textarea', { class: 'pane-ta', placeholder: T('每行一条，粘贴文本列表…'), style: { minHeight: '200px' } });
            const out = h('textarea', { class: 'pane-ta readonly', readonly: true, placeholder: T('处理结果…'), style: { minHeight: '200px' } });
            const ops = [
                ['trim', T('去首尾空格'), lines => CP.applyLineOp('trim', lines)],
                ['noblank', T('去空行'), lines => CP.applyLineOp('noblank', lines)],
                ['dedup', T('去重复行'), lines => CP.applyLineOp('dedup', lines)],
                ['sort', T('升序排序'), lines => CP.applyLineOp('sort', lines)],
                ['sortd', T('降序排序'), lines => CP.applyLineOp('sortd', lines)],
                ['reverse', T('行顺序反转'), lines => CP.applyLineOp('reverse', lines)],
                ['num', T('添加行号'), lines => CP.applyLineOp('num', lines)],
                ['length', T('按长度排序'), lines => CP.applyLineOp('length', lines)]
            ];
            const prefixIn = h('input', { class: 'input input-sm', placeholder: T('行前缀'), style: { width: '90px' } });
            const suffixIn = h('input', { class: 'input input-sm', placeholder: T('行后缀'), style: { width: '90px' } });
            const joinIn = h('input', { class: 'input input-sm', value: '\\n', style: { width: '70px' } });
            const btnRow = div('form-row', ...ops.map(([id, name, fn]) => btn(name, 'btn-secondary btn-sm', () => apply(fn))));
            page.appendChild(div('card', div('card-title', T('输入')), ta));
            const actCard = div('card', div('card-title', T('操作（可叠加执行）')), btnRow, div('form-row', h('span', { class: 'form-label' }, T('前/后缀')), prefixIn, suffixIn, btn(T('添加前后缀'), 'btn-secondary btn-sm', () => apply(lines => CP.addAffix(lines, prefixIn.value, suffixIn.value))), h('span', { class: 'form-label', style: { minWidth: 'auto', marginLeft: '10px' } }, T('合并分隔符')), joinIn, btn(T('合并为一行'), 'btn-secondary btn-sm', () => {
                apply(lines => CP.joinLines(lines, CP.decodeJoinText(joinIn.value)));
            }), btn(T('按分隔符拆分'), 'btn-secondary btn-sm', async () => {
                const sep = await window.ui.promptBox({ title: T('按分隔符拆分'), label: T('输入分隔符（支持 \\t）：'), value: ',' });
                if (sep == null)
                    return;
                const realSep = CP.decodeSplitSep(sep);
                /* 【空分隔符必须拒绝，不能当"按字符拆"】
                 * `''.split('')` 会把每一行拆成单个字符：用户把分隔符删干净、
                 * 想要"不拆分"，得到的结果却是每个字符一行 —— 行数暴涨、
                 * 文本被彻底打碎，而且没有报错，看起来像工具把内容弄乱了。
                 * 真要拆每个字符，那是另一件事，这里不给它留后门。 */
                if (!realSep)
                    return toast(T('分隔符不能为空；如果不想拆分，请不要点这个按钮'), 'warn', 4000);
                apply(lines => CP.splitLinesBySep(lines, realSep));
            })));
            page.appendChild(actCard);
            page.appendChild(div('card', div('card-title', T('结果'), h('span', { class: 'pane-count', id: 'tb-count' })), out, div('form-row', btn(T('复制结果'), 'btn-secondary btn-sm', () => copyText(out.value)), btn(T('替换输入'), 'btn-secondary btn-sm', () => { ta.value = out.value; out.value = ''; hasResult = false; updateCount(); }))));
            /* 有结果时叠加在结果上；不能拿 out.value 的真假判断，
             * 因为「去空行」等操作合法地产生空结果，假值回退会让下一次操作
             * 又回到原始输入，等于把刚清空的内容复活。 */
            let hasResult = false;
            function apply(fn) {
                /* 【空结果不是「没输入」，别用同一句话打发】
                 * 旧实现把两种情况都判成「请先输入文本」：用户明明粘贴了文本、
                 * 点了「去空行」得到空结果，再点下一个操作时却被告知"请先输入文本" ——
                 * 界面没有说明结果已经空了，用户以为工具丢了输入，只能刷新重来。 */
                if (hasResult) {
                    if (!out.value)
                        return toast(T('结果已经是空的，没有可继续处理的内容；点「替换输入」或重新粘贴文本再试'), 'warn', 4200);
                }
                else if (!ta.value) {
                    return toast(T('请先输入文本'), 'warn');
                }
                const src = hasResult ? out.value : ta.value;
                const result = fn(src.split(/\r?\n/));
                out.value = result.join('\n');
                hasResult = true;
                updateCount();
            }
            function updateCount() {
                const el = page.querySelector('#tb-count');
                if (!el)
                    return;
                /* 空结果也要显示「0 行」—— 否则用户分不清"结果是空的"和"操作没执行" */
                el.textContent = out.value ? T('{v0} 行', { v0: out.value.split(/\r?\n/).length }) : (hasResult ? T('0 行') : '');
            }
            window.PasteDrop.attach(page, {
                toolId: 'text-batch', accept: TEXT_EXTS, single: true,
                onFiles(entries) { ta.value = entries[0].text; hasResult = false; out.value = ''; updateCount(); }
            });
            /* 手动修改输入框说明用户要处理新文本：保留旧结果会让下一次操作悄悄作用在
             * 上一次的输出上（输入框里明明已经是新内容）。清掉旧结果，回到从输入开始。 */
            ta.addEventListener('input', () => {
                if (!hasResult)
                    return;
                hasResult = false;
                out.value = '';
                updateCount();
            });
        }
    });
    register({ i18n: true,
        id: 'text-stats', name: '文本统计', nameEn: 'Text Stats', module: MOD, icon: 'eye',
        desc: '字符数、字数、行数、词频统计', descEn: 'Count characters, words, lines and the most frequent terms',
        keywords: ['统计', '字数', '词频', '行数'],
        render(page) {
            const ta = h('textarea', { class: 'pane-ta', placeholder: T('粘贴要统计的文本…'), style: { minHeight: '180px' } });
            const result = div('card');
            const wordBox = div('card');
            wordBox.style.display = 'none';
            ta.addEventListener('input', window.ui.debounce(update, 200));
            page.appendChild(div('card', div('card-title', T('文本')), ta));
            page.appendChild(result);
            page.appendChild(wordBox);
            function update() {
                const text = ta.value;
                if (!text) {
                    result.innerHTML = '<div class="empty-tip">' + T('开始输入后显示统计结果') + '</div>';
                    wordBox.style.display = 'none';
                    return;
                }
                const st = CP.countTextStats(text);
                result.innerHTML = '';
                result.className = 'card';
                result.appendChild(div('card-title', T('统计结果')));
                result.appendChild(window.ui.kvGrid([
                    [T('总字符'), fmtNum(st.chars)], [T('不含空白'), fmtNum(st.noSpace)],
                    [T('行数'), fmtNum(st.lines)], [T('段落数'), fmtNum(st.paras)],
                    [T('中文字符'), fmtNum(st.cn)], [T('英文单词'), fmtNum(st.en)],
                    [T('数字串'), fmtNum(st.nums)], [T('合计字数'), fmtNum(st.words)]
                ]));
                const top = st.top;
                wordBox.style.display = '';
                wordBox.innerHTML = '';
                wordBox.appendChild(div('card-title', T('高频词 TOP 20')));
                if (top.length) {
                    wordBox.appendChild(renderTable({
                        columns: [
                            { key: 'w', title: T('词'), render: (r) => r[0] },
                            { key: 'c', title: T('次数'), width: '100px', render: (r) => r[1] },
                            { key: 'p', title: T('占比'), width: '200px', render: (r) => div('', h('div', { class: 'progress', style: { height: '8px' } }, h('div', { class: 'progress-fill', style: { width: (r[1] / top[0][1] * 100) + '%' } }))) }
                        ],
                        rows: top
                    }));
                }
                else
                    wordBox.appendChild(div('empty-tip', T('未识别到词语')));
            }
            update();
            window.PasteDrop.attach(page, {
                toolId: 'text-stats', accept: TEXT_EXTS, single: true,
                onFiles(entries) { ta.value = entries[0].text; update(); }
            });
        }
    });
    register({ i18n: true,
        id: 'case-convert', name: '大小写转换', nameEn: 'Case Convert', module: MOD, icon: 'type',
        desc: '全大写、全小写、首字母大写、驼峰/下划线互转', descEn: 'Switch between camelCase, snake_case, kebab-case and more',
        keywords: ['大小写', '驼峰', 'upper', 'camel'],
        render(page) {
            const ta = h('textarea', { class: 'pane-ta', placeholder: T('输入文本…'), style: { minHeight: '120px' } });
            const out = h('textarea', { class: 'pane-ta readonly', readonly: true, style: { minHeight: '120px' } });
            const copyBtn = btn(T('复制'), 'btn-secondary btn-sm', () => { if (out.value)
                copyText(out.value); });
            copyBtn.disabled = true;
            function setResult(v) { out.value = v; copyBtn.disabled = !v; }
            /** @type {Array<[string, (s: string) => string]>} */
            const ops = [
                [T('UPPER 全大写'), s => CP.applyCaseOp('upper', s)],
                [T('lower 全小写'), s => CP.applyCaseOp('lower', s)],
                [T('Sentence 首字母大写'), s => CP.applyCaseOp('sentence', s)],
                ['Title Each Word', s => CP.applyCaseOp('title', s)],
                ['camelCase', s => CP.applyCaseOp('camel', s)],
                ['PascalCase', s => CP.applyCaseOp('pascal', s)],
                ['snake_case', s => CP.applyCaseOp('snake', s)],
                ['kebab-case', s => CP.applyCaseOp('kebab', s)],
                [T('iNVERT 大小写反转'), s => CP.applyCaseOp('invert', s)]
            ];
            page.appendChild(div('card', div('card-title', T('输入')), ta, div('form-row', ...ops.map(([name, fn]) => btn(name, 'btn-secondary btn-sm', () => setResult(fn(ta.value)))))));
            page.appendChild(div('card', div('card-title', T('结果')), out, div('form-row', copyBtn)));
            /* 点按钮后才出结果的工具，手动改输入框说明旧结果已过期：立即清空并禁用复制。 */
            ta.addEventListener('input', () => setResult(''));
            window.PasteDrop.attach(page, {
                toolId: 'case-convert', accept: TEXT_EXTS, single: true,
                onFiles(entries) { ta.value = entries[0].text; setResult(''); }
            });
        }
    });
    register({ i18n: true,
        id: 'zh-convert', name: '简繁转换', nameEn: 'Chinese Convert', module: MOD, icon: 'languages',
        desc: '简体中文与繁体中文互转（OpenCC 本地引擎，离线可用）', descEn: 'Convert between Simplified and Traditional Chinese',
        keywords: ['简繁', '繁体', '简体', 'opencc'],
        render(page) {
            const box = convertLayout({
                toolId: 'zh-convert',
                inputLabel: T('原文'), outputLabel: T('转换结果'), realtime: true, height: 180,
                sample: '汉字转换与繁体中文示例',
                onConvert: (t) => (t ? convert(t) : '')
            });
            page.appendChild(box.el);
            let converter = null, mode = 's2t';
            let engineFailed = false;
            /* OpenCC 是 1.2 MB 的可选引擎，不在首屏同步加载；这里按需取。
             * 转换函数是同步的，所以先让界面可用，加载完成后再 fire 一次；
             * 加载失败则把原因显示在结果框，避免一直停在“加载中”像卡死。 */
            function ensureEngine() {
                if (window.OpenCC || !Vendor || engineFailed)
                    return;
                Vendor.ensure('opencc').then(() => { engineFailed = false; box.fire(); })
                    .catch(() => { engineFailed = true; box.fire(); });
            }
            function convert(text) {
                if (!window.OpenCC)
                    return engineFailed ? T('⚠ 简繁引擎加载失败，请重启应用重试') : T('正在加载简繁引擎…');
                try {
                    if (!converter || converter._mode !== mode) {
                        converter = window.OpenCC.Converter({ from: mode === 's2t' ? 'cn' : 't', to: mode === 's2t' ? 'tw' : 'cn' });
                        converter._mode = mode;
                    }
                    return converter(text);
                }
                catch (e) {
                    return '⚠ ' + window.api.errText(e);
                }
            }
            const b1 = btn(T('简 → 繁'), 'btn-secondary btn-sm', () => { setMode('s2t'); }, null);
            const b2 = btn(T('繁 → 简'), 'btn-secondary btn-sm', () => { setMode('t2s'); }, null);
            /* 两个方向按钮原来都是灰色，当前选中的方向没有任何视觉标记，用户不知道
             * 自己正处于「简→繁」还是「繁→简」；切换时也只重算不更新按钮状态。 */
            function paintMode() {
                b1.className = 'btn btn-sm ' + (mode === 's2t' ? 'btn-primary' : 'btn-secondary');
                b2.className = 'btn btn-sm ' + (mode === 't2s' ? 'btn-primary' : 'btn-secondary');
                b1.setAttribute('aria-pressed', mode === 's2t' ? 'true' : 'false');
                b2.setAttribute('aria-pressed', mode === 't2s' ? 'true' : 'false');
            }
            function setMode(m) {
                if (mode === m)
                    return;
                mode = m;
                paintMode();
                box.fire();
            }
            page.insertBefore(div('form-row', h('span', { class: 'field-hint' }, T('选择方向：')), b1, b2), box.el);
            paintMode();
            ensureEngine();
        }
    });
    register({ i18n: true,
        id: 'csv-json', name: 'CSV / JSON 互转', nameEn: 'CSV ↔ JSON', module: MOD, icon: 'table',
        desc: 'CSV 与 JSON 表格互转，支持自定义分隔符与表头', descEn: 'Convert between CSV and JSON in both directions',
        keywords: ['csv', 'json', '表格', 'tsv'],
        render(page) {
            let mode = 'csv2json'; // csv2json | json2csv
            const ta = h('textarea', { class: 'pane-ta', placeholder: mode === 'csv2json' ? T('粘贴 CSV 文本（首行为表头）…') : T('粘贴 JSON 数组…'), style: { minHeight: '180px' } });
            const out = h('textarea', { class: 'pane-ta readonly', readonly: true, style: { minHeight: '180px' } });
            const sepSel = h('select', { class: 'select input-sm' }, h('option', { value: ',' }, T('逗号 ,')), h('option', { value: '\t' }, 'Tab'), h('option', { value: ';' }, T('分号 ;')), h('option', { value: '|' }, T('竖线 |')));
            /* 表头改名提示用。默认隐藏 —— 只在真的发生改名时出现，
             * 不要在正常转换时留一条空行把版面撑开。 */
            const hint = div('field-hint', { style: { display: 'none', color: 'var(--warning-text)' } }, '');
            /* 【解析器收口到 lib/csv-table.js】这里原来有一份字符级状态机，
             * 而 CLI（cli/hehe-cli.js 的 csv 命令）另有一份逐行 split 的实现，
             * 后者在「字段里带换行」时会切错行 —— 同一份 CSV 在界面和命令行
             * 得到不同的行数。现在两边共用 parseRows 一份实现。
             * 保留这个名字只是为了让下面 fire() 的调用点不动。 */
            const parseCSV = (text, sep) => window.CsvTable.parseRows(text, sep);
            /* CSV 生成（RFC4180 引号转义 + 公式注入中和）统一收口到 lib/csv-table.js */
            function toCSV(arr, sep) { return window.CsvTable.formatRows(arr, sep); }
            function fire() {
                out.value = '';
                hint.textContent = '';
                hint.style.display = 'none';
                if (!ta.value.trim())
                    return;
                try {
                    if (mode === 'csv2json') {
                        const rows = parseCSV(ta.value, sepSel.value);
                        if (rows.length < 1)
                            return;
                        /* 【组装交给 lib/csv-table.js】原来这里是
                         *   const o = {}; header.forEach((hd,i)=> o[hd.trim()||`列${i+1}`] = r[i] ?? '');
                         * 表头里出现 __proto__ 时那一句改的是原型而不是加属性，
                         * 「Alice」整列会静默消失（实测）。constructor/toString 同理。
                         * 抽出去之后主代码与测试共用一份实现，断言落在返回值上。
                         *
                         * 表头重名（name,name）同样会丢列 —— 现在自动改名成 name(2)。
                         * 必须把改名结果告诉用户：静默改名和静默丢列一样坏，
                         * 用户拿到的表头和他粘贴的不一致却不知道为什么。 */
                        const r = window.CsvTable.rowsToObjectsDetailed(rows);
                        out.value = JSON.stringify(r.rows, null, 2);
                        if (r.renamed.length) {
                            hint.textContent = T('检测到 ') + r.renamed.length + T(' 个重复表头，已自动改名：')
                                + r.renamed.map((x) => x.from + ' → ' + x.to).join('、') + T('（否则同名列会互相覆盖）');
                            hint.style.display = 'block';
                        }
                    }
                    else {
                        const data = JSON.parse(ta.value);
                        /* 【每一项都必须是对象，否则输出的是垃圾】
                         * 原来是 `data.flatMap(o => Object.keys(o))`，于是：
                         *   [1,2,3]      → Object.keys(1) 得 []      → 三行空白
                         *   ['x','y']    → Object.keys('x') 得 ['0'] → 表头变成字面量 "0"
                         *   [{a:1},2]    → 数字那行静默变成空行
                         * 全是「不报错但结果是错的」。JSON→CSV 的语义就是「对象数组 → 表格」，
                         * 不是对象数组就该明确拒绝，而不是宽容地丢掉数据。 */
                        if (!Array.isArray(data) || !data.length)
                            throw new Error(T('需要非空 JSON 数组'));
                        const badIdx = data.findIndex((o) => o === null || typeof o !== 'object' || Array.isArray(o));
                        if (badIdx >= 0) {
                            const bad = data[badIdx];
                            const kind = bad === null ? 'null' : Array.isArray(bad) ? T('数组') : typeof bad;
                            throw new Error(T('第 ') + (badIdx + 1) + T(' 项不是对象（是 ') + kind + '）。'
                                + T('JSON 数组转 CSV 要求每一项都是对象，例如 [{"name":"a","age":1}]'));
                        }
                        const header = [...new Set(data.flatMap((o) => Object.keys(o)))];
                        /* 【嵌套值要序列化，不能 String()】
                         * 原来直接把值交给 toCSV 的 String(v)：值为对象/数组时单元格
                         * 变成字面量 "[object Object]" / "1,2" —— 数据静默失真，
                         * 而 JSON→CSV 的常见输入恰恰是带嵌套的接口返回。
                         * 这里用 JSON 文本落格，读回去仍是合法 JSON。 */
                        const cell = (v) => (v == null ? '' : (typeof v === 'object' ? JSON.stringify(v) : v));
                        const rows = [header, ...data.map((o) => header.map((k) => cell(o[k])))];
                        out.value = toCSV(rows, sepSel.value);
                    }
                }
                catch (e) {
                    out.value = '⚠ ' + window.api.errText(e);
                }
            }
            ta.addEventListener('input', window.ui.debounce(fire, 300));
            sepSel.addEventListener('change', fire);
            page.appendChild(div('card', div('card-title', T('输入'), btn('CSV → JSON', 'btn-sm btn-seg ' + (mode === 'csv2json' ? 'btn-primary' : 'btn-secondary'), () => { mode = 'csv2json'; ta.placeholder = T('粘贴 CSV 文本（首行为表头）…'); refreshMode(); fire(); }), ' ', btn('JSON → CSV', 'btn-sm btn-seg ' + (mode === 'json2csv' ? 'btn-primary' : 'btn-secondary'), () => { mode = 'json2csv'; ta.placeholder = T('粘贴 JSON 数组…'); refreshMode(); fire(); })), div('form-row', h('span', { class: 'form-label' }, T('分隔符')), sepSel), ta));
            page.appendChild(div('card', div('card-title', T('结果')), hint, out, div('field-hint', T('以 = + - @ 或制表符/回车开头的单元格会自动加前置单引号，防止在 Excel 中被当作公式执行')), div('form-row', btn(T('复制'), 'btn-secondary btn-sm', () => copyText(out.value)))));
            function refreshMode() {
                const btns = page.querySelectorAll('.card-title .btn');
                btns.forEach(b => { b.classList.remove('btn-primary'); b.classList.add('btn-secondary'); });
                if (btns[mode === 'csv2json' ? 0 : 1]) {
                    btns[mode === 'csv2json' ? 0 : 1].classList.remove('btn-secondary');
                    btns[mode === 'csv2json' ? 0 : 1].classList.add('btn-primary');
                }
            }
            fire();
            window.PasteDrop.attach(page, {
                toolId: 'csv-json', accept: ['csv', 'tsv', 'txt', 'json'], single: true,
                onFiles(entries) { ta.value = entries[0].text; fire(); }
            });
        }
    });
    /* ---------- 文本朗读 ---------- */
    register({ i18n: true,
        id: 'tts', name: '文本朗读', nameEn: 'Text to Speech', module: MOD, icon: 'music',
        desc: 'Windows 本地语音朗读文本，可选音色/语速/音量，可导出 WAV', descEn: 'Read text aloud and export it as a WAV file',
        keywords: ['朗读', '语音', 'tts', '发声', '配音'],
        render(page) {
            const ta = h('textarea', { class: 'pane-ta', placeholder: T('输入要朗读的文本…'), style: { minHeight: '140px' } });
            const voiceSel = h('select', { class: 'select input-sm' }, h('option', { value: '' }, T('默认音色')));
            /* 【两个滑杆的 title 要走 TT】它们旁边只有一个数字标签，没有文字说明；
             * title 是用户唯一能知道"这根滑杆调的是什么"的地方，写死中文等于
             * 英文界面下两根无标签滑杆。 */
            const rateIn = h('input', { type: 'range', min: '-5', max: '5', value: '0', style: { width: '120px' }, title: TT('tts.rate', '语速') });
            const rateLabel = h('span', { class: 'field-hint' }, '0');
            const volIn = h('input', { type: 'range', min: '0', max: '100', value: '100', style: { width: '120px' }, title: TT('tts.volume', '音量') });
            const volLabel = h('span', { class: 'field-hint' }, '100');
            const status = h('span', { class: 'field-hint' }, '');
            const speakBtn = btn(T('朗读'), 'btn-primary', speak, 'music');
            let jobId = null, unsub = null, wavBusy = false;
            /* 【取消必须立刻生效 + 离开页面必须复位】（与 Ping/下载/媒体页同一口径）
             * 原来两处都有问题：
             *   · 停止按钮只 `if (jobId) kill`：tts:speak 的 invoke 还没返回时 jobId 是 null，
             *     点停止毫无反应，返回后任务照样开始朗读（整段 5000 字念完）；
             *   · cleanup 只 kill 不复位：保活复用回来「朗读」仍是灰的、「停止」仍可点，
             *     再点停止就是对一个已经结束的任务发 job:kill。
             * per-run 序号：停止/离开时递增，在飞的 speak 在 invoke 返回点发现自己过期，
             * 自己把刚建出的任务杀掉，不写 jobId、不改界面。 */
            let speakSeq = 0;
            function resetUi() {
                try {
                    speakBtn.disabled = false;
                    stopBtn.disabled = true;
                }
                catch (e) { }
            }
            function dropSub() {
                if (unsub) {
                    try {
                        unsub();
                    }
                    catch (e) { }
                    unsub = null;
                }
            }
            function doStop(leftPage) {
                speakSeq++;
                if (jobId) {
                    invoke(Channels.CHANNELS.JOB.KILL, jobId).catch(() => { });
                    jobId = null;
                }
                dropSub();
                resetUi();
                /* 空闲时离开不改状态行（别把"✓ 已导出"之类的结果冲掉） */
                if (leftPage && S.get(status) !== 'running')
                    return;
                /* 手动停止记 cancelled：若记成 left，回来时 onEnter 会把「已停止朗读」清掉；
                 * 只有真的因离开页面中断才用 left。 */
                S.set(status, leftPage ? 'left' : 'cancelled', leftPage ? T('已离开页面，朗读已停止') : T('已停止朗读'));
            }
            const stopBtn = btn(T('停止'), 'btn-danger-plain', () => { doStop(false); }, 'square');
            stopBtn.disabled = true;
            rateIn.addEventListener('input', () => rateLabel.textContent = rateIn.value);
            volIn.addEventListener('input', () => volLabel.textContent = volIn.value);
            invoke(Channels.CHANNELS.TTS.VOICES).then((r) => {
                for (const v of r.voices)
                    voiceSel.appendChild(h('option', { value: v }, v));
            }).catch(() => { S.set(status, 'error', T('语音引擎检测失败')); });
            /* 【页面生命周期】朗读这一块原来还是裸 App.onCleanup，
             * 是全项目迁移到统一接入后唯一漏下的一处。doStop(true) 与 onEnter
             * 的动作不变，只换注册方式（模块缺失时是空壳，但两者仍会执行）。 */
            const lcSpeak = window.registerPageLifecycle
                ? window.registerPageLifecycle('text-speak', {
                    onLeave() { doStop(true); },
                    onEnter() {
                        try {
                            if (S.get(status) === 'left')
                                S.clear(status);
                        }
                        catch (e) { }
                    },
                })
                : null;
            if (!lcSpeak)
                window.App.onCleanup(() => { doStop(true); });
            if (!lcSpeak && window.App.onEnter)
                window.App.onEnter(() => {
                    try {
                        if (S.get(status) === 'left')
                            S.clear(status);
                    }
                    catch (e) { }
                });
            async function speak() {
                const text = ta.value.trim();
                if (!text)
                    return toast(T('请输入文本'), 'warn');
                if (text.length > 5000)
                    return toast(T('文本过长（>5000 字），请分段朗读'), 'warn');
                const runToken = ++speakSeq;
                speakBtn.disabled = true;
                stopBtn.disabled = false;
                S.set(status, 'running', T('朗读中…'));
                /* 同一页面同时最多一个订阅：重开朗读先退掉上一条（否则两条监听器都认领同一批事件） */
                dropSub();
                /* job:stream 是全局通道：别的任务（下载/媒体转换/卸载）结束时也会广播 {done:true}，
                   不加过滤会把正在进行的朗读误判成「已结束」。主进程 tts 任务 id 以 'tts' 开头，
                   JobPrefix.subscribe 内部按前缀认领；这里只同步 jobId（job:kill 要传它）。 */
                unsub = window.JobPrefix.subscribe('tts', (d) => {
                    try {
                        /* 【在事件里认领 jobId】首条事件往往比 invoke 返回更早到，
                         * 不认领的话那段时间点「停止」没有对象可杀。 */
                        if (!jobId)
                            jobId = d.id;
                        if (d.id !== jobId)
                            return;
                        const j = JSON.parse(d.data);
                        if (j.done) {
                            jobId = null;
                            dropSub();
                            /* 已过期：界面属于下一趟（或已被停止/离开复位），不改 */
                            if (runToken !== speakSeq)
                                return;
                            resetUi();
                            S.set(status, 'done', T('✓ 朗读结束'));
                        }
                    }
                    catch (e) { }
                });
                try {
                    const r = await invoke(Channels.CHANNELS.TTS.SPEAK, { text, voice: voiceSel.value, rate: +rateIn.value, volume: +volIn.value });
                    if (runToken !== speakSeq) {
                        /* 已停止/已离开：把刚建出来的任务杀掉，不留后台朗读 */
                        if (r && r.id)
                            invoke(Channels.CHANNELS.JOB.KILL, r.id).catch(() => { });
                        return;
                    }
                    jobId = r.id;
                }
                catch (e) {
                    // 原来这里没有 catch：tts:speak 失败时函数直接抛出，
                    // speakBtn 永久 disabled、stopBtn 永久可用，只能切页才能恢复。
                    if (runToken !== speakSeq)
                        return;
                    jobId = null;
                    dropSub();
                    resetUi();
                    status.innerHTML = '<span class="status-err">✗ ' + escapeHtml(window.api.errText(e)) + '</span>';
                    S.set(status, 'error');
                }
            }
            page.appendChild(div('card', div('card-title', T('文本')), ta, div('form-row', h('span', { class: 'form-label' }, T('音色')), voiceSel, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('语速')), rateIn, rateLabel, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('音量')), volIn, volLabel), div('form-row', speakBtn, ' ', stopBtn, btn(T('导出 WAV'), 'btn-sm btn-secondary', async () => {
                if (wavBusy)
                    return;
                const text = ta.value.trim();
                if (!text)
                    return toast(T('请输入文本'), 'warn');
                /* 与“朗读”同一个上限：否则 5 万字一次性合成会生成几百 MB 的
                 * WAV，主进程读入内存再原子替换，直接把应用拖死。 */
                if (text.length > 5000)
                    return toast(T('文本过长（>5000 字），请分段导出'), 'warn');
                wavBusy = true;
                try {
                    let p;
                    try {
                        p = await invoke(Channels.CHANNELS.DIALOG.SAVE, { defaultPath: 'speech.wav', filters: [{ name: 'WAV', extensions: ['wav'] }] });
                    }
                    catch (e) {
                        if (status.isConnected)
                            toast(T('打开保存框失败：') + String((e && e.message) || e), 'error');
                        return;
                    }
                    if (!p || page.isConnected === false)
                        return;
                    S.set(status, 'running', T('导出中…'));
                    try {
                        await invoke(Channels.CHANNELS.TTS.WAV, { text, out: p, voice: voiceSel.value, rate: +rateIn.value, volume: +volIn.value });
                        if (page.isConnected === false)
                            return;
                        S.set(status, 'done', T('✓ 已导出：') + p);
                        toast(T('导出完成'), 'success');
                    }
                    catch (e) {
                        if (page.isConnected === false)
                            return;
                        S.set(status, 'error', '✗ ' + window.api.errText(e));
                        toast(window.api.errText(e), 'error');
                    }
                }
                finally {
                    wavBusy = false;
                }
            }, 'save'), status), div('field-hint', T('使用 Windows 内置语音（设置 → 时间和语言 → 语音 可安装更多音色，如中文 Huihui）'))));
        }
    });
})();
