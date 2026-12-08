# 给 AI 的任务：修复商店版「拒绝非应用页面调用桌面功能」

> 生成于 2026-12-08。这是**可直接复制给另一个 AI** 的完整任务描述。
> 根因已经实测确认，不需要重新排查。

---

## 任务

修复 `lib/window-security.js` 里 `isTrustedPage` 的路径比对逻辑，
让从**微软商店安装的 MSIX 版本**能正常调用 IPC。

---

## 一、现象（必须先理解这个 bug 有多严重）

从微软商店安装 0.10.4 后，进「设置 → 关于」显示：

```
读取版本信息失败：拒绝非应用页面调用桌面功能
```

**这不是某一个小功能坏了。** `main.js` 第 384 行的 `handle` 是所有 IPC 的统一入口：

```js
const handle = (ch, fn) => ipcMain.handle(ch, async (e, ...args) => {
  if (!windowSecurity.isTrustedSender(e, __dirname)) {
    return { ok: false, code: 'UNTRUSTED_SENDER', error: '拒绝非应用页面调用桌面功能', advice: '请从应用窗口使用该功能' };
```

**一旦 `isTrustedPage` 判错，全部 200 个通道都被拒** —— 应用基本不可用。

开发版（`npm start`）完全正常，所以本地测试和 CI 都发现不了。

---

## 二、根因（已实测，三层）

### 第一层：字面精确相等

```js
// lib/window-security.js 现在的实现
const normalize = p => process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p);
const actual = normalize(fileURLToPath(parsed));
return PAGES.some(page => actual === normalize(path.join(appRoot, page)));
```

用 `===` 比绝对路径。只要两边写法不同就失败。

### 第二层：WindowsApps 是跨盘 junction

实测这台机器上（PowerShell 可直接复现）：

```powershell
(Get-Item "C:\Program Files\WindowsApps\0E3B96CF.609877AA4824A_0.10.4.0_x64__7hd8jtxp6zvpr").Attributes
# → Directory, ReparsePoint

# 用 node 验证
node -e "console.log(require('fs').realpathSync.native('C:\\Program Files\\WindowsApps\\0E3B96CF.609877AA4824A_0.10.4.0_x64__7hd8jtxp6zvpr'))"
# → D:\WindowsApps\0E3B96CF.609877AA4824A_0.10.4.0_x64__7hd8jtxp6zvpr
```

**`C:\Program Files\WindowsApps` 实际指向 `D:\WindowsApps`。**

所以同一个 `index.html` 有两个写法：

| 来源 | 形态 |
|---|---|
| `webContents.getURL()` / `frame.url` | `file:///C:/Program%20Files/WindowsApps/<包名>/app/resources/app.asar/index.html` |
| `__dirname`（主进程） | `D:\WindowsApps\<包名>\app\resources\app.asar` |

**盘符不同（C: vs D:）、层级也不同（少一层 `app\`）。字面比对必然失败。**

### 第三层（决定性）：app.asar 在磁盘上不存在

这是最关键的一点 —— 它排除了「用 realpath 归一化」这条路：

```powershell
Test-Path "C:\Program Files\WindowsApps\0E3B96CF.609877AA4824A_0.10.4.0_x64__7hd8jtxp6zvpr\app\resources\app.asar"
# → True（能访问，因为它是文件）

# 但它的**内部文件**不存在于磁盘
Test-Path "C:\Program Files\WindowsApps\...\app\resources\app.asar\index.html"
# → False
```

`app.asar` 是 Electron 的**虚拟文件系统**。`index.html` 只存在于 asar 内部，
磁盘上没有这个路径。

所以：

```js
fs.realpathSync.native('...\\app.asar\\index.html')
// → 必然抛 ENOENT
```

**任何依赖 realpath 的归一化方案都会失败。** 我实测过，确认走不通。

### 补充：还有两个坑（实测）

```powershell
# ① realpath 对 WindowsApps 这一级抛 EPERM
node -e "require('fs').realpathSync.native('C:\\Program Files\\WindowsApps')"
# → Error: EPERM: operation not permitted

# ② fs.realpathSync 的 JS 实现**不解析** 8.3 短名
node -e "console.log(require('fs').realpathSync('C:\\PROGRA~1'))"
# → C:\PROGRA~1   （原样返回，没解析）
node -e "console.log(require('fs').realpathSync.native('C:\\PROGRA~1'))"
# → C:\Program Files   （native 才能解析）
```

---

## 三、正确的修法

**不要比绝对路径，改比「相对 appRoot 的路径」。**

### 思路

```
1. 把 frame.url 转成文件路径
2. 找出这个路径与 appRoot 的「公共尾部」
3. 检查剩余部分是否**恰好**是 PAGES 里的某个页面名
```

盘符不同没关系 —— 从右往左逐段比对，跳过盘符：

```
frame 路径: /c:/program files/windowsapps/<包名>/app/resources/app.asar/index.html
appRoot:                /d:/windowsapps/<包名>/app/resources/app.asar

从右往左比：
  倒数1: app.asar      vs app.asar      ✓
  倒数2: resources     vs resources     ✓
  倒数3: app           vs app           ✓
  倒数4: <包名>        vs <包名>        ✓
  倒数5: windowsapps   vs windowsapps   ✓
  → appRoot 全部匹配完

剩余部分: index.html
→ 在 PAGES 里 → 可信 ✓
```

### 参考实现（我写的一版，供参考 —— 但当时测试没过，见下方注意事项）

```js
const PAGES = ['index.html', 'splash.html', 'ruler.html', 'pin.html', 'snip.html'];
const PAGE_SET = new Set(PAGES.map(p => p.toLowerCase()));

function norm(p) {
  return String(p).replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/$/, '').toLowerCase();
}

function isPageUnder(filePath, appRoot) {
  const f = norm(filePath);
  const r = norm(appRoot);
  if (!f || !r || f === r) return false;

  // 正常情况：直接前缀匹配
  if (f.startsWith(r + '/')) {
    return PAGE_SET.has(f.slice(r.length + 1));
  }

  // 盘符差异的退路：从右往左找 appRoot 的完整尾部匹配
  const fs2 = f.split('/');
  const rs = r.split('/');
  if (rs.length >= fs2.length) return false;

  const offset = fs2.length - rs.length;
  for (let i = 0; i < rs.length; i++) {
    if (fs2[offset + i] !== rs[i]) return false;
  }
  // 剩余段必须**正好一层**且是已知页面
  return PAGE_SET.has(fs2.slice(0, offset).join('/'));
}
```

---

## 四、⚠️ 我这一版没通过测试，以下是失败信息

我写完后跑了 16 条测试，**11 通过 / 5 失败**。失败的是：

```
FAIL M2 商店版：URL 在 C:、appRoot 在 D:（junction 错配）
FAIL M3 商店版：URL 在 D:、appRoot 在 C:（反向错配）
FAIL M4 商店版：8.3 短名形式
FAIL M5 商店版：带 query / hash 的 URL
FAIL M6 商店版：五个页面都能通过 → index.html 被判不可信
```

**原因分析（我的推测，需要你验证）**：

- `M6` 直接挂了说明**主路径就没过** —— 可能是 `norm()` 处理 `file:///C:/...`
  转换出来的路径带了前导斜杠（`/c:/program files/...`），而 `appRoot` 是
  `d:\windowsapps\...`（无前导斜杠），分段对不上
- `M5` 带 query 挂，说明 `fileURLToPath` 之后还有 query 残留需要清理

**你需要做的**：先把「URL 转路径」这一步弄干净，再验证分段比对。
建议先写一条最简单的测试：

```js
const url = 'file:///C:/Program%20Files/WindowsApps/pkg/app/resources/app.asar/index.html';
const { fileURLToPath } = require('url');
const p = fileURLToPath(url);
console.log(JSON.stringify(p));   // 看它到底输出什么
```

确认这个输出形态，再设计 `norm()`。

---

## 五、必须保住的安全底线（一条都不能放松）

改这个函数时，**以下每一条都必须仍然被拒**。这是安全边界，不是功能。

### ① 外部文件

```js
'file:///C:/Windows/System32/calc.exe'
'file:///C:/Windows/System32/notepad.exe'
'file:///D:/other/index.html'
'file:///D:/WindowsApps/some-other-app/index.html'
```

### ② 非 file 协议

```js
'https://evil.com/index.html'
'http://localhost/x'
'javascript:alert(1)'
'data:text/html,<script>x</script>'
'blob:file:///x'
'ftp://x/index.html'
```

### ③ 带 host 的 file:

```js
'file://evil.com/index.html'
'file://127.0.0.1/index.html'
```

### ④ 子目录里的同名页面（最关键的攻击面）

```js
path.join(ROOT, 'docs', 'index.html')
path.join(ROOT, 'node_modules', 'x', 'index.html')
path.join(ROOT, 'lib', 'index.html')
path.join(ROOT, 'a', 'b', 'index.html')
```

**为什么这条最重要**：`PAGES` 里都是通用文件名。如果只判断「以 appRoot 开头」
或「文件名在 PAGES 里」，攻击者只要在应用目录下任意子目录放一个 `index.html`
就能调用全部 IPC。

正确判据：**相对 appRoot 的路径必须恰好等于 `index.html`（不能是 `sub/index.html`）。**

### ⑤ 相似但不同的包名

```js
// 只差版本号
'D:\\WindowsApps\\0E3B96CF.609877AA4824A_0.10.5.0_x64__7hd8jtxp6zvpr\\app\\resources\\app.asar'
```

### ⑥ 空 / 异常输入

```js
'', '   ', 'not-a-url', 'file:', 'file://', null, undefined
```

**不能抛异常** —— `isTrustedPage` 在 catch 里返回 false 是设计好的。

---

## 六、怎么验证（必须做的）

### ① 启停开发版

```bash
npm start
# 确认所有功能正常（开发版路径形态简单，本来就该通过）
```

### ② 跑现有测试

```bash
node scripts/test-window-security.js
node scripts/test-round-fixes.js
node scripts/test-window-security-e2e.js
```

### ③ 装上商店版实机验证（最关键）

```powershell
# 商店版已装在这台机器上
Get-AppxPackage -Name "*609877AA4824A*"
# → 0E3B96CF.609877AA4824A_0.10.4.0_x64__7hd8jtxp6zvpr

# 启动它，进「设置 → 关于」
# 修复前：读取版本信息失败：拒绝非应用页面调用桌面功能
# 修复后：应显示版本号
```

**这一步不能省。** 开发版通过不代表商店版通过 —— 这个 bug 的本质就是两者环境不同。

### ④ 重新打包验证

```bash
npm run build:appx
npm run verify:appx
```

---

## 七、相关文件

| 文件 | 作用 |
|---|---|
| `lib/window-security.js` | **要改的就是这个**（现在 20 行） |
| `main.js:384-390` | `handle` 包装层，所有 IPC 的入口 |
| `main.js:1047,1054` | 另外两处用到 `isTrustedPage`（权限检查、权限请求处理器） |
| `scripts/test-window-security.js` | 现有测试 |
| `scripts/test-window-security-e2e.js` | E2E 测试（真启动 Electron） |

### 另外两处的调用（改完要一起回归）

```js
// main.js:1047
const granted = !!wc && windowSecurity.isTrustedPage(wc.getURL(), __dirname) && ALLOWED.ha…

// main.js:1054
ses.setPermissionCheckHandler((wc, permission) => !!wc && windowSecurity.isTrustedPage(wc.…
```

这两处也传 `__dirname`，所以修好 `isTrustedPage` 之后它们自动跟着好。
但**要确认它们的行为没变**（该拒的仍然拒）。

---

## 八、注意事项

1. **不要用 realpath** —— `app.asar` 在磁盘上不存在，realpath 必然失败（实测确认）
2. **不要只判断「以 appRoot 开头」** —— 子目录同名文件会绕过
3. **不要只判断「文件名在 PAGES 里」** —— `file:///D:/任意路径/index.html` 会被信任
4. **一定要处理盘符差异** —— C:/D: 是 MSIX 的常态，不是异常
5. **一定要处理 8.3 短名** —— `C:\PROGRA~1` 在 WindowsApps 相关路径里常见
6. **改完必须实机验证商店版** —— 开发版通过不代表修好了

---

## 九、一句话总结

> `isTrustedPage` 用的是绝对路径字面比对，而 MSIX 的 junction 让
> `frame.url` 和 `__dirname` 指向同一个文件但盘符不同（C: vs D:）。
> 又因为 `app.asar` 是虚拟文件系统、realpath 对它无效，
> 所以只能改成「按相对 appRoot 的路径比对」，同时保住「剩余部分必须
> 恰好是页面名」这个约束 —— 否则子目录同名文件就能调用全部 IPC。
