# ipc/fs-ops.js 设计说明存档

> 从源文件移出的长篇块注释，保留原意便于追溯；代码行为未改变。

### 原第 2-27 行（下方代码：`const CH = require('../lib/channels').CHANNELS;`）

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

### 原第 61-64 行（下方代码：`let content, encoding = 'utf8';`）

  /* 【先认 BOM，再谈兜底】UTF-16 文件（PowerShell 5.1 的 Out-File / `>` 默认编码、
   * .reg 导出、记事本另存）按 UTF-8 解码必然满屏 U+FFFD，接着被下面的 GBK 兜底
   * 解成**另一种**乱码 —— 不抛错，用户只看到一屏乱码，diff/批处理结果全废。
   * 顺带剥掉 UTF-8 BOM：留下的 U+FEFF 会让 diff 把首行判成不同、正则锚点失效。 */

### 原第 86-101 行（下方代码：`handle(CH.FS.READ_FILE_B64, async (e, p, maxBytes) => {`）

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

### 原第 105-106 行（下方代码：`const want = Number(maxBytes);`）

  /* 传入非法值（NaN / 负数 / 字符串）一律当"没传"，退回整读 ——
   * 静默读成 0 字节比多读 5MB 危险得多：前者会让 EXIF 永远解析不出来。 */

### 原第 112-113 行（下方代码：`const fh = await fsp.open(p, 'r');`）

  /* 只读前 head 字节。用 open + read 而不是 readFile + subarray：
   * 后者仍然把整个文件读进内存，省不了 IO 也省不了内存。 */

### 原第 145-152 行（下方代码：`if (typeof b64 !== 'string') {`）

  /* 【空内容必须拒绝：写成功一个 0 字节文件比报错更难查】
   * 调用方普遍是 `canvas.toDataURL(...).split(',')[1]` 或 arrayB64(bytes)。
   * 画布超限（单边 >32767 或面积 >2.68 亿像素）时 toDataURL **不抛错**，
   * 而是返回 "data:," —— split 之后就是空串；而 Buffer.from('', 'base64')
   * 是完全合法的 0 字节 Buffer，writeFileAtomic 照常成功、IPC 返回 true，
   * 界面还会 toast「已保存」。用户拿到 0 字节的 PNG/PDF，打开是空白，
   * 比当场看到一句「转换失败」难排查得多。
   * 非字符串同理：Buffer.from(undefined, 'base64') 抛的是英文 TypeError。 */

### 原第 161-166 行（下方代码：`handle(CH.FS.STAT_MULTI, async (e, paths) => {`）

/* 批量取体积/类型：文件列表一次拖入 500 个文件时，逐个 fs:stat 就是 500 次
 * IPC 往返，主进程排队处理，列表体积长时间停在「…」。
 * 这里一次传一批（渲染层按 50 个一批分片），并发受限地 stat，
 * 单个路径失败只让那一项返回 null，不打断整批。
 * 【为什么限并发】500 个路径全开 Promise 会瞬间打满文件句柄；
 * 8 路足够快，也不会挤掉主进程里别的 IO。 */

### 原第 169-176 行（下方代码：`const MAX_STAT_BATCH = 2000;`）

  /* 一次最多 2000 个。
   *
   * 上限存在的理由：这个通道是渲染层传什么主进程就 stat 什么，没有天花板。
   * 正常用法（最近文件、工具页几十个）离 2000 很远；一旦哪里写错把整盘
   * 的结果全投进来（或用户选了上万项的目录），主进程会被这 8 路 worker
   * 长时间占住 —— 那是唯一跑 IPC 的进程，它忙起来整个界面都在排队。
   * 直接报错比默默卡住好查：报错能指出「谁传多了」，卡住只能靠猜。
   * 阈值取 2000：比任何现实调用高一个量级，又不至于让主进程排太久。 */

### 原第 202-206 行（下方代码：`const fulls = names.map((d) => path.join(p, d.name));`）

  /* 【逐条 stat 改有界并发】目录浏览、拖拽展开都走这条通道：C:\Windows\System32
   * 这种 4800 项的目录串行 stat 实测 711ms，16 路并发 259ms。条目顺序仍按
   * readdir 原序发射，isDir/isLink 取 dirent（lstat 语义，与改动前一致），
   * 只有 size/mtime 来自并发 stat；读不到的条目照旧记 0。拼装逻辑见
   * lib/dir-entries.js（M4 复杂度棘轮：本 handler 不再夹两个三元）。 */

### 原第 214-215 行（下方代码：`const prot = pathGuard.isProtectedForModify(p);`）

  /* 写文件/删除都有闸门，mkdir 原来裸跑：可以往受保护目录里建新目录。
   * 只拒绝系统保护位置，用户正常目录（含已存在）不受影响（R24-13）。 */

### 原第 228-230 行（下方代码：`for (const [label, raw] of [['源路径', from], ['目标路径', to]]) {`）

  /* 闸门必须在 path.resolve 之前看原始串：`D:foo` 会被 resolve 成
   * 「D 盘当前目录\foo」，随后传给 checkDeletable/checkOverwritable 的
   * 已经是一个正常的绝对路径，盘符相对检查就永远看不到了。 */

### 原第 238-244 行（下方代码：`if (path.dirname(rf).toLowerCase() !== path.dirname(rt).toLowerCase()) {`）

  /* 【重命名不能变成跨目录移动】
   * 批量改名页的前缀/后缀/替换框都是自由文本，用户（或剪贴板里带路径的
   * 一段文字）只要混进一个 `\\` 或 `/`，拼出来的目标就从「同目录换名」
   * 变成了「移动到别处」；再配合 `..` 甚至能把文件搬出当前目录。
   * 本项目所有 FS.RENAME 调用点（批量改名/改后缀/冲突临时名/链式输出）
   * 都只在同目录内换名，因此把父目录不同一律拒绝，既挡住误操作，也把
   * 通道的语义收紧到名字本身。 */

### 原第 250-251 行（下方代码：`const srcGuard = pathGuard.checkDeletable(rf, false);`）

  /* 源侧也要过闸门：只校验目标会让「把 C:\Windows\System32\x 改名到用户目录」
   * 变成可用操作 —— 文件没被覆盖，但被搬出了系统目录。 */

### 原第 254-268 行（下方代码：`const guard = pathGuard.checkOverwritable(rt);`）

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

### 原第 296-302 行（下方代码：`const allowUnsafe = !!(opts && opts.allowUnsafe === true);`）

  /* 【通用“打开”也守代码/脚本这条线】
   * 超级拖拽的 SUPER.OPEN 已经在 R227 收紧了默认分支，但文件搜索、快捷启动
   * 等入口仍走这条更通用的 FS.OPEN_PATH。用户在搜索结果里点一下 .py/.bat，
   * Windows 的默认关联可能直接交给解释器执行，而不是打开编辑器。
   * 这里只拦「代码默认关联可能执行」与「脚本」两类；程序/安装包仍是用户
   * 明确选择后的行为，快捷启动与系统面板则通过 allowUnsafe 明确放行。
   * 这不是替代路径守卫：p 仍必须来自绝对路径，shell.openPath 的错误照常上抛。 */

### 原第 327-328 行（下方代码：`handle(CH.FS.UNIQUE_PATH, async (e, p) => fsOps.uniquePath(p));`）

/* 唯一名生成：实现已抽到 lib/fs-ops.js（与 test-round2-fixes 共享同一份，
 * 避免测试复刻逻辑导致「改了主实现、测试照旧全绿」的假绿）。 */

### 原第 334-335 行（下方代码：`const maxDepthRaw = Number(opts && opts.maxDepth);`）

  /* maxDepth 来自渲染层且没有类型约束：`'abc'` 会让 `depth > 'abc'` 恒为 false，
   * 从而完全失去深度上限。这里统一夹成非负整数，非法值退回默认 64。 */

### 原第 339-341 行（下方代码：`const canceled = () => (cancel ? cancel.canceled : false);`）

  /* 【取消判断抽成一行】rec 里原来三处写 `cancel && cancel.canceled`，
   * 每个 && 都算一个分支点 —— M4 复杂度棘轮因此把 rec 顶到 16（上限 15）。
   * 语义完全不变，只是把三处短路合并成一个入口。 */

### 原第 348-349 行（下方代码：`const sizes = await statSizes(fsp, entries.filter((d) => !d.isSymbolicLink() && d.isFile()).map((d) => path.join(dir, d.`）

    /* 先把这一层的普通文件体积并发取回来：stat 只读元数据，16 路并发安全，
     * 顺序仍按 entries 原序发射（下方遍历没有变），只是把等待叠起来。 */

### 原第 355-357 行（下方代码：`if (d.isSymbolicLink()) continue;`）

      /* 链接一律不跟随：junction 指向祖先会形成无限循环，也会把目标卷的
       * 内容重复计入本树。Dirent 的 isSymbolicLink 对 junction 同样为 true，
       * 必须在 isDirectory 之前判断（否则 Windows 上会被当普通目录递归）。 */

### 原第 377-379 行（下方代码：`const scanRoot = normalizeRootForScan(root);`）

  /* 先归一、再登记 job。原来先 jobs.set()，随后 normalizeRootForScan()
   * 抛错时 try/finally 还没进入，这个 id 会永久留在 jobs 里；后续
   * 「取消全部任务」会拿到一个永远无法结束的任务。 */

### 原第 385-396 行（下方代码：`const dirSize = new Map();`）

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

### 原第 401-408 行（下方代码：`await walkDir(scanRoot, { maxDepth: opts.maxDepth ?? 64, _cancelRef: cancelRef }, async (item) => {`）

    /* 【遍历也必须用归一后的根】
     * 聚合祖先用的是绝对路径 scanRoot，而这里原来用原始 root 遍历：
     * 传相对路径（界面输入框里手打 "photos"）时 item.path 也是相对的，
     * path.dirname 得到 "photos\\sub"，与 "D:\\...\\photos" 永远不相等 ——
     * 文件总数与总体积仍是对的（那是直接累加的），但**每个目录的体积全是 0**，
     * 界面上的「目录占用排行」整块失真。实测（探针）：相对根返回
     *   topDirs: [{ path: "hehe-probe-xxx\\sub", size: 0 }]
     * 改成 scanRoot 之后，item.path 与聚合键出自同一套路径。 */

### 原第 435-443 行（下方代码：`handle(CH.FS.DIR_CHILDREN, async (e, dir, opts = {}) => {`）

/* ================= 空间分析器的「下钻」：列出一个目录的直接子项 =================
 *
 * 为什么需要独立通道：scan-tree 只返回「全树 TOP N 文件夹」，用户点不进下一层。
 * 下钻要的是「当前这一层的每个子项多大」，而且必须**逐层按需算** ——
 * 一次性把整棵树的每个目录都列出来，在几十万文件的盘上既慢又占内存。
 *
 * 口径与 scan-tree 一致：目录用 dirSizeFast（递归累计），文件用 stat。
 * 符号链接/设备直接跳过 —— 它们的体积口径不确定，宁可少一行也不猜。
 */

### 原第 446-447 行（下方代码：`const id = 'dirscan' + ctx.nextJobSeq();`）

  /* 任务前缀必须与 scan-tree 区分：test-job-stream-isolation 会做「前缀无重复」
   * 的对账，复用 'scan' 会被判成重复声明（两个算法不该共用一个 id 空间）。 */

### 原第 455-456 行（下方代码：`let volume = null;`）

  /* 分区容量：用 fsp.statfs（Node 原生，不需要 PowerShell）。
   * 取不到就返回 null，界面照实说「取不到」，不编一个假百分比。 */

### 原第 475-478 行（下方代码：`try { const st = await fsp.stat(full); mtime = st.mtimeMs || 0; } catch (err) {}`）

          /* 【目录也要带 mtime】定时备份页的「最近备份」按 mtime 倒序排、并显示
           * 备份时间，而这里原来只给文件取 mtime —— 目录项的 mtime 恒为 undefined，
           * 排序失真、时间列永远显示「—」。目录本来就要 walk 一遍算体积，
           * 多一次 stat 的代价可以忽略。 */

### 原第 489-490 行（下方代码：`if (trunc) child.sizeTruncated = true;`）

      /* 只在真的撞到 5 万文件上限时才带这个标记：界面据此把体积显示成「≥ X（未完全统计）」，
       * 而不是让所有行都多一个恒为 false 的字段。 */

### 原第 494-496 行（下方代码：`if (now - lastEmit > 200) {`）

      /* 进度事件的 kind 必须与 scan-tree 区分开：渲染层的「扫描中…」文案
       * 是按 kind='scan' 订阅的，下钻时复用同一个 kind 会把
       * 「完成：N 个文件…」覆盖成「已扫描 1 个文件…」（真机 CDP 验证时抓到）。 */

### 原第 512-514 行（下方代码：`if (typeof root !== 'string' || !root.trim()) throw new Error('扫描根目录不能为空');`）

  /* 空串 / 非字符串 / `D:foo` 都不能落到 path.resolve('') 或盘符当前目录：
   * 那样会把应用 cwd 当成扫描根，用户看到的是「为什么扫出来一堆陌生文件」，
   * 空目录工具还可能把这些目录列进待删除清单。 */

### 原第 520-521 行（下方代码：`if (s.length > volRoot.length && /[\\/]$/.test(s)) s = s.slice(0, -1);`）

  /* path.resolve 对 'D:\foo\' 已经会去掉尾斜杠；这里额外处理
   * 用户可能传的正斜杠与重复分隔符（'D:/foo//' 之类）。 */

### 原第 528-530 行（下方代码：`const scanRoot = normalizeRootForScan(root);`）

  /* 同 scan-tree：先归一。空目录清单会被渲染层原样送回 fs:delete-empty，
   * 相对路径在那里会按主进程 cwd 解析 —— 列出来的目录一个也删不掉，
   * 报的错却是「路径不存在」，用户根本猜不到是入口少了归一。 */

### 原第 543-544 行（下方代码：`if (!isScanRoot(dir)) empty.push({ path: dir, depth });`）

      /* 扫描根自身即使为空也不放进待删清单：用户是来清“根下的空目录”，
       * 不是来删自己刚选中的根。否则点一次清理会把选中目录本身删掉。 */

### 原第 551-553 行（下方代码：`if (d.isSymbolicLink()) { hasFile = true; continue; }`）

      /* 与 scan-tree / dedupe 同一口径：链接和 junction 一律不递归。
       * 这里原来直接按 isDirectory() 下钻，junction 成环会把扫描卡死；
       * 更糟的是把链接目标里的空目录列进「可删空目录」清单。 */

### 原第 568-573 行（下方代码：`if (!Array.isArray(dirs)) return { deleted: 0, errors: ['参数必须是路径数组'] };`）

  /* 【入参必须是字符串数组 —— 这里曾出现过「一个都删不掉还报成功」】
   * 渲染层早期把扫描结果 { path, depth } 对象数组原样发过来，
   * 于是 checkDeletable(obj) 里 String(obj) 变成 "[object Object]" 一路放行，
   * fsp.rmdir(obj) 抛 ERR_INVALID_ARG_TYPE 被 catch 收进 errors，deleted 恒 0。
   * 调用点已改对，这里再加一道显式校验：把「调用方传错类型」当场报出来，
   * 而不是靠 String() 悄悄降级成一个看起来正常、实际毫无意义的路径。 */

### 原第 583-591 行（下方代码：`try {`）

    /* 删空目录。这里【不能】用 recursive:true 的 fsp.rm ——
     * 它会把目录里的内容一起删掉，语义完全不同（会毁数据）。
     * 实测（Node 24.19）：`await fsp.rm(dir, { recursive: false })` 对**目录**
     * 直接抛 ERR_FS_EISDIR（"Path is a directory"），并不会删掉目录；
     * 能删目录的只有 fsp.rmdir 或 recursive:true。
     * 所以要保住「只删空目录」的语义，rmdir 仍是唯一正确选择
     * （它在 Node 24 上只是被标记为将来可能弃用，并未移除）。
     * 降级分支原先又调了一次 rmdir —— 那等于是说「rmdir 没了就用 rmdir」，
     * 根本走不通；改成「先读目录确认确实为空，再尝试删除」的真实路径。 */

### 原第 609-616 行（下方代码：`let junkScanCache = { at: 0, paths: new Set() };`）

/* 【扫描结果要留下来，clean-junk 只认这一份】
 * 清扫通道的语义是「清临时文件 / 浏览器缓存 / 缩略图缓存」，能力范围很窄。
 * 但早期 renderer 直接把 targets 传回来，主进程只做了三道检查
 * （%TEMP% 白名单、checkDeletable、存在性）—— 没有任何「必须来自本次扫描」的校验。
 * 于是传 D:\\照片 或 C:\\Users\\me\\Documents\\工作 都能过：
 * keepRoot=false 时甚至 fsp.rm(abs, { recursive: true, force: true }) 连根删。
 * 对比 fs:delete 走的是 file-delete 门禁，这个通道的能力范围严重不匹配。
 * 现在缓存上一轮扫描的候选集合，clean-junk 只接受集合内的路径。 */

### 原第 618-619 行（下方代码：`function normForJunk(p) {`）

/* 清理通道的路径比较键：绝对路径 + 统一分隔符 + 小写
 * （Windows 路径不区分大小写，纯字符串比较会被大小写变体绕过）。 */

### 原第 637-643 行（下方代码：`{ id: 'installers', label: '下载目录里的安装包', path: path.join(os.homedir(), 'Downloads'),`）

    /* 【第四轮扩类别：安装包 / 更新缓存 / 系统日志 / WER】
     * 这四类是同类工具里最常见的空间占用项，但性质各不相同，必须分开标：
     *   · 安装包：**可能是用户还要装的程序** → 默认不勾选，只能手动勾；
     *   · 更新缓存 / 系统日志：需要管理员，删了系统会重建（日志排障时才要看）；
     *   · WER：崩溃报告，普通用户可删。
     * 注意 Downloads 可能被用户改到别的盘，这里按 %USERPROFILE%\Downloads 兜底 ——
     * 扫不到就是「没有可清理项」，不猜别的位置。 */

### 原第 673-674 行（下方代码：`let size = 0, files = 0;`）

      /* 下载目录里按扩展名找安装包：限深度（默认 2 层），避免把整个
       * "下载/项目/子项目" 翻个底朝天；只收文件，不收目录。 */

### 原第 706-707 行（下方代码：`if (d.isSymbolicLink()) continue;`）

          /* Chrome/Edge 的 User Data 下可能出现 junction；这里不跳过会顺着
           * 链接扫到别的卷，甚至成环。缓存清理只应命中扫描根内部真实目录。 */

### 原第 720-721 行（下方代码：`const cachePaths = new Set();`）

  /* 记下本轮扫描命中的全部候选路径，供 fs:clean-junk 校验来源。
   * 用绝对路径归一后的形态比较（大小写不敏感，符合 Windows 路径语义）。 */

### 原第 735-738 行（下方代码：`if (!junkScanCache.paths.size) {`）

      /* 【只接受本次扫描命中的候选，其他一律拒绝】
       * 这是能力范围的边界，不是可选的"额外保险"：
       * 这个通道叫「清理垃圾」，它该动的只有临时文件、浏览器缓存、缩略图缓存。
       * 缓存为空/过期（没扫过、刚启动或放置太久）时一律拒绝。 */

### 原第 780-783 行（下方代码：`for (const n of entries) {`）

        /* 【必须逐条容错】原来这里没有 try：一个被占用的文件就会让整个目标抛错，
         * 而前面**已经删掉**的条目既不计入 cleaned/bytes、也不告诉用户删了什么 ——
         * 用户只看到「清理失败」，重跑又卡在同一个文件上。失败的条目单独记进
         * errors，其余照常删除并计数。 */

### 原第 790-794 行（下方代码：`errors.push(\`${t}: 不支持删除根目录本身（只清理其中的内容）\`);`）

        /* 【keepRoot=false 的「连根删」分支已移除】
         * 唯一调用方（js/tools/junk-clean.js）恒传 true，这个分支从来没被用过，
         * 而它是这个通道里最危险的一段（递归删除传入的整个目录）。
         * 删掉它，把这个能力范围外的入口直接消灭，而不是靠"没人传 false"。
         * 如将来真需要删整个根，请走 fs:delete（那条有完整的删除门禁）。 */

### 原第 807-808 行（下方代码：`const hashFileMulti = require('../lib/hash-file').createHashFileMulti({`）

/* 单算法通道 fs:hash-file 已移除：渲染层早就改用 -multi 版本一次读盘算多个
 * 摘要（校验 1GB 文件要读 4GB 的老问题），全项目没有调用方了。 */

### 原第 809-816 行（下方代码：`const hashFileMulti = require('../lib/hash-file').createHashFileMulti({`）

/* 多算法：**一次读盘**同时算 md5/sha1/sha256/sha512。
 *
 * 【为什么需要】原渲染层的文件校验页对同一个文件连续调用 4 次
 * `fs:hash-file`，每次都完整读一遍盘 —— 校验一个 1GB 文件要读 4GB。
 * 这里改成一次流式读取、多个 hasher 并行 update，磁盘 IO 降到 1/4。
 *
 * 【顺带修】原来用 `fs.statSync(p)` 在主进程同步阻塞：大文件操作期间
 * 整个 UI（含 1.5 秒一次的 sys:stats 推送）都会卡住。改成 await fsp.stat。 */

### 原第 833-843 行（下方代码：`const overwriteBad = pathGuard.checkOverwritable(outPath);`）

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

### 原第 851-855 行（下方代码：`try {`）

  /* 【用 pathGuard.canonical() 归一，而不是各自拼字符串】
   * 旧写法把 realpath(p) 与「realpath(目录) + sep + basename(out)」直接比 ——
   * 长度前缀（\\?\）、尾点尾空格、8.3 短名在这两条路径上的展开结果不一定一致，
   * 于是同一份文件可能被判成"不同"。canonical 是项目里统一的那份归一，
   * 判同源就用同一把尺子。 */

### 原第 868-869 行（下方代码：`const MIN_ENC_SIZE = 40 + 16;`）

    /* 两版最小长度均为 56：40 字节头 + V1 的最小 CBC 块，
     * 或 40 字节头 + V2 的 16 字节认证标签（空明文也有标签）。 */

### 原第 888-891 行（下方代码：`if (typeof console !== 'undefined' && console.warn) {`）

        /* 【弃用兼容路径】HEHEENC1 是早期 AES-256-CBC 格式，没有完整性认证：
         * 密文被篡改或密码错误时可能解出一份“看似成功”的乱码。仅为了不让
         * 老文件永远打不开而保留；新加密一律写 HEHEENC2（AES-256-GCM）。
         * 渲染层会依据返回的 legacy 标记给出警告，这里再留一条主进程日志。 */

### 原第 900-903 行（下方代码：`const id = 'crypt' + ctx.nextJobSeq();`）

  /* 【必须登记成任务】加解密是整文件流式读写：原来既不进任务表（指示器里看不到），
   * 也杀不掉（job:kill 找不到 id），一个 10GB 的文件只能干等。id 用 'crypt' 前缀，
   * 分级 bg。取消时销毁读流 —— pipeline 会把这个错误一路传到回调，
   * 下面的 catch 负责清掉临时文件，目标位置的原有文件不动。 */

### 原第 955-956 行（下方代码：`handle(CH.FS.SPLIT_FILE, async (e, p, chunkMB, outDir) => {`）

/* 【分割必须登记成任务】10GB 的文件要跑很久：原来既不进任务表（指示器里看不到），
 * 也杀不掉（job:kill 找不到 id）。id 用 'split' 前缀，分级 bg（离页继续、可取消）。 */

### 原第 967-969 行（下方代码：`async function splitFileImpl(p, chunkMB, outDir, id, cancelRef) {`）

/* 【分割的实现】原来的 handler 主体逐字保留，只是多收 id / cancelRef 两个参数：
 * 这样外层能在**所有出口**（读流出错、字节数对不上、清单写失败）都清任务表，
 * 不用在三条 return/throw 路径上各写一遍 jobs.delete。 */

### 原第 975-977 行（下方代码：`const mbRaw = Number(chunkMB);`）

  /* chunkMB=Infinity / 'abc' 原来会得到 Infinity/NaN：parts 变成 1，
   * chunkSize 进 JSON 后变成 null，清单与磁盘语义都不对。分片大小必须是
   * 有限正数（UI 下限 1MB，这里按同一语义夹到至少 1MB）。 */

### 原第 990-998 行（下方代码：`const madePaths = [];`）

  /* 【madePaths 必须提到这里】
   * 它原来声明在 Promise 执行器内部，只有内部那个 fail() 能访问。
   * 但真正会失败的地方有两处在 Promise **之后**：
   *   · writtenBytes !== st.size 的校验
   *   · writeFileAtomic(manifestPath)
   * 它们访问不到 madePaths，也没有外层 try/catch ——
   * 结果输出目录里留下 N 个 .partNNN 却没有清单。代码自己的注释已经写明
   * 「下次分割必然撞 flags:'wx' 的 EEXIST 而永远失败」。
   * 提到 handler 作用域后，两处后置失败都能把本次产出的分片清干净。 */

### 原第 1002-1009 行（下方代码：`let idx = 1, ws = null, done = 0, pausedFor = null, partBytes = 0, lastSplitEmit = 0;`）

    /* 【本片已"排入写流"的字节数必须自己记，不能读 ws.bytesWritten】
     * ws.bytesWritten 是**已经落盘**的字节数（Node 文档明说「不含仍在
     * 写队列里的数据」），在高水位 16KB + 慢盘上会明显滞后于我们写进去的量。
     * 用它算「还能写多少到片界」，同一片里就会多塞几个 chunk；随后
     *   - 每片大于用户选的 chunkMB（合并时仍然对，但「按 1MB 分」的承诺破了）；
     *   - 片号与内容边界错位，靠片头/片尾做校验的工具会误判。
     * 这是竞态：本机 SSD 实测恰好每片 1048576 字节，不能证明它是对的。
     * partBytes 只在 while 里随 write 递增，与落盘进度无关，边界才是确定的。 */

### 原第 1011-1017 行（下方代码：`let settled = false;`）

    /* 【统一失败收口：读流必须销毁，否则 fd 挂到进程退出】
     * 原实现里 ws 的 error 直接 reject —— 既没 rs.destroy() 也没清半截分片。
     * 触发点很常见：默认输出目录是「源文件 + '.parts'」，同一个文件分两次
     * 必然命中 flags:'wx' 的 EEXIST。
     * 更隐蔽的是：如果 reject 发生在**背压暂停之后**，那个 drain 监听挂在
     * 一个已经出错的 ws 上，永远不会触发，rs 就再也不 resume ——
     * 读流停在暂停态、fd 不释放，直到进程退出。 */

### 原第 1033-1038 行（下方代码：`ws.on('open', () => { if (!settled) madePaths.push(partPath); });`）

      /* 【只登记"确实由我们创建成功"的分片】
       * createWriteStream 是异步打开的，'error' 可能要过一会儿才到。
       * 早期这里在 createWriteStream 之后立刻 push，于是 EEXIST 的情况下
       * 那个**别人已有的同名分片**也被当成"本次产出"，fail() 会把它删掉 ——
       * 用户明明只想"中止、别覆盖"，结果旧分片被清理掉了，这正是 wx 要防的事。
       * 现在等 'open' 事件（文件确实建成了）才登记。 */

### 原第 1072-1075 行（下方代码：`const nowSplit = Date.now();`）

      /* 【进度必须节流】原来每个 chunk（1MB 高水位）都发一次 job:progress：
       * 10GB 的文件就是 1 万次 IPC，渲染层每次都要跑一遍监听器。hash/crypt/scan
       * 都是 200–300ms 一发，这里统一成同一档；收尾再补一条 100%，否则进度条
       * 会停在最后一次节流的位置（97% 之类）。 */

### 原第 1078-1079 行（下方代码：`if (cancelRef.canceled) fail(new Error('已取消'));`）

      /* 【取消要能打断单个大文件】原来只在文件之间检查；一个 10GB 的文件要整个
       * 读完才响应「停止」。fail() 已经负责销毁两条流 + 清掉本次产出的分片。 */

### 原第 1085-1087 行（下方代码：`try {`）

  /* 源文件在分割期间被追加/截断会让「清单声明」与「磁盘实际」脱节：
     清单说 3 片、磁盘却有 5 片，合并时只读前 3 片 —— 合并结果少 20MB，
     而 UI 还显示「合并完成」。这里直接核对实际字节数与起始大小。 */

### 原第 1088-1091 行（下方代码：`try {`）

  /* 【产出之后的两处失败也要回收分片】
   * 这两步都在 Promise 之外，所以必须在外面再包一层：
   * 否则「读了半天、写了 N 片、最后校验失败」会把 N 个孤儿分片留在
   * 用户目录里，而它们既没清单、又会挡住下一次分割（wx 的 EEXIST）。 */

### 原第 1095-1097 行（下方代码：`if (writtenBytes !== st.size) {`）

    /* 源文件在分割期间被追加/截断会让「清单声明」与「磁盘实际」脱节：
       清单说 3 片、磁盘却有 5 片，合并时只读前 3 片 —— 合并结果少 20MB，
       而 UI 还显示「合并完成」。这里直接核对实际字节数与起始大小。 */

### 原第 1110-1112 行（下方代码：`for (const fp of madePaths) { try { fs.unlinkSync(fp); } catch (x) {} }`）

    /* 只清**本次确实创建成功**的分片。
     * madePaths 的登记点在 ws 的 'open' 事件里（见 openPart），
     * 所以别人已有的同名分片（EEXIST 那种）不会出现在这里 —— 这个设计要保留。 */

### 原第 1118-1119 行（下方代码：`handle(CH.FS.MERGE_PARTS, async (e, pickedPath, outPath) => {`）

/* 【合并必须登记成任务】分片多、文件大时要跑很久：原来既不进任务表（指示器里看不到），
 * 也杀不掉。id 用 'merge' 前缀，分级 bg。 */

### 原第 1130-1131 行（下方代码：`async function mergePartsImpl(pickedPath, outPath, id, cancelRef) {`）

/* 【合并的实现】原来的 handler 主体逐字保留，只是多收 id / cancelRef 两个参数，
 * 外层好把所有出口的任务表清账都收在一处。 */

### 原第 1141-1146 行（下方代码：`let man;`）

  /* 【JSON.parse 必须单独包一层，给出中文归因】
   * 清单是拆分时自己写的，但它是磁盘上的普通文件：用户可能手改、编辑器存成
   * UTF-8 with BOM、断电把尾部截断。直接 parse 的话抛出来的是
   * "Unexpected token } in JSON at position 123" —— 英文、带偏移量、没有上下文，
   * 用户只能看到一个莫名其妙的技术错误；而下面每一处校验（tool/parts/size）
   * 都给的是中文原因，唯独最外层这个最可能触发的没给。 */

### 原第 1160-1163 行（下方代码：`const parts = Number(man.parts);`）

  /* 清单里的 parts / size 也必须校验：
     - parts 少了会把磁盘上真实存在的分片静默丢掉（合并结果缺数据，UI 还说"完成"）
     - size 是非数值时 UI 会显示离谱的体积
     - parts 无上限时能触发上亿次 open 调用 */

### 原第 1174-1180 行（下方代码：`const partIndex = new Map();   // 序号 → 真实文件名`）

  /* 【分片名不能只靠「按清单推算的补零位数」拼】
   * 分割时补零位数取自「预期片数」，而清单里记的是「实际片数」；
   * 两者一旦不一致（源文件在分割期间变化、清单被手改、或者分片来自别的工具/
   * 旧版本），合并时按清单推出来的名字就与磁盘上的真实名字对不上 ——
   * 目录里明明有那一块，却报「分片缺失」。
   * 这里把目录里真实存在的分片按序号建索引：先认「推算出的名字」，
   * 对不上再退到索引里同序号的任意补零写法（part1 / part01 / part001 都认）。 */

### 原第 1223-1225 行（下方代码：`if (!found) throw new Error('输出文件名冲突过多（已尝试 1000 个），请换一个目录或文件名');`）

      /* 1000 个候选都被占用时原来会保留 finalOut = 已存在文件，
       * rename 在 Windows 上直接覆盖它 —— 用户只是选了个输出名，
       * 不该丢掉同目录里已有的第 1000 个同名变体。 */

### 原第 1229-1230 行（下方代码：`const outBad = pathGuard.checkOverwritable(finalOut);`）

  /* 默认输出名同样要过闸门：清单文件可能位于受保护目录，不能因为
   * “输出名是自动生成的”就绕过系统位置判断。 */

### 原第 1258-1259 行（下方代码：`const realName = existingNames.has(computedName) ? computedName : (partIndex.get(i) || computedName);`）

        /* 推算名存在就用它（与分割时的写法一致）；否则退到目录里同序号的真实文件。
         * readdir 失败时两个集合都是空的，仍然按推算名去读，报错文案与原来一致。 */

### 原第 1268-1269 行（下方代码：`const nowMerge = Date.now();`）

          /* 【进度必须节流】这里用的是默认 64KB 高水位：10GB 的合并会发 16 万次
           * job:progress，每次都要过一次 IPC + 渲染层监听器。统一成 200ms 一发。 */

### 原第 1301-1303 行（下方代码：`const scanRoot = normalizeRootForScan(root);`）

  /* 同 scan-tree：查重结果里的路径会被渲染层直接拿去删/打开，
   * 必须是绝对路径。相对根返回相对路径时，fs:delete 会按主进程 cwd 解析，
   * 对不上用户实际选的那棵树。 */

### 原第 1328-1331 行（下方代码：`let hashed = 0, lastHashEmit = Date.now();`）

      /* 【哈希阶段必须报进度】扫描阶段每 300ms 发一条 job:progress，而快筛与全量
       * MD5 阶段一条都不发 —— 界面停在「已检查 N 个文件」上几分钟不动，看起来像卡死
       * （实际是在算哈希）。这里多带 phase/hashed 两个字段，渲染层据此换成
       * 「正在比对内容…」文案；files 保持原样，不影响既有逻辑。 */

### 原第 1373-1375 行（下方代码：`const rs = fs.createReadStream(f);`）

              /* 【取消要能打断单个大文件】原来只在文件之间检查 cancelRef：
               * 一个 10GB 的文件要整个读完才响应「停止」，流句柄也一直开着。
               * 这里每个数据块都看一眼，取消就 destroy 掉流并拒绝。 */

### 原第 1392-1393 行（下方代码：`if (cancelRef.canceled) throw new Error('已取消');`）

            /* 取消要往外抛，不能当「这个文件读不了」跳过 —— 否则整轮查重
             * 会在用户点了停止之后继续把剩下的文件全算完。 */

### 原第 1395-1396 行（下方代码：`continue;`）

            /* 单个文件在扫描期间被删除/锁定，不应让整轮查重失败；
             * 与上面的快筛一致，跳过这一份即可。 */

### 原第 1417-1422 行（下方代码：`const maxSize = sizes.reduce((a, b) => (a > b ? a : b), 0);`）

      /* 【不能用 Math.max(...sizes)】sizes 收的是整棵树的文件大小，
       * 查重一个大目录很容易过十万项。实测
       *   Math.max(...new Array(130000).fill(1))
       * 直接抛 RangeError: Maximum call stack size exceeded（13 万之前正常）。
       * 过线即整轮查重失败，而报错跟"文件太多"毫无关系，用户根本猜不到原因。
       * reduce 版没有参数个数上限。 */

### 原第 1444-1446 行（下方代码：`const largeZip = await zipLarge.compressIfLarge({ paths, outZip, fsp, path, tempNames });`）

  /* 单目录 > 1GB 走 7za：adm-zip 会把整棵树读进内存（见 lib/zip-large.js）。
   * zipLarge 由 deps 注入：测试会把 handler 体抽出来单独执行，
   * 那一份上下文里没有 require。 */

### 原第 1450-1456 行（下方代码：`const used = new Set();`）

  /* 【目录也要做重名编号，不能只给文件编号】
   * 早期目录直接用 `zip.addLocalFolder(p, path.basename(p))`：把
   *   D:\项目A\docs  和  E:\项目B\docs
   * 一起拖进来时，两者的条目前缀都是 `docs/`，adm-zip 会按条目名合并，
   * 于是其中一份 docs\x.txt 被另一份同名文件覆盖 —— 实测压完只剩一份，
   * 返回结果还报「压缩完成」，属于静默丢数据。文件那条支路早就加了 used
   * 去重，目录这条漏了。这里对顶层目录名用同一套 used 集合编号。 */

### 原第 1470-1473 行（下方代码：`await zip.addLocalFolderPromise(p, { zipPath: uniqEntryDir(path.basename(p)) });`）

      /* 【必须走 Promise 版】addLocalFolder 是同步的：它把整棵树逐个 readFileSync
       * 读进内存，期间主进程的事件循环被占死，窗口直接「未响应」（大目录要卡几十秒）。
       * addLocalFolderPromise 产出的条目集合与同步版逐条一致（实测 docs/x.txt、
       * docs/sub/y.txt、空目录条目都相同），同样带符号链接逃逸与环检测。 */

### 原第 1495-1500 行（下方代码：`const zipTmp = tempNames.tempPathFor(outZip, 'ziptmp');`）

  /* 【先写临时文件，成功后再改名】
   * writeZip 直接写 outZip：中途磁盘满/权限失败会留下半截 zip，
   * 而开头已经检查过「不存在」，用户看到的是一个损坏的产物，
   * 下次再压缩又会因为「输出已存在」被拒。临时名 + rename 让失败
   * 时目标路径保持原样（本通道在入口已拒绝覆盖，所以没有旧产物可保留）。
   */

### 原第 1503-1507 行（下方代码：`await zip.writeZipPromise(zipTmp).catch((err) => {`）

    /* 【writeZip 同步、writeZipPromise 逐条目异步】同步版在主进程里做完整 deflate，
     * 压一个大目录就是几十秒的「未响应」。Promise 版每压完一个条目就让出事件循环，
     * 界面能正常拖动、其它 IPC 也照常响应。
     * 注意它失败时 reject 的是**字符串**而不是 Error，直接抛会让错误序列化取不到
     * message（界面上只剩一个 undefined），所以这里统一包成 Error。 */

### 原第 1520-1521 行（下方代码：`if (typeof outDir !== 'string' || !outDir.trim()) throw new Error('解压目标目录不能为空');`）

  /* 解压是批量写盘：目标目录也必须过「系统位置」闸门，不能只依赖对话框。
   * 否则构造一次 IPC 就能把整包内容写进 C:\Windows / 盘符根。 */

### 原第 1528-1531 行（下方代码：`const raw = zip.getEntries().map((en) => ({`）

  /* 安全预检：先枚举全部条目并做静态判定，通过后才真正写盘。
     原实现直接 extractAllTo(outDir, true)：overwrite=true（静默覆盖同名文件）
     且没有任何预检，构造过的压缩包可以穿越写出目标目录、用 ADS 藏内容、
     用设备名/UNC 写到任意位置。详见 lib/archive-guard.js。 */

### 原第 1535-1538 行（下方代码：`size: en.header && typeof en.header.size === 'number' ? en.header.size : undefined,`）

    /* 【缺失的 size 必须传 undefined，不能补 0】
     * archive-guard 把「非安全整数 / 负数」判为 BAD_SIZE 并要求在写盘前失败。
     * 这里若把缺失字段补成 0，缺失声明的条目就会被当成合法的 0 字节条目，
     * 预检形同虚设；真正解压时才按 getData() 分配内存，可能已经太晚。 */

### 原第 1547-1550 行（下方代码：`if (!verdict.ok) throw new Error('压缩包预检未通过');`）

  /* archive-guard.inspectEntries() 的契约是「要么 return {ok:true}，要么直接 throw」，
   * 不存在 ok:false 的返回。所以下面这行是**死代码**（永不成立），
   * 保留只为防御将来 guard 改成返回 {ok:false} —— 那时这一行会自动生效。
   * 不要因为「看起来没用到」而删掉，也不要误以为这里有失败返回值分支。 */

### 原第 1555-1561 行（下方代码：`若目录 sub/ 因冲突改名成 sub(1)/，而文件 sub/b.txt 仍写进原来的 sub/，`）

  /* 两个必须同时成立的性质：
     1) 同名不覆盖（用户原有文件不能被归档内容冲掉）
     2) 目录条目与文件条目路由到同一父目录
        若目录 sub/ 因冲突改名成 sub(1)/，而文件 sub/b.txt 仍写进原来的 sub/，
        归档内容就混进了用户已有目录。
    所以：目录条目一律复用（不编号），只有文件在冲突时加序号。
     3) 中途失败要回滚，不能留半成品（与 seven:extract 行为一致） */

### 原第 1562-1572 行（下方代码：`const createdDirs = [];   // 本次新建的目录，append 顺序即创建顺序`）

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

### 原第 1574-1575 行（下方代码：`if (!outDirExisted) createdDirs.push(path.resolve(outDir));`）

  /* outDir 本身如果也是本次新建的，失败回滚也应把它删掉；
   * 否则解压一半失败会在用户目标位置留下一个空目录。 */

### 原第 1612-1613 行（下方代码：`for (let i = createdDirs.length - 1; i >= 0; i--) {`）

    /* 回滚目录：由深到浅 rmdir。非空（里面有并发写入的东西）就留着，
     * rmdir 的 ENOTEMPTY 被吞掉 —— 留一个非空目录比误删内容安全。 */

### 原第 1623-1624 行（下方代码：`copyTree,`）

    /* copyTree 同时给「定时备份」用：定时在后台跑、不经过渲染层，
     * 但必须与手动备份走同一份实现，否则两条路的行为会分叉。 */
