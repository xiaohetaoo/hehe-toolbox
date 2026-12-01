'use strict';
/* 运行时全量巡检：真的把应用跑起来，逐页点进去，收集所有错误。
 *
 * ============ 为什么不能只靠测试 ============
 * 260 个脚本 / 2986 条断言全绿，但它们是**静态断言 + 纯函数测试**：
 *   · 断言检查"源码里有没有这段字符串"
 *   · 纯函数测试不碰 Electron 主进程
 * 真实的运行时错误（未捕获异常、IPC handler 没注册、渲染层崩了）
 * 一条都不会被抓到。所以必须真的启动它、真的点进去。
 *
 * ============ 这个脚本做什么 ============
 *   ① 以 main.js 为入口启动（和 user 双击 exe 一样）
 *   ② 挂上主进程 / 渲染进程的错误监听
 *   ③ 逐个进入每个模块页、每个工具页（共 100+ 个）
 *   ④ 收集所有 console.error / uncaughtException / IPC 失败
 *   ⑤ 有错就列出来，退出码非 0
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const ELECTRON = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const OUT = path.join(ROOT, '.tmp-patrol');

const RUNTIME = String.raw`
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = __ROOT__;
const OUT = __OUT__;

const errors = [];   // { phase, msg, stack }
let phase = 'boot';

function note(kind, msg, stack) {
  errors.push({ phase, kind, msg: String(msg).slice(0, 400), stack: (stack || '').split('\n').slice(0, 3).join(' | ') });
}

/* ---- 主进程错误 ---- */
process.on('uncaughtException', (e) => note('uncaughtException', e && e.message, e && e.stack));
process.on('unhandledRejection', (e) => note('unhandledRejection', e && e.message, e && e.stack));

require(path.join(ROOT, 'main.js'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const lines = [];
  const log = (s) => { lines.push(s); console.log(s); };

  try {
    phase = 'boot';
    await sleep(3000);

    const wins = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed());
    log('窗口数: ' + wins.length);
    if (!wins.length) { note('fatal', '没有窗口'); throw new Error('no window'); }

    const main = wins.sort((a, b) => b.getSize()[0] - a.getSize()[0])[0];

    /* ---- 渲染层错误 ---- */
    main.webContents.on('console-message', (e, level, message, line, sourceId) => {
      /* level 3 = error */
      if (level >= 3) note('console.error', message + ' @' + (sourceId || '') + ':' + line);
    });
    main.webContents.on('preload-error', (e, p, err) => note('preload-error', p + ' ' + (err && err.message)));
    main.webContents.on('render-process-gone', (e, d) => note('render-gone', JSON.stringify(d)));

    /* ---- 等 App 就绪 ---- */
    phase = 'ready';
    let ready = false;
    for (let i = 0; i < 60; i++) {
      ready = await main.webContents.executeJavaScript('!!(window.App && window.App.showView)').catch(() => false);
      if (ready) break;
      await sleep(200);
    }
    if (!ready) { note('fatal', 'window.App 未就绪'); throw new Error('App not ready'); }
    log('window.App 就绪');

    /* ---- 工具清单 ----
     * 【Registry.all 是数组不是字典】第一版写成 Object.keys(_all) 得到 0 个，
     * 于是 100+ 个工具页**一个都没巡检**却显示"全部通过" —— 假绿。
     * 这里同时兼容数组与字典两种形状，并在数量为 0 时明确报错。 */
    const tools = await main.webContents.executeJavaScript(
      '(() => { const R = window.Registry; if (!R) return [];'
      + ' const a = R.all;'
      + ' if (Array.isArray(a)) return a.map(t => t && t.id).filter(Boolean);'
      + ' if (a && typeof a === "object") return Object.keys(a);'
      + ' return []; })()'
    ).catch(() => []);
    const mods = await main.webContents.executeJavaScript(
      '(() => { const R = window.Registry; return (R && R.MODULES) ? R.MODULES.map(m => m.id) : []; })()'
    ).catch(() => []);
    log('模块 ' + mods.length + ' 个，工具 ' + tools.length + ' 个');
    /* 【数量为 0 必须报错】否则"巡检通过"是假的 —— 一页都没查。
     * 这正是第一次跑时的情形：Registry.all 是数组，Object.keys 得到 0。 */
    if (!mods.length) note('fatal', '模块清单为空 —— 巡检会漏查所有页面');
    if (!tools.length) note('fatal', '工具清单为空 —— 巡检会漏查所有工具页');

    /* ---- 逐页巡检 ---- */
    const check = async (label, view) => {
      phase = label;
      const before = errors.length;
      const r = await main.webContents.executeJavaScript(
        '(() => { try { window.App.showView(' + JSON.stringify(view) + '); return "ok"; }'
        + ' catch (e) { return "throw:" + e.message; } })()'
      ).catch((e) => 'exec:' + e.message);
      if (r !== 'ok') { note('showView', label + ' -> ' + r); return false; }
      await sleep(320);
      /* 页面是否真的有内容 */
      const info = await main.webContents.executeJavaScript(
        '(() => { const el = document.querySelector(".content") || document.querySelector("main");'
        + ' const txt = el ? (el.innerText || "").trim() : "";'
        + ' return { len: txt.length, snippet: txt.slice(0, 40), html: !!el }; })()'
      ).catch(() => ({ len: 0, html: false }));
      if (!info.html || info.len < 10) {
        note('empty', label + ' 内容为空（len=' + info.len + '）');
        return false;
      }
      return errors.length === before;
    };

    /* 固定页 */
    let ok = 0, bad = 0;
    for (const [label, view] of [
      ['首页', { type: 'home' }],
      ['收藏', { type: 'fav' }],
      ['设置', { type: 'settings' }],
    ]) {
      if (await check(label, view)) ok++; else bad++;
    }

    /* 每个模块页 */
    for (const m of mods) {
      if (await check('模块:' + m, { type: 'module', moduleId: m })) ok++; else bad++;
    }

    /* 每个工具页 —— 这是最容易崩的地方（各工具自己的渲染逻辑） */
    for (const id of tools) {
      if (await check('工具:' + id, { type: 'tool', toolId: id })) ok++; else bad++;
    }

    log('\n巡检完成：通过 ' + ok + ' 页，失败 ' + bad + ' 页');
    log('收集到错误 ' + errors.length + ' 条');

    if (errors.length) {
      log('\n=== 错误明细 ===');
      for (const e of errors.slice(0, 40)) {
        log('  [' + e.phase + '] ' + e.kind + ': ' + e.msg);
        if (e.stack) log('      ' + e.stack);
      }
    }
  } catch (e) {
    log('巡检异常中止: ' + (e && e.message));
    if (e && e.stack) log(e.stack.split('\n').slice(0, 5).join('\n'));
  } finally {
    try { fs.writeFileSync(path.join(OUT, 'report.txt'), lines.join('\n')); } catch (e) {}
    try { fs.writeFileSync(path.join(OUT, 'errors.json'), JSON.stringify(errors, null, 2)); } catch (e) {}
    setTimeout(() => app.exit(errors.length ? 1 : 0), 300);
  }
});
`;

function main() {
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of ['report.txt', 'errors.json']) {
    try { fs.unlinkSync(path.join(OUT, f)); } catch (e) {}
  }

  const runner = path.join(ROOT, '.tmp-patrol-runner.js');
  fs.writeFileSync(runner,
    RUNTIME.replace('__ROOT__', JSON.stringify(ROOT)).replace('__OUT__', JSON.stringify(OUT)),
    'utf8');

  const env = Object.assign({}, process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  env.HEHE_NOSPLASH = '1';
  env.HEHE_TEST_DATA = path.join(OUT, 'ud');

  let out = '', code = 0;
  try {
    out = execFileSync(ELECTRON, [
      '--no-sandbox', '--disable-gpu', '--lang=zh-CN',
      runner,
    ], { encoding: 'utf8', timeout: 600000, env, cwd: ROOT });
  } catch (e) {
    code = e.status || 1;
    out = String(e.stdout || '') + String(e.stderr || '');
  } finally {
    try { fs.unlinkSync(runner); } catch (e) {}
  }

  const rep = path.join(OUT, 'report.txt');
  if (fs.existsSync(rep)) {
    console.log(fs.readFileSync(rep, 'utf8'));
  } else {
    console.log('未产出报告。原始输出末尾：');
    console.log(String(out).slice(-2000));
  }

  const errs = path.join(OUT, 'errors.json');
  let n = 0;
  try { n = JSON.parse(fs.readFileSync(errs, 'utf8')).length; } catch (e) {}
  console.log('\n退出码 ' + code + '，错误 ' + n + ' 条');
  return n > 0 ? 1 : 0;
}

if (require.main === module) process.exitCode = main();
module.exports = { OUT };
