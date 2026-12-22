'use strict';
/* 本应用临时产物的**唯一**命名来源。
 *
 * ============ 为什么必须有这个模块 ============
 * 临时产物前缀原来散落在十几处代码里（hehe-snip-、hehe-ffmpeg-、hehe-7zx-、
 * .hehe-bak、hehe-tgt-、hehe-uniq-、.hehe-w-、hehe-rec-、hehe-update-…）。
 * 而「哪些临时文件属于我们自己」由 main.js 的 OWN_TEMP_PATTERNS 用**手写正则**
 * 描述 —— 两处是独立的事实，只能靠人肉保持同步。
 *
 * 真实事故：`.hehe-7zx-*` 暂存目录带**前导点**，而清理白名单里的正则
 * 写的是 `^hehe-7zx-`（不带点）。于是那个目录永远匹配不上白名单，
 * 一旦 7z 解压中途崩溃，它就永久残留在用户目录里，而「清理临时文件」
 * 功能扫不到它。表现是"用户目录里有个莫名奇妙的隐藏文件夹，删了又出现"。
 *
 * 现在的约束是：**先在这里定义生成函数，再由生成函数反推出白名单正则**。
 * scripts/test-temp-names.js 会逐条校验：每个生成函数产出的名字
 * 都必须被 OWN_TEMP_PATTERNS 命中 —— 新增一种产物却忘了登记时，
 * 测试立刻红，而不是等用户磁盘里堆满垃圾。
 *
 * ============ 设计取舍 ============
 * · 生成函数都要能注入"时间/随机源"，这样测试可以造出确定的样例名，
 *   而且能顺便验证"同一毫秒内两次调用不会撞名"（撞名在这里是真事故：
 *   两次截图写出同一个 PNG 路径，第一张会被覆盖）。
 * · 不引入 path 依赖之外的东西：这个模块要能被 main.js（node）与
 *   测试直接 require，不依赖 Electron（app.getPath 由调用方传 tempDir 进来）。
 */

const path = require('path');
const crypto = require('crypto');

/* ============ 前缀常量 ============
 * 改这里就等于改全项目的临时产物命名。注意带前导点的几个：
 * 它们在用户目录里是隐藏文件，正则里必须写成 `\.?前缀`（点可有可无），
 * 否则老版本留下的无点文件会漏在白名单外。 */
const PREFIX = {
  SNIP: 'hehe-snip-',          // 截图临时 PNG
  FFMPEG_ZIP: 'hehe-ffmpeg-',  // FFmpeg 安装包下载
  FFMPEG_WIN: 'hehe-ffmpeg-win', // FFmpeg 解压产物（.gz 形态）
  REC_SEG: 'hehe-rec-',        // 录制分段目录
  TGT: 'hehe-tgt-',            // 目标体积压缩暂存目录
  UNIQ: 'hehe-uniq-',          // 通用解压暂存目录
  SEVEN: '.hehe-7zx-',         // 7z 解压暂存目录（**带前导点**）
  WRITE_TMP: '.hehe-w-',       // 原子写入临时文件（**带前导点**）
  WRITE_BAK: '.hehe-bak-',     // 原子写入的替换备份（**带前导点**）
  DIRMOVE_BAK: '.hehe-bak',    // 目录搬家的备份后缀（无分隔符，接在原路径后）
  UPDATE_LOG: 'hehe-update-',  // 升级脚本日志
  ROLLBACK_LOG: 'hehe-rollback-', // 回滚脚本日志
  PART: '.part-',              // 下载中断的残留后缀（接在目标名后）
  CRYPT: '.hehe-crypt-',       // 加解密临时文件
  RENAME_TMP: '.hehe-ren-',    // 批量重命名两阶段的暂存名（**带前导点**，在用户文件目录）
  TX_TMP: '.hehe-tx-',         // 事务重命名引擎 lib/fs-tx.js 的暂存名（同样在用户文件目录）
};

/** 时间戳 + 随机后缀，保证同一毫秒内多次调用不撞名。
 *  【为什么不是纯 Date.now()】截图/下载/解压都可能在同一毫秒内发生两次，
 *  纯时间戳会撞名，后写的覆盖先写的。历史上截图就踩过这个。 */
function stamp(opts) {
  const now = (opts && typeof opts.now === 'number') ? opts.now : Date.now();
  const hex = (opts && typeof opts.hex === 'string') ? opts.hex
    : crypto.randomBytes(3).toString('hex');
  return now + '-' + hex;
}

/* ============ 生成函数 ============
 * 每个函数都接受 opts：{ tempDir, now, hex }，便于测试造确定样例。
 * 不传 tempDir 时返回**文件名**（不带目录）—— 调用方自己拼路径。
 */

/** 截图临时 PNG。目录由调用方给（main.js 用 app.getPath('temp')）。 */
function snipTmp(opts) {
  const name = PREFIX.SNIP + stamp(opts) + '.png';
  return (opts && opts.tempDir) ? path.join(opts.tempDir, name) : name;
}

/** FFmpeg 安装包下载到本地的 zip。 */
function ffmpegZip(opts) {
  /* 【也必须带随机后缀】模块顶部的契约是「所有生成函数同一毫秒内两次调用
   * 都不撞名」，但这两处原先只用 Date.now()：测试 10c 只覆盖了 snipTmp，
   * 于是 ffmpegZip / recSegDir 悄悄成了两个例外。撞名的后果不是"少个文件"，
   * 而是第二个任务写进第一个任务的半成品目录/安装包。 */
  const name = PREFIX.FFMPEG_ZIP + stamp(opts) + '.zip';
  return (opts && opts.tempDir) ? path.join(opts.tempDir, name) : name;
}

/** 录制分段目录。 */
function recSegDir(opts) {
  /* 同 ffmpegZip：录制会话是串行的，但"上一次异常退出保留的分段目录"+
   * 立刻重录仍可能落在同一毫秒，撞名会把新分段写进旧目录。 */
  const name = PREFIX.REC_SEG + stamp(opts);
  return (opts && opts.tempDir) ? path.join(opts.tempDir, name) : name;
}

/** 目标体积压缩的暂存目录。 */
function tgtTmpDir(opts) {
  const name = PREFIX.TGT + stamp(opts);
  return (opts && opts.tempDir) ? path.join(opts.tempDir, name) : name;
}

/** 通用解压的暂存目录。 */
function uniqTmpDir(opts) {
  const name = PREFIX.UNIQ + stamp(opts);
  return (opts && opts.tempDir) ? path.join(opts.tempDir, name) : name;
}

/** 7z 解压暂存目录（在目标目录下，带前导点所以是隐藏的）。 */
function sevenStagingDir(outDir, opts) {
  const name = PREFIX.SEVEN + stamp(opts);
  return outDir ? path.join(outDir, name) : name;
}

/** 原子写入的临时文件：同目录下 `.hehe-w-<tag>.tmp`。 */
function writeTmp(destPath, tag) {
  return path.join(path.dirname(destPath), PREFIX.WRITE_TMP + tag + '.tmp');
}

/** 原子写入时的替换备份：同目录下 `.hehe-bak-<tag>`。 */
function writeBak(destPath, tag) {
  return path.join(path.dirname(destPath), PREFIX.WRITE_BAK + tag);
}

/** 目录搬家的备份路径：原路径 + `.hehe-bak`（**贴在后缀上，不加分隔符**）。 */
function dirmoveBak(srcPath) {
  return srcPath + PREFIX.DIRMOVE_BAK;
}

/** 下载中断残留：目标名 + `.part-<ts>-<hex>`。 */
function downloadPart(destPath, opts) {
  return destPath + PREFIX.PART + stamp(opts);
}

/** 加解密临时文件。 */
function cryptTmp(outPath, opts) {
  return outPath + PREFIX.CRYPT + stamp(opts);
}

/**
 * 批量重命名两阶段的暂存名：`<dir>/.hehe-ren-<ts>-<seq><ext>`。
 * 【为什么必须在 temp-names 里】生成逻辑原来内联在 js/tools/file-tools.js，
 * 白名单这边不知道这种形态 —— 中途崩溃/断电后文件留在 `.hehe-ren-*` 名下，
 * isOwnTempName 认不出来，「清理临时文件」扫不到，用户看到文件"消失"
 * （临时名带前导点，资源管理器默认不显示）。这正是本文件头描述的
 * 「生成与白名单分家」事故的再现，收编到同一处后测试锁死。
 * 注意：它留在**用户文件目录**而不是 %TEMP%，所以常规清扫扫不到它 ——
 * 白名单登记的意义是让「未来把清扫范围扩到用户目录」或排查工具能认出它。
 * @param {string} dir  文件所在目录（正/反斜杠均可）
 * @param {number} seq  本批次内的序号（1 起）
 * @param {string} fromPath 原路径（用于保留扩展名）
 */
function renameTmp(dir, seq, fromPath) {
  const ext = (String(fromPath || '').match(/\.[^.\\/]+$/) || [''])[0];
  const name = PREFIX.RENAME_TMP + Date.now() + '-' + String(seq) + ext;
  return (dir ? dir.replace(/[\\/]+$/, '') + '\\' + name : name);
}

/** 升级/回滚脚本日志的文件名（PowerShell 侧拼 `$env:TEMP`，所以只给文件名）。 */
function updateLogName(stampStr) {
  return PREFIX.UPDATE_LOG + (stampStr || '') + '.log';
}
function rollbackLogName(stampStr) {
  return PREFIX.ROLLBACK_LOG + (stampStr || '') + '.log';
}

/* ============ 白名单正则 ============
 * 这里是 OWN_TEMP_PATTERNS 的**唯一来源**。
 * 每条都对应上面一个生成函数；scripts/test-temp-names.js 会拿生成函数的
 * 真实产出逐个去测，保证"能生成的一定能被清理"。
 *
 * 【注意前导点】标记 dot: true 的是"可能带前导点"的产物：
 * 正则必须写成 `\.?前缀` 才能同时兼容老版本留下的无点文件。 */
const OWN_TEMP_PATTERNS = [
  /* 截图临时图：hehe-snip-<ts>-<hex>.png（老版本无 hex 后缀，用可选组兼容） */
  /^hehe-snip-\d+(-[0-9a-f]+)?\.png$/i,
  /* 下载未完成的 .part 残留：<任意目标名>.part-<ts>-<hex> */
  /^hehe-.*\.part-\d+-[0-9a-f]+$/i,
  /* 录制分段目录：hehe-rec-<ts>[-<hex>]（老版本无 hex，用可选组兼容） */
  /^hehe-rec-\d+(-[0-9a-f]+)?$/i,
  /* FFmpeg 下载包 */
  /^hehe-ffmpeg-.*\.zip$/i,
  /^hehe-ffmpeg-win.*\.gz$/i,
  /* 升级 / 回滚脚本日志 */
  /^hehe-update-.*\.log$/i,
  /^hehe-rollback-.*\.log$/i,
  /* 7z 解压暂存目录（可能带前导点） */
  /^\.?hehe-7zx-.+/i,
  /* 目标体积压缩暂存目录 */
  /^hehe-tgt-.+/i,
  /* 通用解压暂存目录 */
  /^hehe-uniq-.+/i,
  /* 原子写入的临时文件与备份（实际名带前导点） */
  /^\.?hehe-w-.+/i,
  /^\.?hehe-bak-.+/i,
  /* 【定时备份的两个残留目录】`<目标>.hehe-bak-<17位时间戳>-<5位随机>`（全量写入的
   * 临时目录）与 `<目标>.hehe-old-<…>`（三步换位时旧备份的让位名）。它们是**后缀**
   * 形态（接在用户目标名之后），上面那条前缀锚定的 hehe-bak- 认不出；进程被杀或断电
   * 后会留在备份目标旁边。注意命名在 ipc/fs-ops.js 的 copyTree 里内联（stamp 形态与
   * 本模块的 stamp() 不同），改动那处必须同步改这两条 —— 这是本文件里唯一「生成器
   * 不在本模块」的例外。搬家的 `<src>.hehe-bak`（无时间戳）仍然不命中，不会被误删。 */
  /\.hehe-bak-\d{17}-[0-9a-z]{5}$/i,
  /\.hehe-old-\d{17}-[0-9a-z]{5}$/i,
  /* 加解密临时文件 */
  /^.*\.hehe-crypt-\d+-[0-9a-f]+$/i,
  /* 批量重命名两阶段暂存名：.hehe-ren-<ts>-<seq><ext>
   * 【不能放宽成 .+/i】`\.hehe-ren-` 前缀 + 数字序号是稳定形态，
   * 时间戳必须存在（10 位以上）——防止把用户恰好叫这个名字的文件误判成临时产物。 */
  /^\.hehe-ren-\d{10,}-\d+/i,
  /* 事务重命名暂存名：.hehe-tx-<nonce>-<seq><ext>，nonce 由时间戳 base36 与随机串组成。 */
  /^\.hehe-tx-[a-z0-9]+-[a-z0-9]+-\d+/i,
  /* 【先写临时名、成功后再改名】<out>.<tag>-<ts>-<hex>
   * 生成函数 tempPathFor 就在本文件里（见下面），但它**原来住在
   * lib/fs-ops.js**，而白名单这边压根不知道这种形态 —— 实测
   * isOwnTempName('out.mkv.merging-1700000000000-a1b2') 返回 false。
   * 于是清扫时这类残留永远不会被认成"自己的临时文件"，
   * 用户目录里会慢慢堆一堆 xxx.mkv.merging-*。
   *
   * 【这条正则必须与另外两类产物区分开，否则是数据事故】
   * 同一批名字里还有两种**绝不能**被清扫的形态，它们的尾巴长得一样：
   *   · downloadPart  → setup.exe.part-<ts>-<hex>（tag 恒为字面量 part，
   *     文件在**用户指定**的下载目录，是待拼接的数据不是垃圾）
   *   · dirmoveBak   → src.hehe-bak（搬家时用户的整个旧目录）
   * 所以这里**排除** tag=part 与 hehe-bak 两种。
   * test-temp-names 的 10a3 就是这条反向断言：放宽到把它们吃进来会立刻红。
   * tag 只允许「字母开头、可含数字下划线」，时间戳与随机后缀必须存在，
   * 避免把用户的正常文件（如 报告-2024-final）误判成临时产物。 */
  /^(?!.*\.part-\d+-[0-9a-f]+$)(?!.*\.hehe-bak$).+\.[a-z][a-z0-9_]*?-\d{10,}-[0-9a-f]{1,16}$/i,
];

/** 某个名字是否属于本应用的临时产物（清理白名单的唯一判定入口）。 */
function isOwnTempName(name) {
  const s = String(name == null ? '' : name);
  return OWN_TEMP_PATTERNS.some((re) => re.test(s));
}

/* ============================================================
 * 明确"属于临时文件、但**不能**被自动清扫"的名字
 *
 * hosts 的两个备份是刻意的：
 *   · hosts.hehe.tmp       —— 写入过程中保存的原始 hosts 副本；
 *   · hosts.hehe.restore.tmp —— 灾难恢复分支要用的最后一份可还原内容。
 * 它们的**回收路径**是人：设置页的「恢复 hosts」按钮 / 安装目录里的说明，
 * 而不是"系统盘空间不足时自动删"。把它们塞进清扫白名单，
 * 就等于在用户最需要还原的时候把唯一的备份删掉 —— 那比留着更危险。
 * 所以在白名单之外**显式声明**它们的存在与归属，避免后来者看到
 * "这两个名字没被任何正则覆盖"就顺手补一条。
 * ============================================================ */
const MUST_NOT_SWEEP = [
  { name: 'hosts.hehe.tmp', owner: '主进程 hosts 写入流程（lib/host-win 同域），由「恢复 hosts」按钮回收' },
  { name: 'hosts.hehe.restore.tmp', owner: '主进程 hosts 灾难恢复分支，由用户手动还原或重新写入覆盖' },
];

/**
 * 生成「先写临时名、成功后再改名」所用的临时路径。
 * 【为什么搬到这里】它原来在 lib/fs-ops.js，于是"生成"与"登记白名单"
 * 分成两个文件、靠人记得同步 —— 实测就是漏了。生成器与白名单必须在同一处，
 * 改动时一眼能看见要一起改的正则。
 * @param {string} finalOut 最终目标路径
 * @param {string} tag      区分用途的标记（如 'merging'）
 */
function tempPathFor(finalOut, tag) {
  return `${finalOut}.${tag}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
}

module.exports = {
  PREFIX, OWN_TEMP_PATTERNS, MUST_NOT_SWEEP, isOwnTempName, tempPathFor,
  snipTmp, ffmpegZip, recSegDir, tgtTmpDir, uniqTmpDir, sevenStagingDir,
  writeTmp, writeBak, dirmoveBak, downloadPart, cryptTmp, renameTmp,
  updateLogName, rollbackLogName,
};
