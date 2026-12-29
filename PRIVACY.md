# 隐私政策 / Privacy Policy

**核核工具箱（HeHe Toolbox）**
最后更新：2026-12-29
适用版本：v0.15.2 及以后

---

## 一句话概括

**你的文件和数据不会离开你的电脑。** 本应用没有账号系统、没有遥测、没有广告，不会把你的任何文件上传到任何服务器。

---

## 一、我们不收集什么

以下内容**完全不会**被收集、上传或分享：

- ❌ 你的文件内容（图片、视频、PDF、文档等）
- ❌ 文件名、路径、目录结构
- ❌ 剪贴板内容
- ❌ 屏幕截图或录屏内容
- ❌ 键盘输入、鼠标行为
- ❌ 使用习惯、功能统计、崩溃报告
- ❌ 设备信息（硬件配置、已装软件清单）
- ❌ 个人身份信息（姓名、邮箱、电话、位置）

**本应用不包含任何遥测（telemetry）、分析（analytics）或崩溃上报 SDK。**

---

## 二、数据存放在哪里

### 本地存储（只在你自己的电脑上）

应用设置、历史记录、参数方案等存放在：

```
%APPDATA%\核核工具箱\        （Windows 用户数据目录，即 Electron productName 目录）
```

> 注意目录名是 **`核核工具箱`**，不是 `hehe-toolbox`；后者只存放 `bin\` 下的 FFmpeg 等引擎二进制。

这些文件**只存在于你的电脑上**，我们无法访问。

### 你主动选择的输出位置

你用工具处理文件时，输出结果保存在**你自己指定的目录**。应用不会把这些文件复制到别处。

### 卸载后

- **NSIS 安装版**：卸载时**保留** `%APPDATA%\核核工具箱\`（避免误删你的历史记录）。如需彻底清除，请手动删除该目录。
- **微软商店版**：由 Windows 管理，卸载时可选择是否保留应用数据。

---

## 三、什么情况下会联网

应用**只在以下明确场景**发起网络请求，且都由你的操作触发：

| 功能 | 访问的地址 | 传送的内容 | 何时发生 |
|---|---|---|---|
| **检查更新** | `api.github.com` | 无（仅读取版本号） | 你点击「检查更新」时；若开启了「启动时自动检查」则启动时也会 |
| **下载更新** | `github.com` | 无 | 你点击下载时 |
| **测速** | `speed.cloudflare.com` | 无（仅收发测试数据包） | 你使用「网络测速」时 |
| **查本机公网 IP** | `api.ipify.org` | 无（服务端返回你的 IP） | 你使用「局域网扫描/IP 查询」时 |
| **下载 FFmpeg / 开发环境等外部引擎** | `registry.npmmirror.com`、`www.gyan.dev`、python.org、nodejs.org、adoptium.net 等官方源或镜像 | 无（仅下载安装包/压缩包） | 你点击下载或导入对应引擎时 |
| **翻译** | `api.mymemory.translated.net` | 待翻译文本（仅你主动翻译的段落） | 你点击「翻译」时 |
| **OCR 语言包** | Tesseract.js 默认 CDN | 无 | 首次使用 OCR 时下载语言包，之后离线可用 |
| **外部软件推荐 / 目录内安装** | 软件官网、winget 源、GitHub Releases 或目录白名单内的官方直链 | 无（仅下载安装包；不上传你的文件） | 你点击打开官网、查看条目或确认安装时 |

**除此之外，应用不会在后台发起任何网络请求。**

> **关于测速和 IP 查询**：这两个功能需要你的公网 IP 才能工作。IP 会发送给上述第三方服务（Cloudflare / ipify），但它们**不会收到你的任何文件或个人信息**。如果你不使用这两个功能，就不会有任何相关请求。
>
> 这些第三方服务有各自的隐私政策，不受本政策约束：
> - Cloudflare: https://www.cloudflare.com/privacypolicy/
> - ipify: https://www.ipify.org/

### 微软商店版的额外说明

如果你从微软商店安装，**应用更新由微软商店负责**，应用内不执行自更新。此时「检查更新」功能会被禁用，不会有上述第 1、2 项请求。

---

## 四、权限说明

应用需要以下系统权限**才能实现对应功能**。所有权限都是本地执行，不涉及数据上传。

| 权限 | 用在哪 | 不授权会怎样 |
|---|---|---|
| **读取你选择的文件** | 所有文件处理工具 | 无法处理文件 |
| **写入你选择的目录** | 保存处理结果 | 无法保存 |
| **执行外部程序** | 调用 FFmpeg、7-Zip、PowerShell | 音视频、压缩、系统类工具不可用 |
| **读取系统信息** | 进程管理、服务管理、磁盘分析 | 相关工具不可用 |
| **屏幕捕获** | 截图、录屏 | 相关工具不可用 |
| **管理员权限**（可选） | 修改 hosts、停止服务、修复文件权限 | 这些功能会提示需要管理员 |

`runFullTrust`（完全信任）是 Electron 桌面应用的必需声明。它允许应用像普通 Windows 程序一样运行，**不代表应用会滥用权限**。

---

## 五、第三方组件

应用包含以下开源组件，它们**在本地运行**，不上传数据：

| 组件 | 用途 | 许可证 |
|---|---|---|
| FFmpeg | 音视频处理 | LGPL / GPL |
| 7-Zip | 压缩解压 | LGPL |
| pdf-lib、pdfjs-dist | PDF 处理 | MIT / Apache-2.0 |
| Tesseract.js | 文字识别（OCR） | Apache-2.0 |
| Electron、DOMPurify、marked、OpenCC、jsQR、qrcode、solarlunar、electron-updater 等 | 应用框架与各功能库 | MIT / Apache-2.0 / ISC 等（见仓库） |

完整依赖清单见仓库的 `package.json`。各组件的许可证文本见 `docs/copyright/`。

---

## 六、儿童隐私

本应用不收集任何个人信息，因此不存在针对儿童的数据收集问题。本应用不面向 13 岁以下儿童单独设计，但任何年龄段使用都不会产生个人数据上传。

---

## 七、你的权利

由于**我们不收集、不存储、不传输任何个人数据**，因此不存在"请求删除数据""导出数据"的场景。

你的全部数据都在你自己电脑上，你可以随时：
- 直接删除 `%APPDATA%\核核工具箱\` 目录
- 卸载应用
- 查看本应用的全部源代码（开源）

---

## 八、免责声明

**请在使用前仔细阅读。使用本应用即表示你已理解并接受以下内容。**

### 8.1 软件按"现状"提供

本应用是**免费开源软件**，按"现状"（AS IS）提供，**不附带任何明示或暗示的担保**，包括但不限于适销性、特定用途适用性和非侵权性的担保。

### 8.2 文件操作风险自负

本应用包含大量**文件操作类工具**（删除、移动、重命名、格式转换、批量处理、权限修改、压缩解压等）。这类操作具有**不可逆性**。

**你应当：**
- 在处理重要文件前**自行做好备份**
- 确认操作目标正确后再执行
- 理解"永久删除"无法通过回收站恢复

**我们不对以下情况承担责任：**
- 因误操作导致的文件丢失、损坏或数据不可恢复
- 因磁盘故障、断电、系统崩溃导致的损失
- 第三方杀毒软件误报或被拦截造成的功能异常

### 8.3 系统类工具的风险

本应用的部分工具涉及**系统层面操作**：

- **进程管理**：结束进程可能造成未保存的工作丢失，或导致程序异常
- **服务管理**：停止关键系统服务可能影响系统稳定性
- **权限修复（ACL）**：修改文件权限可能造成其他程序无法访问
- **计划任务 / 定时关机**：设置后可能在你离开时执行
- **磁盘清理**：清理操作不可撤销

**我们不对因使用这些功能导致的系统异常、数据丢失或业务中断承担责任。**

### 8.4 第三方服务的可用性

应用中涉及的网络功能依赖第三方服务（GitHub、Cloudflare、ipify、npmmirror、gyan.dev、MyMemory、Tesseract.js CDN、winget 及各外部软件官网）。这些服务可能变更、限流或停止，**我们无法保证其持续可用**。

### 8.5 无技术支持义务

本应用免费提供，**我们不承诺提供技术支持、问题修复或功能更新**。但欢迎通过 GitHub Issues 反馈问题。

### 8.6 责任限制

在法律允许的最大范围内，作者及贡献者**不对任何直接的、间接的、偶然的、特殊的、惩罚性的或后果性的损害承担责任**，包括但不限于利润损失、数据丢失、业务中断，无论其如何产生，也无论是否已被告知此类损害的可能性。

### 8.7 法律合规

你应当确保使用本应用的方式**符合你所在地区的法律法规**。特别是：
- 涉及他人数据的处理应获得授权
- 不得用于侵犯他人隐私或知识产权
- 网络相关功能不得用于未授权的网络探测

**因违法使用产生的责任由使用者自行承担。**

---

## 九、政策变更

本政策可能随功能更新而调整。重大变更会在应用更新说明和本文件中注明。

最新版本始终在：
`https://github.com/xiaohetaoo/hehe-toolbox/blob/main/PRIVACY.md`

---

## 十、联系方式

- **问题反馈**：https://github.com/xiaohetaoo/hehe-toolbox/issues
- **隐私相关问题**：请通过上述 Issues 提出

---

## English Summary

**HeHe Toolbox does not collect, transmit, or share any personal data.**

- No telemetry, no analytics, no ads, no account system.
- Your files never leave your computer.
- Network requests occur **only** when you explicitly trigger a feature:
  - Checking/downloading updates (GitHub)
  - Network speed test (Cloudflare)
  - Public IP lookup (ipify)
  - Downloading FFmpeg / dev engines / OCR language packs, translation (MyMemory), and external software recommendations or user-confirmed installs (official sites / winget)
- All settings and history are stored locally in `%APPDATA%\核核工具箱\`.
- Microsoft Store builds are updated by the Store; in-app self-update is disabled.

**Disclaimer**: This software is provided "AS IS", without warranty of any kind. It includes **file operations and system-level tools that are irreversible**. You are responsible for backing up your data and for verifying operations before executing them. The authors are not liable for any data loss, system instability, or consequential damages arising from use of this software.

For the full English text, please refer to the Chinese version above; the legal meaning is identical.
