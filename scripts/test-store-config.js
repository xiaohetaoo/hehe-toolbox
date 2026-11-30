'use strict';
/* 商店打包配置的守卫。
 *
 * ============ 锁的是什么 ============
 * ① MinVersion 不能低于 Electron 能跑的版本
 *    踩过：默认生成的是 10.0.14316.0（Win10 1607），而 Electron 43
 *    根本不支持 1607。声明一个跑不起来的低版本，用户装了直接崩，
 *    也属于审核风险。
 * ② runFullTrust 必须声明
 *    Electron 桌面应用没有它无法启动。
 * ③ identityName / publisher 必须和 Partner Center 一致
 *    错一个字符，商店就会拒绝这个包。
 * ④ 截图数量不能超过商店上限（10）
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const appx = (pkg.build && pkg.build.appx) || {};

/* Windows 版本号 → 人类可读名，便于报错时说人话 */
const WIN_NAME = {
  '10.0.10240.0': '1507',
  '10.0.10586.0': '1511',
  '10.0.14316.0': '1607（周年更新）',
  '10.0.14393.0': '1607（正式）',
  '10.0.15063.0': '1703',
  '10.0.16299.0': '1709',
  '10.0.17134.0': '1803',
  '10.0.17763.0': '1809',
  '10.0.18362.0': '1903',
  '10.0.19041.0': '2004',
  '10.0.22000.0': 'Windows 11 21H2',
  '10.0.22621.0': 'Windows 11 22H2',
};

t('SP1 MinVersion 不低于 Win10 1809（Electron 43 的最低要求）', () => {
  /* 锁的是：默认值 10.0.14316.0（1607）被留下 —— Electron 43 不支持
   * 1607，用户装了会直接崩溃。这不是配置洁癖，是功能正确性问题。 */
  const min = String(appx.minVersion || '');
  assert.ok(min, '没有设置 minVersion（会退回 electron-builder 的默认 1607）');
  assert.strictEqual(min, '10.0.17763.0',
    'MinVersion 应为 10.0.17763.0（Win10 1809），当前是 ' + min +
    '（' + (WIN_NAME[min] || '未知版本') + '）');
});

t('SP2 maxVersionTested 不低于 MinVersion', () => {
  /* 锁的是：maxVersionTested 低于 minVersion —— 清单自相矛盾，商店会拒。 */
  const min = String(appx.minVersion || '');
  const max = String(appx.maxVersionTested || '');
  if (!max) return;   // 未设置时 electron-builder 会退回 minVersion，合法
  const toNum = (v) => v.split('.').reduce((a, x) => a * 100000 + (parseInt(x, 10) || 0), 0);
  assert.ok(toNum(max) >= toNum(min),
    'maxVersionTested(' + max + ') 低于 minVersion(' + min + ')');
});

t('SP3 声明了 runFullTrust（Electron 必需）', () => {
  /* 锁的是：漏了 runFullTrust —— 应用装上后无法启动（没有 Win32 全信任）。 */
  const caps = appx.capabilities || [];
  assert.ok(caps.includes('runFullTrust'),
    'capabilities 缺 runFullTrust，Electron 应用无法启动');
});

t('SP4 identityName 与 Partner Center 一致', () => {
  /* 锁的是：identityName 写错 —— 上传时商店直接拒绝，报"包身份不匹配"。 */
  assert.strictEqual(appx.identityName, '0E3B96CF.609877AA4824A',
    'identityName 与 Partner Center 的「产品标识」页不一致');
});

t('SP5 publisher 与 Partner Center 一致', () => {
  assert.strictEqual(appx.publisher, 'CN=0E67E93B-4CC4-43FA-B144-173855F4BBFC',
    'publisher 与 Partner Center 的「产品标识」页不一致');
});

t('SP6 win.target 里包含 appx（否则发版不会产出商店包）', () => {
  /* 锁的是：target 只留了 portable —— CI 永远不生成 appx，商店无法更新。 */
  const targets = pkg.build.win.target;
  const list = Array.isArray(targets) ? targets : [];
  const hasAppx = list.some((x) => (typeof x === 'string' ? x : x && x.target) === 'appx');
  assert.ok(hasAppx, 'build.win.target 里没有 appx');
});

t('SP7 截图数量不超过商店上限 10 张', () => {
  /* 锁的是：又生成 13 张 —— 多出来的传不上去，白做。
   * 实测：界面提示"最多 30"，但加到第 10 张「+」位就消失。 */
  const dir = path.join(ROOT, 'store-assets', 'screenshots');
  if (!fs.existsSync(dir)) return;   // 未生成时跳过
  const n = fs.readdirSync(dir).filter((f) => f.endsWith('.png')).length;
  assert.ok(n <= 10, '截图有 ' + n + ' 张，商店上限 10 张');
});

t('SP8 截图脚本的 MAP 也不超过 10 项', () => {
  /* 锁的是：脚本还按 13 项生成 —— 下次跑又出来 13 张。 */
  const prep = fs.readFileSync(path.join(ROOT, 'scripts', 'prepare-store-screenshots.js'), 'utf8');
  const m = /const MAP = \[([\s\S]*?)\n\];/.exec(prep);
  assert.ok(m, '找不到 MAP');
  const items = [...m[1].matchAll(/\[\s*'[^']+'\s*,\s*'([^']+)'\s*\]/g)].map((x) => x[1]);
  assert.ok(items.length <= 10, 'MAP 里有 ' + items.length + ' 项，应 ≤ 10');
});

t('SP9 商店文案里不带"最"字类绝对化用语（广告法风险）', () => {
  /* 锁的是：说明文案里出现"最好用/最强/第一"这类 —— 中国广告法禁止，
   * 商店审核也可能因此打回。中文文案在 docs/store-submission.md 里。 */
  const doc = path.join(ROOT, 'docs', 'store-submission.md');
  if (!fs.existsSync(doc)) return;
  const src = fs.readFileSync(doc, 'utf8');
  /* 只查中文说明段（避免误伤"最多 30 个文件"这类正常表述） */
  const banned = [/最好的/, /最强/, /第一名/, /独一无二/, /百分之百/, /100%\s*安全/];
  for (const re of banned) {
    /* 锁的是：商店文案里出现"最好用/第一"这类绝对化用语 ——
     * 中国广告法禁止，商店审核也可能因此打回。
     * 只能源码断言：文案在 md 文件里，没有可执行的行为入口。 */
    assert.ok(!re.test(src), '商店文案出现绝对化用语：' + re);
  }
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
