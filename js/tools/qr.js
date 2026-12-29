/* 模块：开发调试 —— 二维码生成与识别
 *
 * 【文案已迁到双语（任务 4 的样板之一）】
 * 所有用户可见文字都走 TT('qr', '中文原文')，英文表在 js/tools/i18n.js。
 * 取词方向是反的（以中文原文作键），理由见该文件顶部说明：
 * 中文模式直接返回字面量、不做查表，所以「中文下零行为改动」是结构上保证的。
 * 仍未迁移的工具保持纯中文，边界在设置页与 README 里写明了。
 */
(function () {
    const Channels = window.Channels; // IPC 通道名常量（见 lib/channels.js）
    const { register } = window.Registry;
    const { div, btn, h, toast, copyText, filePicker } = window.ui;
    const { invoke } = window.api;
    const Vendor = window.Vendor;
    const MOD = 'dev';
    const MAX_QR_PIXELS = 16 * 1000 * 1000;
    const T = (zh, vars) => (typeof TT === 'function' ? TT('qr', zh, vars) : zh);
    register({
        id: 'qr-generate', name: '二维码生成', nameEn: 'QR Generate', module: MOD, icon: 'qr', i18n: true,
        desc: '文本/链接/名片生成二维码，支持保存 PNG', descEn: 'Generate QR codes from text, URLs and Wi-Fi info, then save as PNG',
        keywords: ['二维码', 'qr', '生成'],
        render(page) {
            const ta = h('textarea', { class: 'pane-ta', placeholder: T('输入文本、网址、WiFi 信息等…'), style: { minHeight: '100px' } });
            const sizeSel = h('select', { class: 'select input-sm' }, h('option', { value: '320' }, '320px'), h('option', { value: '640' }, T('640px（高清）')));
            const levelSel = h('select', { class: 'select input-sm' }, h('option', { value: 'L' }, T('容错 L')), h('option', { value: 'M', selected: true }, T('容错 M')), h('option', { value: 'Q' }, T('容错 Q')), h('option', { value: 'H' }, T('容错 H')));
            const imgBox = div('');
            imgBox.style.cssText = 'display:flex;justify-content:center;padding:20px;min-height:240px;align-items:center';
            let lastB64 = null;
            let genSeq = 0;
            async function gen() {
                /* 【先领序号再判空】清空输入必须作废在飞的生成请求：
                 * 原来判空直接 return，genSeq 不变 —— 上一轮 QR.GENERATE 回来时
                 * `t === genSeq` 仍然成立，会把旧内容的二维码画回来；同时 lastB64
                 * 也留在上一次的结果上，「保存 PNG」能把旧二维码存出去，
                 * 而界面上明明写着「输入内容后自动生成」。 */
                const t = ++genSeq;
                if (!ta.value.trim()) {
                    lastB64 = null;
                    imgBox.innerHTML = '<span class="field-hint">' + T('输入内容后自动生成') + '</span>';
                    return;
                }
                try {
                    const r = await invoke(Channels.CHANNELS.QR.GENERATE, ta.value, { size: parseInt(sizeSel.value), level: levelSel.value });
                    if (t !== genSeq)
                        return; // 旧请求不覆盖新结果
                    lastB64 = r && typeof r.b64 === 'string' && r.b64 ? r.b64 : null;
                    if (!lastB64)
                        throw new Error(T('生成失败：返回数据无效'));
                    imgBox.innerHTML = '';
                    imgBox.appendChild(h('img', { src: 'data:image/png;base64,' + r.b64, alt: T('生成的二维码'), style: { maxWidth: '320px', borderRadius: '8px', border: '1px solid var(--border)' } }));
                }
                catch (e) {
                    if (t === genSeq) {
                        imgBox.innerHTML = '';
                        imgBox.appendChild(div('field-err', '✗ ' + window.api.errText(e)));
                    }
                }
            }
            const saveBtn = btn(T('保存 PNG'), 'btn-secondary btn-sm', async () => {
                const connected = () => page.isConnected !== false;
                if (!lastB64)
                    return toast(T('请先生成二维码'), 'warn');
                const snap = lastB64;
                try {
                    const p = await invoke(Channels.CHANNELS.DIALOG.SAVE, { defaultPath: 'qrcode.png', filters: [{ name: 'PNG', extensions: ['png'] }] });
                    if (!p || !connected())
                        return;
                    await invoke(Channels.CHANNELS.FS.WRITE_FILE_B64, p, snap);
                    if (connected()) {
                        toast(T('已保存：{p}', { p }), 'success');
                        if (window.ResultActions)
                            window.ResultActions.success(page, { outputs: [p] });
                    }
                }
                catch (e) {
                    if (connected()) {
                        toast(window.api.errText(e), 'error');
                        if (window.ResultActions)
                            window.ResultActions.failure(page, { error: window.api.errText(e) });
                    }
                }
            });
            ta.addEventListener('input', window.ui.debounce(gen, 400));
            [sizeSel, levelSel].forEach(el => el.addEventListener('change', gen));
            page.appendChild(div('card', div('card-title', T('内容')), div('form-row', h('span', { class: 'form-label' }, T('尺寸')), sizeSel, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('容错')), levelSel), ta, div('form-row', saveBtn)));
            page.appendChild(div('card', div('card-title', T('二维码')), imgBox));
            ta.value = 'https://hehe.toolbox';
            gen();
        }
    });
    register({
        id: 'qr-scan', name: '二维码识别', nameEn: 'QR Scan', module: MOD, icon: 'qr', i18n: true,
        desc: '从本地图片 / 粘贴截图识别二维码内容', descEn: 'Decode QR codes from images or the clipboard',
        keywords: ['二维码', '识别', '解码', 'qr'],
        render(page) {
            const preview = h('div', { style: { minHeight: '120px', display: 'flex', justifyContent: 'center' } });
            const result = h('textarea', { class: 'pane-ta readonly mono', readonly: true, placeholder: T('识别结果…'), style: { minHeight: '80px' } });
            function getQrImageSize(img) {
                const w = img.naturalWidth, h0 = img.naturalHeight;
                /* 二维码识别会把整张图 getImageData 进内存。一张 20000×20000 的
                 * 图能申请到 1.6GB 像素数组，标签页会直接崩；先在入口挡下来。 */
                if (!w || !h0) {
                    result.value = '';
                    toast(T('图片尺寸无效，请换一张图片'), 'error');
                    return null;
                }
                if (w > 32767 || h0 > 32767 || w * h0 > MAX_QR_PIXELS) {
                    result.value = '';
                    toast(T('图片过大，请先缩小到 1600 万像素以内再识别'), 'error');
                    return null;
                }
                return { w, h0 };
            }
            async function ensureQrDecoder(alive) {
                /* jsQR 不在首屏加载：识别前按需取。加载失败必须告诉用户，
                 * 不能落进「未识别到二维码」——那会把环境问题说成图片问题。 */
                if (!window.jsQR && Vendor) {
                    try {
                        await Vendor.ensure('jsqr');
                    }
                    catch (e) {
                        if (!alive())
                            return false;
                        result.value = '';
                        toast(T('二维码识别引擎加载失败：') + window.api.errText(e), 'error');
                        return false;
                    }
                }
                return alive();
            }
            function showQrDecoded(code) {
                if (code && code.data) {
                    result.value = code.data;
                    toast(T('识别成功'), 'success');
                }
                else {
                    result.value = '';
                    toast(T('未识别到二维码，请确保图片清晰完整'), 'warn');
                }
            }
            async function decodeImage(img, my) {
                const alive = () => my === loadSeq && page.isConnected !== false;
                if (!alive())
                    return;
                const size = getQrImageSize(img);
                if (!size)
                    return;
                const canvas = h('canvas');
                canvas.width = size.w;
                canvas.height = size.h0;
                try {
                    const ctx = window.Canvas2d.get(canvas);
                    ctx.drawImage(img, 0, 0);
                    const data = ctx.getImageData(0, 0, size.w, size.h0);
                    if (!(await ensureQrDecoder(alive)))
                        return;
                    if (!alive())
                        return;
                    const code = window.jsQR ? window.jsQR(data.data, canvas.width, canvas.height) : null;
                    showQrDecoded(code);
                }
                catch (e) {
                    /* getImageData/画布分配仍可能失败（内存不足、上下文丢失）；
                     * load 回调里没人接 Promise，必须在这里收口，否则只剩一条
                     * 控制台 unhandled rejection，界面看起来是"点了没反应"。 */
                    if (!alive())
                        return;
                    result.value = '';
                    toast(T('二维码识别失败：') + window.api.errText(e), 'error');
                }
            }
            let selfUpdating = false;
            let loadSeq = 0;
            async function handleFile(path, blob) {
                const my = ++loadSeq;
                preview.innerHTML = '';
                result.value = '';
                dropLastUrl();
                let img;
                if (blob) {
                    lastObjUrl = URL.createObjectURL(blob);
                    img = h('img', { src: lastObjUrl, alt: T('待识别的图片') });
                }
                else {
                    let r;
                    try {
                        r = await invoke(Channels.CHANNELS.FS.READ_FILE_B64, path);
                    }
                    catch (e) {
                        if (my === loadSeq && page.isConnected !== false)
                            toast(window.api.errText(e), 'error');
                        return;
                    }
                    if (my !== loadSeq)
                        return; // 旧文件的读取晚到，丢弃（R24-35）
                    /* data URL 的 MIME 要和源文件一致：JPG/WebP 被标成 image/png
                     * 时，部分 Chromium 版本会按声明类型解析而拒图。 */
                    const ext = ((path || '').split('.').pop() || '').toLowerCase();
                    const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg'
                        : ext === 'webp' ? 'image/webp'
                            : ext === 'bmp' ? 'image/bmp'
                                : ext === 'gif' ? 'image/gif' : 'image/png';
                    img = h('img', { src: `data:${mime};base64,` + r.b64, alt: T('待识别的图片') });
                }
                preview.appendChild(img);
                img.addEventListener('load', () => { if (my === loadSeq)
                    decodeImage(img, my); });
                /* 解码失败必须有提示：只挂 load 的话，损坏/不支持的图片会让预览区
                 * 一直空白，用户以为工具卡死。与 load 对称挂 error。 */
                img.addEventListener('error', () => { if (my !== loadSeq)
                    return; preview.innerHTML = ''; result.value = ''; if (page.isConnected !== false)
                    toast(T('图片加载失败，请确认文件是有效的图片'), 'error'); });
            }
            const picker = filePicker({
                text: T('拖入或选择二维码图片'),
                single: true,
                emptyText: T('还没有选择图片'),
                filters: [{ name: T('图片'), extensions: ['png', 'jpg', 'jpeg', 'bmp', 'webp', 'gif'] }],
                onBlob: (file) => handleFile(null, file),
                onChange: (items) => {
                    /* selfUpdating = 「这次列表变化是我自己登记的」（剪贴板图片）。
                     * 那一步已经自己设好 preview 了，若还往下走会执行 items.length 分支
                     * 把刚画好的预览清空 —— 粘贴完就白屏。 */
                    if (selfUpdating)
                        return;
                    if (!items.length) {
                        preview.innerHTML = '';
                        result.value = '';
                        dropLastUrl();
                        return;
                    }
                    if (!items[0].virtual)
                        handleFile(items[0].path).catch((e) => { if (page.isConnected !== false)
                            toast(window.api.errText(e), 'error'); });
                }
            });
            /* blob 的 objectURL 生命周期：img 从 DOM 移除后 blob 就不再被引用，
             * 不 revoke 的话它要等下一次 GC 才可能释放。粘贴/选图是高频操作，
             * 把上一次的 URL 存起来、进函数先释放，是成本最低的收口。 */
            let lastObjUrl = null;
            const dropLastUrl = () => { if (lastObjUrl) {
                URL.revokeObjectURL(lastObjUrl);
                lastObjUrl = null;
            } };
            /* 离开页面时把 objectURL 也放掉：它挂在 document 上，等 GC 可能要很久，
             * 而这里粘贴是高频操作，攒着不放没意义。
             * 同时递增 loadSeq：在飞的 CLIP.READ_IMAGE / 图片 load 事件不能在
             * 页面复用回来后再把旧图写进去。 */
            /* 【页面生命周期】交给 lib/page-lifecycle 统一调度。
             * 模块没加载时退回下面的原始注册，行为与迁移前完全一致。 */
            const lcqr = window.PageLifecycle
                ? window.PageLifecycle.create('qr', {
                    onLeave() {
                        loadSeq++;
                        /* objectURL 一旦 revoke，留在预览区的那张 <img> 复用回来就是裂图；
                         * 只在确实释放过 blob URL 时清预览，data URL 图仍可保留。 */
                        if (lastObjUrl) {
                            preview.innerHTML = '';
                            result.value = '';
                        }
                        dropLastUrl();
                    },
                })
                : null;
            if (lcqr) {
                window.App.onCleanup(() => lcqr.leave());
            }
            else {
                /* 退回原实现 */
                window.App.onCleanup(() => {
                    loadSeq++;
                    /* objectURL 一旦 revoke，留在预览区的那张 <img> 复用回来就是裂图；
                     * 只在确实释放过 blob URL 时清预览，data URL 图仍可保留。 */
                    if (lastObjUrl) {
                        preview.innerHTML = '';
                        result.value = '';
                    }
                    dropLastUrl();
                });
            }
            ;
            const pasteBtn = btn(T('从剪贴板识别'), 'btn-secondary', async () => {
                const my = ++loadSeq;
                try {
                    const imgData = await invoke(Channels.CHANNELS.CLIP.READ_IMAGE);
                    if (my !== loadSeq)
                        return;
                    if (!imgData)
                        return toast(T('剪贴板中没有图片'), 'warn');
                    preview.innerHTML = '';
                    const img = h('img', { src: imgData, alt: T('待识别的图片'), style: { maxWidth: '100%' } });
                    preview.appendChild(img);
                    img.addEventListener('load', () => { if (my === loadSeq)
                        decodeImage(img, my); });
                    img.addEventListener('error', () => { if (my !== loadSeq)
                        return; preview.innerHTML = ''; result.value = ''; if (page.isConnected !== false)
                        toast(T('图片加载失败，请确认剪贴板里是有效的图片'), 'error'); });
                    // 剪贴板来源也登记一行（虚拟条目：没有磁盘路径，只作展示）
                    selfUpdating = true;
                    try {
                        picker.clear();
                        picker.list.add([{ path: T('剪贴板图片'), name: T('剪贴板图片'), virtual: true }]);
                    }
                    finally {
                        selfUpdating = false;
                    }
                }
                catch (e) {
                    if (my === loadSeq && page.isConnected !== false)
                        toast(window.api.errText(e), 'error');
                }
            });
            page.appendChild(div('card', div('card-title', T('选择图片')), pasteBtn, picker.el, preview));
            page.appendChild(div('card', div('card-title', T('识别结果')), result, div('form-row', btn(T('复制'), 'btn-sm btn-secondary', () => result.value && copyText(result.value)), btn(T('打开链接'), 'btn-sm btn-secondary', () => {
                /* 识别结果不是网址时要说一句，否则点了没反应，像按钮坏了 */
                if (!/^https?:\/\//.test(result.value))
                    return toast(T('识别结果不是 http/https 链接'), 'warn');
                /* 这里的 ^https?:// 只是快速拦最常见的误点；主进程还会再解析一次
                 * （空 host、非法字符都会 throw）。那条拒绝必须有人接，否则点了
                 * 按钮毫无反馈、控制台只留一条未捕获拒绝。 */
                invoke(Channels.CHANNELS.SHELL.OPEN_URL, result.value)
                    .catch((e) => toast(window.api.errText(e), 'error'));
            }))));
        }
    });
})();
