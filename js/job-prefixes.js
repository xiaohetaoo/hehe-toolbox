/* 后台任务 id 前缀表（渲染层版本）。
 *
 * 【为什么需要这个文件】
 * 主进程那边有 lib/job-id.js 里登记了所有前缀，并提供了 belongsTo / acceptsEvent。
 * 但渲染层受 contextIsolation 限制**无法 require** lib/，于是各工具只能各写各的：
 *   /^avc\d+$/, /^prs\d+$/, /^qs\d+$/, /^cs\d+$/, /^dl\d+$/, /^tgt/, /^tts/
 * 一旦主进程改了前缀（比如 avc → avc2），这些正则全部失配，
 * 而这条链路没有任何编译期检查 —— 只能靠运行时发现。
 *
 * 本文件把同一份前缀表放到渲染层，并提供一个统一判定函数。
 * scripts/test-job-prefix-sync.js 会校验它与 lib/job-id.js 是否一致，
 * 两边不同步时测试会直接失败（而不是等到用户那边进度条不动才暴露）。
 */
(function () {
  'use strict';

  /* 与 lib/job-id.js 的 JOB_PREFIXES 保持一一对应 */
  const JOB_PREFIXES = {
    scan: '磁盘空间分析',
    dirscan: '目录逐层统计',
    env: '开发环境下载',
    empty: '空目录清理',
    dedupe: '重复文件查找',
    job: '哈希计算',
    /* 文件分割 / 分片合并 / 加解密：与 lib/job-id.js 逐字一致。 */
    split: '文件分割',
    merge: '分片合并',
    crypt: '文件加解密',
    /* 通用流式进程（exec:stream）。与 lib/job-id.js 逐字一致。 */
    exec: '进程流式输出',
    scanp: '端口扫描',
    speed: '网速测试',
    dl: '文件下载（FFmpeg 安装包）',
    /* 通用下载器用 dlg 而不是 dl2。
     * 【为什么不能叫 dl2】belongsTo 用 `^前缀\d+$` 判断归属，而 'dl' 是 'dl2'
     * 的真前缀：任务 id `dl2123`（dlg 之前的写法是 dl2 + 123 = dl2123）
     * 会**同时**匹配 `^dl\d+$` 和 `^dl2\d+$`，于是同一个 id 归属两个任务类型。
     * 实测后果：FFmpeg 下载页的进度条会被通用下载器的进度驱动
     * （media.js 那边用的正是 /^dl\d+$/）。改成不等长前缀重叠的名字彻底避开。 */
    dlg: '文件下载（通用下载器）',
    avc: '音视频格式转换',
    prs: '视频压制',
    /* 视频裁剪（v0.5.0）。用 vtr 而不是 vt/tr：
     * 前缀之间必须**互不为真前缀**，否则同一个 id 会归属两类任务。
     * vtr 与现有全部前缀都没有这个关系。 */
    vtr: '视频裁剪',
    tgt: '目标体积压缩',
    qs: '全局文件快扫',
    cs: '文件内容搜索',
    tts: '文本朗读导出',
  /* 定时备份（v0.9.9）：后台复制整棵目录树，切页后仍要能 kill。 */
  bak: '定时备份',
    usn: 'NTFS 索引扫描',
    lanscan: '局域网设备扫描',
    /* 与 lib/job-id.js 同步。目录搬家的 id 由主进程生成（dirmv+序号），
     * 渲染层只把本次的 jobId 传给主进程并等它回传的同一个 id，
     * 不再自己拼带连字符的 id。 */
    dirmv: '目录搬家'
  };

  /**
   * 判断某个事件 id 是否属于指定前缀（形如 前缀+数字）。
   * @param {string} id
   * @param {string} prefix
   * @returns {boolean}
   */
  function belongsTo(id, prefix) {
    if (typeof id !== 'string' || !id) return false;
    if (typeof prefix !== 'string' || !prefix) return false;
    return new RegExp('^' + prefix + '\\d+$').test(id);
  }

  /**
   * 订阅过滤器的便捷写法：已认领时只认那一个 id，未认领时按前缀认领。
   * 用法（在 job:stream / job:progress 回调开头）：
   *     if (!jobFilter.accepts(d.id, runJobIdRef)) return;
   * 具体见各工具页面里的用法。
   */
  function accepts(current, incoming, prefix) {
    if (current) return incoming === current;
    return belongsTo(incoming, prefix);
  }

  /* 已退订订阅认领过的旧任务 id：旧进程的收尾事件晚到时不能再被新订阅认领。
   * 只保留最近 200 个，避免长会话无限增长。 */
  const retiredIds = new Set();
  function retire(id) {
    if (typeof id !== 'string' || !id) return;
    retiredIds.add(id);
    if (retiredIds.size > 200) retiredIds.delete(retiredIds.values().next().value);
  }

  /* ==================== subscribe：统一「认领一个 id」的订阅 ====================
   *
   * 【为什么要有它】
   * 渲染层有 20 多处订阅 job:stream，其中 6 处手写了同一个正则去判断归属：
   *   file-tools: /^qs\d+$/、/^cs\d+$/   media: /^dl\d+$/、/^avc\d+$/、/^prs\d+$/
   *   net-tools:   /^dlg\d+$/            target-size: /^tgt/、text-tools: /^tts/
   * 这些正则和 JOB_PREFIXES 是**两份独立的事实**：主进程改了前缀，正则不会跟着变，
   * 而这条链路没有编译期检查 —— 只能等用户那边进度条不动才发现。
   * 历史上已经踩过两次：
   *   · 测速页「先到先得」抢走别的任务的 id（只要 !speedId 就认领任意 id）；
   *   · 磁盘分析只按 kind 过滤，被别的标签页的进度刷成「已扫描 undefined 项」。
   *
   * subscribe(prefix, handler, opts) 把「怎么认领」收成一处：
   *   1) 注册 job:stream；
   *   2) 第一次遇到**匹配该前缀**的 id 才认领；
   *   3) 认领之后只接受这一个 id（其它任务的事件一律丢弃）；
   *   4) 返回 unsub；传 opts.onCleanup 时自动挂到页面销毁。
   *
   * 【两种匹配模式必须都支持 —— 这是真实差异，不是历史包袱】
   *   mode: 'strict'（默认）—— 前缀 + 纯数字（即 `^前缀\d+$`）
   *   mode: 'loose'          —— 只要以该前缀开头（即 `^前缀`）
   * target-size 与 text-tools 原本用的就是 loose：它们判完前缀后还会
   * 自己把 id 记进 seenId 严格比对，所以前缀那一步只要"像"就够。
   * 若统一改成 strict，一旦主进程的 id 形态不是「前缀+数字」（例如将来带横杠），
   * 这两处会静默失效。保留两种模式，行为与原实现逐字一致。
   *
   * @param {string} prefix 任务 id 前缀（见 JOB_PREFIXES）
   * @param {(data:any, claimedId:string)=>void} handler 只在已认领的事件上调用
   * @param {{mode?:'strict'|'loose', onCleanup?:boolean, claimId?:string, filter?:(d:any)=>boolean}} [opts]
   *   claimId：调用方已经知道自己的任务 id 时直接认领它，避免「先到先得」
   *   抢走同前缀的其它任务（例如两个窗口同时下载 FFmpeg）。
   *   filter：认领前先按事件自带的关联标记过滤（例如请求 token）；
   *   同前缀旧任务的收尾事件若先到，不加这一层会把 claimedId 锁死在旧 id 上。
   * @returns {function():void} 退订函数
   */
  function subscribe(prefix, handler, opts) {
    const loose = !!(opts && opts.mode === 'loose');
    let claimedId = null;

    const matches = (id) => {
      if (typeof id !== 'string' || !id) return false;
      if (typeof prefix !== 'string' || !prefix) return false;
      return loose ? id.startsWith(prefix) : belongsTo(id, prefix);
    };
    /* 预认领只能在确实匹配前缀时生效，防止调用方传错 id 把订阅锁死。 */
    if (opts && typeof opts.claimId === 'string' && matches(opts.claimId)) claimedId = opts.claimId;

    const unsub = window.api.on('job:stream', (d) => {
      if (!d || !d.id) return;
      /* 上一轮已退订任务（如被取消的转码/下载）残留的收尾事件必须先忽略，
       * 否则新订阅会把旧 id 锁成 claimedId，丢掉本轮全部进度。 */
      if (retiredIds.has(d.id) && !(opts && opts.claimId === d.id)) return;
      /* 关联标记过滤必须在认领之前：被过滤掉的旧任务事件不能占用 claimedId。 */
      if (opts && typeof opts.filter === 'function' && !opts.filter(d)) return;
      if (claimedId) {
        /* 主进程在任务号撞车时会把 dl<reqId> 改成 dl<reqId>.<n>
         * （见 ipc/media-ffmpeg.js 的 jobs.has(id) 分支）。调用方预认领的是
         * 原任务号，若这里只接受完全相等，撞车后的下载进度会全部被丢掉。
         * 只接受「原任务号 + '.' 后缀」这一种派生形态，不放开成任意前缀，
         * 避免误认领另一个同前缀任务。 */
        if (d.id !== claimedId && !d.id.startsWith(claimedId + '.')) return;
        claimedId = d.id;
      } else {
        if (!matches(d.id)) return;
        claimedId = d.id;
      }
      try { handler(d, claimedId); } catch (e) { /* 单条事件解析失败不能拖垮订阅 */ }
    });

    /* 【退订的两种语义必须分开】
     *   · 默认：退订即放弃对该 id 的认领 → retire(claimedId)，此后旧任务的晚到
     *     事件不能再被新订阅认领（7j：被取消的旧任务收尾 done 不能锁死新订阅）。
     *   · { retire: false }：只是暂时离开页面，任务仍在主进程跑、回来还要接着看
     *     （env-manager 的保活回页重绑同一任务）。这种退订不能拉黑 id，否则回页
     *     后该任务的全部进度事件都被拒收，进度条永久冻结在离页那一刻。
     * 调用方没传参数时保持原行为，7j 锁定的场景不受影响。 */
    const off = (unsubOpts) => {
      if (!unsubOpts || unsubOpts.retire !== false) retire(claimedId);
      try { unsub(); } catch (e) {}
    };
    if (opts && opts.onCleanup && window.App && typeof window.App.onCleanup === 'function') {
      window.App.onCleanup(off);
    }
    return off;
  }

  window.JobPrefix = { JOB_PREFIXES, belongsTo, accepts, subscribe };
})();
