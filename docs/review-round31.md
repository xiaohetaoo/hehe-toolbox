# 第 31 轮补查与收口记录（2026-11-29 上午，未提交）

## 背景

第 30 轮已修完上一轮报告的 7 类问题。本轮继续静态补查同一片区域：页面保活后旧轮写回、批量工具收尾状态、同前缀任务抢 id。仍不派子代理、不手工点击实机，验证以源码/行为断言加 `HEHE_SMOKE` 页面遍历为主。

## 补查发现与修复

### 1. 截图 OCR 的迟到回调仍能写进复用页面

上一轮已加 `cancelOcr()` / `clearImageState()`，但选图对话框或剪贴板读图可能在 cleanup 之后才返回：

- 新增 `pageGone`，cleanup 置 true、`onEnter` 复位；
- `handleFile` / `fromBlob` 入口先判 `pageGone`，迟到 blob 不再写预览；
- 读盘失败如果发生在切页后，`handleFile` 直接吞掉错误，不再让调用方的 toast 弹到复用页面。

### 2. 批量图片处理的状态与写盘后追加

- `run()` 开始写“处理中 0/N…”，逐张更新“处理中 i/N…”；
- `WRITE_FILE_B64` 与两次 `STAT` 返回后、以及 `catch` 追加失败行前，都复查 `batchToken`；
- 收尾写“完成/已停止”前再判一次 `batchToken`；
- cleanup 正在跑时写“已离开页面，批量处理已停止”，`onEnter` 清掉这条临时文案；
- `MKDIR` await 后补轮次检查，建目录期间切页不再启动这一轮。

### 3. 相似图片扫描没有轮次隔离

- 新增 `runSeq` / `myRun`；
- `FS.LIST` 返回、逐张解码循环、开始比对前都判轮次；
- 旧轮 `catch/finally` 只复位自己这一轮，不再清掉新一轮的 `running`；
- cleanup 递增序号，正在跑时写“已离开页面，扫描已停止”；`onEnter` 转成“上一次扫描已停止，可重新开始”。

### 4. 图片水印写盘后直接写预览

- `WRITE_FILE_B64` 返回后补 `if (cancelFlag || wmToken !== wmRunSeq) break;`，旧轮不再把第一张的预览和计数写回复用页面；
- 收尾 toast 前判 `wmToken`，旧轮不再把“完成/已停止”弹到别的任务上。

### 5. 图片混淆的旧 finally 会关掉新一轮界面

- `processOne()` 返回后补 `runToken` 检查，切页后不再写预览；
- cleanup 立即复位 `stopBtn` / 进度条 / `picker` 锁；
- `finally` 只在 `runToken === scrambleRunSeq` 时复位，旧轮不再隐藏新一轮的进度、禁用新一轮的停止按钮。

### 6. 两个窗口同时下载 FFmpeg 会抢同前缀任务

`JobPrefix.subscribe('dl', ...)` 原本是“先到先得”：另一个窗口的 `dl` 事件先到，本页就会认领别人的 id，自己的进度条不动。现在：

- `subscribe()` 支持可选 `claimId`，调用方已知任务 id 时从注册那一刻就只认它；
- 只在 `claimId` 确实匹配前缀时预认领，防止传错 id 把订阅锁死；
- FFmpeg 安装页传 `{ claimId: dlJobId }`，与上一轮“点击时预生成 id”配套。

### 7. 目标体积离页后状态还停在“处理中”

- cleanup 正在跑时写“已离开页面，处理已停止”，按钮已按既有逻辑解锁；
- `onEnter` 把它转成“上一次处理已停止，可重新开始”，避免回来看到一条永远不动的状态。

### 8. 批量 OCR 的旧批写回与并发 worker

- 新增 `ocrSeq` / `myRun`：`FS.LIST` 返回、逐张循环、单张 OCR 返回、最终收尾都判批次，旧批不再往复用页面的 `out.value` 追加文本；
- cleanup 递增 `ocrSeq`，正在跑时写“已离开页面，识别已停止”；`onEnter` 转成可重试文案；
- 底层 `Tesseract.recognize` 没有中止接口，cleanup 把 `ocrPending` 置 true 挡住第二批，等旧批 finally 真正结束再放开，避免两个 worker 叠加。

### 9. PDF 处理页与 PDF 转图片的“假卡死”

- `pdf-plus.js` 的水印、提取文字、瘦身三个工具，cleanup 原来只递增序号：旧轮 `finally` 无条件解锁会提前放开新一轮按钮，而按钮在旧轮结束前又一直灰着；
- 三处 `finally` 改为 `if (runToken === xxxRunSeq) runBtn.disabled = false;`，cleanup 补复位按钮与“已离开页面”状态，`onEnter` 转成可重试文案；
- PDF 转图片 `office.js` 的 `rendering` 闸保留到旧循环自己退出，cleanup 改状态、`onEnter` 说明上一批仍在渲染，重入点击也给明确提示而不是静默 return。

### 10. PDF 页面处理的保存框/构建期离开状态残留

- `pdf-pages.js` 的 `saveAs` 构建或保存框期间切页，旧轮因 `pagesRunSeq` 过期直接 return，状态行会永远停在“生成中…”；
- cleanup 补把“生成中…”改成“已离开页面，处理已停止”，`onEnter` 转成“上一次处理已停止，可重新开始”。

## 测试

`scripts/test-round30-fixes.js` 从 17 条扩展到 **25 条**，新增：

- R30-18 批量图片处理离页后不再追加旧结果/旧状态；
- R30-19 相似图片扫描离页后旧轮不再写结果；
- R30-20 水印/混淆写盘后也按轮次收口；
- R30-21 目标体积处理离页后状态行也停下；
- R30-22 批量 OCR 离页后旧批结果不再追加，且 `ocrPending` 挡住并发 worker；
- R30-23 PDF 三个处理页离页后按钮与状态一起复位；
- R30-24 PDF 转图片离页后不再假装还在渲染，重入有明确提示；
- R30-25 PDF 页面处理离页后状态行不再停在“生成中”。

`scripts/test-job-subscribe.js` 增加 7h：`claimId` 预认领不会被同前缀任务抢走，现 **8 条 PASS**。

## 门禁

- `npm run lint`：0
- `npm run typecheck`：0
- 完整 `npm run test:count:write`：**227 个脚本 / 2588 条 PASS**，基线重拍
- `test-source-assertions.js`：6/6 PASS；源码断言 **1861** 条，**1397** 条已写“锁的是”
- `test-i18n-assertions.js`：229 条 PASS
- `test-round30-fixes.js`：25/25 PASS
- `test-job-subscribe.js`：8/8 PASS

7 个环境脚本仍按既有原因跳过。

## 启动冒烟

`HEHE_SMOKE=1` 真实 `main.js`，隔离用户数据：

- `SMOKE_RESULT: pages=111 cssRules=497 PASS`
- `snip.html` / `pin.html` / `ruler.html` 均 OK（scripts=3、CSP=on）
- 退出码 0

日志：`reports/smoke-round31b.log`（已被 `.gitignore` 忽略）。

## 范围

本轮改动：`js/tools/media/screenshot-ocr.js`、`img-batch.js`、`img-dedup.js`、`img-watermark.js`、`img-scramble.js`、`batch-ocr.js`、`ffmpeg-setup.js`、`js/tools/target-size.js`、`js/tools/pdf-plus.js`、`js/tools/pdf-pages.js`、`js/tools/office.js`、`js/job-prefixes.js`、`ipc/media-ffmpeg.js`、`scripts/test-round30-fixes.js`、`scripts/test-job-subscribe.js`、`scripts/test-temp-and-ocr.js`、`scripts/assertions-baseline.json`，以及记录。

未 commit、未 push；`docs/copyright/` 与 `dist/` 未触碰。限制：没有真实点击 FFmpeg 下载、水印/混淆批量处理或 OCR，冒烟只验证页面加载无异常；具体写盘/识别链路由静态与行为断言覆盖。
