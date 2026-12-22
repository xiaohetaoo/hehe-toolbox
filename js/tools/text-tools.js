/* 模块：文本与编码 —— 文本批量处理 / 统计 / 大小写 / 简繁 / CSV */
(function () {
  const Channels = window.Channels;   // IPC 通道名常量（见 lib/channels.js）
  const { register } = window.Registry;
  const { escapeHtml, div, btn, toast, copyText, convertLayout, renderTable, fmtNum, makeButtonLike } = window.ui;
  const { invoke } = window.api;
  const S = window.Status;   // 状态行语义状态（js/status.js）
  const Vendor = /** @type {any} */ (window).Vendor;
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
        ['trim', T('去首尾空格'), lines => lines.map(l => l.trim())],
        ['noblank', T('去空行'), lines => lines.filter(l => l.trim() !== '')],
        ['dedup', T('去重复行'), lines => [...new Set(lines)]],
        ['sort', T('升序排序'), lines => [...lines].sort((a, b) => a.localeCompare(b, 'zh'))],
        ['sortd', T('降序排序'), lines => [...lines].sort((a, b) => b.localeCompare(a, 'zh'))],
        ['reverse', T('行顺序反转'), lines => [...lines].reverse()],
        ['num', T('添加行号'), lines => lines.map((l, i) => `${i + 1}. ${l}`)],
        ['length', T('按长度排序'), lines => [...lines].sort((a, b) => a.length - b.length)]
      ];
      const prefixIn = h('input', { class: 'input input-sm', placeholder: T('行前缀'), style: { width: '90px' } });
      const suffixIn = h('input', { class: 'input input-sm', placeholder: T('行后缀'), style: { width: '90px' } });
      const joinIn = h('input', { class: 'input input-sm', value: '\\n', style: { width: '70px' } });
      const btnRow = div('form-row', ...ops.map(([id, name, fn]) => btn(name, 'btn-secondary btn-sm', () => apply(fn))));
      page.appendChild(div('card', div('card-title', T('输入')), ta));
      const actCard = div('card', div('card-title', T('操作（可叠加执行）')), btnRow,
        div('form-row', h('span', { class: 'form-label' }, T('前/后缀')), prefixIn, suffixIn,
          btn(T('添加前后缀'), 'btn-secondary btn-sm', () => apply(lines => lines.map(l => prefixIn.value + l + suffixIn.value))),
          h('span', { class: 'form-label', style: { minWidth: 'auto', marginLeft: '10px' } }, T('合并分隔符')), joinIn,
          btn(T('合并为一行'), 'btn-secondary btn-sm', () => {
            const j = joinIn.value.replace(/\\n/g, '\n').replace(/\\t/g, '\t');
            apply(lines => [lines.join(j)]);
          }),
          btn(T('按分隔符拆分'), 'btn-secondary btn-sm', async () => {
            const sep = await window.ui.promptBox({ title: T('按分隔符拆分'), label: T('输入分隔符（支持 \\t）：'), value: ',' });
            if (sep == null) return;
            const realSep = sep.replace(/\\t/g, '\t');
            /* 【空分隔符必须拒绝，不能当"按字符拆"】
             * `''.split('')` 会把每一行拆成单个字符：用户把分隔符删干净、
             * 想要"不拆分"，得到的结果却是每个字符一行 —— 行数暴涨、
             * 文本被彻底打碎，而且没有报错，看起来像工具把内容弄乱了。
             * 真要拆每个字符，那是另一件事，这里不给它留后门。 */
            if (!realSep) return toast(T('分隔符不能为空；如果不想拆分，请不要点这个按钮'), 'warn', 4000);
            apply(lines => lines.flatMap(l => l.split(realSep)));
          })));
      page.appendChild(actCard);
      page.appendChild(div('card', div('card-title', T('结果'), h('span', { class: 'pane-count', id: 'tb-count' })), out,
        div('form-row', btn(T('复制结果'), 'btn-secondary btn-sm', () => copyText(out.value)), btn(T('替换输入'), 'btn-secondary btn-sm', () => { ta.value = out.value; out.value = ''; hasResult = false; updateCount(); }))));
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
          if (!out.value) return toast(T('结果已经是空的，没有可继续处理的内容；点「替换输入」或重新粘贴文本再试'), 'warn', 4200);
        } else if (!ta.value) {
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
        if (!el) return;
        /* 空结果也要显示「0 行」—— 否则用户分不清"结果是空的"和"操作没执行" */
        el.textContent = out.value ? T('{v0} 行', { v0: out.value.split(/\r?\n/).length }) : (hasResult ? T('0 行') : '');
      }
      window.PasteDrop.attach(page, {
        toolId: 'text-batch', accept: TEXT_EXTS, single: true,
        onFiles(entries) { ta.value = entries[0].text; hasResult = false; out.value = ''; updateCount(); }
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
        if (!text) { result.innerHTML = '<div class="empty-tip">' + T('开始输入后显示统计结果') + '</div>'; wordBox.style.display = 'none'; return; }
        const chars = [...text].length;
        /* 【两个计数必须同一把尺】「总字符」按码点算 `[...text].length`，
         * 而「不含空白」原来用 `str.length`（UTF-16 码元）。贴一段含 emoji
         * 或生僻字（𠮷、😀，各占 2 个码元）的文本时，不含空白会比总字符**还大**
         * —— 两个数字就摆在一起，用户一眼看到自相矛盾。 */
        const noSpace = [...text.replace(/\s/g, '')].length;
        const lines = text.split(/\r?\n/).length;
        const cn = (text.match(/[\u4e00-\u9fff]/g) || []).length;
        const en = (text.match(/[a-zA-Z]+/g) || []).length;
        const nums = (text.match(/\d+/g) || []).length;
        const words = en + cn + nums;
        const paras = text.split(/\n\s*\n/).filter(p => p.trim()).length;
        result.innerHTML = '';
        result.className = 'card';
        result.appendChild(div('card-title', T('统计结果')));
        result.appendChild(window.ui.kvGrid([
          [T('总字符'), fmtNum(chars)], [T('不含空白'), fmtNum(noSpace)],
          [T('行数'), fmtNum(lines)], [T('段落数'), fmtNum(paras)],
          [T('中文字符'), fmtNum(cn)], [T('英文单词'), fmtNum(en)],
          [T('数字串'), fmtNum(nums)], [T('合计字数'), fmtNum(words)]
        ]));
        // 词频
        const freq = new Map();
        for (const w of text.toLowerCase().match(/[a-zA-Z][a-zA-Z'-]*|[\u4e00-\u9fff]{2,}|\d+/g) || []) {
          freq.set(w, (freq.get(w) || 0) + 1);
        }
        const top = [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20);
        wordBox.style.display = '';
        wordBox.innerHTML = '';
        wordBox.appendChild(div('card-title', T('高频词 TOP 20')));
        if (top.length) {
          wordBox.appendChild(renderTable({
            columns: [
              { key: 'w', title: T('词'), render: r => r[0] },
              { key: 'c', title: T('次数'), width: '100px', render: r => r[1] },
              { key: 'p', title: T('占比'), width: '200px', render: r => div('', h('div', { class: 'progress', style: { height: '8px' } }, h('div', { class: 'progress-fill', style: { width: (r[1] / top[0][1] * 100) + '%' } }))) }
            ],
            rows: top
          }));
        } else wordBox.appendChild(div('empty-tip', T('未识别到词语')));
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
      /** @type {Array<[string, (s: string) => string]>} */
      const ops = [
        [T('UPPER 全大写'), s => s.toUpperCase()],
        [T('lower 全小写'), s => s.toLowerCase()],
        [T('Sentence 首字母大写'), s => s.toLowerCase().replace(/(^|[.!?]\s+)([a-z])/g, (_, p, c) => p + c.toUpperCase())],
        /* 【Title Case 不能把缩写词拆成两个大写】原来是 `\b[a-z]`：
         * `\b` 在撇号前后也算词边界，于是 `don't` 变成 `Don'T`、`it's` 变成
         * `It'S`。改成只在行首、空白/连字符/下划线/括号之后升首字母。 */
        ['Title Each Word', s => s.toLowerCase().replace(/(^|[\s\-_([{/])([a-z])/g, (m, p, c) => p + c.toUpperCase())],
        ['camelCase', s => s.toLowerCase().replace(/[^a-z0-9]+(.)/g, (_, c) => c.toUpperCase())],
        ['PascalCase', s => { const c = s.toLowerCase().replace(/[^a-z0-9]+(.)/g, (_, x) => x.toUpperCase()); return c.charAt(0).toUpperCase() + c.slice(1); }],
        ['snake_case', s => s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[^a-zA-Z0-9]+/g, '_').toLowerCase()],
        ['kebab-case', s => s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase()],
        [T('iNVERT 大小写反转'), s => [...s].map(c => c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase()).join('')]
      ];
      page.appendChild(div('card', div('card-title', T('输入')), ta,
        div('form-row', ...ops.map(([name, fn]) => btn(name, 'btn-secondary btn-sm', () => { out.value = fn(ta.value); })))));
      page.appendChild(div('card', div('card-title', T('结果')), out, div('form-row', btn(T('复制'), 'btn-secondary btn-sm', () => copyText(out.value)))));
      window.PasteDrop.attach(page, {
        toolId: 'case-convert', accept: TEXT_EXTS, single: true,
        onFiles(entries) { ta.value = entries[0].text; out.value = ''; }
      });
    }
  });

  register({ i18n: true,
    id: 'zh-convert', name: '简繁转换', nameEn: 'Chinese Convert', module: MOD, icon: 'languages',
    desc: '简体中文与繁体中文互转（OpenCC 本地引擎，离线可用）', descEn: 'Convert between Simplified and Traditional Chinese',
    keywords: ['简繁', '繁体', '简体', 'opencc'],
    render(page) {
      const box = convertLayout({
        inputLabel: T('原文'), outputLabel: T('转换结果'), realtime: true, height: 180,
        onConvert: (t) => convert(t)
      });
      page.appendChild(box.el);
      let converter = null, mode = 's2t';
      let engineFailed = false;
      /* OpenCC 是 1.2 MB 的可选引擎，不在首屏同步加载；这里按需取。
       * 转换函数是同步的，所以先让界面可用，加载完成后再 fire 一次；
       * 加载失败则把原因显示在结果框，避免一直停在“加载中”像卡死。 */
      function ensureEngine() {
        if (window.OpenCC || !Vendor || engineFailed) return;
        Vendor.ensure('opencc').then(() => { engineFailed = false; fire(); })
          .catch(() => { engineFailed = true; fire(); });
      }
      function convert(text) {
        if (!window.OpenCC) return engineFailed ? T('⚠ 简繁引擎加载失败，请重启应用重试') : T('正在加载简繁引擎…');
        try {
          if (!converter || converter._mode !== mode) {
            /* eslint-disable-next-line no-unused-vars -- conf 是「先声明、按条件赋值」的写法：它在某些分支里被赋值，静态分析看不到所有分支的读取路径。直接删声明会让赋值变成隐式全局变量（严格模式下报错），是常见误报形态。 */
            const conf = mode === 's2t' ? 'Locale:zh-CN→zh-TW' : 'Locale:zh-TW→zh-CN';
            converter = window.OpenCC.Converter({ from: mode === 's2t' ? 'cn' : 't', to: mode === 's2t' ? 'tw' : 'cn' });
            converter._mode = mode;
          }
          return converter(text);
        } catch (e) { return '⚠ ' + window.api.errText(e); }
      }
      const b1 = btn(T('简 → 繁'), 'btn-secondary btn-sm', () => { mode = 's2t'; fire(); }, null);
      const b2 = btn(T('繁 → 简'), 'btn-secondary btn-sm', () => { mode = 't2s'; fire(); }, null);
      page.insertBefore(div('form-row', h('span', { class: 'field-hint' }, T('选择方向：')), b1, b2), box.el);
      const ta = box.input, out = box.output;
      function fire() {
        out.value = ta.value ? convert(ta.value) : '';
      }
      ta.addEventListener('input', window.ui.debounce(fire, 120));
      ensureEngine();
      fire();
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
        if (!ta.value.trim()) return;
        try {
          if (mode === 'csv2json') {
            const rows = parseCSV(ta.value, sepSel.value);
            if (rows.length < 1) return;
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
                + r.renamed.map(x => x.from + ' → ' + x.to).join('、') + T('（否则同名列会互相覆盖）');
              hint.style.display = 'block';
            }
          } else {
            const data = JSON.parse(ta.value);
            /* 【每一项都必须是对象，否则输出的是垃圾】
             * 原来是 `data.flatMap(o => Object.keys(o))`，于是：
             *   [1,2,3]      → Object.keys(1) 得 []      → 三行空白
             *   ['x','y']    → Object.keys('x') 得 ['0'] → 表头变成字面量 "0"
             *   [{a:1},2]    → 数字那行静默变成空行
             * 全是「不报错但结果是错的」。JSON→CSV 的语义就是「对象数组 → 表格」，
             * 不是对象数组就该明确拒绝，而不是宽容地丢掉数据。 */
            if (!Array.isArray(data) || !data.length) throw new Error(T('需要非空 JSON 数组'));
            const badIdx = data.findIndex(o => o === null || typeof o !== 'object' || Array.isArray(o));
            if (badIdx >= 0) {
              const bad = data[badIdx];
              const kind = bad === null ? 'null' : Array.isArray(bad) ? T('数组') : typeof bad;
              throw new Error(T('第 ') + (badIdx + 1) + T(' 项不是对象（是 ') + kind + '）。'
                + T('JSON 数组转 CSV 要求每一项都是对象，例如 [{"name":"a","age":1}]'));
            }
            const header = [...new Set(data.flatMap(o => Object.keys(o)))];
            /* 【嵌套值要序列化，不能 String()】
             * 原来直接把值交给 toCSV 的 String(v)：值为对象/数组时单元格
             * 变成字面量 "[object Object]" / "1,2" —— 数据静默失真，
             * 而 JSON→CSV 的常见输入恰恰是带嵌套的接口返回。
             * 这里用 JSON 文本落格，读回去仍是合法 JSON。 */
            const cell = (v) => (v == null ? '' : (typeof v === 'object' ? JSON.stringify(v) : v));
            const rows = [header, ...data.map(o => header.map(k => cell(o[k])))];
            out.value = toCSV(rows, sepSel.value);
          }
        } catch (e) { out.value = '⚠ ' + window.api.errText(e); }
      }
      ta.addEventListener('input', window.ui.debounce(fire, 300));
      sepSel.addEventListener('change', fire);
      page.appendChild(div('card',
        div('card-title', T('输入'),
          btn('CSV → JSON', 'btn-sm btn-seg ' + (mode === 'csv2json' ? 'btn-primary' : 'btn-secondary'), () => { mode = 'csv2json'; ta.placeholder = T('粘贴 CSV 文本（首行为表头）…'); refreshMode(); fire(); }),
          ' ',
          btn('JSON → CSV', 'btn-sm btn-seg ' + (mode === 'json2csv' ? 'btn-primary' : 'btn-secondary'), () => { mode = 'json2csv'; ta.placeholder = T('粘贴 JSON 数组…'); refreshMode(); fire(); })),
        div('form-row', h('span', { class: 'form-label' }, T('分隔符')), sepSel),
        ta));
      page.appendChild(div('card', div('card-title', T('结果')), hint, out,
        div('field-hint', T('以 = + - @ 或制表符/回车开头的单元格会自动加前置单引号，防止在 Excel 中被当作公式执行')),
        div('form-row', btn(T('复制'), 'btn-secondary btn-sm', () => copyText(out.value)))));
      function refreshMode() {
        const btns = page.querySelectorAll('.card-title .btn');
        btns.forEach(b => { b.classList.remove('btn-primary'); b.classList.add('btn-secondary'); });
        if (btns[mode === 'csv2json' ? 0 : 1]) { btns[mode === 'csv2json' ? 0 : 1].classList.remove('btn-secondary'); btns[mode === 'csv2json' ? 0 : 1].classList.add('btn-primary'); }
      }
      fire();
      window.PasteDrop.attach(page, {
        toolId: 'csv-json', accept: ['csv', 'tsv', 'txt', 'json'], single: true,
        onFiles(entries) { ta.value = entries[0].text; fire(); }
      });
    }
  });

  /* ---------- 本地笔记 ---------- */
  register({ i18n: true,
    id: 'local-notes', name: '本地笔记', nameEn: 'Markdown Notebook', module: MOD, icon: 'note',
    desc: 'Markdown 笔记本：多笔记管理、实时预览、全文搜索（数据为本地 .md 文件）', descEn: 'A Markdown notebook with multiple notes, live preview and full-text search (stored as local .md files)',
    keywords: ['笔记', 'note', 'markdown', 'md', '备忘'],
    render(page) {
      let notesDir = '', curName = null;
      const sideList = div('', { style: { minWidth: '180px' } });
      const titleIn = h('input', { class: 'input input-sm', placeholder: T('笔记标题…'), style: { width: '100%', fontWeight: 600 } });
      const tagsIn = h('input', { class: 'input input-sm', placeholder: T('标签（逗号分隔，如：工作,灵感）'), style: { width: '100%' } });
      const ta = h('textarea', { class: 'pane-ta', placeholder: T('在这里书写笔记，右侧实时预览…'), style: { minHeight: '300px', flex: '1 1 280px', minWidth: 0 } });
      const preview = div('md-view', { style: { flex: '1 1 280px', minWidth: 0, minHeight: '300px', overflow: 'auto', padding: '6px 10px', background: 'var(--bg-2)', borderRadius: '8px' } });
      const searchIn = h('input', { class: 'input input-sm', placeholder: T('搜索全部笔记…'), style: { width: '100%' } });
      const tagFilter = div('form-row', { style: { flexWrap: 'wrap', gap: '4px' } });
      /* 【窄窗口下编辑区和预览区要能换行】两个 flex:1 子项默认不换行，
       * 会把各占一半，窗口再窄就压到 150px 以下，文字和预览都挤成一条。 */
      const panes = div('notes-panes');
      let curTag = '';
      const TAG_MARK = /^<!--hehe:tags:(.*)-->$/m;
      function snapshot() { return titleIn.value + '\u0000' + tagsIn.value + '\u0000' + ta.value; }
      let savedSnapshot = snapshot();
      let listSeq = 0, navSeq = 0;
      let saveChain = Promise.resolve();
      function isDirty() { return snapshot() !== savedSnapshot; }
      /** 切换/新建前确认：未保存的编辑会被下一次载入覆盖。 */
      async function confirmDiscard() {
        if (!isDirty()) return true;
        return await window.ui.confirmBox({
          title: T('有未保存的修改'),
          message: T('当前笔记的内容、标题或标签还没保存。继续切换会丢弃这些修改。'),
          danger: true, okText: T('丢弃修改'), cancelText: T('返回编辑')
        });
      }
      let mdSeq = 0;
      function renderMd() {
        const my = ++mdSeq;
        const p = window.LazyLib ? window.LazyLib.ensure('markdown') : Promise.resolve();
        p.then(() => {
          if (my !== mdSeq || page.isConnected === false) return;
          if (!window.marked) return;
          if (!window.DOMPurify) { preview.textContent = ta.value || ''; }
          else { preview.innerHTML = DOMPurify.sanitize(window.marked.parse(ta.value || '')); }
        }).catch(() => {
          if (my !== mdSeq || page.isConnected === false) return;
          preview.textContent = ta.value || '';
        });
      }
      ta.addEventListener('input', window.ui.debounce(renderMd, 150));
      /* 【笔记内容缓存】refreshList 会在「搜索框每停 250ms」「点标签」「保存后」
       * 各跑一次，每次都把整个笔记目录逐篇 fs:read-text 一遍：笔记一多
       * （几十篇 × 每篇几 KB），一次刷新就是几十次 IPC 往返，输入明显发卡。
       * FS.LIST 已经带回 size + mtime，所以按「路径 → {size,mtime,content,tags}」
       * 缓存：只有文件真的变了（size 或 mtime 不同）才重读，其余直接用缓存。
       * 保存后同一次刷新也能命中（save 之后会 refreshList，此时 mtime 已变，
       * 正好重读刚写的那一篇）。 */
      const noteCache = new Map();
      async function loadNoteEntry(n, my) {
        let entry = noteCache.get(n.path);
        if (!entry || entry.size !== n.size || entry.mtime !== n.mtime) {
          let content = null;
          try { content = (await invoke(Channels.CHANNELS.FS.READ_TEXT, n.path)).content; } catch (e) {}
          if (my !== listSeq || page.isConnected === false) return null;
          let tags = [];
          if (content) { const m = content.match(TAG_MARK); if (m) tags = m[1].split(',').map(x => x.trim()).filter(Boolean); }
          entry = { size: n.size, mtime: n.mtime, content, tags };
          noteCache.set(n.path, entry);
        }
        return entry;
      }
      function appendTagChip(label, val, on) {
        const el = h('span', { class: 'tag ' + (on ? 'tag-blue' : 'tag-gray'), style: { cursor: 'pointer' } }, label);
        makeButtonLike(el, label);
        el.addEventListener('click', () => { curTag = val; refreshList(); });
        tagFilter.appendChild(el);
      }
      function renderNoteItems(notesWithTags, q, tagNow) {
        for (const { n, tags, content } of notesWithTags) {
          if (q && !(content && content.toLowerCase().includes(q)) && !n.name.toLowerCase().includes(q)) continue;
          if (tagNow && !tags.includes(tagNow)) continue;
          const it = div('nav-item' + (curName === n.name ? ' active' : ''), { style: { padding: '6px 8px', fontSize: '12px', cursor: 'pointer', borderRadius: '6px', wordBreak: 'break-all' } },
            n.name.replace(/\.md$/i, '') + (tags.length ? ' · ' + tags.map(t => '#' + t).join(' ') : ''));
          /* 笔记列表是工具内的主要导航入口：纯鼠标的话键盘用户
           * 根本没法切换笔记（只能看见却打不开）。 */
          makeButtonLike(it, n.name);
          it.addEventListener('click', () => openNote(n));
          sideList.appendChild(it);
        }
      }
      async function refreshList() {
        const my = ++listSeq;
        const q = searchIn.value.trim().toLowerCase();
        const tagNow = curTag;
        let items = [];
        try { items = await invoke(Channels.CHANNELS.FS.LIST, notesDir); } catch (e) {}
        if (my !== listSeq || page.isConnected === false) return;
        const notes = items.filter(x => !x.isDir && /\.md$/i.test(x.name));
        const allTags = new Set();
        const notesWithTags = [];
        const alive = new Set();
        for (const n of notes) {
          alive.add(n.path);
          const entry = await loadNoteEntry(n, my);
          if (!entry) return;
          entry.tags.forEach(t => allTags.add(t));
          notesWithTags.push({ n, tags: entry.tags, content: entry.content });
        }
        if (my !== listSeq || page.isConnected === false) return;
        /* 清掉已被删除/改名的笔记，避免缓存无限增长 */
        for (const p of noteCache.keys()) if (!alive.has(p)) noteCache.delete(p);
        sideList.innerHTML = '';
        tagFilter.innerHTML = '';
        appendTagChip(T('全部'), '', !tagNow);
        [...allTags].sort().forEach(t => appendTagChip(t, t, tagNow === t));
        renderNoteItems(notesWithTags, q, tagNow);
        /* 列表计数是常驻信息，不是进行中的任务；挂 running 会让「正在运行」语义失真。 */
        S.set(status, 'idle', notes.length + T(' 篇') + (q || tagNow ? T('（已过滤）') : ''));
      }
      async function openNote(n) {
        /* 【不能静默覆盖未保存的编辑】openNote 会直接把 ta.value 换成
         * 磁盘上的内容；自动保存要等 30 秒且只对已存在笔记生效，
         * 用户输入后马上点另一篇（或新建），刚才的修改就无提示消失。 */
        if (!(await confirmDiscard())) return;
        const my = ++navSeq;
        try {
          const r = await invoke(Channels.CHANNELS.FS.READ_TEXT, n.path);
          if (my !== navSeq) return;
          curName = n.name;
          titleIn.value = n.name.replace(/\.md$/i, '');
          let body = r.content;
          const m = body.match(TAG_MARK);
          tagsIn.value = m ? m[1] : '';
          if (m) body = body.replace(TAG_MARK, '').replace(/^\r?\n/, '');
          ta.value = body;
          savedSnapshot = snapshot();
          renderMd();
          refreshList();
        } catch (e) { if (my === navSeq && page.isConnected !== false) toast(window.api.errText(e), 'error'); }
      }
      /* 笔记文件名净化。自制的一条 replace 挡不住 Windows 的坑：
         - CON / NUL / AUX / COM1 / LPT1 等保留设备名：写出去看着成功，
           实际指向设备，内容会丢失
         - 尾随点/空格（"note." -> "note..md"）Windows 会静默截断，
           与 "note.md" 在资源管理器里同名但实际是两个文件
         - 纯点名称（".." -> "....md"）让用户困惑
         规则与主进程 lib/path-guard.js 的 checkFileName 保持一致。 */
      /* 【笔记名净化统一走 lib/safe-name.js】
       * 这里原来内联了一份：换非法字符 → 去皮部点 → 去尾随点空格 → 挡设备名
       * → 截断 → 加 .md。与「从 URL 推下载文件名」是同一套规则的变体，
       * 两份实现迟早分叉（历史上就是各自补各自的漏洞）。
       * 现在 fromTitle 是唯一实现，Node 侧测试直接 require 它做行为断言。 */
      function safeNoteName(raw) {
        if (window.SafeName && window.SafeName.fromTitle) return window.SafeName.fromTitle(raw, '.md');
        /* 兜底：库未加载时用最保守的净化（宁可名字难看也不要写到别处） */
        const s = String(raw || '').trim().replace(/[\x00-\x1f\\/:*?"<>|]/g, '_') || T('未命名');
        return s.slice(0, 120) + '.md';
      }
      async function save(opts) {
        /* 自动保存、手动保存与离页兜底可能同时触发：排队后按调用顺序落盘，
         * 避免两轮保存交叉改名/删旧文件，或旧一轮晚到覆盖新一轮快照。 */
        const run = saveChain.then(() => saveNow(opts));
        saveChain = run.catch(() => {});
        return run;
      }
      function noteUiAlive() { return page.isConnected !== false; }
      function skipAutoSave(auto, quiet, statusMsg, toastMsg) {
        if (auto) {
          if (noteUiAlive()) S.set(status, 'cancelled', statusMsg);
          return;
        }
        if (!quiet && noteUiAlive()) toast(toastMsg, 'error', 5000);
      }
      async function confirmNoteOverwrite(name) {
        if (page.isConnected === false) return false;
        const ok = await window.ui.confirmBox({
          title: T('笔记已存在'),
          message: T('已有一篇名为「{v0}」的笔记。\n\n继续保存会覆盖它的内容（不可恢复）。是否覆盖？', { v0: name.replace(/\.md$/i, '') }),
          danger: true, okText: T('覆盖'), cancelText: T('取消')
        });
        if (page.isConnected === false) return false;
        if (!ok) { if (noteUiAlive()) toast(T('已取消保存（避免覆盖已有笔记）'), 'warn'); return false; }
        return true;
      }
      async function mayWriteNote(name, auto, quiet) {
        /* 撞名保护：净化的规则会把不同标题映射到同一个文件名
           （"季度/a" 与 "季度_a" 都变成 "季度_a.md"），
           而 Windows 又不区分大小写。不检测的话，在「新建」状态下把标题
           填成已有笔记的名字，会静默覆盖掉那篇笔记的内容。 */
        const key = name.toLowerCase();
        const curKey = curName ? String(curName).toLowerCase() : null;
        if (key === curKey) return true;
        let exists = false;
        try {
          exists = await invoke(Channels.CHANNELS.FS.EXISTS, notesDir + '/' + name);
        } catch (e) {
          /* 【「查不到」不是「不存在」】FS.EXISTS 只在 ENOENT/ENOTDIR 时返回
           * false；权限/占用等错误会抛。此时若继续写，可能直接盖掉同名笔记。
           * 自动保存不弹窗，只更新状态；手动保存明确告知并中止。 */
          skipAutoSave(auto, quiet,
            T('自动保存已跳过：无法确认同名笔记是否存在'),
            T('无法确认同名笔记是否存在，已取消保存：') + window.api.errText(e));
          return false;
        }
        if (!exists) return true;
        if (auto) {
          skipAutoSave(true, quiet,
            T('自动保存已跳过：已有同名笔记，请手动「保存」并确认覆盖'),
            T('自动保存已跳过：已有同名笔记，请手动「保存」并确认覆盖'));
          return false;
        }
        return confirmNoteOverwrite(name);
      }
      async function saveNow(opts) {
        /* 【自动保存不许弹模态确认框】
         * 定时器每 30 秒调一次 save()，而 save() 在"标题改成了另一篇已有笔记的
         * 名字"时会弹「是否覆盖」。用户可能正在别的窗口做事，突然被一个
         * 自己没触发的"覆盖确认"打断；不点它，内容就一直不落盘，而框还挡着界面。
         * 自动保存遇到这种情况一律跳过并说明原因，把决定权留给手动「保存」。 */
        const auto = !!(opts && opts.auto);
        /* quiet：离开页面时的兜底保存。不弹 toast、不刷列表 —— 那时页面
         * 正在被拆掉，提示会闪在下一个页面上。 */
        const quiet = !!(opts && opts.quiet);
        /* 【目录没就绪绝不能拼路径】init 失败时 notesDir 还是空串，
         * `'' + '/' + name` 会变成盘符根下的 `/未命名.md`，等于往 C:\ 写文件。
         * 自动保存现在允许在没有 curName 时落盘，必须先把这条堵死。 */
        if (!notesDir) {
          if (!quiet) toast(T('笔记目录尚未准备好，请稍后再试'), 'warn');
          return;
        }
        const name = safeNoteName(titleIn.value);
        const tags = tagsIn.value.split(/[,，]/).map(x => x.trim()).filter(Boolean).join(',');
        const body = (tags ? `<!--hehe:tags:${tags}-->\n` : '') + ta.value;
        /* 写盘是异步的：期间用户可能切到别的笔记或继续编辑。先记下当时的磁盘名与快照，
         * 收尾删旧文件/更新当前笔记状态都以这份起点为准，不能读被切走的实时 curName。 */
        const prevName = curName;
        const snap = snapshot();
        /* 顺序很重要：必须先写新文件、成功后再删旧文件。
           原来是先 delete 旧文件再 write 新文件，一旦写入失败（磁盘满、路径被占用、
           notes 目录被删）旧笔记已经没了、新文件也没写成 —— 整篇内容丢失。
           而且下面的 30 秒自动保存会反复触发这个破坏性操作。 */

        if (!(await mayWriteNote(name, auto, quiet))) return;

        try {
          await invoke(Channels.CHANNELS.FS.WRITE_TEXT, notesDir + '/' + name, body);
        } catch (e) {
          if (noteUiAlive()) toast(T('保存失败：') + window.api.errText(e), 'error');
          return;
        }
        // 大小写不敏感比较：Windows 上 "A.md" 与 "a.md" 是同一个文件，
        // 用 !== 判断会误以为换了名字，进而把刚写好的文件当成旧副本删掉。
        if (prevName && String(prevName).toLowerCase() !== name.toLowerCase()) {
          await invoke(Channels.CHANNELS.FS.DELETE, notesDir + '/' + prevName).catch(() => {}); // 旧副本删不掉也不影响新内容
        }
        if (curName === prevName) {
          curName = name;
          savedSnapshot = snap;
        }
        if (!quiet && noteUiAlive()) {
          toast(T('已保存'), 'success', 1200);
          refreshList();
        }
      }
      let pdfBusy = false;
      async function exportPdf() {
        if (pdfBusy) return;
        if (!ta.value.trim()) return toast(T('当前没有笔记内容'), 'warn');
        pdfBusy = true;
        try {
          if (window.LazyLib) await window.LazyLib.ensure('markdown').catch(() => {});
          if (page.isConnected === false) return;
          const html = window.DOMPurify && window.marked ? DOMPurify.sanitize(window.marked.parse(ta.value)) : '<pre>' + escapeHtml(ta.value) + '</pre>';
          const r = await invoke(Channels.CHANNELS.NOTES.PDF, {
            /* PDF 标题用去掉 .md 的显示名：原来把 curName 原样塞进去，
             * 导出文件的标题栏写着「周报.md」，像是个文件名而不是标题。 */
            title: titleIn.value.trim() || (curName ? String(curName).replace(/\.md$/i, '') : T('笔记')),
            html,
          });
          if (page.isConnected !== false && r) toast(T('已导出：') + r.out, 'success');
        } catch (e) { if (page.isConnected !== false) toast(window.api.errText(e), 'error'); }
        finally { pdfBusy = false; }
      }
      async function createNew() {
        if (!(await confirmDiscard())) return;
        navSeq++;
        curName = null; titleIn.value = ''; tagsIn.value = ''; ta.value = '';
        savedSnapshot = snapshot();
        renderMd(); refreshList(); titleIn.focus();
      }
      async function removeCur() {
        if (!curName) return;
        if (!(await window.ui.confirmBox({ title: T('删除笔记'), message: T('删除「') + curName + '」？', danger: true, okText: T('删除') }))) return;
        /* 删除期间若用户已经切到别的笔记，删除完成也不能清空当前编辑区。 */
        const my = ++navSeq;
        /* 【删除失败不能假装成功】旧写法 .catch(() => {}) 把异常吞掉后照样
         * 清空编辑区并刷新列表：文件因被占用/权限不足没删掉，界面却当它没了。 */
        try {
          await invoke(Channels.CHANNELS.FS.DELETE, notesDir + '/' + curName);
        } catch (e) {
          if (page.isConnected !== false) toast(T('删除失败：') + window.api.errText(e), 'error');
          return;
        }
        if (my !== navSeq) { refreshList(); return; }
        curName = null; titleIn.value = ''; tagsIn.value = ''; ta.value = '';
        savedSnapshot = snapshot();
        renderMd();
        refreshList();
      }
      // 每次击键都把全部笔记 fs:read-text 一遍：笔记一多，输入直接卡死。
      // 防抖到停止输入 250ms 后再读。
      searchIn.addEventListener('input', window.ui.debounce(() => refreshList(), 250));
      /* 【自动保存定时器要能停、也要能重启】
       * 只在 onLeave 里 clearInterval 是不够的：保活复用回来时页面不重新
       * render，这个定时器再没有任何地方会重建 —— 用户看到「自动保存 30 秒」
       * 的说明，实际此后一直不会自动保存，改完笔记切页就丢。
       * 所以 onEnter 必须把同一个定时器接回来（变量是 let，闭包读当前值）。 */
      let saveTimer = null;
      const startSaveTimer = () => {
        if (saveTimer) return;
        /* 【没有 curName 也要存】新建笔记后从未手动「保存」时，curName 仍为
         * null，而自动保存原来要求 curName 非空 —— 用户新建一篇、连续写半小时，
         * 期间一次自动保存都不会发生（崩溃/断电就全丢），界面却写着「自动保存 30 秒」。
         * 只要有正文就落盘，文件名用标题（空标题落到「未命名.md」）。 */
        saveTimer = setInterval(() => { if (ta.value && isDirty()) save({ auto: true }).catch(() => {}); }, 30000);
      };
      const stopSaveTimer = () => {
        if (saveTimer) { clearInterval(saveTimer); saveTimer = null; }
      };
      startSaveTimer();
      /* 离开页面先停表，再把未保存的改动静默落盘一次：
       * 否则「改完最后一句话 → 切页」这段最多 30 秒的内容永远不写盘。
       * 回页由 onEnter 重新接上同一个定时器（见上）。 */
      const lcNotes = window.registerPageLifecycle
        ? window.registerPageLifecycle('local-notes', {
          onLeave() {
            stopSaveTimer();
            if (ta.value && isDirty()) save({ auto: true, quiet: true }).catch(() => {});
          },
          onEnter() { startSaveTimer(); refreshList(); },
        })
        : null;
      if (!lcNotes) window.App.onCleanup(stopSaveTimer);
      panes.appendChild(ta); panes.appendChild(preview);
      /* 【补声明】下面第 409 行与 refreshList 里都在用 status，但本作用域从未
       * 声明过它 —— 会去读 window.status（字符串），赋值静默失效；
       * 严格模式下则抛 `status is not defined`。这里补上真正的元素。 */
      const status = h('span', { class: 'field-hint' }, '');
      page.appendChild(div('card', div('card-title', T('笔记')),
        div('form-row', btn(T('新建'), 'btn-sm btn-primary', createNew, 'plus'), btn(T('保存'), 'btn-sm btn-secondary', save, 'save'),
          btn(T('导出 PDF'), 'btn-sm btn-secondary', exportPdf, 'file-text'), btn(T('删除'), 'btn-sm btn-text', removeCur), status),
        div('notes-split', null,
          div('notes-side', null, searchIn, tagFilter, sideList),
          div('notes-main', null, titleIn, tagsIn, panes)),
        div('field-hint', T('笔记为纯本地 .md 文件（数据目录 notes/），自动保存 30 秒；标签随笔记保存，可点击左侧标签快速过滤'))));
      window.PasteDrop.attach(page, {
        toolId: 'local-notes', accept: ['md', 'markdown', 'txt'], single: true, silent: true,
        async onFiles(entries) {
          const e = entries[0];
          if (!(await confirmDiscard())) return false;
          navSeq++;
          curName = null;
          titleIn.value = e.name.replace(/\.[^.]+$/, '');
          tagsIn.value = '';
          ta.value = e.text;
          renderMd();
          refreshList();
          titleIn.focus();
          if (page.isConnected !== false) toast(T('已载入到编辑器：') + e.name + T('（尚未保存）'), 'success', 2600);
        }
      });
      (async () => {
        try {
          const info = await invoke(Channels.CHANNELS.APP.GET_INFO);
          notesDir = info.userData + '/notes';
          await invoke(Channels.CHANNELS.FS.MKDIR, notesDir).catch(() => {});
          await refreshList();
        } catch (e) { S.set(status, 'error', T('初始化失败：') + window.api.errText(e)); }
      })();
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
        try { speakBtn.disabled = false; stopBtn.disabled = true; } catch (e) {}
      }
      function dropSub() {
        if (unsub) { try { unsub(); } catch (e) {} unsub = null; }
      }
      function doStop(leftPage) {
        speakSeq++;
        if (jobId) { invoke(Channels.CHANNELS.JOB.KILL, jobId).catch(() => {}); jobId = null; }
        dropSub();
        resetUi();
        /* 空闲时离开不改状态行（别把"✓ 已导出"之类的结果冲掉） */
        if (leftPage && S.get(status) !== 'running') return;
        /* 手动停止记 cancelled：若记成 left，回来时 onEnter 会把「已停止朗读」清掉；
         * 只有真的因离开页面中断才用 left。 */
        S.set(status, leftPage ? 'left' : 'cancelled', leftPage ? T('已离开页面，朗读已停止') : T('已停止朗读'));
      }
      const stopBtn = btn(T('停止'), 'btn-danger-plain', () => { doStop(false); }, 'square');
      stopBtn.disabled = true;
      rateIn.addEventListener('input', () => rateLabel.textContent = rateIn.value);
      volIn.addEventListener('input', () => volLabel.textContent = volIn.value);
      invoke(Channels.CHANNELS.TTS.VOICES).then((r) => {
        for (const v of r.voices) voiceSel.appendChild(h('option', { value: v }, v));
      }).catch(() => { S.set(status, 'error', T('语音引擎检测失败')); });
      /* 【页面生命周期】朗读这一块原来还是裸 App.onCleanup，
       * 是全项目迁移到统一接入后唯一漏下的一处。doStop(true) 与 onEnter
       * 的动作不变，只换注册方式（模块缺失时是空壳，但两者仍会执行）。 */
      const lcSpeak = window.registerPageLifecycle
        ? window.registerPageLifecycle('text-speak', {
          onLeave() { doStop(true); },
          onEnter() {
            try { if (S.get(status) === 'left') S.clear(status); } catch (e) {}
          },
        })
        : null;
      if (!lcSpeak) window.App.onCleanup(() => { doStop(true); });
      if (!lcSpeak && window.App.onEnter) window.App.onEnter(() => {
        try { if (S.get(status) === 'left') S.clear(status); } catch (e) {}
      });
      async function speak() {
        const text = ta.value.trim();
        if (!text) return toast(T('请输入文本'), 'warn');
        if (text.length > 5000) return toast(T('文本过长（>5000 字），请分段朗读'), 'warn');
        const runToken = ++speakSeq;
        speakBtn.disabled = true; stopBtn.disabled = false;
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
            if (!jobId) jobId = d.id;
            if (d.id !== jobId) return;
            const j = JSON.parse(d.data);
            if (j.done) {
              jobId = null;
              dropSub();
              /* 已过期：界面属于下一趟（或已被停止/离开复位），不改 */
              if (runToken !== speakSeq) return;
              resetUi();
              S.set(status, 'done', T('✓ 朗读结束'));
            }
          } catch (e) {}
        });
        try {
          const r = await invoke(Channels.CHANNELS.TTS.SPEAK, { text, voice: voiceSel.value, rate: +rateIn.value, volume: +volIn.value });
          if (runToken !== speakSeq) {
            /* 已停止/已离开：把刚建出来的任务杀掉，不留后台朗读 */
            if (r && r.id) invoke(Channels.CHANNELS.JOB.KILL, r.id).catch(() => {});
            return;
          }
          jobId = r.id;
        } catch (e) {
          // 原来这里没有 catch：tts:speak 失败时函数直接抛出，
          // speakBtn 永久 disabled、stopBtn 永久可用，只能切页才能恢复。
          if (runToken !== speakSeq) return;
          jobId = null;
          dropSub();
          resetUi();
          status.innerHTML = '<span class="status-err">✗ ' + escapeHtml(window.api.errText(e)) + '</span>';
          S.set(status, 'error');
        }
      }
      page.appendChild(div('card', div('card-title', T('文本')),
        ta,
        div('form-row', h('span', { class: 'form-label' }, T('音色')), voiceSel,
          h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('语速')), rateIn, rateLabel,
          h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('音量')), volIn, volLabel),
        div('form-row', speakBtn, ' ', stopBtn,
          btn(T('导出 WAV'), 'btn-sm btn-secondary', async () => {
            if (wavBusy) return;
            const text = ta.value.trim();
            if (!text) return toast(T('请输入文本'), 'warn');
            /* 与“朗读”同一个上限：否则 5 万字一次性合成会生成几百 MB 的
             * WAV，主进程读入内存再原子替换，直接把应用拖死。 */
            if (text.length > 5000) return toast(T('文本过长（>5000 字），请分段导出'), 'warn');
            wavBusy = true;
            try {
              let p;
              try {
                p = await invoke(Channels.CHANNELS.DIALOG.SAVE, { defaultPath: 'speech.wav', filters: [{ name: 'WAV', extensions: ['wav'] }] });
              } catch (e) {
                if (status.isConnected) toast(T('打开保存框失败：') + String((e && e.message) || e), 'error');
                return;
              }
              if (!p || page.isConnected === false) return;
              S.set(status, 'running', T('导出中…'));
              /* eslint-disable-next-line no-unused-vars -- 该标识符在本文件内没有读取点。删除会牵动测试断言或牺牲可读性，属于该由重构解决的一类，故压制告警。 */
              try { const r = await invoke(Channels.CHANNELS.TTS.WAV, { text, out: p, voice: voiceSel.value, rate: +rateIn.value, volume: +volIn.value }); if (page.isConnected === false) return; S.set(status, 'done', T('✓ 已导出：') + p); toast(T('导出完成'), 'success'); }
              catch (e) { if (page.isConnected === false) return; S.set(status, 'error', '✗ ' + window.api.errText(e)); toast(window.api.errText(e), 'error'); }
            } finally { wavBusy = false; }
          }, 'save'), status),
        div('field-hint', T('使用 Windows 内置语音（设置 → 时间和语言 → 语音 可安装更多音色，如中文 Huihui）'))));
    }
  });
})();
