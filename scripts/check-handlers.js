'use strict';
/* 验证拆出去的四个域的 IPC handler 真的注册了。
 *
 * ============ 为什么单独查 ============
 * 上一轮巡检证明「页面能渲染」，但那用的是渲染层。
 * 拆出去的域（update / scheduler / file-search / office-convert）
 * 如果 register 调用因为 TDZ、依赖缺失、模块内部抛错而没执行完，
 * 页面照样能渲染（那些按钮在点之前不会触发 IPC），
 * 而用户一点就报「No handler registered」。
 * 所以要直接查主进程的 handler 表。
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const ELECTRON = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const OUT = path.join(ROOT, '.tmp-patrol');

/* 这四个域里每个至少挑 2 个通道，确认注册。
 * 【通道名必须从 lib/channels.js 取】第一版凭印象写了 'search:all' /
 * 'office:engines'，那两个通道根本不存在 —— 于是报了 3 个"缺失"，
 * 全是假阳性。宁可少抽查几个，也不能用猜的名字。 */
const EXPECT = {
  'update（检查更新）': ['update:check', 'update:auto-state', 'update:install-now'],
  'scheduler（周期任务）': ['sched:list', 'sched:add'],
  'file-search（全局搜索）': ['search:query', 'search:free', 'search:quick'],
  'office-convert（文档转换）': ['office:convert', 'office:status'],
  'sys-info（系统信息）': ['sys:disk-health', 'sys:hw-info', 'hosts:read'],
  'exec-process（进程）': ['exec:run', 'proc:list'],
};

const RUNTIME = String.raw`
const { app } = require('electron');
const path = require('path');
const fs = require('fs');
const ROOT = __ROOT__;
const OUT = __OUT__;

const errs = [];
process.on('uncaughtException', (e) => errs.push('uncaught: ' + e.message));
process.on('unhandledRejection', (e) => errs.push('rejection: ' + (e && e.message)));

require(path.join(ROOT, 'main.js'));

app.whenReady().then(async () => {
  const lines = [];
  const log = (s) => { lines.push(s); console.log(s); };
  await new Promise((r) => setTimeout(r, 3200));

  /* 从 ipcMain 里把已注册的通道列出来。
   * ipcMain 没有公开的"列出全部"API，但内部有 _invokeHandlers / _events。 */
  const ipcMain = require('electron').ipcMain;
  const registered = new Set();
  for (const key of ['_invokeHandlers', '_events']) {
    const obj = ipcMain[key];
    if (!obj) continue;
    if (obj instanceof Map) { for (const k of obj.keys()) registered.add(k); }
    else if (typeof obj === 'object') { for (const k of Object.keys(obj)) registered.add(k); }
  }
  log('ipcMain 已注册通道数: ' + registered.size);

  const EXPECT = __EXPECT__;
  let missing = 0;
  for (const [domain, chans] of Object.entries(EXPECT)) {
    const miss = chans.filter((c) => !registered.has(c));
    if (miss.length) {
      missing += miss.length;
      log('  ✗ ' + domain + ' 缺: ' + miss.join(', '));
    } else {
      log('  ✓ ' + domain + '（' + chans.length + ' 个抽查通道都在）');
    }
  }

  log('');
  log('缺失通道总数: ' + missing);
  log('主进程错误: ' + (errs.length ? errs.join(' | ') : '无'));

  fs.writeFileSync(path.join(OUT, 'handlers.txt'), lines.join('\n'));
  fs.writeFileSync(path.join(OUT, 'hcount.txt'), String(missing));
  setTimeout(() => app.exit(missing ? 1 : 0), 200);
});
`;

function main() {
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of ['handlers.txt', 'hcount.txt']) {
    try { fs.unlinkSync(path.join(OUT, f)); } catch (e) {}
  }

  const runner = path.join(ROOT, '.tmp-handler-runner.js');
  fs.writeFileSync(runner,
    RUNTIME.replace('__ROOT__', JSON.stringify(ROOT))
      .replace('__OUT__', JSON.stringify(OUT))
      .replace('__EXPECT__', JSON.stringify(EXPECT)),
    'utf8');

  const env = Object.assign({}, process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  env.HEHE_NOSPLASH = '1';
  env.HEHE_TEST_DATA = path.join(OUT, 'ud2');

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

  const f = path.join(OUT, 'handlers.txt');
  if (fs.existsSync(f)) console.log(fs.readFileSync(f, 'utf8'));
  else { console.log('未产出。末尾输出：'); console.log(String(out).slice(-1500)); }

  let n = 1;
  try { n = Number(fs.readFileSync(path.join(OUT, 'hcount.txt'), 'utf8')); } catch (e) {}
  console.log('\n退出码 ' + code + '，缺 ' + n + ' 个通道');
  return n > 0 ? 1 : 0;
}

if (require.main === module) process.exitCode = main();
module.exports = {};
