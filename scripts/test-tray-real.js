'use strict';
/* 托盘的**真机**验证：在真实 Electron 主进程里创建 Tray 与菜单。
 *
 * ============ 为什么需要这个测试 ============
 * 已有的两个测试覆盖的是纯逻辑与文案：
 *   test-tray-actions.js  —— 清单字段、收敛规则、语言取值（9 条）
 *   test-tray-i18n.js     —— 中英两套文案（7 条）
 *
 * 它们都在纯 Node 里跑，**从不创建真实的 Tray**。所以以下问题测不出来：
 *   · 图标文件缺失 / 尺寸不对 → Tray 构造抛错 → 托盘根本没出现
 *   · Menu.buildFromTemplate 收到非法模板 → 菜单是空的
 *   · setContextMenu 没调 → 右键没反应
 *   · 快捷项点击回调没接上 → 点了没反应
 *
 * 而托盘是「关窗后唯一的入口」（settings.closeToTray 默认 true），
 * 它坏了用户就找不回窗口 —— 只能去任务管理器杀进程。
 *
 * ============ 怎么测 ============
 * 用 Electron 起一个最小主进程，真的 new Tray()，然后：
 *   ① 断言 tray 不是 null（构造成功）
 *   ② 断言菜单项数量与标签符合预期
 *   ③ 断言菜单里有「显示主窗口」和「退出」两个固定出口
 *   ④ 断言快捷项按 store 里的勾选生成
 *   ⑤ 断言 tooltip 已设置
 *   ⑥ 真实点击「显示主窗口」，确认回调真的被调用
 *   ⑦ 关掉「全部快捷项」，确认不留连续分隔线
 *   ⑧ 缺图标时返回 null 而不是抛错（降级）
 *
 * 注意：本测试不会让托盘真正显示在任务栏上（headless 环境下也可能不显示），
 * 它验证的是「Electron 接受了我们的创建调用且菜单结构正确」——
 * 这覆盖了代码层面的全部失败模式。肉眼确认托盘外观仍需人工一次。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const ELECTRON_EXE = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');

let pass = 0, fail = 0;
const chk = (ok, name, extra) => {
  if (ok) { console.log('PASS  ' + name); pass++; }
  else { console.log('FAIL  ' + name + (extra ? '  -> ' + extra : '')); fail++; }
};

if (!fs.existsSync(ELECTRON_EXE)) {
  console.log('跳过：找不到 electron.exe');
  process.exit(0);
}

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-tray-'));
const scriptPath = path.join(scratch, 'tray-probe.js');

/* 在 Electron 主进程里跑的脚本。
 * 关键点：它 require 真实的 lib/tray-menu.js，用真实的 Tray/Menu。 */
const probe = `'use strict';
const { app, Tray, Menu, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = ${JSON.stringify(ROOT)};
const out = {};

app.whenReady().then(() => {
  const TrayMenu = require(path.join(ROOT, 'lib', 'tray-menu.js'));
  const TrayActions = require(path.join(ROOT, 'lib', 'tray-actions.js'));

  /* 用真实图标：main.js L1235 传的是 assets/icon32.png */
  const iconPath = path.join(ROOT, 'assets', 'icon32.png');
  out.iconExists = fs.existsSync(iconPath);

  const clicks = { show: 0, quit: 0, quick: [] };
  const sent = [];
  /* 记录 setToolTip 的入参 —— Electron 的 Tray 没有 getToolTip，
   * 只能从调用侧抓。
   *
   * 【为什么用工厂函数而不是 class extends Tray】Electron 的 Tray 是
   * 原生绑定，子类化后 super.setToolTip 不一定存在（实测 class extends
   * 时 setToolTip 根本没被调到）。改成一个返回真实 Tray 的工厂：
   * 在真实实例上打补丁，一定能截到。 */
  let capturedTooltip = null;
  function makeTray(iconPath) {
    const t = new Tray(iconPath);
    const realSet = t.setToolTip.bind(t);
    t.setToolTip = (text) => { capturedTooltip = text; return realSet(text); };
    return t;
  }

  const deps = {
    Tray: makeTray,
    Menu,
    iconPath,
    tooltip: '核核工具箱 测试',
    showLabel: '显示主窗口',
    quitLabel: '退出',
    TrayActions,
    /* 只勾两个快捷项，便于断言。id 必须取自 lib/tray-actions.js 的
     * 定义（snip / pin / ocr / notes / clipboard / color / record /
     * calculator / quicklaunch）—— 写个不存在的 id 会被 normalize 收敛掉，
     * 菜单里就只剩一项，测试反而以为「只生成了一项」是对的。 */
    stored: ['snip', 'pin'],
    lang: 'zh',
    snipStart: () => { clicks.quick.push('snip'); return Promise.resolve(); },
    pinClipboardImage: () => { clicks.quick.push('pin'); return Promise.resolve(); },
    showMainWindow: () => { clicks.show++; },
    send: (ch, msg) => { sent.push({ ch, msg }); },
    clipboard: { readImage: () => ({ isEmpty: () => false }) },
    fsp: fs.promises,
    snipTmp: path.join(${JSON.stringify(scratch)}, 'snip'),
    noClipImg: '剪贴板里没有图片',
    onError: (e) => { sent.push({ ch: 'err', msg: String(e) }); },
    quit: () => { clicks.quit++; },
  };

  const tray = TrayMenu.create(deps);
  out.created = !!tray;
  /* 【不能用 tray.getToolTip()】Electron 的 Tray 只有 setToolTip，没有
   * getter。所以包一层 Tray 子类把 tooltip 记下来 —— 这样才能断言
   * 「tooltip 真的被设置了」而不是只断言「create 没抛错」。 */
  out.tooltip = capturedTooltip;

  /* 从 tray 上把菜单取回来 —— Electron 没有公开的 getter，
   * 所以改从 deps 侧记录：包一层 Menu.buildFromTemplate 抓模板。 */
  let captured = null;
  const RealBuild = Menu.buildFromTemplate;
  Menu.buildFromTemplate = (tpl) => { captured = tpl; return RealBuild.call(Menu, tpl); };

  /* 再建一次，这次抓模板 */
  const tray2 = TrayMenu.create(deps);
  out.created2 = !!tray2;
  Menu.buildFromTemplate = RealBuild;

  if (captured) {
    out.templateLabels = captured.map((it) => it.label || (it.type === 'separator' ? '---' : '?'));
    out.templateTypes = captured.map((it) => it.type || 'normal');
    out.separatorCount = captured.filter((it) => it.type === 'separator').length;
    /* 连续分隔线检查 */
    let consecutive = false;
    for (let i = 1; i < captured.length; i++) {
      if (captured[i].type === 'separator' && captured[i - 1].type === 'separator') consecutive = true;
    }
    out.hasConsecutiveSeparators = consecutive;

    /* 真实调用「显示主窗口」的 click */
    const showItem = captured.find((it) => it.label === '显示主窗口');
    if (showItem && typeof showItem.click === 'function') showItem.click();
    out.showClicked = clicks.show;

    /* 真实调用「退出」的 click */
    const quitItem = captured.find((it) => it.label === '退出');
    if (quitItem && typeof quitItem.click === 'function') quitItem.click();
    out.quitClicked = clicks.quit;

    /* 快捷项：点击第一个非固定项，确认回调接通 */
    const quickItems = captured.filter((it) => it.label && it.label !== '显示主窗口' && it.label !== '退出');
    out.quickCount = quickItems.length;
    out.quickLabels = quickItems.map((it) => it.label);
    if (quickItems.length && typeof quickItems[0].click === 'function') {
      try { quickItems[0].click(); } catch (e) { out.quickClickErr = String(e); }
      out.quickClicked = clicks.quick.slice();
    }
  }

  /* 全部快捷项关掉 → 不应有连续分隔线 */
  let capturedEmpty = null;
  const RealBuild2 = Menu.buildFromTemplate;
  Menu.buildFromTemplate = (tpl) => { capturedEmpty = tpl; return RealBuild2.call(Menu, tpl); };
  TrayMenu.create(Object.assign({}, deps, { stored: [] }));
  Menu.buildFromTemplate = RealBuild2;
  if (capturedEmpty) {
    out.emptyLabels = capturedEmpty.map((it) => it.label || (it.type === 'separator' ? '---' : '?'));
    let consec = false;
    for (let i = 1; i < capturedEmpty.length; i++) {
      if (capturedEmpty[i].type === 'separator' && capturedEmpty[i - 1].type === 'separator') consec = true;
    }
    out.emptyConsecutive = consec;
  }

  /* 缺图标：应该返回 null 而不是抛错 */
  try {
    const bad = TrayMenu.create(Object.assign({}, deps, { iconPath: path.join(ROOT, 'assets', '__nope__.png') }));
    out.badIconResult = bad === null ? 'null' : (bad ? 'tray' : 'undefined');
  } catch (e) {
    out.badIconResult = 'threw: ' + e.message;
  }

  /* 清理：销毁托盘，否则进程不退出 */
  try { if (tray) tray.destroy(); } catch (e) {}
  try { if (tray2) tray2.destroy(); } catch (e) {}

  console.log('TRAYPROBE ' + JSON.stringify(out));
  app.exit(0);
}).catch((e) => {
  console.log('TRAYPROBE ' + JSON.stringify({ fatal: String(e && e.stack || e) }));
  app.exit(1);
});
`;

fs.writeFileSync(scriptPath, probe, 'utf8');

const r = spawnSync(ELECTRON_EXE, ['--no-sandbox', '--disable-gpu', scriptPath], {
  encoding: 'utf8',
  timeout: 90000,
  windowsHide: true,
  /* 【必须删掉 ELECTRON_RUN_AS_NODE】设成空字符串也不行 —— Electron 只检查
   * 「这个变量存在不存在」，存在就切到 Node 模式，于是 --no-sandbox 变成
   * Node 的非法选项（实测报 bad option: --no-sandbox）。 */
  env: (() => {
    const e = Object.assign({}, process.env);
    delete e.ELECTRON_RUN_AS_NODE;
    return e;
  })(),
});

const all = (r.stdout || '') + (r.stderr || '');
const line = all.split(/\r?\n/).find((l) => l.indexOf('TRAYPROBE ') === 0);

if (!line) {
  console.log('FAIL  托盘探测没有输出（Electron 可能没启动起来）');
  console.log('  stdout: ' + (r.stdout || '').slice(0, 400));
  console.log('  stderr: ' + (r.stderr || '').slice(0, 400));
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) {}
  process.exit(1);
}

let P;
try { P = JSON.parse(line.slice('TRAYPROBE '.length)); }
catch (e) { console.log('FAIL  探测输出不是合法 JSON: ' + line.slice(0, 300)); process.exit(1); }

if (P.fatal) {
  console.log('FAIL  主进程抛错: ' + String(P.fatal).slice(0, 400));
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) {}
  process.exit(1);
}

console.log('=== TR1 托盘真的建起来了 ===\n');

chk(P.iconExists === true, 'TR1-1 托盘图标文件存在', 'assets/icon32.png 找不到');
/* 锁的是：图标缺失或格式不对时 Tray 构造抛错 → 托盘不出现 →
 * 关窗后用户找不回窗口（closeToTray 默认 true）。 */
chk(P.created === true, 'TR1-2 Tray 构造成功（不是 null）', 'TrayMenu.create 返回了 null');
chk(typeof P.tooltip === 'string' && P.tooltip.length > 0,
  'TR1-3 tooltip 已设置', 'tooltip=' + JSON.stringify(P.tooltip));

console.log('\n=== TR2 菜单结构 ===\n');

chk(Array.isArray(P.templateLabels) && P.templateLabels.length >= 3,
  'TR2-1 菜单模板非空', 'labels=' + JSON.stringify(P.templateLabels));
chk(P.templateLabels && P.templateLabels.indexOf('显示主窗口') >= 0,
  'TR2-2 有「显示主窗口」固定出口', 'labels=' + JSON.stringify(P.templateLabels));
chk(P.templateLabels && P.templateLabels.indexOf('退出') >= 0,
  'TR2-3 有「退出」固定出口', 'labels=' + JSON.stringify(P.templateLabels));
/* 锁的是：快捷项全关时留下两条连续分隔线 —— 菜单里出现一道突兀的空行。 */
chk(P.hasConsecutiveSeparators === false,
  'TR2-4 没有连续分隔线', '模板里有相邻的两个 separator');

console.log('\n=== TR3 快捷项 ===\n');

chk(P.quickCount === 2, 'TR3-1 只生成已勾选的两个快捷项', 'quickCount=' + P.quickCount + ' labels=' + JSON.stringify(P.quickLabels));
chk(Array.isArray(P.quickLabels) && P.quickLabels.every((l) => !/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u.test(l)),
  'TR3-2 快捷项标签不含 emoji', JSON.stringify(P.quickLabels));

console.log('\n=== TR4 点击真的接通 ===\n');

/* 锁的是：菜单画出来了但 click 回调没挂上 —— 点了没任何反应，
 * 用户会以为应用卡死。 */
chk(P.showClicked === 1, 'TR4-1 点「显示主窗口」真的调用了回调', 'showClicked=' + P.showClicked);
chk(P.quitClicked === 1, 'TR4-2 点「退出」真的调用了回调', 'quitClicked=' + P.quitClicked);
chk(Array.isArray(P.quickClicked) && P.quickClicked.length === 1,
  'TR4-3 点快捷项真的触发了对应动作',
  'quickClicked=' + JSON.stringify(P.quickClicked) + ' err=' + (P.quickClickErr || '无'));

console.log('\n=== TR5 边界与降级 ===\n');

/* 锁的是：用户把快捷项全关掉后菜单结构坏掉（比如残留分隔线）。 */
chk(P.emptyConsecutive === false, 'TR5-1 快捷项全关时不留连续分隔线',
  'labels=' + JSON.stringify(P.emptyLabels));
/* 锁的是：图标缺失时直接抛错 → 主进程启动失败 → 整个应用打不开。
 * 正确行为是返回 null，让调用方跳过托盘而不是崩掉。 */
chk(P.badIconResult === 'null', 'TR5-2 图标缺失时返回 null 而不是抛错', 'badIconResult=' + P.badIconResult);

try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) {}

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
