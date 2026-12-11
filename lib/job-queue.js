'use strict';
/* 任务队列的元数据与分级策略。
 *
 * ============ 解决什么 ============
 * 长任务（视频压制、批量 OCR、大备份）跑的时候，页面被锁死，用户什么都
 * 干不了。更糟的是：切走页面就**杀掉任务**（R16 起的统一做法）——
 * 一个跑了 20 分钟的压制，因为想去看一眼别的工具就白跑了。
 *
 * ============ 分级策略（为什么不统一）============
 * 「离页即杀」与「后台续跑」不能对所有任务同时生效：
 *   · 秒级任务（Ping、内容搜索）杀了重跑成本低；留着反而占资源、
 *     而且用户在别的页面根本想不起来它还在跑。
 *   · 分钟级以上的任务（压缩、OCR、备份）重跑成本高，用户的预期是
 *     「我点了开始，它就该跑完」。
 * 所以本模块给每个任务定一个 tier，由调用方按 tier 决定离页行为。
 *
 * ============ 只做纯逻辑 ============
 * 不碰 IPC、不碰 DOM。主进程用它判"这个任务算哪一级"，
 * 渲染层用它决定"任务指示器上怎么显示"。
 */

(function (root, factory) {
  const API = factory();
  if (typeof module === 'object' && module.exports) module.exports = API;
  else {
    /** @type {any} */
    const g = root;
    g.JobQueue = API;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  /* 【三档】名字要能直接说明离页行为，避免调用方还要查表：
   *   kill   —— 离开页面就杀（秒级任务）
   *   bg     —— 后台继续，出现在任务指示器里（分钟级）
   *   long   —— 后台继续，且显著提示可取消（小时级）
   *
   * 分界依据是**重跑成本**，不是绝对时长：
   * 一个 30 秒但要点五次配置的任务，比一个 2 分钟全自动的任务更该续跑。 */
  const TIERS = {
    kill: {
      id: 'kill',
      leavesPage: 'kill',      // 离页即杀
      showInIndicator: false,  // 不占指示器
      descZh: '离开页面即停止',
      descEn: 'Stops when you leave the page',
    },
    bg: {
      id: 'bg',
      leavesPage: 'continue',
      showInIndicator: true,
      descZh: '离开页面后继续，可在任务列表查看',
      descEn: 'Keeps running after you leave; see the task list',
    },
    long: {
      id: 'long',
      leavesPage: 'continue',
      showInIndicator: true,
      descZh: '后台长时间运行，可随时取消',
      descEn: 'Runs in the background; cancel any time',
    },
  };

  /** 已登记的任务前缀 → 分级。未知前缀按 kill 处理（保守）。 */
  /* 【这张表必须覆盖 js/job-prefixes.js 里登记的每一个前缀】
   * 没覆盖的前缀会退化成 kill —— 也就是"离开页面就杀掉"。
   * 实测曾经漏了 10 个（job/dedupe/dirscan/empty/usn/dirmv/env/tts/lanscan/scanp），
   * 后果是一个跑了十几分钟的哈希计算、一次跨盘搬家、一次全盘 NTFS 扫描，
   * 用户只是去别的页面看一眼就被杀了，而界面上没有任何说明。
   * 本轮的覆盖由 scripts/test-job-tier-coverage.js 守着：新增前缀忘了分级会直接红。
   *
   * 表里另外那些（img/wm/ocr/hash/split/merge/zip/rec/ping/trace/net/port）
   * 当前在主进程里找不到对应的 id 构造，属历史预留。保留它们不产生行为差异
   * （没有任务会产出这些 id），删掉又可能误伤以后补上的任务，所以留着。 */
  const PREFIX_TIER = {
    /* 秒级：重跑成本低 */
    ping: 'kill', trace: 'kill', qs: 'kill', cs: 'kill', scan: 'kill',
    net: 'kill', speed: 'kill', port: 'kill',
    /* 局域网扫描 / 端口扫描：几十秒，重跑一次比留着更符合预期 */
    lanscan: 'kill', scanp: 'kill',
    /* 通用流式进程（持续 ping / traceroute）：跟着页面走才对，
     * 用户在别的页面看不到它，也不会有"它还在跑"的预期 */
    exec: 'kill',
    /* 分钟级：重跑成本高 */
    img: 'bg', wm: 'bg', ocr: 'bg', bak: 'bg', dl: 'bg', dlg: 'bg',
    hash: 'bg', split: 'bg', merge: 'bg', zip: 'bg',
    /* 文件加解密：整文件流式读写，中途打断等于白跑（临时文件要清掉重来） */
    crypt: 'bg',
    /* 下面几条是补上的覆盖：都是"要重扫一遍才知道结果"的任务 */
    job: 'bg',        // 哈希计算（大文件要读到尾）
    dedupe: 'bg',     // 重复文件查找（扫全目录）
    dirscan: 'bg',    // 目录逐层统计
    empty: 'bg',      // 空目录清理
    tts: 'bg',        // 文本朗读导出
    /* 小时级：中途打断等于白跑 */
    avc: 'long', prs: 'long', vtr: 'long', rec: 'long',
    tgt: 'long',
    usn: 'long',      // NTFS 索引扫描（全盘）
    dirmv: 'long',    // 目录搬家（跨盘复制整棵树）
    env: 'long',      // 开发环境下载（几百 MB）
  };

  /**
   * 判断一个任务 id 属于哪一级。
   * @param {string} jobId 形如 'prs123' / 'bak42'
   * @returns {'kill'|'bg'|'long'}
   */
  function tierOf(jobId) {
    const id = String(jobId || '');
    /* 前缀可能带点分后缀（dl123.1），取首个非数字段 */
    const m = /^([a-z]+)/i.exec(id);
    const prefix = m ? m[1].toLowerCase() : '';
    return PREFIX_TIER[prefix] || 'kill';
  }

  /** 该任务离开页面时是否继续跑 */
  function continuesOnLeave(jobId) {
    const t = TIERS[tierOf(jobId)];
    return !!(t && t.leavesPage === 'continue');
  }

  /** 该任务是否应该出现在全局任务指示器里 */
  function showsInIndicator(jobId) {
    const t = TIERS[tierOf(jobId)];
    return !!(t && t.showInIndicator);
  }

  /**
   * 把一批运行中的任务整理成指示器要显示的数据。
   * @param {Array<{id:string, label?:string, startedAt?:number, progress?:number}>} running
   * @param {number} [now]
   * @returns {{count:number, items:Array, summary:string}}
   */
  function summarize(running, now) {
    const t = typeof now === 'number' ? now : Date.now();
    const list = (Array.isArray(running) ? running : [])
      .filter((j) => j && typeof j.id === 'string' && showsInIndicator(j.id));
    const items = list.map((j) => ({
      id: j.id,
      label: String(j.label || ''),
      tier: tierOf(j.id),
      /* 已运行秒数：用户最关心"它还要多久"，而这个只能从"已经跑了多久"估 */
      elapsedSec: j.startedAt ? Math.max(0, Math.round((t - j.startedAt) / 1000)) : 0,
      progress: typeof j.progress === 'number' ? Math.max(0, Math.min(100, j.progress)) : null,
    }));
    /* 【摘要要说人话】"2 个任务进行中"比"jobs: 2"有用；
     * 单个任务时直接说它在干什么，省得用户点开看。 */
    let summary = '';
    if (items.length === 1) {
      summary = items[0].label ? items[0].label + '（进行中）' : '1 个任务进行中';
    } else if (items.length > 1) {
      summary = items.length + ' 个任务进行中';
    }
    return { count: items.length, items, summary };
  }

  /** 格式化已运行时长：< 60s 显示秒，否则分钟。
   *  @param {number} sec
   *  @param {'zh'|'en'} [lang] 缺省中文（node/日志侧沿用原样） */
  function fmtElapsed(sec, lang) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    const en = lang === 'en';
    if (s < 60) return en ? s + 's' : s + ' 秒';
    const m = Math.floor(s / 60);
    if (m < 60) return en ? m + ' min' : m + ' 分钟';
    return en
      ? Math.floor(m / 60) + ' h ' + (m % 60) + ' min'
      : Math.floor(m / 60) + ' 小时 ' + (m % 60) + ' 分';
  }

  return {
    TIERS, PREFIX_TIER, tierOf, continuesOnLeave, showsInIndicator,
    summarize, fmtElapsed,
  };
});
