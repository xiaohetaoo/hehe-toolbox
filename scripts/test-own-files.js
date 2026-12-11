'use strict';
/* lib/own-files.js 的行为测试。
 *
 * 这个模块是 fs:own-delete / fs:own-rename 的**唯一**判据 ——
 * 它判错的后果是「渲染层能删掉用户的东西」，所以每一条都要钉死：
 *   · 登记过的路径才放行（大小写不敏感、.. 解析后仍然算数）
 *   · 临时产物白名单只在**临时根目录内**才放行（用户桌面上的同名文件不算）
 *   · ownDirs 子树放行，但只到子树边界为止
 *   · 三条都不满足 → 拒绝
 */
const path = require('path');
const os = require('os');
const { t, done, assert } = require('./lib/harness');
const own = require('../lib/own-files');

const TEMP = path.join(os.tmpdir(), 'hehe-own-files-test');
const USER = path.join(os.tmpdir(), 'hehe-own-files-user');

t('登记过的路径放行；没登记的拒绝', () => {
  const p = path.join(TEMP, 'a.txt');
  assert.strictEqual(own.isOwn(p, { tempRoots: [TEMP] }), false, '没登记就放行了');
  own.mark(p);
  assert.strictEqual(own.isOwn(p, { tempRoots: [TEMP] }), true, '登记后仍被拒');
  own.forget(p);
  assert.strictEqual(own.isOwn(p, { tempRoots: [TEMP] }), false, '注销后仍放行');
});

t('大小写不敏感（Windows 文件系统语义）', () => {
  const p = path.join(TEMP, 'MixedCase.TXT');
  own.mark(p);
  assert.strictEqual(own.isOwn(p.toUpperCase(), { tempRoots: [TEMP] }), true, '大写路径被拒');
  assert.strictEqual(own.isOwn(p.toLowerCase(), { tempRoots: [TEMP] }), true, '小写路径被拒');
  own.forget(p);
});

t('.. 解析后指向同一个文件就算自己的；指向别处就不算', () => {
  const real = path.join(TEMP, 'sub', 'b.txt');
  own.mark(real);
  /* 同一文件的不同写法 */
  const alias = path.join(TEMP, 'sub', 'x', '..', 'b.txt');
  assert.strictEqual(own.isOwn(alias, { tempRoots: [TEMP] }), true, '同一文件的另一种写法被拒');
  /* 逃到别处：不能因为「长得像」而放行 */
  const escape = path.join(TEMP, 'sub', '..', '..', 'evil.txt');
  assert.strictEqual(own.isOwn(escape, { tempRoots: [TEMP] }), false, '逃出目录的路径被放行');
  own.forget(real);
});

t('临时产物白名单：名字命中 + 落在临时根内才放行', () => {
  const snip = path.join(TEMP, 'hehe-snip-1700000000000-abc123.png');
  assert.strictEqual(own.isOwn(snip, { tempRoots: [TEMP] }), true, '白名单临时名被拒');
  /* 同样的名字，但在用户的桌面目录里 —— 用户自己建的文件不能删 */
  const userCopy = path.join(USER, 'hehe-snip-1700000000000-abc123.png');
  assert.strictEqual(own.isOwn(userCopy, { tempRoots: [TEMP] }), false, '临时根之外的白名单名被放行');
});

t('白名单只认名字，不认目录名', () => {
  /* 目录叫 hehe-tgt-xxx 但里面是用户文件：名字判定只看 basename，
   * 所以这里必须拒绝。 */
  const inFakeDir = path.join(TEMP, 'hehe-tgt-123', 'report.docx');
  assert.strictEqual(own.isOwn(inFakeDir, { tempRoots: [TEMP] }), false, '父目录像临时名就放行了');
});

t('ownDirs：整棵子树归本应用（Office 预览的 run-* 目录）', () => {
  const pv = path.join(TEMP, 'preview-tmp');
  const run = path.join(pv, 'run-1700000000000-ab12cd');
  assert.strictEqual(own.isOwn(run, { ownDirs: [pv] }), true, 'ownDirs 子树被拒');
  assert.strictEqual(own.isOwn(pv, { ownDirs: [pv] }), true, 'ownDirs 本身被拒');
  /* 边界：前缀相同但不是子树 */
  const sibling = path.join(TEMP, 'preview-tmp-evil', 'x.txt');
  assert.strictEqual(own.isOwn(sibling, { ownDirs: [pv] }), false, '前缀相同的兄弟目录被放行');
});

t('ownDirs 不覆盖临时白名单之外的用户文件', () => {
  const pv = path.join(TEMP, 'preview-tmp');
  /* 就算在 ownDirs 里，也不该让「临时根之外」的判断被绕过 */
  const outside = path.join(USER, 'preview-tmp', 'run-1');
  assert.strictEqual(own.isOwn(outside, { ownDirs: [pv] }), false, 'ownDirs 之外的同名目录被放行');
});

t('异常输入不抛错', () => {
  for (const v of ['', '   ', null, undefined, 123, {}, []]) {
    let threw = false;
    try { own.isOwn(v, {}); own.mark(v); own.forget(v); } catch (e) { threw = true; }
    assert.strictEqual(threw, false, '对 ' + JSON.stringify(v) + ' 抛异常了');
  }
  /* 缺参数也不该抛 */
  let threw = false;
  try { own.isOwn(path.join(TEMP, 'z.txt')); } catch (e) { threw = true; }
  assert.strictEqual(threw, false, '不传 opts 时抛异常了');
});

t('登记项有上限，超限淘汰最早的一条', () => {
  const first = path.join(TEMP, 'first.txt');
  own.mark(first);
  for (let i = 0; i < own.MAX_ENTRIES + 10; i++) own.mark(path.join(TEMP, 'fill-' + i + '.txt'));
  assert.ok(own.size() <= own.MAX_ENTRIES, '登记表超出上限：' + own.size());
  assert.strictEqual(own.isOwn(first, { tempRoots: [TEMP] }), false, '最早的一条没被淘汰');
});

done();
