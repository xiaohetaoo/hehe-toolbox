# 给 AI 的任务：把 0.15.3 提交到微软商店

> 生成于 2026-12-29 · 由 `npm run release:preflight -- --write-store-prompt` 自动生成。
> 本轮发版版本 **0.15.3**；商店当前线上版本与文案以 Partner Center 页面为准，不要照抄旧版本数值。

---

## 一、包信息（本地构建产物实际值，上传后逐项核对）

| 项 | 值 |
|---|---|
| 上传文件 | `D:\zcode\hehe\dist\核核工具箱 0.15.3.appx` |
| 注意 | 只上传这一个 `.appx`，**不要**选 `dist` 里的 `.zip`、`.exe` 或 `archive\` 里的旧包 |
| 字节数 | **155,736,953 字节**（约 148.52 MiB，资源管理器/网页可能显示不同单位） |
| 本地修改时间 | 2026-12-29 23:06:29（本地时间） |
| SHA-256 | `B809BC6D5A42888A195D359A68FE4C7693B98C6035F647DDFD246112B68FD51E` |
| 应用名 / DisplayName | 核核工具箱 |
| Identity Name | `0E3B96CF.609877AA4824A` |
| Identity Version | `0.15.3.0` |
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

> 发布日期：2026-12-29
>
> 版本号按规则由 0.15.2 → 0.15.3，本版以轻量化、启动优化、测试门禁与发版流程收口为主，不削减任何已有功能。

## 轻量化与按需加载

- 裁剪安装包内运行时不加载的重复构建产物、开发文件与 `canvas` 传递依赖，同时保留 OCR 三种 LSTM wasm 变体、pdfjs 资源、OpenCC `umd/full.js`、pdf-lib 与 7zip；临时打包 `app.asar` 由旧包 30.74 MiB 降至 27.03 MiB（约 -12.1%），并新增打包资产回流/预算检查。
- `Vendor` 不再在窗口加载后自动预取 OpenCC 与 jsQR，保留显式 `Vendor.prefetch` 接口，首屏少做无关的脚本请求。

## 启动优化

- 主进程把 `windowSecurity`、`bootSnapshot`、`tempNames`、`crashLog` 调整为首次使用时再加载，`boot:snapshot` 处理器延迟到渲染层首次请求时创建，减少建窗前的同步模块加载。
- `bench-startup --runs=10 --gate` 重新通过：`deps-loaded` P50/P90 由 49/55 ms 降至 43/45 ms，`app-ready` 由 118/129 ms 降至 110/114 ms，`store-loaded` 由 121/132 ms 降至 114/118 ms，`total-to-interactive` P50/P90 为 1326/1343 ms。

## 测试与维护性

- 新增打包版页面级冒烟 `scripts/test-packaged-smoke.js`（通过临时目录打出的 `win-unpacked` 和 Chromium 调试端口，验证包内 App/LazyLib、设置面板、更新历史、超级拖拽设置卡与分区切换，8 项通过）。
- 工具页渲染单测补全输入控件填充、input/change 事件与按钮点击；单元测试覆盖率由 67.6% 行 / 51.3% 分支提升到 68.9% 行 / 52.2% 分支，总覆盖率基线由 67.3% 收紧至 68.7%。
- 修复 R489 拆分后的 4 个旧断言失配；`settings-panel` 历史弹窗与 `settings-deps` 格式卡拆分继续保留并纳入打包校验。

## 发版流程

- CI 拆分为 static/tests/coverage/mutation/reproducible 五个并行作业；新增 `npm run release:gate`（本地并行门禁）与 `npm run release:tag`（等待 CI 绿、打 tag、等待 Release 并核对 Latest）。
- 文档索引、发版预检、ESLint 审计说明与维护性口径同步更新，商店提交提示词按本版 appx 重新生成。

## 已知限制

- 覆盖率尚未达到 75%/62% 的阶段目标，变异门禁仍为 31 个核心模块 / 1,209 个变异体；运行时可达的最大体积优化空间与测试扩充留待后续版本。
- 微软商店上传、认证与审核仍需开发者在 Partner Center 手工完成；本版不包含商店侧代码签名证书，证书由微软商店负责发放与重新签名。

---

## 三、提交前核对

1. 在 Partner Center 核对应用、线上版本与商店说明文案（工具数量等若本版有变化，一并更新）。
2. 上传上面的 `.appx`，解析完成后逐项核对第一节表格。
3. 把本版新增功能填入「此版本的新增功能」。
4. 若开发者当轮明确说「只准备、先别提交」，做到提交按钮就绪后停下报告；否则仅在开发者明确允许后点提交认证。登录、验证码、2FA 必须由开发者本人处理。
