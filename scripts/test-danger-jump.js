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
/* 「前往设置 → 高危功能」必须落到**那个开关**上，而不是设置页顶部。
 *
 * ============ 这个缺陷长什么样 ============
 * 剪贴板历史页提示：「本工具的『删除文件』属于高危操作，需在设置中开启」，
 * 下面是「前往设置 → 高危功能」按钮。点下去以前只做一件事：切到设置页，
 * 分区默认停在「通用」。
 *
 * 用户的处境：提示语点名了「删除文件」，落地点却是一屏十来个开关
 * （删除文件 / 清理垃圾 / 取得所有权 / 编辑 hosts / 写注册表…），
 * 而且分区还错了。他得先找到「高危功能」，再在十几行里逐个读标签
 * 去找名字对得上的那一行 —— 提示语已经把答案告诉他了，界面却不认。
 *
 * ============ 为什么必须端到端 ============
 * 要验的是三件只有跑起来才知道的事：
 *   1) 点按钮之后**分区**切到了 danger（不是默认的 general）
 *   2) 目标那一行真的被滚动到可视区内（scrollIntoView 对游离节点无效，
 *      而且 danger 分区是异步画的，时机错了就滚不动）
 *   3) 那一行拿到了高亮类，且**过一会儿会自动消失**（常驻高亮会让人
 *      以为这一项被选中了）
 * 静态断言只能证明「代码里写了 scrollIntoView」，证明不了它生效。
 */
const fs = require('fs');

/* 【界面语言可指定】CI 是英文 Windows，开发机是中文。给 Electron 传 --lang
 * 让测试能在两种语言下跑（见 scripts/test-ci-env.js）。
 * 与 scripts/lib/electron-launch.js 的 langFlags() 同一实现。 */
const __langFlags = () => {
  const want = String(process.env.HEHE_TEST_LANG || '').trim().toLowerCase();
  return /^[a-z]{2}(-[a-z]{2})?$/.test(want) ? ['--lang=' + want] : [];
};
const path = require('path');
const os = require('os');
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

const ROOT = path.join(__dirname, '..');
const ELECTRON_EXE = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
if (!fs.existsSync(ELECTRON_EXE)) {
  console.log('SKIP  无 electron.exe（CI 未安装 electron）');
  process.exit(0);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dangerjump-'));

/* 主进程桩：高危能力清单要给全，才能验证「找对了那一行」而不是「只有一行」。
 * file-delete 放在**中间**（前面还有两个），这样如果实现是"滚到第一行"
 * 或"滚到最后一个"，断言会失败。 */
fs.writeFileSync(path.join(tmp, 'probe.js'), `
let store = {
  'settings.dangerousCaps': []
};
let uiLang = 'zh';
const CAPS = [
  { id: 'junk-clean',    name: '清理系统垃圾', desc: '删除临时文件与日志', enabled: false },
  { id: 'recycle-empty', name: '清空回收站',   desc: '永久删除回收站内容', enabled: false },
  { id: 'file-delete',   name: '删除文件',     desc: '删除文件与目录',     enabled: false },
  { id: 'hosts-edit',    name: '编辑 hosts',   desc: '写入 hosts 文件',    enabled: false },
  { id: 'registry-edit', name: '写注册表',     desc: '修改注册表键值',     enabled: false }
];
const enabledSet = () => new Set(Array.isArray(store['settings.dangerousCaps']) ? store['settings.dangerousCaps'] : []);
module.exports = {
  'store:get': (e,k,d) => ({ ok:true, data: (k in store) ? store[k] : d }),
  'store:set': (e,k,v) => {
    store[k]=v;
    /* 模拟主进程在 settings.prefs 写入后的 UI 偏好广播（含发给本窗口）。 */
    if (typeof k === 'string' && k.startsWith('settings.prefs.') && e && e.sender) {
      try { e.sender.send('app:ui-prefs-changed', { lang: uiLang, accent: '', theme: 'light', prefs: { [k.slice('settings.prefs.'.length)]: v } }); } catch (err) {}
    }
    return { ok:true, data:true };
  },
  'store:health': () => ({ ok:true, data:{ ok:true } }),
  'dangerous:list': () => ({ ok:true, data:{ caps: CAPS.map(c => Object.assign({}, c, { enabled: enabledSet().has(c.id) })) } }),
  'dangerous:set': (e, id, on) => {
    const s = enabledSet(); if (on) s.add(id); else s.delete(id);
    store['settings.dangerousCaps'] = [...s];
    return { ok:true, data:{ id, enabled: !!on } };
  },
  'dangerous:tool-caps': () => ({ ok:true, data:{ 'clipboard-history': { caps:['file-delete'], enabled:false } } }),
  'app:get-autostart': () => ({ ok:true, data:false }),
  'app:set-lang': (e, l) => { uiLang = l; return { ok:true, data:true }; },
  'app:set-accent': () => ({ ok:true, data:true }),
  'app:set-theme': () => ({ ok:true, data:true }),
  'update:cleanup': () => ({ ok:true, data:0 }),
  'sys:stats': () => ({ ok:true, data:{cpu:0,mem:0} }),
  'app:get-info': () => ({ ok:true, data:{appVersion:'0.5.0',electron:'43',chrome:'140',node:'22',
    v8:'14',username:'u',hostname:'h',userData:'/x',platform:'win32',isDev:false} }),
  'app:crash-info': () => ({ ok:true, data:{lastSessionCrashed:false,dir:'/x',count:0,totalBytes:0,latest:null} }),
  'fs:stat': () => ({ ok:true, data:{size:0,isDir:false,mtime:0} })
};
`, 'utf8');

const PROBE = `(async function(){
  const tick = (ms) => new Promise(r => setTimeout(r, ms || 0));
  const out = { checks: [] };
  const chk = (n, ok, d) => out.checks.push({ n, ok: !!ok, d: d == null ? null : String(d) });

  // 打开剪贴板历史（一个"部分锁"的工具页，会显示 dangerNoticeCard）
  window.App.openTool('clipboard-history');
  await tick(900);

  // 找到那张提示卡里的「前往设置」按钮，按文案匹配（中英都认）
  const btns = [...document.querySelectorAll('button')];
  const go = btns.find(b => /前往设置|Open Settings/i.test(b.textContent || ''));
  chk('C1 工具页有「前往设置」按钮', !!go, '按钮数=' + btns.length);
  if (!go) return JSON.stringify(out);

  go.click();
  await tick(1200);   // drawDanger 要 await 主进程要能力清单

  // ---- 分区正确 ----
  const activeNav = document.querySelector('.settings-nav-item.active');
  chk('C2 跳到的是「高危功能」分区', !!activeNav && /高危|High-risk/i.test(activeNav.textContent || ''),
    activeNav ? activeNav.textContent.trim() : '没有 active 导航项');

  // ---- 行存在且可寻址 ----
  const rows = [...document.querySelectorAll('.danger-row')];
  chk('C3 高危分区列出了全部 5 个开关', rows.length === 5, '实际 ' + rows.length + ' 行');
  const target = rows.find(r => r.dataset.cap === 'file-delete');
  chk('C4 目标行带 data-cap=file-delete', !!target,
    '各行 data-cap: ' + rows.map(r => r.dataset.cap).join(','));

  // ---- 高亮生效 ----
  chk('C5 目标行被高亮（danger-row-focus）',
    !!target && target.classList.contains('danger-row-focus'),
    target ? target.className : 'no target');

  // ---- 滚动落到了可视区 ----
  if (target) {
    const r = target.getBoundingClientRect();
    const vh = window.innerHeight;
    chk('C6 目标行滚动到了可视区内', r.top >= -4 && r.bottom <= vh + 4,
      'top=' + Math.round(r.top) + ' bottom=' + Math.round(r.bottom) + ' vh=' + vh);
  }

  // ---- 焦点落在那个开关上（键盘用户可以直接按空格） ----
  const swInTarget = target && target.querySelector('.switch');
  chk('C7 焦点在目标行的开关上',
    !!swInTarget && document.activeElement === swInTarget,
    swInTarget ? ('active=' + (document.activeElement && document.activeElement.className)) : 'no switch');
  chk('C8 开关有 role=switch 与 aria-checked',
    !!swInTarget && swInTarget.getAttribute('role') === 'switch'
      && (swInTarget.getAttribute('aria-checked') === 'false' || swInTarget.getAttribute('aria-checked') === 'true'),
    swInTarget ? ('role=' + swInTarget.getAttribute('role') + ' checked=' + swInTarget.getAttribute('aria-checked')) : '');

  // ---- 高亮会自动消失（不能常驻） ----
  await tick(2200);
  chk('C9 高亮在约 1.6 秒后自动消失',
    !!target && !target.classList.contains('danger-row-focus'),
    target ? target.className : '');

  // ---- 其它行不该被高亮 ----
  chk('C10 只有目标行被高亮，其它行不受影响',
    rows.filter(r => r.classList.contains('danger-row-focus')).length === 0,
    '仍高亮 ' + rows.filter(r => r.classList.contains('danger-row-focus')).length + ' 行');

  // ---- 开关高危能力不能整页重建、不能弹回顶部 ----
  const content = document.querySelector('.content');
  const bodyNode = document.querySelector('.settings-body');
  const bannerTitleEl = document.querySelector('.danger-banner-title');
  if (bodyNode) bodyNode.style.paddingBottom = '800px';
  if (content) content.scrollTop = 240;
  await tick(80);
  const beforeTop = content ? content.scrollTop : -1;
  const beforeTitle = bannerTitleEl ? bannerTitleEl.textContent : '';
  const regRow = document.querySelector('[data-cap="registry-edit"]');
  const regSw = regRow && regRow.querySelector('.switch');
  if (regSw) regSw.click();
  await tick(200);
  const confirmOk = document.querySelector('.modal .btn-danger');
  chk('C11 开启高危能力弹出二次确认', !!confirmOk, '未找到确认按钮');
  if (confirmOk) confirmOk.click();
  await tick(600);
  chk('C12 开关后设置页 DOM 未整页重建',
    !!bodyNode && document.querySelector('.settings-body') === bodyNode && bodyNode.isConnected,
    'settings-body 被重建或已脱离文档');
  chk('C13 开关后滚动位置保持不变',
    !!content && beforeTop > 50 && Math.abs(content.scrollTop - beforeTop) <= 2,
    'before=' + beforeTop + ' after=' + (content ? content.scrollTop : -1));
  chk('C14 开关后横幅原地更新',
    !!bannerTitleEl && bannerTitleEl.isConnected && bannerTitleEl.textContent !== beforeTitle,
    'before=' + beforeTitle + ' after=' + (bannerTitleEl ? bannerTitleEl.textContent : ''));

  // ---- 设置页 App.refresh 只原地重画分区，不重建外壳、不跳回顶部 ----
  const wrapNode = document.querySelector('.settings-wrap');
  if (content) content.scrollTop = 240;
  await tick(60);
  const beforeRefreshTop = content ? content.scrollTop : -1;
  await window.App.refresh();
  await tick(500);
  chk('C15 设置页 App.refresh 只原地重画分区并保住滚动',
    !!wrapNode && document.querySelector('.settings-wrap') === wrapNode && !!content
      && beforeRefreshTop > 50 && Math.abs(content.scrollTop - beforeRefreshTop) <= 2,
    'wrapSame=' + (document.querySelector('.settings-wrap') === wrapNode)
      + ' before=' + beforeRefreshTop + ' after=' + (content ? content.scrollTop : -1));

  // ---- 偏好广播不重建设置页（改偏好时不应闪屏/跳回顶部） ----
  const secBody = document.querySelector('.settings-body');
  if (content) content.scrollTop = 240;
  await tick(60);
  const beforePrefTop = content ? content.scrollTop : -1;
  await window.Prefs.set('recentLimit', 12);
  await tick(250);
  chk('C16 修改偏好触发广播后设置页不整页重建',
    !!secBody && document.querySelector('.settings-body') === secBody && secBody.isConnected,
    'settings-body 被重建或脱离文档');
  chk('C17 修改偏好后滚动位置保持不变',
    !!content && beforePrefTop > 50 && Math.abs(content.scrollTop - beforePrefTop) <= 2,
    'before=' + beforePrefTop + ' after=' + (content ? content.scrollTop : -1));

  // ---- 切换设置分区回到顶部 ----
  const genNav = document.querySelector('.settings-nav-item[data-sid="general"]');
  if (genNav) genNav.click();
  await tick(250);
  chk('C18 切换设置分区后滚动归零', !!content && content.scrollTop === 0,
    'scrollTop=' + (content ? content.scrollTop : -1));

  // ---- 模块页星标原地切换（不重绘页面、不丢滚动） ----
  window.App.showView({ type: 'module', moduleId: 'file' });
  await tick(350);
  const modContent = document.querySelector('.content');
  const modPage = document.querySelector('.content .page');
  const st0 = document.querySelector('.tool-card .tc-star');
  if (modPage) modPage.style.paddingBottom = '800px';
  if (modContent) modContent.scrollTop = 120;
  await tick(60);
  const modTop = modContent ? modContent.scrollTop : -1;
  if (st0) st0.click();
  await tick(400);
  chk('C19 模块页点星标后星标原地点亮', !!st0 && st0.classList.contains('on'), st0 ? st0.className : 'no star');
  chk('C20 模块页点星标不重绘页面且保持滚动',
    !!modPage && modTop > 50 && document.querySelector('.content .page') === modPage && !!modContent && Math.abs(modContent.scrollTop - modTop) <= 2,
    'before=' + modTop + ' after=' + (modContent ? modContent.scrollTop : -1));

  // ---- 收藏页取消收藏不跳回顶部 ----
  const favIds = window.Registry.all.slice(0, 24).map((t) => t.id);
  window.App.state.favorites = favIds;
  window.App.showView({ type: 'fav' });
  await tick(1400);
  const favContent = document.querySelector('.content');
  const favPage = document.querySelector('.content .page');
  if (favPage) favPage.style.paddingBottom = '800px';
  if (favContent) favContent.scrollTop = 160;
  await tick(60);
  const favTop = favContent ? favContent.scrollTop : -1;
  const firstFavStar = document.querySelector('.tool-card .tc-star');
  const beforeFavLen = window.App.state.favorites.length;
  if (firstFavStar) firstFavStar.click();
  await tick(600);
  chk('C21 收藏页取消收藏后数量减少',
    window.App.state.favorites.length === beforeFavLen - 1,
    'before=' + beforeFavLen + ' after=' + window.App.state.favorites.length);
  chk('C22 收藏页取消收藏不跳回顶部',
    !!favContent && favTop > 50 && Math.abs(favContent.scrollTop - favTop) <= 2,
    'before=' + favTop + ' after=' + (favContent ? favContent.scrollTop : -1));

  // ---- 设置内刷新按钮走局部分区重绘（不重建外壳、不跳回顶部） ----
  window.App.openSettings('superdrop');
  await tick(700);
  const spWrap = document.querySelector('.settings-wrap');
  const spBody = document.querySelector('.settings-body');
  const spContent = document.querySelector('.content');
  if (spBody) spBody.style.minHeight = '1200px';
  if (spContent) spContent.scrollTop = 200;
  await tick(60);
  const spTop = spContent ? spContent.scrollTop : -1;
  const spBtn = [...document.querySelectorAll('.settings-body .set-row button')].find((b) => /刷新|Refresh/i.test(b.textContent || ''));
  if (spBtn) spBtn.click();
  await tick(700);
  chk('C23 设置内刷新按钮不重建外壳并保住滚动',
    !!spWrap && !!spContent && spTop > 50 && document.querySelector('.settings-wrap') === spWrap
      && Math.abs(spContent.scrollTop - spTop) <= 2,
    'wrapSame=' + (document.querySelector('.settings-wrap') === spWrap)
      + ' btn=' + !!spBtn + ' before=' + spTop + ' after=' + (spContent ? spContent.scrollTop : -1));

  return JSON.stringify(out);
})()`;

fs.writeFileSync(path.join(tmp, 'runner.js'), `
process.on('unhandledRejection', (e) => console.log('REJ ' + e));
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path'), fs = require('fs');
const ROOT = ${JSON.stringify(ROOT)};
const PROBE = ${JSON.stringify(PROBE)};
const PROBEFILE = ${JSON.stringify(path.join(tmp, 'probe.js'))};
app.whenReady().then(async () => {
  try {
    const H = require(PROBEFILE);
    for (const k of Object.keys(H)) ipcMain.handle(k, H[k]);
    const w = new BrowserWindow({ width: 1180, height: 780, show: false, useContentSize: true,
      webPreferences: { preload: path.join(ROOT, 'preload.js'), contextIsolation: true, sandbox: false } });
    await w.loadFile(path.join(ROOT, 'index.html'));
    await new Promise(r => setTimeout(r, 1600));
    console.log('RESULT ' + await w.webContents.executeJavaScript(PROBE, true));
  } catch (e) { console.log('FATAL ' + (e && e.stack || e)); }
  setTimeout(() => app.exit(0), 200);
});
`, 'utf8');

const env = Object.assign({}, process.env);
delete env.ELECTRON_RUN_AS_NODE;
env.HEHE_TEST_DATA = path.join(tmp, 'ud');
env.HEHE_NOSPLASH = '1';

let raw = '';
try {
  raw = execFileSync(ELECTRON_EXE, [...CHROMIUM_FLAGS, ...__ensureScratch(env), path.join(tmp, 'runner.js')], { env, encoding: 'utf8', timeout: 180000 });
} catch (e) { raw = String(e.stdout || '') + String(e.stderr || ''); }

let pass = 0, fail = 0;
function chk(name, ok, detail) {
  if (ok) { pass++; console.log('PASS  ' + name); }
  else { fail++; console.log('FAIL  ' + name + '  -> ' + (detail || '')); }
}

const m = /RESULT (.+)/.exec(raw);
if (m) {
  const out = JSON.parse(m[1]);
  for (const c of out.checks) chk(c.n, c.ok, c.d);
} else {
  console.log('FATAL ' + raw.slice(-1200));
  fail++;
}

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
process.exit(fail ? 1 : 0);
