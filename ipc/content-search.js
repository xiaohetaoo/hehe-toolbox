'use strict';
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
const path = require('path');
const CH = require('../lib/channels').CHANNELS;

module.exports = function register(deps) {
  const { handle, jobs, send, nextJobSeq, setLatestCancelable, walkDir, fsp, RegexWorker, searchLines } = deps;

/* ================= IPC: 文件内容搜索（流式） ================= */
handle(CH.CONTENT.SEARCH, (e, { root, q, useRegex, ci, exts, limit }) => {
  if (typeof q !== 'string' || !q.trim()) throw new Error('请输入搜索内容');
  const id = 'cs' + nextJobSeq();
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
    let re = null;
    if (useRegex) {
      /* 这里的 g 只是语法预校验，与下面的实际执行保持一致（同样要带 g） */
      try { new RegExp(q, ci ? 'gi' : 'g'); }
      catch (err) { send('job:stream', { id, data: JSON.stringify({ done: true, error: '正则无效：' + err.message }) }); jobs.delete(id); return; }
    } else {
      re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), ci ? 'i' : '');
    }
    const REGEX_TIMEOUT_MS = 3000;
    /* 【扩展名按「文件名结尾」匹配，不比对 path.extname】用户填 tar.gz 时，
     * extname 只给 "gz"，与 extSet 里的 "tar.gz" 永远不相等 —— 明明有文件却
     * 0 命中。这里统一成 basename.endsWith('.后缀')，同时兼容带点/不带点、
     * 大小写，以及逗号/空格混填。 */
    const extSet = new Set(String(exts || '').split(/[,\s]+/).map(x => x.toLowerCase().replace(/^\./, '')).filter(Boolean));
    const hasExt = (p) => {
      if (!extSet.size) return true;
      const base = path.basename(p).toLowerCase();
      for (const e of extSet) { if (base.endsWith('.' + e)) return true; }
      return false;
    };
    const limitRaw = Number(limit);
    const cap = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(3000, Math.floor(limitRaw)) : 500;
    /* walked 是「走过的文件」，scanned 是「真正读取并参与匹配的文件」。
     * 两者必须分开报：原来只要进回调就 scanned++，扩展名过滤、超大文件、
     * 二进制与读失败全被算进「已搜索」，进度条数字比实际处理量大一大截。 */
    let matched = 0, scanned = 0, walked = 0, lastSend = 0, slowTimedOut = false, batch = [];
    const sendBatch = () => { if (batch.length) { send('job:stream', { id, data: JSON.stringify({ rows: batch }) }); batch = []; } };
    /* 【正则模式分批喂 worker】每条都起一个 worker 要 24ms 左右（实测），
     * 大目录下几千个文件白等多分钟。攒到 40 个文件或 8MB 就整批复用同一个
     * worker；命中顺序仍是遍历顺序，输出与逐文件处理完全一致。 */
    const RX_BATCH_FILES = 40;
    const RX_BATCH_BYTES = 8 * 1024 * 1024;
    let rxPending = [], rxBytes = 0;
    const flushRegex = async () => {
      if (!rxPending.length) return;
      const items = rxPending;
      rxPending = []; rxBytes = 0;
      const r = await RegexWorker.runMany(q, ci ? 'gi' : 'g', items.map(x => x.text), { timeoutMs: REGEX_TIMEOUT_MS, max: cap });
      if (typeof r.timedOutAt === 'number') { slowTimedOut = true; cancelRef.canceled = true; return; }
      for (let k = 0; k < items.length; k++) {
        const res = r.results[k];
        if (!res || !res.ok) continue;
        for (const h of searchLines.hitsByLine(items[k].text, res.matches, 300)) {
          matched++;
          batch.push({ path: items[k].path, line: h.line, text: h.text });
          if (batch.length >= 30) sendBatch();
          if (matched >= cap) break;
        }
        if (matched >= cap) break;
      }
    };
    try {
      await walkDir(root, { _cancelRef: cancelRef }, async (item) => {
        if (cancelRef.canceled || item.type !== 'file') return;
        walked++;
        if (!hasExt(item.path)) return;
        try {
          /* item.size 是 walkDir 已经 stat 过的结果，不必再 stat 一次 */
          if (item.size > 20 * 1024 * 1024) return;
          const buf = await fsp.readFile(item.path);
          if (buf.includes(0)) return; // 跳过二进制
          scanned++;
          let text = buf.toString('utf8');
          if (text.includes('\uFFFD')) { try { text = new TextDecoder('gbk').decode(buf); } catch (err) {} }
          if (useRegex) {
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
            if (rxPending.length >= RX_BATCH_FILES || rxBytes >= RX_BATCH_BYTES) await flushRegex();
          } else {
            const lines = text.split(/\r?\n/);
            for (let ln = 0; ln < lines.length; ln++) {
              if (re.test(lines[ln])) {
                matched++;
                batch.push({ path: item.path, line: ln + 1, text: lines[ln].length > 300 ? lines[ln].slice(0, 300) + '…' : lines[ln] });
                if (batch.length >= 30) sendBatch();
                if (matched >= cap) break;
              }
            }
          }
          const now = Date.now();
          if (now - lastSend > 400) { lastSend = now; sendBatch(); send('job:stream', { id, data: JSON.stringify({ scanned, matched, walked }) }); }
        } catch (err) {}
        if (matched >= cap) cancelRef.canceled = true;
      });
      /* 末尾不足一批的也要跑完（walkDir 结束后不会再有 flush 机会） */
      await flushRegex();
      sendBatch();
      /* 【首个超时就把整趟判死】这时若只报「完成：命中 0 行」，用户会以为
       * 是搜不到，而真相是表达式根本跑不完 —— 必须说出来，并指明下一步。 */
      const slowHint = slowTimedOut
        ? ('正则在 ' + (REGEX_TIMEOUT_MS / 1000) + ' 秒内没跑完（已停止搜索），'
          + '多半是灾难性回溯：请去掉嵌套量词（如 (a+)+）或改用更简单的表达式')
        : null;
      send('job:stream', { id, data: JSON.stringify({ done: true, matched, scanned, walked, ms: Date.now() - t0, error: slowHint }) });
    } catch (err) {
      /* 【任务必须自己收尾】walkDir 在根目录不存在/无权读取时会抛，
       * 原实现没有 catch/finally：job 永远留在 jobs 里，界面收不到 done，
       * 一直停在「正在搜索」。搜索根是用户选的目录，盘符拔出、网络盘
       * 断线、权限被改都能触发，不是理论路径。 */
      sendBatch();
      send('job:stream', { id, data: JSON.stringify({ done: true, matched, scanned, walked, error: err.message || String(err), ms: Date.now() - t0 }) });
    } finally {
      jobs.delete(id);
    }
  })().catch(() => { /* 收尾 send 在窗口关闭后会抛；任务已从 jobs 表删除，吞掉即可 */ });
  return { id };
});
};
