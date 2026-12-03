# 商店认证失败 10.1.1.11 —— 图标问题交接

> 生成于 2026-12-03 · 项目 `D:\zcode\hehe` · 当前版本 0.10.3

## 一、失败原因（已确诊）

微软商店认证报告文件名：`核核工具箱_10.1.1.11_screenshot1.jpg`
政策编号 **10.1.1.11 Inaccurate Representation - Icon**。

报告里的截图是**一个灰色原子符号（294×294）**，不是项目自己的蓝色六边形图标。

### 根因链

```
assets/icon.ico 只有 16/32/48/64/128/256 六个尺寸
        ↓
缺少 MSIX 磁贴要求的 44 / 150 / 310 等尺寸
        ↓
electron-builder 回退到自带的示例图
        ↓
node_modules/app-builder-lib/templates/appx/appxAssets/SampleAppx.44x44.png  ← 那个原子符号
        ↓
打包进 MSIX 的磁贴图标是示例图 → 认证失败
```

**证据**：`node_modules/app-builder-lib/out/targets/AppxTarget.js` 里

```js
const vendorAssetsForDefaultAssets = {
  "StoreLogo.png": "SampleAppx.50x50.png",
  "Square150x150Logo.png": "SampleAppx.150x150.png",
  "Square44x44Logo.png": "SampleAppx.44x44.png",
  "Wide310x150Logo.png": "SampleAppx.310x150.png",
};
```

只要 `build/appx/` 里没有同名文件，就用这些示例图。

### 政策还有第二层要求

原文（[Microsoft Store Policies](https://learn.microsoft.com/en-us/windows/apps/publish/store-policies)）：

> tile icons must uniquely represent the product so users don't confuse one product for another

一位微软审核员补充过：**即使图标是你自己画的，只要看起来像商店里已有应用的图标，仍然会失败。**

所以不只是"补齐尺寸"，图标本身也要换 —— 原来的「空心六边形 + 中心点」是科技类应用的通用符号。

## 二、图标已更换（方案 D）

### 视觉规格

| 项 | 值 |
|---|---|
| 图形 | 白色汉字「核」 |
| 字体 | HarmonyOS Sans SC Bold（`C:\Windows\Fonts\HarmonyOS_Sans_SC_Bold.ttf`） |
| 底色 | `#3879FF → #1A60FF → #0B3FD9` 竖向渐变 |
| 圆角 | 短边 20% |
| 字高 | 短边 67.2%（光学居中） |

前两个色值是从**原 `assets/icon.png` 精确采样**出来的（PNG 解码后统计占比最高的蓝色），所以新图标与原视觉是同一个蓝。

### 已生成并落位的文件

```
assets/icon.ico                    87.5 KB  7 个尺寸 (16/24/32/48/64/128/256)
assets/icon.png                    57.8 KB  256×256
assets/icon32.png                           32×32
assets/icon.ico.bak                         原图标备份
assets/icon.png.bak                         原图标备份
build/appx/                        15 个文件  MSIX 磁贴（关键！）
assets/AppxAssets/                 20 个文件  完整尺寸集 + 说明.md
```

`build/appx/` 里的 15 个文件（electron-builder 从这个目录读自定义磁贴）：

```
StoreLogo.png                     50×50
Square44x44Logo.png               44×44
Square44x44Logo.scale-200.png     88×88
Square44x44Logo.scale-400.png     176×176
Square150x150Logo.png             150×150
Square150x150Logo.scale-200.png   300×300
Square150x150Logo.scale-400.png   600×600
Square310x310Logo.png             310×310
Square310x310Logo.scale-200.png   620×620
Wide310x150Logo.png               310×150
Wide310x150Logo.scale-200.png     620×300
SmallTile.png                     71×71
LargeTile.png                     310×310
LockScreenLogo.png                24×24
SplashScreen.png                  620×300
```

### 已验证有效

构建过一次 appx（虽然最后一步失败），中间产物证明图标已正确替换：

```
dist/__appx-x64/appx/assets/   15 个文件，全是新图标，无 SampleAppx.*
dist/__appx-x64/AppxManifest.xml:
  <Logo>assets\StoreLogo.png</Logo>
  Square150x150Logo="assets\Square150x150Logo.png"
  Square44x44Logo="assets\Square44x44Logo.png"
```

打开 `Square44x44Logo.png` 确认是「核」字（不是原子符号）。

### 重新生成的方法

```
node tools/gen-icons.js     # 用 Electron 渲染 26 个尺寸到 .tmp-icon/
node tools/pack-icons.js    # 打 .ico + 整理 AppxAssets
```

**为什么用 Electron 渲染**：本机没有 magick / inkscape / rsvg，也没装 sharp / canvas。
Electron 自带 Chromium，是唯一能同时「渲染 SVG」+「用系统已装字体」+「精确截指定尺寸」的路径。
每个尺寸**单独渲染**（不是缩放），所以小尺寸不糊。

## 三、makepri 问题已解决（两个独立的坑）

构建 appx 曾经在最后一步失败。查下来是**两个互不相干的原因叠在一起**。

### 坑 1：x64 版 makepri.exe 缺依赖

```
error PRI191: 0x8007007e (ERROR_MOD_NOT_FOUND)
      "Appx manifest not found or is invalid"
```

**它会把自己「找不到依赖模块」误报成「manifest 无效」** —— 很容易让人
去查 manifest 语法，白费时间。

实测同一份 manifest、同一组参数：

| 版本 | 结果 |
|---|---|
| ia32 | ✅ `Successfully Completed`，生成 1544 字节 |
| x64 | ❌ `0x8007007e` |

所以必须用 **ia32 版**。

### 坑 2：makepri.exe 从 D: 盘运行会被拒绝

```
0x80070005 (ERROR_ACCESS_DENIED)
```

同一份二进制（**SHA256 相同**），不同位置：

| 位置 | 结果 |
|---|---|
| `%LOCALAPPDATA%\...\ia32\makepri.exe` | ✅ 成功 |
| `%LOCALAPPDATA%\hehe-win-kits\makepri.exe` | ✅ 成功 |
| `%TEMP%\hehe-kit\makepri.exe` | ✅ 成功 |
| `D:\zcode\hehe\build\win-kits\makepri.exe` | ❌ 拒绝访问 |
| `D:\zcode\hehe\.tmp-kit\makepri.exe` | ❌ 拒绝访问 |

**把 kit 放项目目录里没用，必须放系统盘的用户目录。**

### 解法

electron-builder 支持环境变量 `ELECTRON_BUILDER_WINDOWS_KITS_PATH`
（见 `app-builder-lib/out/toolsets/windows.js` 的 `getWindowsKitsBundle`）：
设了就从这个目录取 makepri / makeappx / signtool。

已做成脚本，自动完成两件事：

```bash
npm run build:appx      # 构建（自动准备 kit + 设环境变量）
npm run verify:appx     # 校验包内图标
```

脚本 `scripts/build-appx.js` 做的是：
1. 从 electron-builder 的 winCodeSign 缓存找 **ia32** 版工具
2. 复制到 `%LOCALAPPDATA%\hehe-win-kits`（系统盘，避开 D: 盘限制）
3. 设 `ELECTRON_BUILDER_WINDOWS_KITS_PATH` 后调用 electron-builder

`scripts/verify-appx-icons.js` 校验 5 项：
1. 无 `SampleAppx.*` 默认图 ← **认证失败的直接原因**
2. MSIX 必需的四个尺寸都在（50/44/150/310×150）
3. Manifest 里的图标引用都真实存在
4. Identity 与 package.json 一致
5. `resources.pri` 存在

### 已验证结果

```
核核工具箱 0.10.3.appx   166.76 MB

【1】默认示例图检查     ✓ 无 SampleAppx.*（15 个图标）
【2】MSIX 必需尺寸       ✓ 50/44/150/310×150 全部正确
【3】Manifest 图标引用   ✓ 5 处全部有效
【4】Identity 一致性     ✓ Name/Publisher/Version 全对
【5】resources.pri       ✓ 3 个都在
✓ 全部通过 —— 这个包可以提交商店
```

## 四、提交时要注意

### 工作区里有另一方的改动

```
git status 显示 38 个文件被改（ipc/seven-zip.js、js/app.js、lib/net-parse.js 等）
这些是另一个 AI 的工作，不要在提交图标时带上它们
```

图标相关的文件只有：

```
assets/icon.ico          修改
assets/icon.png          修改
assets/icon32.png        修改
assets/icon.ico.bak      新增（备份）
assets/icon.png.bak      新增（备份）
assets/AppxAssets/       新增
build/appx/              新增
tools/gen-icons.js       新增
tools/pack-icons.js      新增
```

### 提交前建议先验证

```
npm run lint          # 应 0
npm test              # 应全绿（但注意另一方改动可能让它红）
npx electron-builder --win appx   # 验证图标进包（makepri 那步可能仍失败）
```

## 五、重新提交商店的流程

1. 解决 makepri（或直接用现成的 `dist/*.appx` 若已能生成）
2. 在 Partner Center 更新提交，附上说明：
   ```
   Fixed certification issue 10.1.1.11 Inaccurate Representation - Icon.
   Previous package used the default Electron sample tile icons because
   the icon set lacked the 44x44 / 150x150 / 310x310 sizes required by MSIX.
   We have replaced all tile assets with our own artwork and verified the
   generated AppxManifest references only our files.
   ```
3. 附上新的截图（磁贴效果）会加分

## 六、遗留问题

**16px 下汉字会糊**（能辨形状、但认不清字）。Windows 应用列表用 44px、
任务栏用 32px，这两个尺寸清楚。若以后觉得 16px 难看，可单独做一个简化版。

**`assets/AppxAssets/` 与 `build/appx/` 有重复**。前者是完整尺寸集（20 个文件，
含说明.md），后者是 electron-builder 实际读取的目录（15 个）。
保留两者是为了：以后换打包方式时不必重新生成。
