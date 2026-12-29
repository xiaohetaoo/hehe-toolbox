/* 模块：开发调试 —— 取色 / 坐标 / 随机生成 / HTTP / 本地服务器 / Markdown / 文档对比 */
(function () {
    const Channels = window.Channels; // IPC 通道名常量（见 lib/channels.js）
    const { register } = window.Registry;
    const { escapeHtml, div, btn, toast, copyText, fmtBytes } = window.ui;
    const { invoke, isDesktop } = window.api;
    const MOD = 'dev';
    const errTextOf = (e) => (e && typeof e === 'object' && 'message' in e ? String(e.message || e) : String(e));
    /* ---------- 颜色转换器 ---------- */
    const T = (zh, vars) => (typeof TT === 'function' ? TT('dev', zh, vars) : zh);
    register({ i18n: true,
        id: 'color-convert', name: '颜色转换器', nameEn: 'Color Converter', module: MOD, icon: 'droplet',
        desc: 'HEX / RGB / HSL / HSV 互转与预览，配套取色器使用', descEn: 'Convert and preview HEX / RGB / HSL / HSV, pairs with the color picker',
        keywords: ['颜色', 'hex', 'rgb', 'hsl', 'hsv'],
        render(page) {
            const C = window.ColorUtils;
            const preview = h('div', { style: { width: '100%', height: '80px', borderRadius: '8px', border: '1px solid var(--border)' } });
            const inputs = {};
            let updating = false;
            let currentRgb = [22, 93, 255];
            const lumEl = h('div', { style: { marginTop: '8px', fontSize: '14px', fontWeight: 500 } });
            function parseRgbColor(raw) {
                const m = raw.match(/(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)/);
                if (!m)
                    throw new Error(T('RGB 需要「r, g, b」三个数字'));
                const rgb = [Number(m[1]), Number(m[2]), Number(m[3])];
                if (rgb.some(x => !Number.isFinite(x) || x < 0 || x > 255))
                    throw new Error(T('RGB 每个分量必须在 0–255 之间'));
                return rgb.map(Math.round);
            }
            function parseHslHsvColor(raw, from) {
                const m = raw.match(/(\d+(?:\.\d+)?)\D+(\d+(?:\.\d+)?)\D+(\d+(?:\.\d+)?)/);
                if (!m)
                    throw new Error(T('请输入「数字, 数字, 数字」'));
                const a = Number(m[1]), b = Number(m[2]), c = Number(m[3]);
                if (![a, b, c].every(Number.isFinite) || b < 0 || b > 100 || c < 0 || c > 100) {
                    throw new Error(T('百分比分量必须在 0–100 之间'));
                }
                const got = from === 'hsl' ? C.hslToRgb(a, b, c) : C.hsvToRgb(a, b, c);
                return got.map((x) => C.clampByte(x));
            }
            function parseCmykColor(raw) {
                const m = raw.match(/(\d+(?:\.\d+)?)\D+(\d+(?:\.\d+)?)\D+(\d+(?:\.\d+)?)\D+(\d+(?:\.\d+)?)/);
                if (!m)
                    throw new Error(T('CMYK 需要「c, m, y, k」四个数字'));
                const vals = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
                if (vals.some((x) => !Number.isFinite(x) || x < 0 || x > 100))
                    throw new Error(T('CMYK 分量必须在 0–100 之间'));
                return C.cmykToRgb(vals[0], vals[1], vals[2], vals[3]).map((x) => C.clampByte(x));
            }
            function parseColorValue(from, raw) {
                if (from === 'hex')
                    return C.hexToRgb(raw);
                if (from === 'rgb')
                    return parseRgbColor(raw);
                if (from === 'hsl' || from === 'hsv')
                    return parseHslHsvColor(raw, from);
                if (from === 'cmyk')
                    return parseCmykColor(raw);
                throw new Error(T('未知颜色格式'));
            }
            function applyColorValue(from, rgb) {
                const [r, g, b] = rgb;
                currentRgb = [r, g, b];
                const hex = C.rgbToHex(r, g, b);
                preview.style.background = hex;
                const [hh, ss, ll] = C.rgbToHsl(r, g, b);
                const [hv, sv, vv] = C.rgbToHsv(r, g, b);
                const [cc, mm, yy, kk] = C.rgbToCmyk(r, g, b);
                if (from !== 'hex')
                    inputs.hex.value = hex;
                if (from !== 'rgb')
                    inputs.rgb.value = `${r}, ${g}, ${b}`;
                if (from !== 'hsl')
                    inputs.hsl.value = `${hh}, ${ss}%, ${ll}%`;
                if (from !== 'hsv')
                    inputs.hsv.value = `${hv}, ${sv}%, ${vv}%`;
                if (from !== 'cmyk')
                    inputs.cmyk.value = `${cc}%, ${mm}%, ${yy}%, ${kk}%`;
                lumEl.textContent = T('亮度参考文本 · 对比度自检（点击色块可复制）');
                lumEl.style.color = hex;
                renderDerived(rgb);
            }
            function update(from, val) {
                if (updating)
                    return;
                updating = true;
                try {
                    const raw = String(val == null ? '' : val).trim();
                    if (!raw) {
                        lumEl.textContent = '';
                        updating = false;
                        return;
                    }
                    applyColorValue(from, parseColorValue(from, raw));
                }
                catch (e) {
                    /* 【非法输入不能静默】原来这里只有空 catch：用户把 HEX 写成
                     * `#12`、RGB 写成 `999,0,0` 时，预览仍停在上一组颜色、亮度文本
                     * 也仍是上一组的颜色 —— 看起来像“输入生效了”，实际什么都没变。
                     * 明确说格式不对，避免照着旧值去复制。 */
                    lumEl.textContent = T('格式不正确：') + (e instanceof Error && e.message ? e.message : T('HEX 用 #RRGGBB，RGB/HSL/HSV/CMYK 用逗号分隔数字'));
                    lumEl.style.color = 'var(--danger-text, #C62828)';
                }
                updating = false;
            }
            const defs = [['hex', 'HEX', '#165DFF'], ['rgb', 'RGB', '22, 93, 255'], ['hsl', 'HSL', '217, 100%, 55%'], ['hsv', 'HSV', '218, 91%, 100%'], ['cmyk', 'CMYK', '0%, 91%, 100%, 0%']];
            const card = div('card', div('card-title', T('颜色')), preview, lumEl);
            for (const [key, label, def] of defs) {
                const inp = h('input', { class: 'input mono input-sm', value: def, style: { width: '200px' } });
                inputs[key] = inp;
                inp.addEventListener('input', () => update(key, inp.value));
                card.appendChild(div('form-row', h('span', { class: 'form-label' }, label), inp, btn(T('复制'), 'btn-sm btn-text', () => copyText(inp.value))));
            }
            page.appendChild(card);
            function swatch(hex, label) {
                const box = div('');
                box.style.cssText = 'width:112px;border:1px solid var(--border);border-radius:8px;overflow:hidden;cursor:pointer;background:var(--card-bg);';
                const color = div('');
                color.style.cssText = 'height:52px;background:' + hex + ';border-bottom:1px solid var(--border);';
                const meta = div('');
                meta.style.cssText = 'padding:6px 8px;line-height:1.35;';
                const nameEl = h('div', { style: { fontSize: '12px', fontWeight: '500' } }, label);
                const hexEl = h('div', { class: 'mono', style: { fontSize: '11px', color: 'var(--text-2)' } }, hex);
                meta.appendChild(nameEl);
                meta.appendChild(hexEl);
                box.appendChild(color);
                box.appendChild(meta);
                box.title = T('点击复制 ') + hex;
                box.addEventListener('click', () => { copyText(hex); toast(T('已复制 ') + hex, 'success'); });
                return box;
            }
            const targetIn = h('input', { class: 'input mono input-sm', value: '#FFFFFF', style: { width: '200px' } });
            const contrastPreview = div('form-row');
            contrastPreview.style.gap = '10px';
            const contrastEl = div('field-hint', '');
            contrastEl.style.whiteSpace = 'pre-wrap';
            const contrastCard = div('card', div('card-title', T('WCAG 对比度')), div('form-row', h('span', { class: 'form-label' }, T('对比色')), targetIn, btn(T('复制'), 'btn-sm btn-text', () => copyText(targetIn.value))), contrastPreview, contrastEl);
            page.appendChild(contrastCard);
            const paletteBox = div('form-row');
            paletteBox.style.cssText = 'flex-wrap:wrap;gap:8px;';
            page.appendChild(div('card', div('card-title', T('色板（点击色块复制 HEX）')), paletteBox));
            const blindBox = div('form-row');
            blindBox.style.cssText = 'flex-wrap:wrap;gap:8px;';
            page.appendChild(div('card', div('card-title', T('色盲视觉模拟（点击色块复制 HEX）')), blindBox));
            function updateContrast() {
                contrastPreview.innerHTML = '';
                contrastEl.style.color = '';
                try {
                    const [r, g, b] = C.hexToRgb(targetIn.value.trim());
                    const ratio = C.contrastRatio(currentRgb, [r, g, b]);
                    const lv = C.wcagLevels(ratio);
                    const baseHex = C.rgbToHex(...currentRgb);
                    const targetHex = C.rgbToHex(r, g, b);
                    const sample = (bg, fg) => {
                        const s = div('', T('示例文字 Aa'));
                        s.style.cssText = 'flex:1;min-height:64px;display:flex;align-items:center;justify-content:center;border-radius:8px;border:1px solid var(--border);font-weight:600;background:' + bg + ';color:' + fg + ';';
                        return s;
                    };
                    contrastPreview.appendChild(sample(baseHex, targetHex));
                    contrastPreview.appendChild(sample(targetHex, baseHex));
                    const mark = (ok) => ok ? '✓' : '✗';
                    contrastEl.textContent = T('对比度 ') + ratio.toFixed(2) + ' : 1　'
                        + T('AA 正文 ') + mark(lv.aaNormal) + T('　AA 大字 ') + mark(lv.aaLarge)
                        + T('　AAA 正文 ') + mark(lv.aaaNormal) + T('　AAA 大字 ') + mark(lv.aaaLarge);
                    contrastEl.style.color = lv.aaNormal ? 'var(--success-text)' : 'var(--warning-text)';
                }
                catch (e) {
                    contrastEl.textContent = T('对比色格式不正确：') + (e instanceof Error && e.message ? e.message : T('HEX 用 #RRGGBB'));
                    contrastEl.style.color = 'var(--danger-text, #C62828)';
                }
            }
            function renderDerived(rgb) {
                paletteBox.innerHTML = '';
                for (const item of C.palette(rgb))
                    paletteBox.appendChild(swatch(item.hex, item.name));
                blindBox.innerHTML = '';
                const labels = {
                    protanopia: T('红色盲 Protanopia'),
                    deuteranopia: T('绿色盲 Deuteranopia'),
                    tritanopia: T('蓝色盲 Tritanopia'),
                    achromatopsia: T('全色盲 Achromatopsia'),
                };
                for (const type of C.COLOR_BLIND_TYPES) {
                    const sim = C.simulateColorBlind(rgb, type);
                    blindBox.appendChild(swatch(C.rgbToHex(...sim), labels[type] || type));
                }
                updateContrast();
            }
            targetIn.addEventListener('input', updateContrast);
            update('hex', '#165DFF');
        }
    });
    /* ---------- 屏幕坐标拾取 ---------- */
    register({ i18n: true,
        id: 'coords-picker', name: '屏幕坐标拾取', nameEn: 'Screen Coordinates', module: MOD, icon: 'crosshair',
        desc: '实时获取鼠标屏幕坐标（DIP 与物理像素）', descEn: 'Read the live mouse position in DIPs and physical pixels',
        keywords: ['坐标', '鼠标', '屏幕'],
        render(page) {
            const xEl = h('div', { class: 'stat-num' }, '--');
            const yEl = h('div', { class: 'stat-num' }, '--');
            const pxEl = h('div', { class: 'stat-num' }, '--');
            const pyEl = h('div', { class: 'stat-num' }, '--');
            let timer = null;
            /* 【轮询也要有代次】关掉开关或离页时，setInterval 已发出但还没回来的
             * SCREEN.CURSOR 仍会写 DOM：用户看到开关是关的，数字却跳了一下。
             * 离页后写旧节点虽然不报错，但复用页面时会污染新一轮的初始值。 */
            let timerSeq = 0;
            const stopTimer = () => {
                timerSeq++;
                if (timer) {
                    clearInterval(timer);
                    timer = null;
                }
                try {
                    sw.set(false);
                }
                catch (e) { }
            };
            /* 【页面生命周期】交给统一接入。 */
            const lcTimer = window.registerPageLifecycle
                ? window.registerPageLifecycle('dev-timer', { onLeave: stopTimer })
                : null;
            if (!lcTimer)
                window.App.onCleanup(stopTimer);
            const sw = window.ui.switchEl(false, (v) => {
                if (v) {
                    if (!isDesktop) {
                        sw.set(false);
                        return toast(T('桌面端可用'), 'warn');
                    }
                    const my = ++timerSeq;
                    timer = setInterval(async () => {
                        try {
                            const r = await invoke(Channels.CHANNELS.SCREEN.CURSOR);
                            if (my !== timerSeq)
                                return;
                            xEl.textContent = String(r.x);
                            yEl.textContent = String(r.y);
                            pxEl.textContent = String(Math.round((r.x - r.display.bounds.x) * r.display.scaleFactor));
                            pyEl.textContent = String(Math.round((r.y - r.display.bounds.y) * r.display.scaleFactor));
                        }
                        catch (e) { }
                    }, 100);
                }
                else
                    stopTimer();
            });
            /* 4 个数字块在 560px 工具窗里固定 4 列会挤到标签换行；
             * auto-fit + 120px 下限让窄窗自动落成 3 列（第四块换行），宽窗仍是 4 列。 */
            const grid = h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: '16px' } });
            grid.appendChild(div('', h('div', { class: 'field-hint' }, 'X (DIP)'), xEl));
            grid.appendChild(div('', h('div', { class: 'field-hint' }, 'Y (DIP)'), yEl));
            grid.appendChild(div('', h('div', { class: 'field-hint' }, T('X (物理像素)')), pxEl));
            grid.appendChild(div('', h('div', { class: 'field-hint' }, T('Y (物理像素)')), pyEl));
            page.appendChild(div('card', div('card-title', T('实时坐标')), div('form-row', h('span', { class: 'form-label' }, T('开始')), sw, h('span', { class: 'field-hint' }, T('开启后移动鼠标查看实时坐标'))), grid));
        }
    });
    /* ---------- 随机生成器 ---------- */
    register({ i18n: true,
        id: 'random-gen', name: '随机生成器', nameEn: 'Random Generator', module: MOD, icon: 'dice',
        desc: 'UUID、随机数字、随机字符串、手机号测试数据', descEn: 'Generate random numbers, strings and UUIDs',
        keywords: ['随机', 'uuid', '测试数据'],
        render(page) {
            const out = div('');
            function uuid() {
                if (crypto.randomUUID)
                    return crypto.randomUUID();
                const b = crypto.getRandomValues(new Uint8Array(16));
                b[6] = (b[6] & 0x0f) | 0x40;
                b[8] = (b[8] & 0x3f) | 0x80;
                const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
                return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
            }
            const countIn = h('input', { type: 'number', class: 'input input-sm', value: '10', min: '1', max: '1000', style: { width: '80px' } });
            const rangeA = h('input', { type: 'number', class: 'input input-sm', value: '1', style: { width: '90px' }, 'data-role': 'num-min' });
            const rangeB = h('input', { type: 'number', class: 'input input-sm', value: '100', style: { width: '90px' }, 'data-role': 'num-max' });
            /* 【长度必须是独立输入框】
             * 原来「随机字符串」的长度复用了 rangeA（随机数字的最小值），
             * 同一行渲染里把它 append 了两次 —— 而 DOM 节点只能有一个父节点，
             * 第二次 append 会把元素从随机数字行**移走**：
             *   · 随机数字行只剩「按钮 ~ 最大值」，最小值输入框凭空消失；
             *   · 两边还共用一个值：改字符串长度就等于改随机数下限。
             * 现在长度单独一个 lenIn，默认 16。 */
            const lenIn = h('input', { type: 'number', class: 'input input-sm', value: '16', min: '1', max: '65536', style: { width: '90px' }, 'data-role': 'str-len' });
            function randomNumberLine() {
                /* 【上限 0 是合法值】旧写法 `parseInt(rangeB.value) || 100` 会把
                 * 用户填的 0 改成 100，想生成 0~0 的水印编号时永远得到 0~100。 */
                const aRaw = parseInt(rangeA.value, 10), bRaw = parseInt(rangeB.value, 10);
                let a = Number.isFinite(aRaw) ? aRaw : 0, b = Number.isFinite(bRaw) ? bRaw : 100;
                /* 【下限大于上限时要对调】原来直接算 b-a+1：用户把 100 填在前、
                 * 10 填在后时 b-a+1 = -89，Math.random() 乘负数得到负值，
                 * 「随机数」就变成了小于下限的数（100~10 会生成 10 以下的数）。
                 * 对调是最符合直觉的处理：用户只是把区间写反了。 */
                if (a > b) {
                    const t = a;
                    a = b;
                    b = t;
                }
                return String(Math.floor(Math.random() * (b - a + 1)) + a);
            }
            function prepareStringGen(n) {
                const STR_TOTAL_CAP = 2 * 1000 * 1000;
                const wantLen = parseInt(lenIn.value, 10) || 16;
                const len = Math.max(1, Math.min(65536, wantLen));
                /* 首次进入字符串分支时按总量上限收紧条数（见 STR_TOTAL_CAP 的说明） */
                const maxByCap = Math.max(1, Math.floor(STR_TOTAL_CAP / len));
                if (n > maxByCap) {
                    toast(T('长度 {v0} 时最多生成 {v1} 条（总量 200 万字符），已按上限截断', { v0: len, v1: maxByCap }), 'warn', 3000);
                    n = maxByCap;
                }
                /* 【提示只能弹一次】原来这句在 1000 次的循环体里：长度填 10 万时
                 * 每生成一条就 toast 一次「长度上限 65536」，屏幕被同一条提示糊满、
                 * 生成过程也被拖慢。只在第一条时提示。 */
                if (wantLen > len)
                    toast(T('长度上限 65536'), 'warn');
                return { n, len };
            }
            function randomStringLine(len) {
                const cs = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
                const arr = new Uint32Array(len);
                const CHUNK = 16384;
                for (let i = 0; i < len; i += CHUNK) {
                    crypto.getRandomValues(arr.subarray(i, Math.min(i + CHUNK, len)));
                }
                return [...arr].map(x => cs[x % cs.length]).join('');
            }
            function randomPhoneLine() {
                const prefixes = ['130', '131', '132', '133', '135', '136', '137', '138', '139', '150', '151', '152', '155', '157', '158', '159', '170', '176', '177', '178', '180', '181', '182', '185', '186', '187', '188', '189', '191', '198'];
                const p = prefixes[Math.floor(Math.random() * prefixes.length)];
                return p + String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
            }
            function randomNameLine() {
                const surnames = '赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦尤许何吕施张孔曹严华金魏陶姜';
                const given = '伟芳娜秀英敏静丽强磊军洋勇艳杰娟涛明超霞平刚桂华建文军鑫宇浩然子轩雨桐思远';
                return surnames[Math.floor(Math.random() * surnames.length)] + given[Math.floor(Math.random() * given.length)] + (Math.random() > 0.5 ? given[Math.floor(Math.random() * given.length)] : '');
            }
            function showGenResult(lines) {
                out.innerHTML = '';
                const ta = h('textarea', { class: 'pane-ta readonly', readonly: true, style: { minHeight: '220px' } });
                ta.value = lines.join('\n');
                out.appendChild(div('form-row', btn(T('复制全部'), 'btn-sm btn-secondary', () => copyText(ta.value)), h('span', { class: 'field-hint' }, T('{v0} 条', { v0: lines.length }))));
                out.appendChild(ta);
            }
            function gen(kind) {
                let n = Math.min(1000, Math.max(1, parseInt(countIn.value) || 10));
                let strLen = 0;
                if (kind === 'str') {
                    const cfg = prepareStringGen(n);
                    n = cfg.n;
                    strLen = cfg.len;
                }
                const lines = [];
                /* 【条数 × 长度 才是真正的规模】
                 * 两个上限各自合法时叠起来仍然能爆：1000 条 × 65536 字符 = 6500 万字符
                 * （约 130MB 的字符串），拼进 textarea 会让整个页面卡死几十秒甚至 OOM。
                 * 这里加一个总量上限，按长度反推最多能生成几条，并如实告知被截断。 */
                for (let i = 0; i < n; i++) {
                    if (kind === 'uuid')
                        lines.push(uuid());
                    else if (kind === 'num')
                        lines.push(randomNumberLine());
                    else if (kind === 'str')
                        lines.push(randomStringLine(strLen));
                    else if (kind === 'phone')
                        lines.push(randomPhoneLine());
                    else if (kind === 'name')
                        lines.push(randomNameLine());
                }
                showGenResult(lines);
            }
            page.appendChild(div('card', div('card-title', T('数量')), countIn));
            page.appendChild(div('card', div('card-title', T('生成')), div('form-row', btn('UUID', 'btn-secondary', () => gen('uuid')), btn(T('随机数字'), 'btn-secondary', () => gen('num')), rangeA, '~', rangeB), div('form-row', btn(T('随机字符串'), 'btn-secondary', () => gen('str')), h('span', { class: 'field-hint' }, T('长度')), lenIn), div('form-row', btn(T('随机手机号'), 'btn-secondary', () => gen('phone')), btn(T('随机姓名'), 'btn-secondary', () => gen('name')))));
            page.appendChild(div('card', div('card-title', T('结果')), out));
            gen('uuid');
        }
    });
    /* ---------- 简易 HTTP 客户端 ---------- */
    register({ i18n: true,
        id: 'http-client', name: 'HTTP 客户端', nameEn: 'HTTP Client', module: MOD, icon: 'send',
        desc: 'GET/POST/PUT/DELETE 请求，自定义 Header 与请求体', descEn: 'Send HTTP requests and inspect status, headers and body',
        keywords: ['http', '请求', 'api', 'post', 'get'],
        render(page) {
            const methodSel = h('select', { class: 'select' }, ...['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD'].map(m => h('option', { value: m }, m)));
            const urlIn = h('input', { class: 'input mono', placeholder: 'https://api.example.com/...', style: { flex: '1' } });
            const headersTa = h('textarea', { class: 'pane-ta', placeholder: '{"Content-Type": "application/json"}', style: { minHeight: '80px' } });
            const bodyTa = h('textarea', { class: 'pane-ta', placeholder: T('请求体（JSON 或文本）…'), style: { minHeight: '100px' } });
            const respStatus = h('span', { class: 'field-hint' }, '');
            const respTa = h('textarea', { class: 'pane-ta readonly mono', readonly: true, placeholder: T('响应…'), style: { minHeight: '260px' } });
            /* 【send 必须防重入】HTTP 请求动辄几秒，用户看不到进度就会连点「发送」；
             * 两个请求并发返回时，后完成的覆盖先完成的 —— 界面上响应区显示的
             * 可能是第一次请求的结果，而状态行写着第二次的状态，请求与响应对不上。
             * 项目约定统一走 ui.guard()（并发挡掉、任何 return/throw 都复位），
             * 这类 bug 历史上出现过 7 次，见 ui.js guard 的说明。 */
            const send = window.ui.guard(async () => {
                const url = urlIn.value.trim();
                if (!url)
                    return toast(T('请输入 URL'), 'warn');
                let headers = {};
                /* 【状态行要在校验之后才写"请求中…"】
                 * 原来先写「请求中…」再解析 Header，解析失败时直接 return ——
                 * 状态行就永久停在「请求中…」，用户以为请求发出去了、卡在等响应。 */
                try {
                    if (headersTa.value.trim())
                        headers = JSON.parse(headersTa.value);
                }
                catch (e) {
                    respStatus.textContent = '';
                    return toast(T('Header JSON 无效'), 'error');
                }
                respStatus.textContent = T('请求中…');
                const method = methodSel.value;
                try {
                    const r = await invoke(Channels.CHANNELS.NET.HTTP, { method, url, headers, body: bodyTa.value, timeoutMs: 30000 });
                    respStatus.innerHTML = `<span class="${r.status < 400 ? 'status-ok' : 'status-err'}">${r.status} ${escapeHtml(r.statusText)}</span> · ${r.ms}ms · ${fmtBytes(r.bytes)}`;
                    let text = r.body;
                    try {
                        text = JSON.stringify(JSON.parse(r.body), null, 2);
                    }
                    catch (e) { }
                    respTa.value = text;
                }
                catch (e) {
                    respStatus.innerHTML = `<span class="status-err">✗ ${escapeHtml(errTextOf(e))}</span>`;
                    respTa.value = '';
                }
            });
            page.appendChild(div('card', div('card-title', T('请求')), div('form-row', methodSel, urlIn, btn(T('发送'), 'btn-primary', send, 'send')), div('form-row', h('span', { class: 'form-label' }, 'Headers'), headersTa), div('form-row', h('span', { class: 'form-label' }, 'Body'), bodyTa)));
            page.appendChild(div('card', div('card-title', T('响应'), respStatus), respTa, div('form-row', btn(T('复制响应'), 'btn-sm btn-secondary', () => copyText(respTa.value)))));
        }
    });
    /* ---------- 本地静态服务器 ---------- */
    register({ i18n: true,
        id: 'static-server', name: '本地静态服务器', nameEn: 'Static Server', module: MOD, icon: 'server',
        desc: '一键将目录变为 HTTP 服务，用于前端页面预览', descEn: 'Serve a folder over HTTP for quick local testing',
        keywords: ['服务器', '静态', 'http', 'localhost'],
        render(page) {
            const dirIn = h('input', { class: 'input', placeholder: T('要服务的目录'), style: { flex: '1' } });
            const pickBtn = btn(T('选择目录'), 'btn-secondary btn-sm', async () => {
                try {
                    const d = await invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: ['openDirectory'] });
                    if (d && d[0])
                        dirIn.value = d[0];
                }
                catch (e) {
                    if (dirIn.isConnected)
                        toast(T('打开目录选择框失败：') + errTextOf(e), 'error');
                }
            });
            const portIn = h('input', { class: 'input input-sm', type: 'number', value: '8128', style: { width: '100px' } });
            const statusEl = h('span', { class: 'field-hint' }, T('未启动'));
            const logEl = div('term', '');
            let running = false;
            const startBtn = btn(T('启动服务'), 'btn-primary', start, 'play');
            const stopBtn = btn(T('停止服务'), 'btn-danger-plain', stop, 'square');
            stopBtn.disabled = true;
            /* 把「运行中」的界面状态收成一处，启动/停止/回填都走它 ——
             * 否则三处各写一遍，很容易像原来那样漏掉某条路径的按钮状态。 */
            function paintRunning(r) {
                running = true;
                startBtn.disabled = true;
                stopBtn.disabled = false;
                if (r && r.url) {
                    statusEl.innerHTML = T('<span class="status-ok">● 运行中</span> <a href="#" id="srv-link" style="color:var(--primary-text)">{v0}</a>', { v0: escapeHtml(r.url) });
                    const link = statusEl.querySelector('#srv-link');
                    if (link)
                        link.addEventListener('click', (e) => {
                            e.preventDefault();
                            try {
                                invoke(Channels.CHANNELS.SHELL.OPEN_URL, r.url).catch((err) => toast(window.api.errText(err), 'error'));
                            }
                            catch (err) {
                                toast(window.api.errText(err), 'error');
                            }
                        });
                }
                else {
                    statusEl.innerHTML = T('<span class="status-ok">● 运行中</span>');
                }
            }
            function paintStopped() {
                running = false;
                statusEl.textContent = T('已停止');
                startBtn.disabled = false;
                stopBtn.disabled = true;
            }
            async function start() {
                if (!dirIn.value.trim())
                    return toast(T('请先选择目录'), 'warn');
                /* 【防重入】SERVER.START 是一次 await；连点两下会发两次启动，
                 * 第二次必然报「已有服务在运行」，看起来像出了错。 */
                if (running)
                    return toast(T('服务已在运行'), 'warn');
                const pRaw = parseInt(portIn.value, 10);
                const port = Number.isFinite(pRaw) ? pRaw : 8128;
                /* 0、负数和 65536 以上都不是合法端口；不要交给主进程去 listen
                 * 再抛一句难懂的 EACCES/EADDRINUSE，先在界面上说清楚。 */
                if (port < 1 || port > 65535)
                    return toast(T('端口必须在 1–65535 之间'), 'warn');
                running = true;
                startBtn.disabled = true;
                try {
                    const r = await invoke(Channels.CHANNELS.SERVER.START, dirIn.value.trim(), port);
                    if (!pageAlive)
                        return;
                    paintRunning(r);
                }
                catch (e) {
                    if (!pageAlive)
                        return;
                    running = false;
                    startBtn.disabled = false;
                    toast(window.api.errText(e), 'error');
                }
            }
            async function stop() {
                /* 【停服失败不能当成停成功】
                 * 原来 `catch (e) {}` 之后无条件 paintStopped()：主进程停服失败
                 * （端口被别的进程接管、server.close 报错）时，界面写「已停止」、
                 * 启动按钮点亮、停止按钮禁用 —— 而服务还在跑。用户下次点启动会拿到
                 * 「已有服务在运行」，页面从此进入没人能停的死局。
                 * 现在失败就保留"运行中"，如实弹错，让用户还能再点一次停止。 */
                try {
                    await invoke(Channels.CHANNELS.SERVER.STOP);
                    if (!pageAlive)
                        return;
                    paintStopped();
                }
                catch (e) {
                    if (!pageAlive)
                        return;
                    toast(T('停止服务失败：') + window.api.errText(e), 'error');
                }
            }
            /* 【日志订阅要能停、也要能接回】
             * 只在 onLeave 里退订的话，保活复用回来时页面不重新 render，
             * 没有任何地方会重订阅 —— 服务还在主进程里跑，日志窗口却永远停在
             * 离开那一刻，用户会以为服务卡死了。 */
            let logUnsub = null;
            /* 【页面保活时 isConnected 骗不了人】页面被缓存起来而不是销毁时，
             * 旧节点仍然 isConnected；迟到的 STATUS 失败/日志会写进隐藏页，
             * 下次复用又带着上一次的错误状态回来。显式记一个前台标志。 */
            let pageAlive = true;
            /* 【进页/回页都要问主进程：服务还在不在？】
             * 服务活在主进程里，切页不会停服；而这个页面每次 render() 都是
             * 全新的局部状态。不查一次就会出现：
             *   启动 → 切页 → 切回来 → 界面显示「未启动」，点启动报
             *   「已有服务在运行」，而停止按钮是禁用的 → 死局（只能重启程序）。
             * 查到在跑就回填地址与按钮状态，并把目录/端口也填回输入框。
             * 【回页必须重查】保活复用不会重新 render，首次查询若刚好在离页期间
             * 返回会被 pageAlive 丢弃，不重查的话页面永远停在「未启动」。 */
            async function syncServerStatus() {
                try {
                    const st = await invoke(Channels.CHANNELS.SERVER.STATUS);
                    /* 页面已经被换成别的工具：不要再往旧节点写状态。 */
                    if (!pageAlive || !dirIn.isConnected)
                        return;
                    if (st && st.running) {
                        paintRunning(st);
                        if (st.root)
                            dirIn.value = st.root;
                        if (st.port)
                            portIn.value = String(st.port);
                        return;
                    }
                    /* 界面以为在运行（例如离页期间启动/停止晚到），按主进程真实状态复位。 */
                    if (running)
                        paintStopped();
                }
                catch (e) {
                    /* 【状态查询失败不能显示成「未启动」】
                     * 服务在主进程里可能还在跑；页面若照常显示「未启动」，用户点启动会
                     * 拿到「已有服务在运行」，而停止按钮是禁用的 —— 正是注释里那个死局。
                     * 至少要把「查不到」如实显示出来，别让用户以为自己看到的是确定状态。 */
                    if (!pageAlive || !dirIn.isConnected)
                        return;
                    statusEl.textContent = T('状态查询失败：') + errTextOf(e);
                    toast(T('无法查询本地服务状态：') + errTextOf(e), 'warn');
                    /* 【给用户一条退路】查不到状态时若仍让「启动」可点、把「停止」禁用，
                     * 服务实际在跑的话就会卡在「启动报已有服务、停止点不了」。
                     * 保持未知态：禁止再启动，但允许点停止（对没在跑的服务是空操作）。 */
                    running = true;
                    startBtn.disabled = true;
                    stopBtn.disabled = false;
                }
            }
            const startLog = () => {
                if (logUnsub)
                    return;
                logUnsub = window.api.on('server:log', (d) => {
                    if (!pageAlive)
                        return;
                    logEl.appendChild(h('div', null, `[${new Date(d.time).toLocaleTimeString('zh-CN', { hour12: false })}] ${d.text}`));
                    logEl.scrollTop = logEl.scrollHeight;
                    while (logEl.children.length > 200)
                        logEl.firstChild.remove();
                });
            };
            const stopLog = () => {
                if (logUnsub) {
                    try {
                        logUnsub();
                    }
                    catch (e) { }
                    logUnsub = null;
                }
            };
            startLog();
            /* 【页面生命周期】交给统一接入。 */
            const lcServer = window.registerPageLifecycle
                ? window.registerPageLifecycle('dev-server', {
                    onLeave() { pageAlive = false; stopLog(); },
                    onEnter() { pageAlive = true; startLog(); syncServerStatus(); },
                })
                : null;
            if (!lcServer) {
                window.App.onCleanup(() => { pageAlive = false; stopLog(); });
            }
            syncServerStatus();
            page.appendChild(div('card', div('card-title', T('服务配置')), div('form-row', dirIn, pickBtn), div('form-row', h('span', { class: 'form-label' }, T('端口')), portIn, startBtn, ' ', stopBtn, statusEl)));
            page.appendChild(div('card', div('card-title', T('访问日志')), logEl));
        }
    });
    /* ---------- Markdown 预览 ---------- */
    register({ i18n: true,
        id: 'markdown-preview', name: 'Markdown 预览', nameEn: 'Markdown Preview', module: 'office', icon: 'book',
        desc: 'Markdown 实时渲染预览，支持导出 HTML', descEn: 'Render Markdown with a live preview pane',
        keywords: ['markdown', 'md', '预览'],
        render(page) {
            const alive = () => page.isConnected !== false;
            const ta = h('textarea', { class: 'pane-ta', placeholder: T('在这里输入 Markdown，右侧实时预览…'), style: { minHeight: '380px' } });
            const view = h('div', {
                class: 'md-view', style: {
                    minHeight: '380px', padding: '18px', border: '1px solid var(--border)', borderRadius: '6px',
                    background: 'var(--input-bg)', userSelect: 'text', lineHeight: '1.7', overflow: 'auto', maxHeight: '70vh'
                }
            });
            /* 【.md-view 的排版样式已移到 css/app.css】
             * 原来这里用一段 <style> 注入，只有把这一页渲染出来才生效 ——
             * 而 office.js 的 Markdown 预览与 text-tools.js 的笔记预览用的是同一个
             * 类名：用户没打开过本页时，那两处的标题/代码块/表格全是浏览器默认样式。
             * 收进全局样式表后三处一致，这里不再注入。 */ let mdSeq = 0;
            function paintMd() {
                if (!window.marked) {
                    view.innerHTML = '<span class="field-err">' + T('marked 库未加载') + '</span>';
                    return;
                }
                if (!window.DOMPurify) {
                    view.textContent = ta.value;
                    return;
                } // 降级：无 sanitizer 时不渲染 HTML
                try {
                    view.innerHTML = DOMPurify.sanitize(window.marked.parse(ta.value || ''));
                }
                catch (e) {
                    view.innerHTML = '<span class="field-err">' + escapeHtml(errTextOf(e)) + '</span>';
                }
            }
            function renderMd() {
                const my = ++mdSeq;
                const p = window.LazyLib ? window.LazyLib.ensure('markdown') : Promise.resolve();
                p.then(() => {
                    if (my !== mdSeq || !alive())
                        return;
                    paintMd();
                }).catch(() => {
                    if (my !== mdSeq || !alive())
                        return;
                    if (window.marked)
                        paintMd();
                    else
                        view.innerHTML = '<span class="field-err">' + T('marked 库未加载') + '</span>';
                });
            }
            async function exportHtml() {
                if (window.LazyLib)
                    await window.LazyLib.ensure('markdown').catch(() => { });
                if (!alive())
                    return;
                // 导出的 HTML 无 CSP 保护，必须净化防止存储型 XSS
                const safe = window.DOMPurify ? DOMPurify.sanitize(view.innerHTML) : view.innerHTML;
                const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Markdown</title></head><body style="max-width:800px;margin:40px auto;font-family:'Microsoft YaHei',sans-serif;line-height:1.7">${safe}</body></html>`;
                /* 【写盘失败必须有人接住】原来这段没有 try/catch：保存路径选好之后
                 * 写盘失败（目录只读、文件被占用、磁盘满）会是一个未处理的 Promise
                 * rejection —— 界面什么都不显示，用户以为导出成功了。
                 * 内容其实是纯文本 + 已净化 HTML，写失败通常是环境问题，如实说清即可。 */
                try {
                    const p = await invoke(Channels.CHANNELS.DIALOG.SAVE, { defaultPath: 'document.html' });
                    if (!p || !alive())
                        return;
                    await invoke(Channels.CHANNELS.FS.WRITE_TEXT, p, html);
                    if (alive()) {
                        toast(T('已导出：') + p, 'success');
                        if (window.ResultActions)
                            window.ResultActions.success(page, { outputs: [p] });
                    }
                }
                catch (e) {
                    if (alive()) {
                        toast(T('导出失败：') + window.api.errText(e), 'error');
                        if (window.ResultActions)
                            window.ResultActions.failure(page, { error: window.api.errText(e) });
                    }
                }
            }
            async function openFile() {
                /* 同上：选文件/读文件失败会变成静默 rejection */
                try {
                    const p = await invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: ['openFile'], filters: [{ name: 'Markdown', extensions: ['md', 'markdown', 'txt'] }] });
                    if (!p || !p[0] || !alive())
                        return;
                    const r = await invoke(Channels.CHANNELS.FS.READ_TEXT, p[0]);
                    if (!alive())
                        return;
                    ta.value = r.content;
                    renderMd();
                }
                catch (e) {
                    if (alive())
                        toast(T('打开失败：') + window.api.errText(e), 'error');
                }
            }
            ta.addEventListener('input', window.ui.debounce(renderMd, 200));
            page.appendChild(div('card', div('card-title', T('Markdown 源文本'), btn(T('打开文件'), 'btn-sm btn-secondary', openFile), ' ', btn(T('导出 HTML'), 'btn-sm btn-secondary', exportHtml)), ta));
            page.appendChild(div('card', div('card-title', T('预览')), view));
            window.PasteDrop.attach(page, {
                toolId: 'markdown-preview', accept: ['md', 'markdown', 'txt'], single: true,
                onFiles(entries) { ta.value = entries[0].text; renderMd(); }
            });
            ta.value = T('# 核核工具箱\n\n**Markdown 实时预览**\n\n- 支持 `代码`\n- 支持表格\n\n| 工具 | 状态 |\n|---|---|\n| 预览 | ✅ |\n\n> 即开即用，无广告\n');
            renderMd();
        }
    });
    /* ---------- 文档对比 ---------- */
    register({ i18n: true,
        id: 'diff-tool', name: '文档对比', nameEn: 'Document Diff', module: 'office', icon: 'git-compare',
        desc: '两个文本/代码文件逐行差异对比，高亮增删', descEn: 'Compare two texts or documents line by line',
        keywords: ['对比', 'diff', '差异'],
        render(page) {
            const ta1 = h('textarea', { class: 'pane-ta mono', placeholder: T('原始文本（或打开文件）…'), style: { minHeight: '140px' } });
            const ta2 = h('textarea', { class: 'pane-ta mono', placeholder: T('修改后文本…'), style: { minHeight: '140px' } });
            const result = div('');
            function openTo(ta) {
                return async () => {
                    try {
                        const p = await invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: ['openFile'] });
                        if (!p || !p[0])
                            return;
                        const r = await invoke(Channels.CHANNELS.FS.READ_TEXT, p[0]);
                        /* 页面可能已在“选择文件/读取文件”期间被切换；不要往旧 textarea 写。 */
                        if (!ta.isConnected)
                            return;
                        ta.value = r.content;
                    }
                    catch (e) {
                        if (ta.isConnected)
                            toast(T('打开文件失败：') + errTextOf(e), 'error');
                    }
                };
            }
            function diff(aLines, bLines) {
                // LCS diff（超过 4000x4000 时截断，避免 O(n*m) 内存爆炸）
                const CAP = 4000;
                if (aLines.length > CAP || bLines.length > CAP) {
                    window.ui.toast(T('文件较大，仅对比前 ') + CAP + T(' 行'), 'warn');
                    aLines = aLines.slice(0, CAP);
                    bLines = bLines.slice(0, CAP);
                }
                const n = aLines.length, m = bLines.length;
                const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
                for (let i = n - 1; i >= 0; i--)
                    for (let j = m - 1; j >= 0; j--)
                        dp[i][j] = aLines[i] === bLines[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
                const ops = [];
                let i = 0, j = 0;
                while (i < n && j < m) {
                    if (aLines[i] === bLines[j]) {
                        ops.push(['=', aLines[i]]);
                        i++;
                        j++;
                    }
                    else if (dp[i + 1][j] >= dp[i][j + 1]) {
                        ops.push(['-', aLines[i]]);
                        i++;
                    }
                    else {
                        ops.push(['+', bLines[j]]);
                        j++;
                    }
                }
                while (i < n)
                    ops.push(['-', aLines[i++]]);
                while (j < m)
                    ops.push(['+', bLines[j++]]);
                return ops;
            }
            function run() {
                result.innerHTML = '';
                const ops = diff(ta1.value.split(/\r?\n/), ta2.value.split(/\r?\n/));
                const adds = ops.filter(o => o[0] === '+').length, dels = ops.filter(o => o[0] === '-').length;
                result.appendChild(div('form-row', h('span', { class: 'tag tag-green' }, T('+ {v0} 行新增', { v0: adds })), h('span', { class: 'tag tag-red' }, T('- {v0} 行删除', { v0: dels })), btn(T('复制结果'), 'btn-sm btn-secondary', () => copyText(ops.map(([t, l]) => (t === '+' ? '+ ' : t === '-' ? '- ' : '  ') + l).join('\n')))));
                const box = div('term');
                box.style.maxHeight = '460px';
                for (const [type, line] of ops) {
                    const lineEl = h('div');
                    if (type === '+') {
                        lineEl.style.background = 'rgba(0,180,42,0.15)';
                        lineEl.textContent = '+ ' + line;
                    }
                    else if (type === '-') {
                        lineEl.style.background = 'rgba(245,63,63,0.15)';
                        lineEl.textContent = '- ' + line;
                    }
                    else {
                        lineEl.style.color = 'var(--text-3)';
                        lineEl.textContent = '  ' + line;
                    }
                    box.appendChild(lineEl);
                }
                result.appendChild(box);
            }
            page.appendChild(div('card', div('card-title', T('文本 A'), btn(T('打开文件'), 'btn-sm btn-secondary', openTo(ta1))), ta1));
            page.appendChild(div('card', div('card-title', T('文本 B'), btn(T('打开文件'), 'btn-sm btn-secondary', openTo(ta2))), ta2));
            page.appendChild(div('card', div('card-title', T('差异对比')), div('form-row', btn(T('开始对比'), 'btn-primary', run)), result));
            window.PasteDrop.attach(page, {
                toolId: 'diff-tool',
                accept: ['txt', 'md', 'markdown', 'json', 'csv', 'log', 'js', 'ts', 'py', 'java', 'c', 'cpp', 'h', 'css', 'html', 'xml', 'yaml', 'yml', 'ini', 'conf'],
                multiple: true,
                onFiles(entries) {
                    if (entries.length >= 2) {
                        ta1.value = entries[0].text;
                        ta2.value = entries[1].text;
                    }
                    else if (!ta1.value)
                        ta1.value = entries[0].text;
                    else
                        ta2.value = entries[0].text;
                    if (ta1.value && ta2.value)
                        run();
                }
            });
        }
    });
})();
