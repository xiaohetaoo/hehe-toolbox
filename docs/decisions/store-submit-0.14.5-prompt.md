# 给 AI 的任务：把 0.14.5 提交到微软商店

> 生成于 2026-12-21 · 由 `npm run release:preflight -- --write-store-prompt` 自动生成。
> 本轮发版版本 **0.14.5**；商店当前线上版本与文案以 Partner Center 页面为准，不要照抄旧版本数值。

---

## 一、包信息（本地构建产物实际值，上传后逐项核对）

| 项 | 值 |
|---|---|
| 上传文件 | `D:\zcode\hehe\dist\核核工具箱 0.14.5.appx` |
| 注意 | 只上传这一个 `.appx`，**不要**选 `dist` 里的 `.zip`、`.exe` 或 `archive\` 里的旧包 |
| 字节数 | **156,408,225 字节**（约 149.16 MiB，资源管理器/网页可能显示不同单位） |
| 本地修改时间 | 2026-12-21 20:30:07（本地时间） |
| SHA-256 | `FE1189D56261F5131D7448192C4F79DFECA5D45BDCD6E1597649293A5081EAB3` |
| 应用名 / DisplayName | 核核工具箱 |
| Identity Name | `0E3B96CF.609877AA4824A` |
| Identity Version | `0.14.5.0` |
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

日期：2026-12-21

> 本版包含两批改动：① 修复 R326 留下的托盘/窗口就绪竞态与 OCR 临时图异常路径；② 并入同日 R329–R335 的安全与可访问性收口（严格 CSP、全通道 IPC 参数校验、工具页无障碍兜底、设置页控件命名、二维码返回值防御、若干高复杂度函数拆分）。不新增用户可见功能、不改界面布局。

## 窗口与托盘（R327）

- 主窗新增 `mainPageReady` 状态：初次加载、重载与崩溃恢复期间都为未就绪；`showMainWindow` 对已存在但仍在加载的窗口也等待 `did-finish-load`（8 秒超时/失败返回 false），不再只对重建窗口生效。
- 传 `win` 给窗口显示策略时先按 `isDestroyed()` 过滤，避免极小概率把已销毁窗口交给 `isMinimized/show/focus`。
- 托盘工具快捷项在 `showMainWindow` 返回 false 时不再发送 `app:open-tool`，避免事件落到尚未注册监听的窗口；同步 mock 与 Promise true 分支保持原行为。
- 托盘 OCR 临时图在 `showMainWindow` 抛错/返回 rejected、以及 `send` 失败时都会删除，不再只在 `false` 分支清理；成功交给渲染层的图仍由 OCR 页面消费后删除。

## 安全与可访问性（R329–R331）

- 主窗、贴图、标尺、截图与启动窗的 CSP 增加 `object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'`；原有 wasm/worker/blob 及联网白名单不变。
- 新增全通道 IPC 参数契约（`lib/ipc-arg-specs.js` 登记 214 个非推送通道）与通用守卫（`lib/ipc-arg-guard.js`）：校验体积/深度/节点数/参数个数/类型，拒绝非有限数字与 `__proto__` 等原型污染键；高危通道的既有显式 schema 先执行，报错文案不变。
- 设置页的语言/保活/工具默认值下拉与开关、热键输入框补 `aria-label`；新增 `js/a11y.js` 在工具页渲染后只给缺名控件从同行标签、外层 label 或卡片标题推断 `aria-label`（中英文下均给出可读名称，不覆盖工具已有语义）。
- 二维码工具对生成结果做防御：返回数据缺少有效 `b64` 时提示「生成失败：返回数据无效」而不是渲染破图；生成图与待识别图补 `alt`，并补三条英文词条。
- R334–R335 拆分 `lib/hash-text.js`、`lib/cmd-sanitize.js`、`lib/net-diagnose.js`、`lib/clip-exit.js`、`lib/ffmpeg-integrity.js`、`lib/startup-advice.js`、`lib/update-file.js`、`lib/op-journal.js`、`ipc/app-reset.js`、`ipc/context-menu.js` 中的高复杂度函数；对外 API 与行为不变。

## 测试与验证

- `scripts/test-tray-actions.js` 新增 TA10/TA11：覆盖工具项 Promise false 不发事件、OCR 失败/抛错删临时图；`test-window-show.js` 新增 WS-5～WS-9：覆盖已就绪、等待加载、关闭、超时与已销毁窗口。
- 新增 `scripts/test-ipc-arg-specs.js`（16 条）、`scripts/test-ui-a11y-visual.js`（8 条）、`scripts/test-property-fuzz.js`、`scripts/test-sbom-audit.js`、`scripts/test-soak-harness.js`、`scripts/test-coverage-gate.js`、`scripts/test-fs-tx.js`、`scripts/test-repro-build.js`、`scripts/test-perf-budget.js` 等工程测试；这些质量脚本不随应用打包。
- `scripts/test-destructive2.js` 的脱敏用例改为直接对 `lib/cmd-sanitize.js` 真实导出做行为断言（R335 拆分后原源码正则断言失效）。

## 构建产物与验证

- `hehe-toolbox-Portable-0.14.5.exe`：101,158,136 字节（96.47 MiB），SHA-256 `5974584D233BA9B33833A6B079D02D65EB783ECCDBFE68F86EF9CA6BAEC501A3`
- `hehe-toolbox-Setup-0.14.5.exe`：102,745,186 字节（97.99 MiB），SHA-256 `A2C2EDCB18A027AB71C733BC4E6A96FA5A382933EA50C315BB52742F1554E8EB`
- `hehe-toolbox-0.14.5-win-x64.zip`：146,918,417 字节（140.11 MiB），SHA-256 `ACB26B35A7A6B91D760C10EB532EAC33CE263F5555D64A69C9046DA64CBDEF21`
- `核核工具箱 0.14.5.appx`：156,408,225 字节（149.16 MiB），SHA-256 `FE1189D56261F5131D7448192C4F79DFECA5D45BDCD6E1597649293A5081EAB3`，Identity `0E3B96CF.609877AA4824A`，Version `0.14.5.0`

验证：完整 `node scripts/run-tests.js` **388 脚本 / 4579 PASS / 0 失败**（7 个环境跳过，718.9s，打包后复跑）

---

## 三、提交前核对

1. 在 Partner Center 核对应用、线上版本与商店说明文案（工具数量等若本版有变化，一并更新）。
2. 上传上面的 `.appx`，解析完成后逐项核对第一节表格。
3. 把本版新增功能填入「此版本的新增功能」。
4. 若开发者当轮明确说「只准备、先别提交」，做到提交按钮就绪后停下报告；否则仅在开发者明确允许后点提交认证。登录、验证码、2FA 必须由开发者本人处理。
