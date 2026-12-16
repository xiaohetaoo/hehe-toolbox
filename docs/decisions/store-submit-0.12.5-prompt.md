# 给 AI 的任务：把 0.12.5 提交到微软商店

> 生成于 2026-12-16 · 可直接复制给另一个 AI 执行
> 商店线上最近更新是 2026-12-13，描述与简短描述里写的是 **112 个工具**；这次跨多个版本更新到 **0.12.5**。

---

## 0. ⚠️ 先看这一节：这次要改的不只是包

前几次（0.11.3 / 0.11.5 / 0.11.7）都是「只换包、列表不动」。**这次有一处真的要改：**

| 项 | 线上现在写的 | 现在的实际 | 结论 |
|---|---|---|---|
| 描述里的工具数 | **112 个** | **116 个**（新增 3 个工具 + 原有统计校正） | ⚠️ **要改** |
| 简短描述 | 112 个常用小工具… | 116 个 | ⚠️ **要改**（同处数字） |
| 描述正文 | 已含超级拖拽 | 仍有效 | 其余不动 |
| 支持语言 | 中文(简体) + 英语(美国) | 同 | 不动 |
| Logo / Hero / 截图 / 预告片 | 都在 | 同 | 确认没被清掉即可 |

**其余「上个版本的描述已经是好的」内容不要动**（见第四节禁改清单）。

> 为什么工具数是 116：`README.md`、`scripts/test-all-tools-render.js` 的 `TOOL_FLOOR`、`js/registry.js` 的 `ORDER` 三处现在都是 **116**（0.11.3 时是 113）。新增的三个工具：**软件库**、**节日与纪念日**、**反馈与诊断**。
>
> **先在 Partner Center 里看一遍线上描述，确认里面写的是 112**；如果不是（比如后来已经改过），就按「以 Partner Center 看到的为准」，不要硬套本提示词。

---

## 一、包的信息（已用脚本核实，照抄即可）

| 项 | 值 |
|---|---|
| 文件 | `D:\zcode\hehe\dist\核核工具箱 0.12.5.appx` |
| 大小 | **164.8 MB** |
| 构建时间 | 2026-12-16 17:25 |
| **Identity Name** | `0E3B96CF.609877AA4824A` |
| **Identity Version** | `0.12.5.0` |
| Publisher | `CN=0E67E93B-4CC4-43FA-B144-173855F4BBFC` |
| DisplayName | 核核工具箱 |
| 包族名称（PFN） | `0E3B96CF.609877AA4824A_7hd8jtxp6zvpr` |
| 语言声明 | `<Resource Language="zh-Hans" />` + `en-US` |
| 架构 | x64 |

**上传后与这里任何一项不符 → 停止，报告用户。**

---

## 二、先看一眼认证状态

打开 Partner Center → 核核工具箱 → 认证状态：

| 状态 | 怎么办 |
|---|---|
| 有提交在「预处理」/「认证」 | **等它完成**。不要取消 |
| 显示「已发布」 | 直接走本提示词 |
| 商店列表「只读」 | 说明有提交占着，回上一条 |

---

## 三、要改的两处文案（这是本次唯一的文案修改）

### 3.1 长描述：把「112 个常用小工具」改成「116 个常用小工具」

线上长描述 910 字符，开头写的是「112 个常用小工具收进一个窗口…」。**只改这一个数字，别的一个字都别动。**

在「描述」（中文（简体））里查找 `112` → 改成 `116`。

### 3.2 简短描述：同样把 112 → 116

线上简短描述是：

```
112 个常用小工具收进一个窗口，全部本地运行，不联网也能用。
```

改成：

```
116 个常用小工具收进一个窗口，全部本地运行，不联网也能用。
```

> 简短描述是搜索结果卡片上那一行，**只换了数字，长度不变**。改完确认前后字符数一致即可。
>
> 如果 Partner Center 里的原文是英文版，英文简短描述里的 `112` 也要同步成 `116`。

### 3.3 英文长描述（如果有对应数字）

如果「英语（美国）」下也有长描述且写了 112 → 同样改成 116。**只改数字，其余别动。**

---

## 四、可选：填「此版本的新增功能」

留空也可以。想填就填下面这段（是 0.11.8 → 0.12.5 的用户可见变化，**不是内部改动**）。

### 中文

```
新增「全局任务中心」：顶栏常驻入口，能看到正在跑的任务、进度和已运行时间，可取消；
最近完成的 20 条任务也能在这里看。

新增「输入 / 结果中转站」：一个面板解决拖入文件、粘贴文本/图片/文件、从剪贴板读取；
处理结果可以先暂存（最多 8 条）再复制或送去别的工具。

新增「配置迁移」：设置 → 数据里可以导出 / 导入配置包（设置、收藏、快捷启动、便签等），
可选加密（PBKDF2-SHA256 + AES-GCM）。导出包不包含密码、密钥、高危权限状态。

新增「隐私与剪贴板治理」：设置 → 数据里可以「暂停记录剪贴板」和「退出时清空剪贴板历史」；
剪贴板历史里的敏感文本会标红提示。

新增「环境体检」：依赖安装页一键检查核心依赖和 PATH（是否重复、是否有不存在的目录），
缺失的可以一键安装。

新增「启动性能」与「轻量模式」：设置 → 通用里可看启动各阶段耗时（只读、不写盘）；
轻量模式关闭装饰性动画并跳过启动预热，适合低配机。

新增「软件库」「节日与纪念日」「反馈与诊断」三个工具；新手引导改为默认不显示，
在 设置 → 关于 或 Ctrl+K 搜「新手引导」手动查看。

另外：
· 工具总数更新为 116 个
· 空间分析 / 内容搜索 / 目录搬家扫描更快（批量 stat + 并发读取）
· 图片压缩改为异步编码，压缩大图时界面不再卡
· 超过 1GB 的单个目录用 7za 流式压缩，不再把整个目录读进内存
· 窄窗口下工具页标题、按钮不再被挤出屏幕
```

### 英文

```
New — Global Task Center: a docked entry in the title bar shows running tasks with
progress and elapsed time (cancel available), plus the last 20 finished tasks.

New — Input / Result Hub: one panel for dropping files, pasting text/images/files,
or reading the clipboard. Results can be held (up to 8) then copied or sent to tools.

New — Config Migration: export / import a config bundle (settings, favorites, quick
launch, notes and more), optionally encrypted (PBKDF2-SHA256 + AES-GCM). Secrets and
dangerous capability grants are never included.

New — Privacy & Clipboard: pause clipboard recording, clear clipboard history on exit,
and sensitive text in history is flagged red.

New — Environment Check: one-click check of core dependencies and PATH (duplicate or
missing dirs); missing ones can be installed in place.

New — Startup Profile & Light Mode: per-stage startup timings (read-only, not written to
disk); Light Mode disables decorative animations and skips warm-up, good for low-end PCs.

New tools: App Library, Festivals & Anniversaries, Feedback & Diagnostics. The first-run
guide no longer auto-opens; view it in Settings → About or via Ctrl+K → "Getting started".

Also: 116 tools; faster directory scans; asynchronous image encoding; streaming 7za for
single folders over 1 GB; narrow-window layout fixes.
```

---

## 五、操作步骤

1. Partner Center → 应用列表 → 点「核核工具箱」
2. **开始更新** / **更新产品**
3. **「程序包」（Packages）** → **「浏览文件」** → 选 `D:\zcode\hehe\dist\核核工具箱 0.12.5.appx`
   等上传与解析（**164.8 MB**，几分钟）
4. 核对三项：版本 `0.12.5.0` / 架构 `x64` / 包族名称 `0E3B96CF.609877AA4824A_7hd8jtxp6zvpr`
5. 去「商店列表」（Store listing）→ 中文（简体）：
   - 长描述里 `112` → `116`（只改这一处数字）
   - 简短描述里 `112` → `116`
6. （可选）填「此版本的新增功能」
7. 顺手确认 **16:9 主视觉（1920×1080）** 和 **预告片** 还在——换包后列表有可能被重置
8. 点 **「审阅并提交」**
9. 核对摘要：应该能看到**「程序包」已更新** + **「商店列表」已更新**（因为改了数字）
10. 提交，记录提交 ID

### 预期时间

| 阶段 | 时长 |
|---|---|
| 预处理 | 几分钟 |
| 认证 | **1~24 小时**（换包要重跑 WACK） |
| 发布 | 认证通过后立刻 |

---

## 六、提交前自查清单

### 程序包

- [ ] 版本是 **0.12.5.0**
- [ ] 包族名称 `0E3B96CF.609877AA4824A_7hd8jtxp6zvpr`
- [ ] 架构 x64
- [ ] 没设渐进式推出

### 商店列表

- [ ] **长描述里的 112 已改成 116**（只改数字，原文没动）
- [ ] **简短描述里的 112 已改成 116**
- [ ] 如果英文描述也有 112 → 也改了
- [ ] **16:9 主视觉还在**（1920×1080）
- [ ] **预告片还在**
- [ ] 中文（简体）与 英语（美国）两个语言都在

### 不要动的

- [ ] 应用名（核核工具箱）
- [ ] 图标
- [ ] 长描述除数字外的其他文字（包括末尾「超级拖拽」那段）
- [ ] 截图与说明
- [ ] 许可条款、隐私政策 URL
- [ ] 年龄分级、定价与可用性

---

## 七、⚠️ 不能改「工具数」以外的地方

上一次（0.11.3 → 0.11.5）把描述末尾补了「超级拖拽」那段，内容是好的。

**这次不要重写描述**：只把 `112` 改成 `116`，其他一字不动。原因：
- 描述里其他内容是上一轮已经审核通过的
- 重写容易改错、丢段落、或误触其他字段
- 改数字是 1:1 替换，风险最低

如果你不确定线上描述里到底有几个 112：**在 Partner Center 里 Ctrl+F 搜 `112`，只替换与「工具数」相关的那处**（不要把版本号、日期等其他数字误改）。

---

## 八、认证可能报的项

### 已知误报（可以放行）

**「已阻止的可执行文件」** —— `dxcompiler.dll` 里的 `BasH` / `dNX` / `CmD`，以及 `CreateProcessW` 是 Electron 框架固有。所有 Electron 应用都会报。0.10.4 就是带着它通过的。

### ⚠️ 不是误报方向（停下报告用户）

如果认证报告提到这些，**停止并报告用户，不要自己改代码**：

| 报告内容 | 对应功能 |
|---|---|
| 「启动外部程序」「未声明的进程创建」 | 超级拖拽的安装 / 「选择其他程序」 |
| 「自动安装第三方软件」 | 超级拖拽走 winget |
| 「删除用户数据」 | 恢复出厂设置 |
| 「收集用户信息」 | 反馈与诊断（要说明：不含用户名与主机名，路径里账户名已替换 `%USER%`；不联网、不收集遥测） |

**这几项都是设计好的、有安全边界的**（appId 白名单、只删本应用自己的文件、程序运行需二次确认）。但认证方质疑时需要开发者本人说明，不是 AI 能改的。

---

## 九、发布后怎么验证

### ① 确认版本

```bash
node -e "
const https=require('https');
https.get('https://storeedgefd.dsx.mp.microsoft.com/v9.0/products/9P3RBH6T8MXL?market=CN&locale=zh-CN&deviceFamily=Windows.Desktop',{headers:{'User-Agent':'Mozilla/5.0'}},res=>{
  let b='';res.on('data',d=>b+=d);res.on('end',()=>{
    const p=JSON.parse(b).Payload;
    console.log('最后更新:', p.LastUpdateDateUtc);
    console.log('SupportedLanguages:', JSON.stringify(p.SupportedLanguages));
    console.log('工具数:', (p.Description.match(/\d+ 个常用小工具/)||['?'])[0]);
    console.log('简短描述:', p.ShortDescription);
    console.log('预告片:', (p.Trailers||[]).length, '条');
  });
});
"
```

**期望**：`LastUpdateDateUtc` 晚于 2026-12-16；描述里是「116 个常用小工具」；简短描述里是 116；预告片 1 条。

### ② 实机验收（4 条）

在**已安装旧版的机器**上更新到 0.12.5：

| 操作 | 应该看到 |
|---|---|
| 首页 / 顶栏 | 有任务中心入口（无任务时低调，有任务显示徽标） |
| 设置 → 数据 | 有「导出配置 / 导入配置」，导出可设口令 |
| 设置 → 数据 | 有「暂停记录剪贴板」「退出时清空剪贴板历史」 |
| 设置 → 关于 | 有「新手引导」，点开能看三步引导 |

### ③ 确认预告片还在

https://apps.microsoft.com/detail/9P3RBH6T8MXL?hl=zh-CN&gl=CN 页面顶部应有预告片区域；没有 → 检查 16:9 主视觉那一格。

---

## 十、常见问题

| 现象 | 原因 | 处理 |
|---|---|---|
| 商店列表「只读」 | 有提交在认证 | 等它完成，**不要取消** |
| 上传后版本号不对 | 选错文件 | 检查文件名是不是 `0.12.5` |
| 包族名称不符 | 打错包 | 停止，报告用户 |
| 描述保存后变空 | 只改草稿没提交 | 点「审阅并提交」 |
| 改完 112 后到处都不对 | 替换了不该替的数字 | 撤销改动，只改「工具数」那一处 |
| 预告片没了 | 换包后列表重置 | 重新上传（见下） |
| 登录循环 | 用了个人 MSA | 改用组织账号 |

### 素材（万一需要重传）

| 文件 | 路径 |
|---|---|
| 16:9 主视觉 | `store-assets/trailer/super-hero-1920x1080.png`（1920×1080，0.61 MB） |
| 视频 | `store-assets/trailer/trailer-no-bgm.mp4`（1920×1080 / 30 秒 / 7.87 MB） |
| 缩略图 | `store-assets/trailer/thumbnail-1920x1080.png`（1920×1080，0.31 MB） |

---

## 十一、不要做的事

| 不要 | 原因 |
|---|---|
| **不要取消正在进行的认证** | 之前差点把紧急修复打回去 |
| **不要重写长描述** | 只把 `112` 改成 `116`，其余一字不动 |
| **不要改应用名** | 用户已决定保留「核核工具箱」 |
| **不要改图标** | 当前是审核通过的蓝色六边形 |
| **不要换回带 BGM 的宣传片** | 音乐来源不明，有版权风险 |
| **不要设渐进式推出** | 跨多个版本、含新功能，应全量 |
| **不要一次替换所有 112** | 只改与工具数相关的；其他数字（版本号、日期）别动 |

---

## 十二、一句话总结

> 上传 `dist\核核工具箱 0.12.5.appx`（164.8 MB，版本 **0.12.5.0**）。
> 在商店列表里把描述和简短描述中的 **112 改成 116**（这是本次唯一的文案修改，其余一字不动）。
> 确认 16:9 主视觉与预告片还在。可选填「此版本的新增功能」。
> 一次提交，只认证一次。
