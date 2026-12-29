'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["ChunkRender"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.render = render;
  function defaultSchedule(fn) {
      let done = false;
      let timer = null;
      const run = () => { if (done)
          return; done = true; if (timer)
          clearTimeout(timer); fn(); };
      const raf = globalThis.requestAnimationFrame;
      if (typeof raf === 'function') {
          try {
              globalThis.requestAnimationFrame(run);
          }
          catch (e) { /* 退到定时器兜底 */ }
          timer = setTimeout(run, 50);
          return;
      }
      setTimeout(run, 16);
  }
  function render(opts) {
      const container = opts.container;
      const total = Math.max(0, Number(opts.total) || 0);
      const chunkSize = Math.max(1, Number(opts.chunkSize) || 60);
      const schedule = typeof opts.schedule === 'function' ? opts.schedule : defaultSchedule;
      const cancelled = typeof opts.isCancelled === 'function' ? opts.isCancelled : () => false;
      let i = 0;
      function step() {
          if (cancelled())
              return;
          const end = Math.min(total, i + chunkSize);
          const doc = container.ownerDocument;
          if (doc && typeof doc.createDocumentFragment === 'function') {
              const frag = doc.createDocumentFragment();
              for (; i < end; i++) {
                  const row = opts.buildRow(i);
                  if (row)
                      frag.appendChild(row);
              }
              container.appendChild(frag);
          }
          else {
              for (; i < end; i++) {
                  const row = opts.buildRow(i);
                  if (row)
                      container.appendChild(row);
              }
          }
          if (cancelled())
              return;
          if (typeof opts.onBatch === 'function')
              opts.onBatch();
          if (i < total)
              schedule(step);
          else if (typeof opts.onDone === 'function')
              opts.onDone();
      }
      step();
  }

  return exports;
});
