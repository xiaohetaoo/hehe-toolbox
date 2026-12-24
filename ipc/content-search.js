"use strict";
/* 文件内容搜索（流式）：文本/正则检索、命中分页、取消与超时。
 *
 * 从 main.js 搬出的原因：这里是独立的搜索管线（walkDir + worker 正则 +
 * 分批回传），与窗口/托盘/更新等主进程职责无关。搬出后 main.js 只负责
 * 注入任务表、发送器、目录遍历器和正则 worker。
 *
 * 【正则不能跑在主进程】用户输入 `(a+)+` 配 30 个字符就能让 V8 回溯几十秒，
 * 同步正则无法中断，主进程一卡所有窗口一起冻结。正则统一交给
 * lib/regex-worker（worker_threads + 超时 terminate）；纯文本模式是转义后
 * 的字面量匹配，不可能回溯，留在主进程逐行处理。
 */
const path = require("path");
const CH = require('../lib/channels').CHANNELS;
function errorMessage(err) {
    if (err && typeof err === 'object' && 'message' in err)
        return String(err.message || '');
    return String(err);
}
module.exports = function register(deps) {
    const { handle, jobs, send, nextJobSeq, setLatestCancelable, walkDir, fsp, RegexWorker, searchLines } = deps;
    /* ================= IPC: 文件内容搜索（流式） ================= */
    handle(CH.CONTENT.SEARCH, (e, req) => {
        const { root, q, useRegex, ci, exts, limit, clientToken } = req;
        if (typeof q !== 'string' || !q.trim())
            throw new Error('请输入搜索内容');
        const query = q;
        const regexMode = Boolean(useRegex);
        const caseInsensitive = Boolean(ci);
        const id = 'cs' + nextJobSeq();
        /* 同快扫：把请求 token 原样带回 job:stream，供渲染层在认领任务 id 前过滤旧任务残留事件。 */
        const csToken = typeof clientToken === 'string' && clientToken ? clientToken : '';
        const emit = (payload) => send('job:stream', csToken ? { id, csToken, ...payload } : { id, ...payload });
        const cancelRef = { canceled: false };
        const kill = () => { cancelRef.canceled = true; };
        jobs.set(id, { cancel: kill });
        setLatestCancelable(kill);
        (async () => {
            const t0 = Date.now();
            /* 【正则模式必须离开主进程执行】
             * 原来这里是 `re.test(line)`，跑在主进程上：用户输入 `(a+)+` 这类表达式、
             * 配 30 个字符就能让 V8 回溯几十秒，而**同步正则一旦开始就无法中断** ——
             * 主进程卡死等于所有窗口一起冻结，"停止"按钮都点不动，只能强杀进程。
             * 20MB 的长度闸门对此完全无效（30 个字符就够）。
             * 现在正则匹配交给 lib/regex-worker（worker_threads + 超时 terminate，
             * 与「正则测试」页同一份实现）；纯文本模式是转义后的字面量匹配，
             * 不可能回溯，留在主进程逐行 indexOf 级处理。
             * 预校验放在起任务之前：语法错误当场回报，不留一个空转的 worker。 */
            let plainRe = null;
            if (regexMode) {
                /* 这里的 g 只是语法预校验，与下面的实际执行保持一致（同样要带 g） */
                try {
                    new RegExp(query, caseInsensitive ? 'gi' : 'g');
                }
                catch (err) {
                    emit({ data: JSON.stringify({ done: true, error: '正则无效：' + errorMessage(err) }) });
                    jobs.delete(id);
                    return;
                }
            }
            else {
                plainRe = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), caseInsensitive ? 'i' : '');
            }
            const REGEX_TIMEOUT_MS = 3000;
            /* 【扩展名按「文件名结尾」匹配，不比对 path.extname】用户填 tar.gz 时，
             * extname 只给 "gz"，与 extSet 里的 "tar.gz" 永远不相等 —— 明明有文件却
             * 0 命中。这里统一成 basename.endsWith('.后缀')，同时兼容带点/不带点、
             * 大小写，以及逗号/空格混填。 */
            const extSet = new Set(String(exts || '').split(/[,\s]+/).map(x => x.toLowerCase().replace(/^\./, '')).filter(Boolean));
            const hasExt = (p) => {
                if (!extSet.size)
                    return true;
                const base = path.basename(p).toLowerCase();
                for (const e of extSet) {
                    if (base.endsWith('.' + e))
                        return true;
                }
                return false;
            };
            const limitRaw = Number(limit);
            const cap = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(3000, Math.floor(limitRaw)) : 500;
            /* walked 是「走过的文件」，scanned 是「真正读取并参与匹配的文件」。
             * 两者必须分开报：原来只要进回调就 scanned++，扩展名过滤、超大文件、
             * 二进制与读失败全被算进「已搜索」，进度条数字比实际处理量大一大截。 */
            let matched = 0, scanned = 0, walked = 0, lastSend = 0, slowTimedOut = false;
            let batch = [];
            const sendBatch = () => { if (batch.length) {
                emit({ data: JSON.stringify({ rows: batch }) });
                batch = [];
            } };
            /* 【正则模式分批喂 worker】每条都起一个 worker 要 24ms 左右（实测），
             * 大目录下几千个文件白等多分钟。攒到 40 个文件或 8MB 就整批复用同一个
             * worker；命中顺序仍是遍历顺序，输出与逐文件处理完全一致。 */
            const RX_BATCH_FILES = 40;
            const RX_BATCH_BYTES = 8 * 1024 * 1024;
            let rxPending = [], rxBytes = 0;
            const flushRegex = async () => {
                if (!rxPending.length)
                    return;
                const items = rxPending;
                rxPending = [];
                rxBytes = 0;
                const r = await RegexWorker.runMany(query, caseInsensitive ? 'gi' : 'g', items.map(x => x.text), { timeoutMs: REGEX_TIMEOUT_MS, max: cap });
                if (typeof r.timedOutAt === 'number') {
                    slowTimedOut = true;
                    cancelRef.canceled = true;
                    return;
                }
                const results = r.results || [];
                for (let k = 0; k < items.length; k++) {
                    const res = results[k];
                    if (!res || !res.ok)
                        continue;
                    for (const h of searchLines.hitsByLine(items[k].text, res.matches || [], 300)) {
                        matched++;
                        batch.push({ path: items[k].path, line: h.line, text: h.text });
                        if (batch.length >= 30)
                            sendBatch();
                        if (matched >= cap)
                            break;
                    }
                    if (matched >= cap)
                        break;
                }
            };
            const appendPlainMatches = (item, text) => {
                const lines = text.split(/\r?\n/);
                for (let ln = 0; ln < lines.length; ln++) {
                    if (!plainRe || !plainRe.test(lines[ln]))
                        continue;
                    matched++;
                    batch.push({ path: item.path, line: ln + 1, text: lines[ln].length > 300 ? lines[ln].slice(0, 300) + '…' : lines[ln] });
                    if (batch.length >= 30)
                        sendBatch();
                    if (matched >= cap)
                        break;
                }
            };
            /* 【并发读取】walkDir 是串行 DFS：一次只读一个文件，磁盘等待与 UTF-8 解码
             * 全部叠在时间线上。实测 12478 个文件的内容搜索要 9.0 秒，占大头的是
             * 「等 readFile + 解码」而不是匹配本身。
             * 改成「攒一小批 → 批内并发读、并发解码 → 按遍历顺序串行匹配」：
             *   · 顺序不变：行号、命中顺序、命中上限的截断位置都与串行版一致；
             *   · 内存可控：一批最多 6 个文件、累计 48MB（单文件上限仍是 20MB）；
             *   · 语义不变：二进制跳过、GBK 回退、扩展名过滤、walked/scanned 计数
             *     沿用原判定，只把 I/O 从串行换成批内并发。 */
            const READ_BATCH_FILES = 6;
            const READ_BATCH_BYTES = 48 * 1024 * 1024;
            const READ_MAX_BYTES = 20 * 1024 * 1024;
            let readBatch = [], readBatchBytes = 0;
            const readOne = async (p) => {
                try {
                    const buf = await fsp.readFile(p);
                    if (buf.includes(0))
                        return null; // 跳过二进制
                    let text = buf.toString('utf8');
                    if (text.includes('\uFFFD')) {
                        try {
                            text = new TextDecoder('gbk').decode(buf);
                        }
                        catch (err) { /* 保持 utf8 回退结果 */ }
                    }
                    return text;
                }
                catch (err) {
                    return null;
                }
            };
            const flushReads = async () => {
                if (!readBatch.length)
                    return;
                const items = readBatch;
                readBatch = [];
                readBatchBytes = 0;
                /* readOne 自己吞掉「读失败」和「二进制」，返回 null 表示这条不参与匹配 */
                const texts = await Promise.all(items.map((it) => readOne(it.path)));
                for (let k = 0; k < items.length; k++) {
                    /* 用户在等待期间点了停止：不再匹配，也不再发进度 */
                    if (cancelRef.canceled)
                        return;
                    const text = texts[k];
                    if (text === null)
                        continue;
                    scanned++;
                    const item = items[k];
                    if (regexMode) {
                        /* 只入队，攒够一批再交给 worker。
                         * 【必须带 g】exec() 对非 global 正则忽略 lastIndex，每次都返回
                         * 同一个匹配 —— 回传的是同一偏移重复 N 次，hitsByLine 按行去重后
                         * 一个文件只报第一行命中，后面的行全被吞掉。 */
                        rxPending.push({ path: item.path, text });
                        rxBytes += item.size || text.length;
                        /* 【首个超时就整趟停，不能"每个文件各等 3 秒"】
                         * 灾难性回溯是表达式本身的性质，换一个文件照样超时。原来这里是
                         * slowFiles++ 然后接着扫下一个：一个 200 个文本文件的目录要空转
                         * 10 分钟，进度条一直在动、命中一直是 0，用户只会以为"搜得慢"。
                         * 现在立刻中止并说清原因。 */
                        if (rxPending.length >= RX_BATCH_FILES || rxBytes >= RX_BATCH_BYTES)
                            await flushRegex();
                    }
                    else {
                        appendPlainMatches(item, text);
                    }
                    const now = Date.now();
                    if (now - lastSend > 400) {
                        lastSend = now;
                        sendBatch();
                        emit({ data: JSON.stringify({ scanned, matched, walked }) });
                    }
                    if (matched >= cap) {
                        cancelRef.canceled = true;
                        return;
                    }
                }
            };
            try {
                await walkDir(root, { _cancelRef: cancelRef }, async (item) => {
                    if (cancelRef.canceled || item.type !== 'file')
                        return;
                    walked++;
                    if (!hasExt(item.path))
                        return;
                    /* item.size 是 walkDir 已经 stat 过的结果，不必再 stat 一次 */
                    if ((item.size || 0) > READ_MAX_BYTES)
                        return;
                    readBatch.push({ path: item.path, size: item.size || 0 });
                    readBatchBytes += item.size || 0;
                    if (readBatch.length >= READ_BATCH_FILES || readBatchBytes >= READ_BATCH_BYTES)
                        await flushReads();
                    if (matched >= cap)
                        cancelRef.canceled = true;
                });
                /* 末尾不足一批的也要跑完（walkDir 结束后不会再有 flush 机会） */
                await flushReads();
                await flushRegex();
                sendBatch();
                /* 【首个超时就把整趟判死】这时若只报「完成：命中 0 行」，用户会以为
                 * 是搜不到，而真相是表达式根本跑不完 —— 必须说出来，并指明下一步。 */
                const slowHint = slowTimedOut
                    ? ('正则在 ' + (REGEX_TIMEOUT_MS / 1000) + ' 秒内没跑完（已停止搜索），'
                        + '多半是灾难性回溯：请去掉嵌套量词（如 (a+)+）或改用更简单的表达式')
                    : null;
                emit({ data: JSON.stringify({ done: true, matched, scanned, walked, ms: Date.now() - t0, error: slowHint }) });
            }
            catch (err) {
                /* 【任务必须自己收尾】walkDir 在根目录不存在/无权读取时会抛，
                 * 原实现没有 catch/finally：job 永远留在 jobs 里，界面收不到 done，
                 * 一直停在「正在搜索」。搜索根是用户选的目录，盘符拔出、网络盘
                 * 断线、权限被改都能触发，不是理论路径。 */
                sendBatch();
                emit({ data: JSON.stringify({ done: true, matched, scanned, walked, error: errorMessage(err), ms: Date.now() - t0 }) });
            }
            finally {
                jobs.delete(id);
            }
        })().catch(() => { });
        return { id };
    });
};
