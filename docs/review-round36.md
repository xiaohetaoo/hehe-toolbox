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

