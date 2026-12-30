# 审查记录索引

审查记录按轮次增长，单文件已经不适合继续追加。新记录放 `docs/reviews/round-XX.md`，本文件只做索引和范围说明。

## 现有记录

- `docs/archive/reviews/`（29 份，涵盖第 2 轮至第 45 轮，原根目录 `review-round*.md` 已归档）— 逐篇摘要索引见 [`docs/archive/reviews/README.md`](../archive/reviews/README.md)；完整清单与链接见 [`docs/README.md`](../README.md) 的「历次深查」表。
- `docs/archive/reviews/review-round35.md` — 第 35 轮（R127–R182 的集中审查、修复、门禁与人工点验清单）。这是历史合并记录，保留不动。
- `docs/reviews/round-36.md` — 第 36 轮（R183–R195：媒体/文件页异常收口、`FS.RENAME` 同目录守卫、目录搬家未知体积、取色器生命周期与边缘布局、定时备份路径包含判断；R194+ 追加定时清理/复制链接安全、备份目标重构与历史/调度入口、空目录并发、剪贴板大小写等；R195 追加下载/复制/原子写目标身份保护、定时备份停止等待与垃圾清理互斥）。
- R196 之后的逐轮事实记录统一追加在 [`docs/quality-99-plan-status.md`](../quality-99-plan-status.md)（截至 R488），该文件顶部有最新状态摘要与历史快照说明。
- `docs/release-notes/v0.10.4.md` — 0.10.4 的对外更新日志（历史条目，用于示例索引关系）。

## 分层约定

1. 每轮新建一个 `docs/reviews/round-XX.md`，只写本轮：审查口径、修复清单、门禁结果、未修项变化；后续连续轮次也可记入 `docs/quality-99-plan-status.md` 并在此索引。
2. 已修复条目在下一版 release notes 里压缩成用户能看懂的一行；审查记录不复制 release notes。
3. 未修项统一进 `docs/known-issues.md`，审查记录只引用编号，不重复长文。
4. 人工点验进 `docs/manual-verification.md`，按“环境 / 步骤 / 预期 / 结果”记录。
5. 历史长文不再追加新轮次；需要补历史时在索引里加一行链接。
