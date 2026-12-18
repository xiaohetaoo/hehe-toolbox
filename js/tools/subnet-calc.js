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
      const resultBox = div('');
      let last = null;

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
        const raw = input.value.trim();
        if (!raw) { clearResult(); status.textContent = T('请输入要计算的 IP 或 CIDR'); status.style.color = 'var(--warning-text)'; return; }
        if (!window.SubnetCalc) {
          clearResult();
          status.textContent = T('子网计算模块未加载');
          status.style.color = 'var(--danger-text)';
          return;
        }
        try {
          const r = window.SubnetCalc.calculate(raw);
          last = r;
          resultBox.innerHTML = '';
          resultBox.appendChild(row(T('地址'), r.address));
          resultBox.appendChild(row(T('前缀长度'), '/' + r.prefix));
          resultBox.appendChild(row(T('子网（CIDR）'), r.cidr));
          resultBox.appendChild(row(T('子网掩码'), r.netmask));
          resultBox.appendChild(row(T('通配符掩码'), r.wildcard));
          resultBox.appendChild(row(T('网络地址'), r.network));
          if (r.family === 4) resultBox.appendChild(row(T('广播地址'), r.broadcast));
          resultBox.appendChild(row(T('首个可用地址'), r.first));
          resultBox.appendChild(row(T('末个可用地址'), r.rangeEnd));
          resultBox.appendChild(row(T('可用主机数'), r.usable));
          resultBox.appendChild(row(T('地址总数'), r.total));
          resultBox.appendChild(row(T('二进制地址'), r.binary.address));
          resultBox.appendChild(row(T('二进制掩码'), r.binary.mask));
          resultBox.appendChild(row(T('二进制网络'), r.binary.network));
          status.textContent = T('✓ 计算完成 · IPv{family} /{prefix}', { family: r.family, prefix: r.prefix });
          status.style.color = 'var(--success-text)';
        } catch (e) {
          clearResult();
          status.textContent = '✗ ' + window.api.errText(e);
          status.style.color = 'var(--danger-text)';
        }
      }

      page.appendChild(div('card', div('card-title', T('输入'), status),
        div('form-row', input),
        div('form-row',
          btn(T('计算'), 'btn-sm btn-primary', fire),
          btn(T('IPv4 示例'), 'btn-sm btn-text', () => { input.value = '192.168.1.10/24'; fire(); }),
          btn(T('IPv6 示例'), 'btn-sm btn-text', () => { input.value = '2001:db8::1/32'; fire(); }),
          btn(T('复制 CIDR'), 'btn-sm btn-secondary', () => {
            if (!last) { toast(T('请先计算'), 'info'); return; }
            copyText(last.cidr);
          }))));
      const resultCard = div('card', div('card-title', T('结果')), resultBox);
      page.appendChild(resultCard);
      input.addEventListener('input', window.ui.debounce(fire, 300));
      fire();
    }
  });
})();