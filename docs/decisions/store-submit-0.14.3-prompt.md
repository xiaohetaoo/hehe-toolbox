# 给 AI 的任务：把 0.14.3 提交到微软商店

> 生成于 2026-12-21 · 由 `npm run release:preflight -- --write-store-prompt` 自动生成。
> 本轮发版版本 **0.14.3**；商店当前线上版本与文案以 Partner Center 页面为准，不要照抄旧版本数值。

---

## 一、包信息（本地构建产物实际值，上传后逐项核对）

| 项 | 值 |
|---|---|
| 上传文件 | `D:\zcode\hehe\dist\核核工具箱 0.14.3.appx` |
| 注意 | 只上传这一个 `.appx`，**不要**选 `dist` 里的 `.zip`、`.exe` 或 `archive\` 里的旧包 |
| 字节数 | **156,395,790 字节**（约 149.15 MiB，资源管理器/网页可能显示不同单位） |
| 本地修改时间 | 2026-12-21 01:24:21（本地时间） |
| SHA-256 | `8EA0E25A6F08DE20AD67BD4733C07C6CB092EB2B15B8512784F59C1021CF2C0E` |
| 应用名 / DisplayName | 核核工具箱 |
| Identity Name | `0E3B96CF.609877AA4824A` |
| Identity Version | `0.14.3.0` |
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

> 本版把全部生产窗口切到 `sandbox:true`，新增单文件 `preload.bundle.js` 解决沙箱下 preload 不能 require 本地模块的问题；同时修复标尺/贴图窗误用 `__dirname` 的隐藏缺陷，并把 CSS/HTML 纳入代码健康棘轮、补齐 DIPC 门禁通道契约测试与 preload 新鲜度守卫。

## 安全与窗口

- 生产窗口全部启用沙箱：主窗口、工具窗口、截图窗、标尺窗与贴图窗的 `webPreferences` 改为 `sandbox:true`，preload 统一指向根目录 `preload.bundle.js`；`build:renderer` 用 esbuild 将 `preload.js`、`lib/channels.js`、`lib/expr-eval.js` 打成单文件（约 39.2 KB，仅外部依赖 `electron`）。
- 修复隐藏缺陷：`ipc/window-manager.js` 从 deps 解构不存在的 `__dirname`，导致标尺/贴图窗 `path.join` 拿到 `undefined`；改为 `appDir`，与 `main/ipc-register.js` 传入键一致。`ipc/snip.js` 原先拼出不存在的 `ipc/preload.js`，改为 `../preload.bundle.js`。
- preload 在沙箱下对 `process.argv` / `process.env` 做保守兜底，打包态仍通过 `--hehe-packaged` 判定并默认关闭测试钩子。
- 新增 `scripts/test-sandbox-preload.js`（SBX-1 行为验证 bundle 无本地 require、通道白名单、非法通道拒绝、内联 expr-eval；SBX-2 校验全部生产窗口 preload 与 sandbox），登记 `scripts/features.json`。

## 质量门禁

- 代码健康扫描扩展到 CSS/HTML：`css/app.css`（3104 行）与 `index.html` 纳入 800 行棘轮，基线 128 个超标文件；新增 `preload.bundle.js` 与生成物 `index.bundled.html` 跳过项。
- `check-renderer-bundle.js` 新增 B5：校验 `preload.bundle.js` 存在、与源码同步且 ≤64 KiB；`test-packaged-assets.js` 把 `preload.bundle.js` 纳入新鲜度与包内必需文件。
- `test-danger-ipc-schemas.js` 新增 DIPC-5：断言 `CAP_GATED_CHANNELS` 与 `lib/ipc-schemas.js` 键集合完全一致、危险电源动作全部被 schema 覆盖，防止门禁与校验清单漂移。
- `npm start` 增加 `prestart` 生成 preload bundle，避免开发态首次直接启动缺少 `preload.bundle.js`。
- 修正 6 个拷贝真实应用启动 E2E 的脚本，把 `preload.bundle.js` 一起复制到临时目录。

## 验证

- `npm run release:verify`、`npm run check:bundle`（5/0）、`test-sandbox-preload`（2/0）、`test-danger-ipc-schemas`（5/0）、`test-app-smoke`、`test-snip-e2e`、`test-window-security-e2e` 通过。
- 全量测试、四产物重打与包内校验结果见 `docs/qa-plan.md` 末尾 0.14.3 记录。

---

## 三、提交前核对

1. 在 Partner Center 核对应用、线上版本与商店说明文案（工具数量等若本版有变化，一并更新）。
2. 上传上面的 `.appx`，解析完成后逐项核对第一节表格。
3. 把本版新增功能填入「此版本的新增功能」。
4. 若开发者当轮明确说「只准备、先别提交」，做到提交按钮就绪后停下报告；否则仅在开发者明确允许后点提交认证。登录、验证码、2FA 必须由开发者本人处理。
