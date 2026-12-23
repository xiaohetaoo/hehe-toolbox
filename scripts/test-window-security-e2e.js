'use strict';
const { t, done, assert, ROOT } = require('./lib/harness');
const fs = require('fs'), os = require('os'), path = require('path');
const { promisify } = require('util');
const execFile = promisify(require('child_process').execFile);
const { rmDir } = require('./lib/test-fs');

async function probe(root, appRoot) {
  const { app, BrowserWindow, ipcMain } = require('electron');
  const { srcText, extractFn } = require(path.join(root, 'scripts/lib/harness'));
  const source = srcText('main.js', { raw: true });
  const security = require(path.join(root, 'lib/window-security'));
  /* handle 包装器在 R347 已抽到 main/ipc-runtime.js（createIpcRuntime 工厂），原先在源码文本里切出函数体再
   * 用 new Function 手传参数，R347 新增 getUiLang / IpcErrors / IpcContract 闭包依赖后探针直接报
   * ReferenceError: getUiLang is not defined。改为直接调用真实模块工厂，测的就是产品实际运行的包装器。 */
  const createIpcRuntime = require(path.join(root, 'main/ipc-runtime'));
  const handle = createIpcRuntime({
    ipcMain,
    windowSecurity: security,
    pickSendTarget: () => 'sender',
    CH: require(path.join(root, 'lib/channels')).CHANNELS,
    appDir: appRoot,
    getWin: () => null,
    getJobs: () => new Map(),
    nextJobSeq: () => 1,
    getIsWin: () => true,
    getIsMac: () => false,
    getUiLang: () => 'zh',
    getAccent: () => '#165dff',
    getStorePrefs: () => ({}),
    getToolWindows: () => [],
    getAuxWindows: () => [],
    getNativeTheme: () => ({ shouldUseDarkColors: false }),
    dangerousEnabled: () => true,
    dangerousDenied: () => '',
    dangerousDeniedAdvice: () => '',
    getCapGatedChannels: () => ({}),
  }).handle;
  const harden = new Function('fmtErr', 'windowSecurity', '__dirname', 'appDir',
    extractFn(source, 'function hardenWindow(') + ';return hardenWindow;')(String, security, appRoot, appRoot);
  let calls = 0;
  /* 必须用 preload 白名单里真实存在的通道：index.html 页面只放行
   * lib/channels.js 登记过的通道，自造的 review:ping 会被 preload 直接拒绝，
   * 测不到主进程 sender 校验这一层。 */
  const REVIEW_CH = require(path.join(root, 'lib/channels')).CHANNELS.STORE.GET;
  handle(REVIEW_CH, () => { calls++; return { value: 'pong' }; });
  app.setPath('userData', path.join(appRoot, 'profile'));
  await app.whenReady();
  const win = new BrowserWindow({ show: false, webPreferences: {
    preload: path.join(root, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false,
  } });
  harden(win);
  await win.loadFile(path.join(appRoot, 'index.html'));
  const trusted = await win.webContents.executeJavaScript('window.hehe.invoke(' + JSON.stringify(REVIEW_CH) + ')');
  const original = win.webContents.getURL();
  await win.webContents.executeJavaScript('document.querySelector("a").click()');
  await new Promise(resolve => setTimeout(resolve, 200));
  const fileBlocked = win.webContents.getURL() === original;
  await win.webContents.executeJavaScript('document.querySelector("a").href="data:text/html,untrusted";document.querySelector("a").click()');
  await new Promise(resolve => setTimeout(resolve, 200));
  const dataBlocked = win.webContents.getURL() === original;
  // Main-process loads are intentionally allowed; IPC must still reject a foreign page.
  await win.loadFile(path.join(appRoot, 'foreign.html'));
  /* 外部页面在 preload 白名单层就被 reject；executeJavaScript 会把它当
   * 未处理拒绝抛出，这里在页面内 catch 成结果对象再回传，才能验证 code。 */
  const foreign = await win.webContents.executeJavaScript(
    'window.hehe.invoke(' + JSON.stringify(REVIEW_CH) + ').then(function(r){return r;},function(e){return {ok:false,code:e&&e.code,message:e&&e.message};})');
  process.stdout.write(JSON.stringify({ trusted, fileBlocked, dataBlocked, foreign, calls }) + '\n');
  win.destroy(); app.quit();
}
t('真实隐藏 Electron 窗口拒绝 file/data 跳转，外部页面不能调用 IPC', async () => {
  const temp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'hehe-window-security-'));
  try {
    await fs.promises.writeFile(path.join(temp, 'index.html'), '<!doctype html><a href="foreign.html">open</a>');
    await fs.promises.writeFile(path.join(temp, 'foreign.html'), '<!doctype html><p>foreign page</p>');
    const helper = path.join(temp, 'probe.cjs');
    await fs.promises.writeFile(helper, 'const path=require("path");(' + probe.toString() + ')('
      + JSON.stringify(ROOT) + ',' + JSON.stringify(temp) + ').catch(e=>{console.error(e);process.exit(1);});');
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
    /* 【必须带 Chromium 兼容参数】本机不加 --no-sandbox 时 electron.exe
     * 会以 0x80000003 直接崩掉（stdout/stderr 全空），本用例只能报
     * "Command failed" 而看不出原因。详见 scripts/lib/electron-launch.js。
     * 同时把 TEMP 指到工作区内：Chromium 子进程写 %TEMP% 会被安全软件拦。 */
    const scratch = path.join(ROOT, '.tmp-e2e-ws-' + Date.now().toString(36));
    try { fs.mkdirSync(scratch, { recursive: true }); } catch (e) {}
    env.TEMP = scratch; env.TMP = scratch;
    const { stdout } = await execFile(require('electron'),
      ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--user-data-dir=' + path.join(scratch, 'udd'), helper],
      { timeout: 30000, windowsHide: true, env });
    try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) {}
    const result = JSON.parse(stdout.trim().split(/\r?\n/).find(line => line.startsWith('{')));
    assert.strictEqual(result.trusted.ok, true);
    assert.strictEqual(result.fileBlocked, true); assert.strictEqual(result.dataBlocked, true);
    /* 外部页在 preload 白名单这一层就被拒（CHANNEL_DENIED）；主进程的
     * UNTRUSTED_SENDER 兜底由 test-window-security 单测覆盖。两条任一都证明
     * 外部页拿不到 IPC 调用结果，且 calls 必须仍是 1。 */
    /* contextBridge 跨隔离世界拒绝时只保留 message，自定义 code 可能被剥掉；
     * 因此 code 或明确文案任一命中都算被 preload 拒绝。 */
    assert.ok(['CHANNEL_DENIED', 'UNTRUSTED_SENDER'].includes(result.foreign.code) || /未授权/.test(String(result.foreign.message || '')),
      '外部页 IPC 应被拒绝，实际：' + JSON.stringify(result.foreign));
    assert.strictEqual(result.calls, 1);
  } finally { rmDir(temp); }
});
done();
