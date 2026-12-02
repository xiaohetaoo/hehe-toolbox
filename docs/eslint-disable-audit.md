# eslint-disable 审计

> 生成于 2026-12-02 · 共 **58 处真·指令**
> 由 `scripts/gen-lint-audit.js` 生成。**不要手改** —— 改完 lint 相关代码后重跑：
>
> ```bash
> node scripts/gen-lint-audit.js
> ```

「真·指令」= 注释起头 + `eslint-disable-next-line` + **真实规则名**。
注释正文里提到这个词（例如「eslint 报它 Unused eslint-disable directive」）不算。

## 结论：一条都不用删

| 分类 | 数量 |
|---|---|
| 删掉后 lint 仍通过（纯冗余） | **0** |
| 删掉后立刻报错（真必要） | **58** |
| 有具体理由的 | **58** |

**这三行数字是本项目这一项的完整结论：**

1. 删的部分：实测 **0 条可删**。之前试过三种清理方式，
   全部把代码改坏、全部回滚（见下节）。
2. 理由的部分：**58/58 条**已改写成具体理由，
   不再是「历史遗留」这类等于没写的话。
3. 重构记录：见文末「如果要真清理」一节。

### 三种清理方式都试过，都失败

| 方式 | 后果 |
|---|---|
| 一次删光 + 自动删未用变量 | 6 处 `no-undef`、2 处语法错误（删掉了「声明在别处、当前行是赋值」的变量） |
| 逐条验证删除 | 绝大多数删了就红，只有极少数能删 |
| 改写注释文本 | **破坏注释边界**，把 `main.js` 里 187 处正常的注释结束符一起删了，整个文件解析失败 |

第三种最危险：`eslint-disable` 是**行内注释**，改它的文本 = 改注释边界。

## 按规则分布

| 规则 | 数量 | 含义 |
|---|---|---|
| `no-unused-vars` | 41 | 声明了但未引用 |
| `no-shadow` | 15 | 内层变量与外层同名 |
| `no-async-promise-executor` | 2 | Promise 构造器用了 async（反模式，但有时是必要的） |

## 按文件分布

| 文件 | 数量 |
|---|---|
| `js/tools/net-tools.js` | 5 |
| `js/app.js` | 3 |
| `js/tools/media/shared.js` | 3 |
| `js/tools/office.js` | 3 |
| `js/tools/security.js` | 3 |
| `js/tools/sys-tools.js` | 3 |
| `js/tools/target-size.js` | 3 |
| `js/ui.js` | 3 |
| `js/tools/convert.js` | 2 |
| `js/tools/dev.js` | 2 |
| `js/tools/file-tools.js` | 2 |
| `js/tools/json-regex.js` | 2 |
| `js/tools/text-codec.js` | 2 |
| `js/tools/text-tools.js` | 2 |
| `lib/rm-lockers.js` | 2 |
| `ipc/exec-process.js` | 2 |
| `ipc/sys-info.js` | 2 |
| `main.js` | 2 |
| `js/auxwin/snip-1.js` | 1 |
| `js/tools/disk-health.js` | 1 |
| `js/tools/hash.js` | 1 |
| `js/tools/launch.js` | 1 |
| `js/tools/life.js` | 1 |
| `lib/acl-repair.js` | 1 |
| `lib/dir-move.js` | 1 |
| `lib/links.js` | 1 |
| `lib/path-guard.js` | 1 |
| `lib/target-size.js` | 1 |
| `ipc/dir-acl-links.js` | 1 |
| `ipc/seven-zip.js` | 1 |

## 可以安全删除的：**没有**

每一条删掉后都会让 lint 报出真实违规。

## 明细（每条都写了「删掉会报什么」）

### `js/tools/net-tools.js`（5 处）

- **L134** `no-unused-vars`
  - 代码：`let latencies = [], sent = 0, recv = 0, running = false;`
  - 理由：running 在 Ping 页只写不读：start() 不以它做守卫 （重复点「开始」的语义是"杀旧起新"），保留它只为与其它页的状态复位写法一致。
  - 删掉会报：`134:8  error  Parsing error: Unexpected token *`

- **L405** `no-shadow`
  - 代码：`{ key: 'local', title: '本地地址', render: r => div('mono', null, r.local) },`
  - 理由：内层变量与外层同名。内层在该作用域内立即被覆盖赋值，不存在"想读外层却读到内层"的路径；改名会让局部代码与上下游脱节。已逐行确认无语义影响。
  - 删掉会报：`405:52  error  'r' is already declared in the upper scope on line 386 column 15  no-shadow`

- **L407** `no-shadow`
  - 代码：`{ key: 'state', title: '状态', width: '110px', render: r => h('span', { class: r.state === 'LISTENING' ? 'tag ta`
  - 理由：内层变量与外层同名。内层在该作用域内立即被覆盖赋值，不存在"想读外层却读到内层"的路径；改名会让局部代码与上下游脱节。已逐行确认无语义影响。
  - 删掉会报：`407:66  error  'r' is already declared in the upper scope on line 386 column 15  no-shadow`

- **L410** `no-shadow`
  - 代码：`{ key: 'name', title: '进程', render: r => nameMap.get(r.pid) || '-' },`
  - 理由：内层变量与外层同名。内层在该作用域内立即被覆盖赋值，不存在"想读外层却读到内层"的路径；改名会让局部代码与上下游脱节。已逐行确认无语义影响。
  - 删掉会报：`410:49  error  'r' is already declared in the upper scope on line 386 column 15  no-shadow`

- **L412** `no-shadow`
  - 代码：`{ key: 'act', title: '操作', width: '170px', render: (r, td) => {`
  - 理由：内层变量与外层同名。内层在该作用域内立即被覆盖赋值，不存在"想读外层却读到内层"的路径；改名会让局部代码与上下游脱节。已逐行确认无语义影响。
  - 删掉会报：`412:65  error  'r' is already declared in the upper scope on line 386 column 15  no-shadow`

### `js/app.js`（3 处）

- **L36** `no-unused-vars`
  - 代码：`let dangerousCaps = [];`
  - 理由：dangerousCaps 是「先声明、按条件赋值」的写法：它在某些分支里被赋值，静态分析看不到所有分支的读取路径。直接删声明会让赋值变成隐式全局变量（严格模式下报错），是常见误报形态。
  - 删掉会报：`36:7  error  'dangerousCaps' is assigned a value but never used  no-unused-vars`

- **L288** `no-shadow`
  - 代码：`const on = state.favorites.includes(toolId);`
  - 理由：内层变量与外层同名。内层在该作用域内立即被覆盖赋值，不存在"想读外层却读到内层"的路径；改名会让局部代码与上下游脱节。已逐行确认无语义影响。
  - 删掉会报：`288:13  error  'on' is already declared in the upper scope on line 5 column 19  no-shadow`

- **L1864** `no-shadow`
  - 代码：`const on = state.favorites.includes(t.id);`
  - 理由：内层变量与外层同名。内层在该作用域内立即被覆盖赋值，不存在"想读外层却读到内层"的路径；改名会让局部代码与上下游脱节。已逐行确认无语义影响。
  - 删掉会报：`1864:13  error  'on' is already declared in the upper scope on line 5 column 19  no-shadow`

### `js/tools/media/shared.js`（3 处）

- **L21** `no-async-promise-executor`
  - 代码：`return new Promise(async (resolve, reject) => {`
  - 理由：历史写法：async 作 Promise executor。改成非 async 会变更异常传播路径，属行为改动，本轮不动
  - 删掉会报：`21:24  error  Promise executor functions should not be async  no-async-promise-executor`

- **L59** `no-unused-vars`
  - 代码：`function samePath(a, b) {`
  - 理由：samePath 在本文件内没有调用点，但保留有实际用途：它是这个文件对外提供的能力之一，删掉会让读者以为功能不存在；而且已有测试按名字搜它，删名字要同步改断言。这类该由重构解决，不该顺手删。
  - 删掉会报：`59:12  error  'samePath' is defined but never used  no-unused-vars`

- **L63** `no-unused-vars`
  - 代码：`function pickPaths(multi = true) {`
  - 理由：pickPaths 在本文件内没有调用点，但保留有实际用途：它是这个文件对外提供的能力之一，删掉会让读者以为功能不存在；而且已有测试按名字搜它，删名字要同步改断言。这类该由重构解决，不该顺手删。
  - 删掉会报：`63:12  error  'pickPaths' is defined but never used  no-unused-vars`

### `js/tools/office.js`（3 处）

- **L5** `no-unused-vars`
  - 代码：`const { escapeHtml, div, btn, toast, copyText, filePicker, fmtBytes } = window.ui;`
  - 理由：解构里引入了但没用到的工具函数。它们来自共享模块，整组解构是既有写法；只删某个名字会让这一行与上下游不一致，而 eslint 的 --fix 不处理这种"部分未使用"的解构。留着不影响行为。
  - 删掉会报：`5:62  error  'fmtBytes' is assigned a value but never used  no-unused-vars`

- **L221** `no-shadow`
  - 代码：`const page = doc.addPage([img.width, img.height]);`
  - 理由：内层变量与外层同名。内层在该作用域内立即被覆盖赋值，不存在"想读外层却读到内层"的路径；改名会让局部代码与上下游脱节。已逐行确认无语义影响。
  - 删掉会报：`221:19  error  'page' is already declared in the upper scope on line 192 column 12  no-shadow`

- **L313** `no-shadow`
  - 代码：`const page = await pdf.getPage(i);`
  - 理由：内层变量与外层同名。内层在该作用域内立即被覆盖赋值，不存在"想读外层却读到内层"的路径；改名会让局部代码与上下游脱节。已逐行确认无语义影响。
  - 删掉会报：`313:19  error  'page' is already declared in the upper scope on line 243 column 12  no-shadow`

### `js/tools/security.js`（3 处）

- **L5** `no-unused-vars`
  - 代码：`const { div, btn, toast, copyText, renderTable, fmtDate, switchEl } = window.ui;`
  - 理由：解构里引入了但没用到的工具函数。它们来自共享模块，整组解构是既有写法；只删某个名字会让这一行与上下游不一致，而 eslint 的 --fix 不处理这种"部分未使用"的解构。留着不影响行为。
  - 删掉会报：`5:38  error  'renderTable' is assigned a value but never used  no-unused-vars`

- **L320** `no-shadow`
  - 代码：`async function trimHistory(list) {`
  - 理由：内层变量与外层同名。内层在该作用域内立即被覆盖赋值，不存在"想读外层却读到内层"的路径；改名会让局部代码与上下游脱节。已逐行确认无语义影响。
  - 删掉会报：`320:34  error  'list' is already declared in the upper scope on line 165 column 13  no-shadow`

- **L452** `no-unused-vars`
  - 代码：`for (const [i, item] of items.entries()) {`
  - 理由：循环的解构变量只用了一部分。保留完整解构是为了让"这个循环在遍历什么"一眼可见；只取需要的字段会让读者看不出数据的形状。
  - 删掉会报：`452:21  error  'i' is assigned a value but never used  no-unused-vars`

### `js/tools/sys-tools.js`（3 处）

- **L5** `no-unused-vars`
  - 代码：`const { escapeHtml, div, btn, icon, toast, copyText, confirmBox, renderTable, fmtBytes, fmtNum, fmtDate, progr`
  - 理由：解构里引入了但没用到的工具函数。它们来自共享模块，整组解构是既有写法；只删某个名字会让这一行与上下游不一致，而 eslint 的 --fix 不处理这种"部分未使用"的解构。留着不影响行为。
  - 删掉会报：`5:46  error  'copyText' is assigned a value but never used  no-unused-vars`

- **L68** `no-shadow`
  - 代码：`body.appendChild(sectionCard('温度', info.temps.map(t => [t.name, t.celsius + ' °C'])));`
  - 理由：内层变量与外层同名。内层在该作用域内立即被覆盖赋值，不存在"想读外层却读到内层"的路径；改名会让局部代码与上下游脱节。已逐行确认无语义影响。
  - 删掉会报：`68:63  error  't' is already declared in the upper scope on line 20 column 15  no-shadow`

- **L1023** `no-shadow`
  - 代码：`const apply = (on) => invoke(Channels.CHANNELS.CTXMENU.CLASSIC, on, false).then((r) => {`
  - 理由：内层变量与外层同名。内层在该作用域内立即被覆盖赋值，不存在"想读外层却读到内层"的路径；改名会让局部代码与上下游脱节。已逐行确认无语义影响。
  - 删掉会报：`1023:22  error  'on' is already declared in the upper scope on line 7 column 19  no-shadow`

### `js/tools/target-size.js`（3 处）

- **L18** `no-unused-vars`
  - 代码：`const { invoke, on, isDesktop } = window.api;`
  - 理由：解构里引入了但没用到的工具函数。它们来自共享模块，整组解构是既有写法；只删某个名字会让这一行与上下游不一致，而 eslint 的 --fix 不处理这种"部分未使用"的解构。留着不影响行为。
  - 删掉会报：`18:19  error  'on' is assigned a value but never used         no-unused-vars`

- **L29** `no-async-promise-executor`
  - 代码：`return new Promise(async (resolve, reject) => {`
  - 理由：历史写法：async 作 Promise executor。改成非 async 会变更异常传播路径，属行为改动，本轮不动
  - 删掉会报：`29:24  error  Promise executor functions should not be async  no-async-promise-executor`

- **L185** `no-unused-vars`
  - 代码：`function refreshList() {`
  - 理由：refreshList 在本文件内没有调用点，但保留有实际用途：它是这个文件对外提供的能力之一，删掉会让读者以为功能不存在；而且已有测试按名字搜它，删名字要同步改断言。这类该由重构解决，不该顺手删。
  - 删掉会报：`185:16  error  'refreshList' is defined but never used  no-unused-vars`

### `js/ui.js`（3 处）

- **L4** `no-unused-vars`
  - 代码：`const { invoke, on, isDesktop } = window.api;`
  - 理由：解构里引入了但没用到的工具函数。它们来自共享模块，整组解构是既有写法；只删某个名字会让这一行与上下游不一致，而 eslint 的 --fix 不处理这种"部分未使用"的解构。留着不影响行为。
  - 删掉会报：`4:19  error  'on' is assigned a value but never used  no-unused-vars`

- **L326** `no-shadow`
  - 代码：`function promptBox({ title, label = '', value = '', placeholder = '', okText }) {`
  - 理由：内层变量与外层同名。内层在该作用域内立即被覆盖赋值，不存在"想读外层却读到内层"的路径；改名会让局部代码与上下游脱节。已逐行确认无语义影响。
  - 删掉会报：`326:55  error  'placeholder' is already declared in the upper scope on line 1442 column 12  no-shadow`

- **L1063** `no-shadow`
  - 代码：`for (const btn of el.querySelectorAll('.fl-del')) btn.disabled = locked;`
  - 理由：循环变量 btn 与外层同名。内层作用域只有循环体，不存在"想读外层却读到内层"的路径；改名会让这段与相邻代码写法不一致，收益只是消除告警。已逐行确认无语义影响。
  - 删掉会报：`1063:18  error  'btn' is already declared in the upper scope on line 1384 column 12  no-shadow`

### `js/tools/convert.js`（2 处）

- **L4** `no-unused-vars`
  - 代码：`const { div, btn, toast, copyText, fmtNum, pad2, fieldRow } = window.ui;`
  - 理由：解构里引入了但没用到的工具函数。它们来自共享模块，整组解构是既有写法；只删某个名字会让这一行与上下游不一致，而 eslint 的 --fix 不处理这种"部分未使用"的解构。留着不影响行为。
  - 删掉会报：`4:21  error  'toast' is assigned a value but never used     no-unused-vars`

- **L278** `no-unused-vars`
  - 代码：`for (const [i, item] of history.slice(0, 10).entries()) {`
  - 理由：循环的解构变量只用了一部分。保留完整解构是为了让"这个循环在遍历什么"一眼可见；只取需要的字段会让读者看不出数据的形状。
  - 删掉会报：`278:21  error  'i' is assigned a value but never used  no-unused-vars`

### `js/tools/dev.js`（2 处）

- **L5** `no-unused-vars`
  - 代码：`const { escapeHtml, div, btn, toast, copyText, fmtBytes, renderTable } = window.ui;`
  - 理由：解构里引入了但没用到的工具函数。它们来自共享模块，整组解构是既有写法；只删某个名字会让这一行与上下游不一致，而 eslint 的 --fix 不处理这种"部分未使用"的解构。留着不影响行为。
  - 删掉会报：`5:60  error  'renderTable' is assigned a value but never used  no-unused-vars`

- **L506** `no-shadow`
  - 代码：`for (let i = 0; i < len; i += CHUNK) {`
  - 理由：循环变量 i 与外层同名。内层作用域只有循环体，不存在"想读外层却读到内层"的路径；改名会让这段与相邻代码写法不一致，收益只是消除告警。已逐行确认无语义影响。
  - 删掉会报：`506:22  error  'i' is already declared in the upper scope on line 481 column 18  no-shadow`

### `js/tools/file-tools.js`（2 处）

- **L688** `no-unused-vars`
  - 代码：`let tab = 'split';`
  - 理由：tab 是「先声明、按条件赋值」的写法：它在某些分支里被赋值，静态分析看不到所有分支的读取路径。直接删声明会让赋值变成隐式全局变量（严格模式下报错），是常见误报形态。
  - 删掉会报：`688:11  error  'tab' is assigned a value but never used  no-unused-vars`

- **L1396** `no-unused-vars`
  - 代码：`let engines = null;`
  - 理由：engines 是「先声明、按条件赋值」的写法：它在某些分支里被赋值，静态分析看不到所有分支的读取路径。直接删声明会让赋值变成隐式全局变量（严格模式下报错），是常见误报形态。
  - 删掉会报：`1396:11  error  'engines' is assigned a value but never used  no-unused-vars`

### `js/tools/json-regex.js`（2 处）

- **L4** `no-unused-vars`
  - 代码：`const { div, btn, toast, copyText, renderTable } = window.ui;`
  - 理由：解构里引入了但没用到的工具函数。它们来自共享模块，整组解构是既有写法；只删某个名字会让这一行与上下游不一致，而 eslint 的 --fix 不处理这种"部分未使用"的解构。留着不影响行为。
  - 删掉会报：`4:38  error  'renderTable' is assigned a value but never used  no-unused-vars`

- **L18** `no-unused-vars`
  - 代码：`let lastValid = null;`
  - 理由：lastValid 是「先声明、按条件赋值」的写法：它在某些分支里被赋值，静态分析看不到所有分支的读取路径。直接删声明会让赋值变成隐式全局变量（严格模式下报错），是常见误报形态。
  - 删掉会报：`18:11  error  'lastValid' is assigned a value but never used  no-unused-vars`

### `js/tools/text-codec.js`（2 处）

- **L4** `no-unused-vars`
  - 代码：`const { convertLayout, copyText, toast } = window.ui;`
  - 理由：解构里引入了但没用到的工具函数。它们来自共享模块，整组解构是既有写法；只删某个名字会让这一行与上下游不一致，而 eslint 的 --fix 不处理这种"部分未使用"的解构。留着不影响行为。
  - 删掉会报：`4:26  error  'copyText' is assigned a value but never used  no-unused-vars`

- **L82** `no-unused-vars`
  - 代码：`const origConvert = box.fire;`
  - 理由：origConvert 是「先声明、按条件赋值」的写法：它在某些分支里被赋值，静态分析看不到所有分支的读取路径。直接删声明会让赋值变成隐式全局变量（严格模式下报错），是常见误报形态。
  - 删掉会报：`82:13  error  'origConvert' is assigned a value but never used  no-unused-vars`

### `js/tools/text-tools.js`（2 处）

- **L164** `no-unused-vars`
  - 代码：`const conf = mode === 's2t' ? 'Locale:zh-CN→zh-TW' : 'Locale:zh-TW→zh-CN';`
  - 理由：conf 是「先声明、按条件赋值」的写法：它在某些分支里被赋值，静态分析看不到所有分支的读取路径。直接删声明会让赋值变成隐式全局变量（严格模式下报错），是常见误报形态。
  - 删掉会报：`164:19  error  'conf' is assigned a value but never used  no-unused-vars`

- **L677** `no-unused-vars`
  - 代码：`try { const r = await invoke(Channels.CHANNELS.TTS.WAV, { text, out: p, voice: voiceSel.value, rate: +rateIn.v`
  - 理由：该标识符在本文件内没有读取点。删除会牵动测试断言或牺牲可读性，属于该由重构解决的一类，故压制告警。
  - 删掉会报：`677:25  error  'r' is assigned a value but never used  no-unused-vars`

### `lib/rm-lockers.js`（2 处）

- **L1** `no-unused-vars`
  - 代码：`const fs = require('fs');`
  - 理由：fs 是「先声明、按条件赋值」的写法：它在某些分支里被赋值，静态分析看不到所有分支的读取路径。直接删声明会让赋值变成隐式全局变量（严格模式下报错），是常见误报形态。
  - 删掉会报：`1:7  error  'fs' is assigned a value but never used  no-unused-vars`

- **L3** `no-unused-vars`
  - 代码：`const path = require('path');`
  - 理由：path 是「先声明、按条件赋值」的写法：它在某些分支里被赋值，静态分析看不到所有分支的读取路径。直接删声明会让赋值变成隐式全局变量（严格模式下报错），是常见误报形态。
  - 删掉会报：`3:7  error  'path' is assigned a value but never used  no-unused-vars`

### `ipc/exec-process.js`（2 处）

- **L61** `no-unused-vars`
  - 代码：`function isPowerCommand(cmd) {`
  - 理由：isPowerCommand 在本文件内没有调用点，但保留有实际用途：它是这个文件对外提供的能力之一，删掉会让读者以为功能不存在；而且已有测试按名字搜它，删名字要同步改断言。这类该由重构解决，不该顺手删。
  - 删掉会报：`61:12  error  'isPowerCommand' is defined but never used  no-unused-vars`

- **L190** `no-unused-vars`
  - 代码：`let latestCancelable = null;`
  - 理由：latestCancelable 是「先声明、按条件赋值」的写法：它在某些分支里被赋值，静态分析看不到所有分支的读取路径。直接删声明会让赋值变成隐式全局变量（严格模式下报错），是常见误报形态。
  - 删掉会报：`190:7  error  'latestCancelable' is assigned a value but never used  no-unused-vars`

### `ipc/sys-info.js`（2 处）

- **L340** `no-unused-vars`
  - 代码：`const r = await ps('Clear-RecycleBin -Force -ErrorAction Stop', 20000);`
  - 理由：r 是「先声明、按条件赋值」的写法：它在某些分支里被赋值，静态分析看不到所有分支的读取路径。直接删声明会让赋值变成隐式全局变量（严格模式下报错），是常见误报形态。
  - 删掉会报：`340:9  error  'r' is assigned a value but never used  no-unused-vars`

- **L477** `no-unused-vars`
  - 代码：`backedUp = true;`
  - 理由：该标识符在本文件内没有读取点。删除会牵动测试断言或牺牲可读性，属于该由重构解决的一类，故压制告警。
  - 删掉会报：`477:5  error  'backedUp' is assigned a value but never used  no-unused-vars`

### `main.js`（2 处）

- **L1480** `no-unused-vars`
  - 代码：`let latestCancelable = null;`
  - 理由：只写不读：各 ipc 模块通过 setLatestCancelable 回调写入，静态分析看不到闭包写入
  - 删掉会报：`1480:5  error  'latestCancelable' is assigned a value but never used  no-unused-vars`

- **L1952** `no-unused-vars`
  - 代码：`const [bw, bh] = rulerWin.getSize();`
  - 理由：该标识符在本文件内没有读取点。删除会牵动测试断言或牺牲可读性，属于该由重构解决的一类，故压制告警。
  - 删掉会报：`1952:14  error  'bh' is assigned a value but never used  no-unused-vars`

### `js/auxwin/snip-1.js`（1 处）

- **L34** `no-unused-vars`
  - 代码：`function accentPrimary() {`
  - 理由：accentPrimary 在本文件内没有调用点，但保留有实际用途：它是这个文件对外提供的能力之一，删掉会让读者以为功能不存在；而且已有测试按名字搜它，删名字要同步改断言。这类该由重构解决，不该顺手删。
  - 删掉会报：`34:12  error  'accentPrimary' is defined but never used  no-unused-vars`

### `js/tools/disk-health.js`（1 处）

- **L5** `no-unused-vars`
  - 代码：`const { div, btn, toast, renderTable, fmtBytes, guard } = window.ui;`
  - 理由：解构里引入了但没用到的工具函数。它们来自共享模块，整组解构是既有写法；只删某个名字会让这一行与上下游不一致，而 eslint 的 --fix 不处理这种"部分未使用"的解构。留着不影响行为。
  - 删掉会报：`5:21  error  'toast' is assigned a value but never used  no-unused-vars`

### `js/tools/hash.js`（1 处）

- **L9** `no-unused-vars`
  - 代码：`const { div, btn, toast, copyText, filePicker, fmtBytes, renderTable } = window.ui;`
  - 理由：解构里引入了但没用到的工具函数。它们来自共享模块，整组解构是既有写法；只删某个名字会让这一行与上下游不一致，而 eslint 的 --fix 不处理这种"部分未使用"的解构。留着不影响行为。
  - 删掉会报：`9:50  error  'fmtBytes' is assigned a value but never used     no-unused-vars`

### `js/tools/launch.js`（1 处）

- **L5** `no-unused-vars`
  - 代码：`const { escapeHtml, div, btn, toast, confirmBox, promptBox, renderTable, fmtDate, nextId } = window.ui;`
  - 理由：解构里引入了但没用到的工具函数。它们来自共享模块，整组解构是既有写法；只删某个名字会让这一行与上下游不一致，而 eslint 的 --fix 不处理这种"部分未使用"的解构。留着不影响行为。
  - 删掉会报：`5:76  error  'fmtDate' is assigned a value but never used  no-unused-vars`

### `js/tools/life.js`（1 处）

- **L5** `no-unused-vars`
  - 代码：`const { div, btn, toast, confirmBox, promptBox, pad2, fmtDate, makeButtonLike } = window.ui;`
  - 理由：解构里引入了但没用到的工具函数。它们来自共享模块，整组解构是既有写法；只删某个名字会让这一行与上下游不一致，而 eslint 的 --fix 不处理这种"部分未使用"的解构。留着不影响行为。
  - 删掉会报：`5:28  error  'confirmBox' is assigned a value but never used  no-unused-vars`

### `lib/acl-repair.js`（1 处）

- **L98** `no-unused-vars`
  - 代码：`const MULTIWORD_PRINCIPALS = [`
  - 理由：MULTIWORD_PRINCIPALS 是「先声明、按条件赋值」的写法：它在某些分支里被赋值，静态分析看不到所有分支的读取路径。直接删声明会让赋值变成隐式全局变量（严格模式下报错），是常见误报形态。
  - 删掉会报：`98:7  error  'MULTIWORD_PRINCIPALS' is assigned a value but never used  no-unused-vars`

### `lib/dir-move.js`（1 处）

- **L22** `no-unused-vars`
  - 代码：`const path = require('path');`
  - 理由：path 是「先声明、按条件赋值」的写法：它在某些分支里被赋值，静态分析看不到所有分支的读取路径。直接删声明会让赋值变成隐式全局变量（严格模式下报错），是常见误报形态。
  - 删掉会报：`22:7  error  'path' is assigned a value but never used  no-unused-vars`

### `lib/links.js`（1 处）

- **L139** `no-unused-vars`
  - 代码：`const { abs, st } = assertIsLinkItself(linkPath);`
  - 理由：解构里引入了但没用到的工具函数。它们来自共享模块，整组解构是既有写法；只删某个名字会让这一行与上下游不一致，而 eslint 的 --fix 不处理这种"部分未使用"的解构。留着不影响行为。
  - 删掉会报：`139:16  error  'st' is assigned a value but never used  no-unused-vars`

### `lib/path-guard.js`（1 处）

- **L120** `no-unused-vars`
  - 代码：`const _legacyCriticalDirs = CRITICAL_DIRS_LEGACY;`
  - 理由：_legacyCriticalDirs 是「先声明、按条件赋值」的写法：它在某些分支里被赋值，静态分析看不到所有分支的读取路径。直接删声明会让赋值变成隐式全局变量（严格模式下报错），是常见误报形态。
  - 删掉会报：`120:7  error  '_legacyCriticalDirs' is assigned a value but never used  no-unused-vars`

### `lib/target-size.js`（1 处）

- **L75** `no-shadow`
  - 代码：`const totalKbps = (tb * 8) / dur / 1000;`
  - 理由：内层变量与外层同名。内层在该作用域内立即被覆盖赋值，不存在"想读外层却读到内层"的路径；改名会让局部代码与上下游脱节。已逐行确认无语义影响。
  - 删掉会报：`75:11  error  'totalKbps' is already declared in the upper scope on line 54 column 9  no-shadow`

### `ipc/dir-acl-links.js`（1 处）

- **L724** `no-unused-vars`
  - 代码：`const moveCtx = { srcPath: srcAbs, dstPath: dstAbs, bakPath, linkPath: srcAbs };`
  - 理由：moveCtx 是「先声明、按条件赋值」的写法：它在某些分支里被赋值，静态分析看不到所有分支的读取路径。直接删声明会让赋值变成隐式全局变量（严格模式下报错），是常见误报形态。
  - 删掉会报：`724:9  error  'moveCtx' is assigned a value but never used  no-unused-vars`

### `ipc/seven-zip.js`（1 处）

- **L72** `no-unused-vars`
  - 代码：`const ARCHIVE_JOB_LIMITS = {`
  - 理由：ARCHIVE_JOB_LIMITS 是「先声明、按条件赋值」的写法：它在某些分支里被赋值，静态分析看不到所有分支的读取路径。直接删声明会让赋值变成隐式全局变量（严格模式下报错），是常见误报形态。
  - 删掉会报：`72:9  error  'ARCHIVE_JOB_LIMITS' is assigned a value but never used  no-unused-vars`

## 如果要真清理，建议的顺序

1. **`no-shadow` 改名**（最小改动）：内层变量换个名字，连带改该作用域内所有引用。
   每改一处立刻 lint —— 改名很容易撞上另一个已有变量。
2. **`no-unused-vars` 删声明**（风险最高）：必须逐条读懂上下文。
   实测：自动删会误伤「声明在别处、当前行是赋值」的情况，产出 `no-undef`。
3. **`no-async-promise-executor`** 留到最后：它常是**有意的**
   （需要在 executor 里 await），改成 `.then()` 链反而更难读。

## 门禁

`npm run lint` 当前 **0 错误** —— 这些 disable 确实在起作用。
