# docs 索引

> 本目录共 **224 个文件**（含本索引）。
> 按**问题**组织，不按文件名 —— 读者是带着问题来的。
>
> 目录规矩（哪些能放、怎么命名）见 [`说明.md`](%E8%AF%B4%E6%98%8E.md)。

## 我想知道…

| 问题 | 去哪看 |
|---|---|
| 这个版本改了什么？ | [`release-notes/`](#发行说明-release-notes)（89 个文件） |
| 为什么当初这么设计？ | [`decisions/`](#设计决策-decisions)（53 个文件） |
| 某次深查发现了什么 bug？ | [`archive/reviews/`](#历次深查-review-round)（29 个文件） |
| 某个第三方库的许可证？ | [`copyright/`](#第三方许可证-copyright)（16 个文件） |
| 加密格式是什么？ | [`encryption-format.md`](encryption-format.md) |
| 还有多少 eslint-disable、为什么留着？ | [`eslint-disable-audit.md`](eslint-disable-audit.md) |
| 怎么提交到微软商店？ | [`store-submission.md`](store-submission.md) 等 |

## 发行说明（release-notes/）

每个版本一个文件，记录该版做了什么、修了什么。

| 版本 | 文件 |
|---|---|
| 0.15.4 | [`v0.15.4.md`](release-notes/v0.15.4.md) |
| 0.15.3 | [`v0.15.3.md`](release-notes/v0.15.3.md) |
| 0.15.2 | [`v0.15.2.md`](release-notes/v0.15.2.md) |
| 0.15.1 | [`v0.15.1.md`](release-notes/v0.15.1.md) |
| 0.15.0 | [`v0.15.0.md`](release-notes/v0.15.0.md) |
| 0.14.9 | [`v0.14.9.md`](release-notes/v0.14.9.md) |
| 0.14.8 | [`v0.14.8.md`](release-notes/v0.14.8.md) |
| 0.14.7 | [`v0.14.7.md`](release-notes/v0.14.7.md) |
| 0.14.6 | [`v0.14.6.md`](release-notes/v0.14.6.md) |
| 0.14.5 | [`v0.14.5.md`](release-notes/v0.14.5.md) |
| 0.14.4 | [`v0.14.4.md`](release-notes/v0.14.4.md) |
| 0.14.3 | [`v0.14.3.md`](release-notes/v0.14.3.md) |
| 0.14.2 | [`v0.14.2.md`](release-notes/v0.14.2.md) |
| 0.14.1 | [`v0.14.1.md`](release-notes/v0.14.1.md) |
| 0.14.0 | [`v0.14.0.md`](release-notes/v0.14.0.md) |

（更早的 74 个文件见目录）

## 设计决策（decisions/）

记录「为什么这样做而不是那样做」。改动这些决定前先读一遍。

| 文件 | 一句话 |
|---|---|
| [`说明.md`](decisions/说明.md) | 记录“为什么选这个方案、否决了哪些方案、代价是什么”，避免后来的人重复讨论或重复踩坑。 |
| [`add-zh-hans-to-package-prompt.md`](decisions/add-zh-hans-to-package-prompt.md) | Microsoft Store 的「支持的语言」只显示 英语（美国），而应用界面、描述、 |
| [`assertion-count-guard.md`](decisions/assertion-count-guard.md) | 日期：2026-11-03 |
| [`cases-must-precede-done.md`](decisions/cases-must-precede-done.md) | 日期：2026-11-03 |
| [`commit-history-notes.md`](decisions/commit-history-notes.md) | 这份文件记录本次 27 个 commit 的真实内容，纠正两处会误导人的 commit 标题。 |
| [`five-maintenance-tasks-report.md`](decisions/five-maintenance-tasks-report.md) | | # | 目标要求 | 实测结果 | 达成 | |
| [`global-textdecoder-patch-needs-child-process.md`](decisions/global-textdecoder-patch-needs-child-process.md) | 有一条测试要验证「运行时没有 GBK 解码器时要退回小样本」。 |
| [`icacls-date-serialization.md`](decisions/icacls-date-serialization.md) | Get-Acl 返回的 Owner / 访问规则里没有日期，但 Get-Acl 的某些字段 |
| [`ipc-event-contract.md`](decisions/ipc-event-contract.md) | lib/channels.js 早就是 invoke 通道的唯一来源，但主进程 → 渲染层的推送事件 |
| [`junction-needs-no-symlink-privilege.md`](decisions/junction-needs-no-symlink-privilege.md) | 在非管理员账户下： |
| [`maintainability-metrics-2026-12-29.md`](decisions/maintainability-metrics-2026-12-29.md) | R470–R488 完成运行时与数据 JS 的 TypeScript 迁移后，lib/、ipc/、js/ 下绝大多数 JS 已是 src-n |
| [`mojibake-skip-reencode-when-fffd.md`](decisions/mojibake-skip-reencode-when-fffd.md) | 日期：2026-11-03 |
| [`msix-untrusted-sender-prompt.md`](decisions/msix-untrusted-sender-prompt.md) | 修复 lib/window-security.js 里 isTrustedPage 的路径比对逻辑， |
| [`powershell-newline-is-statement-separator.md`](decisions/powershell-newline-is-statement-separator.md) | 把一段命令拼成单个字符串传给 powershell -Command 时，字符串里的换行 |
| [`release-flow-optimization.md`](decisions/release-flow-optimization.md) | dist 产物时间            12-08 17:07 ~ 17:08 |
| [`release-pipeline-parallel-2026-12-29.md`](decisions/release-pipeline-parallel-2026-12-29.md) | 总耗时 27 分 04 秒（09:03:27–09:30:31 UTC），单 job 串行： |
| [`restart-manager-has-no-file-to-process-mapping.md`](decisions/restart-manager-has-no-file-to-process-mapping.md) | RmGetList 返回的是一组进程，不是「路径 → 进程」的映射。 |
| [`restart-manager-rejects-directories.md`](decisions/restart-manager-rejects-directories.md) | 给 RmRegisterResources 传目录（而不是文件）时，返回 ERROR_ACCESS_DENIED(5)， |
| [`source-assertions-not-bulk-rewritten.md`](decisions/source-assertions-not-bulk-rewritten.md) | 交接文档里有一条遗留：项目 716 条源码匹配断言中，有 420 条没写「锁的是」 |
| [`store-add-chinese-lang-prompt.md`](decisions/store-add-chinese-lang-prompt.md) | 上一版说：「当前提交是 Submission 2、正在预处理、需要先取消」。 |
| [`store-icon-fix-handoff.md`](decisions/store-icon-fix-handoff.md) | 认证报告只列了一项问题：10.1.1.11 Inaccurate Representation - Icon。 |
| [`store-listing-copy.md`](decisions/store-listing-copy.md) | "SupportedLanguages": ["英语(美国)"] |
| [`store-listing-fill-prompt.md`](decisions/store-listing-fill-prompt.md) | 在 Partner Center 更新「核核工具箱」的商店页面信息，补 4 项缺失内容。 |
| [`store-p0-p1-p2-prompt.md`](decisions/store-p0-p1-p2-prompt.md) | 从 Microsoft Store API 读到的线上状态： |
| [`store-resubmit-prompt.md`](decisions/store-resubmit-prompt.md) | 【任务】把「核核工具箱」重新提交到微软应用商店，通过认证。 |
| [`store-set-whitelist.md`](decisions/store-set-whitelist.md) | 渲染层（js/、lib/）通过 store:set 写 hehe-data.json。这条通道原先只有一张黑名单： |
| [`store-submit-0.11.3-prompt.md`](decisions/store-submit-0.11.3-prompt.md) | | 版本 | 核心内容 | |
| [`store-submit-0.11.5-prompt.md`](decisions/store-submit-0.11.5-prompt.md) | 与上一次（0.11.3）不同，这次不需要改任何文案。 |
| [`store-submit-0.11.7-prompt.md`](decisions/store-submit-0.11.7-prompt.md) | 已安装版本     0.11.5.0 |
| [`store-submit-0.12.5-prompt.md`](decisions/store-submit-0.12.5-prompt.md) | 前几次（0.11.3 / 0.11.5 / 0.11.7）都是「只换包、列表不动」。这次有一处真的要改： |
| [`store-submit-0.12.7-prompt.md`](decisions/store-submit-0.12.7-prompt.md) | 开发者把这份任务交给你，就是要你完成：上传 0.12.7 安装包 → 把工具数文案从 116 改为 119 → 填「此版本的新增功能」→ 点 |
| [`store-submit-0.12.9-prompt.md`](decisions/store-submit-0.12.9-prompt.md) | 开发者把这份任务交给你，就是要你完成：上传 0.12.9 安装包 → 把商店列表里的工具数从 116 改为 120（中英双语）→ 填「此版本 |
| [`store-submit-0.13.0-prompt.md`](decisions/store-submit-0.13.0-prompt.md) | | 项 | 值 | |
| [`store-submit-0.14.0-prompt.md`](decisions/store-submit-0.14.0-prompt.md) | | 项 | 值 | |
| [`store-submit-0.14.1-prompt.md`](decisions/store-submit-0.14.1-prompt.md) | | 项 | 值 | |
| [`store-submit-0.14.2-prompt.md`](decisions/store-submit-0.14.2-prompt.md) | | 项 | 值 | |
| [`store-submit-0.14.3-prompt.md`](decisions/store-submit-0.14.3-prompt.md) | | 项 | 值 | |
| [`store-submit-0.14.4-prompt.md`](decisions/store-submit-0.14.4-prompt.md) | | 项 | 值 | |
| [`store-submit-0.14.5-prompt.md`](decisions/store-submit-0.14.5-prompt.md) | | 项 | 值 | |
| [`store-submit-0.14.9-prompt.md`](decisions/store-submit-0.14.9-prompt.md) | | 项 | 值 | |
| [`store-submit-0.15.0-prompt.md`](decisions/store-submit-0.15.0-prompt.md) | 开发者把这份任务交给你，就是要你完成：上传 0.15.0 安装包 → 把中英双语「此版本的新增功能」更新为 0.15.0 文案 → 核对后点 |
| [`store-submit-0.15.1-prompt.md`](decisions/store-submit-0.15.1-prompt.md) | 开发者把这份任务交给你，就是要你完成：上传 0.15.1 安装包 → 把中英双语「此版本的新增功能」更新为 0.15.1 文案 → 核对后点 |
| [`store-submit-0.15.2-prompt.md`](decisions/store-submit-0.15.2-prompt.md) | | 项 | 值 | |
| [`store-submit-0.15.3-prompt.md`](decisions/store-submit-0.15.3-prompt.md) | | 项 | 值 | |
| [`store-submit-0.15.4-prompt.md`](decisions/store-submit-0.15.4-prompt.md) | | 项 | 值 | |
| [`store-trailer-upload.md`](decisions/store-trailer-upload.md) | 微软商店的预告片需要三样，缺一不可： |
| [`store-upload-0.10.5-prompt.md`](decisions/store-upload-0.10.5-prompt.md) | 从微软商店下载的 0.10.4，进入「设置 → 关于」会显示： |
| [`strip-comments-must-keep-line-numbers.md`](decisions/strip-comments-must-keep-line-numbers.md) | stripComments 早先把整段块注释替换成一个空格，块注释内部的换行 |
| [`strip-comments-must-recognize-regex.md`](decisions/strip-comments-must-recognize-regex.md) | 朴素地扫描「// 到行尾」与「/ 到 /」会把正则字面量内部的字符 |
| [`ui-tests-not-merged-into-one-electron.md`](decisions/ui-tests-not-merged-into-one-electron.md) | npm run test:ui 跑 21 个脚本，每个脚本自己： |
| [`v0.11.3-release-status.md`](decisions/v0.11.3-release-status.md) | 提交  1027596（已推送） |
| [`windows-rename-overwrites.md`](decisions/windows-rename-overwrites.md) | POSIX 的 rename(2) 在目标存在时覆盖目标；Windows 的 |
| [`zero-tests-registered-must-fail.md`](decisions/zero-tests-registered-must-fail.md) | 有脚本的前置探针失败时走 done(); return;（例如 test-tool-i18n-e2e |

## 历次深查（archive/reviews/）

每一轮针对一个主题做深度审查，记录发现的问题与修法。
**这些文件是"为什么代码长这样"的证据链** —— 改动相关逻辑前值得一读。
归档目录另有逐篇摘要索引：[`archive/reviews/README.md`](archive/reviews/README.md)。

| 轮次 | 文件 | 主题 |
|---|---|---|
| 45 | [`review-round45.md`](archive/reviews/review-round45.md) | 本轮以「全量代码审查 + 按收益降序修复」为目标，覆盖： |
| 36 | [`review-round36.md`](archive/reviews/review-round36.md) | 本轮继续按「只读代码、纯逻辑验证、不启动实机界面」的方式审查，重点覆盖启动快照、超级拖拽、依赖安装页、设置页更新历史、常见格式打开检查，以及 |
| 35 | [`review-round35.md`](archive/reviews/review-round35.md) | 用户的要求是「至少 5 小时的深度代码审查，查完没到时间就再查一轮，bug 与可优化项按收益降序修复，同时检查 UI 界面一致性与页面布局」 |
| 33 | [`review-round33.md`](archive/reviews/review-round33.md) | 第 32 轮修的是「迁移把逻辑落进了死分支」。本轮换了个角度问同一个问题：v0.10.x 把 35 个页面的 App.onCleanup 换 |
| 32 | [`review-round32.md`](archive/reviews/review-round32.md) | 上一轮记录停在 v0.9.8。本轮开始复核时项目已经走到 b055382 / v0.10.1，工作区干净：v0.10.0 与 v0.10.1 |
| 31 | [`review-round31.md`](archive/reviews/review-round31.md) | 第 30 轮已修完上一轮报告的 7 类问题。本轮继续静态补查同一片区域：页面保活后旧轮写回、批量工具收尾状态、同前缀任务抢 id。仍不派子代 |
| 30 | [`review-round30.md`](archive/reviews/review-round30.md) | 0.9.8 已提交，工作区干净。本轮从 23:06 起继续做至少 5 小时静态审查，只查代码、不手工跑实机、不派子代理。重点转向多媒体工具： |
| 29 | [`review-round29.md`](archive/reviews/review-round29.md) | 第 28 轮收口后，用户要求继续深查并工作到 06:00。本轮仍只做静态审查与自动化验证，不手工启动应用，不派子代理。 |
| 28 | [`review-round28.md`](archive/reviews/review-round28.md) | 本轮从 2026-11-27 23:12 起，目标至少 5 小时；只做静态代码审查与自动化门禁，不手工启动应用做实机验收，不派子代理。所有改 |
| 27 | [`review-round27.md`](archive/reviews/review-round27.md) | 日期：2026-11-27 凌晨（未提交、未 push） |
| 26 | [`review-round26.md`](archive/reviews/review-round26.md) | 时间：2026-11-27 凌晨（用户要求连续审查到 06:00） |
| 25 | [`review-round25.md`](archive/reviews/review-round25.md) | 日期：2026-11-26 |
| 24 | [`review-round24.md`](archive/reviews/review-round24.md) | 审计对象：D:\zcode\hehe，审查时版本 0.9.6，HEAD 18bb3c7（含 R22/R23 未提交改动）；修复落地时版本 0 |
| 23 | [`review-round23.md`](archive/reviews/review-round23.md) | 版本 0.9.6，起点为包含 R22 未提交改动的工作区。本轮继续扫路径/PATH 语义、归档预检、磁盘健康数据质量、快捷启动旧数据，共修复 |
| 22 | [`review-round22.md`](archive/reviews/review-round22.md) | 版本：0.9.6，审查起点 HEAD 18bb3c7。本轮在 0.9.6 已收口的 R18~R21 基础上继续扫纯逻辑、边界条件与视觉布局， |
| 21 | [`review-round21.md`](archive/reviews/review-round21.md) | 范围：js/tools/ 与 js/tools/media/ 的输出目录推导、js/ui.js 文件列表、main.js 的 TTS 长度上 |
| 20 | [`review-round20.md`](archive/reviews/review-round20.md) | 范围：main.js 的定时 / TTS / 7z / 贴图窗口路径，js/tools/text-tools.js 本地笔记，js/clip |
| 19 | [`review-round19.md`](archive/reviews/review-round19.md) | | 收益 | 问题 | 位置 | 处理 | |
| 18 | [`review-round18.md`](archive/reviews/review-round18.md) | | 收益 | 问题 | 位置 | 处理 | |
| 17 | [`review-round17.md`](archive/reviews/review-round17.md) | | # | 级别 | 位置 | 问题 | 修复 | |
| 12 | [`review-round12.md`](archive/reviews/review-round12.md) | 位置：js/tools/dev.js http-client |
| 11 | [`review-round11.md`](archive/reviews/review-round11.md) | 位置：js/tools/net-tools.js safeNameFromUrl |
| 10 | [`review-round10.md`](archive/reviews/review-round10.md) | 位置：js/tools/file-tools.js（批量重命名两阶段执行）+ lib/temp-names.js |
| 9 | [`review-round9.md`](archive/reviews/review-round9.md) | | 组件 | 核验点 | 结论 | |
| 8 | [`review-round8.md`](archive/reviews/review-round8.md) | 位置：css/app.css:886 |
| 7 | [`review-round7.md`](archive/reviews/review-round7.md) | 位置：main.js handle(CH.SYS.RESTORE_DELETE) |
| 6 | [`review-round6.md`](archive/reviews/review-round6.md) | 位置：lib/power-gate.js textHasDanger()（修复前） |
| 5 | [`review-round5.md`](archive/reviews/review-round5.md) | 位置：ipc/env-manager.js:117-118 readUserEnv() |
| 2 | [`review-round2-fixes.md`](archive/reviews/review-round2-fixes.md) | 本记录对应第二轮审查的 F01–F10。第一轮目录搬家、解压路径、认证加密与临时文件保护的改动继续保留。 |

## 主题文档

| 文件 | 一句话 |
|---|---|
| [`encryption-format.md`](encryption-format.md) | 新文件使用 HEHEENC2，采用 AES-256-GCM。密码通过 scrypt 派生 32 字节密钥，参数为 N=16384、r=8、p |
| [`eslint-disable-audit.md`](eslint-disable-audit.md) | 「真·指令」= 注释起头 + eslint-disable-next-line + 真实规则名。 |
| [`known-issues.md`](known-issues.md) | 本文件是审查记录里“暂时不改、但必须记住”的问题清单。新增条目前先确认它真的需要产品决策或真机验证；能用代码修掉的，不要往这里放。 |
| [`legacy-main-notes.md`](legacy-main-notes.md) | 这些说明描述的函数已搬到 ipc/dir-acl-links.js 等模块，保留在此供追溯；main.js 不再保留整段死注释。 |
| [`maintainability.md`](maintainability.md) | 这些护栏不是“建议”，是 npm test / release:verify 会跑的检查。只允许指标变好，变差会红。 |
| [`manual-verification.md`](manual-verification.md) | 用于 scripts/run-tests.js 因环境跳过的项目。每次发版前至少完成与本次改动相关的一组；结果写“通过 / 不通过 / 未执 |
| [`qa-plan.md`](qa-plan.md) | 日期：2026-12-20 · 范围：D:\zcode\hehe 核核工具箱 |
| [`quality-99-plan-status.md`](quality-99-plan-status.md) | 确定性属性/模糊测试：scripts/test-property-fuzz.js（PF1–PF8，固定 xorshift32 种子，覆盖 a |
| [`release-verification-status.md`](release-verification-status.md) | 本文件把「能自动验证的」与「受外部条件阻塞、本机无法替代验证的」分开记录，替代此前的单一 100 分打分口径。五维状态用于描述质量方向，不再 |
| [`store-automation-setup.md`](store-automation-setup.md) | 你打 tag v0.10.5 |
| [`store-submission-fixes.md`](store-submission-fixes.md) | 实际现象：界面提示"最多上载 30 个文件"，但加到第 10 张后「+」添加位消失，保存重进也不恢复。 |
| [`store-submission-prompt-2.md`](store-submission-prompt-2.md) | | 章节 | 状态 | |
| [`store-submission-prompt.md`](store-submission-prompt.md) | 你现在的任务：在浏览器里帮我完成「核核工具箱」在 Microsoft Partner Center |
| [`store-submission.md`](store-submission.md) | | 字段 | 填什么 | |
| [`todo-test-architecture.md`](todo-test-architecture.md) | 2026-11 做了一轮"测试太慢"的优化，比较了三个方案： |

## 第三方许可证（copyright/）

本应用打包了以下第三方组件，各自的许可证原文在此。
商店提交与开源合规都要求保留这些文件。

- [`第三方组件清单.md`](copyright/%E7%AC%AC%E4%B8%89%E6%96%B9%E7%BB%84%E4%BB%B6%E6%B8%85%E5%8D%95.md)
- [`独创性说明.md`](copyright/%E7%8B%AC%E5%88%9B%E6%80%A7%E8%AF%B4%E6%98%8E.md)
- [`签章页.pdf`](copyright/%E7%AD%BE%E7%AB%A0%E9%A1%B5.pdf)
- [`软件说明书.md`](copyright/%E8%BD%AF%E4%BB%B6%E8%AF%B4%E6%98%8E%E4%B9%A6.md)
- [`申请表填写指南.md`](copyright/%E7%94%B3%E8%AF%B7%E8%A1%A8%E5%A1%AB%E5%86%99%E6%8C%87%E5%8D%97.md)
- [`文档鉴别材料-软件说明书.docx`](copyright/%E6%96%87%E6%A1%A3%E9%89%B4%E5%88%AB%E6%9D%90%E6%96%99-%E8%BD%AF%E4%BB%B6%E8%AF%B4%E6%98%8E%E4%B9%A6.docx)
- [`文档鉴别材料-软件说明书.pdf`](copyright/%E6%96%87%E6%A1%A3%E9%89%B4%E5%88%AB%E6%9D%90%E6%96%99-%E8%BD%AF%E4%BB%B6%E8%AF%B4%E6%98%8E%E4%B9%A6.pdf)
- [`源程序.docx`](copyright/%E6%BA%90%E7%A8%8B%E5%BA%8F.docx)
- [`源程序.pdf`](copyright/%E6%BA%90%E7%A8%8B%E5%BA%8F.pdf)
- [`源程序.txt`](copyright/%E6%BA%90%E7%A8%8B%E5%BA%8F.txt)
- [`README.md`](copyright/README.md)
- [`screenshots/01-首页.png`](copyright/screenshots/01-%E9%A6%96%E9%A1%B5.png)
- [`screenshots/02-设置页.png`](copyright/screenshots/02-%E8%AE%BE%E7%BD%AE%E9%A1%B5.png)
- [`screenshots/03-关于页.png`](copyright/screenshots/03-%E5%85%B3%E4%BA%8E%E9%A1%B5.png)
- [`screenshots/04-工具页-图片批量处理.png`](copyright/screenshots/04-%E5%B7%A5%E5%85%B7%E9%A1%B5-%E5%9B%BE%E7%89%87%E6%89%B9%E9%87%8F%E5%A4%84%E7%90%86.png)
- [`screenshots/05-工具页-磁盘空间分析.png`](copyright/screenshots/05-%E5%B7%A5%E5%85%B7%E9%A1%B5-%E7%A3%81%E7%9B%98%E7%A9%BA%E9%97%B4%E5%88%86%E6%9E%90.png)

## 其他

- [`certification/说明.md`](certification/%E8%AF%B4%E6%98%8E.md)
- [`certification/wack-report-v0.10.4.xml`](certification/wack-report-v0.10.4.xml)
- [`dev-notes/说明.md`](dev-notes/%E8%AF%B4%E6%98%8E.md)
- [`dev-notes/ipc-dir-acl-links.md`](dev-notes/ipc-dir-acl-links.md)
- [`dev-notes/ipc-fs-ops.md`](dev-notes/ipc-fs-ops.md)
- [`dev-notes/ipc-media-ffmpeg.md`](dev-notes/ipc-media-ffmpeg.md)
- [`dev-notes/js-app.md`](dev-notes/js-app.md)
- [`dev-notes/js-tools-file-tools.md`](dev-notes/js-tools-file-tools.md)
- [`dev-notes/js-tools-sys-tools.md`](dev-notes/js-tools-sys-tools.md)
- [`dev-notes/lib-settings-panel.md`](dev-notes/lib-settings-panel.md)
- [`dev-notes/main.md`](dev-notes/main.md)
- [`dev-notes/startup-after-batch1-0.13.0.json`](dev-notes/startup-after-batch1-0.13.0.json)
- [`dev-notes/startup-after-bundle-0.14.0.json`](dev-notes/startup-after-bundle-0.14.0.json)
- [`dev-notes/startup-baseline-0.13.0.json`](dev-notes/startup-baseline-0.13.0.json)
- [`reviews/说明.md`](reviews/%E8%AF%B4%E6%98%8E.md)
- [`reviews/README.md`](reviews/README.md)
- [`reviews/round-36.md`](reviews/round-36.md)
- [`security/说明.md`](security/%E8%AF%B4%E6%98%8E.md)
- [`security/dependency-audit-waivers.json`](security/dependency-audit-waivers.json)

## 怎么维护这个索引

本文件由 `scripts/gen-docs-index.js` 生成。**不要手改** —— 新增文件后重跑：

```bash
node scripts/gen-docs-index.js
```

每个子目录还有自己的 `说明.md`，讲该目录的规矩（哪些能放、怎么命名）。
