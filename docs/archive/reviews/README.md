# 历史审查记录归档索引

本目录存放第 2 轮至第 45 轮的历史深查记录（原 `docs/review-round*.md`），共 29 份。
新记录仍写 `docs/reviews/round-XX.md` 或 `docs/quality-99-plan-status.md`，历史长文不再追加。

| 文件 | 主题 | 摘要 |
|---|---|---|
| [`review-round2-fixes.md`](review-round2-fixes.md) | 第二轮审查修复记录 | 本记录对应第二轮审查的 F01–F10。第一轮目录搬家、解压路径、认证加密与临时文件保护的改动继续保留。 |
| [`review-round5.md`](review-round5.md) | 第五轮代码审查记录（v0.8.9 · 开发环境） | 位置：ipc/env-manager.js:117-118 readUserEnv() |
| [`review-round6.md`](review-round6.md) | 第六轮代码审查记录（v0.9.0 · 已发布版） | 位置：lib/power-gate.js textHasDanger()（修复前） |
| [`review-round7.md`](review-round7.md) | 第七轮代码审查记录（v0.9.0 · 深度核验） | 位置：main.js handle(CH.SYS.RESTORE_DELETE) |
| [`review-round8.md`](review-round8.md) | 第八轮代码审查记录（v0.9.0 · CSS/主题一致性 + 渲染层 + i18n + dir-acl 深扫） | 位置：css/app.css:886 |
| [`review-round9.md`](review-round9.md) | 第九轮代码审查记录（v0.9.0 · ui.js 组件库全量 + app.js 保活/路由 + 测试基础设施 + 布局审计） | 同页重绘判据：prevView 为 null 或同视图 → 丢弃保活重建（防"能力已开启还显示占位卡"）； |
| [`review-round10.md`](review-round10.md) | 第十轮代码审查记录（v0.9.0 · file-tools 全量 + fs-ops 密码学边界 + 临时名体系） | 位置：js/tools/file-tools.js（批量重命名两阶段执行）+ lib/temp-names.js |
| [`review-round11.md`](review-round11.md) | 第十一轮代码审查记录（v0.9.1 · 渲染层工具 + lib 纯函数 + 主题/布局一致性） | 位置：js/tools/net-tools.js safeNameFromUrl |
| [`review-round12.md`](review-round12.md) | 第十二轮代码审查记录（v0.9.2 · dev/office 逐行 + lib 补漏 + main.js 区段） | 位置：js/tools/dev.js http-client |
| [`review-round17.md`](review-round17.md) | 第十七轮代码审查与修复记录（v0.9.4 工作区 · 定时关机取消链路 / runCmd 非零语义 / 批量任务生命周期 / UI 一致性） | app.js 保活/清理内核：onCleanup 以 f() 无参调用（本轮 pageCleanup(leftPage) 用 leftPage !== false 兼容）；复用路径装回清理副本与入场钩子；evictOne |
| [`review-round18.md`](review-round18.md) | 第 18 轮深度审查记录（2026-11-24 夜） | 合计 26 项：P0 6、P1 9、P2 8、P3 3。 |
| [`review-round19.md`](review-round19.md) | 第 19 轮深度审查记录（2026-11-24 深夜） | 合计 18 项：P0 1、P1 12、P2 3、P3 2。 |
| [`review-round20.md`](review-round20.md) | 第 20 轮深度审查（2026-11-25 凌晨，未提交） | 范围：main.js 的定时 / TTS / 7z / 贴图窗口路径，js/tools/text-tools.js 本地笔记，js/clip-actions.js 路径动作，lib/once-schedule.js、li |
| [`review-round21.md`](review-round21.md) | 第 21 轮深度审查（2026-11-25 凌晨，未提交） | 范围：js/tools/ 与 js/tools/media/ 的输出目录推导、js/ui.js 文件列表、main.js 的 TTS 长度上限与自启备份、lib/path-text.js、lib/env-path.js、 |
| [`review-round22.md`](review-round22.md) | 第 22 轮深度审查（2026-11-26，未提交） | 版本：0.9.6，审查起点 HEAD 18bb3c7。本轮在 0.9.6 已收口的 R18~R21 基础上继续扫纯逻辑、边界条件与视觉布局，共修复 6 项（按收益降序）。 |
| [`review-round23.md`](review-round23.md) | 第 23 轮深度审查（2026-11-26，未提交） | 版本 0.9.6，起点为包含 R22 未提交改动的工作区。本轮继续扫路径/PATH 语义、归档预检、磁盘健康数据质量、快捷启动旧数据，共修复 6 项（按收益降序）。 |
| [`review-round24.md`](review-round24.md) | hehe-toolbox 第 24 轮审查与修复记录（R24） | 审计对象：D:\zcode\hehe，审查时版本 0.9.6，HEAD 18bb3c7（含 R22/R23 未提交改动）；修复落地时版本 0.9.7。 |
| [`review-round25.md`](review-round25.md) | 第 25 轮：接管后的深度静态审查 | 日期：2026-11-26 |
| [`review-round26.md`](review-round26.md) | 第 26 轮深度静态审查记录 | 时间：2026-11-27 凌晨（用户要求连续审查到 06:00） |
| [`review-round27.md`](review-round27.md) | 第 27 轮：辅助窗实时语言 + 测速上行响应上限 + 局域网扫描进度隔离 | 日期：2026-11-27 凌晨（未提交、未 push） |
| [`review-round28.md`](review-round28.md) | 第 28 轮：页面保活长任务复位 + 异步换文件竞态 | 本轮从 2026-11-27 23:12 起，目标至少 5 小时；只做静态代码审查与自动化门禁，不手工启动应用做实机验收，不派子代理。所有改动留在工作区，未 commit、未 push。 |
| [`review-round29.md`](review-round29.md) | 第 29 轮深查记录（2026-11-28 凌晨，未提交） | 第 28 轮收口后，用户要求继续深查并工作到 06:00。本轮仍只做静态审查与自动化验证，不手工启动应用，不派子代理。 |
| [`review-round30.md`](review-round30.md) | 第 30 轮五小时深查记录（2026-11-28 深夜，未提交） | 0.9.8 已提交，工作区干净。本轮从 23:06 起继续做至少 5 小时静态审查，只查代码、不手工跑实机、不派子代理。重点转向多媒体工具：预检阶段切页后仍启动 ffmpeg、UNIQUE_PATH 期间多写一张、目录选 |
| [`review-round31.md`](review-round31.md) | 第 31 轮补查与收口记录（2026-11-29 上午，未提交） | 第 30 轮已修完上一轮报告的 7 类问题。本轮继续静态补查同一片区域：页面保活后旧轮写回、批量工具收尾状态、同前缀任务抢 id。仍不派子代理、不手工点击实机，验证以源码/行为断言加 HEHE_SMOKE 页面遍历为主。 |
| [`review-round32.md`](review-round32.md) | 第 32 轮补查与修复记录（2026-11-29 下午，未提交） | 上一轮记录停在 v0.9.8。本轮开始复核时项目已经走到 b055382 / v0.10.1，工作区干净：v0.10.0 与 v0.10.1 做了一次“页面生命周期迁移”，把 35 个页面的 App.onCleanup  |
| [`review-round33.md`](review-round33.md) | 第 33 轮补查与修复记录（2026-11-29 晚） | 第 32 轮修的是「迁移把逻辑落进了死分支」。本轮换了个角度问同一个问题：v0.10.x 把 35 个页面的 App.onCleanup 换成 registerPageLifecycle({ onLeave, onEnt |
| [`review-round35.md`](review-round35.md) | 第 35 轮深度审查与修复记录（2026-11-29 深夜 — 11-30 凌晨） | 用户的要求是「至少 5 小时的深度代码审查，查完没到时间就再查一轮，bug 与可优化项按收益降序修复，同时检查 UI 界面一致性与页面布局」。硬约束：只查代码、不跑实机、不派子代理、不提问、不 push；docs/cop |
| [`review-round36.md`](review-round36.md) | 第 36 轮深度代码审查记录（2026-12-12） | 本轮继续按「只读代码、纯逻辑验证、不启动实机界面」的方式审查，重点覆盖启动快照、超级拖拽、依赖安装页、设置页更新历史、常见格式打开检查，以及卡片/设置页的布局一致性。未派子代理、未上传、未修改 dist/ 与用户数据。 |
| [`review-round45.md`](review-round45.md) | 第 45 轮审查与修复（2026-12-15） | 本轮以「全量代码审查 + 按收益降序修复」为目标，覆盖： |
