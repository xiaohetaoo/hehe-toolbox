'use strict';
/* 磁盘健康：把「能拿到什么」「拿不到什么」如实分开（纯逻辑）。
 *
 * 【为什么这个模块大部分代码在处理「拿不到」】
 * 磁盘健康数据在 Windows 上非常不可靠：
 *   - SATA 盘要经 storage 驱动，普通权限经常拿不到 SMART；
 *   - 某些厂商驱动（RAID 卡、NVMe 专用驱动）会拦截 IOCTL；
 *   - 笔记本的 USB 外置盘基本拿不到；
 *   - Windows 沙盒/无管理员权限时 Get-StorageReliabilityCounter 直接返回空。
 *
 * 实测（本机 NVMe SSD）：
 *   Get-PhysicalDisk              → 有（型号/介质/总线/健康状态）
 *   Get-StorageReliabilityCounter → **拿不到**（返回空）
 *   MSStorageDriver_FailurePredictStatus → 拿不到
 *   Win32_DiskDrive.Status        → 有（只有 "OK"/"Error" 这种粗粒度状态）
 *
 * 所以本模块的核心原则是：
 *   1. 拿不到的字段一律标为 null，**绝不填 0**；
 *   2. 绝不合成一个「健康度 95%」这样的数字 —— 那比不显示更糟，
 *      用户会拿它当决策依据；
 *   3. 界面上要和用户说清「本机取不到」，以及可能的原因。
 *
 * 只有一种情况可以给出「预测」：拿到 power-on hours + 官方的 wear 百分比，
 * 并且明确标注这是厂商上报值，不是我们算的。
 */

/* 每个字段的来源标记，界面据此决定显示数值还是「本机取不到」 */
const FIELD = {
  model: { label: '型号', reliable: true },
  mediaType: { label: '介质类型', reliable: true },
  busType: { label: '接口', reliable: true },
  size: { label: '容量', reliable: true },
  healthStatus: { label: '系统健康状态', reliable: true, note: 'Windows 给的粗粒度状态，不是 SMART' },
  temperature: { label: '温度', reliable: false },
  powerOnHours: { label: '通电时长', reliable: false },
  wear: { label: '已用寿命', reliable: false, note: '厂商上报的磨损百分比' },
  readErrors: { label: '读错误计数', reliable: false },
  writeErrors: { label: '写错误计数', reliable: false },
  startStop: { label: '启停次数', reliable: false },
};

/* 把采集到的数值字段归一：空串、纯空白、NaN、Infinity 都不是「读到了 0」，
 * 必须回到 null（界面显示「本机取不到」）。旧实现直接 Number(...)，
 * PowerShell 的 `''` 会变成 0、`'abc'`/Infinity 会留下非有限数：
 * 前者让 hasSmart 误判为「有数据」、温度显示 0°C；
 * 后者在 verdict 里输出「累计读写错误 Infinity 次」。 */
function numOrNull(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') {
    const s = v.trim();
    if (!s) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/**
 * 把「原始采集结果」整理成给界面用的结构。纯函数，便于测试各种
 * 「部分字段缺失」的组合。
 *
 * @param {object} raw
 * @param {Array} raw.disks 每个盘的原始字段（可能缺很多）
 * @param {boolean} raw.isAdmin
 * @returns {{disks:Array, limitations:string[], isAdmin:boolean}}
 */
function shape(raw) {
  const x = raw || /** @type {typeof raw} */ ({});
  /* 采集层是 PowerShell/JSON，坏数据可能是非数组、null 项。
   * 这里必须保持「不抛错、如实标空」：一行坏数据不能让整个磁盘页打不开。 */
  const rawDisks = Array.isArray(x.disks) ? x.disks : [];
  const disks = rawDisks.map((src, i) => {
    const d = (src && typeof src === 'object') ? src : {};
    const missing = [];
    const out = {
      index: i,
      model: d.model || null,
      mediaType: d.mediaType || null,
      busType: d.busType || null,
      size: numOrNull(d.size),
      healthStatus: d.healthStatus || null,
      operationalStatus: d.operationalStatus || null,
      /* 以下都可能为 null —— 界面上显示「本机取不到」而不是 0 */
      temperature: numOrNull(d.temperature),
      powerOnHours: numOrNull(d.powerOnHours),
      wear: numOrNull(d.wear),
      readErrors: numOrNull(d.readErrors),
      writeErrors: numOrNull(d.writeErrors),
      startStop: numOrNull(d.startStop),
      /** 厂商是否上报了健康原始数据 */
      hasSmart: false,
    };
    for (const k of ['temperature', 'powerOnHours', 'wear', 'readErrors', 'writeErrors', 'startStop']) {
      if (out[k] == null) missing.push(FIELD[k].label);
    }
    out.hasSmart = missing.length < 6;   // 至少拿到一部分才算有 SMART 数据
    out.missingFields = missing;
    out.verdict = verdictOf(out);
    return out;
  });

  /* 限制说明：告诉用户为什么有些字段是空的，而不是让他自己猜 */
  const limitations = [];
  if (!x.isAdmin) {
    limitations.push('当前不是管理员运行 —— 部分磁盘的健康数据需要提权才能读取。');
  }
  const noSmart = disks.filter((d) => !d.hasSmart);
  if (noSmart.length) {
    limitations.push(
      '有 ' + noSmart.length + ' 块盘读不到 SMART 明细（温度/通电时长/寿命）。' +
      '常见原因：SATA 盘需要特定驱动接口、厂商驱动拦截了读取、外置 USB 盘不支持，' +
      '或系统策略限制了普通权限访问。这不是程序出错，是本机确实取不到。');
  }
  if (!disks.length) {
    limitations.push('没有枚举到任何物理磁盘。若你能在「磁盘管理」里看到盘，可能是存储驱动异常。');
  }
  return { disks, limitations, isAdmin: !!x.isAdmin };
}

/**
 * 给单块盘一个诚实结论。**只在有依据时才说「可能有问题」**。
 * @param {object} d shape 后的单盘对象
 * @returns {{level:string, text:string}}
 */
function explicitBadVerdict(d, hs, op) {
  if (hs === 'warning' || hs === 'unhealthy') {
    return { level: 'bad', text: '系统报告该盘状态为「' + d.healthStatus + '」，建议尽快备份' };
  }
  if (op && op !== 'ok' && op !== 'healthy' && op !== 'unknown') {
    return { level: 'bad', text: '系统报告运行状态为「' + d.operationalStatus + '」，建议尽快备份' };
  }
  return null;
}

function hasSmartData(d) {
  return Number.isFinite(d.temperature) || Number.isFinite(d.powerOnHours)
    || Number.isFinite(d.wear) || Number.isFinite(d.readErrors)
    || Number.isFinite(d.writeErrors) || Number.isFinite(d.startStop);
}

function smartReadings(d) {
  const wear = Number.isFinite(d.wear) ? d.wear : null;
  const temp = Number.isFinite(d.temperature) ? d.temperature : null;
  const readErr = Number.isFinite(d.readErrors) ? d.readErrors : 0;
  const writeErr = Number.isFinite(d.writeErrors) ? d.writeErrors : 0;
  return { wear, temp, errs: readErr + writeErr };
}

function smartIssues(readings) {
  const issues = [];
  const { wear, temp, errs } = readings;
  if (wear != null && wear >= 80) issues.push('已用寿命 ' + wear + '%（接近上限）');
  else if (wear != null && wear >= 60) issues.push('已用寿命 ' + wear + '%（开始进入后半程）');
  if (temp != null && temp >= 70) issues.push('温度 ' + temp + '°C（偏高）');
  if (errs > 0) issues.push('累计读写错误 ' + errs + ' 次');
  return issues;
}

function verdictOf(d) {
  /* Unknown 不等于有问题：只有系统明确报了 Warning / Unhealthy 才判 bad。 */
  const hs = String(d.healthStatus || '').trim().toLowerCase();
  const op = String(d.operationalStatus || '').trim().toLowerCase();
  const bad = explicitBadVerdict(d, hs, op);
  if (bad) return bad;
  if (!hasSmartData(d)) {
    /* 只有系统状态：明确说明检测能力有限，不假装是健康评估。 */
    return {
      level: 'unknown',
      text: '系统状态正常。但本机读不到 SMART 明细，无法据此判断寿命 —— ' +
            '这不等于「没有问题」，只是「没有可用的数据」。',
    };
  }
  const readings = smartReadings(d);
  const issues = smartIssues(readings);
  if (issues.length) {
    return { level: 'warn', text: '系统状态正常，但注意到：' + issues.join('；') };
  }
  return {
    level: 'ok',
    text: '系统状态正常，SMART 读数未见异常' +
      (readings.wear != null ? '（已用寿命 ' + readings.wear + '%）' : ''),
  };
}

/**
 * 「还能用多久」—— 只有拿到厂商的 wear 百分比时才能给，且必须标注不确定性。
 * 拿不到就返回 null，**绝不估算**。
 *
 * @param {number|null} wear 已用寿命百分比（0-100）
 * @returns {{text:string, confidence:string, caveat?:string}|null}
 */
function estimateRemaining(wear) {
  /* 只接受数字或非空数字字符串。空串 `''`/纯空白是「没有数据」，
   * 旧实现 Number('')=0，会把它当成「全新盘」。布尔、数组、对象同理拒绝。 */
  if (typeof wear !== 'number' && typeof wear !== 'string') return null;
  const raw = String(wear).trim();
  if (!raw) return null;
  const w = Number(raw);
  if (!Number.isFinite(w)) return null;
  /* 【wear=0 是「全新盘」，不是「没有数据」】
   * 原实现 `if (w <= 0) return { text: '厂商未给出磨损数据' }`，但 0 正是
   * Get-StorageReliabilityCounter 对全新 SSD 上报的正常值 —— shape() 那边
   * 也把它当作有效 SMART 读数（hasSmart=true、missingFields 不含「已用寿命」、
   * verdict 会说「已用寿命 0%」）。同一块盘，一处说「拿到了 0% 磨损」，
   * 另一处说「厂商没给数据」，用户无从判断哪个是真的。
   * 只有负数才是异常数据，按「无法判断」处理。 */
  if (w < 0) return { text: '厂商上报的磨损数据异常（负数），无法据此判断', confidence: 'none' };
  /* 磨损速度是非线性的（前期快、后期也可能突变），所以只能说「大致」。
   * 用「剩余寿命比例」而不是「剩余天数」—— 我们不知道用户每天写多少。
   * 关键：**明确这是厂商口径的百分比，不是剩余时间**。 */
  const left = Math.max(0, 100 - w);
  let rough;
  /* 【w === 0 必须并进 else-if 链】
   * 原来是两个独立的 if：第一句把 rough 设成「全新状态」，
   * 紧接着的第二条 if/else 链又用 left 把它覆盖掉 —— 而 w===0 时 left=100，
   * 最后落到最后一个 else，输出「剩余寿命约 100%」。
   * 实测 estimateRemaining(0) 返回的就是「剩余寿命约 100%」，不是「全新状态」。
   * 两句话都在描述同一件事（磨损为 0），但用户看到的是后者，
   * 而"全新状态"这个更准确的判断根本没机会出现。 */
  if (w === 0) rough = '厂商上报磨损 0%，即全新状态';
  else if (left <= 0) rough = '已达厂商标定的寿命上限，随时可能失效';
  else if (left <= 10) rough = '剩余寿命已不足 10%，请尽快备份重要数据';
  else if (left <= 30) rough = '剩余寿命约 ' + left + '%，建议开始规划更换或迁移';
  else rough = '剩余寿命约 ' + left + '%';
  return {
    text: rough,
    confidence: 'low',
    caveat: '这是厂商上报的磨损百分比换算，不代表剩余时间 —— 实际失效时间还取决于写入量、温度与运气。',
  };
}

module.exports = { FIELD, shape, verdictOf, estimateRemaining };
