'use strict';
/* 功能回归检查（v2）：覆盖所有设置标签，验证本次会话新增的功能没被破坏。
 *
 * 【为什么要有这个】260 个测试是静态断言 + 纯函数，抓不到运行时问题。
 * 这个脚本真的启动应用、真的点界面、真的调 IPC。
 *
 * 覆盖：
 *   ① lib/sort-tools.js + lib/pinyin.js + js/card-drag.js 都加载
 *   ② 拼音首字母排序结果正确
 *   ③ 模块页卡片带 data-tool-id（拖拽靠它认人）
 *   ④ 设置页六个标签逐个点开都能渲染
 *   ⑤ 「自动下载更新」设置项存在（在「工具默认值」标签里）
 *   ⑥ 首页 / 收藏页有内容
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const ELECTRON = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const OUT = path.join(ROOT, '.tmp-patrol');

/* 注入渲染层的代码片段（普通字符串，避免嵌套反引号） */
const JS_SORTED = [
  '(() => {',
  '  const P = window.Pinyin, S = window.SortTools;',
  '  const input = [',
  "    { id: 'a', name: '大文件查找' },",
  "    { id: 'b', name: '磁盘分析' },",
  "    { id: 'c', name: '进程管理' },",
  "    { id: 'd', name: 'Add' }",
  '  ];',
  '  return S.sortDefault(input, { nameOf: t => t.name, initialOf: P.initialOf }).map(x => x.name);',
  '})()',
].join('\n');

const JS_NAV = '(() => [...document.querySelectorAll(".settings-nav-item")].map(e => e.innerText.trim()))()';

function jsClickTab(labelVar) {
  /* 渲染层代码里拿不到主进程的循环变量，必须用参数传进去。
   * 【踩过的坑】两种错法都试过了：
   *   ① JSON.stringify('__LABEL__') 再 replace → 找的是字符串 "__LABEL__"
   *   ② 直接拼变量名 nm → 渲染层里没有 nm，抛 ReferenceError
   * 正解：拼成带参数的 IIFE，外层用 JSON.stringify 传值。 */
  return '(function (label) {'
    + ' const items = [...document.querySelectorAll(".settings-nav-item")];'
    + ' const t = items.find(e => e.innerText.trim() === label);'
    + ' if (!t) return { ok: false, why: "找不到标签: " + label };'
    + ' t.click(); return { ok: true };'
    + '})(' + labelVar + ')';
}

const JS_LEN = '(() => { const el = document.querySelector(".content"); return el ? el.innerText.length : 0; })()';
const JS_AUTO = '(() => { const el = document.querySelector(".content");'
  + ' return el ? /自动下载更新|Auto-download/i.test(el.innerText) : false; })()';

function buildRunner() {
  const L = [];
  const p = (s) => L.push(s);
  const q = (s) => JSON.stringify(s);

  p("'use strict';");
  p("const { app, BrowserWindow } = require('electron');");
  p("const path = require('path');");
  p("const fs = require('fs');");
  p('const ROOT = ' + q(ROOT) + ';');
  p('const OUT = ' + q(OUT) + ';');
  p("require(path.join(ROOT, 'main.js'));");
  p('const sleep = (ms) => new Promise((r) => setTimeout(r, ms));');
  p('app.whenReady().then(async () => {');
  p('  const lines = [];');
  p('  const log = (s) => { lines.push(s); console.log(s); };');
  p('  await sleep(3200);');
  p('  const wins = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed());');
  p("  if (!wins.length) { log('无窗口'); app.exit(1); return; }");
  p('  const win = wins.sort((a, b) => b.getSize()[0] - a.getSize()[0])[0];');
  p('  const js = (c) => win.webContents.executeJavaScript(c).catch((e) => ({ __err: String(e && e.message) }));');
  p('  for (let i = 0; i < 60; i++) {');
  p("    const ok = await js('!!(window.App && window.SortTools && window.CardDrag)');");
  p('    if (ok === true) break;');
  p('    await sleep(200);');
  p('  }');
  p('  let pass = 0, fail = 0;');
  p('  const t = (name, cond, detail) => {');
  p("    if (cond) { log('  ✓ ' + name); pass++; }");
  p("    else { log('  ✗ ' + name + (detail ? '  → ' + detail : '')); fail++; }");
  p('  };');

  /* ① 模块加载 */
  p("  log('=== 模块加载 ===');");
  p("  const mods = await js('({ sort: !!window.SortTools, drag: !!window.CardDrag, pinyin: !!window.Pinyin })');");
  p("  t('lib/sort-tools.js 已加载', mods.sort);");
  p("  t('js/card-drag.js 已加载', mods.drag);");
  p("  t('lib/pinyin.js 已加载', mods.pinyin);");

  /* ② 拼音排序 */
  p("  log('=== 拼音首字母排序 ===');");
  p('  const sorted = await js(' + q(JS_SORTED) + ');');
  p("  t('排序按拼音/字母（Add < 磁盘 < 大文件 < 进程）',");
  p("    Array.isArray(sorted) && sorted[0] === 'Add' && sorted[1] === '磁盘分析'");
  p("      && sorted[2] === '大文件查找' && sorted[3] === '进程管理',");
  p('    JSON.stringify(sorted));');

  /* ③ 拖拽 */
  p("  log('=== 拖拽排序 ===');");
  p('  await js(' + q("window.App.showView({ type: 'module', moduleId: 'system' })") + ');');
  p('  await sleep(600);');
  p("  const cards = await js('(() => { const els = [...document.querySelectorAll(\".tool-card\")];"
    + " return { n: els.length, withId: els.filter(e => e.dataset && e.dataset.toolId).length,"
    + " grid: !!document.querySelector(\".tool-grid\") }; })()');");
  p("  t('模块页有卡片', cards.n > 0, '卡片数 ' + cards.n);");
  p("  t('卡片都带 data-tool-id', cards.n > 0 && cards.withId === cards.n, cards.withId + '/' + cards.n);");
  p("  t('有 .tool-grid 容器', cards.grid);");

  /* ④ 设置页逐标签 */
  p("  log('=== 设置页（逐标签） ===');");
  p('  await js(' + q("window.App.showView({ type: 'settings' })") + ');');
  p('  await sleep(800);');
  p('  const navNames = await js(' + q(JS_NAV) + ');');
  p("  t('设置页有多个标签', Array.isArray(navNames) && navNames.length >= 5, JSON.stringify(navNames));");
  p('  let tabFail = 0;');
  p('  let sawAutoUpdate = false;');
  p('  for (const nm of (Array.isArray(navNames) ? navNames : [])) {');
  /* 【不要 q() 套 q()】jsClickTab 返回的是渲染层代码字符串，
   * 里面用 JSON.stringify(nm) 传参。再套一层 JSON.stringify 会把
   * 整个表达式当成字面量字符串，渲染层拿到的是 "JSON.stringify(nm)" 这段源码
   * —— 于是报 "Script failed to execute"，六个标签全假红。
   * 正确做法：把 nm 先在主进程侧求值成 JSON 字面量再拼进去。 */
  p('    const clickCode = ' + q(jsClickTab('__NM_JSON__')) + '.replace("__NM_JSON__", JSON.stringify(nm));');
  p('    const r = await js(clickCode);');
  p('    await sleep(500);');
  p('    const len = await js(' + q(JS_LEN) + ');');
  p("    if (!r || r.ok !== true || !(len > 20)) {");
  p("      log('    ✗ 标签 \"' + nm + '\" 失败 r=' + JSON.stringify(r) + ' len=' + len);");
  p('      tabFail++;');
  p('    } else { log(\'    · 标签 "\' + nm + \'" ok len=\' + len); }');
  p('    const hasAu = await js(' + q(JS_AUTO) + ');');
  p('    if (hasAu === true) sawAutoUpdate = true;');
  p('  }');
  p("  t('所有设置标签都能渲染', tabFail === 0, '失败 ' + tabFail + ' 个');");
  p("  t('「自动下载更新」设置项存在', sawAutoUpdate);");

  /* ⑤ 其他页面 */
  p("  log('=== 其他页面 ===');");
  p('  await js(' + q("window.App.showView({ type: 'home' })") + ');');
  p('  await sleep(500);');
  p('  const home = await js(' + q(JS_LEN) + ');');
  p("  t('首页有内容', home > 50, 'len=' + home);");
  p('  await js(' + q("window.App.showView({ type: 'fav' })") + ');');
  p('  await sleep(500);');
  p('  const fav = await js(' + q(JS_LEN) + ');');
  p("  t('收藏页有内容', fav > 10, 'len=' + fav);");

  p("  log('');");
  p("  log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');");
  p("  fs.writeFileSync(path.join(OUT, 'regress.txt'), lines.join('\\n'));");
  p("  fs.writeFileSync(path.join(OUT, 'rcount.txt'), String(fail));");
  p('  setTimeout(() => app.exit(fail ? 1 : 0), 200);');
  p('});');
  return L.join('\n');
}

function main() {
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of ['regress.txt', 'rcount.txt']) {
    try { fs.unlinkSync(path.join(OUT, f)); } catch (e) {}
  }

  const runner = path.join(ROOT, '.tmp-regress-runner.js');
  fs.writeFileSync(runner, buildRunner(), 'utf8');

  const env = Object.assign({}, process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  env.HEHE_NOSPLASH = '1';
  env.HEHE_TEST_DATA = path.join(OUT, 'ud4');

  let out = '', code = 0;
  try {
    out = execFileSync(ELECTRON, ['--no-sandbox', '--disable-gpu', '--lang=zh-CN', runner],
      { encoding: 'utf8', timeout: 300000, env, cwd: ROOT });
  } catch (e) {
    code = e.status || 1;
    out = String(e.stdout || '') + String(e.stderr || '');
  } finally {
    try { fs.unlinkSync(runner); } catch (e) {}
  }

  const f = path.join(OUT, 'regress.txt');
  if (fs.existsSync(f)) console.log(fs.readFileSync(f, 'utf8'));
  else { console.log('未产出。末尾：'); console.log(String(out).slice(-1500)); }

  let n = 1;
  try { n = Number(fs.readFileSync(path.join(OUT, 'rcount.txt'), 'utf8')); } catch (e) {}
  console.log('\n退出码 ' + code + '，失败 ' + n + ' 项');
  return n > 0 ? 1 : 0;
}

if (require.main === module) process.exitCode = main();
module.exports = {};
