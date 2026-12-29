interface MoveRequest {
  src?: unknown;
  dst?: unknown;
  srcExists?: boolean;
  srcIsDir?: boolean;
  srcIsLink?: boolean;
  srcIsRoot?: boolean;
  srcIsCritical?: boolean;
  srcProtectedReason?: unknown;
  srcProtectedKind?: unknown;
  dstProtected?: boolean;
  dstProtectedReason?: unknown;
  dstExists?: boolean;
  needBytes?: unknown;
  freeBytes?: unknown;
  lockedPaths?: unknown[];
  allowSameVolume?: boolean;
  bakExists?: boolean;
  bakPath?: unknown;
  [key: string]: unknown;
}

interface MoveDecision {
  ok: boolean;
  code: string | null;
  reason: string;
  advice: string;
  freeBytesUnknown?: boolean;
  needBytesUnknown?: boolean;
}

interface SpaceResult {
  ok?: boolean;
  code?: string;
  reason?: string;
  advice?: string;
  needBytesUnknown?: boolean;
  freeBytesUnknown?: boolean;
}

'use strict';
/* 目录搬家（建链接替身）的**纯逻辑**部分：校验与状态机定义。
 *
 * 真正的 IO 在主进程里做，这里只放「能单测的判据」，因为搬家一旦出错
 * 就是数据事故，必须能在没有真实磁盘的情况下把这些规则测透。
 *
 * 【为什么是「复制 → 校验 → 改名 → 建链接 → 验链接 → 保留备份」这个顺序】
 * 每一步都为「失败时能原地回退」服务：
 *   1. 复制到目标（源不动）—— 失败：删掉拷了一半的目标副本，源完好
 *   2. 逐文件校验（大小 + 完整哈希）—— 失败：同上，源完好
 *   3. 源改名为 .bak —— 此时源已不在原名，但数据都在 .bak 里
 *   4. 在原位置建目录联接 —— 失败：**立刻把 .bak 改回原名**（关键回退）
 *   5. 验证链接可读（真的能读到里面的文件）—— 失败：拆链接 + 回退改名
 *   6. 保留 .bak，保护校验后仍通过旧句柄写入的数据；用户核对后手动删除
 *
 * 第 3~5 步之间是唯一的「危险窗口」：源已改名、链接还没建成，
 * 此时原路径下什么都没有，用户双击会落空。所以 4、5 两步的任何失败
 * 都必须无条件先恢复源目录名，再报错。这条规则由 rollbackPlan() 表达，
 * 主进程必须按它执行。
 */

import path = require('path');
/* 【为什么这里敢直接依赖 path-guard】
 * 目标闸门必须是「默认就生效」的：调用方忘了传 dstProtected，
 * 搬家就会把整棵树写进系统目录。所以没传时由本模块自己算一遍，
 * 传了就用调用方的结论（main.js 两阶段都传）。path-guard 只依赖 path/fs，不会绕回来。 */
import pathGuard = require('./path-guard');

/** 搬家被拒绝的原因（每一条都要能在界面上讲清「为什么不行」）。 */
const REJECT = {
  SRC_MISSING: '源目录不存在',
  SRC_NOT_DIR: '源路径不是目录',
  SRC_IS_LINK: '源本身已经是链接，无法再搬一次',
  SRC_IS_ROOT: '源是盘符根目录，不能搬',
  SRC_CRITICAL: '源目录位于系统关键目录内，拒绝操作',
  DST_PROTECTED: '目标位置位于受保护的目录内，拒绝操作',
  /* 【网络位置必须提前拦，不能等到建链接时才发现】
   * 搬家的收尾动作是在**原位置**建目录联接（junction），而 Windows 的
   * junction 只能指向本地卷 —— 指向 UNC 路径根本建不出来。
   * 早期没有这条判据，于是「搬到 \\nas\share」会一路走完：
   * 完整复制一遍（可能几十分钟）、校验通过、源目录改名成 .hehe-bak、
   * **然后建链接失败** → 回退。用户白等一场，而且这一步的回退是
   * 数据风险最集中的窗口（源已改名、链接还没建）。
   * 早失败、零代价，并说清该怎么做。 */
  DST_UNC: '不能搬到网络位置（UNC 路径）：搬家会在原位置创建目录联接，' +
    '而 Windows 的联接只能指向本地磁盘',
  DST_SAME: '目标与源是同一个路径',
  DST_INSIDE_SRC: '目标在源目录内部（会无限递归）',
  SRC_INSIDE_DST: '源在目标目录内部，会破坏目录结构',
  SAME_VOLUME: '源与目标在同一个卷 —— 同卷不需要复制，直接移动或改路径即可',
  DST_EXISTS: '目标位置已存在同名项',
  NO_SPACE: '目标盘剩余空间不足',
  LOCKED: '源目录内有文件正被进程占用',
  BAK_LEFTOVER: '上次搬家残留了备份（.hehe-bak），必须先处理掉才能再搬',
};

/**
 * 校验搬家请求（纯逻辑，不做 IO）。
 * @param {object} p
 * @param {string} p.src 源目录
 * @param {string} p.dst 目标目录（搬运后的完整落点）
 * @param {boolean} p.srcExists 源路径是否存在（调用方已 stat 过；少了它会漏判 SRC_MISSING）
 * @param {boolean} p.srcIsDir 源是否为目录
 * @param {boolean} p.srcIsLink
 * @param {boolean} p.srcIsRoot
 * @param {boolean} p.srcIsCritical
 * @param {string} [p.srcProtectedReason] 源受保护的具体原因（会拼进 SRC_CRITICAL 的 reason）
 * @param {string} [p.srcProtectedKind] 源受保护的类型（OWN_HOME / OTHER_HOME / SYSTEM / VOLUME_ROOT，用于给不同建议）
 * @param {boolean} [p.dstProtected] 目标路径是否落在受保护目录内（系统目录/盘符根/别人的家目录）
 * @param {string} [p.dstProtectedReason] 目标受保护的具体原因（用于提示文案）
 * @param {boolean} p.dstExists
 * @param {number} p.needBytes 需要复制的字节数
 * @param {number} p.freeBytes 目标盘剩余字节
 * @param {string[]} p.lockedPaths 被占用的文件（可空）
 * @param {boolean} [p.allowSameVolume] 允许同卷（默认不允许）
 * @param {boolean} [p.bakExists] 备份路径（src + '.hehe-bak'）是否已存在
 * @param {string} [p.bakPath] 备份路径（仅用于把完整路径写进提示）
 * @returns {{ok:boolean, code:string|null, reason:string, advice:string, freeBytesUnknown?:boolean, needBytesUnknown?:boolean}}
 */
function sourceReject(x: MoveRequest, src: string): MoveDecision | null {
  if (!src || !x.srcExists) return fail('SRC_MISSING');
  if (!x.srcIsDir) return fail('SRC_NOT_DIR');
  if (x.srcIsLink) return fail('SRC_IS_LINK');
  if (x.srcIsRoot) return fail('SRC_IS_ROOT');
  if (!x.srcIsCritical) return null;
  const kind = String(x.srcProtectedKind || '');
  const advice = kind === 'OWN_HOME'
    ? '这是你整个用户目录，别搬它本身；请选中它下面的具体子文件夹（例如 Documents 里的那个目录）。'
    : (kind === 'OTHER_HOME'
      ? '这是另一个用户的目录。请改选你自己目录下的文件夹。'
      : '请换一个你自己的目录作为源（不要用系统目录、盘符根或别人的用户目录）。');
  return {
    ok: false, code: 'SRC_CRITICAL',
    reason: REJECT.SRC_CRITICAL + (x.srcProtectedReason ? '：' + x.srcProtectedReason : ''),
    advice,
  };
}

function leftoverReject(x: MoveRequest): MoveDecision | null {
  if (!x.bakExists) return null;
  return {
    ok: false, code: 'BAK_LEFTOVER',
    reason: REJECT.BAK_LEFTOVER + (x.bakPath ? '：' + x.bakPath : ''),
    advice: '请确认那份备份里是不是你还需要的数据：需要就改名保留，' +
      '确认无用再手动删除，然后重新校验。' +
      '（工具不会自动删它 —— 那是你的数据，删错无法恢复。）',
  };
}

function dstPathReject(x: MoveRequest, src: string, dst: string): MoveDecision | null {
  if (!dst) return fail('DST_SAME');
  if (isUncPath(x.dst)) {
    return {
      ok: false, code: 'DST_UNC',
      reason: REJECT.DST_UNC,
      advice: '请先搬到本机另一块盘，再用系统的「网络共享」功能把那个目录发布出去。',
    };
  }
  if (src === dst) return fail('DST_SAME');
  if (isInside(dst, src)) return fail('DST_INSIDE_SRC');
  if (isInside(src, dst)) return fail('SRC_INSIDE_DST');
  const dstProtected = (typeof x.dstProtected === 'boolean')
    ? x.dstProtected
    : pathGuard.isProtectedForModify(dst).protected;
  const dstProtectedReason = x.dstProtectedReason
    || (dstProtected ? pathGuard.isProtectedForModify(dst).reason : '');
  if (dstProtected) {
    return {
      ok: false, code: 'DST_PROTECTED',
      reason: REJECT.DST_PROTECTED + (dstProtectedReason ? '：' + dstProtectedReason : ''),
      advice: '把「新位置」换到你自己盘里的一个目录（例如 D: 下新建的文件夹），' +
        '不要指向系统目录或盘符根。',
    };
  }
  if (x.dstExists) return fail('DST_EXISTS');
  if (!x.allowSameVolume && sameVol(src, dst)) return fail('SAME_VOLUME');
  return null;
}

function spaceReject(x: MoveRequest): SpaceResult {
  const needRaw = x.needBytes;
  if (needRaw != null && (!Number.isFinite(Number(needRaw)) || Number(needRaw) < 0)) {
    return {
      ok: false, code: 'NEED_SIZE_INVALID',
      reason: '待搬体积不合法：' + String(needRaw),
      advice: '重新选择源目录后再试；若反复出现，先用「目录搬家」页面的重新统计。',
    };
  }
  const need = Number(needRaw) || 0;
  const needBytesUnknown = needRaw == null;
  const free = (x.freeBytes == null) ? NaN : Number(x.freeBytes);
  const freeBytesUnknown = !Number.isFinite(free);
  const margin = Math.max(64 * 1024 * 1024, Math.round(need * 0.05));
  if (!needBytesUnknown && Number.isFinite(free) && need + margin > free) {
    return {
      ok: false, code: 'NO_SPACE',
      reason: REJECT.NO_SPACE + '：需要 ' + fmtGB(need + margin) + '，剩余 ' + fmtGB(free),
      advice: '换个盘符，或先清理目标盘空间。',
    };
  }
  return { needBytesUnknown, freeBytesUnknown };
}

function lockedReject(x: MoveRequest): MoveDecision | null {
  const locked = Array.isArray(x.lockedPaths) ? x.lockedPaths.filter(Boolean) : [];
  if (!locked.length) return null;
  return {
    ok: false, code: 'LOCKED',
    reason: '源目录内有 ' + locked.length + ' 个进程正占用着其中的文件',
    advice: '先关闭占用它们的程序再重试。想知道具体是哪个文件、被谁占用，' +
      '用「文件占用解锁」工具选择这个目录查询（Restart Manager 只能批量给出进程，' +
      '精确到文件需要那一步）。',
  };
}

function validateMove(p?: unknown): MoveDecision {
  const x: MoveRequest = (p && typeof p === 'object' ? p : {}) as MoveRequest;
  const src = normWin(x.src);
  const dst = normWin(x.dst);
  const early = sourceReject(x, src) || leftoverReject(x) || dstPathReject(x, src, dst);
  if (early) return early;
  const space = spaceReject(x);
  if (space.ok === false) return { ok: false, code: space.code || '', reason: space.reason || '', advice: space.advice || '' };
  const locked = lockedReject(x);
  if (locked) return locked;
  return { ok: true, code: null, reason: '', advice: '', freeBytesUnknown: space.freeBytesUnknown, needBytesUnknown: space.needBytesUnknown };
}

function fail(code: string): MoveDecision {
  return { ok: false, code, reason: (REJECT as Record<string, string>)[code] || code, advice: '' };
}

/**
 * 是否是 UNC 路径（\\server\share、\\?\UNC\server\share 及正斜杠写法）。
 *
 * 【必须用原始字符串判断】
 * normWin 会把连续反斜杠折叠掉，而 UNC 的识别标志正是开头那两个 ——
 * 归一之后就再也看不出来了。所以这个函数只接受调用方传进来的**原始**值，
 * 内部自己 trim（用户从资源管理器复制粘贴常带首尾空格）。
 *
 * @param {any} p
 * @returns {boolean}
 */
function isUncPath(p: unknown): boolean {
  const s = String(p == null ? '' : p).trim().replace(/\//g, '\\');
  if (!s.startsWith('\\\\')) return false;
  /* 排除「本地路径里的一个转义反斜杠」这类误判：真正的 UNC 至少是
   * \\server（两段），\\?\ 是本机的长路径前缀（其下 \\?\UNC\... 才算远程）。
   * \\?\C:\... 是**本地**盘，不能拒。 */
  const low = s.toLowerCase();
  if (low.startsWith('\\\\?\\unc\\')) return true;   // \\?\UNC\server\share
  if (low.startsWith('\\\\?\\')) return false;       // \\?\C:\... 本地长路径
  if (low.startsWith('\\\\.\\')) return false;       // \\.\C: 设备本地路径
  // \\server\share：去掉开头两个反斜杠后还应剩 ≥2 段
  const rest = s.slice(2);
  return rest.length > 0 && rest.includes('\\') && /^[a-z0-9_$.\-\u4e00-\u9fa5]+\\/i.test(rest);
}

/** Windows 路径归一：反斜杠、去尾部分隔符、小写（仅用于比较）。 */
function normWin(p: unknown): string {
  let s = String(p == null ? '' : p).trim();
  if (!s) return '';
  s = s.replace(/\//g, '\\');
  // 去掉末尾多余的分隔符（但保留盘符根本身 C:\）
  s = s.replace(/\\{2,}/g, '\\');
  if (s.length > 3 && s.endsWith('\\')) s = s.slice(0, -1);
  return s.toLowerCase();
}

/** b 是否在 a 之内（a 为父）。只做字符串前缀判断，避免引入真实路径解析。 */
function isInside(child: unknown, parent: unknown): boolean {
  const c = normWin(child), p = normWin(parent);
  if (!c || !p) return false;
  // 保证父以分隔符结尾再比较，防止 C:\AB 被当成 C:\A 的子目录
  const withSep = p.endsWith('\\') ? p : p + '\\';
  return c.startsWith(withSep);
}

/** 盘符根（小写，如 "c:\\"）。 */
function volOf(p: unknown): string {
  const s = normWin(p);
  const m = /^([a-z]):/.exec(s);
  return m ? m[1] + ':\\' : '';
}

function sameVol(a: unknown, b: unknown): boolean {
  const va = volOf(a), vb = volOf(b);
  return !!va && va === vb;
}

function fmtGB(n: number): string {
  return (Math.round(n / 1024 / 1024 / 102.4) / 10) + ' GB';
}

/**
 * 描述搬家的每一步（供界面「逐步显示」用，而不是一个转圈）。
 * 返回的是**计划**，不是结果；主进程按顺序执行并回报每步状态。
 */
function movePlan(src: unknown, dst: unknown): { id: string; label: string; detail: string }[] {
  return [
    { id: 'check', label: '校验源与目标', detail: '检查占用、同名、空间、同卷' },
    { id: 'copy', label: '复制到新位置', detail: '源目录保持原样，失败可直接放弃' },
    { id: 'verify', label: '逐文件校验', detail: '每个文件核对大小与完整 SHA-256' },
    { id: 'rename', label: '源目录改名为 .bak', detail: '此时原位置暂时为空' },
    { id: 'link', label: '在原位置建目录联接', detail: '失败会立刻把 .bak 改回原名' },
    { id: 'linkcheck', label: '验证链接可读', detail: '真的读一遍里面的文件' },
    { id: 'dropbak', label: '保留源备份', detail: '核对数据后手动删除备份，才能释放源盘空间' },
  ];
}

/**
 * 失败时的回退动作：**按当前进行到哪一步**决定怎么退。
 * 主进程必须严格按返回值执行，不许自己临时发挥。
 * @param {string} stepId 已经完成的最后一步
 * @param {object} ctx {bakPath, srcPath, linkPath, dstPath}
 * @returns {{actions:string[], note:string}}
 */
function rollbackPlan(stepId: unknown, ctx?: unknown): { actions: string[]; note: string } {
  const c: { dstPath?: unknown } = (ctx && typeof ctx === 'object' ? ctx : {}) as { dstPath?: unknown };
  switch (stepId) {
    case 'check':
      return { actions: [], note: '还没动数据，无需回退' };

    case 'copy':
    case 'verify':
      /* 只拷了目标副本，源完好：删掉副本即可 */
      return { actions: ['remove-dst'], note: '删除复制了一半的目标副本，源目录完好' };

    case 'rename':
      /* 源已改名成 .bak，还没建链接：原位置是空的，必须把名字改回去 */
      return { actions: ['rename-bak-back'], note: '把 .bak 改回原名（原路径立即恢复）' };

    case 'link':
      /* 最危险的中间态：可能已建了坏链接。先拆链接，再把 .bak 改回原名 */
      return {
        actions: ['remove-link', 'rename-bak-back'],
        note: '删除未建成的链接，再把 .bak 改回原名；数据一直在 .bak 里，没有丢失',
      };

    case 'linkcheck':
      return {
        actions: ['remove-link', 'rename-bak-back'],
        note: '链接不可用：拆掉链接并把 .bak 改回原名',
      };

    case 'dropbak':
      /* 切换已完成；源备份仍保留，不能自动删除。 */
      return {
        actions: [],
        note: '源备份已保留；新位置（' + (c.dstPath || '目标目录') + '）可通过原路径访问，请核对后手动清理备份',
      };

    default:
      return { actions: [], note: '未知步骤，请人工检查' };
  }
}

module.exports = {
  /* isUncPath 导出给测试用：UNC 判据必须用**原始字符串**（normWin 会把开头的
   * 两个反斜杠折叠掉），这条约束很难从 validateMove 的黑盒行为上验透，
   * 测试需要直接跑真实现。 */
  REJECT, validateMove, normWin, isInside, volOf, sameVol, movePlan, rollbackPlan, isUncPath,
};
