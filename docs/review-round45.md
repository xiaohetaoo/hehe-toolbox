# 第 45 轮审查与修复（2026-12-15）

## 范围

本轮以「全量代码审查 + 按收益降序修复」为目标，覆盖：
- 静态扫描（TODO/FIXME、超长文件、顶层命名、错误处理、并发模式）
- 数据安全路径（原子写、下载、批量删除、恢复出厂设置）
- 交互防重入（各工具页的破坏性操作）
- 视觉与布局（深色模式、硬编码色值、i18n 覆盖）

未派子代理、未上传、未改动用户数据。

---

## 一、用户要求的变更：新手教程默认不显示

**需求**：新手教程默认不显示，保留在设置里可查看。

### 改动

| 文件 | 改动 |
|---|---|
| `js/onboarding.js` | 移除 `DOMContentLoaded → boot()` 自动弹窗；保留 `show()` 供手动调用 |
| `lib/onboarding-entry.js` | **新增**：设置 → 关于 的「查看引导」入口（可单测） |
| `lib/settings-panel.js` | `drawAbout` 里挂上入口（一行调用） |
| `js/i18n.js` | 新增 `settings.guide` / `settings.guideDesc` / `settings.guideOpen`（中英各一） |
| `index.html` | 在 `settings-panel.js` 之前引入 `onboarding-entry.js` |
| `js/window-globals.d.ts` | 补 `OnboardingEntry` / `DedupeDelete` 类型 |

### 为什么抽 `lib/onboarding-entry.js`

`lib/settings-panel.js` 顶着巨型文件棘轮（基线 2183 行）。直接在 `drawAbout`
里写这段会撞红（实测 2191 行）。抽出去之后：
- `settings-panel.js` 只剩一行调用
- 入口可用假 ui 在 Node 里单测（不必启动 Electron）

### 实机验证

用真实 `main.js` 启动后探测：

```
首次启动自动弹引导:     ✓ 不弹
window.Onboarding.show: ✓ 存在
关于页「新手引导」标签:  ✓
关于页「查看引导」按钮:  ✓
点击后弹出引导:         ✓ 标题=Ctrl+K 搜一切
```

---

## 二、审查发现并按收益降序修复

### P1 · 重复文件页删除无防重入，可并发删同一批（已修）

**文件**：`js/tools/file-tools.js`

删除是**串行**的（每个文件一次 IPC），100 个文件要等好几秒，期间按钮仍可点。
旧实现两处删除入口（「删除勾选文件」与「保留第一个，删除其余」）各写一遍循环、
**都没有任何守卫**：

- 连点两次 → 弹两次确认框 → 两次删除并发跑同一批文件
- 第二次对已删文件会报错，toast 叠加

**另一个问题**：每个失败弹一条 toast。50 个失败 = 50 条刷屏。

**修法**：抽到 `lib/dedupe-delete.js`
- `makeGuarded(state, fn)` —— 两个入口共用 `deleteState`，任一在跑时另一个被挡掉
- `deleteFiles(...)` —— 逐个删除，**只记第一个失败原因**，最后一条汇总 toast 带上
- 每 5 个刷新一次进度（"正在删除… N/M"）

### P2 · 顶层 `const api` 跨文件撞名（已修）

新增的 `lib/dedupe-delete.js` 与 `lib/onboarding-entry.js` 都用顶层 `const api`。
`index.html` 用 `<script>` 把几十个 lib 平铺进同一个全局作用域 —— 后加载的整份
脚本 **SyntaxError**，功能静默消失。

**这是 `test-lib-globals` 的 L1/L3 抓到的**（它专为此类问题存在）。

**修法**：两个模块都把导出包进 IIFE。

### P3 · `window.DedupeDelete` 缺类型声明（已修）

`js/window-globals.d.ts` 补 `DedupeDelete` / `OnboardingEntry`。
否则 `tsc` 报 `Property 'DedupeDelete' does not exist on type 'Window'`，
应用层类型棘轮从 0 变 1。

### P4 · 维护性棘轮撞红两次（已修）

| 棘轮 | 撞红原因 | 修法 |
|---|---|---|
| M3 巨型文件 | `file-tools.js` 1554→1590、`settings-panel.js` 2183→2191 | 逻辑抽到 lib，胶水压到 1~6 行 |
| M1 源码断言 | 新测试用了 5 次 `readSrc`（基线 758） | 全改成行为断言（0 次） |

**M1 踩到的坑**：连注释里写 `` `readSrc(` `` 都会被计入 —— 基数 759 就是注释造成的。
已把注释里的函数名去掉。

---

## 三、复核但未改的点

| 项 | 结论 |
|---|---|
| `lib/atomic-write.js` 的回滚路径 | 逐条推演了 4 条失败分支，逻辑正确 |
| `lib/download.js` 的续传与让位 | 写探针模拟「前两次 rename 失败」，最终文件完整 65536 字节，无残留 |
| `lib/stat-batch.js` 并发 stat | 有界 16 路、失败记 null、按原序返回，契约正确 |
| `ipc/content-search.js` 并发读取 | 顺序保证、取消点、内存上限都清楚 |
| 其余批量操作（重命名/改后缀/压缩/移动） | 已有 `ui.guard`，只有 dedupe 删除漏了 |
| 硬编码色值 34 处 | 全是主题变量定义，非滥用的写死值 |
| 深色模式 | 开关圆点 `#fff` 在深色下正常（`--border` 变灰） |

---

## 四、验证

```
lint                      0
typecheck                 0
test-source-assertions    6/6
test-maintainability      4/4（M1 758、M3 全在基线内）
test-features-map         9/9
test-test-map             6/6
test-version-sync         5/5
test-app-type-ratchet     0 / 基线 0
test-lib-globals          3/3（L1 全部加载、L2 挂到 window、L3 无重名）

新增测试：
  test-dedupe-delete.js     14 条
  test-onboarding-entry.js   5 条

全量：313 个脚本 / 3959 条断言 / 0 失败
```

---

## 五、残留风险

- **托盘菜单**的外观仍需人工看一眼（本轮未涉及，上轮 R256 已加真机测试）
- **安装包**需在正常桌面环境双击装一次（本机安全软件拦截静默安装）
- `preload` 暴露通用 `invoke/on` 仍是结构性风险（历史账，未动）
