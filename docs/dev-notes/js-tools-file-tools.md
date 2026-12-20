# js/tools/file-tools.js 设计说明存档

> 从源文件移出的长篇块注释，保留原意便于追溯；代码行为未改变。

### 原第 8-13 行（下方代码：`const exifLib = window.ExifLib;`）

  /* EXIF 解析搬到了 lib/exif.js（纯函数，可单测，也被 exif-view 复用）。
   * 【为什么用 require 而不是 window.xxx】
   * 渲染层是 contextIsolation + sandbox:false，项目里已有先例
   * （lib/fail-text.js 由 index.html 用 <script> 引入、挂到 window）。
   * 但 file-tools.js 里已经有 require 的用法吗？没有 —— 这里改用
   * index.html 引入 + window.ExifLib，与 fail-text 保持同一种形态。 */

### 原第 15-18 行（下方代码：`const isCurrentRun = (window.RunToken && window.RunToken.isCurrentRun)`）

  /* 「这份异步结果还算不算数」的判据（lib/run-token.js，UMD 挂 window.RunToken）。
   * 与 exifLib 同一个形态：index.html 用 <script> 引入，这里读 window。
   * 兜底：万一脚本没加载（老版本 index.html），退化成内联比较 ——
   * 语义完全相同，只是少了那份单测覆盖。 */

### 原第 23-35 行（下方代码：`const buildFailText = window.FailText.buildFailText;`）

  /* 拼「批量操作失败明细」的文本 —— 实现在 lib/fail-text.js（任务 2）。
   * 【为什么从这里搬走】
   * 这段逻辑原来内联在两次 alertBox 调用里，于是测试只能去匹配源码形态
   * （`/alertBox\({[\s\S]{0,200}部分文件未能重命名/`），而那条断言锁住的
   * 恰恰是**缺陷本身**：alertBox 的签名是 (message, title)，传配置对象进去
   * 会被 h() 当普通对象丢掉，弹出来是标题「提示」+ 正文全空白。
   * 修好功能之后断言反而红了 —— 典型的「测试比代码更坚持错误」。
   *
   * 搬进 lib/ 之后主代码与测试调用**同一份实现**（不会出现「测试测副本」
   * 造成的假绿），测试断言的是返回值内容，不再依赖任何源码版面。
   * 渲染层通过 index.html 的 <script src="lib/fail-text.js"> 拿到
   * window.FailText，Node 侧 require 拿到的就是同一个函数。
   */

### 原第 38-40 行（下方代码：`const { canWriteOnPage, snapMatches, runLimited, buildRenamePlan } = window.FileToolsUtil;`）

  /* 【批量操作统一收尾】离页后不弹跨页失败弹窗/完成 toast，也跳过旧页面的后续刷新；
   * 拆出函数是为了避免给两个批量执行回调继续堆分支（巨型文件复杂度棘轮）。
   * report 由调用方提供，保留两处 alertBox(文本, 标题) 的原始参数形态。 */

### 原第 59-64 行（下方代码：`(async () => {`）

      /* 【上次批量重命名的崩溃残留，进来先提示一键恢复】
       * 两阶段执行中途崩溃/断电时，文件留在 .hehe-ren-* 隐藏临时名下（带前导点，
       * 资源管理器默认不显示），用户看到的是"文件不见了"。执行前写入 store 的
       * renameStaged 登记表此刻还留着没完成的条目 —— 渲染时检查它：
       * 有残留就给出可读的说明与「一键恢复」按钮（把每个临时名改回原名）。
       * 恢复按条目逐个尝试，失败的留在列表里下次再试；全部处理完清空登记表。 */

### 原第 102-103 行（下方代码：`const found = list.filter(x => !x.isDir && !x.isLink).map(x => x.path);`）

          /* 链接本身不是「目录里的文件」：把 junction/符号链接当文件改名，
           * 改的是链接而不是目标，用户会看到目标目录里少了一个入口。 */

### 原第 130-134 行（下方代码：`const useExif = h('input', { type: 'checkbox', class: 'checkbox' });`）

      /* 按 EXIF 拍摄时间重命名。
       * 用途：手机/相机导出的照片名是 IMG_20241103_143022.jpg 这类无语义名字，
       * 而真正的拍摄时间在 EXIF 里。整理照片时想改成 2024-11-03_143022.jpg。
       * EXIF 读不到（截图、被清除过的图、非 JPEG）时退回文件修改时间，
       * 否则用户会看到一堆文件名原样不变、又不知道为什么。 */

### 原第 136-137 行（下方代码：`const exifTimeCache = new Map();`）

      /* name → Date 的缓存。buildPreview 会被反复调用（每次改输入框都重建预览），
       * 没有缓存的话每改一个字都要把几百张图全读一遍。 */

### 原第 188-201 行（下方代码：`async function ensureExifTimes() {`）

      /* 预取 EXIF 时间。只读文件头 64KB —— EXIF 一定在 JPEG 开头，
       * 整份读进来再解析纯属浪费（一张 5MB 的照片 × 500 张 = 2.5GB IO）。
       *
       * 【这里曾经整条路径都是死的，务必别改回去】
       * fs:read-file-b64 返回的是 { b64, size } 对象，不是 base64 字符串。
       * 原代码 `const b64 = await invoke(...); atob(b64)` 把对象直接喂给 atob，
       * 每次都抛 InvalidCharacterError，被下面的 catch 吞成 t = null，
       * 于是**每一张照片都退到文件修改时间** —— 用户拿到的永远是下载/复制那一刻，
       * 而界面写着「按 EXIF 拍摄时间命名」。功能宣称与实际完全不符，且不报错。
       * 这条路径的错误全都会被 catch 吃掉，所以只能靠 e2e 断言去验
       * （见 scripts/test-exif-rename-e2e.js：真实 JPEG 字节 → 真实 IPC → 文件名）。
       *
       * 第二个参数 maxBytes 以前也是假的：handler 签名只有 (e, p)，
       * 第三参被 IPC 静默丢弃，现在真的只读前 64KB（见 ipc/fs-ops.js）。 */

### 原第 224-226 行（下方代码：`function safePreview() {`）

      /* buildPreview 现在是 async（EXIF 要读文件）。所有调用点都是
       * fire-and-forget 形态，未 catch 的 rejection 会变成静默失败 ——
       * 用户点了"刷新预览"什么都没发生，控制台也没有。统一走这个包装。 */

### 原第 231-242 行（下方代码：`async function exportCsv() {`）

      /* 把预览表导出成 CSV。
       * 用途：几百个文件的重命名计划，用户想先在 Excel 里核对一遍再执行。
       *
       * 【必须加 BOM】Excel 读无 BOM 的 UTF-8 CSV 会把中文显示成乱码，
       * 而中文文件名正是这个工具的主要使用场景。
       *
       * 【必须转义】文件名里可能出现逗号、引号、换行——不按 RFC4180
       * 加引号会把一行拆成两列，导出的表直接错位。
       *
       * 【为什么不导出大小】预览表本身也没有大小列（重命名只关心名字），
       * 为了 CSV 一列去额外 stat 几百个文件是白花 IO。
       * 真要看大小，用户可以用「磁盘空间分析」或资源管理器。 */

### 原第 268-287 行（下方代码：`async function detectConflicts(list) {`）

      /* ============ 冲突检测：三个来源都要查 ============
       *
       * 原来只做了「本次选中文件之间」这一半，而且只标**后出现**的那个：
       *   if (names.has(nn)) tr.querySelector(...).innerHTML = '名称冲突';
       *   names.set(nn, true);
       * 三个问题：
       *   ① 完全不查磁盘上已存在的文件 —— 把 a.txt 改成已存在的 b.txt，
       *      预览显示绿色「就绪」，点确认后才逐条报错（FS.RENAME 的
       *      overwrite=false 挡住了数据损失，但用户看到的是"部分成功"）；
       *   ② 组内重名只标后一个，第一个仍显示「就绪」，而它同样会失败；
       *   ③ 纯大小写改名（FILE.TXT → file.txt）在 Windows 上是合法的
       *      （FS.RENAME 那边已经放宽），预览却会把它当成冲突。
       *
       * 判定口径必须与 FS.RENAME 一致：
       *   · 目标与源忽略大小写相等 → 不是冲突（同一文件改大小写）
       *   · 目标是本次列表里另一个文件的源路径 → 不是冲突（链式改名）
       *   · 其余「目标已存在」→ 冲突
       *
       * 返回 Set<索引>，供预览标红与执行前拦截共用。
       */

### 原第 316-317 行（下方代码：`if (arr[k]) bad.add(x.i);`）

            /* 取不到 stats（通道异常）时保守**不**标冲突，让 FS.RENAME 兜底报错，
             * 避免权限/网络问题导致整批被误拦。 */

### 原第 325-330 行（下方代码：`function setConflictCount(n) { try { syncApplyState(n); } catch (e) {} }`）

      /* 【为什么用「注册回调」而不是直接读 applyBtn】
       * buildPreview 定义在 applyBtn 之前，而 applyBtn 是 const
       * （函数提升不适用于 const/let）。buildPreview 在第 388 行就被调用，
       * 那时 applyBtn 还处在暂时性死区 —— 直接引用会抛
       * "Cannot access 'applyBtn' before initialization"。
       * 让 applyBtn 创建后把自己的同步函数注册进来，buildPreview 只调回调。 */

### 原第 354-355 行（下方代码：`if (conflictIdx.size) {`）

        /* 冲突时把执行按钮禁掉：让问题在点下去之前就暴露，
         * 而不是执行到一半弹一堆失败原因。 */

### 原第 358-359 行（下方代码：`window.ui.icon('alert'),`）

            /* 用 SVG 图标而不是 ⚠：test-icon-consistency 的基线只允许往下走，
             * 新增一个 emoji 当图标用就会红。这里本该一开始就用 window.ui.icon('alert')。 */

### 原第 363-368 行（下方代码：`setConflictCount(conflictIdx.size);`）

        /* 【执行按钮的禁用状态由冲突结果驱动】
         * buildPreview 定义在 applyBtn 之前（函数提升不适用于 const），
         * 所以不能直接读 applyBtn —— 首次调用 buildPreview 时它还处在
         * 暂时性死区。用 typeof 探测拿不到（TDZ 里 typeof 也会抛），
         * 改成把状态挂到闭包变量上，由按钮自己在渲染后同步。
         * 只在这里更新标记，读的地方在 applyBtn 的 onclick 里（那时已就绪）。 */

### 原第 382-385 行（下方代码：`const nowConflict = await detectConflicts(files); if (!canWriteOnPage(page, true)) return;`）

        /* 【执行前重新算一次冲突】
         * 预览是"上一次渲染时"的快照：用户可能在预览之后又改了命名规则、
         * 或者外部程序恰好在这个间隙创建了同名文件。用这份新鲜结果兜底，
         * 有冲突就不进循环 —— 否则会走到一半弹一堆失败原因。 */

### 原第 397-402 行（下方代码：`const plan = files.map((p, i) => ({ from: p, to: newName(p, i) })).filter((x) => x.from !== x.to);`）

        /* 【两阶段执行，避免链式改名互相覆盖】
         * a.txt→b.txt、b.txt→c.txt 这种规则在单遍顺序执行时会出问题：
         * 先改 a→b 就把原本的 b 覆盖了（RENAME 默认拒绝覆盖，于是报错），
         * 而正确的做法是把原先的 b 先挪到临时名。
         * 这里改成：先把所有需要改名的源文件挪成临时名，再统一改成目标名。
         * 任何一步失败都能回滚临时名，不会留下半改状态。 */

### 原第 405-413 行（下方代码：`const REN_TS = Date.now();`）

        /* 【临时名形态必须与 lib/temp-names.js 的白名单保持一致】
         * 渲染层拿不到 require（nodeIntegration:false），lib/temp-names.js 又
         * 依赖 node 的 path/crypto，不能像 fail-text 那样用 <script> 引入。
         * 所以这里只能本地拼名字 —— 但**形态**必须与白名单正则
         * `/^\.hehe-ren-\d{10,}-\d+/i` 完全一致：`.hehe-ren-<13位时间戳>-<序号><ext>`。
         * 中途崩溃/断电时文件会留在这种隐藏临时名下，白名单认得出它，
         * 排查/未来的用户目录清扫才不会漏。scripts/test-temp-names.js 的
         * RT1 用例同时锁住两边：白名单要能命中渲染层拼出来的名字。
         * （此前手拼的形态白名单不认识，是第十轮审查修掉的真实缺陷。） */

### 原第 416-419 行（下方代码：`const stagedReg = plan.map((x, i) => ({ tmp: '', from: x.from, to: x.to, seq: i + 1, done: false }));`）

        /* 【崩溃恢复登记】两阶段执行中途崩溃/断电时，文件留在 .hehe-ren-* 隐藏
         * 临时名下且无法自愈（没有进程在跑回滚）。执行前把「暂存名 → 原名」
         * 清单写进 store；全部成功后清空。下次启动批量重命名页渲染时若发现
         * 登记表非空，提示用户一键恢复（见 renderRenameRecovery）。 */

### 原第 422-425 行（下方代码：`applyBtn.disabled = true;`）

        /* 【执行期间禁用按钮，配合 guard 堵住重入】
         * 两阶段改名把源文件挪到临时名，如果再点一次「执行」，第二次会拿着
         * 已经过期的 files 路径（此时磁盘上是 .hehe-ren-*）重新算计划 ——
         * 轻则报一堆失败，重则两轮互相踩。 */

### 原第 434-438 行（下方代码：`try {`）

            /* 【改名与登记必须分开 try】原来两条 invoke 挤在同一个 catch 里：
             * 改名成功、登记写盘失败时，被记成一条「重命名失败」，可文件
             * 其实已经挪到临时名、后续还会改成目标名 —— 用户看到"失败"，
             * 实际成功，是最难自证的一类误报。登记只是崩溃恢复用的线索，
             * 写不进去不应影响本次改名，更不该冒充失败。 */

### 原第 459-465 行（下方代码：`let restored = false;`）

              /* 【改名失败 → 尝试还原原名；只有还原成功才能标 done】
               * 原来无条件 reg.done = true，于是「目标改名失败 + 还原也失败」
               * （文件被占用/杀软锁）时登记被清掉，文件永久留在隐藏临时名
               * .hehe-ren-* 下且再也无法一键恢复 —— 收尾只保留
               * `x.tmp && !x.done`，恢复页只筛 `!x.done`，两边都看不到它了。
               * 现在：还原失败必须保留 tmp 且 done=false（保留 from/to），
               * 让恢复页下次还能把 tmp→from。 */

### 原第 471-472 行（下方代码：`failures.push({`）

                /* 【第二个错误不能吞】两个都失败意味着文件卡在临时名上，
                 * 用户必须知道这一点、并且知道去哪恢复。 */

### 原第 485-488 行（下方代码：`try { await invoke(Channels.CHANNELS.STORE.SET, 'renameStaged', stagedReg); } catch (e) {}`）

            /* 【每步登记是尽力而为】这一行原来裸着：写盘抛错会跳出整个 for，
             * 剩下的 staged 文件全部停在 .hehe-ren-* 临时名上（虽然收尾的
             * finally 会把它们留在登记表里、恢复页能列出来，但用户以为
             * 整批都成功了）。一次失败不该打断"把文件改回目标名"。 */

### 原第 493-496 行（下方代码：`try { syncApplyState(conflictIdx.size); } catch (e) { applyBtn.disabled = false; }`）

          /* 【收尾要按「当前冲突数」恢复按钮，不能无条件解开】
           * 无条件 applyBtn.disabled = false 会把「存在名称冲突」这一提示态抹掉：
           * 执行完一轮后冲突集合可能仍非空（比如用户把 1 个文件改成与别的文件同名），
           * 按钮却变得可点，再点一次只会得到一串失败。syncApplyState 才是唯一入口。 */

### 原第 498-499 行（下方代码：`try {`）

          /* 每一步都记账后，收尾时把已完成的条目清掉：登记表里只剩「真的
           * 中途崩掉、既没改成目标名也没还原原名」的条目。全成功即空表。 */

### 原第 510-512 行（下方代码：`syncApplyState = (n) => {`）

      /* 注册执行按钮的冲突同步（见 setConflictCount 的说明）。
       * 建好之后再补一次：此时 buildPreview 可能已经跑过一次、
       * 那次的 setConflictCount 因为没有回调而什么也没做。 */

### 原第 516-519 行（下方代码：`applyBtn.title = busy ? T('存在名称冲突，请先调整命名规则') : '';`）

        /* 原来还顺手 toggle 一个 'btn-disabled' 类，但样式表里从来没有这个类
         * ——真正的禁用视觉由 `.btn:disabled`（opacity .5 + not-allowed）负责，
         * disabled 属性一置就已生效。删掉这个空转的类，避免后来者以为
         * "加了类才会变灰"而把它当成依赖。 */

### 原第 530-532 行（下方代码：`div('form-row', h('span', { class: 'form-label' }), h('span', { class: 'field-hint' },`）

        /* 捕获组说明：功能本身一直可用（JS 的 String.replace 原生支持 $1），
         * 但界面上没有任何提示，用户不知道能这么用 —— 等于没有。
         * 写清替换串里可用的三种写法，比让用户去猜或查文档有用。 */

### 原第 533-537 行（下方代码：`div('form-row', h('span', { class: 'form-label' }), h('span', { class: 'field-hint' },`）

        /* 【提示里的正则要写两个反斜杠】
         * 这是单引号字符串，'\d' 在 JS 里是未识别的转义 → 求值成 'd'，
         * 界面上就显示成 IMG_(d+)_(.*)。用户照着抄，得到的正则匹配不到任何东西，
         * 而工具本身工作正常 —— 这种「文档写错」最难被发现：没人会怀疑提示。
         * 源码里必须写 \\d，运行时才是 \d。 */

### 原第 653-654 行（下方代码：`const unsub = window.api.on('job:progress', (d) => { if (d.kind === 'crypt' && d.file === srcPath) prog.set(d.done / d.t`）

        /* 【按 file 认自己的进度】主进程现在把加解密登记成任务：事件的 id 是任务 id
         * （任务指示器 / job:kill 用），源路径改放 file 字段。 */

### 原第 657-658 行（下方代码：`const ch = mode === 'encrypt' ? Channels.CHANNELS.FS.ENCRYPT_FILE : Channels.CHANNELS.FS.DECRYPT_FILE;`）

          /* 通道名不再以字符串形式过一遍变量：那样等于让通道名在渲染层
           * 多存在一份副本，改常量表时这里不会跟着变。 */

### 原第 669-671 行（下方代码：`const runGuarded = guard(run);`）

      /* 统一收口：防重入由 guard 自己管。
       * 以前手写 running 标志时，三条提前返回（没选文件 / 没填密码 /
       * 保存对话框点取消）全都忘了复位，按钮从此永久没反应。 */

### 原第 732-735 行（下方代码：`const mbRaw = parseFloat(sizeIn.value);`）

            /* 【分片大小不能靠 `|| 10` 兜】原来 `parseInt(sizeIn.value) || 10`：
             * 用户填 0.5MB（拆日志很常见）被 parseInt 成 0，再被 `|| 10` 悄悄
             * 换成 **10MB** —— 分出来比他想要的粗 20 倍，而且看不出为什么。
             * 现在非数字/非正数直接说清楚，小数按主进程同一口径向下取整到整 MB。 */

### 原第 743-744 行（下方代码：`const unsub = window.api.on('job:progress', (d) => { if (d.kind === 'split' && d.file === spFile) spProg.set(d.done / d.`）

            /* 【按 file 认自己的进度】主进程现在把分割登记成任务：事件的 id 是任务 id
             * （任务指示器 / job:kill 用），源路径改放 file 字段。 */

### 原第 771-773 行（下方代码：`let mergeId = null;`）

          /* 只认本次合并的进度：主进程发的 merge 事件里 id 是**本次合并的任务 id**
           * （登记成任务后，id 不再是 finalOut 路径；输出路径改放 file 字段）。
           * 这里在拿到结果前无法预知 id，故先用「第一个 merge 事件的 id」锁定。 */

### 原第 833-837 行（下方代码：`const unsub = dedupeUnsub = window.api.on('job:progress', (d) => {`）

        /* 只认本轮：job:progress 的 id 是主进程内部生成的，渲染层拿不到；
         * 用轮次序号把上一轮迟到的进度丢掉，避免状态行在两轮之间跳动。
         * 【顺手从第一条进度里认领 job id】
         * 主进程 DEDUPE 会先发一条 {id:'dedupe<n>',kind:'dedupe'} 再开扫，
         * 认领到它「停止」才有东西可杀 —— 否则几十万文件的目录只能干等。 */

### 原第 842-844 行（下方代码：`S.set(status, 'running', d.phase === 'hash'`）

            /* 【哈希阶段换文案】主进程在快筛/全量 MD5 阶段会带 phase:'hash' 与 hashed。
             * 原来这两个阶段一条进度都不发，状态行停在「已检查 N 个文件」上几分钟不动，
             * 看起来像卡死 —— 实际是在算哈希。 */

### 原第 878-881 行（下方代码：`const isWeakMode = () => scannedMode === 'size' || scannedMode === 'name';`）

      /* 按大小 / 按文件名 只是「疑似重复」，内容可能完全不同。
         这两种模式下绝不能给出「保留第一个，删除其余」这种一键删除，
         也不能把非首个文件默认勾选 —— 否则用户一路点下去就把
         内容不同的文件永久删掉了。 */

### 原第 979-980 行（下方代码：`let quickRunSeq = 0;`）

      /* 快扫的 per-run 序号（见 startQuick 里的说明）。每次开跑 +1，
       * 离开页面与复用回来也各 +1 —— 保证任何旧请求的 token 都落后于当前值。 */

### 原第 991-994 行（下方代码：`const prevRoot = rootSel.value;`）

        /* 【重建下拉时要保住用户已经选的分区】
         * refreshEnv 会在「建索引完成」「清空索引」之后被调用，而它原来把
         * 下拉重置成第一项 —— 用户特意选了 D:、建完索引，扫描范围又跳回 C:，
         * 下一次「快速扫描」就扫错了盘（而且看不出来，因为下拉本身没变高亮）。 */

### 原第 1039-1041 行（下方代码：`const quickStopBtn = btn(T('停止'), 'btn-sm btn-danger-plain', () => {`）

      /* 【全盘快扫必须有停止入口】SEARCH.QUICK 一点就开始遍历整个分区，
       * 可能跑上几分钟；原来这一页只有「快速扫描」按钮，想停只能切走页面
       * （切走 = 结果全丢）。停止时保留已找到的结果行，只声明"已停止"。 */

### 原第 1113-1119 行（下方代码：`const runToken = ++quickRunSeq;`）

        /* 【per-run token】每次开跑都领一个新序号。异步 invoke 返回时用
         * 它判断「这趟还算不算数」：
         *   · 序号没变 → 是本趟，可以接管 jobId；
         *   · 序号变了（期间又搜了一次 / 切页了）→ 这趟的结果作废，
         *     且它刚建出来的任务必须立刻杀掉，否则成为孤儿扫描。
         * 用序号而不是布尔 pageDead：布尔复位后无法区分「旧请求」与
         * 「新请求」，会把新任务的 id 当成旧的杀掉（或反过来漏杀）。 */

### 原第 1127-1131 行（下方代码：`quickUnsub = window.JobPrefix.subscribe('qs', (d) => {`）

        /* 【必须按 id 过滤】全局搜索的快扫任务 id 形如 qs<数字>。
         * 不过滤的话，别的标签页（哈希、下载、压缩…）每次发进度都会打到本页，
         * 把统计行刷成「已扫描 undefined 项」甚至误判 done 而提前结束扫描。
         * 这里改用 JobPrefix.subscribe：前缀与 lib/job-id.js 是同一份事实，
         * 不再手写 /^qs\d+$/ —— 否则主进程改前缀时这边不会跟着变。 */

### 原第 1147-1148 行（下方代码：`if (r && r.id) invoke(Channels.CHANNELS.JOB.KILL, r.id).catch(() => {});`）

            /* 这趟已经过期（用户又搜了一次或离开了页面）：任务刚建出来，
             * 必须立刻杀掉，否则它在后台扫完整个盘却没有任何界面收尾。 */

### 原第 1156-1160 行（下方代码：`try { if (quickUnsub) { quickUnsub(); quickUnsub = null; } } catch (e2) {}`）

          /* 【失败也要退订】原来只改标签、把 quickUnsub 留在全局变量里：
           * 下一次快扫会覆盖它，但本次这个监听器仍挂在广播上；它还没认领
           * 过任何 id，于是下一次 qs 任务的第一条进度会被它和新监听器
           * 同时接收 —— 同一批行 append 两次。连续失败几次就叠几层。
           * 这里只在 token 仍属于本趟时退订，避免把下一趟刚挂的监听器退掉。 */

### 原第 1168-1170 行（下方代码：`const lcQuick = window.registerPageLifecycle`）

      /* 【离开页面：递增序号让飞行中的请求作废，并复位界面】
       * 只置一个布尔的话，复用回来后无法区分新旧请求（旧方案 pageDead
       * 复位导致旧 invoke 返回的 job 被杀不到，成为后台孤儿扫描）。 */

### 原第 1180-1181 行（下方代码：`onEnter() { quickRunSeq++; seq++; },`）

          /* 复用回来：界面状态由 onLeave 已复位，这里只确保序号继续前进
           * （不与上一轮复用同一个值，否则刚复用时旧请求会被误认成本趟）。 */

### 原第 1224-1236 行（下方代码：`function doStop() {`）

      /* 【startBtn 必须等 start 定义之后再造】
       * start 是 `const start = guard(startImpl)`，位于 startImpl 之后；
       * 把 `btn('搜索', …, start)` 放在前面会踩 TDZ —— 打开这个工具页直接
       * 抛 `ReferenceError: Cannot access 'start' before initialization`，
       * 整个页面渲染失败（js/app.js 的渲染兜底只打印一行日志，
       * 用户看到的是「点了没反应」）。
       * 真实回归：上一轮把 start 从 function 声明改成 const guard(...) 时，
       * 按钮那一行留在了原处。function 声明会被提升，const 不会。
       *
       * 所以这里先占个位（用 h() 造一个空节点，不进 DOM），
       * 等 start 就绪后用 replaceChild 换成真按钮 —— 见下面 start 之后那段。
       * startImpl 内部对 startBtn.disabled 的读写都在点击之后才发生，
       * 那时占位早已替换成真按钮，不存在 null 解引用。 */

### 原第 1240-1244 行（下方代码：`searchRunSeq++;`）

        /* 【序号先递增】这是"取消"的唯一硬手段：
         * 后续所有 await 返回点都会发现 token 过期，于是不写界面、
         * 且把自己拿到的 job id 杀掉。不递增的话，在 jobId 还是 null
         * 的那段时间里点停止**完全没有作用**，等 invoke 返回后 token 未变，
         * 任务照样启动 —— 用户已经点了停止却停不下来。 */

### 原第 1248-1249 行（下方代码：`try {`）

        /* 立刻复位界面：用户点了停止就该马上看到停止的样子，
         * 而不是等异步回来（那时可能已经不在这一页了）。 */

### 原第 1259-1261 行（下方代码：`let searchRunSeq = 0;`）

      /* 【per-run token】同快扫：每次搜索领一个序号，
       * 异步返回时序号不符就杀掉刚建出来的任务（旧方案 pageDead 复位后
       * 无法区分新旧请求，会漏杀或误杀）。 */

### 原第 1270-1271 行（下方代码：`try {`）

            /* 【界面必须复位】否则复用回来时按钮还停在「搜索中」的灰态、
             * 状态行还写着「搜索中…」，而任务早已被杀。 */

### 原第 1326-1327 行（下方代码：`try { if (unsub) { unsub(); unsub = null; } } catch (e) {}`）

        /* 上一轮如果还在（正常路径已经退订过，这里兜底），先退掉再挂新的，
         * 否则同时存在两个订阅、同一批行会被 appendRows 两次。 */

### 原第 1330-1332 行（下方代码：`unsub = window.JobPrefix.subscribe('cs', (d) => {`）

        /* 【必须按 id 过滤】内容搜索任务 id 形如 cs<数字>。原因同快扫：
         * 不过滤会被其他任务的进度事件污染，导致命中数错乱、提前判定 done。
         * 复用 JobPrefix.subscribe（前缀表与主进程同一份）。 */

### 原第 1344-1347 行（下方代码：`let r;`）

        /* 【补兜底】原来是裸 `await invoke(Channels.CHANNELS.CONTENT.SEARCH, ...)`：
         * 失败时抛在这里，而 startBtn.disabled = true 已在前面生效，
         * 「搜索」按钮永久变灰；同时上面刚注册的 job:stream 监听器也没人取消
         * （unsub 只在成功路径里被调用），造成监听器泄漏。 */

### 原第 1352-1362 行（下方代码：`if (!isCurrentRun(runToken, searchRunSeq)) return;`）

          /* 【过期的那趟不能碰任何状态】这条 catch 里的每个动作
           * （退订 unsub、复位按钮、jobId = null、弹错误 toast）都是
           * **全局单例**级别的改动。如果旧搜索的 invoke 在新搜索启动之后
           * 才 reject，它会：
           *   · 退掉**新搜索**的订阅 → 新搜索的进度事件全丢；
           *   · 把按钮复位成"可点" → 用户以为搜索已结束；
           *   · 把 jobId 置 null → 新搜索再也停不掉（停止按钮杀掉的是 null）。
           * 新搜索就此静默死亡。所以必须先比 token：
           * 过期直接 return，什么都不碰（连 toast 都不弹 —— 那是上一趟的错误，
           * 用户已经在看新一趟了）。快扫的 catch 早就是这个口径。
           * 判定走 lib/run-token.js（纯函数、有单测），不在这里手写比较。 */

### 原第 1371-1373 行（下方代码：`if (runToken !== searchRunSeq) {`）

        /* 【这趟是否还有效】无效说明用户又搜了一次或已离开页面：
         * 刚建出来的任务必须立刻杀掉，否则它在后台跑完却没人收尾，
         * 界面也不会再有任何更新（订阅已被下一趟覆盖或已退订）。 */

### 原第 1380-1387 行（下方代码：`const start = guard(startImpl);`）

      /* 【防重入走统一 guard，不手写 running 标志】
       * startBtn.disabled = true 只挡鼠标点击；inBox 的 keydown 直接调 start()，
       * 回车可以再进一次 —— 第二次会清空列表、覆盖 unsub 与 jobId，
       * 第一个任务变成谁也取消不掉的孤儿。
       * 这里用 window.ui.guard 而不是自己维护 running：项目里这类"手写标志
       * + 若干早退分支"已经出过 7 次漏复位的 bug（按钮永久卡死），
       * guard 在 finally 里复位，任何 return/throw 都覆盖到。
       * 注意 Enter 与按钮用的是**同一个** guarded 函数，所以两条入口都受保护。 */

### 原第 1412-1413 行（下方代码：`const isArchivePath = (p) => {`）

      /* 解压/预览入口只收压缩包。手动拖入普通文件时由 filePicker 的
       * filter 挡下，避免把 .txt 当成压缩包交给 SEVEN.EXTRACT。 */

### 原第 1432-1433 行（下方代码：`autoPending: false,`）

        /* 本页有压缩、解压、预览三个入口；不能让第一个压缩入口把
         * 拖进来的压缩包取走，交给页面末尾的 ArchiveTools.routePending 分流。 */

### 原第 1447-1449 行（下方代码：`const iSlash = Math.max(first.lastIndexOf('/'), first.lastIndexOf('\\'));`）

            /* 【与上面 ZIP 那处同一个缺陷】取目录必须同时看 '/' 与 '\\'，
             * 且 lastIndexOf 返回 -1 时 slice(0, -1) 会吃掉最后一个字符。
             * 详见 zip-tool 里那段说明。 */

### 原第 1480-1481 行（下方代码：`page.appendChild(div('card', div('card-title', T('解压')), exPicker.el,`）

      /* 解压放在压缩前面：拖入压缩包的人默认是想解压，而不是再压一层。
       * 压缩入口仍完整保留，需要压缩时向下走。 */

### 原第 1499-1500 行（下方代码：`pvSeq++;`）

          /* 换一个压缩包就把上一趟的读取作废：7z l 读大包可能几秒，
           * 旧结果晚到会把新包的内容覆盖掉。 */

### 原第 1536-1539 行（下方代码：`if (window.ArchiveTools && typeof window.ArchiveTools.routePending === 'function') {`）

      /* 三个入口都建好后再分流：压缩包进「解压」，普通文件进「压缩」。
       * 预览入口保持手动选择，不抢拖入的默认动作。
       * 分流器由 js/tools/archive-tools.js 提供：zip 页与 7z 页共用同一
       * 套规则，避免两边各写一份后行为漂移。 */

### 原第 1543-1544 行（下方代码：`window.ArchiveTools.bindPendingRoute(exPicker, route);`）

        /* 新建页面走 route()；保活复用页面由 app.js 调 picker.routePending，
         * 两条路共用同一个分流器（见 archive-tools.js 的 bindPendingRoute）。 */
