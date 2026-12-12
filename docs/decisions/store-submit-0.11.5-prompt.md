# 给 AI 的任务：把 0.11.5 提交到微软商店

> 生成于 2026-12-12 · 可直接复制给另一个 AI 执行
> 商店线上是 **0.11.3**，这次更新到 **0.11.5**。

---

## 一、这次只要做一件事：换包

**与上一次（0.11.3）不同，这次不需要改任何文案。**

我在写这份提示词之前查过线上状态（`storeedgefd.dsx.mp.microsoft.com`，2026-12-11T15:06:14Z）：

| 项 | 线上现状 | 结论 |
|---|---|---|
| SupportedLanguages | `["中文(简体)","英语(美国)"]` | ✓ 已正确 |
| 描述 | 910 字符，**已提到超级拖拽** | ✓ 不用改 |
| 描述里的工具数 | **112 个** | ✓ 与当前一致 |
| 产品功能 | 7 条，第 7 条是「超级拖拽」 | ✓ 不用改 |
| 简短描述 | 31 字符 | ✓ 不用改 |
| Logo | 300×300 | ✓ 在 |
| **Hero（16:9 主视觉）** | **1920×1080** | ✓ 在（预告片显示的前置条件） |
| 截图 | 10 张 1920×1200 | ✓ 在 |
| 预告片 | 1 条「核核工具箱 — 112 个工具，全部本地运行」 | ✓ 在 |

**所以：只换程序包，列表一个字都不要动。**

上一轮已经把描述补好了，这次重复改只会引入风险（改错字、丢段落、误触其他字段）。

---

## 二、⚠️ 操作前必读

### 1. 必须用组织账号登录

个人 Microsoft 账号（`@qq.com`）在 Partner Center 用户管理页会陷入登录循环。
用组织账号：`xxx@xxx.onmicrosoft.com`。

### 2. 先确认没有正在认证的提交

打开 Partner Center → 核核工具箱 → 看「认证状态」：

| 状态 | 怎么办 |
|---|---|
| 有提交在「预处理」/「认证」 | **等它完成**。不要取消 |
| 显示「已发布」 | 可以继续 |
| 商店列表显示「只读」 | 说明有提交占着，回到上一条 |

### 3. 包的关键信息（上传后必须核对）

| 项 | 值 |
|---|---|
| 文件 | `D:\zcode\hehe\dist\核核工具箱 0.11.5.appx` |
| 大小 | 164.6 MB |
| **Identity Name** | `0E3B96CF.609877AA4824A` |
| **Identity Version** | `0.11.5.0` |
| Publisher | `CN=0E67E93B-4CC4-43FA-B144-173855F4BBFC` |
| DisplayName | 核核工具箱 |
| 架构 | x64 |
| 包族名称（PFN） | `0E3B96CF.609877AA4824A_7hd8jtxp6zvpr` |
| 语言声明 | `<Resource Language="zh-Hans" />` + `en-US` |

**任何一项不符 → 停止，报告给用户。** 不要继续提交。

---

## 三、任务：上传 0.11.5

### 步骤

1. Partner Center → 应用列表 → 点「核核工具箱」
2. **开始更新** / **更新产品**
3. 找到 **「程序包」（Packages）** 分区
4. **「浏览文件」**，选 `D:\zcode\hehe\dist\核核工具箱 0.11.5.appx`
5. 等上传与解析（164.6 MB，几分钟）

### 上传后核对

| 项 | 应该显示 |
|---|---|
| 版本 | **0.11.5.0** |
| 架构 | x64 |
| 包族名称 | `0E3B96CF.609877AA4824A_7hd8jtxp6zvpr` |

### 设为全量发布

有「渐进式推出」选项的话**不设**。

### 其他分区一律显示「未更改」

上传完包之后，页面顶部应该列出：

```
概述        未更改
定价和可用性  未更改
属性        未更改
年龄分级     未更改
包          已更新     ← 只有这一项
Store 一览   未更改
提交选项     未更改
```

**如果「Store 一览」显示「已更新」，说明你不小心动了文案 —— 回去检查改了什么，或者干脆撤销重新来。**

---

## 四、可选：填「此版本的新增功能」

商店列表里有个 **「此版本的新增功能」（What's new in this version）**。
这一项**可以填**，因为它不影响主描述。填了用户能看到这版更新了什么。

### 中文

```
新增与改进：
· 压缩包主按钮改为「解压到旁边文件夹」——解压到同目录下的同名文件夹，
  已存在时自动用 (1)、(2) 避开，不覆盖也不混进旧内容
· 打开方式新增「系统默认程序」和「选择其他程序…」，可直接指定电脑上的 exe；
  选中未安装的备选时会给出下载按钮
· 设置页的超级拖拽区新增格式搜索，18 类格式改为更紧凑的布局
· 托盘菜单统一为无 emoji 文本样式，并新增「托盘菜单」设置页：
  可自选截图标注、贴剪贴板图片、OCR、记事、剪贴板历史、屏幕取色、
  屏幕录制、计算器、快捷启动九项
· 软件检测补查注册表 App Paths，装在 D 盘或自定义目录的软件也能识别

修正：
· 「打开」按钮不再用隐藏窗口启动 7-Zip File Manager 等图形程序
  （进程占着文件夹、桌面却没有窗口）
· 「选择其他程序…」不再静默失败
· 自定义程序被删除时卡片会明确提示重新选择
```

### 英文

```
New and improved:
- Archive cards now default to "Extract next to this file" — extracts into a
  same-named folder beside the archive, auto-numbering (1), (2) instead of
  overwriting or mixing with existing content
- New "System default" and "Choose another app..." options for how files open;
  picking an app that isn't installed now shows a download button
- Format search in the Super Drop settings page, with a more compact layout
- Tray menu restyled without emoji, plus a new "Tray menu" settings page:
  choose from screenshot annotation, clipboard image, OCR, notes, clipboard
  history, color picker, screen recording, calculator and quick launch
- App detection now also checks the registry App Paths key, so apps installed
  on D: or a custom folder are recognized

Fixed:
- The Open button no longer launches GUI apps like 7-Zip File Manager with a
  hidden window (process held the folder with no window on screen)
- "Choose another app..." no longer fails silently
- Cards now say so when a chosen custom app has been deleted
```

**如果不确定，这一项留空也完全可以。** 换包本身才是必须做的。

---

## 五、提交

1. 点 **「审阅并提交」**
2. 核对摘要：**应该只有「程序包」一类变更**（如果还填了新增功能，则多一项 Store 一览）
3. 点 **「提交到 Microsoft Store」**
4. 记录提交 ID

### 预期时间

| 阶段 | 时长 |
|---|---|
| 预处理 | 几分钟 |
| 认证 | **1~24 小时**（换包要重跑 WACK） |
| 发布 | 认证通过后立刻 |

### 认证可能报但属误报的项

「已阻止的可执行文件」—— `dxcompiler.dll` 里的 `BasH` / `dNX` / `CmD`
是编译产物的随机字节巧合，`CreateProcessW` 是 Electron 框架固有。
所有 Electron 应用都会报。0.10.4、0.10.9、0.11.3 都是带着它通过的。

**但这次请留意**：0.11.4 修了「隐藏窗口启动 7-Zip File Manager」，0.11.5 新增了
「选择其他程序…」（用户可指定任意 exe）。如果认证报告提到
「启动外部程序」「未声明的进程创建」，那不是误报方向 ——
**停止并报告用户**，不要自己改代码。

---

## 六、发布后怎么验证

### ① 确认版本与素材

```bash
node -e "
const https=require('https');
https.get('https://storeedgefd.dsx.mp.microsoft.com/v9.0/products/9P3RBH6T8MXL?market=CN&locale=zh-CN&deviceFamily=Windows.Desktop',{headers:{'User-Agent':'Mozilla/5.0'}},r=>{
  let b='';r.on('data',d=>b+=d);r.on('end',()=>{
    const p=JSON.parse(b).Payload;
    console.log('最后更新:', p.LastUpdateDateUtc);
    console.log('语言:', JSON.stringify(p.SupportedLanguages));
    console.log('预告片:', (p.Trailers||[]).length, '条');
    const t={}; (p.Images||[]).forEach(i=>t[i.ImageType]=(t[i.ImageType]||0)+1);
    console.log('图片:', JSON.stringify(t));
  });
});"
```

**期望**：语言含中文、预告片 1 条、`hero` 1 张、`screenshot` 10 张。

### ② 实机验收这次修的东西

在已安装旧版的机器上更新到 0.11.5，然后：

| 操作 | 应该看到 |
|---|---|
| 拖一个 `.zip` 进来 | 主按钮是「解压到旁边文件夹」，**不是**「用 7-Zip 打开」 |
| 点那个按钮 | 解压到 zip 同目录下的同名文件夹；再点一次会生成 `(1)`，不混进旧内容 |
| 拖一个 `.mp4`，点「打开方式」 | 出现下拉框，列出推荐与全部备选（含未安装项） |
| 选一个未安装的备选 | 出现「下载」按钮 |
| 选「选择其他程序…」 | 弹出系统文件对话框；选一个 exe 后**真的保存下来**（旧版这里是静默失败） |
| 右键托盘图标 | 菜单是无 emoji 的纯文本样式 |
| 设置 → 托盘菜单 | 九项可勾选，勾完右键托盘立即生效 |
| 设置 → 超级拖拽 | 有格式搜索框；输入 `pdf` 只剩 PDF 卡 |

**第 5 条（选择其他程序）是 0.11.5 专门修的**，如果选完还是恢复原值，说明包没更新上。

### ③ 确认预告片显示

打开 https://apps.microsoft.com/detail/9P3RBH6T8MXL?hl=zh-CN&gl=CN
页面顶部应有预告片区域。没显示 → 检查 hero 是否还在。

---

## 七、常见问题

| 现象 | 原因 | 处理 |
|---|---|---|
| 商店列表「只读」 | 有提交在认证 | 等它完成，**不要取消** |
| 上传后版本号不对 | 选错文件 | 检查文件名是不是 `0.11.5` |
| 包族名称不符 | 打错包 | 停止，报告用户 |
| 「Store 一览」意外显示「已更新」 | 误改了文案 | 撤销该分区，或退出重来 |
| 提交选项「未完成」 | 换包后新增的必填说明框为空 | 按既有「详细版」文案重填（Electron 必须以 Win32 方式运行；子进程调用 FFmpeg、7-Zip、LibreOffice 等） |
| 登录循环 | 用了个人 MSA | 改用组织账号 |
| 认证被拒 | 看认证报告 | 报告有政策编号，交给开发 |

---

## 八、不要做的事

| 不要 | 原因 |
|---|---|
| **不要取消正在进行的认证** | 之前差点把紧急修复打回去重来 |
| **不要改描述** | 线上描述已经是好的（910 字符，含超级拖拽）。这次只换包 |
| **不要改「112 个工具」这个数字** | 线上就是 112，与代码一致 |
| **不要改应用名 / 图标 / 简短描述** | 都是审核通过的版本 |
| **不要动 16:9 主视觉与预告片** | 都在线，动了反而可能丢 |
| **不要设渐进式推出** | 这是修 bug 的版本，越多人拿到越好 |

---

## 九、一句话总结

> 上传 `dist\核核工具箱 0.11.5.appx`（164.6 MB，版本 0.11.5.0），
> **列表一个字都不改**，核对包族名称后直接提交。
> 可选：填「此版本的新增功能」（文案已备好）。
