# store:set 为什么从黑名单改成白名单

## 背景

渲染层（`js/**`、`lib/**`）通过 `store:set` 写 `hehe-data.json`。这条通道原先只有一张**黑名单**：
`updateCache`、`envInstalled`、`envApplied`、`envVarsBackup`，外加 `settings` 下三个子键
（`dangerousCaps`、`ffmpegPath`、`ffprobePath`）。

## 问题

1. **fail open**。新加一个主进程专属键时忘了登记黑名单，就等于给页面开了一条旁路。
2. **任意形状**。页面可以写 `whatever.deep.path`，落盘后没有任何读取方，数据文件只会越来越脏；
   而这些键从来没有在一处声明过，只能靠 grep 源码才知道都有哪些。
3. **错误没有 code**。拒绝只会抛一句中文，调用方与测试都只能匹配文案。

## 决策

新增 `lib/store-schema.js`，把「哪个键能写、能写到第几层」收敛成一张表：

- 顶层命名空间逐个登记（settings / favorites / recents / quicklaunch / commands / clipHistory /
  notes / autostartBackup / toolOrder / renameStaged / hiddenTools / festival / onboard / toolParams），
  表里没有的一律拒绝（fail closed）；
- 数组型与映射型命名空间只允许**整体写**（`favorites.x` 直接拒绝），自由键袋（`settings.*`）
  限制层数；`festival` / `onboard` 的子键逐个列出；
- 路径结构单独校验：空段、`__proto__` / `constructor` / `prototype`、非法字符、段长与总长上限；
- 拒绝时抛带 `code` 的错误（`STORE_MAIN_OWNED` / `STORE_KEY_UNKNOWN` / `STORE_KEY_SUB` /
  `STORE_KEY_DEPTH` / `STORE_KEY_CHARSET` / `STORE_KEY_LONG` / `STORE_KEY_EMPTY*` / `STORE_KEY_FORBIDDEN`）。

## 与 `lib/store-defaults.js` 的分工

`store-defaults` 负责**形状**（哪个键是数组、哪个是对象），供 main 建初值、`store-shape` 规整、
`config-bundle` 判类型；`store-schema` 负责**权限**（谁能写、写多深）。加一个键要同时回答这两个问题，
是刻意设计：漏答任何一个都会被拒或被测试打红。

## 代价

每次新增存储键都要改两处（默认形状 + 白名单）。这正是想要的摩擦 —— 原来的摩擦在运行时
（用户手上表现为「设置保存失败」），现在提前到了提交前。

## 相关测试

- `scripts/test-store-schema.js`：表内键可写、主进程专属被拒、结构与层级校验、
  以及**全仓 `STORE.SET/GET` 字面量键 + 常量键的现状清单**（漏登记直接红）。
- `scripts/test-security-hardening.js` S7：真跑从 `main.js` 提取出的 `store:set` handler，
  验证 `superDropApps` 归一化与子路径/原型段拒绝。