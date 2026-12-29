'use strict';
/* 打包版页面级冒烟：通过 Chromium 调试端口驱动临时目录打出的 win-unpacked。
 * 用法：node scripts/test-packaged-smoke.js <win-unpacked 目录>
 * 只验证打包产物（裁剪后的 asar 与 node_modules）能真实打开设置页、更新历史与
 * 超级拖拽设置卡；不修改 dist，也不依赖开发目录源码。 */
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const stage = path.resolve(process.argv[2] || process.env.HEHE_PKG_STAGE || '');
const exe = stage ? path.join(stage, '核核工具箱.exe') : '';
if (!exe || !fs.existsSync(exe)) {
  console.log('SKIP  未提供有效的 win-unpacked 目录（node scripts/test-packaged-smoke.js <目录>）');
  process.exit(0);
}
const scratch = path.join(ROOT, '.tmp-packaged-smoke-' + process.pid);
const udd = path.join(scratch, 'udd');
const dataDir = path.join(scratch, 'ud');
fs.mkdirSync(udd, { recursive: true });
fs.mkdirSync(dataDir, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let child = null;
function killTree() {
  if (!child) return;
  try { cp.execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch (_) {}
  child = null;
}
function readJson(url) {
  return new Promise((resolve, reject) => {
    const req = require('http').get(url, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => { try { resolve(JSON.parse(body)); } catch (e) { reject(e); } });
    });
    req.on('error', reject);
    req.setTimeout(2000, () => { req.destroy(); reject(new Error('timeout')); });
  });
}
async function findPage(port) {
  let last = null;
  for (let i = 0; i < 80; i++) {
    try {
      const list = await readJson('http://127.0.0.1:' + port + '/json/list');
      const page = (Array.isArray(list) ? list : []).find((t) => t && t.type === 'page' && /index(\.bundled)?\.html/.test(String(t.url || '')));
      if (page && page.webSocketDebuggerUrl) return page;
      last = list;
    } catch (e) { last = String(e && e.message || e); }
    await sleep(250);
  }
  throw new Error('未找到主页面调试目标：' + JSON.stringify(last));
}
function cdpEval(wsUrl, expression, timeoutMs) {
  return new Promise((resolve, reject) => {
    const ws = new globalThis.WebSocket(wsUrl);
    let id = 0;
    const timer = setTimeout(() => { try { ws.close(); } catch (_) {} reject(new Error('CDP evaluate timeout')); }, timeoutMs || 60000);
    ws.addEventListener('open', () => {
      ws.send(JSON.stringify({ id: ++id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true, userGesture: true } }));
    });
    ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(String(ev.data)); } catch (_) { return; }
      if (msg.id !== id) return;
      clearTimeout(timer);
      try { ws.close(); } catch (_) {}
      if (msg.error) { reject(new Error(msg.error.message || JSON.stringify(msg.error))); return; }
      const r = msg.result || {};
      if (r.exceptionDetails) { reject(new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text || 'renderer exception')); return; }
      resolve(r.result ? r.result.value : undefined);
    });
    ws.addEventListener('error', (e) => { clearTimeout(timer); reject(new Error('WebSocket 错误：' + (e && e.message || e))); });
  });
}

(async () => {
  let pass = 0, fail = 0;
  const check = (cond, msg, extra) => {
    if (cond) { pass++; console.log('PASS  ' + msg); }
    else { fail++; console.log('FAIL  ' + msg + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); }
  };
  try {
    const env = Object.assign({}, process.env, {
      TEMP: scratch, TMP: scratch, HEHE_TEST_DATA: dataDir, HEHE_NOSPLASH: '1',
    });
    child = cp.spawn(exe, ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--remote-debugging-port=0', '--user-data-dir=' + udd, '--lang=zh-CN'], {
      env, stdio: 'ignore', windowsHide: true, detached: false,
    });
    child.on('error', () => {});
    let port = 0;
    for (let i = 0; i < 120; i++) {
      for (const dir of [udd, dataDir]) {
        const f = path.join(dir, 'DevToolsActivePort');
        if (fs.existsSync(f)) {
          const raw = await fs.promises.readFile(f, 'utf8');
          const n = parseInt(raw.split(/\r?\n/)[0], 10);
          if (Number.isFinite(n) && n > 0) { port = n; break; }
        }
      }
      if (port) break;
      await sleep(250);
    }
    check(port > 0, '打包版启动并打开调试端口', port);
    if (!port) throw new Error('未取得 DevToolsActivePort');
    await sleep(1800);
    let page = await findPage(port);
    const probe = `(async () => {
      const out = {};
      const wait = (ms) => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 240; i++) { if (window.App && window.LazyLib) break; await wait(100); }
      out.hasApp = !!(window.App && window.LazyLib);
      if (window.App && typeof window.App.ensureSettings === 'function') await window.App.ensureSettings();
      out.hasSettingsPanel = !!(window.SettingsPanel);
      out.hasSettingsHistory = !!(window.SettingsPanelHistory);
      out.hasSettingsDepsApps = !!(window.SettingsDepsApps);
      window.App.openSettings('about');
      for (let i = 0; i < 150; i++) { const b = document.querySelector('[data-release-history]'); if (b && !b.disabled) break; await wait(100); }
      const histBtn = document.querySelector('[data-release-history]');
      out.historyButton = !!(histBtn && !histBtn.disabled);
      if (histBtn && !histBtn.disabled) {
        histBtn.click();
        for (let i = 0; i < 60; i++) { if (document.querySelector('.modal-mask .release-history-list .release-history-item .release-history-md')) break; await wait(100); }
        const list = document.querySelector('.modal-mask .release-history-list');
        out.historyModal = !!list;
        out.historyItems = list ? list.querySelectorAll('.release-history-item').length : 0;
        out.historyBody = !!(list && list.querySelector('.release-history-md'));
        [...document.querySelectorAll('.modal-mask .modal-close')].forEach(x => x.click());
        await wait(120);
      }
      window.App.openSettings('superdrop');
      for (let i = 0; i < 120; i++) { if (document.querySelectorAll('.sdg-app').length > 0) break; await wait(100); }
      out.superdropCards = document.querySelectorAll('.sdg-app').length;
      out.active = (document.querySelector('.settings-nav-item.active') || {}).dataset ? document.querySelector('.settings-nav-item.active').dataset.sid : '';
      out.settingsSections = document.querySelectorAll('.settings-nav-item').length;
      return out;
    })()`;
    let R = null;
    let lastErr = null;
    for (let attempt = 0; attempt < 3 && !R; attempt++) {
      try {
        if (attempt) { await sleep(1500); page = await findPage(port); }
        R = await cdpEval(page.webSocketDebuggerUrl, probe, 90000);
      } catch (e) {
        lastErr = e;
        if (!/context was destroyed|cannot find context|detached|target closed/i.test(String(e && e.message || e))) throw e;
      }
    }
    if (!R) throw lastErr || new Error('CDP 未返回结果');
    check(R && R.hasApp === true, '打包版主页面 App 与 LazyLib 已加载', R && R.hasApp);
    check(R && R.hasSettingsPanel === true, '设置页面板模块已加载', R && R.hasSettingsPanel);
    check(R && R.hasSettingsHistory === true && R.hasSettingsDepsApps === true, '拆分的设置历史/超级拖拽模块在包内加载', R);
    check(R && R.historyButton === true && R.historyModal === true, '关于页更新历史按钮与弹窗可用', R && { btn: R.historyButton, modal: R.historyModal });
    check(R && R.historyItems >= 10 && R.historyBody === true, '更新历史列表与 Markdown 正文渲染成功', R && { items: R.historyItems, body: R.historyBody });
    check(R && R.superdropCards >= 5, '超级拖拽设置卡渲染成功', R && R.superdropCards);
    check(R && R.active === 'superdrop' && R.settingsSections >= 5, '设置页分区切换正常', R && { active: R.active, sections: R.settingsSections });
  } catch (e) {
    fail++;
    console.log('FAIL  打包版冒烟执行异常：' + String((e && e.stack) || e));
  } finally {
    killTree();
    await sleep(300);
    try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (_) {}
  }
  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();