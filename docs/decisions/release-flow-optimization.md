# 发版流程优化方案（2026-12-08，历史决策）

> **历史说明（2026-12-29 R488 标注）**：本文记录的是 2026-12-08 当时的状态与方案。文中 P0–P3 建议后来均已落地并由后续演进取代：
> 方案 A（appx 进 `release.yml`）、方案 B（测试隔离 `HEHE_TEST_DATA`）、方案 C（`release:verify` / `release:build`，后拆为 `release:preflight` 等）、方案 D（`check-dist-freshness.js`）。
> 文中“当前 dist 全是过期的 / 需立即重建 / release.yml 没有 appx / 耗时 17~20 分钟”等属于 12-08 的历史快照，**不要按本文直接操作**。
> 最新发版流程（五作业并行 CI、`release:gate`、`release:tag`、2026-12-29 v0.15.2 三轮 CI 失败复盘）见 [`release-pipeline-parallel-2026-12-29.md`](release-pipeline-parallel-2026-12-29.md)。

> 生成于 2026-12-08 · 基于对 `release.yml` / `ci.yml` / 本地脚本的实际排查
> 每一条都标注了「问题证据」，不是泛泛而谈

---

## 一、先说最紧急的：当前 dist 全是过期的

### 实测证据

```
dist 产物时间            12-08 17:07 ~ 17:08
之后又提交了 5 个 commit  17:18 ~ 18:35
```

从包里解出 `main.js` 与工作区比对：

```
✗ main.js              过期（包内 35b2e041 / 源码 921bd756）
✗ lib/smoke-test.js    包里不存在（17:53 才拆出来的）
```

**这些产物缺少今天所有的修复**：
- `a7778bd` 卡片顺序断言修复
- `e16e0e6` 冒烟测试拆分（M3 棘轮）
- `1c0315e` 补提交 card-menu / tool-help
- `f6cf4ad` 补提交 card-drag 4 个缺陷修复
- `d581603` 卡片标题断言修复

**如果已经用这个 appx 覆盖了商店，需要重新构建再传一次。**

---

## 二、根本问题：商店包完全在自动化流程之外

### 现状

```
release.yml 自动产出：
    dist/hehe-toolbox-Portable-*.exe
    dist/hehe-toolbox-*-win-x64.zip
    dist/hehe-toolbox-Setup-*.exe
    dist/latest.yml
                ↓
        推到 GitHub Release（全自动）

appx（商店包）：
    不在 release.yml 里 ← 一行都没有
    只能本地 npm run build:appx
```

### 后果（按严重度）

| 后果 | 说明 |
|---|---|
| **① 产物与代码脱节** | 今天就是实例：手工构建后又改代码，包过期了没人知道 |
| **② 商店包没有过一次 CI** | `verify:appx` / `check:store` 只在本地跑，而本地环境和 CI 不同 |
| **③ 忘记构建就直接传** | 没有任何环节提示「你传的是旧包」 |
| **④ 构建耗时压在本地** | appx 约 4 分钟，每次都占用你的机器 |

---

## 三、方案 A：把 appx 加进 release.yml（推荐，优先级最高）

### 改法

在 `Publish release with assets` 之前插入三步：

```yaml
      # ============ 商店包（MSIX）============
      # 【为什么要在 CI 里构建】appx 一直是本地手工出的，于是：
      #   · 它的代码可能与 Release 里的 exe/zip 不同（今天就发生了：
      #     17:08 构建，之后又改了 5 个 commit）
      #   · 它从未在干净环境里被验证过（verify:appx / check:store 只在本地跑）
      #   · 忘了构建就直接传商店，没有任何拦截
      - name: Build appx for Microsoft Store
        shell: bash
        run: |
          set -e
          node scripts/build-appx.js
          echo "--- 校验图标 ---"
          node scripts/verify-appx-icons.js
          echo "--- 校验商店就绪状态 ---"
          node scripts/check-store-ready.js
          echo "--- 产物 ---"
          ls -la dist/*.appx

      - name: Upload appx as artifact
        uses: actions/upload-artifact@v4
        with:
          name: appx-for-store
          path: dist/*.appx
          retention-days: 30
          if-no-files-found: error
```

### 预期收益

| 收益 | 说明 |
|---|---|
| 产物与代码永远一致 | 同一次 workflow 里构建，不可能脱节 |
| 商店包获得 CI 验证 | `verify:appx` 5 项 + `check:store` 8 项每次发版都跑 |
| 可下载 | 从 Actions 页面直接下 artifact 上传商店 |
| 不再占本地机器 | 4 分钟构建移到 CI |

### 成本与风险

**成本**：Release 多约 4 分钟

**风险**：CI 上 `makepri.exe` / `makeappx.exe` 从哪来

`build-appx.js` 依赖 electron-builder 自动下载的 `winCodeSign` 缓存：

```js
const CACHE = path.join(os.homedir(), 'AppData', 'Local', 'electron-builder', 'Cache', 'winCodeSign');
```

CI 上如果没命中这个缓存，`build-appx.js` 会**明确报错并给出指引**（脚本里已处理），不会静默失败。

**验证顺序**：
1. 先加 `workflow_dispatch` 手动触发一次，确认能构建
2. 确认无误后再让它跟着 tag 自动跑

**如果 CI 上确实拿不到 kits**，退一步的方案：

```yaml
# 只做校验，不构建 —— 至少能拦住「传了过期包」
- name: Verify appx artifact provided
  # 从 artifact 下载本地构建好的 appx 来验证
```

但这就回到了「本地构建」的老问题，只是多了验证。**优先试方案 A 的完整版**。

---

## 四、方案 B：本地测试改用隔离数据目录

### 问题证据（今天三次「本地绿 CI 红」）

| 问题 | 为什么本地看不到 |
|---|---|
| CH11 断言 | LF vs CRLF 换行差异（`core.autocrlf=true`） |
| 卡片顺序 | 本地 `state.toolOrder` 有自定义序，CI 是干净的 |
| 卡片标题 | 本地早期卡片样式没加截断，CI 有 |

**根因**：本地测试用你的真实 `userData`，CI 用干净目录。

### 改法

`scripts/run-tests.js` 已经有 `TEST_TMP`，但只改了 `TEMP`/`TMP`：

```js
// 现在（第 55-56 行）
process.env.TEMP = TEST_TMP;
process.env.TMP = TEST_TMP;
```

补一行：

```js
/* 【为什么也要隔离 userData】Electron 测试会用真实 %APPDATA%\hehe-toolbox，
 * 于是你的自定义 toolOrder / 设置会渗进测试，造成「本地绿、CI 红」。
 * 今天三次踩到这个（CH11 换行 / 卡片顺序 / 卡片标题）。 */
process.env.HEHE_TEST_DATA = path.join(TEST_TMP, 'hehe-userdata');
```

### 风险

**有些测试可能依赖真实数据**。必须先确认：

```bash
# 改完后跑全量，看是否有新失败
npm test
```

如果有测试确实需要真实 userData，那个测试内部自己设置环境变量即可。

**这个方案要先验证再上**，不能盲目改。

---

## 五、方案 C：一条命令跑完发版前所有检查

### 现状

现在要手工串：

```bash
npm run lint
npm run typecheck
node scripts/test-source-assertions.js
npm run test                    # 9 分钟
npm run dist                    # 4 分钟
npm run build:appx              # 4 分钟
npm run verify:appx
npm run check:store
npm run release:check
```

**17~20 分钟，8 条命令，靠记忆。**

### 改法

加两个 npm scripts：

```json
"release:verify": "npm run lint && npm run typecheck && node scripts/test-source-assertions.js && node scripts/test-maintainability-ratchets.js && node scripts/test-features-map.js",
"release:build": "npm run dist && npm run build:appx && npm run verify:appx && npm run check:store",
"release:prep": "npm run release:verify && npm test && npm run release:build && npm run release:check"
```

三条命令覆盖全流程：

| 命令 | 内容 | 耗时 |
|---|---|---|
| `release:verify` | 静态检查（不跑测试） | ~40s |
| `release:build` | 构建三个产物 + 校验 | ~9min |
| `release:prep` | 全部 | ~18min |

**日常用 `release:verify`，发版用 `release:prep`。**

---

## 六、方案 D：加一个「产物新鲜度」检查

### 问题

今天的情况重复出现了很多次：**构建完又改代码，忘了重新构建**。

### 改法

新增 `scripts/check-dist-freshness.js`：

```js
/* 比对 dist 产物的构建时间与最新 commit 时间。
 * 如果 dist 比 HEAD 老，报错并提示重新构建。 */
```

接入 `release:check`（它已有 10 项检查，加第 11 项）。

**判据**（比时间更可靠）：

```
从 appx 里解出 asar，读几个关键文件，与工作区源码逐一比对 sha
```

这比「文件时间」更准确 —— 时间可能因复制而变，内容不会。

我今天临时写的那个检查脚本可以直接固化成正式脚本。

---

## 七、优先级与建议

| 优先级 | 方案 | 理由 | 耗时 |
|---|---|---|---|
| **P0** | **立即重建 dist** | 现有产物全是过期的，传商店就是传 bug | 9 分钟 |
| **P0** | 方案 D（产物新鲜度检查） | 防止再次发生 | 30 分钟 |
| **P1** | 方案 A（appx 进 CI） | 根治「产物与代码脱节」 | 1 小时 + 1 次验证 |
| **P2** | 方案 C（一条命令） | 减少记忆负担 | 10 分钟 |
| **P3** | 方案 B（隔离测试数据） | 减少本地 CI 差异，但要先验证 | 1 小时 |

### 建议执行顺序

**今天**：
1. 重建 dist（`npm run dist && npm run build:appx`）
2. 验证产物新鲜
3. 传商店

**然后**：
4. 加方案 D（新鲜度检查）—— 防止再犯
5. 加方案 C（一条命令）—— 顺手
6. 方案 A 需要一次手动验证 CI 能否构建 appx，建议单独一轮做
7. 方案 B 需要跑全量确认没有测试依赖真实数据

---

## 八、一个更根本的想法

**如果发版频率高**，值得考虑：

**把「构建」和「发布」彻底分离**

```
build.yml（每次 push main 都跑）
    → 构建三个产物 → 上传 artifact（保留 30 天）

release.yml（只在打 tag 时跑）
    → 下载 build.yml 的 artifact
    → 校验 → 推到 Release
```

**收益**：
- 构建不再占用发版时间（提前就绪）
- artifact 可复用，发版时零构建
- 每次 push 都能拿到可用的包，随时能传商店

**成本**：要改两个 workflow，且 artifact 有 30 天保留期

这个改动较大，建议**先做 A/C/D，观察一两个月再决定**。
