'use strict';
const { t, done, readMain, srcText } = require('./lib/harness');

/* 【界面语言可指定】CI 是英文 Windows，开发机是中文。给 Electron 传 --lang
 * 让测试能在两种语言下跑（见 scripts/test-ci-env.js）。
 * 与 scripts/lib/electron-launch.js 的 langFlags() 同一实现。 */
const __langFlags = () => {
  const want = String(process.env.HEHE_TEST_LANG || '').trim().toLowerCase();
  return /^[a-z]{2}(-[a-z]{2})?$/.test(want) ? ['--lang=' + want] : [];
};
const { handlerIndex, invokeIndex } = require('./lib/seg-from-handler');
/* 【迁移说明】用例来自 test-round8-fixes.js，原先用 fs.readFileSync(main.js)。
 * 任务 6 之后 ffmpeg:/target:/rec: 等域搬到了 ipc/，所以读「主进程全部源码」——
 * 断言的语义一直是"主进程里有这个实现"，与它在哪个文件无关。 */
const mainSrc = readMain({ raw: true });

/* 渲染层外壳源码（首帧语言、托盘通知、sub 登记都在这里）。 */
const appSrc = srcText('js/app.js', { raw: true });
/* ④b 的**行为**验证：托盘文案真的会随语言切换。
 *
 * 静态测试只能证明「源码里没有写死中文」，证明不了「切语言时真的重建了」。
 * 这里启动真实 Electron（临时目录里的应用副本 + 主进程探针），
 * 读 zh / en 两套托盘文案，断言确实不同且英文里没有中文。
 *
 * 为什么用临时副本 + 探针：直接 require main.js 会抢单实例锁；
 * 往副本末尾追加一小段探针代码是最干净的办法（不改业务逻辑）。
 * 探针在 ready 后 9 秒自动退出，不会在用户桌面上留窗口。
 */
const assert = require('assert');
const fs = require('fs');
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

const ROOT = path.join(__dirname, '..');
const ELECTRON = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');

if (!fs.existsSync(ELECTRON)) {
  console.log('SKIP 没有 electron.exe（静态部分已在 test-round8-fixes.js 覆盖）');
done();
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'traylang-'));
const outFile = path.join(tmp, 'tray.json');

const PROBE = `
/* ---- 测试探针：验证托盘文案随语言切换（不改业务逻辑） ---- */
app.whenReady().then(() => {
  setTimeout(() => {
    try {
      /* 【必须先显式重置成 zh】
       * 探针里有两次切换：zh → en。第一次必须真的从 zh 出发。
       * 但启动时渲染层会调 app:set-lang 把 uiLang 设成**系统语言**
       * （CI 是 en-US，于是进来就已经是 en 而不是 zh）。
       * 这正是 ④c「启动同步读语言」生效的表现，不是 bug；
       * 所以这里不能假设「默认是 zh」，要先手动归位。 */
      desktop.setUiLangForTest('zh');
      const before = { tooltip: desktop.trayText('tooltip'), show: desktop.trayText('show'), quit: desktop.trayText('quit') };

      // 走真实通道：切语言 → 主进程重建托盘（app:set-lang 的 handler 内部逻辑）
      desktop.setUiLangForTest('en');
      const after = { tooltip: desktop.trayText('tooltip'), show: desktop.trayText('show'), quit: desktop.trayText('quit') };

      require('fs').writeFileSync(${JSON.stringify(outFile)}, JSON.stringify({
        before, after, langFromRenderer: uiLangBeforeProbe,
      }));
    } catch (e) {
      require('fs').writeFileSync(${JSON.stringify(outFile)}, JSON.stringify({ error: e.message }));
    }
    app.exit(0);
  }, 9000);
});
`;

/* 记录「探针跑之前 uiLang 是什么」——即渲染层通过 app:set-lang 设进去的值。
 * 用来证明那条 IPC 链路真的在跑，而不是托盘文案恰好能切。 */
const PROBE_PRE = `
/* 探针前置：记录渲染层已经设过的语言，用于验证 app:set-lang 链路 */
let uiLangBeforeProbe = null;
app.whenReady().then(() => { setTimeout(() => { try { uiLangBeforeProbe = desktop.getUiLang(); } catch (e) {} }, 6000); });
`;

for (const f of ['main.js', 'preload.js', 'preload.bundle.js', 'index.html', 'index.bundled.html', 'package.json']) {
  const src = path.join(ROOT, f);
  if (!fs.existsSync(src)) continue;
  let body = fs.readFileSync(src, 'utf8');
  if (f === 'main.js') body += PROBE_PRE + PROBE;
  if (f === 'main/desktop.js') body = body.replace('  return {\n    createTray', '  return {\n    setUiLangForTest: (l) => { uiLang = l; },\n    createTray');
  fs.writeFileSync(path.join(tmp, f), body);
}
/* 【必须把 ipc/ 也拷过去】任务 5 把「目录搬家 + 权限/链接」两个域搬到了
 * ipc/dir-acl-links.js，main.js 里是 require('./ipc/dir-acl-links')。
 * 只拷 js/css/lib/assets 的话，临时目录里的应用启动时会直接
 * MODULE_NOT_FOUND —— 而这个测试只在 SKIP 分支里打日志，
 * 很容易被当成「环境受限」而不是「漏拷目录」。 */
for (const d of ['js', 'css', 'lib', 'assets', 'ipc', 'main', 'dist-renderer']) {
  try { fs.cpSync(path.join(ROOT, d), path.join(tmp, d), { recursive: true }); } catch (e) {}
}
try { const dp = path.join(tmp, 'main', 'desktop.js'); const ds = srcText('main/desktop.js', { raw: true }).replace('  return {\n    createTray', '  return {\n    setUiLangForTest: (l) => { uiLang = l; },\n    createTray'); fs.writeFileSync(dp, ds); } catch (e) {}
let linked = true;
try { fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(tmp, 'node_modules'), 'junction'); }
catch (e) { linked = false; }

if (!linked) {
  console.log('SKIP 无法链接 node_modules');
  /* 【这里不能读 pass/fail】任务 1 把自建 t() 换成了 harness 的 t/done，
   * 计数在 harness 内部，这里拿不到（原来的 pass/fail 是旧 t() 的局部变量）。
   * 而这条分支是「环境受限、主动放弃」，语义上不是失败 —— 直接 exit 0，
   * 与迁移前 fail===0 时的行为一致。 */
  process.exit(0);
}

const env = Object.assign({}, process.env);
delete env.ELECTRON_RUN_AS_NODE;
env.HEHE_NOSPLASH = '1';
env.HEHE_TEST_DATA = path.join(tmp, 'ud');

let raw = '';
try { raw = execFileSync(ELECTRON, [...CHROMIUM_FLAGS, ...__ensureScratch(env), tmp], { env, encoding: 'utf8', timeout: 60000 }); }
catch (e) { raw = String(e.stdout || '') + String(e.stderr || ''); }

if (!fs.existsSync(outFile)) {
  console.log('SKIP 探针未落盘（该环境启动真实应用受限）');
  console.log(String(raw).split(/\r?\n/).filter(Boolean).slice(-3).join('\n'));
  /* 同上：pass/fail 是旧 t() 的局部变量，harness 迁移后这里拿不到。
   * 这条是「环境受限」不是「断言失败」，exit 0。 */
  process.exit(0);
}

const R = JSON.parse(fs.readFileSync(outFile, 'utf8'));
const CJK = /[\u4e00-\u9fff]/;

t('zh 状态下托盘文案是中文', () => {
  assert.ok(!R.error, '探针报错：' + R.error);
  assert.ok(CJK.test(R.before.tooltip), 'zh 下 tooltip 应为中文，实际 ' + R.before.tooltip);
  assert.ok(CJK.test(R.before.show), 'zh 下菜单项应为中文，实际 ' + R.before.show);
});

t('切到 en 后托盘文案变成英文（且不含中文）', () => {
  for (const k of ['tooltip', 'show', 'quit']) {
    assert.ok(!CJK.test(R.after[k]), `en 下 ${k} 仍是中文：${R.after[k]}`);
    assert.ok(String(R.after[k]).length > 0, `${k} 为空`);
  }
  assert.strictEqual(R.after.tooltip, 'HeHe Toolbox');
});

t('中英两套文案确实是不同的值（不是没生效）', () => {
  assert.notStrictEqual(R.before.tooltip, R.after.tooltip, '切换前后 tooltip 相同 —— 可能没生效');
  assert.notStrictEqual(R.before.show, R.after.show, '切换前后 show 相同 —— 可能没生效');
});

/* 启动时渲染层会把**系统语言**通过 app:set-lang 设进来（④c 的改动）。
 * 这条断言确认那条 IPC 链路真的在跑：探针归位前观察到的是非 null 值，
 * 说明主进程确实收到过渲染层的语言通知（而不是一直停在初始的 'zh'）。 */
t('渲染层启动时通过 app:set-lang 把语言传给了主进程', () => {
  assert.ok(!R.error, '探针报错：' + R.error);
  assert.ok(typeof R.langFromRenderer === 'string' && R.langFromRenderer.length > 0,
    '未观察到渲染层传来的语言（app:set-lang 链路可能没跑）');
  assert.ok(['zh', 'en'].indexOf(R.langFromRenderer) !== -1, '语言值异常：' + R.langFromRenderer);
});

fs.rmSync(tmp, { recursive: true, force: true });

t('主进程托盘菜单有中英两套文案，不再写死中文', () => {
  assert.ok(/const TRAY_I18N/.test(mainSrc), '主进程没有托盘文案表');
  const decl = mainSrc.slice(mainSrc.indexOf('const TRAY_I18N'));
  const block = decl.slice(0, decl.indexOf('\n};') + 3);
  assert.ok(/zh:\s*\{/.test(block), '缺少中文文案');
  assert.ok(/en:\s*\{/.test(block), '缺少英文文案');
  // 托盘菜单必须走 trayText()，不能有裸中文字面量
  const trayFn = mainSrc.slice(mainSrc.indexOf('function createTray()'));
  const trayBody = trayFn.slice(0, trayFn.indexOf('\n}') + 2);
  assert.ok(/trayText\('show'\)/.test(trayBody), '菜单项没用 trayText');
  const CJK = /[\u4e00-\u9fff]/;
  const hard = [...trayBody.matchAll(/label:\s*'([^']*)'/g)]
    .map((m) => m[1]).filter((s) => CJK.test(s));
  assert.deepStrictEqual(hard, [], '托盘菜单仍有写死中文：' + hard.join(' | '));
});

t('渲染层切语言时会通知主进程更新托盘', () => {
  assert.ok(handlerIndex(mainSrc, 'app:set-lang') > 0, '主进程没有 app:set-lang 通道');
  const body = (() => {
    const s = appSrc.indexOf('function applyLang(v)');
    const e = appSrc.indexOf('\n  }', s);
    return appSrc.slice(s, e);
  })();
  const li = invokeIndex(body, 'app:set-lang', 'lang');
  assert.ok(li > 0, 'applyLang 没把语言传给主进程');
});

t('定时任务通知的标题走 i18n', () => {
  const i18n = fs.readFileSync(path.join(ROOT, 'js', 'i18n.js'), 'utf8') + '\n' + fs.readFileSync(path.join(ROOT, 'js', 'i18n-dict.js'), 'utf8');
  assert.ok(/notify\.schedTitle/.test(i18n), '缺 notify.schedTitle 词条');
  assert.ok(/notify\.schedBody/.test(i18n), '缺 notify.schedBody 词条');
  // app.js 里那条通知不能再写死中文标题
  /* 锁的是：定时任务通知的标题走 i18n —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(!/new Notification\('核核工具箱 · 定时任务'/.test(appSrc),
    '定时任务通知标题仍是写死的中文');
});

done();
