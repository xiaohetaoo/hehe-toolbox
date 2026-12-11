# 给 AI 的任务：把 0.11.3 提交到微软商店

> 生成于 2026-12-11 · 可直接复制给另一个 AI 执行
> 商店线上是 **0.10.9**，这次要跨 4 个版本更新到 0.11.3。

---

## 一、这次更新了什么（决定要不要改商店描述）

### 版本跨度：0.10.9 → 0.11.3（16 个提交）

| 版本 | 核心内容 |
|---|---|
| **0.11.0** | **超级拖拽** —— 拖任意文件进来，先给一张「这是什么 + 点哪个按钮」的说明卡 |
| 0.11.1 | 新增与交互调整 |
| 0.11.2 | 修正 + 新增 |
| 0.11.3 | 修正 + 细节打磨（当前版本） |

### 0.11.0 的超级拖拽是**新增卖点**

具体能力：

- 拖任意文件到窗口 → 大图标 + 文件名 + 一句人话说明（如「这是一个视频文件，可以用播放器观看」）
- 本地已有软件时主按钮直接「打开」；没有时显示「安装 X 并打开」
- 安装走 Windows 自带的 **winget**，官方源下载，显示进度，装完直接打开
- 无 winget 或失败时回退官网下载 + 「重新检查」
- 图片/视频/音频/PDF/文本先在卡内预览
- 多文件给总览，可逐个打开或交给工具箱批量处理
- 原「拖拽路由到内置工具」完整保留，收在「更多」里

### 安全边界（值得写进描述，是加分项）

- exe / msi / bat / cmd / ps1 / vbs 先给风险提示
- 程序类文件主按钮是「在文件夹中显示」，运行要二次确认
- 渲染层不直接启动外部程序，不接受任意 exe 路径
- 脚本卡固定用记事本打开，绝不落到 `.bat` 的默认「执行」关联

---

## 二、⚠️ 操作前必读

### 1. 必须用组织账号登录

个人 Microsoft 账号（`@qq.com`）在 Partner Center 用户管理页会陷入登录循环。
用组织账号：`xxx@xxx.onmicrosoft.com`。

### 2. 先确认没有正在认证的提交

打开 Partner Center → 核核工具箱 → 看「认证状态」：

| 状态 | 怎么办 |
|---|---|
| 有提交在「预处理」/「认证」 | **等它完成**。不要取消 —— 之前差点把紧急修复打回去 |
| 显示「已发布」 | 可以继续 |
| 商店列表显示「只读」 | 说明有提交占着，回到上一条 |

### 3. 包的关键信息（上传后必须核对）

| 项 | 值 |
|---|---|
| 文件 | `D:\zcode\hehe\dist\核核工具箱 0.11.3.appx` |
| 大小 | 164.6 MB |
| **Identity Name** | `0E3B96CF.609877AA4824A` |
| **Identity Version** | `0.11.3.0` |
| Publisher | `CN=0E67E93B-4CC4-43FA-B144-173855F4BBFC` |
| DisplayName | 核核工具箱 |
| 架构 | x64 |
| 包族名称（PFN） | `0E3B96CF.609877AA4824A_7hd8jtxp6zvpr` |
| 语言声明 | `<Resource Language="zh-Hans" />` + `en-US` |

**任何一项不符 → 停止，报告给用户。** 不要继续提交。

---

## 三、任务 ①：上传 0.11.3（必须做）

### 步骤

1. Partner Center → 应用列表 → 点「核核工具箱」
2. **开始更新** / **更新产品**
3. 找到 **「程序包」（Packages）** 分区
4. **「浏览文件」**，选 `D:\zcode\hehe\dist\核核工具箱 0.11.3.appx`
5. 等上传与解析（164.6 MB，几分钟）

### 上传后核对

| 项 | 应该显示 |
|---|---|
| 版本 | **0.11.3.0** |
| 架构 | x64 |
| 包族名称 | `0E3B96CF.609877AA4824A_7hd8jtxp6zvpr` |

### 设为全量发布

有「渐进式推出」选项的话**不设**。这一版跨了 4 个版本、含新功能，越多人拿到越好。

---

## 四、任务 ②：更新商店描述（建议做，因为加了新功能）

**这是本次唯一需要「改文案」的地方。**

现有描述（739 字符）写的是「112 个工具收进一个窗口」，但**没有提超级拖拽** ——
而那是 0.11.0 最重要的新增能力，用户从描述里看不到就不会试。

### 中文（简体）下的完整描述

在现有描述末尾追加一段（**不要删掉原文**，只在后面加）：

```
另外新增「超级拖拽」：
把任意文件拖进窗口，会先告诉你这是什么文件、该用什么软件打开。
本地已有软件就直接打开；没有就通过微软官方源（winget）装一个，装完自动打开。
图片、视频、PDF、文本可以先在卡内预览。
程序类文件（exe/msi/bat/ps1 等）会先给风险提示，运行需要二次确认 ——
应用本身不会直接启动任何外部程序。
```

### 简短描述

现有（31 字符）：
```
112 个常用小工具收进一个窗口，全部本地运行，不联网也能用
```

**建议保持不变。** 简短描述是搜索结果卡片里那一行，加长了反而看不清。

### 产品功能（现在 6 条）

在末尾加一条：

```
超级拖拽：文件打不开时告诉你怎么开，可一键装推荐软件
```

### 英文（英语（美国））

如果需要同步，追加：

```
Also new — Super Drop:
Drag any file into the window and it tells you what the file is and what
can open it. If the app is already installed it opens right away; if not,
it installs one from Microsoft's official source (winget) and opens the file.
Images, videos, PDFs and text can be previewed in the card first.
Program files (exe/msi/bat/ps1) show a risk warning first and require a
second confirmation — the app never launches external programs on its own.
```

功能列表加：

```
Super Drop: tells you how to open a file, and can install a recommended app in one click
```

---

## 五、任务 ③：「此版本的新增功能」（填了更好）

商店列表里有个 **「此版本的新增功能」（What's new in this version）**。
填这段（中英各一）：

### 中文

```
新增「超级拖拽」：把任意文件拖进窗口，会先说明这是什么文件、该用什么软件打开。
本地已有就直接打开，没有就通过微软官方源（winget）装一个，装完自动打开。
图片、视频、PDF、文本可先在卡内预览；程序类文件会先给风险提示。

同时修好了几处细节：
· 没装看图软件时，图片不再被误判成「没有能打开它的软件」
· 卡片关闭后预览不再往已脱离的节点里写，减少无谓占用
· 上一批文件还在识别时再次拖入，会明确提示而不是静默忽略
```

### 英文

```
New — Super Drop: drag any file into the window and it tells you what the
file is and what can open it. Opens right away if you already have the app,
or installs one from Microsoft's official source (winget) and opens it.
Images, videos, PDFs and text can be previewed in the card; program files
show a risk warning first.

Also fixed:
- Images are no longer reported as "nothing can open this" when no extra
  image viewer is installed
- Closed cards no longer write previews into detached nodes
- Dropping files while the previous batch is still being scanned now shows
  a clear message instead of silently ignoring it
```

---

## 六、任务 ④：补 16:9 主视觉（如果那一格又空了）

上次提交时应已上传，**但换包后要确认它还在**。

- 位置：商店列表 → 「宣传图像」/「Promotional images」
- 「Windows 10/11 和 Xbox 图像（16:9 超级英雄艺术）」
- 文件：`D:\zcode\hehe\store-assets\trailer\super-hero-1920x1080.png`（1920×1080 PNG，0.61 MB）

**这一格空了，预告片就不显示。**

---

## 七、任务 ⑤：确认预告片还在

上次已上传（30 秒无 BGM 版）。**换包后检查它有没有被清掉**：

- 商店列表 → 「预告片」/「Trailers」
- 应该有 1 条，标题「核核工具箱 — 112 个工具，全部本地运行」

如果没了，重新上传：

| 文件 | 路径 |
|---|---|
| 视频 | `store-assets/trailer/trailer-no-bgm.mp4`（1920×1080 / 30 秒 / 7.87 MB） |
| 缩略图 | `store-assets/trailer/thumbnail-1920x1080.png`（1920×1080） |

---

## 八、⚠️ 关于「112」还是「113」

工具的**实际数量以线上已发布的描述为准**，当前是 **112**。

如果新版加了工具，数字要跟着改 —— 但**必须先确认新数量**，不要凭印象填。
查法：打开应用首页，看「按分类浏览」里每个模块卡片右上角的数字，加总。

**拿不准就保持 112 不动。** 数字不一致比数字过时更糟。

---

## 九、提交前自查清单

### 程序包

- [ ] 版本号是 **0.11.3.0**
- [ ] 包族名称是 `0E3B96CF.609877AA4824A_7hd8jtxp6zvpr`
- [ ] 架构 x64
- [ ] 没设渐进式推出

### 商店列表

- [ ] 描述末尾已追加「超级拖拽」那段（原文没删）
- [ ] 产品功能加了「超级拖拽」那条（变成 7 条）
- [ ] 「此版本的新增功能」已填
- [ ] **16:9 主视觉还在**（不在就补）
- [ ] **预告片还在**（不在就补）
- [ ] 语言列表里「中文（简体）」与「英语（美国）」都在
- [ ] 中英文两边的描述都更新了（不要只改中文）

### 已有的（不用动，但确认没被清空）

- [ ] 简短描述 31 字符
- [ ] 10 张截图 + 10 条 Caption
- [ ] 许可条款
- [ ] 隐私政策 URL（https://github.com/xiaohetaoo/hehe-toolbox/blob/main/PRIVACY.md）
- [ ] 版权信息

---

## 十、提交

1. 点 **「审阅并提交」**
2. 核对摘要：应该列出「程序包」+「商店列表」两类变更
3. 点 **「提交到 Microsoft Store」**
4. 记录提交 ID

### 预期时间

| 阶段 | 时长 |
|---|---|
| 预处理 | 几分钟 |
| 认证 | **1~24 小时**（换包要重跑 WACK，比只改列表慢） |
| 发布 | 认证通过后立刻 |

### 认证可能报但属误报的项

「已阻止的可执行文件」—— `dxcompiler.dll` 里的 `BasH` / `dNX` / `CmD`
是编译产物的随机字节巧合，`CreateProcessW` 是 Electron 框架固有。
所有 Electron 应用都会报。0.10.4 就是带着它通过的。

**但这次请注意**：0.11.0 新增了 winget 安装能力。如果认证报告提到
「自动安装第三方软件」，那不是误报方向 —— 要检查我们是否只从
**应用目录白名单**里取 appId（代码里是这么做的，`lib/app-catalog.js`）。
如果报告指向这个，**停止并报告用户**，不要自己改代码。

---

## 十一、发布后怎么验证

### ① 确认版本与语言

```bash
node -e "
const https=require('https');
https.get('https://storeedgefd.dsx.mp.microsoft.com/v9.0/products/9P3RBH6T8MXL?market=CN&locale=zh-CN&deviceFamily=Windows.Desktop',{headers:{'User-Agent':'Mozilla/5.0'}},res=>{
  let b='';res.on('data',d=>b+=d);res.on('end',()=>{
    const p=JSON.parse(b).Payload;
    console.log('最后更新:', p.LastUpdateDateUtc);
    console.log('SupportedLanguages:', JSON.stringify(p.SupportedLanguages));
    console.log('预告片:', (p.Trailers||[]).length, '条');
  });
});
"
```

**期望**：`SupportedLanguages` 含中文，预告片 1 条。

### ② 实机验收超级拖拽

在**已安装旧版的机器**上更新到 0.11.3，然后：

1. 拖一个 `.mp4` 进窗口 → 应该出现说明卡，说「这是视频文件」
2. 拖一个 `.png` → 应该能预览，且**不会**说「需要安装看图软件」
3. 拖一个 `.ps1` 或 `.bat` → 应该先给**风险提示**
4. 拖多个文件 → 应该给总览

**第 2 条是 0.11.3 专门修的**，如果还报「需要安装」，说明包没更新上。

### ③ 确认预告片显示

打开 https://apps.microsoft.com/detail/9P3RBH6T8MXL?hl=zh-CN&gl=CN
页面顶部应有预告片区域。没显示 → 检查 16:9 主视觉。

---

## 十二、常见问题

| 现象 | 原因 | 处理 |
|---|---|---|
| 商店列表「只读」 | 有提交在认证 | 等它完成，**不要取消** |
| 上传后版本号不对 | 选错文件 | 检查文件名是不是 `0.11.3` |
| 包族名称不符 | 打错包 | 停止，报告用户 |
| 预告片没了 | 换包后列表重置 | 重新上传（见任务 ⑤） |
| 描述保存后变空 | 只改了草稿没提交 | 必须点「审阅并提交」 |
| 登录循环 | 用了个人 MSA | 改用组织账号 |
| 认证被拒 | 看认证报告 | 报告有政策编号，交给开发 |

---

## 十三、不要做的事

| 不要 | 原因 |
|---|---|
| **不要取消正在进行的认证** | 之前差点把紧急修复打回去重来 |
| **不要删掉现有描述** | 只在末尾追加超级拖拽那段 |
| **不要改应用名** | 用户已决定保留「核核工具箱」 |
| **不要改图标** | 当前是商店审核通过的那版蓝色六边形 |
| **不要改简短描述** | 它是搜索结果卡片那一行，31 字符刚好 |
| **不要换回带 BGM 的宣传片** | 音乐来源不明，有版权风险 |
| **不要凭印象改「112 个工具」这个数字** | 不确定就别动，数字不一致比过时更糟 |

---

## 十四、一句话总结

> 上传 `dist\核核工具箱 0.11.3.appx`（164.6 MB，版本 0.11.3.0）。
> **同时**在描述末尾追加「超级拖拽」那段（0.11.0 最重要的新功能，
> 现有描述里完全没提），产品功能加一条，填「此版本的新增功能」。
> 确认 16:9 主视觉与预告片还在。三件事一次提交，只认证一次。
