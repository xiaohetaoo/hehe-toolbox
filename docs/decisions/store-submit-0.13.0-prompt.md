# 给 AI 的任务：把 0.13.0 提交到微软商店

> 生成于 2026-12-20 · 由 `npm run release:preflight -- --write-store-prompt` 自动生成。
> 本轮发版版本 **0.13.0**；商店当前线上版本与文案以 Partner Center 页面为准，不要照抄旧版本数值。

---

## 一、包信息（本地构建产物实际值，上传后逐项核对）

| 项 | 值 |
|---|---|
| 上传文件 | `D:\zcode\hehe\dist\核核工具箱 0.13.0.appx` |
| 注意 | 只上传这一个 `.appx`，**不要**选 `dist` 里的 `.zip`、`.exe` 或 `archive\` 里的旧包 |
| 字节数 | **156,224,076 字节**（约 148.99 MiB，资源管理器/网页可能显示不同单位） |
| 本地修改时间 | 2026-12-20 16:58:57（本地时间） |
| SHA-256 | `851AEC5012038B2813955B83BF39D3BA1AB694AF6441F9F6639DB5CD47CBEFE0` |
| 应用名 / DisplayName | 核核工具箱 |
| Identity Name | `0E3B96CF.609877AA4824A` |
| Identity Version | `0.13.0.0` |
| Publisher | `CN=0E67E93B-4CC4-43FA-B144-173855F4BBFC` |
| PublisherDisplayName | 小核桃 |
| 预期包族名称（PFN） | `0E3B96CF.609877AA4824A_7hd8jtxp6zvpr`（以解包 Manifest / Partner Center 为准） |
| 架构 | x64 |
| 设备族 / 最低系统版本 | Windows.Desktop，MinVersion `10.0.17763.0`（Windows 10 1809） |
| 语言声明 | zh-Hans（中文简体）+ en-US（英语美国） |
| 受限能力 | `runFullTrust`（Electron 桌面应用必需，预期有黄色审批警告） |
| 签名 | 未签名（Windows Store 提交包，由商店重新签名，正常） |

**上传并解析后，只要版本号、Identity、包族名称、架构、MinVersion 任何一项与此处不符，立刻停止并报告开发者**，不要继续保存或提交。

---

## 二、本次版本变更（来自发行说明）

日期：2026-12-20

> 本版是一次面向长期可维护性的质量收口：在不改变 120 个工具主体功能的前提下，拆分巨型文件、降低超复杂函数数量、把测试从脆弱源码断言迁往缓存读取与行为/性能验证，并补齐发版闭环。界面与交互保持一致，仅修复重构中发现的边界问题。

## 可维护性

- 巨型文件完成拆分：`main.js`、`js/app.js`、`ipc/dir-acl-links.js`、`ipc/media-ffmpeg.js`、`ipc/fs-ops.js`、`js/tools/sys-tools.js`、`js/tools/file-tools.js`、`js/ui.js`、`lib/settings-panel.js` 全部压到 1500 行以内；跨行注释迁入 `docs/dev-notes/`，运行时模块拆出 `js/i18n-dict.js`、`js/tab-drag.js`、`js/app-views.js`、`lib/settings-deps.js`、`lib/warmup.js`、`lib/dev-shot.js` 等。
- 超复杂函数（复杂度 >15）从基线 55 个降到 27 个；`main.js` 启动回调、`runCmd`、`renderContent`、`drawGeneral`、`checkUpdate`、目录搬家/校验、压缩解压、硬件信息加载等改为小函数协作，行为保持不变。
- 公共逻辑去重：危险能力开关行、设置分区通用行、硬件信息/目录子项、解压独占建文件等抽成具名 helper，减少重复骨架与散落分支。

## 测试与质量门禁

- 源码断言读取从每次 `readSrc()` 裸读文件改为 `srcText()` 按路径缓存；测试中的 `readSrc` 调用降至元测试内部 4 处；2873 条源码断言全部补齐「锁的是」说明，并重生成基线。
- 新增存储生命周期与性能预算测试（旧数据升级、高版本只读保护、半写截断恢复、恢复出厂备份/清理、2 万条侧车读写与 6000 行分批渲染预算）以及启动预热/开发截图模块测试。
- 适配拆分后的测试锚点，修复 ZIP 同名目录去重、目录搬家链接重建、看门狗保活复用、设置页更新检查清理等回归；`npm run lint` 与 `npm run typecheck` 零错误。

## 构建与验证

- 版本升至 0.13.0；新增本版包校验项并重打 Portable / Setup / zip / appx 四个产物。
- 完整门禁：`run-tests.js --fast` 321 脚本 / 3523 PASS / 0 失败（2 个环境跳过）、完整 `run-tests.js`（**369 脚本 / 4349 PASS / 0 失败**，8 个环境跳过，550.3s）、`release:verify`、`release:preflight` 结果见 `docs/qa-plan.md` 与更新历史。

---

## 三、提交前核对

1. 在 Partner Center 核对应用、线上版本与商店说明文案（工具数量等若本版有变化，一并更新）。
2. 上传上面的 `.appx`，解析完成后逐项核对第一节表格。
3. 把本版新增功能填入「此版本的新增功能」。
4. 若开发者当轮明确说「只准备、先别提交」，做到提交按钮就绪后停下报告；否则仅在开发者明确允许后点提交认证。登录、验证码、2FA 必须由开发者本人处理。
