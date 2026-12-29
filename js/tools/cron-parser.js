/* 模块：开发调试 —— Cron 表达式解析与下次触发时间。 */
(function () {
    const { register } = window.Registry;
    const { div, btn } = window.ui;
    const T = (zh, vars) => (typeof TT === 'function' ? TT('cron', zh, vars) : zh);
    register({
        id: 'cron-parser', name: 'Cron 表达式解析', nameEn: 'Cron Parser', module: 'dev', icon: 'clock', i18n: true,
        desc: '解析 5 段 Cron 表达式并计算接下来几次触发时间', descEn: 'Parse 5-field cron expressions and compute the next run times',
        keywords: ['cron', 'crontab', '定时', '调度', '表达式'],
        render(page) {
            const input = h('input', { class: 'input mono', value: '*/15 * * * *', placeholder: T('5 段 Cron：分 时 日 月 周，例如 0 9 * * 1-5'), style: { flex: '1' } });
            const countSel = h('select', { class: 'select input-sm' }, h('option', { value: '5' }, '5'), h('option', { value: '10' }, '10'), h('option', { value: '20' }, '20'));
            const status = h('span', { class: 'field-hint' }, '');
            const fmtHint = div('field-hint cron-hint');
            const fieldsOut = div('');
            const nextOut = h('textarea', { class: 'pane-ta readonly mono', readonly: true, style: { minHeight: '160px' } });
            function checkFormat() {
                const v = input.value.trim();
                fmtHint.className = 'field-hint cron-hint';
                if (!v) {
                    fmtHint.textContent = T('格式：分 时 日 月 周，例如 0 9 * * 1-5');
                    return;
                }
                if (v.startsWith('#')) {
                    fmtHint.textContent = T('以 # 开头会被当作注释，不参与解析');
                    return;
                }
                if (v.startsWith('@')) {
                    fmtHint.textContent = T('支持的宏：@yearly、@monthly、@weekly、@daily、@hourly');
                    fmtHint.classList.add('ok');
                    return;
                }
                const n = v.split(/\s+/).length;
                if (n !== 5) {
                    fmtHint.textContent = T('需要 5 段（分 时 日 月 周），当前 {n} 段；例如 0 9 * * 1-5', { n });
                    fmtHint.classList.add('warn');
                    return;
                }
                const CE = window.CronExpr;
                if (CE) {
                    try {
                        CE.parse(v);
                        fmtHint.textContent = T('✓ 格式正确');
                        fmtHint.classList.add('ok');
                    }
                    catch (e) {
                        fmtHint.textContent = T('语法有误：分 0-59、时 0-23、日 1-31、月 1-12、周 0-7；例如 0 9 * * 1-5');
                        fmtHint.classList.add('err');
                    }
                }
                else
                    fmtHint.textContent = T('✓ 格式正确');
            }
            function row(label, value) {
                return div('form-row', h('span', { class: 'form-label' }, label), h('span', { class: 'mono', style: { userSelect: 'text', wordBreak: 'break-all' } }, String(value)));
            }
            function fmt(d) {
                const p = (n) => String(n).padStart(2, '0');
                return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
            }
            function fire() {
                status.textContent = '';
                status.style.color = '';
                fieldsOut.innerHTML = '';
                nextOut.value = '';
                checkFormat();
                const expr = input.value.trim();
                if (!expr) {
                    status.textContent = T('请输入 Cron 表达式');
                    status.style.color = 'var(--warning-text)';
                    return;
                }
                const CE = window.CronExpr;
                if (!CE) {
                    status.textContent = T('Cron 解析模块未加载');
                    status.style.color = 'var(--danger-text)';
                    return;
                }
                try {
                    const parsed = CE.parse(expr);
                    const f = parsed.fields;
                    fieldsOut.appendChild(row(T('表达式'), parsed.text));
                    fieldsOut.appendChild(row(T('分钟'), f.minute.join(', ')));
                    fieldsOut.appendChild(row(T('小时'), f.hour.join(', ')));
                    fieldsOut.appendChild(row(T('日'), f.dom.join(', ')));
                    fieldsOut.appendChild(row(T('月'), f.month.join(', ')));
                    fieldsOut.appendChild(row(T('周'), f.dow.join(', ')));
                    const runs = CE.nextRuns(parsed, Number(countSel.value) || 5, new Date());
                    nextOut.value = runs.map((d, i) => String(i + 1).padStart(2, '0') + '. ' + fmt(d)).join('\n');
                    status.textContent = runs.length
                        ? T('✓ 解析通过 · 接下来 {n} 次触发', { n: runs.length })
                        : T('✓ 解析通过，但未来 9 年内没有匹配时间');
                    status.style.color = runs.length ? 'var(--success-text)' : 'var(--warning-text)';
                }
                catch (e) {
                    status.textContent = '✗ ' + window.api.errText(e);
                    status.style.color = 'var(--danger-text)';
                }
            }
            const PRESETS = [
                ['* * * * *', T('每分钟')], ['0 0 * * *', T('每天凌晨')], ['0 9 * * 1-5', T('工作日九点')],
                ['0 * * * *', T('每小时整点')], ['*/15 * * * *', T('每 15 分钟')],
            ];
            const presetRow = div('preset-row');
            presetRow.appendChild(h('span', { class: 'preset-label' }, T('常用预设')));
            for (const [expr, label] of PRESETS) {
                presetRow.appendChild(btn(label, 'btn-sm btn-text', () => { input.value = expr; fire(); }));
            }
            page.appendChild(div('card', div('card-title', T('表达式'), status), div('form-row', input, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('显示次数')), countSel), fmtHint, presetRow, div('form-row', btn(T('解析'), 'btn-sm btn-primary', fire))));
            page.appendChild(div('card', div('card-title', T('展开结果')), fieldsOut));
            page.appendChild(div('card', div('card-title', T('接下来触发时间（本地时区）')), nextOut, div('field-hint', T('日与周同时受限时按“或”匹配（Vixie cron 语义）；支持 @hourly 等宏。'))));
            input.addEventListener('input', window.ui.debounce(fire, 300));
            countSel.addEventListener('change', fire);
            fire();
        }
    });
})();
