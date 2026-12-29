/* 模块：多媒体处理 —— screen-rec（任务 9 从 media.js 拆出，逻辑逐字搬移，未改语义） */
(function () {
    const Channels = window.Channels; // IPC 通道名常量（见 lib/channels.js）
    const { register } = window.Registry;
    const { escapeHtml, div, btn, toast, fmtBytes } = window.ui;
    const { invoke } = window.api;
    const S = window.Status; // 状态行语义状态（js/status.js）
    const MOD = 'media';
    const T = (zh, vars) => (typeof TT === 'function' ? TT('screenrec', zh, vars) : zh);
    register({ i18n: true,
        id: 'screen-rec', name: '屏幕录制', nameEn: 'Screen Record', module: MOD, icon: 'film',
        desc: '录制全屏或框选区域为 MP4，可选麦克风与摄像头画中画、暂停恢复、直出 GIF', descEn: 'Record the screen or a region, optionally with microphone and camera overlay',
        keywords: ['录制', '录屏', '屏幕', 'video', 'capture', '区域', '摄像头', '画中画', 'camera', 'webcam'],
        render(page) {
            /* 【默认帧率可配置】设置 → 通用 → 录屏默认帧率。
             * 优先级：上次用的（settings.recPrefs，见下方 prefsP 恢复）> 本设置 > 30。
             * 也就是说：用户在这个页面上手动选过就以那次为准，
             * 全局设置只决定"第一次打开时默认是什么"。 */
            const defFps = String((window.Prefs && window.Prefs.get('recFps')) || 30);
            const fpsSel = h('select', { class: 'select input-sm' }, h('option', { value: '15' }, T('15 帧（文件小）')), h('option', { value: '30' }, T('30 帧（流畅）')), h('option', { value: '60' }, T('60 帧（高帧率）')));
            /* 用 select 已有选项匹配，避免配置值不在列表里（例如 45）时变成空选中 */
            fpsSel.value = [...fpsSel.options].some(o => o.value === defFps) ? defFps : '30';
            const audioSel = h('select', { class: 'select input-sm', style: { maxWidth: '220px' } }, h('option', { value: '' }, T('不录声音')));
            const camSel = h('select', { class: 'select input-sm', style: { maxWidth: '220px' } }, h('option', { value: '' }, T('不录摄像头')));
            const camPosSel = h('select', { class: 'select input-sm' }, h('option', { value: 'rb', selected: true }, T('右下角')), h('option', { value: 'lb' }, T('左下角')), h('option', { value: 'rt' }, T('右上角')), h('option', { value: 'lt' }, T('左上角')));
            camPosSel.disabled = true;
            const camSizeSel = h('select', { class: 'select input-sm' }, h('option', { value: '0.15' }, T('小（15%）')), h('option', { value: '0.25', selected: true }, T('中（25%）')), h('option', { value: '0.35' }, T('大（35%）')));
            camSizeSel.disabled = true;
            // 摄像头实时预览：选完就能看到画面，避免录完才发现角度/位置不对
            const camPreview = h('video', { autoplay: true, muted: true, playsinline: true,
                style: { width: '160px', height: '120px', objectFit: 'cover', borderRadius: '8px', background: '#000', display: 'none' } });
            const camPreviewHint = h('span', { class: 'field-hint' }, T('选择摄像头后在此预览'));
            let previewStream = null;
            /* 【页面是否已销毁 —— 序号方案堵不住的那条路】
             * generation 序号能挡住「同一个 startPreview 里迟到的 getUserMedia」，
             * 但挡不住「离页之后才发起的新一轮 startPreview」：camOn() 由
             * REC.AUDIO_DEVICES → STORE.GET 两条 IPC 的 then 链调用，设备枚举慢时
             * 可能整条链在用户切页之后才跑到。那时 startPreview 先 await stopPreview()
             * （内部又递增一次 generation），再领当下的新值当 gen —— 自己领的号
             * 永远不会过期，于是摄像头被真的打开，而页面已经销毁、没人能关它。
             * 用 disposed 把「这一页已经走了」这个事实显式记住；保活复用回来时
             * 由 onEnter 复位（同一块 DOM，闭包变量还在）。 */
            let disposed = false;
            /* 【页面已销毁的标记】
             * onCleanup 里 stopPreview() 只能停掉「当时已知」的 stream。
             * 但 getUserMedia 是异步的：用户刚选完摄像头就切走页面时，
             * 请求还在飞 —— stopPreview 跑完了、previewStream 还是 null，
             * 随后 getUserMedia 才 resolve，于是摄像头被打开、指示灯亮起，
             * 而这段代码所属的页面已经销毁，再也没有人会去停它。
             * 所以用一个标记把这条路堵上：destroyed 之后不再启动预览，
             * 并且拿到 stream 时若发现已销毁，立刻把它关掉。 */
            /* 【两套 per-run token】
             * ① recordingRunToken —— start() 里跨了 FFMPEG.STATUS / DIALOG.SAVE /
             *    REC.START 三个 await，用户可能在任一时刻离开页面。离开时递增
             *    序号；异步返回后若序号不一致，说明「这趟已经作废」：
             *      · 不能把 recording 置真、不能改界面；
             *      · 如果 REC.START 真的已经启动，必须立刻 REC.STOP 收尾，
             *        否则录屏会偷偷在后台跑（用户以为没开始）。
             * ② previewGeneration —— startPreview() 里 getUserMedia 可能跨越页面
             *    生命周期。每次调用递增；返回时序号不一致就把刚拿到的 stream
             *    关掉（不能留着，摄像头的指示灯会一直亮）。
             * 用序号而不是布尔 destroyed：布尔复位后无法区分「旧请求」与「新请求」，
             * 复用回来时旧请求会拿到新状态的通行证。 */
            let recordingRunToken = 0;
            let previewGeneration = 0;
            async function stopPreview() {
                /* 递增 generation：任何在飞的 getUserMedia 回来时都会发现自己过期 */
                previewGeneration++;
                if (previewStream) {
                    previewStream.getTracks().forEach(t => { try {
                        t.stop();
                    }
                    catch (e) { } });
                    previewStream = null;
                }
                camPreview.srcObject = null;
                camPreview.style.display = 'none';
            }
            // dshow 设备名（ffmpeg 用）与 getUserMedia 的 deviceId 是两套体系：
            // deviceId 是浏览器侧的 GUID，拿 dshow 名当 deviceId 约束永远不会命中，
            // ideal 语义下静默回落到系统默认摄像头 —— 预览和录制可能不是同一个设备。
            // 正确做法：enumerateDevices() 拿 label，按名称匹配出真正的 deviceId。
            async function resolveDeviceId(dshowName) {
                if (!dshowName || !navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices)
                    return null;
                try {
                    // 未授权前 enumerateDevices 的 label 是空的，先申请一次权限把 label 解锁
                    const needPerm = async () => {
                        const list = await navigator.mediaDevices.enumerateDevices();
                        return list.some(d => d.kind === 'videoinput' && !d.label);
                    };
                    if (await needPerm()) {
                        try {
                            const tmp = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
                            tmp.getTracks().forEach(t => { try {
                                t.stop();
                            }
                            catch (e) { } });
                        }
                        catch (e) { /* 无权限就用不了预览，但录制不受影响 */ }
                    }
                    const cams = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
                    // 1) 完全相等 2) 忽略大小写相等 3) 双向包含（浏览器 label 常带 " (VID_xxx)" 后缀）
                    const norm = (s) => String(s || '').toLowerCase().replace(/^\s*📷\s*/, '').trim();
                    const want = norm(dshowName);
                    let hit = cams.find(d => norm(d.label) === want);
                    if (!hit)
                        hit = cams.find(d => norm(d.label).includes(want) || want.includes(norm(d.label)));
                    return hit ? hit.deviceId : null;
                }
                catch (e) {
                    return null;
                }
            }
            async function startPreview(dshowName) {
                if (disposed)
                    return;
                await stopPreview();
                /* stopPreview 已经递增过 generation，这里领当下的值 */
                const gen = previewGeneration;
                if (disposed)
                    return;
                if (!dshowName) {
                    camPreviewHint.textContent = T('选择摄像头后在此预览');
                    return;
                }
                try {
                    const realId = await resolveDeviceId(dshowName);
                    /* resolveDeviceId 里要等权限，可能已经离开页面/换过设备 */
                    if (disposed || gen !== previewGeneration)
                        return;
                    if (!realId) {
                        // 不静默回落到默认摄像头：那会预览一个跟录制不同的设备，比不预览更误导
                        camPreviewHint.textContent = T('预览不可用：浏览器未匹配到该摄像头（名称不一致），录制不受影响');
                        return;
                    }
                    const stream = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: realId } }, audio: false });
                    /* 【拿到 stream 时再比一次 generation】这个 await 可能跨越了整个
                     * 页面生命周期（或用户又切了别的摄像头）。过期就把刚拿到的流关掉 ——
                     * 否则摄像头指示灯一直亮，而此刻没有任何界面能关它。 */
                    if (disposed || gen !== previewGeneration) {
                        stream.getTracks().forEach(t => { try {
                            t.stop();
                        }
                        catch (e) { } });
                        return;
                    }
                    previewStream = stream;
                    camPreview.srcObject = previewStream;
                    camPreview.style.display = 'block';
                    camPreviewHint.textContent = T('预览中（录制时叠加到画面角落）');
                }
                catch (e) {
                    camPreviewHint.textContent = T('预览不可用：') + window.api.errText(e) + T('（不影响录制）');
                }
            }
            const regionLabel = h('span', { class: 'field-hint' }, T('全屏'));
            const regionBtn = btn(T('选择区域'), 'btn-sm btn-secondary', pickRegion, 'crop');
            // 按钮文案改成「清除区域」：原来叫「✕ 全屏」，而紧挨着的 regionLabel 也显示「全屏」，
            // 两个「全屏」并排重复，用户分不清哪个是按钮哪个是状态。
            // 另外这里必须放在 regionLabel 之后声明 —— 原来的箭头函数引用了后面的 const，
            // 属于暂时性死区，点击瞬间虽然能用，但顺序本身是不可靠的写法。
            const clearRegionBtn = btn(T('清除区域'), 'btn-sm btn-text', () => { region = null; regionLabel.textContent = T('全屏'); });
            const gifChk = h('input', { type: 'checkbox', class: 'checkbox' });
            const status = h('div', { class: 'field-hint' }, T('支持区域录制、麦克风、摄像头画中画、暂停恢复；停止后自动封装'));
            const startBtn = btn(T('开始录制'), 'btn-primary', start, 'activity');
            const pauseBtn = btn(T('暂停'), 'btn-secondary', () => ctl(true), 'timer');
            const resumeBtn = btn(T('继续'), 'btn-secondary', () => ctl(false), 'play');
            const stopBtn = btn(T('停止并保存'), 'btn-danger-plain', stop, 'stop');
            pauseBtn.disabled = resumeBtn.disabled = stopBtn.disabled = true;
            /* region 现在被 onEnter 的 status 文案与区域标签读取，已不是"只赋值未使用"，
             * 所以不再需要 eslint 禁用注释。 */
            let recording = false, paused = false;
            let region = null;
            /* 【录制期间锁住设置项】
             * 帧率/麦克风/摄像头/区域/GIF 都是「开录那一刻」传送给主进程的参数，
             * 录制中途改它们不会对正在跑的 ffmpeg 生效。原来这些控件在录制期间
             * 仍可点：用户把麦克风从「不录声音」改成某个设备，界面显示已改，
             * 实际录出来的文件里却没有声音 —— 比灰掉更误导。
             * 更具体的一条：录制中切摄像头会触发 camOn → startPreview，
             * 而摄像头正被 ffmpeg 独占，预览必然失败并把提示刷成
             * 「预览不可用」，看起来像是录制出了问题。
             * 锁住即可，停止后按摄像头是否选中恢复位置/大小的可用态。 */
            function setControlsLocked(on) {
                for (const el of [fpsSel, audioSel, camSel, regionBtn, clearRegionBtn, gifChk]) {
                    try {
                        el.disabled = on;
                    }
                    catch (e) { }
                }
                try {
                    const hasCam = !!camSel.value;
                    camPosSel.disabled = on || !hasCam;
                    camSizeSel.disabled = on || !hasCam;
                }
                catch (e) { }
            }
            const camOn = () => {
                /* 页面已销毁（设备枚举/读配置的 IPC 在切页之后才回来）：不再开预览，
                 * 也不去动已经离开屏幕的控件。setControlsLocked 的复位交给 cleanup。 */
                if (disposed)
                    return;
                /* 这里没挂 no-shadow 压制 —— 因为 eslint 并不认为这里有遮蔽
                 * （模块顶层的 on 来自 window.api 解构，与这里的局部 on 不在同一
                 * 作用域链上）。原来挂过一条压制注释，eslint 报它
                 * 「Unused eslint 禁用指令」：注释比问题活得久。
                 * 删掉之后 baseline 里只留下真正在生效的压制。 */
                const on = !!camSel.value;
                camPosSel.disabled = !on;
                camSizeSel.disabled = !on;
                if (!on) {
                    stopPreview();
                    camPreviewHint.textContent = T('选择摄像头后在此预览');
                }
                else
                    startPreview(camSel.value);
                saveRecPrefs();
            };
            let prefsTouched = false;
            camSel.addEventListener('change', () => { prefsTouched = true; });
            camSel.addEventListener('change', camOn);
            // 记住上次的录制设置（麦克风/摄像头/位置/大小/帧率/GIF）
            function saveRecPrefs() {
                try {
                    invoke(Channels.CHANNELS.STORE.SET, 'settings.recPrefs', {
                        fps: fpsSel.value, audio: audioSel.value, camera: camSel.value,
                        camPos: camPosSel.value, camScale: camSizeSel.value, gif: gifChk.checked
                    }).catch(() => { });
                }
                catch (e) { }
            }
            invoke(Channels.CHANNELS.REC.AUDIO_DEVICES).then((r) => {
                const prefsP = invoke(Channels.CHANNELS.STORE.GET, 'settings.recPrefs', null).catch(() => null);
                for (const d of (r.devices || []))
                    audioSel.appendChild(h('option', { value: d }, d));
                // 兼容旧返回：新版本才有 video 字段
                for (const d of (r.video || []))
                    camSel.appendChild(h('option', { value: d }, d));
                prefsP.then((p) => {
                    /* 恢复旧偏好前先看用户是否已经动过控件：慢存储响应不能覆盖刚做的选择。
                     * 离页时只回填控件（保活复用同一块 DOM，回来 onEnter 会按选中值重开预览），
                     * 不调 camOn，避免在隐藏页上触发保存与预览流程。 */
                    if (prefsTouched)
                        return;
                    if (!p || typeof p !== 'object')
                        return;
                    // 只在设备仍存在时恢复，否则回落到默认值
                    if (p.fps && [...fpsSel.options].some(o => o.value === String(p.fps)))
                        fpsSel.value = String(p.fps);
                    if (p.audio && [...audioSel.options].some(o => o.value === p.audio))
                        audioSel.value = p.audio;
                    if (p.camera && [...camSel.options].some(o => o.value === p.camera))
                        camSel.value = p.camera;
                    if (p.camPos)
                        camPosSel.value = p.camPos;
                    if (p.camScale)
                        camSizeSel.value = String(p.camScale);
                    if (p.gif)
                        gifChk.checked = true;
                    if (!disposed)
                        camOn();
                }).catch(() => { });
            }).catch(() => { });
            /* 【清理注册必须在这次 IPC 之外】
             * 原来这行写在 invoke(Channels.CHANNELS.REC.AUDIO_DEVICES).then(...) 的**内部** ——
             * 设备枚举一旦 reject（ffmpeg 不可用、驱动查询失败、主进程抛错），
             * 就一路 catch(() => {}) 吞掉，onCleanup 根本没注册。
             * 后果：用户进过录制页、触发过摄像头预览，然后离开页面 ——
             * 预览的 MediaStream 不会被 stop，摄像头指示灯一直亮着，
             * 而 JS 已经找不到那个 stream 了（页面已销毁），只能去设备管理器禁用。
             * 所以把它提到 then 外面，跟同级其它清理注册放一起：
             * 无论枚举成败，离开页面时都会停掉预览。
             * 同时递增 previewGeneration：getUserMedia 的 await 可能还没回来，
             * 光停「当时已知的」stream 挡不住那个迟到的结果（见 startPreview）。
             * 【不要在这里写 stopPreview 之外的清理】停录与按钮复位在文件末尾
             * 那一处 cleanup 里统一做（那里也递增 token），两处都写会重复 STOP。 */
            /* 【页面生命周期】走统一接入（模块缺失时是空壳，但 onLeave 仍执行）。 */
            const lc = window.registerPageLifecycle
                ? window.registerPageLifecycle('screen-rec', { onLeave() { stopPreview(); } })
                : null;
            if (!lc)
                window.App.onCleanup(() => { disposed = true; stopPreview(); });
            const onPrefUserChange = () => { prefsTouched = true; saveRecPrefs(); };
            [fpsSel, audioSel, camPosSel, camSizeSel].forEach(el => el.addEventListener('change', onPrefUserChange));
            gifChk.addEventListener('change', onPrefUserChange);
            function waitSnipRegion() {
                let cancel = null;
                const promise = new Promise((resolve) => {
                    let settled = false;
                    const finish = (v) => {
                        if (settled)
                            return;
                        settled = true;
                        clearTimeout(t);
                        try {
                            unsub();
                        }
                        catch (e2) { }
                        cancel = null;
                        resolve(v);
                    };
                    const t = setTimeout(() => finish(null), 120000);
                    const unsub = window.api.on('snip:region', (rr) => finish(rr));
                    cancel = () => finish(null);
                });
                return { promise, cancel: () => { if (cancel)
                        cancel(); } };
            }
            function applyPickedRegion(rect) {
                if (rect && rect.w >= 64 && rect.h >= 64) {
                    region = rect;
                    regionLabel.textContent = `${rect.w}×${rect.h}`;
                    S.set(status, 'done', T('已选择录制区域'));
                }
                else if (rect)
                    toast(T('区域太小，请重新选择'), 'warn');
                else
                    S.set(status, 'done', T('未选择区域（保持全屏）'));
            }
            function setSnipStartError(started) {
                S.set(status, 'error', started && started.busy
                    ? T('已有截图正在进行，请先完成或取消后再试')
                    : T('截图未能启动'));
            }
            async function cancelStartedSnip(started) {
                if (started && started.ok) {
                    try {
                        await invoke(Channels.CHANNELS.SNIP.FINISH, { action: 'cancel' });
                    }
                    catch (e2) { }
                }
            }
            async function pickRegion() {
                /* 【登记必须在第一个 await 之前】onCleanup 挂的是"当前页面"的队列；
                 * 放在 await SNIP.START 之后，用户若恰在此刻切页，这次登记会落到
                 * **下一个页面**的队列里 —— 订阅与 120 秒定时器要多等一次切页才被回收。
                 * 点击回调在第一个 await 之前是同步执行的，此时本页一定是当前页。 */
                let waiter = null;
                const cleanup = () => { if (waiter) {
                    try {
                        waiter.cancel();
                    }
                    catch (e2) { }
                    waiter = null;
                } };
                if (window.App && App.onCleanup)
                    App.onCleanup(cleanup);
                try {
                    const started = await invoke(Channels.CHANNELS.SNIP.START, 'region');
                    if (disposed) {
                        await cancelStartedSnip(started);
                        cleanup();
                        return;
                    }
                    /* 【busy 必须当场处理】主进程在上一张截图还没完成时会回 { ok:false, busy:true }，
                     * 而那种情况下**不会有任何 snip:region 事件** —— 下面那个 Promise
                     * 会一直等到 120 秒超时，状态行停在「请在屏幕上框选录制区域…」。
                     * 用户只是连点了两次，看起来就像界面卡死了。 */
                    if (!started || !started.ok) {
                        setSnipStartError(started);
                        cleanup();
                        return;
                    }
                    S.set(status, 'running', T('请在屏幕上框选录制区域…'));
                    waiter = waitSnipRegion();
                    const rect = await waiter.promise;
                    waiter = null;
                    if (disposed)
                        return;
                    applyPickedRegion(rect);
                }
                catch (e) {
                    if (!disposed)
                        toast(window.api.errText(e), 'error');
                }
            }
            /* 【开始录制必须防重入】start 要跨 FFMPEG.STATUS / DIALOG.SAVE / stopPreview /
             * REC.START 四个 await，期间「开始录制」一直可点：保存框关掉后、REC.START
             * 还没返回时再点一下，就会再弹一次保存框、再发一次 REC.START（主进程要么
             * 报"已在录制"，要么把上一段录制成废）。用一个只在整条流程期间为真的
             * 标志挡住，finally 复位。 */
            let starting = false;
            async function start() {
                if (starting)
                    return;
                starting = true;
                startBtn.disabled = true;
                try {
                    await startOnce();
                }
                catch (e) {
                    /* startOnce 自身未收口的异常在这里兜底，离页后不再提示。 */
                    if (page.isConnected !== false)
                        toast(window.api.errText(e), 'error');
                }
                finally {
                    starting = false;
                    /* 真正开录后由录制态继续锁着；没开成（预检失败/取消保存框/异常）要放回。 */
                    if (!recording)
                        startBtn.disabled = false;
                }
            }
            async function launchRecording(p, runToken) {
                try {
                    // 摄像头是独占设备：录制前必须先释放预览流，否则 ffmpeg 打不开设备
                    await stopPreview();
                    if (runToken !== recordingRunToken)
                        return;
                    /* overwrite: true —— 这个路径来自上面的 dialog:save，用户若选了已存在的
                     * 文件，Windows 原生保存框已经弹过「要替换它吗？」并拿到了「是」。
                     * 不传这个标志就会在 rec:start 里被二次否决，想覆盖旧录像只能手动改名。 */
                    await invoke(Channels.CHANNELS.REC.START, { outPath: p, fps: +fpsSel.value, rect: region, audio: audioSel.value || null,
                        overwrite: true,
                        camera: camSel.value || null, camPos: camPosSel.value, camScale: +camSizeSel.value });
                    /* 【最关键的复查】REC.START 的 await 之后才发现页面已离开 ——
                     * 录制其实已经真的开始了。必须立刻停掉并保留文件（用户可能已经
                     * 录了几秒），否则它在后台一直录，而界面上什么都没显示。 */
                    if (runToken !== recordingRunToken) {
                        try {
                            await invoke(Channels.CHANNELS.REC.STOP, false);
                        }
                        catch (e) { }
                        return;
                    }
                    recording = true;
                    paused = false;
                    setControlsLocked(true);
                    startBtn.disabled = true;
                    pauseBtn.disabled = false;
                    stopBtn.disabled = false;
                    S.set(status, 'running', T('录制中…') + (region ? `（${region.w}×${region.h}）` : T('（全屏）')) + (audioSel.value ? T(' + 麦克风') : '') + (camSel.value ? T(' + 摄像头画中画') : ''));
                    camPreviewHint.textContent = T('录制中（预览已让给录制）');
                }
                catch (e) {
                    /* 过期的请求不弹错（用户已经不在这一页了） */
                    if (runToken !== recordingRunToken)
                        return;
                    toast(window.api.errText(e), 'error');
                    if (camSel.value)
                        startPreview(camSel.value);
                }
            }
            async function startRecordingWithDialog(runToken) {
                try {
                    const p = await invoke(Channels.CHANNELS.DIALOG.SAVE, { defaultPath: T('录屏-') + window.TimeStamp.localStampDash() + '.mp4', filters: [{ name: 'MP4', extensions: ['mp4'] }] });
                    if (!p)
                        return;
                    if (runToken !== recordingRunToken)
                        return;
                    await launchRecording(p, runToken);
                }
                catch (e) {
                    /* 过期的请求不弹错（用户已经不在这一页了） */
                    if (runToken !== recordingRunToken)
                        return;
                    toast(window.api.errText(e), 'error');
                    if (camSel.value)
                        startPreview(camSel.value);
                }
            }
            async function startOnce() {
                /* 【领序号：这一趟录制请求的有效凭证】 */
                const runToken = ++recordingRunToken;
                const st = await invoke(Channels.CHANNELS.FFMPEG.STATUS).catch(() => ({ ffmpeg: null }));
                /* 每个 await 之后都要复查：过期就直接退出，不弹框、不改界面 */
                if (runToken !== recordingRunToken)
                    return;
                if (!st.ffmpeg) {
                    toast(T('未安装 FFmpeg，请先前往「FFmpeg 环境」安装'), 'warn');
                    window.App.openTool('ffmpeg-setup');
                    return;
                }
                await startRecordingWithDialog(runToken);
            }
            /* 参数是布尔而不是通道名：原来把两个通道名当普通字符串传进来、
             * 函数里再比一次，等于让通道名以「数据」的形式在渲染层多存在一份，
             * 迁移成常量后只会更难对齐。 */
            async function ctl(doPause) {
                const myToken = recordingRunToken;
                try {
                    if (doPause) {
                        await invoke(Channels.CHANNELS.REC.PAUSE);
                        if (myToken !== recordingRunToken || !recording)
                            return;
                        paused = true;
                        pauseBtn.disabled = true;
                        resumeBtn.disabled = false;
                        S.set(status, 'running', T('已暂停（分段保存，停止时自动拼接）'));
                    }
                    else {
                        await invoke(Channels.CHANNELS.REC.RESUME);
                        if (myToken !== recordingRunToken || !recording)
                            return;
                        paused = false;
                        pauseBtn.disabled = false;
                        resumeBtn.disabled = true;
                        S.set(status, 'running', T('继续录制中…'));
                    }
                }
                catch (e) {
                    if (myToken === recordingRunToken && recording)
                        toast(window.api.errText(e), 'error');
                }
            }
            async function stop() {
                if (!recording)
                    return;
                /* 【离页后不许再碰界面，更不许把摄像头重新打开】
                 * REC.STOP 要真的封装（分段拼接、可能还要转 GIF，几秒到几十秒）。
                 * 用户点完「停止并保存」立刻切页时：cleanup 已经 stopPreview() 放开
                 * 摄像头、并把 recRunToken 递增过一次；而这条 await 返回后仍会
                 *   ① 往已经不在屏幕上的 DOM 写状态行，
                 *   ② setControlsLocked(false)，
                 *   ③ **startPreview()** —— 把刚被释放的摄像头重新打开。
                 * ③ 是真实的资源泄漏：页面已离开，没人能再停这个 stream，
                 *   摄像头指示灯常亮；下次进页面又会开一路，旧的那路永远拿不回来。
                 * 领一个 token，await 回来发现已离页就只做本地收尾。 */
                const myToken = recordingRunToken;
                let left = false;
                pauseBtn.disabled = resumeBtn.disabled = stopBtn.disabled = true;
                S.set(status, 'running', T('正在封装') + (gifChk.checked ? T('（并生成 GIF）') : '') + '…');
                try {
                    const r = await invoke(Channels.CHANNELS.REC.STOP, gifChk.checked);
                    recording = false;
                    startBtn.disabled = false;
                    if (myToken !== recordingRunToken) {
                        left = true;
                        return;
                    }
                    S.set(status, 'done', T('✓ 已保存：{v0}（{v1}）', { v0: r.outPath, v1: fmtBytes(r.size || 0) }) + (r.gif ? ` · GIF：${r.gif}` : '') + (r.gifError ? T('（GIF 生成失败：{v0}）', { v0: r.gifError }) : ''));
                    toast(T('录制完成：') + fmtBytes(r.size || 0), 'success');
                    // 降级（分段合并失败、只保住第一段）必须明确告知用户，
                    // 否则用户以为录到的是完整的，后半段其实丢了。
                    if (r.degraded) {
                        status.innerHTML = '<span class="status-err">✗ ' + escapeHtml(r.degraded) + '</span>';
                        S.set(status, 'error');
                        toast(T('录制不完整：') + r.degraded, 'error', 8000);
                    }
                }
                catch (e) {
                    recording = false;
                    startBtn.disabled = false;
                    if (myToken !== recordingRunToken) {
                        left = true;
                        return;
                    }
                    status.innerHTML = '<span class="status-err">✗ ' + escapeHtml(window.api.errText(e)) + '</span>';
                    S.set(status, 'error');
                }
                finally {
                    /* 离页时 cleanup 已经把按钮/锁/预览全部复位过了，这里再动一遍
                     * 只会把「已离开页面」的提示覆盖掉、并重新占用摄像头。 */
                    if (!left) {
                        /* 录制结束（无论成功失败）解除设置锁，再决定是否把摄像头交还预览 */
                        setControlsLocked(false);
                        if (camSel.value)
                            startPreview(camSel.value);
                    }
                }
            }
            /* 【离开页面必须停录，并把 UI 复位成「可以重新开始」】
             * 原来只发 REC.STOP 就完事，三件事全没做：
             *   ① recording 仍是 true → 保活复用后界面显示「录制中…」、开始按钮禁用；
             *   ② 再点「停止」会对**已经结束的**录制再发一次 REC.STOP（二次 STOP，
             *      主进程那边要么报错要么重复封装）；
             *   ③ 摄像头预览/暂停按钮状态保持上一次的样子。
             * 现在：发 STOP（尽力而为）+ 立刻把本地状态与所有按钮复位。
             * 【为什么先把 recording 置 false 再发 STOP】
             * invoke 是异步的，若等它返回再置位，用户在这段时间里切回来会看到
             * 仍是「录制中」；而 stop() 里有 `if (!recording) return` 守卫，
             * 提前置 false 正好也挡住了重复 STOP。 */
            window.App.onCleanup(() => {
                /* 【先递增两套序号】任何在飞的 start()/startPreview() 立刻作废：
                 * 它们的 await 返回时会发现 token 变了，于是：
                 *   · start() 若已把 REC.START 发出去，会自己发 STOP 收尾；
                 *   · startPreview() 会把刚拿到的 stream 关掉。
                 * 【必须在发 STOP 之前递增】否则同一 tick 内返回的旧请求
                 * 仍会通过检查并把 recording 置真。 */
                recordingRunToken++;
                previewGeneration++;
                disposed = true;
                /* 停止预览：离开页面时摄像头不该继续占用（也让之后的 getUserMedia 失效） */
                try {
                    stopPreview();
                }
                catch (e) { }
                if (!recording) {
                    /* 没在录，但界面可能停在「录制中…」（旧请求刚把它刷上去），一并复位 */
                    try {
                        startBtn.disabled = false;
                        pauseBtn.disabled = resumeBtn.disabled = stopBtn.disabled = true;
                        paused = false;
                        if (S.get(status) === 'running')
                            S.set(status, 'left', T('已离开页面，录制已停止'));
                        camPreviewHint.textContent = T('已离开页面，预览已释放');
                        setControlsLocked(false);
                    }
                    catch (e) { }
                    return;
                }
                recording = false;
                try {
                    pauseBtn.disabled = true;
                    resumeBtn.disabled = true;
                    stopBtn.disabled = true;
                    startBtn.disabled = false;
                    paused = false;
                    S.set(status, 'left', T('已离开页面，录制已停止'));
                    /* 【提示文案必须跟着复位】原来一直停在
                     * 「录制中（预览已让给录制）」—— 而录制已经停了、预览也已经释放，
                     * 复用回来后用户看到这句话会以为还在录。 */
                    camPreviewHint.textContent = T('已离开页面，预览已释放');
                    setControlsLocked(false);
                }
                catch (e) { }
                invoke(Channels.CHANNELS.REC.STOP, false).catch((e) => {
                    /* 【不能静默】停不下来意味着后台还在录 —— 这是必须让用户知道的事
                     * （规则第 5 条：解决不了要报告）。用 toast 明示。 */
                    try {
                        toast(T('停止录制失败：') + window.api.errText(e), 'error', 8000);
                    }
                    catch (e2) { }
                });
            });
            /* 【复用回来时按真实状态重刷，并把摄像头预览恢复起来】
             * 保活复用的是同一块 DOM；cleanup 已经把预览释放掉了（stopPreview），
             * 但 DOM 里 camPreview 还留着上一轮的残留状态。不重新启动预览的话，
             * 返回页面后选着摄像头的用户会看到一个永久黑掉的预览框 ——
             * 因为 destroyed 那套旧方案从不复位，预览再也起不来。 */
            if (window.App.onEnter) {
                window.App.onEnter(() => {
                    try {
                        /* 复用回来：这一页重新变成「活的」，预览可以重新申请 */
                        disposed = false;
                        const on = !!recording;
                        setControlsLocked(on);
                        startBtn.disabled = on;
                        stopBtn.disabled = !on;
                        pauseBtn.disabled = !on || paused;
                        resumeBtn.disabled = !on || !paused;
                        if (!on && S.get(status) === 'running')
                            S.set(status, 'left', T('上次录制未完成，已停止'));
                        if (S.get(status) === 'left')
                            S.set(status, 'idle', T('上次录制已停止'));
                        /* 恢复预览：录制没在跑时才恢复（录制要独占设备） */
                        if (!on) {
                            if (camSel.value)
                                startPreview(camSel.value);
                            else
                                camPreviewHint.textContent = T('选择摄像头后在此预览');
                        }
                    }
                    catch (e) { }
                });
            }
            page.appendChild(div('card', div('card-title', T('录制')), div('form-row', h('span', { class: 'form-label' }, T('帧率')), fpsSel, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('区域')), regionBtn, clearRegionBtn, regionLabel), div('form-row', h('span', { class: 'form-label' }, T('声音')), audioSel, h('label', { class: 'field-hint' }, gifChk, T(' 停止时同时导出 GIF'))), div('form-row', h('span', { class: 'form-label' }, T('摄像头')), camSel, camPosSel, camSizeSel), div('form-row', h('span', { class: 'form-label' }, T('预览')), camPreview, camPreviewHint), div('form-row', startBtn, ' ', pauseBtn, resumeBtn, ' ', stopBtn, status)));
        }
    });
})();
