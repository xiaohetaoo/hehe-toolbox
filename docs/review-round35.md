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

## 第二十轮深查（口径：主进程被用户输入卡死的路径）

这一轮不看渲染层，专门看「哪些用户输入会被送进主进程同步执行」。主进程卡死和渲染层卡死不是一个量级：渲染层卡了还能关窗口，主进程卡了所有窗口一起冻结，"停止"按钮也点不动。

### 109. 内容搜索的正则跑在主进程上（ReDoS 冻住整个应用）

`main.js` 的 `content:search` 里原来是 `re.test(lines[ln])` 逐行跑，正则来自用户在「文件内容搜索」页输入的表达式。`(a+)+$` 这类表达式对 30 个字符就要几十秒，而**同步正则一旦开始无法中断**。20MB 的文件大小闸门对此毫无作用（30 个字符就够）。

改成：正则模式交给 `lib/regex-worker`（`worker_threads` + 超时 `terminate`，与「正则测试」页同一份实现，单超时 3s）；纯文本模式仍是转义后的字面量匹配，不会回溯，留在原地。同时把「匹配偏移 → 行号/行文本」抽成 `lib/search-lines.js` 纯函数（`hitsByLine`），因为这段映射的错误形态全是"看起来对但差一点"：行号差一行、同一行重复十条、CRLF 残留 `\r`、超长行灌满表格 —— 没有异常可抓，只能靠单测钉住（`scripts/test-search-lines.js` 9 条，含与 `RegexWorker` 的中文偏移联调）。

顺带：`walkDir` 已经把 `size` 交给了回调，原来这里又 `stat` 了一次 —— 每个文件两次系统调用，现在直接用 `item.size`。

### 110. 正则"全都超时"时会伪装成"搜不到"

新增的 worker 路径里，如果每一条正则都超时（典型的灾难性回溯），命中数会是 0，界面显示「完成：命中 0 行」—— 用户会以为文件里没有这个词，而真相是表达式根本跑不完。已改为：`slowFiles > 0 && matched === 0` 时在 `done` 消息里带 `error`（"正则在这批文件里都超时了（N 个），很可能是灾难性回溯，请简化表达式"），界面按错误色显示。

### 111. 「请选择」与「请先选择」是同一句话的两种写法

同类前置条件提示，`file-tools.js` 内部就同时存在「请先选择文件」（一处在解密）和「请选择文件」（三处在分片合并/解压/压缩）。9 处「请选择 X」统一成「请先选择 X」（"先"才说明这是操作前置条件）。属于措辞一致性，不改语义、不影响测试。

### 112. 本轮排除的

- **`content:search` 一度被我判成"没有 handler"**：`grep CONTENT.SEARCH` 只扫了 `ipc/` 和 `lib/`，实现其实在 `main.js:2246`。教训写在这里：`main.js` 仍是最大的 handler 注册处，任何"通道没注册"的结论都必须包含它。`test-channels-sync.js` 的 6c 正是靠 `readMain()`（main.js + ipc/*）才没漏 —— 这条断言是有效的，不是摆设。
- **`file-tools.js` 批量重命名的正则**：同样有用户正则，但作用对象是**文件名**（几十字符），且失败只影响一个新名字；加上重命名前有 `new RegExp` 语法预检，收益远低于改造成本，暂不动。
- **`ipc/fs-ops.js` 的批量失败语义**：`DELETE_EMPTY` / `CLEAN_JUNK` 都是 `{ cleaned, errors: [] }` 逐条回报，`COPY_TREE` 单文件失败即整体失败并回滚旧目录。都是"宁可报失败也不报半成功"，无需改。

### 113. 卡片拖拽的"落位动画"从来没播过一次

`js/card-drag.js` 的 `onPointerUp` 里注释写着"从松手处滑到最终格位（短促，不拖沓）"，代码是：

```
el.style.transition = 'none';
el.style.transform  = 'translate(...)';
el.style.transform  = '';        // 同一帧，与上一行合并
el.style.transition = '';
```

浏览器把同帧内的两次 `transform` 赋值合并成最后一次（空串），起始位移根本没落地，过渡也就无从谈起 —— 松手瞬间跳位。同一文件里的 `flip()` 写对了（中间有 `void el.offsetWidth` 强制读布局），落位这块漏了。偏移量里还留着 `- w/2 + w/2`（自己抵消），垂直方向干脆没算。

改成与 `flip()` 一致的三步：落到起始位移 → `void el.offsetWidth` → 清空交给 transition；偏移按"卡片中心对齐松手点"算（与拖拽期间的 `positionGhost` 同一口径），x/y 都算。顺带修了触发条件：`pointercancel`（触屏被系统手势接管）不带坐标，原来会用 `undefined` 算出 `NaNpx` 直接失效，现在退回"最后一次移动位置"。`transitionend` 清理内联 transition 时按 `propertyName === 'transform'` 过滤 —— 移除 `tool-card-dragging` 引起的 `box-shadow` 过渡会抢先触发。

### 114. netstat 解析里 `Number('')` 是 0，会造出 pid=0 的假连接

`lib/net-parse.js` 里 `pid = cols[3] || ''` 之后直接 `Number(pid)`，空串得到 0，而 `Number.isInteger(0)` 为真 —— 一行被截断（少一列）的 netstat 输出就会产出一条 `pid: 0` 的连接记录。pid 0 在 Windows 上是「系统空闲进程」，它不可能有网络连接。改成先用 `/^\d+$/` 挡掉空串与非数字，再转数字并 `Number.isSafeInteger` 复核。

### 115. 本轮排除的

- **`ipc/update.js`（617 行，逐段通读）**：SHA256 在校验后与替换后各查一次、`target` 只认打包器注入与 `app.getPath('exe')`、`target.bak.<时间戳>` 多份备份、替换失败自动回滚、`updateApplying` 单飞、`app.exit` 前手动清崩溃标记、PS 脚本强制 BOM、powershell.exe 走绝对路径并等 `spawn` —— 没有找到可改的点。`pruneExeBackups` 按文件名字典序留最新 3 份也正确。
- **`lib/time-stamp.js` / `lib/path-text.js`**：`localStampDashMs` 的两次 `replace('_','-')` 是链式单次替换，正确；`dirname` 对 `C:`、`C:\`、UNC 根、`/foo` 的处理与 Windows 语义一致。无问题。
- **窄窗布局**：`@media` 四档（860/820/760/680）+ `form-row` 的 `flex-wrap` 与子项 `min-width: 0` 已覆盖主窗最小的 636px 内容区；`.wl-layouts` 在 900px 以下转 3 列。没有发现塌陷或横向溢出，不做改动。

### 116. 截图窗 resize 只重绘、不重设位图 —— 窗口一变画面就变形

`js/auxwin/snip-2.js` 里 `canvas.width/height` 只在初始化时按 `innerWidth × DPR` 设一次，而 `snip.html` 的 `canvas { width:100%; height:100% }` 是跟着窗口走的。于是窗口尺寸一变（DPI 变化、窗口被拖到缩放比例不同的显示器都会触发 `resize`），浏览器把**旧位图拉伸**铺满新尺寸：画面各向异性变形，而且鼠标坐标与画布坐标不再对应 —— 框选出来的位置整片偏移。

顺带一个更隐蔽的：`DPR` 原来是 `const`，`devicePixelRatio` 变了也读不到新值。改成 `let` + `sizeCanvas()`，`resize` 里重读 DPR、重设位图（尺寸没变时不赋值，因为给 `canvas.width` 赋值会清空位图并重置上下文状态），再 `render()`。

### 117. 画布上点一下不拖，会留下一个 0×0 的图形

`onPointerUp` 的判定是一串靠运算符优先级黏在一起的条件：

```
drawing.type !== 'text' && !drawing.pts || (pts && pts.length>1) || (!pts && 位移>3)
```

头一段对矩形/箭头**恒为真**（它们本来就没有 `pts` 字段），所以"点一下不拖"也会 push 一个零尺寸图形：输出图上多一个方点，撤销栈也多一条空记录。按类型拆开写：`text` 交给文字输入的提交处理；`pen/mosaic` 有一个采样点就留（点一下就是一点）；`rect/arrow` 要位移超过 3px。

### 118. 本轮排除的

- **`ipc/update.js`**：见第 115 条，无改动。
- **`window keydown` 里的 `finish(sel ? 'cancel' : 'cancel')`**：三元两边相同，属可读性问题，顺手改成 `finish('cancel')` —— 不是缺陷，记在这里免得下一轮当新发现。
- **`snip.html` 的 `#stage { position: fixed; inset: 0 }`**：铺满全窗，`mouseup` 绑在 stage 上不会漏（指针无法在 stage 外释放）。不改。

### 119. 第十九轮那批 `errText` 替换的漏网形态（约 30 处）

第十九轮把 187 处错误出口改成 `window.api.errText(e)`，但只覆盖了三种书面形态：`toast(e.message)`、`'✗ ' + e.message`、`((e && e.message) || e)`。实际仓库里还有十来种"看起来不像同一个东西"的写法，全都把系统的英文原文直出给用户：

- `js/ui.js` 的 `copyText`：`TT('复制失败：') + e.message`（复制被剪贴板占用时用户看到的是英文）。
- `js/app.js` 两处 `placeholder('alert', T('tool.renderFail'), e.message)` —— 工具页渲染崩了，弹窗里是 `Cannot read properties of undefined`。
- `js/drop-open.js` 的 `'打开失败：' + (err && err.message || err)`。
- `js/tools/env-manager.js` 的 `div('empty-tip', T('读取失败：') + e.message)`。
- `js/tools/file-tools.js` 五处：批量重命名的两条失败清单（`err: e.message`、`err: e.message + '；且无法还原原名：' + ((e2 && e2.message) || e2)`、`err: e.message`）、重命名恢复的 `err`、解压/合并/图片处理三处 `<span class="status-err">✗ ${escapeHtml(e.message)}</span>`、`OPEN_PATH` 的 `toast(e2.message)`、以及 `toast((e && e.message) || String(e))`。
- 其余工具页同形态：`net-tools`、`office`、`sys-tools`、`target-size`、`text-tools`、`hash`、`life`、`file-unlock`、`convert`、`av-convert`、`av-info`、`exif-view`、`ffmpeg-setup`、`img-batch`、`img-compress`、`img-scramble`、`img-watermark` 共 21 处 + 上列文件 9 处。

统一后的收益不只是文案：`errText()` 会把 `EPERM`/`EBUSY`/`ENOENT`/错误码 29 这类命中翻译成"文件被占用，关掉占用的程序再试"并附建议，之前这些路径给的是 `Error: EPERM: operation not permitted, rename ...`。

**刻意不改的四处**（改了会坏）：`js/tools/dev.js`（开发者面板要看原始 HTTP/搜索源错误）、`js/tools/convert.js:265` 与 `js/tools/sys-tools.js` 的 `/access|拒绝/`、`/1060/` 判据（依赖原始措辞决定是否提示"以管理员身份运行"）、`js/tools/text-codec.js` 的三处（有注释说明要保留浏览器原文做乱码归因）、`js/api.js` 的 `errText` 自身兜底行（改则自递归）。

### 120. `.status-err` 没有换行防护，长错误会撑破状态行

`.field-err` 和 `.field-hint` 都写了 `overflow-wrap: anywhere`，同族的 `.status-err` 只有 `color`。它的典型内容是 `✗ <错误信息>`，而错误信息里常带完整路径（`D:\Users\…\very-long-name.tmp`）或 URL —— 这些串没有空格，默认 `overflow-wrap: normal` 下不换行，在窄窗（内容区最小 636px）会横向撑开状态行、把旁边的按钮挤出可视区。15 处调用点都受影响。

修法是补齐同族属性（并把原来挤在一行的三条规则拆开，避免下次再漏）：

```css
.status-err { color: var(--danger-text); overflow-wrap: anywhere; }
```

### 121. 屏录页离页后，迟到的摄像头初始化会把摄像头真打开且无人能关

`js/tools/media/screen-rec.js` 的 `camOn()` 由 `REC.AUDIO_DEVICES` → `STORE.GET` 两条 IPC 的 then 链调用。设备枚举慢（蓝牙耳机、虚拟声卡多时常见）时，整条链会在用户已经切走页面**之后**才跑到。而 `startPreview` 的写法是"先 `await stopPreview()`（内部递增 generation）再用**当下的新值**当自己的 `gen`" —— 自己领的号永远不会过期，于是 `disposed`/generation 判定形同虚设：摄像头被真正打开，页面已销毁，没人能关。

原注释写的是"用 destroyed 标记堵这条路"，但实现早就换成 generation 方案，`destroyed` 在文件里已经不存在 —— 注释描述的是一个已消失的防线。

修法是补一个与 generation 并行的 `disposed` 标记（generation 管"同一页内的重置"，`disposed` 管"整页已销毁"，两者不能互相替代）：`startPreview` 开头、`await stopPreview()` 之后、`resolveDeviceId` 之后、`getUserMedia` 之后各加一次 `if (disposed || gen !== previewGeneration) return;`；`camOn` 入口 `if (disposed) return;`；两处 cleanup（`!lc` 退化分支与大 cleanup）都置 `disposed = true;`；`onEnter` 开头复位。

顺带把 `stop()` 失败分支的 `status.textContent = '✗ ' + errText(e)` 统一成同页 `.status-err` 的写法（`status.innerHTML = '<span class="status-err">✗ ' + escapeHtml(...) + '</span>'`），否则同一行状态在不同路径下字体颜色不一致。

### 122. 目标体积压缩的"提交"一步裸着，单条保存失败会带走整批结果

`ipc/media-ffmpeg.js` 的 `TARGET.COMPRESS_AV` 逐条循环里，压缩本身有 try/catch，但**提交**这一步没有：`uniqueTarget + copyFile`（已达标直接另存）与 `uniqueTarget + moveFile`（多轮编码达标后提交）任一抛错都会冒到外层 `finally`，**整批中断，已压好的 `results` 随异常一起丢掉**，与文件里另一处注释写的"单条失败不能中断整批"直接矛盾。

已分别包 try/catch，失败记为 `err: '保存失败：' + fmtErr(...)`，并补 `results.push` 与 `job:stream{ok:false}` —— 后者不能省，否则界面上的进度条会一直转到用户手动离开页面。

同轮附带：`ipc/office-convert.js:188` 的 `err.message` 在 `err` 为 null 时会抛（`err` 来自 `execFile` 回调，理论上可能为 null），改成 `String((err && err.message) || '')` 并用 `fmtErr(err)` 兜底。

### 123. 7z 加密压缩失败时，明文密码会随命令行一起弹到界面上

`ipc/seven-zip.js` 的 `CH.SEVEN.COMPRESS` 直接走 `runCmd`，而不是带脱敏的 `runSeven`。`execFile` 超时或进程被杀时，`err.message` 里是**完整命令行**，其中含 `-p<明文密码>`；它被 `handle()` 包成信封、渲染层再 toast 出来 —— 密码就直接显示在屏幕上了。`runSeven` 那条路有脱敏，压缩这条路没有。

修法是抽出 `scrubPwd(err, password)`（把 `msg` 里的明文密码与 `sevenPwdArg(password)` 两种形态都替换成 `***` / `-p***`），`runSeven` 与 `COMPRESS` 共用；`COMPRESS` 的 `runCmd` 包 try，catch 里 `throw new Error(scrubPwd(err, password) || '压缩失败')`。

### 124. 剪贴板历史与收藏：写盘失败时界面已改、磁盘没改，重启后"复活"

同一类缺陷的两处实例，都是"先改内存/先删文件，再写盘，写盘失败没人管"：

- `js/tools/security.js` 的剪贴板历史页：置顶/删除两个按钮的 `invoke(STORE.SET,'clipHistory',…)` 不接 catch —— 写盘失败时界面已经变了、磁盘没变，重启后条目"复活"；删除的顺序还是"先删图片文件再写盘"，写盘失败会留下一条打不开的空图条目。已改为：置顶失败回滚 `pinned` 并 toast；删除先写盘成功再 `dropImages`，写盘失败用 `backup` 恢复整条历史。"清空历史"同样是先清内存再写盘，一并改为先写盘、失败 toast 并 return。
- `js/app.js` 的 `toggleFavorite`：裸 `await`，写盘失败时 `state` 已改、星标已亮、success toast 不弹，重启后收藏消失。已改为失败回滚（移除则 `splice(i,0,toolId)`，添加则 `filter`）并 toast 新增的 `toast.favFailed`（中英两表）。`pushRecent` 的写盘同样加了 `try/catch(e){}`，避免未捕获 rejection 污染控制台。

同一轮的两处顺带修：密码强度页的输入框 `type='text'` 缺 `autocomplete`/`spellcheck`（密码会进自动填充与输入法词库），补 `autocomplete:'off', spellcheck:'false'`；`<img src={contentRef || ''}>` 的 `src=""` 会按文档 URL 解析并真发一次请求，改成 `contentRef || undefined`。布局上把"清空历史"从 6 个筛选按钮同一行移出、单独一行右对齐，避免窄窗折行后与"哈希/令牌/颜色"紧贴误点。

### 125. `STORE.SET` 全仓审计：还有三处写盘没有兜底

用临时脚本扫出 10 处未加保护的 `STORE.SET`，逐条判断后修三处：

- `js/tools/file-tools.js` 批量重命名的两阶段循环。① 内层把 `FS.RENAME` 与 `STORE.SET` 挤在同一个 catch 里 —— 改名成功、登记写盘失败会被记成"重命名失败"（用户看到失败，实际已经成功）；已拆开，登记写盘单独 `try{…}catch(e){}`。② 每步循环末尾的 `await invoke(STORE.SET,'renameStaged',…)` 裸着 —— 写盘抛错会跳出整个 for，剩余文件全停在 `.hehe-ren-*`；已改为 `try{…}catch(e){}`（收尾 `finally` 仍会把它们留在登记表里，供恢复页救）。
- `js/app.js` 的 `toggleFavorite` 与 `pushRecent`（见第 124 条）。
- `js/app.js` 的 `loadUserData`：`toolOrder` 的读取被塞进了 `hotkeys` 的 try **内部**，语法合法但两段无关读取互相嵌套、内层 `e` 遮蔽外层，且 `hk` 的使用被挤到内层 try 之后（任何一次挪动都会让 `hk` 变成 `undefined`）。已拆成两个并列 try，并写注释说明为什么必须拆。

### 126. 内容搜索的正则没带 `g`：一个文件只报第一行命中（外加 `x*` 这类正则被判"回溯爆炸"）

`lib/regex-worker.js` 的 `run()` 把正则交给 Worker，Worker 里是 `while ((m = re.exec(text)) !== null)`。但 `exec()` 对**非 global** 正则忽略 `lastIndex`，每次都返回同一个匹配 —— 两种情况都坏事：

- **有匹配**时：同一偏移被重复 push 到 `max` 条，`hitsByLine` 按行去重后只剩**第一行**。`main.js` 的内容搜索正是 `RegexWorker.run(q, ci ? 'i' : '', …)` —— 用户在内 20 行 `error` 的日志里搜 `error`，列表只出 1 行。
- **首个匹配是空匹配**时（`x*`、`^`、`\b` 对不含 x 的文本）：`m[0] === ''` 分支做 `lastIndex++`，而非 global 正则的 `lastIndex` 没有任何作用，`while` 直接变成死循环，最后被 3 秒超时**误判为灾难性回溯**。实测 `W.run('x*','','abc')` 在 1.2s 超时、0 条匹配、错误文案说"形如 (a+)+ 的嵌套量词"——完全误导。

两处都修：`regex-worker.js` 的三条执行路径（Worker 源码、`worker_threads` 源码、无 Worker 的同步回退）统一加 `step = re.global || re.sticky`：空匹配且非 step 直接 `break`，非空匹配 push 后非 step 也 `break`。`main.js` 的内容搜索改为传 `'gi'` / `'g'`（语法预校验那行同步改，保持口径一致）。

新增两条行为断言（`test-regex-worker.js` RW13/RW14，11 → 14 条）：RW13 锁"非 g + 空匹配必须快速返回、不判超时"；RW14 锁"带 g 时同一文件三行命中都要能被 `hitsByLine` 还原"。

### 127. 测试工具 `fnBody` 遇到默认参数会截断函数体

`scripts/test-destructive2.js` 的 `fnBody(src, name)` 用 `src.indexOf('{', i)` 找函数体起点。但 `async function runSeven(bin, args, opts = {})` 的签名里就有 `{}` —— 括号配平到默认值那个 `}` 就 `return` 了，函数体后半段全丢。表现是 P0 的脱敏断言假红（"runSeven 没抹密码"），而实现是对的。

修法：先用括号配平跳过参数列表，再从 `)` 之后找 `{`。顺带把 P0 那条断言改为「`runSeven` 调 `scrubPwd`，且 `scrubPwd` 两种形态都抹」—— 第二十三轮把脱敏抽成共用函数后，原来"runSeven 里有 `split(String(password))`"的判据必然假红（实现更好了，判据落后）。

### 128. 开机自启页的"打开系统界面"三个按钮点了没反应（失败没人接）

`js/tools/sys-tools.js` 的开机自启页有三处 `() => invoke(FS.OPEN_PATH, p)` 裸调用：打开启动文件夹、打开任务计划、打开服务。主进程那边 `shell.openPath` 打不开时会 `throw new Error(err)`（路径不存在、被组策略拦都会），于是 Promise 拒绝没人接 —— 用户点了按钮什么都不发生，控制台只有一条未捕获拒绝。

同一个文件里其他 `OPEN_PATH` 调用点（第 19 轮统一处理时）都会 toast，这三处是漏网的。另外 `inv.panels` 可能缺字段，`OPEN_PATH(undefined)` 也会失败。

修法是抽一个 `openPanel(p)`：没有路径时直接提示"系统没有提供这个入口"，有路径时 `invoke(...).catch(e => toast(errText(e)))`，三个按钮都改走它。

### 129. 截图标注的 PNG 在主进程里同步写（4K 十几 MB，期间全部 IPC 停住）

`ipc/snip.js` 的 `SNIP.FINISH` 用 `fs.writeFileSync` 把标注后的图落盘，而同一个文件里 `snipStart` 存原图走的是 `fsp.writeFile`。4K 屏截一张全屏 PNG 是十几 MB，同步写要几十到上百毫秒 —— 这段时间主进程完全卡住，所有窗口的 IPC、拖放、进度事件一起停。同一个域的 `pinClipboardImage`（把剪贴板图片钉到桌面）也一样是同步写，而且**失败时没有任何清理**：写盘或建窗抛错，`%TEMP%` 里就留下一个全屏 PNG，用户永远不知道。

改法：`SNIP.FINISH` 改 `await fsp.writeFile`；`pinClipboardImage` 改 async 并包 `try/catch`，任一分支失败都 `fsp.rm` 掉临时文件。同域另核过一遍没有新问题：`captureDisplay` 的双次重试与 8 秒超时、多显示器按 `display_id` 匹配（找不到回退 `sources[0]`）、cancel 分支也发 `snip:region(null)`、`closed` 时 `dropSnipSrc()`、临时文件各分支 finally 清理。

### 130. 二维码"打开链接"没有 catch，主进程 `new URL` 抛错时点了没反应

`js/tools/qr.js` 的打开按钮只在前置做了一次 `^https?://` 快速校验，然后 `invoke(SHELL.OPEN_URL, result.value)` 裸调用。主进程 `FS.OPEN_URL` 里还要 `new URL(...)` 并校验 host —— 空 host（`http://`）、含非法字符的串都能通过前置正则却在主进程抛错，Promise 拒绝无人接，用户点了没反应。

改为 `.catch(e => toast(window.api.errText(e), 'error'))`。同时全仓扫了一遍语句级裸 `invoke(Channels…)`：只剩 4 处且都带 catch；`window.api.on(` 的 24 处订阅都有解绑。

### 131. store 数据文件「语法对但结构错」会让首页整块崩掉

`main.js` 的 `loadStore` 只处理 JSON **语法**错（留损坏副本 + 回退默认值）。语法正确、结构错的文件它照单全收：手工编辑把 `"favorites"` 改成对象、旧格式残留 `"notes": null`、`"settings"` 被写成数组 —— 之后任何 `storeData.favorites.push(...)` 都抛 TypeError，首页收藏区、标签栏、笔记页一起崩，用户唯一出路是找到并删掉 `hehe-data.json`（而他不知道文件在哪）。

新增 `lib/store-shape.js`（纯函数、9 条测试）：以 `storeData` 初值的**顶层类型**为准，把不属于该类型的键换回 `[]` / `{}`，并返回「改了哪些键」供控制台记录；数组元素、`settings` 内部字段、未知的旧版本键一律不动。`settings.prefs` 单独校验 —— 它被 Prefs 当键值袋读写，是数组时读端会静默回落默认值（看起来"设置没保存"），而设置页一保存就整体覆盖。

### 132. 三处小加固（电池健康度 / 启动画面定时器 / 服务错误判据）

- **电池健康度可能 >100%**：`main.js` 的 `SYS.BATTERY_DETAIL` 直接 `fullCap / designCap`，满充容量偶尔略高于设计容量（新电池分容、固件报标称值），界面会显示「103%」，而配色逻辑只按 80/60 分档、根本没处理 >100。改为 `Math.min(100, …)`。
- **启动画面定时器不自杀**：`js/splash.js` 的 60ms 缓动只判 `if (done) return;`，`splash:done` 之后仍每 60ms 空转一次直到主进程关窗。改为 done 时 `clearInterval` 自停。
- **服务操作错误判据可能二次抛**：`js/tools/sys-tools.js` 停/启服务的 catch 里直接 `e.message.includes(...)`，而 invoke 的拒绝值不保证是 Error（模拟层/旧主进程可能 reject 字符串或 null），`undefined.includes` 会在 catch 里再抛成未捕获异常。改为先 `String((e && e.message) || …)` 再判。

### 133. 定时备份从来没有执行过（分支被嵌死了，且发了一条"看起来成功"的通知）

这是本轮最重的一条，属数据安全级。

`ipc/scheduler.js` 的 `schedFire(s)` 结构是：

```
if (s.type === 'clean') {
  (async () => {
    for (const n of entries) {          // 清扫临时目录
      …
      if (st.isDirectory()) { …删目录… }
      else if (s.type === 'backup') { …备份… }   // ← 死分支
      else { …删文件… }
    }
    send('自动清理完成…');
  })();
} else {
  send(s.message || '定时提醒');
}
```

外层已经判定了 `s.type === 'clean'`，循环里再判 `s.type === 'backup'` **永远为假**。后果：

- 用户设了「每天 03:00 自动备份」，到点 `schedFire` 走的是外层 `else`，把用户填的任务描述（`s.message`）当通知发出去 —— **看起来像备份完成**；
- `copyTreeImpl` 一次都没被调用；
- 备份唯一的真实路径是手动点一次，定时形同虚设。

修法：把清扫与备份拆成两个独立函数 `fireClean(s)` / `fireBackup(s)`，`schedFire` 按类型平级分派（clean / backup / 提醒）。备份失败照旧明确发 `定时备份失败：…`（`fmtErr` 兜 null）。补 `R65-01` 源码断言：分派必须平级、`fireClean` 体内不得再出现 `copyTreeImpl`、备份失败必须发通知。

### 134. `test-release-title.js` 在全量串行跑时偶发 3 条 `fetch failed`（测试工具自身缺陷）

全量跑到第 150 个脚本时它红了 3 条（`标题已正确时退出码为 0`、`--all 修正了错误标题`、`--all 成功后退出码为 0`），单独跑必绿、连跑 3 次也全绿。

根因在假 GitHub 服务器：响应只写了 `Content-Type`，没有 `Connection: close`。子进程的 undici 默认 keep-alive，拿到响应后 socket 留在连接池里；用例结束 `server.close()` **只停止接受新连接、不会踢掉已有 keep-alive socket**。高负载时下一条用例复用到一个正在关闭的连接上 → `ECONNRESET` → `fetch failed` → 退出码 1。

修法：`send()` 统一加 `Connection: 'close'`，响应后主动断开，池子里不留残留。连跑 3 次全绿。（这与「发现但未修」第 9 项的 `test-download-entity.js` 是同一类问题，但那条是 `closeAllConnections()` 主动踢连接导致的 RST，成因相反，暂不动。）

### 135. 把目录当文件读写，报错文案把人引到"提权"上去

Windows 对「把一个目录路径传给只接受文件的 API」报的是 `EPERM: illegal operation on a directory`。`lib/err-human.js` 里 `ACCESS_DENIED` 规则的正则是 `/EACCES|EPERM/`，会**先吃掉**它，界面于是显示「系统拒绝访问，可能需要管理员权限」—— 用户去提权，怎么提都没用，真实原因是选错了对象（选了个文件夹）。

修法：在 `ACCESS_DENIED` **之前**插入 `PATH_IS_DIR`（`illegal operation on a directory|EISDIR|是一个目录` 等），文案「这是一个文件夹，不是文件」，建议「选具体的文件；要处理整个文件夹请换用支持目录的操作」。同时在 `NAME_INVALID` 之后补 `PATH_NOT_DIR`（`ENOTDIR` / `not a directory`）与 `DISK_READONLY`（`EROFS` / `read-only file system` / `介质受写保护`）。补 `E18`/`E19`/`E20` 三条用例（`test-err-human` 17→20）。

### 136. 状态栏的内存百分比会显示「NaN%」（同一个数字，硬件页防了、状态栏没防）

`main.js` 的 `sys:stats` 推送里 `memPct = Math.round((1 - freeMem / totalMem) * 1000) / 10`。`os.totalmem()` 在虚拟化/受限容器里会返回 0，`1 - 0/0` 是 `NaN`，`Math.round(NaN)` 还是 `NaN`，一路推到状态栏就是「内存 NaN%」。

同一份数据在 `js/tools/sys-tools.js` 的硬件页早就写了 `info.memTotal > 0 ? … : ''` —— **同一个数字，两个界面一个防一个不防**，说明防线放在了使用点而不是出口。修法：在推送处夹一次（`totalMem > 0 ? … : 0`），状态栏、进程页两个订阅者都不用各自再防。补 `R66-01`。

### 137. 定时备份页的三处失效（进度不动 / 停止不杀 / 离页文案说谎）

三条缺陷同一个根因：**页面拿不到主进程的 job id**。

1. **进度永远不更新**：页面用 `window.JobPrefix.subscribe('bak', …)` 订阅，而它只监听 `job:stream`；`FS.COPY_TREE` 发的却是 `send('job:progress', { id, kind:'backup', files, size })`。两边通道不同，一条事件都收不到 —— 界面永远停在「正在统计并复制…」，「已复制 N 个文件」一次都没出现过，进度条停在 0 直到结束。
2. **「停止」按钮杀不掉任务**：`curJobId` 从头到尾只被赋过 `null`（运行时 `if (curJobId) invoke(JOB.KILL, …)` 恒假）。主进程的复制照跑，界面却写「已停止：已复制的文件已清理」—— 用户关电脑走人，第二天看到一个**正在写**的备份目录。这段代码上方本来就有注释声称修过这个缺陷，实际因为 id 为空从未生效。
3. **离页的 `keptJobId` 恒为 null**：`onLeave` 里同样 `if (curJobId)`，于是既杀不掉也留不下，回页时永远说「本轮备份已停止」，而主进程其实还在跑（`bak` 属 bg 档，离页不杀）。

修法：页面改订 `job:progress`、按 `kind === 'backup'` 过滤、**首个事件认领 `curJobId`**；主进程在 `copyTree` 之前补发一条 0 进度（`files: 0, size: 0`），因为首个真实进度要等扫描完才来，大目录扫描期点停止同样要能杀。补 `R67-01`。

### 138. 「最近备份」的时间列永远是「—」，排序也不对（目录项没有 mtime）

`FS.DIR_CHILDREN` 的 `children` 项原本只有 `{ name, path, isDir, size, files }`，**目录项不带 mtime**（只有文件项 stat 过）。而定时备份页的「最近备份」是按 `x.mtime` 倒序取前 10、并按 `mtime` 显示时间的：

```js
.sort((a, b) => (b.mtime || 0) - (a.mtime || 0)).slice(0, 10)
d.mtime ? new Date(d.mtime).toLocaleString(…) : '—'
```

备份目录全是目录项 → `mtime` 恒 `undefined` → 排序退化成 `readdir` 的原始顺序（实际是按名字）、时间列整列「—」。修法：`ipc/fs-ops.js` 给目录项补一次 `fsp.stat` 取 `mtimeMs`（目录本来就要 walk 一遍算体积，多一次 stat 可忽略）。补 `R67-02`。

### 139. 增量备份的「停止」沿用了全量的文案，说的不是事实

全量备份是「先写 tmp，失败整份删掉」，所以「已复制的文件已清理，目标位置不会留下半套备份」成立。增量是**直接往上次的备份目录里写**（每个文件先写 `.hehe-part` 再改名），停下来的那一刻已写完的文件就留在目标里、也不会回滚 —— 照抄全量那句话，用户会以为目标还是干净的上一次备份。修法：`stopBackup()` 按 `incremental` 分叉文案。补 `R67-03`。

（增量模式的这个取舍本身是有意的，已写在 `copyTree` 的注释里，不改行为，只改说法。）

### 140. 「最近备份」列表永远渲染不出来，还会把成功的备份报成失败

`js/ui.js` 的 `renderTable` **只有一种签名**：`renderTable({ columns, rows, rowKey, onRowClick, empty })`，默认按 `row[c.key]` 取值。而 `js/tools/scheduled-backup.js` 的 `loadHistory()` 写的是：

```js
window.ui.renderTable([T('备份'), T('体积'), T('时间')], rows)   // 两个位置参数
```

解构得到的 `columns` / `rows` 都是 `undefined`，`for (const c of columns)` 立刻抛 `TypeError: columns is not iterable`。后果是叠加的两层：

1. **历史列表永远渲染不出来** —— 换了备份位置、备份过十次，页面下方「最近备份」那张卡一直是空的；
2. **成功的备份被报成失败** —— 这行 `await loadHistory()` 原来在 `backupOnce()` 的 `try` 里，异常落进 `catch`，把状态行改成「✗ …」并弹错误 toast，而主进程的复制其实已经完成、成功提示也已经弹过。用户看到「备份完成」和「备份失败」同时出现，只能再跑一遍。

修法：改成对象签名（`columns: [{ key: 'name' }, { key: 'size' }, { key: 'time' }]` + 对象数组 `rows` + `rowKey`），并把 `await loadHistory()` 单独包 `try` —— 刷新历史失败不该否决备份本身。补 `R67-04`。

顺带核对：全仓 `renderTable(` 共 20 处调用，只有这一处是位置参数形态（其余全为对象），已改完。

### 141. PDF 页码范围输错一个数量级，界面直接卡死几十秒

`js/tools/pdf-pages.js` 的 `parseRange()` 解析 `1,3,5-8` 这类写法，区间分支是：

```js
for (let i = a; i <= b; i++) if (i >= 1 && i <= max) out.add(i);   // 旧的
```

越界过滤写在**循环体里**，所以循环次数由用户输入决定。手滑把 `1-10` 打成 `1-1000000000`（多打几个 0 很常见），渲染进程就要空转十亿次 —— 界面无响应几十秒，「删除这些页 / 只保留这些页」看起来像没反应，用户会以为工具坏了并反复点击。

修法：**先把两端夹进 `[1, max]` 再循环**（`a = Math.max(1, a); b = Math.min(max, b);`），循环次数上限变成 `max`。这与 `office.js` 里 `parseRanges()` 早就写成夹取形态是一致的 —— 同一个功能两个页面，一个防了、一个没防。补 `PP11`（断言解析 `1-1000000000` 的结果是 `1..12`，且耗时 < 500ms）。

### 142. 音频剪辑的「起点」提示写的是 `00:00`，而后端只认秒数

`js/tools/media/audio-cut.js` 的起点输入框 `placeholder: '00:00'`（时间码格式），但主进程 `FFMPEG.AUDIO_CUT` 拿到 `ss` 后做的是 `Number(ss)` —— `Number('00:30')` 是 **NaN**，于是被拦成「开始时间必须是非负数字（秒）」。

用户照着提示填时间码 → 得到一条自相矛盾的报错（提示语让他填 `00:00`，报错说他没用秒）。旁边的「时长」写的是「秒数」，两个框的单位暗示不一致。

修法两件：
1. `placeholder` 改成 `0`、标签改「起点（秒）」、补 `title` 说明「从音频第几秒开始截取（0=从头）」，与「时长（秒）」对齐；
2. **容错**：输入里含冒号就按 `mm:ss` / `hh:mm:ss` 折算成秒再发（老用户的时间码习惯不该直接报错），其余形态原样交给主进程校验。

补 `R72-01`，并在 `js/tools/i18n.js` 的 `audiocut` 域同步两条新文案（删掉孤立的「起点」）。

### 143. 批量 OCR 离页后「防并发」的锁被 finally 无条件清掉

`js/tools/media/batch-ocr.js` 原来用一个布尔量 `ocrPending` 挡住"上一批还在跑时又开一批"：

- `run()` 开头：`if (ocrPending) { …请稍候再开始… }`
- `finally`：**无条件** `ocrPending = false;`
- `onLeave()`：`if (running) { …; ocrPending = true; }`

矛盾就在这里：离页时设 `true`，而正在跑的那一批走到 `finally` 又无条件清成 `false`（`finally` 是必执行的）。于是切走再切回来，**立刻点开始就能起第二批**，而第一批的 tesseract worker 因为库没有 abort 接口还在后台跑 —— 正是文件开头那段注释要防的"僵尸 worker 叠加"，也是"20 张全超时就是 20 个僵尸"的成因。

修法：把布尔量换成**时间窗** `ocrPendingUntil`：

- 离页时 `ocrPendingUntil = Date.now() + OcrGuard.DEFAULT_TIMEOUT_MS`（底层最多再跑这么久）；
- `run()` 判 `Date.now() < ocrPendingUntil` 才拦；
- `finally` 只清**自己这一代**的窗（`if (myRun === ocrSeq) ocrPendingUntil = 0;`），旧批收尾不再覆盖 onLeave 刚设下的窗。

两处 `onLeave` 分支（`PageLifecycle` 与 `App.onCleanup` 回退）都同步改了。`test-temp-and-ocr.js` 的 OCR2 随之更新判据，并新增一条「离页必须设时间窗」的断言。

### 144. 相似图比对不做剪枝，上千张图的目录会卡住

`js/tools/media/img-dedup.js` 的分组是 O(n²)，每对图片逐位比 64 bit：

```js
for (let k = 0; k < 64; k++) if (hashes[i].bits[k] !== hashes[j].bits[k]) dist++;
```

即便 `dist` 早就超过阈值也要跑满 64 次。阈值默认 6，两张不相干的图前 7 位内就会攒够 7 个差异 —— 后面 57 次全是白跑。500 张时约 800 万次比较，1000 张约 3200 万次，2000 张就是 1.28 亿次，界面会明显停顿。

修法：`for (let k = 0; k < 64 && dist <= thresh; k++)` —— 超过阈值立刻停。结果语义不变（只关心 `dist <= thresh` 与否）。补 `R74-01`。

### 145. `ffprobe` 解析失败时，界面上是一句 `Unexpected end of JSON input`

`ipc/media-ffmpeg.js` 的 `FFMPEG.PROBE` 直接 `return JSON.parse(r.stdout)`。用户拖进一个损坏的视频、或根本不是音视频的文件时，ffprobe 输出为空 → `JSON.parse('')` 抛 `SyntaxError: Unexpected end of JSON input`，经 `errText` 原样显示给用户 —— 看不出是"这个文件有问题"，还以为工具崩了。

修法：包 `try`，失败时带上 ffprobe 的最后一行 stderr，抛中文归因：「无法解析该文件的音视频信息（文件可能已损坏或不是音视频）：…」。补 `R75-01`。

### 146. 重复文件查找扫大目录时没有任何办法中止

`js/tools/file-tools.js` 的查重页只有「开始扫描」，且扫描期间它自己是 `disabled`；`FS.DEDUPE` 在 `ipc/fs-ops.js` 是逐文件算 MD5 的阻塞式 handler（`walkDir` + 分模式取 key），几十万文件的目录要跑几分钟，用户只能干等或者关窗口。主进程其实**注册了 job**（`jobs.set(id, { cancel })` + `walkDir` 收 `_cancelRef`），只是界面没接。

修法：加「停止」按钮；job id 由主进程生成、渲染层拿不到，从 `job:progress` 的首条事件认领（`if (d.id) dedupeJobId = d.id`）；点停止先 `dedupeSeq++` 作废本轮，再 `JOB.KILL`；`finally` 里成对恢复两个按钮。同页「内容搜索」本来就有停止按钮，这一处属于漏接。补 `R76-01`。

### 147. 局域网扫描页的注释与主进程实现对不上，所以也没有停止按钮

`js/tools/lan-scan.js` 的原注释写「LAN.SCAN 是**阻塞式** handler，中途没有 job id 可 kill」；而 `ipc/net-lan.js` 的 `LAN.SCAN` 明确 `jobs.set(id, { cancel: () => cancelRef.canceled = true })`，并且每批 ping 前都 `if (cancelRef.canceled) break`、反查阶段前再 `throw new Error('已取消')`。也就是说**主进程早就支持中止**，是渲染层的假设过时，于是弱网/丢包时 254 个地址（每批 1.2s 超时）只能硬等。

修法：`net-lan.js` 的注释按实现改正；`lan-scan.js` 加「停止」按钮，从 `job:progress` 认领 `curJobId` 后 `JOB.KILL`；并用 `stopRequested` 标记把主进程抛的「已取消」显示成「已停止扫描」（灰色信息）而不是红色报错 —— 用户自己点的停止不该被当成失败。`stopBtn.disabled` 交给 `guard` 的 `before/after` 成对管理，避免又一次「某个早退忘了复位、按钮永久灰掉」。补 `R77-01`。

### 148. 两处破坏性确认框没用 `danger`，看起来像可撤销操作

规则是明确的：`confirmBox({ danger: true })` 主按钮走红色（`js/ui.js`），同项目里「永久删除自启项」「清理垃圾文件」「删除环境」都遵守。但：

- `js/tools/net-tools.js` 的「还原 Hosts」：用备份**整体覆盖**系统 hosts 文件，确认框是默认浅色、文案只有「将用备份覆盖当前 hosts 文件，确定？」—— 既没有危险色，也没说原内容会被替换且不可回退；
- `js/tools/launch.js` 的「删除快捷项」：直接浅色确认，而同页其它删除入口都是红色。

修法：两处都补 `danger: true`，并把 hosts 那句改成「原内容会被替换，且不进回收站」。补 `R78-01`（同时做了一轮全量对账：`js/tools` 下其它含「删除/覆盖/清空/永久」的 `confirmBox` 逐个核对，`sys-tools` 的自启项与垃圾清理、`env-manager` 的删除环境、`sys-tools` 的空目录删除都已有 `danger: true`，`env-manager` 的「清理安装包缓存」是可重下的缓存、`dev` 的「清空历史」是本次会话的色板，都判定为不需要）。

### 149. 「本机端口扫描」扫一万个端口时没有进度、不能停、还能点出两份

`js/tools/net-tools.js` 的端口扫描页：点「开始扫描」后状态行只写一次「扫描中（N 个端口）…」就不再变化；扫 1-65535（并发 400、单端口超时 600ms）最坏要等一两分钟，界面完全静止，用户以为卡死。而主进程 `ipc/net-lan.js` 的 `NET.SCAN` **每 100 个端口就 `send('job:progress', {kind:'ports', done, total, open})`**，也**注册了 `jobs.set(id,{cancel})`**（worker 里 `while (!cancelRef.canceled)`）—— 也就是说进度和取消都现成，只是页面一处都没接。另外这个页面的扫描入口是个裸 `btn('开始扫描', 'btn-primary', scan)`，没有 `guard`，双击会让两份扫描并发写同一个 `result`/`status`。

修法：扫描体改名 `scanOnce` 并用 `window.ui.guard` 包一层（`before/after` 成对管两个按钮的 `disabled`）；订阅 `job:progress` 按 `kind === 'ports'` 过滤、顺手认领 `curJobId`，状态行显示 `done/total（pct%）· 已开放 N 个`；加「停止」按钮走 `JOB.KILL`，并用 `stopRequested` 把主进程抛的「已取消」显示成「已停止扫描」（info）而不是红色报错；`finally` 退订。补 `R79-01`。

同类对账：`js/tools` 下所有长任务页逐个核对了「主进程有没有 progress/cancel ↔ 界面有没有接」。`dedupe`、`lan-scan`、`ports` 三处是漏接（146、147、149 已修），`file-search`（`quickStopBtn`）、`scheduled-backup`（`job:progress` + `kind:'backup'`）、`img-batch`/`img-compress`（本地 `cancelFlag`）、`env-manager`（`ctrl.abort`）都已有；`dirscan` 这个 kind 主进程还在发但已没有页面消费（`DIR_SCAN`/`SCAN_TREE` 已被 `DIR_CHILDREN` 取代），属死代码，未动。

### 150. PDF 页码页的「另存为」双击一次，第一次的保存框选完路径后什么都没存

`js/tools/pdf-pages.js` 的 `saveAs()` 第一句是 `const runToken = ++pagesRunSeq`。这个序号的本意是「离开页面就不再写盘」，但「另存为」按钮本身既没有 `guard` 也没有在生成期间置灰。双击一次就会连开两个保存对话框：第二个把 `pagesRunSeq` 又加一次，于是**第一个**对话框选完路径后走到 `if (runToken !== pagesRunSeq) return;` 直接返回 —— 用户看到一个框消失了、文件并没有生成，界面上也没有任何提示。

修法：用 `window.ui.guard(saveAs, { before: 置灰, after: 恢复 })` 包一层，第二次点击在入口就被挡掉；生成/等待保存框期间按钮是灰的。补 `R80-01`（同时全仓扫了「有 `++xxxSeq` 但没有 guard/disabled」的页面：`life` 的 `drawSeq` 是日历重绘、`qr`/`av-info`/`exif-view` 是单次快读、`screenshot-ocr` 有 `ocrBusy` 布尔在前，都判定为不需要；`pdf-plus` 的两个入口本来就有 `runBtn.disabled` 成对管理）。

### 151. 图片打乱的像素上限按 1024 进位，提示写成「16 百万像素」

`js/tools/media/img-scramble.js` 的 `MAX_PIXELS = 16 * 1024 * 1024`，注释却写着「1600 万像素（约 4000×4000）」；超限提示更是 `(MAX_PIXELS / 1048576) + ' 百万像素'`，用户看到的是「图片过大（超过 16 百万像素）」。两个问题：像素个数不是字节，用 1024 进位没有意义（16×1024×1024 = 16,777,216，与注释的 1600 万差 4.6%）；「16 百万像素」也不是中文里的说法。

修法：常量改成 `16 * 1000 * 1000`（1600 万），提示改成「图片过大（超过 1600 万像素，约 4000×4000），请先压缩」。补 `R81-01`（顺带核对了同类的字节换算：`net-lan` 的响应体上限、`scheduler` 的清理通知、`ui.fmtBytes` 都是 `/1048576`，那些是字节、用 1024 进位正确，未动）。

### 152. 「定时备份」的图标名在图标库里不存在，界面上一直是个「信息」圆圈

`js/tools/scheduled-backup.js` 注册时写的是 `icon: 'archive'`，而 `js/icons.js` 的图标表里根本没有 `archive` 这个键。`iconSvg` 的实现是 `const body = I[name] || I.info;` —— 未知名字不报错、不空白，而是**静默兜底成 info 圆圈**。于是这个工具在侧栏和工具卡里长期显示成一个「ⓘ」，用户完全看不出它是备份；因为不报错，也没人会在 122 个工具里注意到其中一个图标"语义不对"。

修法：在 `js/icons.js` 补 `archive`（档案盒：盒盖 + 盒身 + 中间的抽取横线，与其余条目同样 24×24、stroke 2、不写颜色继承 currentColor）。

更重要的是**补上了缺的那道护栏**：`scripts/test-icon-consistency.js` 原来只查「emoji 不许新增」，不查「引用的图标名存不存在」。新增一条用例，把四种字面量写法全部对账到定义表：

- 注册项的 `icon: 'x'`；
- `iconSvg('x')` / `iconSvgLg('x')` / `ui.icon('x')`；
- `btn(文字, 类, 回调, '图标名')` 的第 4 个实参 —— 这需要按**顶层逗号**切参数（跳过字符串字面量、跟踪括号深度），否则 `btn('t','c',() => go(a, b), 'x')` 里的 `a, b` 会被误切。

动态表达式（变量、模板串）一律跳过：这条守卫管的是"字面量写错名"，不追变量。同时按该文件自己的提示把 emoji 基线从 33 降到 32（实测已降）。守卫加完后先跑了一遍确认只有 `archive` 一条命中，修完复跑全绿，说明全仓 122 个工具的图标引用与 94 个定义键已经完全对齐。

### 153. 周期任务列表：删除没有确认，且「定时备份」被写成「自动清理临时文件」

`js/tools/sys-tools.js` 的周期任务列表有两处问题，都在同一段渲染代码里：

- **删除是一键生效**：行尾的 `btn('删除', 'btn-sm btn-text', …)` 点下去直接 `SCHED.REMOVE`。同一页的其它删除——结束进程、永久删除自启项、清空回收站——都有 `confirmBox`（后两个还带 `danger: true`）。列表行又窄、删除按钮紧贴任务描述，误触一次就丢掉一条「每天 03:00 自动备份」的配置，只能重配。
- **`backup` 类型被错写成清理**：描述只有三支（`daily` / `loop` / else），而 `SCHED_TYPES` 是 `['loop','daily','clean','backup']`，`backup` 落进 else，被显示成「每天 03:00 自动清理本应用临时文件」，标签还统一写成「提醒」。到点实际发生的是**复制整个目录**，和文案完全不是一回事。`ipc/scheduler.js` 的 `normSchedule` 至今仍接受 `backup`（且强校验两条路径），也就是说这类历史数据一定还躺在某些人的 `hehe-data.json` 里。

修法：删除加 `confirmBox({ danger: true, okText: '删除' })`，文案带上这条任务的描述（`desc`），取消即 `return`；描述补 `backup` 一支（`每天 HH:MM 自动备份：源 → 目标`），标签区分成「备份」，配色仍是清理=绿、其余=蓝，不引入新变量。补 `R83-01`（3 条：确认框存在且 danger、文案含 `desc`、取消后 return）与 `R83-02`（3 条：backup 有独立描述、标签为「备份」、配色未改）。

顺带说明这轮为什么只改这一处：全仓 14 处破坏性 `invoke`（DELETE / REMOVE / CLEAN 系）逐条核过，`target-size` 与 `img-compress` 的两处 `FS.DELETE` 是删自己刚写的候选文件（失败即放弃），一次性定时的「删除」本身是"取消一个待执行的锁屏/睡眠"，两者都不该加确认。

### 154. `hehe csv` 读目录/超大文件：甩 Node 堆栈或直接 OOM

`cli/hehe-cli.js` 的 `cmdCsv` 只有「路径存在」一道判断，然后 `readFileSync(p,'utf8')` 一把读进来。同一个文件里的 `cmdHash` 早就为了这两种情况写过专门的注释和判断，`csv` 漏了：

- **传目录**：`readFileSync` 抛 `EISDIR: illegal operation on a directory, read`，CLI 没接，用户看到一整段 Node 堆栈。
- **超大文件**：CSV 解析必须整段进内存（字段里可以带换行，不能逐行流式切），内存大致是文本的 5~10 倍，结果还要 `JSON.stringify` 一遍。几百 MB 的表格会把进程 OOM 掉，用户连"为什么失败"都看不到。

修法：`statSync` 一次拿到类型与大小 —— 目录给「这是一个文件夹，csv 只能读单个文件」；超过 64 MB 给「文件太大（xx.x MB，上限 64 MB）」并说明原因与出路（先拆分 / 改用流式处理）。上限取 64 MB：正常手工表格远低于此，而 64 MB 文本解析峰值已在几百 MB 量级，再往上 CLI 的意义就不大了。帮助里那一行补「单文件，上限 64 MB」。补 `CL16`（目录：exit 非 0、提示含「文件夹」、不再出现 `EISDIR`/`node:internal`）与 `CL17`（`truncateSync` 造 65 MB 稀疏文件，exit 非 0、提示含「文件太大」与「64 MB」）。

### 155. `PDF 加水印/页码` 与 `PDF 提取文字` 的页码范围：反向区间与 `~` 静默无效

`js/tools/pdf-plus.js` 里两份内联的页码范围解析只认 `-`，且不处理两端顺序；同一串输入在「PDF 页面管理」（`parseRange` 会 `[a,b]=[b,a]` 交换、正则含 `[-~]`）上能生效，在这两个功能上却**静默无效**：

- `5-3`：`a=5, b=3` → 循环一次都不跑 → 一页都没处理，不给任何提示；
- `1~3`：正则不认 `~` → 整段跳过；「提取文字」在整串都无效时还会误报「页码范围无效（共 N 页）」，而用户写的区间本身是合理的。

修法：两处统一成 `^(\d+)\s*[-~]\s*(\d+)$`，命中后先 `if (a > b) [a, b] = [b, a];` 再夹取（夹取仍必须在循环前，这是 R71 的结论，不能被顺序调整带走）。`office.js` 的 `parseRanges` 对反向区间是**明确拒绝并说明**「范围起点大于终点」—— 那是另一种正确做法，未动：它在界面上会列出坏记法，用户看得见。补 `R85-01`（3 条：两处正则都含 `[-~]`、两处都有交换、生成 PDF 那处仍在循环前夹取）。

### 156. 6 个慢通道加了缓存，但渲染层没有一处传 `force` —— 操作完页面停在上一个状态

`d06d8ba` 给 6 个秒级通道加了 TTL 缓存（`lib/query-cache.js`），主进程每个 handler 都写成 `get(!!(p && p.force))`，注释里写着「渲染层传 `{ force: true }` 可绕过（刷新按钮）」。但**全仓没有任何一处渲染层传过 `force`**，于是「刷新」和「操作完自动重读」全都吃缓存：

- **系统还原点**（60 / 120 秒）：点「创建还原点」→ 成功 toast → `load()` 读缓存 → 列表里没有新条目，最多两分钟后才出现；删除最旧/全部、启用系统保护同理。用户会以为操作失败而反复点。
- **窗口列表**（30 秒）：点「置顶」→ `load()` 读到旧数组 → 标签仍是「普通」、按钮仍写「置顶」，看起来完全没生效（其实已经生效）。
- **窗口布局**：点「刷新」拿到的可能还是 30 秒前那份列表，刚关掉的窗口还在、刚打开的没有；空状态那句「点上面的『刷新』」在 30 秒内等于没有作用。
- **磁盘用量**：注释写着「复用回来要刷新一次（容量可能已经变了）」，但 `onEnter` 那次读的仍是 60 秒缓存，插拔 U 盘看不出来。

修法：把 `force` 一路传下去 —— `load(force)` / `loadDisks(force)` → `invoke(CH, { force: !!force })`；只在**用户明确要看此刻状态**的入口强制（刷新按钮、写操作成功后的重读、`onEnter` 回页），首次渲染仍走缓存（这正是预热的意义）。涉及 `SYS.RESTORE_LIST` / `SYS.RESTORE_STORAGE` / `WINMGR.LIST` / `SYS.HW_INFO` 四个通道、两个文件。

刻意没动的三处：`AUTOSTART.INVENTORY`（只读展示「启动文件夹/计划任务/服务」，本页写操作改的是 Run 注册表，与它无关）、`SEARCH.ENV`（`refreshEnv` 只在建索引/清索引后调用，那两次不会改变 `es.exe` 或权限）、`TTS.VOICES`（装语音包属安装级操作，重启应用才会用上新引擎）。

顺带修了缓存实现本身的一个洞：`invalidate()` 只清了 `value/at`，**没管正在跑的那次查询** —— 紧接着的 `get()` 会复用它，它跑完还会把旧值连同新时间戳写回缓存，于是「刷新」拿到的仍是作废前那份数据，而且接下来一整个 TTL 都是它。改成给缓存加「代号」（`gen`）：`invalidate()` 递增，`inflight` 记自己属于哪一代；不同代的 `get()` 不再复用旧查询，旧代查询收尾时也不回写、不清掉新代的 inflight（否则并发的第二波各自再发一次）。补 `QC9b`（作废后重新查询、旧结果不回写）、`R86-01`（6 条：三处 `force: !!force`、三处写操作后的 `load(true)`）、`R86-02`（4 条：布局页 `force: true`、`loadDisks(force)`、`onEnter` 强制刷新）。

另外把 `scripts/source-assertions-baseline.txt` 按生成器重拍了一次：另一个 AI 的 62 文件改动把多处 `readFileSync` 收敛成 `readSrc`，基线里那些数字已经落后（SA-5 一直在打印"请把基线数字改小"）。重拍后逐条核对过：**没有任何条目变大**，唯一的新增是 `scripts/test-store-tooling.js`（新文件，A=3）。



### 157. 内容搜索撞上灾难性回溯：每个文件各等 3 秒，200 个文件空转 10 分钟

`CH.CONTENT.SEARCH` 把正则挪进 worker 之后（R50），超时的处理是 `slowFiles++` 然后 `return` 跳过**这一个文件**、接着扫下一个。而灾难性回溯是**表达式本身**的性质：换一个文件照样超时。于是搜一个 200 个文本文件的目录，要 200 × 3 秒 = 10 分钟，期间进度一直涨、命中一直是 0，用户只会以为"这功能慢"，看不出真正原因（何况最后那句提示只在"命中 0 且慢文件 > 0"时才出现，等于让用户先空等十分钟再告诉他）。

修法：首个超时就 `slowTimedOut = true; cancelRef.canceled = true;`，整趟停下；`done` 里带「正则在 3 秒内没跑完（已停止搜索），多半是灾难性回溯：请去掉嵌套量词（如 `(a+)+`）或改用更简单的表达式」。顺带把 `cWinmgrList` 那句「缓存 15 秒」改成与代码一致的 30 秒（`ttlMs: 30000`，纯注释纠错）。

### 158. 正则模式的内容搜索：每文件起一个 worker，50 个文件白等 1.1 秒

R50 的修法本身对（正则必须离开主进程），但落地形态是"每个文件调一次 `RegexWorker.run()`"。`run()` 每次 `new Worker` + `terminate`，实测**单次 24.3ms，其中 23ms 是 worker 启动/销毁**（主线程直接跑同一段正则 <0.01ms）。50 个文件实测 1100ms，1000 个文件就是 22 秒纯开销 —— 全局搜索动辄几千个文件。

修法：`lib/regex-worker.js` 新增 `api.runMany(pattern, flags, texts, opts)` —— 起**一个** worker、按消息循环逐条喂，结果与入参同序；每条单独计时，首个超时即 `terminate` 并回传 `timedOutAt`（调用方据此中止整趟）。`main.js` 侧攒批：满 40 个文件或 8MB 调一次，`walkDir` 结束后再 flush 尾批（少了这句，最后一小撮文件永远搜不到）。实测同一批 50 个文件 **1100ms → 29ms**。

单条 `run()` 接口与"正则测试"页完全不变。补 `RW15`（同序、不串味、偏移落在本文本内）、`RW16`（`timedOutAt` 指向正确下标、超时前的正常结果不丢、超时后的不再执行）；`R87-01` 按批量实现改写判据；`R50-01` 放宽为"`run` 或 `runMany` 都行，只要在独立线程"。


## 本轮（R87–R89）核对过、未发现缺陷的文件

- `ipc/exec-process.js` 全文（311 行）：电源门禁按整条命令行判、job:kill 走归属校验、killProcessChecked 区分「进程不存在」与「查询失败」、低 PID 与关键进程名双白名单，成立。
- `lib/restore-point.js` 全文：DMTF 时间先做月/日范围检查再构造（避免 JS 静默滚月）、vssadmin 中英两套标签 + 单位为 0 时不除，成立。
- `js/tools/media/img-compress.js` 全文：体积上限双保险（dataURL 估算 + 写盘后实测）、强制转格式时体积变大如实标橙、停止后不说「完成」，成立。已知近似：`hasAlpha` 用 64×64 降采样判透明，理论上极小面积透明区可能漏检（转换成 JPEG 后该处变白），属精度取舍，未改。
- `ipc/settings-panel.js`（`lib/settings-panel.js`）按段抽查：防竞态令牌、分区状态走 getter/setter、危险能力开关有确认，成立。
- 全仓静态口径复查：空 catch 374 处逐类抽样为清理型；冲突标记 0；`debugger` 0；渲染层 `console.log` 0；`setInterval` 9 处全部有 `clearInterval` 出口；`window.api.on` 100% 接住返回值（无未退订监听）。
- **一条被证伪的怀疑（记下来省得下次再查）**：多个媒体页（视频裁剪 / 音视频转换 / 视频压制 / 目标体积）都用「`job:stream` 里第一条 id 即认领」的方式拿 job id，看上去会在多窗口同时跑同一工具时串台（A 显示 B 的进度、取消杀 B 的任务）。核实 `main.js` 的 `send()`：它经 `AsyncLocalStorage` 取本次 IPC 的调用者，`lib/ipc-route.js` 判三档 —— 有调用者就只发给它、调用者已销毁就丢弃（不回退主窗）、**只有托盘/定时/启动期这种没有调用者的任务才退回主窗口**。所以正常交互路径下这些进度事件不会跨窗，认领是安全的；试验性的 token 回传改动已回退，不留无依据的复杂度。

### 159. 文件占用解锁：复核失败被当成「已解锁」

杀完占用进程后本应再查一遍「文件还被占着吗」。原实现 `catch` 里只写了 `stillLocked = false`，注释却写着「如实标未确认」——两回事：`ok` 于是变成 `true`，界面弹「已结束 1 个进程（notepad）」，用户回资源管理器一删，照样「文件正在使用」。Restart Manager 查询本身会失败（服务停用、被策略禁用），不是理论路径。

修法：
- `ipc/dir-acl-links.js`：复核请求失败后**重试一次**（句柄回收期偶发失败），两次都失败才置 `recheckFailed = true`；`ok` 改为 `killed.length > 0 && !stillLocked && !recheckFailed`，并把 `recheckFailed` 回传。
- `lib/unlock-safety.js` 的 `unlockSummary`：带 `recheckFailed` 时补一句「但复核时没查到占用状态（Restart Manager 查询失败），是否真的解开请直接试一次删除确认」，且**不再**同时说「文件仍然被占用」（那是相反结论）。
- `js/tools/file-unlock.js`：把这句话落到结果区的 notes 上（后端说了，界面不能一个字都不显示）。

补 `UL11`（文案：点出复核失败与 Restart Manager、不得反过来说仍被占用、正常路径不被污染）、`UL12`（通道置 `recheckFailed` 且 `ok` 计入它、界面确实处理该字段）。

### 160. 正则测试页的「替换」从来没算过

这一页有替换输入框（占位符写着「支持 $1 $2 分组引用」）、一张「替换结果」卡片、一个「复制替换结果」按钮，`desc` 写着「批量替换」—— 但 `fire()` 从头到尾没读过 `replaceIn`，也没往 `replOut` 写过任何东西。用户填好替换串，看到的是一个永远空着的文本框；「复制替换结果」永远复制空字符串。

它是那种"不报错所以没人报 bug"的缺陷：页面看着有、点着没反应，缓慢地耗掉信任。修法是在**同一条正则刚被 worker 成功跑完**之后再做替换 —— 既然 worker 在 3 秒内跑完了这份（已被截到 20 万字符的）文本，同一正则再跑一遍 `String.replace` 是同一量级的开销，不会把界面卡死；超时与「正则无效」两条路径在上面已经 `return`，走不到这里。无匹配时清空替换结果，替换串非法时给出「替换失败：…」而不是再留一个空盒子。

### 161. PDF 转图片的「清晰度」没有上限，翻译超长静默截断

两处同源：**用户能输入的数值/文本没有兜住，且不说**。

- `pdf2img` 的清晰度只靠 `<input max="4">`。`max` 只约束步进按钮与上下箭头，用户**直接敲 40** 是能填进去的：A4 单页 595pt × 40 ≈ 23800px 宽，canvas 约 3 GB 内存，渲染线程直接崩（窗口白屏），而且崩在"已建好输出目录、写完前几页"之后，留下一堆半成品。改成 `Math.min(4, Math.max(1, raw))`，并在完成状态里补一句「清晰度 40 倍超出 1-4 的范围，已按 4 倍渲染」—— 夹取可以，但不能夹得让用户以为生效了。
- `translate` 把输入 `slice(0, 4500)` 交给引擎，**一个字都不提示**：粘 8000 字，拿到的是只翻了前 4500 字的译文，用户以为全文译完。现在译文首行写明「（原文 N 字，只翻译了前 4500 字）」。

### 162. Hex/ASCII 页的「\x 前缀」选完就失效（同一页第二处双实现）

`text-codec.js` 里「Unicode 转义」一条早就记过"两个 input 监听器各写一套转换、后注册的覆盖先注册的"，Hex/ASCII 这页又踩了一遍：`convertLayout` 的 `onConvert` 自己拼一遍十六进制、`fire2` 再拼一遍。两边唯一的差别正是「\x 前缀」—— 选完前缀时 `fire2` 给出小写 `\xe4\xb8\xad`，但**输入框一有击键**，`convertLayout` 内部的 realtime 监听器改调 `onConvert`，输出立刻变成无分隔的大写 `E4B8AD`，与「无分隔」选项一字不差。用户会以为前缀选项是坏的，而且输出格式在"点选/打字"两条路径上来回跳。

修法：收成单一 `encodeHex(t)`（前缀分支与分隔符都在里面），`onConvert` 与 `fire2` 都调它。补 `H10`（结构：只有一份实现、realtime 走它、前缀分支在内；行为：`\x` 分支给出 `\xe4\xb8\xad`、默认分支仍是 `E4 B8 AD`）。

### 163. 日历翻到 1900 年以前满屏 `undefined`；番茄钟时长能填 0 / 负数 / 9999

两处都是**外部库的"失败值"被当成数据、以及用户输入的数值没夹住**。

- `solarlunar` 对 1900–2100 之外的公历返回数字 **`-1`**（实测 `solar2lunar(1800,1,1) === -1`）。`-1` 是**真值**，而 `life.js` 判空用的是 `!l ? '' : l.dayCn` —— 于是越界月份每一格的农历位置都写 `undefined`；一直点 `‹` 翻过 1900 年，整张日历就变成一片 undefined，点开某天还会得到「undefined年 undefinedundefined」。现在整月通道与逐日兜底两条路径都先把 `-1`/缺字段归一成 `null`，越界月份只显示公历并附一句「超出农历可换算范围（约 1900–2100 年）」，详情卡与「公历→农历」按钮同样改判。
- 番茄钟/倒计时的「专注时长」「休息时长」只靠 `<input min max>`：`max` 只管步进按钮，用户敲 `0` 被 `|| 25` 悄悄换成 25（他以为是 0 分钟）、敲 `-5` 得到 `total = -300`，点开始第一个 tick 就判"到点"（表现是"一点开始就完成"）、敲 `9999` 则这一轮永远结束不了。收成 `readMinutes(el, def, max)` 夹到界面标称范围（专注 1–120 分、休息 1–60 分）。顺带修了「倒计时暂停在 10:00 时把时长改成 5 分再点开始」—— 此时 `remain(600) > total(300)`，不夹回会从 10:00 往下走、圆环进度 >100%。

### 164. PDF 操作的「状态行」从来没人写；分片大小被 `|| 10` 悄悄放大 20 倍

- `pdf-tools` 的 `status` span 从第一版就创建、并塞进「操作」卡片，但合并/提取/拆分/旋转四个操作**都只弹 toast**，从没往里写过。卡片底部永远留一行空白，而 toast 几秒就消失 —— 用户想再看一眼"存到哪了"没有任何依据。现在四条成功路径都写状态行（`✓ 已提取 3 页 → D:\…\x.pdf`），toast 保留。
- `file-split` 的分片大小是 `parseInt(sizeIn.value) || 10`：填 `0.5`（拆日志的常见值）被 `parseInt` 成 `0`，再被 `|| 10` 换成 **10MB** —— 分出来比想要的粗 20 倍，界面上看不出任何原因。现在非数字/非正数直接提示「分片大小必须是大于 0 的数字」，小数按主进程同一口径向下取整到整 MB，并在结果里写明「每片 N MB」。

### 165. 端口扫描最后一刻点「停止」会把状态卡住；PNG + 指定质量是空转组合

- 端口扫描的停止按钮只判 `curJobId`：扫描刚好结束（结果表已经画出来）时点「停止」，状态行先被改成「正在停止…」，`JOB.KILL` 因任务不存在抛错又被 `catch` 吞掉 —— 状态永远停在「正在停止…」，和旁边的结果表互相矛盾。补一个 `scanning` 标记：已收尾时点停止直接说「扫描已经结束」，KILL 之后若发现扫描已收尾再把状态落成「已停止扫描」。
- 图片压缩的「指定质量」+ 输出 PNG 是空转组合：`canvas.toDataURL('image/png', q)` **忽略** quality（本文件「目标体积」分支的注释自己就写着这条），所有 q 值产出的字节完全一样。用户把滑杆调到 10，体积一点没变甚至更大，只会以为工具坏了。现在选到这一组合时滑杆禁用，并在下面一行写明「PNG 是无损格式，质量数值对体积无效：要变小请改用『压到目标体积』，或把输出格式改为 WebP / JPG」。切格式/切模式都会重算，不会残留上一组提示。

### 166. 宽/高输入框写错，整批图片被静默压成 1 像素

两处同一个式子：`Math.max(1, Math.round(+el.value) || 0)`。用户把 `1200` 打成 `12OO`（字母 O）、或只留一个减号，`+value` 是 `NaN` → `|| 0` → `Math.max` 给 **1** —— 于是：

- 「批量处理」把整批图压成 1 像素宽/高，界面照样报「完成」；
- 「视频截帧」导出 1 像素宽的帧序列，`✓ 已导出`。

判空用的是 `el.value`（非空），所以只要框里有一个字符就会走这条链路。现在两处都在**建输出目录 / 弹目录选择框之前**把输入规范成正整数（上限 16384 / 7680），非数字或 ≤0 直接提示「宽/高必须是正整数（留空 = 等比 / 原尺寸）」并中止；留空仍然是"等比 / 原尺寸"。补 `R94-01`（抽帧：校验存在、非法即中止、请求用校验值；批量：校验存在、早于建目录、循环用预校验值）。

### 167. 随机字符串的「长度上限」在 1000 次循环里各弹一次；链条的「包名」能当路径用

- `random-gen` 的 `if (wantLen > len) toast('长度上限 65536')` 写在 `for (i < n)` 的循环体里：长度填 10 万、条数 1000 时，每生成一条就弹一次同一条提示 —— 屏幕被糊满、生成被拖慢。收成只在第一条时提示。
- `chain.js` 的「打包 ZIP」把参数「包名」直接拼进 `dir + '/' + name + '.zip'`：填 `..\..\dcim\2024` 就会把压缩包写到源目录之外。包名是名字不是路径，统一把路径分隔符与 Windows 非法字符（`\ / : * ? " < > |`）换成下划线，纯点号也兜成 `bundle`。补 `R95-01`。

### 168. 文本统计两把尺（码点 vs 码元）；Title Case 把 don't 拆成 Don'T

- 「总字符」按码点算 `[...text].length`，「不含空白」却用 `str.length`（UTF-16 码元）。贴一段含 emoji / 生僻字（各占 2 码元）的文本，**不含空白会比总字符还大** —— 两个数字就并排摆在统计卡里，用户一眼看到自相矛盾。两处统一按码点。
- 「Title Each Word」用 `\b[a-z]` 升首字母，而 `\b` 在撇号前后也算词边界：`don't` → `Don'T`、`it's` → `It'S`。改为只在行首与空白 / 连字符 / 下划线 / 括号之后升首字母（`Don't Stop Now`、`Foo-Bar Baz_Qux`）。补 `R96-01`（结构 + 行为各锁一条）。

### 169. 浏览器演示模式：localStorage 写满后「已保存」是假的

- `js/api.js` 的 `lsSet` 用空 `catch` 吞掉 `QuotaExceededError`，`STORE.SET` 的模拟分支照样 `return true`。浏览器演示模式下 localStorage 只有约 5MB，便签、快捷项、命令收藏写满之后，界面弹「已保存」，刷新或重开页面内容却没了，且没有任何线索可查。
- 修法：`lsSet` 返回布尔；模拟分支写失败时抛「本地存储已满（约 5MB），这次没有保存成功…请清理浏览器数据，或直接运行桌面版」。桌面版走 IPC 不受影响。补 `R97-01`（3 条结构断言）。

### 170. 剪贴板动作面板：600 字预览硬切，看不出后面还有内容

- `js/clip-actions.js` 用 `text.slice(0, 600)` 直接塞进预览框，长日志/报错堆栈会被切在行中间，用户以为剪贴板就这么多，也就不会怀疑后面「插入到编辑器」拿到的是全文。
- 修法：超出时补 `…`，并在预览框下方加一行「预览只显示前 600 字（全文 N 字）；下面的动作会用完整内容」。补 `R97-02`。

### 171. 三栏对比按行号对齐：合并结果会多出一行或丢掉最后一行

- `js/tools/diff3.js` 第 i 行比第 i 行。A 在中间删掉一行、B 没动时：被删那行之后整体上移，前沿几行被标成「仅 A 改」（内容其实对），而末尾多出一个「行数不一致」槽，合并模型默认按基准取 —— **导出文本最后一行出现两次**。A 插入一行时反过来：末尾的「行数不一致」槽选基准得到 null、被跳过，**最后一行丢失**。两种情况都不报错。
- 对齐抽成 `lib/diff3-align.js`：对基准→A、基准→B 各算一次 LCS，把相同行配对、插入行单独成槽（槽位带 `baseNo`，插入槽显示「＋」）。页面改用 `Diff3Align.align3`，并在表头下明说「已按内容对齐」；行数超过 DP 上限（n×m > 400 万）时退回按行号对齐并**明确提示可能错位**。仍不做自动三路合并 —— 冲突照旧由用户在合并模式里逐个决定。
- 顺带修：复制冲突行时空值写成「（无）」、无基准行写「（无基准行）」，不再出现 `第 3 行 / 基准: null`。
- 补 `scripts/test-diff3-align.js`（7 组行为用例：删除/插入/双方同删/双方同改/删除+替换/超限兜底/空值组合）与 `R98-01`（结构 4 条）。

### 172. 批量处理：没有扩展名的源图会写出「没有扩展名」的文件

- `js/tools/media/img-batch.js` 用 `名字.replace(/\.\w+$/, 目标扩展名)` 生成输出名。源图没有扩展名时（截图另存、别的程序导出的临时图）正则不命中，名字原样保留 —— 磁盘上出现一份 JPEG 字节、文件名却没有 `.jpg` 的文件。资源管理器不认、双击打不开，用户以为处理失败。
- 修法：先剥扩展名再**强制拼上实际编码格式的扩展名**（jpeg→.jpg / png→.png / webp→.webp）。补 `R99-01`。

### 173. 进制转换不认 `0x` / `0b` / `0o` 前缀

- `js/tools/convert.js` 先做字符集校验 `/^[0-9a-fA-F]+$/` 再交给 `BigInt`。选十六进制后输入 `0xFF`（绝大多数人就是这么写的）会被判「包含非法字符」并提示「请确认与所选进制匹配」，而输入本身完全正确。
- 修法：只剥掉与所选进制**匹配**的那一个前缀（16→`0x`、2→`0b`、8→`0o`，大小写不敏感），剥完重新校验非空与字符集。补 `R100-01`。

### 174. 哈希校验页再点一次当前标签会跳回另一个标签

- `js/tools/hash.js` 的「文本校验」按钮写成 `switchTab('file' === tab ? 'text' : 'file')`。停在文本页时再点一次「文本校验」，界面直接跳回「文件校验」——用户只会以为点错了按钮或界面在抽风（「文件校验」按钮本身没有这个问题，两个按钮行为不一致）。
- 修法：两个标签各自只切到自己；`switchTab` 里加 `if (tab === t) return`，顺带避免重复设置 `display`。补 `R101-01`。

### 175. 便签勾选写盘失败后仍显示「已勾上」

- `js/tools/life.js` 的复选框先改 DOM 状态再调 `mutate`。`STORE.SET` 失败时 `mutate` 已弹 toast，但异常被 `.catch(() => {})` 吞掉且不重画列表 —— 这一行一直显示勾上（删除线、置灰都没变），用户以为改成功了，下次刷新才发现又变回去。
- 修法：失败时 `load()` 重画一次，让界面与磁盘内容一致。补 `R102-01`。

### 176. 工具参数自动保存失败完全无声

- `js/app.js` 的 `rememberToolParams` 在防抖 flush 里写 `invoke(STORE.SET, …).catch(() => {})`。磁盘满、`hehe-data.json` 被占用时，用户调好的滑块、填的路径只在当前页面生效，重启后静默回默认值 —— 与 R97-01（浏览器模式便签写失败仍报「已保存」）是同一类问题。
- 修法：失败时弹一次错误提示（`app.paramSaveFail`，中英双语），用 `paramSaveWarned` 保证本次运行只提示一次，避免每次输入都刷屏。补 `R103-01`。

### 177. 清除 EXIF 只删第一段 APP1，XMP 里的定位信息还在

- `js/tools/media/exif-view.js` 的 `stripExif` 扫到第一段 `0xE1`（APP1）就重建数组并 `return`。但一张照片可以有**多段 APP1**：EXIF 一段、XMP 一段（Adobe / Google 导出的文件很常见），XMP 里同样能写 GPS 坐标。结果是副本里 EXIF 没了、XMP 还在，界面却提示「已保存无 EXIF 副本」——隐私功能声称成立而实际不成立。
- 修法：扫段时只记录所有 APP1 的 `[start, end)` 区间，循环结束后统一拼接，其余字节原样保留；没有 APP1 时输出与输入逐字节相同。补 `EXIF-5`（`scripts/test-strip-exif.js`，两段 APP1 全删、扫描数据与 EOI 不变）。

### 178. 主进程写 hehe-data.json 失败，界面完全不知道

- `main.js` 的 `flushStore` 是「先改内存、200ms 后落盘」，落盘失败（磁盘满、文件被占用）只 `console.error` 一行。而 `store:set` 在 200ms 之前就已经返回 `true` —— 用户设的选项、写的便签、剪贴板历史看着都保存了，重启后全部回到旧值。这是 R97-01（浏览器模式）与 R103-01（工具参数）的同一个病根：**失败发生在 invoke 返回之后**，渲染层没有机会知道。
- 修法：新增推送通道 `APP.STORE_FAIL`（`app:store-fail`，登记进 `PUSH_ONLY`，两份通道表与 `MIGRATION.TOTAL/MIGRATED` 同步 +1），`flushStore` 的 catch 里用 `storeFailNotified` 保证每次运行只发一次；渲染层订阅后提示「数据文件写入失败…这次的改动可能重启后丢失」（`app.storeFail`，中英双语）。补 `R106-01`。

### 179. 多屏截图拿不到 display_id 时默认取第一路画面，副屏会截到主屏

- `ipc/snip.js` 的 `captureDisplay` 与 `main.js` 的 `SCREEN.CAPTURE` 都写成 `sources.find(s => s.display_id === String(display.id)) || sources[0]`。某些驱动、HDR 或远程桌面环境下所有 source 的 `display_id` 都是空串，于是**在副屏截图会拿到主屏的画面**：遮罩窗铺在副屏、底图却是主屏，用户框出来的内容是错的，而界面一切正常，完全看不出问题（拖出标签的跟手预览同理会显示错的窗口）。
- 修法：只有「整机只有一块屏」或「截的本来就是主屏」时才允许退回 `sources[0]`；多屏且对不上号时明确报错「无法定位当前显示器的画面（多屏时 display_id 不匹配），请把鼠标移到主屏后重试」。补 `R107-01`。

### 180. 批量处理选 PNG 时质量滑杆无效却仍可拖动

- `js/tools/media/img-batch.js` 把质量值传给 `canvas.toDataURL('image/png', q)` —— PNG 是无损格式，第二个参数会被忽略。界面上滑杆照样能拖，用户调到 60 以为文件会变小，输出与原图一模一样，看起来像"这个功能坏了"（`img-compress` 早已按同一口径改过，批量页漏了）。
- 修法：格式选 PNG 时禁用质量输入、置灰，并在旁边写「PNG 为无损格式，质量设置不生效」；切换格式时即时同步。补 `R108-01`。

### 181. 正则替换结果只覆盖前 20 万字符，却没有任何说明

- `js/tools/json-regex.js` 为防回溯爆炸把文本截到 `MAX_TEXT=200000`，匹配结果的状态行有「只测了前 N 个字符」的提示，但「替换结果」卡片里是 `text.replace(...)` 的直接产物——后面被截掉的内容**整段消失**，卡片上没有任何提示。用户把这块复制去覆盖原文件，文件后半段就没了。
- 修法：替换结果卡片下加一行提示，仅在文本确实超限时显示：「只处理了前 200,000 个字符：替换结果不包含后面的内容，不要直接拿它覆盖原文件。」每次计算都按实际长度刷新。补 `R109-01`。

### 182. `check-assertion-count.js --write` 在有脚本失败时照样写基线

- 这是**工具链**的坑，不是产品代码：`--write` 写的是「本次实际 PASS 数」，某个脚本红了（往往正是断言被删/改坏）时，它仍会把偏低的数字拍进 `scripts/assertions-baseline.json` —— 失败被固化进基线，下一轮看着全绿，再没人发现。文档里早就记过这个坑（第十六轮），但一直没有闸。
- 修法：`--write` 前先判失败（跑测试时看退出码；`--no-run` 时看日志里有没有 `FAIL scripts/` 行），有失败就拒绝写入并以 1 退出。实测：人为往日志塞一条 FAIL 后执行 `--write --no-run`，退出码 1、基线总数保持 3184 不变；恢复日志后正常路径仍可写入。补记于此（工具脚本，未加断言）。

### 183. `js/ui.js` 三处文案绕过了 i18n 词典

- 三处都在「用户看不见的第二个路径」上，主路径早就走了词典，所以切换英文界面时表现不一致：
  1. `consumePendingDrop`（保活复用页接住全局拖拽）里「已忽略 N 个不支持的文件」「已跳过 N 个重复文件」是写死中文，而同样的事在 `dropzone.onFiles` 里走的是 `TV('list.ignored' / 'list.dup')`。
  2. `fileList.flushSizes` 批量查完体积回填时写死 `'文件夹'`，而 `fillSize` 的即时路径走 `TT('list.folder')` —— 同一列表里先出现的行显示 Folder、后补上的行显示「文件夹」。
- 修法：三处统一改成同一组 `TV` / `TT` key（含中文 fallback），行为与主路径逐字一致。补 `R110-01`（4 条断言）、`R110-02`（2 条断言）。

### 184. 五个「已声明 i18n: true」的工具页里仍有硬编码中文

- 这几页头部都写了 `i18n: true`、大部分文案也走 `T()`，但各漏了一条 —— 切到英文界面时整页英文、中间蹦出一句中文。逐条扫的是「i18n: true 文件里、非注释、非 name/desc 元数据、带中文、且没走 T/TT/TV 的 toast / textContent / card-title」：
  1. `audio-cut.js` 完成状态 `✓ 已输出：路径（大小）`；
  2. `exif-view.js` 卡片标题 `'照片'`（同文件 filter 名早就用了 `T('照片')`，两处不一致）；
  3. `ffmpeg-setup.js` 下载进度 `下载中 x / y MB（z%）`；
  4. `img-stitch.js` 的 `onReject`：`已忽略 N 个非图片文件`（同样一句在 `img-watermark` 里走的是 `TT`）；
  5. `screenshot-ocr.js` 完成状态 `✓ 识别完成（置信度 N%）`。
- 修法：五处改为 `T(...)`（两处原来 `T` 只接一个参数，扩成 `(zh, vars)` 转发给 `TT`），并在 `js/tools/i18n.js` 对应域补 4 条英文；`照片` 直接复用该域已有条目。**未新增断言**：`scripts/test-tool-i18n.js` 的「调用点原文都有英文」+「英文表里没有孤儿条目」双向校验已能锁住回归（把调用点改回硬编码，表里那条立刻变孤儿而判红），实测 8/8 绿。
- 连带修了一处**测试自身的过紧判据**：`test-i18n-coverage-media.js` 的 I6 用 `/const T = \(zh\) => TT\('/` 判「有没有定义 T」，R111 把两个文件的取词函数扩成 `(zh, vars)` 后它直接判红（gate-r113 因此出现 1 个脚本失败；新护栏照常拒绝写基线，3186 未被污染）。改成 `\(zh(?:, vars)?\)` 并在注释里写明允许的两种签名 —— 它要守的是「有 T 且转发给 TT」，不是某一种参数写法。

### 185. 拖拽文件夹的提示用中文文案当状态判据（翻译后永久卡住）

- `js/ui.js` 的 dropzone：`dragleave` 里靠 `mainEl.textContent === '松开即可导入整个文件夹'` 判断「临时提示是否还挂着」。这句一旦走 i18n（英文界面下是另一串字符），比较恒假 → 提示语再也还原不回 `baseMainText`，用户拖一下文件夹后拖拽区永久显示「松开即可导入整个文件夹」，之后拖单个文件也一样。这是**把可见文案当状态机**的典型，翻译动作本身就会把它弄坏。
- 同时这一片的 5 条文案（松开提示、展开中、展开完成、空文件夹、列表锁定）全是硬编码中文，而 `ui.js` 其余 50 多处早走 `TT/TV` —— 英文界面下拖文件夹会突然蹦中文。
- 修法：改成显式 `dirHintShown` 标志（进/出/落三处维护），文案全部走 `TT('dropzone.dirHint' / 'expanding' / 'emptyFolder' / 'list.locked')` 与 `TV('dropzone.expanded', {dirs, files})`；`js/i18n.js` 中英各补 5 条。补 `R111-01`（7 条断言，锁「不再比对中文」+「标志三处维护」+「五条文案走词典」+「双语都在」）。

### 186. 音频剪辑的「离页/回页」状态机同样用中文正则判断

- 与第 185 条同一类，但这条在**已迁移**的页面里：`audio-cut.js` 用 `/处理中/.test(status.textContent)` 与 `/^已离开页面/.test(...)` 判断「是否在跑 / 是否已离页」。这两句文案都走 `T()` —— 英文界面下是 `Working…` / `Left the page…`，中文正则永远不匹配，后果是：离页时不写「本次结果不再写回」，回来后也不会清，状态行永久停在 Working…（界面像卡死）。
- 全仓同类写法另有 14 个文件、40 余处（`/^已离开页面/`、`/压缩中/`、`/录制中/`…），但那些页面**都还没做 i18n 迁移**，中文文案恒定，正则暂时成立 —— 属于「一旦翻译就会坏」的隐患，已记入「发现但未修」清单，不在本轮批量改（避免 40 处无测试保护的状态机重写）。
- 本轮只修已迁移的 `audio-cut.js`：新增 `statusPhase`（`'' | 'working' | 'left' | 'done'`），开跑置 `working`、成功/失败置 `done`、离页把 `working` 转 `left`、回页把 `left` 清成空。补 `R112-01`（4 条断言）。

### 187. 自启项「禁用」失败时，备份里已经记成「已禁用」

- `ipc/sys-info.js` 的 `autostart:delete`（非永久模式）：原顺序是「先把这一项写进 `autostartBackup`，再 `reg delete`」。删除失败（典型：HKLM 项在非管理员下拒绝访问）时 `runCmd` 抛错、界面弹错误，但 store 里那条备份记录**已经留下**。后果是「已禁用」列表里出现一个其实还在自启的项 —— 用户看到它列在"已禁用"里，会以为关掉了，重启后它照样起来；再点「恢复」也只是重复写一遍同样的值。
- 修法：删前留 `before = bak.slice()` 快照，`reg delete` 包 try，失败时 `storeSet('autostartBackup', before)` 回滚再抛。这样「列在已禁用里」严格等价于「注册表项真的删掉了」。补 `R113-01`（3 条断言）。

### 188. 「手动检查更新」会落进 electron-updater 的默认「自动下载 + 退出静默安装」

- `ipc/update.js` 的 `updateCheckImpl` 里，安装版分支直接 `require('electron-updater')` 后调 `checkForUpdates()`。而 electron-updater 的 `autoDownload` 与 `autoInstallOnAppQuit` **默认都是 true**：用户只是点了一下「检查更新」，发现新版就开始下载 90MB+；下次退出应用时还会静默安装并替换程序。
- 只有 `autoUpdateMaybeDownload`（用户开了自动更新开关、启动时那条）显式把它们置 false。关掉开关的用户点手动检查，正好落进默认值 —— 这与 `canInstall` 的核心约定「下载可以静默，安装必须用户明确同意」直接冲突。同一分支还漏了商店版护栏：商店规定应用内不得有任何自更新动作，而 `shouldAutoUpdate` 的商店判断排第一，手动检查却只判了 `HEHE_PORTABLE` 与 `app-update.yml`。
- 修法：进入分支后先 `autoUpdater.autoDownload = false; autoUpdater.autoInstallOnAppQuit = false;`，条件里补 `process.windowsStore !== true`。补 `R114-01`（3 条断言，同时锁住两条路径各关一次、以及商店护栏的存在）。

### 189. 三栏对比的合并模式：「采用基准」被当成「还没决定」

- `js/tools/diff3.js` 的 `enterMerge` 里，待定冲突数是按 `choice.get(r.i) === 'base'` 算的。而冲突行的**默认**选择正是基准，于是用户明确点了「基准」（这是一个合法决定：保留原稿）之后，徽标仍显示「还有 N 行冲突未决定」。用户会以为自己的点击没生效，反复点同一项；反过来，如果他真想放着不管，也无法区分「没决定」和「决定留原稿」。
- 修法：新增独立的 `decided` 集合，单选变更与「全部采用 A / 全部采用 B」两条批量路径都记进去；待定数改看 `!decided.has(r.i)`。补 `R115-01`（3 条断言）。

### 190. 正则测试页：晚到的 Worker 结果会盖掉新一轮的界面

- `js/tools/json-regex.js` 的匹配跑在 Worker 里（超时 3 秒），而输入是 `debounce(fire, 300)` 连续触发的。上一轮的 promise 不会因为输入变了而取消：改完表达式后它仍会 resolve，把**旧正则**的匹配写进「匹配结果」、把状态行改回旧结论。用户看到的是「新正则匹配到了这些」，据此判断正则写对了 —— 结论直接是错的。全项目其它异步页面（音频剪辑、视频压制、哈希）都有轮次序号，这一页漏了。
- 修法：加 `runSeq`，`fire()` 取 `const token = ++runSeq`，回写入口 `finishWith` 第一行 `if (token !== runSeq) return;`；顺手在每轮开头清掉上一轮的截断提示（`truncHint`），否则它也会残留。补 `R116-01`（3 条断言）。

### 191. 工具卡片的收藏星标键盘够不到

- 首页工具卡本身是 `makeButtonLike(card, …)`（Tab 能到、回车打开），而卡片右上角的收藏星标是纯 `div.tc-star` + click：`stopPropagation` 之后卡片不会打开，但星标自身既不在 Tab 序列里、也没有回车/空格处理 —— 键盘用户能把整个首页走一遍，却**永远收藏不了一个工具**。读屏也没有名称，只念一个装饰性 svg。
- 修法：`makeButtonLike(star, T(on ? 'tool.favorited' : 'tool.favorite'))`（两个键词典里已有，不新增文案）+ `focusable(star)` 给可见焦点环；click 上的 `stopPropagation` 保留，卡片不会被连带打开。补 `R117-01`（3 条断言，同时挡住读屏名称退回写死中文）。

### 192. 端口扫描：参数校验失败后 scanning 永远停在 true

- `js/tools/net-tools.js` 的 `scanOnce()` 把 `scanning = true` 写在「端口为空」「端口数过多」两处 `return toast(...)` **之前**。用户输了个空范围（或全 1-65535 之外）点「开始扫描」→ 立即 return、什么都没跑，但 `scanning` 已经变成 true。之后再点「停止」，走的是 `if (!scanning || !curJobId) → toast('还没拿到任务号，请稍候')` 这条分支 —— 界面明明空闲，却一直说"请稍候"。
- 修法：先 `parsePorts()` 与两条校验，全部通过后再置 `scanning = true`。补 `R118-01`（2 条断言，按源码位置比较：置位必须排在两处校验之后）。

### 193. CLI 把 `hash` 的读取失败退出码改回 0

- `cli/hehe-cli.js` 结尾是 `process.exitCode = main(process.argv)`。而 `cmdHash` 是流式读文件（几百 MB 的安装包不能整读进内存），读取出错只能走 `stream.on('error')` 分支设 `process.exitCode = 1` —— 那时 `main()` 还没返回。随后这行赋值把 1 **无条件覆盖回 0**：`hehe-cli hash 坏文件 || echo 失败` 永远不触发，CI 里会把"一个字节都没读到"当成校验成功。
- 修法：改成 `const code = main(process.argv); if (code) process.exitCode = code;`，保留命令内部已经设好的退出码。补 `R119-01`（2 条断言）。

### 194. 时间戳工具：切「秒 / 毫秒」后反向换算卡片的回显没跟着变

- `js/tools/convert.js` 的 `unitSel` 切换只调 `fireTs()`（时间戳 → 日期），没调 `fireDate()`（日期 → 时间戳）。于是用户在第二张卡片里看着毫秒级选中，回显和「复制上方时间戳」给的却还是切之前的秒级值 —— 差 1000 倍，界面没有任何提示。
- 连带修：`fireDate()` 在日期输入被清空时直接 `return`，旧的 `tsOut` / 回显仍留在界面上，用户点「复制上方时间戳」复制到的是上一次的值。现在清空时一并清掉结果。
- 补 `R120-01`（2 条断言）。

### 195. 乱码修复：「用这个结果重新分析」被自己的防重入挡掉，点了永远没反应

`js/tools/mojibake-fix.js` 的「用这个结果重新分析」在 `render()` 里直接 `analyzeBtn.click()`，而 `render()` 是在 `analyzeOnce()` 内部调用的，此刻 `guard()` 的 `state.busy` 仍为 `true`。`click()` 同步触发被包装过的处理器 → 防重入直接 `return`，什么都不发生。表现是：输入框内容换成了新结果，结果区却还停在上一次分析，控制台零报错，用户只能以为按钮坏了。

修法：`setTimeout(() => analyzeBtn.click(), 0)`，把重跑推到本轮 `finally` 复位 busy 之后。同一类写法全仓扫过一遍：`acl-repair.js` 的自动重查（诊断与修复是两个 guard）、`file-tools.js` 的改后重扫（重命名/去重与扫描是两个 guard）、`sys-tools.js` 的清理后重扫（同上）都不在被占用的那一轮里，只有这一处踩中。

- 补 `R123-01`（2 条断言：推迟调用存在、无同步调用残留）。

### 196. 定时备份：id 还没认领就点「停止」，只改文案不杀任务

`js/tools/scheduled-backup.js` 的备份任务 id 只能从首个 `job:progress` 事件里认领（`COPY_TREE` 的返回值要等复制跑完才回来）。旧实现里 `stopBackup()` 在 `curJobId` 为 `null` 时照样退订、写「已停止：已复制的文件已清理」，然后什么都不杀 —— 主进程那趟复制继续写盘，用户看到的是假结论；离页时又因为 `curJobId` 已清空、`keptJobId` 从未设过，连「后台还在跑」都不会提示。

修法：无 id 时置 `stopPending`，**不退订**；监听器把「补杀」分支放在 `runToken` 检查之前（点停止时已 `runSeq++`，否则唯一一个带 id 的事件会被当成过期事件丢掉），一拿到 id 立刻 `JOB.KILL`，成功后统一走 `stoppedText()`；等待期间状态说「已请求停止…」，并在 `onEnter` 里继续挡住「立即备份」（`stopPending` 时开新任务会把等待中的监听器换掉，补杀永远发生不了）。

- 补 `R124-01`（4 条断言：补杀标记、事件到达先杀、等待期不退订、中间态文案）。

### 197. 日历：开着过夜后仍把昨天标成「今天」，「今天」按钮也跳回昨天

`js/tools/life.js` 的日历页在 `render()` 里 `const today = new Date()` 取一次，之后所有重绘都读这个常量。工具箱是常驻后台的，用户开着过夜很常见：第二天整月高亮仍停在昨天，而「今天」按钮正是唯一的纠正入口 —— 它按同一个旧常量跳转，等于怎么点都回不到今天。修法：`today` 改为可变值，`draw()` 开头重新取；「今天」按钮现取 `new Date()`（按钮可能在两次重绘之间被点，不能依赖 draw 的刷新顺序）。

- 补 `R125-01`（3 条断言：可变 today、重绘刷新、按钮现取日期）。

### 198. 自启页的「刷新」读的是 120 秒缓存，新加的自启项两分钟内不出现

`d06d8ba` 给 `autostart:inventory` 加了 120 秒 TTL 缓存（单次枚举约 4.5 秒）。`js/tools/sys-tools.js` 的 `loadExtra()` 不带 `force`，而「刷新」按钮调的正是它 —— 用户刚在启动文件夹里放了快捷方式、刚启用一个计划任务，点「刷新」后列表原样不动，最多两分钟后才「自己冒出来」。缓存本身没问题（页面首次进入就该走缓存），坏的是「刷新」这条唯一的强制路径没有绕过它。修法：`loadExtra(force)` 透传 `{ force: !!force }`，刷新按钮传 `true`；首次加载仍走缓存。

- 补 `R126-01`（3 条断言：force 形参、透传、刷新按钮传 true）。

### 199. 缓存层的 `force` 会 join「作废前」的在飞查询，刷新按了等于没按

`lib/query-cache.js` 的 `get(force)` 在检查 `inflight` 时没有区分 `force`：后台预热或上一次调用正在跑（单次 1.8~4.5 秒）时，用户点「刷新」只会 join 那次旧查询 —— 拿到的是变更前的快照，而旧查询完成时还会把它写进缓存并把 TTL 推到当下，于是「刷新」之后整整 60/120 秒都看不到变化。修法：`force` 分支先 `gen++` 作废当前代号并自行发起新查询；旧查询完成时因代号不符不再回写。

- `scripts/test-query-cache.js` 新增 QC14（行为断言：force 不 join 在飞旧查询、旧结果不回写），该脚本 14 → 15 条。

### 200. 本轮复核过、未发现缺陷的模块（不要重复走）

- `lib/auto-update.js`（`cmpVersion` 对 `21.0.13+9` / 多段版本、pre-release 的数值段比较正确；`canTransition` 只放行主线，`downloaded → available` 为假是刻意）。
- `ipc/seven-zip.js`（密码参数在 `--` 之前以便 7z 当参数解析、`scrubPwd` 抹掉带引号形式、卷大小 `NaN` 抛错、解压前逐条目校验路径都在）；`ipc/office-convert.js`（soffice 输出名不靠猜、多产出按扩展名挑、COM 失败清半截文件、`ps()` 抛异常也清）；`ipc/scheduler.js`（`armSchedule` 非 loop 一律按 `hhmm`、一次性任务 2^31 上限分段重挂、`schedFire` 三类平级分派）；`ipc/exec-process.js`（电源门禁按整条命令判、`allowNonZero` 语义、进程列表 CPU% 用核数缓存、`killProcessChecked` 查询失败即拒绝）。
- `lib/job-owner.js` / `job-id.js`（`cancelIfOwnedBy` 的 null 归属、`claimId` 只认一个 id）；`lib/net-error.js`；`lib/src-scan.js`（模板字符串里的 `${}` 不解析属于已知限制，调用方都只做「去注释后按行扫」）；`lib/ocr-guard.js`；`lib/archive-process.js`（`stop` 时只判一次输出、截止时间覆盖）；`lib/once-schedule.js`（数值字符串被当时间戳的边缘，`catchup` 策略已挡）；`lib/tab-order.js`；`lib/window-security.js`；`lib/env-catalog.js`（`binDirs` 的 `..` 校验、`safeVersion` 净化）；`lib/env-detect.js`（`py -0p` 两种写法、`where` 只收盘符路径）；`lib/csv-table.js`（`__proto__` 用 `defineProperty`、重名表头改名、`parseRows` 的 `""` 单字段行）；`lib/hw-encode.js`（`cqFor` 默认 crf23、`detectEncoder` 命中即停但 `skipped` 只记「因优先级没测的」）。
- 页面层：`js/tools/diff3.js` 的 `align3` 配对（插入块按序号配对是启发式，但 `kindOf` 的 none/both 判定与 `approx` 回退一致）；`js/tools/lan-scan.js`（`myUnsub` 与共享 `unsub` 分开、`lan` token）；`js/tools/pdf-pages.js` 的 `parseRange`（先夹取再循环、全角逗号、反向区间交换）；`js/tools/text-tools.js` 的 `toCSV`（不用拼正则、Tab 分隔不再漏转义）；`js/tools/office.js` 的 `parseRanges`（反向区间直接报错、去重保序）；`js/tools/launch.js`（`pickOne` 先 resolve 再 close、删除按 name+target+type 兜底）；`js/tools/media/batch-ocr.js`（`ocrPendingUntil` 时间窗、旧批 finally 不清新批）；`js/tools/sys-tools.js` 磁盘扫描的 token 与「先退订再下钻」。
- CSS：`css/app.css` 里的十六进制颜色全部落在主题变量定义里（没有绕过 `var(--*)` 的硬编码），`var()` 引用面与定义面一致；`merge-*` / `wl-*` 类名都是定位钩子或复用 `.tag`。



### 201. 安装版检查更新链接、自启项白名单、空回收站、多路 CPU 与笔记自动保存（R127）

`ipc/update.js` 的更新元数据只补了下载地址，安装版关于页的「检查更新」仍把 `undefined` 拼进链接；补 `RELEASES_URL`/`assetUrl` 等字段并让设置页失败时给可读文案。`ipc/sys-info.js` 的自启项 `DELETE`/`ENABLE` 原来接受任意注册表项，新增 `normAutostartItem` 只放行 Run 白名单；空回收站不再误报失败；`Win32_Processor` 为数组时合并多路 CPU。`js/tools/text-tools.js` 的笔记自动保存补上新笔记与最后一笔，`notesDir` 为空时不再拼出盘符根。`test-round35-fixes.js` 的 `R127-01…04` 锁这五处。

### 202. 端口/局域网扫描的跨窗口进度串扰（R128）

`ipc/net-lan.js` 的 `NET.SCAN`/`LAN.SCAN` 进度没有 token，两个窗口同时扫描会互相 append；现在首条进度为 0，事件带 token，`net-tools` 按 token 过滤并加 `leavePorts` 生命周期，`lan-scan` 离页真正 `JOB.KILL` 并复位按钮。`R128-01` 守 token 与首条 0 进度。

### 203. PDF 预览资源释放、定时任务叠跑、快速扫描失败退订与主窗竞态（R131/R132）

`office.js` 两处、`pdf-plus.js` 一处 pdf.js 文档未 `destroy()`，统一放 `finally`；`test-round35-fixes.js` 的 `R131-01` 锁三处。`js/tools/file-tools.js` 快速扫描失败不退订导致重复 append；`ipc/scheduler.js` 定时备份/清理加 `schedBusy` 防叠跑；`main.js` 的 `send()` 在窗口销毁竞态下不再错误回退主窗。`R132-01` 锁这三处。

### 204. 批量图片 0 像素/大面积、过期 finally 与文档预览离页（R133/R134）

`img-batch` 缩放后宽高夹到至少 1，画布面积超 2.68 亿像素按单张失败；`audio-cut`/`video-frames` 的 `finally` 用本轮序号收口，旧轮不再复位新一轮。`office-doc-preview` 离页后 `previewSeq++`，不再继续逐页渲染。`R133-01/02`、`R134-01` 分别锁这些生命周期。

### 205. 相似图片阈值 0 与音视频信息启动探测（R135/R136）

`img-dedup` 的 `+threshIn.value || 6` 会把用户输入的 0 改成 6；改为先判有限且非空，再夹 0–20。`av-info` 的 `FFMPEG.STATUS` 晚到会覆盖用户已选文件/离页状态，加 `bootSeq` 作废。`R135-01`、`R136-01` 守这两条。

### 206. UI 一致性：笔记分栏、窄窗换行、尺寸列与颜色变量

`css/app.css` 新增 `.notes-split`/`.notes-side`/`.notes-main`，720px 以下侧栏与编辑区各占一行；新增 `.notes-panes` 让编辑区与预览区在窄窗换行；`js/tools/text-tools.js` 去掉内联 `display:flex`/固定 `minWidth`。同时补 `.comp-size`/`.vp-size`（固定最小宽度、右对齐、等宽数字）与 `.wifi-key`（等宽、可选中、可断行）；`dev.js` 差异视图上下文颜色从写死 `#8B949E` 改为 `var(--text-3)`。`R145-01` 锁 `notes-panes` 与 `flex-wrap`。

### 207. 批量重命名起始序号 0（R137）

`js/tools/chain.js` 的参数 `start` 明确 `min:0`，旧写法 `Number(ctx.params.start) || 1` 会把 0 改成 1；改为 `Number.isFinite(startRaw)` 且输入非空，再 `Math.max(0, Math.round(startRaw))`，空/非法才回默认 1。`R137-01` 锁这三点。

### 208. 图片压缩最大宽负数/画布面积/重复编码与图片水印超大图（R138/R139）

`img-compress` 的最大宽输入没有 `min`，`parseInt(...) || 0` 会把 `-100` 当有效宽度，整批图静默输出成 1×1；改为 `mwRaw` 有限且 `>0` 才采用。`drawTo()` 建 canvas 前加 `MAX_CANVAS_SIDE=32767`、`MAX_CANVAS_AREA=268435456`；`encodeTargetBySize()` 原尺寸已达标时 `if (scale >= 1) break;`，不再原地重编码最多 6 次。`img-watermark` 加同一组画布上限，超大原图先报「请先用图片压缩缩小再加水印」。`R138-01`、`R139-01` 锁面积/单边上限与 break。

### 209. 随机数字上限 0 与音视频时间码解析（R140/R141）

`dev.js` 的随机数字上限旧写法 `parseInt(rangeB.value) || 100` 会把 0 改成 100；改为 `aRaw/bRaw` 有限判断，空/非法才默认 100。`ipc/media-ffmpeg.js` 新增 `parseTimeSpec(v,label)`：接受纯秒数、`mm:ss`、`hh:mm:ss`（含小数秒），纯数字先 `Number.isFinite`，冒号段要求非空且有限非负；`CONVERT` 的 `ss/to`、`FRAMES` 的 `ss`、`TRIM` 的 `start/duration` 全部接入。`R140-01`、`R141-01` 锁这些；`test-round25-fixes.js` 的 `R25-14` 同步改断言。

### 210. 视频预览 file URL 转义与时间码空段（R142/R143）

`video-trim` 原来 `'file:///' + p.replace(/\\/g,'/')`，Windows 合法文件名含 `#` 时浏览器把 `#` 后当 fragment，预览黑屏、seek 失效；改为 `encodeURI(...).replace(/#/g,'%23').replace(/\?/g,'%3F')`，与 `pin-2`/`snip-2` 一致。`parseClock` 与 `audio-cut` 的时间解析都拒绝空段：`00:`/`1::2` 不再静默变成 0/62 秒。`R142-01`、`R143-01` 锁这两组。

### 211. 图片水印与批量图片/相似图片的开始按钮状态（R144/R152/R153）

`img-watermark` 的 `wmRunBtn` 从未在开始时禁用、`img-batch`/`img-dedup` 的主按钮也只靠 `running` 挡第二次点击；现在开始即变灰，正常结束、异常、离页都恢复。`img-batch` 还补了 MKDIR 失败与 token 过期两条出口。`R144-01`、`R152-01`、`R153-01` 锁开始/结束/离页三段。

### 212. 批量缩放窄长输出与工具链图片画布上限（R146/R147）

`img-batch` 的 `outW*outH` 面积守卫挡不住 50000×1：面积只有 5 万，但 canvas 单边超 32767 会失败；加单边守卫与可操作文案。`chain.js` 的「图片压缩」和「图片合 PDF」同样把整张图放进 canvas，新增 `guardCanvasSize`，按 32767 / 2.68 亿像素拒绝，工具链按整步失败报告。`R146-01`、`R147-01` 锁两处。

### 213. 音频剪辑时长与无扩展名输出、目标大小压缩超大图（R148/R149/R150）

`audio-cut` 的 `Math.max(0, +toIn.value || 0)` 把 -5/abc 折成 0，主进程把 0 当「不截时长」，实际输出整段；改为 `Number` 有限且非负校验，错误则提示并复位。输出名改为先剥扩展名再拼 `_cut`，无扩展名源不再退回原名。`target-size` 的第一轮 canvas 也按原图尺寸建，超大图在建 canvas 前拒绝，且放在「已达标直接另存」之后，避免误拒不需要重编码的文件。`R148-01`、`R149-01`、`R150-01` 锁这些。

### 214. 图片打乱的窄长图与最终门禁（R151）

`img-scramble` 原面积守卫 `MAX_PIXELS=16M` 挡不住 50000×1，主流程与批量入口都补 `32767` 单边判断。该轮中途门禁 r142 为 **272 脚本 / 3232 PASS / 0 失败**。

### 215. 媒体页主按钮全程状态与 CRF 0（R154–R159）

`audio-cut`、`video-frames`、`batch-ocr`、PDF 转图片、屏幕录制的开始按钮原来只在真正提交任务后才变灰（或完全不变），STATUS 预检、目录选择框、保存框和早退路径期间仍可点；现在都在 `running`/`starting` 置真时立即禁用，在无文件、预检过期、未装 FFmpeg、取消选目录或保存框、非法参数、任务结束和离页时恢复。`av-convert`/`video-press` 的 CRF 解析改用 `Number.isFinite`，CRF 0 这个合法无损档不再被 `|| 23` 吞掉。`R154-01`–`R159-01` 锁这些。最终门禁 r147：**272 脚本 / 3238 PASS / 0 失败**，`scripts/assertions-baseline.json` 写入 **3238**；`test-round35-fixes.js` **169 用例 / 0 失败**；8 个环境跳过脚本不变。lint、typecheck、`test-source-assertions`、`test-reentry-guard`、`test-round30-fixes`、`test-temp-and-ocr` 均通过。

### 216. 录屏会话复位、建目录迟到失败、CRF 0、二维码大图与截图临时文件（R160–R182）

R160 给 `REC.START` 失败回滚、`REC.STOP` 无分段早退、`REC.STOP` 正常 finally 三处都补 `recOut = null`，避免下一次无分段停止返回上一条录像路径；`test-round19-fixes.js` 的 S4 同步允许该行。

R161/R162 把 `img-watermark` 与 `target-size` 的 MKDIR 失败分支改成先判 `wmToken`/`runToken` 是否已过期；用户在创建目录的 await 期间切页时，迟到的失败不再 toast 到新页面，也不会复位新一轮的按钮和 picker。

R163 把 `audio-cut` 的淡入/淡出/增益从 `+value || 0` 改成有限数与范围校验（淡入淡出 ≥0，增益 -96~60 dB），并补 `validity.badInput`：`type=number` 输入框里敲字母时 value 会空成 `''`，只判 `Number('') === 0` 仍会把它当成"留空"。

R164 修主进程 CPU 编码路径的 `String(o.crf || 23)`：CRF 0 是 x264/x265/VP9 的合法无损档。新增 `crfOrDefault`，CPU、webm、硬件失败回退 CPU 三条路径都保留显式 0，只有空值/非数字才回退 23 或 34。

R165 补录屏勾选 GIF 但转码失败时的假成功：主进程把 `gifError` 带回，界面在「已保存」后标注「GIF 生成失败」，不再只报成功。

R166 修 `av-convert` 的纯音频容器 + 「移除音频」组合：选 MP3/WAV 等时禁用并取消该勾选，主进程也加 `!isAudioOut` 兜底，避免 `-vn` 与 `-an` 同时生效产出空文件。

R167 修 `img-compress` 对无扩展名源文件的输出名：原写法 `p.split('.').pop()` 在 `D:\dir\photo` 这类路径上会把整条路径当成扩展名，保留原图时拼出 `photo.D:\dir\photo` 这种非法文件名；改成按 basename 的最后一个点取扩展名，并对隐藏文件/空 stem 兜底，`photo` 仍输出 `photo.jpg`。`test-round35-fixes.js` 的 R167-01 锁这三处。

R168 给 `qr-scan` 的识别入口补 32767 单边 / 1600 万像素上限：`getImageData` 会把整张图读进内存，20000×20000 能申请到 1.6GB，标签页直接崩。同时按文件扩展名给 data URL 正确的 MIME（JPG/WebP/BMP/GIF 不再一律标成 image/png），并把 `decodeImage` 包进 try/catch —— load 回调没人接 Promise，画布失败原先只剩 unhandled rejection。

R169 修 `img-stitch` 的 `toDataURL` 失败只复位按钮、不提示：按钮事件没有接 Promise，内存不足时用户只看到按钮弹回。现在 catch 里按 `runToken` 判序后 toast「拼接失败：…」，过期页面不弹。

R170 修 `screen-rec` 的 `startOnce` 在 `DIALOG.SAVE` 处没有 try：保存框 IPC 失败会变成 unhandled rejection，界面像点了没反应；`start()` 现在自己 catch 并 toast，finally 仍负责复位 `starting`/按钮。

R171 修 `ipc/snip.js` 的三处临时文件/窗口生命周期：建覆盖窗或 `loadFile` 失败时销毁窗口并删掉刚写的全屏临时图；贴图窗创建失败时删掉标注图；旧覆盖窗的 `closed` 回调只在 `snipWinRef`/`snipSrcFileRef` 仍指向自己时才清，避免迟到事件把下一张截图或新窗口一起收掉。`test-ui-dpi-fixes.js` 的 S3/S4 判据同步允许 `win = new BrowserWindow` 的新写法。

R172 修 `img-scramble` 选输出目录的 `DIALOG.OPEN` 没有 try：`ui.guard` 只复位按钮、会重新抛出，失败时原先没有任何提示；现在 catch 里按 `runToken` 判序并 toast「打开目录选择框失败：…」。

R173 修 `screenshot-ocr` 的截图直达 OCR 临时图回收：`window.__ocrPendingPath` 是主进程为「截图后 OCR」专门写的临时 PNG，原实现只读完图、从不删除，用户每截一次图做 OCR，`%TEMP%` 就多一张全屏 PNG；现在 `handleFile(p)` 的 Promise 结束后 `finally` 调 `FS.DELETE` 删除，失败静默，离页早退也照删。

R174 修截图框选越界：鼠标拖出窗口后 `clientX/Y` 会是负数或大于窗口尺寸，选区带负坐标时导出 `drawImage` 取到画布外，输出图左边/上边直接透明；现在选区坐标夹在窗口内。

R175 给截图导出加一次性闸：按住回车会重复触发 keydown、双击保存/贴图也可能在窗口真正关闭前连发两次 IPC，第二次会再写一张临时 PNG 或再弹一次保存框；现在 `finish()` 只认第一次。

R176 给截图启动加并发闸：按住截图快捷键连发两次时，两次都看到「没有旧窗」，各自写临时图、各建全屏窗，后一扇把前一扇顶掉、前一张图没人回收；现在同一时刻只允许一趟 `snipStartOnce`，重复调用返回 busy。

R177 修屏幕捕获空画面：录屏权限被系统拒绝或某些 HDR/远程桌面驱动下 `thumbnail` 为空，原实现照样写 0 字节 PNG 并打开只有遮罩的空白覆盖窗；现在捕获阶段就报「屏幕捕获返回空画面」，不再写空文件。

R178 把截图文字标注从 `<input>` 换成自动长高的 `<textarea>`：单行 input 会剥掉换行，Shift+Enter 虽然往 value 里写了 `\n`，界面却永远只显示一行；现在按 `scrollHeight` 长高（封顶 160px），多行标注可见。

R179 给贴图窗滚轮缩放封顶并按帧合并：连滚几十下会请求出几万像素的透明窗口、每个 wheel 都发一次 IPC；现在以当前屏幕可用区 2 倍为上限，两个方向同一缩放系数，尺寸变更走 `requestAnimationFrame`。

R180 修连续截图 OCR 覆盖临时图：`window.__ocrPendingPath` 被新路径覆盖时，上一张再也没有消费者；现在覆盖前先 `FS.DELETE` 回收。

R181 修贴图页加载失败留下隐藏窗：`createPinWindow` 的 `loadFile` 拒绝时窗口从未 show，不会触发 `closed`，会一直挂在 `pinWins` 里；现在 catch 里销毁窗口，再由 `closed` 清临时图。

R182 修托盘截图的静默失败：托盘菜单原先 `snipStart('annotate').catch(() => {})`，屏幕捕获被权限拦截或空画面时用户完全没提示；现在失败先显示主窗，再走 `tray:err` 弹提示。

最终门禁 r168（加入维护性棘轮后）：**274 脚本 / 3265 PASS / 0 失败**，`scripts/assertions-baseline.json` 写入 **3265**；`test-round35-fixes.js` **192 用例 / 0 失败**；lint、typecheck、`test-source-assertions` 均通过；8 个环境跳过脚本不变。r155/r157 各出现过 1 条 `test-download-entity.js` 的 `fetch failed` 高负载偶发红，单跑与 r158/r159 全量均恢复 8/0，按既有已知偶发项记录，未改测试。

## 筛查方法与边界

- **只读不跑**：没有启动 Electron，没有跑 `HEHE_SMOKE`。所有验证都是纯 Node：把纯函数取出来跑（CSV、mojibake、download、archive-guard、EXIF），或起本地 HTTP server 做端到端（下载实体）。
- **UI 一致性靠对账**：临时脚本把 JS 里出现的 class 与 `css/app.css` 的选择器求差集（脚本已删）。噪音很多（按钮文案被当成类名），逐条人工过滤后只剩 5 个可疑项，其中 1 个是真问题（`.md-view`）、2 个是空转类（已删）、2 个是有意的语义钩子（`danger-locked-enable`、`set-row-detail`，样式靠内联/父类，保留）。
- **不为了"改得多"而动风险高的实现**：`lib/power-gate.js`（命令危险词判定，1025 行）通读后没有改 —— 它的误报代价是拦住合法命令，改动收益不确定。
- 源码断言一律先写明「锁的是」；新脚本的 `readFileSync` 全部换成 harness 的 `readSrc`（`SA-3` 强制）。

### 第三十一轮（R82 这一轮）"零缺陷"的对账清单

这一轮先把能静态对账的"同名两端"全扫了一遍，结论都是对得上，记下来免得下次重复做：

- **图标引用 ↔ 图标定义**：122 个工具的 `icon:`、全部 `iconSvg('x')`/`iconSvgLg('x')`/`ui.icon('x')`、以及 `btn(..., '图标名')` 的第 4 实参，与 `js/icons.js` 的 94 个键求差集 —— 只有 `archive` 一条，已修（第 152 条）。第一遍粗扫报出的 `file-text`/`move-h`/`chev-left`/`git-compare` 是**键名带引号**（`'file-text':`）被正则漏掉的误报。
- **工具注册 id ↔ 页面生命周期名**：122 个注册 id 与 38 个 `registerPageLifecycle(name)` 求差集，6 个对不上（`sched-once`/`dev-timer`/`dev-server`/`text-speak`/`office-convert`/`office-pdfimg`）。查 `lib/page-lifecycle.js` 的签名确认 `name` 只用于诊断、不参与逻辑，判为无害，未改。
- **`window.ui` 导出 ↔ 使用**：渲染层 28 个 `ui.X` 全部在 `ui.js` 的导出表里（导出 38 个），零缺失。粗扫报的 `debounce`/`div`/`escapeHtml` 是导出写成单行大对象、正则只认多行写法导致的误报。
- **i18n 中英两表**：`zh` 与 `en` 各 316 个键，双向差集为空。121 处 `T('key')` 字面量全部命中；粗扫报的 `audiocut`/`hash`/`qr` 等是工具页的域式 `TT(domain, 中文)` 调用，不是全局键。
- **`JSON.parse(d.data)`**：11 处 `job:stream` 解析全部在 `try` 内（`av-convert`/`target-size` 的 `try` 离得较远，逐个人工看过）。
- **媒体批处理页的停止状态**：`img-batch`/`img-compress`/`img-dedup`/`img-watermark`/`batch-ocr`/`img-scramble` 六页都在 `run()` 开头成对复位 `cancelFlag` 与 `stopBtn.disabled`，没有"停过一次就再也停不了"的残留。
- **停止按钮的样式**：15 处「停止」全部 `btn-danger-plain`（列表行内的带 `btn-sm`），与 R76/R77/R79 新增的三处一致。
- **语法与 DOM**：`node --check` 跑过 `js/`+`ipc/`+`lib/` 全部文件（0 失败）；5 个 HTML 页面的静态 `id` 无重复。

## 测试

第三轮把 `test-round35-fixes.js` 从 23 条扩到 33 条，第四轮扩到 37 条，第五轮扩到 42 条（R36-11…R36-19：pdf-plus 加密拦截、pdf.js 密码提示、空目录防重入、定时关机判序、工具链文件级停止、音视频双计、搬家失败卡片、空分隔符、便签写盘失败），第六轮扩到 44 条（R36-20 PDF 列表类名两边对账、R36-21 加密说明与真实行为一致），第七轮扩到 46 条（R36-22 僵尸链接批量清理的失败收敛与 warn 级别、R36-23 `dialog.close` 中英两表齐备）。第八轮扩到 49 条：R37-01（`isEnterCommit` 的两条判据与两个导出面）、R37-02（6 个输入框调用点逐个对账，且命令面板无残留旧判断）、R37-03（失败清单必须绑定目录、渲染时必须比对目录）。第九轮扩到 51 条：R38-01（路由表不能把文件送给不认它的工具：exif-view 不进 png、img2pdf 不许出现在 webp/bmp/gif/tif/tiff/ico/svg、四种无解扩展名不登记、bmp 要带 img-dedup）、R38-02（不收拖入的工具必须给明确提示，且兜底按指纹去重）。第十轮没有往 `test-round35-fixes.js` 里加（67/68 两处要么是纯接线、要么只能靠门禁本身守），改动落在 `test-channels-sync.js`：新增 6h（渲染层 550 处通道引用必须全在表内、且引用数 > 400 防止目录改名后变成空断言），该脚本由 7 条增至 8 条。第十一轮新增的是 `test-expr-eval.js` 第 31 条：括号不配对的三种输入（`5)%`、`5))%`、`(5)%))%`）都必须报中文错且不能是 `RangeError`，并顺带锁住 `(2+3)%` 没被这条兜底误伤（该文件 20 → 21 条）。第十三轮的 3 处改动**当时没有补断言**（只跑了门禁），第十四轮补齐：`test-round35-fixes.js` 从 51 条扩到 54 条，新增 R39-01（`.btn` 自身带 nowrap、子元素收回 normal、`.btn-label` 保留 nowrap —— 三段都要在，少一段就是 83 号缺陷的某种变体）、R39-02（6 个纯 title 控件的调用点 + 4 个键在中英两表都齐备，并锁 bigram「Speaking rate」而不是松散的 `Rate`）、R39-03（`fmtDate` 的三道防御：空值拦截、Invalid Date 拦截、"拦下之后真的 `return '-'`"）。这三条都是"上一轮改了但没人守"的典型 —— 属于复核产出，不是新缺陷。第十五轮加了一条 R40-01：`MERGE_PARTS` 的 `JSON.parse` 必须包 `try`、失败要报中文归因、`ENOENT` 要单独一句（`test-round35-fixes.js` 54 → 55 条）。第十六轮加了两条：R41-01（`WRITE_FILE_B64` 拒绝非字符串与空 base64，且正常路径仍走原子写）、R41-02（拼接页不留空 if、进度文案走 T、两个前缀词表都在），该脚本 55 → 57 条；同时 `test-round30-fixes.js` 的 R30-17 随文案迁移同步改了判据（判据放宽为短距离通配，锁的语义不变）。第十七轮加了两条：R42-01（相似图查找的进度必须 `(i+1)/n` 且无旧写法残留）、R42-02（图片水印页的 `i18n: true` 标记、`T` 别名、词表域、`MIGRATED` 登记、占位符四件都要齐 —— 少任何一件就是第 93 条描述的那种"只打标记不翻译"），该脚本 57 → 59 条。截至 R158，`test-round35-fixes.js` 为 **182 用例 / 0 失败**（R160–R172 已包含在内）。

第六轮另外补了两处纯函数的行为断言：`test-safename.js` +3（`U+202E` 双向控制符、`\x7f`、笔记名同一路径）、`test-temp-names.js` +1（`10c2` 录制分段目录与 FFmpeg 安装包同毫秒不撞名，并回验白名单仍命中）。

第二十二至二十三轮补了 5 条：R54-01（屏录页离页后不得由迟到的 `camOn` 重新打开摄像头 —— `disposed` 标记必须在 `startPreview` 首行、`await stopPreview()` 之后、`resolveDeviceId` 之后、`camOn` 入口四处生效，且 cleanup 置真 / onEnter 复位）、R55-01（`TARGET.COMPRESS_AV` 的两处提交必须各自降级：`copyFile` 与 `moveFile` 失败只记这一条，并且失败分支必须 `results.push` + `done:true`）、R56-01（加密压缩的 `runCmd` 必须包 `try` 并走抽出的 `scrubPwd`，`runSeven` 也要复用同一个函数）、R57-01（剪贴板历史的置顶/删除在写盘失败时回滚，删除必须先写盘再删图片）、R58-01（收藏写盘失败要回滚成原状、最近使用写盘失败不得冒泡、`hotkeys` 与 `toolOrder` 两段读取不得再互相嵌套）。`test-round35-fixes.js` 71 → 76 条。

第二十四轮补了 1 条：R65-01（定时备份必须与清理**平级**分派，`fireClean` 体内不得再出现 `copyTreeImpl`，备份失败必须发通知），`test-round35-fixes.js` 76 → 77 条；另新增 `scripts/test-store-shape.js` 9 条（SS1–SS9，逐条锁住「结构错换成默认类型、结构对一字不动、未知键保留」）。

同轮还同步了一处既有断言的锚点：`test-regressions.js` 的「P3 定时清理保留 24 小时内的临时产物」原按 `if (s.type === 'clean')` 到 `} else { send('sched:fire'` 切片，清理逻辑抽成 `fireClean(s)` 后切片落空（切到文件末尾、且锚点在函数之后）→ 假红。改为按「`fireClean` 到 `fireBackup` 之间」切片，三条断言（保留窗口 / mtime 比对 / 跳过计数）语义一字未改，只把锚点跟上实现。

第二十五至二十七轮（R66–R68）：`test-err-human.js` 17 → 20 条（E18 把目录当文件读、E19 该是目录却不是、E20 只读介质）；`test-round35-fixes.js` 77 → 81 条 —— R66-01（`sys:stats` 的 `memPct` 必须在数据出口夹 `totalMem > 0`，且不得残留会产 NaN 的裸算式）、R67-01（定时备份页必须订 `job:progress` 并按 `kind === 'backup'` 过滤、首个事件必须认领 `curJobId`、主进程开跑前必须补发 0 进度）、R67-02（`DIR_CHILDREN` 的 children 项必须带 `mtime`，且目录项也要取 `mtimeMs`）、R67-03（增量备份的停止文案不得沿用全量的「已清理」）。

- 新增 `scripts/test-strip-exif.js` 4 条（正常 / 填充 / 段长 0 / 无 EXIF，逐字节比对）。
- `test-round35-fixes.js` 扩到 21 条（含 R35-20 缩略图缓存）。
- `test-ui-consistency.js` +1（UC6）。
- `test-backup-copy.js` +2（B10 全量覆盖不留 `.hehe-old-*`、B11 用 brokenFsp 让第 2 次 rename 抛 EPERM，断言旧备份原样改回）。
- `test-download-entity.js` +2（目标已存在覆盖、孤儿分片不 EEXIST）。
- `test-archive-guard.js` +1（同名条目）、`test-mojibake.js` +1（私用区中段）、`test-job-continue-wiring.js` +1（KC5b）+ `CANCEL_FNS` 检查。
- `test-icon-consistency.js` +1：新用例「界面引用的图标名在 js/icons.js 里都有定义」，覆盖 `icon:'x'`、`iconSvg('x')`/`iconSvgLg('x')`/`ui.icon('x')`、以及 `btn(文字, 类, 回调, '图标名')` 的第 4 个实参（按顶层逗号切参数，跳过嵌套箭头里的逗号）。加这条之前全仓只有一个真命中：`scheduled-backup` 的 `archive`，见第 152 条。同时按该文件自己的提示把 emoji 基线 33 → 32，并把注释里写死的「89 个图标」改成不写数字（现在是 94 个）。
- 既有断言随实现同步：`test-round20-fixes.js` 的 `save()` → `save(opts)`、`test-temp-names.js` 登记两处新增 rename、`test-round34-fixes.js` 匹配 `T('jobs.notOwner')`。

第四轮追补（R84–R88）：`test-cli.js` 15 → 17 条（CL16 目录、CL17 超 64MB 稀疏文件）；`test-round35-fixes.js` 95 → 99 条（R85-01 页码范围交换、R86-01/02 缓存 force 贯通、R87-01 首个超时即中止、R88-01 批量 worker）；`test-regex-worker.js` 14 → 16 条（RW15 批量结果同序不串味、RW16 超时定位）；`test-file-unlock-release.js` 10 → 12 条（UL11 复核失败不得说成已解锁、UL12 通道与界面都带上 recheckFailed）。其中 RW16 与 RW15 是**行为**断言（真的起 worker 跑、真的撞超时），不是源码匹配。

## 本轮改动的实机点验清单（本任务按要求不跑实机）

以下都是「只能靠真实点击确认」的修复，代码与断言已绿，但请在实机上各点一遍：

1. **检查更新**（R114）：关掉自动下载后点「检查更新」，任务管理器里不应出现 90MB+ 的下载；退出应用不应自动安装。
2. **三栏对比 → 合并模式**（R115）：对一行点「基准」，徽标上的「还有 N 行未决定」应立刻减 1；「全部采用 A/B」应清零。
3. **正则测试**（R116）：快速改表达式或文本，旧结果不得回写；状态行不残留上一轮的截断提示。
4. **工具卡星标**（R117）：Tab 能聚焦星标，回车/空格切换收藏，读屏名称随状态变化；按回车不应顺带打开工具。
5. **端口扫描**（R118）：范围留空或超限点开始，再点「停止」，不应提示「还没拿到任务号」。
6. **CLI**（R119）：`hehe-cli hash` 读一个被独占/已删除的文件，退出码应为 1。
7. **时间戳工具**（R120）：切秒/毫秒后「日期 → 时间戳」回显与复制值同步；清空日期后不应还能复制到旧值。
8. **乱码修复**（R123）：点「用这个结果重新分析」，输入框换成新结果后应真的再分析一轮（结果区刷新，而不是停在原结果）。
9. **定时备份 → 停止**（R124）：开始后立刻点「停止」，状态应是「已请求停止…」并在片刻后变成「已停止」；任务指示器里不应还有备份在跑。
10. **日历**（R125）：把系统时间跨过零点（或改日期）后点「今天」，高亮的应是今天而不是昨天。
11. **自启项刷新**（R126）：在启动文件夹里放一个快捷方式，点页面上的「刷新」，新项应立即出现（不再等 120 秒缓存）。
12. **缓存层刷新**（R199）：还原点页在「读取中」时连点「刷新」，最终展示的应是刷新之后的列表，而不是更早那次查询的结果。
13. **安装版检查更新**（R127）：关于页/设置页的链接不应出现 `undefined`；空回收站、CPU 多路信息、笔记自动保存（含新建笔记与最后一笔）各点一遍。
14. **端口/局域网扫描**（R128）：两个窗口同时扫描时进度不串；离页后停止按钮真的杀任务，回来可重新开始。
15. **PDF 预览与连续处理**（R131/R134）：打开/关闭大 PDF 多次，内存不应持续上涨；预览页离页后不再继续逐页渲染。
16. **批量图片/音视频**（R133/R138/R139/R141/R146）：批量缩放 0 像素源、超大画布、水印超大图、音视频时间填 `00:30`/`00:01:30`、输出 50000×1 等边界各试一次。
17. **图片/相似图/音频/视频/OCR/录屏工具按钮**（R144/R148/R149/R152–R166）：开始后主按钮应变灰，结束/离页/异常/取消选目录或保存框后恢复；音频时长/淡入淡出/增益填 `-5`/`abc` 应报错而不是静默按默认值处理；CRF 填 0 应保持 0（主进程 CPU/webm/硬件回退三条路径都不能吞）；音频容器选 MP3 等时「移除音频」应禁用并取消；录屏勾了 GIF 但转码失败时状态栏要标出失败；录屏停止后再无分段停止不应返回上一条录像路径。
18. **工具链**（R137/R147）：起始序号填 0 应生成 `file-000`；工具链图片压缩/合 PDF 拖入超大图应报可操作错误，不白屏。
19. **目标大小/图片打乱/视频预览**（R150/R151/R142）：超大原图应提示先压缩；窄长图应被拒绝；文件名含 `#`/`?` 的视频预览能正常 seek。
20. **笔记窄窗**（R145）：把窗口拖到 500–700px，编辑区与预览区应换行而不是压成一条；侧栏独占一行。

## 门禁

- **`npm run lint`：0（第十轮开始时是 4，见第 68 条）**
- **`npm run typecheck`：0（第十轮开始时是 3，见第 68 条）**
- 完整 `node scripts/check-assertion-count.js --write`（R166 的最终代码）：**272 个脚本 / 3261 条 PASS / 0 失败 / 全部通过**。历史（R142 时 272/3232，R89 时为 3155；R90–R91 新增 R90-01、R90-02、H10、M22 四组断言 → 3159；R97–R103 又新增 R97-01、R97-02、R98-01、R99-01、R100-01、R101-01、R102-01、R103-01 八组断言 → 3179，EXIF-5 另 +1 → 3180，R106-01 → 3181，R107-01 → 3182，R108-01 → 3183，R109-01 → 3184，R110-01/R110-02（`js/ui.js` 三处 i18n 漏网）→ 3186，R111-01 → 3187，R112-01 → 3188，R113-01 → 3189，R114-01（手动检查更新的 electron-updater 默认值）→ 3190，R115-01（合并模式的「已决定」集合）→ 3191，R116-01（正则页轮次序号）与 R117-01（收藏星标的键盘可达性）→ 3193，R118-01（端口扫描扫描标记）与 R119-01（CLI 退出码）→ 3195，R120-01（时间戳工具的单位切换）→ 3196，R123-01（乱码修复的重新分析）→ 3197，R124-01（备份停止的补杀）→ 3198，R125-01（日历跨日）→ 3199，R126-01（自启刷新绕过缓存）→ 3200，QC14（force 不复用旧查询）→ 3201，此后 R127–R182 的回归 → 3261，`test-round35-fixes.js` 现 192 个用例，`test-diff3-align.js` 7 个用例）。此前：第二十七轮 3118；第二十八轮 3121；第三十轮 3123；R76-01 → 3125；R78-01 → 3126；R79-01 → 3127；R80-01 → 3128；R81-01 → 3129；图标名定义 → 3130；R83-01/02 → 3132。注意 `test-round35-fixes.js` 自身的「结果: N 通过」是**用例数**（`t()` 数），不是 `assert.ok` 条数，两个数字不能直接相加 —— 本轮末尾它报 134 个用例、断言比用例多）。口径修正：先前的「3118 → 3121 → 3123」两次中间态里，`test-round30-fixes.js` 的 R30-22 一度因第 143 条的实现变更而红（判据还锁着旧布尔量 `ocrPending`），随实现同步更新后恢复绿；这一条属于"改了实现但没人守"的典型，已在测试段记明
- `test-source-assertions.js`：6/6 PASS（新增的源码匹配断言都补了「锁的是」；SA-3 无新增违规 —— 全部走 `readSrc`）
- 断言基线 `scripts/assertions-baseline.json` 已 `--write` 重拍（R166：**3261**，272 个脚本；8 个脚本照旧因环境跳过：dir-move ×2、env-userenv-read、packaged-assets、acl-diagnose-e2e、aux-csp、file-unlock-e2e、ui-dpi-fixes）。
- **本轮踩到的坑要记下来**：`--write` 在存在失败脚本时**照样会写基线**（它写的是"实际 PASS 数"）。第十六轮第一次重拍写进 3056 时，`test-round30-fixes.js` 其实是红的（R30-17 的判据没跟上文案迁移），第二次又因为 SA-4 红了一次。判定"绿"必须看 `reports/test-output.log` 末尾的「全部通过 / 失败 N 个」，不能只看基线数字。**这个坑现在已在源头堵住**：`check-assertion-count.js --write` 检测到失败脚本时 `exit(1)` 且拒绝写基线（R110–R111 之间补的护栏，实测人为塞一条 FAIL 后基线仍保持旧值）。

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

第二十至二十四轮（R53–R65，本轮这条线连续追加的深查）追加：`js/ui.js`、`js/app.js`、`js/drop-open.js`、`js/i18n.js`（`toast.favFailed` 中英两键）、`css/app.css`（`.status-err` 的 `overflow-wrap`）、`js/tools/{env-manager,file-tools,net-tools,office,sys-tools,target-size,text-tools,hash,life,file-unlock,convert,security,qr}.js`、`js/tools/media/{av-convert,av-info,exif-view,ffmpeg-setup,img-batch,img-compress,img-scramble,img-watermark,screen-rec}.js`、`ipc/{media-ffmpeg,office-convert,seven-zip,snip,scheduler}.js`、`lib/{regex-worker,store-shape}.js`（后者为新增）、`main.js`（内容搜索传 `gi`/`g`、电池健康度夹 100、`loadStore` 接结构规整）、`js/splash.js`、`scripts/test-round35-fixes.js`（R54-01…R58-01、R50-01 内 `'gi'` 断言）、`scripts/test-regex-worker.js`（RW13/RW14，11 → 14 条）、`scripts/test-destructive2.js`（`fnBody` 跳过参数列表，26 → 27 条）、`scripts/test-store-shape.js`（新增 9 条）、`scripts/test-regressions.js`（P3 切片锚点随 `fireClean` 拆分同步）、`scripts/test-release-title.js`（假 GitHub 响应加 `Connection: close`）、`scripts/assertions-baseline.json`（重拍）。

第二十五至二十七轮（R66–R68）追加：`lib/err-human.js`（三条新规则：`PATH_IS_DIR` / `PATH_NOT_DIR` / `DISK_READONLY`）、`main.js`（`sys:stats` 的 `memPct` 在出口夹 `totalMem > 0`）、`ipc/fs-ops.js`（`COPY_TREE` 开跑前补发 0 进度、`DIR_CHILDREN` 的目录项补 `mtimeMs`）、`js/tools/scheduled-backup.js`（改订 `job:progress` 并按 `kind` 过滤、首个事件认领 `curJobId`、增量停止文案分叉、`renderTable` 改对象签名、`loadHistory` 与成功路径解耦、去掉 `progressEl` 的死参数）、`scripts/test-err-human.js`（E18–E20，17 → 20 条）、`scripts/test-round35-fixes.js`（R66-01、R67-01…R67-04，77 → 82 条）、`scripts/assertions-baseline.json`（重拍 3118）。

本轮追加（R71–R75）：`js/tools/pdf-pages.js`（141 的区间夹取）、`js/tools/media/audio-cut.js`（142 的起点单位与 `mm:ss` 折算）、`js/tools/i18n.js`（142 的两条新文案，删掉孤立的「起点」）、`js/tools/media/batch-ocr.js`（143 的 `ocrPendingUntil` 时间窗，两处 `onLeave` 分支）、`js/tools/media/img-dedup.js`（144 的汉明距离剪枝）、`ipc/media-ffmpeg.js`（145 的 `ffprobe` 解析归因）、`js/tools/net-tools.js`（`JOB.KILL` 的 `try/catch` 改成 `.catch()` —— 未 `await` 的 Promise 落在同步 `try` 里捕不到）、`scripts/test-pdf-pages.js`（PP11，10 → 11 条）、`scripts/test-temp-and-ocr.js`（OCR2 判据更新 + 时间窗断言，6 → 7 条）、`scripts/test-round30-fixes.js`（R30-22 判据随 143 同步）、`scripts/test-round35-fixes.js`（R71-01、R72-01、R74-01、R75-01，82 → 85 条）、`scripts/assertions-baseline.json`（重拍 **3123**）。

本轮再追加（R76–R77）：`js/tools/file-tools.js`（146 的查重「停止」按钮 + 从 `job:progress` 认领 `dedupeJobId`、`finally` 成对复位；另顺手把「保留第一个删除其余」的确认框补上「（不进回收站）」，与同页另一个删除入口口径一致）、`js/tools/lan-scan.js`（147 的「停止」按钮、`stopRequested` 特判取消、按实现改正注释）、`ipc/net-lan.js`（147 的注释纠正）、`scripts/test-round35-fixes.js`（R76-01、R77-01，85 → 87 条 / 88 个用例）、`scripts/assertions-baseline.json`（重拍 **3125**）。

本轮再追加（R78）：`js/tools/net-tools.js`（148 的「还原 Hosts」补 `danger: true` 与「原内容会被替换、不进回收站」）、`js/tools/launch.js`（148 的「删除快捷项」补 `danger: true` / `okText`）、`scripts/test-round35-fixes.js`（R78-01，87 → 88 条 / 89 个用例）、`scripts/assertions-baseline.json`（重拍 **3126**）。

本轮再追加（R79）：`js/tools/net-tools.js`（149 的端口扫描：`scanOnce` + `guard` 防重入、`kind:'ports'` 进度订阅、`curJobId` 认领、`stopRequested` 特判、`JOB.KILL` 停止按钮与布局）、`scripts/test-round35-fixes.js`（R79-01，88 → 89 条 / 90 个用例）。

本轮再追加（R80）：`js/tools/pdf-pages.js`（150 的「另存为」`guard` 防重入 + 生成期间置灰）、`scripts/test-round35-fixes.js`（R80-01，89 → 90 条 / 91 个用例）。

本轮再追加（R81）：`js/tools/media/img-scramble.js`（151 的 `MAX_PIXELS` 改十进制 + 提示改成「1600 万像素」）、`scripts/test-round35-fixes.js`（R81-01，90 → 91 条 / 92 个用例）。

本轮再追加（R82）：`js/icons.js`（补 `archive`，152）、`scripts/test-icon-consistency.js`（新增「图标名必须已定义」用例，emoji 基线 33 → 32，注释去掉写死的图标数）、`scripts/assertions-baseline.json`（重拍 **3130**）。

本轮再追加（R83）：`js/tools/sys-tools.js`（153 的周期任务行：删除加 `confirmBox(danger)`、`backup` 类型独立描述与「备份」标签）、`scripts/test-round35-fixes.js`（R83-01 / R83-02，91 → 94 个用例）、`scripts/assertions-baseline.json`（重拍 **3132**）。

本轮再追加（R84）：`cli/hehe-cli.js`（154：`cmdCsv` 补目录判断与 64 MB 上限，帮助行注明上限）、`scripts/test-cli.js`（CL16 / CL17，15 → 17 个用例）、`scripts/assertions-baseline.json`（重拍 **3134**）。

本轮再追加（R85）：`js/tools/pdf-plus.js`（155：两处页码范围统一容错反向区间与 `~`）、`scripts/test-round35-fixes.js`（R85-01，94 → 95 个用例）、`scripts/assertions-baseline.json`（重拍 **3135**）。

本轮另外做了五项"全局对账"，结论是**零缺陷**（有据可查，不是"没查"）：IPC 契约（195 个 handler 与 432 处 `invoke` 的形参/实参形态，0 错配）、`require` 解构 vs `lib` 导出（80 个文件，可疑 17 条全为解析器误报）、store 键读写对账、CSS 类名对账（296 个类名 vs 330 个定义，31 个"未定义"全是定位钩子或 aux 窗口内联样式）、全局 `addEventListener` 与 `setInterval` 的配对（11 个文件的 15 处偏差全是单例绑定或 aux 窗口，无页面级泄漏）。`lib/mojibake.js` 另跑了一组真实样本（正常中文 / 纯 ASCII / UTF-8 当 Latin-1 / 含 U+FFFD / 空串 / 幂等），8/8 行为正确。临时脚本用完即删。


## 发现但未修（需要产品决策，不是"没看到"）

> 第十四轮没有新增未修项：这一轮扫描到的疑点（jobs 终态、表格列宽、`new Date('0')`、icon 按钮读屏名）都被逐条证伪或判定为收益低于成本，理由见第 84、85 条。第十五轮只修了第 86 条（清单解析归因），也没有新增未修项 —— 空 `catch` 共 156 处但绝大多数是"销毁/隐藏/清理"这类幂等操作（空 catch 是正确写法），逐个核对收益极低。第十六轮新增一条待办（原第 9 项：`img-watermark.js` 整页未接 T），**第十七轮已完成**，该项已删除。第十八轮也没有新增未修项：i18n 一致性审计扫出的 4 个文件全部当场修完，类名对账的 32 个命中里 31 个是假阳性、1 个已修。第十九轮同样没有新增：187 处错误出口全部当场改完，只有 `test-download-entity.js` 的高负载偶发记在下面第 9 项单独观察。**本轮新增第 10–13 项**（i18n 迁移范围、`power-gate` 一种 `^` 拼接形态、canvas 取上下文不判空、`batch-ocr` 的技术债），四项都写明了"为什么这轮不做"。下面 15 项是各轮留下、需要产品决策或真机隔离验证的。

1. **`js/tools/office.js` 的大 PDF 处理**：合并/提取/拆分/旋转全部走 `READ_FILE_B64`（主进程 64MB 上限 + 整文件转 base64 + `arrayB64` 累积二进制字符串）。几百 MB 的 PDF 必崩或必被拒。正解是主进程流式处理 PDF，属功能开发（要引入新的依赖或自己写流式解析），本轮不强行做。
2. **媒体三页（`av-convert`、`video-press`、`video-trim`）仍是"离页无条件 kill"**：它们没有接入 `shouldKillJob` 的续跑机制。正确接入需要"回页重新订阅进度 + 重新接管取消按钮"，是一整块功能，风险不可控。
3. **`lib/page-lifecycle.js` 的 `beginRun` / `trackJob` / `killJobs` 全仓没有页面调用**：`js/page-lifecycle-boot.js` 是空壳，实际接线走 `registerPageLifecycle` 内部的 `App.onCleanup/onEnter`（页面级 `onLeave` 仍然生效）。要真正接管各页需要逐页改造，列入待办而非本轮。
4. **笔记的 `toCSV` 仍在界面闭包里**：CSV 解析已与 CLI 合并（`lib/csv-table.js`），但"生成 CSV"只有界面一份，CLI 没有导出。属功能补齐。
5. **剪贴板历史图片仍以完整 base64 读回**：本轮只做了缓存（避免重复读盘），真正的缩略图生成需要主进程侧 resize，收益不如缓存直接。
6. **13 个"纯粘贴型"工具不支持拖放**（第九轮第 65 条）：`text-stats`/`text-batch`/`case-convert`/`csv-json`/`local-notes`/`json-format`/`regex-test`/`html-entity`/`unicode-convert`/`diff-tool`/`markdown-preview`/`diff3`/`img-dedup`。本轮只做了"失败可见"（明确提示改手动粘贴），真正支持拖入要逐页接 `READ_FILE_TEXT`/`READ_FILE_B64`、并处理编码与超大文件，属功能开发。整个"文本 / 数据"分类的路由现在实质上只能起"告诉你该用哪个工具"的作用。
7. **`.ts` 同时是 MPEG-TS 与 TypeScript**：路由到音视频（ffmpeg 确实能读 MPEG-TS）。因为候选是两个、会弹面板、可以取消，按"歧义交给用户"的原则保留；真要区分只能靠嗅探文件头，成本与收益不匹配。
8. **正则测试页的回溯爆炸（ReDoS）—— 只剩批量替换一处**（第十二轮第 75 条的另一半）：**正则测试页与内容搜索已改走 `lib/regex-worker.js`**（Worker + 3 秒超时 terminate，本轮还修了它对非 global 正则的死循环），剩下的风险点在 `js/tools/file-tools.js` 的批量重命名/替换 —— 同样是"用户正则 + 用户文本"，同样是同步 `replace`。`(a+)+$` 这种表达式对三十个字符就能跑几十秒，而同步正则一旦开始无法中断。改造要把逐文件循环异步化、并接进度/取消/超时跳过，涉及写文件路径；收益是"卡住 UI"、不是"损坏数据"，风险收益比不划算，留待单独一轮。
9. **`scripts/test-download-entity.js` 在高负载下偶发 2 条红**（第十九轮观察）：报 `下载失败（已重试 6 次）：fetch failed`，失败的两条都是"同一 URL 第二次请求"的用例（换版重下、错误 Content-Range 丢弃）。单独连跑 3 次全绿，把 `TEMP` 改到工作区再跑也全绿；`run-tests.js` 是串行 `execFileSync`，`listen(0)` 也是随机端口，不存在端口竞争。判断是 `closeAllConnections()` 与前一条用例的 keep-alive 连接碰撞导致的连接层偶发，**不是产品缺陷**（没碰 `lib/download.js`）。处理方式：先记录观察；若后续多轮都在同一位置复现，再考虑给 `serve()` 加"等连接池冷却"或让该脚本显式 `Connection: close`。
10. **34 个工具页完全没有 i18n 迁移**（本轮量化）：`js/tools/` 与 `js/tools/media/` 下共 34 个文件 `T()` 调用为 0，而中文硬编码从 250 字（`launch.js`）到 3736 字（`sys-tools.js`）不等，最大的几个是 `sys-tools`（3736）、`file-tools`（2310）、`pdf-plus`（1022）、`text-tools`（952）、`dir-move`（904）、`office`（855）、`net-tools`（854）。这些页面在英文界面下会整页中文。这不是"漏了一处"，而是**迁移范围**：设置页的语言说明与 `scripts/test-tool-i18n.js` 的 `MIGRATED` 名单都只覆盖已迁移的那 12 个页面。补齐需要逐页提取数千条文案并写两份词表，属独立工程，不宜混在缺陷修复里做。要做的话建议按"用户最常用"排序分批（`file-tools` → `sys-tools` → `text-tools`）。
11. **`lib/power-gate.js` 对「cmd 转义符拼出的命令名」仍有一种形态认不出**（观察，未改）：`p^o^w^e^r^s^h^e^l^l Stop-Computer` 之类经 `^` 拼接的写法，`normalizeCommand` 里确实有 `s.replace(/\^([\s\S])/g, '$1')` 先剥转义，但剥完之后的判定路径没有命中。**本轮没有改这个文件**：验证它需要实际执行关机类命令去确认"确实被绕过"还是"只是判定面更窄"，而这类验证被平台安全策略禁止（任何涉及关机/重启的命令与脚本都不允许执行）。字面上看它属于"我们判得更严"还是"漏判"，必须靠实测才能定论，凭静态推断改判定面反而可能引入误拦。留给能在真机上做隔离验证的一轮。
12. **`canvas.getContext('2d')` 全仓 18 处都没有判 `null` 就直接用**（观察，未改）：Chromium 在画布面积超过实现上限（约 2.68 亿像素）时会返回 `null`，紧接着 `ctx.fillStyle = …` 会抛 `TypeError`。逐处核对后判定**收益低**：`img-stitch` 已有 `MAX_SIDE`/`MAX_AREA` 双护栏并给出可操作提示；其余 17 处要么画布尺寸来自图片自身（合理），要么整段在 `try` 里、失败会被记成"这一张失败"而不是白屏。真正会白屏的路径不存在，全仓加 18 个判空只会是噪音。
13. **`batch-ocr` 用的是 `Tesseract.recognize` 便捷封装，拿不到 worker 句柄**（技术债，未改）：`screenshot-ocr` 已经改成显式 `createWorker` 并在超时/换图/离页时 `terminate()`，而批量页仍是便捷封装 —— 库没有 abort 接口，超时后 worker 只能等它自己结束。第 143 条的"时间窗"是**在不改这一点前提下的正确补丁**（窗口内不许再起第二批）；彻底解决要把批量页也改成显式持有 worker 并逐个 terminate，属于中等规模改造，风险高于收益，留待单独一轮。
14. **导出的 CSV 没有防公式注入**（观察，未改）：`js/tools/text-tools.js` 的 `toCSV` 只做 RFC 4180 转义（分隔符/引号/换行），字段以 `=`/`+`/`-`/`@` 开头时不会加前缀，用户拿 Excel 打开可能被当成公式执行。判定**低风险、不改**的理由：这是通用「粘贴 → 生成 CSV」转换器，数据是用户自己的内容，静默给单元格加 `'` 前缀会改变用户数据（用户看到 `'=1+1` 会以为是 bug），而"加开关"是新增交互设计。真要防，正确做法是在导出时给用户一句提示或提供"Excel 安全模式"选项，属产品决策而非缺陷修复。
15. **窗口布局的坐标口径需要真机确认**（观察，未改）：`js/tools/win-layout.js` 用 `screen.getPrimaryDisplay().workArea`（DIP）算矩形，再交给主进程用 **PowerShell 子进程** 调 `SetWindowPos`。最终是否对齐取决于 powershell.exe 的 DPI 感知级别：若它是 DPI-unaware，Windows 会把传入坐标按系统缩放虚拟化，DIP 恰好正确；若它是 system-aware，则在 125%/150% 下四宫格只会占左上 2/3。静态读码无法确定（取决于 powershell.exe manifest 与本机 DPI 设置），必须真机在缩放非 100% 的屏幕上点一次才知道。**所以没有改**：现在改要么把正确的情况改坏，要么在错误的前提下加一层缩放。验证方法：150% 缩放下点「四宫格」，看四个窗口是否铺满工作区。
16. **14 个未迁移页面的「用中文文案当状态判据」**（R112 发现，同第 186 条）：`file-tools`、`lan-scan`、`pdf-plus`、`pdf-pages`、`img-compress`、`img-batch`、`img-dedup`、`screen-rec`、`video-frames`、`video-trim`、`video-press`、`av-convert`、`sys-tools`、`text-tools` 共 40 余处 `/^已离开页面/`、`/压缩中/`、`/录制中/` 之类的中文正则去测 `status.textContent`。这些页**都还没做 i18n 迁移**，中文文案恒定，正则当前成立；但一旦按第 10 项批量翻译，这些状态机会全部静默失效（离页提示不写、回页不清、状态行永久停在「处理中」）。本轮只修了已迁移的 `audio-cut`。批改需要 40 处状态机重写且目前没有逐页行为测试，收益是"未来才发作"，故整体留待 i18n 迁移那一轮同步做（迁移时每页顺手加状态位，比事后返工便宜）。
