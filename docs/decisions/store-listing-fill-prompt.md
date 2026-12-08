# 给 AI 的任务：更新 Microsoft Store 商店页面信息

> 生成于 2026-12-08 · 这是一份**可直接复制给另一个 AI** 的操作手册。
> 所有现状数据都来自 Microsoft Store API 的实测返回，不需要重新排查。

---

## 任务

在 Partner Center 更新「核核工具箱」的商店页面信息，补 4 项缺失内容。

**不需要重新上传 appx** —— 商店列表和应用程序包是分开的，只改列表的话审核更快。

---

## 一、基本信息（先看这里，避免走错地方）

| 项 | 值 |
|---|---|
| 产品 ID | `9P3RBH6T8MXL` |
| 产品名 | 核核工具箱 |
| 发布者 | 小核桃 |
| Publisher ID | `97715140` |
| 商店页 | https://apps.microsoft.com/detail/9P3RBH6T8MXL |
| Partner Center | https://partner.microsoft.com/dashboard/products/9P3RBH6T8MXL/overview |

### 入口路径

Partner Center → 你的应用列表 → 点「核核工具箱」→ **开始更新** / **更新产品**

进去之后会看到分区列表，本次只改 **「商店列表」**（Store listings）这一块。

---

## 二、⚠️ 操作前必读的三个坑

### 坑 1：账户类型

**必须用组织账号登录**（形如 `xxx@xxx.onmicrosoft.com`），
个人 Microsoft 账号（`@qq.com` 这类）在这个页面上会**陷入登录循环**。

- 如果用的是个人账号，先看 `docs/decisions/store-resubmit-prompt.md` 里的解决方案
- **已知的可行办法**：在 Entra 里建一个纯云账号（`publisher@<租户>.onmicrosoft.com`），
  授全局管理员，用它登录

### 坑 2：改了要「提交」才生效

Partner Center 的编辑是**草稿式**的：改完不会立刻生效，必须点
**「审阅并提交」** → 确认 → **「提交到 Microsoft Store」**。

提交后会进入审核（通常 1~24 小时）。**审核期间不能再改** —— 想改只能等结束。

### 坑 3：中英文两套都要填

你的应用支持中英双语。**如果只填了中文，英文用户看到的会是空白或中文。**

每个字段都要分别填「中文（简体）」和「英语（美国）」两版。
文案都在下面，直接复制。

---

## 三、任务 1：添加「中文（简体）」语言

### 现状（API 实测）

```json
"SupportedLanguages": ["英语(美国)"]
```

**只标了英语**，但应用界面以中文为主。

### 影响

1. 商店页面向中国用户展示「支持语言：英语」—— 与中文界面矛盾
2. **搜索结果排序吃亏** —— 微软按语言匹配关键词，标英语的应用在中文查询里权重更低

### 操作

1. 商店列表页面左侧找到 **「语言」**
2. 点 **「添加语言」** 或 **「管理语言」**
3. 勾选 **中文（简体）**
4. 保存

### 完成后

「中文（简体）」会成为可用语言。**下面的所有文案都要在这个语言下各填一遍。**

---

## 四、任务 2：填 10 张截图的 Caption

### 现状（API 实测）

```json
"Caption": ""    ← 10 张全部为空
```

截图共 10 张（商店上限也是 10，用满了），全部 1920×1200。
微软会在每张截图下方显示 Caption —— 这是**免费的 10 次说服机会**。

### 操作

1. 商店列表 → 找到 **「屏幕截图」** 区域
2. 每张截图下面有一个 **「说明」/「Caption」** 输入框
3. 按下表逐张填写

### 中文文案（中文（简体）语言下）

| 顺序 | 截图内容 | Caption |
|---|---|---|
| 1 | 首页 | 112 个工具一个窗口，搜索直达 |
| 2 | 我的收藏 | 常用工具收藏起来，一步打开 |
| 3 | 设置页 | 深浅色 × 9 种配色，中英双语界面 |
| 4 | 系统与硬件模块 | 看清这台机器在干什么 — 进程、服务、磁盘、启动项 |
| 5 | 文件处理模块 | 一堆文件的日常活 — 批量改名、查重、算哈希、解压 |
| 6 | 文本与编码模块 | 粘贴即用的文本工具箱 — Base64 / URL / 正则 / 进制 |
| 7 | 网络运维模块 | 查本机网络状况 — IP、DNS、Ping、端口、Wi-Fi 密码 |
| 8 | 开发调试模块 | 开发时的零碎需求一次给全 — JSON、HTTP、取色、二维码 |
| 9 | 多媒体处理模块 | 图片和音视频的批量活 — 压缩、水印、拼接、压制、裁剪 |
| 10 | 办公文档模块 | PDF 合并拆分、加水印、提取文字、格式互转 |

### 英文文案（英语（美国）语言下）

| 顺序 | Caption |
|---|---|
| 1 | 112 tools in one window, jump there by search |
| 2 | Pin your go-to tools for one-click access |
| 3 | Dark/light mode, 9 accent colors, Chinese & English UI |
| 4 | See what your PC is doing — processes, services, disks, startup |
| 5 | Batch work on files — rename, dedupe, hash, unpack |
| 6 | Paste-and-go text tools — Base64, URL, regex, number bases |
| 7 | Inspect your network — IP, DNS, ping, ports, saved Wi-Fi keys |
| 8 | Everything for dev chores — JSON, HTTP, color picker, QR codes |
| 9 | Batch media work — compress, watermark, stitch, encode, trim |
| 10 | Merge, split, watermark and convert PDFs |

### 注意

- 微软的 Caption 上限 **200 字符**，上面每条都在 30 字符以内
- **第 1 张最重要** —— 它是用户点进来第一眼看到的。文案强调「112 个工具 + 搜索」这个核心卖点
- 不要用「强大」「极致」这类营销词。这个应用的定位是「本地、轻量、不打扰」，文案保持同样调性

---

## 五、任务 3：填「产品功能」列表

### 现状（API 实测）

```json
"Features": []    ← 0 项
```

这个字段会以**带勾号的列表**显示在商店页上，比长描述里的圆点更醒目。

### 操作

1. 商店列表 → 找到 **「产品功能」/「Features」**
2. 通常会有一个「添加功能」按钮，逐条添加（或用换行分隔的文本框）

### 中文文案（6 条）

```
全部本地处理：图片、视频、PDF、密码都不离开你的电脑
不需要联网：只有检查更新、测速、下载 FFmpeg 需要网络
不弹广告、不要登录、不收任何费用
112 个工具，按 10 个模块组织，搜索直达
支持深色模式与中英双语界面
危险操作（结束进程、编辑 hosts、改权限）默认关闭，需手动开启
```

### 英文文案（6 条）

```
Everything runs locally — images, videos, PDFs and passwords never leave your PC
No internet required — only update check, speed test and FFmpeg download need network
No ads, no sign-in, completely free
112 tools organized into 10 modules, reachable by search
Dark mode and bilingual (Chinese/English) interface
Risky operations (kill process, edit hosts, change permissions) are off by default
```

### 为什么是这 6 条

原描述里已有 5 条特点。**新增的是第 4 条**（112 个工具按 10 模块组织）——
这是最直接的差异化（对比「装 10 个独立软件」），值得单列。

---

## 六、任务 4：填许可条款

### 现状（API 实测）

```json
"AdditionalLicenseTerms": ""    ← 空
```

不是必填，但空着会让用户犹豫 —— 尤其应用申请了「使用全部系统资源」权限。

### 操作

1. 商店列表 → 找到 **「许可条款」/「Additional license terms」**
2. 填入下面的文本

### 中文文案

```
本软件为免费软件，可自由使用，无功能限制、无时间限制、无广告。

完整许可条款见：
https://github.com/xiaohetaoo/hehe-toolbox/blob/main/LICENSE

简而言之：
· 你可以免费使用、复制、分发本软件
· 你可以查看全部源代码
· 本软件按「现状」提供，不对数据丢失等后果承担责任

不需要注册账号，不收集任何个人数据。
```

### 英文文案

```
This software is free to use with no feature, time or advertising limits.

Full license terms: https://github.com/xiaohetaoo/hehe-toolbox/blob/main/LICENSE

In short:
- Free to use, copy and redistribute
- Full source code is available
- Provided "as is", without warranty of any kind

No account required. No personal data collected.
```

### 已确认的事实

- 仓库里确实有 `LICENSE` 文件，内容是 **MIT License**
- 链接可访问（GitHub 公开仓库）
- 版权行已统一为 `Copyright (c) 2026 小核桃`（与商店发布者一致）

---

## 七、提交前的自查清单

逐项确认，**缺一项就不要提交**：

- [ ] 语言列表里有「**中文（简体）**」
- [ ] 10 张截图都填了 Caption（**中文和英文各一份**）
- [ ] 「产品功能」填了 **6 条**（中英文各一份）
- [ ] 许可条款填了（中英文各一份）
- [ ] 描述、简短描述在「中文（简体）」下也有内容（不只是英文）
- [ ] 隐私政策链接仍可访问：https://github.com/xiaohetaoo/hehe-toolbox/blob/main/PRIVACY.md

---

## 八、提交

1. 点页面顶部/底部的 **「审阅并提交」**
2. 核对摘要页列出的变更项（应该只有「商店列表」相关，**不应该有「程序包」**）
3. 点 **「提交到 Microsoft Store」**
4. 记录提交 ID

### 提交后的预期

- 进入「认证中」状态，通常 **1~24 小时**
- 如果只改了商店列表、没换包，认证通常很快（不需要重新跑 WACK）
- 期间**不能修改** —— 想改只能等结束

---

## 九、如果遇到问题

| 现象 | 原因 | 处理 |
|---|---|---|
| 登录循环，一直回登录页 | 用了个人 Microsoft 账号（`@qq.com`） | 改用组织账号 `xxx@xxx.onmicrosoft.com` |
| 找不到「商店列表」入口 | 进错页面了 | 确认 URL 里有 `/products/9P3RBH6T8MXL/` |
| 保存后又变回空 | 只改了草稿，没提交 | 必须点「审阅并提交」 |
| 提交后报「缺少必填项」 | 某个语言下没填全 | 逐语言检查一遍 |
| 认证被拒 | 看认证报告 | 报告里会写明政策编号，交给开发处理 |

---

## 十、参考：现状快照（2026-12-08）

| 项 | 状态 |
|---|---|
| 产品名 | 核核工具箱 |
| 发布者 | 小核桃 |
| 分类 | Utilities & tools → 文件管理器 |
| 描述 | 739 字符，纯文本无 HTML，质量好（**不用改**） |
| 截图数量 | 10 张，1920×1200（用满上限，**不用改**） |
| 隐私政策 | ✓ 已填 |
| 支持链接 | ✓ 已填 |
| 应用官网 | ✓ 已填 |
| 版权信息 | ✓ `Copyright © 2026 小核桃` |
| 安装大小 | 167 MB |
| 价格 | 免费 |
| **支持语言** | **只有英语** ← 任务 1 |
| **截图 Caption** | **全空** ← 任务 2 |
| **产品功能** | **0 项** ← 任务 3 |
| **许可条款** | **空** ← 任务 4 |
| 评分 | 暂无（0 人评分，只能靠真实用户） |

---

## 一句话总结

> 你的商店页文案质量其实很好（739 字描述、10 张截图、隐私政策齐全），
> 但**四个免费的位置空着没用**：语言列表缺中文、10 张截图没有说明、
> 产品功能列表是空的、许可条款是空的。
> 这四项填起来大概 40 分钟，不需要重新打包，改完提交一次即可。
