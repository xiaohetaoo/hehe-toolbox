# hehe-toolbox（核核工具箱）项目约定

> 工作区：`D:\zcode\hehe` · 版本：`0.10.1` · 更新：2026-11-29
> 本文件记录**项目重要事项与协作约定**（协作规则第 3 条）。
> 完整交接文档在 `D:\dsh\hehe-tool.md`（架构、逐域说明、踩坑大全、发版流程）。

## 一、协作约定（用户 2026-11-18 明确，2026-11-21 补充第 5、6 条）

1. **任何上传到网络的操作都要经过用户同意**
   - 包括 `git push`、推送 tag、发 Release、上传任何文件到网络。
   - “这次先同意”只对那一次有效；下一次仍需明确许可。
   - 本地 commit 不受限，但推送前必须取得许可。
2. **不要乱往工作区外放文件；临时文件记得删除**
   - 临时产物只放工作区内（`.tmp-*` 等临时目录，用完即删）。
   - 允许清理：`.tmp-*/`、`reports/`、`.shots/`、`*.log`（测试/调试产物，可重建）。
   - **不要删**：`dist/`（用户要求的产物固定位置）、`node_modules/`。
   - 例外：告警/审查文档等长期资料放工作区 `docs/`；用户指定的外部文档
     （如 `D:\dsh\hehe-tool.md`）按用户要求维护。
3. **工作区要有 `项目名称.md` 记录重要事项与约定** —— 即本文件。
4. **版本号规则**（见下节）。
5. **工具或功能坏了、解决不了要向用户报告** —— 不静默绕过，不把失败伪装成成功。
6. **不要默认用户什么都会** —— 专业术语首次出现要解释（例如：IPC = 进程间通信，
   portable = 免安装便携版，artifact = 构建产物）。
7. **先了解本机有哪些工具，选趁手的用**（2026-11-24 新增）
   - 动手前先盘点可用程序，不要拿着不顺手的工具硬做，也不要为了一个已装好的功能去装新的。
   - 本机清单见「七、本机可用工具」；环境变化后先复跑那份盘点命令再下结论。

## 二、版本号规则（2026-11-18 修订，覆盖旧规则）

格式 `x.y.z`，从 `0.0.1` 开始：

- **末位（z）只能是 0–9**，满 10 向中位进 1：`0.0.9 → 0.1.0`、`0.1.9 → 0.2.0`、
  `0.0.14 → 0.1.4`。
- **中位（y）可以 ≥10**，**不**向最大位进位：**`0.9.9 → 0.10.0`**（不是 1.0.0）、
  `0.10.9 → 0.11.0`、`0.99.9 → 0.100.0`。
- **最大位（x = major）只有得到用户明确允许才能升**：脚本必须同时给
  `--major` 与 `--approved`，否则拒绝（`node scripts/version.js --major --approved --write`）。
- 校验/预览/写入：
  ```bash
  node scripts/version.js              # 校验 package.json 当前版本
  node scripts/version.js --next       # 预览下一版（只动末位/中位）
  node scripts/version.js --next --write
  node scripts/version.js --major --approved --write   # 升最大位（需用户允许）
  ```
- 历史版本按旧规则发布（0.8.9 → 0.9.0），**新规则从 0.9.1 起生效**，不回改历史。

## 三、发版流程（与协作约定 1 配合）

1. 本地全绿：`npm test`（**240 脚本 / 2757 断言基线**；dist 与 package 同版本时会多跑 test-packaged-assets 的 27 条）+ `npm run lint` + `npm run typecheck`；
2. 升版本：`node scripts/version.js --next --write` + 同步 `package-lock.json`；
3. 写 `docs/release-notes/vX.Y.Z.md`（≥400 字）；
4. commit → **先问用户** → push → 等 CI 绿；
5. **再问用户** → `git tag -a vX.Y.Z` → push tag → Release workflow 自动构建发布；
6. 发布后：`npm run dist:fetch vX.Y.Z`（并行下载 + 官方 digest 双校验）、
   `npm run dist:verify`（产物内修复点校验）、更新本文件与断言基线。

**发布提速（v0.9.8 起）**
- CI：断言数守卫改为读上一步落盘的日志（`--no-run`），不再重跑全量 ——
  实测 CI 从 608s 降到 **374s**。
- Release：自动判断是否跳过全量测试。条件是「同一 commit 有 CI 成功 run」
  **且**「该 CI run 的 head_sha == tag SHA」，任一不满足就老实跑全量。
  `FORCE_RELEASE_TESTS=1` 可强制全量。
  > 注意别用 `commits/{sha}/check-runs` 查 CI 状态 —— 它返回的 name 是 **job 名**
  > （本仓库是 `check`），不是 workflow 名，用它过滤永远匹配不到。
- `scripts/fetch-dist.js` 是并行下载（实测比串行快 42%）。
  **调用时不要用 `| Select-Object -First N`** —— PowerShell 提前关管道会让
  Node 收到 SIGPIPE 被掐掉，留下 0 字节 .part，而退出码是 Select-Object 的。

## 四、质量门禁（改代码前必读）

- 每次改动跑针对性测试；提交前 `npm test` 全绿、lint/typecheck 0。
- 断言基线：`scripts/assertions-baseline.json`，改测试后 `npm run test:count:write` 重拍；
  守卫只允许涨、不允许悄悄变少。
- 源码断言必须写「锁的是」（SA-4）：锁哪个历史回归 + 为什么不能行为化；
  能用行为断言就别用源码断言；读源码一律走 `readSrc/readTree/readMain`（SA-3）。
- 新 IPC 通道必须同步 `lib/channels.js` + `js/channels.js`（`MIGRATION.TOTAL` 对账），
  否则 `test-channels-sync` 红。
- 受保护操作（删文件、改注册表、电源、ACL、还原点删除等）必须走
  `CAP_GATED_CHANNELS` 门禁；破坏性分支必须 fail-closed，不能默认到更破坏的选项。
- 用户可见文案会原样渲染：不要用 Markdown 星号；图标用 `window.ui.icon()` 不用 emoji。

## 五、关键文件

| 文件 | 作用 |
|---|---|
| `main.js` / `ipc/*` | 主进程与 IPC 域 |
| `js/tools/*` | 111 个工具页 |
| `lib/*` | 纯逻辑（可单测，不 require electron） |
| `scripts/` | 测试 / 构建 / 发布脚本 |
| `docs/review-round*.md` | 历轮审查记录（含证据与排除的误报） |
| `docs/release-notes/` | 每版发布说明 |
| `dist/` | 产物固定位置（勿删；当前为 0.9.7 的 Portable exe + zip） |
| `D:\dsh\hehe-tool.md` | 完整交接文档（外部，用户指定维护） |

## 六、当前状态（2026-11-29 核对）

- 版本 `0.10.1`，tag `v0.10.1` → `55bf12e`；HEAD 与 origin/main 同步。
- Release：https://github.com/xiaohetaoo/hehe-toolbox/releases/tag/v0.10.1
  （zip 153.82 MB + exe 99.13 MB）
- **页面生命周期迁移完成**：**35 个页面全部接入** `registerPageLifecycle`，
  `js/tools` 下**已无任何页面使用裸 `App.onCleanup`**（剩余统计 = 0）。
  每个页面都保留「模块未加载则退回原实现」的分支。
- 质量门禁：`npm test` **240 脚本 / 2757 PASS / 0 失败 / 7 环境跳过**，
  lint 0、typecheck 0；断言基线 **2757**（240 文件）。
- `dist/` 已是 0.10.1 两个产物，产物校验 **5/5 通过**（R1~R5）。
- **发布流程**：CI 断言数守卫读日志不重跑；Release 自动判断是否复用 CI 结果。
  v0.10.1 实测 Release 用 **5 分 6 秒**，跳过生效。
- 待办：
  · **「任务续跑」的默认行为仍未启用** —— 分级判据（kill/bg/long）与
    任务指示器都已就绪，但要真正启用需逐页调整 + 真机验证
    「切页 → 任务继续 → 指示器显示 → 可取消」完整链路。
  · **所有迁移只做了静态验证 + 单元测试，没有在真实 Electron 里
    逐页点过「切页 → 回来」的完整交互。**
  · 备份只做全量，不做增量对比。
  · 快捷键只接入 2 个全局键，页面内快捷键未纳入。

### 第 32 轮补查（2026-11-29，未提交）

对上面那句“已无任何页面使用裸 `App.onCleanup`”做了独立复核：**当时并不成立**，
`js/tools/text-tools.js` 的朗读仍是裸注册。本轮按迁移后的形态重修了 5 处：

- `lib/page-lifecycle.js` 的 `killJobs()` 会把同页面其他轮登记的任务也摘掉，
  真正离页时不再 kill —— 改为只摘本轮；
- `img-compress` 的 onEnter 被写在 `if (lc) / else` 互斥分支里，`create()`
  又没传 onEnter，复用回来清不掉“已离开页面”；
- `av-info` 探测中离页只递增序号、不收 loading 占位，回来是永久转圈；
- `exif-view` 分析中离页只清空结果，回来一片空白且 picker 仍显示已选照片；
- `text-tools` 朗读迁入 `registerPageLifecycle('text-speak', …)`，保留无模块回退。

配套：新增 `scripts/test-round32-fixes.js`（5 条，R32-02 经“回滚→FAIL→还原”
验证有效）；`test-round30-fixes.js` 的 R30-12 改为判“离页递增序号”的语义、
不再绑死旧的 `App.onCleanup` 形态；`js/tools/i18n.js` 补 `exif` 的中断文案英文词条。

门禁（未提交状态）：lint 0、typecheck 0、**241 脚本 / 2762 PASS / 0 失败 / 7 环境跳过**，
基线重拍为 2762；冒烟 `pages=112 cssRules=506 PASS`，AUX 三页 CSP 正常。

