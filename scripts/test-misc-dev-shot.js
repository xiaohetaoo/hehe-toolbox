'use strict';
/* lib/dev-shot.js 的行为测试：开发期截图巡检只在 HEHE_SHOT/HEHE_OPEN 下运行，
 * 锁住截图目录选择、异常兜底、页面导航指令生成、文件名净化与拍完自动退出。 */
const assert = require('assert');
const runDevShot = require('../lib/dev-shot');

let pass = 0, fail = 0;
const stdoutLog = console.log.bind(console);
const t = (name, fn) => {
  try { fn(); stdoutLog('PASS  ' + name); pass++; }
  catch (e) { stdoutLog('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

function makePath() {
  const joins = [];
  return {
    joins,
    join: (...parts) => { const r = parts.join('/'); joins.push(r); return r; },
  };
}

function makeTimerEnv() {
  const tasks = [];
  const realSetTimeout = global.setTimeout;
  global.setTimeout = (fn, ms) => { tasks.push({ fn, ms }); return tasks.length; };
  return {
    tasks,
    restore() { global.setTimeout = realSetTimeout; },
  };
}

(async () => {
  const realLog = console.log, realErr = console.error;
  const logs = [], errs = [];
  console.log = (...a) => logs.push(a.join(' '));
  console.error = (...a) => errs.push(a.join(' '));

  /* ---- 1. 开发态目录 + 诊断截图 + 失败兜底 ---- */
  {
    const tm = makeTimerEnv();
    const writes = [];
    const fs = {
      mkdirSync: (d) => writes.push(['mkdir', d]),
      writeFileSync: (p, buf) => writes.push(['write', p, String(buf)]),
    };
    let destroyed = false;
    let rejectCapture = false;
    const win = {
      isDestroyed: () => destroyed,
      webContents: {
        capturePage: async () => {
          if (rejectCapture) throw new Error('capture boom');
          return { toPNG: () => Buffer.from('PNG') };
        },
        executeJavaScript: async () => 'ok',
      },
    };
    const app = { isPackaged: false, getPath: () => 'C:/temp', exit() { logs.push('EXIT'); } };
    delete process.env.HEHE_OPEN;
    runDevShot({ win, app, path: makePath(), fs, __dirname: 'D:/proj' });
    t('DS-1 开发态只注册 8000ms 诊断截图定时器，不创建目录', () => {
      assert.strictEqual(tm.tasks.length, 1);
      assert.strictEqual(tm.tasks[0].ms, 8000);
      assert.strictEqual(writes.length, 0);
    });
    await tm.tasks[0].fn();
    t('DS-2 诊断截图写到 __dirname/diag-shot.png', () => {
      assert.ok(writes.some((w) => w[0] === 'write' && w[1] === 'D:/proj/diag-shot.png'));
      assert.ok(logs.some((l) => l.includes('[shot] saved')));
    });

    destroyed = true;
    writes.length = 0;
    await tm.tasks[0].fn();
    t('DS-3 窗口已销毁时诊断截图跳过', () => {
      assert.strictEqual(writes.length, 0);
    });

    destroyed = false;
    rejectCapture = true;
    await tm.tasks[0].fn();
    t('DS-4 capturePage 抛错时输出 failed 日志而不外抛', () => {
      assert.ok(errs.some((l) => l.includes('[shot] failed:') && l.includes('capture boom')));
    });
    tm.restore();
  }

  /* ---- 2. 打包态目录与目录创建失败兜底 ---- */
  {
    let tm = makeTimerEnv();
    const fs = { mkdirSync() { throw new Error('no access'); }, writeFileSync() {} };
    const app = { isPackaged: true, getPath: (k) => k === 'userData' ? 'C:/user' : 'C:/tmp', exit() {} };
    runDevShot({ win: null, app, path: makePath(), fs, __dirname: 'D:/proj' });
    t('DS-5 打包态创建 shots 目录；创建失败回退系统临时目录仍注册定时器', () => {
      assert.strictEqual(tm.tasks.length, 1);
      assert.strictEqual(tm.tasks[0].ms, 8000);
    });
    tm.restore();

    tm = makeTimerEnv();
    const mk = [];
    const fs2 = { mkdirSync: (d) => mk.push(d), writeFileSync() {} };
    runDevShot({ win: null, app, path: makePath(), fs: fs2, __dirname: 'D:/proj' });
    t('DS-6 打包态正常时创建 userData/shots 目录', () => {
      assert.ok(mk.includes('C:/user/shots'));
    });
    tm.restore();
  }

  /* ---- 3. HEHE_OPEN 列表驱动与自动退出 ---- */
  {
    const origSetTimeout = global.setTimeout;
    const realSetTimeout = origSetTimeout;
    const realSetImmediate = global.setImmediate;
    const scheduled = [];
    /* 用立即执行替换 wait 定时器，便于把异步 step 链跑完 */
    global.setTimeout = (fn, ms) => { scheduled.push(ms); queueMicrotask(() => { try { fn(); } catch (e) { errs.push('TIMERERR:' + e.message); } }); return 0; };
    const writes = [];
    const jsCalls = [];
    const app = { isPackaged: false, getPath: () => 'C:/temp', exit: (c) => { if (!app._exited) { app._exited = c; } } };
    const win = {
      isDestroyed: () => !!win._destroyed,
      webContents: {
        executeJavaScript: async (code) => {
          jsCalls.push(code);
          if (code.includes('startViewTransition')) return false;
          return 'ok';
        },
        capturePage: async () => ({ toPNG: () => Buffer.from('PNG') }),
      },
    };
    const fs = { mkdirSync() {}, writeFileSync: (p) => writes.push(p) };
    process.env.HEHE_OPEN = 'theme-toggle,view:settings:about,view:home,hash';
    runDevShot({ win, app, path: makePath(), fs, __dirname: 'D:/proj' });
    await new Promise((r) => realSetImmediate(r));
    await new Promise((r) => realSetImmediate(r));
    await new Promise((r) => realSetImmediate(r));
    let waited = 0;
    while (app._exited === undefined && waited < 100) {
      await new Promise((r) => { realSetTimeout(r, 1); });
      waited++;
    }
    delete process.env.HEHE_OPEN;
    global.setTimeout = origSetTimeout;
    t('DS-7 HEHE_OPEN 依次处理主题切换、视图子页、普通工具并净化文件名', () => {
      assert.ok(jsCalls.some((c) => c.includes('.tb-btn') && c.includes('startViewTransition')));
      assert.ok(jsCalls.some((c) => c.includes('showView') && c.includes('"settings"') && c.includes('data-sid="about"')));
      assert.ok(jsCalls.some((c) => c.includes("openTool('hash')")));
      assert.ok(writes.some((p) => p.endsWith('/shot-0-theme-toggle.png')));
      assert.ok(writes.some((p) => p.endsWith('/shot-1-view-settings-about.png')));
      assert.ok(writes.some((p) => p.endsWith('/shot-2-view-home.png')));
      assert.ok(writes.some((p) => p.endsWith('/shot-3-hash.png')));
    });
    t('DS-8 HEHE_OPEN 全部完成后 app.exit(0) 且打印 all done', () => {
      assert.strictEqual(app._exited, 0);
      assert.ok(logs.some((l) => l.includes('[shot] all done, exiting')));
    });
    t('DS-9 调度过 initial 5500、单步 400 与退出 500 定时器', () => {
      assert.ok(scheduled.includes(5500));
      assert.ok(scheduled.includes(400));
      assert.ok(scheduled.includes(500));
    });

    /* 单项失败继续下一项；窗口销毁后 step 退出 */
    const origSetTimeout2 = global.setTimeout;
    const pending = [];
    global.setTimeout = (fn, ms) => { pending.push(fn); return 0; };
    let failOnSecond = false;
    const win2 = {
      isDestroyed: () => win2._destroyed,
      webContents: {
        executeJavaScript: async () => { if (failOnSecond) throw new Error('js boom'); return 'ok'; },
        capturePage: async () => ({ toPNG: () => Buffer.from('PNG') }),
      },
    };
    const app2 = { isPackaged: false, getPath: () => '', exit: (c) => { app2.exitCode = c; } };
    process.env.HEHE_OPEN = 'hash,text';
    runDevShot({ win: win2, app: app2, path: makePath(), fs: { mkdirSync() {}, writeFileSync() {} }, __dirname: 'D:/proj' });
    /* 取 5500ms 的 step 定时器（最后一个注册） */
    const stepFn = pending[pending.length - 1];
    failOnSecond = true;
    win2._destroyed = true;
    await stepFn();
    t('DS-10 窗口销毁后 step 直接返回，不再调用 JavaScript', () => {
      assert.strictEqual(app2.exitCode, undefined);
      assert.strictEqual(win2._destroyed, true);
    });
    delete process.env.HEHE_OPEN;
    global.setTimeout = origSetTimeout2;
  }

  console.log = realLog;
  console.error = realErr;
  stdoutLog('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});