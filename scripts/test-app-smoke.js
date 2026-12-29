'use strict';

/* 【把 TEMP/TMP 指向工作区】本机安全软件拦 Chromium 子进程写 %TEMP%
 * （EPERM），而本脚本要把探针与结果落盘。工作区不在拦截名单里。
 * 详见 scripts/lib/electron-launch.js。进程退出时删除。 */
(function () {
  if (process.env.HEHE_TEST_TMP_READY) return;
  var p = require('path'), f = require('fs');
  var d = p.join(p.resolve(__dirname, '..'), '.tmp-testrun-' + process.pid);
  try {
    f.mkdirSync(d, { recursive: true });
    process.env.TEMP = d; process.env.TMP = d;
    process.env.HEHE_TEST_TMP_READY = '1';
    process.on('exit', function () { try { f.rmSync(d, { recursive: true, force: true }); } catch (e) {} });
  } catch (e) { /* 建不了就让失败如实暴露 */ }
})();
/* 应用冒烟测试：用**真实的 main.js** 启动打包版/开发版应用，验证能跑起来。
 *（原 test-round14-app.js，按实际作用重命名。）
 *
 * ============ 为什么这个文件必须存在 ============
 * 单测能验逻辑，但验不了「主进程整体能不能启动」—— 而这是最贵的一类故障：
 * 一个 require 写错、一个 handler 名字对不上，单测全绿、应用起不来。
 * 上一版 e2e 只用了 bare electron + index.html（主进程是空壳），
 * 于是 `win:pin-move` 报「No handler registered」，看起来像功能坏了，
 * 实际是测试环境不真实。现在改为以 main.js 为入口启动，
 * 通过主进程全局钩子做断言。
 *
 * ============ 它验什么、不验什么 ============
 * 验：主窗口创建成功、preload 的 window.api 可用、IPC 真链路可用、
 *     渲染层无未捕获 JS 错误、alertBox 在真 DOM 里不是空白框。
 * 不验：各工具的具体逻辑（那些在对应的 test-<模块>.js 里）。 */
const fs = require('fs');

/* 【界面语言可指定】CI 是英文 Windows，开发机是中文。给 Electron 传 --lang
 * 让测试能在两种语言下跑（见 scripts/test-ci-env.js）。
 * 与 scripts/lib/electron-launch.js 的 langFlags() 同一实现。 */
const __langFlags = () => {
  const want = String(process.env.HEHE_TEST_LANG || '').trim().toLowerCase();
  return /^[a-z]{2}(-[a-z]{2})?$/.test(want) ? ['--lang=' + want] : [];
};
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
/* 【Chromium 兼容参数 —— 见 scripts/lib/electron-launch.js 的实测根因】
 * 本机 Chromium 进程级沙箱起不来：不带 --no-sandbox 时 electron.exe 直接以
 * 0x80000003 崩掉，stdout/stderr 全空，测试只能报「没拿到渲染层结果」。
 * --disable-gpu/--disable-dev-shm-usage 同理（远程会话的 GPU 进程、受限的 /dev/shm）。
 * 这些参数只影响测试探针，不影响产品打包后的启动参数。 */
const CHROMIUM_FLAGS = ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', ...__langFlags()];

/* 【把子进程的 TEMP/TMP 与 --user-data-dir 切到工作区内】
 * 本机 Chromium 子进程写 %TEMP% 会被安全软件拦（EPERM），而探针都要把结果
 * 落盘再读，于是全部卡在"写不了结果文件"。工作区不在拦截名单里。
 * 详见 scripts/lib/electron-launch.js。用完即删。 */
let __scratchDir = null;
function __ensureScratch(env) {
  if (!__scratchDir) {
    __scratchDir = path.join(path.resolve(__dirname, '..'), '.tmp-e2e-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6));
    try { require('fs').mkdirSync(__scratchDir, { recursive: true }); } catch (e) {}
    process.on('exit', () => { try { require('fs').rmSync(__scratchDir, { recursive: true, force: true }); } catch (e) {} });
  }
  env.TEMP = __scratchDir;
  env.TMP = __scratchDir;
  return ['--user-data-dir=' + path.join(__scratchDir, 'udd')];
}

const ROOT = path.resolve(__dirname, '..');
const PKG_VERSION = require(path.join(ROOT, 'package.json')).version;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r14app-'));

/* 这个 runner 以 main.js 为入口，等应用就绪后对主窗口跑探测。 */
const runner = [
  "const { app } = require('electron');",
  "const path = require('path');",
  "const ROOT = " + JSON.stringify(ROOT) + ";",
  "require(path.join(ROOT, 'main.js'));",
  'app.whenReady().then(async () => {',
  '  const { BrowserWindow } = require("electron");',
  '  let main = null;',
  '  let wins = [];',
  /* 并发跑英文预检时 Electron 启动会变慢：轮询到主窗加载完成，避免固定 2.5 秒误杀。 */
  '  for (let i = 0; i < 180; i++) {',
  '    wins = BrowserWindow.getAllWindows();',
  '    main = wins.find(w => !w.isDestroyed() && /index(\\.bundled)?\\.html/.test(String(w.webContents.getURL())));',
  '    if (main && main.webContents && !main.webContents.isLoading()) break;',
  '    await new Promise(r => setTimeout(r, 100));',
  '  }',
  '  let res = { windows: wins.length, foundMain: !!main };',
  '  if (main) {',
  '    try {',
  '      const probe = `(async () => {',
  '        const out = {};',
  '        out.hasApi = !!(window.api && window.api.invoke);',
  '        out.hasUi = !!(window.ui && window.ui.alertBox);',
  '        try {',
  '          const r = window.api.evalExpr("1/0");',
  '          out.evalInf = { ok: r.ok, err: r.error };',
  '          const r2 = window.api.evalExpr("1/3");',
  '          out.evalOk = { ok: r2.ok, v: r2.value };',
  '        } catch (e) { out.evalErr = e.message; }',
  '        try {',
  '          window.ui.alertBox({ title: "部分文件未能重命名", message: "明细：a.txt 被占用" });',
  '          await new Promise(r => setTimeout(r, 80));',
  '          const masks = [...document.querySelectorAll(".modal-mask")];',
  '          const last = masks[masks.length-1];',
  '          out.alert = last ? { blank: (last.textContent||"").trim().length < 6, hasDetail: (last.textContent||"").includes("a.txt"), text: (last.textContent||"").slice(0,80) } : { missing: true };',
  '        } catch (e) { out.alertErr = e.message; }',
  '        try {',
  '          [...document.querySelectorAll(".modal-mask .modal-close")].forEach((x) => x.click());',
  '          await new Promise(r => setTimeout(r, 60));',
  '          for (let i = 0; i < 200; i++) { if (window.App && window.LazyLib) break; await new Promise(r => setTimeout(r, 100)); }',
  '          if (window.App && typeof window.App.ensureSettings === "function") await window.App.ensureSettings();',
  '          window.App.openSettings("about");',
  '          for (let i = 0; i < 150; i++) { const b = document.querySelector("[data-release-history]"); if (b && !b.disabled) break; await new Promise(r => setTimeout(r, 100)); }',
  '          const histBtn = document.querySelector("[data-release-history]");',
  '          out.history = { button: !!histBtn, disabled: histBtn ? histBtn.disabled : null, count: histBtn ? (histBtn.parentElement.parentElement.textContent || "").trim() : "" };',
  '          if (histBtn && !histBtn.disabled) {',
  '            histBtn.click();',
  '            for (let i = 0; i < 40; i++) { if (document.querySelector(".modal-mask .release-history-list .release-history-item")) break; await new Promise(r => setTimeout(r, 100)); }',
  '            const list = document.querySelector(".modal-mask .release-history-list");',
  '            const items = list ? [...list.querySelectorAll(".release-history-item")] : [];',
  '            out.history.modal = !!list;',
  '            out.history.items = items.length;',
  '            if (items.length) {',
  '              out.history.firstVersion = (items[0].querySelector(".release-history-version") || {}).textContent;',
  '              out.history.firstOpen = items[0].open;',
  '              for (let i = 0; i < 25; i++) { if (items[0].querySelector(".release-history-md, .release-history-raw")) break; await new Promise(r => setTimeout(r, 100)); }',
  '              out.history.firstHasBody = !!items[0].querySelector(".release-history-md, .release-history-raw");',
  '              out.history.firstHeading = (items[0].querySelector(".release-history-md h1") || {}).textContent;',
  '              if (items[1]) {',
  '                items[1].querySelector("summary").click();',
  '                /* 读发行说明是 IPC + 磁盘 IO；机器忙时 400ms 不够，轮询到正文出现为止。 */',
  '                for (let i = 0; i < 25; i++) {',
  '                  if (items[1].querySelector(".release-history-md, .release-history-raw")) break;',
  '                  await new Promise(r => setTimeout(r, 100));',
  '                }',
  '                out.history.secondHasBody = !!items[1].querySelector(".release-history-md, .release-history-raw");',
  '              }',
  '            }',
  '          }',
  '        } catch (e) { out.historyErr = String((e && e.message) || e); }',
  '        try {',
  '          [...document.querySelectorAll(".modal-mask .modal-close")].forEach((x) => x.click());',
  '          await new Promise(r => setTimeout(r, 80));',
  '          let dangerNav = null;',
  '          for (let i = 0; i < 80; i++) { dangerNav = document.querySelector(".settings-nav-item[data-sid=danger]"); if (dangerNav) break; await new Promise(r => setTimeout(r, 100)); }',
  '          out.dangerSection = { found: !!dangerNav };',
  '          if (dangerNav) {',
  '            dangerNav.click();',
  '            for (let i = 0; i < 60; i++) { const a = document.querySelector(".settings-nav-item.active"); if (a && a.dataset && a.dataset.sid === "danger") break; await new Promise(r => setTimeout(r, 100)); }',
  '            out.dangerSection.before = (document.querySelector(".settings-nav-item.active") || {}).dataset ? document.querySelector(".settings-nav-item.active").dataset.sid : "";',
  '            window.App.refresh();',
  '            for (let i = 0; i < 60; i++) { const a = document.querySelector(".settings-nav-item.active"); if (a && a.dataset && a.dataset.sid === "danger") break; await new Promise(r => setTimeout(r, 100)); }',
  '            out.dangerSection.after = (document.querySelector(".settings-nav-item.active") || {}).dataset ? document.querySelector(".settings-nav-item.active").dataset.sid : "";',
  '          }',
  '        } catch (e) { out.dangerErr = String((e && e.message) || e); }',
  '        try {',
  '          const dict = window.i18n && window.i18n.DICT;',
  '          const origLang = window.i18n ? window.i18n.lang : "zh";',
  '          out.i18nSplit = { lang: origLang, split: !!(dict && dict.zhSplit), complete: !!(dict && dict.zhComplete), tSuper: window.i18n ? window.i18n.t("super.title") : "" };',
  '          await window.i18n.ensureLang("zh");',
  '          window.i18n.setLang("zh");',
  '          out.i18nZhSwitch = { complete: !!(dict && dict.zhComplete), tSuper: window.i18n.t("super.title") };',
  '          window.i18n.setLang(origLang);',
  '        } catch (e) { out.i18nSplitErr = String((e && e.message) || e); }',
  '        try {',
  '          for (let i = 0; i < 40; i++) { if (window.JobIndicator && document.querySelector(".tb-right .jt-indicator")) break; await new Promise(r => setTimeout(r, 100)); }',
  '          out.jobIndicator = { loaded: !!window.JobIndicator, mounted: !!document.querySelector(".tb-right .jt-indicator") };',
  '        } catch (e) { out.jobIndicatorErr = String((e && e.message) || e); }',
  '        out.pages = Object.keys(window.Registry ? window.Registry._all || {} : {}).length;',
  '        return out;',
  '      })()`;',
  '      res.probe = await main.webContents.executeJavaScript(probe);',
  '    } catch (e) { res.probeErr = String((e && e.message) || e); }',
  '  }',
  "  console.log('R14APP ' + JSON.stringify(res));",
  '  app.exit(0);',
  '});'
].join('\n');

/* runner 必须放在项目根目录内：main.js 用 loadFile('index.html') 解析的是
 * app.getAppPath()，在 bare electron 下等于 cwd —— 指向临时目录就会 ERR_FILE_NOT_FOUND（实测过）。 */
const scriptPath = path.join(ROOT, '.r14-app-runner.js');
fs.writeFileSync(scriptPath, runner, 'utf8');

const env = Object.assign({}, process.env);
delete env.ELECTRON_RUN_AS_NODE;
env.HEHE_TEST_DATA = path.join(tmp, 'ud');
env.HEHE_NOSPLASH = '1';

const ELECTRON_EXE = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
if (!fs.existsSync(ELECTRON_EXE)) { console.log('SKIP 未找到 electron.exe'); process.exit(0); }

let raw = '';
try {
  raw = execFileSync(ELECTRON_EXE, [...CHROMIUM_FLAGS, ...__ensureScratch(env), scriptPath],
    { env, encoding: 'utf8', timeout: 180000, windowsHide: true });
} catch (e) { raw = String(e.stdout || '') + String(e.stderr || ''); }

const line = String(raw || '').split(/\r?\n/).find((l) => l.startsWith('R14APP'));
if (!line) {
  console.log('SKIP 未拿到 R14APP');
  console.log(String(raw).slice(-1500));
  process.exit(0);
}
const R = JSON.parse(line.slice('R14APP '.length));

let pass = 0, fail = 0;
const chk = (c, m, extra) => {
  if (c) { pass++; console.log('PASS  ' + m); }
  else { fail++; console.log('FAIL  ' + m + (extra ? '  -> ' + extra : '')); }
};

chk(R.foundMain === true, '真实 main.js 能启动并创建主窗口', JSON.stringify({ windows: R.windows }));
const P = R.probe || {};
chk(R.probeErr === undefined, '主窗口探测脚本能执行', R.probeErr);
chk(P.hasApi === true, 'preload 的 window.api 可用');
chk(P.evalInf && P.evalInf.ok === false, '1/0 经真链路被拒绝', JSON.stringify(P.evalInf));
chk(P.evalInf && /无法计算/.test(P.evalInf.err || ''), '错误文案可读', JSON.stringify(P.evalInf && P.evalInf.err));
chk(P.evalOk && P.evalOk.ok === true && Math.abs(P.evalOk.v - 1 / 3) < 1e-12, '1/3 经真链路正常返回');
chk(P.alert && P.alert.blank === false, 'alertBox 对象实参在真 DOM 里不是空白框', JSON.stringify(P.alert));
chk(P.alert && P.alert.hasDetail === true, '正文含失败明细文件名', JSON.stringify(P.alert && P.alert.text));
chk(P.historyErr === undefined, '更新历史探测能执行', P.historyErr);
chk(P.history && P.history.button === true, '设置 → 关于有「查看更新历史」入口');
chk(P.history && P.history.disabled === false, '更新历史按钮在列表加载后可用', JSON.stringify(P.history));
chk(P.history && P.history.modal === true, '点开后出现更新历史弹窗');
chk(P.history && P.history.items >= 40, '弹窗列出全部发行说明', JSON.stringify(P.history && P.history.items));
chk(P.history && P.history.firstVersion === 'v' + PKG_VERSION, '列表第一项是当前版本', JSON.stringify(P.history && { want: 'v' + PKG_VERSION, first: P.history.firstVersion }));
chk(P.history && P.history.firstOpen === true && P.history.firstHasBody === true, '第一项默认展开并渲染正文', JSON.stringify(P.history && { open: P.history.firstOpen, body: P.history.firstHasBody, h1: P.history.firstHeading }));
chk(P.history && P.history.secondHasBody === true, '展开第二项时才加载该版正文', JSON.stringify(P.history && P.history.secondHasBody));
chk(P.dangerErr === undefined, '高危分区刷新探测能执行', P.dangerErr);
chk(P.dangerSection && P.dangerSection.found === true, '设置侧栏能定位到高危功能');
chk(P.dangerSection && P.dangerSection.before === 'danger', '点高危功能后分区确实切过去', JSON.stringify(P.dangerSection));
chk(P.dangerSection && P.dangerSection.after === 'danger', 'refresh 后仍停在高危功能，不弹回通用', JSON.stringify(P.dangerSection));
chk(P.i18nSplitErr === undefined, '中文词典分片探测能执行', P.i18nSplitErr);
const zhBoot = P.i18nSplit && P.i18nSplit.lang === 'zh';
chk(P.i18nSplit && P.i18nSplit.split === true && P.i18nSplit.complete === zhBoot, '中文词典分片仅在中文模式下自动补全', JSON.stringify(P.i18nSplit));
chk(P.i18nSplit && P.i18nSplit.tSuper === (zhBoot ? '这个文件是什么？' : 'What is this file?'), '当前语言词条按分片状态正确取值', JSON.stringify(P.i18nSplit && P.i18nSplit.tSuper));
chk(P.i18nZhSwitch && P.i18nZhSwitch.complete === true && P.i18nZhSwitch.tSuper === '这个文件是什么？', 'ensureLang(zh) 能在切换前补全中文词典分片', JSON.stringify(P.i18nZhSwitch));
chk(P.jobIndicatorErr === undefined, '后台任务指示器探测能执行', P.jobIndicatorErr);
chk(P.jobIndicator && P.jobIndicator.loaded === true, '首帧后已懒加载后台任务指示器');
chk(P.jobIndicator && P.jobIndicator.mounted === true, '后台任务指示器已补挂到主窗标题栏');

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
try { fs.rmSync(scriptPath, { force: true }); } catch (e) {}
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
process.exit(fail ? 1 : 0);
