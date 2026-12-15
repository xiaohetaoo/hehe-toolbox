'use strict';
/* 把各任务发的 job:progress 归一成 0~100。
 *
 * 主进程没有统一的进度协议：哈希发 done/total，下载发 pct，备份发
 * files/size，扫描发 done/total。任务中心只关心"这条事件能不能让进度条
 * 前进"，所以这里只做一件事：从已知字段里取一个可信的百分比。
 *
 * 不猜：字段缺失、total<=0、值不是有限数时返回 null，调用方保留上一次
 * 进度，而不是把进度条打回 0。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JobProgress = api;
})(/** @type {any} */ (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  function percentOf(event) {
    if (!event || typeof event !== 'object') return null;

    const clamp = (n) => Math.max(0, Math.min(100, Math.round(n)));

    if (Number.isFinite(event.percent)) return clamp(event.percent);
    if (Number.isFinite(event.pct)) return clamp(event.pct);
    if (Number.isFinite(event.progress)) return clamp(event.progress);

    if (Number.isFinite(event.done) && Number.isFinite(event.total) && event.total > 0) {
      return clamp((event.done / event.total) * 100);
    }
    if (Number.isFinite(event.files) && Number.isFinite(event.totalFiles) && event.totalFiles > 0) {
      return clamp((event.files / event.totalFiles) * 100);
    }
    return null;
  }

  /** 从事件里取任务 id；没有 id 的进度无法归属，调用方应忽略。 */
  function idOf(event) {
    return (event && typeof event.id === 'string' && event.id) ? event.id : null;
  }

  return { percentOf, idOf };
});
