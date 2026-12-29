/* 模块：文本与编码/开发调试 —— 进制、时间戳、单位换算、科学计算器 */
(function () {
    const CP = globalThis.ConvertPure || {};
    const { register } = window.Registry;
    const { div, btn, toast, copyText, fmtNum } = window.ui;
    /* ---------- 进制转换（支持大数 BigInt） ---------- */
    const T = (zh, vars) => (typeof TT === 'function' ? TT('convert', zh, vars) : zh);
    function radixResultRow(name, v) {
        const row = div('form-row');
        row.appendChild(h('span', { class: 'form-label' }, name));
        const inp = h('input', { class: 'input mono', readonly: true, value: v, style: { flex: '1', userSelect: 'text' } });
        inp.addEventListener('click', () => inp.select());
        row.appendChild(inp);
        row.appendChild(btn(T('复制'), 'btn-sm btn-text', () => copyText(v)));
        return row;
    }
    register({ i18n: true,
        id: 'radix', name: '进制转换', nameEn: 'Radix Convert', module: 'text', icon: 'calculator',
        desc: '2/8/10/16 进制互转，支持任意大数（BigInt）', descEn: 'Convert between base 2 / 8 / 10 / 16, with BigInt for large numbers',
        keywords: ['进制', '二进制', '十六进制', 'bin', 'hex'],
        render(page) {
            const input = h('input', { class: 'input', placeholder: T('输入数值（支持负数与小数点前的整数）'), style: { flex: '1' } });
            const fromSel = h('select', { class: 'select' }, ...[['2', T('二进制')], ['8', T('八进制')], ['10', T('十进制')], ['16', T('十六进制')]].map(([v, n]) => h('option', { value: v }, n)));
            fromSel.value = '10';
            const grid = div('');
            grid.style.marginTop = '14px';
            function fire() {
                const val = input.value.trim().replace(/[\s,]/g, '');
                const from = parseInt(fromSel.value);
                grid.innerHTML = '';
                if (!val)
                    return;
                try {
                    const r = CP.radixValues(val, from, T('包含非法字符'));
                    for (const [name, v] of [[T('十进制'), r.dec], [T('二进制'), r.bin], [T('八进制'), r.oct], [T('十六进制'), r.hex]])
                        grid.appendChild(radixResultRow(name, v));
                }
                catch (e) {
                    grid.appendChild(div('field-err', '⚠ ' + window.api.errText(e) + T('（请确认与所选进制匹配）')));
                }
            }
            input.addEventListener('input', fire);
            fromSel.addEventListener('change', fire);
            page.appendChild(div('card', div('card-title', T('输入')), div('form-row', fromSel, input)));
            page.appendChild(div('card', div('card-title', T('转换结果')), grid));
        }
    });
    /* ---------- 时间戳工具 ---------- */
    register({ i18n: true,
        id: 'timestamp', name: '时间戳工具', nameEn: 'Timestamp', module: 'text', icon: 'clock',
        desc: '时间戳与日期双向转换，支持秒/毫秒、UTC/本地时区', descEn: 'Convert between timestamps and dates, seconds or milliseconds, UTC or local',
        keywords: ['时间戳', 'timestamp', '日期', 'unix'],
        render(page) {
            let unit = 's'; // s | ms
            let useUTC = false;
            const nowBtn = btn(T('当前时间'), 'btn-secondary btn-sm', () => {
                const ms = Date.now();
                tsInput.value = unit === 's' ? String(Math.floor(ms / 1000)) : String(ms);
                fireTs();
            });
            const tsInput = h('input', { class: 'input mono', placeholder: T('输入时间戳'), style: { flex: '1' } });
            const unitSel = h('select', { class: 'select input-sm' }, h('option', { value: 's' }, T('秒级')), h('option', { value: 'ms' }, T('毫秒级')));
            /* 【切秒/毫秒必须同时刷新「日期 → 时间戳」】原来这里只调 fireTs()：
             * 用户在「日期 → 时间戳」卡片里看到的是上一次算出的秒级时间戳，
             * 切到「毫秒级」后回显与「复制上方时间戳」仍是旧值 —— 界面标着毫秒、
             * 复制出来是秒，差 1000 倍且看不出来。 */
            unitSel.addEventListener('change', () => { unit = unitSel.value; fireTs(); fireDate(); });
            const dateIn = h('input', { type: 'datetime-local', class: 'input', step: '1' });
            const nowDateBtn = btn(T('现在'), 'btn-secondary btn-sm', () => {
                dateIn.value = CP.formatDateInput(new Date(), useUTC);
                fireDate();
            });
            const tzChk = h('label', { class: 'field-hint' }, h('input', { type: 'checkbox', class: 'checkbox' }), T(' 使用 UTC 时区'));
            const tzInput = tzChk.querySelector('input');
            if (tzInput)
                tzInput.addEventListener('change', (e) => { useUTC = ( /** @type {HTMLInputElement} */(void 0, e.target)).checked; fireTs(); fireDate(); });
            const outGrid = div('');
            /* 两张卡片各管各的结果：dateOut 只由 fireTs 写入日期，tsEcho 只由 fireDate 写入时间戳。 */
            const dateOut = h('input', { class: 'input mono', readonly: true, style: { flex: '1' } });
            const tsEcho = h('span', { class: 'mono', style: { userSelect: 'text' } }, '');
            const dateOutBtn = btn(T('复制'), 'btn-sm btn-text', () => copyText(dateOut.value));
            function fireTs() {
                const v = tsInput.value.trim();
                outGrid.innerHTML = '';
                /* 结果框先清空：输入变成非法值时如果只往 outGrid 里加错误，
                 * 「复制」按钮仍会复制上一次的旧时间戳，界面看起来像新结果。 */
                dateOut.value = '';
                if (!v)
                    return;
                if (!/^-?\d+$/.test(v)) {
                    outGrid.appendChild(div('field-err', T('⚠ 时间戳必须是整数')));
                    return;
                }
                const ms = CP.parseTimestampInput(v, unit);
                const info = ms === null ? null : CP.resolveTimestamp(ms, Date.now());
                if (!info || ms === null) {
                    outGrid.appendChild(div('field-err', T('⚠ 无效时间戳')));
                    return;
                }
                const relText = CP.formatRelativeSeconds(info.diffSec, fmtNum, T);
                const rows = [
                    [T('本地时间（{tz}）', { tz: info.tzText }), info.localText],
                    [T('UTC 时间'), info.utcText],
                    [T('相对时间'), relText]
                ];
                dateOut.value = CP.formatDateParts(new Date(ms), useUTC);
                for (const [k, val] of rows)
                    outGrid.appendChild(div('form-row', h('span', { class: 'form-label' }, k), h('span', { class: 'mono', style: { userSelect: 'text' } }, val)));
            }
            function fireDate() {
                /* 只更新自己卡片的时间戳回显，不能覆盖另一张卡片的日期结果。 */
                tsEcho.textContent = CP.dateInputToTimestamp(dateIn.value, useUTC, unit);
            }
            tsInput.addEventListener('input', fireTs);
            dateIn.addEventListener('input', () => { fireDate(); });
            // 默认填充当前（勾选 UTC 后按 UTC 解释输入框里的墙上时间）
            dateIn.value = CP.formatDateInput(new Date(), useUTC);
            fireDate();
            page.appendChild(div('card', div('card-title', T('时间戳 → 日期')), div('form-row', tsInput, unitSel, nowBtn), outGrid, div('form-row', h('span', { class: 'form-label' }, T('结果')), dateOut, dateOutBtn)));
            page.appendChild(div('card', div('card-title', T('日期 → 时间戳')), div('form-row', dateIn, nowDateBtn, tzChk), div('form-row', h('span', { class: 'form-label' }, T('时间戳')), tsEcho), div('form-row', btn(T('复制上方时间戳'), 'btn-sm btn-text', () => copyText(tsEcho.textContent || '')))));
        }
    });
    /* ---------- 单位换算 ---------- */
    register({ i18n: true,
        id: 'unit-convert', name: '单位换算', nameEn: 'Unit Convert', module: 'dev', icon: 'move-h',
        desc: '长度、重量、面积、体积、存储、时间、速度、温度换算', descEn: 'Convert length, weight, area, volume, storage, time and temperature',
        keywords: ['单位', '换算', '长度', '重量', '存储'],
        render(page) {
            const CATS = {};
            const CAT_NAME = { length: T('长度'), weight: T('重量'), area: T('面积'), volume: T('体积'), storage: T('存储'), time: T('时间'), speed: T('速度'), temp: T('温度') };
            for (const [k, def] of Object.entries(CP.UNIT_CATS || {}))
                CATS[k] = { name: CAT_NAME[k] || def.name || k, units: def.units, special: def.special === true };
            const UNIT_TEXT = { 毫米: T('毫米'), 厘米: T('厘米'), 米: T('米'), 千米: T('千米'), 英寸: T('英寸'), 英尺: T('英尺'), 码: T('码'), 英里: T('英里'), 海里: T('海里'), 尺: T('尺'), 里: T('里'),
                毫克: T('毫克'), 克: T('克'), 千克: T('千克'), 吨: T('吨'), 两: T('两'), 斤: T('斤'), 磅: T('磅'), 盎司: T('盎司'),
                平方毫米: T('平方毫米'), 平方厘米: T('平方厘米'), 平方米: T('平方米'), 平方千米: T('平方千米'), 公顷: T('公顷'), 亩: T('亩'), 平方英尺: T('平方英尺'), 平方英寸: T('平方英寸'),
                毫升: T('毫升'), 升: T('升'), 立方米: T('立方米'), 加仑美: T('加仑美'), 加仑英: T('加仑英'), 品脱美: T('品脱美'),
                毫秒: T('毫秒'), 秒: T('秒'), 分钟: T('分钟'), 小时: T('小时'), 天: T('天'), 周: T('周'), 月: T('月'), 年: T('年'),
                '米/秒': T('米/秒'), '千米/时': T('千米/时'), '英里/时': T('英里/时'), 节: T('节'), '英尺/秒': T('英尺/秒') };
            const catSel = h('select', { class: 'select' }, ...Object.entries(CATS).map(([k, c]) => h('option', { value: k }, c.name)));
            const fromSel = h('select', { class: 'select' });
            const toSel = h('select', { class: 'select' });
            const valIn = h('input', { class: 'input mono', placeholder: T('输入数值'), style: { flex: '1' } });
            const resultEl = div('');
            resultEl.style.fontSize = '20px';
            resultEl.style.fontWeight = '600';
            resultEl.style.color = 'var(--primary-text)';
            resultEl.style.marginTop = '8px';
            resultEl.style.flex = '1';
            let lastText = '';
            let hasResult = false;
            const copyBtn = btn(T('复制结果'), 'btn-sm btn-secondary', () => { if (hasResult)
                copyText(lastText); });
            copyBtn.disabled = true;
            function fillUnits() {
                const cat = CATS[catSel.value];
                fromSel.innerHTML = '';
                toSel.innerHTML = '';
                for (const u of Object.keys(cat.units)) {
                    fromSel.appendChild(h('option', { value: u }, UNIT_TEXT[u] || u));
                    toSel.appendChild(h('option', { value: u }, UNIT_TEXT[u] || u));
                }
                const keys = Object.keys(cat.units);
                if (cat.special) {
                    fromSel.value = '°C';
                    toSel.value = '°F';
                }
                else {
                    fromSel.value = keys[2] || keys[0];
                    toSel.value = keys[3] || keys[1] || keys[0];
                }
                fire();
            }
            function fire() {
                const v = parseFloat(valIn.value);
                resultEl.innerHTML = '';
                lastText = '';
                hasResult = false;
                copyBtn.disabled = true;
                if (isNaN(v)) {
                    resultEl.textContent = T('请输入数值');
                    resultEl.style.color = 'var(--text-3)';
                    return;
                }
                const r = CP.convertUnit(catSel.value, v, fromSel.value, toSel.value);
                if (r === null) {
                    resultEl.textContent = T('请输入数值');
                    resultEl.style.color = 'var(--text-3)';
                    return;
                }
                const nice = CP.formatUnitValue(r);
                resultEl.style.color = 'var(--primary-text)';
                lastText = `${v} ${fromSel.value} = ${nice} ${toSel.value}`;
                hasResult = true;
                copyBtn.disabled = false;
                resultEl.textContent = lastText;
            }
            catSel.addEventListener('change', fillUnits);
            fromSel.addEventListener('change', fire);
            toSel.addEventListener('change', fire);
            valIn.addEventListener('input', fire);
            page.appendChild(div('card', div('card-title', T('换算')), div('form-row', h('span', { class: 'form-label' }, T('类别')), catSel), div('form-row', h('span', { class: 'form-label' }, T('数值')), valIn), div('form-row', h('span', { class: 'form-label' }, T('从')), fromSel, iconSwap(), h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('到')), toSel, btn(T('交换'), 'btn-sm btn-secondary', () => { const t = fromSel.value; fromSel.value = toSel.value; toSel.value = t; fire(); }, 'git-compare')), div('form-row', resultEl, copyBtn)));
            function iconSwap() { return h('span', { style: { color: 'var(--text-3)' } }, '→'); }
            fillUnits();
        }
    });
    /* ---------- 科学计算器 ---------- */
    const CALC_HISTORY_KEY = CP.CALC_HISTORY_KEY;
    const CALC_HISTORY_MAX = CP.CALC_HISTORY_MAX;
    function sanitizeCalcHistory(raw) {
        return CP.sanitizeCalcHistory(raw);
    }
    register({ i18n: true,
        id: 'calculator', name: '科学计算器', nameEn: 'Calculator', module: 'dev', icon: 'calculator',
        desc: '表达式计算，支持函数、常量与历史记录', descEn: 'Evaluate expressions with functions, constants and history',
        keywords: ['计算器', '科学计算', '表达式', 'calc'],
        render(page) {
            const input = h('input', { class: 'input mono', placeholder: T('输入表达式，如 sin(pi/4)+2^10*1.5'), style: { flex: '1', fontSize: '15px' } });
            const result = div('');
            result.style.cssText = 'font-size:24px;font-weight:600;color:var(--primary-text);margin:10px 0;min-height:34px;user-select:text';
            let lastResult = '';
            const copyResultBtn = btn(T('复制结果'), 'btn-sm btn-secondary', () => { if (lastResult !== '')
                copyText(lastResult); });
            copyResultBtn.disabled = true;
            const historyEl = div('');
            const hcard = div('card', historyEl);
            hcard.style.display = 'none'; // 首次进入没有历史，不该出现空卡片
            const fns = [
                ['sin', 'sin('], ['cos', 'cos('], ['tan', 'tan('], ['asin', 'asin('], ['log', 'log10('], ['ln', 'ln('],
                ['sqrt', 'sqrt('], ['abs', 'abs('], ['π', 'pi'], ['e', 'e'], ['^', '^'], ['(', '('], [')', ')']
            ];
            /* 求值交给 lib/expr-eval.js（递归下降解析器，不执行任何代码）。 */
            function evaluate(expr) {
                const raw = String(expr || '').trim();
                if (!raw)
                    throw new Error(T('表达式为空'));
                if (window.api && window.api.evalExpr) {
                    const r = window.api.evalExpr(raw);
                    if (!r.ok)
                        throw new Error(r.error || T('无法计算'));
                    return r.value;
                }
                if (!/^[-+*/%^().\d\s]+$/.test(raw))
                    throw new Error(T('不支持该表达式（演示模式）'));
                throw new Error(T('演示模式暂不支持复杂表达式'));
            }
            function fmt(v) {
                return CP.formatCalcValue(v);
            }
            const history = [];
            let writeChain = Promise.resolve();
            let loadDone = Promise.resolve();
            let persistWarned = false;
            let clearedBeforeLoad = false;
            const storeCh = window.Channels && window.Channels.CHANNELS && window.Channels.CHANNELS.STORE;
            const invoke = window.api && typeof window.api.invoke === 'function' ? window.api.invoke.bind(window.api) : null;
            const canPersist = !!(storeCh && storeCh.GET && storeCh.SET && invoke);
            function persistHistory() {
                if (!canPersist || !invoke || !storeCh)
                    return;
                writeChain = writeChain.catch(() => { }).then(() => loadDone).then(() => {
                    const snapshot = sanitizeCalcHistory(history);
                    return invoke(storeCh.SET, CALC_HISTORY_KEY, snapshot);
                }).catch((e) => {
                    if (!persistWarned) {
                        persistWarned = true;
                        const msg = window.api && typeof window.api.errText === 'function' ? window.api.errText(e) : String((e && e.message) || e);
                        toast(T('历史记录保存失败：') + msg, 'error');
                    }
                });
            }
            function clearHistory() {
                history.length = 0;
                clearedBeforeLoad = true;
                renderHistory();
                persistHistory();
            }
            function addHistory(expr, valText) {
                /* 回车/失焦/点按钮连续触发同一条表达式时只保留一条；已有记录移到顶部。 */
                const oldIdx = history.findIndex((item) => item.expr === expr && item.val === valText);
                if (oldIdx === 0)
                    return;
                if (oldIdx > 0)
                    history.splice(oldIdx, 1);
                history.unshift({ expr, val: valText });
                if (history.length > CALC_HISTORY_MAX)
                    history.length = CALC_HISTORY_MAX;
                renderHistory();
                persistHistory();
            }
            function fire() {
                const t = input.value.trim();
                result.style.color = 'var(--primary-text)';
                lastResult = '';
                copyResultBtn.disabled = true;
                if (!t) {
                    result.textContent = '';
                    return;
                }
                try {
                    const v = evaluate(t);
                    const valText = '= ' + fmt(v);
                    result.textContent = valText;
                    lastResult = fmt(v);
                    copyResultBtn.disabled = false;
                    addHistory(t, valText);
                }
                catch (err) {
                    result.textContent = '';
                    result.style.color = 'var(--danger-text)';
                    const emsg = err.message || '';
                    const actionable = /不允许|嵌套太深|无法计算/.test(emsg);
                    result.textContent = '⚠ ' + (actionable ? emsg : T('表达式有误'));
                    setTimeout(() => { result.style.color = 'var(--primary-text)'; }, 100);
                }
            }
            function renderHistory() {
                historyEl.innerHTML = '';
                hcard.style.display = history.length ? '' : 'none';
                if (!history.length)
                    return;
                const clearBtn = btn(T('清空历史'), 'btn-sm btn-text', clearHistory);
                clearBtn.style.marginLeft = 'auto';
                historyEl.appendChild(div('card-title', T('历史记录'), clearBtn));
                for (const item of history.slice(0, 10)) {
                    const row = div('form-row', h('span', { class: 'mono', style: { flex: '1', userSelect: 'text', fontSize: '12px', color: 'var(--text-2)' } }, item.expr + ' ' + item.val), btn(T('填入'), 'btn-sm btn-text', () => { input.value = item.expr; fire(); }));
                    historyEl.appendChild(row);
                }
            }
            function insertAtCursor(text) {
                const v = input.value;
                const rawStart = typeof input.selectionStart === 'number' ? input.selectionStart : v.length;
                const rawEnd = typeof input.selectionEnd === 'number' ? input.selectionEnd : rawStart;
                const start = Math.max(0, Math.min(rawStart, v.length));
                const end = Math.max(start, Math.min(rawEnd, v.length));
                input.value = v.slice(0, start) + text + v.slice(end);
                const pos = start + text.length;
                if (typeof input.focus === 'function')
                    input.focus();
                try {
                    input.setSelectionRange(pos, pos);
                }
                catch (e) { }
            }
            input.addEventListener('keydown', (e) => { if (isEnterCommit(e))
                fire(); });
            input.addEventListener('change', fire);
            const keyBtn = (label, insert) => btn(label, 'btn-sm btn-secondary calc-key', () => insertAtCursor(insert));
            const trigRow = div('calc-keys', ...fns.slice(0, 4).map(([n, v]) => keyBtn(n, v)));
            const mathRow = div('calc-keys', ...fns.slice(4, 8).map(([n, v]) => keyBtn(n, v)));
            const constRow = div('calc-keys', ...fns.slice(8).map(([n, v]) => keyBtn(n, v)));
            page.appendChild(div('card', div('card-title', T('表达式')), div('form-row', input, btn(T('计算'), 'btn-primary', fire))));
            page.appendChild(div('card', div('card-title', T('函数与常量')), trigRow, mathRow, constRow));
            page.appendChild(div('card', div('card-title', T('结果')), result, div('form-row', copyResultBtn)));
            page.appendChild(hcard);
            if (canPersist && invoke && storeCh) {
                loadDone = Promise.resolve().then(() => invoke(storeCh.GET, CALC_HISTORY_KEY, [])).then((raw) => {
                    if (clearedBeforeLoad)
                        return;
                    const saved = sanitizeCalcHistory(raw);
                    if (!saved.length)
                        return;
                    const merged = sanitizeCalcHistory([...history, ...saved]);
                    history.length = 0;
                    for (const item of merged)
                        history.push(item);
                    renderHistory();
                }).catch(() => { });
            }
        }
    });
})();
