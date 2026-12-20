# 给 AI 的任务：把 0.14.2 提交到微软商店

> 生成于 2026-12-21 · 由 `npm run release:preflight -- --write-store-prompt` 自动生成。
> 本轮发版版本 **0.14.2**；商店当前线上版本与文案以 Partner Center 页面为准，不要照抄旧版本数值。

---

## 一、包信息（本地构建产物实际值，上传后逐项核对）

| 项 | 值 |
|---|---|
| 上传文件 | `D:\zcode\hehe\dist\核核工具箱 0.14.2.appx` |
| 注意 | 只上传这一个 `.appx`，**不要**选 `dist` 里的 `.zip`、`.exe` 或 `archive\` 里的旧包 |
| 字节数 | **156,377,908 字节**（约 149.13 MiB，资源管理器/网页可能显示不同单位） |
| 本地修改时间 | 2026-12-21 00:28:02（本地时间） |
| SHA-256 | `CD064688E1187C2533660B5698DE6179A19EDC1D3BB1402A989C96959F497CAE` |
| 应用名 / DisplayName | 核核工具箱 |
| Identity Name | `0E3B96CF.609877AA4824A` |
| Identity Version | `0.14.2.0` |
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

> 本版落地代码质量冲刺的第一批工程加固：高危 IPC 统一参数校验、全仓代码健康棘轮接入发布门禁与 CI，并补齐 PDF.js 最后两处 eval 关闭入口。

## 加固与治理

- 高危 IPC 统一参数校验：新增 `lib/ipc-schemas.js`，覆盖 19 个高危通道及 `sys:power`，在进入业务处理前校验类型、长度、空字符、换行、危险键（`__proto__` / `constructor` / `prototype`）与嵌套深度；`main/ipc-runtime.js` 的统一 `handle` 包装层在能力门禁之后统一调用，失败返回 `BAD_ARGS` 与可执行的修复建议。新增 `scripts/test-danger-ipc-schemas.js` 4 条行为测试。
- 全仓代码健康棘轮：新增 `scripts/lib/code-health-scan.js`、`scripts/check-code-health.js` 与 `scripts/code-health-baseline.json`，把 340 个 JS 文件的行数（上限 800）与函数复杂度（阈值 15）纳入只降不升的基线（127 个超标文件、245 个高复杂度函数、82,040 行）。新增 `scripts/test-code-health-gate.js` 3 条测试；接入 `release:verify` 与 GitHub Actions。
- PDF.js 安全收口：`js/super-drop.js` 的拖入 PDF 预览与 `js/tools/office.js` 的分段读取分支补齐 `isEvalSupported:false`，所有 `getDocument` 入口均关闭 eval。
- 测试环境：`scripts/test-env-userenv-read.js` 改为默认执行只读注册表校验（仅读当前用户 `Path`，需要临时关闭时传 `HEHE_TEST_PS=0`）；修正 `scripts/test-window-security.js` 与 `test-window-security-e2e.js` 提取真实 IPC 包装代码时的依赖注入。

## 验证

- `npm run lint`、`npm run typecheck`、`release:verify` 通过。
- `scripts/verify-fixes-in-package.js` 增加 0.14.2 三条产物内检查；全量测试、四产物校验结果见 `docs/qa-plan.md` 末尾 0.14.2 记录。

---

## 三、提交前核对

1. 在 Partner Center 核对应用、线上版本与商店说明文案（工具数量等若本版有变化，一并更新）。
2. 上传上面的 `.appx`，解析完成后逐项核对第一节表格。
3. 把本版新增功能填入「此版本的新增功能」。
4. 若开发者当轮明确说「只准备、先别提交」，做到提交按钮就绪后停下报告；否则仅在开发者明确允许后点提交认证。登录、验证码、2FA 必须由开发者本人处理。
