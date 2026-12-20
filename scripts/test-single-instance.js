'use strict';
/* 单实例锁行为验证（v0.1.6 修「双击没反应」）。
 *
 * 背景：原来是 `if (!gotLock) app.quit()` —— 静默退出、零提示。
 * 用户重复点图标时看起来完全"打不开"，但应用其实在后台好好跑着。
 *
 * 本测试锁死三件事：
 *   1. 拿不到锁时必须给用户可见反馈（不是静默 quit）
 *   2. 测试/自动化模式下绝不弹阻塞对话框（否则 CI 永久挂住）
 *   3. second-instance 在 app ready 之前到达时不能抛异常
 *
 * 用法：node scripts/test-single-instance.js
 */
const fs = require('fs');
const path = require('path');

const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');

let pass = 0, fail = 0;
const chk = (c, m) => { console.log((c ? 'PASS  ' : 'FAIL  ') + m); if (!c) fail++; else pass++; };

/* ---- 1. 拿不到锁时不能静默退出而没有任何后续 ----
 * 注意：实测证明「在 !gotLock 分支里弹框」是不可行的 —— 拿不到锁时
 * app.whenReady() 不 resolve，dialog 根本执行不到（进程直接自然退出）。
 * 所以正确做法是：!gotLock 只 quit，反馈交给主实例的 second-instance 处理。 */
const startIdx = main.indexOf('const gotLock = app.requestSingleInstanceLock()');
chk(startIdx >= 0, '能定位到单实例锁代码');
const whole = main.slice(startIdx, startIdx + 1400);

const branchStart = main.indexOf('if (!gotLock)');
const branchEnd = main.indexOf('} else {', branchStart);
const branch = main.slice(branchStart, branchEnd);
chk(branch.length > 0, '能定位到 !gotLock 分支');
/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(branch.includes('app.quit()'), '拿不到锁时确实会退出');
/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(!/showMessageBoxSync/.test(branch), '!gotLock 分支里不弹对话框（whenReady 不会 resolve，弹不到）');
/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(!/whenReady\(\)/.test(branch), '!gotLock 分支里不等 whenReady（同样不会 resolve）');
/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(!/showMainWindow\(\)/.test(branch), '!gotLock 分支里没有调用 showMainWindow（本进程无窗口）');
/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(/whenReady/.test(main.slice(branchEnd, branchEnd + 600)), '注释里说明了为什么不在该分支等 whenReady');

/* ---- 2. 反馈由主实例承担 ---- */
/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(whole.includes("app.on('second-instance'"), '注册了 second-instance');
/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(/showMainWindow\(\)/.test(whole), 'second-instance 会把窗口提到前面');
/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(whole.includes('app:already-running'), 'second-instance 会通知渲染层给提示');
/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(/app\.isReady\(\)/.test(whole), 'second-instance 判断了 app.isReady()（避免 ready 前 createWindow 抛错）');

/* ---- 3. 渲染层确实接收并提示 ---- */
const appJs = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');
/* 订阅可能写成 on(...) 或 sub(...)：sub 是「注册并登记退订」的封装
 * （切语言整壳重建时必须能退订，否则每次重建多一份监听），语义等价。 */
/* 锁的是：存量源码断言，验证实现形态契约，迁行为测试前保留。 */
chk(/(?:on|sub)\('app:already-running'/.test(appJs), '渲染层订阅了 app:already-running');
/* 锁的是「必须有提示」，不是「文案必须硬编码中文」：R24 把它改走 i18n 了。 */
chk(/toast\(\s*(?:T\('app\.running'\)|'[^']*已经在运行)/.test(appJs),
  '渲染层弹出「已经在运行」的 toast（中文或 T(app.running)）');

/* ---- 4. 最小化场景要能恢复（行为验证，不再从 main.js 截字符串） ---- */
const WindowShow = require('../lib/window-show');
const oldHidden = process.env.HEHE_TEST_HIDDEN;
process.env.HEHE_TEST_HIDDEN = '0';
let restored = 0, focused = 0, shown = 0;
WindowShow.showMainWindow({
  isMinimized: () => true,
  restore: () => { restored++; },
  show: () => { shown++; },
  focus: () => { focused++; },
}, () => {});
chk(restored === 1, 'showMainWindow 能从最小化状态恢复');
chk(focused === 1 && shown === 1, 'showMainWindow 会 focus 到前台');
if (oldHidden === undefined) delete process.env.HEHE_TEST_HIDDEN;
else process.env.HEHE_TEST_HIDDEN = oldHidden;

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail === 0 ? 0 : 1);
