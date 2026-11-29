# 第 33 轮补查与修复记录（2026-11-29 晚）

## 背景

第 32 轮修的是「迁移把逻辑落进了死分支」。本轮换了个角度问同一个问题：v0.10.x 把 35 个页面的 `App.onCleanup` 换成 `registerPageLifecycle({ onLeave, onEnter })` 时，**有多少页面只迁了 onLeave、把 onEnter 丢了**。

这类缺陷的特征是：离页时一切正常（定时器停了、订阅退了），回页后界面看起来也对（DOM 保活着，输入框里还是原文），但功能已经悄悄没了 —— 没有任何报错，用户只能靠"怎么不自动保存了"这种间接信号发现。

## 发现与修复

### 1. 本地笔记：自动保存定时器回页后不再重建

`local-notes` 的 30 秒自动保存是页面闭包里的 `setInterval`。原来注册为：

```js
registerPageLifecycle('local-notes', { onLeave() { clearInterval(saveTimer); } })
```

保活复用回来时页面不重新 render，没有任何地方会重建这个定时器。界面上仍写着「自动保存 30 秒」，实际此后永不自动保存 —— 内容还在 DOM 里，所以不会立刻丢，但只要用户关掉程序（或崩溃）就没了。

改为把启停收成一对具名函数，两端都注册：

```js
let saveTimer = null;
const startSaveTimer = () => { if (saveTimer) return; saveTimer = setInterval(...); };
const stopSaveTimer  = () => { if (saveTimer) { clearInterval(saveTimer); saveTimer = null; } };
startSaveTimer();
registerPageLifecycle('local-notes', { onLeave: stopSaveTimer, onEnter: startSaveTimer });
```

`startSaveTimer` 带幂等判断，重复 enter 不会叠出第二个定时器。

### 2. 开发服务器：日志订阅回页后不再重订

`dev-server` 的日志来自主进程的 `server:log` 事件。服务本身活在主进程，切页不会停服；而页面原来只做了 `onLeave() { logUnsub(); }`。复用回来不重新 render，订阅再也接不上 —— 服务还在跑，日志区却永远停在离开那一刻，看起来像服务卡死。

同样收成 `startLog` / `stopLog` 一对，`stopLog` 退订后把句柄置空（否则 `startLog` 的幂等判断会永远短路，订阅再也接不回来）。

## 筛查方法与边界

为了不靠人肉逐页找，本轮把这类形态做成了持续护栏 `R33-03`：扫描 `js/` 下每个 `registerPageLifecycle` 块，若 `onLeave` 里有停用动作（unsub / clearInterval / dropSub / JOB.KILL / close）、块内没有 onEnter、块附近也没有独立的 `App.onEnter`，就判红。

判据迭代了三版，过程本身有记录价值：

1. **文件级判断**（文件里有没有任何 `App.onEnter`）——太宽。一个文件常有多个工具页（`text-tools` 有笔记和朗读，`net-tools` 有测速/追踪/下载），A 页的裸 onEnter 会掩盖 B 页的缺失。实测：把 `local-notes` 的 onEnter 删掉，护栏仍然全绿。
2. **位置窗口**（块前后各几百字符）——又太窄。`screen-rec` 的 onEnter 写在文件末尾的合并段落里，距离注册块一千多字符，被误报。
3. **最终判据**：块 + `onLeave` 所引用函数的定义体，若期间没有「写界面」（`textContent=` / `innerHTML=` / `.disabled=`），才算缺失。复位过按钮、写过「已离开页面」文案的页面回来不会卡住，不报。

白名单三个，理由写在测试文件里：

- `dev-timer`：离页把开关复位为「关」，回页看到关是正确语义，用户自己再开；
- `dir-move`：搬家是主进程的阻塞式长调用，离页的 `JOB.KILL` 只是尽力而为，回页时任务是否结束在渲染层不可知，写死「已停止」反而会和真实状态打架；
- `screen-rec`：预览重启与状态复位写在文件末尾的合并 `App.onEnter` 段落里，位置窗口覆盖不到（不是缺失）。

另外，扫描器内部的分支条件刻意用 `.search(re)` 而不是 `.test(re)`：本文件自己会被 `test-source-assertions.js` 扫描，`.test(src)` 形态会被当成「源码匹配断言」要求逐条写「锁的是」，而那里只是流程控制，不是对实现形态的断言。

## 测试

新建 `scripts/test-round33-fixes.js`，3 条：

- R33-01 本地笔记：定时器 `let` 化、start/stop 成对、注册两端都传、start 幂等；
- R33-02 开发服务器：订阅句柄 `let` 化、start 幂等、stop 置空、注册两端都传；
- R33-03 全仓不再有「停了东西、却没人接回」的页面（结构扫描）。

有效性验证：把 `local-notes` 的 `onEnter` 临时删掉后，R33-01 与 R33-03 同时变红并精确报出 `text-tools.js:515 (local-notes)`；还原后 3/3 全绿。第一版护栏（文件级判断）在这项验证里是全绿的——正是这次变异测试暴露了它无效，才有了上面的判据迭代。

## 门禁

- `npm run lint`：0
- `npm run typecheck`：0
- 完整 `test:count:write`：**243 个脚本 / 2769 条 PASS / 0 失败**，7 个环境脚本跳过，基线重拍为 2769
- `test-round33-fixes.js`：3/3 PASS
- `test-source-assertions.js`：6/6 PASS
- 冒烟（`HEHE_SMOKE=1`，真实 main.js，隔离用户数据）：`pages=112 cssRules=506 PASS`，snip/pin/ruler 三页 CSP 正常，退出码 0

## 关于提交状态的说明（重要）

本轮开始时 HEAD 是 `b055382`（v0.10.1），工作区干净。审查、修复、验证都按「不 commit」的约定做在第 32 轮的未提交改动之上。

但本轮末尾发现 HEAD 已经前进到 `f841c3f`（`fix: 任务指示器的分级模块漏加载 + 补 lib 接线守卫`），提交信息里明确写着「【收编另一个 AI 的遗留测试 scripts/test-round33-fixes.js】」。也就是说：**另一个并行的会话在同一个仓库上工作，把本轮改动（含第 32 轮的 `docs/review-round32.md`）连同它自己的修改一起提交了**。这个 commit 不是本轮执行的。

该 commit 同时修了一个真实缺陷：`index.html` 没有加载 `lib/job-queue.js`，导致 `window.JobQueue` 永远是 undefined、任务指示器的分级说明全部走兜底；并新增 `scripts/test-lib-wiring.js`（4 条守卫）防止同类「写好了没接线」。

截至本轮结束，工作区仍有该会话未提交的约 200 行改动（`ipc/fs-ops.js`、`js/page-lifecycle-boot.js`、`js/tools/dir-move.js`、`js/tools/net-tools.js`、`js/tools/scheduled-backup.js`、`js/tools/target-size.js`、`lib/page-lifecycle.js`、`scripts/features.json`，以及 3 个新测试）。**本轮没有触碰这些文件**。

## 范围

本轮改动（已被 `f841c3f` 收编）：`js/tools/text-tools.js`、`js/tools/dev.js`、`scripts/test-round33-fixes.js`、`scripts/assertions-baseline.json`、本记录。

`docs/copyright/` 与 `dist/` 未触碰。限制：没有在真实 Electron 里手动点过「改笔记 → 切页 → 等 30 秒」与「启服务 → 切页 → 看日志」，这两条由源码断言与结构护栏覆盖。
