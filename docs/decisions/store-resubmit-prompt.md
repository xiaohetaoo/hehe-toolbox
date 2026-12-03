# 微软商店重新提交 · AI 操作提示词

> 交给能操作电脑的 AI 用。目标：把修复后的 0.10.4 版本重新提交到微软商店，通过认证。

---

## 复制以下全部内容给 AI

```
【任务】把「核核工具箱」重新提交到微软应用商店，通过认证。

项目路径：D:\zcode\hehe
产品名：核核工具箱
Product ID：9P3RBH6T8MXL
发布者显示名：小核桃
当前版本：0.10.3（需要升到 0.10.4）

════════════════════════════════════════
一、背景：上一次为什么被拒
════════════════════════════════════════

认证失败编号：10.1.1.11 Inaccurate Representation - Icon

审核报告里只有一个文件：核核工具箱_10.1.1.11_screenshot1.jpg
截图内容是一个灰色原子符号 —— 那是 electron-builder 自带的
SampleAppx.44x44.png 默认示例图，不是本应用的图标。

根因：
  assets/icon.ico 原来只有 16/32/48/64/128/256 六个尺寸
  → 缺少 MSIX 磁贴要求的 44/150/310
  → electron-builder 回退到它自带的示例图
  → 打进包的磁贴就是那个原子符号

这个问题**构建时完全不报错**，只有审核员看图才发现。

════════════════════════════════════════
二、已经修好了什么（不要重做）
════════════════════════════════════════

图标已换成：白色汉字「核」+ 蓝色渐变底 + HarmonyOS Sans SC Bold
底色 #3879FF → #1A60FF → #0B3FD9（前两个色值从原图标精确采样的）
圆角短边 20%，字高短边 67.2%（光学居中）

已落位：
  assets/icon.ico                7 尺寸
  assets/icon.png                256×256
  build/appx/                    15 个 MSIX 磁贴 ← electron-builder 读这里
  assets/AppxAssets/             完整尺寸集（备用）

构建工具的两个坑也已绕开（scripts/build-appx.js 自动处理）：
  坑1：x64 版 makepri.exe 缺依赖，报 0x8007007e 却谎称"manifest 无效"
  坑2：makepri.exe 从 D: 盘运行会被拒绝（0x80070005），必须放 %LOCALAPPDATA%

三个现成脚本：
  npm run build:appx    构建 appx（自动绕开上面两个坑）
  npm run verify:appx   校验包内图标（5 项）
  npm run check:store   商店认证预检（8 项）

════════════════════════════════════════
三、你要做的步骤
════════════════════════════════════════

【第 1 步】升版本号到 0.10.4

为什么必须升：同版本号重复提交有时会被拒，而且版本号不变
Partner Center 可能认为包没变。

    在 D:\zcode\hehe 执行：
    npm run version:bump

    它会输出新版本号，并且**只改 package.json 一处**。
    脚本自己在最后一行会提醒「别忘了同时写 release-notes」。
    你还要手动补两处：
      ① package-lock.json 的 version 与 packages[""].version
      ② docs/release-notes/v<新版本>.md 必须存在且非空

    验证：
    npm run version:check
    必须通过。不通过就先修，不要往下走。
    （这个校验会明确告诉你缺哪一处 —— 见 V1~V5 各项）

【第 2 步】写发行说明

创建 docs/release-notes/v0.10.4.md，内容说明这次修了什么：

    # v0.10.4

    ## 修复
    - 修复商店认证问题 10.1.1.11：磁贴图标此前使用了默认示例图
    - 全部磁贴图标已替换为自有设计（汉字「核」+ 蓝色渐变）
    - 补齐 MSIX 要求的 44×44 / 150×150 / 310×310 等尺寸

【第 3 步】构建 appx

    cd D:\zcode\hehe
    npm run build:appx

    预期：生成 dist\核核工具箱 0.10.4.appx（约 167 MB）
    如果报 makepri 相关错误，检查：
      - 是否用了 npm run build:appx（而不是直接 npx electron-builder）
      - %LOCALAPPDATA%\hehe-win-kits 是否存在

【第 4 步】两项校验（都必须过）

    npm run verify:appx      # 5 项图标检查
    npm run check:store      # 8 项认证预检

    两个都必须显示「全部通过 / 失败 0 项」。
    有任何失败就停下报告，不要提交。

【第 5 步】提交到 Partner Center

    1. 打开 https://partner.microsoft.com/dashboard
    2. 用发布者账号登录（发布者：小核桃）
    3. 找到「核核工具箱」，Product ID = 9P3RBH6T8MXL
    4. 进入「提交」→ 创建新提交
    5. 上传 dist\核核工具箱 0.10.4.appx
    6. 确认以下信息没变：
         identityName: 0E3B96CF.609877AA4824A
         publisher:    CN=0E67E93B-4CC4-43FA-B144-173855F4BBFC
    7. 检查「隐私政策 URL」**必须已填且可公开访问**
       （这是本地查不到的，只能在这里确认）
    8. 检查商店页截图是应用的真实截图，不是效果图
    9. 在「给认证团队的说明」里贴下面这段（英文）：

    Fixed certification issue 10.1.1.11 Inaccurate Representation - Icon.

    The previous package contained the default Electron sample tile icons
    because the icon set did not include the 44x44 / 150x150 / 310x310 sizes
    required by MSIX. electron-builder fell back to its bundled SampleAppx.

    We have replaced all tile assets with our own artwork (a Chinese
    character on a blue gradient, matching the publisher name), verified
    the generated AppxManifest references only our own files, and added
    an automated check to prevent this from recurring.

    10. 提交，等待认证（通常 1-3 个工作日）

════════════════════════════════════════
四、绝对不要做的事
════════════════════════════════════════

× 不要重新生成图标 —— 已经做好了，并且 verify:appx 验证过
× 不要改 build/appx/ 里的 15 个 PNG
× 不要用 PowerShell 的 Expand-Archive 或 .NET ZipFile 去解 appx 检查
  —— 中文文件名会显示成 %E6%A0%B8... 的 URL 编码，看起来像"主程序缺失"，
     那是解压工具的显示问题，不是包的问题。
     要检查就用 `npm run check:store`（它用的是官方 makeappx）
× 不要为了"通过检查"而改 check:store 的判据 —— 那是自欺
× 不要跳过第 1 步的 version:check
× 不要动工作区里其他人正在改的文件（见下）

════════════════════════════════════════
五、工作区注意事项
════════════════════════════════════════

这个仓库有另一方（另一个 AI）在同时改代码，工作区里有 70 个
未提交的文件（ipc/、js/、lib/ 下）。

你只碰这些：
  package.json
  package-lock.json
  docs/release-notes/v0.10.4.md（新建）
  dist/*.appx（构建产物）

其余一律不要动。

════════════════════════════════════════
六、失败时的排查顺序
════════════════════════════════════════

构建失败：
  1. 确认用的是 npm run build:appx
  2. 检查 %LOCALAPPDATA%\hehe-win-kits 有没有 18 个文件
  3. 看错误码：
     0x8007007e = 用错了 x64 版（脚本应该已经避开）
     0x80070005 = kit 放在了 D: 盘（脚本应该已经避开）

校验失败：
  verify:appx 报「含 SampleAppx.*」→ build/appx/ 里的图标没被读到，
    检查文件名是否与 SampleAppx 的命名对应（StoreLogo.png 等）
  check:store 报「主程序缺失」→ 先确认不是用错工具解包（见第四条）

认证再次失败：
  下载新的 cert report ZIP，看这里面有几个文件。
  如果还是 10.1.1.11，说明图标仍被判定为"不能唯一代表产品"，
  需要换设计（汉字方案也可能被认为不够独特，那时要重做视觉）。

════════════════════════════════════════
七、完成标准
════════════════════════════════════════

□ npm run version:check 通过
□ npm run build:appx 生成 0.10.4 的 appx
□ npm run verify:appx 全部通过
□ npm run check:store 失败 0 项
□ Partner Center 显示「已提交，正在认证」
□ 隐私政策 URL 已确认填写

全部达成才算完成。每一步都要实际验证，不要假设成功。
```

---

## 附：为什么这份提示词这样写

| 设计 | 原因 |
|---|---|
| 明确「不要重做图标」 | 图标已做好并验证，重做会浪费几小时且可能更差 |
| 反复强调 URL 编码陷阱 | 我自己踩过，会让人误判成“主程序缺失” |
| 写出错误码对照表 | `0x8007007e` 会被误报成“manifest 无效”，不写清楚会查错方向 |
| 禁止改 `check:store` 判据 | 防止为了让检查通过而自欺 |
| 标出「只碰这 4 类文件」 | 有另一方在同一工作区改代码，冲突代价高 |
| 失败排查给出「再失败怎么办」 | 认证可能二次失败，要告知下一步而非无限循环 |
