'use strict';
/* 三个批量工具的取消守卫测试 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const { t, done, ROOT } = require('./lib/harness');

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/* 通用断言：有 cancelFlag 声明、循环里有 break、有停止按钮、收尾复位 */
function checkCancel(rel, loopRe, btnName) {
  const s = read(rel);
  /* 锁的是：cancelFlag 声明存在（漏了会成隐式全局，严格模式下抛错） */
  assert.ok(/let cancelFlag/.test(s), rel + ' 缺 let cancelFlag 声明');
  /* 锁的是：循环内必须检查标志 —— 只声明不检查等于没有取消能力。 */
  const loopMatch = s.match(loopRe);
  assert.ok(loopMatch, rel + ' 找不到批量循环');
  const loopStart = loopMatch.index;
  const loopEnd = s.indexOf('        }', loopStart);
  const loopBody = s.slice(loopStart, loopEnd > 0 ? loopEnd : loopStart + 3000);
  /* 锁的是：循环内检查标志的那一行 —— 只声明不检查等于没有取消能力。
   * 【接受两种形态】纯 cancelFlag 判断，或 cancelFlag 与 per-run token 的组合
   * （R16 起 img-compress 同时判 token，让"离开页面后重开"也能中断旧循环）。
   * 两者都满足"循环内会因取消而中断"这一契约。 */
  /* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
  assert.ok(/if \(cancelFlag\s*(?:\|\|[^)]*)?\)\s*break/.test(loopBody),
    rel + ' 循环内缺 cancelFlag break');
  /* 锁的是：停止按钮存在且点击置位标志。
   * 【判据兼容 i18n 迁移（第十七轮）】接了双语的页写成 btn(T('停止'), …)，
   * 撕掉 T( 就对不上了。两种形态都认：btn('停止' / btn(T('停止'。 */
  assert.ok(new RegExp("btn\\((?:T\\()?'" + btnName + "'").test(s), rel + ' 缺停止按钮');
  /* 锁的是：按钮点击必须置位标志（否则按钮是个空壳）。 */
  assert.ok(/cancelFlag = true/.test(s), rel + ' 停止按钮应置位 cancelFlag');
}

t('BC1 img-compress 有停止能力', () => {
  checkCancel('js/tools/media/img-compress.js', /for \(let i = 0; i < paths\.length; i\+\+\)/, '停止');
});

t('BC2 img-watermark 有停止能力', () => {
  checkCancel('js/tools/media/img-watermark.js', /for \(let i = 0; i < paths\.length; i\+\+\)/, '停止');
});

t('BC3 batch-ocr 有停止能力', () => {
  checkCancel('js/tools/media/batch-ocr.js', /for \(const it of imgs\)/, '停止');
});

t('BC4 三个工具的收尾都复位标志与按钮', () => {
  /* 锁的是：取消后再跑第二次 —— 标志没复位的话第二次直接 break，
   * 表现为「停止之后再也压不动」。 */
  for (const rel of ['js/tools/media/img-compress.js', 'js/tools/media/img-watermark.js',
    'js/tools/media/batch-ocr.js']) {
    const s = read(rel);
    /* 锁的是：收尾没有复位 cancelFlag —— 第二次运行会直接 break，
     * 表现为「停止过一次之后再也压不动」。 */
    const resets = (s.match(/cancelFlag = false/g) || []).length;
    /* 锁的是：收尾复位标志 —— 没有它第二次运行直接 break。 */
    assert.ok(resets >= 1, rel + ' 缺 cancelFlag 复位');
    /* 锁的是：收尾复位停止按钮 —— 没有它第二次运行时按钮仍是禁用。 */
    assert.ok(/stopBtn\.disabled = true|ocrStopBtn\.disabled = true|wmStopBtn\.disabled = true/.test(s),
      rel + ' 缺停止按钮复位');
  }
});

t('BC5 批量 OCR 停止/离页会立即终止显式 worker（行为测试）', async () => {
  const src = read('js/tools/media/batch-ocr.js');
  const mkEl = (tag) => {
    const e = { tag, children: [], style: {}, disabled: false, value: '', textContent: '', isConnected: true, className: '',
      appendChild(c) { this.children.push(c); return c; }, addEventListener() {}, hide() {}, show() {}, set() {} };
    return e;
  };
  const buttons = [], toasts = [], spans = [], cleanups = [], enters = [];
  let registered = null, pendingReject = null, terminates = 0, recognizes = 0;
  const h = (tag, attrs, ...kids) => {
    const e = mkEl(tag);
    if (attrs && attrs.class) e.className = attrs.class;
    if (attrs && attrs.value != null) e.value = attrs.value;
    if (tag === 'select' && !e.value) e.value = 'chi_sim+eng';
    for (const k of kids) if (k != null && typeof k !== 'string') e.appendChild(k);
    if (tag === 'span' && e.className === 'field-hint') spans.push(e);
    return e;
  };
  const div = (...args) => { const e = mkEl('div'); for (const a of args) if (a && typeof a === 'object') e.appendChild(a); return e; };
  const btn = (text, cls, fn) => { const e = mkEl('button'); e.textContent = text; e.disabled = false; e.click = () => fn && fn(); buttons.push(e); return e; };
  const progressEl = () => { const e = mkEl('progress'); return { el: e, hide() {}, show() {}, set() {} }; };
  const Channels = require('../lib/channels.js');
  const ctx = {
    h, window: null, console, setTimeout, clearTimeout, Promise, Map, Set, Date, Object, Error, String, Number, Array, RegExp,
  };
  ctx.window = ctx;
  ctx.Channels = Channels;
  /* 状态行语义状态（js/status.js）的轻量替身：mock 元素没有 DOM 属性表，只挂普通字段。 */
  ctx.Status = {
    set(el, st, text) { if (el) { el.__st = st; if (text !== undefined) el.textContent = text; } return el; },
    get: (el) => (el && el.__st) || 'idle',
    is: (el, ...sts) => sts.includes((el && el.__st) || 'idle'),
    isRunning: (el) => ((el && el.__st) || 'idle') === 'running',
    isFinished: (el) => ['done', 'error', 'cancelled'].includes((el && el.__st) || 'idle'),
    clear(el) { if (el) { el.__st = 'idle'; el.textContent = ''; } return el; },
  };
  ctx.Registry = { register: (d) => { registered = d; } };
  ctx.ui = { div, btn, toast: (...a) => toasts.push(a), progressEl };
  ctx.api = {
    invoke: async (ch, a, b) => {
      if (ch === Channels.CHANNELS.DIALOG.OPEN) return ['C:\\imgs'];
      if (ch === Channels.CHANNELS.FS.LIST) return [{ name: 'a.png' }, { name: 'b.png' }];
      if (ch === Channels.CHANNELS.FS.READ_FILE_B64) return { b64: 'AA==' };
      if (ch === Channels.CHANNELS.FS.WRITE_TEXT) return true;
      return null;
    },
    errText: (e) => String((e && e.message) || e),
  };
  ctx.MediaShared = { imgDataUrl: () => 'data:image/png;base64,AA==' };
  ctx.Vendor = { ensure: async () => {} };
  ctx.OcrGuard = require('../lib/ocr-guard');
  ctx.PageLifecycle = null;
  ctx.App = { onCleanup: (fn) => cleanups.push(fn), onEnter: (fn) => enters.push(fn) };
  ctx.Tesseract = {
    createWorker: async () => ({
      recognize() {
        recognizes++;
        return new Promise((resolve, reject) => { pendingReject = reject; });
      },
      terminate() {
        terminates++;
        if (pendingReject) { const r = pendingReject; pendingReject = null; r(new Error('worker terminated')); }
        return Promise.resolve();
      },
    }),
  };
  const page = mkEl('div');
  vm.runInNewContext(src, ctx);
  registered.render(page);
  buttons.find((b) => b.textContent === '选择文件夹…').click();
  await new Promise((r) => setTimeout(r, 20));
  const start = buttons.find((b) => b.textContent === '开始批量识别');
  const stop = buttons.find((b) => b.textContent === '停止');
  const waitFor = async (fn, ms, what) => {
    const t0 = Date.now();
    while (!fn()) {
      if (Date.now() - t0 > ms) throw new Error('等待超时：' + what);
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  /* 第一轮：识别卡在 never-settling promise 上，点停止必须立即终止并复位按钮 */
  start.click();
  await waitFor(() => recognizes === 1, 1000, '第一张开始识别');
  if (!start.disabled || stop.disabled) throw new Error('识别中按钮状态不对');
  const tStop = Date.now();
  stop.click();
  await waitFor(() => !start.disabled && terminates >= 1, 1200, '停止后复位');
  if (Date.now() - tStop > 1000) throw new Error('停止等待超过 1 秒（没有真正中止）');
  /* 第二轮：离页清理也必须立即 terminate worker，并更新状态行 */
  start.click();
  await waitFor(() => recognizes === 2, 1000, '第二轮开始识别');
  const tLeave = Date.now();
  cleanups.forEach((fn) => fn());
  await waitFor(() => terminates >= 2 && !start.disabled, 1200, '离页后终止');
  if (Date.now() - tLeave > 1000) throw new Error('离页等待超过 1 秒（没有真正中止）');
  if (!/已离开页面/.test(spans[1].textContent || '')) throw new Error('离页状态行没有更新：' + spans[1].textContent);
});

done();
