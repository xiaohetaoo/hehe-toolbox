# 给 AI 的任务：给「核核工具箱」补 16:9 主视觉图（唯一待补项）

> 生成于 2026-12-08 · **已按用户 2026-12-08 22:40 的纠正重写**
>
> 上一版提示词有四处在事实上是错的，按它操作会造成实际损失。
> 这一版只保留经实测确认的内容。

---

## ⛔ 先看：上一版的四个错误（重要）

### 错误 1：认错了正在认证的对象

**上一版说**：「当前提交是 Submission 2、正在预处理、需要先取消」。

**事实**（用户核实）：

- Submission 2 **今天已经发布**
- 现在认证中的是 **Submission 3**，内容是 **0.10.5 程序包**
- 它修的正是**商店版 0.10.4 里 200 个 IPC 通道全被拒、装完就用不了**的致命 bug

**按上一版操作（取消认证）= 把这个紧急修复打回去重来。**

### 错误 2：诊断方向对，但归因错了

**上一版说**：「声明支持的语言里没有中文」→ 所以去加商店列表语言。

**事实**（用户核实 + 解包实测）：

```
商店列表的语言：早就加了，状态「完成」
SupportedLanguages 这个字段：跟的是**包内清单的资源语言声明**，不是商店列表
```

解包读 `AppxManifest.xml` 实测：

```xml
<Resources>
  <Resource Language="en-US" />
</Resources>
```

**只有 en-US 一条。** 所以无论商店列表加多少语言，这个字段都不会变 ——
用户实测：提交发布后它仍然只报「英语（美国）」。

### 错误 3：「字段全空」已经过时

**上一版列出**：截图 Caption 全空、产品功能 0 项、许可条款空、简短描述空。

**事实**：这些在今天下午那轮已经**全部填完并随 Submission 2 发布生效**。
用户在中文一览页逐项目视确认：

- 产品功能 6 条 ✓
- 许可条款 ✓
- 关键字 7 个 ✓
- 版权 ✓
- Caption 抽查三条在 ✓

### 错误 4：「只改列表不改包」与「必须改包」直接冲突

**上一版第六节说**：这次不动程序包，理由是认证快、风险低。
**同文又要**：修正语言声明。

**但修正语言声明唯一路径是在清单里加 `zh-Hans`，那就必须出新包、新版本号、新提交。**

两个要求不可能同时满足。**这是上一版最硬的矛盾。**

---

## 一、现在真正还空着、也确实该补的：16:9 主视觉图

### 现状

| 项 | 状态 |
|---|---|
| 「Windows 和 Xbox 图像」那一格 | **空占位** |
| 素材 `store-assets/trailer/super-hero-1920x1080.png` | ✓ 已在仓库，625 KB，规格对得上 |
| 现在能不能操作 | ❌ **不能** —— Submission 3 在认证，列表页字段全部禁用、保存按钮灰的 |

### 为什么该补

微软文档：

> This image is required for games for proper display if your listing
> includes video trailers.
>
> When using trailers, you must also provide a 1920 x 1080 pixel image (16:9)
> in the Promotional images section in order for your trailer to display.

即使现在没有预告片，这个位置空着也是商店页的短板 —— 它是页头的主视觉。

### 什么时候能做

**等 Submission 3 认证完成并发布后。** 不要取消它。

---

## 二、待办清单（按优先级，含前置条件）

### P0：等 Submission 3 发布并验证 IPC bug 已修

**这是当前最要紧的事，其他都排在它后面。**

发布后按这个清单验收：

1. 在**已安装旧版**（0.10.4）的机器上，从「库」里检查更新
2. 更新到 0.10.5
3. 打开应用 → **设置 → 关于**
4. **期望**：正常显示版本号，不再出现「读取版本信息失败：拒绝非应用页面调用桌面功能」
5. 随便打开几个工具页，确认都能正常工作

如果仍报那个错：
- 先确认商店是否真的更新到 0.10.5（不是还在推 0.10.4）
- 再核对包内 `lib/window-security.js` 是否是新版（可从 appx 解出比对）

### P1：补 16:9 主视觉图（等 Submission 3 发布后）

**前置**：Submission 3 发布完成，列表页可编辑。

**操作**：

1. Partner Center → 核核工具箱 → **开始更新**
2. **商店列表** → 找到 **「Windows 和 Xbox 图像」** / 「Promotional images」
3. 上传 `store-assets/trailer/super-hero-1920x1080.png`（1920×1080 PNG）
4. **这次只改这一项**，不动程序包
5. 审阅并提交

**只改列表不改包 → 认证较快，不会重跑 WACK。**

### P2：修改语言声明（必须出新包，单独安排一轮）

**前置**：明确接受「要出新版本号」。

**这是唯一能让 `SupportedLanguages` 出现中文的路径。**

#### 技术事实（实测确认）

```
SupportedLanguages 字段  ←  跟 AppxManifest.xml 的 <Resources> 声明
                        ✗  不跟商店列表的语言设置
```

当前包内：

```xml
<Resources>
  <Resource Language="en-US" />
</Resources>
```

#### 改法（两条路，需先试验证）

**路线 A：给 electron-builder 配置语言**

`package.json` 的 `build.appx` 目前没有 `languages` 字段
（现有键：applicationId / identityName / publisher / publisherDisplayName /
capabilities / minVersion / maxVersionTested）。

可能需要在 `build.appx` 里加：

```json
"languages": ["en-US", "zh-Hans"]
```

**⚠️ 这条未经验证。** `app-builder-lib` 对 appx 的 `languages` 支持情况
需要先实测：改完 `npm run build:appx`，解包检查 `<Resources>` 是否变成两条。

**路线 B：直接改 manifest 模板**

如果路线 A 无效，改用 `build/appx/AppxManifest.xml` 模板（如果存在）
或在 `build-appx.js` 里后处理生成的 manifest，插入 `<Resource Language="zh-Hans" />`。

**注意**：`build/appx/` 目录现在只有图标，manifest 是 electron-builder 生成的。
需要确认是否有模板机制。

#### 验证方式

改完打包后：

```bash
# 解包检查 Resources
node -e "
const fs=require('fs'),os=require('os'),path=require('path');
const {execFileSync}=require('child_process');
const TMP=path.join(os.tmpdir(),'chk');
fs.rmSync(TMP,{recursive:true,force:true});fs.mkdirSync(TMP,{recursive:true});
const appx=fs.readdirSync('dist').find(f=>f.endsWith('.appx'));
const c=path.join(os.homedir(),'AppData','Local','electron-builder','Cache','winCodeSign');
const hits=[];(function w(d){let e;try{e=fs.readdirSync(d,{withFileTypes:true})}catch(x){return}
for(const f of e){const p=path.join(d,f.name);if(f.isDirectory())w(p);else if(f.name.toLowerCase()==='makeappx.exe')hits.push(p)}})(c);
const mk=hits.sort((a,b)=>(a.includes('ia32')?-1:1)-(b.includes('ia32')?-1:1))[0];
execFileSync(mk,['unpack','/p',path.join('dist',appx),'/d',TMP,'/o'],{windowsHide:true});
const xml=fs.readFileSync(path.join(TMP,'AppxManifest.xml'),'utf8');
console.log(/<Resources>[\s\S]*?<\/Resources>/.exec(xml)[0]);
fs.rmSync(TMP,{recursive:true,force:true});
"
```

期望看到两条 `<Resource>`（en-US 与 zh-Hans）。

然后上传新包，等发布后再查 API：

```bash
curl -s "https://storeedgefd.dsx.mp.microsoft.com/v9.0/products/9P3RBH6T8MXL?market=CN&locale=zh-CN&deviceFamily=Windows.Desktop" | grep -o '"SupportedLanguages":[^]]*]'
```

### P3：宣传片（可选，随包一起）

素材已入库：

```
store-assets/trailer/trailer-no-bgm.mp4       7.87 MB  1920×1080 / 30.0s
store-assets/trailer/thumbnail-1920x1080.png  0.31 MB
store-assets/trailer/super-hero-1920x1080.png 0.61 MB  ← P1 也要它
```

**上传顺序**：先传主视觉（P1），再传预告片。

---

## 三、文案修正

### 简短描述：用 112，不是 111

**上一版写错了**：给的是「111 个常用小工具」。

**事实**：

- 线上已发布的**正文**首句实测是 **112**：
  `核核工具箱把 112 个常用小工具收进一个窗口，全部本地运行，不联网也能用。`
- 线上已发布的**简短描述**也是 112
- 仓库里 `docs/decisions/store-listing-copy.md` 与
  `store-listing-fill-prompt.md` 全部是 112

**只有 `store-add-chinese-lang-prompt.md` 里写成了 111** —— 那是我的笔误。
照抄会造成前后数字不一致。

**正确的简短描述**：

```
112 个常用小工具收进一个窗口，全部本地运行，不联网也能用
```

### 关于「1~24 小时生效、2~4 周排名改善」要打折

**上一版这句话过于乐观，需要修正。**

按用户掌握的实际数据，搜索排序的权重里：

| 因素 | 我们的情况 | 权重 |
|---|---|---|
| 评分 / 评价数 | **0 / 0** | 高 |
| 上架天数 | **1~2 天** | 高 |
| 标题关键词 | 「核核工具箱」5 字，不含「工具/效率/助手」等通用词 | 中 |
| 语言声明 | 目前只有 en-US | 中低 |

实测排名数据（2026-12-08，搜「核核工具箱」约第 16 位），前面有四个
**同样是 0 评分**的应用（GIF工具箱、蒸汽工具箱、太极工具箱、Autobox工具箱）
—— 它们靠「上架时长」和「标题含工具箱」在前。

**结论**：改语言声明只是相关性因素之一，**不太可能把第 16 位直接推到前面**。
不要把它当翻盘手段。

真正能改善排名的（按有效度）：

1. **拿到评分**（0 评分是最大劣势，只能靠真实用户）
2. **等冷启动期过去**（2~4 周）
3. 考虑标题加关键词（用户 2026-12-08 决定不改，保留品牌一致性）
4. 语言声明（本次要修的）

---

## 四、⚠️ 操作红线

1. **不要取消任何正在进行的认证** —— 特别是 Submission 3，
   它修的是「装完就用不了」的致命 bug
2. **列表页字段禁用时不要试图绕过** —— 那是认证占用的正常保护
3. **改包必须出新版本号**，不能覆盖同版本号
4. **一次只改一件事**：改列表就不动包，改包就不动列表
5. **提交前先 `git status` 看全貌** —— 这个项目有多个 AI 在改，
   半提交会造成「已提交代码引用未提交文件」

---

## 五、当前完整状态（2026-12-08 22:40 核实）

| 项 | 值 |
|---|---|
| Store ID | `9P3RBH6T8MXL` |
| 商店显示名 | 核核工具箱 |
| 当前线上版本 | 0.10.4（带 IPC bug） |
| **Submission 2** | **已发布**（商店列表优化：描述/功能/许可/关键字/版权/Caption） |
| **Submission 3** | **认证中**（0.10.5 程序包，修 IPC bug） |
| 商店列表语言 | 已加中文，状态「完成」 |
| **包内 Resource 语言** | **只有 en-US** ← P2 要修 |
| SupportedLanguages | `["英语(美国)"]`（跟包内，不跟列表） |
| 16:9 主视觉 | **空** ← P1 要补 |
| 截图 Caption | ✓ 已填（随 Submission 2 生效） |
| 产品功能 | ✓ 6 条已填 |
| 许可条款 | ✓ 已填 |
| 关键字 | ✓ 7 个 |
| 版权 | ✓ |
| 评分 | 0 / 0 人 |
| 发布日期 | 2026-12-07 |

---

## 六、一句话总结

> **现在只有两件事要做，且有严格顺序：**
> ① 等 Submission 3 认证完、发布、验证 IPC bug 已修 —— **绝对不能取消它**；
> ② 发布后补 16:9 主视觉图（只改列表，不动包）。
>
> 语言声明是第三件事，必须出新包，单独安排一轮，
> 且不要指望它能翻身排名 —— 0 评分和上架天数的权重更靠前。
