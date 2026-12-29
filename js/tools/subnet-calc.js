/* 模块：网络运维 —— IP / CIDR 子网计算（IPv4 / IPv6）。 */
(function () {
    const { register } = window.Registry;
    const { div, btn, toast, copyText } = window.ui;
    const T = (zh, vars) => (typeof TT === 'function' ? TT('subnet', zh, vars) : zh);
    register({
        id: 'subnet-calc', name: 'IP / CIDR 子网计算', nameEn: 'IP / CIDR Subnet Calculator', module: 'net', icon: 'globe', i18n: true,
        desc: '计算 IPv4/IPv6 子网的网络地址、广播地址、掩码与可用主机数', descEn: 'Compute network, broadcast, mask and usable hosts for IPv4/IPv6 CIDR subnets',
        keywords: ['ip', 'cidr', 'subnet', 'mask', '子网', '掩码', '网络', 'ipv4', 'ipv6'],
        render(page) {
            const input = h('input', { class: 'input mono', value: '192.168.1.10/24', placeholder: T('输入 IP 或 CIDR，例如 192.168.1.10/24 或 2001:db8::/32'), style: { flex: '1' } });
            const status = h('span', { class: 'field-hint' }, '');
            const hintEl = div('field-hint subnet-hint');
            const resultBox = div('');
            let last = null;
            function v6Hint(hasPrefix, prefix) {
                if (hasPrefix && (prefix < 0 || prefix > 128))
                    return { cls: 'err', text: T('IPv6 前缀需在 0–128 之间（当前 /{n}）', { n: prefix }) };
                return { cls: 'ok', text: hasPrefix ? T('IPv6 · 前缀 /{n}', { n: prefix }) : T('IPv6 未写前缀时按 /128 计算') };
            }
            function v4Hint(ip, hasPrefix, prefix) {
                const oct = ip.split('.');
                if (oct.length !== 4 || oct.some((x) => !/^\d{1,3}$/.test(x) || Number(x) > 255))
                    return { cls: 'err', text: T('IPv4 应为 4 段 0–255，如 192.168.1.10/24；IPv6 用冒号分隔') };
                if (hasPrefix && (prefix < 0 || prefix > 32))
                    return { cls: 'err', text: T('IPv4 前缀需在 0–32 之间（当前 /{n}）', { n: prefix }) };
                return { cls: 'ok', text: hasPrefix ? T('IPv4 · 前缀 /{n}', { n: prefix }) : T('IPv4 未写前缀时按 /32 计算') };
            }
            function subnetHint(raw) {
                if (!raw)
                    return { cls: '', text: T('格式：IPv4 如 192.168.1.10/24，或 IPv6 如 2001:db8::/32') };
                const parts = raw.split('/');
                if (parts.length > 2)
                    return { cls: 'err', text: T('只能有一个 / 前缀，例如 192.168.1.10/24') };
                const hasPrefix = parts.length === 2;
                const prefix = hasPrefix ? Number(parts[1]) : NaN;
                if (hasPrefix && (!/^\d+$/.test(parts[1]) || !Number.isInteger(prefix)))
                    return { cls: 'err', text: T('前缀长度必须是整数，例如 /24 或 /64') };
                return parts[0].includes(':') ? v6Hint(hasPrefix, prefix) : v4Hint(parts[0], hasPrefix, prefix);
            }
            function checkInput() {
                const h = subnetHint(input.value.trim());
                hintEl.className = 'field-hint subnet-hint' + (h.cls ? ' ' + h.cls : '');
                hintEl.textContent = h.text;
            }
            function row(label, value) {
                return div('form-row', h('span', { class: 'form-label' }, label), h('span', { class: 'mono', style: { userSelect: 'text', wordBreak: 'break-all' } }, String(value)));
            }
            function clearResult() {
                last = null;
                resultBox.innerHTML = '';
            }
            function fire() {
                status.textContent = '';
                status.style.color = '';
                checkInput();
                const raw = input.value.trim();
                if (!raw) {
                    clearResult();
                    status.textContent = T('请输入要计算的 IP 或 CIDR');
                    status.style.color = 'var(--warning-text)';
                    return;
                }
                const SC = window.SubnetCalc;
                if (!SC) {
                    clearResult();
                    status.textContent = T('子网计算模块未加载');
                    status.style.color = 'var(--danger-text)';
                    return;
                }
                try {
                    const r = SC.calculate(raw);
                    last = r;
                    resultBox.innerHTML = '';
                    resultBox.appendChild(row(T('地址'), r.address));
                    resultBox.appendChild(row(T('前缀长度'), '/' + r.prefix));
                    resultBox.appendChild(row(T('子网（CIDR）'), r.cidr));
                    resultBox.appendChild(row(T('子网掩码'), r.netmask));
                    resultBox.appendChild(row(T('通配符掩码'), r.wildcard));
                    resultBox.appendChild(row(T('网络地址'), r.network));
                    if (r.family === 4)
                        resultBox.appendChild(row(T('广播地址'), r.broadcast));
                    resultBox.appendChild(row(T('首个可用地址'), r.first));
                    resultBox.appendChild(row(T('末个可用地址'), r.rangeEnd));
                    resultBox.appendChild(row(T('可用主机数'), r.usable));
                    resultBox.appendChild(row(T('地址总数'), r.total));
                    resultBox.appendChild(row(T('二进制地址'), r.binary.address));
                    resultBox.appendChild(row(T('二进制掩码'), r.binary.mask));
                    resultBox.appendChild(row(T('二进制网络'), r.binary.network));
                    status.textContent = T('✓ 计算完成 · IPv{family} /{prefix}', { family: r.family, prefix: r.prefix });
                    status.style.color = 'var(--success-text)';
                }
                catch (e) {
                    clearResult();
                    status.textContent = '✗ ' + window.api.errText(e);
                    status.style.color = 'var(--danger-text)';
                }
            }
            const PRESETS = ['192.168.1.10/24', '10.0.0.0/8', '172.16.0.0/12', '2001:db8::/32'];
            const presetRow = div('preset-row');
            presetRow.appendChild(h('span', { class: 'preset-label' }, T('常用网段')));
            for (const cidr of PRESETS) {
                presetRow.appendChild(btn(cidr, 'btn-sm btn-text mono', () => { input.value = cidr; fire(); }));
            }
            page.appendChild(div('card', div('card-title', T('输入'), status), div('form-row', input), hintEl, presetRow, div('form-row', btn(T('计算'), 'btn-sm btn-primary', fire), btn(T('复制 CIDR'), 'btn-sm btn-secondary', () => {
                if (!last) {
                    toast(T('请先计算'), 'info');
                    return;
                }
                copyText(last.cidr);
            }))));
            const resultCard = div('card', div('card-title', T('结果')), resultBox);
            page.appendChild(resultCard);
            input.addEventListener('input', window.ui.debounce(fire, 300));
            fire();
        }
    });
})();
