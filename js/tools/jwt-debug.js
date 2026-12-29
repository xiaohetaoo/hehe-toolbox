/* 模块：开发调试 —— JWT 调试器（解析 / 时间声明 / HS-RS-ES 验签）。 */
(function () {
    const { register } = window.Registry;
    const { div, btn, toast, copyText } = window.ui;
    const T = (zh, vars) => (typeof TT === 'function' ? TT('jwt', zh, vars) : zh);
    function fmtTime(sec) {
        if (typeof sec !== 'number' || !Number.isFinite(sec))
            return '—';
        const d = new Date(sec * 1000);
        if (isNaN(d.getTime()))
            return String(sec);
        return d.toLocaleString();
    }
    register({
        id: 'jwt-debug', name: 'JWT 调试器', nameEn: 'JWT Debugger', module: 'dev', icon: 'key', i18n: true,
        desc: '解析 JWT Header/Payload、检查过期时间、验证 HS/RS/ES 签名', descEn: 'Decode JWT header and payload, inspect expiry, verify HS/RS/ES signatures',
        keywords: ['jwt', 'token', 'jws', '签权', '验签', '调试'],
        render(page) {
            const tokenIn = h('textarea', { class: 'pane-ta mono', placeholder: T('粘贴 JWT（可带 Bearer 前缀）…'), style: { minHeight: '120px' } });
            const status = h('span', { class: 'field-hint' }, '');
            const headerOut = h('textarea', { class: 'pane-ta readonly mono', readonly: true, style: { minHeight: '100px' } });
            const payloadOut = h('textarea', { class: 'pane-ta readonly mono', readonly: true, style: { minHeight: '140px' } });
            const claimsBox = div('field-hint', '');
            claimsBox.style.whiteSpace = 'pre-wrap';
            claimsBox.style.lineHeight = '1.7';
            const keyIn = h('textarea', { class: 'pane-ta mono', placeholder: T('HMAC 密钥原文，或 RS/ES 公钥 PEM / JWK…'), style: { minHeight: '90px' } });
            const verifyStatus = h('span', { class: 'field-hint' }, '');
            const verifyOut = div('field-hint', '');
            verifyOut.style.whiteSpace = 'pre-wrap';
            let parsed = null;
            let parseSeq = 0;
            let verifySeq = 0;
            function clearResults() {
                parsed = null;
                headerOut.value = '';
                payloadOut.value = '';
                claimsBox.textContent = '';
                verifyStatus.textContent = '';
                verifyStatus.style.color = '';
                verifyOut.textContent = '';
            }
            function describeClaims(claims) {
                const lines = [];
                lines.push(T('当前时间') + '：' + fmtTime(claims.nowSec));
                if (claims.exp !== null)
                    lines.push('exp：' + fmtTime(claims.exp));
                if (claims.nbf !== null)
                    lines.push('nbf：' + fmtTime(claims.nbf));
                if (claims.iat !== null)
                    lines.push('iat：' + fmtTime(claims.iat));
                if (claims.status === 'expired')
                    lines.push(T('状态：已过期'));
                else if (claims.status === 'not-yet-valid')
                    lines.push(T('状态：尚未生效'));
                else if (claims.status === 'no-expiry')
                    lines.push(T('状态：未设置 exp（不过期）'));
                else
                    lines.push(T('状态：有效（未过期）'));
                return lines.join('\n');
            }
            function fire() {
                const token = ++parseSeq;
                const raw = tokenIn.value.trim();
                status.textContent = '';
                status.style.color = '';
                if (!raw) {
                    clearResults();
                    return;
                }
                if (!window.JwtDebug) {
                    status.textContent = T('JWT 模块未加载');
                    status.style.color = 'var(--danger-text)';
                    return;
                }
                try {
                    const got = window.JwtDebug.parse(raw);
                    if (token !== parseSeq)
                        return;
                    parsed = got;
                    headerOut.value = JSON.stringify(got.header, null, 2);
                    payloadOut.value = JSON.stringify(got.payload, null, 2);
                    const claims = window.JwtDebug.inspectClaims(got.payload);
                    claimsBox.textContent = describeClaims(claims);
                    status.textContent = T('✓ 解析通过 · {alg}', { alg: String(got.header.alg || '无 alg') });
                    status.style.color = claims.status === 'valid' || claims.status === 'no-expiry'
                        ? 'var(--success-text)' : 'var(--warning-text)';
                    verifyStatus.textContent = '';
                    verifyOut.textContent = '';
                }
                catch (e) {
                    if (token !== parseSeq)
                        return;
                    clearResults();
                    status.textContent = T('✗ 解析失败：{e}', { e: window.api.errText(e) });
                    status.style.color = 'var(--danger-text)';
                }
            }
            function verifyPrecheck() {
                if (!parsed)
                    return { text: T('请先解析一个有效的 JWT'), tone: 'var(--warning-text)' };
                if (!window.JwtDebug)
                    return { text: T('JWT 模块未加载'), tone: 'var(--danger-text)' };
                if (!keyIn.value.trim())
                    return { text: T('请输入验签密钥'), tone: 'var(--warning-text)' };
                return null;
            }
            function verifyFailureText(res) {
                if (res.reason === 'unsupported-alg')
                    return T('不支持的签名算法：{alg}', { alg: res.alg || '—' });
                if (res.reason === 'alg-mismatch')
                    return T('令牌声明的算法与预期不一致');
                if (res.reason === 'no-signature')
                    return T('令牌没有签名段');
                if (res.reason === 'bad-signature')
                    return T('签名不匹配：密钥不对，或令牌被篡改');
                /* lib 返回的 message 自带「验签失败：」前缀（如 key-error / bad-token），再套一次
                 * T('验签失败：{e}') 会显示成「验签失败：验签失败：…」，所以直接用 res.message；
                 * 兜底沿用已登记的文案键，不新增 i18n 词条。 */
                return res.message || T('验签失败：{e}', { e: '' });
            }
            async function doVerify() {
                const seq = ++verifySeq;
                verifyStatus.textContent = '';
                verifyStatus.style.color = '';
                verifyOut.textContent = '';
                const problem = verifyPrecheck();
                if (problem) {
                    verifyStatus.textContent = problem.text;
                    verifyStatus.style.color = problem.tone;
                    return;
                }
                verifyStatus.textContent = T('验证中…');
                /* 【verify 可能 reject】输入框改了令牌但 300ms 防抖还没跑（或库内部意外抛错）时，
                 * 若无 try/catch：未处理的 rejection + 状态永远停在「验证中…」。 */
                let res;
                try {
                    res = await window.JwtDebug.verify(tokenIn.value, keyIn.value);
                }
                catch (e) {
                    if (seq !== verifySeq)
                        return;
                    verifyStatus.textContent = '✗ ' + T('验签失败：{e}', { e: window.api.errText(e) });
                    verifyStatus.style.color = 'var(--danger-text)';
                    return;
                }
                if (seq !== verifySeq)
                    return;
                let msg;
                if (res.ok)
                    msg = T('签名验证通过');
                else
                    msg = verifyFailureText(res);
                verifyStatus.textContent = (res.ok ? '✓ ' : '✗ ') + msg;
                verifyStatus.style.color = res.ok ? 'var(--success-text)' : 'var(--danger-text)';
                verifyOut.textContent = res.ok ? T('算法：{alg}', { alg: res.alg }) : '';
            }
            async function loadDemo() {
                const header = { alg: 'HS256', typ: 'JWT' };
                const payload = { sub: '1234567890', name: 'hehe', iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600 };
                const enc = (obj) => window.JwtDebug.b64urlEncode(new TextEncoder().encode(JSON.stringify(obj)));
                const input = enc(header) + '.' + enc(payload);
                const secret = 'demo-secret';
                try {
                    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
                    const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(input)));
                    tokenIn.value = input + '.' + window.JwtDebug.b64urlEncode(sig);
                    keyIn.value = secret;
                    fire();
                }
                catch (e) {
                    toast(T('示例生成失败：{e}', { e: window.api.errText(e) }), 'error');
                }
            }
            page.appendChild(div('card', div('card-title', T('令牌'), status), tokenIn, div('form-row', btn(T('解析'), 'btn-sm btn-primary', fire), btn(T('验证签名'), 'btn-sm btn-secondary', () => { doVerify(); }), btn(T('示例'), 'btn-sm btn-text', () => { loadDemo(); }))));
            page.appendChild(div('card', div('card-title', T('Header')), headerOut, div('form-row', btn(T('复制 Header'), 'btn-sm btn-secondary', () => copyText(headerOut.value)))));
            page.appendChild(div('card', div('card-title', T('Payload')), payloadOut, div('form-row', btn(T('复制 Payload'), 'btn-sm btn-secondary', () => copyText(payloadOut.value)))));
            page.appendChild(div('card', div('card-title', T('时间与状态')), claimsBox));
            page.appendChild(div('card', div('card-title', T('验签密钥'), verifyStatus), keyIn, div('form-row', btn(T('验证签名'), 'btn-sm btn-primary', () => { doVerify(); })), verifyOut));
            tokenIn.addEventListener('input', window.ui.debounce(fire, 300));
        }
    });
})();
