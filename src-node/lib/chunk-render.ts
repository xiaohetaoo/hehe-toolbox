/* 分批渲染长列表：首屏同步渲染第一批，其余每帧追加一批（TypeScript 源）。 */
export interface ChunkContainer {
  ownerDocument?: Document | null;
  appendChild(node: Node): unknown;
}

export interface ChunkRenderOptions {
  container: ChunkContainer;
  total: number;
  buildRow: (i: number) => Node | null | undefined | false;
  chunkSize?: number;
  schedule?: (fn: () => void) => void;
  isCancelled?: () => boolean;
  onBatch?: () => void;
  onDone?: () => void;
}

function defaultSchedule(fn: () => void): void {
  let done = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const run = (): void => { if (done) return; done = true; if (timer) clearTimeout(timer); fn(); };
  const raf = globalThis.requestAnimationFrame;
  if (typeof raf === 'function') {
    try { globalThis.requestAnimationFrame(run); } catch (e) { /* 退到定时器兜底 */ }
    timer = setTimeout(run, 50);
    return;
  }
  setTimeout(run, 16);
}

export function render(opts: ChunkRenderOptions): void {
  const container = opts.container;
  const total = Math.max(0, Number(opts.total) || 0);
  const chunkSize = Math.max(1, Number(opts.chunkSize) || 60);
  const schedule = typeof opts.schedule === 'function' ? opts.schedule : defaultSchedule;
  const cancelled = typeof opts.isCancelled === 'function' ? opts.isCancelled : (): boolean => false;
  let i = 0;

  function step(): void {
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