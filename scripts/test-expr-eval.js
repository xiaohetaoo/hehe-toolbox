'use strict';
/* 安全表达式求值器回归。
 *
 * 背景：原科学计算器用 Function('return (...)')() 求值，为此整站 CSP 开了
 * script-src 'unsafe-eval'。现在改为递归下降解析器，可以彻底去掉 unsafe-eval。
 *
 * 本测试要保证两件事：
 *   1) 原计算器支持的所有写法都还能算（不能因为安全化而砍功能）
 *   2) 任何「试图执行代码」的输入都必须报错，而不是被执行
 */
const assert = require('assert');
const { srcText } = require('./lib/harness');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const ev = require('../lib/expr-eval');

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log('PASS  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '  -> ' + e.message); } };

/* ---- 1. 基础运算 ---- */
t('四则运算与优先级', () => {
  assert.strictEqual(ev.evaluate('1+2'), 3);
  assert.strictEqual(ev.evaluate('2+3*4'), 14);
  assert.strictEqual(ev.evaluate('(2+3)*4'), 20);
  assert.strictEqual(ev.evaluate('10/4'), 2.5);
  assert.strictEqual(ev.evaluate('10%3'), 1);        // 取余
  assert.strictEqual(ev.evaluate('2-3-4'), -5);      // 左结合
  assert.strictEqual(ev.evaluate('10/2/5'), 1);
});

t('幂运算（^ 与 ** 都支持，右结合）', () => {
  assert.strictEqual(ev.evaluate('2^10'), 1024);
  assert.strictEqual(ev.evaluate('2**10'), 1024);
  assert.strictEqual(ev.evaluate('2^3^2'), 512);     // 右结合 = 2^(3^2)
  assert.strictEqual(ev.evaluate('2**(3)'), 8);
});

t('一元正负', () => {
  assert.strictEqual(ev.evaluate('-5'), -5);
  assert.strictEqual(ev.evaluate('3+-2'), 1);
  assert.strictEqual(ev.evaluate('-(2+3)'), -5);
  assert.strictEqual(ev.evaluate('+7'), 7);
});

/* ---- 2. 函数与常量（原计算器的字符按钮都能用） ---- */
t('三角函数与常量', () => {
  const r = ev.evaluate('sin(pi/4)');
  assert.ok(Math.abs(r - Math.sin(Math.PI / 4)) < 1e-12, 'sin(pi/4) 值不对: ' + r);
  assert.ok(Math.abs(ev.evaluate('cos(0)') - 1) < 1e-12);
  assert.ok(Math.abs(ev.evaluate('tan(0)')) < 1e-12);
  assert.ok(Math.abs(ev.evaluate('e') - Math.E) < 1e-12);
  assert.ok(Math.abs(ev.evaluate('pi') - Math.PI) < 1e-12);
});

t('对数、平方根、绝对值', () => {
  assert.strictEqual(ev.evaluate('log10(100)'), 2);
  assert.strictEqual(ev.evaluate('log(100)'), 2);
  assert.ok(Math.abs(ev.evaluate('ln(e)') - 1) < 1e-12);
  assert.strictEqual(ev.evaluate('sqrt(16)'), 4);
  assert.strictEqual(ev.evaluate('abs(-3)'), 3);
});

t('取整函数', () => {
  assert.strictEqual(ev.evaluate('ceil(1.2)'), 2);
  assert.strictEqual(ev.evaluate('floor(1.8)'), 1);
  assert.strictEqual(ev.evaluate('round(1.5)'), 2);
});

t('百分号后缀：50% → 0.5', () => {
  assert.strictEqual(ev.evaluate('50%'), 0.5);
  assert.strictEqual(ev.evaluate('200*10%'), 20);
});

t('原界面按钮的写法都能算（sin(pi/4)+2^10*1.5）', () => {
  const r = ev.evaluate('sin(pi/4)+2^10*1.5');
  const want = Math.sin(Math.PI / 4) + 1024 * 1.5;
  assert.ok(Math.abs(r - want) < 1e-9, '结果不符: ' + r + ' vs ' + want);
});

t('全角 × ÷ 与中文逗号也被归一', () => {
  assert.strictEqual(ev.evaluate('3×4'), 12);
  assert.strictEqual(ev.evaluate('8÷2'), 4);
});

t('科学计数法', () => {
  assert.strictEqual(ev.evaluate('1e3'), 1000);
  assert.strictEqual(ev.evaluate('1.5e-2'), 0.015);
});

/* ---- 3. 安全：任何代码执行尝试都必须报错 ---- */
t('拒绝访问全局对象', () => {
  for (const bad of [
    'document.cookie', 'window.location', 'globalThis',
    'constructor', 'this', 'prototype', '__proto__',
    'process.env', 'require("fs")', 'eval("1")', 'Function("return 1")()',
    'alert(1)', 'fetch("/x")', 'localStorage'
  ]) {
    assert.throws(() => ev.evaluate(bad), /不支持/, '该输入应被拒绝: ' + bad);
  }
});

t('拒绝字符串与模板字面量', () => {
  for (const bad of ['"abc"', "'abc'", '`${1}`', '[1,2]', '{a:1}', 'x=>x']) {
    assert.throws(() => ev.evaluate(bad), /不支持/, '该输入应被拒绝: ' + bad);
  }
});

t('拒绝 Math.constructor 这类链条（旧实现的漏洞点）', () => {
  assert.throws(() => ev.evaluate('Math.constructor'), /不支持/);
  assert.throws(() => ev.evaluate('Math["constructor"]'), /不支持/);
  assert.throws(() => ev.evaluate('Math.toString'), /不支持/);
});

t('拒绝赋值与逗号表达式', () => {
  for (const bad of ['a=1', '1,2', 'let x=1']) {
    assert.throws(() => ev.evaluate(bad), /不支持/, '该输入应被拒绝: ' + bad);
  }
});

t('括号/表达式不完整要报错而不是返回垃圾值', () => {
  for (const bad of ['1+', '(1+2', 'sin', 'sin(', ')', '1 2']) {
    assert.throws(() => ev.evaluate(bad), /Error|不完整|无效|不匹配|多余|括号/);
  }
});

/* ---- 4. 实现本身不含 eval ---- */
t('实现源码里没有 eval / Function 构造', () => {
  const src = srcText('lib/expr-eval.js');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  /* 锁的是：实现源码里没有 eval / Function 构造 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(!/\beval\s*\(/.test(code), '实现里仍有 eval(');
  /* 锁的是：实现源码里没有 eval / Function 构造 —— 存量源码断言，锁定该回归的实现形态；行为测试覆盖前保留。 */
  assert.ok(!/new\s+Function/.test(code), '实现里仍有 new Function');
});

t('27 expr-eval：% 取余不能被当成百分比（10 % -3 应为 1）', () => {
  const EEx = require(path.join(ROOT, 'lib', 'expr-eval'));
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  const cases = [
    ['10 % -3', 1], ['7 % +2', 1], ['10 % - 3', 1],
    ['10%3', 1], ['5%2', 1], ['8%3*2', 4],
    ['50%', 0.5], ['100-10%', 99.9], ['50%+10%', 0.6], ['50%-10%', 0.4],
  ];
  for (const [e, want] of cases) {
    const got = EEx.evaluate(e);
    assert.ok(near(got, want),
      'evaluate(' + JSON.stringify(e) + ') 应为 ' + want + '，实际 ' + got +
      '（早期实现把 `% -3` 当百分比，算出 -2.9）');
  }
});

t('28 expr-eval：百分比后缀与乘除幂/括号/函数连用不再报错', () => {
  const EEx = require(path.join(ROOT, 'lib', 'expr-eval'));
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  /* 锁的是：v0.8.6 修复的「常用写法直接报错」缺陷。
   * 修复前 `50%*2` 抛「表达式无效」——isPercentAt 把 % 后面的 `*`
   * 一律当二元取余，但取余的右操作数不可能以二元运算符开头，
   * parser 只能报错。Windows calc 与 Google 对 `50%*2` 都按 0.5*2=1 求值。
   * 修复：`%` 后面是 `*`/`/`/`^` 时判为百分比后缀。 */
  const cases = [
    ['50%*2', 1], ['50%/2', 0.25], ['50%^2', 0.25],
    ['(1+50%)*2', 3], ['200*10%', 20],
  ];
  for (const [e, want] of cases) {
    const got = EEx.evaluate(e);
    assert.ok(near(got, want),
      'evaluate(' + JSON.stringify(e) + ') 应为 ' + want + '，实际 ' + got +
      '（修复前 ' + e + ' 直接抛「表达式无效」）');
  }
});

t('29 expr-eval：% 紧跟右括号/函数调用也按百分比（不再「括号不匹配」）', () => {
  const EEx = require(path.join(ROOT, 'lib', 'expr-eval'));
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  /* 锁的是：改写操作数时不能只 out.pop() 弹一个 token。
   * `sqrt(4)%` 左侧的完整操作数是三段（func + ( + num + ) 共 4 个 token），
   * 只弹一个会把右括号弹掉、括号结构被毁，parser 报「括号不匹配」。
   * 函数名必须一起包进 (X/100)：sqrt(4)% = (sqrt(4))/100 = 0.02，
   * 漏掉函数名会得到 sqrt(4/100) = 0.2，语义全错。 */
  const cases = [
    ['sqrt(4)%', 0.02],
    ['(2+3)%', 0.05],
    ['sqrt(sqrt(4))%', Math.sqrt(Math.sqrt(4)) / 100],
    ['(50%)*2', 1],                       // 已有行为不回归
  ];
  for (const [e, want] of cases) {
    const got = EEx.evaluate(e);
    assert.ok(near(got, want),
      'evaluate(' + JSON.stringify(e) + ') 应为 ' + want + '，实际 ' + got +
      '（修复前括号结构被改写逻辑毁掉）');
  }
});

t('30 expr-eval：常量后的百分号也算后缀（pi% / e%）', () => {
  const EEx = require(path.join(ROOT, 'lib', 'expr-eval'));
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  /* 锁的是：prevIsOperandEnd 漏了 const 这个 token 类型。
   * `pi%` 在修复前被当成取余（`%` 后面没有操作数），parser 抛
   * 「表达式不完整」—— 而它是计算器里再普通不过的写法。 */
  const cases = [
    ['pi%', Math.PI / 100],
    ['e%', Math.E / 100],
    ['2*pi%', 2 * Math.PI / 100],
  ];
  for (const [e, want] of cases) {
    const got = EEx.evaluate(e);
    assert.ok(near(got, want), 'evaluate(' + JSON.stringify(e) + ') 应为 ' + want + '，实际 ' + got);
  }
});

t('31 expr-eval：括号不配对时不能抛英文 RangeError', () => {
  const EEx = require(path.join(ROOT, 'lib', 'expr-eval'));
  /* 锁的是：normalizePercent 改写百分号时，左侧是 `)` 但向前扫不到配对的 `(`，
   * 扫描指针落到 -1，接着 out.slice(-1) 取到最后一个元素、out.length = -1
   * 直接抛 RangeError: Invalid array length。
   * 用户输入 `5)%` 这种手滑写法，看到的是英文技术错误，而不是「括号不匹配」。
   * 修复后一律交给 parser 报中文错，且不能是 RangeError。 */
  for (const bad of ['5)%', '5))%', '(5)%))%']) {
    let thrown = null;
    try { EEx.evaluate(bad); } catch (e) { thrown = e; }
    assert.ok(thrown, 'evaluate(' + JSON.stringify(bad) + ') 应该报错，实际没报');
    assert.ok(!(thrown instanceof RangeError),
      'evaluate(' + JSON.stringify(bad) + ') 抛了 RangeError（英文技术错误）：' + thrown.message);
    assert.ok(/[\u4e00-\u9fa5]/.test(thrown.message), '错误信息必须是中文，实际：' + thrown.message);
  }
  /* 合法的括号式百分比不能被这条兜底误伤 */
  assert.ok(Math.abs(EEx.evaluate('(2+3)%') - 0.05) < 1e-9, '(2+3)% 应为 0.05');
});

t('32 expr-eval：连续百分号 %%、科学计数法半截输入不再静默误算', () => {
  const EEx = require(path.join(ROOT, 'lib', 'expr-eval'));
  /* 锁的是：旧实现把 `50%%` 的每个 % 都当后缀，数字被连除两次 100 → 0.005，
   * 一个看着像结果的静默误算。手滑多打一个 % 必须报错，不能悄悄算错。 */
  for (const bad of ['50%%', '10%%', '2%%%', '50% %']) {
    assert.throws(() => EEx.evaluate(bad), /./, '连续百分号应报错而不是静默返回数值：' + bad);
  }
  /* 锁的是（review-round36 记录）：`1e+` 曾被拆成 `1 + e` 静默求出 1+e。
   * 现在词法层把不合法的指数整体拦下，报错而不是给出伪结果。 */
  for (const bad of ['1e+', '1e-', '1e', '2e++3']) {
    assert.throws(() => EEx.evaluate(bad), /./, '半截科学计数法应报错：' + bad);
  }
  /* 正确的百分比与科学计数法不能被误伤 */
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  for (const [e, want] of [['50%', 0.5], ['12.5%', 0.125], ['1e+3', 1000], ['2.5e-2', 0.025]]) {
    assert.ok(near(EEx.evaluate(e), want), e + ' 应为 ' + want);
  }
});

/* ==================== 28. acl-repair：写权限 ≠ 完全控制 ==================== */

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail === 0 ? 0 : 1);
