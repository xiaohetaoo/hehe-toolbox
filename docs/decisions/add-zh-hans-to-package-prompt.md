# 给 AI 的任务：给「核核工具箱」的 MSIX 包加中文语言声明

> 生成于 2026-12-08 · 所有技术细节已在本机实测验证
> **这是改包的任务，必须出新版本、新提交**。不是改商店列表。

---

## 零、先理解为什么要改包（不要跳过这节）

### 现象

Microsoft Store 的「支持的语言」只显示 **英语（美国）**，而应用界面、描述、
截图全是中文。

### 上一版的错误归因（务必不要重犯）

上一版提示词说「商店列表没加中文，去加语言」—— **错的**。

实测结论：

| 事实 | 证据 |
|---|---|
| 商店列表语言**早就加了**，状态「完成」 | Partner Center 后台 |
| 加了也没用 | 提交发布后 `SupportedLanguages` 仍然只有英语 |
| **`SupportedLanguages` 跟的是包内 Manifest** | 解包读 AppxManifest.xml |

解包读到的实际内容：

```xml
<Resources>
  <Resource Language="en-US" />     ← 只有这一条
</Resources>
```

**所以修它的唯一路径是改包内 Manifest，出新版本。**
改商店列表多少次都不会变。

---

## 一、要改什么（一行配置）

### 文件：`package.json`

在 `build.appx` 里加一个 `languages` 字段：

```diff
  "build": {
    "appx": {
      "applicationId": "HeheToolbox",
      "identityName": "0E3B96CF.609877AA4824A",
      "publisher": "CN=0E67E93B-4CC4-43FA-B144-173855F4BBFC",
      "publisherDisplayName": "小核桃",
      "capabilities": ["runFullTrust"],
      "minVersion": "10.0.17763.0",
      "maxVersionTested": "10.0.22621.0",
+     "languages": ["zh-Hans", "en-US"]
    }
  }
```

### 为什么是 `zh-Hans` 而不是 `zh-CN`

两者都是合法的 BCP-47 标记，但：

| 标记 | 含义 | 适用 |
|---|---|---|
| **`zh-Hans`** | 中文·简体（文字系统） | ✅ **推荐**。微软 UWP/MSIX 文档里的标准写法 |
| `zh-CN` | 中文·中国（地区） | 也能用，但语义是「地区」不是「文字」 |

electron-builder 的生成函数会做 `replace(/_/g, "-")`，所以写 `zh_Hans` 也有，
但**建议直接用标准连字符形式**。

### 为什么 `zh-Hans` 放第一位

从 `AppXOptions.d.ts` 的原话：

> **The first entry (index 0) will be the default language.**
> Defaults to en-US if omitted.

放第一位 = 中文成为默认语言。这与产品实际情况一致（界面默认中文）。

如果想保守一点，用 `["en-US", "zh-Hans"]` —— 英语仍是默认，但中文也被声明支持。
**两种都能让「支持的语言」里出现中文**，区别只在于谁是默认。

---

## 二、这些结论是怎么验证的（可复核）

### ① 配置项名字

```bash
grep -n "readonly languages" node_modules/app-builder-lib/out/options/AppXOptions.d.ts
```

输出：
```
readonly languages?: Array<string> | string | null;
```

### ② 生成逻辑

`node_modules/app-builder-lib/out/targets/AppxTarget.js`：

```js
// 占位符填充（第 274-275 行）
case "resourceLanguages":
    return resourceLanguageTag(asArray(options.languages));

// 生成函数（第 353 行起）
function resourceLanguageTag(userLanguages) {
    if (userLanguages == null || userLanguages.length === 0) {
        userLanguages = [DEFAULT_RESOURCE_LANG];   // 默认 en-US
    }
    return userLanguages.map(it =>
        `<Resource Language="${it.trim().replace(/_/g, "-")}" />`).join("\n");
}
```

### ③ 模板占位符

`node_modules/app-builder-lib/templates/appx/appxmanifest.xml` 第 18-20 行：

```xml
<Resources>
  ${resourceLanguages}
</Resources>
```

### ④ 各配置值的预期输出（已模拟验证）

| 配置 | 生成的 XML |
|---|---|
| 不配（现状） | `<Resource Language="en-US" />` |
| `["zh-Hans"]` | `<Resource Language="zh-Hans" />` |
| `["zh-Hans","en-US"]` | `<Resource Language="zh-Hans" />`<br>`<Resource Language="en-US" />` |
| `["en-US","zh-Hans"]` | `<Resource Language="en-US" />`<br>`<Resource Language="zh-Hans" />` |

---

## 三、改完之后必须做的事

### 步骤 1：改 package.json

按第一节的 diff 加 `languages` 字段。

**只改这一处。** 不要顺手改别的（name、productName、版本号都由发版流程管）。

### 步骤 2：升版本号

改包**必须**升版本，否则商店会拒绝（「版本号未递增」）。

```bash
node scripts/version.js --next --write
```

然后同步 `package-lock.json`：

```bash
node -e "
const fs=require('fs');
const p=JSON.parse(fs.readFileSync('package.json','utf8'));
const l=JSON.parse(fs.readFileSync('package-lock.json','utf8'));
l.version=p.version;
if(l.packages && l.packages['']) l.packages[''].version=p.version;
fs.writeFileSync('package-lock.json',JSON.stringify(l,null,2)+'\n');
console.log('package-lock 已同步到 '+p.version);
"
```

### 步骤 3：写发行说明

新建 `docs/release-notes/v<新版本>.md`，**必须存在**（有测试检查这个）。

内容至少写清楚：

```markdown
# v0.10.6

## 修复：商店只显示「英语（美国）」

Microsoft Store 的「支持的语言」一直只显示英语，而应用界面和描述都是中文。

原因是 MSIX 包的 Manifest 里没有声明中文：

    <Resources>
      <Resource Language="en-US" />
    </Resources>

这个字段跟着**包**走，改商店列表不会变。

已在 package.json 的 build.appx 里加上：
    "languages": ["zh-Hans", "en-US"]

现在 Manifest 会生成两条资源声明，商店会正确显示支持中文。
```

### 步骤 4：构建三个产物

```bash
npm run release:build
```

这条命令会跑：
- `npm run dist`（portable exe + zip）
- `npm run build:appx`（商店包）
- `npm run verify:appx`（19 个图标 / 无 SampleAppx / Identity 一致）
- `npm run check:store`（8 项认证前置）
- `node scripts/check-dist-freshness.js`（包内代码必须与源码一致）

**必须全部通过才继续。**

### 步骤 5：验证 Manifest 里真的有中文（最关键）

```bash
node -e "
const fs=require('fs'),os=require('os'),path=require('path');
const {execFileSync}=require('child_process');
const TMP=path.join(os.tmpdir(),'hehe-lang-verify');
fs.rmSync(TMP,{recursive:true,force:true});fs.mkdirSync(TMP,{recursive:true});
const dist='dist';
const appx=fs.readdirSync(dist).find(f=>f.endsWith('.appx'));
const cache=path.join(os.homedir(),'AppData','Local','electron-builder','Cache','winCodeSign');
const hits=[];
(function walk(d){let e;try{e=fs.readdirSync(d,{withFileTypes:true})}catch(x){return}
for(const f of e){const p=path.join(d,f.name);if(f.isDirectory()){walk(p);continue}
if(f.name.toLowerCase()==='makeappx.exe')hits.push(p)}})(cache);
const mx=hits.sort((a,b)=>(a.includes('ia32')?-1:1)-(b.includes('ia32')?-1:1))[0];
execFileSync(mx,['unpack','/p',path.join(dist,appx),'/d',TMP,'/o'],{encoding:'utf8',timeout:240000,windowsHide:true});
const xml=fs.readFileSync(path.join(TMP,'AppxManifest.xml'),'utf8');
const res=/<Resources>([\s\S]*?)<\/Resources>/.exec(xml);
console.log('=== Resources 段 ===');
console.log(res?res[1].trim():'(未找到)');
console.log('');
console.log('含 zh-Hans: '+(xml.includes('zh-Hans')?'✓':'✗ 失败'));
fs.rmSync(TMP,{recursive:true,force:true});
"
```

**期望输出**：

```
=== Resources 段 ===
<Resource Language="zh-Hans" />
<Resource Language="en-US" />

含 zh-Hans: ✓
```

**如果输出里没有 `zh-Hans`，停下来，不要提交。** 说明配置没生效
（可能字段位置写错、或被其它配置覆盖）。

### 步骤 6：跑全量测试

```bash
npm test
```

约 9 分钟。全部通过才继续。

### 步骤 7：提交并推送

```bash
git add -A
git commit -m "feat(store): MSIX 包声明支持中文（zh-Hans）..."
git push origin main
```

等 CI 通过（约 8 分钟）。

### 步骤 8：打 tag 触发发版

```bash
git tag -a v<新版本> -m "v<新版本>"
git push origin v<新版本>
```

Release workflow 会自动构建（含 appx）并上传 artifact。

### 步骤 9：从 artifact 下载 appx 上传商店

GitHub → Actions → 最新 Release run → Artifacts → `appx-for-store`

下载解压得到 `核核工具箱 <版本>.appx`，上传到 Partner Center。

---

## 四、⚠️ 上传商店前的两个硬条件

### 条件 1：不能有正在认证的提交

**2026-12-08 的真实教训**：上一版提示词把「正在认证的是 Submission 2」当成事实，
建议「先取消认证」。而实际 Submission 2 已发布，认证中的是 **Submission 3**
（内容是 0.10.5 程序包，修的正是「装完就用不了」的致命 IPC bug）。

**取消认证 = 把紧急修复打回去重来。**

**所以**：

1. 先去 Partner Center 后台看**当前是哪个 Submission、状态是什么**
2. 如果是「预处理」或「认证」，**等它完成**
3. **绝对不要为了让路径通而取消认证** —— 必须先问用户

**API 看不到正在认证的提交**，只能读已发布版本。不要根据 API 推断。

### 条件 2：确认商店列表字段可编辑

如果列表页字段全部禁用、保存按钮是灰的，说明有提交在跑，同样要等。

---

## 五、这次改动的边界（不要越界）

### 只改这些

| 文件 | 改动 |
|---|---|
| `package.json` | `build.appx.languages` 字段 + 版本号 |
| `package-lock.json` | 版本号同步 |
| `docs/release-notes/v<新版本>.md` | 新建 |

### 不要改这些

| 项 | 原因 |
|---|---|
| `productName` / 应用名 | 用户已决定保留「核核工具箱」 |
| `identityName` | 改了会被商店当成另一个应用 |
| `publisher` | 改了签名对不上 |
| 图标 | 与商店已通过的版本必须一致 |
| 商店列表内容 | 那是另一个流程，且现在可能只读 |
| 其它任何代码 | 这次的目标只有一个：让包声明支持中文 |

**如果发现别的问题，报告给用户，不要顺手修。**
一次改动只做一件事，出问题好定位。

---

## 六、预期效果与不要期待什么

### 会变好的

| 项 | 说明 |
|---|---|
| 商店「支持的语言」 | 会显示中文（这是确定会变的） |
| 中文用户的信任感 | 看到「支持中文」比看到「只支持英语」合理 |
| 系统的语言判定 | MSIX 安装时按用户语言选资源 |

### 不一定会变好的（诚实说明）

| 项 | 实际情况 |
|---|---|
| **搜索排名** | 语言只是相关性因素之一。实测数据：前排 4 个应用也是 0 评分，靠「上架时长」排在前面。**改完语言不太可能把第 16 位直接推到前列** |
| 评分 | 只能靠真实用户打分，改代码没用 |
| 曝光量 | 取决于微软推荐算法，非可控 |

**不要把这个当成翻盘手段。** 它修的是一个配置错误，不是增长手段。

---

## 七、遇到问题

| 现象 | 原因 | 处理 |
|---|---|---|
| 改了 `languages` 但 Manifest 里没有 | 字段位置写错 | 确认在 `build.appx` 里，不是在 `build` 根级 |
| build:appx 报找不到 makeappx | electron-builder 缓存没下载 | 跑一次 `npm run build:appx` 会自动下载 |
| 包构建成功但商店拒绝 | 版本号没递增 | 确认 `version` 比线上大 |
| Partner Center 上传按钮是灰的 | 有提交在认证 | 等它完成，**不要取消** |
| `check-dist-freshness` 失败 | 改完代码没重新构建 | 重新跑 `npm run release:build` |
| 提交后语言仍然只显示英语 | 上传的 appx 是旧的 | 重新验证 Manifest，确认含 `zh-Hans` |

---

## 八、一句话总结

> 在 `package.json` 的 `build.appx` 里加 `"languages": ["zh-Hans", "en-US"]`，
> 升版本、构建、**解包确认 Manifest 里有 `<Resource Language="zh-Hans" />`**、
> 全量测试、推送、发版、上传 artifact 里的 appx。
>
> **唯一容易搞错的是**：这个字段跟包走，改商店列表无效；
> 而改包必须出新版本，且**不能取消任何正在认证的提交**。

---

## 附：当前状态快照（2026-12-08 22:40）

| 项 | 值 |
|---|---|
| 产品 ID | `9P3RBH6T8MXL` |
| 线上版本 | 0.10.4（商店）/ 0.10.5（认证中，Submission 3） |
| `Language` | zh-hans |
| `SupportedLanguages` | `["英语(美国)"]` ← 要修的 |
| Manifest Resources | `<Resource Language="en-US" />` ← 要修的 |
| 商店列表语言 | 中文已加，状态「完成」 ← **不用动** |
| 截图 Caption | 已填，已随 Submission 2 生效 ← **不用动** |
| 产品功能 | 6 条，已生效 ← **不用动** |
| 许可条款 | 已填，已生效 ← **不用动** |
| 16:9 主视觉 | **空** ← 待补（但需等 Submission 3 完成） |
| 工具总数（文案口径） | **112**（线上描述首句；不要写 111） |
