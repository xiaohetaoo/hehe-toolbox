'use strict';
const { t, done, readMain } = require('./lib/harness');
const assert = require('assert');
const TA = require('../lib/tray-actions');

t('TA1 默认只开截图、贴图、OCR、记事，且顺序稳定', () => {
  assert.deepStrictEqual(TA.defaults(), ['snip', 'pin', 'ocr', 'notes']);
});

t('TA2 清单字段完整，tool 项必须指向真实工具 id', () => {
  const ids = new Set();
  for (const item of TA.all()) {
    assert.ok(item.id && !ids.has(item.id), 'id 为空或重复：' + item.id);
    ids.add(item.id);
    assert.ok(item.zh && item.en, item.id + ' 缺双语标签');
    assert.ok(['snip', 'pin', 'ocr', 'tool'].includes(item.kind), item.id + ' kind 非法');
    if (item.kind === 'tool') assert.ok(item.toolId, item.id + ' 缺 toolId');
  }
});

t('TA3 未知 id、重复 id、非数组输入都被收敛，不把脏值带进菜单', () => {
  assert.deepStrictEqual(TA.normalize(null), TA.defaults());
  assert.deepStrictEqual(TA.normalize(['notes', 'notes', 'nope', '__proto__']), ['notes']);
  assert.deepStrictEqual(TA.normalize([]), [], '用户主动全关时不能被恢复默认');
  assert.deepStrictEqual(TA.normalize(['calculator', 'snip']), ['calculator', 'snip']);
});

t('TA4 标签按语言取值，英文里没有中文', () => {
  for (const item of TA.all()) {
    assert.ok(!/[\u4e00-\u9fff]/.test(TA.label(item, 'en')), item.id + ' 英文标签含中文');
    assert.ok(/[\u4e00-\u9fff]/.test(TA.label(item, 'zh')), item.id + ' 中文标签不含中文');
  }
});

t('TA5 主进程用同一份清单拼菜单，不再写死四个快捷项', () => {
  /* 锁的是：主进程另抄一份 id 表，设置页新增项后菜单里永远看不到。
   * 只能源码断言：createTray 依赖 Electron Tray/Menu，单测起不了原生托盘。 */
  const src = readMain({ raw: true });
  /* 锁的是：主进程没有调用统一的托盘菜单创建模块，菜单会与设置分叉。 */
  assert.ok(/TrayMenu\.create\(/.test(src), 'createTray 没有调用 TrayMenu.create');
  /* 锁的是：托盘没从 store 读用户自定义项，设置页勾选不会生效。 */
  assert.ok(/stored: storeGet\('settings\.trayActions'/.test(src),
    '托盘没有从 store 读取用户自定义项');
  /* 锁的是：保存托盘项后没有触发主进程重建菜单。 */
  assert.ok(/SET_TRAY_ACTIONS/.test(src), '没有处理设置页保存托盘项的通道');
});

t('TA6 托盘标签不再混用 emoji，快捷项由统一清单生成', () => {
  /* 锁的是：截图/贴图/记事/OCR 的彩色 emoji 与「显示主界面」纯文本混排，
   * 托盘菜单看起来像两个软件拼出来的。 */
  const src = readMain({ raw: true });
  assert.ok(!/✂️|📌|📝|🔍/.test(src), '托盘文案仍残留 emoji');
});

t('TA7 store 结构规整会清洗 trayActions，且允许空数组', () => {
  const shape = require('../lib/store-shape');
  const { data, fixed } = shape.sanitizeStoreShape({
    settings: { trayActions: ['notes', 'notes', 'bad'] },
  }, { schemaVersion: 1, settings: {}, favorites: [] });
  assert.deepStrictEqual(data.settings.trayActions, ['notes']);
  assert.ok(fixed.includes('settings.trayActions'));
});

t('TA8 快捷项拼装只生成已勾选项，点击行为真的接通', async () => {
  const TM = require('../lib/tray-menu-items');
  const opened = [];
  let shown = 0;
  let failed = null;
  const items = TM.build({
    TrayActions: TA,
    stored: ['notes', 'snip'],
    lang: 'zh',
    snipStart: () => Promise.reject(new Error('截图失败')),
    showMainWindow: () => { shown++; },
    send: (channel, arg) => { if (channel === 'app:open-tool') opened.push(arg); },
    onError: (e) => { failed = e; },
  });
  assert.deepStrictEqual(items.map((x) => x.label), ['截图标注', '记事']);
  items[0].click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(failed, '截图失败没有交给 onError');
  items[1].click();
  assert.strictEqual(shown, 1);
  assert.deepStrictEqual(opened, ['local-notes']);
});

t('TA9 托盘创建模块拼出固定出口与自定义项，错误有可见回传', () => {
  const TMenu = require('../lib/tray-menu');
  let template = null;
  let tip = null;
  let doubleClick = null;
  class FakeTray {
    constructor(icon) { this.icon = icon; }
    setToolTip(value) { tip = value; }
    setContextMenu(value) { this.menu = value; }
    on(event, fn) { if (event === 'double-click') doubleClick = fn; }
  }
  const created = TMenu.create({
    Tray: FakeTray,
    Menu: { buildFromTemplate: (value) => { template = value; return value; } },
    iconPath: 'icon32.png',
    tooltip: '核核工具箱',
    TrayActions: TA,
    stored: ['notes'],
    lang: 'zh',
    snipStart: () => Promise.resolve(),
    pinClipboardImage: () => Promise.resolve(),
    showMainWindow: () => {},
    send: () => {},
    clipboard: {},
    fsp: {},
    snipTmp: () => '',
    noClipImg: '剪贴板中没有图片',
    onError: () => {},
    showLabel: '显示主界面',
    quitLabel: '退出',
    quit: () => {},
  });
  assert.ok(created instanceof FakeTray);
  assert.strictEqual(tip, '核核工具箱');
  assert.deepStrictEqual(
    template.map((x) => (x.type === 'separator' ? '-' : x.label)),
    ['显示主界面', '-', '记事', '-', '退出'],
  );
  assert.strictEqual(doubleClick instanceof Function, true);
  let shown = 0;
  let pushed = null;
  const handler = TMenu.errorHandler(() => { shown++; }, (channel, message) => { pushed = [channel, message]; });
  handler(new Error('截图失败'));
  assert.strictEqual(shown, 1);
  assert.deepStrictEqual(pushed, ['tray:err', '截图失败']);
});

t('TA10 托盘工具快捷项要等 showMainWindow 落定，false 时不发 open-tool', async () => {
  const TM = require('../lib/tray-menu-items');
  const opened = [];
  const failed = [];
  const base = {
    TrayActions: TA, stored: ['notes'], lang: 'zh',
    send: (channel, arg) => { if (channel === 'app:open-tool') opened.push(arg); },
    onError: (e) => failed.push(e),
  };
  const denied = TM.build(Object.assign({}, base, { showMainWindow: () => Promise.resolve(false) }));
  denied[0].click();
  await new Promise((r) => setTimeout(r, 10));
  assert.deepStrictEqual(opened, [], '主窗重建失败时仍发送了 app:open-tool');
  assert.deepStrictEqual(failed, [], 'false 不是异常，不应走 onError');

  const ready = TM.build(Object.assign({}, base, { showMainWindow: () => Promise.resolve(true) }));
  ready[0].click();
  await new Promise((r) => setTimeout(r, 10));
  assert.deepStrictEqual(opened, ['local-notes'], '主窗就绪后没有打开工具');
});

t('TA11 托盘 OCR 临时图在 showMainWindow 失败/抛错时必须删除', async () => {
  const TM = require('../lib/tray-menu-items');
  const writes = [], deletes = [], sent = [], failed = [];
  const base = {
    TrayActions: TA, stored: ['ocr'], lang: 'zh',
    clipboard: { readImage: () => ({ isEmpty: () => false, toPNG: () => Buffer.from('png') }) },
    fsp: {
      writeFile: async (p) => { writes.push(p); },
      rm: async (p) => { deletes.push(p); },
    },
    snipTmp: () => 'C:/tmp/hehe-ocr.png',
    noClipImg: '剪贴板中没有图片',
    send: (channel, p) => { if (channel === 'snip:ocr') sent.push(p); },
    onError: (e) => failed.push(e),
  };
  const rejected = TM.build(Object.assign({}, base, { showMainWindow: () => Promise.reject(new Error('rebuild failed')) }));
  rejected[0].click();
  await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(writes.length, 1);
  assert.deepStrictEqual(deletes, ['C:/tmp/hehe-ocr.png'], '重建 rejected 时临时图没有删除');
  assert.deepStrictEqual(sent, [], '主窗未就绪却发送了 snip:ocr');
  assert.strictEqual(failed.length, 1, '重建 rejected 没有交给 onError');

  const thrown = TM.build(Object.assign({}, base, { showMainWindow: () => { throw new Error('boom'); } }));
  thrown[0].click();
  await new Promise((r) => setTimeout(r, 20));
  assert.deepStrictEqual(deletes, ['C:/tmp/hehe-ocr.png', 'C:/tmp/hehe-ocr.png'], '同步抛错时临时图没有删除');
  assert.deepStrictEqual(sent, [], '同步抛错却发送了 snip:ocr');
});

done();
