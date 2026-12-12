'use strict';
/* 文件系统读写 / 哈希 / 加密 / 分割 / 去重 / 压缩 —— 从 main.js 搬来。
 *
 * ============ 为什么单独成文件 ============
 * main.js 在两次搬迁（dir-acl-links、media-ffmpeg）之后仍有五千多行、
 * 139 个 handle。fs:* 与 zip:* 是其中最大且最内聚的一块：28 个通道、约一千行，
 * 全部围绕「读写用户的文件」这一件事，与窗口/托盘/更新/电源那些域没有交集。
 * 搬出来之后 main.js 少掉约五分之一，读它的人不必在一千行文件操作里翻窗口逻辑。
 *
 * ============ 搬运方式：整段照抄，一行未改 ============
 * 这一段里既有 handler，也夹着它们专用的辅助函数（writeFileAtomic、dirSizeFast、
 * hashFileMulti、cryptStream …）。逐段摘取需要精确的花括号配平，而正文里满是
 * 中文串与正则 —— 自动切分出错时是**静默改变语义**而不是报错。
 * 所以这里整段搬过来，一个字符都没动；只有下面那句 deps 解构是本文件新增的。
 * 少数被域外也用到的函数（见 module.exports）反过来从这里导出，调用方改成
 * 从模块取 —— 这也是「搬」而不是「改」。
 *
 * ============ 护栏不在这里 ============
 * CAP_GATED_CHANNELS 的高危能力门禁在 main.js 的 handle 包装层里。本模块用的是
 * **注入进来的 handle**，所以门禁照常生效 —— 不要在这里再实现一遍，
 * 两处判定迟早会分叉。
 *
 * ============ 依赖全部注入，不 require main.js ============
 * 本文件不 require('../main')：那会形成循环依赖，而且在测试里无法单独加载。
 * 需要的一切（handle / send / jobs / fs / path / pathGuard / tempNames …）都由
 * main.js 在 register 调用时传进来，见下面的解构。
 */

const CH = require('../lib/channels').CHANNELS;
const FileKind = require('../lib/file-kind');

module.exports = function register(ctx, deps) {
  const {
    handle, send, jobs, fmtErr, setLatestCancelable,
    fs, fsp, path, os, crypto, shell,
    AdmZip, pathGuard, tempNames, fsOps, archiveGuard,
    uniqueTarget, isOwnTempName,
  } = deps;

  /* ======================= 以下为逐字搬来的实现 ======================= */
/* ================= IPC: fs ================= */
const TEXT_LIMIT = 8 * 1024 * 1024, BIN_LIMIT = 64 * 1024 * 1024;
handle(CH.FS.READ_TEXT, async (e, p) => {
  const st = await fsp.stat(p);
  if (st.size > TEXT_LIMIT) throw new Error('文件超过 8MB，请使用文本分批读取或文件处理工具');
  const buf = await fsp.readFile(p);
  /* 【先认 BOM，再谈兜底】UTF-16 文件（PowerShell 5.1 的 Out-File / `>` 默认编码、
   * .reg 导出、记事本另存）按 UTF-8 解码必然满屏 U+FFFD，接着被下面的 GBK 兜底
   * 解成**另一种**乱码 —— 不抛错，用户只看到一屏乱码，diff/批处理结果全废。
   * 顺带剥掉 UTF-8 BOM：留下的 U+FEFF 会让 diff 把首行判成不同、正则锚点失效。 */
  let content, encoding = 'utf8';
  if (buf.length >= 2 && buf[0] === 0xFF && buf[1] === 0xFE) {
    try { content = new TextDecoder('utf-16le').decode(buf.subarray(2)); encoding = 'utf16le'; } catch (err) { content = null; }
  } else if (buf.length >= 2 && buf[0] === 0xFE && buf[1] === 0xFF) {
    try { content = new TextDecoder('utf-16be').decode(buf.subarray(2)); encoding = 'utf16be'; } catch (err) { content = null; }
  }
  if (content == null) {
    const body = (buf.length >= 3 && buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) ? buf.subarray(3) : buf;
    encoding = 'utf8';
    content = body.toString('utf8');
    if (content.includes('\uFFFD')) {
      try { content = new TextDecoder('gbk').decode(body); encoding = 'gbk'; } catch (err) {}
    }
  }
  return { content, size: st.size, encoding };
});
// 写文件（覆盖式）。三个风险要挡住：
//   1) 目标是系统关键目录里的文件 -> 拒绝
//   2) 写入中途失败会留下半截文件，破坏用户原有内容
//   3) 替换过程中目标路径出现「空窗期」，此时任何中断都会让原文件彻底消失
// 做法：写同目录临时文件 -> 原子改名。实测（Node 24 / Windows）fsp.rename 对已存在
// 目标是**覆盖**语义（libuv 走 MoveFileExW + MOVEFILE_REPLACE_EXISTING），所以下面那句
// rename 就是最终路径；「原文件先改名备份 -> 新文件上位 -> 删备份」的三段式只在 rename
// 因共享冲突/权限失败时才会进入（那种情况下把原文件改名通常同样失败），保留它是兜底。
async function writeFileAtomic(dest, data, encoding) {
  const bad = pathGuard.checkOverwritable(dest);
  if (bad) throw pathGuard.err(bad.code, bad.reason);
  // 目标文件名本身也要过一遍：挡住 NTFS ADS（file.txt:stream）等写进去
  // 却看不见的形态。目前所有调用点传的都是我们自己的文件名，属于纵深防御。
  const nameBad = pathGuard.checkFileName(path.basename(String(dest || '')));
  if (nameBad) throw pathGuard.err(nameBad.code, nameBad.reason);
  const dir = path.dirname(dest);
  await fsp.mkdir(dir, { recursive: true });
  /* 【目标是目录时必须在写之前拒绝】
   * 第四轮审查（纯函数+实测复现）：dest 若是已存在的目录，
   *   fsp.rename(tmp, dest)        → EPERM（文件不能覆盖目录）
   *   fsp.rename(dest, bak)        → **成功**（把用户的目录改成 .hehe-bak-*）
   *   fsp.rename(tmp, dest)        → 成功（原位置多出一个文本文件）
   *   fsp.rm(bak,{force:true})     → EISDIR 失败，被 .catch 吞掉
   * 最后 handler 返回成功 —— 用户的目录被藏成备份、原路径变文件，界面却报成功。
   * 不能把不变式（失败可回滚）建立在调用方的自觉上。 */
  let dstStat = null;
  try {
    dstStat = await fsp.lstat(dest);
    if (dstStat.isDirectory()) {
      throw pathGuard.err('DEST_IS_DIR', '目标是目录，不能写入文件：' + dest, '请换一个文件名');
    }
  } catch (e) {
    if (e && e.code === 'DEST_IS_DIR') throw e;
    /* ENOENT 与 EPERM 都继续走原流程：rename 会给出更准确的错误。 */
  }
  const tag = process.pid + '-' + Date.now() + '-' + crypto.randomBytes(3).toString('hex');
  const tmp = tempNames.writeTmp(dest, tag);
  try {
    if (encoding) await fsp.writeFile(tmp, data, encoding);
    else await fsp.writeFile(tmp, data);
  } catch (err) { await fsp.rm(tmp, { force: true }).catch(() => {}); throw err; }
  try {
    const now = await fsp.lstat(dest).catch(() => null); if (!dstStat ? !!now : (!now || now.isDirectory() || now.dev !== dstStat.dev || now.ino !== dstStat.ino || now.size !== dstStat.size || now.mtimeMs !== dstStat.mtimeMs)) { await fsp.rm(tmp, { force: true }).catch(() => {}); throw new Error('写入期间目标位置出现了新文件/目录或被替换，已中止，未覆盖：' + dest); }
    await fsp.rename(tmp, dest);   // POSIX 语义：直接覆盖
    return dest;
  } catch (err) {
    if (!dstStat) { await fsp.rm(tmp, { force: true }).catch(() => {}); throw err; }
    const cur = await fsp.lstat(dest).catch(() => null); if (cur && (cur.isDirectory() || cur.dev !== dstStat.dev || cur.ino !== dstStat.ino || cur.size !== dstStat.size || cur.mtimeMs !== dstStat.mtimeMs)) { await fsp.rm(tmp, { force: true }).catch(() => {}); throw new Error('写入期间目标文件被替换或修改，已中止，未覆盖：' + dest); }
    // Windows：目标已存在时 rename 失败。绝不能「先 rm(dest) 再 rename」——
    // 那样中途失败会留下空目录项，原文件永久丢失。
    // 改为把原文件挪到备份名，新文件就位后再删备份。
    const bak = tempNames.writeBak(dest, tag);
    let moved = false;
    try {
      await fsp.rename(dest, bak);
      moved = true;
      const m = await fsp.lstat(bak).catch(() => null); if (!m || m.isDirectory() || m.dev !== dstStat.dev || m.ino !== dstStat.ino || m.size !== dstStat.size || m.mtimeMs !== dstStat.mtimeMs) { try { await fsp.rename(bak, dest); } catch (e4) { await fsp.rm(tmp, { force: true }).catch(() => {}); const e = /** @type {Error & {code?:string}} */ (new Error('写入失败且原文件回滚失败。原文件已保全在：' + bak + '（请手动改回原名）')); e.code = 'ROLLBACK_FAILED'; throw e; } await fsp.rm(tmp, { force: true }).catch(() => {}); throw new Error('写入期间目标文件被替换或修改，已中止，未覆盖：' + dest); }
    } catch (e2) { /* 目标不存在或无法改名，直接尝试下一步 */ }
    try {
      await fsp.rename(tmp, dest);
      if (moved) await fsp.rm(bak, { force: true }).catch(() => {});
      return dest;
    } catch (err2) {
      // 新文件没能就位：把原文件搬回去。若搬回**也失败**，绝不能静默吞掉 ——
      // 原文件还躺在 .hehe-bak-* 隐藏文件里，按原路径找不到，等同于丢失。
      // 必须把备份路径明确告诉用户。
      if (moved) {
        try {
          await fsp.rename(bak, dest);
        } catch (e3) {
          await fsp.rm(tmp, { force: true }).catch(() => {});
          /* code 是本项目 IPC 错误载荷的约定（见 lib/errors.js 的 toPayload），
           * 所以它挂在 Error 上；类型上要显式声明，否则 checkJs 会把
           * 「给原生 Error 加自定义字段」当成缺陷。 */
          const e = /** @type {Error & {code?:string}} */ (
            new Error('写入失败且原文件回滚失败。原文件已保全在：' + bak + '（请手动改回原名）'));
          e.code = 'ROLLBACK_FAILED';
          throw e;
        }
      }
      await fsp.rm(tmp, { force: true }).catch(() => {});
      throw err2;
    }
  }
}
handle(CH.FS.WRITE_TEXT, async (e, p, content) => { await writeFileAtomic(p, content, 'utf8'); return true; });
/* 读文件 → base64。
 *
 * 【第三个参数 maxBytes：只要文件开头 N 字节】
 * 调用方「按拍摄时间批量重命名」只需要 EXIF，而 EXIF 的 APP1 段紧跟在 SOI
 * 之后（EXIF 规范就是这么规定的），几 KB 就够 —— 一张 5MB 的照片 × 500 张，
 * 整份读进来是 2.5GB IO。
 *
 * 【为什么以前这个参数"传了但没用"】
 * 渲染层早就在传 65536，但 handler 签名只有 (e, p)，第三参被 IPC 丢掉且
 * 不报错。于是那行"只读文件头 64KB"的注释描述的是一个不存在的优化，
 * 而下面这个真缺陷（渲染层把 {b64,size} 当字符串）也因此没人发现：
 * 反正读多读少都走 catch 退路，看不出差别。参数被静默丢弃这种事，
 * 类型系统看不见、跑起来也不报错，只能靠「注释说的和代码做的是不是一回事」的对账去抓。
 *
 * @param {number} [maxBytes] 可选：只读前 N 字节（超出文件大小时按文件大小）
 */
handle(CH.FS.READ_FILE_B64, async (e, p, maxBytes) => {
  const st = await fsp.stat(p);
  if (st.size > BIN_LIMIT) throw new Error('文件超过 64MB 限制');
  /* 传入非法值（NaN / 负数 / 字符串）一律当"没传"，退回整读 ——
   * 静默读成 0 字节比多读 5MB 危险得多：前者会让 EXIF 永远解析不出来。 */
  const want = Number(maxBytes);
  const head = Number.isFinite(want) && want > 0 ? Math.min(Math.floor(want), st.size) : 0;
  if (!head || head >= st.size) {
    return { b64: (await fsp.readFile(p)).toString('base64'), size: st.size };
  }
  /* 只读前 head 字节。用 open + read 而不是 readFile + subarray：
   * 后者仍然把整个文件读进内存，省不了 IO 也省不了内存。 */
  const fh = await fsp.open(p, 'r');
  try {
    const buf = Buffer.alloc(head);
    const { bytesRead } = await fh.read(buf, 0, head, 0);
    return { b64: buf.subarray(0, bytesRead).toString('base64'), size: st.size };
  } finally {
    await fh.close();
  }
});
handle(CH.FS.WRITE_FILE_B64, async (e, p, b64) => {
  /* 【空内容必须拒绝：写成功一个 0 字节文件比报错更难查】
   * 调用方普遍是 `canvas.toDataURL(...).split(',')[1]` 或 arrayB64(bytes)。
   * 画布超限（单边 >32767 或面积 >2.68 亿像素）时 toDataURL **不抛错**，
   * 而是返回 "data:," —— split 之后就是空串；而 Buffer.from('', 'base64')
   * 是完全合法的 0 字节 Buffer，writeFileAtomic 照常成功、IPC 返回 true，
   * 界面还会 toast「已保存」。用户拿到 0 字节的 PNG/PDF，打开是空白，
   * 比当场看到一句「转换失败」难排查得多。
   * 非字符串同理：Buffer.from(undefined, 'base64') 抛的是英文 TypeError。 */
  if (typeof b64 !== 'string') {
    throw new Error('写入内容无效：需要 base64 字符串，实际收到 ' + (b64 === null ? 'null' : typeof b64));
  }
  if (!b64) throw new Error('写入内容为空：转换没有产出数据（画布或源文件过大、编码失败时会这样）');
  await writeFileAtomic(p, Buffer.from(b64, 'base64'));
  return true;
});
handle(CH.FS.STAT, async (e, p) => { const st = await fsp.stat(p); return { size: st.size, mtime: st.mtimeMs, isDir: st.isDirectory() }; });
/* 批量取体积/类型：文件列表一次拖入 500 个文件时，逐个 fs:stat 就是 500 次
 * IPC 往返，主进程排队处理，列表体积长时间停在「…」。
 * 这里一次传一批（渲染层按 50 个一批分片），并发受限地 stat，
 * 单个路径失败只让那一项返回 null，不打断整批。
 * 【为什么限并发】500 个路径全开 Promise 会瞬间打满文件句柄；
 * 8 路足够快，也不会挤掉主进程里别的 IO。 */
handle(CH.FS.STAT_MULTI, async (e, paths) => {
  const list = Array.isArray(paths) ? paths : [];
  /* 一次最多 2000 个。
   *
   * 上限存在的理由：这个通道是渲染层传什么主进程就 stat 什么，没有天花板。
   * 正常用法（最近文件、工具页几十个）离 2000 很远；一旦哪里写错把整盘
   * 的结果全投进来（或用户选了上万项的目录），主进程会被这 8 路 worker
   * 长时间占住 —— 那是唯一跑 IPC 的进程，它忙起来整个界面都在排队。
   * 直接报错比默默卡住好查：报错能指出「谁传多了」，卡住只能靠猜。
   * 阈值取 2000：比任何现实调用高一个量级，又不至于让主进程排太久。 */
  const MAX_STAT_BATCH = 2000;
  if (list.length > MAX_STAT_BATCH) {
    throw new Error('批量查询文件信息一次最多 ' + MAX_STAT_BATCH + ' 个，收到 ' + list.length + ' 个');
  }
  const CONCURRENCY = 8;
  const out = new Array(list.length).fill(null);
  let idx = 0;
  async function worker() {
    while (true) {
      const i = idx++;
      if (i >= list.length) return;
      try {
        const st = await fsp.stat(list[i]);
        out[i] = { size: st.size, mtime: st.mtimeMs, isDir: st.isDirectory() };
      } catch (err) {
        out[i] = null; // 不存在/无权限：只影响这一项
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, list.length || 1) }, worker));
  return out;
});
handle(CH.FS.EXISTS, async (e, p) => { try { await fsp.access(p); return true; } catch (err) { return false; } });
handle(CH.FS.LIST, async (e, p) => {
  const names = await fsp.readdir(p, { withFileTypes: true });
  const out = [];
  for (const d of names) {
    const full = path.join(p, d.name);
    try {
      const st = await fsp.stat(full);
      out.push({ name: d.name, path: full, isDir: d.isDirectory(), isLink: d.isSymbolicLink(), size: st.size, mtime: st.mtimeMs });
    } catch (err) { out.push({ name: d.name, path: full, isDir: d.isDirectory(), isLink: d.isSymbolicLink(), size: 0, mtime: 0 }); }
  }
  out.sort((a, b) => (b.isDir - a.isDir) || a.name.localeCompare(b.name, 'zh'));
  return out;
});
handle(CH.FS.MKDIR, async (e, p) => {
  if (typeof p !== 'string' || !p.trim()) throw new Error('缺少目录路径');
  /* 写文件/删除都有闸门，mkdir 原来裸跑：可以往受保护目录里建新目录。
   * 只拒绝系统保护位置，用户正常目录（含已存在）不受影响（R24-13）。 */
  const prot = pathGuard.isProtectedForModify(p);
  if (prot.protected || pathGuard.isCriticalPath(p)) {
    throw new Error('该位置受系统保护，不能创建目录：' + (prot.reason || p));
  }
  await fsp.mkdir(p, { recursive: true });
  return true;
});
// Unix 的 rename() 目标存在就覆盖，Windows 上 Node 也照这个语义走：
// 批量改名/改后缀撞上已存在的同名文件时，会把别人的文件悄无声息地抹掉。
// 这里默认拒绝覆盖（overwrite 需显式传 true），把“静默毁文件”变成可见的错误。
handle(CH.FS.RENAME, async (e, from, to, overwrite) => {
  if (typeof from !== 'string' || !from.trim() || typeof to !== 'string' || !to.trim()) throw new Error('缺少重命名路径');
  /* 闸门必须在 path.resolve 之前看原始串：`D:foo` 会被 resolve 成
   * 「D 盘当前目录\foo」，随后传给 checkDeletable/checkOverwritable 的
   * 已经是一个正常的绝对路径，盘符相对检查就永远看不到了。 */
  for (const [label, raw] of [['源路径', from], ['目标路径', to]]) {
    if (pathGuard.isDriveRelativePath(raw.trim())) {
      throw pathGuard.err('DRIVE_RELATIVE', label + '是盘符相对路径（如 D:foo），含义不明确，请使用 D:\\... 这样的完整路径');
    }
  }
  const rf = path.resolve(from), rt = path.resolve(to);
  if (rf === rt) return true;
  /* 【重命名不能变成跨目录移动】
   * 批量改名页的前缀/后缀/替换框都是自由文本，用户（或剪贴板里带路径的
   * 一段文字）只要混进一个 `\\` 或 `/`，拼出来的目标就从「同目录换名」
   * 变成了「移动到别处」；再配合 `..` 甚至能把文件搬出当前目录。
   * 本项目所有 FS.RENAME 调用点（批量改名/改后缀/冲突临时名/链式输出）
   * 都只在同目录内换名，因此把父目录不同一律拒绝，既挡住误操作，也把
   * 通道的语义收紧到名字本身。 */
  if (path.dirname(rf).toLowerCase() !== path.dirname(rt).toLowerCase()) {
    throw new Error('重命名只允许在同一目录内修改文件名，不能移动到其它目录：' + to);
  }
  const renameNameBad = pathGuard.checkFileName(path.basename(rt));
  if (renameNameBad) throw pathGuard.err(renameNameBad.code, renameNameBad.reason);
  /* 源侧也要过闸门：只校验目标会让「把 C:\Windows\System32\x 改名到用户目录」
   * 变成可用操作 —— 文件没被覆盖，但被搬出了系统目录。 */
  const srcGuard = pathGuard.checkDeletable(rf, false);
  if (srcGuard) throw pathGuard.err(srcGuard.code, srcGuard.reason, '请换一个源路径（不要指向系统目录或盘符根）');
  /* 【纯大小写改名必须放行】Windows 文件系统大小写不敏感：
   * 磁盘上只有 FILE.TXT 时 fs.existsSync('file.txt') 同样返回 true，
   * 于是「批量转小写/转大写」「.JPG → .jpg」这类改名会被下面那句
   * 「目标文件已存在」全部拒绝 —— 报错指向一个并不存在的冲突。
   * 判据：两个路径解析后除了大小写完全相同，即视为同一文件的重命名，
   * 底层 rename 在 NTFS 上能正确改写大小写。
   * 只放宽「忽略大小写后完全相同」的情形；FILE.TXT → OTHER.TXT 仍然拒绝。
   *
   * 【这道闸门必须放在大小写分支之前】
   * 纯大小写改名虽然不会新建路径，但它同样是"往 rt 这个位置写"，
   * 而 rt 与 rf 只差大小写 —— 也就是说如果不拦，就能把一个文件
   * 改成系统目录里某个文件的镜像名（例如把 C:\evil.exe 改成 C:\Windows\x.exe
   * 只有在大小写不同时才走得通，这恰恰是要防的那类事情）。
   * 放在前面既能拦住越权目标，又不会挡住正常的同目录改名
   * （同一目录里的正常改名，rf 与 rt 都在同一个"可写"位置）。 */
  const guard = pathGuard.checkOverwritable(rt);
  if (guard) {
    throw pathGuard.err(guard.code, guard.reason, '请换一个目标路径（不要指向系统目录或盘符根）');
  }
  if (rf.toLowerCase() === rt.toLowerCase()) {
    await fsp.rename(from, to);
    return true;
  }
  if (!overwrite && fs.existsSync(to)) {
    throw new Error('目标文件已存在，为避免覆盖已拒绝：' + to);
  }
  await fsp.rename(from, to);
  return true;
});
// 删除文件/目录。路径来自渲染层，必须设闸门：
//   - 递归删除整个磁盘根目录、系统关键目录、用户主目录 -> 直接拒绝
//   - 非递归删除单个文件时，仍然要挡住关键目录里的文件
// 原实现是 fsp.rm(p, {recursive, force:true}) 裸调用，
// 配合高危开关「文件删除」一旦开启，构造路径就能删掉 C:\Users 或整个 C 盘。
handle(CH.FS.DELETE, async (e, p, recursive) => {
  const bad = pathGuard.checkDeletable(p, recursive);
  if (bad) throw pathGuard.err(bad.code, bad.reason, '如确需删除该路径，请手动在资源管理器中操作');
  await fsp.rm(p, { recursive: !!recursive, force: true });
  return true;
});
handle(CH.FS.OPEN_PATH, async (e, p, opts) => {
  if (typeof p !== 'string' || !p.trim() || !path.isAbsolute(p)) throw new Error('需要绝对路径');
  /* 【通用“打开”也守代码/脚本这条线】
   * 超级拖拽的 SUPER.OPEN 已经在 R227 收紧了默认分支，但文件搜索、快捷启动
   * 等入口仍走这条更通用的 FS.OPEN_PATH。用户在搜索结果里点一下 .py/.bat，
   * Windows 的默认关联可能直接交给解释器执行，而不是打开编辑器。
   * 这里只拦「代码默认关联可能执行」与「脚本」两类；程序/安装包仍是用户
   * 明确选择后的行为，快捷启动与系统面板则通过 allowUnsafe 明确放行。
   * 这不是替代路径守卫：p 仍必须来自绝对路径，shell.openPath 的错误照常上抛。 */
  const allowUnsafe = !!(opts && opts.allowUnsafe === true);
  if (!allowUnsafe) {
    let isDir = false;
    try { isDir = (await fsp.lstat(p)).isDirectory(); } catch (err) { /* 不存在时交给 shell 给出更具体的错误 */ }
    const kind = FileKind.kindOf(p, { isDir });
    if (kind.unsafeDefault || kind.risk === 'script') {
      throw new Error('这是代码或脚本文件，系统默认打开可能直接执行；请用编辑器或「快捷启动」明确打开');
    }
  }
  const err = await shell.openPath(p);
  if (err) throw new Error(err);
  return true;
});
handle(CH.FS.SHOW_ITEM, (e, p) => { shell.showItemInFolder(p); return true; });
// 只允许 http/https：shell.openExternal 会把任意协议交给系统处理，
// file:// 能直接打开本地文件，smb:// / ms-msdt: 等还能被系统协议处理器放大成提权或 RCE 链。
handle(CH.SHELL.OPEN_URL, async (e, url) => {
  const s = String(url || '').trim();
  let u;
  try { u = new URL(s); } catch (err) { throw new Error('网址格式不正确'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('只允许打开 http/https 网址');
  await shell.openExternal(u.toString());
  return true;
});
/* 唯一名生成：实现已抽到 lib/fs-ops.js（与 test-round2-fixes 共享同一份，
 * 避免测试复刻逻辑导致「改了主实现、测试照旧全绿」的假绿）。 */
handle(CH.FS.UNIQUE_PATH, async (e, p) => fsOps.uniquePath(p));

/* recursive walk with cancel + progress */
async function walkDir(root, opts, onItem) {
  const cancel = opts && opts._cancelRef;
  /* maxDepth 来自渲染层且没有类型约束：`'abc'` 会让 `depth > 'abc'` 恒为 false，
   * 从而完全失去深度上限。这里统一夹成非负整数，非法值退回默认 64。 */
  const maxDepthRaw = Number(opts && opts.maxDepth);
  const maxDepth = Number.isFinite(maxDepthRaw) ? Math.max(0, Math.floor(maxDepthRaw)) : 64;
  let dirs = 0, files = 0, total = 0;
  async function rec(dir, depth) {
    if (cancel && cancel.canceled) return;
    if (depth > maxDepth) return;
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch (err) { return; }
    for (const d of entries) {
      if (cancel && cancel.canceled) return;
      const full = path.join(dir, d.name);
      /* 链接一律不跟随：junction 指向祖先会形成无限循环，也会把目标卷的
       * 内容重复计入本树。Dirent 的 isSymbolicLink 对 junction 同样为 true，
       * 必须在 isDirectory 之前判断（否则 Windows 上会被当普通目录递归）。 */
      if (d.isSymbolicLink()) continue;
      if (d.isDirectory()) {
        dirs++;
        if (onItem) await onItem({ type: 'dir', path: full, depth });
        await rec(full, depth + 1);
      } else if (d.isFile()) {
        let size = 0;
        try { size = (await fsp.stat(full)).size; } catch (err) {}
        files++; total += size;
        if (onItem) await onItem({ type: 'file', path: full, size, depth });
      }
    }
  }
  await rec(root, 0);
  return { dirs, files, total };
}

/* disk/tree analysis job */
handle(CH.FS.SCAN_TREE, async (e, root, opts = {}) => {
  opts = opts || {};
  /* 先归一、再登记 job。原来先 jobs.set()，随后 normalizeRootForScan()
   * 抛错时 try/finally 还没进入，这个 id 会永久留在 jobs 里；后续
   * 「取消全部任务」会拿到一个永远无法结束的任务。 */
  const scanRoot = normalizeRootForScan(root);
  const id = 'scan' + ctx.nextJobSeq();
  const cancelRef = { canceled: false };
  jobs.set(id, { cancel: () => { cancelRef.canceled = true; } });
  setLatestCancelable(() => { cancelRef.canceled = true; });
  /* 【根路径必须先归一，尤其是去掉尾随分隔符】
   * 原实现拿 root **原样**用，而聚合祖先时是这样判包含的：
   *     while (cur.length >= root.length) { ... }
   * 用**字符串长度**做包含判断。当 root = 'D:\foo\'（用户从地址栏复制
   * 过来就带尾斜杠，而占位提示写的正是「如 D:\」）时：
   *   root.length = 8，而 path.dirname('D:\foo\a.txt') = 'D:\foo'（长度 7），
   *   7 >= 8 为假 → 循环一次都不进 → 根目录累计恒为 0。
   * 同理 dirSize 的键是带尾斜杠的原字符串，而 cur 不带，dirSize.has(cur)
   * 永远不命中 —— 不是"算错一点"，而是这一整支统计全是 0。
   * 现在：先 path.resolve 归成绝对路径，再去掉尾随分隔符（盘符根本身除外）；
   * 包含判断改成 cur === root || cur.startsWith(root + sep)。
   * 返回的 root 也用归一后的值，界面显示才与实际统计口径一致。 */
  const dirSize = new Map();
  let files = 0, totalSize = 0, dirCount = 0, lastEmit = 0;
  const topFiles = [];
  try {
    /* 【遍历也必须用归一后的根】
     * 聚合祖先用的是绝对路径 scanRoot，而这里原来用原始 root 遍历：
     * 传相对路径（界面输入框里手打 "photos"）时 item.path 也是相对的，
     * path.dirname 得到 "photos\\sub"，与 "D:\\...\\photos" 永远不相等 ——
     * 文件总数与总体积仍是对的（那是直接累加的），但**每个目录的体积全是 0**，
     * 界面上的「目录占用排行」整块失真。实测（探针）：相对根返回
     *   topDirs: [{ path: "hehe-probe-xxx\\sub", size: 0 }]
     * 改成 scanRoot 之后，item.path 与聚合键出自同一套路径。 */
    await walkDir(scanRoot, { maxDepth: opts.maxDepth ?? 64, _cancelRef: cancelRef }, async (item) => {
      if (item.type === 'dir') {
        dirCount++;
        dirSize.set(item.path, 0);
      } else {
        files++; totalSize += item.size;
        topFiles.push({ path: item.path, size: item.size });
        if (topFiles.length > 400) { topFiles.sort((a, b) => b.size - a.size); topFiles.length = 200; }
        // aggregate to ancestors
        let cur = path.dirname(item.path);
        while (cur === scanRoot || cur.startsWith(scanRoot + path.sep)
               || cur === path.parse(cur).root) {
          if (dirSize.has(cur)) dirSize.set(cur, dirSize.get(cur) + item.size);
          if (cur === path.parse(cur).root || cur === scanRoot) break;
          const parent = path.dirname(cur);
          if (parent === cur) break;
          cur = parent;
        }
      }
      if (onProgressTick(item)) emitProgress();
    });
    function onProgressTick(item) { return item.type === 'file'; }
    function emitProgress() {
      const now = Date.now();
      if (now - lastEmit > 250) { lastEmit = now; send('job:progress', { id, kind: 'scan', files, size: totalSize }); }
    }
  } finally { jobs.delete(id); }
  topFiles.sort((a, b) => b.size - a.size);
  const topDirs = [...dirSize.entries()].filter(([p]) => p !== scanRoot).map(([p, size]) => ({ path: p, size }))
    .sort((a, b) => b.size - a.size).slice(0, 30);
  if (cancelRef.canceled) throw new Error('已取消');
  return { id, root: scanRoot, totalSize, files, dirCount, topFiles: topFiles.slice(0, 30), topDirs };
});

/* ================= 空间分析器的「下钻」：列出一个目录的直接子项 =================
 *
 * 为什么需要独立通道：scan-tree 只返回「全树 TOP N 文件夹」，用户点不进下一层。
 * 下钻要的是「当前这一层的每个子项多大」，而且必须**逐层按需算** ——
 * 一次性把整棵树的每个目录都列出来，在几十万文件的盘上既慢又占内存。
 *
 * 口径与 scan-tree 一致：目录用 dirSizeFast（递归累计），文件用 stat。
 * 符号链接/设备直接跳过 —— 它们的体积口径不确定，宁可少一行也不猜。
 */
handle(CH.FS.DIR_CHILDREN, async (e, dir, opts = {}) => {
  const abs = normalizeRootForScan(dir);
  /* 任务前缀必须与 scan-tree 区分：test-job-stream-isolation 会做「前缀无重复」
   * 的对账，复用 'scan' 会被判成重复声明（两个算法不该共用一个 id 空间）。 */
  const id = 'dirscan' + ctx.nextJobSeq();
  const cancelRef = { canceled: false };
  jobs.set(id, { cancel: () => { cancelRef.canceled = true; } });
  setLatestCancelable(() => { cancelRef.canceled = true; });
  const limit = Math.min(500, Math.max(1, Number(opts && opts.limit) || 200));
  let children = [];
  let files = 0, totalSize = 0, lastEmit = 0;
  /* 分区容量：用 fsp.statfs（Node 原生，不需要 PowerShell）。
   * 取不到就返回 null，界面照实说「取不到」，不编一个假百分比。 */
  let volume = null;
  try {
    const st = await fsp.statfs(abs);
    volume = { total: Number(st.bsize) * Number(st.blocks), free: Number(st.bsize) * Number(st.bavail) };
  } catch (err) { volume = null; }
  try {
    let entries;
    try { entries = await fsp.readdir(abs, { withFileTypes: true }); }
    catch (err) { throw new Error('无法读取目录（可能没有权限）：' + abs + '（' + err.code + '）'); }
    for (const ent of entries) {
      if (cancelRef.canceled) break;
      const full = path.join(abs, ent.name);
      let size = 0, n = 0, isDir = false, mtime = 0, trunc = false;
      try {
        if (ent.isDirectory()) {
          isDir = true;
          const r = await dirSizeFast(full);
          size = r.size; n = r.files; trunc = !!r.truncated;
          /* 【目录也要带 mtime】定时备份页的「最近备份」按 mtime 倒序排、并显示
           * 备份时间，而这里原来只给文件取 mtime —— 目录项的 mtime 恒为 undefined，
           * 排序失真、时间列永远显示「—」。目录本来就要 walk 一遍算体积，
           * 多一次 stat 的代价可以忽略。 */
          try { const st = await fsp.stat(full); mtime = st.mtimeMs || 0; } catch (err) {}
        } else if (ent.isFile()) {
          const st = await fsp.stat(full);
          size = st.size; n = 1; mtime = st.mtimeMs || 0;
        } else {
          continue;   // 链接 / 设备：体积口径不确定，不猜
        }
      } catch (err) { continue; }
      files += n; totalSize += size;
      const child = { name: ent.name, path: full, isDir, size, files: n, mtime };
      /* 只在真的撞到 5 万文件上限时才带这个标记：界面据此把体积显示成「≥ X（未完全统计）」，
       * 而不是让所有行都多一个恒为 false 的字段。 */
      if (trunc) child.sizeTruncated = true;
      children.push(child);
      const now = Date.now();
      /* 进度事件的 kind 必须与 scan-tree 区分开：渲染层的「扫描中…」文案
       * 是按 kind='scan' 订阅的，下钻时复用同一个 kind 会把
       * 「完成：N 个文件…」覆盖成「已扫描 1 个文件…」（真机 CDP 验证时抓到）。 */
      if (now - lastEmit > 200) {
        lastEmit = now;
        try { send('job:progress', { id, kind: 'dirscan', files, size: totalSize }); } catch (err) {}
      }
    }
  } finally { jobs.delete(id); }
  if (cancelRef.canceled) throw new Error('已取消');
  children.sort((a, b) => b.size - a.size);
  const truncated = children.length > limit;
  if (truncated) children = children.slice(0, limit);
  return { id, dir: abs, parent: path.dirname(abs), totalSize, files, children, truncated, volume };
});

/* 扫描用的根路径归一：绝对化 + 去尾随分隔符（盘符根本身保留 'X:\' 形态）。 */
function normalizeRootForScan(root) {
  /* 空串 / 非字符串 / `D:foo` 都不能落到 path.resolve('') 或盘符当前目录：
   * 那样会把应用 cwd 当成扫描根，用户看到的是「为什么扫出来一堆陌生文件」，
   * 空目录工具还可能把这些目录列进待删除清单。 */
  if (typeof root !== 'string' || !root.trim()) throw new Error('扫描根目录不能为空');
  const rawRoot = root.trim();
  if (/^[A-Za-z]:(?![\\/])/.test(rawRoot)) throw new Error('盘符相对路径有歧义，请使用 D:\\... 这样的完整路径');
  let s = path.resolve(rawRoot);
  const volRoot = path.parse(s).root;
  /* path.resolve 对 'D:\foo\' 已经会去掉尾斜杠；这里额外处理
   * 用户可能传的正斜杠与重复分隔符（'D:/foo//' 之类）。 */
  if (s.length > volRoot.length && /[\\/]$/.test(s)) s = s.slice(0, -1);
  return s;
}

/* empty dirs */
handle(CH.FS.SCAN_EMPTY_DIRS, async (e, root) => {
  /* 同 scan-tree：先归一。空目录清单会被渲染层原样送回 fs:delete-empty，
   * 相对路径在那里会按主进程 cwd 解析 —— 列出来的目录一个也删不掉，
   * 报的错却是「路径不存在」，用户根本猜不到是入口少了归一。 */
  const scanRoot = normalizeRootForScan(root);
  const id = 'empty' + ctx.nextJobSeq();
  const cancelRef = { canceled: false };
  jobs.set(id, { cancel: () => { cancelRef.canceled = true; } });
  setLatestCancelable(() => { cancelRef.canceled = true; });
  const empty = [];
  const isScanRoot = (p) => path.resolve(p) === scanRoot;
  async function rec(dir, depth) {
    if (cancelRef.canceled) return false;
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch (err) { return false; }
    if (entries.length === 0) {
      /* 扫描根自身即使为空也不放进待删清单：用户是来清“根下的空目录”，
       * 不是来删自己刚选中的根。否则点一次清理会把选中目录本身删掉。 */
      if (!isScanRoot(dir)) empty.push({ path: dir, depth });
      return true;
    }
    let hasFile = false;
    for (const d of entries) {
      const full = path.join(dir, d.name);
      /* 与 scan-tree / dedupe 同一口径：链接和 junction 一律不递归。
       * 这里原来直接按 isDirectory() 下钻，junction 成环会把扫描卡死；
       * 更糟的是把链接目标里的空目录列进「可删空目录」清单。 */
      if (d.isSymbolicLink()) { hasFile = true; continue; }
      if (d.isDirectory()) { const childEmpty = await rec(full, depth + 1); if (!childEmpty) hasFile = true; }
      else hasFile = true;
    }
    if (!hasFile && !cancelRef.canceled && !isScanRoot(dir)) { empty.push({ path: dir, depth }); return true; }
    return false;
  }
  try { await rec(scanRoot, 0); } finally { jobs.delete(id); }
  if (cancelRef.canceled) throw new Error('已取消');
  empty.sort((a, b) => b.depth - a.depth);
  return { dirs: empty };
});
handle(CH.FS.DELETE_EMPTY, async (e, dirs) => {
  let deleted = 0; const errors = [];
  /* 【入参必须是字符串数组 —— 这里曾出现过「一个都删不掉还报成功」】
   * 渲染层早期把扫描结果 { path, depth } 对象数组原样发过来，
   * 于是 checkDeletable(obj) 里 String(obj) 变成 "[object Object]" 一路放行，
   * fsp.rmdir(obj) 抛 ERR_INVALID_ARG_TYPE 被 catch 收进 errors，deleted 恒 0。
   * 调用点已改对，这里再加一道显式校验：把「调用方传错类型」当场报出来，
   * 而不是靠 String() 悄悄降级成一个看起来正常、实际毫无意义的路径。 */
  if (!Array.isArray(dirs)) return { deleted: 0, errors: ['参数必须是路径数组'] };
  for (const p of dirs) { // deepest first (caller sorts)
    if (typeof p !== 'string' || !p.trim()) {
      errors.push(`非法参数：${typeof p === 'object' ? JSON.stringify(p) : String(p)}（路径必须是字符串）`);
      continue;
    }
    // 闸门：不允许删系统关键目录 / 盘符根 / 用户主目录本身
    const bad = pathGuard.checkDeletable(p, false);
    if (bad) { errors.push(`${p}: ${bad.reason}`); continue; }
    /* 删空目录。这里【不能】用 recursive:true 的 fsp.rm ——
     * 它会把目录里的内容一起删掉，语义完全不同（会毁数据）。
     * 实测（Node 24.19）：`await fsp.rm(dir, { recursive: false })` 对**目录**
     * 直接抛 ERR_FS_EISDIR（"Path is a directory"），并不会删掉目录；
     * 能删目录的只有 fsp.rmdir 或 recursive:true。
     * 所以要保住「只删空目录」的语义，rmdir 仍是唯一正确选择
     * （它在 Node 24 上只是被标记为将来可能弃用，并未移除）。
     * 降级分支原先又调了一次 rmdir —— 那等于是说「rmdir 没了就用 rmdir」，
     * 根本走不通；改成「先读目录确认确实为空，再尝试删除」的真实路径。 */
    try {
      if (typeof fsp.rmdir === 'function') {
        await fsp.rmdir(p);
      } else {
        // 降级：先读目录，确认确实是空的再删（绝不用 recursive:true）
        const ents = await fsp.readdir(p);
        if (ents.length !== 0) throw new Error('目录非空，跳过');
        await fsp.rm(p); // recursive 默认为 false，只删这个空目录
      }
      deleted++;
    } catch (err) { if (err.code !== 'ENOENT') errors.push(`${p}: ${fmtErr(err)}`); }
  }
  return { deleted, errors };
});

/* junk scan */
async function dirSizeFast(p, maxFiles = 50000) {
  let size = 0, files = 0;
  // 目标本身是文件时直接返回其大小（如缩略图缓存 .db 文件）
  try { const st = await fsp.stat(p); if (st.isFile()) return { size: st.size, files: 1, truncated: false }; } catch (err) { return { size: 0, files: 0, truncated: false }; }
  const stack = [p];
  while (stack.length) {
    const cur = stack.pop();
    let entries;
    try { entries = await fsp.readdir(cur, { withFileTypes: true }); } catch (err) { continue; }
    for (const d of entries) {
      const full = path.join(cur, d.name);
      if (d.isSymbolicLink()) continue;   // 链接不跟随：防 junction 环与跨卷重复计数
      if (d.isDirectory()) stack.push(full);
      else { try { size += (await fsp.stat(full)).size; files++; } catch (err) {} }
      if (files > maxFiles) return { size, files, truncated: true };
    }
  }
  return { size, files, truncated: false };
}
/* 【扫描结果要留下来，clean-junk 只认这一份】
 * 清扫通道的语义是「清临时文件 / 浏览器缓存 / 缩略图缓存」，能力范围很窄。
 * 但早期 renderer 直接把 targets 传回来，主进程只做了三道检查
 * （%TEMP% 白名单、checkDeletable、存在性）—— 没有任何「必须来自本次扫描」的校验。
 * 于是传 D:\\照片 或 C:\\Users\\me\\Documents\\工作 都能过：
 * keepRoot=false 时甚至 fsp.rm(abs, { recursive: true, force: true }) 连根删。
 * 对比 fs:delete 走的是 file-delete 门禁，这个通道的能力范围严重不匹配。
 * 现在缓存上一轮扫描的候选集合，clean-junk 只接受集合内的路径。 */
let junkScanCache = { at: 0, paths: new Set() };
/* 清理通道的路径比较键：绝对路径 + 统一分隔符 + 小写
 * （Windows 路径不区分大小写，纯字符串比较会被大小写变体绕过）。 */
function normForJunk(p) {
  try { return path.resolve(p).replace(/\//g, '\\').toLowerCase(); }
  catch (e) { return String(p == null ? '' : p).toLowerCase(); }
}
handle(CH.FS.SCAN_JUNK, async () => {
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const sysRoot = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
  const cands = [
    // 临时文件：**只扫本应用自己的产物**（hehe- 前缀白名单）。
    // 原实现把整个 os.tmpdir() 当成一个清理目标，keepRoot 模式下会把 %TEMP%
    // 下所有条目删光——实测本机 984 个条目里 908 个属于别的程序
    // （浏览器、Office、安装程序正在用的临时文件），全被误删。
    // v0.0.10 修过"清空整个 %TEMP%"，但这条路径绕过了那个白名单。
    { id: 'temp', label: '本应用临时文件', path: os.tmpdir(), ownOnly: true },
    { id: 'chrome', label: 'Chrome 浏览器缓存', path: path.join(local, 'Google', 'Chrome', 'User Data'), pattern: /Cache|Code Cache|GPUCache/ },
    { id: 'edge', label: 'Edge 浏览器缓存', path: path.join(local, 'Microsoft', 'Edge', 'User Data'), pattern: /Cache|Code Cache|GPUCache/ },
    { id: 'thumb', label: '缩略图缓存', path: path.join(local, 'Microsoft', 'Windows', 'Explorer'), pattern: /thumbcache|thumbcache_.*\.db/i },
    /* 【第四轮扩类别：安装包 / 更新缓存 / 系统日志 / WER】
     * 这四类是同类工具里最常见的空间占用项，但性质各不相同，必须分开标：
     *   · 安装包：**可能是用户还要装的程序** → 默认不勾选，只能手动勾；
     *   · 更新缓存 / 系统日志：需要管理员，删了系统会重建（日志排障时才要看）；
     *   · WER：崩溃报告，普通用户可删。
     * 注意 Downloads 可能被用户改到别的盘，这里按 %USERPROFILE%\Downloads 兜底 ——
     * 扫不到就是「没有可清理项」，不猜别的位置。 */
    { id: 'installers', label: '下载目录里的安装包', path: path.join(os.homedir(), 'Downloads'),
      filePattern: /\.(exe|msi|msix|appx|iso|zip|7z|rar)$/i, depth: 2, defaultOff: true,
      hint: '可能是你还要用的安装包，默认不勾选' },
    { id: 'wupdate', label: 'Windows 更新缓存', path: path.join(sysRoot, 'SoftwareDistribution', 'Download'),
      needsAdmin: true, hint: 'Windows 会在需要时重新下载' },
    { id: 'wintemp', label: '系统临时目录（Windows\\Temp）', path: path.join(sysRoot, 'Temp'), needsAdmin: true },
    { id: 'winlogs', label: '系统日志目录（Windows\\Logs）', path: path.join(sysRoot, 'Logs'),
      needsAdmin: true, hint: 'CBS 等日志，通常只在排障时才需要' },
    { id: 'wer', label: 'Windows 错误报告（WER）', path: path.join(local, 'Microsoft', 'Windows', 'WER') },
  ];
  const out = [];
  for (const c of cands) {
    const extra = { defaultOff: !!c.defaultOff, needsAdmin: !!c.needsAdmin, hint: c.hint || '' };
    if (c.ownOnly) {
      // 只列本应用自己的临时产物
      let size = 0, files = 0, truncated = false;
      const targets = [];
      const entries = await fsp.readdir(c.path).catch(() => []);
      for (const n of entries) {
        if (!isOwnTempName(n)) continue;   // 白名单：绝不动别人的东西
        const full = path.join(c.path, n);
        const lst = await fsp.lstat(full).catch(() => null); const r = !lst ? { size: 0, files: 0 } : lst.isSymbolicLink() ? { size: 0, files: 1 } : await dirSizeFast(full);
        size += r.size; files += r.files; if (r.truncated) truncated = true;
        targets.push(full);
      }
      if (files > 0) out.push(Object.assign({ id: c.id, label: c.label, path: c.path, size, files, targets, sizeTruncated: truncated }, extra));
      continue;
    }
    if (c.filePattern) {
      /* 下载目录里按扩展名找安装包：限深度（默认 2 层），避免把整个
       * "下载/项目/子项目" 翻个底朝天；只收文件，不收目录。 */
      let size = 0, files = 0;
      const targets = [];
      const maxDepth = Math.min(3, Math.max(1, Number(c.depth) || 2));
      const stack = [{ p: c.path, d: 0 }];
      while (stack.length) {
        const { p, d } = stack.pop();
        let entries;
        try { entries = await fsp.readdir(p, { withFileTypes: true }); } catch (err) { continue; }
        for (const ent of entries) {
          const full = path.join(p, ent.name);
          if (ent.isSymbolicLink()) continue;
          if (ent.isDirectory()) { if (d + 1 <= maxDepth) stack.push({ p: full, d: d + 1 }); }
          else if (ent.isFile() && c.filePattern.test(ent.name)) targets.push(full);
        }
      }
      for (const t of targets) {
        try { const st = await fsp.stat(t); size += st.size; files++; } catch (err) {}
      }
      if (files > 0) out.push(Object.assign({ id: c.id, label: c.label, path: c.path, size, files, targets, sizeTruncated: false }, extra));
      continue;
    }
    if (c.pattern) {
      // aggregate matching subdirs
      let size = 0, files = 0, truncated = false;
      const stack = [c.path];
      const targets = [];
      while (stack.length) {
        const cur = stack.pop();
        let entries; try { entries = await fsp.readdir(cur, { withFileTypes: true }); } catch (err) { continue; }
        for (const d of entries) {
          const full = path.join(cur, d.name);
          /* Chrome/Edge 的 User Data 下可能出现 junction；这里不跳过会顺着
           * 链接扫到别的卷，甚至成环。缓存清理只应命中扫描根内部真实目录。 */
          if (d.isSymbolicLink()) continue;
          if (d.isDirectory()) { if (c.pattern.test(d.name)) targets.push(full); else stack.push(full); }
          else if (c.pattern.test(d.name)) targets.push(full);
        }
      }
      for (const t of targets) { const r = await dirSizeFast(t); size += r.size; files += r.files; if (r.truncated) truncated = true; }
      if (files > 0) out.push(Object.assign({ id: c.id, label: c.label, path: c.path, size, files, targets, sizeTruncated: truncated }, extra));
    } else {
      const r = await dirSizeFast(c.path);
      if (r.files > 0) out.push(Object.assign({ id: c.id, label: c.label, path: c.path, size: r.size, files: r.files, targets: [c.path], sizeTruncated: !!r.truncated }, extra));
    }
  }
  /* 记下本轮扫描命中的全部候选路径，供 fs:clean-junk 校验来源。
   * 用绝对路径归一后的形态比较（大小写不敏感，符合 Windows 路径语义）。 */
  const cachePaths = new Set();
  for (const g of out) for (const t of (g.targets || [])) cachePaths.add(normForJunk(t));
  junkScanCache = { at: Date.now(), paths: cachePaths };
  return out;
});
handle(CH.FS.CLEAN_JUNK, async (e, targets, keepRoot) => {
  let cleaned = 0, bytes = 0, sizeTruncated = false; const errors = [];
  const tmpRoot = path.resolve(os.tmpdir());
  if (!Array.isArray(targets)) return { cleaned: 0, bytes: 0, errors: ['参数必须是路径数组'], sizeTruncated: false };
  for (const t of targets) {
    try {
      if (typeof t !== 'string' || !t.trim()) { errors.push(`非法参数：${String(t)}（路径必须是字符串）`); continue; }
      const abs = path.resolve(t);
      /* 【只接受本次扫描命中的候选，其他一律拒绝】
       * 这是能力范围的边界，不是可选的"额外保险"：
       * 这个通道叫「清理垃圾」，它该动的只有临时文件、浏览器缓存、缩略图缓存。
       * 缓存为空/过期（没扫过、刚启动或放置太久）时一律拒绝。 */
      if (!junkScanCache.paths.size) {
        errors.push(`${t}: 没有扫描结果作为依据，请先执行扫描`);
        continue;
      }
      if (!junkScanCache.at || Date.now() - junkScanCache.at > 30 * 60 * 1000) { errors.push(`${t}: 扫描结果已过期，请重新扫描`); continue; }
      if (!junkScanCache.paths.has(normForJunk(abs))) {
        errors.push(`${t}: 不在本次扫描结果内，拒绝清理（该功能只能清扫描出来的垃圾）`);
        continue;
      }
      // 最后一道防线：绝不允许把 %TEMP% 整体（或其子目录）当作清理目标。
      // %TEMP% 是全机器共享的，里面有别的程序正在用的文件。
      // 允许的只有「本应用自己的产物」这一项。
      const absKey = normForJunk(abs), tmpKey = normForJunk(tmpRoot);
      if (absKey === tmpKey || absKey.startsWith(tmpKey + path.sep.toLowerCase())) {
        const base = path.basename(abs);
        if (!isOwnTempName(base)) {
          errors.push(`${t}: 拒绝清理非本应用产物（%TEMP% 是全机器共享的）`);
          continue;
        }
      }
      // 系统关键目录也不许动
      const crit = pathGuard.checkDeletable(abs, true);
      if (crit) { errors.push(`${t}: ${crit.reason}`); continue; }
      /* 链接必须先 lstat 看穿：stat 会跟随 junction，keepRoot 分支会把链接目标里的内容递归删掉。 */
      const lst = await fsp.lstat(abs).catch(() => null);
      if (!lst) { errors.push(`${t}: 路径不存在`); continue; }
      /* 24 小时内使用过的本应用临时文件可能正在写入，手动清理也不能动。 */
      if ((absKey === tmpKey || absKey.startsWith(tmpKey + path.sep.toLowerCase())) && isOwnTempName(path.basename(abs)) && Date.now() - lst.mtimeMs <= 86400000) { errors.push(`${t}: 24 小时内使用过，暂不清理`); continue; }
      if (lst.isSymbolicLink()) {
        await fsp.unlink(abs);
        cleaned++;
        continue;
      }
      const beforeR = await dirSizeFast(abs);
      const before = beforeR.size;
      if (beforeR.truncated) sizeTruncated = true;
      const st = lst;
      if (st.isFile()) {
        await fsp.rm(abs, { force: true }); // 文件目标（缩略图缓存）直接删除
      } else if (keepRoot) {
        const entries = await fsp.readdir(abs);
        /* 【必须逐条容错】原来这里没有 try：一个被占用的文件就会让整个目标抛错，
         * 而前面**已经删掉**的条目既不计入 cleaned/bytes、也不告诉用户删了什么 ——
         * 用户只看到「清理失败」，重跑又卡在同一个文件上。失败的条目单独记进
         * errors，其余照常删除并计数。 */
        for (const n of entries) {
          const child = path.join(abs, n);
          try { await fsp.rm(child, { recursive: true, force: true }); }
          catch (e2) { errors.push(`${child}: ${fmtErr(e2)}`); }
        }
      } else {
        /* 【keepRoot=false 的「连根删」分支已移除】
         * 唯一调用方（js/tools/junk-clean.js）恒传 true，这个分支从来没被用过，
         * 而它是这个通道里最危险的一段（递归删除传入的整个目录）。
         * 删掉它，把这个能力范围外的入口直接消灭，而不是靠"没人传 false"。
         * 如将来真需要删整个根，请走 fs:delete（那条有完整的删除门禁）。 */
        errors.push(`${t}: 不支持删除根目录本身（只清理其中的内容）`);
        continue;
      }
      cleaned++; bytes += before;
    } catch (err) { errors.push(`${t}: ${fmtErr(err)}`); }
  }
  /* sizeTruncated：清前的体积统计撞到 dirSizeFast 的 5 万文件上限，bytes 是下限值 */
  return { cleaned, bytes, errors, sizeTruncated };
});

/* hash / encrypt / split / dedupe */
const HASH_ALGOS = ['md5', 'sha1', 'sha256', 'sha512'];
/* 单算法通道 fs:hash-file 已移除：渲染层早就改用 -multi 版本一次读盘算多个
 * 摘要（校验 1GB 文件要读 4GB 的老问题），全项目没有调用方了。 */
/* 多算法：**一次读盘**同时算 md5/sha1/sha256/sha512。
 *
 * 【为什么需要】原渲染层的文件校验页对同一个文件连续调用 4 次
 * `fs:hash-file`，每次都完整读一遍盘 —— 校验一个 1GB 文件要读 4GB。
 * 这里改成一次流式读取、多个 hasher 并行 update，磁盘 IO 降到 1/4。
 *
 * 【顺带修】原来用 `fs.statSync(p)` 在主进程同步阻塞：大文件操作期间
 * 整个 UI（含 1.5 秒一次的 sys:stats 推送）都会卡住。改成 await fsp.stat。 */
async function hashFileMulti(p, algos) {
  const list = (Array.isArray(algos) && algos.length ? algos : ['sha256']);
  for (const a of list) if (!HASH_ALGOS.includes(a)) throw new Error('不支持的算法: ' + a);
  const uniq = [...new Set(list)];
  const hashers = Object.fromEntries(uniq.map((a) => [a, crypto.createHash(a)]));
  const st = await fsp.stat(p);          // 异步，不阻塞事件循环
  /* 【必须登记成任务】原来只发进度、不进任务表：大文件算到一半，任务指示器里看不到、
   * job:kill 也找不到 id —— 用户只能干等或者强关窗口。id 用 'job' 前缀（哈希计算），
   * 分级是 bg（离页继续、指示器可见）。 */
  const id = 'job' + ctx.nextJobSeq();
  const cancelRef = { canceled: false };
  jobs.set(id, { cancel: () => { cancelRef.canceled = true; }, label: '哈希计算：' + path.basename(p) });
  setLatestCancelable(() => { cancelRef.canceled = true; });
  try {
    return await new Promise((resolve, reject) => {
      let done = 0, last = 0, settled = false;
      const rs = fs.createReadStream(p, { highWaterMark: 1 << 20 });
      const finish = (err, val) => {
        if (settled) return;
        settled = true;
        try { rs.destroy(); } catch (e) {}
        if (err) reject(err); else resolve(val);
      };
      rs.on('data', (chunk) => {
        /* 取消要能打断单个大文件：每个数据块看一眼，而不是等整个文件读完。 */
        if (cancelRef.canceled) return finish(new Error('已取消'));
        for (const a of uniq) hashers[a].update(chunk);
        done += chunk.length;
        if (Date.now() - last > 200) {
          last = Date.now();
          /* id 是任务 id（任务指示器/取消用），file 是源路径（渲染层按它认自己的进度） */
          send('job:progress', { id, kind: 'hash', file: p, done, total: st.size });
        }
      });
      rs.on('end', () => {
        const hex = {};
        for (const a of uniq) hex[a] = hashers[a].digest('hex');
        finish(null, { hex, size: st.size });
      });
      rs.on('error', (err) => finish(err));
    });
  } finally { jobs.delete(id); }
}
handle(CH.FS.HASH_FILE_MULTI, async (e, p, algos) => hashFileMulti(p, algos));

/* 单算法通道 fs:hash-text 已移除，理由同上：文本页走 -multi 版本。 */
// 一次算多个算法：文本页每次输入都要出 3 个摘要，逐个 invoke 会有 3 次 IPC 往返
handle(CH.FS.HASH_TEXT_MULTI, (e, text, algos = ['md5', 'sha1', 'sha256']) => {
  const out = {};
  const list = Array.isArray(algos) && algos.length ? algos : ['sha256'];
  for (const algo of list) {
    if (!HASH_ALGOS.includes(algo)) continue;
    out[algo] = crypto.createHash(algo).update(String(text ?? ''), 'utf8').digest('hex');
  }
  return out;
});

const ENC_MAGIC = Buffer.from('HEHEENC1');
const ENC_MAGIC_V2 = Buffer.from('HEHEENC2');
function deriveKey(password, salt) { return crypto.scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 }); }
async function cryptStream(p, outPath, password, decrypt) {
  const st = await fsp.stat(p);
  /* 【加密/解密输出同样要过路径闸门】
   * 对照 writeFileAtomic / FS.RENAME / MERGE_PARTS / ZIP.COMPRESS —— 它们都调了
   * checkOverwritable，唯独这里没有。后果分三层：
   *   · 输出可以选到系统关键目录（Windows / System32 …）而无人拦；
   *   · 能生成带尾点、尾空格的非法文件名（checkFileName 会拒，但没被调用），
   *     这类名字在资源管理器里存不住，用户以为加密成功了其实文件不见了；
   *   · 绕过渲染层直接构造 IPC 时，可覆盖任意路径上的已有文件 ——
   *     Windows 上 rename 到一个**已存在**的目标是静默覆盖（实测返回 0，
   *     目标原内容被替换），不是抛错。
   * 正常路径（js/tools/file-tools.js 走 dialog:save）因为原生保存框已经问过
   * 覆盖，用户感知不到差别；补这两道纯属把"界面乖"与"通道本身安全"对齐。 */
  const overwriteBad = pathGuard.checkOverwritable(outPath);
  if (overwriteBad) throw pathGuard.err(overwriteBad.code, overwriteBad.reason);
  const nameBad = pathGuard.checkFileName(path.basename(String(outPath || '')));
  if (nameBad) throw pathGuard.err(nameBad.code, nameBad.reason);
  if (path.resolve(p) === path.resolve(outPath)) throw new Error('输出路径不能与源文件相同');
  // Windows 大小写不敏感 + 结尾点/空格差异：realpath 归一后按小写比较，防止同名变体绕过
  let sameFile = false;
  /* 【用 pathGuard.canonical() 归一，而不是各自拼字符串】
   * 旧写法把 realpath(p) 与「realpath(目录) + sep + basename(out)」直接比 ——
   * 长度前缀（\\?\）、尾点尾空格、8.3 短名在这两条路径上的展开结果不一定一致，
   * 于是同一份文件可能被判成"不同"。canonical 是项目里统一的那份归一，
   * 判同源就用同一把尺子。 */
  try {
    sameFile = pathGuard.canonical(p) === pathGuard.canonical(outPath);
  } catch (e) { /* 输出目录尚不存在等情况按字符串比较兜底 */ }
  if (sameFile) throw new Error('输出路径不能与源文件相同');
  let srcStart = 0, srcEnd = st.size - 1, cipher, header = null, authenticated = true;
  if (!decrypt) {
    const salt = crypto.randomBytes(16), iv = crypto.randomBytes(16);
    header = Buffer.concat([ENC_MAGIC_V2, salt, iv]);
    cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(password, salt), iv);
    cipher.setAAD(header);
  } else {
    // 先读取 40 字节文件头，再从第 40 字节起进入解密管道
    /* 两版最小长度均为 56：40 字节头 + V1 的最小 CBC 块，
     * 或 40 字节头 + V2 的 16 字节认证标签（空明文也有标签）。 */
    const MIN_ENC_SIZE = 40 + 16;
    if (st.size < MIN_ENC_SIZE) throw new Error('文件不完整：加密文件至少应有 ' + MIN_ENC_SIZE + ' 字节（当前 ' + st.size + ' 字节），可能下载或复制时被截断');
    const fh = await fsp.open(p, 'r');
    const head = Buffer.alloc(40);
    try {
      const { bytesRead } = await fh.read(head, 0, 40, 0);
      if (bytesRead < 40) throw new Error('文件不完整：无法读取完整的加密文件头（只读到 ' + bytesRead + ' 字节）');
      authenticated = head.subarray(0, 8).equals(ENC_MAGIC_V2);
      if (authenticated) {
        const tag = Buffer.alloc(16);
        const tail = await fh.read(tag, 0, 16, st.size - 16);
        if (tail.bytesRead !== 16) throw new Error('文件不完整：缺少认证标签');
        cipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(password, head.subarray(8, 24)), head.subarray(24, 40));
        cipher.setAAD(head);
        cipher.setAuthTag(tag);
        srcEnd = st.size - 17;
      } else {
        if (!head.subarray(0, 8).equals(ENC_MAGIC)) throw new Error('不是有效的核核加密文件（缺少文件头）');
        cipher = crypto.createDecipheriv('aes-256-cbc', deriveKey(password, head.subarray(8, 24)), head.subarray(24, 40));
      }
    } finally { await fh.close().catch(() => {}); }
    srcStart = 40;
  }
  /* 【必须登记成任务】加解密是整文件流式读写：原来既不进任务表（指示器里看不到），
   * 也杀不掉（job:kill 找不到 id），一个 10GB 的文件只能干等。id 用 'crypt' 前缀，
   * 分级 bg。取消时销毁读流 —— pipeline 会把这个错误一路传到回调，
   * 下面的 catch 负责清掉临时文件，目标位置的原有文件不动。 */
  const id = 'crypt' + ctx.nextJobSeq();
  const cancelRef = { canceled: false };
  jobs.set(id, { cancel: () => { cancelRef.canceled = true; }, label: (decrypt ? '解密文件：' : '加密文件：') + path.basename(p) });
  setLatestCancelable(() => { cancelRef.canceled = true; });
  const rs = srcEnd < srcStart ? require('stream').Readable.from([])
    : fs.createReadStream(p, { highWaterMark: 1 << 20, start: srcStart, end: srcEnd });
  // 先写同目录临时文件，成功后才改名到 outPath。
  // 原来直接写 outPath：失败时 catch 里 rmSync(outPath) 会把**用户原本就存在**的
  // 同名文件一起删掉（探测脚本 t7 复现过：解密失败后用户的重要文件消失）。
  const cryptTmp = tempNames.cryptTmp(outPath);
  const ws = fs.createWriteStream(cryptTmp, { flags: 'wx' });
  let cryptOwned = false;
  ws.once('open', () => { cryptOwned = true; });
  if (header) ws.write(header);
  let done = 0;
  let lastCryptEmit = 0;
  const total = Math.max(1, srcEnd - srcStart + 1);
  rs.on('data', (chunk) => {
    if (cancelRef.canceled) { try { rs.destroy(new Error('已取消')); } catch (e) {} return; }
    done += chunk.length;
    const now = Date.now();
    if (now - lastCryptEmit > 200) {
      lastCryptEmit = now;
      /* id 是任务 id（指示器/取消用），file 是源路径（渲染层按它认自己的进度） */
      send('job:progress', { id, kind: 'crypt', file: p, done, total });
    }
  });
  try {
    await new Promise((resolve, reject) => {
      require('stream').pipeline(rs, cipher, ws, (err) => (err ? reject(err) : resolve()));
    });
    if (!decrypt) await fsp.appendFile(cryptTmp, cipher.getAuthTag());
    await fsp.rename(cryptTmp, outPath);
  } catch (err) {
    // 只清理我们自己的临时文件；目标位置的原有文件保持不动
    try { if (cryptOwned) fs.rmSync(cryptTmp, { force: true }); } catch (e) {}
    if (cancelRef.canceled) throw new Error('已取消');
    if (decrypt && /bad decrypt|BAD_DECRYPT|wrong final block|authenticate/i.test(String(err.message))) throw new Error('解密失败：密码错误或文件已损坏');
    throw err;
  } finally { jobs.delete(id); }
  return { outPath, size: (await fsp.stat(outPath)).size, authenticated, legacy: decrypt && !authenticated };
}
handle(CH.FS.ENCRYPT_FILE, async (e, p, outPath, password) => {
  if (typeof password !== 'string' || !password) throw new Error('请输入密码');
  return await cryptStream(p, outPath, password, false);
});
handle(CH.FS.DECRYPT_FILE, async (e, p, outPath, password) => {
  if (typeof password !== 'string' || !password) throw new Error('请输入密码');
  return await cryptStream(p, outPath, password, true);
});

/* 【分割必须登记成任务】10GB 的文件要跑很久：原来既不进任务表（指示器里看不到），
 * 也杀不掉（job:kill 找不到 id）。id 用 'split' 前缀，分级 bg（离页继续、可取消）。 */
handle(CH.FS.SPLIT_FILE, async (e, p, chunkMB, outDir) => {
  const id = 'split' + ctx.nextJobSeq();
  const cancelRef = { canceled: false };
  jobs.set(id, { cancel: () => { cancelRef.canceled = true; }, label: '分割文件：' + path.basename(String(p || '')) });
  setLatestCancelable(() => { cancelRef.canceled = true; });
  try {
    return await splitFileImpl(p, chunkMB, outDir, id, cancelRef);
  } finally { jobs.delete(id); }
});

/* 【分割的实现】原来的 handler 主体逐字保留，只是多收 id / cancelRef 两个参数：
 * 这样外层能在**所有出口**（读流出错、字节数对不上、清单写失败）都清任务表，
 * 不用在三条 return/throw 路径上各写一遍 jobs.delete。 */
async function splitFileImpl(p, chunkMB, outDir, id, cancelRef) {
  if (typeof p !== 'string' || !p.trim()) throw new Error('源文件路径不能为空');
  if (typeof outDir !== 'string' || !outDir.trim()) throw new Error('分片输出目录不能为空');
  const outProtected = pathGuard.isProtectedForModify(outDir);
  if (outProtected.protected) throw pathGuard.err('PROTECTED_TARGET', '拒绝把分片写入受保护位置：' + outProtected.reason);
  /* chunkMB=Infinity / 'abc' 原来会得到 Infinity/NaN：parts 变成 1，
   * chunkSize 进 JSON 后变成 null，清单与磁盘语义都不对。分片大小必须是
   * 有限正数（UI 下限 1MB，这里按同一语义夹到至少 1MB）。 */
  const mbRaw = Number(chunkMB);
  if (!Number.isFinite(mbRaw) || mbRaw <= 0) throw new Error('分片大小无效：' + String(chunkMB));
  // 异步 stat：大文件分片期间不能阻塞主进程事件循环（UI 与 sys:stats 都要响应）
  const st = await fsp.stat(p);
  const chunkSize = Math.max(1, Math.floor(mbRaw)) * 1024 * 1024;
  const base = path.basename(p);  // 空文件没有可分割的内容：parts 记为 1 并与实际产生的 part1 保持一致，
  // 否则清单 parts=0 而磁盘上留着 0 字节 part1，合并时会按 0 片处理，分片成为孤儿文件。
  const parts = Math.max(1, Math.ceil(st.size / chunkSize));
  const pad = String(parts).length;
  await fsp.mkdir(outDir, { recursive: true });
  let realParts = 0;      // 实际产出的分片数
  let writtenBytes = 0;   // 实际写入的总字节数
  /* 【madePaths 必须提到这里】
   * 它原来声明在 Promise 执行器内部，只有内部那个 fail() 能访问。
   * 但真正会失败的地方有两处在 Promise **之后**：
   *   · writtenBytes !== st.size 的校验
   *   · writeFileAtomic(manifestPath)
   * 它们访问不到 madePaths，也没有外层 try/catch ——
   * 结果输出目录里留下 N 个 .partNNN 却没有清单。代码自己的注释已经写明
   * 「下次分割必然撞 flags:'wx' 的 EEXIST 而永远失败」。
   * 提到 handler 作用域后，两处后置失败都能把本次产出的分片清干净。 */
  const madePaths = [];
  await new Promise((resolve, reject) => {
    const rs = fs.createReadStream(p, { highWaterMark: 1 << 20 });
    /* 【本片已"排入写流"的字节数必须自己记，不能读 ws.bytesWritten】
     * ws.bytesWritten 是**已经落盘**的字节数（Node 文档明说「不含仍在
     * 写队列里的数据」），在高水位 16KB + 慢盘上会明显滞后于我们写进去的量。
     * 用它算「还能写多少到片界」，同一片里就会多塞几个 chunk；随后
     *   - 每片大于用户选的 chunkMB（合并时仍然对，但「按 1MB 分」的承诺破了）；
     *   - 片号与内容边界错位，靠片头/片尾做校验的工具会误判。
     * 这是竞态：本机 SSD 实测恰好每片 1048576 字节，不能证明它是对的。
     * partBytes 只在 while 里随 write 递增，与落盘进度无关，边界才是确定的。 */
    let idx = 1, ws = null, done = 0, pausedFor = null, partBytes = 0, lastSplitEmit = 0;
    /* 【统一失败收口：读流必须销毁，否则 fd 挂到进程退出】
     * 原实现里 ws 的 error 直接 reject —— 既没 rs.destroy() 也没清半截分片。
     * 触发点很常见：默认输出目录是「源文件 + '.parts'」，同一个文件分两次
     * 必然命中 flags:'wx' 的 EEXIST。
     * 更隐蔽的是：如果 reject 发生在**背压暂停之后**，那个 drain 监听挂在
     * 一个已经出错的 ws 上，永远不会触发，rs 就再也不 resume ——
     * 读流停在暂停态、fd 不释放，直到进程退出。 */
    let settled = false;
    const fail = (e) => {
      if (settled) return;
      settled = true;
      try { rs.destroy(); } catch (x) {}
      try { if (ws) ws.destroy(); } catch (x) {}
      for (const fp of madePaths) { try { fs.unlinkSync(fp); } catch (x) {} }
      reject(e);
    };
    // 分片必须排他创建（flags: 'wx'）：默认的 'w' 会截断已存在的同名分片，
    // 用户重复分割同一个文件时，旧分片被静默覆盖，合并结果就是新旧混合。
    const openPart = () => {
      const partPath = path.join(outDir, `${base}.part${String(idx).padStart(pad, '0')}`);
      ws = fs.createWriteStream(partPath, { flags: 'wx' });
      partBytes = 0;
      /* 【只登记"确实由我们创建成功"的分片】
       * createWriteStream 是异步打开的，'error' 可能要过一会儿才到。
       * 早期这里在 createWriteStream 之后立刻 push，于是 EEXIST 的情况下
       * 那个**别人已有的同名分片**也被当成"本次产出"，fail() 会把它删掉 ——
       * 用户明明只想"中止、别覆盖"，结果旧分片被清理掉了，这正是 wx 要防的事。
       * 现在等 'open' 事件（文件确实建成了）才登记。 */
      ws.on('open', () => { if (!settled) madePaths.push(partPath); });
      ws.on('error', (e) => {
        if (e && e.code === 'EEXIST') {
          fail(new Error('目标目录已存在同名分片：' + path.basename(partPath) + '（为避免覆盖已中止，请换个输出目录或先清理旧分片）'));
          return;
        }
        fail(e); // 磁盘满/权限错误也让 Promise 落定，并清掉半截分片
      });
      realParts = idx;
    };
    openPart();
    rs.on('data', (chunk) => {
      if (settled) return;
      let off = 0;
      while (off < chunk.length) {
        if (partBytes >= chunkSize) { ws.end(); idx++; openPart(); if (pausedFor && pausedFor !== ws) { pausedFor = null; rs.resume(); } }
        const n = Math.min(chunk.length - off, chunkSize - partBytes);
        const piece = chunk.subarray(off, off + n); off += n;
        writtenBytes += n; partBytes += n;
        if (!ws.write(piece)) {
          // 背压：慢盘上防止内存无界堆积。
          // 注意 rs.pause() 只阻止后续 'data' 事件，当前这块 chunk 的 while 仍在继续写，
          // 所以每次 write 返回 false 都会走到这里 —— 必须判断是否已经为这个 ws 注册过
          // drain 监听，否则同一个 ws 上的监听器会无限累积（MaxListenersExceededWarning，
          // 且触发 drain 时会重复注册/重复 resume）。
          if (pausedFor !== ws) {
            pausedFor = ws;
            rs.pause();
            ws.once('drain', () => { if (pausedFor === ws) { pausedFor = null; rs.resume(); } });
          }
        }
      }
      done += chunk.length;
      /* 【进度必须节流】原来每个 chunk（1MB 高水位）都发一次 job:progress：
       * 10GB 的文件就是 1 万次 IPC，渲染层每次都要跑一遍监听器。hash/crypt/scan
       * 都是 200–300ms 一发，这里统一成同一档；收尾再补一条 100%，否则进度条
       * 会停在最后一次节流的位置（97% 之类）。 */
      const nowSplit = Date.now();
      if (nowSplit - lastSplitEmit > 200) { lastSplitEmit = nowSplit; send('job:progress', { id, kind: 'split', file: p, done, total: st.size }); }
      /* 【取消要能打断单个大文件】原来只在文件之间检查；一个 10GB 的文件要整个
       * 读完才响应「停止」。fail() 已经负责销毁两条流 + 清掉本次产出的分片。 */
      if (cancelRef.canceled) fail(new Error('已取消'));
    });
    rs.on('end', () => { ws.end(); ws.on('finish', () => { if (!settled) { settled = true; resolve(); } }); });
    rs.on('error', (e) => fail(e));
  });
  /* 源文件在分割期间被追加/截断会让「清单声明」与「磁盘实际」脱节：
     清单说 3 片、磁盘却有 5 片，合并时只读前 3 片 —— 合并结果少 20MB，
     而 UI 还显示「合并完成」。这里直接核对实际字节数与起始大小。 */
  /* 【产出之后的两处失败也要回收分片】
   * 这两步都在 Promise 之外，所以必须在外面再包一层：
   * 否则「读了半天、写了 N 片、最后校验失败」会把 N 个孤儿分片留在
   * 用户目录里，而它们既没清单、又会挡住下一次分割（wx 的 EEXIST）。 */
  try {
    /* 收尾补一条 100%：节流之后最后一次进度可能停在 97%，界面会一直卡在那儿 */
    try { send('job:progress', { id, kind: 'split', file: p, done: st.size, total: st.size }); } catch (e) {}
    /* 源文件在分割期间被追加/截断会让「清单声明」与「磁盘实际」脱节：
       清单说 3 片、磁盘却有 5 片，合并时只读前 3 片 —— 合并结果少 20MB，
       而 UI 还显示「合并完成」。这里直接核对实际字节数与起始大小。 */
    if (writtenBytes !== st.size) {
      throw new Error(`源文件在分割期间发生变化（开始时 ${st.size} 字节，实际写出 ${writtenBytes} 字节），已中止。请重新分割。`);
    }
    // 分片数以磁盘实际为准，避免清单声明值与磁盘不符
    const finalParts = realParts || parts;
    const manifest = { tool: 'hehe-split', name: base, size: st.size, chunkSize, parts: finalParts };
    const manifestPath = path.join(outDir, `${base}.manifest.hehe.json`);
    // 清单必须原子写：它是合并分片的唯一索引。直接 writeFile 中途失败会把
    // 原本有效的清单改成非法 JSON，分片还在但再也合不回来了。
    await writeFileAtomic(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
    return { parts: finalParts, manifestPath, outDir, chunkSize };
  } catch (err) {
    /* 只清**本次确实创建成功**的分片。
     * madePaths 的登记点在 ws 的 'open' 事件里（见 openPart），
     * 所以别人已有的同名分片（EEXIST 那种）不会出现在这里 —— 这个设计要保留。 */
    for (const fp of madePaths) { try { fs.unlinkSync(fp); } catch (x) {} }
    madePaths.length = 0;
    throw err;
  }
}
/* 【合并必须登记成任务】分片多、文件大时要跑很久：原来既不进任务表（指示器里看不到），
 * 也杀不掉。id 用 'merge' 前缀，分级 bg。 */
handle(CH.FS.MERGE_PARTS, async (e, pickedPath, outPath) => {
  const id = 'merge' + ctx.nextJobSeq();
  const cancelRef = { canceled: false };
  jobs.set(id, { cancel: () => { cancelRef.canceled = true; }, label: '分片合并：' + path.basename(String(pickedPath || '')) });
  setLatestCancelable(() => { cancelRef.canceled = true; });
  try {
    return await mergePartsImpl(pickedPath, outPath, id, cancelRef);
  } finally { jobs.delete(id); }
});

/* 【合并的实现】原来的 handler 主体逐字保留，只是多收 id / cancelRef 两个参数，
 * 外层好把所有出口的任务表清账都收在一处。 */
async function mergePartsImpl(pickedPath, outPath, id, cancelRef) {
  let manifestPath;
  if (typeof pickedPath !== 'string' || !pickedPath.trim()) throw new Error('请选择分片文件或清单文件');
  if (pickedPath.endsWith('.manifest.hehe.json')) manifestPath = pickedPath;
  else {
    const m = pickedPath.match(/^(.*)\.part\d+$/);
    if (!m) throw new Error('请选择分片文件（.partNNN）或清单文件');
    manifestPath = m[1] + '.manifest.hehe.json';
  }
  /* 【JSON.parse 必须单独包一层，给出中文归因】
   * 清单是拆分时自己写的，但它是磁盘上的普通文件：用户可能手改、编辑器存成
   * UTF-8 with BOM、断电把尾部截断。直接 parse 的话抛出来的是
   * "Unexpected token } in JSON at position 123" —— 英文、带偏移量、没有上下文，
   * 用户只能看到一个莫名其妙的技术错误；而下面每一处校验（tool/parts/size）
   * 都给的是中文原因，唯独最外层这个最可能触发的没给。 */
  let man;
  try {
    man = JSON.parse(await fsp.readFile(manifestPath, 'utf8'));
  } catch (e) {
    if (e && e.code === 'ENOENT') throw new Error('找不到清单文件：' + manifestPath);
    throw new Error('清单文件损坏（不是合法 JSON）：' + (e && e.message ? String(e.message) : '解析失败'));
  }
  if (!man || typeof man !== 'object' || Array.isArray(man)) throw new Error('清单文件无效（内容不是对象）');
  if (man.tool !== 'hehe-split') throw new Error('清单文件无效');
  const dir = path.dirname(manifestPath);
  // man.name 来自清单文件（内容可被构造），必须限制在清单所在目录内，
  // 否则 .. 分片名能把读取路径指向目录外。
  const safeName = pathGuard.resolveInside(dir, String(man.name || '').replace(/[\\/]/g, path.sep));
  /* 清单里的 parts / size 也必须校验：
     - parts 少了会把磁盘上真实存在的分片静默丢掉（合并结果缺数据，UI 还说"完成"）
     - size 是非数值时 UI 会显示离谱的体积
     - parts 无上限时能触发上亿次 open 调用 */
  const parts = Number(man.parts);
  if (!Number.isInteger(parts) || parts < 1 || parts > 100000) {
    throw new Error('清单文件损坏：分片数量非法（' + String(man.parts) + '）');
  }
  const declSize = Number(man.size);
  if (!Number.isFinite(declSize) || declSize < 0) {
    throw new Error('清单文件损坏：原始大小非法（' + String(man.size) + '）');
  }
  // 磁盘上实际有几个分片？少于清单声明说明中间丢片，必须明确拒绝而不是少合几片。
  const partBase = path.basename(safeName);
  /* 【分片名不能只靠「按清单推算的补零位数」拼】
   * 分割时补零位数取自「预期片数」，而清单里记的是「实际片数」；
   * 两者一旦不一致（源文件在分割期间变化、清单被手改、或者分片来自别的工具/
   * 旧版本），合并时按清单推出来的名字就与磁盘上的真实名字对不上 ——
   * 目录里明明有那一块，却报「分片缺失」。
   * 这里把目录里真实存在的分片按序号建索引：先认「推算出的名字」，
   * 对不上再退到索引里同序号的任意补零写法（part1 / part01 / part001 都认）。 */
  const partIndex = new Map();   // 序号 → 真实文件名
  const existingNames = new Set();
  let onDisk = 0;
  try {
    const names = await fsp.readdir(dir);
    const re = new RegExp('^' + partBase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\.part(\\d+)$');
    for (const n of names) {
      existingNames.add(n);
      const m = re.exec(n);
      if (!m) continue;
      onDisk++;
      const num = Number(m[1]);
      if (Number.isInteger(num) && !partIndex.has(num)) partIndex.set(num, n);
    }
  } catch (e) {}
  if (onDisk !== 0 && onDisk < parts) {
    throw new Error(`分片不完整：清单声明 ${parts} 片，目录里只有 ${onDisk} 片`);
  }
  // 默认输出「原名.merged.扩展名」，且被占用时自动加序号，避免覆盖原始文件
  let finalOut = outPath;
  if (!finalOut) {
    const ext = path.extname(safeName);
    const stem = path.basename(safeName, ext);
    finalOut = path.join(dir, `${stem}.merged${ext}`);
    let found = !fs.existsSync(finalOut);
    for (let i = 1; i < 1000 && !found; i++) {
      const cand = path.join(dir, `${stem}.merged(${i})${ext}`);
      if (!fs.existsSync(cand)) { finalOut = cand; found = true; }
    }
    if (!found) throw new Error('无法为合并结果找到不重名的输出文件名（已尝试 1000 个）');
  } else {
    // 用户显式指定了输出路径：仍要挡住系统关键目录
    const bad = pathGuard.checkOverwritable(finalOut);
    if (bad) throw pathGuard.err(bad.code, bad.reason);
    // 已存在的文件不静默覆盖，改名加序号（与默认路径的行为一致）
    if (fs.existsSync(finalOut)) {
      const ext = path.extname(finalOut), stem = path.basename(finalOut, ext);
      let found = false;
      for (let i = 1; i < 1000; i++) {
        const cand = path.join(path.dirname(finalOut), `${stem}.merged(${i})${ext}`);
        if (!fs.existsSync(cand)) { finalOut = cand; found = true; break; }
      }
      /* 1000 个候选都被占用时原来会保留 finalOut = 已存在文件，
       * rename 在 Windows 上直接覆盖它 —— 用户只是选了个输出名，
       * 不该丢掉同目录里已有的第 1000 个同名变体。 */
      if (!found) throw new Error('输出文件名冲突过多（已尝试 1000 个），请换一个目录或文件名');
    }
  }
  /* 默认输出名同样要过闸门：清单文件可能位于受保护目录，不能因为
   * “输出名是自动生成的”就绕过系统位置判断。 */
  const outBad = pathGuard.checkOverwritable(finalOut);
  if (outBad) throw pathGuard.err(outBad.code, outBad.reason);
  const outNameBad = pathGuard.checkFileName(path.basename(finalOut));
  if (outNameBad) throw pathGuard.err(outNameBad.code, outNameBad.reason);
  await fsp.mkdir(path.dirname(finalOut), { recursive: true });
  // 先写到临时名，全部合并成功后再改名到 finalOut。
  // 否则中途遇到缺失/损坏的分片，最终文件名下会留下一个「看起来正常」的半截文件，
  // 用户拿去用才发现内容不全（探测脚本 t8 复现过：4000 字节的残留文件）。
  const partTmp = fsOps.tempPathFor(finalOut, 'merging');
  try {
    let mergedBytes = 0;
    await new Promise((resolve, reject) => {
      const ws = fs.createWriteStream(partTmp, { flags: 'wx' });
      ws.on('error', reject);
      let i = 1, done = 0, failed = false, lastMergeEmit = 0, curRs = null;
      /* curRs：取消/失败时当前这一片的读流也要销毁，否则 fd 一直挂到进程退出 */
      const fail = (e) => {
        if (failed) return;
        failed = true;
        try { if (curRs) curRs.destroy(); } catch (err) {}
        try { ws.destroy(); } catch (err) {}
        reject(e);
      };
      const next = () => {
        if (failed) return;
        if (i > parts) { ws.end(); ws.on('finish', () => { try { send('job:progress', { id, kind: 'merge', file: finalOut, done: declSize, total: declSize }); } catch (e) {} resolve(); }); return; }
        const computedName = `${path.basename(safeName)}.part${String(i).padStart(String(parts).length, '0')}`;
        /* 推算名存在就用它（与分割时的写法一致）；否则退到目录里同序号的真实文件。
         * readdir 失败时两个集合都是空的，仍然按推算名去读，报错文案与原来一致。 */
        const realName = existingNames.has(computedName) ? computedName : (partIndex.get(i) || computedName);
        const part = path.join(dir, realName);
        const rs = fs.createReadStream(part);
        curRs = rs;
        rs.on('data', (c) => {
          /* 【取消要能打断单个大分片】原来只能等这一片读完 */
          if (cancelRef.canceled) return fail(new Error('已取消'));
          done += c.length; mergedBytes += c.length;
          /* 【进度必须节流】这里用的是默认 64KB 高水位：10GB 的合并会发 16 万次
           * job:progress，每次都要过一次 IPC + 渲染层监听器。统一成 200ms 一发。 */
          const nowMerge = Date.now();
          if (nowMerge - lastMergeEmit > 200) { lastMergeEmit = nowMerge; send('job:progress', { id, kind: 'merge', file: finalOut, done, total: declSize }); }
        });
        rs.on('end', () => { i++; next(); });
        rs.on('error', (e) => fail(new Error(`分片缺失或无法读取：${path.basename(part)}`)));
        rs.pipe(ws, { end: false });
      };
      next();
    });
    // 合并后的字节数必须与清单声明一致：不一致说明分片被改过或清单过期，
    // 宁可报错也不要交出一个"看起来正常"的残缺文件。
    // 空文件（declSize=0）同样必须严格为 0：原写法 `declSize > 0 && ...`
    // 会让「清单说 0 字节、分片里却有内容」的损坏组合直接通过。
    if (mergedBytes !== declSize) {
      throw new Error(`合并结果大小不符：实际 ${mergedBytes} 字节，清单声明 ${declSize} 字节（分片可能已被修改）`);
    }
    await fsp.rename(partTmp, finalOut);
  } catch (err) {
    if (!err || err.code !== 'EEXIST') await fsp.rm(partTmp, { force: true }).catch(() => {});
    throw err;
  }
  // 返回真实体积，而不是清单里的声明值
  let realSize = 0;
  try { realSize = (await fsp.stat(finalOut)).size; } catch (e) {}
  return { outPath: finalOut, size: realSize, parts };
}

handle(CH.FS.DEDUPE, async (e, root, opts = {}) => {
  opts = opts || {};
  const mode = opts.mode || 'content';
  if (!['content', 'name', 'size'].includes(mode)) throw new Error('不支持的查重模式：' + String(mode));
  /* 同 scan-tree：查重结果里的路径会被渲染层直接拿去删/打开，
   * 必须是绝对路径。相对根返回相对路径时，fs:delete 会按主进程 cwd 解析，
   * 对不上用户实际选的那棵树。 */
  const scanRoot = normalizeRootForScan(root);
  const cancelRef = { canceled: false };
  const id = 'dedupe' + ctx.nextJobSeq();
  jobs.set(id, { cancel: () => { cancelRef.canceled = true; } });
  setLatestCancelable(() => { cancelRef.canceled = true; });
  try {
    const byKey = new Map();
    let scanned = 0, lastEmit = Date.now();
    await walkDir(scanRoot, { _cancelRef: cancelRef }, async (item) => {
      if (item.type !== 'file') return;
      scanned++;
      const now = Date.now();
      if (now - lastEmit > 300) { lastEmit = now; send('job:progress', { id, kind: 'dedupe', files: scanned }); }
      let key;
      if (mode === 'name') key = path.basename(item.path).toLowerCase();
      else if (mode === 'size') key = 's' + item.size;
      else key = 's' + item.size;
      if (mode !== 'name' && item.size === 0 && mode === 'content') return;
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push(item.path);
    });
    if (cancelRef.canceled) throw new Error('已取消');
    let candidates = [...byKey.values()].filter(a => a.length > 1);
    if (mode === 'content') {
      /* 【哈希阶段必须报进度】扫描阶段每 300ms 发一条 job:progress，而快筛与全量
       * MD5 阶段一条都不发 —— 界面停在「已检查 N 个文件」上几分钟不动，看起来像卡死
       * （实际是在算哈希）。这里多带 phase/hashed 两个字段，渲染层据此换成
       * 「正在比对内容…」文案；files 保持原样，不影响既有逻辑。 */
      let hashed = 0, lastHashEmit = Date.now();
      const emitHash = () => {
        const now = Date.now();
        if (now - lastHashEmit < 300) return;
        lastHashEmit = now;
        try { send('job:progress', { id, kind: 'dedupe', files: scanned, phase: 'hash', hashed }); } catch (err) {}
      };
      // quick filter: head+tail hash
      const quick = new Map();
      for (const group of candidates) {
        for (const f of group) {
          if (cancelRef.canceled) throw new Error('已取消');
          let k = 'err' + f;
          try {
            // 用异步文件句柄读头尾 8KB，避免大目录查重时阻塞主进程
            const fh = await fsp.open(f, 'r');
            try {
              const sz = (await fh.stat()).size;
              const len = Math.min(8192, sz);
              const buf = Buffer.alloc(len * 2);
              await fh.read(buf, 0, len, 0);
              await fh.read(buf, len, len, Math.max(0, sz - len));
              k = crypto.createHash('md5').update(buf).digest('hex');
            } finally { await fh.close(); }
          } catch (err) { /* 文件被删/锁定：跳过快筛 */ }
          if (!quick.has(k)) quick.set(k, []);
          quick.get(k).push(f);
          hashed++;
          emitHash();
        }
      }
      candidates = [...quick.values()].filter(a => a.length > 1);
      hashed = 0;
      // full hash
      const full = new Map();
      for (const group of candidates) {
        for (const f of group) {
          if (cancelRef.canceled) throw new Error('已取消');
          const h = crypto.createHash('md5');
          try {
            await new Promise((res, rej) => {
              /* 【取消要能打断单个大文件】原来只在文件之间检查 cancelRef：
               * 一个 10GB 的文件要整个读完才响应「停止」，流句柄也一直开着。
               * 这里每个数据块都看一眼，取消就 destroy 掉流并拒绝。 */
              const rs = fs.createReadStream(f);
              let settled = false;
              const finish = (err) => {
                if (settled) return;
                settled = true;
                try { rs.destroy(); } catch (e) {}
                if (err) rej(err); else res();
              };
              rs.on('data', (c) => {
                if (cancelRef.canceled) return finish(new Error('已取消'));
                h.update(c);
              });
              rs.on('end', () => finish());
              rs.on('error', (err) => finish(err));
            });
          } catch (err) {
            /* 取消要往外抛，不能当「这个文件读不了」跳过 —— 否则整轮查重
             * 会在用户点了停止之后继续把剩下的文件全算完。 */
            if (cancelRef.canceled) throw new Error('已取消');
            /* 单个文件在扫描期间被删除/锁定，不应让整轮查重失败；
             * 与上面的快筛一致，跳过这一份即可。 */
            continue;
          }
          const k = h.digest('hex');
          if (!full.has(k)) full.set(k, []);
          full.get(k).push(f);
          hashed++;
          emitHash();
        }
      }
      candidates = [...full.values()].filter(a => a.length > 1);
    }
    const groups = [];
    for (const files of candidates) {
      // 按名称分组时组内各文件大小可以不同，必须逐个统计，否则「可省空间」会失真。
      // 保守估计：删掉除「最大一份」外的其余文件，因此可省 = 组内总和 - 最大文件大小。
      const sizes = [];
      for (const f of files) {
        const st = await fsp.stat(f).catch(() => null);
        sizes.push(st ? st.size : 0);
      }
      const groupSize = sizes.reduce((a, b) => a + b, 0);
      /* 【不能用 Math.max(...sizes)】sizes 收的是整棵树的文件大小，
       * 查重一个大目录很容易过十万项。实测
       *   Math.max(...new Array(130000).fill(1))
       * 直接抛 RangeError: Maximum call stack size exceeded（13 万之前正常）。
       * 过线即整轮查重失败，而报错跟"文件太多"毫无关系，用户根本猜不到原因。
       * reduce 版没有参数个数上限。 */
      const maxSize = sizes.reduce((a, b) => (a > b ? a : b), 0);
      groups.push({
        size: maxSize, totalSize: groupSize, waste: Math.max(0, groupSize - maxSize),
        hash: mode === 'content' ? 'md5' : mode, files, sizes
      });
    }
    groups.sort((a, b) => b.waste - a.waste);
    return { groups, mode, totalWasted: groups.reduce((s, g) => s + g.waste, 0) };
  } finally { jobs.delete(id); }
});

/* zip */
handle(CH.ZIP.COMPRESS, async (e, paths, outZip) => {
  if (!Array.isArray(paths) || !paths.length) throw new Error('请选择要压缩的文件或文件夹');
  if (typeof outZip !== 'string' || !outZip.trim()) throw new Error('压缩输出路径不能为空');
  // 输出文件不得静默覆盖（outZip 来自渲染层，IPC 本身也要设闸门）
  const bad = pathGuard.checkOverwritable(outZip);
  if (bad) throw pathGuard.err(bad.code, bad.reason);
  const outNameBad = pathGuard.checkFileName(path.basename(outZip));
  if (outNameBad) throw pathGuard.err(outNameBad.code, outNameBad.reason);
  if (fs.existsSync(outZip)) throw new Error('输出文件已存在，为避免覆盖已拒绝：' + outZip);
  const zip = new AdmZip();
  /* 【目录也要做重名编号，不能只给文件编号】
   * 早期目录直接用 `zip.addLocalFolder(p, path.basename(p))`：把
   *   D:\项目A\docs  和  E:\项目B\docs
   * 一起拖进来时，两者的条目前缀都是 `docs/`，adm-zip 会按条目名合并，
   * 于是其中一份 docs\x.txt 被另一份同名文件覆盖 —— 实测压完只剩一份，
   * 返回结果还报「压缩完成」，属于静默丢数据。文件那条支路早就加了 used
   * 去重，目录这条漏了。这里对顶层目录名用同一套 used 集合编号。 */
  const used = new Set();
  const uniqEntryDir = (base) => {
    if (!used.has(base.toLowerCase())) { used.add(base.toLowerCase()); return base; }
    for (let i = 1; i < 10000; i++) {
      const cand = `${base}(${i})`;
      if (!used.has(cand.toLowerCase())) { used.add(cand.toLowerCase()); return cand; }
    }
    return base + '(' + Date.now() + ')';
  };
  for (const p of paths) {
    if (typeof p !== 'string' || !p.trim()) throw new Error('压缩源路径必须是非空字符串');
    const st = await fsp.stat(p);
    if (st.isDirectory()) {
      /* 【必须走 Promise 版】addLocalFolder 是同步的：它把整棵树逐个 readFileSync
       * 读进内存，期间主进程的事件循环被占死，窗口直接「未响应」（大目录要卡几十秒）。
       * addLocalFolderPromise 产出的条目集合与同步版逐条一致（实测 docs/x.txt、
       * docs/sub/y.txt、空目录条目都相同），同样带符号链接逃逸与环检测。 */
      await zip.addLocalFolderPromise(p, { zipPath: uniqEntryDir(path.basename(p)) });
    } else {
      // addLocalFile 不传 zipPath 时条目名 = basename。两个不同目录下的同名文件
      // 会命中同一个条目名，adm-zip 直接覆盖前一个 —— 压缩完只剩一份，静默丢数据。
      // 这里重名时自动加序号，保证每个源文件都有条目。
      const base = path.basename(p);
      let entryName = base;
      const stem = path.basename(base, path.extname(base));
      const ext = path.extname(base);
      for (let i = 1; used.has(entryName.toLowerCase()); i++) entryName = `${stem}(${i})${ext}`;
      used.add(entryName.toLowerCase());
      await new Promise((resolve, reject) => {
        zip.addLocalFileAsync({ localPath: p, zipPath: '', zipName: entryName }, (err, done) => {
          if (err) return reject(err);
          if (done === false) return reject(new Error('无法读取要压缩的文件：' + p));
          resolve();
        });
      });
    }
  }
  if (!zip.getEntries().length) throw new Error('没有可压缩的文件');
  /* 【先写临时文件，成功后再改名】
   * writeZip 直接写 outZip：中途磁盘满/权限失败会留下半截 zip，
   * 而开头已经检查过「不存在」，用户看到的是一个损坏的产物，
   * 下次再压缩又会因为「输出已存在」被拒。临时名 + rename 让失败
   * 时目标路径保持原样（本通道在入口已拒绝覆盖，所以没有旧产物可保留）。
   */
  const zipTmp = tempNames.tempPathFor(outZip, 'ziptmp');
  try {
    /* 【writeZip 同步、writeZipPromise 逐条目异步】同步版在主进程里做完整 deflate，
     * 压一个大目录就是几十秒的「未响应」。Promise 版每压完一个条目就让出事件循环，
     * 界面能正常拖动、其它 IPC 也照常响应。
     * 注意它失败时 reject 的是**字符串**而不是 Error，直接抛会让错误序列化取不到
     * message（界面上只剩一个 undefined），所以这里统一包成 Error。 */
    await zip.writeZipPromise(zipTmp).catch((err) => {
      throw err instanceof Error ? err : new Error(typeof err === 'string' ? err : '压缩失败');
    });
    if (fs.existsSync(outZip)) throw new Error('输出文件已存在，为避免覆盖已拒绝：' + outZip);
    await fsp.rename(zipTmp, outZip);
  } catch (err) {
    await fsp.rm(zipTmp, { force: true }).catch(() => {});
    throw err;
  }
  return { outZip, size: (await fsp.stat(outZip)).size };
});
handle(CH.ZIP.EXTRACT, async (e, zipPath, outDir) => {
  /* 解压是批量写盘：目标目录也必须过「系统位置」闸门，不能只依赖对话框。
   * 否则构造一次 IPC 就能把整包内容写进 C:\Windows / 盘符根。 */
  if (typeof outDir !== 'string' || !outDir.trim()) throw new Error('解压目标目录不能为空');
  const outProtected = pathGuard.isProtectedForModify(outDir);
  if (outProtected.protected) {
    throw pathGuard.err('PROTECTED_TARGET', '拒绝解压到受保护位置：' + outProtected.reason);
  }
  const zip = new AdmZip(zipPath);
  /* 安全预检：先枚举全部条目并做静态判定，通过后才真正写盘。
     原实现直接 extractAllTo(outDir, true)：overwrite=true（静默覆盖同名文件）
     且没有任何预检，构造过的压缩包可以穿越写出目标目录、用 ADS 藏内容、
     用设备名/UNC 写到任意位置。详见 lib/archive-guard.js。 */
  const raw = zip.getEntries().map((en) => ({
    name: en.entryName,
    isDir: en.isDirectory,
    /* 【缺失的 size 必须传 undefined，不能补 0】
     * archive-guard 把「非安全整数 / 负数」判为 BAD_SIZE 并要求在写盘前失败。
     * 这里若把缺失字段补成 0，缺失声明的条目就会被当成合法的 0 字节条目，
     * 预检形同虚设；真正解压时才按 getData() 分配内存，可能已经太晚。 */
    size: en.header && typeof en.header.size === 'number' ? en.header.size : undefined,
    // 压缩大小用于压缩比判定：zip bomb 的特征就是一个极小的压缩体
    // 声称解压出极大内容（adm-zip 会按声明 size 一次性 Buffer.alloc）
    compressedSize: en.header && typeof en.header.compressedSize === 'number' ? en.header.compressedSize : 0,
    isSymlink: false,   // AdmZip 未暴露 Unix 模式，ZIP 符号链接由下方前缀判定兜底
    isHardLink: false
  }));
  const verdict = archiveGuard.inspectEntries(raw);
  /* archive-guard.inspectEntries() 的契约是「要么 return {ok:true}，要么直接 throw」，
   * 不存在 ok:false 的返回。所以下面这行是**死代码**（永不成立），
   * 保留只为防御将来 guard 改成返回 {ok:false} —— 那时这一行会自动生效。
   * 不要因为「看起来没用到」而删掉，也不要误以为这里有失败返回值分支。 */
  if (!verdict.ok) throw new Error('压缩包预检未通过');

  const outDirExisted = fs.existsSync(outDir);
  await fsp.mkdir(outDir, { recursive: true });
  /* 两个必须同时成立的性质：
     1) 同名不覆盖（用户原有文件不能被归档内容冲掉）
     2) 目录条目与文件条目路由到同一父目录
        若目录 sub/ 因冲突改名成 sub(1)/，而文件 sub/b.txt 仍写进原来的 sub/，
        归档内容就混进了用户已有目录。
    所以：目录条目一律复用（不编号），只有文件在冲突时加序号。
     3) 中途失败要回滚，不能留半成品（与 seven:extract 行为一致） */
  /* 目录条目与文件条目路由到同一父目录
     若目录 sub/ 因冲突改名成 sub(1)/，而文件 sub/b.txt 仍写进原来的 sub/，
     归档内容就混进了用户已有目录。
   所以：目录条目一律复用（不编号），只有文件在冲突时加序号。
    3) 中途失败要回滚，不能留半成品（与 seven:extract 行为一致）
       ——【回滚必须包含目录】第六/十轮审查：原回滚只删 writtenPaths（文件），
       dirFor 建的目录留在原地，CRC 错时目标目录里多出一串空目录。
       现在用 ensureDirectoryInsideTracked 记录「本次新建」的目录
       （EEXIST 的不算，那是用户已有的），失败时**由深到浅** rmdir ——
       只能 rmdir 不能 rm -r：目录里可能有用户放进来的东西（极少但可能），
       非空就留着，交给用户处理。 */
  const createdDirs = [];   // 本次新建的目录，append 顺序即创建顺序
  /* outDir 本身如果也是本次新建的，失败回滚也应把它删掉；
   * 否则解压一半失败会在用户目标位置留下一个空目录。 */
  if (!outDirExisted) createdDirs.push(path.resolve(outDir));
  const dirFor = async (rel) => {
    return pathGuard.ensureDirectoryInsideTracked(outDir, rel, createdDirs);
  };
  const writtenPaths = [];
  try {
    let written = 0;
    for (const en of zip.getEntries()) {
      const name = archiveGuard.normalizeName(en.entryName);
      if (!name || name === '.' || name === './') continue;
      if (en.isDirectory) { await dirFor(name); continue; }
      const parentRel = path.dirname(name);
      const parentAbs = await dirFor(parentRel || '.');
      const data = en.getData();   // 可能抛 CRC 错，此刻尚未落盘
      if (data.length !== en.header.size) throw new Error('解压数据大小与条目声明不一致：' + name);
      let target, file, attempts = 0, candidateName = path.basename(name);
      // Exclusive creation owns the path before it enters the rollback list.
      // A concurrent creator gets a new name instead of being overwritten/deleted.
      while (!file && attempts < 10000) {
        target = await uniqueTarget(parentAbs, candidateName);
        try { file = await fsp.open(target, 'wx'); }
        catch (e) {
          if (e.code !== 'EEXIST') throw e;
          const ext = path.extname(name), stem = path.basename(name, ext);
          candidateName = `${stem}(${++attempts})${ext}`;
        }
      }
      if (!file) throw new Error('无法创建不重名的解压文件：' + name);
      writtenPaths.push(target);
      try { await file.writeFile(data); }
      finally { await file.close(); }
      written++;
    }
    return { outDir, entries: written };
  } catch (err) {
    for (const p of writtenPaths) { try { await fsp.rm(p, { force: true }); } catch (e) {} }
    /* 回滚目录：由深到浅 rmdir。非空（里面有并发写入的东西）就留着，
     * rmdir 的 ENOTEMPTY 被吞掉 —— 留一个非空目录比误删内容安全。 */
    for (let i = createdDirs.length - 1; i >= 0; i--) {
      try { await fsp.rmdir(createdDirs[i]); } catch (e) {}
    }
    throw err;
  }
});
  /* ======================= 定时备份：递归复制目录 =======================
   *
   * 【为什么需要它】「定时任务」原本只能发通知/清理临时文件，用户最想要的
   * 「每天把某个目录备一份」做不了。这条通道就是补这个能力。
   *
   * 【关键设计：失败不留半套】
   * 复制到一半失败（磁盘满、某个文件被占用）时，**不能**把半套结果留在目标
   * 位上让用户以为备份成功了。做法：先复制到 `.hehe-bak-<ts>` 临时目录，
   * 全部成功后再改成正式名；中途失败就删掉临时目录。用户要么拿到完整备份，
   * 要么什么都没有 —— 不会拿到一份缺文件的。
   *
   * 【抽成独立函数而不是只写在 handler 里】
   * 定时备份（main.js 的 schedFire）也要用它。如果定时那条另写一份复制逻辑，
   * 「手动备份成功、定时备份失败」会变成最难查的一类 bug。 */
  /* 正在备份的目标（小写绝对路径）。copyTree 入口登记、两个出口释放，
   * 用来挡住「定时备份与手动备份同时写同一个目标」—— 见函数内的说明。 */
  const activeCopyTrees = new Set();
  /**
   * 整树复制（备份用）。
   *
   * @param {string} srcDir
   * @param {string} destDir
   * @param {{cancel?:Function, onProgress?:Function, incremental?:boolean}} [hooks]
   *   incremental=true 时：若 destDir 已存在，则跳过「大小与 mtime 都没变」的文件。
   * @returns {Promise<object>}
   */
  async function copyTree(srcDir, destDir, hooks) {
    const hk = hooks || {};
    const src = normalizeRootForScan(srcDir); const destRoot = normalizeRootForScan(destDir);
    if (pathGuard.isProtectedForModify(destRoot).protected) throw new Error('目标位置受系统保护，不能作为备份位置');
    /* 目标必须是真实目录或不存在；文件/链接会被“旧目录让位”替换掉。 */
    const destLst = await fsp.lstat(destRoot).catch(() => null); if (destLst && (destLst.isSymbolicLink() || !destLst.isDirectory())) throw new Error('备份目标必须是目录（或尚不存在的新目录），当前路径不是目录：' + destRoot);
    const rel = path.relative(src, destRoot); // 空串同一目录；`..backup` 仍在源内，父目录只有 `..`/`..\`。
    if (!rel) throw new Error('源目录与目标目录不能是同一个');
    if (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel)) throw new Error('目标目录不能放在源目录里面（会导致无限递归）');
    if (src.startsWith(destRoot.replace(/[\\/]+$/, '') + path.sep)) throw new Error('源目录不能放在目标目录里面（会连带替换掉源目录）');
    const relReal = path.relative(pathGuard.resolveReal(src), pathGuard.resolveReal(destRoot));
    if (!relReal || (relReal !== '..' && !relReal.startsWith('..' + path.sep) && !path.isAbsolute(relReal))) throw new Error('目标目录不能放在源目录里面（或经链接指回源目录）');
    if (pathGuard.resolveReal(src).startsWith(pathGuard.resolveReal(destRoot).replace(/[\\/]+$/, '') + path.sep)) throw new Error('源目录不能放在目标目录里面（或经链接指回源目录）');
    /* ============ 增量模式 ============
     * 【为什么增量要单独一套目录语义】
     * 全量是「复制到 tmp，成功后整体改名为 destRoot」—— 干净、失败不留半套。
     * 但增量必须**在已有备份上叠加**：destRoot 里已经有上次的文件，
     * 我们要往里补新的。若还走 tmp，就得先把 destRoot 整份拷进 tmp（比全量还慢），
     * 或者只把变化的部分写进 tmp 再合并 —— 后者一旦合并失败，
     * destRoot 会变成新旧混杂的状态，比"什么都没有"更难排查。
     *
     * 所以增量**直接在 destRoot 上写**，但保证：
     *   · 每个文件都是「先写 .hehe-part 临时名，成功后改名」—— 单个文件不会半截；
     *   · 不删除 destRoot 里多出来的文件（那是历史备份的一部分，删了就回不到过去）；
     *   · 任一文件失败 → 整体报错，但已写入的文件保留（它们都是完整文件）。
     * 这个取舍写在函数注释里，避免以后有人误以为它和全量一样"失败无残留"。
     */
    const incremental = hk.incremental === true;
    let destExists = false;
    if (incremental) {
      /* lstat 而不是 stat：目标若是指向用户目录的 junction，stat 会把它当普通目录，copyFile 直接写进链接目标，覆盖同名文件；链接按「不存在」处理，走 tmp + 整体替换。 */
      try { const d = await fsp.lstat(destRoot); destExists = d.isDirectory() && !d.isSymbolicLink(); } catch (e) { destExists = false; }
    }

    const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 17) + '-' + Math.random().toString(36).slice(2, 7); /* 残留/并发同毫秒不撞名 */
    const tmpDir = destRoot + '.hehe-bak-' + stamp;
    /* 增量的写入根就是 destRoot；全量先写 tmp */
    const writeRoot = (incremental && destExists) ? destRoot : tmpDir; if (writeRoot === tmpDir && await fsp.lstat(tmpDir).catch(() => null)) throw new Error('临时备份目录已存在，请稍后重试：' + tmpDir); /* 临时目录若是旧残留/链接，mkdir recursive 会直接复用或跟进链接，必须拒绝 */
    /* 【同一目标必须互斥】增量直接往 destRoot 里写，且临时名固定为 `<文件>.hehe-part`：
     * 两个任务同时跑（定时备份刚好触发 + 用户手动点了一次）会互相 `rm(part)` /
     * `rename(part)`，结果是其中一个整轮报「复制失败」并留下半截 .hehe-part。
     * 全量有 destRoot 的 dev/ino/mtime 校验会安全中止，增量没有 —— 所以按目标加锁。
     * 锁放在上面那句 throw 之后：此后唯一的抛错出口是 failed（已释放）与 return。
     * **新增出口时必须同样释放，否则该目标会被永久锁死。**
     * 【为什么用 typeof 兜底】scripts/test-backup-*.js 会把 copyTree 的函数体单独抽出来
     * new Function 执行（只注入 fsp/path/normalizeRootForScan/pathGuard），模块级的
     * activeCopyTrees 不在那个作用域里 —— 直接引用会 ReferenceError，12 条用例全红。
     * typeof 对未声明标识符不抛错，测试里退化成「每次调用一把新锁」（并发保护不生效，
     * 但那两套测试本来就串行跑），主进程里用的仍是模块级那把共享锁。 */
    const locks = typeof activeCopyTrees !== 'undefined' ? activeCopyTrees : new Set();
    const destKey = destRoot.toLowerCase();
    if (locks.has(destKey)) throw new Error('该备份目标正在备份中，请等待完成或先停止当前任务：' + destRoot);
    locks.add(destKey);
    let copied = 0, bytes = 0, skippedLinks = 0, lastEmit = 0, failed = null;
    /* 增量专有计数：跳过了多少"没变"的文件、更新了多少"变了"的文件 */
    let skippedUnchanged = 0, updated = 0;

    /** 判断目标文件是否可以跳过（大小与 mtime 都一致） */
    async function isUnchanged(srcPath, destPath, srcStat) {
      try {
        const d = await fsp.lstat(destPath); if (d.isSymbolicLink()) return false;
        /* 【只比大小与 mtime，不比内容哈希】哈希要完整读两个文件，
         * 时间开销和直接复制差不多，失去了增量的意义。
         * 大小+mtime 是 rsync 默认的判据，实际够用；
         * 极少数"内容变了但大小和 mtime 都没变"的情况会漏 —— 这种
         * 只能靠 --checksum 级别的比对，对备份工具来说不值得。 */
        return d.size === srcStat.size
          && Math.floor(d.mtimeMs / 1000) === Math.floor(srcStat.mtimeMs / 1000);
      } catch (e) {
        return false;   // 目标不存在或读不到 → 需要复制
      }
    }

    /** 复制后把目标的时间戳设回源文件的。
     *
     * ============ 锁的是哪个回归 ============
     * 增量靠「dest 的 mtime 与源一致」判断"这个文件没变"。而 fs.copyFile
     * 在 **Windows 上**走 CopyFileW，会连时间戳一起复制；在 **Linux / macOS**
     * 上只写内容，目标 mtime 是"现在"。
     * 于是同一个函数在两边的行为完全不同：
     *   · Windows → 第二次运行能跳过没变的文件（测试 I2 绿）；
     *   · Linux   → 每次都判定"变了"，把整棵树重拷一遍 —— 增量退化成全量，
     *     而且是静默的（进度条照走，只是慢得没道理）。
     * 显式 utimes 让平台差异消失。失败时忽略：个别文件系统（FAT32、
     * 部分网络盘）不支持设置时间戳，那种环境下退回"每次都重拷"也比报错好。 */
    async function keepTimes(destPath, srcStat) {
      try {
        await fsp.utimes(destPath, srcStat.atime, srcStat.mtime);
      } catch (e) { /* 不支持时间戳的文件系统：跳过，不影响复制本身 */ }
    }

    async function walk(from, to) {
      const toLst = await fsp.lstat(to).catch(() => null); if (toLst && (toLst.isSymbolicLink() || !toLst.isDirectory())) throw new Error('备份目标路径已被占用：' + to); await fsp.mkdir(to, { recursive: true });
      let entries;
      try { entries = await fsp.readdir(from, { withFileTypes: true }); }
      catch (err) { throw new Error('无法读取目录：' + from + '（' + (err.code || err.message) + '）'); }
      for (const ent of entries) {
        if (typeof hk.cancel === 'function' && hk.cancel()) throw new Error('已取消');
        const f = path.join(from, ent.name);
        const t = path.join(to, ent.name);
        /* 【符号链接一律跳过并计数】链接可能指向目录外，跟进去会备份到
         * 不相干的东西；跳过并如实报告"有 N 个链接没备"，比静默跟随安全。 */
        if (ent.isSymbolicLink()) { skippedLinks++; continue; }
        if (ent.isDirectory()) { await walk(f, t); continue; }
        if (!ent.isFile()) { skippedLinks++; continue; }

        const srcStat = await fsp.lstat(f).catch(() => null);
        if (!srcStat || !srcStat.isFile()) { skippedLinks++; continue; }

        /* 增量：没变就跳过 */
        if (incremental && await isUnchanged(f, t, srcStat)) {
          skippedUnchanged++;
          copied++;
          continue;
        }

        try {
          if (incremental) {
            /* 先写临时名再改名：单个文件不会留半截 */
            const part = t + '.hehe-part'; await fsp.rm(part, { force: true }).catch(() => {});
            await fsp.copyFile(f, part, fs.constants.COPYFILE_EXCL);
            await keepTimes(part, srcStat);
            await fsp.rename(part, t);
            updated++;
          } else {
            await fsp.copyFile(f, t);
            await keepTimes(t, srcStat);
          }
          const st = await fsp.stat(t).catch(() => null);
          if (st) { bytes += st.size; copied++; }
        } catch (err) {
          /* 【单个文件失败就整体失败】备份的意义是"完整"，少一个文件就不该
           * 报告成功。 */
          throw new Error('复制失败：' + f + '（' + (err.code || err.message) + '）');
        }
        const now = Date.now();
        if (now - lastEmit > 300) {
          lastEmit = now;
          if (typeof hk.onProgress === 'function') {
            try { hk.onProgress({ copied, bytes, skippedUnchanged, updated }); } catch (err2) {}
          }
        }
      }
    }
    try {
      await walk(src, writeRoot); if (typeof hk.cancel === 'function' && hk.cancel()) throw new Error('已取消');
      if (writeRoot === tmpDir) {
        /* ============ 全量：三步换位，不能"先删后改名" ============
         * 原实现是 `rm(destRoot) → rename(tmpDir, destRoot)`。看着干净，
         * 实际有两个毁数据的窗口：① rm 失败被 `.catch(() => {})` 吞掉（目录里有被占用的文件时，
         * Windows 会留下一半已删的目录），随后 rename 因为目标非空而失败；
         *   ② 失败分支（下面 catch）会把**刚复制好的 tmpDir 删掉**。
         * 合起来：用户的旧备份被删残、新备份也被删 —— 一次清理不掉的占用就能让"备份"变成"两份都没了"。
         * 现在改成"旧目录改名让位 → 新目录上位 → 删旧目录"。 */
        const oldDir = destRoot + '.hehe-old-' + stamp;
        const hadDest = !!destLst; /* 用开始时的存在性：结束时再 stat 会把复制期间新出现的目录当旧备份删掉 */
        if (!hadDest && await fsp.lstat(destRoot).catch(() => null)) throw new Error('备份期间目标位置出现了新文件/目录，已中止，未覆盖：' + destRoot);
        if (hadDest) {
          const nowDest = await fsp.lstat(destRoot).catch(() => null);
          if (!nowDest || !nowDest.isDirectory() || nowDest.dev !== destLst.dev || nowDest.ino !== destLst.ino || nowDest.mtimeMs !== destLst.mtimeMs) throw new Error('备份期间目标目录被替换或修改，已中止，未覆盖：' + destRoot);
          try {
            await fsp.rename(destRoot, oldDir);
          } catch (err) {
            throw new Error('无法替换旧备份（目录可能正被占用）：'
              + (err.code || err.message) + '。旧备份未被改动。');
          }
          const movedLst = await fsp.lstat(oldDir).catch(() => null); if (!movedLst || !movedLst.isDirectory() || movedLst.dev !== destLst.dev || movedLst.ino !== destLst.ino || movedLst.mtimeMs !== destLst.mtimeMs) { try { await fsp.rename(oldDir, destRoot); } catch (e3) { throw new Error('备份期间目标目录被替换且无法恢复，原目录已保全在：' + oldDir); } throw new Error('备份期间目标目录被替换或修改，已中止，未覆盖：' + destRoot); }
        }
        try {
          await fsp.rename(tmpDir, destRoot);
        } catch (err) {
          /* 新目录没上位：把旧目录改回原名，保证"看到的还是原来那份" */
          if (hadDest) await fsp.rename(oldDir, destRoot).catch(() => {});
          throw err;
        }
        if (hadDest) { const oldLst = await fsp.lstat(oldDir).catch(() => null); if (oldLst && oldLst.isSymbolicLink()) await fsp.unlink(oldDir).catch(() => {}); else await fsp.rm(oldDir, { recursive: true, force: true }).catch(() => {}); } /* 旧目录是链接时只删链接，不递归目标 */
      }
      /* 增量：writeRoot 就是 destRoot，文件已经就位，不需要改名 */
    } catch (err) {
      failed = (err && err.message) || String(err);
      /* 全量失败要删掉 tmp；增量失败**不能删 destRoot** ——
       * 那里面是上一次的完整备份，加上这次已成功的部分文件。 */
      if (writeRoot === tmpDir) {
        await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
      }
    }
    if (failed) { locks.delete(destKey); throw new Error(failed); }
    locks.delete(destKey);
    return {
      ok: true, src, dest: destRoot, copied, bytes, skippedLinks,
      incremental, skippedUnchanged, updated,
    };
  }

  /* 【第三个参数 incremental】true 时在已有备份上叠加，只复制变化的文件。
   * 默认 false（全量）—— 全量"失败不留半套"的语义更可信，所以不是默认值。 */
  handle(CH.FS.COPY_TREE, async (e, srcDir, destDir, incremental) => {
    const id = 'bak' + ctx.nextJobSeq();
    const cancelRef = { canceled: false };
    jobs.set(id, { cancel: () => { cancelRef.canceled = true; } });
    setLatestCancelable(() => { cancelRef.canceled = true; });
    /* 【用显式 hooks 对象，不给函数挂属性】
     * 挂属性虽然能跑，但 tsc 认不到、多任务并发时也是隐患
     * （_cancel 是函数级共享状态，两个备份同时跑会互相覆盖）。 */
    const hooks = {
      cancel: () => cancelRef.canceled,
      onProgress: (p) => {
        try { send('job:progress', { id, kind: 'backup', files: p.copied, size: p.bytes }); } catch (err) {}
      },
      incremental: incremental === true,
    };
    try {
      /* 【开头先发一条 0 进度】渲染层拿不到 job id（它只从事件里认领），
       * 而 copyTree 的首个 onProgress 要等**扫描完**才来 —— 大目录要几十秒。
       * 这期间用户点「停止」时页面还没认领到 id，杀不掉任务，界面却已经
       * 写着「已停止」。所以这里先发一条空进度，让页面立刻认领。 */
      try { send('job:progress', { id, kind: 'backup', files: 0, size: 0 }); } catch (err) {}
      const r = await copyTree(srcDir, destDir, hooks);
      return Object.assign({ id }, r);
    } finally {
      jobs.delete(id);
    }
  });

  /* ======================= 供 main.js 复用的实现 =======================
   * 这些函数在被搬走的这段代码里定义，但域外（main.js 的其他域）也在用。
   * 与其把它们复制一份回去（两份实现迟早分叉），不如反向导出、调用方改从这里取。
   * 这正是「搬」而不是「改」：函数体一个字节都没动。 */
  return {
    writeFileAtomic, dirSizeFast, walkDir, uniqueTarget, isOwnTempName,
    /* copyTree 同时给「定时备份」用：定时在后台跑、不经过渲染层，
     * 但必须与手动备份走同一份实现，否则两条路的行为会分叉。 */
    copyTree,
  };
};
