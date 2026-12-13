'use strict';
/* 恢复出厂设置端到端：真实 Electron + 真实 preload + 真实设置页按钮。
 *
 * ============ 为什么必须端到端 ============
 * test-factory-reset 覆盖文件层与 IPC 编排（FR1–FR9），但它直接调模块、
 * 不经过 preload、不点按钮。真实链路上仍可能断在：
 *   · 设置页/确认框的选择器改了，点击没有发出 invoke；
 *   · preload 把 app:factory-reset 拼错，渲染层收到 "No handler"；
 *   · 数据删了却不重启，或备份根本没生成。
 *
 * ============ 为什么必须等进程退出再断言 ============
 * Windows 上 Electron 的 userData 目录被 Chromium 持有目录句柄。删除
 * 其中的文件/子目录时，DeleteFile 会成功但目录项可能进入 delete-pending，
 * 直到持有句柄的进程退出才真正消失。产品的恢复出厂设置最后一步就是
 * app.exit(0)，所以真实语义是「退出后数据才彻底干净」。
 * 这条测试因此让 app-reset 走真实 app.exit，由父进程在 Electron 退出后
 * 检查文件；如果在进程内立即断言，会把正常的 delete-pending 误判成失败。
 *
 * relaunch 用桩：只落一个标记文件，证明「删除后确实请求了重启」；
 * 不真的再起一个实例，避免测试进程套娃。
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { ELECTRON_EXE, hasElectron, prepareScratch } = require('./lib/electron-launch');

const ROOT = path.resolve(__dirname, '..');
if (!hasElectron()) {
  console.log('SKIP  未安装 electron，跳过恢复出厂设置端到端');
  process.exit(0);
}

const UDD = fs.mkdtempSync(path.join(ROOT, '.tmp-factory-e2e-'));
const RUNNER = path.join(UDD, 'runner.js');
const UI_RESULT = path.join(UDD, 'ui-result.json');
const RELAUNCHED = path.join(UDD, 'relaunched.txt');
fs.mkdirSync(path.join(UDD, 'notes'), { recursive: true });
fs.mkdirSync(path.join(UDD, 'clip-img'), { recursive: true });
fs.writeFileSync(path.join(UDD, 'hehe-data.json'), JSON.stringify({
  schemaVersion: 5,
  settings: { lang: 'zh', accent: 'jade' },
  favorites: ['base64'],
  recents: ['base64'],
  quicklaunch: [],
  commands: [],
  clipHistory: [],
  notes: [{ id: 'n1', title: '保留我', body: '旧数据' }],
  autostartBackup: [],
}, null, 2));
fs.writeFileSync(path.join(UDD, 'notes', 'a.txt'), '笔记内容');
fs.writeFileSync(path.join(UDD, 'clip-img', 'x.png'), 'fake-png');

fs.writeFileSync(RUNNER, `
const { app, BrowserWindow, ipcMain, session } = require('electron');
const fs = require('fs');
const path = require('path');
const ROOT = ${JSON.stringify(ROOT)};
const UD = ${JSON.stringify(UDD)};
const UI_RESULT = ${JSON.stringify(UI_RESULT)};
const RELAUNCHED = ${JSON.stringify(RELAUNCHED)};
app.setPath('userData', UD);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ui = { ok: false, errors: [] };
process.on('unhandledRejection', (e) => { ui.errors.push('REJ ' + ((e && e.message) || e)); });

app.whenReady().then(async () => {
  try {
    const registered = new Set();
    const reg = (k, fn) => { ipcMain.handle(k, fn); registered.add(k); };
    const ok = (data) => ({ ok: true, data });
    reg('store:get', (e, k, d) => ok(d));
    reg('store:set', () => ok(true));
    reg('store:remove', () => ok(true));
    reg('store:health', () => ok({ ok: true }));
    reg('dangerous:list', () => ok({ caps: [], enabled: [] }));
    reg('dangerous:tool-caps', () => ok({}));
    reg('app:get-autostart', () => ok(false));
    reg('app:get-info', () => ok({ appVersion: '0.11.5', electron: '43', chrome: '140', node: '22',
      v8: '14', username: 'u', hostname: 'h', userData: UD, platform: 'win32', isDev: false }));
    reg('app:crash-info', () => ok({ lastSessionCrashed: false, dir: UD, count: 0, totalBytes: 0, latest: null }));
    reg('update:cleanup', () => ok(0));
    reg('win:thumbnail', () => ok(null));
    reg('update:check', () => ok({ available: false, version: null }));

    const CH = require(path.join(ROOT, 'lib', 'channels')).CHANNELS;
    const all = new Set();
    for (const domain of Object.values(CH)) for (const ch of Object.values(domain)) all.add(ch);
    for (const ch of all) if (!registered.has(ch) && ch !== 'app:factory-reset') reg(ch, () => ok(null));

    require(path.join(ROOT, 'ipc', 'app-reset'))({
      handle: reg,
      app,
      session,
      beginReset() {},
      endReset() {},
      relaunch() { fs.writeFileSync(RELAUNCHED, '1'); },
      /* 走真实 app.exit：与产品一致，也才能让 Windows 释放 userData 目录句柄，
       * 让 delete-pending 的文件真正消失。 */
      exit() { app.exit(0); },
      log: (...a) => ui.errors.push(a.join(' ')),
    });

    const w = new BrowserWindow({ width: 1180, height: 820, show: false, useContentSize: true,
      webPreferences: { preload: path.join(ROOT, 'preload.js'), contextIsolation: true, sandbox: false } });
    w.webContents.on('console-message', (...a) => {
      const msg = (typeof a[1] === 'number') ? a[2] : (a[0] && a[0].message);
      if (/Error|TypeError|No handler/i.test(String(msg))) ui.errors.push('CONSOLE ' + String(msg).slice(0, 240));
    });
    await w.loadFile(path.join(ROOT, 'index.html'));
    for (let i = 0; i < 40; i++) {
      const ready = await w.webContents.executeJavaScript('!!(window.App && window.App.openSettings)', true).catch(() => false);
      if (ready) break;
      await sleep(200);
    }
    await w.webContents.executeJavaScript("window.App.openSettings('data'); true", true);
    await sleep(900);
    ui.hasButton = await w.webContents.executeJavaScript(
      "!!document.querySelector('.factory-reset-row button')", true);
    if (!ui.hasButton) throw new Error('设置页没有渲染出恢复出厂设置按钮');
    await w.webContents.executeJavaScript(
      "document.querySelector('.factory-reset-row button').click(); true", true);
    await sleep(500);
    ui.hasConfirm = await w.webContents.executeJavaScript(
      "(function(){var b=[].slice.call(document.querySelectorAll('.modal-foot button')).filter(function(x){return x.classList.contains('btn-danger');}); if(!b.length)return false; b[0].click(); return true;})()", true);
    if (!ui.hasConfirm) throw new Error('确认框没有出现危险操作按钮');
    ui.ok = true;
    fs.writeFileSync(UI_RESULT, JSON.stringify(ui));
    /* 等 app-reset 的 250ms 延时到点并 app.exit(0)。不在这里主动退出，
     * 否则可能抢在它的删除/重启逻辑之前。 */
    await sleep(3000);
    /* 到点还没退出说明「删除后不重启」的缺陷回来了。 */
    fs.writeFileSync(UI_RESULT, JSON.stringify(Object.assign(ui, { ok: false, error: '重置后进程没有退出' })));
    app.exit(1);
  } catch (e) {
    ui.error = (e && e.message) || String(e);
    fs.writeFileSync(UI_RESULT, JSON.stringify(ui));
    app.exit(1);
  }
});
`, 'utf8');

let stdout = '';
let exitStatus = 0;
try {
  const scratch = prepareScratch({ tag: 'factory-e2e' });
  try {
    stdout = execFileSync(ELECTRON_EXE, [...scratch.flags, RUNNER], {
      env: Object.assign({}, scratch.env, { HEHE_E2E_UDD: UDD }),
      encoding: 'utf8', timeout: 120000, windowsHide: true,
    });
  } finally {
    try { fs.rmSync(scratch.dir, { recursive: true, force: true }); } catch (e) {}
  }
} catch (e) {
  exitStatus = (e && e.status) || 1;
  stdout = String((e && e.stdout) || '') + '\n' + String((e && e.message) || e);
}

let ui = null;
/* Electron 退出后，Windows 可能还要一点时间完成 delete-pending 的目录项清理。
 * 这不是产品逻辑，给文件系统 2 秒收尾时间。 */
const waitUntil = Date.now() + 2000;
while (Date.now() < waitUntil) { /* 同步等待，测试进程没有别的事可做 */ }
try { ui = require(UI_RESULT); } catch (e) {}
const backups = fs.existsSync(UDD)
  ? fs.readdirSync(UDD).filter((n) => n.startsWith('factory-reset-backup-')) : [];

const checks = [
  ['设置页渲染出恢复出厂设置按钮', !!(ui && ui.hasButton === true)],
  ['点击后出现危险操作确认框', !!(ui && ui.hasConfirm === true)],
  ['数据文件已删除', !fs.existsSync(path.join(UDD, 'hehe-data.json'))],
  ['notes 目录已删除', !fs.existsSync(path.join(UDD, 'notes'))],
  ['clip-img 目录已删除', !fs.existsSync(path.join(UDD, 'clip-img'))],
  ['生成 factory-reset-backup-* 备份', backups.length >= 1],
  ['请求了重启', fs.existsSync(RELAUNCHED)],
];
let bad = 0;
for (const [name, pass] of checks) {
  console.log((pass ? 'PASS  ' : 'FAIL  ') + name);
  if (!pass) bad++;
}
if (ui && ui.errors && ui.errors.length) console.log('日志：\n  ' + ui.errors.join('\n  '));
if (ui && ui.error) console.log('错误：' + ui.error);
if (!ui) console.log('没有拿到界面结果；Electron 输出：\n' + stdout.slice(-1200));
try { fs.rmSync(UDD, { recursive: true, force: true }); } catch (e) {}
console.log(`\n结果: ${checks.length - bad} 通过 / ${bad} 失败`);
process.exit(bad || exitStatus ? 1 : 0);
