# 推送事件名为什么也要一张表

## 背景

`lib/channels.js` 早就是 invoke 通道的唯一来源，但**主进程 → 渲染层的推送事件**
一直不在表里。事件名有三份隐式副本：

1. `preload.js` 里手写的 `MAIN_EVENTS`（19 条字符串数组，是真正的白名单）；
2. `main.js` 与 `ipc/**` 里的 `send('job:progress', …)` 字面量（约 90 处）；
3. 渲染层 `js/**` 里 `on('job:progress', …)` 字面量（约 40 处）。

三份靠人眼对齐，拼错一个字母的表现是「进度条永远不动」「截图窗口收不到主题色」——
没有异常、没有日志、没有测试能发现。原有的 `test-job-prefix-sync` 只比 `job:` 前缀，
而 `test-channels-sync` 只管通道。

## 决策

在 `lib/channels.js` 里新增 `EVENTS`（按域分组的冻结对象），并：

- `preload.js` 的 `MAIN_EVENTS` 由 `walk(EVENTS)` **生成**，手写数组删除；
- 与 `CHANNELS` 重复的五条（`app:ui-prefs-changed`、`app:store-fail`、`update:available`、
  `update:auto-state-push`、`super:install-progress`）写**取值引用**，不复制字符串；
- `aux:accent`、`splash:step`、`splash:done` 单列为辅助页事件，显式排除在主窗白名单外；
- 渲染层那份 `js/channels.js` 同样挂出 `EVENTS`，由测试逐键逐值比对；
- 调用点先保持字面量，由 `scripts/test-event-contract.js` 用 `git grep` 反查「每个
  `send('x:y')` / `on('x:y')` 是否登记过」——这既挡住了漏登记，也避免 130 处机械替换
  在这轮引入新风险；逐域换成 `CHANNELS.EVENTS.X.Y` 可以后续单独做。

## 顺带发现

`app:crash-logged` 只存在于一段注释里（该推送两个版本前已删除，因为全项目 0 个监听器）。
事件扫描会把注释里的旧名字也扫出来，这反而有价值：它提醒「注释里还留着已删除事件的
调用形态」，容易误导后来者。本轮把那行注释改成不带 `send('…')` 形态的表述。

## 相关测试

`scripts/test-event-contract.js`：渲染层副本与主进程定义一致、五条重复项的取值引用、
`preload` 由 `EVENTS` 生成、全仓事件字面量均已登记。