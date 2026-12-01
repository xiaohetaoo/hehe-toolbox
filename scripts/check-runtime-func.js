'use strict';
/* 功能回归：真的调用拆出去的域的关键 IPC，验证返回值正确。
 *
 * ============ 为什么还要这一步 ============
 *   · 巡检证明「页面能渲染」
 *   · check-handlers 证明「通道注册了」
 * 但 handler 注册了不等于**能正常工作** —— 内部可能引用未定义变量、
 * 依赖注入错位、返回值结构不对。只有真的调用一次才知道。
 *
 * 这里挑的都是**只读、幂等、不需要管理员**的通道，跑一遍不会改用户的机器。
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

require(path.join(ROOT, 'main.js'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const lines = [];
  const log = (s) => { lines.push(s); console.log(s); };
  await sleep(3200);

  const wins = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed());
  if (!wins.length) { log('无窗口'); app.exit(1); return; }
  const win = wins.sort((a, b) => b.getSize()[0] - a.getSize()[0])[0];

  let ready = false;
  for (let i = 0; i < 60; i++) {
    ready = await win.webContents.executeJavaScript('!!(window.App && window.api)').catch(() => false);
    if (ready) break;
    await sleep(200);
  }
  if (!ready) { log('App 未就绪'); app.exit(1); return; }

  /* 用渲染层真实的 api.invoke 去调 —— 和用户点按钮走同一条路。
   *
   * 【返回形状】api.invoke 在**成功时直接返回数据本身**，失败时抛异常。
   * 第一版我按主进程侧的注释写成了 { ok, data } 信封，于是把 9 个
   * 全部正确的返回都判成了失败 —— 假红。现在按真实形状处理：
   *   成功 → 拿到裸数据
   *   失败 → 渲染层的 invoke 会 throw，这里捕获成 { __err: msg } */
  const call = async (ch, ...args) => {
    const r = await win.webContents.executeJavaScript(
      'window.api.invoke(' + JSON.stringify(ch) + ', ' + JSON.stringify(args) + ')'
        + '.then(v => ({ __ok: true, v: v }))'
        + '.catch(e => ({ __ok: false, e: String(e && e.message) }))'
    ).catch((e) => ({ __ok: false, e: 'EXEC:' + e.message }));
    return r;
  };

  let pass = 0, fail = 0;
  const check = async (label, ch, args, verify) => {
    const r = await call(ch, ...(args || []));
    if (!r || r.__ok !== true) {
      log('  ✗ ' + label + '  (' + ch + ') -> ' + String(r && r.e).slice(0, 160));
      fail++; return;
    }
    if (verify) {
      const v = verify(r.v);
      if (v !== true) { log('  ✗ ' + label + ' 数据不对: ' + v); fail++; return; }
    }
    log('  ✓ ' + label);
    pass++;
  };

  log('=== sys-info（系统信息）===');
  await check('磁盘健康', 'sys:disk-health', [true], (d) => (d && Array.isArray(d.disks)) ? true : 'disks 不是数组');
  await check('硬件信息', 'sys:hw-info', [true], (d) => (d && d.cpu !== undefined) ? true : '缺 cpu');
  await check('hosts 读取', 'hosts:read', [], (d) => (d && typeof d.content === 'string') ? true : '缺 content');

  log('=== exec-process（进程）===');
  await check('进程列表', 'proc:list', [], (d) => (Array.isArray(d) && d.length > 0) ? true : '进程列表为空');

  log('=== file-search（全局搜索）===');
  await check('搜索环境探测', 'search:env', [], null);
  await check('索引状态', 'search:index-status', [], null);
  /* 【主搜索通道】这个是用户真正用的那个（其余是环境探测/构建）。
   * 只查辅助通道会让「搜索功能坏了」漏过巡检。 */
  await check('全局搜索查询', 'search:query', [{ keyword: 'notepad', engine: 'quick', limit: 5 }], null);

  log('=== office-convert（文档转换）===');
  await check('引擎状态', 'office:status', [], (d) => (d && typeof d === 'object') ? true : '返回值不是对象');

  log('=== update（检查更新）===');
  await check('自更新状态', 'update:auto-state', [], null);

  log('=== scheduler（周期任务）===');
  await check('周期任务列表', 'sched:list', [], (d) => Array.isArray(d) ? true : '不是数组');

  log('');
  log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');

  fs.writeFileSync(path.join(OUT, 'func.txt'), lines.join('\n'));
  fs.writeFileSync(path.join(OUT, 'fcount.txt'), String(fail));
  setTimeout(() => app.exit(fail ? 1 : 0), 200);
});
`;

function main() {
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of ['func.txt', 'fcount.txt']) {
    try { fs.unlinkSync(path.join(OUT, f)); } catch (e) {}
  }

  const runner = path.join(ROOT, '.tmp-func-runner.js');
  fs.writeFileSync(runner,
    RUNTIME.replace('__ROOT__', JSON.stringify(ROOT)).replace('__OUT__', JSON.stringify(OUT)),
    'utf8');

  const env = Object.assign({}, process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  env.HEHE_NOSPLASH = '1';
  env.HEHE_TEST_DATA = path.join(OUT, 'ud3');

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

  const f = path.join(OUT, 'func.txt');
  if (fs.existsSync(f)) console.log(fs.readFileSync(f, 'utf8'));
  else { console.log('未产出。末尾：'); console.log(String(out).slice(-1500)); }

  let n = 1;
  try { n = Number(fs.readFileSync(path.join(OUT, 'fcount.txt'), 'utf8')); } catch (e) {}
  console.log('\n退出码 ' + code + '，失败 ' + n + ' 项');
  return n > 0 ? 1 : 0;
}

if (require.main === module) process.exitCode = main();
module.exports = {};
