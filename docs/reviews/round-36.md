# 第 36 轮审查记录（2026-12-07 深夜）

## 范围与方法

本轮延续第 35 轮的历史记录，聚焦 R183–R193：只读源码、静态契约与纯 Node 行为测试，不启动 Electron、不跑实机点击。重点在媒体页/文件页的异常收口、`FS.RENAME` 的跨目录边界、目录搬家的「未知体积」语义、取色器的生命周期与屏幕边缘布局，以及定时备份/清理的路径包含判断。

## 修复

1. **取色器防重入与离页作废**（`js/tools/dev.js`）：新增 `picking` 单飞标志、`pickSeq` 代次与 `dropPick()`；截图还在路上时连点第二次不会并发抓屏，离页/重入会让迟到结果失效。截图加载同时监听 `onerror` 并校验 `naturalWidth/naturalHeight`，失败给出明确提示，不再打开 0×0 画布。
2. **本地服务状态查询失败不再伪装成「未启动」**：`SERVER.STATUS` 失败时显示“状态查询失败”，保留“停止”可用作为退路；端口输入补 `1–65535` 校验，目录选择/打开文件补异常提示。页面保活用显式 `pageAlive` 标志，迟到的状态结果不会再写进隐藏页。
3. **`FS.RENAME` 收紧为同目录换名**（`ipc/fs-ops.js`）：批量改名页的前缀/后缀/替换框混入 `/` 或 `\` 时，目标会从换名变成移动；现在目标父目录与源父目录不同一律拒绝，目标文件名再过 `pathGuard.checkFileName`（尾点/尾空格/NTFS ADS）。
4. **目录搬家的未知体积保持未知**（`ipc/dir-acl-links.js`、`lib/dir-move.js`）：预检与执行阶段的 `needBytes` 初始值改为 `null`；`dirSize/collectLinks` 截断（20 万条）时不再把部分字节当成确定值。`validateMove` 在 `needBytesUnknown` 时跳过“0 字节 + 64MB 余量”的空间判据，避免目标盘小于 64MB 时误杀；界面把“无法预估，空间是否足够未校验”说全。
5. **音视频信息页状态失败不停在转圈**：`FFMPEG.STATUS` 失败显示“无法检测 FFmpeg 状态：…”，并补英文 i18n 键；`ffmpeg-setup` 的导入/移除失败也给出可见错误。
6. **文件/保存对话框异常可见化**：`av-convert`、`batch-ocr`、`img-batch`、`img-compress`、`img-dedup`、`video-press`、`office`、`net-tools`、`scheduled-backup`、`sys-tools`、`text-tools`、`file-tools` 的目录/保存框失败不再成为未处理拒绝。
7. **取色放大镜贴边布局**：放大镜与说明框按视口夹紧，靠近屏幕右下角时不会跑到屏幕外。
8. **定时任务忙碌跳过可见化**（`ipc/scheduler.js`）：备份/清理上一轮未结束时，原来直接 `return`，用户只看到“这次没跑”；现在每个忙碌周期发一次 `sched:fire`（`skipped:true`），文案说明“上一轮任务尚未结束，本次触发已跳过”。`finally` 同时清 `schedBusy` 与提示去重集合，下一轮仍能再提示。`fireClean` 的临时目录 `readdir` 失败不再 `.catch(() => [])` 伪装成“清理完成，释放 0 MB”，而是走失败通知；单个条目清理失败也会在结果里报“部分完成 + 成功/失败数”，不再把失败藏进“完成”。备份路径校验抽成 `backupDirsOf`，`armAllSchedules` 恢复旧任务时也走同一份校验，避免旧版本写入的坏任务在重启后继续递归。
9. **备份路径包含判断修正**（`ipc/scheduler.js`、`ipc/fs-ops.js`、`ipc/dir-acl-links.js`）：`startsWith('..')` 会把源目录下名为 `..backup` 的子目录误判成父目录，定时备份/手动备份会边复制边把产物再复制进去，直到磁盘满；`isInsideTree` 也会因此跳过内部链接改写。现在只把 `..` 本身或 `..\\...` 当父目录。同时用 `path.relative(...) === ''` 判同一目录，挡住 Windows 上仅大小写不同的源/目标（`C:\\Backup` 与 `c:\\backup`），避免备份覆盖自己。
10. **`file-tools` 重复注释清理**：`exportCsv` 上方同一段说明写了两遍，删掉旧的一份，行为不变。

## 验证

- `npm run test:unit`：**239 个脚本 / 2854 条 PASS / 0 失败**（R192 路径修正后；R191 后、路径修正前为 2850 条）；4 个环境相关脚本按既有规则 SKIP（`test-dir-move-e2e`、`test-dir-move-impl`、`test-env-userenv-read`、`test-packaged-assets`）。
- R192 后目标测试：`test-schedule.js` 7/0、`test-backup-copy.js` 13/0、`test-dir-move-impl.js` 35/0、`test-maintainability-ratchets.js` 3/0、`test-source-assertions.js` 6/0（并把 `test-dir-move-impl` 的未注释源码断言基线从 14 收紧到 12）。
- `npm run typecheck`：0 错误；`npm run lint`（eslint .）通过。
- `npm run typecheck:app`：2443 / 基线 2443（本轮顺手把基线从 2444 收紧到 2443）。
- `test-round35-fixes.js`：199 / 0；`test-dir-move.js`：44 / 0；`test-powergate.js`：89 / 0；`test-color-picker.js`、`test-round33-fixes.js` 均通过。
- 全量门禁未重跑：用户约束是“只查代码，不跑实机测试”，并含 Electron UI 段；最近一次完整全量绿仍是 r168（274 脚本 / 3265 PASS）。`scripts/assertions-baseline.json` 仍保留 r168 的 3265，未用 `--write` 重拍。

## 未修项

仍以 `docs/known-issues.md` 的 17 条为准：第 8 条（`^` 转义）经 `test-powergate` 36c 复核已覆盖，第 16 条补了“忙碌跳过可见化”但仍无超时/僵尸兜底；本轮没有新增未修项。巨型文件没有上调棘轮：`ipc/fs-ops.js` 1750 行、`ipc/dir-acl-links.js` 1875 行、`js/tools/file-tools.js` 1575 行，均低于基线。

## R194+（2026-12-08 凌晨续查）

### 修复

1. **定时清理不跟随链接**（`ipc/scheduler.js`）：`fireClean` 由 `fsp.stat` 改为 `fsp.lstat`；符号链接/junction 只 `unlink` 链接本身并计自身大小，绝不把链接目标当目录递归统计/删除。`test-schedule` 3f 锁定。
2. **`copyTree` 真实路径与反向包含保护**（`ipc/fs-ops.js`）：词法 `path.relative` 之后再对源/目标做 `resolveReal` 复核，挡住 junction 指回源树；新增“源在目标里面”拒绝，避免全量备份把源目录改名让位后连带删掉源数据；目标再过 `isProtectedForModify`。`test-backup-copy` B5c/B5d 锁定。
3. **增量备份临时文件排他创建**（`ipc/fs-ops.js`）：目标目录里若已有同名 `.hehe-part` 链接，`copyFile` 默认会跟随并覆盖链接指向；改为先只删链接/陈旧临时名，再用 `COPYFILE_EXCL` 创建。`R194-10` 锁定。
4. **垃圾扫描/清理链接口径统一**（`ipc/fs-ops.js`）：`SCAN_JUNK` 的本应用临时文件分支改 `lstat`，链接只计 1 个文件、不统计目标卷；`CLEAN_JUNK` 链接只 `unlink` 链接本身。手动清理补 24 小时内本应用临时文件保护，扫描结果补 30 分钟过期作废。
5. **定时备份目标目录重构**（`js/tools/scheduled-backup.js`、`ipc/scheduler.js`）：全量改为 `dest\<源名>.bak-<时间戳>`，增量改为 `dest\<源名>.<短哈希>.latest`（同名不同路径不再混在一起）；主进程定时备份用 `idTag` 防同一毫秒任务撞车；历史只列备份目录并改用 `FS.LIST`，不再递归扫描整份备份。时间戳统一 `replace(/\D/g,'')`，修掉 ISO 小数点导致全量备份不进历史的缺陷。
6. **定时备份补齐调度入口与生命周期**：页面新增每天定时计划（保存/列表/删除），`schedSaving` 防双击；`stopPending` 在启动失败时清理；停止等待期按钮状态修正；换目的地刷新历史并加代次保护；离开页面保留的后台任务回页后轮询 `JOB.LIST`，结束前不允许再开一轮；目标与源目录包含关系在立即备份和保存计划时先拒。
7. **批量重命名 UNC 路径**（`js/tools/file-tools.js`）：`newName()` 改用 `PathText.dirname` 回拼，保留 `\\server\share` 双反斜杠前缀；`test-round35` R194-01 锁定。
8. **空目录扫描/删除并发**（`js/tools/sys-tools.js`）：输入框变化清空旧扫描结果；扫描期间禁用输入/选择；删除期间禁止并发扫描，删除后的自动重扫先撤 `deleting` 闸门。
9. **剪贴板孤儿图与预览临时文件**（`main.js`）：`sweepClipImages` 引用路径统一小写比较；`sweepPreviewTmp` 改 `lstat`/`unlink`，链接只删链接。
10. **应用层类型门禁**（`js/api.js`）：`window.hehe`/`Channels`、`ErrHuman`/`i18n`、错误对象扩展字段改用局部 any 视图，`typecheck:app` 回 2438/2438。
11. **页面重建后认领后台备份任务**（`js/tools/scheduled-backup.js`）：`keptJobId` 只活在页面闭包；保活失效/页面重建后，上一页留下的 `bak` 任务仍在主进程写目标，新页面却重新开放“立即备份”，第二趟会并发复制。新增 `adoptRunningBackup()`：进页查 `JOB.LIST`，认领 id 以 `bak` 开头的任务，禁用立即备份/停止并显示提示，交给 `watchKeptJob()` 每 3 秒轮询，结束后恢复按钮并刷新历史。`R194-11` 锁定。轮询改为“还有没有 bak 任务”，而不是只盯最初那个 id；认领查询未返回时 `backupOnce` 也先拦住。
12. **清理缓存根 `readdir` 失败不再伪装成功**（`ipc/fs-ops.js`）：`CLEAN_JUNK` 的 `keepRoot` 分支原先把 `readdir` 失败 `.catch(() => [])` 吞成空数组，随后 `cleaned++` 并返回成功；现在直接 `await fsp.readdir(abs)`，权限/占用错误进入错误列表，用户能看到“没清掉”而不是“已完成”。`R194-12` 锁定。
13. **增量备份不能顺着目标目录链接写进用户目录**（`ipc/fs-ops.js`）：`destRoot` 若是 junction/符号链接，`stat` 会把它当普通目录，`copyFile` 直接写进链接目标并覆盖同名文件。`destExists` 改用 `lstat` 并要求非链接；全量替换后的旧目录也先 `lstat`，链接只 `unlink`，不递归目标。目标目录里的同名链接文件不再被 `isUnchanged` 当成“未变化”跳过。`R194-13` 锁定。
14. **下载收尾不再覆盖下载期间新出现的同名文件**（`lib/download.js`）：开始下载时目标不存在、结束时却出现（用户在资源管理器新建/别的程序保存），旧代码直接 `rename`，Windows 会静默覆盖。现在只有“开始时已存在”才允许覆盖；下载期间新出现的文件直接拒绝并保留，且不进入重试。`test-download-entity` 新增延迟响应回归。
15. **剪贴板图片删除的大小写判定**（`main.js`）：Windows 路径不区分大小写，`isClipImgPath` 的纯字符串前缀比较会把合法路径判成越权，删除按钮静默失败；前缀与扩展名判定统一小写。`sweepClipImages` 的引用集合此前已做同样归一。
16. **后台备份任务入口互斥**（`js/tools/scheduled-backup.js`）：认领成功后虽然会禁用按钮，但按钮状态与 `backupOnce` 入口之间仍有窗口（快捷键/页面重建/脚本触发）；`backupOnce` 增加 `keptJobId` 闸门，不再依赖 `disabled` 做互斥。`R194-11` 同步锁定。
17. **全量备份临时目录不再复用旧残留/链接**（`ipc/fs-ops.js`）：`tmpDir` 原用 `mkdir(..., {recursive:true})`，若同名残留目录或 junction 已存在，会静默复用/跟进链接；现在先 `lstat`，存在即拒绝并提示稍后重试，避免把新备份写进旧残留或链接目标。
18. **备份目标目录逐级拒绝链接/文件占位**（`ipc/fs-ops.js`）：`walk` 在 `mkdir(to)` 前先 `lstat`，目标位置若是符号链接/ junction 或普通文件则直接失败；增量目标里残留的同名链接不会再被当成目录跟进写入。`R194-13` 同步锁定。
19. **`uniqueTarget` 把符号链接视为已存在**（`main.js`）：`pathExists` 由 `access` 改为 `lstat`；`access` 会跟随链接，输出位置若是断链/指向别处的链接会被当成“不存在”，随后跨卷提交的 `copyFile` 沿链接覆盖目标。改用 `lstat` 后，任何已存在的链接都会触发自动编号。`R194-19` 锁定。
20. **备份页状态行与兜底生命周期**（`js/tools/scheduled-backup.js`）：备份状态从“按钮同一行”拆到独立状态行，窄窗口下长文案不再挤压按钮；`registerPageLifecycle` 缺失时的兜底 `onEnter` 补 `disposed = false`，避免回页后任务完成却不写界面。

### 验证

- `test-schedule.js`：9/0；`test-backup-copy.js`：15/0；`test-backup-incremental.js`：10/0；`test-round35-fixes.js`：213/0；`test-source-assertions.js`：6/0；`test-maintainability-ratchets.js`：3/0；`test-ui-consistency.js`：6/0；`test-win-layout.js`：12/0；`test-download-entity.js`：9/0。
- `node scripts/run-tests.js --unit`：**239 脚本 / 2872 PASS / 0 失败**，约 282 秒；4 个环境脚本按既有规则 SKIP（`reports/unit-r194g.log`）。
- `npm run lint` 通过（`reports/lint-r194z.log`）；`npm run typecheck` 通过（`reports/typecheck-r194z.log`）；`npm run typecheck:app` **2438 / 基线 2438** 通过（`reports/typecheck-app-r194z.log`）。
- 全量门禁未重跑（用户约束：只查代码、不跑实机测试；含 Electron UI 段）。

## R195（2026-12-08 凌晨续查）

### 修复

1. **下载收尾的目标身份保护补全**（`lib/download.js`）：目标开始时是目录直接拒绝；下载期间目标从无到有出现、从文件变成目录、或被换成另一个文件（inode/大小/mtime 变化）都拒绝覆盖；同一文件仅 mtime 变化仍放行；覆盖下载时新文件上位失败、原文件改回原名也失败时抛 `DEST_ROLLBACK_FAILED`，错误消息给出原文件备份路径，且不进入重试。进一步补上“收尾让位前”与“让位后”的二次身份核对：开始时不存在却在改名时出现，不再走 `dest → .hehe-dlbak-*` 让位；让位后如果 bak 里的不是原文件，先把用户新文件恢复回原路径再拒绝。`test-download-entity` 14/0。
2. **备份目标必须是真实目录**（`ipc/fs-ops.js`）：`copyTree` 在写入前 `lstat` 目标，文件、符号链接、junction 一律拒绝，避免全量替换的“旧目录让位”把用户文件改名后删除。`test-backup-copy` B5e 锁定。
3. **备份源文件改用 `lstat` 并要求 `isFile()`**（`ipc/fs-ops.js`）：源文件在遍历后被替换成符号链接时按链接跳过，不再跟随复制外部目标；源目录里普通文件的行为不变。`test-backup-copy` 19/0。
4. **复制期间新出现的目标目录不能被当成旧备份删除**（`ipc/fs-ops.js`）：全量替换的 `hadDest` 改为使用开始时的 `lstat` 结果，并在改名让位前再次确认目标未新出现；复制期间外部新建的同名目录会中止本次备份，临时目录被清理，用户数据保留。`test-backup-copy` B5f 锁定。
5. **原子写目标身份校验**（`ipc/fs-ops.js`）：`writeFileAtomic` 在写临时文件后、改名之前重新核对目标身份；开始时不存在、写入期间出现新文件/目录，或原文件被替换/修改，都中止且不覆盖；回退分支再用 `lstat` 复核一次，并在旧文件让位后核对备份里的身份，避免把外部新内容改名成备份后删除。`test-fs-ops` 10c/10d/10e 锁定（16/0）。
6. **定时备份的“停止”等待任务真正退出**（`js/tools/scheduled-backup.js`）：有 `curJobId` 时不再立刻放开“立即备份”；把 id 交给 `keptJobId` 轮询 `JOB.LIST`，等该任务从任务表消失后才恢复按钮，避免主进程仍在复制当前文件、增量模式继续写 `.latest` 时又开第二轮。`test-round35-fixes` 213/0。
7. **垃圾清理页扫描/清理互斥**（`js/tools/sys-tools.js`）：扫描时禁用清理按钮，清理时禁用扫描按钮并同步禁用自身，阻止双击清理和在扫描中清理；清理结束、取消确认或没有勾选项时成对复位按钮，成功清理后再自动重扫。状态行拆到独立 `form-row`，窄窗口下长文案不再挤压按钮。
8. **空目录扫描收尾断言同步**（`scripts/test-round28-fixes.js`）：R28-05 判据扩展为扫描收尾同时复位 `scanningDirs`、`scanBtn`、`dirIn`、`pickBtn`，与源码一致；12/0。
9. **全量备份让位后的身份复核**（`ipc/fs-ops.js`）：`copyTree` 在 `destRoot → oldDir` 改名成功后核对 `oldDir` 的目录身份（`dev/ino/mtimeMs`）；若检查与改名之间目标被换成用户目录，先把新目录改回原名再中止，不进入“新目录上位 → 删旧目录”分支。`test-backup-copy` B10b 锁定（19/0）。
10. **空目录页状态行独立**（`js/tools/sys-tools.js`）：空目录扫描/删除按钮与长状态文案拆成两行，窄窗口下不再挤压按钮；`test-win-layout` / `test-ui-consistency` 保持通过。
11. **备份取消收尾补一道检查**（`ipc/fs-ops.js`）：`walk` 完成后、全量换位前再检查一次 `cancel`，避免用户点停止时最后一个文件刚好复制完、任务仍继续提交整份备份；取消后临时目录照旧清理。`test-backup-copy` B6b 锁定。

### 验证

- `test-download-entity.js` 14/0；`test-backup-copy.js` 19/0；`test-backup-incremental.js` 10/0；`test-fs-ops.js` 16/0；`test-destructive.js` 56/0；`test-destructive2.js` 27/0；`test-round28-fixes.js` 12/0；`test-round35-fixes.js` 213/0；`test-maintainability-ratchets.js` 3/0；`test-source-assertions.js` 6/0；`test-ui-consistency.js` 6/0；`test-win-layout.js` 12/0。
- `npm run lint`（全仓 ESLint）通过；`npx tsc -p jsconfig.json --noEmit` 通过；`npm run typecheck:app` **2438 / 基线 2438** 通过。
- `node scripts/run-tests.js --unit`：**239 脚本 / 2885 PASS / 0 失败**，约 285 秒；4 个环境脚本按既有规则 SKIP（`reports/unit-r195d.log`）。
- 全量门禁仍不跑 Electron UI 段（用户约束：只查代码、不跑实机测试）。
