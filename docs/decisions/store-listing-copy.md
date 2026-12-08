# 商店页面优化文案

> 生成于 2026-12-08 · 基于 Microsoft Store API 返回的真实数据与本地截图素材
> 用途：在 Partner Center 里逐项填入。**不需要重新打包**，改完提交一次更新即可。

---

## 一、语言设置（优先级最高）

### 现状

```json
"SupportedLanguages": ["英语(美国)"]
```

**只标了英语**，但你应用界面以中文为主、支持中英双语。

### 影响

1. **商店页面向中国用户展示「支持语言：英语」** —— 与中文界面矛盾，用户会疑虑
2. **搜索结果排序吃亏** —— 微软按语言匹配关键词，标英语的应用在中文查询里权重更低
3. **页面本身的本地化** —— 你的描述是中文的，但语言列表没有中文，口径不一致

### 操作

Partner Center → 你的应用 → **商店列表** → **语言** → 添加语言：

| 要添加的语言 | 说明 |
|---|---|
| **中文（简体）** | 必加。作为主要语言 |
| 英语（美国） | 已有，保留 |

添加后，在「中文（简体）」下把**描述、简短描述、截图说明**都填上（可以直接用现在的中文内容）。

---

## 二、10 张截图的 Caption（当前全部为空）

### 现状

```json
"Caption": ""    ← 10 张全部为空
```

微软商店会在每张截图下方显示 Caption。这是**免费的 10 次说服机会**，空着等于浪费。

### 建议文案

按 `Desktop/0` → `Desktop/9` 的顺序（与本地 `01-home.png` … `10-module-office.png` 一致）：

| # | 本地文件 | Caption（中文） | Caption（英文） |
|---|---|---|---|
| 1 | `01-home.png` | **112 个工具一个窗口，搜索直达** | 112 tools in one window, jump there by search |
| 2 | `02-favorites.png` | **常用工具收藏起来，一步打开** | Pin your go-to tools for one-click access |
| 3 | `03-settings.png` | **深浅色 × 9 种配色，中英双语界面** | Dark/light mode, 9 accent colors, Chinese & English UI |
| 4 | `04-module-system.png` | **看清这台机器在干什么** — 进程、服务、磁盘、启动项 | See what your PC is doing — processes, services, disks, startup |
| 5 | `05-module-file.png` | **一堆文件的日常活** — 批量改名、查重、算哈希、解压 | Batch work on files — rename, dedupe, hash, unpack |
| 6 | `06-module-text.png` | **粘贴即用的文本工具箱** — Base64 / URL / 正则 / 进制 | Paste-and-go text tools — Base64, URL, regex, number bases |
| 7 | `07-module-net.png` | **查本机网络状况** — IP、DNS、Ping、端口、Wi-Fi 密码 | Inspect your network — IP, DNS, ping, ports, saved Wi-Fi keys |
| 8 | `08-module-dev.png` | **开发时的零碎需求一次给全** — JSON、HTTP、取色、二维码 | Everything for dev chores — JSON, HTTP, color picker, QR codes |
| 9 | `09-module-media.png` | **图片和音视频的批量活** — 压缩、水印、拼接、压制、裁剪 | Batch media work — compress, watermark, stitch, encode, trim |
| 10 | `10-module-office.png` | **PDF 合并拆分、加水印、提取文字、格式互转** | Merge, split, watermark and convert PDFs |

### 文案设计理由

- **第 1 张强调「112 个工具 + 搜索」** —— 这是核心卖点（不用装一堆软件）
- **第 2、3 张是「体验层」** —— 收藏、配色、双语，让人感到这是个认真做的应用
- **第 4～10 张按模块走** —— 每张一句话说清「这一屏能干什么」，格式统一（「动词 + 对象」）
- **不用营销词**（「强大」「极致」这类）—— 你的应用定位是「本地、轻量、不打扰」，文案也保持这个调性

### 字符数限制

微软商店 Caption 上限 **200 字符**。上面每条都在 30 字符以内，远低于限制。

---

## 三、「产品功能」列表（当前为空）

### 现状

```json
"Features": []    ← 0 项
```

这个字段会以**带勾号的列表**显示在商店页，比长描述里的圆点更醒目。

### 建议填 6 条

Partner Center → 商店列表 → **产品功能**：

```
全部本地处理：图片、视频、PDF、密码都不离开你的电脑
不需要联网：只有检查更新、测速、下载 FFmpeg 需要网络
不弹广告、不要登录、不收任何费用
112 个工具，按 10 个模块组织，搜索直达
支持深色模式与中英双语界面
危险操作（结束进程、编辑 hosts、改权限）默认关闭，需手动开启
```

### 为什么从 5 条变 6 条

原描述里有 5 条特点。我加了一条 **「112 个工具，按 10 个模块组织，搜索直达」** —— 因为这是最直接的差异化（对比「装 10 个独立软件」），值得单列。

### 英文版（如果要）

```
Everything runs locally — images, videos, PDFs and passwords never leave your PC
No internet required — only update check, speed test and FFmpeg download need network
No ads, no sign-in, completely free
112 tools organized into 10 modules, reachable by search
Dark mode and bilingual (Chinese/English) interface
Risky operations (kill process, edit hosts, change permissions) are off by default
```

---

## 四、许可条款（当前为空）

### 现状

```json
"AdditionalLicenseTerms": ""
```

不是必填，但**空着会让用户犹豫** —— 尤其你的应用申请了「使用全部系统资源」权限。

### 建议文案（中文）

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

### 建议文案（英文）

```
This software is free to use with no feature, time or advertising limits.

Full license terms: https://github.com/xiaohetaoo/hehe-toolbox/blob/main/LICENSE

In short:
- Free to use, copy and redistribute
- Full source code is available
- Provided "as is", without warranty of any kind

No account required. No personal data collected.
```

### ⚠️ 先确认一件事

上面引用了 `LICENSE` 文件。**已确认存在，是 MIT License**，链接可访问。

### 但发现一处不一致，建议顺手改掉

| 位置 | 版权归属 |
|---|---|
| `LICENSE` 第 3 行 | `Copyright (c) 2026 hehe` |
| `package.json` 的 author | `hehe` |
| **商店页** | `Copyright © 2026 小核桃` |
| **商店发布者** | `小核桃` |

不是 bug，但既然许可条款要引用 LICENSE，**建议统一成「小核桃」** ——
那是你对外公开的发布者身份。`hehe` 看起来像占位符，版权材料口径不一致会显得随意。

改法（两处）：

```diff
# LICENSE 第 3 行
- Copyright (c) 2026 hehe
+ Copyright (c) 2026 小核桃
```

```diff
# package.json
- "author": "hehe",
+ "author": "小核桃",
```

改完记得同步 `package-lock.json`（如果里面也写了 author）。

---

## 五、改完之后

### 提交路径

Partner Center → 你的应用 → **开始更新** → 只改「商店列表」部分 → 提交。

**不需要重新上传 appx** —— 商店列表和包是分开的，只改列表的话审核通常更快。

### 提交前自查

- [ ] 语言列表里有「中文（简体）」
- [ ] 10 张截图都填了 Caption（中英文各一份）
- [ ] 「产品功能」填了 6 条
- [ ] 许可条款填了，且 LICENSE 链接可访问
- [ ] 中文和英文的列表内容都填了（不是只填一边）

---

## 六、附：现状快照（2026-12-08）

| 项 | 状态 |
|---|---|
| 产品名 | 核核工具箱 |
| 发布者 | 小核桃 |
| 分类 | Utilities & tools → 文件管理器 |
| 描述长度 | 739 字符（纯文本，质量好） |
| 截图 | 10 张（1920×1200，用满上限） |
| **截图 Caption** | **全部为空** ← 待填 |
| **支持语言** | **只有英语** ← 待加中文 |
| **产品功能** | **0 项** ← 待填 |
| **许可条款** | **空** ← 待填 |
| 隐私政策 | ✓ GitHub 链接 |
| 支持链接 | ✓ |
| 应用官网 | ✓ |
| 安装大小 | 167 MB |
| 评分 | 暂无（0 人评分） |
| 价格 | 免费 |

### 做得好的地方（不用动）

- 描述 **739 字符、纯文本无 HTML**，结构清晰（一段话 + 10 个模块 + 5 个特点 + 隐私说明）
- 截图 **10 张用满上限**，全部 1920×1200
- 隐私政策、支持链接、应用官网**都填了**
- 版权信息完整

### 唯一无法改善的

**暂无评分**（0 人评分）。这只能靠真实用户打分了。可选做法：
- 在应用「关于」页加一句轻量的「喜欢的话去商店给个评分」
- 下次更新说明里提一句

不要做成弹窗骚扰 —— 与你的应用定位冲突。
