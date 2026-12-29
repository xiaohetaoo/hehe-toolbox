/* 模块：安全与密码 —— 密码生成 / 强度检测 / 剪贴板历史 */
(function () {
    const Channels = window.Channels; // IPC 通道名常量（见 lib/channels.js）
    const { register } = window.Registry;
    /* Lint 说明：该处历史豁免已移除。 */
    const { div, btn, toast, copyText, fmtDate, switchEl } = window.ui;
    const { invoke } = window.api;
    const MOD = 'security';
    const T = (zh, vars) => (typeof TT === 'function' ? TT('security', zh, vars) : zh);
    register({ i18n: true,
        id: 'password-gen', name: '密码生成器', nameEn: 'Password Generator', module: MOD, icon: 'key',
        desc: '自定义长度与字符集的高强度随机密码', descEn: 'Generate strong random passwords with custom length and character sets',
        keywords: ['密码', '随机', 'password'],
        render(page) {
            const lenIn = h('input', { type: 'number', class: 'input input-sm', value: '16', min: '4', max: '128', style: { width: '80px' } });
            const countIn = h('input', { type: 'number', class: 'input input-sm', value: '5', min: '1', max: '50', style: { width: '70px' } });
            const sets = [
                ['upper', T('大写 A-Z'), true], ['lower', T('小写 a-z'), true], ['digit', T('数字 0-9'), true],
                ['symbol', T('符号 !@#$%'), true], ['noAmbiguous', T('排除易混淆 (0O1lI)'), false]
            ];
            const boxes = sets.map(([id, label, checked]) => {
                const el = h('label', { class: 'field-hint', style: { marginRight: '12px' } }, h('input', { type: 'checkbox', class: 'checkbox', checked, dataset: { set: id } }), ' ' + label);
                return el;
            });
            const out = div('');
            function scorePwd(p) {
                let pool = 0;
                if (/[a-z]/.test(p))
                    pool += 26;
                if (/[A-Z]/.test(p))
                    pool += 26;
                if (/\d/.test(p))
                    pool += 10;
                if (/[^a-zA-Z0-9]/.test(p))
                    pool += 25;
                return Math.round(p.length * Math.log2(Math.max(pool, 2)));
            }
            function gen() {
                let chars = '';
                const get = (id) => { const box = boxes.find((b) => b.querySelector('input').dataset.set === id); return !!(box && box.querySelector('input').checked); };
                if (get('upper'))
                    chars += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
                if (get('lower'))
                    chars += 'abcdefghijklmnopqrstuvwxyz';
                if (get('digit'))
                    chars += '0123456789';
                if (get('symbol'))
                    chars += '!@#$%^&*()-_=+[]{};:,.<>?/~';
                if (get('noAmbiguous'))
                    chars = [...chars].filter(c => !'0O1lI|`'.includes(c)).join('');
                if (!chars) {
                    out.innerHTML = '<div class="field-err">' + T('请至少选择一种字符集') + '</div>';
                    return;
                }
                const len = Math.min(128, Math.max(4, parseInt(lenIn.value) || 16));
                const n = Math.min(50, Math.max(1, parseInt(countIn.value) || 5));
                out.innerHTML = '';
                for (let i = 0; i < n; i++) {
                    /* 【消除取模偏差】x % chars.length 会让靠前的字符出现概率略高：
                     * 2^32 不能被字符集长度整除时，余数小的那几个字符多出一次机会。
                     * 虽然差异很小，但这是「安全与密码」模块，不该有已知偏差。
                     * 用拒绝采样：只接受落在「可整除区间」内的随机数，否则重新取。
                     * 字符集常见长度（62/87 等），被拒概率 < 1/10^7，性能无影响。 */
                    const cLen = chars.length;
                    const limit = Math.floor(0x100000000 / cLen) * cLen; // 可整除的上界
                    /* 【变量名不能叫 out】
                     * 外层 `const out = div('')` 是结果容器；这里再声明 `const out = []`
                     * 会把它遮蔽掉，循环结束后 `out.appendChild(...)` 就变成
                     * 「对数组调 appendChild」→ TypeError。
                     * 后果很具体：点「生成」毫无反应、控制台只有一行报错，
                     * 密码一个都生成不出来 —— 这个工具从写下这段代码起就是坏的。
                     * 改名 buf，并在循环里直接往容器追加行。 */
                    const buf = [];
                    while (buf.length < len) {
                        const arr = new Uint32Array(len - buf.length);
                        crypto.getRandomValues(arr);
                        for (const x of arr) {
                            if (x < limit)
                                buf.push(chars[x % cLen]);
                            else { /* 落在偏差区，丢弃重取 */ }
                            if (buf.length >= len)
                                break;
                        }
                    }
                    const pwd = buf.join('');
                    const strength = scorePwd(pwd);
                    out.appendChild(div('form-row', h('span', { class: 'mono', style: { flex: '1', fontSize: '14px', userSelect: 'text' } }, pwd), strengthTag(strength), btn(T('复制'), 'btn-sm btn-text', () => copyText(pwd))));
                }
            }
            function strengthTag(s) {
                const map = [[30, T('弱'), 'tag-red'], [50, T('中'), 'tag-orange'], [70, T('强'), 'tag-blue'], [Infinity, T('极强'), 'tag-green']];
                const [, name, cls] = map.find(([min]) => s < min) || map[3];
                return h('span', { class: 'tag ' + cls, style: { width: '44px', justifyContent: 'center' } }, name);
            }
            page.appendChild(div('card', div('card-title', T('生成选项')), div('form-row', h('span', { class: 'form-label' }, T('长度')), lenIn, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('数量')), countIn), div('form-row', ...boxes)));
            page.appendChild(div('card', div('card-title', T('密码列表')), btn(T('生成'), 'btn-primary', gen, 'dice'), div('', out)));
            gen();
        }
    });
    register({ i18n: true,
        id: 'password-strength', name: '密码强度检测', nameEn: 'Password Strength', module: MOD, icon: 'shield',
        desc: '评估密码强度等级（熵值估算），给出优化建议', descEn: 'Estimate password strength and see what to improve',
        keywords: ['强度', '检测', '熵'],
        render(page) {
            /* 【autocomplete / spellcheck 必须关掉】输入的是真实密码：
             * 浏览器自动填充会把密码存进用户资料，拼写检查会把它送进输入法的
             * 学习词库甚至云端候选；这一页只做本地熵估算，不该让密码离开这个框。 */
            const pwdIn = h('input', { type: 'text', class: 'input', autocomplete: 'off', spellcheck: 'false', placeholder: T('输入要检测的密码（仅本地计算，不上传）'), style: { flex: '1', fontSize: '16px' } });
            const bar = div('progress', div('progress-fill'));
            bar.style.margin = '12px 0';
            const level = h('div', { style: { fontWeight: 600, fontSize: '18px' } }, '');
            const suggestions = div('');
            const commonList = ['123456', 'password', '12345678', 'qwerty', '111111', '123123', 'abc123', '123456789', '1234567890', 'password1', 'admin', 'iloveyou', '000000', '666666', '888888', 'qwertyuiop', '1qaz2wsx', 'aa123456'];
            function passwordPool(p) {
                let pool = 0;
                if (/[a-z]/.test(p))
                    pool += 26;
                if (/[A-Z]/.test(p))
                    pool += 26;
                if (/\d/.test(p))
                    pool += 10;
                if (/[^a-zA-Z0-9]/.test(p))
                    pool += 33;
                return pool;
            }
            function passwordRules(p, baseEntropy, commonWords) {
                let entropy = baseEntropy;
                const tips = [];
                if (commonWords.includes(p.toLowerCase())) {
                    entropy = Math.min(entropy, 10);
                    tips.push(T('⚠ 这是常见弱密码，极易被字典破解'));
                }
                if (/^(.)\1+$/.test(p)) {
                    entropy = Math.min(entropy, 8);
                    tips.push(T('⚠ 全部字符相同'));
                }
                if (/^(012|123|234|345|456|567|678|789|abc|bcd|qwe|asd|zxc)/i.test(p)) {
                    entropy *= 0.7;
                    tips.push(T('⚠ 包含连续键盘/顺序序列'));
                }
                if (p.length < 8)
                    tips.push(T('长度不足 8 位，建议至少 12 位'));
                if (!/[A-Z]/.test(p))
                    tips.push(T('建议添加大写字母'));
                if (!/\d/.test(p))
                    tips.push(T('建议添加数字'));
                if (!/[^a-zA-Z0-9]/.test(p))
                    tips.push(T('建议添加特殊符号'));
                if (/^\d+$/.test(p))
                    tips.push(T('纯数字密码建议改用混合字符'));
                return { entropy, tips };
            }
            function analyze() {
                const p = pwdIn.value;
                suggestions.innerHTML = '';
                if (!p) {
                    bar.firstChild.style.width = '0';
                    level.textContent = '';
                    return;
                }
                const ruled = passwordRules(p, p.length * Math.log2(Math.max(passwordPool(p), 2)), commonList);
                const entropy = ruled.entropy;
                const tips = ruled.tips;
                const pct = Math.min(100, entropy / 100 * 100);
                bar.firstChild.style.width = pct + '%';
                let lv, color;
                if (entropy < 35) {
                    lv = T('弱');
                    color = 'var(--danger-text)';
                }
                else if (entropy < 60) {
                    lv = T('中');
                    color = 'var(--warning-text)';
                }
                else if (entropy < 90) {
                    lv = T('强');
                    color = 'var(--primary-text)';
                }
                else {
                    lv = T('极强');
                    color = 'var(--success-text)';
                }
                level.textContent = T('{v0}（熵约 {v1} bit）', { v0: lv, v1: Math.round(entropy) });
                level.style.color = color;
                bar.firstChild.style.background = color;
                if (entropy >= 60)
                    tips.unshift(T('✓ 暴力破解难度较高，可用于重要账户'));
                const crackTime = estimateCrack(entropy);
                suggestions.appendChild(div('form-row', h('span', { class: 'field-hint' }, T('暴力穷举估算（10¹¹ 次/秒 GPU 集群）：{v0}', { v0: crackTime }))));
                for (const t of tips)
                    suggestions.appendChild(div('form-row', h('span', { class: 'field-hint' }, t)));
            }
            function estimateCrack(bits) {
                /* 用对数分档：直接 Math.pow(2, bits) 在 1024 bit 以上会溢出成 Infinity
                   （输入 157 位以上混合字符就会触发），显示「Infinity 亿年」；
                   即使用 64 位这种常见长密码，也会给出「1.9e50 亿年」这种没法读的数字。 */
                const log10Seconds = bits * Math.LN2 / Math.LN10 - 11;
                if (log10Seconds < 0)
                    return T('瞬间破解');
                // 约 1.4e14 年 ≈ 宇宙年龄的 1 万倍，再往上给个上限文案即可
                const MAX_LOG10_SECONDS = Math.log10(1.4e14 * 86400 * 365);
                if (log10Seconds > MAX_LOG10_SECONDS)
                    return T('远超宇宙年龄');
                const seconds = Math.pow(10, log10Seconds);
                if (seconds < 3600)
                    return Math.ceil(seconds / 60) + T(' 分钟');
                if (seconds < 86400)
                    return Math.ceil(seconds / 3600) + T(' 小时');
                if (seconds < 86400 * 365)
                    return Math.ceil(seconds / 86400) + T(' 天');
                const years = seconds / 86400 / 365;
                if (years < 1e4)
                    return Math.ceil(years) + T(' 年');
                if (years < 1e8)
                    return (years / 1e4).toFixed(1) + T(' 万年');
                return (years / 1e8).toFixed(1) + T(' 亿年');
            }
            pwdIn.addEventListener('input', window.ui.debounce(analyze, 200));
            page.appendChild(div('card', div('card-title', T('密码')), div('form-row', pwdIn), bar, level, suggestions));
        }
    });
    register({ i18n: true,
        id: 'clipboard-history', name: '剪贴板历史', nameEn: 'Clipboard History', module: MOD, icon: 'clipboard',
        desc: '自动记录文本/图片剪贴板历史，支持检索与一键复用', descEn: 'Keep a searchable history of copied text and images, filter by type',
        keywords: ['剪贴板', '历史', 'clipboard', '粘贴'],
        render(page) {
            const alive = () => page.isConnected !== false;
            const list = div('');
            const searchIn = h('input', { class: 'input input-sm', placeholder: T('搜索历史…'), style: { flex: '1' } });
            /* 类型筛选。
             * 【第一版只有 全部/文本/图片 三档，仍然不够用】
             * 用户的实际诉求是"我想找上次复制的那段 JSON"或"那个网址"。
             * 只分文本/图片时，上百条文本混在一起，搜索还得记得关键字。
             * 所以把文本再细分，判据直接复用 lib/clip-analyze.js —— 它本来
             * 就是"内容 → 类型"的唯一实现，这里不另写一套正则（否则两处
             * 判定规则必然漂移）。增加的档位：网址 / JSON / 代码（哈希·JWT·颜色）。
             * 图片与其它保持不变。 */
            let typeFilter = 'all'; // all | text | image | url | json | misc
            /* 每条文本的类型缓存：同一份历史在多次 render 之间反复分类很浪费，
             * 而分类要跑 JSON.parse（大 JSON 更贵）。用 WeakMap 挂在条目对象上，
             * 条目被淘汰时缓存跟着回收，不会泄漏。 */
            const kindCache = new WeakMap();
            function kindOf(item) {
                if (!item || typeof item !== 'object')
                    return 'text'; // 条目级坏数据不应让整页抛
                if (item.type === 'image')
                    return 'image';
                const hit = kindCache.get(item);
                if (hit)
                    return hit;
                let k = 'text';
                try {
                    const C = window.ClipAnalyze;
                    if (C) {
                        const r = C.analyze({ text: typeof item.content === 'string' ? item.content : '' });
                        if (r.kind === 'url')
                            k = 'url';
                        else if (r.kind === 'json')
                            k = 'json';
                        else if (r.kind === 'hash' || r.kind === 'jwt' || r.kind === 'color' || r.kind === 'timestamp')
                            k = 'misc';
                    }
                }
                catch (e) { /* 分类失败就当普通文本 */ }
                kindCache.set(item, k);
                return k;
            }
            const typeBtns = {};
            function makeTypeBtn(key, label) {
                const b = btn(label, 'btn-sm btn-secondary', () => {
                    typeFilter = key;
                    for (const [k, el] of Object.entries(typeBtns))
                        el.className = 'btn btn-sm btn-seg ' + (k === key ? 'btn-primary' : 'btn-secondary');
                    render();
                });
                b.classList.add('btn-seg');
                typeBtns[key] = b;
                return b;
            }
            const watchSw = switchEl(false, (v) => {
                watching = v;
                const my = ++watchGen;
                if (v) {
                    const start = () => { if (watching && my === watchGen)
                        poll(my); };
                    if (loadDone)
                        start();
                    else
                        loadPromise.then(start);
                }
                else if (timer) {
                    clearTimeout(timer);
                    timer = null;
                }
            });
            /* ---- 敏感内容自动过期 ----
             * 开关状态落在 settings.clipSensitiveTtl（分钟，0 = 关闭）。
             * 用分钟数而不是布尔：以后想加"30 分钟/1 小时/1 天"三档只改常量表，
             * 不用再加一个键。 */
            const SENSITIVE_TTL_MIN = 10;
            let sensitiveTouched = false, sensitiveTtl = 0;
            const sensitiveSw = switchEl(false, async (v) => {
                sensitiveTouched = true;
                sensitiveTtl = v ? SENSITIVE_TTL_MIN : 0;
                try {
                    await invoke(Channels.CHANNELS.STORE.SET, 'settings.clipSensitiveTtl', sensitiveTtl);
                }
                catch (e) { }
                if (v)
                    sweepSensitive().catch(() => { });
                render();
            });
            /* 上次清理时间：开关开着时也要定期扫，不能只在进页面/切换开关时扫。
             * 否则用户开着剪贴板历史几小时，过期的凭据仍一直留在内存与磁盘里。 */
            let lastSweepAt = 0;
            /* 载入用户的开关状态 */
            invoke(Channels.CHANNELS.STORE.GET, 'settings.clipSensitiveTtl', 0).then((v) => {
                /* 慢响应回来时用户已经拨过开关：不能拿旧值覆盖刚做的选择。 */
                if (sensitiveTouched)
                    return;
                sensitiveTtl = Number(v) || 0;
                /* 【必须走 set() 而不是 classList.add('on')】switchEl 的状态有两份：
                 * class 'on'（视觉）与 aria-checked（读屏）。只改 class 的话，
                 * 开关看起来是开的，读屏却播报「已关闭」—— 两份状态从此分叉，
                 * 用户下一次点击的 toggle 结果也与预期相反。set() 一次同步两份。 */
                try {
                    if (sensitiveTtl > 0)
                        sensitiveSw.set(true);
                }
                catch (e) { }
            }).catch(() => { });
            /* 敏感内容的形态判据在 lib/sensitive.js —— 抽到 lib 是为了能在
             * Node 里直接单测（写在这里就只能靠真机 E2E，而 E2E 在 CI 会 SKIP，
             * 等于这条判据没有守卫）。判据的取舍原则见那个文件的说明。
             *
             * 这里不另包一层 isSensitive：sweepSensitive 直接调 S.pickExpired，
             * 那是同一个文件里的纯函数，已经包含"判敏感 + 判过期 + 尊重置顶"三件事。 */
            /* 清掉过期的敏感条目。返回删掉几条（0 表示没动，不写盘）。 */
            async function sweepSensitive() {
                if (!(sensitiveTtl > 0))
                    return 0;
                lastSweepAt = Date.now();
                const S = window.Sensitive;
                if (!S || !S.pickExpired)
                    return 0;
                const r = S.pickExpired(history, { ttlMinutes: sensitiveTtl, now: Date.now() });
                if (!r.drop.length)
                    return 0;
                const myVersion = historyVersion;
                history = r.keep;
                await dropImages(r.drop);
                /* 清理过程中用户可能点了「清空历史」：不要再用旧数组写回磁盘。 */
                if (myVersion !== historyVersion)
                    return 0;
                await invoke(Channels.CHANNELS.STORE.SET, 'clipHistory', history);
                try {
                    if (alive())
                        toast(T('已自动清理 ') + r.drop.length + T(' 条敏感记录（超过 ') + sensitiveTtl + T(' 分钟）'), 'info', 3000);
                }
                catch (e) { }
                return r.drop.length;
            }
            let watching = false, timer = null, lastClip = '', watchGen = 0;
            let loadDone = false, loadResolve = null, historyVersion = 0;
            const loadPromise = new Promise((resolve) => { loadResolve = resolve; });
            /* 隐私暂停：设置页写 settings.clipPaused，同时更新 window.__clipPaused。
             * 这里先读一次，保证直接打开本页（没走设置页）时也尊重上次的选择。 */
            invoke(Channels.CHANNELS.STORE.GET, 'settings.clipPaused', false)
                .then((v) => {
                window.__clipPaused = v === true;
                if (pausedHint)
                    pausedHint.hidden = !window.__clipPaused;
            })
                .catch(() => { });
            /* 【清理必须把 UI 也复位】
             * 原来只把 watching/timer 置停，开关控件仍显示「开」。
             * 保活复用后（见下一条 onEnter）界面会显示"开着但其实没在采"，
             * 而且用户若以为还开着就不会重新打开。
             * 这里把开关打回 off —— 用 .set(false) 同时同步 class 与 aria-checked
             * （switchEl 有两份状态，只改 class 会让读屏播报与实际相反）。 */
            function stopWatch() {
                watching = false;
                watchGen++;
                if (timer) {
                    clearTimeout(timer);
                    timer = null;
                }
                try {
                    watchSw.set(false);
                }
                catch (e) { }
            }
            /* 【页面生命周期】stopWatch 是本地函数，交给统一接入；
             * 模块缺失时是空壳，但 onLeave 仍会调用它。 */
            const lcClip = window.registerPageLifecycle
                ? window.registerPageLifecycle('clipboard-history', { onLeave() { stopWatch(); } })
                : null;
            if (!lcClip)
                window.App.onCleanup(stopWatch);
            /* 【复用回来时再复位一次】
             * 理论上 stopWatch 在离开时已经执行过、开关已经是关的；
             * 但保活复用的是**同一块 DOM**，而 switchEl 的内部状态与 DOM class
             * 分属两份数据 —— 任何一次渲染层重建（如语言切换）都可能让视觉与
             * 实际分叉。这里在每次复用回来时按真实状态重刷一次，成本极低
             * （只是一个 class + aria 属性），但能杜绝"显示开着却没在采"。
             * 注意：**不能自动重新开启**——用户切走时它是关的，回来也该是关的。 */
            if (window.App.onEnter) {
                window.App.onEnter(() => {
                    if (!watching) {
                        try {
                            watchSw.set(false);
                        }
                        catch (e) { }
                    }
                    if (pausedHint)
                        pausedHint.hidden = !window.__clipPaused;
                });
            }
            let history = [];
            /* 历史图片缩略图的 dataURL 缓存（按落盘路径）。见 render() 里的说明：
             * render 触发极密，没有缓存时每次都要把全部历史图片重读一遍。
             * 设上限是因为 dataURL 本身不小（一张 1080p 截图 base64 约 1~3 MB），
             * 历史上限可调到 1000 条，全缓存会吃掉 GB 级内存。
             * 超限时丢最早插入的键（Map 保持插入序），下次 render 再读一次即可，行为不变。 */
            const thumbCache = new Map();
            /* 落盘文件可能是 png/jpg/webp/gif，data URL 的 MIME 必须跟后缀一致，
             * 不能统一写死 image/png。 */
            function fileDataUrl(file, b64) {
                const ext = String(file || '').toLowerCase().split('.').pop();
                const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg'
                    : ext === 'webp' ? 'image/webp'
                        : ext === 'gif' ? 'image/gif' : 'image/png';
                return 'data:' + mime + ';base64,' + b64;
            }
            const THUMB_CACHE_MAX = 120;
            function cacheThumb(file, dataUrl) {
                if (!file)
                    return;
                if (thumbCache.size >= THUMB_CACHE_MAX && !thumbCache.has(file)) {
                    const oldest = thumbCache.keys().next();
                    if (!oldest.done)
                        thumbCache.delete(oldest.value);
                }
                thumbCache.set(file, dataUrl);
            }
            /* 【两条裁剪路径必须共用同一个上限】
             * 原来文本路径写 `history.slice(0, 200)`、图片路径调 `trimHistory(history, 100)`
             * —— 截一张图就可能把整条历史（含文本）从 200 砍到 100，用户没做任何"清理"操作
             * 却丢掉一半记录，而且这种缩水完全无声。
             * 另外文本那条没走 trimHistory，于是被挤出的图片条目对应的
             * clip-img/*.png 永远不会被回收，文件无限堆积。 */
            /* 【上限现在可配置】设置 → 通用 → 剪贴板历史条数（50~1000）。
             * 用函数而不是常量：用户在设置页改完，回到这个工具页就该按新值裁剪，
             * 而常量在模块加载时就定死了，改完必须重启才生效。
             * 取不到（极端时序）时 Prefs.get 会返回规格里的默认值 200，不会 undefined。 */
            function historyLimit() {
                const v = window.Prefs && window.Prefs.get('clipHistoryLimit');
                return (typeof v === 'number' && v > 0) ? v : 200;
            }
            // 删除条目时连带删掉它落盘的图片文件（否则 clip-img 会无限堆积）
            async function dropImages(entries) {
                const files = (entries || []).filter((x) => x && x.type === 'image' && x.file).map((x) => x.file || '');
                if (!files.length)
                    return;
                /* 缓存必须同步失效：文件即将被删，留着 dataURL 会让「删除后又出现在
                 * 列表里」的旧条目仍能「复制图片」成功，与磁盘上的实际情况不符。 */
                for (const f of files)
                    thumbCache.delete(f);
                try {
                    await invoke(Channels.CHANNELS.CLIP.REMOVE_IMAGES, files);
                }
                catch (e) { }
            }
            /* 按统一上限裁剪：**任何**被淘汰的条目（文本或图片）都先走 dropImages，
             * 再截断。这样「文本把图片挤出列表」时对应的 png 也会被回收。 */
            /* Lint 说明：该处历史豁免已移除。 */
            async function trimHistory(items) {
                const cap = historyLimit();
                if (items.length <= cap)
                    return items;
                const dropped = items.slice(cap);
                await dropImages(dropped);
                return items.slice(0, cap);
            }
            async function load() {
                const startVersion = historyVersion;
                try {
                    const raw = await invoke(Channels.CHANNELS.STORE.GET, 'clipHistory', []);
                    /* 读取期间用户已点「清空历史」：不能用旧数据把清空结果覆盖掉。 */
                    if (historyVersion !== startVersion)
                        return;
                    /* 锁的是：clipHistory 被手改成对象/字符串后，下面会直接
                     * history.unshift / sweepSensitive 的 filter 抛，页面只剩一个空列表；
                     * 用户既录不进新内容，也没法手动清理。 */
                    history = (Array.isArray(raw) ? raw : []).filter((x) => x && typeof x === 'object'
                        && (x.type === 'text' ? typeof x.content === 'string' : (x.type === 'image' && typeof x.file === 'string')));
                    /* 每次进页面先扫一次过期敏感条目 —— 用户可能几天没打开这个工具，
                     * 期间过期的凭据一直躺在磁盘上。 */
                    try {
                        await sweepSensitive();
                    }
                    catch (e) { }
                    render();
                }
                catch (e) {
                    if (historyVersion === startVersion)
                        render();
                }
                finally {
                    loadDone = true;
                    if (loadResolve)
                        loadResolve();
                }
            }
            // 单条文本上限：条数 × 单条体积决定 hehe-data.json 的大小，而 store 是
            // 整文件 JSON.stringify + 同步写盘，单条太大时卡死的不只是剪贴板功能。
            // 超出部分只保留开头用于检索、并在界面上标注"已截断"？不——截断后复制
            // 会给用户错误内容，所以超长条目干脆不入库，只提示一次。
            // 【现在可配置】设置 → 通用 → 单条剪贴板上限（16~4096 KB）。
            function textLimitBytes() {
                const kb = window.Prefs && window.Prefs.get('clipTextLimitKB');
                const n = (typeof kb === 'number' && kb > 0) ? kb : 256;
                return n * 1024;
            }
            let limitWarned = false;
            /* 与 limitWarned 分开：文本超限与图片落盘失败是两件事，
             * 共用一个标志会让先发生的那条把另一条的提示吞掉。 */
            let imgSaveWarned = false;
            /* 【上限必须按字节判，不能按字符串长度】
             * 设置项与函数名都写着「KB（字节）」，而 String.length 是 UTF-16
             * 码元数。中文场景下 1 个 length 单位 = 3 字节（UTF-8，且 JSON.stringify
             * 不转义中文），所以 limit = kb*1024 与实际占用最多差 3 倍 ——
             * 设 256KB 时历史库单条能涨到约 768KB，而这条上限存在的全部意义
             * 就是「别让 store 的整文件 JSON.stringify 卡住」。
             *
             * 【先做廉价预筛，再精确测量】
             * TextEncoder 要把整串走一遍；而这个函数在 1.2 秒一次的轮询里
             * 每条新剪贴板内容都会调一次。UTF-8 每码元最多 3 字节
             * （BMP 内 3 字节；星形平面按代理对算 2 个码元 / 4 字节，比值 2），
             * 所以 length * 3 <= limit 时**必然**不超限，可以直接放行，
             * 省掉绝大多数正常文本的编码开销。 */
            function utf8Bytes(text) {
                const s = String(text == null ? '' : text);
                if (typeof TextEncoder !== 'undefined')
                    return new TextEncoder().encode(s).length;
                /* 极老环境兜底：按码元粗估，宁可多算不漏算。 */
                return s.length * 3;
            }
            function admitText(text) {
                const limit = textLimitBytes();
                if (text.length * 3 <= limit)
                    return text; // 廉价预筛：必然不超
                if (utf8Bytes(text) <= limit)
                    return text;
                if (!limitWarned) {
                    limitWarned = true;
                    try {
                        toast(T('单条文本超过 {v0}KB，已跳过记录（避免历史库撑爆）', { v0: Math.round(limit / 1024) }), 'warn', 4000);
                    }
                    catch (e) { }
                }
                return null;
            }
            async function maybeSweepSensitive(my) {
                /* 每 60 秒扫一次过期敏感条目。放在 poll 里而不是另起 interval：
                 * 同一页面只需要一个轮询；多一个定时器就多一处切页清理。 */
                if (sensitiveTtl > 0 && Date.now() - lastSweepAt > 60000) {
                    try {
                        if (await sweepSensitive()) {
                            if (!watching || my !== watchGen)
                                return;
                            render();
                        }
                    }
                    catch (e) { }
                }
            }
            async function finishPollEntry(nextHistory, my, pollVersion) {
                if (!watching || my !== watchGen)
                    return;
                /* 期间用户点了「清空历史」：本轮结果作废，绝不能再写回旧数组。 */
                if (pollVersion === historyVersion) {
                    history = nextHistory;
                    await invoke(Channels.CHANNELS.STORE.SET, 'clipHistory', history);
                    if (!watching || my !== watchGen)
                        return;
                    render();
                }
            }
            async function recordPollText(text, my, pollVersion) {
                lastClip = text;
                const okText = admitText(text);
                /* 超长文本不入库，但仍要继续轮询；这里也不能在停止后重排 */
                if (okText === null)
                    return;
                history.unshift({ type: 'text', content: okText, time: Date.now() });
                /* 必须走 trimHistory：它会回收被挤出上限的图片文件。
                 * 直接 slice(0, 200) 会让图片条目"消失但文件还在"。 */
                const nextHistory = await trimHistory(history);
                await finishPollEntry(nextHistory, my, pollVersion);
            }
            function warnImageSaveFail() {
                if (imgSaveWarned)
                    return;
                imgSaveWarned = true;
                try {
                    if (alive())
                        toast(T('剪贴板图片保存失败，本条未记录'), 'warn', 4000);
                }
                catch (e2) { }
            }
            async function recordPollImage(img, my, pollVersion) {
                lastClip = img;
                /* 图片落盘为文件，避免 dataURL 撑爆 store JSON。
                 * 落盘失败时不退回 dataURL，只说明一次原因（与超长文本同一口径）。 */
                let entry = null;
                try {
                    const r = await invoke(Channels.CHANNELS.CLIP.SAVE_IMAGE, img);
                    if (!watching || my !== watchGen || pollVersion !== historyVersion) {
                        /* 落盘期间用户关掉了记录、离开页面或清空历史：把刚写的孤儿图删掉。 */
                        try {
                            await invoke(Channels.CHANNELS.CLIP.REMOVE_IMAGES, [r.path]);
                        }
                        catch (e3) { }
                        if (!watching || my !== watchGen)
                            return;
                    }
                    else {
                        entry = { type: 'image', file: r.path, time: Date.now() };
                    }
                }
                catch (e) {
                    warnImageSaveFail();
                }
                if (entry) {
                    history.unshift(entry);
                    const nextHistory = await trimHistory(history);
                    await finishPollEntry(nextHistory, my, pollVersion);
                }
            }
            async function pollTickBody(my, pollVersion) {
                try {
                    const text = await invoke(Channels.CHANNELS.CLIP.READ_TEXT);
                    if (!watching || my !== watchGen)
                        return;
                    if (text && text !== lastClip) {
                        await recordPollText(text, my, pollVersion);
                    }
                    else if (!text) {
                        const img = await invoke(Channels.CHANNELS.CLIP.READ_IMAGE);
                        if (!watching || my !== watchGen)
                            return;
                        if (img && img !== lastClip)
                            await recordPollImage(img, my, pollVersion);
                        else if (!img)
                            lastClip = '';
                    }
                }
                catch (e) { /* browser */ }
            }
            async function poll(my) {
                if (!watching || my !== watchGen)
                    return;
                /* 【本轮的「历史代」快照】clearAll 会 historyVersion++ 并把 history
                 * 换成新数组。poll 在 trimHistory / SAVE_IMAGE 这些 await 期间完全没有
                 * 防护：清空完成后，旧 poll 拿着清空前捕获的数组继续 trimHistory，
                 * 回来把 history 赋成旧数组并 STORE.SET 写回磁盘。 */
                const pollVersion = historyVersion;
                await maybeSweepSensitive(my);
                /* 设置里暂停后不再读取剪贴板；定时器继续跑，用户取消暂停后
                 * 下一拍就能恢复，不需要重新进页面。 */
                if (window.__clipPaused) {
                    if (!watching || my !== watchGen)
                        return;
                    timer = setTimeout(() => poll(my), 1200);
                    return;
                }
                await pollTickBody(my, pollVersion);
                /* 【关闭开关的瞬间可能正卡在上面的 await 里】
                 * 用代数判断：旧轮直接退出，且不碰新一轮的 timer。 */
                if (my !== watchGen)
                    return;
                if (!watching) {
                    timer = null;
                    return;
                }
                timer = setTimeout(() => poll(my), 1200);
            }
            let histRenderSeq = 0;
            function makePinBtn(item) {
                return btn(item.pinned ? T('取消置顶') : T('置顶'), 'btn-sm btn-text', async () => {
                    item.pinned = !item.pinned;
                    /* 【写盘失败必须回滚】置顶是纯偏好、删掉一条历史却是"用户以为删干净了" —— 两种都要
                     * 让界面与文件保持一致。 */
                    try {
                        await invoke(Channels.CHANNELS.STORE.SET, 'clipHistory', history);
                    }
                    catch (e) {
                        item.pinned = !item.pinned;
                        if (!alive())
                            return;
                        toast(T('保存失败：') + window.api.errText(e), 'error');
                        render();
                        return;
                    }
                    if (alive())
                        render();
                });
            }
            function makeCopyBtn(item, contentRef) {
                return btn(item.type === 'text' ? T('复制') : T('复制图片'), 'btn-sm btn-text', async () => {
                    try {
                        if (item.type === 'text')
                            await invoke(Channels.CHANNELS.CLIP.WRITE_TEXT, item.content);
                        else {
                            /* 复制必须读原图：缩略图缓存只用于列表显示，不能拿来写剪贴板 */
                            let du = contentRef;
                            if (!du && item.file) {
                                const r = await invoke(Channels.CHANNELS.FS.READ_FILE_B64, item.file);
                                du = fileDataUrl(item.file, r.b64);
                            }
                            if (!du) {
                                if (alive())
                                    toast(T('图片文件已不存在，无法复制'), 'warn');
                                return;
                            }
                            await invoke(Channels.CHANNELS.CLIP.WRITE_IMAGE, du);
                        }
                        if (alive())
                            toast(T('已复制'), 'success', 1000);
                    }
                    catch (e) {
                        if (alive())
                            toast(window.api.errText(e), 'error');
                    }
                });
            }
            function makeDeleteBtn(item) {
                return btn(T('删除'), 'btn-sm btn-text', async () => {
                    const idx = history.indexOf(item);
                    if (idx < 0)
                        return;
                    const backup = history.slice();
                    history.splice(idx, 1);
                    /* 【先落盘再删图片】顺序反过来的话，写盘失败时图片已经被删掉，
                     * 条目却还留在历史里 —— 点开是一张打不开的空图。写盘成功才回收
                     * 文件；失败则整条恢复，界面与磁盘始终一致。 */
                    try {
                        await invoke(Channels.CHANNELS.STORE.SET, 'clipHistory', history);
                    }
                    catch (e) {
                        history = backup;
                        if (!alive())
                            return;
                        toast(T('删除失败：') + window.api.errText(e), 'error');
                        render();
                        return;
                    }
                    await dropImages([item]);
                    if (alive())
                        render();
                });
            }
            function makeTextBlock(item) {
                const pre = h('div', { class: 'mono', style: { fontSize: '12px', color: 'var(--text-2)', whiteSpace: 'pre-wrap', wordBreak: 'break-all', maxHeight: '100px', overflow: 'hidden', userSelect: 'text' } }, (item.content || '').length > 500 ? (item.content || '').slice(0, 500) + '…' : (item.content || ''));
                pre.addEventListener('dblclick', async () => {
                    try {
                        await invoke(Channels.CHANNELS.CLIP.WRITE_TEXT, item.content);
                        if (alive())
                            toast(T('已复制'), 'success', 1000);
                    }
                    catch (e) {
                        if (alive())
                            toast(window.api.errText(e), 'error');
                    }
                });
                return pre;
            }
            function makeImageBlock(card, item, contentRef) {
                /* 【不能给 src 传空串】src="" 会按文档 URL 解析，浏览器真的会去
                 * 请求一次当前页面当图片。没有缓存时干脆不设 src，交给下面的异步读盘填。 */
                const imgEl = h('img', { src: contentRef || undefined, alt: T('剪贴板历史图片'), style: { maxWidth: '100%', maxHeight: '160px', borderRadius: '6px', cursor: 'pointer' } });
                imgEl.addEventListener('click', async () => {
                    try {
                        let du = contentRef;
                        if (!du && item.file) {
                            const r = await invoke(Channels.CHANNELS.FS.READ_FILE_B64, item.file);
                            du = fileDataUrl(item.file, r.b64);
                        }
                        if (du) {
                            await invoke(Channels.CHANNELS.CLIP.WRITE_IMAGE, du);
                            if (alive())
                                toast(T('已复制'), 'success', 1000);
                        }
                        else if (alive())
                            toast(T('图片文件已不存在，无法复制'), 'warn');
                    }
                    catch (e) {
                        if (alive())
                            toast(window.api.errText(e), 'error');
                    }
                });
                if (window.ui.makeButtonLike)
                    window.ui.makeButtonLike(imgEl, T('复制这张历史图片'));
                if (window.ui.focusable)
                    window.ui.focusable(imgEl);
                card.appendChild(imgEl);
                const cachedThumb = item.file ? thumbCache.get(item.file) : null;
                if (cachedThumb)
                    imgEl.src = cachedThumb;
                if (!contentRef && item.file && !cachedThumb) {
                    /* 主进程返回 320px 缩略图 data URL（旧数据首次读取时懒生成），
                     * 不再把整张原图 base64 读进渲染层。 */
                    invoke(Channels.CHANNELS.CLIP.READ_THUMB, item.file)
                        .then((du) => {
                        if (!du)
                            throw new Error('empty');
                        if (item.file)
                            cacheThumb(item.file, du);
                        if (imgEl.isConnected)
                            imgEl.src = du;
                    })
                        .catch(() => { if (imgEl.isConnected)
                        card.appendChild(div('field-hint', T('（图片文件已清理）'))); });
                }
            }
            function buildCard(item) {
                const card = div('card clip-hist-card');
                card.style.padding = '12px';
                card.style.border = '1px solid var(--border-light)';
                const head = div('form-row');
                head.appendChild(h('span', { class: 'tag ' + (item.type === 'text' ? 'tag-blue' : 'tag-green') }, item.type === 'text' ? T('文本') : T('图片')));
                if (item.pinned)
                    head.appendChild(h('span', { class: 'tag tag-orange' }, T('置顶')));
                /* 敏感标记只给文本：图片无法在不解码的情况下判断内容。 */
                if (item.type === 'text') {
                    try {
                        if (window.Sensitive && window.Sensitive.isSensitive(item.content || '')) {
                            head.appendChild(h('span', { class: 'tag tag-red', title: window.Sensitive.inspect(item.content || '').why || '' }, T('敏感')));
                        }
                    }
                    catch (e) { /* 判据失败不影响列表渲染 */ }
                }
                head.appendChild(h('span', { class: 'field-hint' }, fmtDate(item.time || 0)));
                const btns = h('span', { style: { marginLeft: 'auto' } });
                const contentRef = item.content || null; // 图片：优先已有 dataURL，否则异步读文件
                btns.appendChild(makePinBtn(item));
                btns.appendChild(makeCopyBtn(item, contentRef));
                btns.appendChild(makeDeleteBtn(item));
                head.appendChild(btns);
                card.appendChild(head);
                if (item.type === 'text')
                    card.appendChild(makeTextBlock(item));
                else
                    makeImageBlock(card, item, contentRef);
                return card;
            }
            function render() {
                const q = searchIn.value.trim().toLowerCase();
                const token = ++histRenderSeq;
                list.innerHTML = '';
                const items = history
                    .filter(x => typeFilter === 'all' || kindOf(x) === typeFilter)
                    .filter(x => !q || (x.type === 'text' && (x.content || '').toLowerCase().includes(q)) || (x.type === 'image' && T('图片 image 截图').includes(q)))
                    .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.time || 0) - (a.time || 0));
                if (!items.length) {
                    // 有筛选条件时不能说"暂无记录"——记录其实有，只是被筛掉了，
                    // 否则用户会以为历史丢了
                    const filtered = typeFilter !== 'all' || q;
                    list.appendChild(div('card', div('empty-tip', filtered
                        ? T('没有符合当前筛选的记录')
                        : (watching ? T('没有记录，复制点什么试试') : T('开启上方开关开始记录剪贴板')))));
                    return;
                }
                const opts = { container: list, total: items.length, chunkSize: 40, buildRow: (i) => buildCard(items[i]), isCancelled: () => token !== histRenderSeq || !alive() };
                if (window.ChunkRender)
                    window.ChunkRender.render(opts);
                else
                    items.forEach((it) => list.appendChild(buildCard(it)));
            }
            searchIn.addEventListener('input', window.ui.debounce(render, 120));
            const clearBtn = btn(T('清空历史'), 'btn-sm btn-danger-plain', async () => {
                if (!(await window.ui.confirmBox({ title: T('清空剪贴板历史'), message: T('确定清空全部剪贴板历史？图片文件也会一并删除。'), danger: true, okText: T('清空') })))
                    return;
                if (!alive())
                    return;
                const old = history.slice();
                /* 【先落盘再清内存与删文件】原来先清空 history、再 await 写盘：
                 * 写盘失败时界面已经空了、图片文件也被删掉，而磁盘上的历史还在 ——
                 * 重启后整批记录"复活"，但图片已经打不开。 */
                try {
                    await invoke(Channels.CHANNELS.STORE.SET, 'clipHistory', []);
                }
                catch (e) {
                    if (alive())
                        toast(T('清空失败：') + window.api.errText(e), 'error');
                    return;
                }
                historyVersion++;
                history = [];
                await dropImages(old);
                if (alive())
                    render();
            });
            page.appendChild(div('card', div('card-title', T('控制')), div('form-row', h('span', { class: 'form-label' }, T('自动记录')), watchSw, h('span', { class: 'field-hint' }, T('开启后自动捕获复制的文本与图片（仅本机保存）'))), 
            /* 筛选按钮从三个扩到六个：文本太笼统，用户找的是"那段 JSON"或"那个网址"。
             * 分类判据复用 lib/clip-analyze.js 的 analyze()，与剪贴板动作面板
             * 用的是同一套规则 —— 两处规则必须一致，否则同样一段内容
             * 在面板里叫"网址"、在历史里被归到"文本"，用户会困惑。 */
            div('form-row', searchIn, makeTypeBtn('all', T('全部')), makeTypeBtn('text', T('文本')), makeTypeBtn('image', T('图片')), makeTypeBtn('url', T('网址')), makeTypeBtn('json', 'JSON'), makeTypeBtn('misc', T('哈希/令牌/颜色'))), 
            /* 【清空按钮不能跟筛选项同一行】六个筛选按钮已经能占满窄窗一整行，
             * 清空会折到第二行、紧贴"哈希/令牌/颜色"，两个都带色块，误点一次
             * 就是全部历史（含图片文件）被删。危险操作单独一行、右对齐，
             * 与「设置 → 危险操作」的处理一致。 */
            div('form-row', h('span', { style: { marginLeft: 'auto' } }, clearBtn)), 
            /* ---- 敏感内容自动过期 ---- */
            /* 【为什么需要】
             * 剪贴板历史会把用户复制的密码、密钥、身份证号一并存进一个
             * 明文的 hehe-data.json，而且默认永不清理。这是真实风险，
             * 不是"可能有点不安全"。
             *
             * 【为什么不默认开启】默认开启会让"10 分钟前复制的东西不见了"
             * 变成困惑；而且识别敏感内容总有误判。默认关闭、由用户主动打开，
             * 并把"哪些会被清掉"写清楚，比偷偷删更可信。
             *
             * 【判据：两类】看内容形态（密码/密钥/token/私钥块/证件号），
             * 以及"用户在密码框里复制的"（拿不到来源，只能看内容）。 */
            div('form-row', h('span', { class: 'form-label' }, T('敏感内容自动清理')), sensitiveSw, h('span', { class: 'field-hint' }, T('开启后，形如密码/密钥/令牌的记录 ') + SENSITIVE_TTL_MIN + T(' 分钟后自动删除')))));
            const pausedHint = div('field-hint', T('剪贴板记录已暂停：设置 → 数据 → 「暂停记录剪贴板」关闭后才会继续采集。'));
            pausedHint.hidden = !window.__clipPaused;
            page.appendChild(pausedHint);
            page.appendChild(list);
            load();
        }
    });
})();
