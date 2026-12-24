'use strict';
/* 调度域：周期任务与一次性任务（主进程持久化，重启后自动恢复）。
 *
 * 【为什么调度必须在主进程】渲染层会随窗口关闭而销毁。
 * 用户设了「每天 9 点备份」，关掉窗口就失效是不可接受的。
 * 主进程持续运行，启动时 armAllSchedules() 重新上表。
 *
 * 【拆分纪律】与已拆的 sys-info / exec-process / net-lan 等一致：
 * · 整段照抄，只做机械替换（外部能力通过 ctx 注入）
 * · handle 必须用注入的那个 —— CAP_GATED_CHANNELS 门禁只在 main.js 的包装层里
 * · 被其他域共用的实现由本模块反向导出：schedFire / armAllSchedules / armSchedule / armOnceAll
 */
const path = require('path');
const fsp = require('fs/promises');
const { app } = require('electron');
/* 路径闸门：定时备份的目标不能在系统目录里，否则会在凌晨静默失败/写坏系统。 */
const pathGuard = require('../lib/path-guard');
/* 纯逻辑模块：一次性定时的时间戳解析 / 该不该补跑 */
const onceSchedule = require('../lib/once-schedule');
const CH = require('../lib/channels').CHANNELS;
module.exports = function register(ctx) {
    const { handle, send, storeGet, storeSet, fmtErr, spawnDetached, isOwnTempName, dirSizeFast, copyTreeImpl, } = ctx;
    /* ================= IPC: 周期任务（主进程持久化调度） ================= */
    const schedTimers = new Map(); // id -> {timeout, interval?}
    /* 【同一任务不能叠跑】loop 最短 1 分钟，而一次备份可能跑十几分钟；
     * 原来每到点就新起一份 copyTreeImpl，上一份还在写就被下一份再抄一遍，
     * 既互相拖慢，也可能把半成品当源文件复制。clean 同理（大目录 rm 很慢）。
     * 按任务 id 记在跑状态，未结束就跳过这一拍；结束（含失败）后自动放行。 */
    const schedBusy = new Set();
    /* 【在跑标记不能只静默跳过】备份/清理挂住时，用户只看到“这次没跑”，
     * 不知道是上一轮还没结束。每个忙碌周期只提示一次，避免每分钟刷通知；
     * 任务 finally 结束或失败后清掉标记，下一轮还能再提示。 */
    const schedBusyNotified = new Set();
    /* 【超时与所有权】单次备份/清理可能因网络盘失联、文件被占用或底层调用挂起而永不返回，
     * 原实现只有 Set 标记，会让该定时任务永久跳过。现在每次占用带唯一 token + 看门狗：
     * 超时后释放占用并通知一次；旧轮迟到的 finally 因 token 不匹配不会误删新一轮的占用。 */
    const SCHED_MAX_RUN_MS = 30 * 60 * 1000;
    const schedOwner = new Map();
    const schedWatchdogs = new Map();
    let schedTokenSeq = 0;
    function armSchedWatchdog(s) {
        const token = ++schedTokenSeq;
        schedOwner.set(s.id, token);
        const timer = setTimeout(() => {
            if (schedOwner.get(s.id) !== token)
                return;
            schedOwner.delete(s.id);
            schedWatchdogs.delete(s.id);
            schedBusy.delete(s.id);
            schedBusyNotified.delete(s.id);
            try {
                send('sched:fire', {
                    id: s.id, type: s.type, timeout: true,
                    message: '上一轮定时任务超过 ' + Math.round(SCHED_MAX_RUN_MS / 60000) + ' 分钟仍未结束，已解除占用标记；下一轮将重新开始',
                });
            }
            catch (e) { }
        }, SCHED_MAX_RUN_MS);
        if (timer && typeof timer.unref === 'function')
            timer.unref();
        schedWatchdogs.set(s.id, timer);
        return token;
    }
    function endSchedBusy(s, token) {
        if (schedOwner.get(s.id) !== token)
            return false;
        schedOwner.delete(s.id);
        const timer = schedWatchdogs.get(s.id);
        if (timer)
            clearTimeout(timer);
        schedWatchdogs.delete(s.id);
        return true;
    }
    function notifyBusy(s) {
        if (schedBusyNotified.has(s.id))
            return;
        schedBusyNotified.add(s.id);
        send('sched:fire', {
            id: s.id, type: s.type, skipped: true,
            message: '上一轮任务尚未结束，本次触发已跳过',
        });
    }
    /* 【定时清理：只清本应用自己的临时产物，24 小时内的保留】
     * 与启动清扫的策略保持一致 —— 刚写出来的分段目录可能正在录制，
     * 一律端掉会把 hehe-rec-* 连锅端（录制进程还在写，删了直接丢整段录像）。 */
    function fireClean(s) {
        if (schedBusy.has(s.id)) {
            notifyBusy(s);
            return;
        }
        schedBusy.add(s.id);
        const busyToken = armSchedWatchdog(s);
        (async () => {
            try {
                const tmp = app.getPath('temp');
                const now = Date.now();
                const KEEP_MS = 24 * 3600 * 1000;
                let removed = 0, bytes = 0, skipped = 0;
                /* 【读不到临时目录不能当成“没有可清理项”】原来 .catch(() => []) 会把
                 * 权限/磁盘错误吞成空列表，随后仍发“自动清理完成，释放 0 MB”，
                 * 用户会以为清理跑过了。现在交给外层 catch 发失败通知。 */
                const entries = await fsp.readdir(tmp);
                let failed = 0;
                for (const n of entries) {
                    if (!isOwnTempName(n))
                        continue; // 只清本应用自己的产物
                    const full = path.join(tmp, n);
                    try {
                        /* 【必须 lstat，不能 stat】%TEMP% 里可能出现指向用户目录的
                         * junction / 符号链接（别的程序、压缩包、甚至用户自己建的）。
                         * stat 会跟随链接：这里随后对「目录」走 recursive rm，等于把
                         * 链接目标里的文件整片删掉。启动清扫 sweepTempFiles 早就用
                         * lstat 挡了这一类，定时清理这条独立路径漏了。
                         * 链接只删链接本身，绝不递归目标。 */
                        const st = await fsp.lstat(full);
                        if (st.isSymbolicLink()) {
                            if (now - st.mtimeMs <= KEEP_MS) {
                                skipped++;
                                continue;
                            }
                            await fsp.unlink(full);
                            bytes += st.size;
                            removed++;
                            continue;
                        }
                        if (now - st.mtimeMs <= KEEP_MS) {
                            skipped++;
                            continue;
                        } // 最近的保留
                        if (st.isDirectory()) {
                            const r = await dirSizeFast(full);
                            await fsp.rm(full, { recursive: true, force: true });
                            bytes += r.size;
                        }
                        else {
                            await fsp.unlink(full);
                            bytes += st.size;
                        }
                        removed++;
                    }
                    catch (e) {
                        failed++;
                    } // 单个文件失败不能让整轮静默变成“完成”
                }
                /* 单个条目失败（被占用/权限不足）时，不能只说“完成”——
                 * 用户会以为临时文件都清掉了。把失败数一起报出来。 */
                const result = failed
                    ? `自动清理部分完成，释放 ${Math.round(bytes / 1048576)} MB（${removed} 个成功，${failed} 个失败${skipped ? '，' + skipped + ' 个 24 小时内的保留' : ''}）`
                    : `自动清理完成，释放 ${Math.round(bytes / 1048576)} MB（${removed} 个本应用临时文件${skipped ? '，' + skipped + ' 个 24 小时内的保留' : ''}）`;
                send('sched:fire', { id: s.id, type: s.type, message: result });
            }
            catch (err) {
                send('sched:fire', { id: s.id, type: s.type, message: '自动清理失败：' + fmtErr(err) });
            }
            finally {
                if (endSchedBusy(s, busyToken)) {
                    schedBusy.delete(s.id);
                    schedBusyNotified.delete(s.id);
                }
            }
        })();
    }
    /* 【定时备份：复用渲染层同一条实现，不另写一份】
     * 两份复制逻辑迟早分叉 ——「手动备份成功、定时备份失败」是最难查的 bug。
     * 失败必须明确发通知：定时在后台跑，silent fail 意味着用户以为每天都有
     * 备份，实际从第一周就断了。 */
    /* 定时备份每次落到目标目录下的独立时间戳子目录。
     * 直接把 s.destDir 交给 copyTree 会把用户选的位置当成本次备份根，下一次
     * 全量备份整个覆盖它 —— 与「每次带时间戳、不覆盖旧备份」的承诺相反。 */
    function backupTargetOf(s) {
        const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 17);
        const raw = path.basename(String(s.srcDir)) || 'backup';
        const safe = String(raw).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').slice(0, 48) || 'backup';
        const idTag = String(s.id || '').replace(/[^A-Za-z0-9_-]/g, '').slice(-10);
        return path.join(String(s.destDir), safe + (idTag ? '.' + idTag : '') + '.bak-' + stamp);
    }
    function fireBackup(s) {
        if (schedBusy.has(s.id)) {
            notifyBusy(s);
            return;
        }
        schedBusy.add(s.id);
        const busyToken = armSchedWatchdog(s);
        (async () => {
            try {
                const r = await copyTreeImpl(s.srcDir, backupTargetOf(s));
                send('sched:fire', {
                    id: s.id, type: s.type,
                    message: `定时备份完成：${r.copied} 个文件，${Math.round((r.bytes || 0) / 1048576)} MB`
                        + (r.skippedLinks ? `，跳过 ${r.skippedLinks} 个链接` : '')
                        + (r.skippedSpecial ? `，跳过 ${r.skippedSpecial} 个特殊文件` : '')
                        + (r.oldDirLeft ? `；旧备份未能删除，已保留在 ${r.oldDirLeft}（下次备份开始时会重试）` : ''),
                });
            }
            catch (err) {
                send('sched:fire', { id: s.id, type: s.type, message: '定时备份失败：' + fmtErr(err) });
            }
            finally {
                if (endSchedBusy(s, busyToken)) {
                    schedBusy.delete(s.id);
                    schedBusyNotified.delete(s.id);
                }
            }
        })();
    }
    /* 【三类任务必须平级分派】
     * 这里曾经把所有逻辑塞在 `if (s.type === 'clean') { …清扫循环… }` 里面，
     * 而「备份」那段被嵌进了清扫循环的 `else if (s.type === 'backup')` ——
     * 在已经确定 type 是 clean 的分支里，那个条件**永远为假**：定时备份
     * 一次都没执行过，到点只走 else 发一条 `s.message`（用户填的描述），
     * 看起来像"备份完成"的通知。这是数据安全级的缺陷：用户以为每天都有备份。
     * 现在拆成 fireClean / fireBackup 两个独立函数，按类型平级分派。 */
    function schedFire(s) {
        try {
            if (s.type === 'clean')
                fireClean(s);
            else if (s.type === 'backup')
                fireBackup(s);
            else
                send('sched:fire', { id: s.id, type: s.type, message: s.message || '定时提醒' });
        }
        catch (e) { }
        armSchedule(s, true);
    }
    function safeIntervalMs(s) {
        const mins = Number(s.everyMin);
        // 兜底：历史数据可能带着 NaN/0（旧版本、手改 hehe-data.json），
        // NaN 会让 setInterval 退化成 ~1ms 一次
        return Number.isFinite(mins) && mins >= SCHED_MIN_EVERY_MIN
            ? Math.min(mins, SCHED_MAX_EVERY_MIN) * 60000
            : 30 * 60000;
    }
    function parseScheduleHhmm(s) {
        const hm = String(s.hhmm || '').match(/^(\d{1,2}):(\d{2})$/);
        return { hh: hm ? Math.min(23, Number(hm[1])) : 9, mm: hm ? Math.min(59, Number(hm[2])) : 0 };
    }
    function nextDailyDelay(s, isRefire) {
        const { hh, mm } = parseScheduleHhmm(s);
        const now = new Date();
        const next = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh, mm, 0, 0);
        if (next <= now || (isRefire && next.getTime() - now.getTime() < 2000))
            next.setDate(next.getDate() + 1);
        const delay = next.getTime() - now.getTime();
        return Number.isFinite(delay) && delay > 0 ? delay : 3600000;
    }
    function armSchedule(s, isRefire) {
        const t = schedTimers.get(s.id);
        if (t) {
            clearTimeout(t.timeout);
            if (t.interval)
                clearInterval(t.interval);
        }
        if (s.type === 'loop') {
            schedTimers.set(s.id, { interval: setInterval(() => schedFire(s), safeIntervalMs(s)) });
            if (!isRefire)
                schedFire(s); // 立即触发一次作为确认提示
        }
        else if (s.type === 'daily' || s.type === 'clean' || s.type === 'backup') {
            schedTimers.set(s.id, { timeout: setTimeout(() => schedFire(s), nextDailyDelay(s, isRefire)) });
        }
        else {
            markScheduleError(s.id, '任务类型无效：' + s.type);
        }
    }
    /* 【挂载失败必须落到任务本体】原来这里只 console.warn 后跳过：
     * 任务仍留在 store、界面照旧显示这条计划，但永远不会执行，用户只会觉得
     * 「备份怎么没跑」。把原因写回任务（lastArmError / lastArmErrorAt），
     * 渲染层才能把「配置无效」显示出来。成功挂载时清掉这两个字段。 */
    function markScheduleError(id, msg) {
        try {
            const raw = storeGet('settings.schedules', []);
            if (!Array.isArray(raw))
                return;
            const list = raw;
            const idx = list.findIndex((x) => x && x.id === id);
            if (idx < 0)
                return;
            list[idx] = Object.assign({}, list[idx], {
                lastArmError: String(msg || '挂载失败').slice(0, 300),
                lastArmErrorAt: Date.now(),
            });
            storeSet('settings.schedules', list);
        }
        catch (e) {
            console.warn('[sched] 记录挂载失败时出错：', fmtErr(e));
        }
    }
    function clearScheduleError(id) {
        try {
            const raw = storeGet('settings.schedules', []);
            if (!Array.isArray(raw))
                return;
            const list = raw;
            const idx = list.findIndex((x) => x && x.id === id);
            if (idx < 0 || !list[idx] || !list[idx].lastArmError)
                return;
            const next = Object.assign({}, list[idx]);
            delete next.lastArmError;
            delete next.lastArmErrorAt;
            list[idx] = next;
            storeSet('settings.schedules', list);
        }
        catch (e) { /* 清错误标记失败不影响调度 */ }
    }
    function armAllSchedules() {
        const list = storeGet('settings.schedules', []);
        /* 【损坏的 store 不能拖垮启动】settings.schedules 被手改成 null/对象时，
         * 旧写法 `for (const s of list)` 直接在启动阶段抛 TypeError，
         * 后面的托盘、窗口初始化全部不执行（表现是双击没反应）。
         * 这里逐条防御：坏项跳过，其余照常挂。 */
        if (!Array.isArray(list))
            return;
        for (const s of list) {
            if (!s || typeof s !== 'object' || !s.id)
                continue;
            try {
                /* 【白名单必须在这里也走一遍】normSchedule 只在 ADD 时校验；
                 * store 被手改（或旧版本写入）后 type 可能是任意字符串，
                 * armSchedule 的 else 分支会把它当成 daily 09:00 的提醒挂上去。
                 * 启动恢复是最后一道闸，类型非法就直接判无效，不要假装能跑。 */
                if (!SCHED_TYPES.includes(s.type))
                    throw new Error('任务类型无效：' + s.type);
                /* 旧版本可能把“目标在源里面”的备份任务写进了 store；ADD 时的校验
                 * 管不到重启恢复。这里再走一遍同一份路径校验，坏任务跳过并留下原因，
                 * 不能等它到点开始无限递归。 */
                const clean = s.type === 'backup'
                    ? Object.assign({}, s, backupDirsOf(s))
                    : s;
                armSchedule(clean, false);
                if (s.lastArmError)
                    clearScheduleError(s.id);
            }
            catch (e) {
                console.warn('[sched] 挂载周期任务失败：', fmtErr(e));
                markScheduleError(s.id, fmtErr(e));
            }
        }
    }
    handle(CH.SCHED.LIST, () => storeGet('settings.schedules', []));
    // 周期任务参数校验：渲染层有过滤不代表 IPC 层安全。
    // everyMin 传 NaN 时 Math.max(60000, NaN) 得 NaN，setInterval(fn, NaN) 退化为约 1ms 一次，
    // 会把主进程变成提醒风暴（还连带不断写 store）。这里统一收口成合法值或直接拒绝。
    const SCHED_TYPES = ['loop', 'daily', 'clean', 'backup'];
    const SCHED_MIN_EVERY_MIN = 1, SCHED_MAX_EVERY_MIN = 7 * 24 * 60;
    /* 备份任务的源/目标校验。新增任务与启动时恢复旧任务都要走同一份逻辑：
     * 旧版本可能已经把「目标在源里面」的任务写进了 store，只在 ADD 时校验
     * 挡不住它，重启后仍会边备份边递归复制。 */
    function backupDirsOf(s) {
        const srcDir = String(s.srcDir || '').trim();
        const destDir = String(s.destDir || '').trim();
        if (!srcDir || !destDir)
            throw new Error('备份任务必须同时指定源目录与备份位置');
        /* IPC 参数可能来自渲染层以外的调用；相对路径会跟着进程 cwd 变，不能留到
         * 凌晨三点才在后台解析出错。UI 的文件选择器本来就只给绝对路径。 */
        if (!path.isAbsolute(srcDir) || !path.isAbsolute(destDir)) {
            throw new Error('备份任务必须使用绝对路径');
        }
        /* 与「目录搬家 / 权限修复」共用同一份保护规则。目标若是 Windows / Program Files /
         * 盘符根 / 用户目录本身，写入会失败或产生系统级影响；宁可在保存时拒绝。 */
        const destGuard = pathGuard.isProtectedForModify(destDir);
        if (destGuard && destGuard.protected) {
            throw new Error('备份位置受系统保护：' + (destGuard.reason || destDir));
        }
        /* 空串是同一目录（win32 大小写不敏感）；`..backup` 仍在源内，父目录只有 `..`/`..\`。
         * 【用 canonical 判包含】除了大小写/尾斜杠，还要看穿 junction/symlink：
         * 目标路径经链接实际指回源目录内部时，原始字符串看起来在源外，照样会无限递归。
         * canonical 对尚不存在的目标会解析到最近的已存在祖先再拼回尾段。 */
        const srcCan = pathGuard.canonical(srcDir);
        const destCan = pathGuard.canonical(destDir);
        if (!srcCan || !destCan)
            throw new Error('备份路径无效');
        if (srcCan === destCan)
            throw new Error('源目录与备份位置不能是同一个');
        if (destCan.startsWith(srcCan.replace(/\\+$/, '') + '\\')) {
            throw new Error('备份位置不能放在源目录里面（会无限递归）');
        }
        return { srcDir, destDir };
    }
    function fillBackupDirs(s, out) {
        if (s.type !== 'backup')
            return;
        Object.assign(out, backupDirsOf(s));
    }
    function fillLoopInterval(s, out) {
        if (s.type !== 'loop')
            return;
        const n = Number(s.everyMin);
        if (!Number.isFinite(n))
            throw new Error('循环间隔必须是数字（分钟）');
        const mins = Math.floor(n);
        if (mins < SCHED_MIN_EVERY_MIN)
            throw new Error(`循环间隔不能小于 ${SCHED_MIN_EVERY_MIN} 分钟`);
        out.everyMin = Math.min(mins, SCHED_MAX_EVERY_MIN);
    }
    function fillDailyTime(s, out) {
        if (s.type !== 'daily' && s.type !== 'clean' && s.type !== 'backup')
            return;
        const m = String(s.hhmm || '').match(/^(\d{1,2}):(\d{2})$/);
        if (!m)
            throw new Error('时间格式应为 HH:MM');
        const hh = +m[1], mm = +m[2];
        if (hh > 23 || mm > 59)
            throw new Error('时间超出范围：' + s.hhmm);
        out.hhmm = String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
    }
    function normSchedule(s) {
        if (!s || typeof s !== 'object')
            throw new Error('任务参数无效');
        if (!SCHED_TYPES.includes(s.type))
            throw new Error('任务类型无效：' + s.type);
        const out = { type: s.type, message: String(s.message || '').slice(0, 500) };
        fillBackupDirs(s, out);
        fillLoopInterval(s, out);
        fillDailyTime(s, out);
        return out;
    }
    /* 生成不重复的本地 id。
     * 【为什么不用纯 Date.now()】同一毫秒并发添加两条会得到相同 id：
     * 定时任务里 `sched:remove` 按 id 找定时器，撞号就会删错/只删一条；
     * 快捷启动与命令收藏同理。时间戳 + 进程内自增序号即可彻底避免。 */
    let _localIdSeq = 0;
    function nextLocalId(prefix) {
        return prefix + Date.now() + '-' + (++_localIdSeq);
    }
    handle(CH.SCHED.ADD, (e, s) => {
        const clean = normSchedule(s);
        clean.id = nextLocalId('sc');
        const cur = storeGet('settings.schedules', []);
        const list = (Array.isArray(cur) ? cur : []); // store 损坏成 null/对象时不能 push 失败
        list.push(clean);
        storeSet('settings.schedules', list);
        armSchedule(clean, false);
        return list;
    });
    handle(CH.SCHED.REMOVE, (e, id) => {
        const t = schedTimers.get(id);
        if (t) {
            clearTimeout(t.timeout);
            if (t.interval)
                clearInterval(t.interval);
            schedTimers.delete(id);
        }
        const cur = storeGet('settings.schedules', []);
        const list = (Array.isArray(cur) ? cur : []).filter(x => x && x.id !== id);
        storeSet('settings.schedules', list);
        return list;
    });
    /* ================= 一次性定时（睡眠 / 锁屏）=================
     *
     * 【为什么放主进程而不是渲染层】
     * 原来睡眠/锁屏靠页面的 setInterval 计时，而 App.onCleanup 在切页时会清掉它：
     * 用户设了「30 分钟后睡眠」→ 切到别的工具页 → 回来发现倒计时没了、
     * 睡眠也不会发生。同一个卡片里关机/重启走系统 shutdown 计划（切页不影响），
     * 两种行为不一致最容易让用户不信任。
     *
     * 【存什么】{ id, action: 'sleep'|'lock', fireAt: <ms>, label }
     * 持久化到 settings.schedulesOnce，重启应用后依然生效（与周期任务一致）。
     * 【恢复时怎么处理过期项】启动时若 fireAt 已过去（应用关着的时候到点了），
     * 直接执行一次并移除 —— 用户的意图是"到那个时刻做这件事"，
     * 悄悄跳过比晚一点执行更让人困惑。但超过 12 小时的不再补执行
     * （昨天设的睡眠，今天启动时突然把电脑睡掉是惊吓，不是服务）。 */
    const ONCE_CATCHUP_MS = 12 * 3600 * 1000;
    const schedOnceTimers = new Map(); // id -> timeout
    function onceActionLabel(a) { return a === 'lock' ? '锁屏' : '睡眠'; }
    function runOnceAction(action) {
        try {
            if (action === 'lock') {
                spawnDetached('rundll32.exe', ['user32.dll,LockWorkStation']);
            }
            else if (action === 'sleep') {
                spawnDetached('rundll32.exe', ['powrprof.dll,SetSuspendState', '0,1,0']);
            }
            else {
                /* 【未知 action 不能按 else 走睡眠】旧写法 else 一律睡眠，store 被手改成
                 * `"shutdown"`/`""` 时用户会在到点后莫名被挂起。未知动作只记日志。 */
                console.warn('[sched] 未知的一次性动作，已跳过：', String(action));
            }
        }
        catch (e) {
            console.warn('[sched] 一次性定时执行失败：', fmtErr(e));
        }
    }
    function armOnce(item) {
        /* 【坏时间戳绝不能进 setTimeout】见 lib/once-schedule.js 头部：
         * NaN 会被当成 1ms，应用一启动就锁屏/睡眠。这里再守一道，
         * 即使调用方绕过 armOnceAll 也不会误触发。 */
        const fireAt = onceSchedule.fireAtOf(item);
        if (fireAt == null)
            return false;
        const old = schedOnceTimers.get(item.id);
        if (old)
            clearTimeout(old);
        const delay = Math.max(0, fireAt - Date.now());
        /* setTimeout 的上限是 2^31-1 ms（约 24.8 天）。超过就分段重挂，
         * 否则 Node 会把它当成 1ms 立刻触发 —— 那是灾难性误触发。 */
        const MAX = 2147483647;
        const step = Math.min(delay, MAX);
        const t = setTimeout(() => {
            if (Date.now() < fireAt) {
                armOnce(item);
                return;
            }
            runOnceAction(item.action);
            /* 执行完就从表里清掉：一次性任务不该留在列表里 */
            const cur = storeGet('settings.schedulesOnce', []);
            const list = (Array.isArray(cur) ? cur : []).filter((x) => x && x.id !== item.id);
            storeSet('settings.schedulesOnce', list);
            schedOnceTimers.delete(item.id);
            /* 事件名直接用字面量：它是**推送**（send），不需要注册 handle，
             * 所以不进 CH 通道表（表里只登记可调用的 handle 通道）。
             * 渲染层用 window.api.on('sched:once-fired', …) 订阅。 */
            send('sched:once-fired', { id: item.id, action: item.action });
        }, step);
        schedOnceTimers.set(item.id, t);
    }
    /** 启动/新增后统一挂一遍，并处理"应用关着的时候到点了"的过期项。 */
    function armOnceAll() {
        const list = storeGet('settings.schedulesOnce', []);
        const source = (Array.isArray(list) ? list : []); // store 损坏成 null/对象时也不能抛
        const keep = [];
        const now = Date.now();
        for (const item of source) {
            if (!item || (item.action !== 'lock' && item.action !== 'sleep'))
                continue;
            /* 【损坏的 fireAt 必须丢弃，不能"看起来没到点"就挂表】
             * 旧写法用 `if (!item.fireAt) continue` + `Number(item.fireAt) <= now`：
             * `"abc"` 既不为假、比较又是 false，于是被当成未来任务交给 armOnce，
             * setTimeout(NaN) = 1ms，启动即执行睡眠。判据统一收在
             * lib/once-schedule.js，行为用例在 test-once-schedule.js。 */
            const d = onceSchedule.decideOnce(item, now, ONCE_CATCHUP_MS);
            if (d.kind === 'run')
                runOnceAction(item.action);
            else if (d.kind === 'keep') {
                keep.push(item);
                armOnce(item);
            }
        }
        if (!Array.isArray(list) || keep.length !== source.length)
            storeSet('settings.schedulesOnce', keep);
        return keep;
    }
    handle(CH.SCHED.ONCE_LIST, () => {
        const v = storeGet('settings.schedulesOnce', []);
        return Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : [];
    });
    handle(CH.SCHED.ONCE_ADD, (e, payload) => {
        const p = payload || {};
        if (p.action !== 'lock' && p.action !== 'sleep')
            throw new Error('一次性定时动作必须是 lock 或 sleep');
        const action = p.action;
        const mins = Number(p.minutes);
        if (!Number.isFinite(mins) || mins < 1 || mins > 60 * 24 * 7) {
            throw new Error('定时时长不合法（1 ~ 10080 分钟）');
        }
        const item = {
            id: nextLocalId('so'),
            action,
            fireAt: Date.now() + Math.round(mins * 60000),
            label: onceActionLabel(action),
        };
        /* store 被手改成对象/字符串时直接 push 会抛 TypeError；
         * 与 armOnceAll 的 Array.isArray 口径保持一致（R24-02）。 */
        const raw = storeGet('settings.schedulesOnce', []);
        const list = (Array.isArray(raw) ? raw.filter((x) => x && typeof x === 'object') : []);
        list.push(item);
        storeSet('settings.schedulesOnce', list);
        armOnce(item);
        return { item, list };
    });
    handle(CH.SCHED.ONCE_REMOVE, (e, id) => {
        const t = schedOnceTimers.get(id);
        if (t) {
            clearTimeout(t);
            schedOnceTimers.delete(id);
        }
        const raw = storeGet('settings.schedulesOnce', []);
        const list = (Array.isArray(raw) ? raw : []).filter((x) => x && typeof x === 'object' && x.id !== id);
        storeSet('settings.schedulesOnce', list);
        return list;
    });
    /* 【反向导出】被其他域共用的实现。复制一份会让两处实现分叉，
     * 所以由本模块导出、main.js 解构取用 —— 与 fs-ops 导出 writeFileAtomic 同理。 */
    return { schedFire, armAllSchedules, armSchedule, armOnceAll };
};
