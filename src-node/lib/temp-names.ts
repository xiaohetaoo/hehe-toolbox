'use strict';
/* 本应用临时产物的**唯一**命名来源。
 *
 * 临时产物前缀原来散落在十几处代码里；而「哪些临时文件属于我们自己」由
 * main.js 的 OWN_TEMP_PATTERNS 用手写正则描述 —— 两处只能靠人肉同步。
 * 真实事故：`.hehe-7zx-*` 暂存目录带前导点，清理白名单写的是 `^hehe-7zx-`，
 * 崩溃后永久残留。现在约束是：**先在这里定义生成函数，再由生成函数反推出
 * 白名单正则**；scripts/test-temp-names.js 逐条校验每个生成产出的名字都被
 * OWN_TEMP_PATTERNS 命中。
 *
 * 设计取舍：生成函数都能注入「时间/随机源」，便于测试造确定样例名并验证
 * 同一毫秒内两次调用不撞名；不依赖 Electron（tempDir 由调用方传入）。
 */

import path = require('path');
import crypto = require('crypto');

export interface TempOpts {
  tempDir?: string;
  now?: number;
  hex?: string;
}

/* 前缀常量：改这里就等于改全项目的临时产物命名。带前导点的在用户目录里是
 * 隐藏文件，正则里必须写成 `\.?前缀`，否则老版本留下的无点文件会漏掉。 */
export const PREFIX = {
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
  RENAME_TMP: '.hehe-ren-',    // 批量重命名两阶段的暂存名（带前导点，在用户文件目录）
  TX_TMP: '.hehe-tx-',         // 事务重命名引擎 lib/fs-tx.js 的暂存名（同样在用户文件目录）
};

/** 时间戳 + 随机后缀，保证同一毫秒内多次调用不撞名。 */
function stamp(opts?: TempOpts): string {
  const now = (opts && typeof opts.now === 'number') ? opts.now : Date.now();
  const hex = (opts && typeof opts.hex === 'string') ? opts.hex
    : crypto.randomBytes(3).toString('hex');
  return now + '-' + hex;
}

/** 截图临时 PNG。目录由调用方给（main.js 用 app.getPath('temp')）。 */
export function snipTmp(opts?: TempOpts): string {
  const name = PREFIX.SNIP + stamp(opts) + '.png';
  return (opts && opts.tempDir) ? path.join(opts.tempDir, name) : name;
}

/** FFmpeg 安装包下载到本地的 zip。 */
export function ffmpegZip(opts?: TempOpts): string {
  const name = PREFIX.FFMPEG_ZIP + stamp(opts) + '.zip';
  return (opts && opts.tempDir) ? path.join(opts.tempDir, name) : name;
}

/** 录制分段目录。 */
export function recSegDir(opts?: TempOpts): string {
  const name = PREFIX.REC_SEG + stamp(opts);
  return (opts && opts.tempDir) ? path.join(opts.tempDir, name) : name;
}

/** 目标体积压缩的暂存目录。 */
export function tgtTmpDir(opts?: TempOpts): string {
  const name = PREFIX.TGT + stamp(opts);
  return (opts && opts.tempDir) ? path.join(opts.tempDir, name) : name;
}

/** 通用解压的暂存目录。 */
export function uniqTmpDir(opts?: TempOpts): string {
  const name = PREFIX.UNIQ + stamp(opts);
  return (opts && opts.tempDir) ? path.join(opts.tempDir, name) : name;
}

/** 7z 解压暂存目录（在目标目录下，带前导点所以是隐藏的）。 */
export function sevenStagingDir(outDir: string | null | undefined, opts?: TempOpts): string {
  const name = PREFIX.SEVEN + stamp(opts);
  return outDir ? path.join(outDir, name) : name;
}

/** 原子写入的临时文件：同目录下 `.hehe-w-<tag>.tmp`。 */
export function writeTmp(destPath: string, tag: string): string {
  return path.join(path.dirname(destPath), PREFIX.WRITE_TMP + tag + '.tmp');
}

/** 原子写入时的替换备份：同目录下 `.hehe-bak-<tag>`。 */
export function writeBak(destPath: string, tag: string): string {
  return path.join(path.dirname(destPath), PREFIX.WRITE_BAK + tag);
}

/** 目录搬家的备份路径：原路径 + `.hehe-bak`（贴在后缀上，不加分隔符）。 */
export function dirmoveBak(srcPath: string): string {
  return srcPath + PREFIX.DIRMOVE_BAK;
}

/** 下载中断残留：目标名 + `.part-<ts>-<hex>`。 */
export function downloadPart(destPath: string, opts?: TempOpts): string {
  return destPath + PREFIX.PART + stamp(opts);
}

/** 加解密临时文件。 */
export function cryptTmp(outPath: string, opts?: TempOpts): string {
  return outPath + PREFIX.CRYPT + stamp(opts);
}

/** 批量重命名两阶段的暂存名：`<dir>/.hehe-ren-<ts>-<seq><ext>`。 */
export function renameTmp(dir: string | null | undefined, seq: number, fromPath: string): string {
  const ext = (String(fromPath || '').match(/\.[^.\\/]+$/) || [''])[0];
  const name = PREFIX.RENAME_TMP + Date.now() + '-' + String(seq) + ext;
  return (dir ? dir.replace(/[\\/]+$/, '') + '\\' + name : name);
}

/** 升级/回滚脚本日志的文件名（PowerShell 侧拼 `$env:TEMP`，所以只给文件名）。 */
export function updateLogName(stampStr?: string): string {
  return PREFIX.UPDATE_LOG + (stampStr || '') + '.log';
}
export function rollbackLogName(stampStr?: string): string {
  return PREFIX.ROLLBACK_LOG + (stampStr || '') + '.log';
}

/* 白名单正则：OWN_TEMP_PATTERNS 的唯一来源。每条对应上面一个生成函数；
 * scripts/test-temp-names.js 会拿真实产出逐个测，保证能生成的一定能被清理。 */
export const OWN_TEMP_PATTERNS: RegExp[] = [
  /^hehe-snip-\d+(-[0-9a-f]+)?\.png$/i,
  /^hehe-.*\.part-\d+-[0-9a-f]+$/i,
  /^hehe-rec-\d+(-[0-9a-f]+)?$/i,
  /* app-installer 的下载暂存目录：%TEMP%\hehe-installer-<appId>-<mkdtemp 后缀>；
   * 成功安装后也保留 24h，需要纳入启动清扫和垃圾扫描，否则大安装包会长期占空间。 */
  /^hehe-installer-[A-Za-z0-9_-]+$/i,
  /^hehe-ffmpeg-.*\.zip$/i,
  /^hehe-ffmpeg-win.*\.gz$/i,
  /^hehe-update-.*\.log$/i,
  /^hehe-rollback-.*\.log$/i,
  /^\.?hehe-7zx-.+/i,
  /^hehe-tgt-.+/i,
  /^hehe-uniq-.+/i,
  /^\.?hehe-w-.+/i,
  /^\.?hehe-bak-.+/i,
  /* 定时备份的两个残留目录（后缀形态，生成器在 ipc/fs-ops.js 的 copyTree 内联） */
  /\.hehe-bak-\d{17}-[0-9a-z]{5}$/i,
  /\.hehe-old-\d{17}-[0-9a-z]{5}$/i,
  /^.*\.hehe-crypt-\d+-[0-9a-f]+$/i,
  /^\.hehe-ren-\d{10,}-\d+/i,
  /^\.hehe-tx-[a-z0-9]+-[a-z0-9]+-\d+/i,
  /* 先写临时名、成功后再改名：<out>.<tag>-<ts>-<hex>；排除 .part 与 .hehe-bak */
  /^(?!.*\.part-\d+-[0-9a-f]+$)(?!.*\.hehe-bak$).+\.[a-z][a-z0-9_]*?-\d{10,}-[0-9a-f]{1,16}$/i,
];

/** 某个名字是否属于本应用的临时产物（清理白名单的唯一判定入口）。 */
export function isOwnTempName(name: unknown): boolean {
  const s = String(name == null ? '' : name);
  return OWN_TEMP_PATTERNS.some((re) => re.test(s));
}

/* 明确"属于临时文件、但**不能**被自动清扫"的名字：hosts 的两个备份。
 * 回收路径是人（设置页恢复 / 安装目录说明），不是空间不足自动删。 */
export const MUST_NOT_SWEEP = [
  { name: 'hosts.hehe.tmp', owner: '主进程 hosts 写入流程（lib/host-win 同域），由「恢复 hosts」按钮回收' },
  { name: 'hosts.hehe.restore.tmp', owner: '主进程 hosts 灾难恢复分支，由用户手动还原或重新写入覆盖' },
];

/** 生成「先写临时名、成功后再改名」所用的临时路径（生成器与白名单同处）。 */
export function tempPathFor(finalOut: string, tag: string): string {
  return `${finalOut}.${tag}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
}