'use strict';
/* lib/autostart-extra.js 的行为测试（不启动 Electron）。
 *
 * 锁的是：
 *   · loadExtra 把 inventory 渲染成「建议卡 + 其他来源卡 + 三张列表卡」；
 *   · 读取失败时给出可读错误卡，不抛到页面外；
 *   · 启动文件夹/计划任务/服务超过上限时显示「只显示前 N 个」；
 *   · 打开入口按钮把路径透传给 FS.OPEN_PATH，缺失入口给出 warn 提示；
 *   · 建议卡在 StartupAdvice 不存在或没有条目时不渲染。
 */
const assert = require('assert');

const CH = {
  AUTOSTART: { INVENTORY: 'autostart:inventory' },
  FS: { OPEN_PATH: 'fs:open-path' },
};

function makeEl(tag) {
  const n = {
    tag,
    className: '',
    text: '',
    children: [],
    attrs: {},
    style: {},
    _onclick: null,
    classList: { add() {}, remove() {}, toggle() {} },
    appendChild(c) { n.children.push(c); return c; },
  };
  let html = '';
  Object.defineProperty(n, 'innerHTML', {
    get() { return html; },
    set(v) { html = String(v); if (html === '') n.children.length = 0; },
  });
  return n;
}

function makeDeps(inv, opts) {
  const o = opts || {};
  const calls = { invoke: [], toast: [] };
  const div = (cls, ...kids) => {
    const n = makeEl('div');
    n.className = cls || '';
    for (const k of kids) {
      if (k === null || k === undefined) continue;
      if (typeof k === 'string') n.text += k;
      else n.children.push(k);
    }
    return n;
  };
  const h = (tag, attrs, ...kids) => {
    const n = makeEl(tag);
    n.attrs = attrs || {};
    n.className = (attrs && attrs.class) || '';
    for (const k of kids) {
      if (k === null || k === undefined) continue;
      if (typeof k === 'string') n.text += k;
      else n.children.push(k);
    }
    return n;
  };
  const btn = (label, cls, onclick) => {
    const n = makeEl('button');
    n.text = label;
    n.className = cls || '';
    n._onclick = onclick;
    return n;
  };
  const T = (s, vars) => String(s).replace(/\{(\w+)\}/g, (_, k) => (vars && k in vars) ? String(vars[k]) : '{' + k + '}');
  return {
    calls,
    deps: {
      div, h, btn, T,
      ui: { loadingBlock: (text) => div('loading', text) },
      toast: (msg, level) => calls.toast.push({ msg, level }),
      invoke: (channel, ...args) => {
        calls.invoke.push({ channel, args });
        if (channel === CH.AUTOSTART.INVENTORY) {
          if (o.inventoryError) return Promise.reject(new Error('inventory boom'));
          return Promise.resolve(inv);
        }
        if (channel === CH.FS.OPEN_PATH) {
          if (o.openError) return Promise.reject(new Error('open boom'));
          return Promise.resolve({ ok: true });
        }
        return Promise.resolve({});
      },
      Channels: { CHANNELS: CH },
      errText: (e) => 'ERR:' + (e && e.message ? e.message : String(e)),
    },
  };
}

function textOf(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  return (node.text || '') + (node.children || []).map(textOf).join('');
}

function walk(node, out) {
  if (!node) return out || [];
  const arr = out || [];
  arr.push(node);
  for (const c of node.children || []) walk(c, arr);
  return arr;
}

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

const extra = require('../lib/autostart-extra');
const advice = require('../lib/startup-advice');

(async () => {
  const hadSA = Object.prototype.hasOwnProperty.call(globalThis, 'StartupAdvice');
  const oldSA = globalThis.StartupAdvice;
  globalThis.StartupAdvice = advice;

  const invFull = {
    run: [{ name: '微信', cmd: 'wechat.exe' }, { name: 'Windows 安全中心', cmd: 'security.exe' }],
    startupDirs: [
      { label: '当前用户启动文件夹', dir: 'C:/Users/x/Startup', exists: true, items: [{ name: 'A.lnk' }] },
      { label: '所有用户启动文件夹', dir: 'C:/ProgramData/Startup', exists: false, items: [] },
    ],
    tasks: Array.from({ length: 41 }, (_, i) => ({ name: 'Task' + (i + 1), state: 'Ready', path: 'C:/t' + i })),
    services: [{ displayName: 'SvcA', state: 'Running', name: 'svcA' }],
    panels: { tasks: 'tasks.msc', services: 'services.msc' },
  };

  const box = makeEl('div');
  const env = makeDeps(invFull);
  await extra.loadExtra(box, true, env.deps);

  t('AE-1 成功路径渲染 5 张卡：建议、其他来源、启动文件夹、计划任务、服务', () => {
    assert.strictEqual(box.children.length, 5);
    assert.ok(textOf(box).includes('开机加速建议'));
    assert.ok(textOf(box).includes('其他自启来源'));
    assert.ok(textOf(box).includes('Task1'));
    assert.ok(textOf(box).includes('SvcA'));
    assert.ok(textOf(box).includes('A.lnk'));
    assert.ok(textOf(box).includes('不存在'));
  });

  t('AE-2 force 透传到 AUTOSTART.INVENTORY，且只发起一次读取', () => {
    const invCalls = env.calls.invoke.filter((c) => c.channel === CH.AUTOSTART.INVENTORY);
    assert.strictEqual(invCalls.length, 1, 'inventory 调用次数不对');
    assert.deepStrictEqual(invCalls[0].args[0], { force: true });
  });

  t('AE-3 超过上限 40 的计划任务显示省略提示', () => {
    assert.ok(textOf(box).includes('只显示前 40 个（共 41 个）'));
  });

  t('AE-4 有路径的打开按钮把 allowUnsafe 透传给 FS.OPEN_PATH', () => {
    const buttons = walk(box).filter((n) => n.tag === 'button');
    const openExists = buttons.find((b) => textOf(b) === '打开');
    assert.ok(openExists, '找不到启动文件夹的打开按钮');
    openExists._onclick();
    openExists._onclick();
    const openCalls = env.calls.invoke.filter((c) => c.channel === CH.FS.OPEN_PATH);
    assert.strictEqual(openCalls.length, 2);
    assert.strictEqual(openCalls[0].args[0], 'C:/Users/x/Startup');
    assert.strictEqual(openCalls[0].args[1].allowUnsafe, true);
  });

  const boxEmpty = makeEl('div');
  const envEmpty = makeDeps({ startupDirs: [], tasks: [], services: [] }, { openError: true });
  await extra.loadExtra(boxEmpty, false, envEmpty.deps);
  t('AE-5 空 inventory 不渲染建议卡，三张列表卡走空态', () => {
    assert.strictEqual(boxEmpty.children.length, 4);
    const txt = textOf(boxEmpty);
    assert.ok(txt.includes('启动文件夹是空的'));
    assert.ok(txt.includes('没有第三方计划任务'));
    assert.ok(txt.includes('没有自动启动的服务'));
    assert.ok(!txt.includes('开机加速建议'));
  });

  t('AE-6 缺省面板路径点击「打开任务计划」给 warn 提示', () => {
    const b = walk(boxEmpty).find((n) => n.tag === 'button' && textOf(n) === '打开任务计划');
    assert.ok(b);
    b._onclick();
    assert.ok(envEmpty.calls.toast.some((x) => x.level === 'warn' && x.msg.includes('系统没有提供这个入口')));
  });

  t('AE-6b 空 inventory 可写入 toast 但不发 OPEN_PATH', () => {
    assert.strictEqual(envEmpty.calls.invoke.filter((c) => c.channel === CH.FS.OPEN_PATH).length, 0);
  });

  const boxFail = makeEl('div');
  const envFail = makeDeps(null, { inventoryError: true });
  await extra.loadExtra(boxFail, true, envFail.deps);
  t('AE-7 inventory 读取失败时显示错误卡并返回', () => {
    assert.strictEqual(boxFail.children.length, 1);
    const txt = textOf(boxFail);
    assert.ok(txt.includes('读取失败'));
    assert.ok(txt.includes('ERR:inventory boom'));
  });

  t('AE-8 adviceCard 在缺少 StartupAdvice 时返回 null', () => {
    const saved = globalThis.StartupAdvice;
    try {
      delete globalThis.StartupAdvice;
      assert.strictEqual(extra.adviceCard(makeDeps({}).deps, { run: [] }), null);
    } finally { globalThis.StartupAdvice = saved; }
  });

  t('AE-9 sourceLabel 对 run/task/service/启动文件夹与未知来源都给出可读文本', () => {
    const ctx = makeDeps({}).deps;
    const card = extra.adviceCard(ctx, {
      run: [{ name: 'UnknownApp', cmd: 'x.exe' }],
      tasks: [{ name: 'T', path: 'p' }],
      services: [{ displayName: 'S', name: 's' }],
      startupDirs: [{ label: '启动文件夹', items: [{ name: 'D' }] }],
    });
    assert.ok(card, '有建议时应渲染卡片');
    const txt = textOf(card);
    assert.ok(txt.includes('注册表自启'));
    assert.ok(txt.includes('计划任务'));
    assert.ok(txt.includes('自启服务'));
    assert.ok(txt.includes('启动文件夹'));
  });

  const box2 = makeEl('div');
  const env2 = makeDeps(invFull, { openError: true });
  await extra.loadExtra(box2, false, env2.deps);
  const openBtn = walk(box2).find((n) => n.tag === 'button' && textOf(n) === '打开');
  openBtn._onclick();
  await new Promise((r) => setImmediate(r));
  t('AE-10 openPanel 中 FS.OPEN_PATH 失败时 toast error', () => {
    assert.ok(env2.calls.toast.some((x) => x.level === 'error' && x.msg.includes('ERR:open boom')));
  });

  if (hadSA) globalThis.StartupAdvice = oldSA;
  else delete globalThis.StartupAdvice;

  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});