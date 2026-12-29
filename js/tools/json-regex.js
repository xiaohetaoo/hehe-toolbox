/* 模块：开发调试 —— JSON 格式化 / 正则测试 */
(function () {
    const { register } = window.Registry;
    const { div, btn, toast, copyText } = window.ui;
    /* ---------- JSON 格式化（含 JSON↔YAML/TOML 与 JSONPath） ---------- */
    const T = (zh, vars) => (typeof TT === 'function' ? TT('jsonregex', zh, vars) : zh);
    register({ i18n: true,
        id: 'json-format', name: 'JSON 格式化', nameEn: 'JSON Formatter', module: 'dev', icon: 'code',
        desc: 'JSON 格式化/校验、JSON↔YAML/TOML 互转、树形展开与 JSONPath 查询', descEn: 'Format and validate JSON, convert JSON↔YAML/TOML, browse a tree and test JSONPath',
        keywords: ['json', 'yaml', 'toml', 'jsonpath', '格式化', '校验', '美化', '转换'],
        render(page) {
            const ta = h('textarea', { class: 'pane-ta', placeholder: T('粘贴 JSON / YAML / TOML 字符串…'), style: { minHeight: '220px' } });
            const out = h('textarea', { class: 'pane-ta readonly', readonly: true, style: { minHeight: '220px' } });
            const indentSel = h('select', { class: 'select input-sm' }, h('option', { value: '2' }, T('2 空格')), h('option', { value: '4' }, T('4 空格')), h('option', { value: '\t' }, 'Tab'));
            const inFmtSel = h('select', { class: 'select input-sm', title: T('输入格式') }, h('option', { value: 'json' }, T('输入：JSON')), h('option', { value: 'yaml' }, T('输入：YAML')), h('option', { value: 'toml' }, T('输入：TOML')));
            const outFmtSel = h('select', { class: 'select input-sm', title: T('输出格式') }, h('option', { value: 'json' }, T('输出：JSON')), h('option', { value: 'yaml' }, T('输出：YAML')), h('option', { value: 'toml' }, T('输出：TOML')));
            const sortChk = h('input', { type: 'checkbox', class: 'checkbox' });
            const status = h('span', { class: 'field-hint' }, '');
            let lastValid = null;
            /* 合法 JSON 文档可以就是 null：用独立标志区分「解析过 null」与「从来没解析成功」。 */
            let hasValid = false;
            const fmtName = (f) => (f === 'yaml' ? 'YAML' : f === 'toml' ? 'TOML' : 'JSON');
            function parseInput(text, fmt) {
                if (fmt === 'yaml') {
                    if (!window.YamlCodec)
                        throw new Error(T('YAML 解析模块未加载'));
                    return window.YamlCodec.parse(text);
                }
                if (fmt === 'toml') {
                    if (!window.TomlCodec)
                        throw new Error(T('TOML 解析模块未加载'));
                    return window.TomlCodec.parse(text);
                }
                return JSON.parse(text);
            }
            function stringifyOutput(obj, fmt) {
                if (fmt === 'yaml') {
                    if (!window.YamlCodec)
                        throw new Error(T('YAML 序列化模块未加载'));
                    return window.YamlCodec.stringify(obj, indentSel.value === '\t' ? 2 : parseInt(indentSel.value));
                }
                if (fmt === 'toml') {
                    if (!window.TomlCodec)
                        throw new Error(T('TOML 序列化模块未加载'));
                    return window.TomlCodec.stringify(obj);
                }
                return JSON.stringify(obj, null, indentSel.value === '\t' ? '\t' : parseInt(indentSel.value));
            }
            function sortKey(v) {
                if (Array.isArray(v))
                    return v.map((x) => sortKey(x));
                if (v && typeof v === 'object') {
                    return Object.fromEntries(Object.keys(v).sort().map(k => [k, sortKey(v[k])]));
                }
                return v;
            }
            function fire() {
                const text = ta.value.trim();
                status.textContent = '';
                status.style.color = '';
                if (!text) {
                    out.value = '';
                    treeBox.innerHTML = '';
                    treeCard.style.display = 'none';
                    lastValid = null;
                    hasValid = false;
                    queryResults();
                    return;
                }
                try {
                    let obj = parseInput(text, inFmtSel.value);
                    lastValid = obj;
                    hasValid = true;
                    if (sortChk.checked)
                        obj = sortKey(obj);
                    try {
                        out.value = stringifyOutput(obj, outFmtSel.value);
                    }
                    catch (convErr) {
                        out.value = '';
                        status.textContent = T('✓ 解析通过，但无法转为 ') + fmtName(outFmtSel.value) + '：' + window.api.errText(convErr);
                        status.style.color = 'var(--warning-text)';
                        drawTree(obj);
                        queryResults();
                        return;
                    }
                    let desc;
                    if (obj === null)
                        desc = 'null';
                    else if (Array.isArray(obj))
                        desc = obj.length + T(' 个元素');
                    else if (typeof obj === 'object')
                        desc = Object.keys(obj).length + T(' 个顶层键');
                    else
                        desc = T('标量');
                    status.textContent = T('✓ 校验通过 · ') + desc + ' · ' + fmtName(inFmtSel.value) + ' → ' + fmtName(outFmtSel.value);
                    status.style.color = 'var(--success-text)';
                    drawTree(obj);
                    queryResults();
                }
                catch (e) {
                    out.value = '';
                    lastValid = null;
                    hasValid = false;
                    status.textContent = '✗ ' + fmtName(inFmtSel.value) + T(' 有误：') + window.api.errText(e);
                    status.style.color = 'var(--danger-text)';
                    treeBox.innerHTML = '';
                    treeCard.style.display = 'none';
                    queryResults();
                }
            }
            const treeBox = div('');
            function drawTree(obj) {
                treeBox.innerHTML = '';
                const root = buildTreeNode('root', obj, true);
                treeBox.appendChild(root);
                treeCard.style.display = '';
            }
            function buildTreeNode(key, value, isRoot) {
                const node = div('tree-node');
                node.style.marginLeft = isRoot ? '0' : '18px';
                const isObj = value && typeof value === 'object';
                const row = div('form-row');
                row.style.marginBottom = '2px';
                const typeTag = Array.isArray(value) ? 'array' : typeof value === 'object' && value ? 'object' : typeof value;
                const colors = { object: 'tag-blue', array: 'tag-green', string: 'tag-orange', number: 'tag-gray', boolean: 'tag-red', null: 'tag-gray' };
                if (!colors[typeTag])
                    colors[typeTag] = 'tag-gray';
                if (isObj) {
                    const arrow = h('span', { style: { cursor: 'pointer', color: 'var(--primary-text)', display: 'inline-flex', width: '16px' } }, '▾');
                    row.appendChild(arrow);
                    row.appendChild(h('span', { class: 'mono', style: { color: 'var(--primary-text)' } }, key));
                    row.appendChild(h('span', { class: `tag ${colors[typeTag]}`, style: { marginLeft: '8px' } }, typeTag === 'object' ? `{${Object.keys(value).length}}` : `[${value.length}]`));
                    const children = div('');
                    for (const [k, v] of Object.entries(value))
                        children.appendChild(buildTreeNode(k, v));
                    /* JSON 树全靠点这个小三角折叠/展开。键盘用户连"这个节点下面有什么"
                     * 都看不到，更别说展开。补成可聚焦 + 回车/空格切换。
                     * 读屏名称要带上键名，否则一串"折叠"分不清是哪个节点。 */
                    if (window.ui.makeButtonLike)
                        window.ui.makeButtonLike(arrow, T('展开或折叠 ') + key);
                    arrow.addEventListener('click', () => {
                        const collapsed = children.style.display === 'none';
                        children.style.display = collapsed ? '' : 'none';
                        arrow.textContent = collapsed ? '▾' : '▸';
                        arrow.setAttribute('aria-expanded', collapsed ? 'true' : 'false');
                    });
                    arrow.setAttribute('aria-expanded', 'true');
                    node.appendChild(row);
                    node.appendChild(children);
                }
                else {
                    row.appendChild(h('span', { style: { display: 'inline-flex', width: '16px' } }));
                    row.appendChild(h('span', { class: 'mono', style: { color: 'var(--primary-text)' } }, key));
                    row.appendChild(h('span', { class: 'mono', style: { marginLeft: '10px', color: typeTag === 'string' ? 'var(--success-text)' : 'var(--warning-text)', userSelect: 'text' } }, typeTag === 'string' ? `"${value}"` : String(value)));
                    row.appendChild(h('span', { class: `tag ${colors[typeTag]}`, style: { marginLeft: '8px' } }, typeTag));
                    node.appendChild(row);
                }
                return node;
            }
            const pathIn = h('input', { class: 'input mono', value: '$', placeholder: T('例如 $.tools[*] 或 $..name'), style: { flex: '1' } });
            const pathOut = h('textarea', { class: 'pane-ta readonly', readonly: true, placeholder: T('查询命中结果（JSON 数组）…'), style: { minHeight: '90px' } });
            const pathStatus = h('span', { class: 'field-hint' }, '');
            ta.addEventListener('input', window.ui.debounce(fire, 300));
            indentSel.addEventListener('change', fire);
            sortChk.addEventListener('change', fire);
            inFmtSel.addEventListener('change', fire);
            outFmtSel.addEventListener('change', fire);
            pathIn.addEventListener('input', window.ui.debounce(() => queryResults(), 300));
            page.appendChild(div('card', div('card-title', T('输入'), status), div('form-row', h('span', { class: 'form-label' }, T('格式')), inFmtSel, h('span', { class: 'field-hint' }, '→'), outFmtSel, h('span', { class: 'form-label' }, T('缩进')), indentSel, h('label', { class: 'field-hint' }, sortChk, T(' 键名排序'))), ta, div('form-row', btn(T('格式化 / 转换'), 'btn-sm btn-primary', fire), btn(T('压缩为 JSON'), 'btn-sm btn-secondary', () => {
                /* 压缩失败时不能留着上一次的压缩结果：toast 只闪一下，
                 * 结果框看起来仍像“这次压缩出来的”，复制按钮会复制旧内容。 */
                try {
                    const obj = parseInput(ta.value.trim(), inFmtSel.value);
                    outFmtSel.value = 'json';
                    const min = JSON.stringify(obj);
                    if (min === undefined)
                        throw new Error(T('该值无法压缩为 JSON'));
                    out.value = min;
                    /* 压缩按钮把输出格式切成了 JSON，状态行必须跟着更新；否则上面还写着
                     * 「JSON → YAML」之类的转换结果，和下面实际的压缩 JSON 自相矛盾。 */
                    status.textContent = T('✓ 已压缩为 JSON');
                    status.style.color = 'var(--success-text)';
                }
                catch (e) {
                    out.value = '';
                    status.textContent = '✗ ' + window.api.errText(e);
                    status.style.color = 'var(--danger-text)';
                    toast(T('解析有误：') + window.api.errText(e), 'error');
                }
            }), btn(T('示例'), 'btn-sm btn-text', () => {
                inFmtSel.value = 'json';
                outFmtSel.value = 'json';
                ta.value = T('{"name":"核核工具箱","version":"1.0.0","tools":["base64","json"],"config":{"theme":"blue","count":66}}');
                fire();
            }))));
            page.appendChild(div('card', div('card-title', T('转换 / 格式化结果')), out, div('form-row', btn(T('复制结果'), 'btn-sm btn-secondary', () => copyText(out.value)))));
            const pathCard = div('card', div('card-title', T('JSONPath 测试'), pathStatus), div('form-row', pathIn, btn(T('查询'), 'btn-sm btn-secondary', () => queryResults())), pathOut);
            page.appendChild(pathCard);
            const treeCard = div('card', div('card-title', T('树形查看')), treeBox);
            /* 还没解析出结构时不要留一张只有标题的空卡片 —— 页面刚打开就是这个状态 */
            treeCard.style.display = 'none';
            page.appendChild(treeCard);
            window.PasteDrop.attach(page, {
                toolId: 'json-format', accept: ['json', 'yaml', 'yml', 'toml', 'txt'], single: true,
                onFiles(entries) {
                    const e = entries[0];
                    const ext = (e.name.split('.').pop() || '').toLowerCase();
                    inFmtSel.value = (ext === 'yaml' || ext === 'yml') ? 'yaml' : ext === 'toml' ? 'toml' : 'json';
                    ta.value = e.text;
                    fire();
                }
            });
            function queryResults() {
                if (!pathOut)
                    return;
                pathStatus.textContent = '';
                pathStatus.style.color = '';
                if (!hasValid) {
                    pathOut.value = '';
                    return;
                }
                const expr = pathIn.value.trim();
                if (!expr) {
                    pathOut.value = '';
                    return;
                }
                if (!window.JsonPath) {
                    pathStatus.textContent = T('JSONPath 模块未加载');
                    pathStatus.style.color = 'var(--danger-text)';
                    pathOut.value = '';
                    return;
                }
                try {
                    const hits = window.JsonPath.query(lastValid, expr);
                    pathOut.value = JSON.stringify(hits, null, 2);
                    pathStatus.textContent = T('✓ 命中 ') + hits.length + T(' 项');
                    pathStatus.style.color = 'var(--success-text)';
                }
                catch (e) {
                    pathOut.value = '';
                    pathStatus.textContent = '✗ ' + window.api.errText(e);
                    pathStatus.style.color = 'var(--danger-text)';
                }
            }
        }
    });
    /* ---------- 正则测试 ---------- */
    register({ i18n: true,
        id: 'regex-test', name: '正则测试', nameEn: 'Regex Test', module: 'dev', icon: 'regex',
        desc: '正则匹配测试、分组提取、批量替换、常用模板', descEn: 'Test regular expressions with highlighting and captured groups',
        keywords: ['正则', 'regex', 'regexp', '匹配', '替换'],
        render(page) {
            const patternIn = h('input', { class: 'input mono', placeholder: T('输入正则表达式'), value: '', style: { flex: '1' } });
            const flagsIn = h('input', { class: 'input mono', value: 'g', style: { width: '70px' }, title: T('标志位') });
            const testTa = h('textarea', { class: 'pane-ta', placeholder: T('输入测试文本…'), style: { minHeight: '150px' } });
            const matchOut = h('textarea', { class: 'pane-ta readonly', readonly: true, placeholder: T('匹配结果…'), style: { minHeight: '120px' } });
            const replaceIn = h('input', { class: 'input mono', placeholder: T('替换为（支持 $1 $2 分组引用），留空则仅测试'), style: { flex: '1' } });
            const replOut = h('textarea', { class: 'pane-ta readonly', readonly: true, placeholder: T('替换结果…'), style: { minHeight: '80px' } });
            const status = h('span', { class: 'field-hint' }, '');
            const syntaxHint = div('field-hint regex-syntax');
            function checkSyntax() {
                const p = patternIn.value;
                const f = flagsIn.value;
                syntaxHint.className = 'field-hint regex-syntax';
                if (!p) {
                    syntaxHint.textContent = T('输入表达式后会即时预检语法；点下方模板可快速填入');
                    return;
                }
                if (!/^[dgimsuvy]*$/.test(f) || new Set(f).size !== f.length) {
                    syntaxHint.textContent = T('标志位只能包含 g i m s u y d v，且不能重复');
                    syntaxHint.classList.add('err');
                    return;
                }
                try {
                    new RegExp(p, f);
                    const warns = (window.RegexWorker && window.RegexWorker.audit) ? window.RegexWorker.audit(p) : [];
                    if (warns.length) {
                        syntaxHint.textContent = T('语法有效，但检测到回溯风险');
                        syntaxHint.classList.add('warn');
                    }
                    else {
                        syntaxHint.textContent = T('✓ 语法有效');
                        syntaxHint.classList.add('ok');
                    }
                }
                catch (e) {
                    syntaxHint.textContent = T('语法错误：{err}。请检查括号/方括号是否配对、反斜杠转义是否完整', { err: String(e.message || e) });
                    syntaxHint.classList.add('err');
                }
            }
            const TEMPLATES = {
                '邮箱': '[\\w.-]+@[\\w-]+(\\.[\\w-]+)+',
                '手机号': '1[3-9]\\d{9}',
                'URL': 'https?://[^\\s]+',
                'IPv4': '\\b(?:(?:25[0-5]|2[0-4]\\d|[01]?\\d?\\d)\\.){3}(?:25[0-5]|2[0-4]\\d|[01]?\\d?\\d)\\b',
                '日期': '\\d{4}-\\d{2}-\\d{2}',
                '中文': '[\\u4e00-\\u9fff]+',
                'HTML 标签': '<[^>]+>',
                '空白行': '^\\s*$\\n?'
            };
            const TEMPLATE_LABELS = { '邮箱': T('邮箱'), '手机号': T('手机号'), 'URL': T('URL'), 'IPv4': T('IPv4'), '日期': T('日期'), '中文': T('中文'), 'HTML 标签': T('HTML 标签'), '空白行': T('空白行') };
            /* 【必须有规模上限】这个页面的输入完全由用户控制，而 fire() 是同步跑在
             * 渲染线程上的：一份 1MB 的日志配一个再普通不过的正则（\w+、\S+）就能
             * 得到几十万个匹配，每个还要 slice(1) 建分组数组、再拼成几十万行写进
             * textarea —— 界面会整段冻住，连窗口都拖不动，而用户只是粘了份日志。
             *
             * 另一类卡死是回溯爆炸（(a+)+$ 对三十个字符就能跑几十秒）。同步正则
             * 一旦开始就无法中断，只能在 Worker 里跑 + 超时 terminate —— CSP 其实
             * 已经放开了 worker-src blob:，但那是一整块改造，记在 docs 的
             * 「发现但未修」里。这里先把「规模」这条最容易撞上的路掐掉。 */
            const MAX_TEXT = 200000;
            const MAX_MATCHES = 5000;
            /* 【替换结果只覆盖前 20 万字符，必须写出来】
             * 文本被截断时，replOut 里是「前 20 万字符处理后的结果、后面全丢」。
             * 匹配结果那边有 note 提示，替换结果却什么都没有 —— 用户把这块
             * 复制去覆盖原文件，后半段内容就没了。 */
            const truncHint = div('field-hint', '');
            /* 【每次 fire 一个序号：晚到的 worker 结果不能盖掉新的】
             * 匹配跑在 Worker 里（最长 3 秒），而输入是 debounce 300ms 连续触发的。
             * 用户改了表达式/文本之后，上一轮的 promise 仍会 resolve —— 没有序号时
             * 它会把旧正则的匹配写进「匹配结果」，而输入框里已经是新正则，用户
             * 据此判断"新正则匹配到了这些"，结论直接是错的（还会把状态行改回旧结论）。
             * 这是本项目统一约定：凡异步回写界面都要先比序号。 */
            let runSeq = 0;
            function resultNotes(fullText, result) {
                const notes = [];
                if (fullText.length > MAX_TEXT) {
                    notes.push(T('文本过长，只测了前 {v0} 个字符', { v0: MAX_TEXT.toLocaleString() }));
                }
                if (result.truncated)
                    notes.push(T('匹配超过 {v0} 处，只列前 {v1} 处', { v0: MAX_MATCHES, v1: MAX_MATCHES }));
                return notes.length ? '（' + notes.join('；') + '）' : '';
            }
            function formatMatches(matches) {
                return matches.map((m, i) => {
                    const groups = (m.groups || [])
                        .map((g, gi) => (g != null ? T('  组{v0}: {v1}', { v0: gi + 1, v1: g }) : '')).join('');
                    return `[${i}] "${m.s}" @${m.i}${groups ? '\n' + groups : ''}`;
                }).join('\n');
            }
            function runReplacePreview(text, flags, token, matches) {
                if (!replaceIn.value || !matches.length)
                    return;
                const RW = window.RegexWorker;
                if (RW && typeof RW.replace === 'function') {
                    RW.replace(patternIn.value, flags, text, replaceIn.value, { timeoutMs: 3000 }).then((rr) => {
                        if (token !== runSeq)
                            return;
                        if (rr.timeout) {
                            replOut.value = '';
                            status.textContent = T('替换已中止：这个正则会灾难性回溯');
                            status.style.color = 'var(--warning-text)';
                        }
                        else if (!rr.ok) {
                            replOut.value = '';
                            status.textContent = T('替换失败：') + (rr.err || T('未知错误'));
                            status.style.color = 'var(--danger-text)';
                        }
                        else
                            replOut.value = rr.text || '';
                    });
                    return;
                }
                try {
                    replOut.value = text.replace(new RegExp(patternIn.value, flags), replaceIn.value);
                }
                catch (e) {
                    replOut.value = '';
                    status.textContent = T('替换失败：') + window.api.errText(e);
                    status.style.color = 'var(--danger-text)';
                }
            }
            function fire() {
                checkSyntax();
                const token = ++runSeq;
                status.textContent = '';
                status.style.color = '';
                matchOut.value = '';
                replOut.value = '';
                truncHint.textContent = '';
                if (!patternIn.value)
                    return;
                /* 【两类卡死，两道防线】**
                 * ① 文本太大：MAX_TEXT 挡住（20 万字符够用，再多也没人看得过来）
                 * ② 回溯爆炸：(a+)+$ 对 31 个字符实测要跑 73.8 秒，而同步正则**无法中断**。
                 *    所以匹配放到 Worker 里跑，超时 3 秒就 terminate。
                 *    静态体检（RegexWorker.audit）在输入时就给预警，不用等超时。
                 *
                 * 这两条是独立的：长度上限对 30 个字符的输入毫无作用。 */
                const fullText = testTa.value;
                const text = fullText.length > MAX_TEXT ? fullText.slice(0, MAX_TEXT) : fullText;
                const flags = flagsIn.value.includes('g') ? flagsIn.value : flagsIn.value + 'g';
                /* 静态体检：形态上就可疑的先记下来，结果里一并提示 */
                const warns = (window.RegexWorker && window.RegexWorker.audit)
                    ? window.RegexWorker.audit(patternIn.value) : [];
                const finishWith = (result) => {
                    if (token !== runSeq)
                        return; // 过期一轮：输入已变，旧结果一律丢弃
                    const note = resultNotes(fullText, result);
                    truncHint.textContent = fullText.length > MAX_TEXT
                        ? T('只处理了前 {v0} 个字符：替换结果不包含后面的内容，不要直接拿它覆盖原文件。', { v0: MAX_TEXT.toLocaleString() })
                        : '';
                    if (result.timeout) {
                        status.textContent = T('已中止：这个正则会灾难性回溯');
                        status.style.color = 'var(--warning-text)';
                        matchOut.value = result.err + '\n\n'
                            + T('建议：去掉嵌套量词（(a+)+ → (a+)），')
                            + T('或给「或」的分支消除公共前缀（(a|ab)+ → a(b?)+）。');
                        return;
                    }
                    if (!result.ok) {
                        status.textContent = T('正则无效：') + (result.err || T('正则无效'));
                        status.style.color = 'var(--danger-text)';
                        return;
                    }
                    const matches = result.matches || [];
                    runReplacePreview(text, flags, token, matches);
                    const warnTail = warns.length ? T('　注意：这个形态有回溯风险') : '';
                    if (!matches.length) {
                        status.textContent = T('无匹配') + note + warnTail;
                        status.style.color = warns.length ? 'var(--warning-text)' : '';
                        return;
                    }
                    status.textContent = T('匹配 {v0} 处', { v0: matches.length }) + note + warnTail;
                    status.style.color = warns.length ? 'var(--warning-text)' : 'var(--success-text)';
                    matchOut.value = formatMatches(matches);
                };
                if (!window.RegexWorker) {
                    /* 模块没加载：退回同步执行 —— 没有超时保护，但没有它更糟（功能全废）。 */
                    try {
                        const re = new RegExp(patternIn.value, flags);
                        const ms = [];
                        for (const m of text.matchAll(re)) {
                            if (ms.length >= MAX_MATCHES)
                                break;
                            ms.push({ i: m.index, s: m[0], groups: m.slice(1) });
                        }
                        finishWith({ ok: true, matches: ms, truncated: ms.length >= MAX_MATCHES, timeout: false });
                    }
                    catch (e) {
                        finishWith({ ok: false, matches: [], err: String(e.message || e) });
                    }
                    return;
                }
                status.textContent = T('匹配中…');
                window.RegexWorker.run(patternIn.value, flags, text, {
                    max: MAX_MATCHES, timeoutMs: 3000,
                }).then(finishWith);
            }
            const tplRow = div('form-row', h('span', { class: 'form-label' }, T('模板')), ...Object.entries(TEMPLATES).map(([n, p]) => btn(TEMPLATE_LABELS[n] || n, 'btn-sm btn-secondary', () => { patternIn.value = p; fire(); })));
            page.appendChild(div('card', div('card-title', T('表达式'), status), div('form-row', patternIn, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, '/'), flagsIn), syntaxHint, tplRow));
            page.appendChild(div('card', div('card-title', T('测试文本')), testTa));
            page.appendChild(div('card', div('card-title', T('匹配结果')), matchOut, div('form-row', h('span', { class: 'form-label' }, T('替换')), replaceIn)));
            page.appendChild(div('card', div('card-title', T('替换结果')), replOut, truncHint, div('form-row', btn(T('复制替换结果'), 'btn-sm btn-secondary', () => copyText(replOut.value)))));
            window.PasteDrop.attach(page, {
                toolId: 'regex-test', accept: ['txt', 'log', 'json', 'csv', 'md', 'html', 'js', 'ts', 'css', 'xml', 'yaml', 'yml', 'ini', 'conf'], single: true,
                onFiles(entries) { testTa.value = entries[0].text; fire(); }
            });
            /* 语法预检在每次输入时立即给出，不用等 300ms 的匹配 Worker */
            [patternIn, flagsIn].forEach(el => el.addEventListener('input', checkSyntax));
            [patternIn, flagsIn, testTa, replaceIn].forEach(el => el.addEventListener('input', window.ui.debounce(fire, 300)));
            checkSyntax();
            fire();
        }
    });
})();
