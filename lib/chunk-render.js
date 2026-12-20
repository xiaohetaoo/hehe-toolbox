'use strict';
/* 分批渲染长列表：首屏同步渲染第一批（小列表一次画完），其余每帧追加一批。
 * isCancelled 由调用方用递增 token 判定，重建列表时旧批次立即停止。 */
(function (root, factory) {
  const API = factory();
  if (typeof module === 'object' && module.exports) module.exports = API;
  else {
    /** @type {any} */ (root).ChunkRender = API;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function defaultSchedule(fn) {
    const raf = globalThis.requestAnimationFrame;
    if (typeof raf === 'function') globalThis.requestAnimationFrame(fn);
    else setTimeout(fn, 16);
  }
  /**
   * @param {{container:any, total:number, buildRow:(i:number)=>any,
   *   chunkSize?:number, schedule?:(fn:Function)=>void,
   *   isCancelled?:()=>boolean, onBatch?:()=>void, onDone?:()=>void}} opts
   */
  function render(opts) {
    const container = opts.container;
    const total = Math.max(0, Number(opts.total) || 0);
    const chunkSize = Math.max(1, Number(opts.chunkSize) || 60);
    const schedule = typeof opts.schedule === 'function' ? opts.schedule : defaultSchedule;
    const cancelled = typeof opts.isCancelled === 'function' ? opts.isCancelled : () => false;
    let i = 0;
    function step() {
      if (cancelled()) return;
      const end = Math.min(total, i + chunkSize);
      const doc = container.ownerDocument;
      if (doc && typeof doc.createDocumentFragment === 'function') {
        const frag = doc.createDocumentFragment();
        for (; i < end; i++) {
          const row = opts.buildRow(i);
          if (row) frag.appendChild(row);
        }
        container.appendChild(frag);
      } else {
        for (; i < end; i++) {
          const row = opts.buildRow(i);
          if (row) container.appendChild(row);
        }
      }
      if (cancelled()) return;
      if (typeof opts.onBatch === 'function') opts.onBatch();
      if (i < total) schedule(step);
      else if (typeof opts.onDone === 'function') opts.onDone();
    }
    step();
  }
  return { render };
});
