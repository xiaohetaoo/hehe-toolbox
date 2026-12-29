/* 模块：系统与硬件 —— 反馈与诊断
 *
 * ============ 它解决的是「说不清楚到底哪儿坏了」 ============
 * 用户报问题时最缺的是环境信息：什么版本、什么系统、FFmpeg 装没装、
 * 上次是不是崩过。这些数据本来散在设置页的四处（关于/依赖/崩溃日志），
 * 让用户自己抄一遍既不现实，也容易抄错。
 * 这一页把它们拼成一段纯文本：用户填一句描述 → 复制 → 贴到能贴的地方。
 *
 * ============ 为什么不做「一键发到 GitHub」 ============
 * package.json 里没有 repository 字段（项目没有公开仓库地址），
 * 硬编码一个地址只会在以后仓库搬家时变成死链。所以这里只做
 * 「复制 / 另存为 .txt」—— 用户想贴哪就贴哪，没有过期链接的问题。
 *
 * ============ 拼装逻辑在 lib/diag-report.js ============
 * 那个模块是纯函数：给定字段就返回文本，能单测「缺项不出现 undefined」
 * 「不含用户名/主机名」。这里只负责去取数据、画界面、写文件。
 */
(function () {
    const Channels = window.Channels;
    const { register } = window.Registry;
    const { div, btn, h, icon, toast, copyText } = window.ui;
    const { invoke } = window.api;
    const Diag = window.DiagReport;
    const MOD = 'system';
    const T = (zh, vars) => (typeof TT === 'function' ? TT('feedback', zh, vars) : zh);
    const isEn = () => !!(window.i18n && window.i18n.lang === 'en');
    const TYPES = [
        { id: 'bug', zh: '功能异常', en: 'Something is broken' },
        { id: 'ui', zh: '界面问题', en: 'Visual / layout problem' },
        { id: 'idea', zh: '功能建议', en: 'Feature request' },
        { id: 'other', zh: '其他', en: 'Other' },
    ];
    register({
        id: 'feedback', name: '反馈与诊断', nameEn: 'Feedback & Diagnostics', module: MOD, icon: 'message', i18n: true,
        desc: '把版本、系统、引擎与崩溃情况拼成一段文本，复制后贴给开发者',
        descEn: 'Bundle version, system, engines and crash history into one text you can copy and send',
        keywords: ['反馈', '报错', '反馈问题', '诊断', '日志', 'bug'],
        render(page) {
            if (!Diag) {
                page.appendChild(div('empty-tip', T('诊断模块没有加载成功，请重启后再试。')));
                return;
            }
            let type = 'bug';
            let includeDiag = true;
            let info = null;
            let engines = { ffmpeg: null, office: null };
            let apps = { ready: 0, total: 0 };
            let crash = null;
            let gatherSeq = 0;
            const typeSel = h('select', { class: 'select input-sm' }, ...TYPES.map((t) => h('option', { value: t.id }, isEn() ? t.en : t.zh)));
            typeSel.value = type;
            typeSel.addEventListener('change', () => { type = typeSel.value; refreshPreview(); });
            const desc = h('textarea', {
                class: 'pane-ta', placeholder: T('发生了什么？例如：点了「开始压缩」没反应，界面也没报错。'),
                style: { minHeight: '96px' },
            });
            desc.addEventListener('input', refreshPreview);
            const preview = h('pre', { class: 'diag-pre' }, T('正在收集诊断信息…'));
            /* copyText 自己会 toast「已复制」/「复制失败」，这里不要再弹一次。 */
            const copyBtn = btn(T('复制诊断文本'), 'btn-primary btn-sm', () => {
                copyText(preview.textContent || '');
            });
            const saveBtn = btn(T('另存为 .txt'), 'btn-secondary btn-sm', async () => {
                try {
                    const p = await invoke(Channels.CHANNELS.DIALOG.SAVE, {
                        defaultPath: 'hehe-feedback.txt',
                        filters: [{ name: 'Text', extensions: ['txt'] }],
                    });
                    if (!p || page.isConnected === false)
                        return;
                    await invoke(Channels.CHANNELS.FS.WRITE_TEXT, p, preview.textContent || '');
                    if (page.isConnected !== false)
                        toast(T('已保存：{p}', { p: p }), 'success');
                }
                catch (e) {
                    if (page.isConnected !== false)
                        toast(window.api.errText(e), 'error');
                }
            });
            const reloadBtn = btn(T('重新采集'), 'btn-sm btn-text', () => { gather(); }, 'refresh');
            const sw = window.ui.switchEl(true, (v) => { includeDiag = v; refreshPreview(); }, T('在反馈里附带诊断信息'));
            page.appendChild(div('card', div('card-title', icon('message'), ' ' + T('反馈与诊断')), div('set-desc', T('先说清楚遇到了什么，再把下面这段诊断一起发出来 —— 有版本和引擎状态，才能判断是不是环境问题。')), div('form-row', h('span', { class: 'form-label' }, T('类型')), typeSel), desc));
            page.appendChild(div('card', div('card-title', icon('info'), ' ' + T('诊断信息'), h('span', { class: 'lib-title-tag' }, reloadBtn)), div('form-row', h('span', { class: 'form-label' }, T('附带诊断')), sw), preview, div('form-row', copyBtn, saveBtn), div('field-hint', T('这段文字里不含用户名与主机名；路径中的账户名会被替换成 %USER%。'))));
            function refreshPreview() {
                if (!includeDiag) {
                    preview.textContent = desc.value.trim() || T('（未填写描述）');
                    return;
                }
                preview.textContent = Diag.buildReport({
                    lang: isEn() ? 'en' : 'zh',
                    now: new Date(),
                    version: info && info.appVersion,
                    platform: info && info.platform,
                    arch: info && info.arch,
                    electron: info && info.electron,
                    node: info && info.node,
                    chrome: info && info.chrome,
                    uiLang: isEn() ? 'en' : 'zh',
                    engines: engines,
                    apps: apps,
                    crash: crash,
                    type: type,
                    desc: desc.value,
                });
            }
            /** 引擎探测：Office 可能走 COM（最坏 20 秒），这里最多等 2.5 秒，超时就写「未知」。 */
            async function probeOffice() {
                const p = invoke(Channels.CHANNELS.OFFICE.STATUS).catch(() => null);
                let timer = null;
                const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(null), 2500); });
                const r = await Promise.race([p, timeout]);
                if (timer)
                    clearTimeout(timer);
                return r;
            }
            async function gather() {
                const my = ++gatherSeq;
                preview.textContent = T('正在收集诊断信息…');
                copyBtn.disabled = true;
                saveBtn.disabled = true;
                reloadBtn.disabled = true;
                const [i, ff, office, cr, det] = await Promise.all([
                    invoke(Channels.CHANNELS.APP.GET_INFO).catch(() => null),
                    invoke(Channels.CHANNELS.FFMPEG.STATUS).catch(() => null),
                    probeOffice(),
                    invoke(Channels.CHANNELS.APP.CRASH_INFO).catch(() => null),
                    invoke(Channels.CHANNELS.SUPER.DETECT).catch(() => null),
                ]);
                if (my !== gatherSeq)
                    return;
                info = i || null;
                engines = {
                    ffmpeg: ff ? !!(ff.ffmpeg || ff.ready) : null,
                    /* office 对象：{office:true, soffice:path} —— 有任何一个就说明能打开文档 */
                    office: office ? !!(office.office || office.soffice) : null,
                };
                const Catalog = window.AppCatalog;
                const total = Catalog && Catalog.all ? Catalog.all().length : 0;
                const detected = (det && det.detected) || {};
                apps = { ready: Object.keys(detected).filter((k) => detected[k]).length, total: total };
                crash = cr ? {
                    lastSessionCrashed: !!cr.lastSessionCrashed,
                    count: Number(cr.count) || 0,
                    latest: cr.latest || null,
                } : null;
                refreshPreview();
                copyBtn.disabled = false;
                saveBtn.disabled = false;
                reloadBtn.disabled = false;
            }
            gather();
        },
    });
})();
