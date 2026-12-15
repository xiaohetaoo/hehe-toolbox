'use strict';
/* 发布门禁自检（元测试）：`npm run release:verify` 必须包含哪几条守卫。
 *
 * ============ 为什么需要它 ============
 * 门禁有两种失效方式，而它们在 `npm test` 全绿时长得一模一样：
 *   ① 守卫脚本本身被删掉 —— 全量测试里它消失了，但没人发现少了什么；
 *   ② 守卫脚本还在、全量会跑到，但**不在 release:verify 里** ——
 *      改完代码跑快速验证永远查不到它，等于只在自己亲自跑全量时才有效。
 *
 * 第 ② 种更隐蔽。本轮就踩到了：`test-lib-globals.js`（渲染层共享全局环境的
 * 跨文件 const 撞名守卫）一直在 `features.json` 里、`npm test` 也会跑它，
 * 但它不在 `release:verify` 链上。于是「改完代码跑一下快速验证」这条路
 * 从来不会发现 lib 模块之间的顶层命名冲突。
 *
 * 而那个冲突的后果非常重：index.html 把几十个 lib 平铺进同一个全局词法环境，
 * 顶层 `const api` 重名会让**后加载的整份脚本 SyntaxError**，
 * 功能静默消失 —— 单测 require 每个模块是发现不了的（node 下各是独立 module）。
 *
 * ============ 它锁什么 ============
 *   VG1 release:verify 存在，且是一条可执行的命令链
 *   VG2 必须包含的守卫逐个在内（缺哪个就报哪个，附上「为什么它必须在」）
 *   VG3 链上引用的脚本文件都真实存在（写了但文件被删 = 假通过）
 *   VG4 lib-globals 必须在 release:verify 里（本轮被采纳的那一条）
 *
 * ============ 为什么这里读配置而不是全走行为 ============
 * 本测试的对象就是 package.json 的 scripts 字段 —— 它本身是**被检查的配置**，
 * 不是"用源码字符串替代行为断言"。因此用 `pkg`（由 require 得到的对象）
 * 而不是 harness 的源码读取函数，只读一次、只读一个文件。
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const { t, done, ROOT } = require('./lib/harness');

/* 【用 require 直接读 package.json】三个原因：
 *   ① 它是 JSON，Node 原生支持 `require('./package.json')`，不需要读文本；
 *   ② SA-3 禁止测试里裸 readFileSync 读项目文件（会把注释也读进来）；
 *   ③ M1 棘轮数的是 harness 那个读源码函数的名字出现次数，要求新测试优先
 *      测行为而非源码文本。本测试检查的是 scripts 字段这个**配置数据**，
 *      用 require 拿数据最贴切，也不会让该计数继续膨胀。
 * 路径按 ROOT 拼绝对路径，避免本文件被挪位置后相对路径失效。 */
const pkg = require(path.join(ROOT, 'package.json'));
const verify = String((pkg.scripts && pkg.scripts['release:verify']) || '');

/* ============================================================
 * 必须在 release:verify 里的守卫，以及理由。
 * 加新条目时把「为什么它必须在快速验证里」一起写清 ——
 * 没有理由的条目以后会被当成噪音删掉。
 * ============================================================ */
const REQUIRED = [
  ['npm run lint', '语法与规则层，最便宜的一道'],
  ['npm run typecheck', '类型层；应用层类型棘轮依赖它'],
  ['test-source-assertions.js', '源码断言基线（不许退回旧形态）'],
  ['test-maintainability-ratchets.js', '巨型文件/复杂度/源码断言数棘轮'],
  ['test-features-map.js', '功能映射表与真实测试文件一致'],
  ['test-test-map.js', '每个 lib 模块至少被直接引用一次'],
  /* 【本轮新增，采纳用户建议】渲染层脚本的共享全局环境契约：
   * 跨文件顶层 const/let/class 撞名会让后加载的整份脚本 SyntaxError，
   * 功能静默消失，而单测 require 各模块发现不了。 */
  ['test-lib-globals.js', '渲染层共享全局环境的跨文件顶层声明冲突（撞名 = 整份脚本不执行）'],
];

console.log('=== VG1 release:verify 存在 ===\n');

t('VG1 release:verify 已定义且非空', () => {
  assert.ok(verify.length > 0, 'package.json 里没有 release:verify');
  assert.ok(verify.includes('&&'), 'release:verify 看起来不是一条命令链');
});

console.log('\n=== VG2 必备守卫逐个在内 ===\n');

for (const [needle, why] of REQUIRED) {
  t('VG2 包含 ' + needle, () => {
    assert.ok(verify.includes(needle),
      'release:verify 缺了「' + needle + '」—— ' + why);
  });
}

console.log('\n=== VG3 链上的脚本都真实存在 ===\n');

t('VG3 release:verify 引用的 .js 文件都存在', () => {
  /* 从命令链里抽出 `node scripts/xxx.js` 的路径，逐个确认文件存在。
   * 写了但不存在的脚本会让 release:verify 直接报「找不到文件」，
   * 或者更糟：被 shell 当成成功（取决于写法），于是整条链假通过。 */
  const missing = [];
  const re = /node\s+(scripts\/[\w.-]+\.js)/g;
  let m;
  while ((m = re.exec(verify)) !== null) {
    const p = path.join(ROOT, m[1]);
    if (!fs.existsSync(p)) missing.push(m[1]);
  }
  assert.deepStrictEqual(missing, [], '引用了不存在的脚本: ' + missing.join(', '));
});

t('VG3b 必备守卫的脚本文件都在磁盘上', () => {
  const missing = REQUIRED
    .filter(([n]) => n.endsWith('.js'))
    .filter(([n]) => !fs.existsSync(path.join(ROOT, 'scripts', n)));
  assert.deepStrictEqual(missing.map((x) => x[0]), [], '守卫脚本被删了');
});

console.log('\n=== VG4 lib-globals 常驻（本轮采纳的约定）===\n');

t('VG4 test-lib-globals.js 在 release:verify 里', () => {
  /* 锁的是：本轮真实缺口 —— 守卫存在、全量会跑，但不在 release:verify，
   * 于是「改完代码跑快速验证」这条路永远不会发现 lib 顶层 const 撞名。
   * 撞名的后果是后加载的整份脚本 SyntaxError、功能静默消失。
   *
   * 【为什么值得用源码/配置断言而不是行为断言】被检查对象就是
   * package.json 的 scripts 字段本身 —— 它是配置数据，不是代码行为。
   * 要"行为验证"就得真的 spawn 一条 npm run 并把每个守卫故意弄坏，
   * 那会把 6 秒的门禁变成几分钟。 */
  assert.ok(verify.includes('test-lib-globals.js'),
    'release:verify 里没有 test-lib-globals.js');
});

t('VG4b 该守卫确实能跑通（实测其退出码为 0）', () => {
  /* 光"在链上"不够：脚本可能在链上但自己一直是红的，
   * 或者被改成永远 exit 0 的空壳。这里真跑一次，要求它通过。
   * 与 VG4 互补：VG4 管"有没有接上"，本条管"接上的是不是活的"。 */
  const { execFileSync } = require('child_process');
  const out = execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'test-lib-globals.js')], {
    cwd: ROOT, encoding: 'utf8', timeout: 60000,
  });
  assert.ok(/结果:\s*\d+ 通过/.test(out), 'test-lib-globals 没有输出结果行:\n' + out.slice(-300));
  const m = /通过\s*\/\s*(\d+)\s*失败/.exec(out);
  assert.ok(m, '读不到失败数');
  assert.strictEqual(Number(m[1]), 0, 'test-lib-globals 有失败用例');
});

done();
