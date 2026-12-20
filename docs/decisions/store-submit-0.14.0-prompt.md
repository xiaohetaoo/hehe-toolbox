# 给 AI 的任务：把 0.14.0 提交到微软商店

> 生成于 2026-12-20 · 由 `npm run release:preflight -- --write-store-prompt` 自动生成。
> 本轮发版版本 **0.14.0**；商店当前线上版本与文案以 Partner Center 页面为准，不要照抄旧版本数值。

---

## 一、包信息（本地构建产物实际值，上传后逐项核对）

| 项 | 值 |
|---|---|
| 上传文件 | `D:\zcode\hehe\dist\核核工具箱 0.14.0.appx` |
| 注意 | 只上传这一个 `.appx`，**不要**选 `dist` 里的 `.zip`、`.exe` 或 `archive\` 里的旧包 |
| 字节数 | **156,376,887 字节**（约 149.13 MiB，资源管理器/网页可能显示不同单位） |
| 本地修改时间 | 2026-12-20 22:39:54（本地时间） |
| SHA-256 | `EA4FFED862B6E4E613F87FD1FEE9A5B5BCC76D4AA0E66AA6B45CB910BA8EA306` |
| 应用名 / DisplayName | 核核工具箱 |
| Identity Name | `0E3B96CF.609877AA4824A` |
| Identity Version | `0.14.0.0` |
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

> 本版聚焦启动速度、主进程可维护性与稳定性收口：首屏改为静态启动壳 + 单文件核心包，主进程按职责拆分并建立模块边界门禁，补齐 2D 画布统一入口、定时任务看门狗与页面生命周期接线；不改变工具功能入口与既有数据格式。

## 启动与打包

- 新增 `dist-renderer/core.min.js`（核心脚本 68 个打包为约 420.8 KB，预算 450 KB / 6 个脚本）与 `index.bundled.html`，首屏先渲染静态壳再加载核心包；`npm run build:renderer` 与 `npm run check:bundle` 纳入日常门禁。
- Electron 主窗口直接加载 `index.bundled.html`；打包脚本在构建前自动重打渲染层核心包，`build.files` 补入 `main/**/*`，避免拆模块后打包漏文件。

## 主进程可维护性

- `main.js` 由 1493 行编排层拆为约 197 行 + `main/` 九个职责模块（存储运行时、IPC 运行时、系统辅助、危险能力闸门、窗口壳、桌面集成、IPC 注册、启动清扫、生命周期）；新增 `npm run check:boundaries` 检查越层依赖与相对 require 环，并新增主进程原子模块测试。
- 高风险 IPC 通道闸门改为按请求懒查表，修复模块初始化顺序导致闸门表为空的问题；补充原生主题变化监听。

## 稳定性与遗留清理

- 新增 `lib/canvas-2d.js` 统一获取 2D 上下文，22 处直接 `getContext('2d')` 改为可读错误提示；`index.html`、`ruler.html`、`snip.html` 已接线。
- 定时清理/备份增加 30 分钟看门狗与本轮 token 所有权，上一轮挂起超时后释放占用，迟到的结束回调不会误清新一轮；链条工具运行接入页面生命周期，离开页面后旧进度不再回写界面。
- 同步修正相关测试锚点与依赖清单；`npm run lint`、`npm run typecheck`、`npm run check:bundle`、`npm run check:boundaries` 与全量测试通过。

---

## 三、提交前核对

1. 在 Partner Center 核对应用、线上版本与商店说明文案（工具数量等若本版有变化，一并更新）。
2. 上传上面的 `.appx`，解析完成后逐项核对第一节表格。
3. 把本版新增功能填入「此版本的新增功能」。
4. 若开发者当轮明确说「只准备、先别提交」，做到提交按钮就绪后停下报告；否则仅在开发者明确允许后点提交认证。登录、验证码、2FA 必须由开发者本人处理。
