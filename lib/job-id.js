'use strict';
/* 后台任务 id 的归属判定（纯函数）。
 *
 * 【为什么单独抽出来】
 * 1. 渲染层有多个页面订阅同一个全局事件 `job:stream`，事件里只带 `{id, data}`。
 *    如果订阅者不校验 id 归属，就会读到**别的任务**的进度 —— 比如你正在压缩视频，
 *    另一个标签页恰好在算哈希，进度条就会跟着乱跳（v0.0.10 修过一次 kind 串扰）。
 * 2. 更严重的是「取消」：取消按钮要 kill 的是**自己那个**任务。
 *    以前 `if (!runJobId && d.id) runJobId = d.id` 会抓任意任务的 id，
 *    结果点取消杀掉的是别人。
 * 3. 抽成纯函数后，单元测试可以直接调真实现，而不是"复刻一份逻辑"——
 *    复刻的测试在源码改动后照样全绿，等于没测（这就是"假绿"）。
 *
 * 【id 命名约定】main.js 里所有后台任务都是 `<前缀><自增序号>`，
 * 前缀区分任务类型。新增任务时请在这里登记前缀，并在订阅端用 claimJobId。
 */

/* 各后台任务的 id 前缀 → 用途说明（与 main.js 的 `const id = '<前缀>' + (++jobSeq)` 对应） */
const JOB_PREFIXES = {
  scan: '磁盘空间分析',
  dirscan: '目录逐层统计',
  env: '开发环境下载',
  empty: '空目录清理',
  dedupe: '重复文件查找',
  job: '哈希计算',
  /* 文件分割 / 分片合并 / 加解密（v0.10.9 补登记）。
   * 这三条原来直接用文件路径当 progress id，既没登记任务表（任务指示器里看不到、
   * 也杀不掉），前缀也不在两张表里 —— 渲染层只能靠 `d.id === 文件路径` 认进度。
   * 登记后它们才能进任务指示器、被 job:kill 取消。 */
  split: '文件分割',
  merge: '分片合并',
  crypt: '文件加解密',
  /* 通用流式进程（exec:stream：持续 ping、traceroute 等）。
   * 早期这里复用了 'job'，导致持续 ping 在任务指示器里显示成"哈希计算"，
   * 分级也按哈希走（离页继续）。与 js/job-prefixes.js 必须逐字一致。 */
  exec: '进程流式输出',
  scanp: '端口扫描',
  speed: '网速测试',
  /* 【这两条的描述必须与 js/job-prefixes.js 逐字一致】
   * 曾经漂移过：这里写「文件下载」/「下载（通用下载器）」，
   * 那边写「文件下载（FFmpeg 安装包）」/「文件下载（通用下载器）」。
   * test-job-prefix-sync 当时只比对**键**、没比对**值**，所以一直没红。
   * 现在两边都以 js/job-prefixes.js 的更具体版本为准（那份给用户看，
   * 「文件下载（FFmpeg 安装包）」比「文件下载」更能说明是哪个任务）。 */
  dl: '文件下载（FFmpeg 安装包）',
  /* 通用下载器叫 dlg 而非 dl2：'dl' 是 'dl2' 的真前缀，id `dl2123` 会同时
   * 匹配 `^dl\d+$` 与 `^dl2\d+$`，导致同一个 id 归属两种任务类型。 */
  dlg: '文件下载（通用下载器）',
  avc: '音视频格式转换',
  prs: '视频压制',
  /* 视频裁剪（v0.5.0）。与 job-prefixes.js 必须逐字一致，
   * test-job-prefix-sync 会比对两张表。 */
  vtr: '视频裁剪',
  tgt: '目标体积压缩',
  qs: '全局文件快扫',
  cs: '文件内容搜索',
  tts: '文本朗读导出',
  /* 定时备份（v0.9.9）。任务在后台复制整棵目录树，用户切页后仍要能 kill。 */
  bak: '定时备份',
  usn: 'NTFS 索引扫描',
  lanscan: '局域网设备扫描',
  /* 目录搬家。前缀必须是「前缀 + 纯数字」，早期渲染层自己拼
   * 'dirmv-' + Date.now()（带连字符、且不在这两张表里）——
   * 于是 belongsTo 永远不匹配、test-job-prefix-sync 也覆盖不到。 */
  dirmv: '目录搬家'
};

/**
 * 判断某个 job id 是否属于指定前缀（即是否为本页面发起的任务）。
 * @param {string} id     事件里的 job id
 * @param {string} prefix 期望的前缀（如 'avc'）
 * @returns {boolean}
 */
function belongsTo(id, prefix) {
  if (typeof id !== 'string' || !id) return false;
  if (typeof prefix !== 'string' || !prefix) return false;
  // 必须"前缀 + 纯数字"，避免 avc 匹配到 avc1x 这类
  return new RegExp('^' + prefix + '\\d+$').test(id);
}

/**
 * 从事件流里认领属于自己的 job id：第一次遇到匹配前缀的 id 就记住它，
 * 之后只认这一个（避免同一页面并发多任务时串号）。
 *
 * @param {object} p
 * @param {string|null} p.current 当前已认领的 id（null 表示还没认领）
 * @param {string} p.incoming     本事件的 id
 * @param {string} p.prefix       本页面任务的 id 前缀
 * @returns {{id: string|null, claimed: boolean, belongs?: boolean}}
 *   id      = 认领后的 id（可能是原值、新认领、或 null 表示不认）
 *   claimed = 本次调用是否刚刚认领成功
 */
function claimJobId({ current, incoming, prefix }) {
  if (current) {
    // 已认领：只认这一个 id，别的一律忽略
    return { id: current, claimed: false, belongs: incoming === current };
  }
  if (!belongsTo(incoming, prefix)) {
    return { id: null, claimed: false, belongs: false };
  }
  return { id: incoming, claimed: true, belongs: true };
}

/* 便捷判断：事件是否应当被本页面处理（已认领时只认那一个，未认领时按前缀认领） */
function acceptsEvent({ current, incoming, prefix }) {
  if (current) return incoming === current;
  return belongsTo(incoming, prefix);
}

/**
 * 任务 id → 用户可读名称。
 * JOB.LIST 里多数任务没有自己的 label，指示器只能显示裸 id；
 * 用前缀表补一个通用名称，至少能让用户知道"这是视频压制还是哈希计算"。
 * @param {string} id
 * @returns {string}
 */
function labelFor(id) {
  const s = String(id || '');
  const m = /^([a-z]+)/i.exec(s);
  return (m && JOB_PREFIXES[m[1].toLowerCase()]) || '';
}

module.exports = { JOB_PREFIXES, belongsTo, claimJobId, acceptsEvent, labelFor };
