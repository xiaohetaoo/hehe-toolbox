'use strict';
/* 软件库安装流程（lib/catalog-install-flow.js）行为测试：
 * 用假 DOM 与假 IPC 驱动，不启动 Electron、不联网。
 * 重点锁：下载中取消按钮节点稳定可点、取消/直下/回退/成功结果落对 UI、离开页面不再写旧节点。 */
const assert = require('assert');
const { t, done } = require('./lib/harness');
const Flow = require('../lib/catalog-install-flow.js');
const Channels = require('../lib/channels.js');

function fakeEl(tag, attrs, text) {
  const el = {
    tagName: String(tag || '').toUpperCase(),
    className: (attrs && attrs.class) || '',
    children: [],
    parent: null,
    disabled: false,
    isConnected: true,
    _text: text == null ? '' : String(text),
    onclick: attrs && attrs.onclick ? attrs.onclick : null,
    appendChild(child) {
      if (child.parent) child.remove();
      child.parent = el;
      el.children.push(child);
      return child;
    },
    remove() {
      if (!el.parent) return;
      const i = el.parent.children.indexOf(el);
      if (i >= 0) el.parent.children.splice(i, 1);
      el.parent = null;
    },
    querySelector(sel) {
      const cls = sel.replace(/^\./, '');
      const walk = (node) => {
        for (const c of node.children) {
          if (String(c.className || '').split(/\s+/).indexOf(cls) >= 0) return c;
          const hit = walk(c);
          if (hit) return hit;
        }
        return null;
      };
      return walk(el);
    },
  };
  Object.defineProperty(el, 'textContent', {
    get() { return el.children.length ? el.children.map((c) => c.textContent).join('') : el._text; },
    set(v) {
      el.children.forEach((c) => { c.parent = null; });
      el.children = [];
      el._text = v == null ? '' : String(v);
    },
  });
  return el;
}

function makeHarness(overrides) {
  const calls = [];
  const toasts = [];
  let progressHandler = null;
  let offCalled = 0;
  let pendingResolve = null;
  const catalog = { uvr: { nameZh: 'UVR', nameEn: 'UVR' } };
  const deps = Object.assign({
    T: (key, vars) => key + (vars ? ':' + JSON.stringify(vars) : ''),
    win: {
      AppCatalog: {
        get: (id) => catalog[id] || null,
        nameOf: (id) => (catalog[id] ? catalog[id].nameZh : id),
        installModeOf: () => 'winget',
      },
    },
    invoke: (channel, arg) => {
      calls.push({ channel, arg });
      if (channel === Channels.CHANNELS.SUPER.INSTALL) {
        return new Promise((resolve) => { pendingResolve = resolve; });
      }
      if (channel === Channels.CHANNELS.SUPER.INSTALL_CANCEL) return Promise.resolve({ ok: true });
      return Promise.resolve({ ok: true });
    },
    Channels,
    on: (channel, fn) => {
      assert.strictEqual(channel, Channels.CHANNELS.SUPER.INSTALL_PROGRESS);
      progressHandler = fn;
      return () => { offCalled++; };
    },
    toast: (msg, kind) => toasts.push({ msg, kind }),
    h: fakeEl,
    langGetter: () => 'zh',
    isDesktop: true,
  }, overrides || {});
  return {
    flow: Flow.createFlow(deps),
    calls, toasts,
    resolveInstall: (r) => { assert.ok(pendingResolve, '还没有发起安装'); pendingResolve(r); },
    emit: (d) => { if (progressHandler) progressHandler(d); },
    get offCalled() { return offCalled; },
  };
}

function buttonState(flow) {
  return { disabled: false };
}

t('CF1 下载进度刷新时不重建取消按钮，点击后调用 INSTALL_CANCEL', async () => {
  const h = makeHarness({
    win: {
      AppCatalog: {
        get: (id) => ({ nameZh: id, nameEn: id, direct: { version: '1.0.0' } }),
        nameOf: (id) => id,
        installModeOf: () => 'direct',
      },
    },
  });
  const stateEl = fakeEl('div');
  const btnEl = buttonState();
  const p = h.flow.installCatalogApp('uvr', stateEl, btnEl, null);
  assert.strictEqual(btnEl.disabled, true, '安装中确认按钮应禁用');
  assert.strictEqual(h.calls[0].channel, Channels.CHANNELS.SUPER.INSTALL);
  assert.strictEqual(h.calls[0].arg, 'uvr');
  assert.ok(/depsInstalling/.test(stateEl.textContent), '初始应显示准备安装：' + stateEl.textContent);

  h.emit({ appId: 'uvr', phase: 'connecting' });
  const cancelBtn = stateEl.querySelector('.lib-cancel-btn');
  assert.ok(cancelBtn, '开始下载后应出现取消按钮');
  assert.ok(/depsDirectConnecting/.test(stateEl.textContent));
  h.emit({ appId: 'uvr', phase: 'downloading', percent: 10 });
  h.emit({ appId: 'uvr', phase: 'downloading', percent: 55 });
  assert.strictEqual(stateEl.querySelector('.lib-cancel-btn'), cancelBtn, '进度刷新不能替换取消按钮节点');
  assert.ok(/depsDirectDownloading/.test(stateEl.textContent));
  assert.ok(stateEl.textContent.includes('55'), '进度文案应包含当前百分比：' + stateEl.textContent);

  h.emit({ appId: 'uvr', phase: 'verifying' });
  assert.strictEqual(stateEl.querySelector('.lib-cancel-btn'), null, '校验阶段不可取消，应移除取消按钮');
  assert.ok(/depsDirectVerifying/.test(stateEl.textContent));

  h.emit({ appId: 'uvr', phase: 'downloading', percent: 99 });
  const cancelBtn2 = stateEl.querySelector('.lib-cancel-btn');
  assert.ok(cancelBtn2, '再次进入下载阶段应重新出现取消按钮');
  await cancelBtn2.onclick();
  const cancelCall = h.calls.find((c) => c.channel === Channels.CHANNELS.SUPER.INSTALL_CANCEL);
  assert.ok(cancelCall && cancelCall.arg === 'uvr', '点击取消应调用 INSTALL_CANCEL 并带 appId');
  assert.strictEqual(cancelBtn2.disabled, true);

  h.resolveInstall({ ok: false, cancelled: true });
  await p;
  assert.strictEqual(h.offCalled, 1, '安装结束后应退订进度');
  assert.strictEqual(btnEl.disabled, false, '结束后确认按钮应恢复');
  assert.strictEqual(stateEl.textContent, 'settings.depsCancelled');
  assert.strictEqual(h.toasts[h.toasts.length - 1].kind, 'info');
});

t('CF2 官方直下路径也显示取消按钮，安装向导打开后不谎报安装成功', async () => {
  const h = makeHarness({
    win: {
      AppCatalog: {
        get: (id) => ({ nameZh: id, nameEn: id }),
        nameOf: (id) => id,
        installModeOf: () => 'direct',
      },
    },
  });
  const stateEl = fakeEl('div');
  const btnEl = buttonState();
  let installedCalled = 0;
  const p = h.flow.installCatalogApp('freefilesync', stateEl, btnEl, () => { installedCalled++; });
  h.emit({ appId: 'freefilesync', phase: 'connecting' });
  assert.ok(stateEl.querySelector('.lib-cancel-btn'), 'direct 软件从 connecting 阶段就应可取消');
  h.emit({ appId: 'freefilesync', phase: 'launching' });
  assert.strictEqual(stateEl.querySelector('.lib-cancel-btn'), null, '启动安装向导阶段不可取消');
  h.emit({ appId: 'freefilesync', phase: 'installer-opened' });
  assert.ok(/depsInstallerOpenedHint/.test(stateEl.textContent));
  h.resolveInstall({ ok: true, installerLaunched: true, interactive: true });
  await p;
  assert.strictEqual(installedCalled, 0, '只是打开安装向导，不能触发“已安装”回调');
  assert.strictEqual(stateEl.textContent, 'settings.depsInstallerOpenedHint');
  assert.strictEqual(h.toasts[h.toasts.length - 1].msg, 'settings.depsInstallerOpenedToast');
  assert.strictEqual(btnEl.disabled, false);
});

t('CF3 winget 普通进度阶段不带取消按钮，完成后回调并提示成功', async () => {
  const h = makeHarness();
  const stateEl = fakeEl('div');
  const btnEl = buttonState();
  let installed = null;
  const p = h.flow.installCatalogApp('uvr', stateEl, btnEl, (r) => { installed = r; });
  h.emit({ appId: 'uvr', phase: 'installing', percent: 42 });
  assert.ok(/depsInstallingPct/.test(stateEl.textContent));
  assert.strictEqual(stateEl.querySelector('.lib-cancel-btn'), null, 'winget 安装不显示直下取消按钮');
  h.emit({ appId: 'other-app', phase: 'downloading', percent: 5 });
  assert.strictEqual(stateEl.querySelector('.lib-cancel-btn'), null, '其他 appId 的事件应被忽略，不能冒出取消按钮');
  h.emit({ appId: 'uvr', phase: 'done', percent: 100 });
  h.resolveInstall({ ok: true, installed: true, exePath: 'C:\\x\\uvr.exe' });
  await p;
  assert.ok(installed && installed.exePath, '安装成功应回调 onInstalled');
  assert.strictEqual(stateEl.textContent, 'settings.depsReady');
  assert.strictEqual(h.toasts[h.toasts.length - 1].msg, 'settings.depsInstallDone:{"app":"UVR"}');
  assert.strictEqual(h.toasts[h.toasts.length - 1].kind, 'success');
});

t('CF4 busy / needsCheck / fallback / 异常分支文案与动作正确', async () => {
  let h = makeHarness();
  let stateEl = fakeEl('div');
  let p = h.flow.installCatalogApp('uvr', stateEl, null, null);
  h.resolveInstall({ ok: false, busy: true });
  await p;
  assert.strictEqual(stateEl.textContent, 'settings.depsBusy');
  assert.strictEqual(h.toasts[h.toasts.length - 1].kind, 'warn');

  h = makeHarness();
  stateEl = fakeEl('div');
  let checked = 0;
  p = h.flow.installCatalogApp('uvr', stateEl, null, () => { checked++; });
  h.resolveInstall({ ok: true, installed: false, needsCheck: true });
  await p;
  assert.strictEqual(stateEl.textContent, 'settings.depsInstalledNoPath');
  assert.strictEqual(checked, 1);

  h = makeHarness();
  stateEl = fakeEl('div');
  p = h.flow.installCatalogApp('uvr', stateEl, null, null);
  h.resolveInstall({ ok: false, fallback: true, officialUrl: 'https://example.com/download' });
  await p;
  assert.strictEqual(stateEl.textContent, 'settings.depsManual');
  assert.strictEqual(h.toasts[h.toasts.length - 1].kind, 'warn');
  const open = h.calls.find((c) => c.channel === Channels.CHANNELS.SHELL.OPEN_URL);
  assert.ok(open && open.arg === 'https://example.com/download', '回退官网地址应被打开');

  h = makeHarness({ invoke: () => Promise.reject(new Error('网络断开')) });
  stateEl = fakeEl('div');
  const btnEl = buttonState();
  await h.flow.installCatalogApp('uvr', stateEl, btnEl, null);
  assert.ok(/settings\.depsInstallFail/.test(stateEl.textContent) && stateEl.textContent.includes('网络断开'));
  assert.strictEqual(btnEl.disabled, false, '异常后按钮也要恢复可点');
  assert.strictEqual(h.offCalled >= 1, true);
});

t('CF5 桌面限制、未知应用与页面离开后的静默处理', async () => {
  let h = makeHarness({ isDesktop: false });
  let stateEl = fakeEl('div');
  await h.flow.installCatalogApp('uvr', stateEl, null, null);
  assert.strictEqual(h.calls.length, 0, '非桌面环境不能调用安装 IPC');
  assert.strictEqual(h.toasts[0].msg, 'settings.depsDesktopOnly');

  h = makeHarness();
  stateEl = fakeEl('div');
  await h.flow.installCatalogApp('not-exist', stateEl, null, null);
  assert.strictEqual(h.calls.length, 0, '未知 appId 不能触发安装');
  assert.strictEqual(h.toasts[0].msg, 'settings.depsUnknownApp');

  h = makeHarness();
  stateEl = fakeEl('div');
  let installed = 0;
  const p = h.flow.installCatalogApp('uvr', stateEl, null, () => { installed++; });
  stateEl.isConnected = false;
  h.resolveInstall({ ok: true, installed: true });
  await p;
  assert.strictEqual(installed, 0, '节点已离开页面时不能再触发安装后回调');
  assert.strictEqual(h.offCalled, 1, '节点离开也要退订进度事件');
});

done();