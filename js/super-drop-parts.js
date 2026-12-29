/* 超级拖拽卡片零件：打开方式下拉框、预览、更多菜单与安装流程（TypeScript 源）。 */
(function () {
    function createParts(deps) {
        const w = window;
        const { T, lang, appName, appOf, isCustomApp, isSystemChoice, appDisplayName, validCustomPref, appPool, appById, applyApp, applySystem, applyCustom, appRoleText, appStateText, primaryLabel, statusFor, showStatus, openUrl, reveal, openDefault, openWith, toast, showError, setText, setBtnLabel, disabled, closeActive, invoke, on, getActive, } = deps;
        function pickerInitialValue(info, P, current) {
            if (isSystemChoice(info) && !info.kind.unsafeDefault)
                return P ? P.SYSTEM : '__system__';
            if (isCustomApp(current))
                return P ? P.CUSTOM : '__custom__';
            if (current)
                return current.id;
            return '';
        }
        function appendPickerApps(select, info, pool) {
            for (const app of pool) {
                const role = appRoleText(info, app);
                const state = appStateText(app);
                const opt = window.ui.h('option', {
                    value: app.id,
                    title: role + ' · ' + appDisplayName(app) + ' · ' + state,
                }, appDisplayName(app) + ' · ' + state);
                select.appendChild(opt);
            }
        }
        function updateSavedCustomOption(customOpt, info, P) {
            if (!P)
                return;
            const preferredForKind = info.preferred && info.preferred[info.kind.id];
            if (P.isCustom(preferredForKind)) {
                customOpt.textContent = T('super.customSaved', { app: String(preferredForKind && preferredForKind.name || '') });
            }
        }
        function snapshotInfo(info) {
            return {
                primary: info.primary,
                installed: info.installed,
                exePath: info.exePath,
                system: info.system,
                selectedAppId: info.selectedAppId,
                customMissing: info.customMissing,
                preferred: info.preferred,
            };
        }
        function makeAppPicker(info, statusEl, getPrimaryBtn, onDownloaded, onSelected) {
            const P = w.SuperDropPrefs;
            if (!P || !P.canChoose || !P.canChoose(info.kind))
                return null;
            const pool = appPool(info);
            const row = window.ui.div('sd-open-with');
            row.appendChild(window.ui.div('sd-open-with-label', T('super.openWithLabel', '打开方式')));
            const select = window.ui.h('select', {
                class: 'select sd-app-select',
                'aria-label': T('super.openWithLabel', '打开方式'),
            });
            appendPickerApps(select, info, pool);
            const systemOpt = window.ui.h('option', { value: P ? P.SYSTEM : '__system__' }, T('super.systemDefault', '系统默认程序'));
            const customOpt = window.ui.h('option', { value: P ? P.CUSTOM : '__custom__' }, T('super.chooseOther', '选择其他程序…'));
            if (!info.kind.unsafeDefault)
                select.appendChild(systemOpt);
            select.appendChild(customOpt);
            const current = appOf(info);
            updateSavedCustomOption(customOpt, info, P);
            const initialValue = pickerInitialValue(info, P, current);
            if (initialValue)
                select.value = initialValue;
            row.appendChild(select);
            let lastValue = select.value;
            const download = window.ui.btn(T('super.download', '下载'), 'btn-text btn-sm sd-app-download', async () => {
                const app = appById(info, select.value);
                if (!app || !app.officialUrl)
                    return;
                try {
                    await openUrl(app.officialUrl);
                    showStatus(statusEl, { kind: 'warn', text: T('super.downloadHint', '下载安装后，回到这里点“重新检查”。') });
                    if (typeof onDownloaded === 'function')
                        onDownloaded();
                }
                catch (e) {
                    showError(statusEl, e);
                }
            }, 'download');
            const refreshDownload = () => {
                const app = appById(info, select.value);
                const show = !!(app && !app.installed && app.officialUrl);
                download.style.display = show ? '' : 'none';
                if (!app)
                    return;
                setBtnLabel(download, T('super.download', '下载'));
                download.title = T('super.downloadApp', '打开 {app} 官网下载', { app: appDisplayName(app) });
            };
            async function pickCustom() {
                try {
                    const picked = await window.api.invoke(window.Channels.CHANNELS.DIALOG.OPEN, {
                        title: T('super.chooseOtherTitle', '选择用来打开这类文件的程序'),
                        properties: ['openFile'],
                        filters: [{ name: T('super.programFilter', '程序'), extensions: ['exe', 'com'] }],
                    });
                    const file = Array.isArray(picked) ? picked[0] : picked;
                    if (!file || typeof file !== 'string')
                        return null;
                    const pref = validCustomPref(file);
                    if (!pref) {
                        toast(T('super.customInvalid', '请选择 .exe 或 .com 程序。'), 'error');
                        return null;
                    }
                    return pref;
                }
                catch (e) {
                    showError(statusEl, e);
                    return null;
                }
            }
            function rollbackCustomChoice(before, beforeInfo) {
                Object.assign(info, beforeInfo);
                select.value = before || '';
                lastValue = before || '';
                const oldPref = beforeInfo.preferred && beforeInfo.preferred[info.kind.id];
                customOpt.textContent = P && P.isCustom(oldPref)
                    ? T('super.customSaved', { app: String(oldPref && oldPref.name || '') })
                    : T('super.chooseOther', '选择其他程序…');
                showStatus(statusEl, statusFor(info));
                setBtnLabel(getPrimaryBtn(), primaryLabel(info));
                refreshDownload();
            }
            async function saveChoicePreference(stored, before, beforeInfo) {
                if (!P)
                    return;
                try {
                    const next = P.set(info.preferred || {}, info.kind.id, stored, info.kind.appId);
                    info.preferred = next;
                    const btn = getPrimaryBtn();
                    if (btn)
                        disabled(btn, true);
                    try {
                        await invoke(window.Channels.CHANNELS.STORE.SET, P.KEY, next);
                    }
                    finally {
                        if (btn)
                            disabled(btn, false);
                    }
                }
                catch (e) {
                    if (P && P.isCustom(stored)) {
                        rollbackCustomChoice(before, beforeInfo);
                        toast(T('super.customSaveFail', '没能保存这个自定义程序，已恢复原来的打开方式。'), 'error');
                        return;
                    }
                    toast(T('super.prefSaveFail', '这个选择只在本次生效：没能保存到设置，下次拖入同类型文件会恢复默认。'), 'error');
                }
            }
            select.addEventListener('change', async () => {
                const before = lastValue || info.selectedAppId || pickerInitialValue(info, P, current) || '';
                const beforeInfo = snapshotInfo(info);
                const value = select.value;
                let stored = value;
                if (value === (P ? P.SYSTEM : '__system__')) {
                    applySystem(info);
                }
                else if (value === (P ? P.CUSTOM : '__custom__')) {
                    const picked = await pickCustom();
                    if (!picked) {
                        select.value = before || '';
                        return;
                    }
                    applyCustom(info, picked);
                    stored = picked;
                    customOpt.textContent = T('super.customSaved', { app: picked.name || T('super.chooseOther', '选择其他程序…') });
                }
                else if (!applyApp(info, value)) {
                    select.value = before || '';
                    return;
                }
                lastValue = select.value;
                showStatus(statusEl, statusFor(info));
                setBtnLabel(getPrimaryBtn(), primaryLabel(info));
                refreshDownload();
                if (typeof onSelected === 'function')
                    onSelected();
                await saveChoicePreference(stored, before, beforeInfo);
            });
            row.appendChild(download);
            refreshDownload();
            function refreshOptions() {
                const poolNow = appPool(info);
                for (const opt of Array.from(select.options)) {
                    const app = poolNow.find((item) => item.id === opt.value);
                    if (!app)
                        continue;
                    const role = appRoleText(info, app);
                    const state = appStateText(app);
                    opt.textContent = appDisplayName(app) + ' · ' + state;
                    opt.title = role + ' · ' + appDisplayName(app) + ' · ' + state;
                }
                refreshDownload();
            }
            return { row, refreshOptions };
        }
        function previewBox() {
            const wrap = window.ui.div('sd-preview');
            wrap.style.display = 'none';
            return wrap;
        }
        function showPreviewMessage(wrap, text) {
            if (!wrap)
                return;
            wrap.innerHTML = '';
            wrap.appendChild(window.ui.div('sd-preview-note', text));
            wrap.style.display = '';
        }
        function fillImagePreview(wrap, info) {
            if (!info.previewUrl)
                return;
            const img = window.ui.h('img', { src: info.previewUrl, alt: info.name });
            img.className = 'sd-preview-img';
            const meta = window.ui.div('sd-preview-meta', '');
            img.addEventListener('load', () => {
                if (img.naturalWidth && img.naturalHeight) {
                    setText(meta, T('super.imageSize', '{w} × {h}', { w: img.naturalWidth, h: img.naturalHeight }));
                }
            });
            img.addEventListener('error', () => {
                if (wrap.isConnected)
                    showPreviewMessage(wrap, T('super.previewFailed', '预览失败，点“打开”用软件查看。'));
            });
            wrap.appendChild(img);
            wrap.appendChild(meta);
            wrap.style.display = '';
        }
        function fillVideoPreview(wrap, info) {
            if (!info.previewUrl)
                return;
            const video = window.ui.h('video', { src: info.previewUrl, controls: true, preload: 'metadata' });
            video.className = 'sd-preview-video';
            const meta = window.ui.div('sd-preview-meta', '');
            video.addEventListener('loadedmetadata', () => {
                const bits = [];
                if (video.videoWidth && video.videoHeight)
                    bits.push(video.videoWidth + ' × ' + video.videoHeight);
                if (isFinite(video.duration))
                    bits.push(window.ui.fmtTime(video.duration * 1000));
                setText(meta, bits.join(' · '));
            });
            video.addEventListener('error', () => {
                if (wrap.isConnected)
                    showPreviewMessage(wrap, T('super.previewUnsupported', '这个文件暂时不能在这里预览，点“打开”用软件查看。'));
            });
            wrap.appendChild(video);
            wrap.appendChild(meta);
            wrap.style.display = '';
        }
        function fillAudioPreview(wrap, info) {
            if (!info.previewUrl)
                return;
            const audio = window.ui.h('audio', { src: info.previewUrl, controls: true, preload: 'metadata' });
            audio.className = 'sd-preview-audio';
            wrap.appendChild(audio);
            wrap.style.display = '';
        }
        async function fillTextPreview(wrap, info) {
            if (info.size > 1024 * 1024) {
                showPreviewMessage(wrap, T('super.previewTooLarge', '文件较大，已跳过预览。'));
                return;
            }
            try {
                const r = await invoke(window.Channels.CHANNELS.FS.READ_TEXT, info.path);
                if (!wrap.isConnected)
                    return;
                const text = (r && typeof r === 'object' && 'content' in r) ? r.content : r;
                const pre = window.ui.h('pre', { class: 'sd-preview-text' });
                pre.textContent = String(text || '').slice(0, 4000);
                wrap.appendChild(pre);
                wrap.style.display = '';
            }
            catch (e) {
                if (wrap.isConnected)
                    showPreviewMessage(wrap, T('super.previewFailed', '预览失败，点“打开”用软件查看。'));
            }
        }
        function decodeBase64Bytes(b64) {
            const bin = atob(b64);
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++)
                bytes[i] = bin.charCodeAt(i);
            return bytes;
        }
        function ensurePdfWorker() {
            const pdf = w.pdfjsLib;
            if (!pdf)
                return;
            if (!pdf.GlobalWorkerOptions.workerSrc) {
                pdf.GlobalWorkerOptions.workerSrc = 'node_modules/pdfjs-dist/build/pdf.worker.min.js';
            }
        }
        async function renderPdfFirstPage(wrap, pdf) {
            const page = await pdf.getPage(1);
            const base = page.getViewport({ scale: 1 });
            const scale = Math.min(1.4, 420 / base.width);
            const viewport = page.getViewport({ scale });
            const canvas = document.createElement('canvas');
            canvas.className = 'sd-preview-pdf';
            canvas.width = Math.floor(viewport.width);
            canvas.height = Math.floor(viewport.height);
            await page.render({ canvasContext: window.Canvas2d.get(canvas), viewport }).promise;
            if (!wrap.isConnected)
                return;
            wrap.appendChild(canvas);
            wrap.appendChild(window.ui.div('sd-preview-meta', T('super.pdfPages', '共 {n} 页', { n: pdf.numPages })));
            wrap.style.display = '';
        }
        async function destroyPdfDoc(pdf) {
            if (pdf && typeof pdf.destroy === 'function') {
                try {
                    await pdf.destroy();
                }
                catch (e) { /* 已销毁或 worker 已退出 */ }
            }
        }
        async function fillPdfPreview(wrap, info) {
            try {
                await w.Vendor.ensure('pdfjs');
            }
            catch (e) {
                if (wrap.isConnected)
                    showPreviewMessage(wrap, T('super.previewFailed', '预览失败，点“打开”用软件查看。'));
                return;
            }
            if (!w.pdfjsLib) {
                showPreviewMessage(wrap, T('super.previewUnsupported', '这个文件暂时不能在这里预览，点“打开”用软件查看。'));
                return;
            }
            if (info.size > 30 * 1024 * 1024) {
                showPreviewMessage(wrap, T('super.previewTooLarge', '文件较大，已跳过预览。'));
                return;
            }
            let pdf = null;
            try {
                const r = await invoke(window.Channels.CHANNELS.FS.READ_FILE_B64, info.path);
                if (!wrap.isConnected)
                    return;
                const bytes = decodeBase64Bytes(r.b64 || '');
                ensurePdfWorker();
                pdf = await w.pdfjsLib.getDocument({ data: bytes, isEvalSupported: false }).promise;
                if (!wrap.isConnected)
                    return;
                await renderPdfFirstPage(wrap, pdf);
            }
            catch (e) {
                if (wrap.isConnected)
                    showPreviewMessage(wrap, T('super.previewFailed', '预览失败，点“打开”用软件查看。'));
            }
            finally {
                await destroyPdfDoc(pdf);
            }
        }
        function mountPreview(wrap, info) {
            if (!info || info.isDir || info.kind.risk === 'executable')
                return;
            const p = info.kind.preview;
            if (p === 'text' && info.kind.id === 'spreadsheet'
                && ['csv', 'tsv'].indexOf(String(info.ext || '').toLowerCase()) < 0)
                return;
            if (p === 'image')
                fillImagePreview(wrap, info);
            else if (p === 'video')
                fillVideoPreview(wrap, info);
            else if (p === 'audio')
                fillAudioPreview(wrap, info);
            else if (p === 'text')
                fillTextPreview(wrap, info);
            else if (p === 'pdf')
                fillPdfPreview(wrap, info);
        }
        function moreOpenHandler(statusEl, runner) {
            return async () => {
                try {
                    await runner();
                    closeActive();
                }
                catch (e) {
                    showError(statusEl, e);
                }
            };
        }
        function addOpenMore(add, statusEl, text, runner) {
            return add(text, 'external', moreOpenHandler(statusEl, runner));
        }
        function appendArchiveMore(add, info, statusEl, seen, mainApp) {
            const seven = appById(info, '7zip');
            if (seven && seven.installed) {
                seen.add('7zip');
                addOpenMore(add, statusEl, T('super.openArchiveApp', '用 {app} 打开压缩包', { app: appDisplayName(seven) }), () => openWith(info, '7zip'));
                return;
            }
            if (mainApp && mainApp.installed && mainApp.id !== '7zip') {
                seen.add(mainApp.id);
                addOpenMore(add, statusEl, T('super.openArchiveApp', '用 {app} 打开压缩包', { app: appDisplayName(mainApp) }), () => openWith(info, mainApp.id));
            }
        }
        function appendMorePrimary(add, info, statusEl, seen) {
            const mainApp = appOf(info);
            if (isSystemChoice(info)) {
                addOpenMore(add, statusEl, T('super.openDefault', '用电脑已有的程序打开'), () => openDefault(info));
                return;
            }
            if (isCustomApp(mainApp) && !info.customMissing) {
                addOpenMore(add, statusEl, T('super.openWith', '用 {app} 打开', { app: appDisplayName(mainApp) }), () => openWith(info, null, mainApp.custom.path));
                return;
            }
            if (info.kind.id === 'archive') {
                appendArchiveMore(add, info, statusEl, seen, mainApp);
                return;
            }
            if (mainApp && info.installed && !isSystemChoice(info) && !isCustomApp(mainApp)) {
                seen.add(mainApp.id);
                addOpenMore(add, statusEl, T('super.openWith', '用 {app} 打开', { app: appDisplayName(mainApp) }), () => openWith(info, mainApp.id));
            }
        }
        function appendAltMore(add, info, statusEl, seen) {
            for (const alt of (info.alternatives || [])) {
                if (!alt || !alt.installed || seen.has(alt.id))
                    continue;
                if (info.kind.id === 'archive' && alt.id === 'explorer')
                    continue;
                seen.add(alt.id);
                addOpenMore(add, statusEl, T('super.openWith', '用 {app} 打开', { app: appName(alt.id) }), () => openWith(info, alt.id));
            }
        }
        function appendMissingAppMore(add, info, statusEl) {
            const mainApp = appOf(info);
            if (mainApp && !info.installed && info.kind.risk !== 'executable' && info.kind.risk !== 'script') {
                addOpenMore(add, statusEl, T('super.openDefault', '用电脑已有的程序打开'), () => openDefault(info));
            }
        }
        function appendScriptRunMore(add, info, statusEl) {
            add(T('super.runScript', '仍要运行（有风险）'), 'alert', async () => {
                const ok = await window.ui.confirmBox({
                    title: T('super.runTitle', '确认运行这个文件？'),
                    message: T('super.runScriptConfirm', '这是脚本，运行后可能自动改动文件或设置。只有在你信任它时才继续。'),
                    danger: true,
                    okText: T('super.runAnywayShort', '仍要打开'),
                });
                if (!ok)
                    return;
                try {
                    await openDefault(info);
                    closeActive();
                }
                catch (e) {
                    showError(statusEl, e);
                }
            }, true);
        }
        function appendCopyPathMore(add, info) {
            add(T('super.copyPath', '复制文件路径'), 'copy', async () => {
                try {
                    await window.ui.copyText(info.path);
                    toast(T('super.copied', '路径已复制'));
                }
                catch (e) {
                    toast(T('super.copyFail', '复制失败'), 'error');
                }
            });
        }
        function makeMore(info, statusEl, onRecheck) {
            const more = window.ui.div('sd-more');
            more.style.display = 'none';
            const title = window.ui.div('sd-more-title', T('super.moreTitle', '更多操作'));
            more.appendChild(title);
            const add = (text, icon, fn, danger) => {
                const b = window.ui.btn(text, 'btn-text btn-sm' + (danger ? ' sd-danger-text' : ''), fn, icon);
                more.appendChild(b);
                return b;
            };
            const seen = new Set();
            appendMorePrimary(add, info, statusEl, seen);
            appendAltMore(add, info, statusEl, seen);
            appendMissingAppMore(add, info, statusEl);
            addOpenMore(add, statusEl, T('super.chooseApp', '选择其他应用'), () => invoke(window.Channels.CHANNELS.SUPER.OPEN_WITH_DIALOG, info.path));
            add(T('super.reveal', '在文件夹中显示'), 'folder', async () => {
                await reveal(info.path);
                closeActive();
            });
            if (info.kind.risk === 'script')
                appendScriptRunMore(add, info, statusEl);
            appendCopyPathMore(add, info);
            if (onRecheck) {
                add(T('super.retry', '重新检查'), 'refresh', onRecheck);
            }
            return more;
        }
        function makeLegacy(opts) {
            if (!opts || typeof opts.onToolbox !== 'function')
                return null;
            const details = document.createElement('details');
            details.className = 'sd-legacy';
            const summary = document.createElement('summary');
            summary.className = 'sd-legacy-summary';
            summary.textContent = T('super.legacyTitle', '原来的拖拽选择');
            details.appendChild(summary);
            details.appendChild(window.ui.div('sd-legacy-hint', T('super.legacyHint', '不想用上面的推荐打开方式？可以按文件类型交给核核工具箱里的工具处理。')));
            details.appendChild(window.ui.btn(T('super.useToolbox', '用核核工具箱处理'), 'btn-secondary btn-sm', () => {
                closeActive();
                opts.onToolbox();
            }, 'grid'));
            return details;
        }
        function installRetryUi(statusEl, primaryBtn, setRecheck, status) {
            showStatus(statusEl, status);
            setBtnLabel(primaryBtn, T('super.retry', '重新检查'));
            disabled(primaryBtn, false);
            if (setRecheck)
                setRecheck(true);
        }
        function installOutcome(r) {
            if (r && r.ok && r.installed)
                return 'installed';
            if (r && r.ok && r.needsCheck)
                return 'needsCheck';
            if (r && r.busy)
                return 'busy';
            if (r && r.fallback)
                return 'fallback';
            return 'failed';
        }
        async function openInstallPage(app, statusEl, primaryBtn, setRecheck) {
            try {
                await openUrl(app.officialUrl);
                showStatus(statusEl, { kind: 'warn', text: T('super.downloadHint', '下载安装后，回到这里点“重新检查”。') });
                setBtnLabel(primaryBtn, T('super.retry', '重新检查'));
                if (setRecheck)
                    setRecheck(true);
            }
            catch (e) {
                showError(statusEl, e);
            }
        }
        function applyInstallProgress(d, appId, progressEl) {
            const data = d;
            if (!data || data.appId !== appId)
                return;
            if (data.percent != null) {
                progressEl.classList.remove('indeterminate');
                const fill = progressEl.querySelector('.sd-progress-fill');
                if (fill)
                    fill.style.width = Math.max(0, Math.min(100, data.percent)) + '%';
            }
        }
        async function applyInstallOutcome(info, app, statusEl, primaryBtn, setRecheck, r) {
            const outcome = installOutcome(r);
            if (outcome === 'installed') {
                info.installed = true;
                if (r.exePath)
                    info.exePath = r.exePath;
                showStatus(statusEl, { kind: 'ok', text: T('super.installDone', '安装完成，正在打开…') });
                setBtnLabel(primaryBtn, T('super.open', '打开'));
                disabled(primaryBtn, false);
                try {
                    await openWith(info, app.id);
                    closeActive();
                }
                catch (e) {
                    showError(statusEl, e);
                }
                return;
            }
            if (outcome === 'needsCheck') {
                installRetryUi(statusEl, primaryBtn, setRecheck, {
                    kind: 'warn',
                    text: T('super.installNeedsCheck', '安装已完成，但没有找到程序路径。请点“重新检查”。'),
                });
                return;
            }
            if (outcome === 'busy') {
                installRetryUi(statusEl, primaryBtn, setRecheck, { kind: 'warn', text: T('super.installBusy', '这个软件正在安装，请稍候。') });
                return;
            }
            if (outcome === 'fallback') {
                const reason = lang() === 'zh' && r.error ? r.error + ' ' : '';
                installRetryUi(statusEl, primaryBtn, setRecheck, {
                    kind: 'warn',
                    text: reason + T('super.installFallback', '无法自动安装，请从官网下载后重试。')
                        + ' ' + T('super.downloadHint', '下载安装后，回到这里点“重新检查”。'),
                });
                if (r.officialUrl)
                    openUrl(r.officialUrl).catch(() => { });
                return;
            }
            const msg = lang() === 'zh' && r && r.error
                ? T('super.installFailed', '安装失败：{err}', { err: r.error })
                : T('super.installFailedShort', '安装失败');
            installRetryUi(statusEl, primaryBtn, setRecheck, { kind: 'danger', text: msg });
        }
        function showInstallCatch(statusEl, primaryBtn, setRecheck, e) {
            const errText = window.api.errText ? window.api.errText(e) : String((e && e.message) || e);
            showError(statusEl, e, T('super.installFailed', '安装失败：{err}', { err: errText }));
            setBtnLabel(primaryBtn, T('super.retry', '重新检查'));
            disabled(primaryBtn, false);
            if (setRecheck)
                setRecheck(true);
        }
        async function installApp(info, statusEl, primaryBtn, progressEl, setRecheck, isOpen) {
            const app = appOf(info);
            if (!app)
                return;
            const ownerCard = getActive();
            if (!app.canInstall) {
                await openInstallPage(app, statusEl, primaryBtn, setRecheck);
                return;
            }
            disabled(primaryBtn, true);
            showStatus(statusEl, { kind: 'warn', text: T('super.installing', '正在安装 {app}…', { app: appName(app.id) }) });
            progressEl.style.display = '';
            progressEl.classList.add('indeterminate');
            const off = on(window.Channels.CHANNELS.SUPER.INSTALL_PROGRESS, (d) => applyInstallProgress(d, app.id, progressEl));
            if (ownerCard && getActive() === ownerCard)
                ownerCard.offProgress = off;
            try {
                const r = await invoke(window.Channels.CHANNELS.SUPER.INSTALL, app.id);
                if (isOpen && !isOpen())
                    return;
                await applyInstallOutcome(info, app, statusEl, primaryBtn, setRecheck, r);
            }
            catch (e) {
                showInstallCatch(statusEl, primaryBtn, setRecheck, e);
            }
            finally {
                try {
                    off();
                }
                catch (e) { /* ignore */ }
                const curActive = getActive();
                if (curActive && curActive.offProgress === off)
                    curActive.offProgress = null;
                progressEl.classList.remove('indeterminate');
                progressEl.style.display = 'none';
            }
        }
        return { makeAppPicker, previewBox, mountPreview, makeMore, makeLegacy, installApp, snapshotInfo };
    }
    window.SuperDropParts = { createParts };
})();
