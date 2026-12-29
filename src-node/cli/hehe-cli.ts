#!/usr/bin/env node
'use strict';
/* 核核工具箱的命令行入口。
 *
 * ============ 为什么要 CLI ============
 * 这个项目有 100+ 个工具，但它们只能通过 Electron 界面用。批量脚本里
 * 想「修一批乱码文件」「算一批表达式」「校验一批哈希」时，用户只能开
 * 窗口一个个点 —— 而这恰恰是 CLI 最擅长的场景。
 *
 * ============ 设计取舍 ============
 * ① **只暴露纯逻辑能力**：mojibake / expr / hash / base64 / csv 这类
 *    不碰 GUI、不碰窗口的功能。凡是需要窗口的（截图、录屏）一律不做，
 *    硬塞进来只会变成"能跑但行为古怪"。
 * ② **复用主进程同一份实现**：直接 require lib/ 下的模块，不复制代码。
 *    两条路（GUI/CLI）共用一份实现，行为就不会分叉。
 * ③ **不启动 Electron**：纯 node 进程。所以 CLI 能在没有图形环境的地方
 *    （CI、服务器）跑，启动是毫秒级而不是几秒。
 */

const path = require('path') as typeof import('path');

const ROOT = path.resolve(__dirname, '..');

interface MojibakeCandidate {
  from?: string | null;
  to: string;
  text: string;
  score?: number;
}

interface MojibakeResult {
  candidates?: MojibakeCandidate[] | null;
  note?: string | null;
}

interface MojibakeModule {
  analyzeMojibake(text: string): MojibakeResult | null | undefined;
}

interface ExprEvalModule {
  evaluate(src: string): number;
}

interface CsvTableModule {
  parseRows(text: unknown, sep?: string): string[][];
  rowsToObjects(rows: unknown): Array<Record<string, string>>;
}

interface JobIdModule {
  JOB_PREFIXES?: Record<string, string>;
}

interface JobQueueModule {
  tierOf(id: string): string;
  TIERS: Record<string, { descZh: string }>;
  continuesOnLeave(id: string): boolean;
  showsInIndicator(id: string): boolean;
}

type CommandFn = (args: string[]) => void;

/** 取出错误文本；非 Error 输入退回字符串化 */
function errMessage(e: unknown): string {
  if (e && typeof e === 'object' && 'message' in e) {
    const m = (e as { message?: unknown }).message;
    if (m) return String(m);
  }
  return String(e);
}

/** 取出错误码；没有错误码时退回错误文本 */
function errCode(e: unknown): string {
  if (e && typeof e === 'object' && 'code' in e) {
    const c = (e as { code?: unknown }).code;
    if (c) return String(c);
  }
  return String(e);
}

/** 取 lib 下的模块；失败时给出可操作的错误（不是堆栈） */
function need<T>(rel: string): T {
  try {
    return require(path.join(ROOT, 'lib', rel)) as T;
  } catch (e) {
    console.error('内部错误：无法加载 ' + rel + '（' + errMessage(e) + '）');
    process.exit(2);
  }
}

const HELP = `核核工具箱 — 命令行模式

用法：hehe-cli <命令> [参数]

命令：
  mojibake <文本>              分析乱码并给出可能的正确文本
  expr <表达式>                计算数学表达式
  hash <文件路径>              计算文件的 MD5/SHA1/SHA256
  base64 enc|dec <文本>        Base64 编码/解码
  csv <文件路径>               读取 CSV 并输出为 JSON（单文件，上限 64 MB）
  job <任务 id>                解析任务 id 的档位与归属

示例：
  hehe-cli mojibake "ä½ å¥½"
  hehe-cli expr "2*(3+4)"
  hehe-cli hash ./package.json
  hehe-cli base64 enc "你好"

说明：
  · CLI 只覆盖不依赖界面的能力（编码、计算、校验、文本处理）。
  · 截图/录屏/窗口管理这类必须有 GUI，只能在应用窗口里用。
`;

/* ---------------- 各命令实现 ---------------- */

/** 乱码分析：给出最可能的还原结果与置信度 */
function cmdMojibake(args: string[]): void {
  const M = need<MojibakeModule>('mojibake.js');
  const text = args.join(' ');
  if (!text) { console.error('缺少要分析的文本'); process.exit(1); }
  const r = M.analyzeMojibake(text);
  if (!r || !r.candidates || !r.candidates.length) {
    /* 【没有候选时如实说】不要假装"这本来就是乱码"，
     * 输入可能只是正常文本 —— 让用户自己判断。 */
    console.log('没有找到可用的还原方案。输入可能不是乱码，或编码链已丢失信息。');
    return;
  }
  console.log('输入：' + text);
  if (r.note) console.log('说明：' + r.note);
  console.log('候选（按可能性排序）：');
  r.candidates.slice(0, 5).forEach((c, i) => {
    /* 【分数是内部判据，不适合直接给用户看】
     * 它在 -100..100 之间、越大越像正常文本，但用户不知道这个刻度。
     * 改成"还原路径 + 结果"，那才是用户要的信息。 */
    const via = (c.from && c.from !== '（原样）') ? ('[' + c.from + ' → ' + c.to + '] ') : '';
    let hint = '';
    if (typeof c.score === 'number') {
      /* 给一个粗粒度判断，而不是精确分数 */
      if (c.score >= 40) hint = '（很像正确结果）';
      else if (c.score >= 0) hint = '（可能正确）';
      else hint = '（不太可能是正确结果）';
    }
    console.log('  ' + (i + 1) + '. ' + via + c.text + hint);
  });
}

/** 表达式求值 */
function cmdExpr(args: string[]): void {
  const E = need<ExprEvalModule>('expr-eval.js');
  const src = args.join(' ');
  if (!src) { console.error('缺少表达式'); process.exit(1); }
  try {
    const v = E.evaluate(src);
    console.log(String(v));
  } catch (e) {
    /* 【错误说人话】表达式写错时用户需要知道错在哪，而不是一个堆栈 */
    console.error('计算失败：' + errMessage(e));
    process.exit(1);
  }
}

/** 文件哈希 */
function cmdHash(args: string[]): void {
  const fs = require('fs') as typeof import('fs');
  const crypto = require('crypto') as typeof import('crypto');
  const p = args[0];
  if (!p) { console.error('缺少文件路径'); process.exit(1); }
  if (!fs.existsSync(p)) { console.error('找不到文件：' + p); process.exit(1); }
  /* 【目录要单独判，不能交给 readFileSync】传目录时 readFileSync 抛 EISDIR，
   * 用户看到的是一段 Node 堆栈而不是「这是个文件夹」。 */
  let st: ReturnType<typeof fs.statSync>;
  try { st = fs.statSync(p); } catch (e) { console.error('无法读取：' + p + '（' + errCode(e) + '）'); process.exit(1); }
  if (st.isDirectory()) { console.error('这是一个文件夹，hash 只能算单个文件：' + p); process.exit(1); }

  /* 【必须流式，不能 readFileSync】原来一次性把整个文件读进内存，
   * CLI 的典型用法是校验安装包/镜像（几百 MB 到几 GB），
   * 读进内存会直接 OOM 或把机器拖到卡死。三个算法共享同一次流读取，
   * 也不重复读三遍盘。 */
  const algos = ['md5', 'sha1', 'sha256'];
  const hashes = algos.map((a) => crypto.createHash(a));
  const stream = fs.createReadStream(p);
  stream.on('data', (chunk: string | Buffer) => { for (const h of hashes) h.update(chunk); });
  stream.on('error', (e: Error) => {
    console.error('读取出错：' + p + '（' + errCode(e) + '）');
    process.exitCode = 1;
  });
  stream.on('end', () => {
    algos.forEach((a, i) => {
      console.log(a.toUpperCase().padEnd(7) + hashes[i].digest('hex'));
    });
  });
}

/** Base64 */
function cmdBase64(args: string[]): void {
  const mode = args[0];
  const text = args.slice(1).join(' ');
  if (mode !== 'enc' && mode !== 'dec') {
    console.error('用法：hehe-cli base64 enc|dec <文本>');
    process.exit(1);
  }
  if (mode === 'enc') {
    /* 【空文本要明确说，不要输出一个空行】脚本里 `$(hehe-cli base64 enc "$X")`
     * 拿到空串时，用户分不清是「编码成功且结果为空」还是「命令没跑」。 */
    if (!text) { console.error('缺少要编码的文本'); process.exit(1); }
    console.log(Buffer.from(text, 'utf8').toString('base64'));
  } else {
    /* 【解码失败要说清是哪里不合法】不是所有输入都是合法 base64，
     * 静默输出乱码比报错更难排查。
     *
     * 【无 padding 与 URL-safe 都是合法输入】原来的判据是
     * `length % 4 !== 0` 就报错，于是 `aGVsbG8`（"hello" 去掉末尾 `=`）
     * 被判成"不是合法 Base64"—— 而 Node 的 Buffer 本来就解得出来，
     * 现实里 JWT 段、URL 参数里的 base64 也普遍不带 padding。
     * 现在只校验字符集，并允许 `-`/`_`（URL-safe），解码前统一转回标准表。
     * 唯一真不合法的长度是 core.length % 4 === 1（永远补不齐）。 */
    const cleaned = text.replace(/\s+/g, '');
    if (!/^[A-Za-z0-9+/_-]*={0,2}$/.test(cleaned)) {
      console.error('不是合法的 Base64（含非法字符）');
      process.exit(1);
    }
    const std = cleaned.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
    if (std.length % 4 === 1) {
      console.error('不是合法的 Base64（长度少了一位，补不齐）');
      process.exit(1);
    }
    console.log(Buffer.from(std, 'base64').toString('utf8'));
  }
}

/** CSV → JSON */
function cmdCsv(args: string[]): void {
  const fs = require('fs') as typeof import('fs');
  const C = need<CsvTableModule>('csv-table.js');
  const p = args[0];
  if (!p) { console.error('缺少文件路径'); process.exit(1); }
  if (!fs.existsSync(p)) { console.error('找不到文件：' + p); process.exit(1); }
  /* 【目录与超大文件要自己判，别把 Node 的堆栈甩给用户】
   * · 传目录时 readFileSync 抛 EISDIR，用户看到的是 `Error: EISDIR: illegal
   *   operation on a directory, read` 一整段堆栈 —— cmdHash 早就单独判了，
   *   这里补上同样的判据。
   * · CSV 解析必须整段读进内存（字段里可以带换行，不能逐行流式切），
   *   内存大致是文本的 5~10 倍，再把结果 JSON.stringify 一遍。几百 MB 的
   *   表格会把 CLI 直接 OOM 掉，什么提示都没有。这里给一个明确上限，
   *   超了就告诉用户现在多大、该怎么做，而不是让他等到进程被杀。 */
  const CSV_MAX_BYTES = 64 * 1024 * 1024;
  let st: ReturnType<typeof fs.statSync>;
  try { st = fs.statSync(p); } catch (e) { console.error('无法读取：' + p + '（' + errCode(e) + '）'); process.exit(1); }
  if (st.isDirectory()) { console.error('这是一个文件夹，csv 只能读单个文件：' + p); process.exit(1); }
  if (typeof st.size === 'number' && st.size > CSV_MAX_BYTES) {
    console.error('文件太大（' + (st.size / 1048576).toFixed(1) + ' MB，上限 64 MB）：' + p
      + '\nCSV 解析需要整段读进内存，超过上限会耗尽内存。可以先用表格工具拆分，或改用流式处理。');
    process.exit(1);
  }
  const raw = fs.readFileSync(p, 'utf8');
  /* 【解析用 lib 里那一份，不要自己逐行 split】逐行切在「字段里含换行」
   * 的 CSV 上会切错行（`1,"第一行\n第二行"` 被当成两行），而界面里的
   * 「CSV / JSON 互转」用的是字符级状态机 —— 同一份文件两边结果不同。
   * 现在两边共用 CsvTable.parseRows。 */
  const rows = C.parseRows(raw, ',');
  if (!rows.length) { console.log('[]'); return; }
  const objs = C.rowsToObjects(rows);
  console.log(JSON.stringify(objs, null, 2));
}

/** 任务 id 解析 */
function cmdJob(args: string[]): void {
  const J = need<JobIdModule>('job-id.js');
  const id = args[0];
  if (!id) { console.error('缺少任务 id'); process.exit(1); }
  /* 档位判据与 GUI 里的任务指示器同源 */
  let tier = 'unknown';
  try {
    const Q = need<JobQueueModule>('job-queue.js');
    tier = Q.tierOf(id);
    console.log('任务：' + id);
    console.log('档位：' + tier + '（' + Q.TIERS[tier].descZh + '）');
    console.log('离页：' + (Q.continuesOnLeave(id) ? '继续跑' : '停止'));
    console.log('指示器：' + (Q.showsInIndicator(id) ? '显示' : '不显示'));
  } catch (e) {
    console.log('任务：' + id);
    console.log('档位：无法判断（' + errMessage(e) + '）');
  }
  /* 【必须按「最长前缀」匹配】`dl` 是 `dlg` 的真前缀：id `dlg123` 用
   * Object.keys 的声明顺序 find，会先命中 `dl`（FFmpeg 安装包下载），
   * 而它其实是通用下载器。排序后长前缀优先，与 lib/job-id.js 里
   * 「dl 与 dlg 用改名规避真前缀冲突」是同一个问题的另一半。 */
  const prefixesMap = J.JOB_PREFIXES || {};
  const prefixes = Object.keys(prefixesMap).sort((a, b) => b.length - a.length);
  const hit = prefixes.find((p) => id.startsWith(p));
  if (hit) console.log('前缀：' + hit + ' → ' + prefixesMap[hit]);
}

/* ---------------- 路由 ---------------- */

const COMMANDS: Record<string, CommandFn> = {
  mojibake: cmdMojibake,
  expr: cmdExpr,
  hash: cmdHash,
  base64: cmdBase64,
  csv: cmdCsv,
  job: cmdJob,
};

function main(argv: string[]): number {
  const args = argv.slice(2);
  if (!args.length || args[0] === '-h' || args[0] === '--help' || args[0] === 'help') {
    console.log(HELP);
    return 0;
  }
  const name = args[0];
  const fn: CommandFn | undefined = COMMANDS[name];
  if (!fn) {
    /* 【未知命令要给出相近建议】只报"未知命令"用户还得翻帮助 */
    const near = Object.keys(COMMANDS).filter((c) => c.startsWith(name[0]) || c.includes(name));
    console.error('未知命令：' + name);
    if (near.length) console.error('你是不是想用：' + near.join(' / '));
    console.error('运行 `hehe-cli --help` 看全部命令。');
    return 1;
  }
  fn(args.slice(1));
  return 0;
}

if (require.main === module) {
  /* 【不能无条件覆盖 process.exitCode】cmdHash 是流式读文件：读取出错时它
   * 走 `stream.on('error')` 分支，那里只能设 process.exitCode = 1（还没走到
   * 同步返回）。原来的 `process.exitCode = main(...)` 会在随后把这个 1
   * 无条件改回 0 —— 脚本里 `hehe-cli hash 坏文件 || echo 失败` 永远不会触发，
   * 用户拿着 exit 0 以为校验成功，实际半个字节都没读到。
   * 只在 main 明确返回非 0 时才写入。 */
  const code = main(process.argv);
  if (code) process.exitCode = code;
}

module.exports = { main, COMMANDS };