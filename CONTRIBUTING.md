# 参与开发

本文只写**这个仓库特有**的规矩。通用的 JS / Electron 惯例不重复。

很多规矩背后都有一次真实的翻车，那些细节在 [`docs/decisions/`](docs/decisions/) 里。
本文只给结论和最短的理由；想深究就顺着链接去看。

---

## 快速开始

```bash
npm ci                      # 按 lockfile 安装依赖
node scripts/ensure-electron.js  # 补下载 Electron 二进制（有限重试，不要手跑 install.js）
npm start                   # 跑起来（prestart 会先编译渲染层 bundle）
npm test                    # 全部会跑的测试（当前 458 个脚本，本地约 18 分钟）
npm run test:unit           # 只跑纯逻辑（当前 412 个脚本，本地约 6 分钟）
npm run lint                # ESLint
npm run typecheck           # tsc -p jsconfig.json（checkJs，不出产物）
npm run typecheck:ts        # TS 类型检查（tsconfig.node.json + tsconfig.renderer.json）
npm run build:ts            # 把 src-node/、src-renderer/ 编回运行路径（改 TS 后必跑）
```

CI 拆成 5 个并行作业：`static`（语法检查 + `release:verify` 全套静态门禁 + 依赖审计 +
SBOM + 版本格式 + 工具数 + 冒烟测试）、`tests`（全量测试 + 断言数守卫）、`coverage`（覆盖率门禁）、
`mutation`（1,209 个安全变异体）、`reproducible`（可复现构建）。
**本地最低限度跑绿 `npm test`、`npm run lint`、`npm run typecheck:ts`、`npm run check:ts-build`；
发版前按下面「提交与发布」跑 `release:preflight` 与 `release:gate`。**

---

## 项目结构

运行时 JS 已全部由 TypeScript 编译生成（`check:js-legacy` 基线 0 个文件 / 0 行），
**不要直接改生成的 `main.js` / `preload.js` / `lib/*.js` / `ipc/*.js` / `js/**/*.js`**，
改 `src-node/` 或 `src-renderer/` 后运行 `npm run build:ts`：

```
src-node/          Node 侧 TypeScript 源（编译到仓库根与 lib/ ipc/ main/ cli/）
  main.ts          主进程入口；IPCs 在这里注册，大部分域已经搬进 ipc/
  preload.ts       contextBridge 暴露给渲染层的 API
  ipc/             从 main.ts 搬出来的 IPC 域（每个文件一个域，编译为 ipc/*.js）
    dir-acl-links.ts   目录搬家 / 权限修复 / 链接
    media-ffmpeg.ts    ffmpeg / 屏幕录制 / 目标体积
    fs-ops.ts          文件读写 / 哈希 / 加密 / 分割 / 去重 / 压缩
  main/            窗口/托盘/热键/生命周期编排（编译为 main/*.js）
  lib/             纯函数与平台封装（编译为 lib/*.js，能单测的都放这里）
  cli/             命令行工具
src-renderer/      渲染层 TypeScript 源（编译到 js/）
  app.ts / ui.ts   外壳与组件库
  tools/           每个工具一个 TS 文件，通过 register({...}) 自注册
  auxwin/          截图/贴图等辅助窗口
scripts/           测试与工程脚本（458 个会跑测试 + 1 个静态跳过）
  lib/             测试共用助手（harness / src-scan / test-fs / ...）
  build-ts.js      TS → 运行路径转译（UMD 清单在 scripts/ts-umd.json）
docs/decisions/    每个「为什么不这么做」的决策记录
```

**判断一段代码该放哪：**

- 不碰 Electron、不碰 IPC、只做数据变换 → `src-node/lib/<模块>.ts`
- 是某个域的一组 IPC handler → `src-node/ipc/<域>.ts`
- 是渲染层的一个工具页 → `src-renderer/tools/<工具>.ts`
- 剩下的（窗口、托盘、生命周期、跨域的胶水）→ `src-node/main/` 或 `src-node/main.ts`
- 改完 TS 源运行 `npm run build:ts`，并确认 `npm run check:ts-build` 通过

---

## 测试：几条必须知道的规矩

### 用例要写在 `done()` 之前

harness 默认是 **deferred** 模式：`t()` 在**注册时**就执行同步用例，
`done()` 负责汇总并 `process.exit()`。所以**声明顺序有语义**：

```js
t('用例', () => { ... });   // 执行
done();                     // 汇总 + exit
t('用例', () => { ... });   // 永远不会执行，报告里看不出来
```

这条踩过：`test-media-ffmpeg.js` 有两条用例写在 `done()` 后面，从未跑过，
而报告一直显示全绿。详见 [cases-must-precede-done.md](docs/decisions/cases-must-precede-done.md)。

### 一条用例都没注册 = 失败，不是通过

前置条件不满足时想「跳过」，必须显式打印以 `SKIP ` 开头的行，
不能靠 `done(); return;` 静默收尾。CI 的 grep 抓的是 `^(FAIL|SKIP) `。
详见 [zero-tests-registered-must-fail.md](docs/decisions/zero-tests-registered-must-fail.md)。

### 优先写行为断言，其次才是源码断言

源码断言（`assert.ok(/xxx/.test(mainSrc))`）是在「这段代码长什么样」上做约束，
重构时会误报一片。只有以下情况才用它：

- 要验的东西需要真实 Electron / 真实设备 / 竞态才能观察到
- 要验的是**依赖关系**（比如「主进程用的是 lib 里的共享实现，不是自己复制的副本」）

写源码断言时，**上方 3 行内必须有一句 `锁的是……`**，说清锁的是哪个回归、
为什么不能用行为断言替代。元测试会检查这一点（见下）。

### 读源码要用 `readSrc` / `readTree` / `readMain`

不要裸 `fs.readFileSync('main.js')`：

- 这三个助手会自动剥注释（否则注释里出现的示例代码会被当成真代码）
- `readMain()` 会拼接 `main.js + ipc/*.js`

**最后这点很关键**：域搬到 `ipc/` 之后，只读 `main.js` 的断言会变成永久假红，
而假红到最后就是整段被忽略。改代码位置时，记得同步改测试的读取位置。

确实不能改的（读测试自己生成的临时文件、读构建产物），要登记到
`scripts/source-assertions-baseline.txt` 并写明理由。

---

## 三道「元检查」

仓库里有几道检查是**检查测试本身的**，改测试时容易撞到它们：

| 检查 | 它防什么 | 撞到了怎么办 |
|---|---|---|
| `test-source-assertions.js` | 源码断言越写越多、且没写清在锁什么 | 补 `锁的是……`，或改写成行为断言，或登记基线 |
| `test-test-map.js` | 某个 lib 模块没有测试 | 给它写测试（白名单尽量别加） |
| `check-assertion-count.js` | 某个测试文件悄悄少了一半用例 | 有意删就 `npm run test:count:write` 重拍基线 |

**最后一道要特别说明**：它比对的是「每个文件的 PASS 条数」，
允许**变多**、不允许**变少**。少了必须显式重拍基线 —— 那一步会出现在 diff 里，
评审时能看见「这次真的少测了 N 条」。

本机环境不满足（缺第二块盘、没有 ffmpeg、无交互桌面）时，那些测试会打印 `SKIP`，
守卫会放行但**逐条列出来**。所以看到「PASS」时也要瞄一眼下面的跳过列表 ——
那不代表全测过了。

---

## 加一个 IPC 通道

1. 在 `src-node/main.ts` 或对应的 `src-node/ipc/*.ts` 里 `handle('域:动作', async (e, ...args) => {...})`
2. 渲染层在 `src-renderer/` 里用 `window.api.invoke('域:动作', ...)` 调用（必要时同步登记通道类型）
3. 如果它属于高危能力（删文件、改注册表、关机…），**加到 `CAP_GATED_CHANNELS`**
4. 运行 `npm run build:ts`（或 `node scripts/build-ts.js`），再跑相关 IPC 测试

**关于高危门禁**：判定逻辑在 `src-node/main.ts` 的 `handle` 包装层里，不在各个 handler 内部。
搬走的模块用的是**注入进来的 handle**，所以门禁照常生效 ——
**不要在模块里再实现一遍**，两处判定迟早会分叉。

`test-ipc-channels.js` 会检查「注册了但没人调用」和「渲染层调了但没注册」两个方向。

---

## 加一个工具页

1. 在 `src-renderer/tools/` 下新建 `.ts` 文件，写 `register({ id, name, module, icon, desc, keywords, render(page) })`
2. 运行 `npm run build:ts` 生成 `js/tools/` 下的编译产物
3. 运行 `node scripts/gen-tool-manifest.js` 重新生成 `src-renderer/tool-manifest.ts`、`js/tool-manifest.js` 与 `types/tool-ids.d.ts`
4. 在 `src-renderer/registry.ts`（编译为 `js/registry.js`）的 `ORDER` 表登记新工具 id（顺序与工具清单一致）
5. 有耗时操作的，用 `window.ui.guard(fn)` 包一层防重入
6. 跑 `node scripts/run-tests.js --feature <对应域>` 或 `npm test`

CI 会统计 `register({` 的数量，少于 90 个直接失败（防批量误删）。

**多语言**：界面文案不要硬编码中文，走 `test-i18n-coverage.js` 检查的那套机制。

---

## 提交与发布

提交信息用中文，第一行说清「改了什么、为什么」。改动涉及取舍的，
在 `docs/decisions/` 里补一篇 —— **写清当时量到的数字和否掉的方案**，
不要只写结论。

发布流程：

```bash
# 1. 升版本（version:bump 只打印，加 --write 才落盘）
node scripts/version.js --next            # 预览：0.9.9 的下一个是 0.10.0
node scripts/version.js --next --write    # 写入 package.json + 同步 lock
# 升最大位（0.x → 1.x）必须得到用户明确允许：
node scripts/version.js --major --approved --write

# 2. 写发布说明
#    docs/release-notes/vX.Y.Z.md（会作为 Release 正文，文件体积 ≥ 500 字节）
#    更新 更新历史.md / hehe-toolbox.md，并重跑 node scripts/gen-docs-index.js

# 3. 本地构建产物并跑发版门禁
npm run dist:retry                       # 便携版 exe + zip → dist/（不要直接 npm run dist）
npm run dist:installer:local             # NSIS 安装版 → dist/hehe-toolbox-Setup-<版本>.exe
npm run build:appx                       # 商店 appx（可选；CI 会重建）
npm run release:preflight                # 静态门禁 + 产物新鲜度 + 商店就绪 + 历史同步
npm run release:gate -- --with-tests     # 重门禁：preflight/覆盖率/变异并行 + 完整测试 + 可复现构建
node scripts/release-tag.js --dry-run    # 只检查版本/工作区/tag 状态

# 4. 提交并推送 main（需用户授权），再用脚本打 tag 发版
git push origin main
npm run release:tag                      # 等同 commit CI success → 打 tag → 推送（失败回退 ssh.github.com:443）→ 等 Release 完成
```

- `release:preflight` 只覆盖静态与产物检查；CI 独有的覆盖率/变异/可复现门禁由 `release:gate` 在本地前置，
  避免像 v0.15.2 那样连续 3 次推送才暴露、每轮白等 20+ 分钟。
- **顺序很重要：先等 CI 绿再打 tag。** tag 一旦推送就会触发完整的构建+发布，打出去就收不回来了；
  `release:tag` 会自动轮询同一 commit 的 CI，未通过或超时不会打 tag。
- 本机 DNS 解析不了 github.com 时，`release:tag` 会自动回退 `ssh://git@ssh.github.com:443/<owner>/<repo>.git` 重试推送 tag。

**版本号规则**：末位 0–9，满 10 向中位进 1（`0.0.9 → 0.1.0`）；中位可 ≥10
（**`0.9.9 → 0.10.0`**，不是 1.0.0）；最大位只有用户允许才升。
详见工作区 `hehe-toolbox.md` 与 `scripts/version.js`。

发版前确认 `dist/` 里只有**当前版本**的产物 —— 两份产物校验脚本会读第一个 zip，
多版本共存时会校验到旧包。

---

## 平台限制

这个项目是 Windows 专属的，很多实现细节来自 Windows 的怪癖，
每一条都有决策记录，改之前先看一眼：

- [windows-rename-overwrites.md](docs/decisions/windows-rename-overwrites.md)
- [icacls-date-serialization.md](docs/decisions/icacls-date-serialization.md)
- [restart-manager-rejects-directories.md](docs/decisions/restart-manager-rejects-directories.md)
- [restart-manager-has-no-file-to-process-mapping.md](docs/decisions/restart-manager-has-no-file-to-process-mapping.md)
- [junction-needs-no-symlink-privilege.md](docs/decisions/junction-needs-no-symlink-privilege.md)
- [powershell-newline-is-statement-separator.md](docs/decisions/powershell-newline-is-statement-separator.md)
- [global-textdecoder-patch-needs-child-process.md](docs/decisions/global-textdecoder-patch-needs-child-process.md)

---

## 几条经验（都是踩出来的）

1. **删除的边界要由具体文本决定，不能由「看起来属于它」决定。**
   自动清理脚本两次误删：一次把测试用例当死代码删了，一次把函数上方的说明注释
   连同函数一起吃掉。后者靠 `git show HEAD:<path>` 才救回来。

2. **「反正一直红」的检查等于没有检查。**
   两份产物校验脚本写完后从没被调用过，里面的断言过期了也没人知道。
   接进自动化流程才算真的存在。

3. **假绿的形态比假红多。**
   假红会有人去修，假绿不会。断言「看起来在测」是最危险的状态 ——
   改断言时问一句：把被测代码删掉，这条会红吗？

4. **测不了行为时才退到源码断言，并且写清为什么。**
   半年后的你看不懂当初为什么只查了个正则。
