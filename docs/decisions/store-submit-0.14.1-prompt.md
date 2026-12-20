# 给 AI 的任务：把 0.14.1 提交到微软商店

> 生成于 2026-12-20 · 由 `npm run release:preflight -- --write-store-prompt` 自动生成。
> 本轮发版版本 **0.14.1**；商店当前线上版本与文案以 Partner Center 页面为准，不要照抄旧版本数值。

---

## 一、包信息（本地构建产物实际值，上传后逐项核对）

| 项 | 值 |
|---|---|
| 上传文件 | `D:\zcode\hehe\dist\核核工具箱 0.14.1.appx` |
| 注意 | 只上传这一个 `.appx`，**不要**选 `dist` 里的 `.zip`、`.exe` 或 `archive\` 里的旧包 |
| 字节数 | **156,374,493 字节**（约 149.13 MiB，资源管理器/网页可能显示不同单位） |
| 本地修改时间 | 2026-12-20 23:35:29（本地时间） |
| SHA-256 | `13D2F72784B99C109DCC2EB8FFA99E64E140047263D05293010D30D56C9090E9` |
| 应用名 / DisplayName | 核核工具箱 |
| Identity Name | `0E3B96CF.609877AA4824A` |
| Identity Version | `0.14.1.0` |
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

> 本版补齐 0.14.0 遗留的 `.ts` 路由消歧与高危 IPC 参数校验，并修正源码断言扫描器把 `extractFn` 行为断言误计为源码断言的问题。

## 修复与加固

- 新增 `lib/ts-sniff.js`：读取文件前 1024 字节，按 MPEG-TS 的 188 字节包长与 0x47 同步字节判断；目标大小移除误拖入的 TypeScript 源码，视频裁剪/抽帧拒绝源码并给出页面内提示，无法识别的文件保持原路由。
- 高危 IPC 参数补闸：`svc:action` 校验服务名类型与非换行文本，`hosts:write` 校验内容为字符串，`fs:show-item` 只接受绝对路径。
- 源码断言扫描器不再把 `extractFn(src, ...)` 返回的可执行函数当作源码文本，减少误计；新增 SA-7 回归用例，基线重新收紧。

## 验证

- `lib/ts-sniff.js` 随核心包进入 `dist-renderer/core.min.js` 与 `index.bundled.html`，`verify-fixes-in-package.js` 增加 0.14.1 检查项。
- 全量测试、静态门禁与四产物校验结果见 `docs/qa-plan.md` 末尾 0.14.1 记录。

---

## 三、提交前核对

1. 在 Partner Center 核对应用、线上版本与商店说明文案（工具数量等若本版有变化，一并更新）。
2. 上传上面的 `.appx`，解析完成后逐项核对第一节表格。
3. 把本版新增功能填入「此版本的新增功能」。
4. 若开发者当轮明确说「只准备、先别提交」，做到提交按钮就绪后停下报告；否则仅在开发者明确允许后点提交认证。登录、验证码、2FA 必须由开发者本人处理。
