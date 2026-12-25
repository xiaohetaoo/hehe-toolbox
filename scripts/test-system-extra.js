'use strict';
/* ipc/system-extra 的行为测试：笔记导出 PDF 的 HTML 净化/路径保护、剪贴板图片落盘与越权读取、Win11 经典右键菜单命令。 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { createSuite, ROOT } = require('./lib/harness');
const { t, done } = createSuite({ order: 'sequential' });
const { CHANNELS: CH } = require('../lib/channels');
const register = require('../ipc/system-extra');

const tmpRoot = fs.mkdtempSync(path.join(ROOT, '.tmp-system-extra-'));
process.on('exit', () => { try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) {} });

function fakeNativeImage() {
  const img = { isEmpty: () => false, getSize: () => ({ width: 20, height: 10 }), toPNG: () => Buffer.from([137, 80, 78, 71]), toJPEG: () => Buffer.from([255, 216, 255]) };
  return { createFromPath: () => img };
}

function setup(overrides = {}) {
  const handlers = new Map();
  const calls = { bw: [], loads: [], writes: [], cmds: [], spawned: [], destroyed: 0 };
  const app = { getPath: () => tmpRoot };
  class FakeBW {
    constructor(opts) {
      calls.bw.push(opts);
      this.destroyed = false;
      this.webContents = {
        executeJavaScript: async () => true,
        printToPDF: async () => Buffer.from('%PDF-1.4 fake'),
      };
    }
    async loadURL(url) { calls.loads.push(url); }
    destroy() { this.destroyed = true; calls.destroyed++; }
  }
  const deps = Object.assign({
    handle: (ch, fn) => handlers.set(ch, fn),
    app,
    BrowserWindow: FakeBW,
    dialog: { showSaveDialog: async () => ({ canceled: true }) },
    hardenWindow: (w) => w,
    senderWindow: () => null,
    pathGuard: { checkOverwritable: () => null, err: (code, reason) => new Error(code + ':' + reason) },
    fs,
    fsp: fs.promises,
    path,
    writeFileAtomic: async (file, data) => { calls.writes.push({ file, data }); },
    runCmd: async (cmd, args, opts) => { calls.cmds.push({ cmd, args, opts }); return { code: 0, stdout: '    (默认)    REG_SZ    \r\n', stderr: '' }; },
    spawnDetached: (cmd, args, opts) => { calls.spawned.push({ cmd, args, opts }); },
    nativeImage: fakeNativeImage(),
  }, overrides);
  register(deps);
  return { handlers, calls };
}

const decodeDataUrl = (url) => decodeURIComponent(String(url).slice(String(url).indexOf(',') + 1));

t('SE1 notes:pdf 取消保存返回 null 且不创建排版窗口', async () => {
  const { handlers, calls } = setup();
  const r = await handlers.get(CH.NOTES.PDF)(null, { title: 't', html: '<p>x</p>' });
  assert.strictEqual(r, null);
  assert.strictEqual(calls.bw.length, 0);
});

t('SE2 notes:pdf 拒绝空路径、受保护路径与绕过对话框覆盖已有文件', async () => {
  const canceledLike = setup({ dialog: { showSaveDialog: async () => ({ canceled: false, filePath: '' }) } });
  assert.strictEqual(await canceledLike.handlers.get(CH.NOTES.PDF)(null, { html: '<p>x</p>' }), null);
  const blank = setup({ dialog: { showSaveDialog: async () => ({ canceled: false, filePath: '   ' }) } });
  await assert.rejects(() => blank.handlers.get(CH.NOTES.PDF)(null, { html: '<p>x</p>' }), /输出路径无效/);
  const protectedCase = setup({ pathGuard: { checkOverwritable: () => ({ code: 'PROTECTED', reason: '系统目录' }), err: (c, r) => new Error(c + ':' + r) } });
  await assert.rejects(() => protectedCase.handlers.get(CH.NOTES.PDF)(null, { outPath: path.join(tmpRoot, 'x.pdf'), html: '' }), /PROTECTED/);
  const existing = path.join(tmpRoot, 'exists.pdf');
  fs.writeFileSync(existing, 'old');
  const existingCase = setup();
  await assert.rejects(() => existingCase.handlers.get(CH.NOTES.PDF)(null, { outPath: existing, html: '' }), /已存在/);
});

t('SE3 notes:pdf 净化脚本/事件属性/危险协议，窗口禁脚本并原子写出 PDF', async () => {
  const outPath = path.join(tmpRoot, 'note.pdf');
  const { handlers, calls } = setup({ dialog: { showSaveDialog: async () => ({ canceled: false, filePath: outPath }) } });
  const html = '<h1 onclick="evil()">T</h1><script>alert(1)</script><a href="java&#x73;cript:alert(1)">x</a><img src=x onerror=alert(2)><a href="data:text/html,<script>x</script>">bad</a><p>ok</p>';
  const r = await handlers.get(CH.NOTES.PDF)(null, { title: 'A<B>', html });
  assert.deepStrictEqual(r, { out: outPath, size: Buffer.byteLength('%PDF-1.4 fake') });
  assert.strictEqual(calls.loads.length, 1);
  const page = decodeDataUrl(calls.loads[0]);
  assert.ok(!/<script/i.test(page), 'script 标签应被剥掉');
  assert.ok(!/\sonclick\s*=/i.test(page) && !/\sonerror\s*=/i.test(page), '事件属性应被剥掉');
  assert.ok(!/javascript:/i.test(page) && !/data:text\/html/i.test(page), '危险协议应被改写');
  assert.ok(page.includes('<title>A&lt;') || page.includes('<title>A'), 'title 应去掉尖括号');
  assert.ok(!page.includes('<B>'), 'title 不应携带标签');
  assert.ok(page.includes('<p>ok</p>'), '正常正文应保留');
  const wp = calls.bw[0].webPreferences;
  assert.strictEqual(wp.javascript, false);
  assert.strictEqual(wp.sandbox, true);
  assert.strictEqual(calls.writes.length, 1);
  assert.strictEqual(calls.writes[0].file, outPath);
  assert.strictEqual(calls.destroyed, 1, '无论成功失败都必须销毁排版窗口');
});

t('SE4 notes:pdf 即使 printToPDF 抛错也会销毁窗口', async () => {
  let destroyed = 0;
  class BoomBW {
    constructor() { this.webContents = { executeJavaScript: async () => true, printToPDF: async () => { throw new Error('print boom'); } }; }
    async loadURL() {}
    destroy() { destroyed++; }
  }
  const c = setup({ BrowserWindow: BoomBW, dialog: { showSaveDialog: async () => ({ canceled: false, filePath: path.join(tmpRoot, 'boom.pdf') }) } });
  await assert.rejects(() => c.handlers.get(CH.NOTES.PDF)(null, { html: '<p>x</p>' }), /print boom/);
  assert.strictEqual(destroyed, 1);
});

t('SE5 clip:save-image 校验 data URL 并按真实 MIME 落盘', async () => {
  const { handlers } = setup();
  const save = handlers.get(CH.CLIP.SAVE_IMAGE);
  await assert.rejects(() => save(null, 'not-a-data-url'), /格式不合法/);
  await assert.rejects(() => save(null, 123), /格式不合法/);
  const r = await save(null, 'data:image/jpeg;base64,' + Buffer.from([1, 2, 3]).toString('base64'));
  assert.ok(r.path && r.path.startsWith(path.join(tmpRoot, 'clip-img')), '应写到 userData/clip-img');
  assert.ok(r.path.endsWith('.jpg'), 'jpeg 应使用 .jpg 扩展名');
  assert.ok(fs.existsSync(r.path), '文件应真实落盘');
  assert.deepStrictEqual(await fs.promises.readFile(r.path), Buffer.from([1, 2, 3]));
});

t('SE6 clip:read-thumb 拒绝越权路径，合法路径返回 data URL', async () => {
  const { handlers } = setup();
  const save = handlers.get(CH.CLIP.SAVE_IMAGE);
  const read = handlers.get(CH.CLIP.READ_THUMB);
  await assert.rejects(() => read(null, path.join(tmpRoot, 'secret.png')), /只允许读取/);
  await assert.rejects(() => read(null, path.join(tmpRoot, 'clip-img', '..', 'secret.png')), /只允许读取/);
  await assert.rejects(() => read(null, path.join(tmpRoot, 'clip-img', 'x.txt')), /只允许读取/);
  const r = await save(null, 'data:image/png;base64,' + Buffer.from([137, 80, 78, 71]).toString('base64'));
  const data = await read(null, r.path);
  assert.ok(/^data:image\/(png|jpeg);base64,/.test(data), '应返回图片 data URL');
});

t('SE7 clip:remove-images 只删除 clip-img 内图片并统计失败项', async () => {
  const { handlers } = setup();
  const save = handlers.get(CH.CLIP.SAVE_IMAGE);
  const rm = handlers.get(CH.CLIP.REMOVE_IMAGES);
  const a = await save(null, 'data:image/png;base64,' + Buffer.from([1]).toString('base64'));
  const outside = path.join(tmpRoot, 'outside.png');
  fs.writeFileSync(outside, 'x');
  const r = await rm(null, [a.path, outside]);
  assert.deepStrictEqual(r, { removed: 1, failed: 1 });
  assert.ok(!fs.existsSync(a.path), '合法图片应被删除');
  assert.ok(fs.existsSync(outside), '目录外文件不能被删');
});

t('SE8 ctxmenu 经典菜单开关命令与状态解析', async () => {
  const c = setup();
  const classic = c.handlers.get(CH.CTXMENU.CLASSIC);
  const onRes = await classic(null, true, false);
  assert.deepStrictEqual(onRes, { on: true });
  assert.strictEqual(c.calls.cmds[0].cmd, 'reg');
  assert.ok(c.calls.cmds[0].args.includes('add') && c.calls.cmds[0].args.includes('/f'), '开启应写 InprocServer32');
  assert.ok(/InprocServer32$/.test(c.calls.cmds[0].args[1]), '目标注册表键应为 InprocServer32');
  const offRes = await classic(null, false, false);
  assert.deepStrictEqual(offRes, { on: true });
  assert.ok(c.calls.cmds.some((x) => x.args.includes('delete')), '关闭应删除处理器子键');
  let seenOpts = null;
  const empty = setup({ runCmd: async (cmd, args, opts) => { seenOpts = opts; return { code: 0, stdout: '    (默认)    REG_SZ    old\r\n', stderr: '' }; } });
  assert.deepStrictEqual(await empty.handlers.get(CH.CTXMENU.CLASSIC_STATUS)(), { on: false });
  assert.strictEqual(seenOpts.encoding, 'gbk', 'reg 输出应按 gbk 解码');
  const fail = setup({ runCmd: async () => { throw new Error('reg missing'); } });
  assert.deepStrictEqual(await fail.handlers.get(CH.CTXMENU.CLASSIC_STATUS)(), { on: false });
});

t('SE9 净化实体绕过、缩略图失败回退与原图删除容错', async () => {
  const outPath = path.join(tmpRoot, 'entities.pdf');
  let loadedUrl = '';
  function winWithExec(exec) {
    return class BW {
      constructor() { this.webContents = { executeJavaScript: exec, printToPDF: async () => Buffer.from('%PDF-x') }; }
      async loadURL(u) { loadedUrl = u; }
      destroy() {}
    };
  }
  const a = setup({ dialog: { showSaveDialog: async () => ({ canceled: false, filePath: outPath }) }, BrowserWindow: winWithExec(async () => { throw new Error('decode fail'); }) });
  await a.handlers.get(CH.NOTES.PDF)(null, {
    title: 'T', html: '<a href="java&#x73;cript:alert(1)">x</a><a href="java&#115;cript:alert(2)">y</a><a href="&#x110000;">bad</a><p>ok</p>',
  });
  assert.ok(!/javascript:/i.test(decodeURIComponent(loadedUrl)), '实体绕过必须还原后拦截');

  const badImg = { createFromPath: () => { throw new Error('decode'); } };
  const s = setup({ nativeImage: badImg });
  const saved = await s.handlers.get(CH.CLIP.SAVE_IMAGE)(null, 'data:image/png;base64,' + Buffer.from([137, 80, 78, 71]).toString('base64'));
  assert.ok(fs.existsSync(saved.path), '缩略图失败不能阻断原图保存');
  const thumb = await s.handlers.get(CH.CLIP.READ_THUMB)(null, saved.path);
  assert.ok(/^data:image\/png;base64,/.test(thumb), '缩略图失败时回退读原图');

  await assert.rejects(() => s.handlers.get(CH.CLIP.SAVE_IMAGE)(null, 'data:image/png;base64,'), /为空|格式不合法/);

  const origUnlink = fs.promises.unlink;
  try {
    const r1 = await s.handlers.get(CH.CLIP.REMOVE_IMAGES)(null, saved.path);
    assert.deepStrictEqual(r1, { removed: 1, failed: 0 }, '单个字符串入参也必须支持');
    let call = 0;
    const fakeFsp = Object.assign({}, fs.promises, {
      unlink: async () => { call++; if (call === 1) { const e = new Error('missing'); e.code = 'ENOENT'; throw e; } throw new Error('locked'); },
    });
    const s2 = setup({ fsp: fakeFsp });
    const p1 = path.join(tmpRoot, 'clip-img', 'keep-a.png');
    fs.mkdirSync(path.dirname(p1), { recursive: true }); fs.writeFileSync(p1, 'x');
    const r2 = await s2.handlers.get(CH.CLIP.REMOVE_IMAGES)(null, [p1, 123, p1 + '.txt']);
    assert.strictEqual(r2.removed, 0);
    assert.strictEqual(r2.failed, 2, 'EOF 不计失败，锁定与非法路径计失败');
  } finally { fs.promises.unlink = origUnlink; }
});

t('SE10 右键菜单关闭删除失败容错、重启资源管理器与多种状态输出', async () => {
  const calls = [];
  const s = setup({
    runCmd: async (cmd, args) => {
      calls.push({ cmd, args });
      if (args.includes('query')) return { code: 1, stdout: '', stderr: '' };
      return { code: 0, stdout: '', stderr: '' };
    },
    spawnDetached: (cmd, args) => calls.push({ cmd, args }),
  });
  const classic = s.handlers.get(CH.CTXMENU.CLASSIC);
  const off = await classic(null, false, true);
  assert.deepStrictEqual(off, { on: false });
  assert.ok(calls.some(x => x.cmd === 'taskkill' && x.args.includes('/im')));
  await new Promise(r => setTimeout(r, 900));
  assert.ok(calls.some(x => x.cmd === 'explorer.exe'), '重启时应重新拉起 explorer.exe');
  const noLine = setup({ runCmd: async () => ({ code: 0, stdout: '(默认) REG_SZ\r\n', stderr: '' }) });
  const rNo = await noLine.handlers.get(CH.CTXMENU.CLASSIC_STATUS)();
  assert.strictEqual(typeof rNo.on, 'boolean');
  const rejectDelete = setup({ runCmd: async (cmd, args) => {
    if (args.includes('delete')) throw new Error('delete failed');
    return { code: 0, stdout: '    (默认)    REG_SZ    \r\n', stderr: '' };
  } });
  assert.deepStrictEqual(await rejectDelete.handlers.get(CH.CTXMENU.CLASSIC)(null, false, false), { on: true });
});

done();