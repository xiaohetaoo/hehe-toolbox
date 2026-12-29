/* 模块：文本与编码 —— 编解码转换系列 */
(function () {
    const __root = ((typeof globalThis !== 'undefined') ? globalThis : window);
    const CP = (__root.TextCodecPure || {});
    const { register } = window.Registry;
    const { convertLayout, div } = window.ui;
    const MOD = 'text';
    /* 文案取词（与 qr / hash / exif / snip 同一套约定）：中文原文作键，
     * 中文模式直接返回调用点字面量、不查表，所以中文界面零行为改动。 */
    const T = (zh, vars) => (typeof TT === 'function' ? TT('codec', zh, vars) : zh);
    register({
        id: 'base64', name: 'Base64 编解码', nameEn: 'Base64 Codec', module: MOD, icon: 'box', i18n: true,
        desc: 'Base64 与文本实时互转，支持中文与文件安全字符集', descEn: 'Convert between Base64 and text in real time, safe for Chinese and file characters',
        keywords: ['base64', '编码', '解码', 'encode'],
        render(page) {
            let decodeMode = false;
            const box = convertLayout({
                toolId: 'base64',
                inputLabel: T('原文'), outputLabel: T('Base64'), realtime: true,
                sample: 'Hello, HeHe 2026',
                onConvert(text) {
                    if (!text)
                        return '';
                    try {
                        if (decodeMode) {
                            /* 粘贴来的 Base64 常带换行/空格（邮件、JWT、base64 -w 76 的产物），
                             * atob 遇到这些非法字符会直接抛错，所以先剥掉空白再解。 */
                            return CP.decodeBase64ToText(text);
                        }
                        return CP.encodeBase64Text(text);
                    }
                    catch (e) {
                        return T('注意：') + CP.base64ErrorHint(e, T);
                    }
                }
            });
            const swapBtn = window.ui.btn(T('解码模式'), 'btn-secondary btn-sm', () => {
                decodeMode = !decodeMode;
                swapBtn.querySelector('.btn-label').textContent = decodeMode ? T('编码模式') : T('解码模式');
                const heads = box.el.querySelectorAll('.pane-head');
                heads[0].firstChild.textContent = decodeMode ? T('Base64 输入') : T('原文');
                heads[1].firstChild.textContent = decodeMode ? T('解码结果') : T('Base64');
                box.fire();
            }, 'git-compare');
            page.appendChild(div('form-row', swapBtn));
            page.appendChild(box.el);
        }
    });
    register({
        id: 'url-codec', name: 'URL 编解码', nameEn: 'URL Codec', module: MOD, icon: 'link', i18n: true,
        desc: 'URL 百分号编码与解码，支持 encodeURIComponent / 全量编码', descEn: 'Encode and decode URLs and query strings',
        keywords: ['url', 'encode', 'decode', 'uri', '百分号'],
        render(page) {
            let full = false;
            let swapDecode = false;
            const box = convertLayout({
                toolId: 'url-codec',
                inputLabel: T('原文'), outputLabel: T('URL 编码'), realtime: true,
                sample: 'https://example.com/搜索?q=中文 空格',
                onConvert(t) {
                    if (!t)
                        return '';
                    try {
                        if (swapDecode)
                            return CP.decodeUrlText(t);
                        return CP.encodeUrlText(t, full);
                    }
                    catch (e) {
                        return T('注意：') + CP.urlErrorHint(e, T);
                    }
                }
            });
            const fullEl = h('input', { type: 'checkbox', class: 'checkbox' });
            const chk = h('label', { class: 'field-hint' }, fullEl, T(' 全量编码（含 : / ? 等保留字符）'));
            const swapBtn = window.ui.btn(T('解码'), 'btn-secondary btn-sm', () => {
                swapDecode = !swapDecode;
                swapBtn.querySelector('.btn-label').textContent = swapDecode ? T('编码') : T('解码');
                const heads = box.el.querySelectorAll('.pane-head');
                heads[0].firstChild.textContent = swapDecode ? T('URL 编码') : T('原文');
                heads[1].firstChild.textContent = swapDecode ? T('解码结果') : T('URL 编码');
                box.fire();
            }, 'git-compare');
            fullEl.addEventListener('change', () => { full = fullEl.checked; box.fire(); });
            page.appendChild(div('form-row', swapBtn, chk));
            page.appendChild(box.el);
        }
    });
    register({
        id: 'unicode-convert', name: 'Unicode 转换', nameEn: 'Unicode Convert', module: MOD, icon: 'languages', i18n: true,
        desc: '文本与 \\uXXXX 转义序列互转，支持中文转 Unicode', descEn: 'Convert between Unicode escapes, HTML entities and plain text',
        keywords: ['unicode', 'uXXXX', '转义', 'escape'],
        render(page) {
            let decode = false;
            const box = convertLayout({
                toolId: 'unicode-convert',
                inputLabel: T('原文'), outputLabel: T('Unicode 转义'), realtime: true,
                sample: '你好，核核 2026',
                onConvert: (t) => (decode ? CP.decodeUnicode(t) : CP.encodeUnicode(t))
            });
            page.appendChild(box.el);
            const swapBtn = window.ui.btn(T('解码'), 'btn-secondary btn-sm', () => {
                decode = !decode;
                swapBtn.querySelector('.btn-label').textContent = decode ? T('编码') : T('解码');
                const heads = box.el.querySelectorAll('.pane-head');
                heads[0].firstChild.textContent = decode ? T('Unicode 转义') : T('原文');
                heads[1].firstChild.textContent = decode ? T('解码结果') : T('Unicode 转义');
                box.fire();
            }, 'git-compare');
            page.insertBefore(div('form-row', swapBtn), box.el);
            window.PasteDrop.attach(page, {
                toolId: 'unicode-convert', accept: ['txt', 'md', 'json', 'csv', 'js', 'ts', 'html', 'xml', 'log'], single: true,
                onFiles(entries) { box.setInput(entries[0].text); }
            });
        }
    });
    register({
        id: 'html-entity', name: 'HTML 实体转义', nameEn: 'HTML Entities', module: MOD, icon: 'code', i18n: true,
        desc: 'HTML 特殊字符转义与还原，防止 XSS', descEn: 'Escape and unescape HTML entities',
        keywords: ['html', 'escape', '转义', '实体', 'xss'],
        render(page) {
            let decode = false;
            const decodeHtml = (t) => {
                /* 用脱离文档的 textarea 借浏览器实体解码；先中和输入里的 </textarea，
                 * 避免把后续内容当标签解析（textarea 的 RCDATA 状态只由该结束标签终止）。 */
                const d = h('textarea');
                d.innerHTML = t.replace(/<\/(textarea)/gi, '&lt;/$1');
                return d.value;
            };
            const box = convertLayout({
                toolId: 'html-entity',
                inputLabel: T('原文'), outputLabel: T('HTML 转义'), realtime: true,
                sample: '<div class="hi">Tom & Jerry\'s</div>',
                onConvert: (t) => (decode ? decodeHtml(t) : CP.escapeHtml(t))
            });
            page.appendChild(box.el);
            const swapBtn = window.ui.btn(T('还原'), 'btn-secondary btn-sm', () => {
                decode = !decode;
                swapBtn.querySelector('.btn-label').textContent = decode ? T('转义') : T('还原');
                const heads = box.el.querySelectorAll('.pane-head');
                heads[0].firstChild.textContent = decode ? T('HTML 转义') : T('原文');
                heads[1].firstChild.textContent = decode ? T('还原结果') : T('HTML 转义');
                box.fire();
            }, 'git-compare');
            page.insertBefore(div('form-row', swapBtn), box.el);
            window.PasteDrop.attach(page, {
                toolId: 'html-entity', accept: ['html', 'htm', 'xml', 'txt', 'md', 'json', 'js', 'ts', 'css'], single: true,
                onFiles(entries) { box.setInput(entries[0].text); }
            });
        }
    });
    register({
        /* 【名称里的 ASCII 会误导，副标题必须把编码说清楚】
         * 这个工具实际做的是 **UTF-8** 字节与十六进制的互转（靠 TextEncoder/
         * TextDecoder，项目里没有任何内置编码表）。但中文用户看到「ASCII」
         * 输入「中」时期望的是 GBK 的 D6 D0 —— 这里给的是 UTF-8 的 E4 B8 AD，
         * 两边字节完全对不上，而旧文案没有任何地方说明。
         * 名字本身保留（改 id/name 会牵动搜索关键词与用户习惯），
         * 但在副标题里点明 UTF-8 —— 那是用户决定"要不要用这个工具"时看的字段。 */
        id: 'hex-ascii', name: 'Hex / ASCII 互转', nameEn: 'Hex ↔ ASCII', module: MOD, icon: 'hash', i18n: true,
        desc: '文本与十六进制字节互转（按 UTF-8 编码，非 GBK），支持自定义分隔符',
        descEn: 'Convert between text and hex bytes (UTF-8, not GBK); custom separators',
        keywords: ['hex', 'ascii', 'utf8', '十六进制', '字节'],
        render(page) {
            let sep = ' ';
            let decode = false;
            const sel = h('select', { class: 'select input-sm' }, h('option', { value: ' ' }, T('空格分隔')), h('option', { value: '' }, T('无分隔')), h('option', { value: ',' }, T('逗号分隔')), h('option', { value: '\\x' }, T('\\x 前缀')));
            const convertHex = (t) => {
                if (!t)
                    return '';
                if (decode) {
                    try {
                        const bytes = CP.parseHexBytes(t);
                        if (!bytes.length)
                            return '';
                        try {
                            return CP.bytesToUtf8Strict(bytes);
                        }
                        catch (e) {
                            return T('解码失败：') + CP.decodeErrHint(e, T);
                        }
                    }
                    catch (e) {
                        const m = String((e?.message) || e);
                        return T('格式错误：') + (/无效的十六进制/.test(m)
                            ? T('无效的十六进制输入：只能是 0-9 / a-f，且每字节两位（长度必须是偶数）')
                            : CP.decodeErrHint(e, T));
                    }
                }
                return CP.encodeHexText(t, sep, sel.value === '\\x');
            };
            const box = convertLayout({
                toolId: 'hex-ascii',
                inputLabel: T('文本'), outputLabel: T('十六进制'), realtime: true,
                sample: 'Hello, 核核 2026',
                onConvert: (t) => convertHex(t)
            });
            sel.addEventListener('change', () => { sep = sel.value === '\\x' ? '' : sel.value; box.fire(); });
            const swapBtn = window.ui.btn(T('解码'), 'btn-secondary btn-sm', () => {
                decode = !decode;
                swapBtn.querySelector('.btn-label').textContent = decode ? T('编码') : T('解码');
                const heads = box.el.querySelectorAll('.pane-head');
                heads[0].firstChild.textContent = decode ? T('十六进制') : T('文本');
                heads[1].firstChild.textContent = decode ? T('解码结果') : T('十六进制');
                box.fire();
            }, 'git-compare');
            page.appendChild(div('form-row', h('span', { class: 'form-label' }, T('格式')), sel, swapBtn));
            page.appendChild(box.el);
        }
    });
})();
