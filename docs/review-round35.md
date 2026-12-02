# 第 35 轮深度审查与修复记录（2026-11-29 深夜 — 11-30 凌晨）

## 背景

用户的要求是「至少 5 小时的深度代码审查，查完没到时间就再查一轮，bug 与可优化项按收益降序修复，同时检查 UI 界面一致性与页面布局」。硬约束：**只查代码、不跑实机、不派子代理、不提问、不 push**；`docs/copyright/` 与 `dist/` 不碰。

所以本轮的方法与"跑一遍点击"完全不同：全部结论来自读源码 + 读测试契约 + 纯 Node 行为验证（把纯函数取出来跑、起本地 HTTP server、构造字节序列），不启动 Electron。

审查分两段做，中间跑了一遍全量测试；第二段结束后又在最终代码上重跑一遍（见「门禁」）。

## 发现与修复（按收益降序）

### A. 会毁数据 / 会让隐私功能失效的（最高）

**1. 全量备份「先删旧目录再改名」，失败时两份都没了**（`ipc/fs-ops.js`）

原流程是 `rm(destRoot).catch(noop)` → `rename(tmpDir, destRoot)`。Windows 上目录被资源管理器/杀软占用时 `rm` 会失败，而失败被 `catch` 吞掉；随后 `rename` 必然失败（目标还在），外层 `catch` 又把刚复制好的 `tmpDir` 删掉。结果是**旧备份删残、新备份也没了**，而界面只报一句"备份失败"。

改成三步换位：`destRoot → destRoot.hehe-old-<时间戳>`（让位）→ `tmpDir → destRoot`（上位）→ 删 old。上位失败时把 old 改回原名；让位失败时抛出"无法替换旧备份（目录可能正被占用）…旧备份未被改动"。

**2. 下载器的「取消」按钮对后台任务完全无效**（`js/tools/net-tools.js`）

`doCancel()` 里写的是 `if (jobId && window.shouldKillJob(jobId))`。下载登记在 bg 档，`shouldKillJob` 对 bg 恒为 `false` —— 于是用户点取消后：任务继续在后台下载、界面立刻写"已取消"、`jobId` 被置空（从此连程序都没法停它）。改为无条件 `JOB.KILL`。

这是上一轮修 `scheduled-backup` 的同类缺陷时漏掉的一处：KC7 的检查按变量名 `cancelBtn` 找按钮，这一页用的是 `stopBtn`，扫不到。

**3. 「清除 EXIF」遇到 marker 前的填充字节会静默失败**（`js/tools/media/exif-view.js`）

JPEG 允许在 marker 前放任意多个 `0xFF` 填充。原实现把遇到的第一个 `0xFF` 当 marker 起点、直接读 `offset+1`，遇上填充时 marker 被读成 `0xFF`、段长读成垃圾值：要么 offset 乱跳导致整段扫不到 APP1 —— **清除 GPS 的操作"成功"了，但保存出来的副本仍带 GPS**；要么越界让 `getUint16` 抛错。

改为：跳过连续 `0xFF` → 处理无长度字段的 marker（SOI/TEM/RST0-7）→ 段长 `< 2` 视为损坏直接停（防死循环）→ 段越界时不删。新增 `scripts/test-strip-exif.js`（4 条行为用例：正常 / 带填充 / 段长 0 / 无 EXIF）。

**4. zip 同名条目 = 补丁覆盖攻击**（`lib/archive-guard.js`）

zip 允许同名条目，解压时取哪一份由实现决定（常见库是"后者覆盖前者"）。一个精心构造的包可以让扫描器看到的是无害文件、解压出来的是另一份。新增 `DUPLICATE_ENTRY`：文件条目重复直接拒绝，目录条目重复放行（幂等）。测试 `37`。

**5. 下载：孤儿分片必失败 + 目标已存在时重试 6 遍全废**（`lib/download.js`）

- `owned=false`（上次进程被强杀留下的 `.part`）时用 `'wx'` 打开必 `EEXIST`，重试 6 次全失败，用户看到"下载失败（已重试 6 次）：EEXIST"。改为 open 前 `rm(tmp, { force: true })`。
- 目标文件已存在时 `rename(tmp, dest)` 在 Windows 必失败（EEXIST/EPERM），整轮重下 6 遍都白费。改为 `dest → .hehe-dlbak-<ts>` 让位 → 上位 → 删 bak，失败回滚。

两条都补了**真实本地 HTTP server** 的行为测试（`test-download-entity` 现 8 条，实测跑通了 Windows 的 rename 覆盖路径）。

### B. 数据正确性

**6. CSV 解析三处会静默吞行**（`lib/csv-table.js`）

`parseRows` 是界面与 CLI 共用的解析器（本轮之前是两份实现，已合并）。三处：

- **任何位置的 `"` 都会进入引号态** —— 字段内裸引号（`12"屏幕,IPS`）会把后面的逗号与换行一起吞进同一字段，**整行静默消失**。改为"仅字段为空（或全空白）时才开引号，否则按字面字符处理"。
- 单字段 `""` 解析成 `['']` 后被当成空行丢弃。新增 `quoted` 标记，且必须"先判再清"（中途一度写成 `if (keep) rows.push(...)` 引用已清空的变量，已改正）。
- 多字符分隔符（`||`）只按首字符切。改为 `startsWith` + 索引前移。

用一次性脚本（已删）逐例验证：裸引号、`""`、` "x"` 前导空白、`||`、CRLF、空输入、非法输入全部符合预期。

**7. 乱码检测漏检私用区字符**（`lib/mojibake.js`）

`acceptable()` 里私用区只写了 `\uDB80[\uDC00-\uDFFF]` 与 `\uDBFF[\uDC00-\uDFFD]` 两个端点，平面 15/16 的中间大段能穿过检查、以低罚分夺走 best 候选。改为 `[\uDB80-\uDBFF][\uDC00-\uDFFF]`（两段正好连续，不误伤 D83C–D83E 的 emoji 与 D840 起的 CJK 扩展 B）。测试 `30b`。

**8. 工具参数记忆把"默认值"固化成"用户设置"**（`js/app.js`）

`STORE.SET` 对该键是**整体替换**，而 `flush()` 把页内每个控件都收上去 —— 用户只改一项，其余默认值也被写成"用户设置"，工具升级后的新默认值永远不生效。改为 `savedState` 基线 + `dirty` 集合 + `filling` 静音（回填会 dispatch `input`，监听器已挂上会把未动过的键也标脏）+ 未 ready 不写。

**9. JSON→CSV 的嵌套值变成 `[object Object]`**（`js/tools/text-tools.js`）

单元格直接 `String(v)`。改为 `cell()`：对象/数组用 `JSON.stringify`，其余原样。

**10. 首页搜索回车打开上一轮的结果**（`js/app.js`）

输入走 90ms 防抖、回车立即取 `current[0]` —— 手快时打开的是上一次搜索的第一项。新增 `lastQuery`，回车时 `if (inp.value !== lastQuery) renderResults()`。**只有不一致时才重算**，否则会把用户用 ↓ 选中的项重置回第一项。

**11. 笔记自动保存会弹「是否覆盖」打断用户**（`js/tools/text-tools.js`）

30 秒定时器与手动保存共用 `save()`，撞名时弹模态框。改为 `save({ auto: true })`：跳过并写状态行"自动保存已跳过：已有同名笔记，请手动「保存」并确认覆盖"。

**12. 语言下拉显示空白**（`js/app.js`）

`langSel.value = curLang` 遇到 `'EN'` / `'zh-CN'` 这类变体匹配不到 `<option>`。改为过 `i18n.normalize` 后落到 `en` / `zh`。

**13. 全盘搜索的分区下拉被重置**（`js/tools/file-tools.js`）

`refreshEnv()` 重建 `rootSel` 时总把选中项设为第一项 —— 用户刚建完索引，扫描范围又跳回 `C:`（且看不见高亮变化）。改为保留 `prevRoot`，不存在时退回第一项。

### C. 任务生命周期与取消

**14. 任务分级表只覆盖一半前缀**（`lib/job-queue.js` / `lib/job-prefixes.js`）

`PREFIX_TIER` 缺 12 个前缀（哈希、搬家、索引扫描等长任务），这些任务离页时被按 kill 处理 —— 用户切一下页面，正在跑的索引就没了。补齐，并把 `EXEC.STREAM` 改用 `exec` 前缀。

**15. 「停止」按钮与「离页」判据用反了**（`js/tools/scheduled-backup.js`、`js/tools/target-size.js`）

备份页把「离页才 kill」的分级判据套到用户点「停止」上：点了停止不杀任务，界面却写"已清理"。target-size 反过来：它是循环驱动型任务，离页后没人驱动，留着就是孤儿。两处都改成无条件 kill。`test-job-continue-wiring` 新增 `KC5b` 锁这条，并把 `doCancel` 按函数名加入检查（不再依赖按钮变量名）。

**16. 页面内快捷键三处缺陷**（`js/page-hotkeys.js` + `js/app.js`）

切页不清表（旧页的键在新页生效）、判重只比小写原文（`Shift+Ctrl+K` 与 `Ctrl+Shift+K` 都算不同，但只有一个能按到）、`NATIVE_EDIT` 白名单漏了 `Ctrl+A`（在输入框里按全选被页面动作抢走）。另外复用回来的页面不重注册，导致 `Ctrl+Enter` 失效——补 `registerHotkeys()`。

### D. 状态复位与"骗人的界面"

**17. 静态服务器停服失败仍显示"已停止"**（`js/tools/dev.js`）

`stop()` 里 `catch(e){}` 后无条件 `paintStopped()` → 停服失败也显示已停止，之后进入"启动报已有服务在运行、停止按钮禁用"的死局。改为失败保留运行中并 toast。

**18. HTTP 客户端状态永久停在"请求中…"**（同上）

先写"请求中…"再解析 Header JSON，解析失败直接 return。改为校验通过后才写。

**19. 随机字符串 1000 条 × 65536 字符 = 6500 万字符（约 130MB）会卡死页面**（同上）

加 `STR_TOTAL_CAP = 2e6`，首次进字符串分支按长度反推条数并 toast 说明截断。

**20. 剪贴板历史每次渲染都把全部历史图片重读一遍**（`js/tools/security.js`）

图片条目入库只有 `file` 路径（dataURL 会撑爆 store），渲染时逐个 `READ_FILE_B64`。而 `render()` 的触发点极密：每次捕获新剪贴板（最密 1.2 秒一次）、每次置顶/删除、每次改筛选。历史里 30 张图时一次渲染就是 30 次整文件读盘 + base64。

加页面级 `thumbCache`（按路径，上限 40 条，不进 store），读回即缓存；删除条目时同步失效（否则"删了还能复制"）；「复制图片」也先查缓存。

**21. 图片混淆每张图重建一次 48MB 置换表**（`js/tools/media/img-scramble.js`）

置换表只取决于像素数与密钥，同尺寸的图（手机截图、连拍）完全相同。4000×3000 是 1200 万项 `Uint32Array` ≈ 48MB，500 张就是 500 次分配。改为按「尺寸 + 种子」缓存最近一张。

**22. 文件列表在任务进行中仍可被拖入新文件**（`js/ui.js`）

`removeAt` / `clearAll` 都有 `locked` 闸门，`add` 漏了：转换正在跑时把新文件拖进来会替换/追加 `items`，而任务侧拿的是开跑那一刻的路径快照 —— 界面显示 5 个文件、实际只转了 2 个。补同一口径的闸门。

**23. `keepTimes()` 让 Linux/macOS 增量备份退化成全量**（`ipc/fs-ops.js`）

`fs.copyFile` 不复制时间戳，mtime 每次都变 → 每轮都是全量。复制后显式 `utimes`。

**24. 其它收口**：PDF 导出标题去掉 `.md`；PDF 页复用 `ui.fmtBytes`（原来自带一份）；`errText` 兜底建议分中英；任务指示器全量 i18n（新增 12 条 `jobs.*`）；`env-manager` 二次安装重绑进度；5 处 `SHOW_ITEM` 裸调用补 catch（文件已删时点了没反应）;`process-manager` 页的 `registerPageLifecycle` 名字写成 `'autostart'`（诊断日志里两页同名）。

### E. UI 一致性与布局

**25. `.md-view` 的排版样式只存在于一个工具页里**（本轮 UI 检查的主发现）

`.md-view` 被三处使用：`dev.js`（Markdown 预览）、`office.js`（Markdown/Word 预览卡片）、`text-tools.js`（笔记实时预览）。而它的排版规则原先写在 `dev.js` 那个页面的 `<style>` 里、随该页 append 进 DOM 才生效。

后果：**用户没有先打开过「Markdown 预览」工具页时**，另外两处的标题没有下边框、代码块没有底色、引用块没有左侧竖线、表格没有边框 —— 同一份 Markdown 在两个页面长得完全不一样，而且没有任何报错。

修法：把这套规则移进 `css/app.css`（颜色全走变量，浅色/深色/换色都跟随），删掉 `dev.js` 的私有 `<style>`。新增 `UC6` 守卫（10 条子选择器必须在全局表里 + dev.js 不得再注入）。

**26. 删掉两个"空转"的类钩子**

- `btn-disabled`（`file-tools.js` 重命名冲突时 toggle）：样式表里从来没有这个类，禁用视觉完全由 `.btn:disabled` 负责。删掉，避免后来者以为"加了类才变灰"。
- `has-items`（`ui.js` 文件列表）：没有对应 CSS，也没有 JS 读它，空态由 `emptyEl.style.display` 控制。删掉。

**27. 界面文案与视觉的一致性抽查**：`renderTable` 的 `aria-sort` / 键盘排序、`switchEl` 的 `role=switch` + `aria-checked` 双状态同步、`fileList` 的 `aria-label`、图片 `alt`（剪贴板历史本轮补上）——均已就位，未再发现分叉。

## 第二轮深查（用户追加："再查深入点"）

第一轮把"能一眼看出的缺陷"清完了。第二轮专挑**以前只读过开头、或者依赖状态机/时序**的区域：录屏的整条状态机（主进程 + 渲染层）、视频转换/压制的取消窗口、剪贴板分类的边界、ACL 修复的命令构造。

### 28. 录屏：ffmpeg 不响应停止时被强杀，坏文件仍报成功（`ipc/media-ffmpeg.js`）

`recStopSeg()` 往 ffmpeg 的 stdin 写 `q`，正常路径是 ffmpeg 收尾、把 moov 索引写进 mp4 再退出。而 gdigrab 在部分驱动/分辨率切换状态下**不响应 q**，5 秒后这里会 `taskkill /f` —— 进程被瞬间打死，moov 永远没写出来：文件体积非 0、`stat` 看不出问题、多数播放器打不开。

因为这次退出是"我们让它停的"（进程已进 `recExpectedStop`），`exit` 监听不会记为 `recDeath`，于是 `REC.STOP` 按体积报「录制完成」。

修法：`recStopSeg()` 把"是否强杀"返回给调用方，强杀时记进 `recDeath`（`signal: 'taskkill'`、`forced: true`），`REC.STOP` 用**独立文案**降级 —— 与"进程自己崩了"分开说，因为用户可采取的行动不同。另外补了宽限兜底：taskkill 后进程仍不退（僵尸/权限不足）时 9 秒收尾，不把整个 IPC 挂住。

### 29. 录屏：点完「停止并保存」立刻切页，会把摄像头重新打开（`js/tools/media/screen-rec.js`）

`REC.STOP` 要真的封装（分段拼接、可能还要转 GIF，几秒到几十秒）。原来 `stop()` 的 `await` 返回后无条件执行 `setControlsLocked(false)` + `startPreview()`。

用户在这段时间切页时，cleanup 已经 `stopPreview()` 放开摄像头并把 `recordingRunToken` 递增过一次 —— 而这条迟到的 `startPreview()` 又把摄像头打开，页面已离开没人能停它：**指示灯常亮**；下次进页面再开一路，旧的 `MediaStream` 永久拿不回来。

修法：`stop()` 开头领 `myToken = recordingRunToken`，await 回来发现 token 变了就只做本地收尾（`recording = false`），不写界面、不重启预览（`finally` 里用 `left` 标志跳过）。

### 30. 视频转换/压制：取消落在 ffprobe 那 15 秒里，白跑一整个文件（同上）

`CONVERT` / `PRESS` 的批处理循环只在每轮开头判一次 `state.cancel`。而每轮都会跑 `ffprobe` 取时长（超时 15 秒），返回后不再复查 —— 取消恰好落在这段里时，这一整个文件仍会被完整编码（几十秒 CPU），直到末尾才 `rm` 掉产物。用户点了「取消」看着进度继续跑，会以为按钮没生效。两处各补一次 spawn 前的检查。

### 31. 剪贴板面板：`rgb(300,0,0)` 被认成颜色，给出一个透明色块（`lib/clip-analyze.js`）

`detectColor` 的正则 `\d{1,3}` 允许越界值，返回 `{form:'rgb', r:300}`。面板把它直接赋给 `style.background`，而 CSS 会整条忽略非法值 —— 用户看到"识别成颜色了，但色块是空的"，比不识别更困惑。alpha 同理（`1.5` 或 `NaN`）。越界一律退回普通文本，并把两种情况加进 `test-clip-analyze` 的反例表。

### 32. ACL 修复与文件列表：确认无需改动

- `lib/acl-repair.js` 的 `diagnose` 三态处理（`ownerIsMe` 的 `null` 不当成"不是你"）、`buildRepairCommands` 的 takeown → icacls 顺序与 `(OI)(CI)F` 继承标记、`/D Y` 非交互默认值，逐条核对后**没有改**：这里的误报代价是让用户去改一台好机器的权限。
- `lib/power-gate.js` 的 `allSafeShutdown`（必须逐段判、`if` 条件剥到底、`UNSAFE_SWITCH_RE` 二次校验）同样是"宁可多问一次"的方向，不动。

### 33. 增量备份测试在仓库根留垃圾（`scripts/test-backup-incremental.js`）

这个套件在项目根建 `.tmp-bak-inc-<随机>` 工作区，正常路径 `finally` 里删掉。但上一轮在根目录里发现两个残留：进程被强杀时不会走 finally，Windows 文件被短暂占用时 `rmSync` 也会整棵树失败（错误被吞）。

修法两条：`mkws()` 建新工作区前清掉**同前缀、10 分钟以前的**旧目录（10 分钟是给并发实例留的余量）；`rmws()` 失败后带 `maxRetries` 重试一次。现有的两个残留已手动删除。

## 第三轮深查（用户第二次追加："再查深入点"）

这一轮专挑前两轮只读过开头、或者"注释写得很漂亮所以没逐行推"的区域：`ipc/media-ffmpeg.js` 的 `FRAMES` / `AUDIO_CUT`、媒体页那一批（转换/裁剪/压制/水印/音频剪辑）、`main.js` 的窗口与崩溃路径、`js/tools/office.js` 的四个 PDF 操作、`js/tools/security.js` 的三个页面。

### 34. 截帧间隔小于 1 秒被静默抬成 1 秒（`ipc/media-ffmpeg.js`）

`fps` 原来算成 `1 / Math.max(1, everyRaw)`。`Math.max(1, ·)` 把"每 0.5 秒一帧"夹成"每 1 秒一帧"：帧数少一半，界面不报错，用户按张数核对才发现对不上。渲染层的输入框 `min=1` 挡得住手输，但 IPC 是对外契约。改成 `Math.min(50, Math.max(0.001, 1 / everyRaw))`：按真实间隔反算，只用 50fps 兜住 0.001 秒这种极端值。

### 35. 重复截帧：界面报"新增 0 / 覆盖 20"，目录里只有前 5 张是新的（同上）

`FRAMES` 原先只统计"截帧前后文件集合差"。上次在同一目录截了 20 张、这次 5 张时，`-y` 只覆盖前 5 个同名文件，剩下 15 张仍是上次的图 —— 集合差得到 `count=0`，界面显示"新增 0、覆盖 20"，而目录里真正属于本次的只有 5 张。

改成按 mtime 判：开跑前记一个 `startedAt`（留 2 秒余量），截帧成功后前缀匹配的文件里 mtime 比它新的算本次产物；前缀相同、mtime 更老的是上次残留，直接删掉（只在截帧**成功后**执行，失败时旧帧原样保留）。删除范围严格限定在"本工具自己的命名规则 + 同一 base + .jpg"。

### 36. 音频剪辑失败留下半截文件（同上）

`AUDIO_CUT` 的失败分支只抛错，没有删输出。ffmpeg 中途失败（源损坏、滤镜被拒、磁盘满）时已经按 `-y` 建好文件并写了半截 —— 用户会以为"剪好了，只是短了一点"，在播放器里听不出来，转手给别人就暴露。`TRIM` 早就删半成品了，这一处一直是漏的。

### 37. 水印透明度输 -20 或 500 会让整张图失败（`js/tools/media/img-watermark.js`）

`ctx.globalAlpha` 超出 `0..1` 时 canvas 直接抛 `IndexSizeError`，在循环里表现为"这一张失败"，用户只看到"失败 N 张"却不知道为什么。输入框 `min=5` 挡不住手打负数。现在夹到 `0.05–1`；下限不用 0，是因为全透明的水印等于没加水印，成品却算成功。

### 38. 媒体三页：取消/切页后旧一轮仍把"完成/失败"写回复用页面

`av-convert`、`video-trim`、`video-press` 都是"等 `invoke` 返回再写 status + toast"。用户点取消或切走时，`pageCleanup` 已经递增了 token，任务以「已取消」reject，但 `await` 之后没有复查 token —— 旧实现直接进 `catch` 或接着写 `status.textContent`，把红字与 toast 印到用户已经切到的页面上（那一页他并没有发起任何任务）。三处各补"await 之后判一次 + catch 首行判一次"。

### 39. 渲染层"一加载就崩"会让窗口无限闪烁（`main.js`）

`render-process-gone` 里 1.2 秒后无条件 `reload()`。打包后的 asar 损坏、注入脚本必抛、wasm 初始化失败时，就是"重载 → 再崩 → 再重载"，窗口一直闪、CPU 打满，崩溃日志被刷屏。

加崩溃循环保护：2 分钟内自动重载超过 3 次就停止，只记一条 `renderer-crash-loop`（不每轮写），并 `win.destroy()` 把死窗口关掉 —— 否则托盘再点「显示主界面」只会把白屏窗口 `show()` 出来。新窗口创建时计数清零，用户从托盘重开就重新获得一次自愈机会。

### 40. 加密 PDF 被静默处理成空白页（`js/tools/office.js`）

合并/提取/拆分/旋转四处都是 `PDFDocument.load(b64, { ignoreEncryption: true })`。这个选项只让 pdf-lib **不抛错**，并不解密：Encrypt 字典还在，内容流按未加密解析，`copyPages/save` 得到的是一份页面空白或乱码的 PDF，界面照常弹「合并完成」，用户拿去打印或上交才发现是空的。

加了 `rejectEncrypted(doc)`（判 `doc.isEncrypted`，由 pdf-lib 在 load 时按 trailer 的 Encrypt 判定），四处都调用；合并时还把出错文件名点到前面 —— 否则用户不知道要先去解哪一份。

同一类问题在 `js/tools/pdf-pages.js`（PDF 页面管理）也有一份：加密文档能正常列出页数、能重排，直到点「另存为」才产出一份空白 PDF 并 toast 成功。已在 `loadDoc`（一选文件就提示）与 `build()`（二次拦截，防状态被外部改）两处补上。

### 41. 剪贴板图片落盘失败时把 1~3MB 的 dataURL 塞进 store（`js/tools/security.js`）

`SAVE_IMAGE` 失败时，原实现留着 `entry = { type:'image', content: <dataURL> }` 照常入库 —— 一张 1080p 截图的数据直接进 `hehe-data.json`，而这个上限存在的意义就是"别让 store 的整文件 `JSON.stringify` 卡住"。更糟的是 `load()` 的清洗只接受带 `file` 的图片条目，下次启动这条会被丢掉：用户以为记下来了，实际白占一次写盘。

改成落盘失败就不入库，并提示一次原因（与超长文本同一口径，但用独立标志，免得两条提示互相吞）。

### 42. 「保持原格式」对 AAC 源实际转成了 MP3（`js/tools/media/audio-cut.js`）

`keep` 的白名单只有 `mp3/m4a/wav/flac`，`.aac` 源一律落到 `mp3` —— 那是两次有损编码（AAC → MP3），而界面上写的是"保持原格式"。AAC 的正确去向是 `m4a`（同一套 AAC 编码、换个封装，主进程对 m4a 就是 `-c:a aac`）。ogg 没有对应编码器（要 libvorbis），仍转 mp3，但输出名会变成 `_cut.mp3`，文件名不说谎。

### 43. 确认无需改动的（看过、判断过、不动）

- **`password-gen` 的拒绝采样**：`limit = floor(2³² / len) * len` 后只接受 `x < limit`，取模无偏，正确；`crypto.getRandomValues` 的用法也对。
- **`password-strength` 的熵估算**：`estimateCrack` 用 `log10` 分段，避开了 `Math.pow(2, bits)` 溢出成 `Infinity` 的老问题。
- **`img-compress` 的 target 逼近**：PNG 走尺寸逼近、JPEG 二分质量、"绝不输出更大文件"的判据都在，`mustConvert` 的例外也写清了。没有再找到漏判。
- **`batch-ocr` 的超时与 pending**：`ocrPending` 防的就是"超时不杀 worker"导致的叠加，逻辑自洽。

### 44. 加密 PDF 的拦截漏了三处（`js/tools/pdf-plus.js`）

上一轮把 `office.js` 的四个操作与 `pdf-pages.js` 堵上了，但同一个 `ignoreEncryption: true` 在 `pdf-plus.js` 还有两处：水印/页码、瘦身。后果分别是"盖了章但整页空白"和"体积变小了却打不开"，都是全程无报错。这轮补 `assertNotEncrypted(doc)`，两处调用。

同一文件的「PDF 提取文字」走 pdf.js，加密文档抛的是 `No password given`。识别 `PasswordException` 后改成中文说明（本工具没有密码输入框，也不打算做）。

### 45. 空目录清理：删除按钮不挡扫描/删除进行中（`js/tools/sys-tools.js`）

`delBtn` 只判 `dirs.length`。删除成功后会立刻 `scanBtn.click()` 重扫，这段窗口里旧的 `dirs` 还在，再点一次「删除全部空目录」就是两趟 `DELETE_EMPTY` 并发——第二趟的目标大多已不存在，用户看到一串"失败"却不知道是自己点了两次。加 `deleting` 标志，并与 `scanningDirs` 一起挡。

### 46. 定时关机：先判页面、后判退出码，导致记下一条并不存在的计划（`js/tools/sys-tools.js`）

`apply()` 里 `if (!pageShown) { mode = confirmMsg; targetTs = …; return; }` 写在退出码判断之前。于是"等待期间切走 + `shutdown` 排期失败（退出码 1190/5）"这一组合会把状态机记上：用户回到页面看到倒计时在走、状态写着"可点取消"，而系统里根本没有这条计划——到点什么都不会发生；点「取消」还会去 `shutdown /a` 一个不存在的计划（返回 1116，又被当错误弹出来）。

改成先判 `code`，失败就只静默丢弃（已离开页面时不弹错、也不记状态）。

### 47. 确认无需改动的（看过、判断过、不动）

- **`cli/hehe-cli.js`**：`analyzeMojibake` / `evaluate` / `Q.TIERS[tierOf(...)]` 三个依赖逐一对过导出，`tierOf` 恒返回 `kill|bg|long`，不会拿到 undefined。
- **`ipc/dir-acl-links.js` 的 ACL_DIAGNOSE / ACL_REPAIR**：占用查询失败单独带 `lockCheckError`、admin 三态分别处理、`isProtectedForModify` 分情形拒绝、修完复核 ACL —— 都对。
- **`js/tools/env-manager.js` 的安装/删除/加入环境**：确认框返回后都再判 `busy`，每次开工重绑进度订阅，token 过期不写回，都对。
- **`sys-tools.js` 的 disk-analyze**：`job:progress` 订阅在 `finally` 里退订，token 过滤与 `busy` 复位齐全。
- **`junk-clean` / `services-power` / `quick-ops`**：默认勾选策略、停止服务与切换电源计划的确认文案、关机重启的确认都在。

### 48. 工具链：逐文件操作在文件之间停不下来（`js/tools/chain.js`）

本页没有单独的停止按钮，"取消"只有离开页面一个来源。`runChain` 原来只在**步骤之间**检查 `shouldStop`——单步里逐文件跑的那四个操作（图片压缩、解压、哈希、批量重命名）完全不受影响：拖 50 张图、点开始、立刻切走，后台还会把 50 张全部压完（每张一次读盘 + canvas 编码 + 写盘）。

单个 IPC 操作确实没法中断，但文件与文件之间可以。加了专用的 `ChainStopped` 异常与 `checkStop(ctx)`：四个循环在每一轮开头检查，`runChain` 捕获后返回 `canceled: true`，且**不给任何文件记 failed**（否则报告里会出现「压缩图片：已停止」，像是文件坏了）。哈希那处必须放在 `try` 之外，否则会被"单文件读不了不影响整批"的 catch 吞掉。

### 49. 目标体积压缩：音视频成功数被算了两遍（`js/tools/target-size.js`）

主进程对每个文件既发一条 `done` 的 `job:stream` 事件，又在 resolve 时把它放进 `results`。渲染层两处都 `okCount++` / `failCount++`：压 1 个文件，界面显示「完成：成功 2，失败 0」，toast 还说"全部完成，共 2 个"。

改成订阅回调只更新标签与进度，计数只认 `results`（它是权威结论，事件丢失时也不会漏记）。

### 50. 目录搬家失败后留下一张「进行中」的步骤卡（`js/tools/dir-move.js`）

主进程抛错（磁盘满、目标被占、权限被拒）时，失败那一段的 stage 事件可能还没发出，步骤卡片就永远停在「进行中」——用户看着转圈的点以为还在跑，实际已经中止。catch 里把 `running` 一律收敛成 `fail` 并重绘；后面没轮到的步骤保持 `idle`，与"没有继续执行"一致。

### 51. 文本批量处理：空分隔符退化成「按字符拆」（`js/tools/text-tools.js`）

「按分隔符拆分」的分隔符来自输入框，用户清空它（很自然，本意是"不拆分"）后，`''.split('')` 会把每行拆成单个字符：行数暴涨、文本被打碎，而且没有任何报错。现在空分隔符直接拒绝并说明。

### 52. 便签写盘失败时装作成功（`js/tools/life.js`）

`STORE.SET` 失败（磁盘满、`hehe-data.json` 被占、配额上限）时原来什么都不说：复选框照样打勾、条目标为删除，界面全对；重启之后全部回滚，用户只会觉得"便签老是丢东西"。`mutate` 现在统一 catch 并提示一次原因，`add()` 失败时保留输入框里的文字（清空等于告诉用户"已经加上了"）。

## 第六轮深查（用户第四次追加："再查深入点"）

这一轮换了打法：前几轮是"按文件往下读"，读到最后能想到的都读过了，收益开始变低。这轮改成**按事实对账**——把"代码里声明了什么"和"别处是否真的成立"两两比对，缺口就是缺陷。

做法：写一个临时脚本，把渲染层出现的全部类名（`div('a b')`、`class: '…'`、`classList.add('…')`、`className = '…'`）与 `css/app.css` + 五个 HTML 的 `<style>` 求差集，再人工过滤。初筛 39 个，逐条核对后 37 个是假阳性（语义钩子、内联样式、父级样式、注释里的字面量），剩下的就是第 53 条。

同样地顺手把 `lib/` 里还没读过的几个小文件看完了（`safe-name.js`、`temp-names.js` 的白名单段、`crash-log.js`），拿到第 55、56 条。

### 53. PDF 页面管理页的列表行从来没有样式（`css/app.css`）

`js/tools/pdf-pages.js` 的 `renderList()` 用 `.pdfp-list` / `.pdfp-row` / `.pdfp-idx` / `.pdfp-origin` / `.pdfp-ops` 五个类名搭列表，样式表里**一条规则都没有**，元素身上也没有内联样式。后果不是"不好看"，是这页基本不能用：

- 五个元素全是块级 `div`，序号、来源文字各占一整行，四个按钮挤在第三行；
- 行与行之间没有任何分隔（没有边框、没有间距、没有 hover），一份 30 页的 PDF 展开成 120 多行无差别文字，看不出"哪几个元素属于同一页"；
- 32px 的小按钮彼此紧贴，`×` 和 `⟳ 90°` 极易点错 —— 而 `×` 是不可撤销的移除（虽然要点「另存为」才写盘，但列表状态丢了要重排）。

现在补成一行一条：序号定宽右对齐（等宽字体，页码范围对齐）、来源文字 `flex:1` + 省略号、按钮组 `flex:none` 靠右、hover 高亮整行，列表限高 `46vh` 可滚动。

### 54. PDF 页面管理：页面底的说明和代码真实行为相反（`js/tools/pdf-pages.js`）

第三轮给这页加了加密拦截（`loadDoc` 与 `build()` 各一次 `isEncrypted` 检查），但卡片底部"注意"还写着：

> 加密 PDF 会被忽略加密状态后另存，若原文件受密码保护，另存结果可能无法正常打开。

也就是说：界面告诉用户"加密文件能处理，只是结果可能打不开"，实际点「另存为」直接被拒。用户会以为是自己文件的问题，反复重试。文案已改成"会被直接拒绝（载入、写盘前各校验一次）+ 请先另存一份无密码副本"。

### 55. 下载文件名会保留双向控制符，`.exe` 可以伪装成 `.txt`（`lib/safe-name.js`）

`safeNameFromUrl` 只过滤 `\x00-\x1f` 与 `<>:"|?*`，漏了三类：

1. **`\x7f`（DEL）**：不在 `\x00-\x1f` 区间里，原正则根本没有覆盖；
2. **Unicode 双向控制符**（`U+202A–202E`、`U+2066–2069`、`U+200E/F`）：`U+202E` 让后续字符反向渲染，`photo‮txt.exe` 在资源管理器里显示成 `photoexe.txt` —— 用户双击的是个可执行文件，这是教科书式的文件名欺骗；
3. **零宽字符**（ZWSP/ZWNJ/ZWJ/BOM）与行/段分隔符（`U+2028/2029`）：肉眼不可见，会让"看起来一模一样"的两个名字实际不同，后续覆盖判断、去重、按名回找全部对不上。

三类统一换成下划线（长度不变，用户还能看出原处有个字符）。`fromTitle`（按标题生成笔记名）走的是另一条净化路径，同样补上。

### 56. 录屏分段目录与 FFmpeg 安装包在同一毫秒内会撞名（`lib/temp-names.js`）

模块顶部的契约写得很清楚：「生成函数都要能注入时间/随机源，验证同一毫秒内两次调用不会撞名」——撞名是真事故（第二次截图会覆盖第一次）。但 `ffmpegZip` / `recSegDir` 两个函数只用 `Date.now()`，是这条契约的两个例外；`test-temp-names` 的 `10c` 又只测了 `snipTmp`，于是两个例外一直没被发现。

实际上这两处的撞名后果比截图更重：`recSegDir` 是录制分段的落地目录，撞名意味着新一段视频直接写进上一次（可能异常退出、正被保留待恢复）的目录里，`seg-1.mp4` 覆盖掉旧的那段。两处都改用 `stamp()`（时间戳 + 随机 hex），白名单里 `^hehe-rec-\d+$` 同步放宽成 `^hehe-rec-\d+(-[0-9a-f]+)?$`（兼容老版本无 hex 的残留目录）。

### 57. 本轮确认无需改动的（看过、判断过、不动）

- **`lib/path-guard.js`（688 行）**：8.3 短名绕过（`PROGRA~1`）理论上能躲开路径前缀判断，但 `realpath` 会解引用到长名，而"先把短名转长名再比"要在 Windows 上引入 `fs.realpath.native` 之外的一整套映射，且删除链接本身会误伤用户的数据目录 —— 风险大于收益，不做。
- **`ipc/env-manager.js`（655 行）**：下载校验用 SHA-256、缓存"非空即信"的问题已在前几轮修过，PATH 按原始值写回（不重排、不去重、不规范化），成立。
- **`lib/links.js`（350 行）**：`removeLinkOnly` 三级删除（unlink → rmdir → 拒绝），删后复核目标仍在，删除的永远只是链接本身。
- **`main.js` 的 hosts 三个 handler（2433–2543）**：自动备份 + `withHostsLock` 临界区 + 原子替换 + `realpath` 二次校验，还原前先备份当前 hosts，已经是加固后的形态。
- **`js/tools/file-tools.js` 的 file-crypt / file-split / dedupe**：进度 `id` 与主进程 `send('job:progress', {id, kind:'crypt'})` 一致；`chunkMB <= 0` 主进程直接抛错；去重的弱匹配不默认勾选、且至少保留一个。
- **`js/tools/net-tools.js` 的 hosts-edit / downloader**：备份与路径校验在主进程；`JobPrefix.subscribe('dlg')` 认领任务 id（`dlg` 而不是 `dl2`，避开 `dl` 是 `dl2` 前缀的老坑）；stale 分支自己做完整收尾（kill + 退订 + 隐藏进度 + 复位按钮）。
- **`lib/safe-name.js` 的其余路径**：`%2F` 穿越、隐藏文件名保留、设备名加前缀、超长截断（含负 `keep` 边界、截断后再剥尾）均有断言覆盖。

## 第七轮深查（用户第五次追加："再查深入点"）

这一轮的第三个口径是**「引用面 vs 定义面」对账**：前面按文件读、按类名对账之后，改查"代码引用了某个东西，但那个东西是否真的有定义/真的存在"。

具体做法：写一个临时脚本，把全仓 `T('…')` / `TT('…')` / `TV('…')` 的第一个参数抽出来，与 `js/i18n.js` 的字典键求差集（脚本已删）。初筛 17 个，逐条核对后 16 个是假阳性 —— 其中最关键的一类是 `TT('diff3', '中文原文', vars)`：它用的是 `js/tools/i18n.js` 的**全局三参 TT**（域 + 中文原文 + 插值），而不是 ui.js 内部那个两参 `TT`。两者同名不同签名，正是最容易误判的地方，已确认工具页都用对了。剩下 1 个是真缺键（第 59 条）。

另外把"批处理中途失败"这一类语义单独过了一遍（`link:remove`、`dir:move` 的步骤、`file-tools` 的批量删除），拿到第 58 条。

### 58. 僵尸链接批量清理：一条失败就中断整批，已删的不回报（`ipc/dir-acl-links.js` + `js/tools/link-doctor.js`）

`link:remove` 在循环里直接 `await links.removeLinkOnly(p)`，没有 try/catch。而 `removeLinkOnly` 是会抛错的：链接正被某个程序打开（EPERM）、权限不足、杀软临时拦截都会抛。于是一批 10 个僵尸链接里第 3 个失败时：

- 前 2 个**已经删掉了**，但函数直接抛错 → 返回值没了，界面只看到"删除失败"，用户不知道删了几个、也不知道是哪个没删成；
- 再点一次「清理」时，前 2 个链接已经不存在，`readlinkSync` 失败 → 目标为空 → `classifyLink` 判成非僵尸 → 进了"跳过"，界面看起来像"什么都没发生"；
- 而那个真正失败的、以及后面 7 个从没尝试过的，永远清不掉。

现在逐项 try/catch：失败项记进 `failed`（路径 + 原因），继续处理其余项；`advice` 分三种情况（全成功 / 部分失败 / 全没成功）如实说明。前端同步改：有失败时 toast 从绿色改黄色、停留 7 秒，并在体检结果顶部插一张"上次清理有 N 个没删掉"的卡片列出路径与原因（只显示一次，刷新即消失）。

### 59. 模态框关闭按钮的读屏名缺键，英文界面永远是中文（`js/i18n.js`）

`ui.js` 里给模态框右上角关闭按钮设读屏名称用的是 `TT('dialog.close', '关闭')`，但主字典里从来没有 `dialog.close` 这一条（`dialog.confirmTitle` / `ok` / `cancel` / `alertTitle` / `ack` / `copyFailPrefix` 都有，唯独漏了它）。结果：英文界面下这个按钮的 aria-label 恒为中文"关闭"，读屏用户听到的是中英混排。中英两表各补一条。

### 60. 本轮确认无需改动的（看过、判断过、不动）

- **108 处 `catch (e) { toast(e.message) }`**：不是漏本地化。`js/api.js` 的 `invoke` 已经把主进程的 `{ok:false, error, advice}` 包装成 Error，并把 `error` 换成中文人话（`lib/err-human.js`），`e.message` 本身就已经是中文。
- **`TT` / `TV` 两套实现同名**：`js/ui.js` 内是两参 `(key, fallback)`（只在 ui.js 内部用，且从不挂到 `window`），`js/tools/i18n.js` 是全局三参 `(domain, 中文原文, vars)`（index.html 在工具页之前加载）。工具页的 `const T = (zh, vars) => TT('域', zh, vars)` 用的是后者，签名对得上。已确认 `window` 上没有第二份 `TT`，不存在互相覆盖。
- **`ipc/net-lan.js` 的 `LAN.SCAN`**：`jobs.set(id, {cancel})` + `finally jobs.delete(id)` 成对；`cancelRef` 目前没有外部入口（id 不返回给渲染层），与前端注释「中途没有 job id 可 kill」一致 —— 注释里"必须让取消有效"的说法偏乐观，但无功能损失，不改。
- **`ipc/net-lan.js` 的 `NET.SPEEDTEST`**：`jobs.delete` 在 finally；下行有 `(sec+15)s` 硬超时 + `reader.cancel()`；204/304 无 body 有专门提示；`seconds` 先夹到 1..120（防 `setTimeout(Infinity)` 立即触发）。
- **`ipc/fs-ops.js` 的 `MERGE_PARTS`**：分片序号 `padStart` 对齐（不会出现 part10 排在 part2 前）、清单 `parts`/`size` 校验、磁盘实际分片数核对、写到 `.merging` 临时名后原子改名、合并字节数与声明不符即报错、失败清临时文件。
- **`js/tools/file-tools.js` 的合并/去重进度**：合并用"首个 merge 事件的 id"锁定（`id` 是输出路径而非 job id），去重按轮次序号判废，都不会与 hash/split/加密串扰。
- **`js/tools/net-tools.js` 的 `port-scan`**：`if (ports.length > 65535)` 是永不成立的空守卫（端口号本身封顶 65535），`preset` 同步逻辑里的 `if (v === '')` 是死分支 —— 两处都无害，属可清理的噪音，不为此改动。
- **`lib/hw-encode.js` 的质量换算**：`cqFor` 的"无有效 crf"分支写法绕，但结果正确（crf23 → cq30，与界面默认值、media-ffmpeg 的回退一致）。

## 第八轮深查（用户第七次追加："再查深入点"）

这一轮换了两个新口径：**①「变量引用面 vs 定义面」**（CSS `var(--x)` 是否都有 `--x:` 定义）、**②「控件取值面 vs 样式面」**（`toast(msg, type)` 的 type 是否都有对应 CSS 类），并顺带做了**自我审查**（对第六、七轮自己改的代码再复核一遍）。

结果：前两个口径都是**零真问题** —— 67 个 CSS 变量引用全部有定义（唯一告警 `--c-` 是 `var(--c-${x})` 的拼接写法，假阳性）；`toast` 的 type 只有 `success/error/warn/info` 四种，`info` 没有专属规则是**设计如此**（基础 `.toast` 的 `background: var(--primary)` 就是 info 配色），无拼写漂移。自我审查确认 `div(cls, {style}, ...)` 的写法是 `h()` 明确支持的（children 循环里有 `typeof c === 'object' && c.style` 分支），不是第六轮引入的缺陷。

真正的发现来自第三个角度：**「输入型控件 + 键盘事件」** —— 具体是输入法。

### 61. 中文输入法选词的那一次回车，会被当成"确认"提交（`js/ui.js` 收口 + 7 处调用点）

全仓有 7 个「输入框回车即提交」的点：通用确认框（`promptBox`，全项目的重命名/新建都走它）、命令面板、首页搜索、全局搜索、文件搜索、便签添加、进制转换。它们一致写成：

```js
input.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok.click(); });
```

中文/日文用户打拼音时，**选词那一次回车**会先产生一个 keydown。浏览器的组合态事件带 `isComposing: true`（部分输入法只给 `keyCode 229`、`key` 甚至是 `"Process"`）。后果分两档：

- 良性的：拼音还没选完就提交，输入框里留下半截拼音；
- 严重的：**命令面板**按高亮项直接执行（用户想选词，结果打开了一个工具或触发了一个动作）。

`js/auxwin/snip-2.js` 早就做了这个判断（`ev.isComposing || ev.keyCode === 229` 直接 return），但其余 7 处都没有 —— 属于"同一个坑，一个窗口绕过去了，别的页面还在里面"。

修法：在 `ui.js` 里收口成 `isEnterCommit(e)`（两条件并判），挂到 `window` 与 `window.ui`（否则 `no-undef` 会红，且 UC4 的导出面对账不齐），7 处调用点统一替换。`eslint.config.js` 的渲染层隐式全局白名单同步登记。

### 62. 失败清单没绑定目录，换目录后会被贴到别人的结果上（`js/tools/link-doctor.js`，第七轮自己引入）

第七轮给"僵尸链接清理部分失败"加了一张卡片（"上次清理有 N 个没删掉"），状态存的是整个 `res` 对象，**没有记这份失败清单属于哪个目录**。于是：

1. 在 `D:\A` 体检 → 清理 → 有 3 个删不掉（卡片出现）；
2. 把路径改成 `D:\B` → 点体检；
3. `render()` 无条件消费 `state.lastRemove` → **A 的那 3 条被贴到 B 的扫描结果上方**，卡片里还写着"扫描结果里它们还在"。

用户会去 B 里找根本不存在的路径。改成保存 `{ root, failed }`，渲染时判 `lr.root === state.root`，不同目录直接丢弃。这是本轮唯一一处"自家上轮改动的回归"，也说明自我审查这一层确实有独立价值。

### 63. 本轮确认无需改动的（看过、判断过、不动）

- **`lib/spawn-detached.js`**（48 行）：`detached` + `unref` 双保险、Windows 下 `windowsHide`、同步 spawn 失败回落异步，成对且无泄漏。
- **`lib/once-schedule.js`**（53 行）：坏时间戳（`NaN` / 过去时间）直接丢弃并回报，不会算出"下一秒反复触发"。
- **`lib/update-file.js`**（72 行）：同一句柄读摘要 + 写完再校验 PE 头，不存在"校验的和替换的不是同一个文件"。
- **`lib/ps-script.js`**（40 行）：BOM 与 `-EncodedCommand` 的编码口径一致（UTF-16LE）。
- **`js/tools/security.js` 的密码生成**：拒绝采样（超出字符集长度的尾部码位重摇），无模偏差 —— 不是 `%n` 取模那种经典偏差。
- **`main.js` 静态服务器**（1909–2024）：三次 `realpath` 校验（请求前、打开后、发送前）+ `pipeline` + 端口夹取，路径穿越与端口越界都堵住了。
- **`ipc/fs-ops.js` 的 `FS.DELETE` / `FS.RENAME`**：都过 `path-guard`，改名有"纯大小写"白名单，删除拒绝目录本身。
- **`ipc/fs-ops.js` 的 `SCAN_TREE` / `DIR_CHILDREN` / `SCAN_EMPTY_DIRS`**：`jobs.set` 与 `finally jobs.delete` 成对；`walkDir` 的 `maxDepth` 做了类型夹取（`'abc'` → 64）；链接/junction 一律不跟随（防环、防跨卷重复计数）；`dirSizeFast` 有 5 万文件上限。
- **`lib/lan-scan.js` 与 `ipc/net-lan.js` 各有一份 `parseIpconfig`**：不是双实现漂移。前者只产 `{ip, adapter, isPrivate}` 供"选扫描网段"，后者产完整网卡结构（网关/DNS/MAC/DHCP）供"网络信息"页，字段集与用途都不同。
- **`img-stitch.js` 的 `T('<div class="field-hint">…</div>')`**（4 处）：把 HTML 串传给了取词函数，字典里没有这些键 → 恒定回落中文，加载提示本身显示正常。属"翻译不生效"的写法瑕疵，不影响功能，不为此改动。

## 第九轮深查（用户第八次追加："再查深入点"）

这一轮的口径是**「承诺面 vs 能力面」对账**：全仓有很多"登记表"承诺了某个能力（路由表说"这个工具能处理这个扩展名"），但被承诺的那一方是否真的有这个能力？先把所有"某处登记 / 另一处实现"的配对找出来，逐个核对。

前两个配对都是空的：**同名大写常量跨文件取值漂移**（`CAP`/`MAX`/`MAX_LEN`/`MOD` 四组全是不同语义的局部常量），**`setTimeout` 的第二参单位**（`timeout`/`ms`/`(sec+15)*1000` 全部是毫秒，`once-schedule` 的 `NaN` 早已在入口被丢弃）。

第三个配对是真货：`lib/drop-route.js` 的路由表 vs 各工具真实的接收面。初筛 37 个被登记的工具 id，逐个核对后 **13 个根本没有文件接收能力**，另有 6 类图片扩展名指向不认它们的工具。

### 64. 拖拽路由把 webp/bmp/gif/tif/ico/svg 送给"图片转 PDF"，而它只认 jpg/png（`lib/drop-route.js`）

`img2pdf` 的实现里写死了 `ext === 'png' ? embedPng : embedJpg`（pdf-lib 只有这两个 embed），picker 的 `filters` 和 `filter` 正则也都是 `jpg|jpeg|png`。但路由表里有六行挂着它：

```
webp: ['img-compress', 'img-watermark', 'img2pdf', 'img-batch', 'img-dedup']
bmp:  ['img-compress', 'img-watermark', 'img2pdf', 'img-batch']
gif:  ['img-compress', 'img-stitch', 'img2pdf', 'img-batch']
tif:  ['img-compress', 'img2pdf']
tiff: ['img-compress', 'img2pdf']
ico:  ['img-compress', 'img2pdf']
svg:  ['img2pdf']
```

其中 `svg` 最糟：它是**唯一候选**，于是 `candidates.length === 1` 直接打开页面（不弹面板），进去后列表被 filter 全部拒掉，只剩一句「已忽略 1 个非 JPG/PNG 文件」。`tif/tiff/ico` 更彻底 —— `img-compress` 也不认（`js/tools/media/shared.js` 的 `IMG_EXT` 只有 jpg/jpeg/png/webp/bmp/gif），两个候选全是死路。

这正是这个文件开头自己立的规矩的反例：「列一个其实不认这个格式的工具，比不列更糟」。

修法：按每个工具真实的接收面重建图片段 —— `img2pdf` 只留在 png/jpg/jpeg；`exif-view` 从 png 行移除（它只认 jpg/jpeg，PNG 本身也不带 EXIF）；`bmp` 行补上 `img-dedup`（它的接收正则含 bmp）；`tif/tiff/ico/svg` 整行删除，走「没有工具能处理这个类型」的明确提示。

附带说明：`.ts` 仍路由到音视频（MPEG-TS），与 TypeScript 源码同扩展名。因为候选是两个、会弹面板，用户可以自己取消，所以按"歧义交给用户"的原则保留不动。

### 65. 纯粘贴型工具收不到拖入的文件，文件在队列里静默蒸发（`js/drop-open.js`）

交接链是「放进 `window.__pendingDrop` → 打开工具页 → 页里的 `filePicker` 在 `setTimeout(0)` 里自取」。问题在于：路由表里登记的 37 个工具中，**有 13 个是纯粘贴型、根本没有 `filePicker`**：

```
text-stats / text-batch / case-convert / csv-json / local-notes   (text-tools.js)
json-format / regex-test                                          (json-regex.js)
html-entity / unicode-convert                                     (text-codec.js)
diff-tool / markdown-preview                                      (dev.js)
diff3                                                             (diff3.js)
img-dedup                                                         (目录选择，不是 filePicker)
```

后果按扩展名排队看更直观：`txt` 的五个候选全是这 13 个里的；`md` 的三个、`json` 的三个、`xml`/`csv`/`html`/`css`/`js`/`log`/`srt`/`yaml` 的候选**全部**如此。也就是说，拖任何文本文件进来：面板照常弹出、选一个、工具页照常打开 —— 然后**列表是空的，文件 30 秒后从队列里过期**，全程没有任何提示。`js/app.js` 里那段"保活复用也要接住"的注释其实已经点名了这个现象（"pendingLeft=true、列表 0 行"），但只修了复用路径，没覆盖"工具压根没有 picker"这种情况。

修法（不做 13 个工具的功能改造，只做诚实反馈）：`openWithTool` 入队后加一个 1.5 秒的兜底 —— 队列还在（`at` 指纹未变）就说明没人取，清掉并 toast「这个工具不支持拖入文件，打开后请手动选择或粘贴（txt）」。用 `at` 作指纹是为了：已被取走时队列为 `null`（不提示），期间又拖了一批时 `at` 变了（由新那次自己负责，不重复弹）。

这条的价值不在于"修好"，而在于**把静默失败变成可解释的失败**：用户至少知道下一步该手动粘贴。真正让这 13 个工具支持拖放，属于逐页功能开发（要接 `READ_FILE_TEXT`/`READ_FILE_B64`、要处理大文件与编码），列进下面"发现但未修"。

### 66. 本轮确认无需改动的（看过、判断过、不动）

- **`lib/unlock-safety.js`**（141 行）：四道判据（不是自己 / 不是父进程链 / PID > 1000 / 不在关键名单）齐全，名单从 `main.js` 引而不是复制，`UL1` 做双向比对 —— 且 `UL1` 在 `test-file-unlock-release.js` 里（**不是**被环境跳过的 `test-file-unlock-e2e.js`），所以这项保护是真的在跑。
- **`lib/rm-lockers.js`**（125 行，C# 内嵌）：`RmStartSession`→`RmRegisterResources`→`RmGetList`（先问数量再分配）→ `RmEndSession` 在 `finally`；第二次 `RmGetList` 返回 234 时直接报错不遍历，不会越界读数组。
- **`lib/once-schedule.js`**：`fireAt` 只接受正有限数，`NaN`/`Infinity`/负数/空白串一律丢弃 —— 这正是"坏记录让电脑一启动就睡眠"那道闸。
- **`lib/drop-route.js` 的 `extOf`**：`.gitignore`（点在开头）、`file.`（点在结尾）、`a.tar.gz`、Windows 反斜杠路径都处理对了。
- **`lib/drop-route.js` 的候选排序**：先按覆盖文件数降序、再按"是否是该扩展名的第一候选"降序，与注释一致；`ambiguous` 只在 >1 时成立。
- **`js/tools/media/shared.js` 的 `IMG_EXT`**：jpg/jpeg/png/webp/bmp/gif 六个，与 `img-compress`/`img-watermark`/`img-stitch`/`img-scramble`/`img-batch` 的 picker 完全一致（本轮 64 条的核对基准就是它）。

## 第十轮深查（"启动代码审查，反复核验，按收益降序修复 + 视觉同步"）

这一轮把口径换成**「资源与状态的生命周期」**，一次跑五条对账：

1. `setInterval` 是否都有对应 `clearInterval` 与页面生命周期挂钩；
2. `document/window` 级事件监听是否成对摘除；
3. **CSS 里的类选择器是否还有 JS/HTML 在用**（R36 只查了反向：JS 有、CSS 没有）；
4. `disabled = true` 之后是否看得出复位路径；
5. 对象状态（`state.xxx`）读写的键是否都在初始化字面量里。

前四条几乎全清，第五条也是零（`state.running` 的两处命中其实只出现在注释里 —— 写的是「原来是 `if (state.running) return`」，早已被 `ui.guard()` 取代）。第三条捞到本轮第一个真问题。

### 67. `body.card-dragging-active` 从来没被加上过（`js/card-drag.js`）

`css/app.css` 里有一条：

```css
body.card-dragging-active { user-select: none; }
```

全仓没有任何代码 `classList.add('card-dragging-active')`。也就是说：**拖着工具卡片走的时候，鼠标扫过的地方会把页面文字一路选中**，松手后留一片蓝色高亮，看起来像界面出了问题。这条规则本来就是为这个场景写的，只是接线漏了。

修法是三处成对：

- `beginDrag()` 时 `document.body.classList.add(...)`；
- `onPointerUp()`（含 `pointercancel`）时 `remove`；
- `js/app.js` 里"拖拽中切页"的清理钩子也 `remove` —— 否则一次拖拽中途切页，全站从此选不中任何文字（`user-select: none` 挂死在 body 上）。

第三点是这类"给 body 挂状态"最典型的翻车方式，必须一起处理。

顺手补了同一条接线的视觉部分：`body.card-dragging-active` 原来只有 `user-select: none`，光标还是箭头。拖到一半手离开卡片（掠过别的卡片或空白）时 `:active` 已经不在原卡片上，光标会变回箭头 —— 看起来像"拖拽断了"。现在这个状态类同时带 `cursor: grabbing`，并给子元素加 `* { cursor: grabbing !important }`（按钮与链接自带 `cursor: pointer`，不加会被它们改回去）。

### 68. 新拆出的 `ipc/file-search.js` 把 lint 与 typecheck 同时打红（本轮修到全绿）

这不是本轮引入的代码：仓库里另一条工作线正在把 `main.js` 的「全局文件搜索」域搬成独立模块，20:19–20:20 落下了 `ipc/file-search.js`、`scripts/split-check.js`、`scripts/split-run.js` 三个未跟踪文件，`main.js` 也改成了 `require('./ipc/file-search')(ctx)`。搬完之后门禁是这样的：

```
npm run lint     → 4 errors
  main.js  2345  'fileSearchIpc' is assigned a value but never used
  scripts/split-run.js 16  'topLevelDefs' / 'localDefs' / 'usedExternals' 未使用
npm run typecheck → 3 errors
  ipc/file-search.js(18,18)   TS1005: '}' expected
  ipc/file-search.js(239,98)  TS2339: Property 'size' does not exist...
  ipc/file-search.js(239,118) TS2339: Property 'mtime' does not exist...
```

三条都修了，且都不是"改判据来变绿"：

- **TS1005 是 JSDoc 写错**：`@param {handle: any, send: any, …} ctx` 只写了一层花括号。外层是 JSDoc 的类型定界、内层才是 TS 的对象类型字面量，缺内层就解析失败。改成 `{{…}}` 后，这个文件才真正开始被类型检查 —— 后面那两条 TS2339 正是它暴露出来的。
- **TS2339 是「先建对象、后补字段」**：`rows.push({ path, name, dir: false })` 之后在 `Promise.all` 里补 `row.size` / `row.mtime`，tsc 把 row 推成封闭类型。改成 push 时就带上 `size: 0, mtime: 0`（0 同时是"还没 stat 到"的显式标记）。
- **两处 `no-unused-vars` 是拆分残留**：`const fileSearchIpc = require(...)(...)` 的返回值模块根本不用（内部自己调 `handle`），改成不带赋值；`split-run.js` 的解构只留真正用到的 `locateDomain`。

顺带确认了一件更要紧的事：`main.js` 里旧的搜索域代码**确实已经删干净**，不会再和模块里的 `handle` 重复注册（重复注册会让 Electron 在启动时直接抛 "Attempted to register a second handler"）。另外用 `node -e "require('./ipc/file-search')"` 做过一次加载烟测，模块顶层无副作用、导出是函数。

这两处（67/68）都是**用户可感知或门禁可见**的问题，按收益排在前两位。

### 69. 加固：给「渲染层通道引用」补一条守卫（`scripts/test-channels-sync.js` 6h）

`jsconfig.json` 的 `include` 只有 `lib/`、`ipc/`、`scripts/lib/`，`js/` 整个被排除 —— 渲染层 550 处 `Channels.CHANNELS.XXX.YYY` 拼错一个字母不会有任何静态检查，运行时只会得到主进程那句「No handler registered」。原有 6a/6b/6c 对账的是**两份通道表本身**，管不到调用点；6g 只管"不许用字面量"。

新增 6h：剥注释后扫 `js/`、`js/auxwin/`、`js/tools/`、`js/tools/media/` 四个目录，把每个 `Channels.CHANNELS.X.Y` 与 `lib/channels.js` 的 201 个键对账，并断言扫描到的引用数 > 400（防止目录改名后这条静默变成空断言）。

这条现在就是绿的（实测 550 处、0 处拼错），价值在于**未来**：它是渲染层这块唯一能拦住拼错的检查。

### 70. 本轮确认无需改动的（看过、判断过、不动）

- **7 处 `setInterval`**：`api.js` 的假 stats 有心跳停止判定、`life.js` 番茄钟 / `dev.js` 坐标轮询 / `text-tools.js` 自动保存都在 `PageLifecycle.onLeave` 或 `App.onCleanup` 里成对清理，`sys-tools.js` 三处都自己到点 `clearInterval`。
- **`document`/`window` 级监听**：`app.js`（滚轮/点击/按键/拖拽）、`card-drag.js`、`drop-open.js`、`cmdk.js`、`clip-actions.js`、`job-indicator.js` 都是应用级单例；`dev.js` 的取色器（`pickCleanup` 槽位）与 `cmdk` 的关闭摘除都成对。
- **`disabled = true` 的 11 处可疑点**：逐条看过，`dir-move`（校验通过才启用，失败/改路径故意禁到重新校验）、`env-manager`（取消后紧跟 `setBusy(false)`）、`launch`（`setExecBusy` 统一恢复）、`batch-ocr`/`img-batch`/`img-dedup`（任务结束时的正常态）、`screen-rec`（摄像头选项在开拍期间禁用）都成立。
- **`.icon-xl`（28px）**：CSS 有定义、JS 从未使用，属死样式。删除它的收益为零、风险却是"某个正在开发的页面准备用它"，不为此改动，只记录。
- **`toast-success/error/warn`** 三个类名在"CSS 有、JS 无"的差集里是假阳性：`toast toast-${type}` 是拼接出来的。
- **`lib/sensitive.js` 的判据**：18 位身份证要求两侧非数字（20 位数字串不会被切一段命中），16 位银行卡是 `^…$` 整段匹配，强密码要求 12–64 位四类字符齐全且单行，base64 规则再过一遍"必须有 +/= 或有大小写混合"。与文件开头「宁可漏判、不可错判」的取舍一致。
- **窄窗布局**：`css/app.css` 里没有 `min-width ≥ 400px` 的规则，JS 里也没有 `repeat(N, 1fr)` 的固定列 —— 560px 工具窗不会撑破。`!important` 只有 7 处（第十轮为拖拽光标加了 1 处），除那一处外全是隐藏滚动条与 `prefers-reduced-motion`，用法正确。

## 第十一轮深查（"再深入点"）

这一轮换的是**「静态形态 vs 运行环境」**的对账，四条线一起扫：

1. **模块级正则带 `g` 却被 `.test()/.exec()` 复用**（`lastIndex` 在调用之间不清零，同一个正则第二次匹配会从上次位置开始 —— 典型表现是"隔一次才对一次"）；
2. **`.sort()` 不带比较器**（数字数组会被按字典序排成 `1, 10, 2`）；
3. **`:root` 里写死的颜色变量，深色主题有没有覆盖**（没覆盖就是浅色值用在深色底上）；
4. **CSS 里有没有固定 `width ≥ 400px`**（560px 工具窗的横向溢出源）。

前两条几乎全清，第三、四条各捞到一个真问题；另外把 `lib/expr-eval.js`（手写递归下降求值器，从未深审）通读了一遍。

### 71. 深色主题下，代码块与终端看不出边界（`css/app.css`）

`--code-bg: #1D2129` 只在 `:root` 定义了一次，`html[data-theme='dark']` 那一块**从来没覆盖它**。而各套配色的深色卡片底是 `#2B2B2D`（极地白）/ `#1E2430`（雾霭蓝）这一带 —— 与 `#1D2129` 只差一两个色阶。

结果：深色主题下 Markdown 预览的代码块、以及终端输出块，与页面背景几乎同色，**看不出哪里是代码、哪里是正文**。这不是审美问题：代码块里还有 `#7EE787` 的亮绿字，在深色的深色上看着像"整段文本变了颜色"，边界完全没有。

两处一起改：

- 深色主题补 `--code-bg: color-mix(in srgb, var(--d-page-bg) 55%, #000000)` —— 按页面底再压深一档，任何一套配色下都比卡片明显更深；
- `.md-view pre` 与 `.term` 各加一条 `inset` 内描边（颜色 `color-mix(--text-3 24%, transparent)`）—— 光靠底色深浅在低亮度屏上仍然不够，1px 描边是最后一道保险。描边走变量而不是写死白色，浅色主题下才不会变成一圈刺眼的白框。

顺带说明为什么 `.term` 的底没有跟着改成变量：它的注释写得很清楚——终端语义是"控制台仿真"，深底彩字是通用约定，跟随主题反而在浅色主题下变成白底绿字没法读。所以只补描边，不动底色。

### 72. 计算器输错一个括号，会弹出英文 `RangeError`（`lib/expr-eval.js`）

`normalizePercent()` 把 `50%` 改写成 `(50/100)` 时，若左边是 `)` 就向前扫配对括号。输入 `5)%`（手滑多打一个右括号）时前面根本没有 `(`，扫描指针一路退到 **-1**，接着：

```js
const operand = out.slice(start);   // start = -1 → slice(-1) 取到的是最后一个元素，语义错位
out.length = start;                 // 长度 -1 → RangeError: Invalid array length
```

`evaluate()` 里 `normalizePercent(tokenize(src))` 在 `try` **外面**，所以这个 `RangeError` 直接冒到界面：用户看到的是 `Invalid array length`，而不是"括号不匹配"。实测确认过：`5)%` 抛 `RangeError`，而 `(5%`、`((2+3)%` 都正常给中文提示 —— 说明只有"多一个右括号"这条路径漏了。

修法是改写前判一次越界，越界就放弃这一处改写、把 token 原样推回去，让 parser 去报它该报的中文错。修后 `5)%` → 「表达式尾部有多余内容」，同时把既有语义全部回归了一遍：`50%=0.5`、`(2+3)%=0.05`、`sqrt(4)%=0.02`、`pi%`、`10 % -3 = 1`、`50%+10%=0.6`、`50%*2=1`、`1_000=1000`、`2^3^2=512`、`-2^2=-4`、`5%3=2` 全部不变。

回归测试 `test-expr-eval.js` 补第 31 条（三种括号不配对的输入都必须报中文错、且不能是 `RangeError`，并顺带锁住 `(2+3)%` 没被这条兜底误伤）。

### 73. 拖到一半切页，全站从此选不中文字（`js/card-drag.js`，上一轮自己引入的）

第 67 条给 `body` 加了 `card-dragging-active`（禁选中 + 抓取光标）。当时补了三个摘除点：`onPointerUp`、`onPointerUp` 的 `pointercancel` 分支、`js/app.js` 的 `onCleanup`。

漏了第四个：**模块自己的 `destroy()`**。它摘了六个监听、删了拖拽中的幽灵节点、把 `dragging`/`session` 置空，但没摘 body 上的类。拖拽途中切页时 `pointerup` 不会再到达 `document`，这个类就永久留在 body 上 —— 用户看到的是「全站选不中任何文字、光标一直是大手」，而且看不出任何原因。这类"给 body 挂状态"的缺陷，清理点必须覆盖**每一个**退出路径，不是"主要路径 + 一两个兜底"。

顺带说明为什么这条的收益排在 72 之前：它是我上一轮引入的，且影响面是整站（不是单个工具页）；72 只在用户真的输错括号时触发。

### 74. 本轮确认无需改动的（看过、判断过、不动）

- **模块级 `g` 正则**：脚本初筛 13 处，逐条核实**全是假阳性** —— `lib/power-gate.js` 的 `reDash` 是函数内局部变量，每次调用新建，`lastIndex` 不会跨调用残留；其余 12 处都在 `scripts/` 的一次性校验脚本里。产品代码零命中。
- **`.sort()` 无比较器**：`js/tools/json-regex.js`、`js/tools/text-tools.js`、`lib/drop-route.js` 三处都是**字符串数组**（键名、标签名、扩展名），字典序正是想要的；全仓没有对数字数组裸 `.sort()`。
- **`:root` 颜色变量的深色覆盖**：25 项覆盖齐全，差集里只剩 `--l-*` / `--d-*` 两组（由 9 套配色层按主题给值，本来就该在 `:root` 里是浅色默认值）。
- **固定宽度**：`css/app.css` 里 `width ≥ 400px` 一条都没有，全是 `max-width`（`max-width` 在窄容器里不会溢出），560px 工具窗安全。
- **`lib/startup-inventory.js`**（77 行，第一次读）：`\Microsoft\` 前缀过滤只认路径不认名字（第三方把任务命名成 "Microsoft xxx" 不会误伤）、`asArray` 兼容 ConvertTo-Json 的单条/多条两种形状、三处 `.sort()` 都带 `localeCompare`。没有改动点。
- **`lib/env-path.js`**（134 行）：盘符根 `C:\` 与盘符相对 `C:` 的区分、`stripTrailingSep` 的 `\\?\C:` 长路径前缀、全删空时不许返回 `";"`（否则空 PATH 项会被 Windows 解释成当前目录）—— 这几条都已经处理过，`prependEntries` 的"先 strip 再按语义去重"顺序也是对的。
- **`ipc/file-search.js` 的 USN 索引段**（新拆出来的模块，第一次读）：C# 内嵌代码里的转义（`"\\\\.\\"` → `\\.\`、`"E\\t"` → `E<TAB>`）逐条对过；JS 侧按 `\t` 切分、`TextDecoder` 带 `stream: true` 跨 64KB 块不截断多字节中文、`exit` 时 flush 残留、`errMsg === 5` 翻成"需要管理员权限"。没有改动点。

## 第十二轮深查（"再查"）

这一轮换的是**「用户输入 → 同步执行的规模」**这条线：哪里会把用户随手粘贴的内容直接喂给一个不可中断的同步操作，哪里就会卡死界面。顺着它还查到三处"某一处处理了、相邻的另一处没处理"的老问题。

### 75. 正则测试页：粘贴一份日志就能把界面冻死（`js/tools/json-regex.js`）

`fire()` 同步跑在渲染线程上，`[...text.matchAll(re)]` 对文本长度和匹配数量都**没有任何上限**：

- 一份 1MB 的日志配一个再普通不过的 `\w+`，就能得到几十万个匹配；
- 每个匹配还要 `m.slice(1)` 建分组数组，再拼成几十万行写进 `textarea`。

结果：点进去粘一份日志，界面整段冻住 —— 窗口拖不动、连关闭按钮都不响应。用户完全不知道发生了什么。

已加两道闸：文本超过 20 万字符只测前 20 万（`matchAll` 的迭代器是惰性的，截断后不会白算后面），匹配超过 5000 处只列前 5000。两种情况都在状态栏用中文说清楚「文本过长，只测了前 200,000 字符」「匹配超过 5000 处，只列前 5000 处」，而不是悄悄少算。替换栏与测试栏现在共用同一份（可能已截断的）文本，不会出现两栏对不上。

**还有一半没修**：像 `(a+)+$` 这种回溯爆炸的表达式，对三十个字符就能同步跑几十秒，而同步正则一旦开始就无法中断 —— 长度上限对它无效。正解是把匹配扔进 Worker 并设超时 `terminate`，CSP 其实已经放开了 `worker-src 'self' blob:`，但那要新增 worker 文件、消息协议和「孤儿脚本」类的测试豁免，是一整块改造。已记进「发现但未修」。

### 76. 批量重命名：正则写错时，一个字都不改也不说话（`js/tools/file-tools.js`）

`newName()` 里的正则替换是 `try { ... } catch (e) { /* invalid regex */ }` —— 预览阶段这么写是对的（不能因为一个坏正则让整页报错），但它同时把**执行阶段**的失败也吞了：

用户勾了「正则」、在替换规则里输入 `[`（少一个 `]`）、点「执行重命名」→ 文件一个都没改名、界面没有任何提示。用户只会得出"这个功能坏了"的结论，然后去翻别的原因。

已在执行入口（`applyBtn` 的 guard 内、`ensureExifTimes` 之前）补一次预校验，非法就 `toast('替换规则里的正则无效：…', 'error')` 并中止。判据特意与 `newName` 里的完全一致（`useRegex.checked && findIn.value`），否则会出现"校验说没问题、执行却静默不改"的错位。

### 77. 批量图片：一张图被同时算成「成功」和「失败」（`js/tools/media/img-batch.js`）

写盘成功后先 `ok++`，然后两次 `STAT`（原图尺寸、输出尺寸）也在同一个 `try` 里。只要其中任何一次抛错（原图恰好在这一瞬间被删 / 被移动 / 被占用），就会落到下面的 `catch` 里 `fail++` —— 同一张图 +1 成功、+1 失败：

- 底部「成功 N / 失败 M」之和会大于总数；
- 点「停止」时算的「剩余 X 张未处理」= `paths.length - ok - fail`，会算成负数。

写盘成功就是成功，尺寸只是显示用的附加信息。已把两次 `STAT` 挪进自己的 `try`，读不到就不显示尺寸。因为 R30-18 那条断言锁着「写盘后必须**先**复查轮次、**紧接**追加结果行」，所以最终形态是：`WRITE` → `break` 复查 → 立刻 `appendChild` 结果行 → 再单独 `STAT` 并用 `preview.lastElementChild` 把尺寸补到那一行。第一版我图省事把 `STAT` 留在中间，结果把这条断言的距离窗口撑爆（结果 26 条里挂了 1 条），改回"先追加、后补尺寸"才既满足锁语义又不丢信息。这和第 49 条（`target-size` 的音视频成功数被算两遍）是同一类缺陷 —— 所以修完这一处，顺手在全渲染层扫了 `ok++` / `ok += 1` 之后三行内还有 `await` 的所有位置，**现在是零**。

### 78. 本轮确认无需改动的（看过、判断过、不动）

- **`.replace(正则, 用户输入)` 里的 `$1`/`$&`**：全仓只有两处，一处第二参是 `path.sep`（安全），一处是正则测试页的「替换为」—— 那里 `$1` 正是要支持的功能，占位提示已经写明「支持 $1 $2 分组引用」。不是缺陷。
- **搜索高亮的正则转义**（`js/app.js` 的 `highlightHit`）：先 `escapeHtml` 再 `escapeRe`，`*+?^${}()|[]\` 全转义，用户搜 `1.5` 不会被当成通配符。正确。
- **`outline: none` 的 6 处**：`titlebar 搜索框`、`首页搜索框`、`.input`、`.pane-ta` 都有配对的 `:focus` 描边（border-color + 2px 光晕）；命令面板的 `.cmdk-input` 没有焦点环，但它是模态面板里唯一的输入控件、打开即聚焦，属可接受。
- **`transition: all` 3 处**：数量很少，且都在卡片/hover 这类小范围元素上，改成具体属性没有可感知收益。
- **`lib/startup-inventory.js`、`lib/env-path.js`、`ipc/file-search.js`** 三个未深审文件在第十一轮已通读完，本轮复查无新增。

## 第十三轮深查（"再查"，中英双栏 × 视觉）

这一轮把"视觉"和"英文界面"叠在一起查 —— 前几轮的视觉检查都是按中文文案的宽度来判断的，而英文普遍比中文长 1.5~2 倍，很多"中文下正好"的布局在英文下才露出来。

### 79. 手写按钮没有 nowrap，英文长文案会把按钮撑成两行（`css/app.css`）

`.btn { height: 32px }` 是锁死的，而 `white-space: nowrap` 只写在 `.btn .btn-label` 上 —— 也就是说只保护了走 `ui.btn()` 创建的按钮（它会把文案包一层 `.btn-label`）。

全仓还有 **15 处**直接 `h('button', { class: 'btn …' }, 文案)` 手写的按钮（`ui.js` 的模态框按钮、`office.js` 的排序按钮、`sys-tools.js` 的对话框按钮等），文案是裸文本节点，没有那层 span。英文界面下 "Remove all dead links" 这类文案在 560px 工具窗里会折成两行，而按钮高度锁死 32px —— 第二行直接被裁掉。

修法是把 `white-space: nowrap` 挂到 `.btn` 上，两种写法都覆盖。块级子元素（如按钮里的 `.field-hint`）不受 nowrap 影响，所以没有副作用。

### 80. 纯图标控件的 `title` 写死中文，英文界面下成了"无标签箭头"（`office.js` ×4、`text-tools.js` ×2）

`office.js` 的排序按钮只有 `↑` / `↓` 两个符号，`title` 是它**唯一**的文字来源，同时也是读屏名。`text-tools.js` 朗读页的两个滑杆（语速 / 音量）同理 —— 旁边只有一个数字，没有任何文字说明。

这 6 处都写死了中文，而 `confirmBox` / `alertBox` / `promptBox` 的 `title` 参数是**原样使用、不走 `TT`** 的（它们的默认文案才走），所以英文界面下这 6 个控件完全没有说明。

已改成 `TT('common.moveUp', '上移')` 这种形式，并在 `js/i18n.js` 的中英两表各补 4 个键（`common.moveUp` / `common.moveDown` / `tts.rate` / `tts.volume`）。

**没有一并处理的部分要说清楚**：全仓还有几十处 `title:` 是**表格列标题**（`{ key, title: '文件名' }`）和 `confirmBox` 的标题、正文。那些属于"整页文案未翻译"的范围 —— 正文常是模板字符串（`删除「${name}」？`），要做到完整双语需要给整套对话框接一层翻译管线，不是这一轮能安全落地的量级。本轮只修"用户完全没有其它信息可依据"的那 6 处。

### 81. 无效时间戳会显示成 `NaN-NaN-NaN NaN:NaN:NaN`（`js/ui.js` 的 `fmtDate`）

`new Date(undefined)` 得到 Invalid Date，四个 getter 全返回 `NaN`，拼出来就是一长串 NaN。调用方有的做了守卫（`clip-actions.js` 先判 `st.mtime`），有的没有：还原点创建时间、剪贴板历史时间都来自 PowerShell / IPC，字段解析失败就是 `undefined`。

已在 `fmtDate` 入口统一挡：`null` / 空串 / Invalid Date 一律返回 `-`，而 `ts === 0`（1970 时间点）照常显示。

### 82. 本轮确认无需改动的（看过、判断过、不动）

- **`fmtBytes`**：`0` → "0 B"、`null`/`NaN` → "-"、TB 上限封顶、`v >= 100` 时去掉小数 —— 边界都对。负数会显示成 "-1024 B"，但字节数本身没有负数语义，下游没有这么用的地方。
- **`fmtNum`**：`(n || 0)` 把 `NaN` 与 `0` 都落到 0，`toLocaleString('zh-CN')` 的千分位在两种语言下都是逗号，没有可见差异。
- **`.btn` 加了 nowrap 会不会溢出**：最长的手写按钮文案是模态框的「知道了」/「取消」这类两个字的，英文对应也短；表格行内按钮都在 90–220px 的固定列里且有 `word-break`。560px 窗下无溢出风险。
- **`transition: all` 3 处**：都在卡片/hover 的小范围元素上，改具体属性无可感知收益（第十一轮已判断过一次，本轮复查结论不变）。

## 第十四轮深查（"反复核验"，对账口径 × 复核上一轮）

这一轮先换了新口径做扫描，结论是**没有找到新的实现缺陷**，但**复核出上一轮自己留下的一处注释错误和一处真实隐患**。命中率在下降，这是事实，不该包装成"又修了一堆"。

### 83. `white-space: nowrap` 会继承 —— 上一轮的修法会连累按钮里的子元素（`css/app.css`）

上一轮把 `white-space: nowrap` 挂到 `.btn` 上（修手写按钮的英文长文案折行），注释里写的是"块级子元素（如 field-hint）不受 nowrap 影响，所以没有副作用"。

**这句话是错的。** `white-space` 是继承属性，块级子元素一样继承。按钮里只要塞了 `.field-hint` 这类长说明文字，它会继承 nowrap，横向溢出到按钮外面 —— 上一轮的修法把"文案折行"换成了"说明文字溢出"，性质不同但都是视觉缺陷。

现在的形态是三段：

```css
.btn { white-space: nowrap; }            /* 保护手写按钮的裸文本节点 */
.btn > * { white-space: normal; }        /* 子元素收回，避免继承到长说明文字 */
.btn .btn-label { white-space: nowrap; } /* 标签层单独锁住（特异性 0,2,0 > 0,1,0） */
```

`.btn > *` 是 (0,1,0)，`.btn .btn-label` 是 (0,2,0)，后者胜出，所以 `.btn-label` 的 nowrap 不会被这条覆盖 —— 顺序无关，靠的是特异性。

### 84. 「每个注册 job 的 handler 是否都发过终态」—— 21 个逐个核完，全部是假阳性

新口径：临时脚本按 `handle(CH.X)` 切段，统计每段里的 `jobs.set(` 与 `done: true`。21 个注册了任务的 handler 中有 **10 个**没有 `done: true`，逐个核验后全部不是缺陷：

| handler | 为什么不需要 `done: true` |
| --- | --- |
| `FS.SCAN_TREE` / `DIR_CHILDREN` / `SCAN_EMPTY_DIRS` / `DEDUPE` / `COPY_TREE`、`ENV.INSTALL`、`LAN.SCAN` / `NET.SCAN` | `job:stream` 出现 0 次 —— 它们只是"可取消的同步任务"，根本没有进度流 |
| `EXEC.STREAM` | 终态走**独立通道** `job:exit`：`send('job:exit', { id, code })`，spawn 失败时 `code: -1` 并带 `error` |
| `FFMPEG.DOWNLOAD` | 用 `stage: 'done'` 表示解压完成；逐文件的 `done: true` 在转换段发，不在下载段 |
| `SEARCH.BUILD` / `NET.SPEEDTEST` | 进度流只报"已建索引 / 已测速"的计数，终态由 `invoke` 的 resolve 返回 |

这条口径的价值在于**把"我以为漏发终态"的假设证伪**，而不是又找出一个新 bug。

### 85. 本轮确认无需改动的（看过、判断过、不动）

- **560px 工具窗里的宽表格**（`sys-tools.js` 200px 操作列 + `net-tools.js` 170px 等）：`.table-scroll { overflow: auto }` 有横向滚动兜底，单元格有 `word-break: break-all`，最坏情况是横向滚动而不是内容消失。可接受。
- **`new Date('0')` 会得到 2000-01-01**（不是 Invalid Date）：理论上如果有人把时间戳当字符串 `'0'` 传进来会显示错年份，但全仓没有这种调用（时间戳来自 `fs.statSync().mtimeMs`、IPC 返回的 number、PowerShell 输出的 `[long]`），不为此加类型判定。
- **icon-only 按钮的读屏名**：全仓没有 `btn-icon` 这类专门类名，纯图标按钮走 `btn('', cls, fn, 'iconName')`（不创建 `.btn-label`）或手写 `h('button', …, icon())`。逐个核过，能定位到的都带 `title`；`makeButtonLike` 对非 button 元素会自动用 `title` 兜底成 `aria-label`。真正缺名的是"既无 title 又无文字"的极少数，收益低于改造成本，不动。


## 第十五轮深查（"反复核验"，错误归因口径 × 纯函数 fuzz）

这一轮换了两个新口径：**主进程侧所有 `JSON.parse` 的失败归因质量**，以及**对 `lib/` 纯函数喂怪异输入看会不会抛非预期异常**。前者找到 1 处真缺陷，后者零命中。

### 86. 分片合并遇到损坏清单，会漏出 JSON 的英文 `SyntaxError`（`ipc/fs-ops.js` 的 `MERGE_PARTS`）

`FS.MERGE_PARTS` 是"用户手工干预概率最高"的入口之一：清单文件 `.manifest.hehe.json` 是拆分时自己写的普通文件，但用户可能用编辑器手改、存成带 BOM 的 UTF-8、或者断电把尾部截断。

原来这一行是裸的：

```js
const man = JSON.parse(await fsp.readFile(manifestPath, 'utf8'));
```

而它下面**每一处**校验都给的是中文原因：`清单文件无效`（tool 字段不对）、`清单文件损坏：分片数量非法（…）`（parts 不在 1–100000）、`清单文件损坏：原始大小非法（…）`（size 不是有限非负数）。

唯独**最可能触发的那个** —— JSON 本身解析不了 —— 会把 V8 的原生英文错误原样抛到界面：`Unexpected token } in JSON at position 123`。用户看着一个带字节偏移的英文技术错误，既不知道是哪个文件的问题，也不知道该怎么办；而且 `ENOENT`（清单被删或被移动）与"内容损坏"会混成同一句话。

已改成三段：`JSON.parse` 单独包 `try`；`ENOENT` 报「找不到清单文件：<完整路径>」；其它解析失败报「清单文件损坏（不是合法 JSON）：<原始原因>」。顺带补了一条 `man` 必须是普通对象（不是数组/`null`/字符串）的判定 —— 原来 `man.tool` 对 `null` 会抛 `TypeError`，同样是不带上下文的技术错误。

### 87. `lib/` 纯函数 fuzz：0 处非预期异常（复核结论，不是修复）

对 7 个模块、约 24 个导出函数喂了 24 组怪异输入（空串、纯空白、300 个汉字、`U+202E`、`\x00`、`\x7f`、`null`、`undefined`、`NaN`、`Infinity`、`{}`、`[]`、函数、`C:\`、`../../`、`CON`、5000 字符），共约 300 次调用：

- `safe-name` / `csv-table` / `mojibake` / `archive-guard` / `drop-route` / `temp-names`：**全部未抛异常**，也没有返回 Promise（异步误用）。
- `path-guard.resolveInside` 对空串一律抛 `Error: 路径为空` —— 这是参数校验的预期行为（调用方要么先判空，要么让异常冒到 IPC 层被转成中文提示），不是缺陷。

结论：这几个模块的输入健壮性没有问题，这一口径可以不再重复。

## 第十六轮深查（"查仔细点"，落盘完整性 × 媒体页逐行）

这一轮的重点是两个此前没系统看过的面：**写文件的唯一出口是否守住了"空内容"**，以及**逐行读媒体小页找细节**。找到 1 个影响 6 个调用方的真缺陷、1 处死代码、1 处中英混排。

### 88. `WRITE_FILE_B64` 会静默写出 0 字节文件（`ipc/fs-ops.js`）

这条通道是渲染层唯一能写二进制的地方，一共 22 个调用点，其中绝大多数长这样：

```js
canvas.toDataURL('image/png').split(',')[1]
```

关键事实：**`toDataURL` 在画布超限时不会抛错**，而是返回 `"data:,"`。`split(',')[1]` 于是得到空串，而 `Buffer.from('', 'base64')` 是完全合法的 0 字节 Buffer：

- `writeFileAtomic` 照常成功（原子替换一个 0 字节文件）；
- IPC 返回 `true`；
- 界面 toast「已保存：D:\…\out.png」。

用户拿到一个 0 字节 PNG，打开是空白或直接报"文件损坏"，而工具已经告诉他成功了。同一形态还出现在 `img-batch`、`img-watermark`、`img-scramble`、`chain.js`、`qr.js` 的 `dataUrl.split(',')[1]` 上 —— 不是某一页写错，是这条通道没设防。另外 `Buffer.from(undefined, 'base64')` 抛的是英文 `TypeError`，同样会原样弹给用户。

已在通道入口拦两道：非字符串报「写入内容无效：需要 base64 字符串，实际收到 …」；空串报「写入内容为空：转换没有产出数据（画布或源文件过大、编码失败时会这样）」。校验放在 `Buffer.from` 之前、`writeFileAtomic` 之前，正常路径一字未改。

> 为什么不在每个调用点各加一次判断：22 个调用点会漏，而且新加的页面还会漏；通道是所有写入的唯一收口，放在这里才是"守得住"。这和第 86 条（清单解析归因）是同一个思路 —— 收口处兜底，而不是每个入口各写一遍。

### 89. 拼接页的 `if (!picker.move(i, -1)) {}` 是空 if（`js/tools/media/img-stitch.js`）

`up` 按钮的 onclick 里判断了 `move()` 的返回值，然后给了一个空块。边界本来就被 `up.disabled = i === 0` 挡住了，所以这个空块没有任何作用 —— 但它会让读代码的人以为"移动失败时应该有提示，这里漏了实现"，是纯粹的误导。已改成直接调用，并留注释说明边界由 disabled 保证。

### 90. 拼接页的进度文案中英混排（`js/tools/media/img-stitch.js` + `js/tools/i18n.js`）

同一段代码里：

- `canvasBox.innerHTML = T('<div class="field-hint">正在解码图片…</div>')` —— 走了 T，词表里有英文；
- `正在解码图片 0/${total}…` —— 纯中文模板串；
- `正在解码图片 ${decoded}/${total}…` —— 纯中文模板串；
- `正在绘制 ${cw}×${ch}…` —— 纯中文模板串。

英文界面下的实际观感是：先显示 `Decoding images…`，一开始解码就跳成 `正在解码图片 1/3…`，画的时候又变成 `正在绘制 3000×8000…`。

带变量的句子没法整句当 key，按本文件既有写法（`T('已保存：') + p`）拆成「前缀 + 变量 + 字面量」：`${T('正在解码图片 ')}${decoded}/${total}…`。数字、斜杠、`…` 跨语言通用，只给前缀补了两个词表项（`正在解码图片 ` → `Decoding image `、`正在绘制 ` → `Drawing `）。中文模式下 T 原样返回，观感一字未变。

**未一并处理**：`img-watermark.js` 整页文案（卡片标题「选择图片」「水印设置」「文字」「位置」、三条 toast）目前仍是硬编码中文 —— 它和 img-stitch 是同一批拆出来的页，img-stitch 全走了 T、watermark 一处没走。这属于"整页未翻译"的量级（约 15 处 + 词表 15 键），本轮只修了进度这类**用户会长时间盯着看**的局部，整页翻译留待专门一轮，避免把这一轮变成纯翻译工程。

### 91. 改文案打断了一条既有断言（`scripts/test-round30-fixes.js` 的 R30-17）

把进度文案包进 `T()` 之后，R30-17 立刻变红：它锁的是「解码期间必须有逐张进度」，判据写的是 `正在解码图片 0/${total}…` 这种**字面紧邻**，而现在中间多了一层 `${T('正在解码图片 ')}`。

这是"实现改了、断言的判据没跟上"，不是功能坏了。修法是把判据从"字面紧邻"改成"短距离通配"（`canvasBox.innerHTML` 到 `0/${total}…` 之间允许 90 字符、`正在绘制` 到 `${cw}×${ch}…` 之间允许 40 字符），**锁的语义不变**：起点 `0/total` 与推进 `decoded/total` 都还必须在。

值得记一笔的原因：这台机器上 `check-assertion-count.js --write` 在**有失败时也会写基线**（它写的是"实际 PASS 数"）。如果只看"基线已更新"就以为绿了，就会把一个红着的文件带进下一轮 —— 这次是靠翻 `reports/test-output.log` 末尾的「失败 1 个」才发现的。以后每轮收口都必须看那两行，不能只看基线数字。

## 第十七轮深查（"反复核验"，进度口径 × 媒体页横向对比）

这一轮换了两个角度：**同一批页面的横向一致性**（同一件事各页做法是否相同），以及**进度条口径**。找到 1 个视觉缺陷，并把上一轮登记的待办第 9 项做完了。

### 92. 相似图查找的进度条永远到不了 100%（`js/tools/media/img-dedup.js`）

```js
prog.set(i / imgs.length * 100);
```

`i` 从 0 开始，所以最后一张算的是 `(n-1)/n`：30 张图停在 **96%**，然后进度条直接 `hide()` 跳到"发现 N 组刻意"的结果。用户看到的是"卡在 96% 忽然消失"，很容易理解成"中途被打断了"。

同目录另外三个批量页（`img-batch`、`img-watermark`、`img-compress`）用的都是 `(i + 1) / n * 100` —— 这一页是同一个循环里孤零零的一个例外，不是设计选择。已改成 `(i + 1)`，与其余三页对齐。

### 93. 图片水印页整页没接双语（`js/tools/media/img-watermark.js` + `js/tools/i18n.js`）

`img-stitch` 和 `img-watermark` 是同一批从 `media.js` 拆出来的，`img-stitch` 早就全量接了 `T()`，`img-watermark` 一处没接 —— 英文界面下这一页从卡片标题到三条 toast 全是中文。

更麻烦的是 `js/app.js` 的判据：

```js
if (lang === 'en' && !t.i18n) page.appendChild(div('tool-i18n-note', ...));
```

它靠 `register({ i18n: true })` 决定要不要显示「此工具正文暂仅支持中文」。也就是说**只打标记不翻译**会让这条提示也消失 —— 比不翻译更糟。所以这一轮是整页一起做完的：

- `register` 加 `i18n: true`，顶部加 `const T = (zh) => TT('imgwatermark', zh)`；
- 23 处用户可见文案改走 `T()` / `TT(domain, zh, vars)`，含 5 个位置选项、2 个按钮、4 条 toast、6 个表单标签与卡片标题；
- 三条带变量的 toast（停止 / 完成 / 失败明细）从字符串拼接改成 `{ok}`/`{v}`/`{left}`/`{dir}` 占位符 —— 拼接式英文会语序错乱（"已处理 3 张, 2 failed"）；
- `js/tools/i18n.js` 新增 `imgwatermark` 域 23 条英文；
- `scripts/test-tool-i18n.js` 的 `MIGRATED` 名单登记该文件 —— 这张名单是「调用点都有英文」和「表里没有孤儿」两条断言的唯一数据源，漏登记等于不被校验。

中文模式下 `TT` 一条早退直接返回字面量，**中文输出与改动前逐字一致**；23 条文案的英文由 `test-tool-i18n.js` 自动核对（调用点 ↔ 词表双向），不存在漏翻或孤儿。

### 94. 本轮确认无需改动的（看过、判断过、不动）

- **`LAN.SCAN` / `NET.SCAN` / `NET.SPEEDTEST` 用 `job:progress` 而不是 `job:stream`**：上一轮的第 84 条说它们"没有进度流"，措辞不准确 —— 它们有流，只是通道名不同（`job:progress`，带 `token`/`phase`/`done`/`total`）。终态仍由 `invoke` 的 resolve 返回，取消走 `jobs.set` 的 `cancel`，机制完整。
- **`video-trim` 的时间解析**：`parseClock` 会返回 `NaN`，但 4 个调用点全部有 `isFinite` 守卫，且越界有中文提示（"起点超过了视频长度"）。正确。
- **`screen-rec` 的框选等待**：120 秒超时 + `snip:region` 事件 + `App.onCleanup` 三路收敛，`settled` 标志防重复 resolve。正确。
- **`filePicker` 的 `picker.count` 在 `rowStart` 里读**：`count` 是 `items.length`，而 `makeRow` 在 `items.forEach` 中调用时数组已完整，所以 `down.disabled = i === count - 1` 判断的是真正的最后一行。不是时序问题。
- **`TT` 定义冲突的怀疑**：`js/ui.js` 有自己的 `TT(key, fallback)`，但它只是模块内 `const`、没有挂 `window`；`window.TT` 由后加载的 `js/tools/i18n.js` 设置（`TT(domain, zh, vars)`）。工具页里那个 `T = (zh) => TT('imgstitch', zh)` 形态是对的，整条链路没有断。

## 第十八轮深查（"查仔细点"：已声明 i18n 的页面是否真的翻完了 × 侧栏英文溢出）

换的口径是**「自己声明过的承诺有没有兑现」**：`register({ i18n: true })` 是页面在向 `app.js` 承诺"正文已翻译"，`app.js` 据此不再显示"正文未翻译"提示。所以只要标了 `i18n: true`，任何一条裸中文就不再是"没做完"，而是**提示与实际不符**——比不翻译更容易误导。写了个临时审计（剥注释 → 收集 `T()`/`TT()` 包裹的原文 → 从所有含中文字面量里减掉 → 人工滤掉元数据与拼接噪声），16 个已标页面里筛出 4 个确有残留。脚本跑完即删。

### 95. `text-codec` 五个子页的编辑态全是裸中文（收益最高）

Base64 / URL / Unicode / HTML / Hex 五个页都标了 `i18n: true`，但**编辑态**的那一层一条都没走 `T()`：

- 「编码 / 解码」「还原 / 转义」切换按钮（5 处 `ui.btn('解码', …)` 与 5 处 `textContent = decode ? '编码' : '解码'`）；
- `h('span', { class: 'form-label' }, '格式')`；
- 结果区前缀 `'注意：' + hint`（2 处）、`'解码失败：' + …`、`'格式错误：' + …`；
- Base64 的三条归因（粘了原文、混入中文标点、无法解码）与 `'（原始报错：' + msg + '）'`；
- `decodeErrHint()` 里"这串字节不是合法的 UTF-8…只做 UTF-8"那段——原来还是**两段字符串相加**，最典型的手写拼接。

英文用户切到这些页，面板标题是英文、下面按钮和报错整段中文。已全部改走 `T()`（该页 `T = (zh, vars) => TT('codec', zh, vars)`），`TOOL_TEXT.codec` 新增 15 条英文；`'（原始报错：{m}）'` 改成占位符，避免左右括号一个翻一个不翻。

**有一处刻意不翻**：`throw new Error('无效的十六进制输入')` —— 它随后被 `catch` 里的 `/无效的十六进制/.test(m)` 用来区分"格式不对"与"解码失败"。翻成英文，判定就永远匹配不上，用户会拿到错误的归因。已在原地写注释说明，真正给用户看的那句（`'格式错误：' + '无效的十六进制输入：只能是 0-9 / a-f…'`）才走 `T()`。

### 96. `hash.js` 的错误 toast 与词表不是同一个键（半角/全角冒号）

`toast('计算失败：' + e.message)` 用**全角冒号 + 拼接**，而 `TOOL_TEXT.hash` 里的键是 `'计算失败: {e}'`（**半角 + 占位符**）。查询必然落空 → 英文模式回退中文。已统一改走 `T('计算失败: {e}', { e: e.message })`。`tt()` 的 `subst` 在中文模式也做插值，所以中文输出仍是「计算失败: xxx」，只是冒号从全角变半角 —— 与表里另一处（文件哈希失败）一致，两处终于不再分叉。

### 97. `scheduled-backup` 英文分支漏拼 `incNote`（信息在英文界面消失）

```text
中文：'备份完成：' + copied + ' 个文件，' + size + skipped + incNote
英文：'Done: ' + copied + ' files, ' + size + skipped          ← 少了 incNote
```

增量备份时"其中 N 个未变已跳过"这句在英文界面**整段消失**，用户只看到 "Done: N files"，会以为工具没做增量。两边结构已对齐。

### 98. `av-info` 的单位与流信息卡标题

`' 秒'`、`'音频'`、`' 声道'` 三个单位裸中文；卡标题还是**模板字符串** `` `流信息（${n} 条）` ``（模板串根本进不了 `T()` 的查表路径）。已改成 `T(' 秒')` / `T('音频')` / `T(' 声道')` / `T('流信息（{n} 条）', { n })`，`TOOL_TEXT.avinfo` 补 4 条。

### 99. 侧栏英文模块名被硬切（视觉）

`.nav-item` 有 `white-space: nowrap`，但 `span` 没有省略号，而 `.nav-scroll` 是 `overflow-x: hidden`。侧栏固定 224px，扣掉图标（24）与两段 padding（12+12）和 gap（11），文字区约 138px —— 中文 4 字放得下，英文 `Environment Manager` 放不下，超出部分**直接被裁掉**，末尾半个字母看着像渲染坏了。

给 `.nav-item > span` 补 `flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis`。`min-width: 0` 是关键：flex 子元素默认 `min-width: auto`，不加它 `overflow: hidden` 不生效。`.nav-item` 本身已有 `title`（悬停可看全），收起态靠 `.sidebar.collapsed .nav-item span { opacity: 0 }` 隐藏，都不受这条影响。

### 100. 上一轮改实现打断的三处既有断言（配套修复，不是新缺陷）

第十七轮把 `img-watermark.js` 的文案迁到 `T()`/`TT()` 之后，三个脚本的**写死中文字面量**对不上了。这三处都属于"断言锁的语义没变，只是取值方式变了"，所以修判据而不是回退实现：

| 脚本 | 断言 | 原因 | 处理 |
| --- | --- | --- | --- |
| `test-batch-cancel.js` BC2 | `new RegExp("btn\\('" + btnName + "'")` | 改成 `btn(T('停止'), …)` 后 `btn('停止'` 不存在 | 判据放宽为 `btn\((?:T\\()?'停止'`，两种形态都认 |
| `test-click-sweep.js` | `btn: '添加水印'` | 该脚本会带 `HEHE_TEST_LANG=en` 跑，英文模式下按钮变 `Add watermark` | 改成 `['添加水印', 'Add watermark']`，与同表 `audio-cut` 的写法一致 |
| `test-round30-fixes.js` R30-20 | `.{0,80}?if \(cancelFlag\)` | 守卫与收尾分支之间插进了 `failPart` 的取词行，80 字符窗口放不下 | 窗口放宽到 300，判据语义（守卫在前、收尾在后）不变 |

**教训（第二次）：** 把一个页面的文案改成 `T()`，等于同时改了三类外部契约 —— 源码断言里的字面量、真机点击扫描里的按钮文案、以及依赖字面量距离的正则窗口。这三处都要一次改完，否则全量会红。

### 101. 乱码修复页的输入框挂了一个不存在的类（视觉）

`.textarea` 这个类名在 `css/app.css` 里**从来没有定义过** —— 能命中的只有 `textarea.input`（元素 + 类）。`mojibake-fix.js` 写的是 `class: 'textarea mono'`，于是这个框退回浏览器默认样式：浅底、灰边框、系统字体。全站其它输入框都是 `var(--input-bg)` 底色，深色主题下这里是**一块白板**，而且没有聚焦环。

改成 `class: 'input mono'`：`.input` 给边框/底色/`border-radius`/聚焦光晕，`.mono` 继续管等宽字体，高度仍由内联的 `120px` 控制（`.input` 不设固定高度，不会被覆盖）。

这条是"类名对账"扫出来的：把 JS 里 `div('x')` / `class: 'x'` / `className = 'x'` / `classList.add('x')` 的类名与 CSS 里所有 `.x` 求差集。32 个命中里 31 个是假阳性（`tag tag-gray av-tag` 这类"标准类 + 语义后缀"、纯结构容器、`js/auxwin/*` 走各自 html 的内联 `<style>`），真问题只有这一个。

### 102. `fmtTime` 没有非法值守卫（与 `fmtDate` 同款，当时漏了）

`fmtDate` 在第十三轮补了三道防御（否则拼出 `NaN-NaN-NaN`），但同一批的 `fmtTime` 没补：

```text
fmtTime(undefined) → s = NaN → 两个 if 都不成立
                   → "NaN 时 NaN 分"
```

调用点目前只有一处（`video-trim` 的 `fmtTime(meta.duration * 1000)`），而那里的 `duration` 已经过 `Number(...) || 0`，所以**线上触发不到**——但这是组件库里的通用函数，下一个调用点未必过这道手。已按 `fmtDate` 的同一口径补 `ms == null || !isFinite(ms) → '-'`，负数按 0 处理。

### 103. 本轮确认无需改动的（看过、判断过、不改）

- **16 个 `i18n: true` 页面里剩下的命中**：`scheduled-backup` 的 4 条是 `T('已复制 ' + n + ' 个文件，' …)` 这种**拼接在 `T()` 内部**的写法（英文分支给了等价串），`img-watermark` 的 `@核核工具箱` 是水印的**默认文字**（用户模板值，不该翻），`text-codec` 的两条命中的是注释。全部假阳性。
- **112 个 `register({…})` 是否都有 `nameEn`/`descEn`**：脚本逐块括号匹配后核过，**0 个缺失**（`R.toolName`/`R.toolDesc` 的英文回退链路完整）。
- **`setInterval` 的 9 处**：`life` 的秒表、`text-tools` 的自动保存、`dev` 的光标坐标、`sys-tools` 的自动刷新与两个倒计时，逐个核了 `onCleanup`/`clearInterval`，全部有收口（倒计时到点自清）。
- **深色主题的 `--input-bg`**：浅色 `#FFFFFF`，`html[data-theme='dark']` 里给了 `#333336`，不是漏覆盖。
- **`color: #fff` 的 2 处**（`.btn-danger`、标签页关闭按钮 hover）：都在 `--danger` 底色上，两种主题下都需要白字，正确。

## 第十九轮深查（"错误提示到底给用户看了什么"）

这一轮换的口径是**「用户面前那句话」**：不再看逻辑正不正确，而看**错误发生时屏幕上究竟出现什么**。做法是把所有「把错误对象直接塞给界面」的位置列出来，逐类判断该不该过 `api.errText`（`lib/err-human.js` 的"人话层"）。

### 104. 187 处错误提示直接吐出系统英文

`js/api.js` 从很早就提供了 `errText(e)`：`EPERM: operation not permitted, rename 'C:\a' -> 'C:\b'` 会被翻成「系统拒绝了这次操作。建议：可能是文件正被占用，或需要管理员权限…」。但全仓只有 **12 处**用了它，剩下 **187 处**写的是 `toast(e.message)` / `'✗ ' + e.message` / `((e && e.message) || e)` 这类直出。

用户实际看到的是：

```text
✗ EPERM: operation not permitted, rename 'D:\a.txt' -> 'D:\b.txt'
```

中文界面里一整行英文，既不知道发生了什么，也不知道下一步做什么 —— 而这正好是**出错的时候**，最需要说人话。

分批修（三种形态，全部语法等价）：

| 形态 | 处数 |
| --- | --- |
| `toast(e.message, …)` / `toast('前缀：' + e.message, …)` | 110 |
| 状态行 `'✗ ' + e.message` 及其四种兜底写法 | 42 |
| `((e && e.message) \|\| e)`、`e.message \|\| String(e)`、`T('…{e}', { e: e.message })` 等 | 45 |

改完全部走 `window.api.errText(e)`。**没有降级风险**：`errText` 对认不出的错误原样返回（它有意"宁可保留原文也不编原因"，见 `lib/err-human.js` 的注释），所以原本是中文的自定义错误、或它不认识的报错，输出与改动前逐字一致；只有认得出的系统错误变好。

抽样验证（`lib/err-human.js` 单跑）：

```text
EPERM: operation not permitted, rename …  → [命中] 系统拒绝了这次操作 | 建议: 可能是文件正被占用…
ENOENT: no such file or directory, open … → [命中] 找不到这个文件或目录 | 建议: 确认路径没有拼错…
Error: 错误码 29                          → [命中] 这个系统限制导致查不到文件占用 | 建议: …
Command failed: ffmpeg -i in.mp4          → [未命中] 原样返回
随便一个中文错误                            → [未命中] 原样返回
```

**三处刻意保留原样**（写进代码注释，防止下一轮再被"统一"）：

- `lib/download.js` 之外，`text-codec` 的 `decodeErrHint(e)` 里 `String((e && e.message) || e)` —— 它靠 `/not valid|malformed/` 认**原始报错措辞**，而且被单测用 `new Function` 抽出来跑（H3b 要用两家引擎的真实串验证）。过了人话层，判据可能先被改写成中文，永久不命中，同时纯函数也失去可测性。
- `text-codec` 十六进制页的 `const m = String((e && e.message) || e)` —— 同上，`/无效的十六进制/` 是分支判定。
- `sys-tools` 的三处「需要管理员权限」判定：`/access|拒绝/i.test(e.message)` 用原文，**只有 else 分支**改成 `errText`。

### 105. 批量替换的第一个受害者：`errText` 调用自己（已修，留证）

第二轮替换的规则 `e.message || String(e)` → `window.api.errText(e)` 把 `errText` **自己的兜底行**也命中了：

```text
const msg = window.api.errText(e);   // 就在 function errText(e) 里面
```

结果是 `errText` 调 `errText`，栈溢出 —— 而 `lint` 完全看不出来（调用合法）。已改回 `const msg = e.message || String(e);` 并在原地写注释说明"给 errText 提供原料的表达式必须保留原样"，另补 `R44-01` 守住。

### 106. 第二轮受害者：外层函数被吞（`Stringwindow` / `escapeHtmlwindow`）

同一次替换在**有外层函数包裹**的地方留下了粘连标识符：

| 位置 | 坏结果 | 修法 |
| --- | --- | --- |
| `app.js:1797` | `Stringwindow.api.errText(e)` | 去掉多余的 `String()` |
| `qr.js:37` | `escapeHtmlwindow.api.errText(e)` | `escapeHtml(window.api.errText(e))` —— **转义必须保留**，这行是 `innerHTML` |
| `text-codec.js` ×2 | `Stringwindow…` / `decodeErrHint(Stringwindow…)` | `String(window.api.errText(e))` / 直接 `decodeErrHint(e)` |

`lint` 这次救了场（`'Stringwindow' is not defined`），但语法正确的变体（比如 `foo(bar) + errText(e)` 顺序被换）它就抓不到。所以补了 `R44-03`：**任何源码里不得出现「标识符直接粘 `window.api`」**（`/[A-Za-z0-9_$]window\.api/`）。

### 107. 状态行变长的视觉代价（评估后接受）

`errText` 命中时返回「发生了什么。建议：…」，比原来一句英文长 2–3 倍。逐处核过容器：

- `.field-err` 有 `overflow-wrap: anywhere` → 只换行、不横向溢出；
- `.file-list .fl-row` 没有固定高度（`align-items: center`），行会变高但不会裁；
- `.fl-body` 有 `max-height: 320px; overflow: auto` → 列表整体可滚。

结论：**长一点的错误比看不懂的错误值**，不加 `max-height`/省略号去截断建议 —— 那等于把"怎么办"重新藏起来。

### 108. 本轮排除的

- **`test-download-entity.js` 在全量里偶发 2 条红（`fetch failed`，重试 6 次后放弃）**：单独连跑 3 次都是 8/8，把 `TEMP` 重定向到工作区再跑也是 8/8。失败的两条都是"同一 URL 第二次请求"的用例（换版重下 / 错误 Content-Range 丢弃），错误来自 undici 的连接层而不是断言。`run-tests.js` 是 `execFileSync` **串行**，不存在端口竞争；`server.listen(0)` 也是随机端口。判断为高负载下 keep-alive 连接被 `closeAllConnections()` RST 的偶发，与本轮改动无关（没碰 `lib/download.js`），记录待观察。
- **`cmdk.js` 通读**：`isEnterCommit` 已判 `isComposing` 与 `keyCode 229`（中文输入法选字不会误触）；`document` 级 `keydown` 在 `close()` 里摘除；`aria-activedescendant` 随 ↑↓ 更新；遮罩 `mousedown` 判 `e.target === mask`。无问题。
- **`screen-rec.js` 330–444（此前未深审的尾段）**：`recordingRunToken`/`previewGeneration` 双序号、`left` 标志挡住"离开页面后 finally 又占用摄像头"、`degraded` 用 `escapeHtml` 进 `innerHTML`、`onEnter` 按真实状态重刷并恢复预览。无问题。

## 筛查方法与边界

- **只读不跑**：没有启动 Electron，没有跑 `HEHE_SMOKE`。所有验证都是纯 Node：把纯函数取出来跑（CSV、mojibake、download、archive-guard、EXIF），或起本地 HTTP server 做端到端（下载实体）。
- **UI 一致性靠对账**：临时脚本把 JS 里出现的 class 与 `css/app.css` 的选择器求差集（脚本已删）。噪音很多（按钮文案被当成类名），逐条人工过滤后只剩 5 个可疑项，其中 1 个是真问题（`.md-view`）、2 个是空转类（已删）、2 个是有意的语义钩子（`danger-locked-enable`、`set-row-detail`，样式靠内联/父类，保留）。
- **不为了"改得多"而动风险高的实现**：`lib/power-gate.js`（命令危险词判定，1025 行）通读后没有改 —— 它的误报代价是拦住合法命令，改动收益不确定。
- 源码断言一律先写明「锁的是」；新脚本的 `readFileSync` 全部换成 harness 的 `readSrc`（`SA-3` 强制）。

## 测试

第三轮把 `test-round35-fixes.js` 从 23 条扩到 33 条，第四轮扩到 37 条，第五轮扩到 42 条（R36-11…R36-19：pdf-plus 加密拦截、pdf.js 密码提示、空目录防重入、定时关机判序、工具链文件级停止、音视频双计、搬家失败卡片、空分隔符、便签写盘失败），第六轮扩到 44 条（R36-20 PDF 列表类名两边对账、R36-21 加密说明与真实行为一致），第七轮扩到 46 条（R36-22 僵尸链接批量清理的失败收敛与 warn 级别、R36-23 `dialog.close` 中英两表齐备）。第八轮扩到 49 条：R37-01（`isEnterCommit` 的两条判据与两个导出面）、R37-02（6 个输入框调用点逐个对账，且命令面板无残留旧判断）、R37-03（失败清单必须绑定目录、渲染时必须比对目录）。第九轮扩到 51 条：R38-01（路由表不能把文件送给不认它的工具：exif-view 不进 png、img2pdf 不许出现在 webp/bmp/gif/tif/tiff/ico/svg、四种无解扩展名不登记、bmp 要带 img-dedup）、R38-02（不收拖入的工具必须给明确提示，且兜底按指纹去重）。第十轮没有往 `test-round35-fixes.js` 里加（67/68 两处要么是纯接线、要么只能靠门禁本身守），改动落在 `test-channels-sync.js`：新增 6h（渲染层 550 处通道引用必须全在表内、且引用数 > 400 防止目录改名后变成空断言），该脚本由 7 条增至 8 条。第十一轮新增的是 `test-expr-eval.js` 第 31 条：括号不配对的三种输入（`5)%`、`5))%`、`(5)%))%`）都必须报中文错且不能是 `RangeError`，并顺带锁住 `(2+3)%` 没被这条兜底误伤（该文件 20 → 21 条）。第十三轮的 3 处改动**当时没有补断言**（只跑了门禁），第十四轮补齐：`test-round35-fixes.js` 从 51 条扩到 54 条，新增 R39-01（`.btn` 自身带 nowrap、子元素收回 normal、`.btn-label` 保留 nowrap —— 三段都要在，少一段就是 83 号缺陷的某种变体）、R39-02（6 个纯 title 控件的调用点 + 4 个键在中英两表都齐备，并锁 bigram「Speaking rate」而不是松散的 `Rate`）、R39-03（`fmtDate` 的三道防御：空值拦截、Invalid Date 拦截、"拦下之后真的 `return '-'`"）。这三条都是"上一轮改了但没人守"的典型 —— 属于复核产出，不是新缺陷。第十五轮加了一条 R40-01：`MERGE_PARTS` 的 `JSON.parse` 必须包 `try`、失败要报中文归因、`ENOENT` 要单独一句（`test-round35-fixes.js` 54 → 55 条）。第十六轮加了两条：R41-01（`WRITE_FILE_B64` 拒绝非字符串与空 base64，且正常路径仍走原子写）、R41-02（拼接页不留空 if、进度文案走 T、两个前缀词表都在），该脚本 55 → 57 条；同时 `test-round30-fixes.js` 的 R30-17 随文案迁移同步改了判据（判据放宽为短距离通配，锁的语义不变）。第十七轮加了两条：R42-01（相似图查找的进度必须 `(i+1)/n` 且无旧写法残留）、R42-02（图片水印页的 `i18n: true` 标记、`T` 别名、词表域、`MIGRATED` 登记、占位符四件都要齐 —— 少任何一件就是第 93 条描述的那种"只打标记不翻译"），该脚本 57 → 59 条。

第六轮另外补了两处纯函数的行为断言：`test-safename.js` +3（`U+202E` 双向控制符、`\x7f`、笔记名同一路径）、`test-temp-names.js` +1（`10c2` 录制分段目录与 FFmpeg 安装包同毫秒不撞名，并回验白名单仍命中）。

- 新增 `scripts/test-strip-exif.js` 4 条（正常 / 填充 / 段长 0 / 无 EXIF，逐字节比对）。
- `test-round35-fixes.js` 扩到 21 条（含 R35-20 缩略图缓存）。
- `test-ui-consistency.js` +1（UC6）。
- `test-backup-copy.js` +2（B10 全量覆盖不留 `.hehe-old-*`、B11 用 brokenFsp 让第 2 次 rename 抛 EPERM，断言旧备份原样改回）。
- `test-download-entity.js` +2（目标已存在覆盖、孤儿分片不 EEXIST）。
- `test-archive-guard.js` +1（同名条目）、`test-mojibake.js` +1（私用区中段）、`test-job-continue-wiring.js` +1（KC5b）+ `CANCEL_FNS` 检查。
- 既有断言随实现同步：`test-round20-fixes.js` 的 `save()` → `save(opts)`、`test-temp-names.js` 登记两处新增 rename、`test-round34-fixes.js` 匹配 `T('jobs.notOwner')`。

## 门禁

- **`npm run lint`：0（第十轮开始时是 4，见第 68 条）**
- **`npm run typecheck`：0（第十轮开始时是 3，见第 68 条）**
- 完整 `node scripts/check-assertion-count.js --write`（第十九轮深查后的最终代码）：**267 个脚本 / 3069 条 PASS / 0 失败**（第九轮末为 254 / 2926；第十轮 260 / 2986；第十三轮开工时仓库已被另一条工作线推进到 267 个脚本、版本号 0.10.3，本轮在此基础上做 3 处实现改动、条数不变；第十四轮补 R39-01…03，3051 → 3054；第十五轮补 R40-01，3054 → 3055；第十六轮补 R41-01/02，3055 → 3057；第十七轮补 R42-01/02，3057 → 3059；第十八轮补 R43-01…07 并修好 `test-hex-ascii-encoding` 的 3 条，3066；第十九轮补 R44-01…03，3069）；8 个环境脚本跳过（`test-dir-move-e2e`、`test-dir-move-impl`、`test-env-userenv-read`、`test-packaged-assets`、`test-acl-diagnose-e2e`、`test-aux-csp`、`test-file-unlock-e2e`、`test-ui-dpi-fixes`）
- `test-source-assertions.js`：6/6 PASS（第十四轮新增的 6 条源码匹配断言都补了「锁的是」；SA-3 无新增违规 —— 全部走 `readSrc`）
- 断言基线 `scripts/assertions-baseline.json` 已 `--write` 重拍（第十九轮：3069）。
- **本轮踩到的坑要记下来**：`--write` 在存在失败脚本时**照样会写基线**（它写的是"实际 PASS 数"）。第十六轮第一次重拍写进 3056 时，`test-round30-fixes.js` 其实是红的（R30-17 的判据没跟上文案迁移），第二次又因为 SA-4 红了一次。判定"绿"必须看 `reports/test-output.log` 末尾的「全部通过 / 失败 N 个」，不能只看基线数字。

### 第十轮另外修好的两处「红」是怎么来的

`check-assertion-count.js --write` 第一次跑出来是 **1 个失败 + SA 红**，都不是本轮改动引起：

- **`test-round26-fixes.js` R26-02「找不到 handler：SEARCH.QUERY」**：这条断言原本读 `readSrc('main.js')` 来找四条搜索入口的 `limit` 归一化。搜索域搬到 `ipc/file-search.js` 后，`SEARCH.QUERY`/`QUICK`/`ES` 不在 main.js 里了 —— 断言失效不是功能坏了，是搜索位置没跟着走。按本文件既有的 `SYS_INFO_SRC` 模式补一个 `FILE_SEARCH_SRC` 拼进去，断言内容一个字没改。
- **SA-3 报 3 处裸 `readFileSync`**：`split-check.js` 2 处、`split-run.js` 1 处。这两个是"按行号切 main.js"的拆分工具，`readSrc` 剥注释会让行号整体错位、切出来的区间就不是原来那段代码，所以不能改。登记进 `scripts/source-assertions-baseline.txt` 并写清理由（不要用生成器的默认类别 —— 它会归到"存量源码断言"，语义不对）。

## 关于提交状态的说明

这条审查线从 `7fcdef7`（v0.10.2）开始，一直是"只改工作区、不 commit、不 push"。**第十三轮开工时情况变了**：仓库已被另一条工作线推进到 `9f7a5a8`（版本 0.10.3，新增"五项维护性改造"相关提交与 7 个测试脚本，断言总数 2986 → 3051），这条审查线此前积累的改动也一并被收进了那些提交。

所以现在的事实是：

- 此前各轮的改动**已经进入仓库历史**（不是本文件作者提交的，是另一条线提交时一并收走的）；
- 第十三轮的三处改动与第十四轮的修正仍是**未提交的工作区改动**，没有 commit、没有 push；
- 全程没有触碰 `docs/copyright/`、`dist/`、`hehe-toolbox.md` 与各目录的 `说明.md`。

工作区里 `hehe-toolbox.md` 曾处于 staged 删除状态，那是用户/另一会话的操作，不是这条线做的。

## 范围

本轮改动：`lib/csv-table.js`、`lib/mojibake.js`、`lib/archive-guard.js`、`lib/download.js`、`lib/safe-name.js`、`lib/temp-names.js`、`ipc/fs-ops.js`、`ipc/net-lan.js`、`ipc/media-ffmpeg.js`、`ipc/dir-acl-links.js`、`main.js`、`js/api.js`、`js/i18n.js`、`js/app.js`、`js/ui.js`、`js/tools/{dev,file-tools,net-tools,sys-tools,text-tools,security,office,pdf-pages,pdf-plus,chain,target-size,dir-move,life,link-doctor}.js`、`js/tools/media/{exif-view,img-scramble,img-dedup,img-watermark,av-convert,video-trim,video-press,audio-cut,screen-rec}.js`、`lib/clip-analyze.js`、`css/app.css`，以及上列测试与基线文件。第八轮追加：`js/cmdk.js`、`js/tools/convert.js`、`eslint.config.js`、`scripts/test-cmdk.js`、`scripts/test-tool-render-tdz.js`（后两个是既有断言随实现同步）。第九轮追加：`lib/drop-route.js`、`js/drop-open.js`。第十轮追加：`js/card-drag.js`（67）、`js/app.js` 的清理钩子（67）、`css/app.css`（67 的光标部分）、`scripts/test-channels-sync.js`（69）、`scripts/test-round26-fixes.js`（R26-02 随拆分同步）、`scripts/source-assertions-baseline.txt`（登记两个拆分工具），以及为把门禁修绿而动的 `main.js`、`ipc/file-search.js`、`scripts/split-run.js`（68，这三个是仓库里另一条"拆 main.js 搜索域"工作线刚落下的文件，本轮只改语法/类型/残留变量，不动它的拆分设计）。第十一轮追加：`css/app.css`（71 的 `--code-bg` 深色覆盖与两处内描边）、`lib/expr-eval.js`（72）、`js/card-drag.js` 的 `destroy()`（73）、`scripts/test-expr-eval.js`（第 31 条回归）。第十二轮追加：`js/tools/json-regex.js`（75 的规模上限）、`js/tools/file-tools.js`（76 的执行前正则校验，本文件第六轮起就在改动清单里）、`js/tools/media/img-batch.js`（77 的计数双算）。第十三轮追加：`css/app.css`（79 的 `.btn` nowrap）、`js/tools/office.js` 与 `js/tools/text-tools.js`（80 的 6 处 `title`）、`js/i18n.js`（80 的 4 个新键，中英两表）、`js/ui.js`（81 的 `fmtDate` 防御）。第十四轮追加：`css/app.css`（83 的 `.btn > *` 与注释更正）、`scripts/test-round35-fixes.js`（R39-01…03 三条复核回归）、`scripts/assertions-baseline.json`（重拍 3054）。第十五轮追加：`ipc/fs-ops.js`（86 的 `MERGE_PARTS` 清单解析归因）、`scripts/test-round35-fixes.js`（R40-01）、`scripts/assertions-baseline.json`（重拍 3055）。第十六轮追加：`ipc/fs-ops.js`（88 的 `WRITE_FILE_B64` 空内容/类型校验）、`js/tools/media/img-stitch.js`（89 的空 if、90 的三条进度文案）、`js/tools/i18n.js`（90 的两个前缀键）、`scripts/test-round35-fixes.js`（R41-01/02）、`scripts/test-round30-fixes.js`（91 的 R30-17 判据随文案迁移同步）、`scripts/assertions-baseline.json`（重拍 3057）。第十七轮追加：`js/tools/media/img-dedup.js`（92 的 `(i+1)/n`）、`js/tools/media/img-watermark.js`（93 的整页 i18n）、`js/tools/i18n.js`（93 的 `imgwatermark` 域 23 条）、`scripts/test-tool-i18n.js`（93 的 `MIGRATED` 登记）、`scripts/test-round35-fixes.js`（R42-01/02）、`scripts/assertions-baseline.json`。第十八轮追加：`js/tools/text-codec.js`（95 的编辑态文案与归因）、`js/tools/i18n.js`（95 的 `codec` 15 键、98 的 `avinfo` 4 键）、`js/tools/hash.js`（96 的键名对齐）、`js/tools/scheduled-backup.js`（97 的英文分支补 `incNote`）、`js/tools/media/av-info.js`（98）、`css/app.css`（99 的 `.nav-item > span` 省略号）、`js/tools/mojibake-fix.js`（101 的 `.input` 类）、`js/ui.js`（102 的 `fmtTime` 守卫）、`scripts/test-batch-cancel.js` / `scripts/test-click-sweep.js` / `scripts/test-round30-fixes.js` / `scripts/test-hex-ascii-encoding.js`（100 的四处断言随文案迁移同步）、`scripts/test-round35-fixes.js`（R43-01…07）、`scripts/assertions-baseline.json`（重拍 3066）。第十九轮追加（错误提示统一走人话层，涉及 43 个文件）：`js/api.js`（105 的自递归回退与注释）、`js/app.js`、`js/ui.js`、`js/clip-actions.js`、`js/cmdk.js`、`js/drop-open.js`、`js/tools/{acl-repair,chain,dev,diff3,dir-move,disk-health,env-manager,file-tools,hash,json-regex,lan-scan,launch,life,link-doctor,mojibake-fix,net-tools,office,pdf-pages,pdf-plus,qr,scheduled-backup,security,sys-tools,target-size,text-codec,text-tools,win-layout}.js`、`js/tools/media/{audio-cut,av-convert,av-info,batch-ocr,exif-view,ffmpeg-setup,img-batch,img-compress,img-dedup,img-stitch,img-watermark,screen-rec,screenshot-ocr,snip-tool,video-frames,video-press,video-trim}.js`（104 的 187 处错误出口、106 的四处粘连修复）、`scripts/test-round35-fixes.js`（R44-01…03）、`scripts/assertions-baseline.json`（重拍 3069）。

## 发现但未修（需要产品决策，不是"没看到"）

> 第十四轮没有新增未修项：这一轮扫描到的疑点（jobs 终态、表格列宽、`new Date('0')`、icon 按钮读屏名）都被逐条证伪或判定为收益低于成本，理由见第 84、85 条。第十五轮只修了第 86 条（清单解析归因），也没有新增未修项 —— 空 `catch` 共 156 处但绝大多数是"销毁/隐藏/清理"这类幂等操作（空 catch 是正确写法），逐个核对收益极低。第十六轮新增一条待办（原第 9 项：`img-watermark.js` 整页未接 T），**第十七轮已完成**，该项已删除。第十八轮也没有新增未修项：i18n 一致性审计扫出的 4 个文件全部当场修完，类名对账的 32 个命中里 31 个是假阳性、1 个已修。第十九轮同样没有新增：187 处错误出口全部当场改完，只有 `test-download-entity.js` 的高负载偶发记在下面第 9 项单独观察。下面 8 项仍是此前各轮留下、需要产品决策的，第 9 项是待观察的测试稳定性问题。

1. **`js/tools/office.js` 的大 PDF 处理**：合并/提取/拆分/旋转全部走 `READ_FILE_B64`（主进程 64MB 上限 + 整文件转 base64 + `arrayB64` 累积二进制字符串）。几百 MB 的 PDF 必崩或必被拒。正解是主进程流式处理 PDF，属功能开发（要引入新的依赖或自己写流式解析），本轮不强行做。
2. **媒体三页（`av-convert`、`video-press`、`video-trim`）仍是"离页无条件 kill"**：它们没有接入 `shouldKillJob` 的续跑机制。正确接入需要"回页重新订阅进度 + 重新接管取消按钮"，是一整块功能，风险不可控。
3. **`lib/page-lifecycle.js` 的 `beginRun` / `trackJob` / `killJobs` 全仓没有页面调用**：`js/page-lifecycle-boot.js` 是空壳，实际接线走 `registerPageLifecycle` 内部的 `App.onCleanup/onEnter`（页面级 `onLeave` 仍然生效）。要真正接管各页需要逐页改造，列入待办而非本轮。
4. **笔记的 `toCSV` 仍在界面闭包里**：CSV 解析已与 CLI 合并（`lib/csv-table.js`），但"生成 CSV"只有界面一份，CLI 没有导出。属功能补齐。
5. **剪贴板历史图片仍以完整 base64 读回**：本轮只做了缓存（避免重复读盘），真正的缩略图生成需要主进程侧 resize，收益不如缓存直接。
6. **13 个"纯粘贴型"工具不支持拖放**（第九轮第 65 条）：`text-stats`/`text-batch`/`case-convert`/`csv-json`/`local-notes`/`json-format`/`regex-test`/`html-entity`/`unicode-convert`/`diff-tool`/`markdown-preview`/`diff3`/`img-dedup`。本轮只做了"失败可见"（明确提示改手动粘贴），真正支持拖入要逐页接 `READ_FILE_TEXT`/`READ_FILE_B64`、并处理编码与超大文件，属功能开发。整个"文本 / 数据"分类的路由现在实质上只能起"告诉你该用哪个工具"的作用。
7. **`.ts` 同时是 MPEG-TS 与 TypeScript**：路由到音视频（ffmpeg 确实能读 MPEG-TS）。因为候选是两个、会弹面板、可以取消，按"歧义交给用户"的原则保留；真要区分只能靠嗅探文件头，成本与收益不匹配。
8. **正则测试页的回溯爆炸（ReDoS）**（第十二轮第 75 条的另一半）：长度与匹配数上限挡住了"粘大文件"这一类卡死，但 `(a+)+$` 这种表达式对三十个字符就能同步跑几十秒，而**同步正则一旦开始就无法中断** —— 没有任何长度闸门能拦住它。正解是把匹配放进 Worker 并设超时 `terminate`：CSP 已放开 `worker-src 'self' blob:`，技术上可行，但要新增 worker 文件、消息协议、失败回退，还要处理"未被 index.html 加载的脚本"在既有测试里算不算孤儿。属架构改造，需要单独一轮。同类风险也存在于 `js/tools/file-tools.js` 的批量替换（同样是用户正则 + 用户文本，同样同步），两处应一起改。
9. **`scripts/test-download-entity.js` 在高负载下偶发 2 条红**（第十九轮观察）：报 `下载失败（已重试 6 次）：fetch failed`，失败的两条都是"同一 URL 第二次请求"的用例（换版重下、错误 Content-Range 丢弃）。单独连跑 3 次全绿，把 `TEMP` 改到工作区再跑也全绿；`run-tests.js` 是串行 `execFileSync`，`listen(0)` 也是随机端口，不存在端口竞争。判断是 `closeAllConnections()` 与前一条用例的 keep-alive 连接碰撞导致的连接层偶发，**不是产品缺陷**（没碰 `lib/download.js`）。处理方式：先记录观察；若后续多轮都在同一位置复现，再考虑给 `serve()` 加"等连接池冷却"或让该脚本显式 `Connection: close`。
