'use strict';
/* 版本号一致性校验：package.json / package-lock.json / 发行说明 三处必须同步。
 *
 * ============ 为什么单独一条测试 ============
 * v0.10.3 升版本时我漏了 package-lock.json —— 项目记事里其实写着这一步，
 * 但人眼会漏。后果：
 *   · CI 上 `npm ci` 会因版本不一致而失败（或装错东西）
 *   · 而这发生在**推送之后**，白跑一次 CI
 * 本地几秒就能查完的事，不该留给 CI。
 *
 * ============ 锁什么 ============
 *   ① package.json 的 version
 *   ② package-lock.json 的 version 与 packages[""].version
 *   ③ docs/release-notes/v<version>.md 存在且非空（Release 会读它）
 *   ④ package.json 的 version 格式合规（x.y.z，z 位可 >=10）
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
const V = pkg.version;

t('V1 package.json 的版本格式合规（x.y.z）', () => {
  /* 锁的是：版本号写成 1.0 或 0.10.3-beta 这类 —— 与 tag 规则、更新判断都对不上。 */
  assert.ok(/^\d+\.\d+\.\d+$/.test(V), '版本号格式不对：' + V);
  const [x, y, z] = V.split('.').map(Number);
  /* 项目规则：z 位可以 >= 10（0.9.9 → 0.10.0 是关键约定） */
  assert.ok(x >= 0 && y >= 0 && z >= 0, '版本段不能为负');
});

t('V2 package-lock.json 的根版本与 package.json 一致', () => {
  /* 锁的是：升版本时只改 package.json —— 这是真实漏过一次的事。
   * CI 上 `npm ci` 会因此失败，而那发生在推送之后。 */
  const lockPath = path.join(ROOT, 'package-lock.json');
  if (!fs.existsSync(lockPath)) return;   // 没 lock 文件时跳过
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  assert.strictEqual(lock.version, V,
    'package-lock.json 的 version 是 ' + lock.version + '，应为 ' + V);
  const self = lock.packages && lock.packages[''];
  if (self) {
    assert.strictEqual(self.version, V,
      'package-lock.json 的 packages[""].version 是 ' + self.version + '，应为 ' + V);
  }
});

t('V3 有对应的发行说明 docs/release-notes/v<version>.md', () => {
  /* 锁的是：升了版本却没写 notes —— Release workflow 的
   * ensure-release-notes.js 会拿不到内容，Release 正文变成空的。
   * 这个文件是发版流程的必需输入，不是可选文档。 */
  const f = path.join(ROOT, 'docs', 'release-notes', 'v' + V + '.md');
  assert.ok(fs.existsSync(f), '缺 docs/release-notes/v' + V + '.md');
  const content = fs.readFileSync(f, 'utf8');
  assert.ok(content.length > 500, '发行说明太短（' + content.length + ' 字符），像是占位符');
});

t('V4 发行说明里有「验证」段落（写了跑过什么）', () => {
  /* 锁的是：notes 只写"改了什么"、不写"怎么验证的" ——
   * 读者无法判断这版是否可信。项目的每份 notes 都有这一节。 */
  const f = path.join(ROOT, 'docs', 'release-notes', 'v' + V + '.md');
  if (!fs.existsSync(f)) return;
  const s = fs.readFileSync(f, 'utf8');
  /* 锁的是：发行说明只写"改了什么"、不写"怎么验证的" ——
   * 读者无法判断这版是否可信。项目每份 notes 都有这一节》
   * 只能源码断言：这是文档内容的约定，没有可执行行为可测。 */
  assert.ok(/验证|npm test|lint/.test(s), '发行说明里没有验证信息');
});

t('V5 index.html 里没有残留的旧版本号', () => {
  /* 锁的是：页面上写着旧版本号（例如标题或关于页硬编码） ——
   * 用户看到的版本与实际不符。只检查硬编码的 0.10.x 字面量。 */
  const f = path.join(ROOT, 'index.html');
  if (!fs.existsSync(f)) return;
  const s = fs.readFileSync(f, 'utf8');
  /* 找出所有 x.y.z 形态且像本项目的版本号 */
  const found = [...s.matchAll(/\b0\.\d+\.\d+\b/g)].map((m) => m[0]);
  const stale = found.filter((v) => v !== V);
  assert.deepStrictEqual(stale, [], 'index.html 里有旧版本号：' + stale.join(', '));
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
