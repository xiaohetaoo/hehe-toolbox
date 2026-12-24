'use strict';
/* 统一拖放组件（js/paste-drop.js）行为回归：
 * 文件读取、扩展名过滤、多文件/单文件、全局拖入队列消费、拖拽事件阻止冒泡。 */
const assert = require('assert');
const path = require('path');
const vm = require('vm');
const { t, done, readSrc: readProject } = require('./lib/harness');

const SRC = readProject('js/paste-drop.js');

function makeCtx() {
  const calls = { invoke: [], toast: [], read: [] };
  const listeners = {};
  const cls = new Set();
  const page = {
    isConnected: true,
    dataset: {},
    classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), has: (c) => cls.has(c) },
    addEventListener: (name, fn) => { listeners[name] = fn; },
    contains: () => false,
  };
  const ctx = {
    setTimeout,
    page,
    listeners,
    cls,
    calls,
    DropOpen: null,
    ui: { toast: (m, ty) => calls.toast.push({ m, ty }) },
    api: {
      invoke: async (channel, p) => { calls.invoke.push({ channel, p }); return { content: 'FILE:' + path.basename(p), size: 10, encoding: 'utf8' }; },
      errText: (e) => String(e && e.message || e),
      getPathForFile: (f) => f.path || '',
    },
    Channels: { CHANNELS: { FS: { READ_TEXT: 'fs:read-text' } } },
  };
  ctx.window = ctx;
  vm.runInNewContext(SRC, ctx);
  return ctx;
}

t('PasteDrop 基础工具函数与 attach 挂载', () => {
  const c = makeCtx();
  assert.strictEqual(c.PasteDrop.baseName('C:\\a\\b\\note.md'), 'note.md');
  assert.strictEqual(c.PasteDrop.baseName('/tmp/x.txt'), 'x.txt');
  assert.strictEqual(c.PasteDrop.extOf('A.MD'), 'md');
  assert.strictEqual(c.PasteDrop.extOf('noext'), '');
  const api = c.PasteDrop.attach(c.page, { toolId: 't1', accept: ['txt', 'md'], onFiles: () => {} });
  assert.ok(api && typeof api.acceptPaths === 'function');
  assert.strictEqual(c.page.dataset.pasteDrop, '1');
  assert.strictEqual(typeof c.page.__consumePendingDrop, 'function');
});

t('PasteDrop 读取文本文件并按扩展名过滤，不支持的类型给出提示', async () => {
  const c = makeCtx();
  const got = [];
  const api = c.PasteDrop.attach(c.page, { toolId: 't1', accept: ['txt', 'md'], single: true, onFiles: (e) => got.push(e) });
  await api.acceptPaths(['C:\\x\\a.txt'], []);
  assert.strictEqual(got.length, 1);
  assert.strictEqual(got[0][0].text, 'FILE:a.txt');
  assert.strictEqual(got[0][0].name, 'a.txt');
  await api.acceptPaths(['C:\\x\\b.exe'], []);
  assert.strictEqual(got.length, 1, '.exe 不应进入 onFiles');
  assert.ok(c.calls.toast.some((x) => /不支持的文件类型/.test(x.m) && /\.txt、\.md/.test(x.m)), '应提示支持的类型');
});

t('PasteDrop 单文件模式只取第一个，多文件模式全部传递', async () => {
  const c = makeCtx();
  const single = [];
  const api1 = c.PasteDrop.attach(c.page, { toolId: 't1', accept: ['txt'], single: true, onFiles: (e) => single.push(e) });
  await api1.acceptPaths(['C:\\a.txt', 'C:\\b.txt'], []);
  assert.strictEqual(single.length, 1);
  assert.strictEqual(single[0].length, 1);
  assert.strictEqual(single[0][0].name, 'a.txt');

  const c2 = makeCtx();
  const multi = [];
  const api2 = c2.PasteDrop.attach(c2.page, { toolId: 't2', accept: ['txt'], multiple: true, onFiles: (e) => multi.push(e) });
  await api2.acceptPaths(['C:\\a.txt', 'C:\\b.txt'], []);
  assert.strictEqual(multi[0].length, 2);
  assert.strictEqual(multi[0].map((x) => x.name).join(','), 'a.txt,b.txt');
});

t('PasteDrop 消费全局 pendingDrop 队列，onFiles 返回 false 时不弹成功提示', async () => {
  const c = makeCtx();
  let pending = { toolId: 't1', paths: ['C:\\p\\z.txt'], exts: ['txt'], at: 1 };
  c.DropOpen = { takePending: (id) => { if (id !== 't1') return null; const p = pending; pending = null; return p; } };
  const got = [];
  const api = c.PasteDrop.attach(c.page, { toolId: 't1', accept: ['txt'], single: true, silent: true, onFiles: (e) => { got.push(e); return false; } });
  await c.page.__consumePendingDrop('t1');
  assert.strictEqual(got.length, 1);
  assert.strictEqual(got[0][0].text, 'FILE:z.txt');
  assert.ok(!c.calls.toast.some((x) => x.ty === 'success'));
  await api.acceptPaths(['C:\\p\\none.txt'], []);
  assert.strictEqual(got.length, 2);
});

t('PasteDrop drop 事件阻止冒泡、高亮开关与目录直传', async () => {
  const c = makeCtx();
  const dirs = [];
  c.PasteDrop.attach(c.page, { toolId: 'media-tool', directory: true, silent: true, onFiles: (arr) => dirs.push(arr) });
  const drag = { dataTransfer: { types: ['Files'] }, preventDefault() { this.pd = true; }, stopPropagation() { this.sp = true; }, relatedTarget: null };
  c.listeners.dragenter(drag);
  assert.ok(drag.pd && drag.sp);
  assert.ok(c.cls.has('paste-drop-over'));
  c.listeners.dragleave(drag);
  assert.ok(!c.cls.has('paste-drop-over'));
  const drop = {
    dataTransfer: { types: ['Files'], files: [{ path: 'D:\\imgs' }] },
    preventDefault() { this.pd = true; }, stopPropagation() { this.sp = true; },
  };
  await c.listeners.drop(drop);
  assert.ok(drop.pd && drop.sp);
  assert.strictEqual(dirs.length, 1);
  assert.strictEqual(dirs[0][0].path, 'D:\\imgs');
});

t('PasteDrop 13 个目标工具页全部接入', () => {
  const targets = ['text-stats', 'text-batch', 'case-convert', 'csv-json', 'local-notes', 'json-format', 'regex-test', 'html-entity', 'unicode-convert', 'diff-tool', 'markdown-preview', 'diff3', 'img-dedup'];
  const files = ['js/tools/text-tools.js', 'js/tools/local-notes.js', 'js/tools/json-regex.js', 'js/tools/text-codec.js', 'js/tools/dev.js', 'js/tools/diff3.js', 'js/tools/media/img-dedup.js'];
  const all = files.map((f) => readProject(f)).join('\n');
  for (const id of targets) {
    /* 锁的是：13 个目标页都必须调用统一 PasteDrop.attach，防止漏接或复制旧实现。
     * 只能用源码断言：要扫描多文件调用点，行为级验证需要逐页加载完整 DOM 与 IPC。 */
    assert.ok(all.includes("toolId: '" + id + "'"), id + ' 未接入 PasteDrop');
  }
  const idx = readProject('index.html', { raw: true });
  /* 锁的是：paste-drop.js 必须由 dropOps 懒加载组在 input-hub 之后加载，
   * 否则 13 个页面运行时会缺模块，或挂在未就绪的等待队列上。
   * 只能用源码断言：页面静态入口顺序无法在无 Electron 的单元测试里观察。 */
  const lazy = require('./lib/tool-manifest-helper').loadLazyLib();
  assert.ok(lazy.GROUPS.dropOps.includes('js/paste-drop.js'), 'dropOps 懒加载组未包含 paste-drop.js');
  assert.ok(lazy.GROUPS.dropOps.indexOf('js/input-hub.js') < lazy.GROUPS.dropOps.indexOf('js/paste-drop.js'),
    'paste-drop.js 必须排在 input-hub.js 之后');
  assert.ok(!idx.includes('<script src="js/paste-drop.js">'), 'paste-drop.js 不应回到首屏同步加载');
  const app = readProject('js/app.js');
  /* 锁的是：保活复用页必须消费 pendingDrop，否则拖入文件在复用页丢失。
   * 只能用源码断言：复用分支需要完整标签页 DOM/IPC 才能驱动。 */
  assert.ok(app.includes('PasteDrop.consumePending(rec.el, v.toolId)'), 'app.js 保活复用未调用统一入口');
});

done();
