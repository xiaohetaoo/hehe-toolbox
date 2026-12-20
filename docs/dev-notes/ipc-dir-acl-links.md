# ipc/dir-acl-links.js 设计说明存档

> 从源文件移出的长篇块注释，保留原意便于追溯；代码行为未改变。

### 原第 2-29 行（下方代码：`const path = require('path');`）

/* 目录搬家（dir:move*）+ 权限与链接（acl:* / link:* / file:who-locks*）两个 IPC 域。
 *
 * 【文件名为什么叫 dir-acl-links，而不是原来的 acl-links】
 * 本文件最大的两块逻辑是**目录搬家**：dirMoveRun（约 320 行）、
 * copyTreeExcludingLinks、restoreLinksIntoTarget、verifyCopy、
 * linkTargetAbs、isInsideTree、normalizeForComparePath。原来的名字只提
 * acl/links，想找 `dir:move` 的人 grep `ipc/dir-move` 会一无所获。
 * 改名不改变任何代码归属 —— 下面这段「为什么合在一起」的论证仍然成立。
 *
 * 【任务 5 从 main.js 搬出，逻辑逐字搬移，未改语义】
 * 函数体与 handler 体原样来自 main.js，只把两类引用改成显式参数：
 *   1) 闭包状态（win / jobs / send / jobSeq）→ ctx（见 ipc/ctx.js）；
 *   2) main.js 的通用助手（handle / ps / runCmd / pathExists / shortErr）→ deps。
 * 其余一律仍是本文件顶部的 require，与 main.js 用的是同一批模块。
 *
 * 【为什么这两个域在同一个文件里】
 * 实测依赖图：它们共享 19 个辅助函数。dirMoveRun 直接调用 collectLinks 与
 * linkNatures；ACL 诊断用 readAclFacts；verifyCopy 用 hashFile。
 * 硬拆成 ipc/dir-move.js + ipc/dir-acl-links.js 会让其中一半变成「必须跨模块
 * 导出才能用」，反而制造新的耦合 —— 与「降低维护成本」的目标相反。
 * 所以按真实依赖组织成一个模块。
 *
 * 【dirMoveBusy / _isAdminCache 从 main.js 的模块级变量搬到这里】
 * 这两个状态本来就只服务于这片域：
 *   · dirMoveBusy = 进程内单飞（不允许两对目录同时搬家）；
 *   · _isAdminCache = 管理员判定的三态缓存（null 未知 / true / false）。
 * 语义完全不变 —— 它们搬走之后，main.js 里已经没有任何代码读它们。
 */

### 原第 43-44 行（下方代码：`module.exports = function register(ctx, deps) {`）

/* PS_PATH_BATCH 留在 main.js（那边还有多处用它）。这里由 deps 传入，
 * 保证全项目只有一份定义 —— 两份的话改一处忘另一处，分块大小会不一致。 */

### 原第 64-69 行（下方代码：`function nextJobId(prefix) { return prefix + ctx.nextJobSeq(); }`）

  /* 【send 必须来自 deps，不能是 ctx.send】
   * ctx.send 只发主窗口；main.js 的 send() 才是三档路由（ALS sender /
   * 无调用者回退主窗 / 调用者已销毁丢弃）。本模块的 dirMoveRun 会发 7 个
   * 阶段的进度事件 —— 从 ctx 取 send 的话，独立工具窗口里跑「目录搬家」
   * 时进度全跑到主窗口，发起窗口看到的是「点了没反应」。
   * 详见 ipc/media-ffmpeg.js 里同一处的说明。 */

### 原第 74-86 行（下方代码：`let dirMoveBusy = false;`）

/* 进程内单飞：同一时刻只允许一次搬家。
 *
 * 【它在 register 内部，不是模块作用域 —— 原注释说反了】
 * 这一点必须说清，因为它看起来像是应该放模块作用域的（「单飞标志必须是
 * 全进程唯一」）。之所以仍然安全：main.js 只调用一次 register
 * （第 5080 行那一次），所以这里声明的变量全进程也只有一份，互斥成立。
 *
 * 【为什么留在 register 内部】与 ipc/media-ffmpeg.js 的 recProc 一致 ——
 * 两个模块都把「随 register 生命周期存在」的状态放在 register 里。
 * 何况放到模块作用域会让人怀疑「是不是有多份实例」，那才是真误导。
 *
 * 【但它绝不能挪进某个 handle 回调】那样每次调用都会拿到一个新变量，
 * 互斥就失效了。这条才是本注释真正要守的事。 */

### 原第 89-91 行（下方代码：`let _isAdminCache = null;`）

/* 管理员判定的三态缓存：null = 未知（查询失败），true/false = 确定结论。
 * 只有真的拿到明确的 0/1 才写缓存；查询失败保持 null 并在下次重试，
 * 因为一次瞬时失败不能让这个进程余生都自认不是管理员。 */

### 原第 97-98 行（下方代码：`const missing = [];`）

  /* 先确认文件存在：Restart Manager 对不存在的路径会返回成功但空列表，
   * 那会让用户误以为「没有进程占用」，其实是路径本身错了。 */

### 原第 110-121 行（下方代码：`const rows = [];`）

  /* 【必须分块，否则深路径必然 spawn ENAMETOOLONG】
   * 早期这里把 list 全部拼成一个数组字面量。file:who-locks-dir 允许注册
   * 200 个文件（见上面 `files.length >= 200` 的上限），而 Windows 命令行
   * 上限约 32767 字符：200 个 200 字符的路径拼出来接近 4 万字符，
   * execFile 直接抛 ENAMETOOLONG，PowerShell 根本没启动 ——
   * 用户看到的是一个 spawn 错误，而不是占用列表。
   * 同一文件的 link:scan / linkNatures 早就为此做了 PS_PATH_BATCH 分块，
   * 这里保持一致；每块单独起一次 ps，结果合并。
   *
   * 【分块不能改变结论】RM 是「整批注册再取进程列表」，分块后每块各自
   * 给出该块内文件被谁占用；把各块的 lockers 按 pid+type 去重合并即可，
   * 与整批查询的语义等价（我们本来也无法把进程一一对应到具体文件）。 */

### 原第 143-144 行（下方代码：`blockErrors.push('错误码 ' + code);`）

      /* 某一块的 RM 失败（例如混进了目录/链接导致整批 ERR 5）不应该
       * 让整次查询作废 —— 其余块的结果仍然有效，如实记下这一块失败即可。 */

### 原第 156-157 行（下方代码：`if (blockErrors.length && blockErrors.length === Math.ceil(list.length / PS_PATH_BATCH) && !rows.length) {`）

  /* 一块都没成功、且确实有分块 → 说明查询整体不可用（不是「没有占用」）。
   * 必须抛出去，否则会被当成「查了，没占用」。 */

### 原第 162-170 行（下方代码：`const needPath = rows.filter((r) => r.type !== 'service');`）

  /* 补上进程的可执行路径与启动时间，方便用户判断「这是不是我自己开的」。
   * RM 只给 PID 和名字，路径要从进程表取。取不到（已退出/无权限）就留空。
   *
   * 【一次 PowerShell 取回整批，不要每个 pid 起一次】
   * 早期这里是循环里逐个 ps()，5 个占用进程就是 5 次 powershell.exe 启动，
   * 拖到四五秒才出结果。而 RM 一次就能给出全部 pid，没有理由逐条查。
   * 现在把整批 pid 拼成一次调用的 `-Id 1,2,3`，每行回一个
   * `pid \t ProcessName \t Path \t WorkingSet`，再按 pid 合并回去。
   * 取不到的字段照旧留空，不因为某个进程没权限/已退出就中断整批。 */

### 原第 223-234 行（下方代码：`const stats = {`）

  /* 【复制期间源条目消失不是"搬家失败"】
   * 源目录往往是活的：用户一边搬一边在往里写日志、删临时文件，
   * 或者别的程序在清理缓存。readdir 拿到了目录项，等到 copyFile 时
   * 那个文件可能已经不在了 —— 抛 ENOENT。
   * 早期这里没有兜底，一个 ENOENT 就让整次搬家中止并回滚：
   * 大目录搬了半小时，因为一个被删掉的临时文件全白费，
   * 而报错是裸的「ENOENT: no such file or directory, copyfile ...」。
   * 现在的口径：
   *   · ENOENT（源条目已消失）→ 跳过并计数，最后如实告诉用户跳了几个；
   *   · EBUSY/EPERM/EACCES（真被占用/没权限）→ 仍然抛出，因为这必须
   *     让用户去处理（关闭程序/提权），静默跳过会得到一份悄悄变少的副本。
   */

### 原第 235-238 行（下方代码：`const stats = {`）

  /* 【消失的条目要按类型分开计数】
   * 早期把文件与目录都算进一个 skippedDisappeared，界面文案却统一写成
   * 「N 个文件在复制期间从源目录消失」—— 一个目录被删掉时这句话是错的，
   * 而且用户会去数文件，数不出来。所以文件与目录各记一份，界面按两者组合说话。 */

### 原第 243-249 行（下方代码：`links: [],`）

    /* 【复制时看到的链接必须全部带回去】
     * 预检的 collectLinks 有 20 万条目上限；超限时它只返回前 20 万条里的链接，
     * 而复制阶段照样会跳过所有链接（ent.isSymbolicLink() 分支）——
     * 于是超出上限的那些链接「被跳过了但没被重建」，目标侧静默少一批链接，
     * 预检/校验都发现不了（校验本身就跳过链接）。这里的 links 是复制过程中
     * 实际遇到的全部链接，调用方与预检结果合并后再重建，上限只影响扫描速度，
     * 不再影响数据完整性。 */

### 原第 282-292 行（下方代码：`const msg = (err && err.message) || '';`）

          /* 子目录整个消失（被删了）也算「复制期间消失」，不当致命错。
           * walk 内部把 readdir 失败包装成了可读文案（不再带 err.code），
           * 所以这里靠原文里是否含 ENOENT 来判定；其它读取失败照旧上抛。
           *
           * 【必须把刚才建出来的空目录删掉】
           * walk(childRel) 第一件事就是 fsp.mkdir(dstDir, { recursive: true })，
           * 之后才 readdir —— 也就是说目录不存在这件事是**readdir 时**才发现的，
           * 那时目标侧的空目录已经建好了。不删的话目标树里就多一个源里没有的
           * 空目录，而 verifyCopy 只从**源侧**往目标侧对，永远发现不了它。
           * 安全性：只删「刚由 walk 创建、且确认为空」的目录 —— 先 readdir 确认
           * 为空，再用 rm 且不开 recursive，绝不递归删掉可能存在的别的东西。 */

### 原第 309-310 行（下方代码：`noteGone(childRel, 'file');`）

            /* 源文件在 readdir 之后、copyFile 之前被删掉了 —— 跳过它继续搬，
             * 最后把「跳了几个」如实告诉用户（静默跳过等于悄悄少拷文件）。*/

### 原第 315-316 行（下方代码：`const why = err.code === 'EBUSY' ? '文件正被其它程序占用'`）

            /* 真被占用/没权限：必须让用户处理，不能静默跳过 ——
             * 否则用户拿到一份"成功"但少了文件的副本。换成能看懂的文案。 */

### 原第 331-332 行（下方代码：`return Object.assign({}, stats, { skippedDisappeared: totalGone() });`）

  /* 对外的返回结构保持一个总数（调用方与 emit 都用它），
   * 但也把分类计数带回去，界面可以用更准确的说法。 */

### 原第 342-348 行（下方代码：`let absTarget = linkTargetAbs(l);`）

      /* 【目标落在源目录树内部时必须改写】
       * 搬家第 3 步把源目录改名成 .hehe-bak、第 6 步删掉它。所以任何
       * 「目标在源树内部」的链接（指向源自身、源内子目录、源内兄弟目录）
       * 如果照抄旧的绝对目标，重建出来的链接指向的是一个**马上就会消失**
       * 的路径 —— 搬家全程不报错、界面说「搬家完成」，目标侧那个链接却是死的。
       * 这类链接的正确目标是「新位置里的对应路径」：src\sub → dst\sub。
       * 目标在源树之外的（别的盘、别的目录）才保持原样。 */

### 原第 351-356 行（下方代码：`const srcNorm = normalizeForComparePath(srcAbs);`）

        /* 【相对路径必须用**归一后**的两端算】
         * 只把 isInsideTree 改成归一比较还不够：这里若拿原始字面量算
         * path.relative，8.3 短名的目标（...\VERYLO~1\sub）会算成
         * '..\VERYLO~1\sub'，path.join 出来的是一条指回旧位置的怪路径 ——
         * 链接建得成功、源一改名就成死链（实测：readlink 仍是短名旧路径）。
         * 两端都过 normalizeForComparePath，relative 才知道它们同源。 */

### 原第 364-373 行（下方代码：`if (await pathExists(dstChild)) {`）

      /* 【目标侧同名项要按类型清，清不掉必须记账】
       * 原写法是 `try { fs.unlinkSync(dstChild); } catch (e) { 空 catch }`：
       *   · unlinkSync 只能删文件/链接，同名项是**目录**时必然 EPERM/EISDIR，
       *     然后被空 catch 吃掉 —— 接着 symlink 撞上已存在的目录而失败，
       *     报出来的错是「重建链接失败」+ 一句跟真正原因无关的 EEXIST；
       *   · 真要删时用同步调用阻塞主进程（这里已经在 async 函数里）。
       * 现在先 lstat 判类型再删，仍失败就把可读原因 push 进 failed，
       * 让上层能如实说出「目标侧已有同名项且清不掉」，而不是吞掉。
       * 理论上这个分支不该走到（目标目录树是我们刚建的），但
       * 「刚建好的树」和「此刻磁盘上的树」可能被第三方改过，不能假设。 */

### 原第 378-380 行（下方代码：`fs.rmSync(dstChild, { recursive: true, force: true });`）

            /* junction / 目录链接在 Windows 上 lstat 也报 directory，
             * 但带 reparse 标记；用 rmSync 递归删对两者都安全
             * （它删的是这个条目本身，不会跟着链接进去删目标）。 */

### 原第 386-387 行（下方代码：`throw new Error('目标侧已有同名项且无法清除（' + dstChild + '）：' + ((e && e.message) || e));`）

          /* 不吞：这里失败就等于后面的 symlink 注定失败，
           * 早一点把真正的原因（清不掉同名项）说出来。 */

### 原第 391-403 行（下方代码：`const isLive = (p) => { try { fs.statSync(p); return true; } catch (e) { return false; } };`）

      /* 源侧这个链接本来是活的吗？两个用途：
       *   1) 建完自检（见下）只对活的做要求；
       *   2) 把「源侧可读」的链接收集起来回传给调用方 —— 源目录改名之后，
       *      这些链接在目标侧也必须可读（那时才看得出「照抄旧路径」的坏链）。
       *
       * 【判据必须是 stat，不能用 access/readdir 组合】
       * 实测（本机）：一个目标已被删的悬空 junction，
       *   lstat → ok   access → ok   readdir → ENOENT   stat → ENOENT
       * access 判的是「这个**条目**能不能访问」，悬空链接的条目当然在，
       * 于是它一路返回成功 —— 拿它当「活得成」的判据会把悬空链接当成活的。
       * stat 会跟随链接、目标不在就抛 ENOENT，这才是「能不能读到东西」。
       * readdir 也能判，但它对**文件**链接无效（不是目录），
       * 所以统一用 stat。 */

### 原第 411-412 行（下方代码：`await fsp.symlink(absTarget, dstChild);`）

        /* 文件符号链接：不加类型参数（Node 默认按 file 语义创建）。
         * 需要 SeCreateSymbolicLinkPrivilege，失败会被下面的 catch 记入 failed。 */

### 原第 416-418 行（下方代码：`throw new Error('无法判断这个链接指向目录还是文件，拒绝重建（避免造出打不开的链接）');`）

        /* 连「目录还是文件」都判不出来：宁可不建，也不造一个坏链接。
         * junction 与符号链接在目标类型上不通用，猜错的代价是
         * 「搬家成功但链接打不开」这种最难排查的形态。 */

### 原第 421-435 行（下方代码：`if (srcReadable && !isLive(dstChild)) {`）

      /* 【建完当场验一次：源侧可读的，目标侧也必须可读】
       * 这一层抓的是「链接建出来了，但它指向的东西此刻就不存在」——
       * 典型是目标盘的对应目录没被复制过去，或者目标路径拼错。
       * 这类失败很隐蔽：symlink 调用本身会成功（Windows 允许悬空 junction），
       * 不做自检的话 created 会 +1，一路「成功」到界面上。
       *
       * 【它抓不到「内部链接照抄旧路径」那个 bug，说清楚免得误以为有保险】
       * 那种情况下，链接目标此刻（源目录还没改名）完全有效，readdir 会成功；
       * 链接是等到第 3 步源目录改名 .hehe-bak 之后才变死的。
       * 那个 bug 由**目标改写**（上面的 isInsideTree 分支）解决，
       * 不是靠这里兜住的 —— 真正的兜底是最后 verifyLinkReadable 之后
       * 对目标侧整树链接的抽查（那时源已经改名，坏链会露出来）。
       *
       * 只对源侧本来可读的链接做要求：源侧本来就悬空的，重建出来悬空是
       * 「保持现状」，不该判失败。 */

### 原第 461-463 行（下方代码：`try {`）

    /* 目标本身不存在时，至少把**父目录**解析掉：
     * C:\...\VERYLO~1\sub（sub 还不存在）也能归一到长名形态。
     * 这是重建链接时最常见的状态 —— 目标此刻可能还没被复制过去。 */

### 原第 508-514 行（下方代码：`const errors = [];`）

  /* 【分批查 + 如实上报失败】
   * 早期这里把全部路径拼成一条命令、并用一个空 catch 吞掉所有异常：
   *   - 路径一多就 spawn ENAMETOOLONG（命令行超限），整趟查询根本没跑；
   *   - 失败与「个别链接查不到」被抹成同一个状态，调用方无从区分，
   *     而「查不到性质」会让重建直接拒绝 —— 于是源目录里链接一多，
   *     这个目录就永远搬不动，界面只说「无法判断这个链接指向目录还是文件」。
   * 现在按 PS_PATH_BATCH 分批，失败的批次记进 error 由调用方展示。 */

### 原第 522-523 行（下方代码：`\`Get-Item -LiteralPath @(${arr}) -Force -ErrorAction SilentlyContinue | \` +`）

        /* 结尾的 exit 0：悬空链接会让 PowerShell 返回非零，而那是正常状态
         * （搬到别处的目录里本来就可能留着指向已消失目标的链接）。 */

### 原第 532-544 行（下方代码：`if (!attrs) continue;`）

        /* 【Attributes 读不到时不能猜成 'file'】
         * 原实现是 `(/Directory/i.test(attrs) ? 'dir' : 'file')` —— 空串走 else，
         * 于是「读不到」被当成「它是文件」。
         * 实测差异（本机 vs GitHub windows-latest runner）：
         *   本机：悬空 junction 的 Attributes 含 Directory，判出 'dir'（正确）
         *   CI：  同一操作 Attributes 返回空串，被判成 'file'
         * 后果不是「显示不对」，而是**重建走错分支**：文件链接要用
         * fsp.symlink(absTarget, dstChild)（需要 SeCreateSymbolicLinkPrivilege），
         * 非管理员下必然 EPERM，整个搬家中止并回滚 —— 一台机器能不能搬成功，
         * 竟然取决于 PowerShell 能否读到那个 Attributes。
         * 判不出来就不该登记：让调用方显式看到「性质未知」，由
         * restoreLinksIntoTarget 的 unknown 分支拒绝重建并如实报错，
         * 而不是偷偷按文件处理。 */

### 原第 577-579 行（下方代码：`const { src, dst, jobId: clientJob } = opts || {};`）

  /* 【为什么不用解构默认值】`{src, dst} = {}` 那种写法会让推断把整个参数
   * 当成空对象，src/dst/jobId 全部变成「不存在」。改成可选参数 + 显式解构，
   * 语义一模一样（不传时得到 undefined，下面都做了 || 兜底）。 */

### 原第 590-591 行（下方代码：`let innerLinkCheckList = [];`）

  /* 源侧可读的链接清单（复制阶段填，第 5 步用来抽查目标侧）。
   * 提到函数作用域是因为它跨越「复制」和「验证链接」两个阶段。 */

### 原第 594-598 行（下方代码：`let dstOwned = false;`）

  /* 【目标目录的所有权标记】
   * 只有当我们确认「目标原本不存在，是我们复制出来的」之后，才允许在失败时
   * 回滚删除它。没有这个标记，任何在「目标已存在」处抛出的错误都会被
   * catch 里的回滚当成「删掉半成品」，把用户原有目录递归删光。
   * 两个阶段（复制 / 校验 / 改名）的失败回滚都必须过这一层。 */

### 原第 624-630 行（下方代码：`let lockedPaths = [];`）

    /* 【执行阶段也要真的查一次占用，不能恒传空数组】
     * 早期这里写死 lockedPaths: []，等于预检的占用结论和执行现实完全脱节：
     * 预检说「可以搬」，执行时 fsp.cp 撞到被占用文件才失败，白拷一遍再删掉。
     * 但**不能**改成「必须无占用才允许执行」—— 占用可能在这几秒内消失，
     * 那样会把本来能成功的搬家拒掉。所以这里只做「再核一次」：
     * 有占用就带着 lockedPaths 进 validateMove，由它按原有规则给出 LOCKED 结论
     * （提示先关闭占用它的程序），行为和预检一致，用户不会看到两套说法。 */

### 原第 641-643 行（下方代码：`emit('check', { ok: true, lockCheckError: err.message });`）

          /* 执行阶段查询失败不阻断搬家：占用本来就可能在几秒内消失，
           * 这里再查只是「再核一次」。失败就当作没查到，但仍要如实记下来，
           * 由下面 emit 出去，别让用户以为「已确认无占用」。 */

### 原第 652-653 行（下方代码：`srcIsCritical: pathGuard.isProtectedForModify(srcAbs).protected,`）

      /* 与预检用同一判据（isProtectedForModify），保证两阶段说法一致。
       * 原因也要带上：SRC_CRITICAL 的笼统文案对用户没有指导意义。 */

### 原第 672-682 行（下方代码：`const moveCtx = { srcPath: srcAbs, dstPath: dstAbs, bakPath, linkPath: srcAbs };`）

  /* 【这个局部变量叫 moveCtx，不叫 ctx】
   * 它只是把这次搬家的四个路径打包起来，**没有任何代码读它**
   * （原来的压制注释写的是 no-unused-vars，但搬到这里之后它同时触发了
   * no-shadow —— 因为外层 register(ctx, deps) 的形参也叫 ctx）。
   * 与其同时挂两条压制，不如改个名：no-shadow 立刻消失，读代码的人也不必
   * 再去分辨「哪个 ctx」。
   *
   * 【为什么不直接删掉】它赋值的四个值都由上面的代码算好、并且在别处使用，
   * 这个对象本身是历史遗留的"准备好了但没用上"的打包。按本轮「只搬代码、
   * 不改语义」的口径，不删 —— 删它属于清理，应该单独一轮做，
   * 而且 no-unused-vars 的压制登记也说明它被有意保留。 */

### 原第 687-691 行（下方代码：`let cpStats = null;`）

  /* 【cpStats 必须在两个 try 之外声明】
   * 它在「1) 复制」的 try 里被赋值，却要在「2) 校验」的 try 里读取
   * （合并两阶段的"消失"计数）。写在第一个 try 内的话，第二个 try
   * 根本访问不到它 —— 正是 js/app.js 里 finally 读 try 内 let 那类
   * 块级作用域错误（那里每次必抛 ReferenceError）。这里提前声明。 */

### 原第 697-705 行（下方代码：`if (await pathExists(dstAbs)) {`）

    /* 【不要先 mkdir，也不要用 errorOnExist】
     * 实测（本机 Node 24 / Windows）：fsp.cp 的目标**已存在**且
     * errorOnExist:true 时，不是抛异常，而是让 Node 进程直接崩溃
     * （退出码 127，无任何 JS 栈）。先 mkdir 再 cp 正好制造这个组合。
     *
     * 所以：目标存在性由我们自己先判（上面的 validateMove 已经查过 dstExists，
     * 这里再兜一次，防并发），cp 只负责「往不存在的路径写」。
     * 去掉 errorOnExist 后，目标若意外存在会被 cp 合并写入 ——
     * 但那已经被前置的 EEXIST 检查挡住了，不会走到这里。 */

### 原第 706-713 行（下方代码：`if (await pathExists(dstAbs)) {`）

    /* 【这道防覆盖检查必须在「标记已创建」之前，且不能进回滚范围】
     * 原来它就写在这个 try 的第一行：预检通过后、执行前若目标路径上冒出了
     * 东西（用户在预检后自己建了 D:\backup\photos，或两个请求抢同一个 dst），
     * 这里抛异常 → 立刻被同一 try 的 catch 接住 → catch 第一件事是
     *   fsp.rm(dstAbs, { recursive: true, force: true })
     * 于是「为避免覆盖已拒绝」变成了「把那个已存在的目录整个删掉」，
     * 用户目标侧的数据当场消失，报错还写着「源目录未受影响」。
     * 现在用 dstOwned 记录「这个目标是我们自己建的」，只有它为 true 才回滚删除。 */

### 原第 717-726 行（下方代码：`try {`）

    /* 【「目标是我们建的」这个标记必须在 mkdir 成功之后才置位】
     * 原实现先置 dstOwned=true，再交给 copyTreeExcludingLinks 去
     * mkdir({recursive:true})。若在「检查不存在」与「真正建目录」之间
     * 有别的进程/用户在同一路径建了目录，recursive mkdir 会把 EEXIST
     * 当成功、直接往别人的目录里合并写；随后任一步失败，catch 里按
     * dstOwned=true 递归 rm 整个目标 —— 用户刚建好的目录被删掉。
     * 现在先用非递归 mkdir 原子抢占，成功才算「本进程创建」；EEXIST
     * 则明确拒绝，绝不回滚删除别人的目录。
     * 父目录允许不存在（用户可能选了新位置），只对父目录用 recursive；
     * 回滚仍只删 dstAbs 本身，不碰父目录。 */

### 原第 736-748 行（下方代码：`const treeLinks = await collectLinks(srcAbs);`）

    /* 【必须先找出源目录树里的链接，复制时把它们排除掉】
     * fs.cp 对 reparse point 默认按符号链接处理，要调用 symlink() 重建，
     * 而 Windows 创建**符号链接**需要 SeCreateSymbolicLinkPrivilege。
     * 实测（非管理员）：源目录含一个 junction 时 fsp.cp 直接抛
     *   EPERM: operation not permitted, symlink ...
     * 加 verbatimSymlinks: true 同样 EPERM；只有 dereference: true 能过，
     * 但那会把链接目标的内容整个复制进来 —— 语义错误（多出副本，
     * 目标在别的盘时还会失败）。
     *
     * 所以分两步：先把「除链接之外」的内容复制过去（链接一概不参与），
     * 再按相对路径在目标侧用 fs.symlinkSync(target, dest, 'junction') 重建
     * —— junction 类型不需要那个特权。
     */

### 原第 751-755 行（下方代码：`const mergedLinks = [];`）

    /* 【把复制阶段补发现的链接并进来】
     * collectLinks 有条目上限（20 万）。超限时预检清单会少掉一部分链接，
     * 而复制阶段一定见过它们 —— 不合并就会出现「目标侧少链接、全流程不报错」。
     * 按小写路径去重：同一棵树里同大小写不同的同一路径不会出现，
     * 但两份来源可能因为短名/长名差异重复给出同一条。 */

### 原第 764-766 行（下方代码：`const ln = await linkNatures(mergedLinks);`）

    /* 链接不在 cp 的范围里了，所以 cp 不会再碰 symlink()，EPERM 消失。
     * 重建前先判定每个链接指向目录还是文件 —— 目录用 junction（免特权），
     * 文件用符号链接（用 junction 会造出打不开的坏链接且不报错）。 */

### 原第 768-769 行（下方代码：`if (ln.error) emit('check', { ok: true, linkNaturesError: ln.error });`）

    /* 性质查询失败不阻断搬家（受限的都是「重建时会不会被判成性质不明」），
     * 但必须报出来：否则用户只会看到「无法判断这个链接指向目录还是文件」。 */

### 原第 774-777 行（下方代码：`if (linkRestore.failed && linkRestore.failed.length) {`）

    /* 【重建失败必须报出来，不能静默】
     * 若某个链接没建起来，目标侧就少一个条目，而源侧还有 ——
     * 这会让「校验」步骤觉得文件对不上，也可能让用户以为搬家成功但
     * 实际少了东西。所以这里直接失败并回退，而不是记一笔继续走。 */

### 原第 786-790 行（下方代码：`skippedDisappeared: cpStats.skippedDisappeared,`）

      /* 【跳过的条目数必须如实报出去】
       * 静默跳过等于让用户拿到一份悄悄变少了的副本，而且事后对不上数
       * （源侧还在、目标侧少了）会让人以为是搬家本身坏了。
       * 只说个数和一个样例，不把几十条路径全塞进提示。
       * 文件与目录分开给：一个目录被删掉时，说成「N 个文件消失」是错的。 */

### 原第 801-802 行（下方代码：`try {`）

  /* ---------- 2) 逐文件校验：大小 + 完整 SHA-256 ----------
   * 同尺寸修改也必须发现，包括超过 512MB 的文件。 */

### 原第 807-812 行（下方代码：`const goneFiles = ((cpStats && cpStats.skippedFiles) || 0) + (vr.skippedFiles || 0);`）

    /* 【复制阶段与校验阶段「消失」的数字必须合并显示，不能出现两套】
     * 两个阶段都可能遇到源条目被删：复制时 catcher 记一份、校验时又记一份。
     * 如果各报各的，用户会看到「跳过 2 个」然后「跳过 3 个」，不知道哪个算数。
     * 这里把校验阶段的增量加上去，一次性报总数（UI 只认这一处）。
     * 注意 cpStats 与 vr 统计的都是**不同**条目（校验阶段多出来的是
     * "复制完之后才被删"的那批），相加不会重复计数。 */

### 原第 838-840 行（下方代码：`try {`）

  /* ---------- 4) 在原位置建目录联接 ----------
   * 从这一刻起进入「危险中间态」：原路径是空的。任何失败都必须
   * 先把 .bak 改回原名。 */

### 原第 843-849 行（下方代码：`await fsp.symlink(dstAbs, srcAbs, 'junction');`）

    /* 【不用 cmd /c mklink】那条命令要把路径拼进 PowerShell 字符串，
     * 双引号内的 $ 会被当变量/子表达式展开、反引号会被当转义符 ——
     * 而 Windows 允许目录名含这两个字符。一个叫 $(...) 的目录会被执行，
     * 既是功能失效也是注入风险。
     * 这里直接用 Node 原生 API，路径作为**参数**传递，不经过任何 shell 解析。
     * 注意参数顺序是 (target, path)：symlink 先给目标，再给链接自身位置。
     * junction 类型不需要管理员权限。 */

### 原第 865-873 行（下方代码：`try {`）

  /* ---------- 5) 验证链接真的可读 ----------
   * 建了链接不代表链接是好的：要真的读一遍其中的文件。
   *
   * 【这里才是「树内部的链接」真正的兜底】
   * 到这一步源目录已经改名成 .hehe-bak，所以任何「照抄旧绝对路径」
   * 重建出来的链接此刻都是死的 —— 而 verifyLinkReadable 只看顶层那个链接，
   * 树内部的坏链它一个都看不到（那正是问题 1 能一路「搬家完成」的原因）。
   * 所以再抽验一遍**目标树里的链接**：源侧可读的，搬到目标侧后也必须可读。
   * 这一步排在源改名之后，才具有判据意义。 */

### 原第 894-897 行（下方代码：`emit('dropbak', { ok: true, retained: true, bakPath });`）

  /* ---------- 6) 保留源备份 ----------
   * 校验与切换之间没有文件系统快照/排他写锁。即便全量哈希通过，
   * 原有句柄仍可能向改名后的源写入，因此不能自动删除最后一份源数据。
   * 保留旧的阶段 id，兼容已有进度订阅者。 */

### 原第 924-926 行（下方代码：`try {`）

  /* 第一步：当前用户名。取不到就留 null —— parseIcacls 在 userName 缺失时
   * 不猜测归属（entry.mine 全部为 false，hasFull 保持 false），
   * 而 diagnose 会把「找不到我那条 ACE」当作「无法确定」处理，不会误判为正常。 */

### 原第 942-945 行（下方代码：`out.acl = aclRepair.parseIcacls(out.aclRaw, out.me || undefined, { path: target });`）

    /* 把 me 传进去：这是 hasFull / deniedForMe 能正确工作的前提。
     * path 也一并传：icacls 的第一行是「路径 + 空格 + 主体」，
     * 而我们**本来就知道**查的是哪个路径 —— 拿它剥前缀，路径里的空格
     * 就不再是解析难点（靠空白猜边界在路径含空格时必错）。 */

### 原第 949-957 行（下方代码：`if (out.me && out.owner) {`）

  /* 所有者是不是当前用户。
   * 【用 principalEq，不要自己写后缀匹配】
   * 早期这里是
   *   a === b || a.endsWith('\\' + b.split('\\').pop())
   * 仍是「后缀包含」的老写法：DOMAIN\\admin 会命中
   * BUILTIN\\Administrators 的尾巴，判成「所有者是你」。
   * 而 parseIcacls 里判 mine 用的是另一套写法 —— 两处各写一套，
   * 一旦其中一处改错，诊断结论会自相矛盾。
   * 现在统一收到 lib/acl-repair.js 的 principalEq（同一份判据）。 */

### 原第 980-989 行（下方代码：`const skipped = { files: 0, dirs: 0, list: [] };`）

  /* 【源侧条目在复制与校验之间消失，必须与我刚加的容忍策略一致】
   * copyTreeExcludingLinks 已经允许「readdir 之后文件被删」并记进
   * skippedFiles/skippedDirs，注释写着「源目录往往是活的」。但这一步
   * verifyCopy 会重新遍历**源树**：同一个场景立刻抛「读取源文件失败」，
   * dirMoveRun 的 catch 接着回滚并报「校验失败 … 读取源文件失败：…」。
   * 于是用户先看到「跳过 N 个」，再看到「读取源文件失败」—— 两句自相矛盾，
   * 而且整个搬家白做。这里必须按同一口径处理：
   *   · 源侧 stat 失败、但**目标侧存在** → 视为「源侧已消失」，计数跳过；
   *   · 源侧在、目标侧缺 → 才是真正的校验失败（副本不完整）。
   * 目录同理：源子目录整个没了，跳过它那棵子树，不当失败。 */

### 原第 1001-1002 行（下方代码：`if (err && err.code === 'ENOENT') {`）

      /* 源子目录在遍历过程中被删掉了：按「已消失」处理，继续校验其它部分。
       * ENOENT 才算消失；权限/IO 错误仍然要抛（那是环境问题，不是数据消失）。 */

### 原第 1023-1025 行（下方代码：`if (stDst) { noteGone(path.relative(path.resolve(srcDir), sp), 'file'); continue; }`）

        /* 源文件没了。判定口径：
         *   目标侧有 → 复制阶段确实拷过它、之后源被删 → 记「已消失」，通过；
         *   目标侧也没有 → 它从来没被成功复制，让后面的检查照常报失败。 */

### 原第 1070-1072 行（下方代码：`const canRead = (p) => { try { fs.statSync(p); return true; } catch (e) { return false; } };`）

  /* 【判据用 stat，不用 access / readdir】见 restoreLinksIntoTarget 里的实测：
   * 悬空链接的 access 是成功的（条目本身可访问），readdir 对文件链接无效。
   * stat 跟随链接、目标不在就 ENOENT —— 这才是「能不能读到东西」。 */

### 原第 1094-1102 行（下方代码：`const canon = (s) => {`）

  /* 【两侧都要 realpath 归一，不能只对一侧做字符串比较】
   * realpathSync 返回的是**规范长名**，而 expectTarget 可能是调用方
   * 从别处拿到的 8.3 短名（Agent 机 / CI 的 runneradmin 上尤其常见：
   * Temp 下会生成 SHORT~1 这种短目录名）。直接比字符串就会把
   * 「指向完全正确」的链接判成「指向非预期位置」——
   * 而这条判据位于「源已改名、链接已建」之后，误判会触发回滚，
   * 让一次本已成功的搬家白折腾一遍。
   * 两侧各自 realpath 后再比；某一侧解析不了（比如目标已被删）时，
   * 退回到字面比较，保持「真僵尸链接仍能被判失败」这个能力。 */

### 原第 1119-1126 行（下方代码：`const got = await readHeadBytes(full, 4096).catch(() => null);`）

      /* 【只读前 4KB，不要整份读进内存】
       * 判据是「通过链接能不能真的读到字节」，不需要读完整个文件。
       * 早期这里用 fsp.readFile(full)，等于把每个抽样文件整个塞进内存：
       * 目录里有 VM 镜像 / ISO / 大视频时就是几个 GB。
       * 而这一步正好发生在「源已改名、链接已建」之后 —— 主进程 OOM 直接崩，
       * 连回退逻辑都跑不到，流程就停在最危险的中间态。
       * 用 open + 定长 read 后 close：占用内存与文件大小无关（固定 4KB 缓冲区）。
       * 抽样数量和抽样策略保持不变（仍是前 3 个文件）。 */

### 原第 1127-1130 行（下方代码：`const got = await readHeadBytes(full, 4096).catch(() => null);`）

      /* 注意读出来的**字节数**可能是 0（空文件），那不代表失败 ——
       * 空文件通过链接能打开、能读，恰恰说明链接是通的。
       * 所以判据是「有没有抛出」，而不是「读到的字节数是不是真值」：
       * 失败时 readHeadBytes 会 reject，上面的 .catch 把它变成 null。 */

### 原第 1168-1183 行（下方代码：`let files = [];`）

  /* 只取前 200 个：Restart Manager 单次注册太多文件会明显变慢，
   * 而用户真常见的是「目录里有一两个文件被占用」。
   *
   * 【只注册普通文件，不注册子目录和链接 —— 实测这是必须的】
   * 逐个二分验证过，RmGetList 返回错误码 5（Access denied）的条件是：
   *   注册一个普通文件            → 正常返回占用进程
   *   注册一个目录（哪怕只是父目录）→ ERR list 5
   *   注册一个 junction/符号链接    → ERR list 5
   *   注册 文件+目录 / 文件+链接    → 同样整批 ERR 5
   * 这类条目会让**整个查询**失败，而不是「这一项没查到」。
   * 而这恰恰是最常见的情形：用「目录搬家」搬过的目录里就有一个 junction，
   * 于是用户点「查占用」只看到「Restart Manager 查询失败」。
   *
   * 跳过它们不影响结论：用户要的是「删目录删不掉时，里面哪个文件被占」，
   * 文件被占用才是 RM 能定位的情形；目录被占用（有程序把它当工作目录）
   * RM 本来就查不到。跳过的项在 advice 里如实说明，不假装扫过全部。 */

### 原第 1218-1237 行（下方代码：`handle(dirMoveCh.ACL_LINKS.UNLOCK, async (e, payload) => {`）

/* 真正的「解锁」：结束占用文件的进程，然后复核是否真的解开了。
 *
 * 【为什么是「结束进程」而不是「绕过锁」】
 * 用一个以 FileShare.None 打开文件的进程做对照，实测在锁持有期间：
 *   unlink / rename / truncate / open(r+) / copyFile  → 全部 EBUSY
 * 结束持有进程后 unlink 立刻成功。也就是说 Windows 上不存在
 * 「不解锁也能删」的旁路 —— 号称"强制删除"的工具做的是同一件事
 * （杀进程，或装驱动内核级清句柄）。本项目不装驱动、不做进程注入，
 * 所以把手段如实说成「结束占用进程」，并在界面上讲清代价。
 *
 * 【输入是 pid 列表，不是"帮我删"】
 * 结束进程与删除文件是两件事，混在一条通道里会出现「进程杀了但文件没了」
 * 这种说不清的结果。这里只负责「结束进程 + 复核锁是否还在」，
 * 删不删由用户自己决定（界面上给的是「重试原操作」按钮）。
 *
 * 【为什么不复用 PROC.KILL 通道】
 * 那条通道没有「占用者」这个上下文，也不做"这条进程是不是该为这个文件负责"
 * 的校验。解锁要保证：传进来的 pid 必须**确实出现在该路径的占用列表里**，
 * 否则渲染层一个 typo 就能结束任意进程。所以这里重新查一遍占用，逐 pid 比对。
 */

### 原第 1264-1265 行（下方代码：`const parentChain = [];`）

  /* 安全判据：名单 / 低 PID / 不能杀自己或父进程链。
   * 判据在 lib/unlock-safety.js 里，与 PROC.KILL 共用同一份名单。 */

### 原第 1293-1298 行（下方代码：`let stillLocked = false;`）

  /* 复核：结束之后这些路径还被占着吗？
   * 【必须复核，不能假定"杀了就解开"】
   * 实测存在这些情况：进程被杀但句柄由系统延迟回收；
   * 同一文件被多个进程占用而列表只报了其中一个；
   * 占用方是杀软的实时扫描（RM 看不到，杀了也没用）。
   * 不复核就会对用户说"已解锁"，然后删除仍然失败。 */

### 原第 1309-1313 行（下方代码：`try {`）

      /* 【复核失败 ≠ 已经解开】原实现的注释写着"如实标未确认"，但代码只是
       * stillLocked = false —— 于是 ok 变成 true、界面说「已结束 1 个进程」，
       * 用户回去删除照样失败，只会觉得工具骗人。
       * 现在：重试一次（句柄回收期间 RM 查询偶发失败），两次都失败就明确
       * 置 recheckFailed，让 summary 与界面都说"没复核到，请直接试删除"。 */

### 原第 1341-1353 行（下方代码：`const targetByName = new Map();   // 小写路径 → 目标`）

  /* 【为什么不再对每个链接起一次 PowerShell】
   * 原来在循环里调 links.linkInfo(p, ps)，每一项都是一次新的
   * powershell.exe 启动（约 0.3~1 秒）。200 个链接就是几分钟，
   * 耗时随链接数线性膨胀。
   *
   * 现在改成：
   *   1) 目标用 fs.readlinkSync —— 它直接读 reparse point 的 target，
   *      junction 同样支持（已实测：readlinkSync 返回 junction 的目标）；
   *   2) 类型与属性用**一次** Get-ChildItem 批量取回整个 root 的所有
   *      reparse point，不再放进循环。
   * 某个链接读不到目标就标 null，绝不因此中断整批。
   *
   * 分类逻辑（links.classifyLink）保持原样，只换数据来源。 */

### 原第 1366-1374 行（下方代码：`let typeQueryError = null;`）

  /* 【不再用 Get-ChildItem -Recurse 重扫一遍全树】
   * 早期这里为了拿到 LinkType，又用 PowerShell 把整个 root 递归遍历一次 ——
   * 而 collectLinks 已经用 Node 完整遍历过了，等于双倍 IO，
   * 大目录上这一趟就是几十秒的纯浪费。
   * 现在只对**已经收集到的链接**做一次批量 Get-Item（数量通常是个位数到几十），
   * 并把 Node 侧就能判断的特征先填上：
   *   - readlink 得到的 target 若是目录且能在盘符内解析 → 极可能是 junction；
   *   - 但真正的 LinkType 交给 PowerShell 批量取，取不到就留空（只是展示信息）。
   * 注意：targetByName 已经有了 readlink 的结果，这里只用它兜底。 */

### 原第 1378-1380 行（下方代码：`for (let i = 0; i < found.length; i += PS_PATH_BATCH) {`）

    /* 【必须分块】几百个路径拼成一条会撞命令行上限（spawn ENAMETOOLONG），
     * 那时整趟查询作废、所有链接的 LinkType 都空着（只是展示信息，
     * 但用户会以为「这些链接没类型」，而真相是查询根本没跑起来）。 */

### 原第 1386-1387 行（下方代码：`\`Get-Item -LiteralPath @(${arr}) -Force -ErrorAction SilentlyContinue | \` +`）

          /* 结尾的 exit 0：悬空链接（Get-Item 拿不到）本来就会让 PowerShell
           * 返回非零，而那是**正常状态**，不该被算成「查询失败」。 */

### 原第 1401-1403 行（下方代码：`typeQueryError = (typeQueryError ? typeQueryError + '；' : '') + shortErr(err);`）

        /* 单块失败不影响其它块，但要记下来如实告知（不能再全静默）。
         * 截断：err.message 里通常带着整条命令行（几千字符），
         * 原样塞进界面没人读得下去；错误码才是关键信息。 */

### 原第 1428-1431 行（下方代码：`const groups = { ok: [], dead: [], loop: [], system: [], crossvol: [], opaque: [] };`）

  /* 分五类汇总（前端按这个顺序分组）。
   * 【新增 opaque 必须在这里登记】漏登记的类别会被下面的
   * `groups[it.kind] ? it.kind : 'ok'` 兜底塞进「正常」——
   * 一个「读不到、无法判断」的链接被显示成「正常」，比不显示更糟。 */

### 原第 1446-1447 行（下方代码：`typeQueryError,`）

    /* 链接类型（junction / symlink）是**展示**字段，查询失败不影响判定结果，
     * 但必须让用户知道「类型那列是空的」是因为查询失败，而不是真的没有类型。 */

### 原第 1457-1458 行（下方代码：`const list = (Array.isArray(paths) ? paths : [paths]).filter((p) => typeof p === 'string' && p);`）

  /* 只允许清理僵尸链接。这一条必须在主进程强制 —— 前端过滤只是体验，
   * 渲染层完全可能构造任意路径调过来。 */

### 原第 1464-1470 行（下方代码：`const failed = [];`）

  /* 【单项失败必须留在结果里，不能中断整批】
   * removeLinkOnly 可能抛错（EPERM：链接被某个程序打开着 / 权限不足 /
   * 杀软临时拦截）。原实现让异常直接冒出去 —— 于是前面已经删掉的链接
   * 一个都没回报，界面只显示「删除失败」，用户既不知道删了几个，
   * 也不知道是哪一个没删成；再点一次时那些已删的链接读不到目标，
   * 会被判成非僵尸而"跳过"，界面看起来像什么都没发生过。
   * 现在逐项记失败、继续处理其余项，并在 advice 里如实说明。 */

### 原第 1473-1481 行（下方代码：`for (const p of list) {`）

  /* 【不再对每个链接起一次 PowerShell，但复核一步都不能省】
   * 早期这里是循环里 `await links.linkInfo(p, ps)`：每项启动一个新的
   * powershell.exe（约 0.3~1 秒），50 个僵尸链接就要一两分钟，
   * 和刚修好的 link:scan 形成反差 —— 用户点下去长时间没反馈，会重复点。
   *
   * 现在目标用 fs.readlinkSync 直接读 reparse point 的 target（junction 也支持），
   * 这是纯文件系统操作，不起进程；类型只是展示信息，清理路径根本不用它。
   * classifyLink 仍**逐项**重新跑一遍：扫描结论是渲染层带过来的历史数据，
   * 不能当授权依据 —— 二次校验这道闸必须留着，只是换掉了慢的那一层。 */

### 原第 1488-1489 行（下方代码：`skipped.push({ path: p, kind: cls.kind, reason: cls.reason });`）

      /* 非僵尸链接一律不动：ok 是不必删，loop/system/crossvol 是需要人工判断。
       * 用户明确只想清僵尸，这里替他把关。 */

### 原第 1501-1503 行（下方代码：`const failNote = failed.length`）

  /* 【建议文案要分三种情况】全成功 / 部分失败 / 全失败。
   * 只报「已清理 N 个」会把失败项藏起来（用户以为清干净了，下次体检还在）；
   * 只报「失败」又会掩盖已经生效的那部分。 */

### 原第 1531-1535 行（下方代码：`const srcIsRoot = links.isVolumeRootOnly(String(src || '')) || links.isVolumeRootOnly(srcAbs);`）

  /* 【必须拿原始字符串判一次】`D:` 是盘符相对写法，path.resolve('D:') 会
   * 变成「进程当前目录」（可能是应用自己的安装目录）—— 判据就永远不成立。
   * isVolumeRootOnly 就是为这个形态写的（lib/links.js 有注释），
   * 但它必须在 resolve 之前用；第四轮审查发现两处调用点都传的是已 resolve 的
   * 路径，于是这段专用判据成了死代码：用户手输 `D:` 会被当成 cwd 搬走。 */

### 原第 1537-1542 行（下方代码：`const protectedMod = pathGuard.isProtectedForModify(srcAbs);`）

  /* 【这里用 isProtectedForModify 而不是 isCriticalPath】
   * isCriticalPath 把「关键目录的直接子目录」也算危险，而 criticalDirs()
   * 含用户家目录 —— 于是「把 Documents 搬到 D 盘」这种完全正常的操作
   * 会被 SRC_CRITICAL 拒掉。搬家的破坏面是「搬错地方」，不是「毁掉系统」，
   * 边界应当比删除更窄：系统目录/盘符根/别人的家目录/自己家目录本身才拦。
   * path-guard 内部做 realpath 归一，能挡住 junction 绕行。 */

### 原第 1545-1547 行（下方代码：`const dstProtectedMod = pathGuard.isProtectedForModify(dstAbs);`）

  /* 【目标侧同样过闸门】源有保护判据，目标一直没有 ——
   * 在「新位置」里填 C:\Windows\moved 就能往系统目录里写整棵树。
   * 用同一份判据（isProtectedForModify），预检与执行两处都传。 */

### 原第 1560-1563 行（下方代码：`let needBytes = null;`）

  /* 【一次遍历同时拿到「要复制多少字节」与「树里有几个链接」】
   * 早期这里是 links.dirSize(srcAbs) + collectLinks(srcAbs)：同一棵树走两遍
   * （目录项读两遍、文件各 stat 一遍）。大目录上光是预检就要等很久，
   * 而这两个数的遍历规则（不跟随链接）本来就完全一致。 */

### 原第 1573-1577 行（下方代码：`let fileLinkCount = 0;`）

  /* 其中有多少是「文件符号链接」：这类在目标侧必须重建为符号链接，
   * 而 Windows 创建符号链接需要特权 —— 提前告诉用户，
   * 免得搬家在这一步失败（失败会回退，但白等一次完整拷贝）。
   * 【性质查询失败要如实说】否则 fileLinkCount 恒 0，
   * 把一个「可能失败」的操作显示成「没有文件链接、应该没问题」。 */

### 原第 1586-1588 行（下方代码：`let innerLinkCount = 0;`）

  /* 有多少链接的目标落在源目录树内部 —— 这些会被**改写**成新位置的对应路径
   * （照抄旧路径的话，旧路径随 .bak 一起被删，重建出来的就是死链）。
   * 提前告诉用户，界面文案才和实际行为对得上。 */

### 原第 1594-1606 行（下方代码：`let lockedPaths = [];`）

  /* 占用检查：只看顶层**普通文件**，查得快且覆盖绝大多数情况。
   *
   * 【两个必须守住的点】
   * 1) 只注册普通文件。实测：Restart Manager 的注册列表里只要混进一个
   *    目录或 junction，RmGetList 就整批返回错误码 5（Access denied），
   *    整批失败 —— 不是「这一项没查到」，而是整个查询作废。
   *    而「目录搬家」搬过的目录里恰好就有一个 junction。
   *    同文件的 file:who-locks-dir 早已改成 ent.isFile() 过滤，这里对齐。
   * 2) 探测失败不许静默吞。早期写成 .catch(() => null) 再判空，
   *    查询失败和「没有占用」长得一模一样，于是 lockedPaths 恒为空、
   *    lib/dir-move.js 的 LOCKED 判定永远不触发 —— 预检成了摆设。
   *    现在把错误带进 lockCheckError，由调用方告知用户「查询失败」，
   *    并明确说「这不代表没有占用」。 */

### 原第 1617-1622 行（下方代码：`lockedPaths = lr.lockers.map((x) => (x.pid || 0) + ':' + (x.name || x.procName || ''));`）

          /* 【lockedPaths 存的是「进程」而不是文件路径】
           * rmQueryLockers 返回的元素是 { pid, name, type }，
           * 根本没有 files 字段（早期这里写 x.files 永远走不到，
           * 于是 map 出来其实一直是 pid）。RM 是整批注册再取列表，
           * 进程与路径的对应关系拿不到，所以这里就按「进程」表达，
           * 文案也改成「N 个进程占用」，不再假装知道是哪些文件。 */

### 原第 1657-1659 行（下方代码：`linkCount: treeLinks.length,`）

    /* 源目录树里有多少链接 —— 搬家时这些会被原样重建，
     * 提前告诉用户，免得事后看到「多了一个链接」以为是 bug。
     * 用的是上面那次遍历的结果，不再走第二遍。 */

### 原第 1698-1702 行（下方代码：`let lockedPaths = [];`）

  /* 占用检查：和权限问题长得一样，但修复方式完全不同，必须区分。
   * 【查询失败不能静默吞】早期是 .catch(() => null) 再判空 ——
   * 查询失败与「确实没有占用」在这里长得一模一样，于是诊断会漏掉
   * 「其实是占用问题」这一整类原因，还让用户以为已经排查过了。
   * 现在把错误单独带出去（lockCheckError），界面上如实说明。 */

### 原第 1720-1722 行（下方代码：`accessError: '',`）

    /* accessError 是 diagnose 声明过的字段（用来区分「读不到 ACL」与「没有 ACL」）。
     * 这条路径不单独记访问错误，传空串表示「取 ACL 时没有报错」，
     * 与 diagnose 内部 String(x.accessError || '') 的处理一致。 */

### 原第 1742-1748 行（下方代码：`const protectedMod = pathGuard.isProtectedForModify(target);`）

  /* 第一道闸：不该改权限的地方一律拒绝。
   * 【为什么不用 isCriticalPath】它把「关键目录的直接子目录」也算危险，
   * 而 criticalDirs() 含用户家目录 —— 于是 C:\Users\<你>\Documents 被拒，
   * 提示语还是「改错会导致系统更新失败或被安全软件拦截」，对这个目标
   * 完全是误导（用户就是想修自己 Documents 里某个文件）。
   * isProtectedForModify 只拦系统目录、盘符根、别人的家目录、以及
   * 自己家目录本身，并给出**分情形**的说明。 */

### 原第 1774-1776 行（下方代码：`if (admin === false) {`）

  /* admin 是三态：true / false / null（查询失败，见 isRunningAsAdmin 注释）。
   * 只有确定**不是**管理员时才说「请以管理员身份运行」——那是可执行的建议；
   * 查询失败时说这句等于让用户去重装/重开一遍也没用，得如实说「没查出来」。 */

### 原第 1795-1796 行（下方代码：`const r = await runCmd(step.tool, step.args, { timeout: 60000, allowNonZero: true });`）

      /* allowNonZero：下面按 r.code 分支并取输出最后一行当原因；默认 reject 的话
       * 这里只会拿到 "Command failed: icacls …" 整条命令行，真正的原因丢了。 */

### 原第 1824-1832 行（下方代码：`return { isRunningAsAdmin };`）

  /* 【只导出 main.js 仍在用的那一个】isRunningAsAdmin 的调用方里，
   * sys:disk-health（留在 main.js，因为它和 disk-health 缓存、硬件面板
   * 耦合更紧）需要它来判断「要不要提示需要管理员」。
   * 其余函数搬走后 main.js 里已经没有任何调用 —— 实测扫描确认只剩这一处，
   * 所以不把 20 个函数全部导出（导出越多，越容易被别处顺手引用，
   * 又把耦合接回去）。
   *
   * 【为什么不是让它变成全局】main.js 拿到的是 register() 的返回值，
   * 顺带也就有了明确的依赖方向：模块不向上伸手，main.js 显式索取。 */
