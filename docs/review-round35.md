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

## 筛查方法与边界

- **只读不跑**：没有启动 Electron，没有跑 `HEHE_SMOKE`。所有验证都是纯 Node：把纯函数取出来跑（CSV、mojibake、download、archive-guard、EXIF），或起本地 HTTP server 做端到端（下载实体）。
- **UI 一致性靠对账**：临时脚本把 JS 里出现的 class 与 `css/app.css` 的选择器求差集（脚本已删）。噪音很多（按钮文案被当成类名），逐条人工过滤后只剩 5 个可疑项，其中 1 个是真问题（`.md-view`）、2 个是空转类（已删）、2 个是有意的语义钩子（`danger-locked-enable`、`set-row-detail`，样式靠内联/父类，保留）。
- **不为了"改得多"而动风险高的实现**：`lib/power-gate.js`（命令危险词判定，1025 行）通读后没有改 —— 它的误报代价是拦住合法命令，改动收益不确定。
- 源码断言一律先写明「锁的是」；新脚本的 `readFileSync` 全部换成 harness 的 `readSrc`（`SA-3` 强制）。

## 测试

第三轮把 `test-round35-fixes.js` 从 23 条扩到 33 条，第四轮扩到 37 条，第五轮扩到 42 条（R36-11…R36-19：pdf-plus 加密拦截、pdf.js 密码提示、空目录防重入、定时关机判序、工具链文件级停止、音视频双计、搬家失败卡片、空分隔符、便签写盘失败），第六轮扩到 44 条（R36-20 PDF 列表类名两边对账、R36-21 加密说明与真实行为一致），第七轮扩到 46 条（R36-22 僵尸链接批量清理的失败收敛与 warn 级别、R36-23 `dialog.close` 中英两表齐备）。第八轮扩到 49 条：R37-01（`isEnterCommit` 的两条判据与两个导出面）、R37-02（6 个输入框调用点逐个对账，且命令面板无残留旧判断）、R37-03（失败清单必须绑定目录、渲染时必须比对目录）。第九轮扩到 51 条：R38-01（路由表不能把文件送给不认它的工具：exif-view 不进 png、img2pdf 不许出现在 webp/bmp/gif/tif/tiff/ico/svg、四种无解扩展名不登记、bmp 要带 img-dedup）、R38-02（不收拖入的工具必须给明确提示，且兜底按指纹去重）。第十轮没有往 `test-round35-fixes.js` 里加（67/68 两处要么是纯接线、要么只能靠门禁本身守），改动落在 `test-channels-sync.js`：新增 6h（渲染层 550 处通道引用必须全在表内、且引用数 > 400 防止目录改名后变成空断言），该脚本由 7 条增至 8 条。第十一轮新增的是 `test-expr-eval.js` 第 31 条：括号不配对的三种输入（`5)%`、`5))%`、`(5)%))%`）都必须报中文错且不能是 `RangeError`，并顺带锁住 `(2+3)%` 没被这条兜底误伤（该文件 20 → 21 条）。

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
- 完整 `node scripts/check-assertion-count.js --write`（第十二轮深查后的最终代码）：**260 个脚本 / 2986 条 PASS / 0 失败**（第九轮末为 254 / 2926；此后另一条工作线加了 6 个脚本，第十轮把 `test-round26-fixes.js` 的 R26-02 修好、新增 6h，第十一轮新增 `test-expr-eval.js` 第 31 条；第十二轮只改实现、不增删断言，条数不变）；8 个环境脚本跳过（`test-dir-move-e2e`、`test-dir-move-impl`、`test-env-userenv-read`、`test-packaged-assets`、`test-acl-diagnose-e2e`、`test-aux-csp`、`test-file-unlock-e2e`、`test-ui-dpi-fixes`）
- `test-source-assertions.js`：6/6 PASS（第十轮把 `scripts/split-check.js` A=2、`scripts/split-run.js` A=1 以 `exact:` 理由登记进基线 —— 它们是拆分工具，按行号读原文是本职）
- 断言基线 `scripts/assertions-baseline.json` 已 `--write` 重拍（2986）

### 第十轮另外修好的两处「红」是怎么来的

`check-assertion-count.js --write` 第一次跑出来是 **1 个失败 + SA 红**，都不是本轮改动引起：

- **`test-round26-fixes.js` R26-02「找不到 handler：SEARCH.QUERY」**：这条断言原本读 `readSrc('main.js')` 来找四条搜索入口的 `limit` 归一化。搜索域搬到 `ipc/file-search.js` 后，`SEARCH.QUERY`/`QUICK`/`ES` 不在 main.js 里了 —— 断言失效不是功能坏了，是搜索位置没跟着走。按本文件既有的 `SYS_INFO_SRC` 模式补一个 `FILE_SEARCH_SRC` 拼进去，断言内容一个字没改。
- **SA-3 报 3 处裸 `readFileSync`**：`split-check.js` 2 处、`split-run.js` 1 处。这两个是"按行号切 main.js"的拆分工具，`readSrc` 剥注释会让行号整体错位、切出来的区间就不是原来那段代码，所以不能改。登记进 `scripts/source-assertions-baseline.txt` 并写清理由（不要用生成器的默认类别 —— 它会归到"存量源码断言"，语义不对）。

## 关于提交状态的说明

本轮开始前 HEAD 为 `7fcdef7`（v0.10.2），工作区已有大量**本轮之前**的未提交改动（另一会话在改 `js/api.js`、`js/i18n.js`、`js/job-*.js`、`main.js`、`lib/job-*.js` 等）。本轮的改动叠加在这些之上，**没有 commit、没有 push**，也**没有触碰** `docs/copyright/`、`dist/`、`hehe-toolbox.md` 与各目录的 `说明.md`。

工作区里 `hehe-toolbox.md` 处于 staged 删除状态，那是用户/另一会话的操作，不是本轮做的。

## 范围

本轮改动：`lib/csv-table.js`、`lib/mojibake.js`、`lib/archive-guard.js`、`lib/download.js`、`lib/safe-name.js`、`lib/temp-names.js`、`ipc/fs-ops.js`、`ipc/net-lan.js`、`ipc/media-ffmpeg.js`、`ipc/dir-acl-links.js`、`main.js`、`js/api.js`、`js/i18n.js`、`js/app.js`、`js/ui.js`、`js/tools/{dev,file-tools,net-tools,sys-tools,text-tools,security,office,pdf-pages,pdf-plus,chain,target-size,dir-move,life,link-doctor}.js`、`js/tools/media/{exif-view,img-scramble,img-dedup,img-watermark,av-convert,video-trim,video-press,audio-cut,screen-rec}.js`、`lib/clip-analyze.js`、`css/app.css`，以及上列测试与基线文件。第八轮追加：`js/cmdk.js`、`js/tools/convert.js`、`eslint.config.js`、`scripts/test-cmdk.js`、`scripts/test-tool-render-tdz.js`（后两个是既有断言随实现同步）。第九轮追加：`lib/drop-route.js`、`js/drop-open.js`。第十轮追加：`js/card-drag.js`（67）、`js/app.js` 的清理钩子（67）、`css/app.css`（67 的光标部分）、`scripts/test-channels-sync.js`（69）、`scripts/test-round26-fixes.js`（R26-02 随拆分同步）、`scripts/source-assertions-baseline.txt`（登记两个拆分工具），以及为把门禁修绿而动的 `main.js`、`ipc/file-search.js`、`scripts/split-run.js`（68，这三个是仓库里另一条"拆 main.js 搜索域"工作线刚落下的文件，本轮只改语法/类型/残留变量，不动它的拆分设计）。第十一轮追加：`css/app.css`（71 的 `--code-bg` 深色覆盖与两处内描边）、`lib/expr-eval.js`（72）、`js/card-drag.js` 的 `destroy()`（73）、`scripts/test-expr-eval.js`（第 31 条回归）。第十二轮追加：`js/tools/json-regex.js`（75 的规模上限）、`js/tools/file-tools.js`（76 的执行前正则校验，本文件第六轮起就在改动清单里）、`js/tools/media/img-batch.js`（77 的计数双算）。

## 发现但未修（需要产品决策，不是"没看到"）

1. **`js/tools/office.js` 的大 PDF 处理**：合并/提取/拆分/旋转全部走 `READ_FILE_B64`（主进程 64MB 上限 + 整文件转 base64 + `arrayB64` 累积二进制字符串）。几百 MB 的 PDF 必崩或必被拒。正解是主进程流式处理 PDF，属功能开发（要引入新的依赖或自己写流式解析），本轮不强行做。
2. **媒体三页（`av-convert`、`video-press`、`video-trim`）仍是"离页无条件 kill"**：它们没有接入 `shouldKillJob` 的续跑机制。正确接入需要"回页重新订阅进度 + 重新接管取消按钮"，是一整块功能，风险不可控。
3. **`lib/page-lifecycle.js` 的 `beginRun` / `trackJob` / `killJobs` 全仓没有页面调用**：`js/page-lifecycle-boot.js` 是空壳，实际接线走 `registerPageLifecycle` 内部的 `App.onCleanup/onEnter`（页面级 `onLeave` 仍然生效）。要真正接管各页需要逐页改造，列入待办而非本轮。
4. **笔记的 `toCSV` 仍在界面闭包里**：CSV 解析已与 CLI 合并（`lib/csv-table.js`），但"生成 CSV"只有界面一份，CLI 没有导出。属功能补齐。
5. **剪贴板历史图片仍以完整 base64 读回**：本轮只做了缓存（避免重复读盘），真正的缩略图生成需要主进程侧 resize，收益不如缓存直接。
6. **13 个"纯粘贴型"工具不支持拖放**（第九轮第 65 条）：`text-stats`/`text-batch`/`case-convert`/`csv-json`/`local-notes`/`json-format`/`regex-test`/`html-entity`/`unicode-convert`/`diff-tool`/`markdown-preview`/`diff3`/`img-dedup`。本轮只做了"失败可见"（明确提示改手动粘贴），真正支持拖入要逐页接 `READ_FILE_TEXT`/`READ_FILE_B64`、并处理编码与超大文件，属功能开发。整个"文本 / 数据"分类的路由现在实质上只能起"告诉你该用哪个工具"的作用。
7. **`.ts` 同时是 MPEG-TS 与 TypeScript**：路由到音视频（ffmpeg 确实能读 MPEG-TS）。因为候选是两个、会弹面板、可以取消，按"歧义交给用户"的原则保留；真要区分只能靠嗅探文件头，成本与收益不匹配。
8. **正则测试页的回溯爆炸（ReDoS）**（第十二轮第 75 条的另一半）：长度与匹配数上限挡住了"粘大文件"这一类卡死，但 `(a+)+$` 这种表达式对三十个字符就能同步跑几十秒，而**同步正则一旦开始就无法中断** —— 没有任何长度闸门能拦住它。正解是把匹配放进 Worker 并设超时 `terminate`：CSP 已放开 `worker-src 'self' blob:`，技术上可行，但要新增 worker 文件、消息协议、失败回退，还要处理"未被 index.html 加载的脚本"在既有测试里算不算孤儿。属架构改造，需要单独一轮。同类风险也存在于 `js/tools/file-tools.js` 的批量替换（同样是用户正则 + 用户文本，同样同步），两处应一起改。
