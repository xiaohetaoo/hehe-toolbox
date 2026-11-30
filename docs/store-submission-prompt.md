# 微软商店提交 · AI 操作提示词

> 用途：把下面 **「提示词正文」** 整段复制给另一个能操作浏览器的 AI。
> 生成于 2026-11-30，对应版本 `0.10.2`。

---

## 提示词正文（从这里开始复制）

```
你现在的任务：在浏览器里帮我完成「核核工具箱」在 Microsoft Partner Center
的商店提交表单。这是个人开发者的免费应用，所有素材已就绪，你只需要按
下面的字段值逐项填写并上传文件。

============================================================
【最高优先级的硬性规则 —— 违反任何一条都算任务失败】
============================================================

1. 【绝对不要点「提交认证」/「提交」按钮】
   填完最后一项就停下，向我报告"已填完，等待你确认提交"。
   提交是不可逆的，必须由我本人点。

2. 【不要修改「定价和可用性」这一节】
   它已经是「完成」状态。不要动里面的任何选项。

3. 【不要改应用名称、产品标识、publisher 相关设置】
   名称「核核工具箱」已预留，改动会导致证书不匹配。

4. 【每完成一节，用文字报告该节状态是否变成「完成」】
   报告格式：`✓ 属性 — 已完成` 或 `✗ 属性 — 卡在 XX 字段：<原因>`

5. 【遇到不确定的字段，不要猜】
   停下来问我，并说明你看到了哪些可选项。

6. 【不要关闭浏览器标签页，不要刷新】
   这个表单有未保存状态，刷新会丢内容。

7. 【上传大文件时耐心等待】
   appx 包 164MB，上传+校验可能需要 5-15 分钟。不要重复点击上传。

============================================================
【应用基本信息（填表时会用到）】
============================================================

应用名称（商店显示）：核核工具箱
英文名：HeHe Toolbox
版本：0.10.2
开发者：小核桃（个人账号）
定价：免费
目标平台：Windows 10 1809+ / Windows 11，x64

Store ID：9P3RBH6T8MXL
Identity Name：0E3B96CF.609877AA4824A
Publisher：CN=0E67E93B-4CC4-43FA-B144-173855F4BBFC

三个链接（关键，多处要用）：
  隐私政策：https://github.com/xiaohetaoo/hehe-toolbox/blob/main/PRIVACY.md
  官方网站：https://github.com/xiaohetaoo/hehe-toolbox
  支持联系：https://github.com/xiaohetaoo/hehe-toolbox/issues

本地文件（上传时用，可直接复制路径到文件选择框的"文件名"输入框）：
  安装包：D:\zcode\hehe\dist\核核工具箱 0.10.2.appx
  商店徽标：D:\zcode\hehe\store-assets\store-logo-300.png
  截图目录：D:\zcode\hehe\store-assets\screenshots\
  完整材料：D:\zcode\hehe\docs\store-submission.md（如需长文本，从这里取）

============================================================
【第 1 节：定价和可用性 —— 跳过】
============================================================

状态已是「完成」。不要进入，不要修改。

============================================================
【第 2 节：属性】
============================================================

点左侧「属性」，按下表填写：

类别
  选：实用程序 + 工具
  （英文界面是 Utilities & tools。这是个下拉框，可能要先选大类再选细分类）

子类别
  选：文件管理器
  （如果下拉里没有这个选项，就留空，不要勉强选别的）

辅助类别
  留空

隐私策略 —— 这一项最容易填错，注意看
  第一步，会先让你声明「此应用是否访问、收集或传输个人信息」
  → 选【是】
  
  为什么选"是"：这个应用会读取用户选择的文件，微软把"访问用户文件"
  算作处理个人信息。选"否"但实际读文件，审核可能因隐私策略缺失打回。
  选"是"只意味着需要提供隐私政策链接，我们有。

  第二步，出现 URL 输入框
  → 填：https://github.com/xiaohetaoo/hehe-toolbox/blob/main/PRIVACY.md

网站
  填：https://github.com/xiaohetaoo/hehe-toolbox

支持联系方式
  填：https://github.com/xiaohetaoo/hehe-toolbox/issues

联系人详细信息
  如果出现，填：小核桃
  邮箱如果必填，用我账号注册的邮箱（如果没有默认值，就问我）

系统要求
  最低操作系统：Windows 10 版本 1809（或列表里最接近的选项）
  架构：勾选 x64

填完检查页面顶部/左侧「属性」是否变成「完成」状态，然后报告。

============================================================
【第 3 节：年龄分级】
============================================================

点左侧「年龄分级」。

第一步通常要求选择分级机构（IARC / ESRB 之类）。
选默认的、或唯一可选的（一般是 IARC）。如果有多选，问我。

然后是一串问卷，逐题选：

  是否包含暴力内容                        → 否
  是否包含血腥/恐怖内容                    → 否
  是否包含性内容或裸露                     → 否
  是否包含粗俗语言                         → 否
  是否包含受管制的物质（烟酒毒品等）          → 否
  是否包含赌博内容                         → 否
  用户是否可以相互交流（聊天/分享/UGC）       → 否
  是否共享用户位置                         → 否
  是否允许用户购买数字商品                   → 否
  是否收集或传输个人信息                    → 否
  是否包含广告                             → 否

  【重要】年龄分级里"是否收集或传输个人信息"选【否】，
  和上面属性页选【是】不矛盾，不要因为看到矛盾就改：
    · 属性页问的是「有没有隐私政策要声明」→ 有（因为读用户文件）
    · 年龄分级问的是「有没有把用户数据传给开发者」→ 没有（我们不运营服务器）

  如果问卷里还有"用户生成内容"、"第三方登录"、"广告SDK"等题 → 一律选否。

填完检查状态是否「完成」，然后报告。

============================================================
【第 4 节：包】
============================================================

点左侧「程序包」（或「包」），进入上传页。

点「上传」/「浏览文件」，选择：
  D:\zcode\hehe\dist\核核工具箱 0.10.2.appx

上传后系统会自动校验，可能需要几分钟。等它显示：
  · 包名称
  · 版本 0.10.2
  · 架构 x64
  · 状态：已验证 / Valid

如果报错，把完整错误文字复制给我，不要自己改文件。

「设备系列可用性」通常会自动识别为 Windows 桌面，不用动。

报告该节状态。

============================================================
【第 5 节：Store 一览】
============================================================

点左侧「Store 一览」。
先点「添加/删除语言」，勾选并添加这两种：
  · 中文（简体）
  · English（美国 / English (United States)）

---------- 中文（简体）----------

说明（长文本框）
  粘贴下面这段（从下一行开始到"【中文说明结束】"为止，不含标记本身）：

核核工具箱把 112 个常用小工具收进一个窗口，全部本地运行，不联网也能用。

电脑上做点小事，常常要装一堆独立软件：压个图、转个 PDF、查个端口、算个哈希、生成个二维码。每个都几十上百 MB，装完还常驻托盘。核核工具箱把它们合并成一个，需要什么点什么，不占后台。

十个功能模块：
· 系统与硬件 — 进程管理、服务启停、磁盘空间分析、定时关机、启动项管理
· 文件处理 — 批量改名、文件占用解锁、压缩解压、哈希校验、重复文件查找、加密分割
· 文本与编码 — Base64/URL/Unicode 互转、正则测试、进制转换、乱码修复、繁简转换
· 网络运维 — 网络信息、Ping、路由追踪、端口扫描、局域网设备、hosts 编辑、测速
· 开发调试 — JSON 格式化、HTTP 客户端、取色器、二维码、时间戳、本地静态服务
· 多媒体处理 — 图片压缩、批量缩放、加水印、长截图拼接、视频压制/裁剪/抽帧、音频剪辑
· 办公文档 — PDF 合并拆分、加水印页码、提取文字、瘦身、Word/Excel 与 PDF 互转
· 安全与密码 — 密码生成、强度检测、剪贴板历史
· 快捷启动 — 自定义程序/文件夹/网址一键打开、命令收藏
· 生活辅助 — 番茄钟、日历农历、便签待办、屏幕标尺、文本朗读

几个特点：
· 全部本地处理：图片、视频、PDF、密码都不离开你的电脑
· 不需要联网：只有检查更新、测速、下载 FFmpeg 这几个功能需要网络
· 不弹广告、不要登录、不收费用
· 支持深色模式与中英双语界面
· 危险操作（结束进程、编辑 hosts、修改权限）默认关闭，需在设置里手动开启

隐私：不收集任何数据，无账号、无遥测、无广告。详见隐私政策链接。
【中文说明结束】

此版本中的新增功能
  填：首次发布

屏幕截图
  上传 D:\zcode\hehe\store-assets\screenshots\ 里的全部 13 个 PNG，
  按文件名顺序上传（01 在前，13 在后，首页放第一张）：
    01-home.png
    02-favorites.png
    03-settings.png
    04-module-system.png
    05-module-file.png
    06-module-text.png
    07-module-net.png
    08-module-dev.png
    09-module-media.png
    10-module-office.png
    11-module-security.png
    12-module-launch.png
    13-module-life.png
  
  注意：文件选择框可能限定只能单选，那就一张一张加。
  如果框里有"文件名"输入框，可以直接粘贴完整路径再回车。

应用商店徽标
  上传：D:\zcode\hehe\store-assets\store-logo-300.png
  （300×300 PNG，有的界面要求"应用磁贴图标"就是这个）

关键字（最多7个，用空格或逗号分隔，如果界面支持中文）
  工具箱 效率工具 系统工具 文件处理 图片压缩 PDF工具 开发工具
  （如果只接受单个添加，就一个一个加）

版权和商标信息
  填：Copyright © 2026 小核桃

---------- English（美国）----------

说明（Description）
  粘贴下面这段（到"【英文说明结束】"为止）：

HeHe Toolbox packs 112 everyday utilities into a single window. Everything runs locally — no account, no ads, no telemetry.

Simple tasks on Windows usually mean installing a pile of separate apps: compress an image, convert a PDF, check a port, hash a file, generate a QR code. Each is tens of megabytes and often sits in your tray. HeHe Toolbox folds them together.

Ten modules:
· System & Hardware — process manager, services, disk space analyzer, scheduled shutdown, startup items
· Files — bulk rename, file-lock finder, archive/unarchive, hashing, duplicate finder, encryption and splitting
· Text & Encoding — Base64/URL/Unicode conversion, regex tester, base conversion, mojibake repair, simplified/traditional Chinese
· Network — network info, ping, traceroute, port scan, LAN devices, hosts editor, speed test
· Dev Tools — JSON formatter, HTTP client, color picker, QR codes, timestamps, local static server
· Media — image compression, batch resize, watermark, long screenshot stitching, video compress/trim/frame-extract, audio trimming
· Office & Docs — PDF merge/split, watermark and page numbers, text extraction, slimming, Word/Excel to PDF
· Security — password generator, strength checker, clipboard history
· Launchers — pin programs, folders and URLs; save command snippets
· Everyday — pomodoro, calendar with lunar dates, notes, screen ruler, text-to-speech

Highlights:
· Everything local: images, videos, PDFs and passwords never leave your PC
· Works offline: only update check, speed test and FFmpeg download need a network
· No ads, no sign-in, no fees
· Dark mode and bilingual (Chinese/English) interface
· Potentially destructive actions (kill process, edit hosts, change permissions) are disabled by default and must be enabled in Settings

Privacy: we collect nothing. No account, no telemetry, no ads. See the privacy policy link.
【英文说明结束】

What's new in this version
  填：First release

版权信息
  填：Copyright © 2026 小核桃

填完报告两种语言是否都显示「已完成」，并确认截图数量是 13 张。

============================================================
【第 6 节：提交选项】
============================================================

点左侧「提交选项」。

发布暂留选项
  不勾选任何"暂留发布"相关的项（我们要选立即发布）

认证说明（Certification notes）
  这个字段是给微软审核员看的，很重要，能显著减少打回。
  粘贴下面这段（到"【认证说明结束】"为止）：

1. 本应用不需要登录，也没有测试账号。启动即可正常使用全部功能。

2. 应用声明了 runFullTrust 能力，因为它是 Electron 桌面应用，需要以普通 Win32 程序的方式运行。它不请求管理员权限即可启动。

3. 部分功能需要管理员权限才能完整工作（编辑 hosts、停止系统服务、修复文件 ACL 权限）。这些功能位于「高危功能」开关之后，默认关闭。未开启时，相关工具会显示「未启用」并给出说明，不会崩溃。

4. 关于隐私问卷中「是否收集或传输个人信息」回答「否」的依据：
   应用无账号系统、无遥测、无分析 SDK、无崩溃上报，代码中不存在 telemetry/analytics/sentry/bugsnag 等依赖。
   应用包含的网络请求仅限五个明确的第三方端点：
   - api.github.com       检查更新（只读取版本号）
   - speed.cloudflare.com 网速测试（只收发测试数据）
   - api.ipify.org        查询用户自己的公网 IP 并显示给用户，开发者收不到任何数据
   - registry.npmmirror.com / www.gyan.dev  下载 FFmpeg 引擎
   开发者不运营任何服务器，因此不存在「把数据传给开发者」的路径。

5. 关于「用户能否相互交流」回答「否」：应用无账号、无聊天、无分享、无评论功能。

6. 应用内不包含自更新机制。商店版本通过 Microsoft Store 更新，应用内的「检查更新」功能在商店版中会被禁用。

7. 应用为免费应用，无内购、无广告 SDK。

8. 如果审核中遇到任何问题，可通过以下方式联系：
   https://github.com/xiaohetaoo/hehe-toolbox/issues
【认证说明结束】

受限功能
  留空（不要勾选任何受限功能声明）

============================================================
【全部填完后】
============================================================

1. 逐节确认状态：
   属性 / 年龄分级 / 包 / Store 一览 / 提交选项 —— 是否都是「完成」

2. 如果有任何一节还是「未启动」或显示红色提示，说明原因。

3. 报告完毕后**停在这里，不要点「提交认证」**。

4. 用这个格式总结：

   已完成：
     ✓ 属性
     ✓ 年龄分级
     ✓ 包（0.10.2 / x64 / 已验证）
     ✓ Store 一览（中文 + 英文，13 张截图）
     ✓ 提交选项

   待我确认：提交认证按钮已就位，等你确认后点击。

   遇到的问题：
     （列出来，没有就写"无"）

============================================================
【常见卡点速查】
============================================================

· 找不到"实用程序 + 工具"类别
  → 在地域/语言下拉里确认选的是中文。英文界面找 "Utilities & tools"。
  → 它在列表靠后的位置，需要滚动。

· 隐私策略只让填 URL，没让先选"是/否"
  → 直接填 URL 即可。

· 截图上传后顺序乱了
  → 大多数界面支持拖动排序或用上下箭头。把 01-home.png 排第一。

· 徽标上传报"尺寸不符"
  → 用 D:\zcode\hehe\store-assets\store-logo-300.png（已经是 300×300）。

· appx 上传报"包无效"或"证书不匹配"
  → 立刻停下，把完整错误信息复制给我。不要尝试重建包。

· 页面是中文但某些术语看不懂
  → 停下来问我，不要凭字面猜（比如"受众"、"可发现性"、"受限功能"）。

· 某个字段有红色星号但我不确定填什么
  → 停下来问，报出字段名和可选值。
```

（提示词结束）

---

## 使用说明

1. 把上面代码块里的内容**整段复制**给能操作浏览器的 AI
2. 它会自己去点、去填、去上传
3. **最后一步「提交认证」它不会点** —— 会停下来等你
4. 你检查一遍后自己点提交

## 为什么这么写

| 设计 | 原因 |
|---|---|
| 开头就是 7 条硬性规则 | AI 最容易犯的错是"顺手点了提交"和"自作主张改已完成的设置" |
| 每节后要求报告状态 | 卡住时能立刻知道卡在哪一节，而不是最后才发现 |
| 明确"遇到不确定就停" | 商店表单有大量动态字段，猜错要重来 |
| 隐私那个矛盾点单独解释 | 属性页选"是"、年龄分级选"否"，看起来矛盾，不解释的话 AI 很可能改成一致的 |
| 长文本直接给出 | 省得 AI 去 `docs/store-submission.md` 里找，也避免它自己改写文案 |
| 上传路径给绝对路径 | 文件选择框支持粘贴路径，比导航目录快 |
| 常见卡点速查 | 把可能遇到的 7 个坑提前写出来 |
