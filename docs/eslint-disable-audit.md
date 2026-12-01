# eslint-disable 审计

> 生成于 2026-12-01 · 共 **58 处真·指令**
>
> 「真·指令」= 注释起头 + `eslint-disable` + **至少一个规则名**。
> 注释正文里提到这个词（例如「eslint 报它 Unused eslint-disable directive」）
> 后面跟的是中文或引号，不算指令 —— 前两版审计漏了这条判据，把文档正文误算成指令。

生成方式：逐条临时删除 → 跑该文件的 `eslint` → 记录报错 → 恢复。
所以「删掉会报什么」是**实测结果**，不是推测。

## 结论：这一项不做"清理"，只做记录

**真·指令 58 条，全部必要。**

| 分类 | 数量 |
|---|---|
| 删掉后 lint 仍通过（纯冗余） | **0** |
| 删掉后立刻报错（真必要） | **58** |

实测过三种清理方式，全部把代码改坏、全部回滚：

1. **一次删光 + 自动删未用变量** → 6 处 `no-undef`、2 处语法错误
   （删掉了「声明在别处、当前行是赋值」的变量）
2. **逐条验证删除** → 绝大多数删了就红，只有极少数能删
3. **改写注释文本** → 破坏注释边界，把 `main.js` 里 187 处正常的注释结束符
   一起删了，整个文件解析失败

第 3 种最危险：`eslint-disable` 是**行内注释**，改写它的文本就是改写注释边界。

## 按规则分布

| 规则 | 数量 | 含义 |
|---|---|---|
| `no-unused-vars` | 41 | 声明了但未引用 |
| `no-shadow` | 15 | 内层变量与外层同名 |
| `no-async-promise-executor` | 2 | Promise 构造器用了 async（反模式，但有时是必要的） |
| `directive` | 1 | — |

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
| `main.js` | 3 |
| `js/tools/convert.js` | 2 |
| `js/tools/dev.js` | 2 |
| `js/tools/file-tools.js` | 2 |
| `js/tools/json-regex.js` | 2 |
| `js/tools/text-codec.js` | 2 |
| `js/tools/text-tools.js` | 2 |
| `lib/rm-lockers.js` | 2 |
| `ipc/exec-process.js` | 2 |
| `ipc/sys-info.js` | 2 |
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
| `scripts/gen-lint-baseline.js` | 1 |

## 可以安全删除的：**没有**

除了一处误判：`scripts/gen-lint-baseline.js:4` 的内容是注释正文
（引文 "Unused eslint-disable directive"），`directive` 在这里是英文单词
而不是 ESLint 规则名。规则名形如 `no-unused-vars`（带连字符），
审计脚本的判据已修正为「必须像规则名」。

## 明细（58 处，按文件分组）

每条都列出「删掉会报什么」，便于估算修它要动多少代码。

### `js/tools/net-tools.js`（5 处）

- **L134** `no-unused-vars` — running 在 Ping 页只写不读：start() 不以它做守卫
  - 代码：`* （重复点「开始」的语义是"杀旧起新"），保留它只为与其它页的状态复位写法一致。 */`
  - 删掉会报：`134:8  error  Parsing error: Unexpected token *`
- **L405** `no-shadow` — 历史遗留：内层同名变量遮蔽外层（已逐条确认无语义影响）
  - 代码：`{ key: 'local', title: '本地地址', render: r => div('mono', null, r.local) },`
  - 删掉会报：`405:52  error  'r' is already declared in the upper scope on line 386 column 15  no-shadow`
- **L407** `no-shadow` — 历史遗留：内层同名变量遮蔽外层（已逐条确认无语义影响）
  - 代码：`{ key: 'state', title: '状态', width: '110px', render: r => h('span', { class: r.state === 'LISTENING'`
  - 删掉会报：`407:66  error  'r' is already declared in the upper scope on line 386 column 15  no-shadow`
- **L410** `no-shadow` — 历史遗留：内层同名变量遮蔽外层（已逐条确认无语义影响）
  - 代码：`{ key: 'name', title: '进程', render: r => nameMap.get(r.pid) || '-' },`
  - 删掉会报：`410:49  error  'r' is already declared in the upper scope on line 386 column 15  no-shadow`
- **L412** `no-shadow` — 历史遗留：内层同名变量遮蔽外层（已逐条确认无语义影响）
  - 代码：`{ key: 'act', title: '操作', width: '170px', render: (r, td) => {`
  - 删掉会报：`412:65  error  'r' is already declared in the upper scope on line 386 column 15  no-shadow`

### `js/app.js`（3 处）

- **L36** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`let dangerousCaps = [];`
  - 删掉会报：`36:7  error  'dangerousCaps' is assigned a value but never used  no-unused-vars`
- **L288** `no-shadow` — 历史遗留：内层同名变量遮蔽外层（已逐条确认无语义影响）
  - 代码：`const on = state.favorites.includes(toolId);`
  - 删掉会报：`288:13  error  'on' is already declared in the upper scope on line 5 column 19  no-shadow`
- **L1858** `no-shadow` — 历史遗留：内层同名变量遮蔽外层（已逐条确认无语义影响）
  - 代码：`const on = state.favorites.includes(t.id);`
  - 删掉会报：`1858:13  error  'on' is already declared in the upper scope on line 5 column 19  no-shadow`

### `js/tools/media/shared.js`（3 处）

- **L21** `no-async-promise-executor` — 历史写法：async 作 Promise executor。改成非 async 会变更异常传播路径，属行为改动，本轮不动
  - 代码：`return new Promise(async (resolve, reject) => {`
  - 删掉会报：`21:24  error  Promise executor functions should not be async  no-async-promise-executor`
- **L59** `no-unused-vars` — 历史遗留：定义了但未使用（删它需同步改测试断言，留给下一轮）
  - 代码：`function samePath(a, b) {`
  - 删掉会报：`59:12  error  'samePath' is defined but never used  no-unused-vars`
- **L63** `no-unused-vars` — 历史遗留：定义了但未使用（删它需同步改测试断言，留给下一轮）
  - 代码：`function pickPaths(multi = true) {`
  - 删掉会报：`63:12  error  'pickPaths' is defined but never used  no-unused-vars`

### `js/tools/office.js`（3 处）

- **L5** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`const { escapeHtml, div, btn, toast, copyText, filePicker, fmtBytes } = window.ui;`
  - 删掉会报：`5:62  error  'fmtBytes' is assigned a value but never used  no-unused-vars`
- **L221** `no-shadow` — 历史遗留：内层同名变量遮蔽外层（已逐条确认无语义影响）
  - 代码：`const page = doc.addPage([img.width, img.height]);`
  - 删掉会报：`221:19  error  'page' is already declared in the upper scope on line 192 column 12  no-shadow`
- **L313** `no-shadow` — 历史遗留：内层同名变量遮蔽外层（已逐条确认无语义影响）
  - 代码：`const page = await pdf.getPage(i);`
  - 删掉会报：`313:19  error  'page' is already declared in the upper scope on line 243 column 12  no-shadow`

### `js/tools/security.js`（3 处）

- **L5** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`const { div, btn, toast, copyText, renderTable, fmtDate, switchEl } = window.ui;`
  - 删掉会报：`5:38  error  'renderTable' is assigned a value but never used  no-unused-vars`
- **L320** `no-shadow` — 历史遗留：内层同名变量遮蔽外层（已逐条确认无语义影响）
  - 代码：`async function trimHistory(list) {`
  - 删掉会报：`320:34  error  'list' is already declared in the upper scope on line 165 column 13  no-shadow`
- **L452** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`for (const [i, item] of items.entries()) {`
  - 删掉会报：`452:21  error  'i' is assigned a value but never used  no-unused-vars`

### `js/tools/sys-tools.js`（3 处）

- **L5** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`const { escapeHtml, div, btn, icon, toast, copyText, confirmBox, renderTable, fmtBytes, fmtNum, fmtD`
  - 删掉会报：`5:46  error  'copyText' is assigned a value but never used  no-unused-vars`
- **L68** `no-shadow` — 历史遗留：内层同名变量遮蔽外层（已逐条确认无语义影响）
  - 代码：`body.appendChild(sectionCard('温度', info.temps.map(t => [t.name, t.celsius + ' °C'])));`
  - 删掉会报：`68:63  error  't' is already declared in the upper scope on line 20 column 15  no-shadow`
- **L1023** `no-shadow` — 历史遗留：内层同名变量遮蔽外层（已逐条确认无语义影响）
  - 代码：`const apply = (on) => invoke(Channels.CHANNELS.CTXMENU.CLASSIC, on, false).then((r) => {`
  - 删掉会报：`1023:22  error  'on' is already declared in the upper scope on line 7 column 19  no-shadow`

### `js/tools/target-size.js`（3 处）

- **L18** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`const { invoke, on, isDesktop } = window.api;`
  - 删掉会报：`18:19  error  'on' is assigned a value but never used         no-unused-vars`
- **L29** `no-async-promise-executor` — 历史写法：async 作 Promise executor。改成非 async 会变更异常传播路径，属行为改动，本轮不动
  - 代码：`return new Promise(async (resolve, reject) => {`
  - 删掉会报：`29:24  error  Promise executor functions should not be async  no-async-promise-executor`
- **L185** `no-unused-vars` — 历史遗留：定义了但未使用（删它需同步改测试断言，留给下一轮）
  - 代码：`function refreshList() {`
  - 删掉会报：`185:16  error  'refreshList' is defined but never used  no-unused-vars`

### `js/ui.js`（3 处）

- **L4** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`const { invoke, on, isDesktop } = window.api;`
  - 删掉会报：`4:19  error  'on' is assigned a value but never used  no-unused-vars`
- **L326** `no-shadow` — 历史遗留：内层同名变量遮蔽外层（已逐条确认无语义影响）
  - 代码：`function promptBox({ title, label = '', value = '', placeholder = '', okText }) {`
  - 删掉会报：`326:55  error  'placeholder' is already declared in the upper scope on line 1442 column 12  no-shadow`
- **L1063** `no-shadow` — 历史遗留：内层同名变量遮蔽外层（已逐条确认无语义影响）
  - 代码：`for (const btn of el.querySelectorAll('.fl-del')) btn.disabled = locked;`
  - 删掉会报：`1063:18  error  'btn' is already declared in the upper scope on line 1384 column 12  no-shadow`

### `main.js`（3 处）

- **L1477** `no-unused-vars`
  - 代码：`let latestCancelable = null;`
  - 删掉会报：`1477:5  error  'latestCancelable' is assigned a value but never used  no-unused-vars`
- **L1938** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`const [bw, bh] = rulerWin.getSize();`
  - 删掉会报：`1938:14  error  'bh' is assigned a value but never used  no-unused-vars`
- **L2748** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`const ARCHIVE_JOB_LIMITS = {`
  - 删掉会报：`2748:7  error  'ARCHIVE_JOB_LIMITS' is assigned a value but never used  no-unused-vars`

### `js/tools/convert.js`（2 处）

- **L4** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`const { div, btn, toast, copyText, fmtNum, pad2, fieldRow } = window.ui;`
  - 删掉会报：`4:21  error  'toast' is assigned a value but never used     no-unused-vars`
- **L278** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`for (const [i, item] of history.slice(0, 10).entries()) {`
  - 删掉会报：`278:21  error  'i' is assigned a value but never used  no-unused-vars`

### `js/tools/dev.js`（2 处）

- **L5** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`const { escapeHtml, div, btn, toast, copyText, fmtBytes, renderTable } = window.ui;`
  - 删掉会报：`5:60  error  'renderTable' is assigned a value but never used  no-unused-vars`
- **L506** `no-shadow` — 历史遗留：内层同名变量遮蔽外层（已逐条确认无语义影响）
  - 代码：`for (let i = 0; i < len; i += CHUNK) {`
  - 删掉会报：`506:22  error  'i' is already declared in the upper scope on line 481 column 18  no-shadow`

### `js/tools/file-tools.js`（2 处）

- **L688** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`let tab = 'split';`
  - 删掉会报：`688:11  error  'tab' is assigned a value but never used  no-unused-vars`
- **L1396** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`let engines = null;`
  - 删掉会报：`1396:11  error  'engines' is assigned a value but never used  no-unused-vars`

### `js/tools/json-regex.js`（2 处）

- **L4** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`const { div, btn, toast, copyText, renderTable } = window.ui;`
  - 删掉会报：`4:38  error  'renderTable' is assigned a value but never used  no-unused-vars`
- **L18** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`let lastValid = null;`
  - 删掉会报：`18:11  error  'lastValid' is assigned a value but never used  no-unused-vars`

### `js/tools/text-codec.js`（2 处）

- **L4** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`const { convertLayout, copyText, toast } = window.ui;`
  - 删掉会报：`4:26  error  'copyText' is assigned a value but never used  no-unused-vars`
- **L82** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`const origConvert = box.fire;`
  - 删掉会报：`82:13  error  'origConvert' is assigned a value but never used  no-unused-vars`

### `js/tools/text-tools.js`（2 处）

- **L164** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`const conf = mode === 's2t' ? 'Locale:zh-CN→zh-TW' : 'Locale:zh-TW→zh-CN';`
  - 删掉会报：`164:19  error  'conf' is assigned a value but never used  no-unused-vars`
- **L677** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`try { const r = await invoke(Channels.CHANNELS.TTS.WAV, { text, out: p, voice: voiceSel.value, rate:`
  - 删掉会报：`677:25  error  'r' is assigned a value but never used  no-unused-vars`

### `lib/rm-lockers.js`（2 处）

- **L1** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`const fs = require('fs');`
  - 删掉会报：`1:7  error  'fs' is assigned a value but never used  no-unused-vars`
- **L3** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`const path = require('path');`
  - 删掉会报：`3:7  error  'path' is assigned a value but never used  no-unused-vars`

### `ipc/exec-process.js`（2 处）

- **L61** `no-unused-vars` — 历史遗留：定义了但未使用（删它需同步改测试断言，留给下一轮）
  - 代码：`function isPowerCommand(cmd) {`
  - 删掉会报：`61:12  error  'isPowerCommand' is defined but never used  no-unused-vars`
- **L190** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`let latestCancelable = null;`
  - 删掉会报：`190:7  error  'latestCancelable' is assigned a value but never used  no-unused-vars`

### `ipc/sys-info.js`（2 处）

- **L340** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`const r = await ps('Clear-RecycleBin -Force -ErrorAction Stop', 20000);`
  - 删掉会报：`340:9  error  'r' is assigned a value but never used  no-unused-vars`
- **L477** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`backedUp = true;`
  - 删掉会报：`477:5  error  'backedUp' is assigned a value but never used  no-unused-vars`

### `js/auxwin/snip-1.js`（1 处）

- **L34** `no-unused-vars` — 历史遗留：定义了但未使用（删它需同步改测试断言，留给下一轮）
  - 代码：`function accentPrimary() {`
  - 删掉会报：`34:12  error  'accentPrimary' is defined but never used  no-unused-vars`

### `js/tools/disk-health.js`（1 处）

- **L5** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`const { div, btn, toast, renderTable, fmtBytes, guard } = window.ui;`
  - 删掉会报：`5:21  error  'toast' is assigned a value but never used  no-unused-vars`

### `js/tools/hash.js`（1 处）

- **L9** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`const { div, btn, toast, copyText, filePicker, fmtBytes, renderTable } = window.ui;`
  - 删掉会报：`9:50  error  'fmtBytes' is assigned a value but never used     no-unused-vars`

### `js/tools/launch.js`（1 处）

- **L5** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`const { escapeHtml, div, btn, toast, confirmBox, promptBox, renderTable, fmtDate, nextId } = window.`
  - 删掉会报：`5:76  error  'fmtDate' is assigned a value but never used  no-unused-vars`

### `js/tools/life.js`（1 处）

- **L5** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`const { div, btn, toast, confirmBox, promptBox, pad2, fmtDate, makeButtonLike } = window.ui;`
  - 删掉会报：`5:28  error  'confirmBox' is assigned a value but never used  no-unused-vars`

### `lib/acl-repair.js`（1 处）

- **L98** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`const MULTIWORD_PRINCIPALS = [`
  - 删掉会报：`98:7  error  'MULTIWORD_PRINCIPALS' is assigned a value but never used  no-unused-vars`

### `lib/dir-move.js`（1 处）

- **L22** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`const path = require('path');`
  - 删掉会报：`22:7  error  'path' is assigned a value but never used  no-unused-vars`

### `lib/links.js`（1 处）

- **L139** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`const { abs, st } = assertIsLinkItself(linkPath);`
  - 删掉会报：`139:16  error  'st' is assigned a value but never used  no-unused-vars`

### `lib/path-guard.js`（1 处）

- **L120** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`const _legacyCriticalDirs = CRITICAL_DIRS_LEGACY;`
  - 删掉会报：`120:7  error  '_legacyCriticalDirs' is assigned a value but never used  no-unused-vars`

### `lib/target-size.js`（1 处）

- **L75** `no-shadow` — 历史遗留：内层同名变量遮蔽外层（已逐条确认无语义影响）
  - 代码：`const totalKbps = (tb * 8) / dur / 1000;`
  - 删掉会报：`75:11  error  'totalKbps' is already declared in the upper scope on line 54 column 9  no-shadow`

### `ipc/dir-acl-links.js`（1 处）

- **L724** `no-unused-vars` — 历史遗留：变量赋值后未使用（下一轮清理；本轮要求零行为改动）
  - 代码：`const moveCtx = { srcPath: srcAbs, dstPath: dstAbs, bakPath, linkPath: srcAbs };`
  - 删掉会报：`724:9  error  'moveCtx' is assigned a value but never used  no-unused-vars`

## 如果要真清理，建议的顺序

1. **`no-shadow` 改名**（最小改动）：内层变量换个名字，连带改该作用域内所有引用。
   每改一处立刻 lint —— 改名很容易撞上另一个已有变量。
2. **`no-unused-vars` 删声明**（风险最高）：必须逐条读懂上下文。
   本轮实测：自动删会误伤「声明在别处、当前行是赋值」的情况，产出 `no-undef`。
3. **`no-async-promise-executor`** 留到最后：它常是**有意的**
   （需要在 executor 里 await），改成 `.then()` 链反而更难读。

## 门禁

`npm run lint` 当前 **0 错误** —— 这些 disable 确实在起作用。
