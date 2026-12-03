# 商店认证失败 10.1.1.11 —— 已修复，可以重新提交

> 2026-12-03 · 版本 0.10.3 · 产品 ID `9P3RBH6T8MXL`

## 一、结论

**认证报告只列了一项问题**：`10.1.1.11 Inaccurate Representation - Icon`。
报告 ZIP 里只有一个文件 —— 那张灰色原子符号截图，没有别的。

**已修复并验证**：

```
npm run check:store     失败 0 项 / 警告 0 项
npm run verify:appx     全部通过

核核工具箱 0.10.3.appx  166.76 MB
```

## 二、根因（完整链条）

```
assets/icon.ico 只有 16/32/48/64/128/256
        ↓
缺少 MSIX 磁贴要求的 44 / 150 / 310
        ↓
electron-builder 回退到自带的示例图
        ↓
node_modules/app-builder-lib/templates/appx/appxAssets/SampleAppx.44x44.png
        ↓
打进包的磁贴就是那个灰色原子符号
        ↓
审核员看到「图标与本应用无关」→ 10.1.1.11
```

证据在 `app-builder-lib/out/targets/AppxTarget.js`：

```js
const vendorAssetsForDefaultAssets = {
  "StoreLogo.png": "SampleAppx.50x50.png",
  "Square150x150Logo.png": "SampleAppx.150x150.png",
  "Square44x44Logo.png": "SampleAppx.44x44.png",
  "Wide310x150Logo.png": "SampleAppx.310x150.png",
};
```

`build/appx/` 里没有同名文件，就用这些示例图。

### 政策还有第二层要求

> tile icons must uniquely represent the product so users don't confuse
> one product for another

一位微软审核员补充过：**即使图标是你自己画的，只要看起来像商店里已有的应用，仍然会失败。**
所以图标本身也换掉了 —— 原来的「空心六边形 + 中心点」是科技类应用的通用符号。

## 三、新图标

| 项 | 值 |
|---|---|
| 图形 | 白色汉字「核」 |
| 字体 | HarmonyOS Sans SC Bold |
| 底色 | `#3879FF → #1A60FF → #0B3FD9` 竖向渐变 |
| 圆角 | 短边 20% |
| 字高 | 短边 67.2%（光学居中） |

前两个蓝色是从原 `assets/icon.png` **精确采样**出来的（PNG 解码后统计占比最高的颜色），
所以新图标与原视觉是同一个蓝。

**26 个尺寸全部单独渲染**，不是缩放。渲染用 Electron（本机没有 magick / inkscape /
sharp / canvas，Electron 是唯一能同时「渲染 SVG」+「用系统已装字体」+「精确截指定尺寸」的路径）。

落位：

```
assets/icon.ico        7 尺寸 (16/24/32/48/64/128/256)
assets/icon.png        256×256
build/appx/            15 个 MSIX 磁贴     ← electron-builder 读这里
assets/AppxAssets/     完整尺寸集（备用）
```

## 四、构建工具的两个坑（已绕开）

### 坑 1：x64 版 makepri.exe 缺依赖

```
error PRI191: 0x8007007e (ERROR_MOD_NOT_FOUND)
      "Appx manifest not found or is invalid"
```

**它把自己「找不到依赖模块」误报成「manifest 无效」** —— 会让人去查 manifest 语法，白费时间。

同一份 manifest、同一组参数实测：

| 版本 | 结果 |
|---|---|
| ia32 | ✅ `Successfully Completed` |
| x64 | ❌ `0x8007007e` 必失败 |

### 坑 2：makepri.exe 从 D: 盘运行会被拒绝

```
0x80070005 (ERROR_ACCESS_DENIED)
```

同一份二进制（SHA256 相同）：

| 位置 | 结果 |
|---|---|
| `%LOCALAPPDATA%\...\ia32\` | ✅ |
| `%LOCALAPPDATA%\hehe-win-kits\` | ✅ |
| `%TEMP%\hehe-kit\` | ✅ |
| `D:\zcode\hehe\build\win-kits\` | ❌ 拒绝访问 |
| `D:\zcode\hehe\.tmp-kit\` | ❌ 拒绝访问 |

**必须放系统盘的用户目录。**

### 解法

`scripts/build-appx.js` 自动：找 ia32 工具 → 复制到 `%LOCALAPPDATA%\hehe-win-kits`
→ 设 `ELECTRON_BUILDER_WINDOWS_KITS_PATH` → 构建。

```bash
npm run build:appx      # 构建（自动处理两个坑）
```

## 五、一个会误导人的检查陷阱（重要）

用 PowerShell 的 `Expand-Archive` 或 .NET 的 `ZipFile` 解 appx 时，
**中文文件名会显示成 URL 编码**：

```
%E6%A0%B8%E6%A0%B8%E5%B7%A5%E5%85%B7%E7%AE%B1.exe
```

看起来就像「Manifest 引用 `核核工具箱.exe`，但包里是编码名」——
很容易误判成「主程序缺失、应用无法启动」（我第一次就误判了）。

用官方 `makeappx unpack` 解出来确认：**文件名就是中文原名，完全正常。**

所以 `scripts/check-store-ready.js` **必须用 makeappx 解包**，
不能用通用 zip 工具，否则会虚构一个不存在的问题。

## 六、三个新脚本

```bash
npm run build:appx      # 构建 appx（自动绕开 makepri 的两个坑）
npm run verify:appx     # 校验包内图标（5 项）
npm run check:store     # 商店认证预检（8 项）
```

### check:store 检查什么

| # | 项目 | 对应政策 |
|---|---|---|
| 1 | 无 SampleAppx.* + 四个必需尺寸 | **10.1.1.11**（上次失败项） |
| 2 | 主程序与 app.asar 存在 | **10.3 可测试性** |
| 3 | Identity 与 package.json 一致 | — |
| 4 | 能力声明（runFullTrust 对 Electron 必需） | 10.6 |
| 5 | 产品名不含他人商标 | 10.1.1.1 |
| 6 | resources.pri 存在 | — |
| 7 | 无调试参数 | — |
| 8 | 截图数量 ≤ 10、尺寸 ≥ 1366×768 | 10.1.1.3 |

## 七、提交前仍需人工确认（本地查不到）

- **Partner Center 的「隐私政策 URL」已填且可公开访问**
  （仓库里有 `PRIVACY.md`，8.9 KB，但 URL 必须在后台填）
- 商店页截图是应用的真实截图，不是效果图
- 应用描述与实际功能相符

## 八、重新提交流程

```bash
# 1. 构建
npm run build:appx

# 2. 两项校验
npm run verify:appx
npm run check:store

# 3. 上传 dist/核核工具箱 0.10.3.appx 到 Partner Center
#    建议版本号改成 0.10.4（同版本号重提有时会被拒）
```

提交说明建议：

```
Fixed certification issue 10.1.1.11 Inaccurate Representation - Icon.

The previous package contained the default Electron sample tile icons
because the icon set did not include the 44x44 / 150x150 / 310x310 sizes
required by MSIX. electron-builder fell back to its bundled SampleAppx.*

We have replaced all tile assets with our own artwork (a Chinese character
"核" on a blue gradient, matching the publisher name 小核桃), verified the
generated AppxManifest references only our files, and added an automated
check to prevent this from recurring.
```

## 九、遗留

- **16px 下汉字会糊**（能辨形状、认不清字）。Windows 应用列表用 44px、
  任务栏用 32px，这两个尺寸清楚。若以后觉得难看，可单独做简化版。
- **WACK 需要管理员权限**，当前环境跑不了。已改用 `check:store` 做静态预检。
