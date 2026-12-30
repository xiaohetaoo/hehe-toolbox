# 第 32 轮补查与修复记录（2026-11-29 下午，未提交）

## 背景

上一轮记录停在 v0.9.8。本轮开始复核时项目已经走到 `b055382` / v0.10.1，工作区干净：v0.10.0 与 v0.10.1 做了一次“页面生命周期迁移”，把 35 个页面的 `App.onCleanup` / `App.onEnter` 换成统一的 `window.registerPageLifecycle(name, { onLeave, onEnter })`。这是一片新改的大面积区域，于是本轮把审查重点放在迁移有没有改变原有行为上。

约束不变：不派子代理、不向用户提问、不手工点击实机；`docs/copyright/` 与 `dist/` 不碰；改动不 commit、不 push。

## 迁移基础设施的实际形态

- `lib/page-lifecycle.js`：`create(name, opts)` 内部维护 `seq` / `alive` / `liveJobs`；`beginRun()` 返回带 `stale()` / `current()` / `trackJob()` / `forgetJob()` / `finally()` / `killJobs()` 的句柄；`leave()` 作废并杀任务，`enter()` 恢复且再次 `seq++`。
- `js/page-lifecycle-boot.js`：模块缺失时返回空壳（`stale()` 恒 false，但 onLeave/onEnter 仍执行）；`registerPageLifecycle` 同时挂 `App.onCleanup(() => lc.leave())` 与 `App.onEnter(() => lc.enter())`。

关键事实：**全仓没有任何页面调用 `beginRun()`**。所以 `trackJob` / `killJobs` / `stale` 这套机制目前是死代码，各页面仍用手写 `xxxRunSeq` 判废；迁移实际只换了“注册方式”。据此逐条核对每个 `registerPageLifecycle` 调用点与 fallback 分支，确认多数页面是 `if (!lcX) App.onCleanup(...)` + 独立的 `App.onEnter(...)`（两者不互斥，onEnter 仍注册）。

另外确认了 `app.js` 的 onEnter 时序：首次 render 不执行入场钩子，只在保活复用路径（`rec.enters`）执行，所以“onEnter 写在变量声明之前”不构成 TDZ 问题。

## 发现与修复

### 1. 图片压缩的 onEnter 落在互斥分支里

原代码是 `if (lc) { onEnter → lc.enter() } else { 原 onEnter }`，而 `create()` 并没有传 `onEnter`。正常路径（模块加载成功）离页再回来，状态行永远停在“已离开页面，压缩已停止”。改为把复位逻辑写进 `create()` 的 `opts.onEnter`。

### 2. `killJobs()` 会误摘其他轮的任务

`lib/page-lifecycle.js` 的 `killJobs()` 原来在 `jobs.clear()` 之后又 `for (const id of Array.from(liveJobs)) liveJobs.delete(id)`，把同页面其他轮登记的任务也一并抹掉，导致页面真正离开时那些任务不再被 kill。改为只摘本轮 `jobs` 内的 id。

### 3. 音视频信息：探测中离页留下永久转圈

`probe()` 先把结果区换成 `loadingBlock('读取媒体信息…')` 再 await。离页只递增 `probeSeq`，这块占位没人收，保活复用回来是永久“读取媒体信息…”。新增 `loading` 标志：onLeave 把占位改写成“已离开页面，读取已中断”，onEnter 把它收成空态；`probe()` 内部维护该标志。

### 4. EXIF 查看：分析中离页只剩一片空白

同源问题。`analyze()` 先清空结果区再 await 读盘，离页回来是空白，而 picker 仍显示已选照片，看起来像“选了但没反应”。新增 `analyzing` 标志与 `LEAVE_TIP`，onLeave / onEnter 与上一条同构处理。

### 5. 文本朗读仍裸注册生命周期

全仓 `js/tools` 下只剩 `text-tools.js` 的朗读用的是裸 `App.onCleanup`。迁到 `registerPageLifecycle('text-speak', { onLeave, onEnter })`，并保留 `if (!lcSpeak) window.App.onCleanup(...)` 的回退分支。

## 同轮发现但未改的项

- `flushSizes`、`removeAt` 的 `await` 竞争属低风险，收益不足以改动热路径；
- `ipc/net-lan.js`（LAN 扫描、端口扫描、HTTP 探测、测速，含 8 GiB 流式截断与硬超时）、`lib/archive-guard.js`（zip slip / ADS / 设备名 / 大小写冲突 / 压缩炸弹）、`lib/once-schedule.js`、`js/drop-open.js` 的 `takePending`、`security.js` 剪贴板监听、`launch.js`、`hash.js` 复核后未发现比上述更高的收益项。

## 测试

新建 `scripts/test-round32-fixes.js`，5 条：

- R32-01 图片压缩：onEnter 逻辑在真生命周期下也要执行；
- R32-02 `killJobs` 只摘本轮任务，不能把别的轮也摘掉；
- R32-03 音视频信息：探测中离页要把占位收掉；
- R32-04 EXIF 查看：分析中离页不能只留一片空白；
- R32-05 文本朗读：也走统一生命周期，不再裸注册。

R32-02 用“临时回滚 → 复现 FAIL → 还原 → PASS”验证过断言确实咬得住修复前的形态。

同时修正了两处受迁移影响的既有断言：

- `scripts/test-round30-fixes.js` 的 R30-12 原来只认 `App.onCleanup(() => { probeSeq++; })`，迁移后形态变了。改成“离页递增序号”的语义判断，兼容 `onLeave` 与旧 `onCleanup` 两种注册；
- `js/tools/i18n.js` 补 `exif` 的 `'已离开页面，读取已中断'` 英文词条，否则英文界面会漏成中文（`test-tool-i18n.js` 会红）。

## 门禁

- `npm run lint`：0
- `npm run typecheck`：0
- 完整 `npm run test:count:write`：**241 个脚本 / 2762 条 PASS**，基线重拍
- `test-round32-fixes.js`：5/5 PASS
- `test-round30-fixes.js`：26/26 PASS
- `test-tool-i18n.js`：8/8 PASS
- `test-source-assertions.js`：6/6 PASS；源码断言 **1930** 条，**1466** 条已写“锁的是”（76.0%）

7 个环境脚本仍按既有原因跳过（`test-dir-move-e2e` / `test-dir-move-impl` / `test-env-userenv-read` / `test-acl-diagnose-e2e` / `test-aux-csp` / `test-file-unlock-e2e` / `test-ui-dpi-fixes`）。

## 启动冒烟

`HEHE_SMOKE=1` 真实 `main.js`，隔离用户数据：

- `SMOKE_RESULT: pages=112 cssRules=506 PASS`
- `snip.html` / `pin.html` / `ruler.html` 均 OK（scripts=3、CSP=on）
- 退出码 0

## 范围

改动：`lib/page-lifecycle.js`、`js/tools/media/img-compress.js`、`js/tools/media/av-info.js`、`js/tools/media/exif-view.js`、`js/tools/text-tools.js`、`js/tools/i18n.js`、`scripts/test-round30-fixes.js`、`scripts/test-round32-fixes.js`、`scripts/assertions-baseline.json`，以及本记录。

未 commit、未 push；`docs/copyright/` 与 `dist/` 未触碰。限制：没有真实点击这些工具页，冒烟只验证页面加载无异常（112 页全渲染、AUX 三页 CSP 正常），具体交互链路由源码与行为断言覆盖。
