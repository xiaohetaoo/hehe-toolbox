# 第 30 轮五小时深查记录（2026-11-28 深夜，未提交）

> 本文记录第 30 轮及其“补修”阶段。随后第 31 轮继续补查，测试/门禁最终值见 `docs/review-round31.md`；本文下方门禁数字为当时阶段值。

## 背景

0.9.8 已提交，工作区干净。本轮从 23:06 起继续做至少 5 小时静态审查，只查代码、不手工跑实机、不派子代理。重点转向多媒体工具：预检阶段切页后仍启动 ffmpeg、`UNIQUE_PATH` 期间多写一张、目录选择器可变导致串目录。

## 修复项

### 1. FFmpeg 安装页保活复用后永久失效

`js/tools/media/ffmpeg-setup.js` 的 `disposed` 在 cleanup 置 true，但没有 `onEnter` 复位：

- `refresh()` 直接 `if (disposed) return`，切回来不再检测；
- 下载按钮点下就 `if (disposed) return`，静默无反应；
- 若切走时正在下载，旧 `finally` 因 `disposed` 跳过按钮/进度复位，页面回来是灰的。

修复：新增 `installRunSeq` 与 `dlJobId`；cleanup 递增序号、退订、KILL 当前下载；`onEnter` 复位 `disposed`、按钮与进度并重新 `refresh()`。下载流事件、`await` 返回、`catch`、`finally` 全部按本轮序号判断，旧轮不再写回新页面或误退新订阅。

### 2. 三个多媒体工具在预检 await 期间切页仍会启动任务

- `audio-cut.js`：`FFMPEG.STATUS` 与 `FS.UNIQUE_PATH` 两段 await 后没有判序号，切页后仍会真正开剪。
- `video-frames.js`：`FFMPEG.STATUS` 与 `DIALOG.OPEN` 选目录后没有判序号，用户选完目录回到页面已经切走，仍会启动截帧。
- `video-trim.js`：`STATUS` 后已判，但 `UNIQUE_PATH` 后没有判，仍会启动 ffmpeg。

修复：每个会改变系统状态的 await 之后都补 `if (runToken !== ...Seq) return;`，让“离开页面”不只丢掉结果，而是不再启动任务。

### 3. 批量图片工具在 `UNIQUE_PATH` 期间多写一张

- `img-compress.js`
- `img-batch.js`
- `img-watermark.js`

三处都在编码后判了一次停止，但随后 `FS.UNIQUE_PATH` 仍是一次 IPC；期间点停止/切页，旧流程仍会写盘。现在在 `UNIQUE_PATH` 返回后、`WRITE_FILE_B64` 之前再判一次 `cancelFlag/token`，命中就 `break`。

### 4. 二维码页离页后旧读图仍写回复用页面

`qr.js` 的 cleanup 原来只 `dropLastUrl()`，没有递增 `loadSeq`；`CLIP.READ_IMAGE` 或图片 `load` 事件在切页后才返回时，会把旧图写进已复用的页面。现在 cleanup 同时 `loadSeq++`，旧 `my` 检查自然失效。

### 5. 批量 OCR 与相似图去重在运行中读可变的目录

`batch-ocr.js` 与 `img-dedup.js` 都是 `let dir` 直接参与 `FS.LIST` 和逐张路径拼接；运行期间用户还能点「选择文件夹…」，`dir` 一变，旧目录的文件名就会被拿去新目录取图。两处都在 run 开头捕获 `const runDir = dir;`，后续只读快照。

## 补修（同一轮收口）

用户随后指出 7 类“离页/复用后旧状态”问题并要求直接修改，以下为代码化结果。

### 6. 截图 OCR 改为显式持有 worker

原实现用 `Tesseract.recognize` 便捷封装，超时/离页时拿不到 worker，旧任务仍占 CPU。现在：

- 新增 `ocrWorker`、`terminateWorker()`、`cancelOcr()`、`clearImageState()`；
- `recognize()` 改用 `Tesseract.createWorker()` + `worker.recognize()`，外层 `OcrGuard.withTimeout`；
- 超时、离页、换图、清空 picker、读盘换图都走 `cancelOcr()`，递增序号并 terminate；
- `cleanup` = `cancelOcr(); loadSeq++; clearImageState()`，同时清 `currentImg`、预览、结果、状态、进度；
- 旧轮 logger/成功/失败/`finally` 都按 `myOcr === ocrRunSeq` 判断，旧 worker 不能写回，也不能清掉新一轮 busy；
- `createWorker` 超时后晚到的 worker 也会被终止。

### 7. 二维码清理后不再留旧结果

换图、清空 picker、图片加载失败、离页释放 blob URL 时，除了清预览，还清 `result.value`；避免“图没了/换了，结果框还是上一张的内容”。

### 8. 图片拼接的失败提示与进行中反馈

- 拼接开始即禁用纵/横按钮、`picker.setLocked(true)`，并显示“正在解码图片 x/N…”；绘制阶段显示“正在绘制 W×H…”；
- 解码失败的 `catch` 先判 `runToken !== stitchSeq`，并用 `decodeFailed` 阻止其余并发解码继续改写提示；旧轮失败静默返回，不再在新页面弹 toast；
- 重复点击给“正在拼接，请稍候”，不再被静默吞掉；
- `finally` 只对当前轮解锁按钮与 picker；`cleanup` 同时复位 `stitching`、按钮、picker、画布。

### 9. FFmpeg 下载在点击时就定下可 kill 的 id

原实现只在首个 `job:stream` 事件里拿 `dlJobId`；点击后立刻切页时 `dlJobId` 仍为 null，cleanup 无法 KILL。现在：

- 渲染层点击时生成纯数字 `reqId`，预先设 `dlJobId = 'dl' + reqId`，并把 `reqId` 传给主进程；
- 主进程 `FFMPEG.DOWNLOAD` 接受 `requestId`，沿用同一个 `dl<数字>` id；
- 安装目录先 `assertOutDir` + `fs.mkdirSync` 同步校验/创建，再 `jobs.set`，既守住 R25-23 的“先校验目录再登记任务”，又让登记与开始下载之间没有 await 空窗；
- cleanup 按预置 id 发 `job:kill`，不再漏杀。

### 10. 保活返回后的状态行

`audio-cut`、`video-frames`、`file-tools` 搜索、`av-convert`、`img-compress`、`video-press`、`video-trim`、`text-tools`、`screen-rec` 增加 `onEnter`，把“已离开页面”类临时状态清掉或转换成“上次录制已停止”；真正的完成/失败信息保留。`lan-scan` 的 `onEnter` 原来只匹配“正在扫描”，补上“已离开页面”，返回后显示“上一次扫描已中断，可重新开始”。

## 测试

新增 `scripts/test-round30-fixes.js`，17 条静态接线断言，全部 PASS：

- R30-01/02/03 三处预检 await 后判序号；
- R30-04 FFmpeg 安装页 onEnter 复位 + 旧下载序号；
- R30-05/06/07 三处 `UNIQUE_PATH` 后停止写盘；
- R30-08 二维码离页作废读图并清掉被 revoke 的预览裂图；
- R30-09/10 批量 OCR 与相似图去重锁定开始目录；
- R30-11 `.field-hint/.field-err` 允许任意断行，防窄窗长路径撑宽；
- R30-12 音视频信息与 EXIF 离页作废旧探测；
- R30-13 截图 OCR 换图或离页后作废旧识别；
- R30-14 图片拼接离页后解除 `stitching` 并作废旧解码；
- R30-15 FFmpeg 下载点击时就定下可 kill 的 job id；
- R30-16 二维码换图/清空/加载失败都清掉旧结果；
- R30-17 图片拼接进行中锁按钮/选择器并给进度文案。

这些都不能用行为断言稳定替代：真实触发要跨 Electron IPC、原生文件选择框、ffmpeg 子进程与 Tesseract worker，测试环境无法重放“对话框停留后切页”的时序。断言上方均写明锁的是哪个回归。

## 门禁

- `npm run lint`：0
- `npm run typecheck`：0
- 完整 `npm run test:count:write`：**227 个脚本 / 2579 条 PASS**
- `npm run test:count -- --no-run`：通过，无文件低于基线
- `test-source-assertions.js`：6/6 PASS；源码断言 1828 条，1364 条已写“锁的是”
- `test-i18n-assertions.js`：229 条 PASS

7 个环境脚本仍按既有原因跳过。

## 启动冒烟

用 `HEHE_SMOKE=1` 启动真实 `main.js`，在隔离用户数据下遍历全部工具页与 home/fav/settings/about：

- `SMOKE_RESULT: pages=111 cssRules=497 PASS`
- `snip.html` / `pin.html` / `ruler.html` 三个辅助窗口均 OK（scripts=3、CSP=on）
- 进程退出码 0

日志：`reports/smoke-round31.log`（`reports/` 已被 `.gitignore` 忽略）。

## 范围

改动：`js/tools/media/ffmpeg-setup.js`、`audio-cut.js`、`video-frames.js`、`video-trim.js`、`img-compress.js`、`img-batch.js`、`img-watermark.js`、`js/tools/qr.js`、`js/tools/media/batch-ocr.js`、`img-dedup.js`、`av-info.js`、`exif-view.js`、`screenshot-ocr.js`、`img-stitch.js`、`js/tools/lan-scan.js`、`text-tools.js`、`file-tools.js`、`css/app.css`、`ipc/media-ffmpeg.js`，以及测试/记录。未 commit、未 push；`docs/copyright/` 与 `dist/` 未触碰。

