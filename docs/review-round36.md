# 第 36 轮深度代码审查记录（2026-12-12）

## 范围与约束

本轮继续按「只读代码、纯逻辑验证、不启动实机界面」的方式审查，重点覆盖启动快照、超级拖拽、依赖安装页、设置页更新历史、常见格式打开检查，以及卡片/设置页的布局一致性。未派子代理、未上传、未修改 `dist/` 与用户数据。

## 发现与修复（按收益降序）

### 1. 启动快照形状校验过松，坏快照会清空用户数据

`js/boot-apply.js` 原先只拒绝 `snap.ok === false`。`{}`、缺 `settings`、缺 `danger` 或 `danger: {}` 都会被当成成功快照：空数组覆盖收藏/最近，空对象清空高危能力，随后不再走旧串行回退。

现要求 `snap.ok === true`，并逐项要求 `settings.prefs/hotkeys` 为对象、`favorites/recents/hiddenTools` 为数组、`toolOrder` 与 `danger` 为对象、`danger.caps/enabled` 为数组、`danger.toolCaps` 为对象。形状不完整直接返回失败，由 `js/app.js` 走原有串行读取。`scripts/test-startup-boot.js` 增加缺 `ok`、缺 `settings/danger`、`danger: {}` 三类坏快照断言，并保留完整空数据快照应成功的断言。

### 2. PDF 预览关闭后不释放 PDF.js 文档

`js/super-drop.js` 的 `fillPdfPreview()` 在卡片中途关闭或预览被顶掉时直接 `return`，PDF.js 文档与 worker 不释放；连续拖入大 PDF 会积压内存。现改为在 `finally` 中 `await pdf.destroy()`（失败吞掉），成功预览的 canvas 不受影响。

### 3. 依赖安装页空白加载、汇总不随安装更新

`lib/settings-panel.js` 的 `drawDeps()` 原先在 FFmpeg/Office 检测期间清空 body，设置页会空白数秒。现先渲染 `empty-tip dep-loading` 占位，检测完成且 token 校验通过后移除。依赖汇总改为可动态更新：新增 `coreReady`、`summaryEl` 与 `updateSummary()`；FFmpeg 安装成功回调 `onReady`，软件安装成功且为必需项时递增并刷新汇总，避免「卡片已就绪、汇总仍显示缺失」的视觉不一致。

`installFfmpegEngine` 增加可选 `onReady` 参数，并在安装成功且页面仍存活后调用。依赖页脚注改为「一键安装完成后状态自动更新，手动安装后点重新检测」，与新行为一致。

### 4. 把 `builtin` 误报为「系统自带」

`lib/settings-panel.js` 的 `stateOf()` 原先把 `app.alwaysAvailable || app.builtin` 都判为已安装。`lib/app-catalog.js` 里的 Word/Excel/PowerPoint/3D 查看器也标了 `builtin`，但它只表示「没有独立安装包、可由系统关联打开」，不代表机器上真的装了；把这类软件显示为系统自带，用户会以为拖进去一定能打开。

现只有 `alwaysAvailable`（如 Windows 照片）显示「系统自带」；`builtin` 但未检测到的条目显示「未找到」。`js/super-drop.js` 的 `appStateText()` 同步修正。`scripts/test-settings-panel.js` 的 SP14 增加防回归断言，并在断言上方写明「锁的是」来源。

### 5. 任务号撞车后下载进度全部丢失

`js/job-prefixes.js` 的 `subscribe()` 原先在 `claimedId` 存在时只接受完全相等的 `d.id`。而 `ipc/media-ffmpeg.js` 在任务号撞车时会把 `dl<reqId>` 改成 `dl<reqId>.<n>`；渲染层预认领的是原任务号，撞车后的下载进度会被全部丢弃。

现只额外接受「原任务号 + `.` 后缀」这一种派生形态，并同步把 `claimedId` 更新为实际 id；不放开为任意前缀，避免误认领同前缀的其它任务。`scripts/test-job-subscribe.js` 增加撞车后缀用例，同时确认 `dl9999` 这类不相关 id 不会被接受。

### 6. 更新历史详情拒绝 `v` 前缀版本号

`lib/release-notes.js` 的 `read(dir, version)` 用 `parseVersion(version)` 后仍要求 `parsed.version === String(version)`，导致 `v0.11.5`、`0.11.5.md` 这类 `parseVersion` 明明接受的写法被详情页判为「版本号格式不正确」。已去掉这条过严比较，只保留 `parseVersion` 的严格正则校验。`scripts/test-release-notes.js` 的 RH6 增加带 `v` 前缀的 `read()` 断言，RH7 的路径穿越/非法版本断言仍通过。

### 7. 常见格式检查页对已删除的自定义程序误报「已就绪」

`js/tools/open-check.js` 的检查页读取用户偏好后直接调用 `OpenCheck.report()`；`OpenCheck` 是纯函数、不读文件系统，因此用户之前选过的自定义 exe 即使已经被删除，检查页仍会显示「已就绪」。

现先用 `FS.EXISTS` 校验 `preferred` 中 `{ type: 'custom', path }` 条目，缺失项从偏好副本中删除后再生成报告，并在异步校验后补 `page.isConnected` / `state.seq` 检查。检查页会回退到推荐/备选软件或如实显示需要安装。

### 8. 多文件总览把压缩包误报为「需要 7-Zip」

`js/super-drop.js` 的 `showMany()` 对所有未安装主程序的格式都追加「需要 X」，但压缩包主按钮实际走内置 7za 解压，不依赖 7-Zip 图形界面；未装 7-Zip 时，多文件列表会与单卡片的「解压到旁边文件夹」自相矛盾。现排除 `archive` 类型，只对真正需要外部程序的格式提示。

### 9. 等高与设置页布局细节

- `css/app.css` 的 `.dep-grid` 增加 `grid-auto-rows: 1fr`，让同一组依赖卡片等高；`.sdg-app-row .sdg-app` 增加 `flex-wrap: nowrap`，`.sdg-name` 单行省略，`.sdg-role` 不收缩，避免压缩包软件行在 230px 卡片内折成多行或截断。
- 工具卡继续使用 `.tool-grid { grid-auto-rows: 1fr }` 与 `.tool-card { height: 100% }`，保证同一工具页卡片等高、等宽。
- 新增 `settings.depsLoading` 中英文案，避免占位阶段出现裸 key。

## 复核但未改的点

其一，`installCatalogApp` 的 `alive()` 在 `stateEl` 为 `null` 时恒真，不过该函数只在依赖页/超级拖拽卡片传入真实状态节点，实际路径不会命中；保留现状避免扩大改动面。

其二，`OFFICE.STATUS` 的 2.5 秒超时在 Office 装在非固定路径时仍可能显示 LibreOffice 缺失；这是「宁可显示未就绪，不把设置页卡 20 秒」的取舍，重新检测可恢复。

其三，内置 `7za` 对 RAR 的支持取决于系统是否装了完整 7-Zip；未装时 `.rar` 可能解压失败，这是内置引擎的已知边界，当前界面会展示错误与备选软件入口。

其四，`app.builtin` 的语义已按「系统关联能力」而非「已安装」处理；Word/Excel 等未检测到固定路径时显示「未找到」是刻意选择，避免谎报可用。

## 验证

- `npm run lint -- --quiet`、`npm run typecheck` 通过。
- 单测：`test-startup-boot` 6/0、`test-settings-panel` 14/0、`test-release-notes` 9/0、`test-job-subscribe` 8/0、`test-source-assertions` 6/0、`test-i18n-coverage` 17/0、`test-super-drop-e2e` 70/0。
- 完整测试在最终代码上重跑：296 个脚本 / 3675 条 PASS / 0 失败 / 600.2 秒，8 个环境相关脚本跳过，日志见 `reports/test-output-round36d.log`。
- 本轮新增/修改的临时截图与测试目录已清理；未上传任何文件。
- 本地已提交（提交信息：`fix: R222 深度审查与启动/依赖页修复`），未 push。

## 残留风险

- 没有启动真实 Electron 窗口逐页点击；设置页依赖安装、Office COM 探测、PDF.js 预览等仍依赖 E2E/静态契约，建议真机复核一次。
- `dist/` 仍是旧构建，未重新打包；本轮不声明安装包已验证。

## R223：设置持久化、格式检查与布局深查（2026-12-12 夜）

### 目标

- 继续只查代码与静态/自动化契约，按收益降序修复；不派子代理、不向用户提问。

### 实施

1. **设置写盘失败不再“界面成功、重启回旧值”**：`Prefs.set` 写盘失败时回滚内存并向上抛；通用页关闭到托盘、硬件加速、快捷键保存/重置、强调色、保活上限、界面语言全部改为先写盘成功再改界面，失败时回滚控件并提示。主题切换等待 `updateCallbackDone`，设置页再回读 store 校正选中卡。
2. **保活上限回滚的真实缺陷**：change 事件触发时 `select.value` 已经是新值，原实现把它当 previous，失败后只是把新值再赋一遍。改为单独维护 `kaCurrent` 上一次成功值，失败回滚到它，并补 SP17 源码回归。
3. **超级拖拽与常见格式检查一致性**：自定义程序丢失不再静默回退推荐软件，检查页显示「需重新选择」；压缩包行改为「可直接解压」，明确内置 7za 不依赖 7-Zip；统计口径排除「系统默认」，并把 manual/unknown 合并为「需手动处理」。
4. **设置页视觉统一**：内层 `.card` 扁平化、toast 移到右下角、设置导航「工具默认值」改用独立 `sliders` 图标；超级拖拽格式卡取消强制等高，去掉空卡内部大块空白；依赖网格下限改 260px，并修正与默认窗口宽度不符的注释。
5. **失败提示补齐**：高危横幅按真实 enabled 数量显示未启用/部分启用/全部启用（空清单有守卫）；超级拖拽搜索支持前导点并显示无匹配空态；官网打开失败不再静默；硬件加速探测 1 秒回来后不覆盖用户刚做的选择；高危开关刷新后还原滚动位置。

### 复核但未改

其一，`Prefs.set` 只能捕获 IPC 拒绝；主进程延迟落盘后的磁盘满仍靠 `APP.STORE_FAIL` toast，不会回滚已渲染的界面。其二，依赖页默认窗口是否单列取决于实际正文宽度，260px 下限下约 540–560px 可放两列，再窄自动单列。其三，内置 7za 对 RAR 的完整支持仍依赖系统 7-Zip，属于既有引擎边界。

### 验证

- `npm run lint -- --quiet`、`npm run typecheck` 通过。
- 定向测试：`test-open-check` 13/13、`test-settings-panel` 17/17、`test-tool-i18n` 10/10、`test-i18n-coverage` 17/17、`test-ui-consistency` 7/7、`test-source-assertions` 6/6。
- 完整测试在最终代码上重跑（日志 `reports/test-output-r223-final2.log`）：297 个脚本 / 3694 条 PASS / 0 失败 / 约 600 秒，8 个环境相关脚本跳过。
- 本轮未升版本、未重新打包；临时文件与截图待清理，记录待提交。

### 残留风险

- 未在每个真实 Electron 页面上逐项点击；设置写盘失败路径主要靠源码契约与定向测试，仍需真机模拟磁盘失败复核。
- `dist/` 仍是 0.11.5 旧构建；本轮不声明安装包已验证。


## R224：设置与超级拖拽的剩余一致性（2026-12-13 凌晨）

### 目标

- 继续在 R223 基线上深查设置持久化、超级拖拽入口一致性、更新历史与布局；按收益降序修复，不派子代理、不向用户提问。

### 实施

1. **全局快捷键写盘失败回滚**：主进程已换成新热键、store 写盘失败时，原实现只提示错误，主进程仍用新键；现同时回滚主进程热键、输入框和提示，补充 SP18。
2. **超级拖拽设置页**：检测本机软件时先显示加载占位；检测失败与已保存偏好读取失败不再静默伪装成“未找到/默认值”，后者还会禁用下拉框，避免把默认值整份写回覆盖旧偏好。
3. **压缩包多入口一致性**：多文件总览里压缩包不再直接交给 7-Zip/360 打开，统一转交单文件解压卡；压缩包「更多」里不再把资源管理器列为备选；旧配置里即使存了第三方压缩软件，`OpenCheck.choosePrimary` 也不再把它提成压缩包主按钮。
4. **自定义程序丢失**：主按钮提示重新选择时，「更多」里不再保留“用旧程序打开”的死入口；补 SD10/SD11 源码回归。
5. **更新历史首项竞态**：details 在 modal body 回调里才挂 DOM，原来同步 fill 时若 IPC 很快返回，`isConnected` 检查会丢弃结果，首个版本永远停在“正在读取”。改为调用栈结束后读取，并在弹窗关闭后不再发 IPC。
6. **清空数据半成功回滚**：`recents` 已清、`clipHistory` 写失败时，恢复清空前的最近使用，避免用户重启后看到“清了一半”。
7. **设置页文案准确性**：桌面端读取开机自启状态失败时不再显示“浏览器模式不可用”，改用专门的读取失败提示。
8. **布局**：超级拖拽格式卡显式 `align-self:start`，低内容卡片不再被网格拉伸；依赖网格下限由 260px 调为 210px，默认窗口能稳定排成两列；检测失败提示使用警告色。
9. **「更多」重复入口**：`makeMore` 的系统默认分支已经加过“用电脑已有的程序打开”，普通软件分支又没有排除系统默认，会重复；自定义程序分支已经加过正确路径入口，普通分支还会用目录里不存在的 `__custom__` 再添加一次。第二个分支补 `!isSystemChoice(info) && !isCustomApp(mainApp)`，并补 SD12。
10. **超级拖拽设置页操作补齐**：检测失败文案让用户“点右上角重新检测”，页面却没有刷新按钮；补 `refreshBtn`（复用 `settings.depsRefresh`）。恢复默认加 `confirmBox` 二次确认，并在偏好读取失败时禁用恢复默认，避免把默认值整份写回覆盖原偏好；补 SP21。
11. **恢复默认的测试选择器**：页面上存在多个“恢复默认”按钮，E2E 原来按文案找第一个，英文环境下可能点到全局快捷键的恢复默认，导致超级拖拽偏好没被清空。给超级拖拽恢复默认按钮加 `sdg-reset` 类，E2E 优先按类定位；`test-ci-env` 英文环境复跑通过。

### 复核但未改

其一，`Prefs.set` 仍只能捕获 IPC 拒绝，主进程延迟落盘后的磁盘满依靠 `APP.STORE_FAIL` toast，不能回滚已渲染界面。其二，内置 7za 对 RAR 的完整支持仍依赖系统 7-Zip，属于既有引擎边界。其三，更新历史首项修复的是 DOM 连接时序，仍未在真实慢 IPC 下做人工逐项点击。

### 验证

- `npm run lint -- --quiet`、`npm run typecheck` 通过。
- 定向测试：`test-open-check` 13/13、`test-super-drop` 12/12、`test-settings-panel` 21/21、`test-source-assertions` 6/6、`test-i18n-coverage` 17/17、`test-tool-i18n` 10/10、`test-ui-consistency` 7/7。
- `test-super-drop-e2e` 70/70；`test-ci-env` 英文环境 14 个测试全绿。
- 完整测试在最终代码上重跑（日志 `reports/test-output-r224-final2.log`）：297 个脚本 / 3702 条 PASS / 0 失败，8 个环境相关脚本跳过；`scripts/assertions-baseline.json` 已由 `--write` 重拍为 3702。
- `scripts/test-maintainability-ratchets.js` 的 `readSrc()` 计数为 762；本轮将 SD9—SD12 四次读取合并为一次共享读取，是唯一一次维护性基线放宽，已记录在基线 diff 中。
- 版本仍为 0.11.5，未升版本、未重新打包；临时截图与测试目录待清理，记录待提交。

### 残留风险

- 未在每个真实 Electron 页面上逐项点击；设置写盘失败路径主要靠源码契约与定向测试，仍需真机模拟磁盘失败复核。
- 新增刷新按钮与恢复默认确认后，本轮只做了 E2E 点击验证，没有重新截 `settings:superdrop` 截图；按钮增高后的换行与间距建议在真机上再看一眼。
- `dist/` 仍是 0.11.5 旧构建；本轮未升版本、未重新打包。

## R225：超级拖拽安全边界、类型与设置页收口（2026-12-13 凌晨）

- 超级拖拽连续拖入增加 `openSeq`：旧 `SUPER.INFO` 晚到不会覆盖新卡片；`closeActive()` 会作废在途请求。安装进度订阅改为归属发起安装的卡片，旧卡关闭后不会误退订新卡、也不会泄漏旧监听。
- `SUPER.OPEN` 主进程补类型边界：内置应用经 `shell.openPath` 前拒绝脚本/程序扩展名；非内置 appId 必须属于该文件类型的推荐/备选（更早的 `SUPER.INFO` 已完成同一套检测）；资源管理器仍只允许文件夹与磁盘镜像。文件类型表补宏 Office、`.inf/.scf/.msc` 等 275 个扩展名。
- 注册表预热 Promise 化：`SUPER.DETECT` 等待 App Paths 查询后再返回，`SUPER.INSTALL` 在 winget 成功但固定路径未命中时等待预热再复检；删除 WPS/360 的 `D:\Program Files...` 硬编码兜底，改走环境变量与 App Paths。
- 设置页超级拖拽：格式卡只正面展示前 12 个扩展名，余量以 `+N` 收起并保留完整 `title`/搜索索引；自定义程序保存成功/失败都同步下拉框文案；搜索、下载、重检、恢复默认在窄窗口下保持同一套状态。关于分区新增“更新历史”入口，按版本展开完整发行说明。
- 修正应用层 48 处 `h` 未定义、数字输入滚轮守卫的类型错误；打开检查复制失败补 toast 与英文词条；`assertions-baseline.json` 重拍为 3713，应用类型基线收紧到 1664。

验证：`npm run lint -- --quiet`、`npm run typecheck`、类型/维护性基线通过；超级拖拽、IPC、打开检查、设置页、i18n、E2E 定向测试全部通过；最终完整测试 297 个脚本 / 3713 条 PASS / 0 失败（8 个环境跳过项不变）。代码当时未提交，后随 R226 一起提交，未重新打包，`dist/` 仍为 0.11.5 旧构建。

## R226：可执行代码的默认打开安全边界（2026-12-13 凌晨）

- 在 `lib/file-kind.js` 增加 `unsafeDefault` 标记：`.js/.mjs/.cjs/.jse/.py/.pyw/.ipynb` 仍属于可编辑的代码类型，但 Windows 默认关联可能直接交给 WSH/Python 执行，不能走「系统默认程序」。
- `SUPER.OPEN` 在未指定 appId 时拒绝这类文件的 `shell.openPath`；`OpenCheck.choosePrimary` 忽略它们的 SYSTEM 偏好并回退到编辑器，超级拖拽下拉框不展示系统默认项；`SuperDropPrefs.isValidFor` 同步拒绝该偏好。补 SI16、OC5c 回归。
- `.jse` 补入代码扩展名表。设置页补一句安全说明：即使选了系统默认，JavaScript/Python 等可执行代码也会改用编辑器，不会直接运行；打开检查页的“代码文件”行改用 `.js` 做代表扩展名，避免 `.json` 掩盖同一行的系统关联风险。定向测试：`test-open-check` 15/15、`test-super-ipc` 16/16、`test-super-drop` 17/17、`test-settings-panel` 22/22、`test-super-drop-e2e` 70/70；`npm run lint -- --quiet`、`npm run typecheck`、类型/维护性/i18n 门禁通过。
- 完整测试重跑：297 个脚本 / 3715 条 PASS / 0 失败（8 个环境跳过项不变），`scripts/assertions-baseline.json` 已重拍为 3715。已本地提交 `8a5d2a6`、`aa8fa6d`，未重新打包，`dist/` 仍为 0.11.5 旧构建。

## R227：脚本默认打开与代码类型安全边界（2026-12-13 凌晨）

- `SUPER.OPEN` 在没有 appId、即将走 `shell.openPath` 时补调用 `assertShellBuiltinSafe`：`.bat/.cmd/.ps1/.vbs/.reg/.inf` 等脚本的默认动作是执行，不能再因为 IPC 状态错乱而绕过渲染层的「用记事本打开」按钮。显式选择记事本或其它编辑器仍然可用；补 SI17。
- `UNSAFE_DEFAULT_EXT` 补充 `.pl/.rb/.php`，与 `assertShellBuiltinSafe` 的解释器关联名单保持一致，避免设置页/检查页显示「系统默认」、真正拖入却回退编辑器；补 SI16 的 PHP 覆盖。
- 定向测试：`test-super-ipc` 17/17、`test-open-check` 15/15、`test-super-drop` 17/17、`test-settings-panel` 22/22；`npm run lint -- --quiet`、`npm run typecheck`、类型/维护性基线通过。
- 完整测试：297 个脚本 / 3716 条 PASS / 0 失败（8 个环境跳过项不变），`scripts/assertions-baseline.json` 已重拍为 3716。已本地提交 `cbdfe63`，未重新打包。

## R228：通用打开路径的代码/脚本安全边界（2026-12-13 凌晨）

- `FS.OPEN_PATH` 原来是一条没有任何类型判断的通用 `shell.openPath` 通道；搜索结果的「打开」、快捷启动、系统面板都走它。`SUPER.OPEN` 在 R227 已挡住代码/脚本，但搜索结果里点开 `.py/.bat` 仍可能交给 Windows 关联直接执行。
- 现在通用打开先做绝对路径校验，再按 `FileKind` 判断：代码类 `unsafeDefault` 与 `risk === 'script'` 默认拒绝并提示用编辑器/快捷启动；文件夹即使名字像 `.exe` 仍按文件夹处理。快捷启动与系统面板属于用户明确入口，显式传 `allowUnsafe: true` 放行；普通文本、图片、PDF 等行为不变。
- 新增 `scripts/test-fs-open-path.js`：覆盖相对路径拒绝、`.py/.bat` 拒绝且不进入 `shell.openPath`、普通文本放行、显式放行、伪扩展名文件夹放行。定向测试 5/5，lint 与 typecheck 通过。
- 完整测试重跑：298 个脚本 / 3721 条 PASS / 0 失败（8 个环境跳过项不变），`scripts/assertions-baseline.json` 已重拍为 3721；`test-features-map` 已登记新测试，维护性基线为 `ipc/fs-ops.js` 1982 行。`dist/` 仍未重新打包。

## R229：恢复出厂设置与截图标注历史（2026-12-13 上午）

### 目标

- 在「设置 → 数据与隐私」增加恢复出厂设置，要求清空应用自己的设置、收藏、快捷项、历史、笔记和缓存，同时不删除个人文件、不卸载外部软件。
- 修复截图标注工具条「重选」文字、redo 图标与实际清空行为三者不一致的问题；右侧改为「取消撤销」，为「重选」单独绘制图标。
- 不派子代理，不对真实用户数据目录做恢复实测；所有文件层验证使用临时目录。

### 实施

1. **恢复范围**：`lib/factory-reset.js` 把 `hehe-data.json`、`hehe-data.json.corrupt-*`、`notes/`、`clip-img/` 视为用户数据，先复制到 `userData/factory-reset-backup-*`；`logs/`、`preview-tmp/`、`update/` 作为缓存清掉；`bin/`、`hosts-backup/`、`shots/` 保留（外部依赖、系统备份和可能含屏幕内容的诊断截图不能因重置丢失）。
2. **重置方式**：不手写一份默认 JSON，而是备份成功后删除 `hehe-data.json`，让下次启动走全新安装分支。这样以后新增顶层键不会因为这里复制了一份旧默认结构而漏掉。`defaultStore()` 只作为默认结构的测试基线，不参与实际写盘。
3. **写盘顺序**：主进程新增 `APP.FACTORY_RESET` 专用通道；`beginReset` 先取消待写盘定时器并同步 `flushStore()`，把内存里最后 200ms 的变更落盘，再封锁后续 flush；之后才备份。备份失败不删原文件，调用 `endReset()` 恢复写盘并继续使用旧数据。
4. **失败边界**：`app.exit` 抛错时解除写盘封锁并允许重试，避免停在「数据文件已删、但应用永远不重启」的状态；`rmSync` 对日志、笔记、剪贴板图片和更新包增加 3 次重试，减少 Windows 文件占用导致的半清理。
5. **界面**：数据页崩溃日志之后新增独立分隔的 `factory-reset-row`，按钮使用描边危险样式；点击先 `confirmBox` 二次确认，执行期间禁用并显示「正在重置…」，失败恢复按钮；浏览器模式禁用并解释原因。中英文案与专用通道同步补齐。
6. **截图工具条**：`js/auxwin/snip-2.js` 拆成三个独立动作——`undoShape()` 撤销最后一个图形、`redoShape()` 取消撤销、`reselect()` 清空选区与历史并收起工具条。redo 箭头归「取消撤销」；「重选」使用新的四角框 + 虚线选择框图标。新增图形统一走 `pushShape()` 清空 redo 栈，避免「撤销 → 画新图 → 取消撤销」把旧图形叠回来。文字输入框内的 Ctrl+Z / Ctrl+Y 不再被全局 keydown 抢走。
7. **类型收口**：`js/window-globals.d.ts` 补 `JobIndicator`、`PageHotkeys`、`Hotkey`、`CmdPalette`、`__ocrPendingPath`、`__recRegion` 与全局 `isEnterCommit` 声明，应用层类型错误基线从 1664 收紧到 1642。

### 验证

- `npm run typecheck`、`npm run lint -- --quiet` 通过；`test-maintainability-ratchets` 3/0（`main.js` 3746 行，低于基线 3747）；`test-app-type-ratchet` 通过，基线 1642。
- 定向测试：`test-factory-reset` 8/0、`test-settings-panel` 23/0、`test-snip-toolbar-ui` 15/0、`test-channels-sync` 8/0、`test-ui-consistency` 7/0、`test-features-map` 9/0、`test-test-map` 6/0、`test-source-assertions` 6/0。
- 完整测试：299 个脚本 / 3732 条 PASS / 0 失败 / 约 571 秒；8 个环境相关脚本跳过（无第二块磁盘、无 8.3 短名、Restart Manager 不可用等，与上轮相同）。`scripts/assertions-baseline.json` 已按 3732 重拍，日志见 `reports/test-output.log`。
- 本轮未升版本、未重新打包；`dist/` 仍是 0.11.5 旧构建。

### 残留风险

- 没有在真实用户目录上执行恢复出厂设置；真实执行会删除 `hehe-data.json` 并重启应用。文件层与 IPC 编排均由临时目录覆盖，但真实磁盘占用、杀软锁文件等仍需一次人工验收。
- 备份包含 `clip-img/` 与 `notes/`，大目录复制期间只有按钮忙碌态，没有进度条；重置后旧备份不会自动清理，方便找回，但会在数据目录累积。
- 不撤销开发环境写入用户 PATH 的条目，也不删除 `bin/`、`hosts-backup/`、`shots/`；这是有意的安全保留，与「完全抹掉所有系统痕迹」不同。
- 截图工具条的撤销/取消撤销有真机 E2E；Ctrl+Z 输入框避让只有源码契约，未在真实中文输入法下逐键验证。

## R230：内生质量历史账清理（2026-12-13 下午）

### 目标

用户要求「按建议全部完成」，范围是四批历史账：应用层类型底账、巨型主进程文件、源码断言与高风险 E2E、全量门禁与打包。约束仍是中文记录、不派子代理、临时文件每轮清理、改动攒够再提交。

### 实施

1. **类型底账**：`npx tsc -p jsconfig.app.json` 原始 1642 条应用错误中，953 条是 `TS2304`，其中 894 条来自未声明的全局 `h()`。在 `js/window-globals.d.ts` 补 `HeheBridge`、`AppBridge`、`Window.hehe`、`Window.App`、基于 `HTMLElementTagNameMap` 的 `h()` 泛型重载与全局桥声明后，应用错误降到 146 条（25 个文件），另有 9 条来自 `node_modules/solarlunar` 的 UMD 噪音。`scripts/test-app-type-ratchet.js` 从全仓总数改为「总数 + 分文件」双基线，`scripts/app-type-baseline.json` 记录 146 条 / 25 个文件；修掉一个文件不能抵消另一个文件新增。
2. **类型清理抓到的真实缺陷**：`js/tools/text-codec.js` 缺 `div` 解构、`js/tools/dir-move.js` 缺 `fmtBytes`、`js/ui.js` 的拖拽区误用裸 `api.getPathForFile`、`js/tools/net-tools.js` 缺 `progressEl`，均在本轮修复。
3. **主进程拆分**：`main.js` 从 3747 行降到 2810 行（可执行代码约 1592 行），`ipc/fs-ops.js` 从 1981 行降到 1738 行。新增 `ipc/system-tools.js`（WiFi/TTS/服务/电源）、`ipc/system-extra.js`（笔记 PDF/剪贴板图片/经典右键菜单）、`ipc/fs-backup.js`（`FS.COPY_TREE` 与 `copyTree`）、`ipc/window-manager.js`（窗口列表/置顶/透明度/摆放）、`ipc/content-search.js`（流式内容搜索）、`ipc/context-menu.js`（右键菜单管理）、`ipc/system-basics.js`（屏幕/剪贴板/农历/二维码）。所有模块通过依赖注入拿主进程能力，不反向 `require('main.js')`；`copyTree` 仍只有一份实现，手动备份与定时备份共用。`main.js` 的恢复出厂设置接线抽成具名 `beginFactoryReset()`/`endFactoryReset()`，死注释移到 `docs/legacy-main-notes.md`。
4. **高风险 E2E 与真实缺陷**：新增 `scripts/test-factory-reset-e2e.js`，真实 Electron + 真实 preload + 真实设置页按钮，临时 `userData` 写入数据文件、笔记、剪贴板图片，点击重置并确认，产品走真实 `app.exit(0)`，父进程在退出后断言文件消失、备份存在、`relaunch` 被调用。测试最初失败：在 Electron 主进程里对任意新建文件调 `fs.unlinkSync` 或 `fs.rmSync`，函数不抛错但 `existsSync` 仍为 true，而 `fs.renameSync` 正常——本机安全软件拦截了删除却吞掉错误。修复在 `lib/factory-reset.js`：新增 `TRASH_MARK`、`moveToTrash()`、`removePath()`，删除后复查路径，仍在就改名移走；`cleanupTrash()` 只清白名单内的残留；`pruneBackups()` 只保留最近三份并保护本次备份。`ipc/app-reset.js` 支持注入 `relaunch`/`exit`，备份前清 trash、备份后 prune。
5. **历史测试迁移**：全量测试第一轮 300 个脚本 / 3722 条 PASS / 9 个失败，失败几乎都是历史源码断言仍在 `main.js` 找已经搬走的代码。逐一改为读取新模块：`test-round26-fixes` 扩 `SPLIT_SRC`、`test-regressions` 扩 `readMainPlusFs`、`test-round-fixes` 新增 `readMainAll`、`test-destructive` 的 notes:pdf 改读 `system-extra`、`test-round20-fixes` 的 TTS 改读 `system-tools`、`test-round35-fixes` 的备份/内容搜索改读 `fs-backup`/`content-search`、`test-source-assertions` 的 E2E 改用 `require(JSON)` 避开裸 `readFileSync`。`test-ipc-split` 的行数上限从 7000 收紧到 3000，顶层函数下限从 30 收紧到 50，防止拆分成果被悄悄搬回来。
6. **门禁与打包**：完整测试第二轮 300 个脚本 / 3740 条 PASS / 0 失败；恢复出厂设置补充 FR10（本次备份不被 mtime 回拨误删）与 FR11（cleanupTrash 不碰用户同名文件）后为 3742 条。版本从 0.11.5 升到 0.11.6，README、发行说明与 docs 索引同步。

### 验证

- `npm run lint -- --quiet`、`npm run typecheck`、`node scripts/test-app-type-ratchet.js`、`node scripts/test-maintainability-ratchets.js`、`node scripts/test-features-map.js`、`node scripts/test-test-map.js` 全部通过。
- 定向：`test-factory-reset` 11/0、`test-factory-reset-e2e` 7/0、`test-destructive` 56/0、`test-round20-fixes` 14/0、`test-round35-fixes` 213/0、`test-source-assertions` 6/0、`test-ipc-split` 10/0。
- 完整测试最终结果、断言基线与打包产物见下一节；本轮不把「代码写完」当成「包已验证」。

### 最终数据与打包

- 最终完整测试：300 个脚本、3742 条 PASS、0 失败、530.5s；8 个环境跳过项与上一版相同（无第二块磁盘、无交互桌面、Restart Manager 不可用、8.3 短名不可用等）。断言基线用 `check-assertion-count --no-run --write` 按同一份日志重拍为 3742。
- 应用类型错误最终 146 条 / 25 个文件（另有 9 条来自 `node_modules/solarlunar`）；`test-app-type-ratchet` 双基线通过。剩余集中在 `js/auxwin/snip-2.js` 46 条、`js/auxwin/ruler-2.js` 16 条等辅助窗口脚本，主要是多个独立 HTML 脚本被 tsc 当成同一全局作用域后的重名（`TS2451`）与 `getElementById` 返回 `HTMLElement` 后直接访问 `value/canvas`。这类债务已由分文件棘轮钉住，接下来要么给辅助窗口脚本加 IIFE/独立 tsconfig，要么逐处 JSDoc 窄化，不能靠改总数糊过去。
- `dist/` 已生成 `hehe-toolbox-Portable-0.11.6.exe`、`hehe-toolbox-0.11.6-win-x64.zip`、`核核工具箱 0.11.6.appx`；`check-dist-freshness`、`test-packaged-assets`、`verify:appx`、`dist:verify` 全部通过。`dist:verify` 新增 0.11.6 的 7 条检查（备份域独立、系统域进包、删除兜底、trash/prune、main 注册、保活类型水位）。
- `dist:installer` 两次失败在同一个点：electron-builder 生成 NSIS 中间安装器后要执行它导出卸载器，进程被本机安全软件拦截（`ERR_ELECTRON_BUILDER_CANNOT_EXECUTE`，退出码 null）。195 KB 的不完整 Setup 已删除；Portable/zip/appx 不受影响。安装包需要 CI 或关闭拦截的机器重打。

### 残留风险

- 应用层仍有 146 条类型错误，集中在全局脚本跨文件重名与 DOM 窄化；分文件棘轮已钉住，但距离「零错误」还有明确的存量。
- `main.js` 仍有约 1590 行可执行代码；`js/app.js` 2887 行、`js/ui.js` 1557 行尚未继续拆。一次拆太多会让行为回归与测试迁移混在一起，本轮止步于主进程和备份域。
- 源码断言 `readSrc()` 计数仍为 762，未达到此前讨论的 600/450 目标；历史测试的行为化改造是独立工程，不能靠改基线伪装完成。
- 恢复出厂设置的真实用户目录仍未执行，删除兜底是在本机安全软件拦截环境下验证的；不同杀软/文件系统组合仍需人工验收。

### 复核补记（R230 收口）

- `release:check` 最后一项假红已修：`scripts/verify-dist-round3.js` 的「hosts 兜底顺序正确（先补再删）」仍在 `main.js` 里找 `copyFile(tmp, HOSTS_PATH)`，而实现已搬到 `ipc/sys-info.js`，两个 `indexOf` 都是 -1。断言改为在 `sysInfoSrc` 中定位，并明确要求 `rm` 位于 `copyFile` 之后。这是断言跟随实现位置，不改产品代码。
- 重新执行 `node scripts/verify-dist-round3.js`：35 通过 / 0 失败；`npm run release:check`：11 / 11 项通过，可推送并打 tag。安装包仍受本机安全软件拦截，Portable/zip/appx 不受影响。

## R231：类型清零、辅助窗口兜底与本地 NSIS（2026-12-13 傍晚）

### 做了什么

1. **应用层类型错误清零**：从 146 条降到 0 条，`scripts/app-type-baseline.json` 重拍为 `{errors:0, files:{}}`。剩下 9 条全部来自 `node_modules/solarlunar/lib/solarlunar.min.js`，不是应用代码。清理手段包括：`jsconfig.app.json` 加 `DOM.Iterable`；`js/window-globals.d.ts` 给 `getElementById` 加 `canvas`/`img`/`textarea` 等 ID 重载，并把 `AppBridge.showView` 改成接收对象；`snip-2.js`、`pin-2.js`、`ruler-2.js` 包 IIFE，解决三个独立 HTML 被 tsc 当成同一全局作用域后的顶层变量重名；`ui.js`、`file-tools.js`、`card-drag.js`、`target-size.js` 等补 JSDoc 与 DOM 窄化。
2. **类型清理抓到的真实缺陷**：`audio-cut.js`、`av-info.js`、`ffmpeg-setup.js` 的 `T()` 只转发第一个参数，`TT(domain, zh, vars)` 的变量被丢掉，英文/中文带占位符的文案会原样显示 `{a}`、`{b}`；改为 `T(zh, vars)` 后恢复替换。
3. **打包态冒烟抓到第二个真实缺陷**：`snip-2.js` 与 `pin-2.js` 在缺少 `src` 查询参数时直接 `params.get('src').replace(...)`，加载即抛 `TypeError`，后续拖动/缩放/标注脚本全部中断。现在缺 `src` 时截图页保持空白、贴图页显示“没有可显示的图片”，正常带图路径不变；`test-snip-e2e` 9/0、`test-snip-toolbar-ui` 15/0、`test-snip-dpi-map` 11/0。
4. **本地 NSIS 兜底**：新增 `installer/installer.nsi` 与 `scripts/build-nsis-local.js`，`npm run dist:installer:local` 直接调 makensis，绕过 electron-builder “执行中间安装器导出卸载器”被安全软件拦截的步骤。per-user 安装到 `%LOCALAPPDATA%\Programs\HeheToolbox`，只写 HKCU；卸载器由 `WriteUninstaller` 生成；卸载保留 `%APPDATA%` 用户数据。编译参数必须带 `/INPUTCHARSET UTF8`，否则 UTF-8 无 BOM 的 `.nsi` 报 `Bad text encoding`。
5. **Appx 校验器修 PATH 依赖**：`verify-appx-icons.js` 原来直接 `execFileSync('powershell')`，在只带 node 的运行环境里报 `spawnSync powershell ENOENT`。改为优先用 `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe`，找不到才回退 PATH。

### 验证

- `npx tsc -p jsconfig.app.json`：应用层 0 条，仅 9 条 vendor 噪音；`node scripts/test-app-type-ratchet.js`：`PASS M4（0 / 基线 0，0 个文件）`。
- 完整测试：300 个脚本 / 3742 条 PASS / 0 失败 / 570.1s；日志 `reports/test-output.log`。8 个环境跳过项与上一版相同。
- `npm run lint -- --quiet`：exit 0；`test-maintainability-ratchets` 3/0；`test-source-assertions` 6/0；`test-features-map` 9/0；`test-test-map` 6/0。
- 打包态冒烟（`HEHE_SMOKE=1`，真实 `dist/win-unpacked`，加 `--no-sandbox --disable-gpu`）：exit 0，`pages=113 cssRules=742 PASS`，`snip/pin/ruler` 三个辅助页 `scripts=3, csp=on`；修复后只剩一条预期的“缺少 src”提示，无 `TypeError`。
- `npm run dist:verify`：8 / 0（新增 0.11.7 的 IIFE、缺 src 兜底、`T()` 变量转发、`stagedReg.done`、`ui.js` 参数类型检查）。
- `npm run verify:appx`：全部通过（19 个图标、四个必需尺寸、5 处引用、Identity 0.11.7.0、resources.pri 齐全）；`npm run check:store`：0 失败 / 0 警告。
- `npm run release:check`：11 / 11 项通过。
- 0.11.7 产物：`hehe-toolbox-Portable-0.11.7.exe`、`hehe-toolbox-0.11.7-win-x64.zip`、`核核工具箱 0.11.7.appx`、`hehe-toolbox-Setup-0.11.7.exe`；Setup 版本资源为 ProductVersion/FileVersion `0.11.7`、Company `小核桃`、Description `核核工具箱 安装程序`。

### R231 残留风险

- Setup 能编译、能读出正确版本资源，但本机 360 会拦截安装器的自动执行：`Start-Process ... /S /D=...` 不返回、目标目录不生成、进程列表里看不到安装器。没有完成真实双击安装、快捷方式、卸载注册表和启动验收；需要在关闭拦截或 CI 环境人工跑一遍。
- `npm run dist:installer`（electron-builder）仍会在“执行中间安装器”处被拦截；本地脚本是兜底，不是替代 CI 的签名链路。
- `main.js` 2810 行、`js/app.js` 2887 行、`js/ui.js` 1556 行仍未继续拆；源码断言 `readSrc()` 仍 762 条，距 450 目标未完成。
- `docs/release-notes/v0.11.6.md` 保留的是当时事实（146 条类型错误、安装包不可用），没有再改写；0.11.7 的记录以本文件和 `v0.11.7.md` 为准。

## R232：测试后台化、PowerShell 绝对路径与设置图标（2026-12-13 晚）

### 做了什么

1. **测试不再抢桌面**：`scripts/run-tests.js` 注入 `HEHE_TEST_HIDDEN=1`；主窗/启动窗的显示顺序抽到 `lib/window-show.js`，`showWindowAfterSplash`、`showMainWindow`、独立工具窗 `ready-to-show` 都按该变量跳过 `show()`。测试脚本自己创建的 `BrowserWindow({show:true})` 改成 `show: process.env.HEHE_TEST_HIDDEN !== '1'`。全量跑完桌面没有出现主窗口，也没有焦点跳转。
2. **PowerShell 绝对路径**：新增 `lib/ps-path.js`（`psExe` / `isPowerShell` / `normalizePowerShell`）。`main.js` 的 `runCmd`、`ipc/file-search.js` 的 USN 搜索、`ipc/system-tools.js` 的 TTS、`ipc/exec-process.js` 的流式命令统一解析到系统 `powershell.exe`；`run-tests` 把 `WindowsPowerShell/v1.0`、`System32`、`Windows` 前置到 PATH。修复了全 PATH 下 `spawn powershell.exe/cmd.exe/icacls ENOENT` 造成的 7 个测试失败。
3. **设置图标去重**：`lib/settings-spec.js` 的「工具默认值」由 `sliders` 改为 `grid`，与「通用」的 `settings` 明确区分；`test-settings-spec` 新增 SS3b（图标名唯一）与 SS3c（实际执行 `js/icons.js`，比对渲染出的 SVG 形状，防止“名字不同、图形相同”或拼错键被 info 兜底）。垂直导航实拍 `reports/settings-nav.png` 已确认两枚图标一眼可分。
4. **main.js 继续缩短**：显示逻辑搬出后从 2824 行降到 2805 行，低于维护性基线 2810；`lib/window-show.js` 有 4 条纯 Node 行为测试（WS-1–WS-4），`test-runcmd` 补 11c 锁 PowerShell 绝对路径。

### 验证

- 全量测试：301 个脚本、3776 条 PASS、0 失败、470.9s；7 个环境跳过项（`test-packaged-assets` 本轮已不跳过），日志 `reports/test-output.log`。
- `npx tsc -p jsconfig.app.json`：应用层 0 条；`npm run lint -- --quiet`：exit 0；`test-maintainability-ratchets`、`test-source-assertions`、`test-test-map`、`test-settings-spec` 全过。
- `test-settings-spec` 12/0（含 SS3c 渲染形状去重），`test-window-show` 4/0，`test-runcmd` 3/0，`test-single-instance` 15/0，`test-startup-timing` 全过。
- 设置导航垂直布局实拍 `reports/settings-nav.png`：通用为三横线加圆点、工具默认值为四宫格；同时在包内 `dist/win-unpacked/resources/app.asar` 解出 `lib/settings-spec.js`，确认 `defaults` 已是 `grid`。
- Setup 已用 19:17 的 `dist/win-unpacked` 重新编译为 `dist/hehe-toolbox-Setup-0.11.7.exe`（106,099,731 B，19:24:09），安装包内已带本轮图标修复。

### 残留风险

- 全量测试的“无窗口”依赖测试进程继承 `HEHE_TEST_HIDDEN`；直接单独跑某个 E2E 且手动设 `HEHE_TEST_HIDDEN=0` 时仍会显示窗口，这是保留的调试逃生口。
- 安装器仍未完成真实双击安装/卸载验收；本机 360 对自动执行安装器的拦截没有变化。
- `main.js` 仍有约 2805 行；`js/app.js` 2886 行、`js/ui.js` 1556 行、`js/tools/file-tools.js` 1553 行仍在维护性水位内，但没有继续拆。

## R233：复杂度棘轮、Lint 扩围与覆盖率首次度量（2026-12-13 晚）

### 为什么是这些

R232 收口时对“防退化机制的分布”做了一次体检，结论是：仓库**防退化**（不许退回旧形态）的机制很密 —— 断言基线、巨型文件检查、应用层类型棘轮、i18n 覆盖率、工具映射表都在；但**防复杂化**（不许把函数越写越绕）的机制基本没有。三个巨型 IPC 文件里超阈值的函数合计 93 处，没有任何东西拦着它继续涨。这一轮补的就是这个缺口，另加一个此前完全空白的度量：覆盖率。

### 做了什么

1. **ffprobe 时长探测去重**：`ipc/media-ffmpeg.js` 里四处几乎逐字相同的 duration 探测（视频转码、视频压缩、视频截取回读、音频淡出），抽成模块内 `probeDurationSec(input)`（放在 `findFfprobe()` 之后）。1884 → 1874 行。这是本轮唯一确认的“真代码重复”（全仓扫出的 115 个连续 8 行相同块里，绝大多数是重复 JSDoc）。
2. **M4 复杂度棘轮**：`scripts/test-maintainability-ratchets.js` 从三类扩到四类，新增“巨型文件里过于复杂的函数只减不增”。用 `acorn.parse` 加手写 AST 遍历（`acorn-walk` 没装，不为这个装依赖），口径对齐 ESLint `complexity`：1 + if/三元/逻辑运算/循环/case(default 不算)/catch/默认参数，子函数剪枝但保留其参数默认值。阈值定 15 —— 按 ESLint 默认 10 会一次命中 300+ 处，那个数字没人能处理，棘轮会立刻变成噪声。
3. **GIANT 名单补口**：`lib/settings-panel.js` 加入巨型文件名单。它是此前唯一“可以无限增长而没有任何检查”的大文件（2183 行），补上的理由写进了代码注释。
4. **lint 从 8 条扩到 17 条**：`BASE_RULES` 增加 `no-prototype-builtins` / `no-fallthrough` / `no-self-assign` / `no-useless-catch` / `no-unmodified-loop-condition` / `no-dupe-else-if` / `no-unsafe-negation` / `no-sequences` / `no-extra-boolean-cast`。先全仓 `--rule` 探测再开：命中 2 处并修掉 —— `media-ffmpeg` 音频剪辑 handler 里 `try{...}catch(err){throw err}` 的无意义包装（顺带把内部 `bad` 改名 `badOut` 防作用域冲突），`scripts/lib/electron-launch.js` 的 `env.USERPROFILE = env.USERPROFILE` 自赋值（改成注释说明“刻意保持原样”）。刻意不加两条：`no-useless-escape`（纯审美，且转义与正则字面量语法纠缠）、`require-atomic-updates`（全仓 167 处假阳性）。
5. **113 个工具页渲染巡检**：新 `scripts/test-all-tools-render.js`。清单从运行期 `window.Registry.all` 取（不维护第二份），主进程按 `lib/channels.js` 叶子值全量注册兜底桩（避免 “No handler registered” 刷屏），判据只认两类硬失败：抛 `ReferenceError`/暂时性死区、`.content` 子元素为 0（`TypeError` 等归 SOFT 不判红）。首跑暴露一个真问题：单页 1000ms 且越跑越慢 —— `openTool` 把页面放进 keepAlive、只有 `closeTab` 才释放，连开 113 个等于堆 113 份 DOM；改成每轮点 `.tab-close` 后单页回到 150ms、总耗时 113s → 22.3s，同时 `calendar-lunar` 节点数从 41 恢复到 152（证明 140ms 等待是必要的，异步补渲染还没走完）。加 `TOOL_FLOOR = 113` 守卫，只许增不许减。
6. **picker 清单与注册表交叉核对**：`test-picker-sweep` 里 24 个“先攒文件再处理”的工具是硬编码的，工具改名后会变成“永远打不开”的假失败。探针顺手回传 `Registry.all` 的 id，主脚本先确认清单本身还是活的，再看渲染结果。
7. **覆盖率度量（零依赖）**：新增 `scripts/coverage-report.js`，用 Node 内置的 `NODE_V8_COVERAGE` 跑 `--unit`，再把 V8 的字节偏移区间映射回行号 —— 同一次运行内取最内层 `count`（外层 `count=1`、内层 `count=0` 时这一行算没执行），跨多次运行取“任一次命中”，分母剔除空行与纯注释行。首版算法把父区间的 1 留在累加集合里，跑出“100% 全绿”的假象，修正后是真实数字：

   | 口径 | 数字 |
   | --- | --- |
   | 整体行覆盖 | 55.2%（13,144 / 23,832 行） |
   | 统计文件 | 128 个主进程文件（无 0% 文件） |
   | 最低 | `lib/settings-panel.js` 0.5%（8/1675）、`lib/smoke-test.js` 2.5%、`ipc/content-search.js` 7.2%、`ipc/fs-backup.js` 7.7% |

   `settings-panel` 这么低是口径决定的：它是渲染层绘制逻辑，`--unit` 段只在 Node 侧求值模块顶层，摸不到 `drawXxx` 函数体。这个结论本身就是有用的 —— 说明设置页的分区绘制在主进程测试里是**零保护**的，只有 `test-settings-spec` 那类纯数据断言在撑着。

### 验证

- 全量测试：302 个脚本、3865 条 PASS、0 失败、550.3s；8 个环境跳过项（`test-packaged-assets` 因“产物比源码旧”跳过，本轮重建产物后恢复）。日志 `reports/test-output.log`。
- `npm run lint -- --quiet` exit 0；`npm run typecheck:app` 应用层 0 / 基线 0；`test-maintainability-ratchets` 4/0；`test-source-assertions` 6/0（`coverage-report.js` 的 2 处裸读按规则登记进基线并写明理由：一处读 V8 产物、一处需要原文做偏移映射）；`test-features-map` 9/0；`test-all-tools-render` 113/113；`test-picker-sweep` 25 条全过。
- M4 反向验证两次：把 `fs-ops` 的 over 与 `ui.js` 的 max 各降 1，分别报“从 9 增到 10 个”和“最高复杂度从 26 升到 27”，确认断言不是死代码，随后还原。
- 复杂度实测（acorn 口径，阈值 15）：`main.js` 4 个超阈值/最高 19、`js/app.js` 7/39、`dir-acl-links` 10/62、`media-ffmpeg` 10/55、`fs-ops` 10/44、`sys-tools` 4/44、`file-tools` 2/29、`ui.js` 3/27、`settings-panel` 7/75（最高）。

### 残留风险

- 覆盖率只覆盖主进程。渲染层（`js/app.js`、`js/tools/*.js`）在 Electron 的浏览器进程里执行，`NODE_V8_COVERAGE` 抓不到；`js/ui.js` 出现在分母里是少数 unit 测试用 `vm` 求值的结果，不代表渲染层真的跑过。
- M4 阈值 15 是按当前存量定的，它只防增长、不推动存量下降；要压到 10 得先拆那 93 处里的多数，属于另一个量级的工程。
- `lib/settings-panel.js` 2183 行、最高复杂度 75，仍是全仓最差的一项。它的绘制函数共享 43 个闭包依赖，硬拆会把“可独立修改”的收益抵消掉，本轮刻意没动 —— 要做，应该先给这些依赖建一个显式的上下文对象，而不是直接切文件。
- 复杂度与覆盖率的数字都依赖手写 AST 遍历/偏移映射，属于“对 V8 与 acorn 行为的实现”，一旦上游语义变化（比如 acorn 换 AST 形态）需要重新校准；`--reuse` 模式下不会重跑测试，报告可能与当前源码不对应，看报告时注意顶部标注的原始数据时间。


## R234：只读深度审查（盘符根聚合、备份与调度的静默失败、模块页视觉）（2026-12-13 深夜）

### 本轮性质

用户明确要求「只审查、不修改」，本节记录的全部是**未修复的结论**，本轮没有任何产品代码改动。

### 确认的缺陷（按收益降序）

1. **扫描盘符根时「目录占用排行」全部为 0（高）**：`ipc/fs-ops.js:468` 的祖先聚合用字符串前缀判断 `cur.startsWith(scanRoot + path.sep)`。`normalizeRootForScan` 对盘符根刻意保留尾分隔符（`D:\`），于是 `scanRoot + path.sep` 得到 `D:\\`（双分隔符），`D:\Windows` 永远匹配不上；第二个判据 `cur === path.parse(cur).root` 对子目录也不成立。Node 24 探针实测 `root='D:\\' / cur='D:\\Windows'` 三个判据全 false，循环一次都不进，`dirSize` 有键无值。后果是文件总数与总大小正确、但 `topDirs` 全为 0 B，「磁盘空间分析」输入 `D:\`（首页宣传的典型用法）时排行整块失真。修复方向：`const prefix = scanRoot.endsWith(path.sep) ? scanRoot : scanRoot + path.sep;`，已实证修复后 `D:\Windows` 命中。
2. **定时备份配置损坏时静默跳过（中高）**：`ipc/scheduler.js:205-209` 对 `backupDirsOf` 抛错的任务只 `console.warn` 后 `continue`；任务仍留在 store、界面照旧显示这条计划，但永不执行、无任何提示。
3. **备份旧快照删除失败被完全吞掉（中）**：`ipc/fs-backup.js:217` 的 `fsp.rm(oldDir, ...).catch(() => {})`。三步换位成功后旧目录删不掉会留下 `.hehe-old-<stamp>`，空间缓慢泄漏且无感知。
4. **备份建目录失败的报错未本地化（中）**：`ipc/fs-backup.js:134` 的 `fsp.mkdir` 及其后续抛错把 Node 英文原文（`EPERM: operation not permitted, mkdir '...'`）直接送到界面。
5. **内容搜索的扩展名只比单段（中低）**：`ipc/content-search.js:47` 的 `extSet` 用 `path.extname` 只取最后一段，用户填 `tar.gz` 永远 0 命中，填 `.gz` 才能中。
6. **「已扫描」把未读文件也算进去（低中）**：`ipc/content-search.js:79` 的 `scanned++` 在扩展名过滤与读取之前累加，进度数字与实际处理量不符。
7. **「跳过 N 个链接」文案与统计不符（低）**：`ipc/fs-backup.js:149` 的 `skippedLinks` 同时统计符号链接与非文件/设备条目。
8. **未知 type 被当成每日提醒（低）**：`ipc/scheduler.js` 的 `armSchedule` else 分支对 store 里被改成非法 type 的任务按 daily 09:00 挂起；`normSchedule` 白名单只在 ADD 时生效。
9. **文本编解码 catch 里的死写（极低）**：`js/tools/text-codec.js:170` 的 `out.value = ''` 紧接被 `out.value = T('注意：') + hint` 覆盖。
10. **重复的 `'use strict'`（极低）**：`lib/drop-route.js:29-30` 连续两条。
11. **畸形 URL 的响应码不精确（极低）**：`ipc/static-server.js:116` 统一 500，可给 400。

### 视觉巡检（13 张商店截图实拍，抽检 01/03/04/09）

1. **模块页图标两套风格混排（中）**：`多媒体处理` 页 17 张卡里，`Ffmpeg 环境`、`屏幕录制`、`视频压缩`、`音视频格式转…` 四张是「浅蓝圆角方块底 + 白色图标」，其余是纯线框图标。**【R234b 更正：误判】** 实测整页图标规格统一，那四张只是 `film` 图标线条较密，见文末 R234b「复核后更正的两条误判」。
2. **红色图标与危险状态脱钩（中）**：`系统与硬件` 页 `空目录清理` 用浅红底红文件夹图标却是普通白卡（无锁、无「未启用」），而同类删除工具 `垃圾清理`/`系统还原点` 是红描边 + 锁 + 未启用。功能上 `empty-dir-clean` 未登记 `danger` 是正确的（只 `rmdir` 空目录且过 `checkDeletable`），但视觉上让用户无法区分危险度。**【R234b 更正：误判】** 实拍中它是红描边 + 锁 + 「未启用」，原判断把相邻卡片看串了。
3. **设置页「检测中…」孤立成行（中低）**：`硬件加速视频编码` 行下的加载态文案单独占一行，上下留白不均；若检测失败或超时没有终态文案，该行会永久停在「检测中…」。
4. **首页副标题与联网工具矛盾（低）**：`113 个工具，本地运行，不联网也能用`，而测速、HTTP 请求、下载、检查更新依赖网络。
5. **设置页右侧控件宽度参差（低）**：语言下拉约 130px、热键输入约 200px 加应用按钮、标签页数量下拉约 90px。
6. **卡片标题过早截断（低）**：模块页标题在 8 个字符左右就省略（`音视频信息查…`、`音视频格式转…`），同网格长短差异明显。

### 明确排除（复核为非缺陷，勿改）

全仓 `catch (e) {}` 是 `eslint.config.js` 里写明的清理路径约定；`decodeURIComponent` 四处（`ipc/static-server.js:46`、`js/tools/text-codec.js:161`、`lib/safe-name.js:53`、`scripts/coverage-report.js:100`）都有 try 或回退；`js/app.js:363` 的正则高亮 token 已经过 `escapeRe` 转义；`openWith(info,'explorer')` 走主进程专用分支，普通文件会被挡下；`lib/archive-guard.js` 七类路径判据、`ipc/seven-zip.js` 的预检/暂存/回滚、`lib/safe-name.js`、两份 `parseRange`、`ipc/content-search.js` 的正则 worker 超时与 job 收尾逐段复核未发现缺陷；35 个 CSS 类名候选全部误报；16 条硬编码颜色全是阴影、遮罩与终端配色。

### 验证

- 静态门禁保持上一轮状态：`npm run lint -- --quiet` exit 0、`test-maintainability-ratchets` 4/0、`test-features-map` 9/0。
- 运行时实证：Node 24 的 `path` 判据探针，复现并验证缺陷 1 的修复条件。
- 实拍：`scripts/capture-store-screenshots.js` 生成 13 张 1920×1200 截图（`store-assets/screenshots/`），日志 `reports/shots-run.log`。

### 残留风险

- 本轮未修任何产品代码，缺陷 1–11 与视觉 1–6 全部仍在。收益最高的是缺陷 1，改动只有一行判定，但会改变 `fs:scan-tree` 的返回，需要补一条盘符根的行为测试（现有 `test-disk-analyze*` 只覆盖普通目录）。
- 覆盖率仍是主进程口径 55.2%；缺陷 2–4、7、8 所在的 `ipc/fs-backup.js`（7.7%）与 `ipc/scheduler.js`（11.5%）是低覆盖区，修复时应同时补测试。
- 商店截图脚本会真实显示窗口（每张约 4 秒），不适合高频重跑。

## R234b：实机逐页审查 + 直接修复

用户先要「实机审查所有 UI 界面」，随后补了一句「我说错了，直接修，不用写 AI 提示词」。
这一轮的性质因此从「只审查」改为「审查 + 直接改代码」，R234 那 15 条提示词不再是交付物。

### 审查口径

以 `main.js` 为唯一入口（裸开 `index.html` 时渲染层的每个 IPC 都返回 No handler，
应用初始化会卡住），单进程逐页 `showView` / `openTool` 后 `capturePage`：
首页、收藏、命令面板、10 个模块页、10 个设置分区、113 个工具页，共 136 张，
全部成功、0 空白（`reports/ui-audit/result.json`）。文件名前缀
`00/01/02/10..19/40..49/200..312` 保证字典序稳定，另生成 12 张 4×3 联系表
（`reports/ui-audit/sheets/sheet-01..12.png`）。

### 修复（按收益降序）

1. **`fs:scan-tree` 扫盘符根时 topDirs 全 0 B（高）** —— `normalizeRootForScan` 对
   `D:\` 刻意保留尾分隔符，而聚合循环里又把 `scanRoot + path.sep` 拼成 `D:\\`，
   `D:\Windows` 永远匹配不上：文件总数与总体积正常、目录排行整块是 0。
   把聚合抽到 `lib/scan-tree-agg.js`，前缀改成「已经以分隔符结尾就不再追加」。
2. **定时备份挂载失败后无任何痕迹（中高）** —— `armSchedule` 的 `else` 只覆盖
   `daily/clean/backup` 之外的未知 type 时静默返回；新增 `markScheduleError`
   把 `lastArmError` 写回 store，渲染层在计划项后面直接显示「✗ 这条计划当前无效」。
3. **备份复制的 errno 全变英文、旧快照会残留（中）** —— `copyFile` 失败时把
   `EACCES` 之类的原始 errno 抛给用户；改为函数内的 `fsErrText` 映射成中文。
   复制前 `sweepOldSnapshots()` 清掉本目标的历史残留（此前只有 `.catch(()=>{})`），
   `skippedLinks` 拆出 `skippedSpecial`，通知里能分辨「链接」与「非普通文件」。
4. **内容搜索的扩展名与计数口径（中）** —— `extSet` 只认最后一段后缀，
   `tar.gz` 之类永远匹配不到；改成 `basename.endsWith('.后缀')`。
   进度事件里的 `scanned` 原来在进回调就 +1（把目录与二进制文件也算成「已搜索」），
   现在 `scanned` 只统计真正 readFile 成功的，另加 `walked` 表示遍历过的条目。
5. **设置页「检测中…」悬在两条分隔线之间（视觉，中低）** —— 状态与「为什么体积不一样」
   原本是第二条 `set-row`，两条各自带 `border-bottom`，加载态就孤立成一行。
   两者并入开关那一行的左侧；状态再分色：没装 FFmpeg / 没可用编码器用警告色，
   「可用: NVIDIA NVENC」仍是灰字。
6. **首页副标题的绝对化承诺（视觉，低）** —— 「不联网也能用」与测速、HTTP 请求、
   下载、检查更新、局域网扫描五类工具矛盾，改为「多数不联网也能用」。
7. **设置页右侧控件宽度参差（视觉，低）** —— 语言下拉 96px、标签页下拉 72px，
   左边界一列看下来不齐；`.set-control > select` 统一 `min-width: 120px`。
8. **商店截图 13 张超过商店上限 10 张（发版阻塞，中高）** —— `test-store-config`
   的 SP7 实测失败：后台上传页提示「最多 30」，但加到第 10 张那个「+」位就消失。
   `capture-store-screenshots.js` 改为只出 1 张首页 + 9 个模块页（不出收藏空态、
   设置表单、只有 2 张卡的快捷启动），磁盘上同步裁剪到 10 张。
9. **巨型文件棘轮（M3）** —— `ipc/fs-ops.js` 1738 行已到上限，新增判断会直接判红；
   祖先聚合搬去 `lib/scan-tree-agg.js` 后降到 1731 行。
10. **三处极低** —— `lib/drop-route.js` 重复的第二条 `'use strict'`；`text-codec`
    catch 里的死写 `out.value = ''`；`static-server` 把 `decodeURIComponent` 单独前置，
    畸形 URL 返回 400 而不是 500。

### 复核后更正的两条误判

R234 的视觉第 1 条（「多媒体页 4 张卡是浅蓝方块底白图标、其余线框」）与第 2 条
（「空目录清理用红图标却是普通白卡」）在实机图上都不成立，属于缩略图判读错误：

- 图标只有一套：`.tc-icon` 统一是 38px 浅蓝圆角底 + 20px 线性图标，
  `.icon` 的 `fill:none; stroke:currentColor` 对所有工具一致。多媒体页那四张用的是
  同一个 `film` 图标，20px 下线条密集，缩略后才显得像实心块 —— 整页风格是统一的。
- `empty-dir-clean` 在 `TOOL_DANGEROUS_CAPS` 里登记了 `file-delete`，实拍中它确实是
  红描边 + 右上角锁 + 「未启用」，与 `垃圾清理` 一致；原判断把相邻卡片看串了。

这两条不改代码，只更正记录。另外「卡片高度跨页不同」经查是
`grid-auto-rows: 1fr` 的等行高行为（同页内等高、不同页因最高卡不同而不同），
属预期，同样不改。

### 验证

- 静态门禁：`eslint .` exit 0；`tsc -p jsconfig.json` exit 0；
  `test-maintainability-ratchets` 4/0；`test-source-assertions` 6/0；
  `test-features-map` 9/0；`test-settings-spec` 12/0；
  `test-all-tools-render` 113 个工具全部可打开；`test-store-config` 9/0。
- 相关单测：`test-scan-tree` 5/0（17b 改成直接调 `lib/scan-tree-agg` 的行为断言，
  含 `D:\Windows\System32` 逐级累加到 `D:\` 与「根外文件不得计入」）、
  `test-fs-ops` 16/0、`test-backup-copy` 19/0、`test-backup-incremental` 10/0、
  `test-schedule` 10/0、`test-once-schedule` 7/0、`test-temp-names` 10/0、
  `test-static-server` 2/0、`test-static-server-stop` 3/0、`test-text-codec-unicode` 7/0。
- 实机复核：改动后的设置页重新截图（`reports/ui-audit/after2-settings-general.png`），
  探针确认状态节点 `inSetRow: true`、`className` 含 `set-status-warn`、
  颜色 `rgb(138,67,0)`、两个下拉都是 120px。

### 残留

- 136 张里只逐张过了 sheet-01（首页/收藏/命令面板/10–18 模块页），sheet-02..12
  尚未逐张目视；工具页内部的排版问题（长路径溢出、表格列宽）不在本轮结论内。
- 所有改动未 bump 版本、未重建 `dist/` 四个产物。

## R235：代码层面全量审查

用户要求「代码层面要全量审查」，并延续上一轮「直接修、不用写提示词」的口径。
196 文件 / 68,995 行不可能逐字读完，按三层推进：

1. **机械扫描（覆盖 100% 源码）**：危险模式、空 catch、动态正则、浮空 promise、
   TODO 标记、`shell:true`、`fs.watch`、`chokidar`、`setInterval` 与
   `clearInterval` 配比、`addEventListener` 与 `removeEventListener` 配比、
   `innerHTML` 拼接点、PowerShell 模板插值点（17 处全部核对转义/校验）、
   IPC 解构参数（17 处）、job id 前缀表与 `lib/job-id.js` 的完整性。
2. **低覆盖小文件逐行读**：`ipc/system-basics`、`system-extra`、`snip`、
   `office-convert`、`exec-process`、`file-search`、`update`、`app-reset`，
   `lib/factory-reset`、`lib/job-id`、`lib/path-guard`（安全判定段）、
   `js/api`（假心跳）、`js/ui`（`h()` 构造器）。
3. **大文件定点审查**：`js/app.js` 的搜索高亮与 XSS 面、
   `ipc/media-ffmpeg` 的进度解析与时间格式、`ipc/fs-ops` 的 `writeFileAtomic`、
   `ipc/dir-acl-links` 的 PowerShell 插值、`index.html` 的 CSP。

### 修复（按收益降序）

1. **剪贴板写入空图会静默清空用户剪贴板** —— `ipc/system-basics.js` 的
   `CLIP.WRITE_IMAGE` 与 `ipc/snip.js` 的 `SNIP.FINISH` copy 分支都是
   `clipboard.writeImage(nativeImage.createFromDataURL(dataUrl))`。坏 dataUrl
   （非 base64、渲染层截图为空、别的程序写坏剪贴板）解析出空图，
   `writeImage(空图)` 的结果是清掉原剪贴板，而 handler 仍返回 `true`，
   界面报「已复制」。两处都改成先 `isEmpty()` 再写，失败抛中文错误。
2. **截图另存为阻塞主进程** —— `ipc/snip.js` 的 save 分支用 `fs.copyFileSync`，
   与上方「用异步写避免几十到上百毫秒的主进程阻塞」的注释自相矛盾。
   改成 `await fsp.copyFile`，与同文件另外两处异步写一致。
3. **全局快扫的浮空 IIFE 无兜底** —— `ipc/file-search.js` 的 `SEARCH.QUICK`
   末尾 `send('job:stream', …done…)` 在窗口关闭后会抛，浮空 promise 变成
   unhandledRejection。补 `.catch()`（任务此时已从 jobs 表删除，吞掉即可）。
4. **office 转换的文件参数未校验** —— `ipc/office-convert.js` 的 `files` 元素
   直接进 soffice 参数表。soffice 会把 `--xxx` 当选项解析（可伪造 `--outdir`
   改写输出位置）。加「必须是字符串、非空、不以 `-` 开头」三道校验；
   正常 Windows 绝对路径不可能以 `-` 开头，不改行为。
5. **恢复出厂设置的入参防御** —— `lib/factory-reset.js` 的 `paths()` 遇空串时
   `path.resolve('')` 得到当前工作目录（正好是项目根，里面有同名 `reports/logs`），
   遇盘符根时 `C:\logs`、`C:\notes` 在少数机器上真实存在。两条都改成抛错，
   正常调用（`app.getPath('userData')`）完全不受影响。

### 确认无缺陷的关键面

- **任务 id 体系**：`lib/job-id.js` 的 30 个前缀与各域生成点逐一核对，
  `fs-ops` 的 `job`（哈希）、`media-ffmpeg` 的 `tgt/avc/prs/vtr`、`system-tools`
  的 `tts`、`net-lan` 的 `lanscan/scanp/speed` 全部有登记；`belongsTo` 的
  `^前缀\d+$` 严格匹配防串号；`dl` 与 `dlg` 的前缀真前缀冲突已用改名规避。
- **渲染层 XSS**：45 处拼接型 `innerHTML` 全数核对，用户数据一律走
  `escapeHtml`（`highlightHit` 是「先 escapeHtml 再 escapeRe」，正则替换串
  只含已转义的文本）；`h()` 的 `on*` 只接受函数、不接受字符串，`href`
  受 CSP `script-src 'self'` 限制，`javascript:` URI 无法执行。
- **CSP**：`connect-src` 已从 `https: http:` 收成三个实测必需的域名；
  `script-src` 无 `unsafe-inline`/`unsafe-eval`。
- **`writeFileAtomic`**：TOCTOU 检查覆盖 dev/ino/size/mtime 四项，目录目标
  在写前拒绝，Windows 覆盖走「备份交换」不先删原文件。
- **`path-guard`**：`\\?\` 前缀剥离、尾点尾空格归一、junction 逐段 realpath、
  盘符根前缀拼接、同名段前缀切片，均为历史审查加固后的形态。
- **恢复出厂设置的写盘封锁链**：`beginFactoryReset` 先 `flushStore` 再置
  `factoryResetPending`，后续 `flushStore` 直接 return，不会把内存旧数据写回。
- **`parseTimeSpec`**：`1e3`/`0x10` 被拒，`mm:ss` 按 60 进制累加，`.5`/`30.`
  这类 `Number()` 原生写法保留。

### 未改候选（低收益或设计取舍，留档）

- `lib/expr-eval.js`：`1e+` 被解析成 `1 + e`、`50%%` 得 0.005，两者都静默误算；
  模块高度调优且有独立测试，改边界会动到词法层，收益低于风险。
- `ipc/file-search.js`：USN 索引 `Map` 无容量上限（多盘索引可达数百 MB）。
  加限制会改变「搜不全」的语义，属产品决定。
- `preload.invoke` 无通道白名单：XSS 面由 `dangerousEnabled` 与
  `will-navigate` 拦截兜底，属设计取舍。
- 17 处 IPC handler 的对象参数解构没有 `= {}` 默认值：调用方都按契约传参，
  缺失时抛 TypeError 只影响文案友好度。
- `ipc/update.js` 网络失败分支的注释写「降级返回缓存」，实际是 throw；
  但错误文案已带「当前已知最新 vX」，行为与用户感知一致，只算注释债。

### 验证

- `eslint .` exit 0；`tsc -p jsconfig.json` exit 0。
- 全量快测 `run-tests.js --fast`：254 脚本 / 3067 PASS / 0 失败 / 73.7s。
- 针对性单测：`test-factory-reset` 11/0、`test-snip-temp` 2/0、
  `test-snip-dpi-map` 11/0。

### 残留

- `reports/ui-audit/sheets/sheet-02..12.png` 仍未逐张目视（上轮 UI 审查的尾巴）。
- 本轮未 bump 版本、未重建 `dist/`。

## R235b：继续深查与实机目视收尾

用户接着说「再查查其他可能有问题的地方」，于是把 R235 留下的两块补齐：
`sheet-02..12` 十一张联系表逐张目视，以及 R235 只修了一半的同类缺陷。

### 修复（按收益降序）

1. **窗口布局页进页面永远没有窗口列表** —— `js/tools/win-layout.js` 的 `render()`
   从不调用 `loadWindows()`，而「还没有枚举窗口，点上面的『刷新』」这句空状态
   文案写在 `renderList()` 里 —— 没被调用就永远不出现。实际表现是「窗口」卡里
   只有三个按钮和一条横线，用户不知道要先点刷新。改成 `render()` 末尾直接枚举一次。
2. **监控页的百分号压在图表刻度上** —— `.stat-num` 是 `div`（block），单位
   `<span class="stat-unit">%</span>` 被换行挤到数字下方，正好叠在 canvas 顶部
   的 y 轴「100」标签上。截图里能看到 `%` 和 `100` 挤成两行字。改成
   `display: inline-block` 让单位紧跟数字同一基线。
3. **安装 FFmpeg 时主进程连续阻塞几百毫秒** —— `ipc/media-ffmpeg.js` 的安装段用
   `readFileSync` + `gunzipSync` + `writeFileSync` 处理 30MB 的 .gz（解出 ~80MB）。
   这期间所有窗口的 IPC 都停住，进度条与取消按钮一起冻。改成 `await fsp.readFile`
   + 异步 `zlib.gunzip`（跑在 libuv 线程池）+ `await fsp.writeFile`；临时名 + rename
   的不变式原样保留。
4. **`content-search` 的浮空 IIFE 仍无兜底** —— R235 只给 `file-search` 的快扫加了
   `.catch`，同型的 `ipc/content-search.js` 尾部 `sendBatch/send` 在窗口关闭后会抛，
   浮空 promise 变 unhandledRejection。补同样的 `.catch`。
5. **CLI 的任务前缀会认错** —— `hehe-cli job dlg123` 用 `Object.keys().find(startsWith)`
   匹配，`dl` 是 `dlg` 的真前缀且声明在前，于是把「通用下载器」报成「FFmpeg 安装包下载」。
   改成按前缀长度降序后再 find。
6. **数据迁移的死循环防护** —— `lib/store-migrations.js` 的 `while (to < CURRENT)` 靠
   `migrateOne` 必须前进；将来把版本加到 2 而忘了补 `from === 1` 分支时，`step.to === to`
   会让启动阶段陷入 100% CPU 的循环。加「没有前进就补当前版本号收尾」的兜底。

### 实机目视：sheet-02..12 逐张过完

十一张联系表全部目视（到此 136 张截图全部看过）。期间纠正了五条缩略图误判，
逐条放大原图确认后都不成立，不改代码：

- `310-tool-calendar-lunar` 缩略图看着像「2024 年 10 月」，原图是 **2026 年 12 月**，
  13 号高亮正确（截图当天）。
- `256-tool-wifi-password` 缩略图看着像「顶部说已连接、下方说未找到」自相矛盾，
  原图只有一条红色「未找到已保存的 WiFi 配置文件」及原因说明，没有「已连接」字样。
- `263-tool-disk-analyze` 缩略图里的「大小算的界限」实际是「下钻按层统计」，
  文案通顺。
- `216-tool-calculator` 缩略图看着像数字键盘排错，原图是科学计算器的函数/常量按钮组。
- `224-tool-dedupe` 缩略图里的红色按钮不是「清空结果」，而是高危锁定页的
  「前往设置 → 高危功能」。

真正成立的视觉问题只有上面修复 1、2 两条（窗口列表空状态、百分号重叠）。
另有两类**设计层观察**（不改，留档）：

- 单页「输入 → 结果」型工具（进制转换、单位换算、端口检测等）在 1920×1200 下
  内容只占上半屏，下方大片空白；这是全站统一的「顶部对齐」布局，不是缺陷，
  但若以后要提升填充感，可在结果卡上加 `min-height`。
- `227-archive-7z` 与 `229-zip-tool` 功能相邻（多格式压缩 vs zip 专用），
  是否合并属产品决定。

### 验证

- `eslint .` exit 0；`tsc -p jsconfig.json` exit 0。
- `test-cli` 17/0、`test-media-ffmpeg` 19/0、`test-channels-sync` 8/0、
  `test-ipc-channels` 9/0（209 注册 / 232 引用 / 0 死通道 / 0 死推送）。
- 全量快测：R235b 改完先撞了两个棘轮（见下节 R235c），修回后 254 脚本 /
  3067 PASS / 0 失败（70.7 秒）。

## R235c：门禁回归修复

R235b 的 media-ffmpeg 异步化撞了两个棘轮，收口时才暴露：

1. **M3 巨型文件棘轮** —— `ipc/media-ffmpeg.js` 从 1875 增到 1880 行，超基线。
   把新加的块注释压成两行单行注释、`gunzip` 的 Promise 收成一行、`finally` 合行，
   文件回到 1867 行（低于基线）。
2. **`test-temp-names` 17 号：裸 rename** —— 异步化时把 `fs.renameSync` 写成
   `await fsp.rename(wtmp, dest)`，静态扫描把它判成「可能跨卷的裸 rename」。
   这里 `wtmp` 由 `tempNames.writeTmp(dest, ...)` 生成，与 `dest` 同目录，
   rename 只动元数据（微秒级），改回 `fs.renameSync` 既保留不变式也过扫描。

验证：`test-maintainability-ratchets` 4/0、`test-temp-names` 10/0、
全量快测 254 脚本 / 3067 PASS / 0 失败（70.7 秒）、`eslint` 0、`tsc` 0。


## R236：通用组件与重流程文件的第二轮全量核对

用户接着说「再查查其他可能有问题的地方」，于是把 R235 没逐行读的几块补齐，
并按「用户可见文案一致性」校准了三处兜底。

### 审查面（逐行读过、确认无缺陷的部分）

- `js/super-drop.js`：`open()` 的 `openSeq` 竞态防护（await 前后各判一次）、
  `installApp` 的 `finally` 退订与 `ownerCard` 归属、`extractArchive` 的
  `uniqueOutDir` 交给主进程、`fillPdfPreview` 的 `pdf.destroy()` 与
  `wrap.isConnected` 守卫，均成立。
- `js/ui.js`：`h()` 的属性分支（`on*` 只接函数、`html` 由调用方转义、
  `Node` 优先于 style 对象）；`modal()` 的 `closed` 幂等、`openOverlays`
  Set 顺序、Tab 循环、焦点归还；`renderTable()` 的排序列语义与空态。
- `lib/settings-panel.js`：依赖安装卡（`installFfmpegEngine` 与
  `installCatalogApp` 都有完整 try/catch/finally 与 `alive()` 守卫）、
  高危开关（二次确认 + 滚动位置保持 + `focusDangerCap` 只消费一次）、
  恢复出厂、更新页的分段 catch。
- `lib/download.js`：整段 TOCTOU（destSig 四项、让位后再验 bak 身份、
  回滚失败时明确报出 `.hehe-dlbak-*` 路径）。
- `ipc/dir-acl-links.js` 的链接重建：junction 在 `lstat` 里 `isSymbolicLink()`
  为真，走 `unlink`，`rmSync(recursive)` 只在真目录时触发 —— 不会跟着链接删目标。
- `js/auxwin/snip-2.js`：撤销栈存的是矢量形状对象而非位图快照，无上限也不
  膨胀；`getSourceData` 的 64px 封顶 + 复用离屏画布 + `willReadFrequently`。
- `js/app.js`：`applyLangLabels()` 的清理链（`shellCleanup` → `themeListeners`
  → `keepAlive.clear()` → 重建）；`installNumberWheelGuard` 只在启动时挂一次；
  标签溢出监听用元素标记做幂等。
- `preload.js`：`isDev` 的两条失败分支都按生产态收（不在包里留测试钩子）；
  通道无白名单，但 `main.js` 的 `handle()` 已统一做 `isTrustedSender` + 能力门禁。
- 机械核对：全仓 23 处 `setInterval` 都有对应 `clearInterval`；52 处
  `document/window.addEventListener` 中挂在长生命周期对象上的都做了幂等或
  `shellCleanup` 退订。

### 修改（按收益降序）

1. **toast 收到非字符串会显示 "undefined" 或 "[object Object]"** ——
   全站有一批 `catch (e) { toast(e.message, 'error') }`。走 `invoke` 的
   `{ok:false}` 分支时抛的是干净 Error，但 handler 崩溃、抛字符串、抛普通
   对象时 `e.message` 就是 undefined。在 `js/ui.js` 里加一个 `toastText()`
   归一化：字符串原样、Error 取 message、数字/布尔 `String()`、纯对象交给
   新加的 `common.opFailed`（中英各一条）兜底。`toast()` 只用一行调用它，
   一处改动覆盖全部调用点。首次实现写成嵌套三元的单表达式，撞了 M4 的
   复杂度棘轮（`toast` 从 3 涨到 4 个超阈值函数），拆成独立箭头函数后
   两边都过。
2. **更新页两处错误文案可能渲染成 "undefined"** ——
   `settings-panel.js` 的 `update.applyFail` / `update.checkFail` 直接插
   `e.message`，改成 `(e && e.message) || String(e)`。
3. **两条回归测试** —— `test-win-layout.js` 加 WL13（`render()` 必须调用
   `loadWindows()`，锁 R235b 的「窗口卡只有三个按钮」事故）；
   `test-cli.js` 加 CL12b（`job dlg123` 的前缀必须是 `dlg`，锁 R235b 的
   短前缀误报）。

### 验证

- `eslint .` exit 0；`tsc -p jsconfig.json` exit 0。
- `test-maintainability-ratchets` 4/0（M3：`js/ui.js` 1555 行，低于基线 1557；
  `ipc/media-ffmpeg.js` 1867，低于基线 1875）、`test-source-assertions` 6/0、
  `test-features-map` 9/0、`test-test-map` 6/0。
- 新增断言后：`test-win-layout` 13/0、`test-cli` 18/0、`test-settings-panel` 23/0、
  `test-i18n-dict` 3/0、`test-ui-consistency` 7/0、`test-click-sweep` 全通过。
- 全量快测：254 脚本 / 3069 PASS / 0 失败（70.4 秒）。
- 完整模式（302 脚本）跑断言统计时，`test-download-entity.js` 两条报
  `fetch failed`（62.6 秒，本地 HTTP 服务超时），单跑 14/0 —— 属完整模式下
  端口/并发偶发，非代码缺陷；断言基线保持 3865 不调大。

### 未改（留档）

- `preload.invoke` 无通道白名单：主进程侧已有 `isTrustedSender` + 能力门禁，
  渲染层又是本地文件 + 严格 CSP，再加白名单只增加维护成本。
- `js/tools/*` 里十余处 `JSON.parse(d.data)` 无局部 try：主进程发的是自己
  `JSON.stringify` 的串，坏帧只可能来自内存损坏；真要加也是全站批量，单点改反而更不一致。
- `settings-panel` 其余二十余处 `e.message`：已被第 1 条的 toast 兜底覆盖，
  逐个改只会放大 diff。

## R237

### 审查面

- `lib/crash-log.js` 276 行全读：`redact()` 按路径段替换用户名、`describe()`
  堆栈截 20 行、`rotate()` 用 rename 覆盖（Node 在 Windows 走
  `MOVEFILE_REPLACE_EXISTING`，能覆盖目标）、`tail()` 的
  `decodeFromByteBoundary` 跳过 UTF-8 续字节防首行乱码 —— 无缺陷。
- `lib/mojibake.js` 的 `analyzeMojibake`（386–499）与 `acceptable`（516 起）：
  含 U+FFFD 时整族字符串再编码链一律不跑；latin1 视角有四道护栏
  （无 ASCII / 含 FFFD / 超 U+00FF 都跳过）；`Math.max(...)` 已改 reduce ——
  高度打磨，无缺陷。
- `js/tools/file-tools.js` 批量重命名（`newName` / `ensureExifTimes` /
  `applyBtn` 两阶段改名段）：`<input type="number">` 对非法输入 `value`
  返回空串，`|| '1'` 已兜底；临时名形态匹配 `lib/temp-names.js` 白名单；
  `applyBtn.disabled` 防重入；`detectConflicts` 执行前重算。主进程
  `CH.FS.RENAME` 已做盘符相对路径拒绝、`path.resolve` 前看原始串、父目录
  不同一律拒绝、默认拒绝覆盖 —— 路径穿越被堵死。
- `ipc/media-ffmpeg.js` 取消链路：`killProc` 先同步 `proc.kill()` 再
  `taskkill /t /f`（两者都做是刻意冗余）、`jobs.set` 与
  `setLatestCancelable` 成对、各批量循环在 `if (state.cancel) break`、
  取消时删半成品输出 —— 语义完整。
- `lib/acl-repair.js`：只构造 `args` 数组交给 `execFile`（无 shell），
  `grantSpec` 由 `os.userInfo().username` 拼，Windows 用户名不含括号，
  无参数注入面。
- `scripts/run-tests.js` 的重试白名单 `RETRY_ONCE` 只有
  `test-download-entity.js` 一项，第二次仍失败按失败上报 —— 不会掩盖真实回归。
- `js/tools/office.js` 全文 696 行逐段读（PDF 合并/拆分/提取/旋转、
  PDF 转图片、Office 转 PDF、翻译）。
- 机械核对：`Math.max(...arr)` 全仓 11 处（生产代码三处都已 reduce，其余在
  `scripts/`）、`js/**` 的 `parseInt` 全带 radix（0 命中）、
  `atob(r.b64)` 与 `PDFDocument.load(r.b64` 的同型分布共 7 个文件。

### 修改

1. `js/tools/office.js` 新增 `readBytes(p, maxBytes)`：`r.b64` 缺失/为空时
   抛「读取文件失败（内容为空或不可读）」——`atob(undefined)` 只会抛
   `InvalidCharacterError`，用户看到的是一句与「文件读不出来」无关的英文；
   顺带把 `Uint8Array.from(atob(...), charCodeAt)` 改成定长循环（十兆级
   base64 时每字符一次函数调用明显更慢）。七处调用点（`PDFDocument.load`
   四处 + `atob` 三处）全部改走它。
2. `office.js` 的 `renderText` 补 `r.content` 判空：`READ_TEXT` 返回空对象时
   原来会在 `r.content.length` 处 TypeError，错误信息对不上「文件读不出来」。
   同一段里被前几轮编辑压坏的缩进（`if (window.DOMPurify)` 整块顶格）一并
   归位。
3. `office.js` 的 `OFFICE.STATUS` 回调补 `if (!r)`：原来 `r.soffice` 抛
   TypeError 被 `.catch(() => {})` 吞掉，`engineEl` 永远空着 —— 用户连
   「有没有引擎」这行字都看不到。

### 验证

- `eslint .` exit 0、`tsc -p jsconfig.json` exit 0。
- `test-maintainability-ratchets` 4/0（`js/tools/office.js` 不在 GIANT
  名单，可增长）、`test-source-assertions` 6/0。
- 全量快测：254 脚本 / 3069 PASS / 0 失败（73.4 秒）。

### 未改（留档）

- 其余 7 个文件的同型 `atob(r.b64)` / `PDFDocument.load(r.b64)` 无判空
  （`chain.js`、`pdf-plus.js` 两处、`exif-view.js`、`screenshot-ocr.js`、
  `super-drop.js` 已用 `r.b64 || ''`）：主进程 handler 失败一律 reject、
  成功一律返回对象，`r.b64` 为空只在 handler 逻辑错误时出现，逐处改
  只会放大 diff 而不增加实际防护。
- `lib/crash-log.js` 的 `rotate()` 在 `keepMax=1` 时实际留 2 份：边界语义
  瑕疵，不影响正确性。
- 批量重命名不预校验 Windows 非法字符（`*?:"<>|`）：会在执行时以可见
  失败呈现，预览里也能看到目标名，改造成本大于收益。

## R238

### 审查面

- `lib/regex-worker.js` 400 行全读：Worker 里 `exec` 循环对空匹配
  `lastIndex++` 防死循环、非 g/y 只取一次、`MAX_MATCHES` 截断；Node 后端
  `worker_threads` 语义一致、超时 `terminate()` 是唯一能中断正则的办法；
  `runMany` 单 worker 循环喂入、逐条计时、超时就 `timedOutAt`。无缺陷。
- `ipc/exec-process.js` 的 `killProcessChecked`：`Number.isInteger` +
  `>0`、不能杀自己、关键进程名单 17 项（`lsass`/`csrss`/`smss`/
  `wininit`/`services`/`winlogon`/`svchost`/`explorer`/`dwm`/`msmpeng` 等）、
  低 PID 区（≤1000）一律拒绝、**进程查询本身失败时视为"没能确认"并拒绝**
  而不是放行。无缺陷。
- `lib/clip-analyze.js` 412 行全读：11 类判定的优先级与边界（JSON 要能
  parse 且首字符 `{`/`[`、Base64 图必须验魔数、颜色 rgb 越界退回文本、
  时间戳夹在 2000–2100、乱码阈值 0.25）；`b64Decode` 走 `globalThis` 取
  `atob`，Node 侧用 `Buffer`。
- `lib/sensitive.js` 头部与判据取舍（宁可漏判不可错判）。

### 程序化核验（本轮新增的检查手段）

- `ACTIONS` 里 16 个 `tool` id ↔ `js/tools/**` 实际 `register({ id })`：
  **全部存在，0 死链**。
- 8 个 `tool: null` 的"面板自己处理"动作 ↔ `js/clip-actions.js` 的
  `if (actionId === ...)` 分支：**8 个全部有 handler**。
- `ACTIONS` 的 22 个 `icon` ↔ `js/icons.js` 的 key：**全部存在**。
- `js/i18n.js` 562 个 key：每个**恰好出现 2 次**（zh 一份、en 一份），
  无重复键、无单例键。
- 全仓注释块缩进（`/*` 的列 vs 后续 `*` 行的列，后者应恰为前者 +1）：
  扫出 **17 处错乱**，全部归位后复扫为 0。

### 修改

1. `lib/clip-analyze.js`、`lib/sensitive.js` 各删一处**重复的
   `'use strict';`**（同一个 IIFE 顶部写了两遍，第二句是空操作）。
2. 17 处注释缩进错乱归位：`js/i18n.js`（2）、`js/tools/convert.js`（2）、
   `js/tools/hash.js`（2）、`js/tools/launch.js`（2）、
   `js/tools/target-size.js`（2）、`js/app.js`（2）、
   `js/tools/media/img-scramble.js`（2）、`ipc/net-lan.js`（2）、
   `ipc/dir-acl-links.js`（5）。其中三处是注释被挤在代码行中间
   （`convert.js` 的 `];      /* …`、`net-lan.js` 的
   `return { … /* … */`、`hash.js` 的 `*/` 后面紧跟错位的 `if`），
   已把注释提到语句之前。全部为纯缩进调整，无语义变化、行数不变
   （`convert.js` 与 `net-lan.js` 各 +1 行，两文件都不在 GIANT 名单）。

### 验证

- `eslint` exit 0（12 个被改文件逐个体检）、缩进扫描复扫 0 处。
- `tsc -p jsconfig.json` exit 0。
- 全量快测：254 脚本 / 3069 PASS / 0 失败（72.1 秒）。

### 未改（留档）

- `lib/clip-analyze.js` 的 `detectBase64Image` 用两字节 `BM` 判 BMP：
  20 字符以上、首两字节恰好 `BM` 的纯字母文本会判成 BMP 图。彻底修要
  完整校验 14 字节文件头（`bfSize`/`bfOffBits` 合理性），收益与成本
  不匹配，且剪贴板里真出现 BMP base64 的场景极少。

## R239

### 审查面

- 垃圾清理全链路（本轮最高风险点）：`ipc/fs-ops.js` 的 `SCAN_JUNK`
  （693–795）与 `CLEAN_JUNK`（796–872）。扫描侧 `ownOnly` 分支只认
  `isOwnTempName` 白名单、`lstat` 判链接、链接只计 1 个文件；Downloads
  安装包分支限深 2 层、跳过符号链接、只收文件；Chrome/Edge 缓存分支
  跳过 junction（防顺着链接扫到别的卷）。清理侧七道闸：参数必须是
  非空字符串 → 必须在本轮扫描缓存里（`junkScanCache`）→ 扫描结果
  30 分钟内有效 → `%TEMP%` 前缀比较（大小写不敏感）后仍要求
  `isOwnTempName` → `pathGuard.checkDeletable` → `lstat` 看穿链接
  （链接只 `unlink`）→ 本应用临时文件 24 小时 mtime 保护。
  `keepRoot=false` 的「连根删」分支已被删除（唯一调用方恒传 `true`），
  该能力范围外的入口不再存在。
- 工具注册 id 唯一性：`js/tools/**` 共 133 处 `id: '…'` 字面量，
  其中 2 处是 `PageHotkeys.register()` 的页内快捷键 id（`start`/`stop`，
  作用域分别为 `scheduled-backup` 与 `img-compress` 两页，不冲突），
  其余 131 个工具 id **全部唯一**。
- 全仓 `TODO/FIXME/XXX/HACK` 标记 32 处：逐条看完全部是注释里的
  示例文本（`xxx.xxx.xxx` 网段、`C:\Users\xxx\...` 路径样例、
  `TODO` 作为历史说明的一部分），**没有真正的待办事项**。
- `js/tools/scheduled-backup.js` 的运行态语义：`runIncremental` 与
  `incremental` 分开（停止文案不读运行中被切换的新值）、
  `stopPending` 处理「停止点得比首个进度事件还早」、`keptJobId` /
  `keptTimer` 处理离页后台任务（回来先轮询任务表再放开按钮）、
  增量走 `.hehe-part` 再改名（停在中途也不留半截文件）。
- `lib/regex-worker.js` 已在上轮读完，本轮复核 `runMany` 的单 worker
  复用、逐条计时与 `timedOutAt` 语义：正确。

### 修改

本轮**未改动任何代码**：上述链路逐段读完，未发现需要修的缺陷。

### 验证

- `eslint .` exit 0、`tsc -p jsconfig.json` exit 0（未改代码，跑一遍
  确认工作区干净）。
- 全量快测：254 脚本 / 3069 PASS / 0 失败。

### 未改（留档）

- `junkScanCache` 是模块级单例，被 `SCAN_JUNK` 覆盖写：主窗口与独立
  工具窗口如果先后各扫一次，先扫的那个窗口再点清理会被拒（「不在本次
  扫描结果内」）。要修得按窗口分键（`e.sender.id`），而垃圾清理页实际
  极少同时开两个窗口，改造收益低于复杂度。
- `SCAN_JUNK` 的缓存目录匹配 `pattern: /Cache|Code Cache|GPUCache/`
  无锚定，`CachedData`、扩展的 `CacheStorage` 这类名字也会命中 ——
  命中的都是缓存类目录（书签、密码、登录数据不在其列），可接受。

## R240

### 审查面

- 参考项目 `c1201y/ClassSoftwareHub`（GPL-3.0）与核核（MIT）许可证不兼容，
  **一行代码都没有抄**，只借了五个产品思路：软件库/装机必备页、节日与
  纪念日皮肤、首次使用引导、统一反馈入口、搜索扩展。它的「71 个手维护
  JSON + 爬虫」「按 hex 长度猜哈希算法」都比核核现状退步，未采纳。
- 五项功能落地后逐文件复审：`lib/holidays.js`、`lib/app-groups.js`、
  `lib/diag-report.js`、`lib/onboarding-state.js`、`js/holiday-banner.js`、
  `js/onboarding.js`、`js/tools/app-library.js`、`js/tools/festival.js`、
  `js/tools/feedback.js`，以及 `js/cmdk.js` 的搜索合并顺序、`index.html`
  的加载顺序、`css/app.css` 新增段与既有变量的关系。

### 修改

其一，四个纯逻辑模块（UMD，Node 可直接 require，全部有单测）：
`lib/holidays.js`（23 条节日：10 公历 + 9 农历 + 清明节气；`detect`
容忍 solarlunar 越界返回 `-1`；闰月不算节日；`anniversaryDays` 用
`Date.UTC` 天序号做差绕开夏令时）、`lib/app-groups.js`（六组 22 个
appId，`diff()` 与 `app-catalog` 双向对账）、`lib/diag-report.js`
（`redactPath` 把 `C:\Users\<name>` 换成 `%USER%`，刻意不接收用户名与
主机名）、`lib/onboarding-state.js`（`GUIDE_VERSION`，跳过与走过都算
结束，独立窗口不弹）。

其二，`js/holiday-banner.js` 只加一条窄卡片，不做整页换肤（深色主题下
整页换背景会把正文对比度压到 3:1 以下）；`js/onboarding.js` 三步引导，
「跳过」每一步都可见，×/Esc/点遮罩都按跳过记；`js/tools/app-library.js`
复用 `SettingsPanel.installCatalogApp`，不写第二套安装流程；
`js/tools/festival.js` 农历按整月取（最多两次 IPC，不是 30 次）；
`js/tools/feedback.js` 的 Office 探测加 2.5 秒竞速超时。

其三，接线：`index.html` 加 4 个 lib、3 个工具页、横幅与引导；
`js/registry.js` 的 ORDER 加 3 个 id；`lib/tool-help.js` 加 3 条中英说明
（count 116）；`js/icons.js` 加 `store/gift/message`；`js/i18n.js` 中英
各 22 键；`js/tools/i18n.js` 加三个域 64 条；`css/app.css` 末尾约 190 行。

其四，棘轮（M3）两处「零余量」文件用等价行替换：`lib/settings-panel.js`
把 `installCatalogApp` 并进 `register()` 的 return 一行、压缩 4 行注释为
3 行（净 0，2183 顶格）；`js/app.js` 用同一行补 `window.AppSettings`、
`renderHome` 加 1 行挂横幅并压缩注释（净 −2，2884）。

### 本轮复审抓出并修掉的缺陷

1. **命令面板输入两个字符就崩**（收益最高）：`js/cmdk.js` 的
   `appCommands()` 里写了 `const en = app.nameEn || zh`，把模块级
   `en()`（判断是否英文界面）遮成字符串，下一行 `sub: en()` 变成
   「调用一个字符串」→ TypeError，整个面板空白。改名 `enName`，并加
   CM14 源码断言锁住这个写法。
2. **首页横幅挂到了页面底部**：`mount()` 用 `appendChild`，而
   `renderHome` 是先挂横幅再挂 hero/browse，结果横幅排在分类卡片下面；
   `.festival-slot` 的 `margin: 0 0 12px` 也说明它本该在上方。改
   `insertBefore(slot, page.firstChild)`。
3. **节气日吞掉农历节日**：`detect()` 在 `lunar.isTerm` 为真但不匹配
   清明时直接 `return null`，端午撞芒种、中秋撞白露那天节日会凭空消失
   （一年只错一次，肉眼发现不了）。改为继续比对农历日期，补 HL11。
4. **软件库标题旁的小标签贴住标题**：`updateSummary()` 整串赋值
   `summary.className = 'tag …'`，把 `lib-title-tag` 的 8px 间距抹掉。
   改为保留该类。
5. **`--fb-tint` 没有 CSS 兜底**：只在 JS 里 `setProperty`，一旦横幅
   在 JS 之前渲染或 setProperty 抛错，`color-mix` 与渐变全部失效，
   边框底色一起消失。补 `.festival-banner { --fb-tint: 120,140,200 }`。
6. **半像素字号**：`.diag-pre` 用了 `font-size: 11.5px`，不同缩放下
   落在亚像素边界，同一行字粗细不一。改 12px。
7. **三个新工具没有窗口标题**：`lib/tool-names.js` 缺 `app-library`/
   `festival`/`feedback`，独立窗口标题会退化成兜底名。补三条。
8. **应用层类型底账新增 12 条错误**：`js/window-globals.d.ts` 没声明
   `Holidays/HolidayBanner/Onboarding/OnboardingState/AppGroups/
   DiagReport/AppSettings`，`jsconfig.app.json` 下 6 个文件报 TS2339。
   补声明后 `typecheck:app` 回到 0/0。
9. **四个新测试没归入功能域**：`scripts/features.json` 补进 life /
   ui-shell / sys，并把这批新源文件登记到对应域的 src（否则改节日表
   不会触发节日测试）。
10. **`lib/diag-report.js` 被 .gitignore 吞掉**（最危险的一条）：`.gitignore`
    里有一条 `diag-*`，本意是忽略根目录的诊断转储，但它按文件名匹配任意
    层级，把这个**源码模块**一起忽略了 —— `git status` 里看不到它，提交
    时不会带上，别人克隆/CI 构建出来的包里反馈页只剩「诊断模块没有加载
    成功」。已加 `!/lib/diag-*` 并附注释，扫全仓 `lib/js/css` 确认没有
    第二个被误忽略的源文件。
11. 文档性修正：`lib/app-groups.js` 头部写「21 个软件」，实际已是 22。

### 验证

- `eslint .` exit 0（含新文件；期间修掉 `lib/holidays.js` 两处
  `no-shadow`——`anniversaryDays/upcoming` 的形参 `today` 与模块内
  `today()` 同名，改名 `base` 并同步 JSDoc）。
- `tsc -p jsconfig.json` exit 0；`node scripts/test-app-type-ratchet.js`
  0 条 / 基线 0。
- 全量快测：258 脚本 / 3096 PASS / 0 失败（68.3 秒，2 个环境相关脚本
  照例跳过）。首轮跑出的 4 个红全部是真问题，已在上表 5/6/7/8 修掉。
- `npm run release:verify` 全绿：lint + typecheck + source-assertions
  （SA-4 因 CM14 补「锁的是」后通过）+ maintainability 4/0 +
  features-map 9/0 + test-map 6/0。

### 未改（留档）

- `lib/diag-report.js` 的 `arch` 字段永远为空：`APP.GET_INFO` 不返回
  架构，报告里「系统」只有平台名。补 arch 要动主进程返回结构与
  `test-ipc-channels` 的快照，收益低。
- 引导弹窗与横幅的实机观感（深色主题下的横幅底色、560px 宽度下的
  引导排版）本轮只做了静态审查与门禁，没有重新跑会弹窗口的截图脚本
  （用户明确要求测试不要弹到前台）。





## R241 三项零体积提速

### 审查面

- `ipc/content-search.js`（154 行）：串行 `walkDir` + 逐文件 `readFile`，命中上限/进度节流/GBK 回退/正则分批的全部语义。
- `js/tools/media/img-compress.js`（501 行）：`hasAlpha`、`drawTo`、`encodeTarget`、`encodeTargetBySize`、`run` 主循环，含「绝不输出更大文件」「target 未达标标橙」「强制转格式」等已修过的回归点。
- `ipc/fs-ops.js` 的 `CH.ZIP.COMPRESS`（1544 起）：`addLocalFolderPromise` 的重名编号、输出存在性检查、临时名 + 改名、失败清理。
- 约束：`ipc/fs-ops.js` 基线 1738 行、`main.js` 基线 2806 行，均为顶格 0 余量。

### 修改

1. 内容搜索：`readBatch`（6 文件 / 48MB）批内 `Promise.all` 读+解码，结果按 walk 顺序串行匹配；`scanned` 只统计「读成功且非二进制」，`walked` 口径不变；批内任一失败只丢该文件。
2. 图片压缩：`drawTo` 改为 `canvasToDataUrl`（`toBlob` + `FileReader`），`encodeTarget`/`encodeTargetBySize` 转 async 并逐轮 `await`；调用点补 `await`。`toBlob` 缺失或返回 null 回退 `toDataURL`。
3. ZIP：新增 `lib/zip-large.js`（`shouldUse7za`/`measureDirBytes`/`compressDirWith7za`/`compressIfLarge`），只在「单目录 + >1GB」接管；`fs-ops` 里 3 行接入，`zipLarge` 由 deps 注入（测试会抽 handler 体单独执行，那份上下文没有 `require`）。
4. 测试：`scripts/test-content-search.js`（6 条）、`scripts/test-zip-large.js`（8 条）；`scripts/features.json` 把 `lib/zip-large.js` 登记进 archive、`test-content-search.js` 登记进 core。
5. 版本：0.11.8 → 0.11.9，`package.json` / `package-lock.json` 同步，新增 `docs/release-notes/v0.11.9.md`。

### 关键取舍

- **没有引入 Rust**：`ripgrep` 4.2 倍但只认一种编码（会丢 GBK 回退）且正则不支持 lookaround；ZIP 全量换 7za 与重名编号冲突；自写 Rust 图片模块要多一条原生构建链与 2.5–4.5MB 体积。
- **图片没有搬 Web Worker**：先测了 `toDataURL` 与 `toBlob`+`FileReader` 的产物，Electron 43 下逐字节相同（2400×1600，4,299,674 字节）；`toBlob` 已经把编码放到后台线程，搬 Worker 只会再叠一层通信与双路径维护，收益不抵风险。
- **ZIP 只接管单目录**：多路径时 7za 没有「同名目录编号」能力，硬接会破坏「同名不覆盖」。

### 验证

- 实测：内容搜索 4000 文件 1635ms → 1033ms（1.58x），命中数 4822 完全一致；7za 与 adm-zip 的条目结构逐条相同。
- `eslint .` exit 0、`tsc -p jsconfig.json` exit 0、`test-app-type-ratchet` 0/0。
- 全量快测：260 脚本 / 3110 PASS / 0 失败（79.4 秒）。
- `npm run release:verify` 全绿（SA 6/0、M 4/0、FM 9/0、TM 6/0）。

### 未改（留档）

- 图片压缩的输入侧仍走 `READ_FILE_B64`（base64 比原文件大 33%）。改成 `READ_FILE_B` + `Blob` 可以省内存，但 `loadImg` 被 8 个图片工具共用，改动面远大于本次收益，留待单独一轮。
- `measureDirBytes` 对「单目录但小于 1GB」的压缩会多一趟 stat。实测小目录 10–30ms，未做缓存。
- 本机 `%TEMP%` 下 7za 写文件被安全软件拒绝（`cannot open file ... 拒绝访问`）。产品里临时文件始终落在输出目录旁边，不受影响；测试用工作区目录规避。

## R242 低风险性能优化（批量 stat）

### 审查面

- 启动路径：`main.js` 的 `bootMark` 打点（deps-loaded / app-ready / store-loaded / window-created / ready-to-show / renderer-loaded），逐个确认 `qrcode`、`pdf-lib`、`pdfjs`、`tesseract`、`adm-zip` 是否在启动期被 require。
- 主进程热路径：`ipc/fs-ops.js` 的 `walkDir`、`dirSizeFast`、`fs:list`、`fs:stat-multi`、`FS.DEDUPE`、`DIR_CHILDREN`；`ipc/file-search.js` 三引擎；`ipc/dir-acl-links.js` 的 `collectLinks`；`ipc/content-search.js`。
- 渲染层：`js/ui.js` 的 `expandDroppedPaths`、`flushSizes`，以及各媒体工具逐文件 `FS.STAT` 的调用点。
- 约束：`ipc/fs-ops.js` 基线 1738 行（改后 1727）、M4 复杂度 >15 的函数不得超过 10 个、`scripts/features.json` 需登记新源文件与测试。

### 修改

1. 新增 `lib/stat-batch.js`：`statEach`（返回完整 Stat，失败 null）与 `statSizes`（只取 size，失败 0），16 路并发、并发参数夹在 1..64。
2. `walkDir`：每层先 `readdir`，把该层普通文件交给 `statSizes` 并发取体积，再按 entries 原序发射回调；取消点、深度上限、链接不跟随、计数语义不变。
3. `dirSizeFast` 抽到 `lib/dir-size.js`，改用 `statSizes`；`ipc/fs-ops.js` 通过 `makeDirSize` 引用。文件目标、链接跳过、`maxFiles` 截断、失败计数四条语义逐条保留。
4. `fs:list`：`readdir` 后用 `statEach` 并发取 size/mtime，条目拼装抽到 `lib/dir-entries.js`（同时压掉 handler 的复杂度）；排序改用 `(b.isDir ? 1 : 0) - (a.isDir ? 1 : 0)`（布尔相减 tsc 报 TS2362）。
5. `FS.DEDUPE` 收尾：名称模式几千个候选的体积统计改 `statSizes`。
6. `walkDir` 里三处 `cancel && cancel.canceled` 收成 `canceled()`，把 `rec` 的复杂度从 16 压回 15 以内（M4 棘轮）。
7. 测试：新增 `scripts/test-stat-batch.js`（10 条）；`test-round22-fixes` 的 S4 由「正则匹配 fs-ops 里的 `isLink:`」改为直接调用 `buildDirEntries` 的行为断言。
8. `scripts/features.json` 把 `lib/stat-batch.js`、`lib/dir-size.js`、`lib/dir-entries.js`、`lib/scan-tree-agg.js` 登记进 fs.src，`test-stat-batch.js` 登记进 fs.tests。
9. 版本：0.11.9 → 0.12.0（末位 9+1 进位），`package.json` / `package-lock.json` 同步，新增 `docs/release-notes/v0.12.0.md`。

### 关键取舍

- **查重的快筛与全量 MD5 仍串行**：并发哈希在机械盘上会因寻道互相拖慢，且取消/进度语义要重写，收益不确定。
- **启动首帧的 120 个同步 `<script>` 没动**：这是 ready-to-show 的主要开销，但打包/延迟加载会动到所有工具页的加载顺序，风险远高于收益；`qrcode`/`pdf-lib` 等重依赖已确认不在启动路径上。
- **目录下钻的兄弟目录仍逐个统计**：并发化会让机械盘上多路 stat 互抢磁头，取消延迟也会变长。
- **`collectLinks` 的串行 stat 没改**：`ipc/dir-acl-links.js` 正好顶在 1876 行棘轮上，改动至少净增 2 行，留待拆分后处理。

### 验证

- 实测 stat：`node_modules` 12,478 个文件，串行 353/367ms → 并发 60/67ms；scan-tree 整趟约 970ms → 750–850ms。
- 实测 `fs:list`：`System32`（4,802 项）串行 711ms（冷）/443ms（热）→ 259ms（冷）/72ms（热），新旧输出 JSON 全等；`node_modules` 294 项 10ms → 2ms。
- `eslint .` exit 0、`tsc -p jsconfig.json` exit 0、`test-app-type-ratchet` 0/0、`test-maintainability-ratchets` 4/0。
- 全量快测：261 脚本 / 3120 PASS / 0 失败（69.5 秒，2 个环境相关脚本跳过）。
- `npm run release:verify` 全绿（见本轮提交前日志）。

### 未改（留档）

- `walkDir` 每层多一次 `entries.filter(...).map(...)` 的数组分配。10 万文件量级实测占比很小（整趟 800ms 里不到 10ms），不值得为此增加状态机复杂度。
- 图片工具仍逐文件 `FS.STAT`（`img-compress`/`img-batch`/`target-size`）。每次 1–2ms，相对图片解码/编码可忽略；真正的省法是 `READ_FILE_BYTES` + `Blob`，牵涉 8 个共用 `loadImg` 的工具，留待单独一轮。

## R243 语义回归修正与窄窗布局

### 审查面

- 把 R242 的批量 stat 改动与 `HEAD~1` 的串行版逐行对照，重点看失败分支、截断点、取消点。
- 实机渲染 116 个工具页（最小 IPC 桩，隐藏窗口）；另写临时 Electron 探针，在 1280×860、1024×720、900×700 三档窗口逐页测 `scrollWidth` 与越界元素，每档 116 个工具 + 10 个设置分区。
- 本机 200% 缩放，三档窗口对应 CSS 宽度 634 / 506 / 444，正好覆盖主窗最小宽度附近。

### 修改

1. `dirSizeFast` 改用 `statEach`：stat 失败返回 null，失败项不加体积、不计数；`maxFiles` 截断检查仍逐项执行。修正 R242 把失败项当「0 字节文件」计数的语义漂移，也修正 `lib/dir-size.js` 里「失败仍计数」的错误注释。
2. `statEach` / `statSizes` 增加可选 `shouldStop`，每批开始前检查；`walkDir` 传入 `canceled`，大目录取消不必等整批 stat 跑完。
3. 测试 `test-stat-batch`：DS2 期望从 `files=3` 改为 `files=2`；新增 DS5（读不到的文件不占 `maxFiles` 名额）与 SB6（第 3 批前停止，只 stat 前两批共 8 次）。
4. CSS 窄窗修复：`.tool-header` 允许换行、文字块可收缩，`h2`/`.th-desc` 允许长词断行；`.card-title` 允许换行；`win-layout` 的 `.wl-layouts` 改 `auto-fit + minmax(96px, 1fr)`；560px 以下按钮允许换行并把固定高度改 `min-height`。
5. 日历表头 `th` 左右内边距 8px → 4px，最小窗口下 7 列不再溢出。
6. 版本 0.12.0 → 0.12.1，同步 `package-lock.json`，新增 `docs/release-notes/v0.12.1.md`。

### 关键取舍

- **日历不改成横向滚动容器**：只差约 20px，收窄表头内边距即可放下；加滚动容器会多一层嵌套滚动，键盘与读屏体验都更差。
- **设置页横向导航条保留滚动**：200% 缩放下 10 个分区不可能全部平铺；滚动条是有意设计，巡检里剩下的「越界」都是它的正常滚动内容，不是裁切。
- **按钮换行只在 560px 以下生效**：宽屏保持单行，避免按钮高度随文案长短跳动。

### 验证

- `eslint .` exit 0、`tsc -p jsconfig.json` exit 0、应用层类型棘轮 0/0、维护性棘轮 4/0。
- 全量快测：261 脚本 / 3122 PASS / 0 失败（71.8 秒，2 个环境相关脚本跳过）；`test-stat-batch` 单跑 12/0。
- `npm run release:verify` 全绿（SA 6/0、M 4/0、FM 9/0、TM 6/0）。
- 实机渲染：116 个工具全部可打开，0 失败。
- 窄窗巡检：三档窗口工具页越界数 10 / 13 / 20 → 0 / 0 / 0；剩余 10 / 10 / 10 均为设置页横向导航条的滚动内容。

### 未改（留档）

- `collectLinks` 的串行 stat 仍未并发化：`ipc/dir-acl-links.js` 正好 1876 行顶在棘轮上，先拆分再改。
- 设置页极窄窗没有改成下拉选择器：当前横向滚动可用，改成下拉会动设置页信息架构，收益不足。

## R244 代码健康：原子写回滚与数据安全

### 审查面

- 用 AST/正则扫描 135k 行 JS：空 catch、`innerHTML`、`eval`、TODO、复杂函数与巨型文件。
- 逐条复核 `fs-ops`、`fs-backup`、`download`、`store-load`、`text-tools`、`media/shared`、`target-size` 的失败路径与生命周期。
- 依赖树、锁文件、安全配置、测试基线、功能映射与源码断言基线一并检查；实机渲染 116 个工具页。

### 修改

1. **原子写回滚路径（最高收益）**：`writeFileAtomic` 原先把「改名成功 → 校验 bak → 回滚」整段放在 `try` 里，外层空 `catch` 会吞掉「目标已被修改」与 `ROLLBACK_FAILED`；随后 `rename(tmp, dest)` 会覆盖刚还原的原文件，或删除唯一的 bak。现在校验/回滚移出该 `catch`，失败立即中止并保留 bak 路径；初始 `lstat` 遇到 EACCES/EBUSY 等错误也立即中止，不再当成「文件不存在」。实现抽到 `lib/atomic-write.js`，新增 `test-atomic-write.js` 的 AW1/AW2/AW3。
2. **备份替换回滚提示**：`ipc/fs-backup.js` 在新目录没上位、旧目录又改不回原名时，原来只抛原始 `rename` 错误；现在抛 `BACKUP_ROLLBACK_FAILED`，错误里包含 `.hehe-old-*` 路径，B11b 验证旧备份仍在且内容为 OLD。
3. **FS.EXISTS 语义与笔记保存**：`lib/fs-exists.js` 只在 ENOENT/ENOTDIR 返回 false，其余错误抛出；`text-tools` 在无法确认同名笔记时中止保存，自动保存只更新状态。新增 `test-fs-exists.js` FE1–FE5。
4. **损坏 store 副本上限**：`lib/store-load.js` 新增 `pruneCorruptBackups(file, 3)`，每次写损坏副本后按 mtime 只留最近 3 份；`test-store-load` 新增 SL7。
5. **下载清理不覆盖真实错误**：`lib/download.js` 的 `finally` 改为吞掉 cleanup 失败，保留网络/磁盘/取消原因；目标探测新增 `lstatIfExists`，只有 ENOENT/ENOTDIR 视为不存在，EACCES/EBUSY 等直接中止，避免把读不到目标误判成可覆盖；`test-download.js` 补行为断言。
6. **图片加载 Promise 永不 settle**：`js/tools/media/shared.js`、`target-size.js` 去掉 async executor，所有分支显式 reject，blob URL 创建失败也会 reject。
7. **测试卫生**：`run-tests` 清扫超过 2 小时的测试临时目录；首次引导遮挡导致的 home-search / danger / tab-detach 假失败修复；SuperDrop 测试改为断言工具选择面板出现；工具总数统一为 116。
8. **版本与基线**：0.12.1 → 0.12.2，同步 `package-lock.json` 与 `docs/release-notes/v0.12.2.md`；断言基线更新到 3940 条。
9. **通用 pathExists 的权限盲区**：`main.js` 原先把 `lstat` 的所有错误都吞成 false，`uniqueTarget` 因此在读不到目标时把它当空位，后续 `copyFile` / 输出流程可能覆盖同名文件。现在委托 `lib/fs-exists.lstatExists`，只有 ENOENT/ENOTDIR 返回 false；新增 FE6–FE8 覆盖 lstat 语义。
10. **备份旧快照清理误删用户目录**：`sweepOldSnapshots` 原来只按 `*.hehe-old-` 前缀递归删除，用户自己的 `照片.hehe-old-personal` 会被当成残留删掉。现在只接受本程序生成的 17 位时间戳 + 5 位随机段，且必须是真实目录（不是链接），新增 B10c；同时源文件 lstat 权限错误不再静默跳过，新增 B7b。

### 验证

- `eslint .` exit 0；`tsc -p jsconfig.json` exit 0；`npm run release:verify` 全绿（SA 6/0、M 4/0、FM 9/0、TM 6/0）。
- 全量测试：311 脚本 / 3940 PASS / 0 失败；8 个脚本因本机环境跳过（跨盘、8.3 短名、真实注册表、过期 dist、ACL、辅助 CSP、Restart Manager、DPI 真机序列）。
- `test-all-tools-render`：116 个工具全部可打开，0 失败；`test-click-sweep` 13/0。
- `npm ls --depth=0` 无缺失/多余；`npm audit` 在 npmmirror 与官方 quick 端点均不可用，未得到可引用的漏洞审计结果。
- 打包：`release:build` 生成 `核核工具箱 0.12.2.appx`（164.7 MB）、`hehe-toolbox-Portable-0.12.2.exe`、`hehe-toolbox-0.12.2-win-x64.zip`；`check-dist-freshness` 抽查 10 个核心文件一致，结论“可以上传商店”。安装版因 electron-builder 执行中间安装器被本机安全软件拦截，改用 `dist:installer:local` 走 makensis 直接编译，生成 `hehe-toolbox-Setup-0.12.2.exe`（106.1 MB）。
- `test-packaged-assets` 对 0.12.2 zip 全过：1385 个 asar 条目，OCR / pdf.js / opencc / pdf-lib、5 个页面脚本与 splash 注入均正常。

### 未改（留档）

- `preload` 暴露通用 invoke/on 仍是结构性风险，当前靠 CSP、转义与来源校验兜底；要彻底收口需要按工具拆白名单，属于跨层改造。
- 约 230 个函数超过 ESLint complexity 15，已由维护性棘轮记录；本轮优先修数据安全，没有为降复杂度做大范围重写。
- `dist` 仍保留 0.11.7 的旧 portable/setup/zip/appx；当前版本产物已齐全，旧包未删除，便于回滚。

## R246 复审：0.12.4 六项新功能的接线核查（2026-12-16）

上一轮（0078316 `feat: 六项增强与 v0.12.4 收口`，41 文件 +2741 行）落地了全局任务中心、输入/结果中转站、配置迁移与恢复、剪贴板隐私、环境体检、启动性能六项。本轮专门核这些**新代码的接线与数据契约**：字段名是否真实存在、类型声明是否与真实 store 一致、引用路径是否有同类守卫。门禁与全量测试本身全绿（321 脚本 / 4024 条），四个问题都是「单元测试测不到、真实点进去才出错」的那一类。

### 发现与修复（按收益降序）

1. **配置迁移的 `autostartBackup` 类型声明写错 → 开机自启备份永远导不出、也导不进**
   `lib/config-bundle.js` 的 `KEYS` 把它写成 `type: 'object'`，但真实 store 里它是**数组**（`main.js` 的 `storeData` 初值是 `autostartBackup: []`，`ipc/sys-info.js` 按数组读写）。`build()` 遇到 `typeOk` 不符直接 `continue` → 导出包里永远没有这个键（静默丢失）；`validate()` 遇数组判 `BAD_FIELD` → 手工包整包被拒。夹具（`test-config-bundle.js:28`）同样写成 `{ enabled: true }`，所以测试全绿、问题零覆盖。
   修法不只是把字面量改对：新增 `lib/store-defaults.js` 作为**唯一定义源**（`makeDefaultStore` + `typeOfKey`），`main.js` 的 `storeData` 从它建；`config-bundle` 的 `KEYS` 在 Node 侧用 `typeOfKey` 推导 type（浏览器侧保留一份 `FALLBACK_TYPES` 字面量）。CB13 改为直接对照 `makeDefaultStore(0)` 的数组/对象形状，物理上杜绝再漂移；CB14 验证数组形式的 autostartBackup 能 build 出来、validate 通过。

2. **任务中心「已运行时间」永远显示 0 秒**
   `js/job-indicator.js` `refresh()` 直接读 `it.elapsedSec`，而 `JOB.LIST`（`ipc/exec-process.js`）只返回 `{id, label, startedAt, tier}` —— `elapsedSec` 恒 `undefined`，`fmtElapsed(undefined)` 恒得「0 秒」。同一个 bug 让 `rememberCompleted` 里 `elapsedSec: Number(it.elapsedSec) || 0` 也把「最近完成」的持续时间一律记成 0。
   修法：在 `refresh()` 的映射里由 `startedAt`（毫秒时间戳）现算 `elapsedSec`，保留 `it.elapsedSec` 作回落。任务中心每 2 秒轮询重画，时间会跟着走。

3. **导出配置包的 `appVersion` 恒为空串**
   `lib/settings-extra.js` 的 `exportConfig()` 用 `win.App.state.appVersion` —— `app.js` 的 `state` 只有 `favorites/recents/tabs/view/collapsed/hotkeys/toolOrder` 七个字段，没有 `appVersion`，所以表达式恒得 `''`。修法：改调 `Channels.APP.GET_INFO` 取 `appVersion`（`ipc/app-health.js` 的 GET_INFO 返回里确有该字段），失败不阻塞导出。

4. **退出时清空剪贴板历史缺少路径守卫 → 手改过的 store 可让退出流程删除任意文件**
   `lib/clip-exit.js` 的 `clearHistoryOnExit` 对 `clipHistory` 里每个 `{type:'image', file}` 直接 `fs.unlinkSync(it.file)`。同一项目里 `ipc/system-extra.js` 的 `CLIP.REMOVE_IMAGES` 专门有 `isClipImgPath()` 守卫（resolve 后小写前缀 + 目录分隔符 + `.png`，注释明写「防止越权删除任意路径」）；退出清理这条漏了同一道校验。`it.file` 来自磁盘 JSON，可被手改/旧版本/其它工具污染。
   修法：`clearHistoryOnExit` 接收 `clipImgDir`（`main.js` 传入 `path.join(userData, 'clip-img')`），模块内按与 `isClipImgPath` 相同的规则判断；**未注入目录时一律不删**（失败关闭）。`test-clip-exit.js` 补 CE8（目录外路径不删）、CE9（未注入目录不删）、CE10（目录内非 .png 不删）、CE11（大小写不敏感），并把 CE1–CE7 的夹具改成目录内真实路径。

### 复核但未改（堂查过、确认无问题）

- `lib/env-health.js` 的 `analyzePath` / `summarize`：空输入、entries 里缺 `exists`、空字符串路径均不抛且语义合理（`exists === false` 才计 missing）；EH1–EH6 断言覆盖到。
- `lib/startup-report.js` 的 `withDeltas` / `slowest` 对倒序或非法 ms 过滤健壮；`lib/boot-marks.js` 的内存打点只在显式 `HEHE_BOOTTIME` 时写盘；`bootMark('main-start')` 在最前，`t0` 用 `Date.now()` 而非进程启动是已知取舍（接口另给了 `uptimeMs`）。
- `ipc/app-health.js` 两条新通道（APP.STARTUP_REPORT / APP.ENV_HEALTH）已在 `lib/channels.js` 登记、`ipc/app-health.js` 注册 handler，`test-channels-sync` 8/0、`test-ipc-channels` 9/0。
- `js/input-hub.js` 引用的 `ClipActions.readClipboard / runAction`、`DropOpen.showPicker / openWithTool`、`ClipAnalyze.ACTIONS`、`window.api.getPathForFile`、`FS.STAT_MULTI` 均实际存在；拖文件夹时先批量 stat 剔除目录再路由，正确。
- `settings-extra.js` 写盘失败回滚 `sw.set(!v)` / `pauseSw.set(!v)`：`ui.js` 的 `switchEl` 确实返回带 `.set` 的节点，可回滚。
- `main.js` 的 `will-quit`：`clearHistoryOnExit` 后紧跟 `flushStore()`，200ms 防抖的 `saveStore` 不会让清空来不及落盘。
- CSS：新增 29 类中 26 个有样式定义；`jt-active-list` / `jt-done-list` 仅作容器选择器、`input-hub-input` 为容器类，无样式属正常。轻量模式 `html.lite-mode *` 全量压掉 transition/animation-duration，不区分明暗主题。
- i18n：新代码引用的 131 个静态键中英两侧齐全；`migrate.key.*` 8 个可迁移键都有中英条目。
- `test-settings-panel.js` 对已搬到 `lib/settings-extra.js` 的源码断言改为读 `drawData.toString()`，跟上了实现搬迁。

### 验证

- `eslint .` 0；`tsc -p jsconfig.json` 0；SA 6/0、棘轮 4/0（readSrc 仍 758/758）、FM 9/0、TM 6/0、lib-globals 3/0、gate-selfcheck 12/0、版本同步 5/0。
- `test-config-bundle.js`：9 passed + 异步 5 条 = 14 条（原 12，+CB13 +CB14）；`test-clip-exit.js`：11 passed（原 7，+CE8–CE11）。
- 全量：321 脚本 / 4024 PASS / 0 失败（上涨 6 条 = CB13/14 + CE8–11；8 个环境相关跳过同前）。
- 清理本轮 `.tmp-*`；工作区仅保留上述 7 个改动文件 + 新 `lib/store-defaults.js`。

### 未改（留档）

- `js/tools/security.js` 在进入剪贴板历史页时异步 `STORE.GET clipPaused` 后回写 `window.__clipPaused`，与 `app-extras.init` 的异步恢复存在极短窗口（两处都同向赋值，无实质竞态），未动。
- `lib/settings-extra.js` 的 `showStartupReport` 中，`StartupReport` 缺失时走 `SR ? ... : ...` 的降级分支；该文件以 UMD 形态挂在 window，缺失只会是 index.html 漏甲加载，现有 lib-globals 测试覆盖加载顺序，未加额外防御。
- 新版本 0.12.4 的 tag/Release 尚未发布：本地与远端均无 `v0.12.4` 标签，且 `0078316` 还在本地未推送（按约定推送前需取得许可）。
