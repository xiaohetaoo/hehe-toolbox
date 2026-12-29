/* 模块：系统与硬件 —— 定时备份
 *
 * ============ 这个工具解决什么 ============
 * 「定时任务」原来只能发通知、清临时文件，用户最常想要的
 * 「每天把某个目录备一份」做不了。这里补上。
 *
 * ============ 三个关键取舍 ============
 * ① **默认全量，增量可选**：全量每次都留独立时间戳快照，回到过去最可靠；
 *    增量沿用固定的 `<源名>.<短哈希>.latest` 目录，只复制变化的文件，
 *    适合每天备份大目录。两种模式都不覆盖更早的全量快照。
 * ② **失败不留半套**：主进程先复制到临时目录，成功后才改成正式名；
 *    中途失败就删掉。用户要么拿到完整备份，要么什么都没有。
 * ③ **全量每次带时间戳**：不覆盖上一次。备份的价值在于"能回到过去"，
 *    覆盖式备份会把上一个好版本也弄坏；增量则明确标注为可叠加的 latest。
 */
(function () {
    const Channels = window.Channels;
    const { register } = window.Registry;
    const { div, h, btn, toast, progressEl, fmtBytes, confirmBox } = window.ui;
    const { invoke } = window.api;
    register({
        id: 'scheduled-backup',
        name: '定时备份',
        nameEn: 'Scheduled Backup',
        module: 'system',
        icon: 'archive',
        i18n: true,
        desc: '按计划把目录复制到备份位置；全量保留时间戳快照，可选增量，失败不留半套',
        descEn: 'Copy a folder to a backup location on a schedule; timestamped full snapshots or an incremental latest, all-or-nothing',
        keywords: ['备份', 'backup', '定时备份', '同步', '复制目录', '归档'],
        render(page) {
            const T = (zh, en) => (window.i18n && window.i18n.lang === 'en' ? en : zh);
            /* ---------- 状态 ---------- */
            let src = '';
            let dest = '';
            /* 增量开关：勾上就在已有备份上叠加，只复制变化的文件 */
            let incremental = false;
            let runIncremental = false; // 本轮开始时的开关值，停止文案不能读运行中被切换的新值
            let runSeq = 0; // per-run 序号（本项目的统一约定）
            let curJobId = null;
            /* 离页时按分级保留下来的任务 id：回页时用它提示"还在后台跑"。
             * 与 curJobId 分开，是因为 curJobId 表示"本页当前负责的任务"，
             * 留下之后本页就不再负责它了（取消交给任务指示器）。 */
            let keptJobId = null;
            let unsub = null;
            let disposed = false;
            let schedSeq = 0;
            /* 「停止」点得比首个进度事件还早时，还没有 job id 可杀。
             * 不能就此收手：主进程那趟复制会继续写盘，界面却已经写着「已停止」。
             * 置上这个标记后监听器不拆，等 id 一到立刻补杀（见 backupOnce 里的订阅）。 */
            let stopPending = false;
            /* 离开页面时保留下来的后台备份 id。回到页面后不能只写一句提示就
             * 把「立即备份」放开：旧任务还在往同一个目标写，第二趟并发复制
             * 会把备份目录搅乱。这里轮询任务表，等旧任务真的结束再放开。 */
            let keptTimer = null;
            let adopting = false;
            function clearKeptTimer() {
                if (keptTimer) {
                    clearTimeout(keptTimer);
                    keptTimer = null;
                }
            }
            function watchKeptJob() {
                clearKeptTimer();
                if (disposed || !keptJobId)
                    return;
                keptTimer = setTimeout(async () => {
                    if (disposed || !keptJobId)
                        return;
                    let list;
                    try {
                        list = await invoke(Channels.CHANNELS.JOB.LIST);
                    }
                    catch (e) {
                        /* 查询失败就保持等待，不能把旧任务当已结束；下一轮再查。 */
                        watchKeptJob();
                        return;
                    }
                    if (disposed || !keptJobId)
                        return;
                    /* 【盯的是「还有没有 bak 任务」，不是「刚才那一个还在不在」】
                     * 页面重建/上一页遗留时可能不止一个备份任务；只盯第一个的话，
                     * 它先结束后就会放开「立即备份」，另一个仍在并发写目标。 */
                    const still = Array.isArray(list)
                        ? list.find((it) => it && /^bak/.test(String(it.id || '')))
                        : null;
                    if (still) {
                        keptJobId = String(still.id);
                        watchKeptJob();
                        return;
                    }
                    keptJobId = null;
                    if (runBtn)
                        runBtn.disabled = !!stopPending;
                    if (stopBtn)
                        stopBtn.disabled = !stopPending;
                    if (!stopPending && status)
                        status.textContent = T('后台备份任务已结束', 'The background backup has finished');
                    loadHistory();
                }, 3000);
            }
            const srcText = h('span', { class: 'field-hint', style: { flex: '1', wordBreak: 'break-all' } }, T('未选择', 'none'));
            const destText = h('span', { class: 'field-hint', style: { flex: '1', wordBreak: 'break-all' } }, T('未选择', 'none'));
            const status = h('span', { class: 'field-hint' }, '');
            const prog = progressEl();
            /* 增量目标只用源目录名会撞车：D:\a\photos 与 E:\b\photos 备份到同一个
             * 位置时会共用 photos.latest，两次增量把两边文件混在一起。用源完整
             * 路径的短哈希区分；FNV-1a 足够稳定，不需要引入 crypto。 */
            function shortHash(s) {
                let hash = 2166136261;
                /* Windows 路径大小写不敏感，斜杠写法也可能不同；先统一再哈希，
                 * 否则同一个目录换个写法会被当成两个源，白白多出一份备份。 */
                const text = String(s || '').replace(/\//g, '\\').toLowerCase();
                for (let i = 0; i < text.length; i++) {
                    hash ^= text.charCodeAt(i);
                    hash = Math.imul(hash, 16777619);
                }
                return (hash >>> 0).toString(16).padStart(8, '0');
            }
            /* Windows 路径比较：忽略大小写、尾部分隔符与斜杠方向。 */
            function sameOrInside(child, parent) {
                const c = String(child || '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
                const p = String(parent || '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
                return !!c && !!p && (c === p || c.startsWith(p + '\\'));
            }
            /* 页面重建后 keptJobId 会丢：上一页留下的 bak 任务仍在主进程跑，
             * 新页面若直接开放「立即备份」，第二趟会并发写同一个目标。启动时
             * 从任务表认领仍在运行的 bak 任务，按后台任务对待。 */
            async function adoptRunningBackup() {
                if (adopting || disposed || keptJobId || curJobId || stopPending)
                    return;
                adopting = true;
                try {
                    const list = await invoke(Channels.CHANNELS.JOB.LIST);
                    if (disposed || keptJobId || curJobId || stopPending)
                        return;
                    const found = (Array.isArray(list) ? list : []).find(it => it && /^bak/.test(String(it.id || '')));
                    if (!found)
                        return;
                    keptJobId = String(found.id);
                    runBtn.disabled = true;
                    stopBtn.disabled = true;
                    status.textContent = T('检测到已有备份任务在运行；等它结束或从右上角任务列表取消后再开始', 'A backup is already running; wait for it or cancel it from the task list before starting another');
                    watchKeptJob();
                }
                catch (e) { /* 任务表查询失败时保持正常入口；不能让页面因它打不开 */ }
                finally {
                    adopting = false;
                }
            }
            /* ---------- 选目录 ---------- */
            async function pickSource() {
                try {
                    const r = await invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: ['openDirectory'] });
                    if (disposed)
                        return;
                    if (!r || !r[0])
                        return;
                    src = r[0];
                    srcText.textContent = src;
                    srcText.style.color = '';
                }
                catch (e) {
                    const msg = String(e?.message || e);
                    if (srcText.isConnected)
                        toast(T('打开目录选择框失败：' + msg, 'Failed to open folder picker: ' + msg), 'error');
                }
            }
            async function pickDest() {
                try {
                    const r = await invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: ['openDirectory'] });
                    if (disposed)
                        return;
                    if (!r || !r[0])
                        return;
                    dest = r[0];
                    destText.textContent = dest;
                    destText.style.color = '';
                    loadHistory();
                }
                catch (e) {
                    const msg = String(e?.message || e);
                    if (destText.isConnected)
                        toast(T('打开目录选择框失败：' + msg, 'Failed to open folder picker: ' + msg), 'error');
                }
            }
            /* ---------- 立即备份一次 ---------- */
            function backupPrecheck() {
                if (!src)
                    return T('请先选择要备份的目录', 'Choose a folder to back up first');
                if (!dest)
                    return T('请先选择备份到哪里', 'Choose where to back up first');
                /* 目标目录在源目录里时，生成的 <源名>.bak-... 会落在源树内部，
                 * 复制途中会把新备份再扫进自己。主进程也会拒，但这里先给出可读提示。 */
                if (sameOrInside(dest, src)) {
                    return T('备份位置不能是源目录或源目录的子目录', 'The destination cannot be the source folder or inside it');
                }
                /* 上一个任务还在等 id 补杀时不能再开一轮：那会把等待中的监听器换掉，
                 * 补杀永远发生不了，而主进程的复制还在跑。 */
                if (stopPending)
                    return T('上一个任务正在停止，请稍候再试', 'The previous job is still stopping, please wait');
                /* 进页时正在向主进程认领遗留的 bak 任务；这段查询返回前不能放行，
                 * 否则用户手快会与上一页留下的复制并发写同一个目标。 */
                if (adopting)
                    return T('正在确认后台任务状态，请稍候', 'Checking for a background job, please wait');
                /* 【同一条闸门也要挡住 keptJobId】认领成功后立刻会禁用按钮，但按钮
                 * 状态与函数入口之间仍有窗口（快捷键、页面重建、脚本触发）；只靠
                 * disabled 不是互斥，第二趟仍可能和后台那趟并发写同一个目标。 */
                if (keptJobId)
                    return T('后台备份仍在运行，请等它结束或到任务列表取消', 'A backup is still running in the background; wait for it or cancel it from the task list');
                return '';
            }
            function buildBackupTarget() {
                /* 【目标必须是 dest 下的独立子目录，不能直接拿 dest 当复制根】
                 * 旧实现把用户选的「备份位置」直接传给 COPY_TREE，而全量 copyTree
                 * 的语义是「用本次结果替换 dest」：第二次备份会把上一次整份覆盖掉，
                 * 「最近备份」列表读的又是 dest 的子目录（全是源目录里的内容），
                 * 页面上那句「每次新建带时间戳目录、不覆盖旧的」根本没有发生。
                 * 全量：<源名>.bak-<毫秒时间戳>；增量：<源名>.<短哈希>.latest（固定目录上叠加）。
                 * 名字里的路径分隔符/通配符替换掉，避免源目录名带非法字符。 */
                const srcName = (((window.PathText.basename(src)) || 'backup')
                    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').slice(0, 48)) || 'backup';
                const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 17);
                const targetName = runIncremental ? srcName + '.' + shortHash(src) + '.latest' : srcName + '.bak-' + stamp;
                return dest.replace(/[\\/]+$/, '') + '\\' + targetName;
            }
            function backupDoneText(r) {
                const skipped = r && r.skippedLinks ? T('，跳过 ' + r.skippedLinks + ' 个链接', ', skipped ' + r.skippedLinks + ' links') : '';
                /* 【非普通文件单独说】主进程把设备/其它非文件从 skippedLinks 里拆出去了，
                 * 这里必须跟着显示，否则那部分会被静默忽略。 */
                const specials = r && r.skippedSpecial ? T('，跳过 ' + r.skippedSpecial + ' 个特殊文件', ', skipped ' + r.skippedSpecial + ' special files') : '';
                const oldNote = r && r.oldDirLeft ? T('。旧备份未能删除，已保留在 ' + r.oldDirLeft + '（下次备份开始时会重试）', '. Old snapshot could not be removed and was kept at ' + r.oldDirLeft + ' (will retry on the next backup)') : '';
                /* 增量执行时如实说「跳过多少个没变的」，否则用户会疑惑为什么这么快 */
                const incNote = (runIncremental && r.skippedUnchanged)
                    ? T('，其中 ' + r.skippedUnchanged + ' 个未变已跳过', ', ' + r.skippedUnchanged + ' unchanged skipped')
                    : '';
                /* 【英文分支也要带上 incNote】原来只有中文串拼了 incNote，英文模式
                 * 增量备份"跳过了多少没变的"这条说明会整句消失 —— 用户看到的还是
                 * "Done: N files"，与中文界面不同。两边结构必须一致。 */
                return T('备份完成：' + (r.copied || 0) + ' 个文件，' + fmtBytes(r.bytes || 0) + skipped + specials + incNote + oldNote, 'Done: ' + (r.copied || 0) + ' files, ' + fmtBytes(r.bytes || 0) + skipped + specials + incNote + oldNote);
            }
            function handleBackupProgress(d, runToken) {
                if (!d || d.kind !== 'backup')
                    return; // 同通道还有 hash/split/scan 等，按 kind 过滤
                /* 【补杀：停止点得比 id 到达还早】这一段必须排在 runToken 检查之前 ——
                 * 用户点停止时已经 runSeq++（作废本轮界面），若先比 runToken 就直接
                 * return 掉，这唯一一个带 id 的事件被丢弃，复制进程再也没人杀。 */
                if (stopPending) {
                    if (!curJobId)
                        curJobId = d.id;
                    const killingId = curJobId;
                    invoke(Channels.CHANNELS.JOB.KILL, killingId).catch(() => { });
                    curJobId = null;
                    stopPending = false;
                    keptJobId = killingId;
                    if (unsub) {
                        try {
                            unsub();
                        }
                        catch (e) { }
                        unsub = null;
                    }
                    status.textContent = T('已请求停止，正在等待任务真正退出…', 'Stop requested; waiting for the job to actually exit…');
                    status.style.color = '';
                    /* 与“有 id 的停止”同一条收尾：KILL 只是置取消标记，主进程可能
                     * 还在复制当前文件；等它还出现在任务表里时不能放开下一轮。 */
                    runBtn.disabled = true;
                    stopBtn.disabled = true;
                    watchKeptJob();
                    return;
                }
                if (runToken !== runSeq)
                    return; // 过期轮不写界面
                if (curJobId && d.id !== curJobId)
                    return; // 认领之后只认自己的 id
                if (!curJobId)
                    curJobId = d.id;
                try {
                    if (typeof d.files === 'number') {
                        status.textContent = T('已复制 ' + d.files + ' 个文件，' + fmtBytes(d.size || 0), 'Copied ' + d.files + ' files, ' + fmtBytes(d.size || 0));
                    }
                }
                catch (e) { }
            }
            function finishBackupRun(runToken) {
                /* 【停止请求可能永远等不到 id】invoke 在进入主进程 handler 之前就失败
                 * （能力门禁 / 通道异常）时，不会有首个 job:progress，stopPending 会
                 * 永久卡住，下一次「立即备份」一直被“上一任务正在停止”挡住。
                 * 本轮已结束且没有认领到 id，就把补杀标记收掉。 */
                if (stopPending && !curJobId) {
                    stopPending = false;
                    if (unsub) {
                        try {
                            unsub();
                        }
                        catch (e) { }
                        unsub = null;
                    }
                    /* 本轮已结束但没有 id 可补杀：把停止时禁用的按钮恢复，
                     * 否则页面会永远停在「正在结束」且不能再次备份。 */
                    runBtn.disabled = false;
                    stopBtn.disabled = true;
                }
                if (runToken === runSeq) {
                    runBtn.disabled = false;
                    stopBtn.disabled = true;
                    if (unsub) {
                        try {
                            unsub();
                        }
                        catch (e) { }
                        unsub = null;
                    }
                    curJobId = null;
                    setTimeout(() => { if (runToken === runSeq)
                        prog.hide(); }, 1200);
                }
            }
            async function backupOnce() {
                const pre = backupPrecheck();
                if (pre) {
                    toast(pre, 'warn');
                    return;
                }
                const runToken = ++runSeq;
                runIncremental = incremental;
                const target = buildBackupTarget();
                runBtn.disabled = true;
                stopBtn.disabled = false;
                prog.show();
                prog.set(0);
                status.textContent = T('正在统计并复制…', 'Scanning and copying…');
                status.style.color = '';
                /* 【先订阅再发请求】反过来会丢掉最初几个进度事件。
                 * 【通道必须是 job:progress，不是 JobPrefix.subscribe】主进程这条备份发的是
                 * send('job:progress', { id, kind:'backup', files, size })，而 JobPrefix.subscribe
                 * 只监听 job:stream —— 用它订阅一条都收不到，界面永远停在「正在统计并复制…」，
                 * 「已复制 N 个文件」一次都不出现，进度条停在 0 直到结束。
                 * 【id 只能从事件里认领】主进程的 bak<序号> 在 invoke 返回之前不会给到页面
                 * （返回值里才带 id，那时已经跑完了）。所以首个 kind==='backup' 的事件就是本轮，
                 * 认领它并存进 curJobId —— 没有 curJobId，「停止」只会改界面文案、杀不掉主进程
                 * 的复制，离页时也既杀不掉也留不下（keptJobId 永远是 null）。
                 * 主进程已在本轮开头补发一条 0 进度，扫描期（首个真实进度到来前）点停止同样有效。 */
                if (unsub) {
                    try {
                        unsub();
                    }
                    catch (e) { }
                    unsub = null;
                }
                unsub = window.api.on('job:progress', (d) => handleBackupProgress(d, runToken));
                try {
                    /* 第三个参数是增量开关；未勾选时走全量（失败不留半套） */
                    const r = await invoke(Channels.CHANNELS.FS.COPY_TREE, src, target, runIncremental);
                    if (runToken !== runSeq || disposed)
                        return; // 页面已离开：不写界面
                    prog.set(100);
                    status.textContent = backupDoneText(r);
                    status.style.color = 'var(--success-text, #046B2A)';
                    toast(T('备份完成', 'Backup finished'), 'success');
                    /* 【刷新历史失败不能算备份失败】这条 await 原来直接放在 try 里，
                     * 主进程的复制早已成功、成功提示也弹过了，历史列表一次读取失败
                     * （例如目录刚好被占用）就会掉进下面的 catch，把状态行和 toast
                     * 改写成「✗ 备份失败」—— 用户以为白跑一场，又去重跑一遍。 */
                    try {
                        await loadHistory();
                    }
                    catch (e) { }
                }
                catch (e) {
                    if (runToken !== runSeq || disposed)
                        return;
                    /* 【走人话层】主进程抛的是系统原文，errText 会翻成可操作的提示 */
                    const msg = window.api.errText(e);
                    status.textContent = '✗ ' + msg;
                    status.style.color = 'var(--danger-text, #C62828)';
                    toast(msg, 'error', 8000);
                }
                finally {
                    finishBackupRun(runToken);
                }
            }
            /* ---------- 每天定时备份 ---------- */
            /* 【这个工具叫「定时备份」，原来却只能手动点一次】
             * 主进程的 scheduler 早就支持 type:'backup'，但页面上没有任何入口把
             * src/dest 存成周期任务，用户只能每天自己点「立即备份」。这里补一个
             * 最小闭环：选时间 → SCHED.ADD → 列表/删除；具体复制仍由主进程
             * fireBackup 调同一条 copyTree 实现，不在渲染层另写一套。 */
            const schedTime = h('input', { type: 'time', class: 'input input-sm', value: '03:00', style: { width: '110px' } });
            const schedStatus = h('span', { class: 'field-hint' }, '');
            const schedList = div('');
            let schedSaving = false;
            async function removeScheduleItem(s) {
                if (disposed)
                    return;
                if (!(await confirmBox({
                    title: T('删除定时备份', 'Delete scheduled backup'),
                    message: T(`删除每天 ${s.hhmm || '--:--'} 的备份计划？`, `Delete the daily backup at ${s.hhmm || '--:--'}?`),
                    danger: true, okText: T('删除', 'Delete'),
                })))
                    return;
                if (disposed)
                    return;
                try {
                    await invoke(Channels.CHANNELS.SCHED.REMOVE, s.id);
                    if (disposed)
                        return;
                    toast(T('已删除', 'Deleted'), 'success');
                    loadSchedules();
                }
                catch (e) {
                    if (!disposed)
                        toast(window.api.errText(e), 'error');
                }
            }
            function renderScheduleList(list) {
                schedList.innerHTML = '';
                const backups = (Array.isArray(list) ? list : []).filter((s) => s && s.type === 'backup');
                if (!backups.length) {
                    schedList.appendChild(div('empty-tip', T('还没有定时备份计划', 'No scheduled backups yet')));
                    return;
                }
                for (const s of backups) {
                    schedList.appendChild(div('form-row', h('span', { class: 'tag tag-blue', style: { width: '48px', justifyContent: 'center' } }, T('备份', 'Backup')), h('span', { class: 'field-hint', style: { flex: '1', wordBreak: 'break-all' } }, T(`每天 ${s.hhmm || '--:--'}：${s.srcDir || '?'} → ${s.destDir || '?'}`, `Daily ${s.hhmm || '--:--'}: ${s.srcDir || '?'} → ${s.destDir || '?'}`)), btn(T('删除', 'Delete'), 'btn-sm btn-text', () => removeScheduleItem(s), 'trash')));
                    /* 【挂载失败要可见】主进程 armAllSchedules 会把坏任务的原因写进
                     * lastArmError（类型非法、源目录不可用、目标受保护等）；这里跟着
                     * 列表一起显示，用户才知道「为什么这条备份从来没跑」。 */
                    if (s.lastArmError) {
                        schedList.appendChild(div('field-err', '✗ ' + T('这条计划当前无效：', 'This plan is invalid: ') + s.lastArmError));
                    }
                }
            }
            async function loadSchedules() {
                const my = ++schedSeq;
                try {
                    const list = await invoke(Channels.CHANNELS.SCHED.LIST);
                    if (disposed || my !== schedSeq)
                        return;
                    renderScheduleList(list);
                }
                catch (e) {
                    if (disposed || my !== schedSeq)
                        return;
                    schedList.innerHTML = '';
                    schedList.appendChild(div('field-err', '✗ ' + window.api.errText(e)));
                }
            }
            async function addSchedule() {
                if (schedSaving)
                    return;
                if (!src)
                    return toast(T('请先选择要备份的目录', 'Choose a folder to back up first'), 'warn');
                if (!dest)
                    return toast(T('请先选择备份到哪里', 'Choose where to back up first'), 'warn');
                if (sameOrInside(dest, src)) {
                    return toast(T('备份位置不能是源目录或源目录的子目录', 'The destination cannot be the source folder or inside it'), 'warn');
                }
                schedSaving = true;
                try {
                    await invoke(Channels.CHANNELS.SCHED.ADD, {
                        type: 'backup', hhmm: schedTime.value || '03:00', srcDir: src, destDir: dest, message: '',
                    });
                    if (disposed)
                        return;
                    toast(T('定时备份已保存（重启应用后依然生效）', 'Scheduled backup saved (survives restart)'), 'success');
                    schedStatus.textContent = T('已保存；到点后主进程会在目标位置新建时间戳目录', 'Saved; the app will create a timestamped folder at the destination');
                    loadSchedules();
                }
                catch (e) {
                    if (!disposed) {
                        schedStatus.textContent = '';
                        toast(window.api.errText(e), 'error');
                    }
                }
                finally {
                    schedSaving = false;
                }
            }
            /* ---------- 停止 ---------- */
            /* 停止后的那句话抽出来：点停止时用一次，补杀成功后再用一次（同一段文案
             * 不能写两遍，否则改一处漏一处）。 */
            function stoppedText() {
                return runIncremental
                    /* 【增量模式的"停止"语义不一样，文案必须分开】全量是先写 tmp、失败整份删掉，
                     * 所以可以说"不会留下半套"；增量是直接往上次的备份目录里写，每个文件先写
                     * .hehe-part 再改名，停下来的那一刻**已写完的文件就留在目标里了**，也不会
                     * 被回滚。照抄全量那句话，用户会以为目标还是干净的上一次备份。 */
                    ? T('已停止：增量模式下已复制完的文件会保留在备份目录里（每个文件都是完整的）', 'Stopped: in incremental mode the files already copied stay in the backup folder (each one is complete)')
                    : T('已停止：已复制的文件已清理，目标位置不会留下半套备份', 'Stopped: partial files were cleaned up, no half backup was left behind');
            }
            function stopBackup() {
                runSeq++; // 立刻作废本轮
                /* 【用户主动点「停止」必须真的杀，不能套用 shouldKillJob】
                 * shouldKillJob 回答的是"**离开页面**时该不该杀"，备份属 bg 档，
                 * 答案是"不杀"。这条判据被误用到这里时，用户点停止：
                 * 任务照跑（文件继续复制），界面却写着"已停止：已复制的文件已清理"——
                 * 用户以为停了、关掉电脑，第二天发现备份只写了一半。
                 * 判据的适用场景只有"离页"，用户明确的停止意图是无条件的。 */
                if (curJobId) {
                    /* 【有 id 也不能立刻放开下一次备份】
                     * JOB.KILL 只是把 cancel 标记置上；主进程可能还在复制当前文件，
                     * 尤其增量模式会继续往同一个 .latest 目录里写。立刻允许再开一轮，
                     * 新一轮会认领旧任务残留的进度事件，甚至和旧任务争同一个
                     * .hehe-part。把刚杀的 id 交给 keptJobId 轮询，等它真的从任务表
                     * 消失后再放开；离页时也由 adoptRunningBackup 继续认领。 */
                    const killingId = curJobId;
                    invoke(Channels.CHANNELS.JOB.KILL, curJobId).catch(() => { });
                    curJobId = null;
                    stopPending = false;
                    keptJobId = killingId;
                    watchKeptJob();
                }
                else {
                    /* 【还没有 id 不等于没在跑】invoke 的返回值和首个 job:progress 都还没到，
                     * 主进程的复制可能已经在写了。这里不能把监听器拆掉、也不能说"已停止"：
                     * 先挂上补杀标记，等那个带 id 的事件一到就杀（见上面订阅里的第一段）。 */
                    stopPending = true;
                }
                if (!stopPending && unsub) {
                    try {
                        unsub();
                    }
                    catch (e) { }
                    unsub = null;
                }
                /* 补杀还没拿到 id 时，保留「停止」可点：用户再点一次至少能把意图
                 * 重新挂上，而不是看着“请再点一次停止”却只有一个禁用按钮。 */
                runBtn.disabled = stopPending;
                stopBtn.disabled = !stopPending;
                if (keptJobId) {
                    runBtn.disabled = true;
                    stopBtn.disabled = true;
                }
                prog.hide();
                status.textContent = stopPending
                    ? T('已请求停止：任务刚启动，正在结束它…（若几秒后仍在复制，请再点一次停止）', 'Stop requested: the job just started and is being cancelled… (click Stop again if copying continues)')
                    : keptJobId
                        ? T('已请求停止，正在等待任务真正退出…', 'Stop requested; waiting for the job to actually exit…')
                        : stoppedText();
                status.style.color = '';
            }
            /* ---------- 备份历史 ---------- */
            const histBox = div('');
            let histSeq = 0;
            async function loadHistory() {
                const seq = ++histSeq;
                histBox.innerHTML = '';
                if (!dest) {
                    histBox.appendChild(div('field-hint', T('选择备份位置后会显示历史', 'History appears after you choose a destination')));
                    return;
                }
                /* 历史 = 目标目录下形如 <name>.bak-<stamp> 或 <name>.latest 的子目录。
                 * 用主进程的目录列举，避免渲染层自己拼路径。 */
                let list = [];
                try {
                    const r = await invoke(Channels.CHANNELS.FS.LIST, dest);
                    if (seq !== histSeq)
                        return; // 目的地又换了：旧结果不能覆盖新结果
                    if (disposed)
                        return;
                    histBox.innerHTML = '';
                    list = Array.isArray(r) ? r : [];
                }
                catch (e) {
                    if (seq !== histSeq)
                        return;
                    if (disposed)
                        return;
                    /* 目录读不到时不能显示「还没有备份记录」：用户会以为备份
                     * 根本没生成（实际可能只是网络盘/权限问题）。 */
                    histBox.innerHTML = '';
                    histBox.appendChild(div('field-err', '✗ ' + window.api.errText(e)));
                    return;
                }
                const dirs = (Array.isArray(list) ? list : []).filter((x) => x && x.isDir
                    && /\.(?:bak-\d{14,}|latest)$/.test(x.name || ''))
                    .sort((a, b) => (b.mtime || 0) - (a.mtime || 0)).slice(0, 10);
                if (!dirs.length) {
                    histBox.appendChild(div('field-hint', T('还没有备份记录', 'No backups yet')));
                    return;
                }
                /* 【rows 必须是对象数组 + 列定义】renderTable 的唯一签名是
                 * `renderTable({ columns, rows, rowKey, empty })`，默认渲染 `row[c.key]`。
                 * 这里原来传的是 `([标题...], rows)` 两个位置参数 —— 解构拿到的
                 * columns/rows 全是 undefined，`for (const c of columns)` 直接抛
                 * TypeError，于是「最近备份」永远渲染不出来；更糟的是这行在
                 * backupOnce 的 try 里，异常被 catch 当成「备份失败」显示，
                 * 用户看到的是备份成功却报错。 */
                const rows = dirs.map((d) => ({
                    name: d.name,
                    time: d.mtime ? new Date(d.mtime).toLocaleString(undefined, { hour12: false }) : '—',
                }));
                histBox.appendChild(window.ui.renderTable({
                    columns: [
                        { key: 'name', title: T('备份', 'Backup') },
                        { key: 'time', title: T('时间', 'Time'), width: '180px' },
                    ],
                    rows,
                    rowKey: (row) => row.name,
                    empty: T('还没有备份记录', 'No backups yet'),
                }));
            }
            /* ---------- 组装界面 ---------- */
            const srcBtn = btn(T('选择源目录…', 'Choose source…'), 'btn-sm', pickSource, 'folder');
            const destBtn = btn(T('选择备份位置…', 'Choose destination…'), 'btn-sm', pickDest, 'folder');
            const runBtn = btn(T('立即备份', 'Back up now'), 'btn-primary', backupOnce, 'download');
            const stopBtn = btn(T('停止', 'Stop'), 'btn-danger-plain', stopBackup, 'square');
            stopBtn.disabled = true;
            /* 【页面生命周期】与全项目一致：离开页面立刻作废本轮、杀掉任务、
             * 退订；回来时复位界面。不这样做的话，切页后备份会继续跑而用户
             * 既看不到进度也没法停（R16 起全项目统一的做法）。 */
            /* 【页面生命周期】cleanup 与 onEnter 一并交给统一接入。 */
            const lc = window.registerPageLifecycle
                ? window.registerPageLifecycle('scheduled-backup', {
                    onLeave() {
                        disposed = true;
                        schedSeq++;
                        clearKeptTimer();
                        runSeq++;
                        /* 【离页按分级，不是无条件杀】bak 是 bg 档：主进程那趟复制
                         * 脱离渲染层也能跑完，留着比杀掉合理（用户等了十分钟的备份
                         * 不该因为去看一眼别的工具就白跑）。留下的任务会进任务指示器，
                         * 能看进度、能取消。
                         * keptJobId 用于回页时告诉用户"它还在跑" —— 否则页面回到空闲态，
                         * 用户会以为备份已结束。 */
                        if (curJobId) {
                            const keep = !(window.shouldKillJob && window.shouldKillJob(curJobId));
                            if (keep)
                                keptJobId = curJobId;
                            else
                                invoke(Channels.CHANNELS.JOB.KILL, curJobId).catch(() => { });
                            curJobId = null;
                        }
                        /* 【等 id 补杀期间不许退订】否则「停止」点的最后一步被离页掐掉，
                         * 主进程的复制会在没有任何人负责的情况下继续写盘。事件一到就自杀。 */
                        if (!stopPending && unsub) {
                            try {
                                unsub();
                            }
                            catch (e) { }
                            unsub = null;
                        }
                        prog.hide();
                        if (runBtn)
                            runBtn.disabled = false;
                        if (stopBtn)
                            stopBtn.disabled = true;
                        if (status) {
                            status.textContent = stopPending
                                ? T('上一个任务正在停止，请稍候…', 'The previous job is still stopping…')
                                : keptJobId
                                    ? T('已离开页面；备份在后台继续（右上角任务列表可查看/取消）', 'Left the page; the backup keeps running (see the task list)')
                                    : T('已离开页面，本轮备份已停止', 'Left the page; this backup was stopped');
                        }
                    },
                    onEnter() {
                        disposed = false;
                        /* 快捷键必须在最前面重注册：keepalive 复用不会重跑 render，
                         * 切页清空全局表后若不补，Ctrl+Enter 会静默失效。 */
                        try {
                            registerHotkeys();
                        }
                        catch (e) { }
                        runBtn.disabled = false;
                        stopBtn.disabled = true;
                        status.textContent = '';
                        /* 离开时还留着「等 id 补杀」的话，回来不能显示成空闲态：
                         * 那一刻复制可能仍在跑，必须继续挡住「立即备份」并说清状态。 */
                        if (stopPending) {
                            runBtn.disabled = true;
                            stopBtn.disabled = false;
                            status.textContent = T('上一个任务正在停止，请稍候…', 'The previous job is still stopping…');
                        }
                        /* 回页先如实说明上次那趟还在后台 —— 覆盖成空会让用户以为已结束 */
                        if (keptJobId) {
                            if (runBtn)
                                runBtn.disabled = true;
                            if (stopBtn)
                                stopBtn.disabled = true;
                            status.textContent = T('有备份任务仍在后台运行，结束后才能再次备份（右上角任务列表可查看/取消）', 'A backup is still running in the background; wait for it or cancel it from the task list before starting another');
                            watchKeptJob();
                        }
                        loadHistory();
                        try {
                            loadSchedules();
                        }
                        catch (e) { }
                        adoptRunningBackup();
                    },
                })
                : null;
            if (!lc)
                window.App.onCleanup(() => {
                    disposed = true;
                    schedSeq++;
                    clearKeptTimer();
                    runSeq++;
                    if (curJobId) {
                        const keep = !(window.shouldKillJob && window.shouldKillJob(curJobId));
                        if (keep)
                            keptJobId = curJobId;
                        else
                            invoke(Channels.CHANNELS.JOB.KILL, curJobId).catch(() => { });
                        curJobId = null;
                    }
                    if (!stopPending && unsub) {
                        try {
                            unsub();
                        }
                        catch (e) { }
                        unsub = null;
                    }
                    prog.hide();
                    if (runBtn)
                        runBtn.disabled = false;
                    if (stopBtn)
                        stopBtn.disabled = true;
                    if (status) {
                        status.textContent = stopPending
                            ? T('上一个任务正在停止，请稍候…', 'The previous job is still stopping…')
                            : keptJobId
                                ? T('已离开页面；备份在后台继续（右上角任务列表可查看/取消）', 'Left the page; the backup keeps running (see the task list)')
                                : T('已离开页面，本轮备份已停止', 'Left the page; this backup was stopped');
                    }
                });
            if (!lc && window.App.onEnter) {
                window.App.onEnter(() => {
                    /* 没有 PageLifecycle 模块时的兜底：onCleanup 会把 disposed 置真，
                     * 回页必须复位，否则 backupOnce 完成后不会写任何界面。 */
                    disposed = false;
                    /* 按钮/状态复位由 registerTool 的 onEnter 统一处理；这里只做
                     * 数据刷新。两处都复位会在 stopPending / keptJobId 时互相打架：
                     * 后跑的这处曾把「停止等待中」的禁用态重新放开。 */
                    loadHistory();
                    try {
                        loadSchedules();
                    }
                    catch (e) { }
                    try {
                        registerHotkeys();
                    }
                    catch (e) { }
                    adoptRunningBackup();
                });
            }
            /* 【页面内快捷键】备份是"配好点开始"的流程，键盘启动更顺。
             * 写成函数是因为 render 与「复用回来」两条路径都要调。 */
            function registerHotkeys() {
                if (!window.PageHotkeys)
                    return;
                window.PageHotkeys.register('scheduled-backup', [
                    {
                        id: 'start',
                        combo: 'Ctrl+Enter',
                        label: T('立即备份', 'Back up now'),
                        run: () => { if (!runBtn.disabled)
                            runBtn.click(); },
                    },
                    {
                        id: 'stop',
                        combo: 'Ctrl+Shift+Enter',
                        label: T('停止', 'Stop'),
                        run: () => { if (!stopBtn.disabled)
                            stopBtn.click(); },
                    },
                ]);
            }
            page.appendChild(div('card', div('card-title', T('选择目录', 'Choose folders')), div('form-row', srcBtn, srcText), div('form-row', destBtn, destText), div('field-hint', T('全量每次在目标位置新建一个带时间戳的目录，不覆盖旧的；增量复用「<源目录名>.<短哈希>.latest」目录叠加（不同路径的同名目录不会混在一起）。复制中途失败会清理掉半套结果（增量里已写完的文件仍会保留）。', 'Full backups create a timestamped folder in the destination and never overwrite old ones; incremental backups reuse a "<source>.<short-hash>.latest" folder, so same-named folders from different paths do not mix. A failed full run cleans up after itself (completed incremental files stay).'))));
            page.appendChild(div('card', div('card-title', T('备份', 'Back up')), 
            /* 增量开关：勾上后在已有备份上叠加，只复制大小与 mtime 都变了的文件。
             * 默认关 —— 全量"失败不留半套"的语义更可信，不是默认值更合适。 */
            div('form-row', (function () {
                /* 【补 class: 'checkbox'】原来只有 type='checkbox' 没有 class，
                 * 于是 label:has(> .checkbox) 的点击区 padding 对它不生效 ——
                 * 实测这个 label 只有 18px 高（247×18），比 WCAG 建议的 24px 小。
                 * 补上 class 后统一走 .checkbox 的样式与热区规则。 */
                const cb = h('input', { type: 'checkbox', class: 'checkbox', id: 'bak-inc' });
                cb.addEventListener('change', () => { incremental = !!cb.checked; });
                return h('label', { class: 'field-hint', style: { display: 'inline-flex', alignItems: 'center', gap: '6px' } }, cb, T('增量（只复制变化的文件，保留已有备份）', 'Incremental (copy only changed files, keep existing backups)'));
            })()), div('form-row', runBtn, ' ', stopBtn), 
            /* 状态行单独一行：状态文案可能很长（已复制 N 个文件/失败原因），
             * 和两个按钮挤在同一行时窄窗口会被压成多行并顶乱按钮。 */
            div('form-row', status), prog.el));
            page.appendChild(div('card', div('card-title', T('每天定时备份', 'Daily scheduled backup')), div('form-row', h('span', { class: 'form-label' }, T('时间', 'Time')), schedTime, btn(T('保存计划', 'Save schedule'), 'btn-primary btn-sm', addSchedule, 'timer')), schedStatus, div('field-hint', T('保存后由主进程按天执行（关机/重启应用后依然保留）；每次都会在备份位置下新建「<源目录名>.bak-<时间戳>」目录，不会覆盖旧备份。', 'Saved plans run daily in the main process (survive app restart) and create a new "<source>.bak-<timestamp>" folder under the destination without overwriting old backups.')), schedList));
            page.appendChild(div('card', div('card-title', T('最近备份', 'Recent backups')), histBox));
            /* 【页面内快捷键的注册点在 registerHotkeys() 里，见上文】
             * 原先这段内联在这里，只在 render 时跑一次 —— 切页回来（keepalive）
             * 就再也注册不上了。 */
            registerHotkeys();
            loadHistory();
            try {
                loadSchedules();
            }
            catch (e) { }
            adoptRunningBackup();
        },
    });
})();
