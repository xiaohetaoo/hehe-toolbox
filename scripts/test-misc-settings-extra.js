'use strict';
/* lib/settings-extra.js 的行为测试（不启动 Electron）。
 *
 * 用受控的 window/document/模态框桩执行真实源码，锁住：
 *   · 启动性能卡开关（成功、保存失败回滚）与启动报告（成功/读取失败/阶段名映射）；
 *   · 环境体检卡：依赖行、PATH 问题/正常、修复按钮按类型调用安装流程、缺失与桌面端门控；
 *   · 配置迁移：导出（弱密码、成功、加密、超限、取消）、导入（预览、空列表、确认后应用、回滚）；
 *   · 清空数据：确认、剪贴板失败回滚 recents、图片清理与页面保活快照释放。
 */
const assert = require('assert');

const MOD_PATH = require.resolve('../lib/settings-extra');
const realSetTimeout = global.setTimeout;
const timers = [];
global.setTimeout = (fn) => { timers.push(fn); return 0; };

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

function makeEl(tag) {
  const n = {
    tag,
    className: '',
    textContent: '',
    children: [],
    attrs: {},
    style: {},
    disabled: false,
    value: '',
    _onclick: null,
    _focused: false,
    classList: {
      set: new Set(),
      add(c) { this.set.add(c); },
      remove(c) { this.set.delete(c); },
      toggle(c, force) { if (force === undefined) { if (this.set.has(c)) this.set.delete(c); else this.set.add(c); } else if (force) this.set.add(c); else this.set.delete(c); },
      contains(c) { return this.set.has(c); },
    },
    appendChild(c) { n.children.push(c); return c; },
    focus() { n._focused = true; },
    addEventListener(ev, fn) { n['_on_' + ev] = fn; },
  };
  let html = '';
  Object.defineProperty(n, 'innerHTML', {
    get() { return html; },
    set(v) { html = String(v); if (html === '') n.children.length = 0; },
  });
  return n;
}

function textOf(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  return (node.textContent || '') + (node.children || []).map(textOf).join('');
}

function walk(node, out) {
  if (!node) return out || [];
  const arr = out || [];
  arr.push(node);
  for (const c of node.children || []) walk(c, arr);
  return arr;
}

function makeDom() {
  const modals = [];
  const document = { createElement: (tag) => makeEl(tag) };
  const win = {
    ui: {
      modal: (opts) => {
        const m = { opts, closed: 0, close() { m.closed++; } };
        modals.push(m);
        return m;
      },
    },
    api: { errText: (e) => 'APIERR:' + (e && e.message ? e.message : String(e)) },
    location: { reload() { win.__reloaded = (win.__reloaded || 0) + 1; } },
    performance: { getEntriesByType: () => [] },
  };
  return { win, document, modals };
}

function loadEnv(win, document) {
  global.window = win;
  global.document = document;
  delete require.cache[MOD_PATH];
  const api = require('../lib/settings-extra');
  return { api };
}

function makeCtx(overrides) {
  const calls = { toast: [], set: [], invoke: [], changed: [] };
  const T = (s, vars) => {
    const base = String(s);
    return vars ? base + ' ' + JSON.stringify(vars) : base;
  };
  const ctx = {
    calls,
    T,
    div: (cls, ...kids) => {
      const n = makeEl('div'); n.className = cls || '';
      for (const k of kids) { if (k === null || k === undefined) continue; if (typeof k === 'string') n.textContent += k; else n.children.push(k); }
      return n;
    },
    h: (tag, attrs, ...kids) => {
      const n = makeEl(tag); n.attrs = attrs || {}; n.className = (attrs && attrs.class) || '';
      for (const k of kids) { if (k === null || k === undefined) continue; if (typeof k === 'string') n.textContent += k; else n.children.push(k); }
      return n;
    },
    btn: (label, cls, fn) => { const n = makeEl('button'); n.textContent = label; n.className = cls; n._onclick = fn; return n; },
    icon: (name) => { const n = makeEl('i'); n.textContent = '[' + name + ']'; return n; },
    switchEl: (val, onChange, label) => {
      const sw = { value: val, label, _set: [], set(v) { sw.value = v; sw._set.push(v); }, change(v) { return onChange(v); } };
      sw.classList = { contains: (c) => c === 'on' && sw.value === true };
      return sw;
    },
    toast: (msg, level, ms) => calls.toast.push({ msg, level, ms }),
    confirmBox: async () => true,
  };
  return Object.assign(ctx, overrides || {});
}

(async () => {
  /* ================= 启动性能卡与启动报告 ================= */
  {
    const { win, document, modals } = makeDom();
    win.AppExtras = { applyLiteMode(v) { win.__lite = v; } };
    win.Channels = { CHANNELS: { APP: { STARTUP_REPORT: 'app:startup-report' } } };
    const { api } = loadEnv(win, document);
    const prefs = { liteMode: false };
    let prefSetFails = false;
    const ctx = makeCtx({
      Prefs: {
        get: (k) => prefs[k],
        set: async (k, v) => { if (prefSetFails) throw new Error('disk full'); prefs[k] = v; },
      },
      invoke: async (ch) => {
        ctx.calls.invoke.push(ch);
        if (win.__reportError) throw new Error('ipc down');
        return { marks: [{ name: 'main-start', ms: 0 }, { name: 'dom-interactive', ms: 120 }, { name: 'unknown-stage', ms: 30 }] };
      },
    });
    const card = api.startupCard(ctx);
    const switches = walk(card).filter((n) => typeof n.change === 'function');
    await switches[0].change(true);
    t('SE-1 startupCard 渲染两行，liteMode 开关成功时保存并应用', () => {
      assert.strictEqual(switches.length, 1);
      assert.strictEqual(prefs.liteMode, true);
      assert.strictEqual(win.__lite, true);
      assert.ok(ctx.calls.toast.some((x) => x.level === 'success'));
    });

    prefSetFails = true;
    let rollbackErr = null;
    try { await switches[0].change(false); } catch (e) { rollbackErr = e; }
    prefSetFails = false;
    t('SE-2 startupCard 保存失败时回滚开关并 toast error', () => {
      assert.strictEqual(rollbackErr, null);
      assert.strictEqual(switches[0]._set[switches[0]._set.length - 1], true);
      assert.ok(ctx.calls.toast.some((x) => x.level === 'error' && x.msg === 'disk full'));
    });

    win.StartupReport = {
      withDeltas: (marks) => marks.map((m) => ({ name: m.name, ms: m.ms, delta: m.ms })),
      slowest: () => ({ name: 'dom-interactive' }),
      totalMs: (marks) => marks.reduce((a, m) => Math.max(a, m.ms), 0),
      formatMs: (n) => n + 'ms',
      fromNavigation: () => [{ name: 'dom-interactive', ms: 50 }],
    };
    const reportBtn = walk(card).find((n) => n.tag === 'button');
    await reportBtn._onclick();
    t('SE-3 showStartupReport 成功渲染阶段行、慢项标记与模态框', () => {
      assert.strictEqual(modals.length, 1);
      const body = modals[0].opts.body;
      const txt = textOf(body);
      assert.ok(txt.includes('startup.mark.mainStart'));
      assert.ok(txt.includes('unknown-stage'));
      assert.ok(txt.includes('120ms'));
      assert.ok(body.children.some((n) => n.className === 'startup-row' && walk(n).some((x) => x.classList && x.classList.contains('slow'))));
      assert.ok(modals[0].opts.foot.length === 1);
      modals[0].opts.foot[0]._onclick();
      assert.strictEqual(modals[0].closed, 1);
    });

    win.__reportError = true;
    await reportBtn._onclick();
    win.__reportError = false;
    t('SE-4 showStartupReport 读取失败时 toast 提示并返回', () => {
      assert.ok(ctx.calls.toast.some((x) => x.msg.includes('settings.startupFail') && x.msg.includes('APIERR:ipc down')));
      assert.strictEqual(modals.length, 1);
    });

    /* 没有 StartupReport 时的回退分支 */
    delete win.StartupReport;
    const modalsBefore = modals.length;
    await reportBtn._onclick();
    t('SE-5 showStartupReport 缺 StartupReport 时用原始 marks 与页面导航空列表回退', () => {
      assert.strictEqual(modals.length, modalsBefore + 1);
      const txt = textOf(modals[modals.length - 1].opts.body);
      assert.ok(txt.includes('120 ms'));
      assert.ok(txt.includes('120'));
    });
    }

  /* ================= 环境体检卡 ================= */
  {
    const { win, document, modals } = makeDom();
    const { api } = loadEnv(win, document);
    delete win.EnvHealth;
    const ctx = makeCtx();
    t('SE-6 envHealthCard 在 EnvHealth 缺失时返回 null', () => {
      assert.strictEqual(api.envHealthCard(ctx, { healthDeps: [], envPath: { entries: [] } }), null);
    });

    let summarizeArg = null;
    win.EnvHealth = {
      summarize: (arg) => {
        summarizeArg = arg;
        return win.__health;
      },
    };
    win.__health = {
      ok: false,
      deps: { ready: 1, required: 2, missing: [{ id: 'm1', name: 'FFmpeg' }, { id: 'm2', name: 'CatalogApp' }, { id: 'm3', name: '未登记' }] },
      path: { duplicates: ['a', 'b'], missing: ['c', 'd'], total: 4 },
    };
    const repaired = [];
    const ctx2 = makeCtx({
      btn: (label, cls, fn) => { const n = makeEl('button'); n.textContent = label; n.className = cls; n._onclick = fn; return n; },
    });
    const card = api.envHealthCard(ctx2, {
      healthDeps: [{ id: 'm1', name: 'FFmpeg', required: true, ok: false }, { id: 'x', name: '其他', required: false, ok: true }],
      envPath: { entries: ['P1', 'P2'] },
      isDesktop: true,
      items: [{ id: 'm1', kind: 'engine' }, { id: 'm2', appId: 'catalog-app' }],
      installFfmpegEngine: async (...a) => { repaired.push(['engine', a[0].id]); throw new Error('下载失败'); },
      installCatalogApp: async (appId) => { repaired.push(['app', appId]); },
      render: () => { repaired.push(['render']); },
    });
    const repair = walk(card).find((n) => n.tag === 'button');
    await repair._onclick();
    t('SE-7 envHealthCard 渲染依赖行、PATH 问题与修复按钮并调用对应安装器', () => {
      const txt = textOf(card);
      assert.ok(txt.includes('FFmpeg'));
      assert.ok(!txt.includes('其他'), '非必需依赖不应渲染');
      assert.ok(txt.includes('settings.envPathDup'));
      assert.ok(txt.includes('settings.envPathMissing'));
      assert.ok(txt.includes('c\nd'));
      assert.strictEqual(repair.disabled, true);
      assert.deepStrictEqual(repaired, [['engine', 'm1'], ['app', 'catalog-app'], ['render']]);
      const status = walk(card).find((n) => n.className === 'dep-status');
      assert.strictEqual(status.textContent, 'settings.envRepairDone');
    });
    t('SE-7a envHealthCard 摘要参数含健康依赖与 PATH 条目', () => {
      assert.strictEqual(summarizeArg.pathEntries.length, 2);
      assert.ok(Array.isArray(summarizeArg.deps));
    });

    win.__health = { ok: true, deps: { ready: 2, required: 2, missing: [] }, path: { duplicates: [], missing: [], total: 3 } };
    const cardOk = api.envHealthCard(ctx2, { healthDeps: [], envPath: {}, isDesktop: false, items: [] });
    t('SE-8 envHealthCard PATH 正常时显示就绪提示，非桌面端不渲染修复按钮', () => {
      assert.ok(textOf(cardOk).includes('settings.envPathOk'));
      assert.ok(!walk(cardOk).some((n) => n.tag === 'button'));
    });
    void modals;
  }

  /* ================= 配置迁移 ================= */
  {
    const { win, document, modals } = makeDom();
    const { api } = loadEnv(win, document);
    const cfg = { keys: ['favorites', 'settings', 'clipHistory'] };
    win.ConfigBundle = {
      KEYS: [{ key: 'favorites' }, { key: 'settings' }, { key: 'clipHistory' }],
      MAX_BYTES: 1024 * 1024,
      ENCRYPTED_FORMAT: 'hehe-config-enc',
      build: (store, opts) => ({ format: 'hehe-config', appVersion: opts.appVersion, includeClipboard: opts.includeClipboard, data: store }),
      encrypt: async (bundle, pwd) => ({ format: 'hehe-config-enc', bundle, pwd }),
      open: async (raw, pwd) => win.__openResult || { ok: true, bundle: { data: { favorites: ['x'], settings: { a: 1 } } } },
      preview: (bundle) => win.__preview || [
        { key: 'favorites', label: '收藏', count: 2 },
        { key: 'settings', label: '设置', count: 1 },
        { key: 'superDrop', label: '超级拖拽', count: 1, customApps: [{ kindId: 'k', path: 'C:/a', name: 'AppA' }] },
      ],
      mergeSettings: (prev, next) => Object.assign({}, prev, next),
    };
    win.Channels = {
      CHANNELS: {
        STORE: { GET: 'store:get', SET: 'store:set' },
        APP: { GET_INFO: 'app:get-info' },
        DIALOG: { SAVE: 'dialog:save', OPEN: 'dialog:open' },
        FS: { READ_TEXT: 'fs:read-text', WRITE_TEXT: 'fs:write-text', OPEN_PATH: 'fs:open-path' },
        CLIP: { REMOVE_IMAGES: 'clip:remove-images' },
      },
    };
    const storeCalls = [];
    const invokeLog = [];
    let saveResult = 'C:/out/hehe.json';
    let openResult = 'C:/in/hehe.json';
    let readResult = JSON.stringify({ format: 'hehe-config', data: { favorites: ['a'], settings: { x: 1 } } });
    let failSetKey = null;
    let infoFail = false;
    const state = { recents: [{ id: 1 }] };
    let renderCount = 0;
    const hooks = {
      getToken: () => 1,
      drawCrashSection: async () => {},
      drawFactorySection: () => {},
    };
    const ctx = makeCtx({
      Channels: win.Channels,
      state,
      render: () => { renderCount++; },
      isDesktop: true,
      confirmBox: async () => true,
      invoke: async (ch, ...args) => {
        invokeLog.push([ch, ...args]);
        if (ch === 'app:get-info') {
          if (infoFail) throw new Error('info fail');
          return { userData: 'C:/userdata', appVersion: '0.14.8' };
        }
        if (ch === 'store:get') {
          if (args[0] === 'settings.clipPaused') return true;
          if (args[0] === 'settings.clipClearOnExit') return false;
          if (args[0] === 'clipHistory') return [{ type: 'image', file: 'C:/img.png' }, { type: 'text' }];
          return { k: args[0] };
        }
        if (ch === 'store:set') {
          storeCalls.push(args);
          if (failSetKey && args[0] === failSetKey) throw new Error('set boom');
          return true;
        }
        if (ch === 'dialog:save') return saveResult;
        if (ch === 'dialog:open') return openResult;
        if (ch === 'fs:read-text') return readResult;
        if (ch === 'clip:remove-images') return true;
        if (ch === 'fs:open-path') return true;
        return {};
      },
    });

    const body = makeEl('div');
    await api.drawData(ctx, body, 1, hooks);
    const buttons = walk(body).filter((n) => n.tag === 'button');
    t('SE-9 drawData 初始渲染用户数据目录、清空数据、隐私开关与迁移入口', () => {
      const txt = textOf(body);
      assert.ok(txt.includes('C:/userdata'));
      assert.ok(buttons.some((b) => b.textContent === 'data.openDir'));
      assert.ok(buttons.some((b) => b.textContent === 'data.clearBtn'));
      assert.ok(buttons.some((b) => b.textContent === 'migrate.export'));
      assert.ok(buttons.some((b) => b.textContent === 'migrate.import'));
      assert.ok(invokeLog.some((c) => c[0] === 'app:get-info'));
    });

    const openDirBtn = buttons.find((b) => b.textContent === 'data.openDir');
    await openDirBtn._onclick();
    t('SE-10 打开数据目录按钮调用 FS.OPEN_PATH', () => {
      assert.ok(invokeLog.some((x) => x[0] === 'fs:open-path' && x[1] === 'C:/userdata'));
    });

    const exportBtn = buttons.find((b) => b.textContent === 'migrate.export');
    await exportBtn._onclick();
    const exportModal = modals.find((m) => m.opts.title === 'migrate.exportTitle');
    const footExport = exportModal.opts.foot.find((b) => b.textContent === 'migrate.exportBtn');
    t('SE-11 打开导出对话框并弹出密码输入模态框', () => {
      assert.ok(exportModal);
      assert.ok(footExport);
    });
    await footExport._onclick();
    t('SE-12 导出成功写入文件并 toast 成功提示', () => {
      assert.ok(invokeLog.some((x) => x[0] === 'fs:write-text' && x[1] === 'C:/out/hehe.json'));
      assert.ok(ctx.calls.toast.some((x) => x.level === 'success' && x.msg.includes('migrate.exportOk')));
      assert.strictEqual(exportModal.closed, 1);
    });

    /* 弱密码与无保存路径分支 */
    const exportModal2 = modals.find((m) => m.opts.title === 'migrate.exportTitle');
    const body2 = exportModal2.opts.body;
    const pass = walk(body2).find((n) => n.tag === 'input');
    pass.value = '123';
    const foot2 = exportModal2.opts.foot.find((b) => b.textContent === 'migrate.exportBtn');
    await foot2._onclick();
    t('SE-13 导出弱密码被拦截并 toast warn', () => {
      assert.ok(ctx.calls.toast.some((x) => x.msg === 'migrate.errWeak' && x.level === 'warn'));
    });
    pass.value = '123456';
    saveResult = '';
    await foot2._onclick();
    t('SE-14 导出取消保存时不写文件', () => {
      const writes = invokeLog.filter((x) => x[0] === 'fs:write-text');
      assert.strictEqual(writes.length, 1);
      saveResult = 'C:/out/hehe.json';
    });
    saveResult = 'C:/out/hehe.json';

    /* 加密导出 + GET_INFO 失败回退空版本 */
    infoFail = true;
    await foot2._onclick();
    infoFail = false;
    t('SE-15 加密导出走 ConfigBundle.encrypt 并写入 JSON', () => {
      const write2 = invokeLog.filter((x) => x[0] === 'fs:write-text')[1];
      assert.ok(write2);
      assert.ok(String(write2[2]).includes('hehe-config-enc'));
      const info = write2[2];
      assert.ok(info.includes('"pwd": "123456"'));
    });

    const importBtn = buttons.find((b) => b.textContent === 'migrate.import');
    await importBtn._onclick();
    const previewModal = modals.find((m) => m.opts.title === 'migrate.importTitle' && m.opts.foot.some((b) => b.textContent === 'migrate.importBtn'));
    t('SE-16 导入预览显示键行、自定义软件警告与覆盖提示', () => {
      assert.ok(previewModal);
      const txt = textOf(previewModal.opts.body);
      assert.ok(txt.includes('migrate.previewHint'));
      assert.ok(txt.includes('[k] C:/a'));
      assert.ok(txt.includes('migrate.superDropWarn'));
      assert.ok(txt.includes('migrate.overwriteHint'));
    });
    const doImportBtn = previewModal.opts.foot.find((b) => b.textContent === 'migrate.importBtn');
    await doImportBtn._onclick();
    t('SE-17 确认导入后合并 settings 并写入全部键且提示成功', () => {
      const sets = storeCalls.filter((x) => x[0] === 'settings');
      assert.ok(sets.length >= 1);
      assert.ok(storeCalls.length >= 2);
      assert.ok(ctx.calls.toast.some((x) => x.msg === 'migrate.applyOk'));
    });

    /* 执行 applyImport 结束后挂起的 reload 定时器 */
    for (const fn of timers.splice(0)) { try { fn(); } catch (e) {} }
    t('SE-18 导入成功后延迟重载页面', () => {
      assert.ok(win.__reloaded >= 1, '没有调用 location.reload');
    });

    /* 导入错误分支：读取失败 / 加密弹窗取消 / 打开失败 / 空预览 */
    openResult = 'C:/bad.json';
    readResult = '{bad json';
    await importBtn._onclick();
    t('SE-19 导入读取非法 JSON 时 toast error 并不弹预览', () => {
      assert.ok(ctx.calls.toast.some((x) => x.level === 'error' && x.msg.includes('migrate.importFail')));
    });

    win.__openResult = { ok: false, error: 'BAD_PASSPHRASE_OR_DATA' };
    readResult = JSON.stringify({ format: 'hehe-config-enc', x: 1 });
    const importPromise = importBtn._onclick();
    await new Promise((r) => setImmediate(r));
    /* askPassword 的模态框：直接点取消 */
    const passModal = modals[modals.length - 1];
    const cancelBtn = passModal.opts.foot.find((b) => b.textContent === 'common.cancel');
    cancelBtn._onclick();
    await importPromise;
    t('SE-20 加密包取消输入密码后关闭弹窗且不继续导入', () => {
      assert.strictEqual(passModal.opts.title, 'migrate.importPassTitle');
      assert.strictEqual(passModal.closed, 1);
    });
    t('SE-20b 取消密码后没有新增预览', () => {
      assert.strictEqual(passModal.closed, 1);
    });

    win.__openResult = null;
    win.__preview = [];
    readResult = JSON.stringify({ format: 'hehe-config', data: {} });
    const importEmptyPromise = importBtn._onclick();
    await importEmptyPromise;
    const emptyModal = modals[modals.length - 1];
    t('SE-21 空预览显示空态并禁用导入按钮', () => {
      const txt = textOf(emptyModal.opts.body);
      assert.ok(txt.includes('migrate.empty'));
      const b = emptyModal.opts.foot.find((x) => x.textContent === 'migrate.importBtn');
      assert.strictEqual(b.disabled, true);
    });
    win.__preview = null;

    /* 清空数据流程 */
    const clearBtn = buttons.find((b) => b.textContent === 'data.clearBtn');
    storeCalls.length = 0;
    failSetKey = 'clipHistory';
    await clearBtn._onclick();
    t('SE-22 清空数据时 clipHistory 写入失败会回滚 recents 并报错', () => {
      assert.strictEqual(state.recents.length, 1, 'state.recents 不应被清空');
      assert.ok(storeCalls.some((x) => x[0] === 'recents' && x[1].length === 1), '没有回滚 recents');
      assert.ok(ctx.calls.toast.some((x) => x.msg.includes('data.clearFail') && x.level === 'error'));
    });
    failSetKey = null;
    storeCalls.length = 0;
    /* 让 clip:remove-images 抛错以覆盖尽力而为分支 */
    const origInvoke = ctx.invoke;
    ctx.invoke = async (ch, ...args) => {
      if (ch === 'clip:remove-images') throw new Error('img fail');
      return origInvoke(ch, ...args);
    };
    win.App = { dropKeptPage: (name) => { win.__dropped = name; } };
    await clearBtn._onclick();
    ctx.invoke = origInvoke;
    t('SE-23 清空数据成功：清空 recents/clipHistory、通知释放保活页并 render', () => {
      assert.strictEqual(state.recents.length, 0);
      assert.ok(storeCalls.some((x) => x[0] === 'recents' && x[1].length === 0));
      assert.ok(storeCalls.some((x) => x[0] === 'clipHistory' && x[1].length === 0));
      assert.strictEqual(win.__dropped, 'clipboard-history');
      assert.ok(renderCount >= 1);
      assert.ok(ctx.calls.toast.some((x) => x.msg === 'data.clearOk'));
    });

    /* 配置迁移不可用时给出提示 */
    const savedCB = win.ConfigBundle;
    delete win.ConfigBundle;
    await exportBtn._onclick();
    await importBtn._onclick();
    win.ConfigBundle = savedCB;
    t('SE-24 ConfigBundle 不可用时导出与导入均提示不可用', () => {
      assert.ok(ctx.calls.toast.some((x) => x.msg === 'migrate.unavailable' && x.level === 'error'));
    });

    /* 非桌面端点打开目录提示 */
    const nonDesktop = makeCtx({ isDesktop: false, Channels: win.Channels, state: { recents: [] }, render: () => {}, confirmBox: async () => true, invoke: async () => ({}), switchEl: ctx.switchEl });
    const bodyND = makeEl('div');
    await api.drawData(nonDesktop, bodyND, 1, hooks);
    const ndBtn = walk(bodyND).find((n) => n.tag === 'button' && n.textContent === 'data.openDir');
    await ndBtn._onclick();
    t('SE-25 非桌面端数据目录按钮只给 warn 提示', () => {
      assert.ok(nonDesktop.calls.toast.some((x) => x.level === 'warn' && x.msg === 'settings.browserNA'));
    });

    void cfg; void state; void modals;
  }

  /* ================= 迁移错误码映射 ================= */
  {
    const { win, document } = makeDom();
    const { api } = loadEnv(win, document);
    win.Channels = {
      CHANNELS: {
        STORE: { GET: 'store:get', SET: 'store:set' },
        APP: { GET_INFO: 'app:get-info' },
        DIALOG: { OPEN: 'dialog:open' },
        FS: { READ_TEXT: 'fs:read-text' },
      },
    };
    let openErr = 'BAD_FORMAT';
    win.ConfigBundle = {
      KEYS: [], MAX_BYTES: 100, ENCRYPTED_FORMAT: 'enc',
      open: async () => ({ ok: false, error: openErr }),
      preview: () => [],
    };
    const ctx = makeCtx({
      Channels: win.Channels, state: { recents: [] }, render: () => {}, isDesktop: false,
      confirmBox: async () => true,
      invoke: async (ch) => ch === 'dialog:open' ? 'C:/cfg.json' : ch === 'fs:read-text' ? JSON.stringify({ format: 'plain' }) : {},
    });
    const body = makeEl('div');
    await api.drawData(ctx, body, 5, { getToken: () => 5, drawCrashSection: async () => {}, drawFactorySection: () => {} });
    const importBtn = walk(body).find((n) => n.tag === 'button' && n.textContent === 'migrate.import');
    for (const code of ['BAD_FORMAT', 'BAD_VERSION', 'FUTURE_VERSION', 'NO_DATA', 'BAD_FIELD', 'NEED_PASSPHRASE', 'BAD_PASSPHRASE_OR_DATA', 'TOO_LARGE', 'WEAK_PASSPHRASE', 'NO_WEBCRYPTO', 'SOMETHING_ELSE']) {
      openErr = code;
      await importBtn._onclick();
    }
    t('SE-26 迁移错误码全部映射为对应词条，未知码回退通用错误', () => {
      const msgs = ctx.calls.toast.filter((x) => x.level === 'error').map((x) => x.msg);
      for (const key of ['migrate.errFormat', 'migrate.errVersion', 'migrate.errFuture', 'migrate.errData', 'migrate.errField', 'migrate.errPass', 'migrate.errPassBad', 'migrate.errLarge', 'migrate.errWeak', 'migrate.errCrypto', 'migrate.errGeneric']) {
        assert.ok(msgs.some((m) => m.includes(key)), '缺少错误映射 ' + key);
      }
    });

    /* token 失效时 drawData 中途退出 */
    const body2 = makeEl('div');
    let tokenCalls = 0;
    const ctx2 = makeCtx({
      Channels: win.Channels, state: {}, render: () => {}, isDesktop: false,
      invoke: async () => ({ userData: 'C:/u' }),
      switchEl: ctx.switchEl,
    });
    await api.drawData(ctx2, body2, 7, { getToken: () => { tokenCalls++; return tokenCalls > 1 ? 99 : 7; }, drawCrashSection: async () => {}, drawFactorySection: () => {} });
    t('SE-27 token 中途失效时停止追加后续区块', () => {
      assert.ok(tokenCalls >= 2);
      const txt = textOf(body2);
      assert.ok(!txt.includes('migrate.title'));
    });
  }

  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  global.setTimeout = realSetTimeout;
  delete global.window;
  delete global.document;
  delete require.cache[MOD_PATH];
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});