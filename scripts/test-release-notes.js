'use strict';
/* lib/release-notes.js 的行为测试。
 *
 * 【为什么值得单独测】更新历史是只读功能，最怕的不是崩溃，而是
 * 「列表顺序乱了」「点开某一版却读到另一版」「版本号里带 ../ 能读到
 * 仓库外的文件」。这些都不会在设置页首次打开时暴露，必须直接测解析器。
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const notes = require('../lib/release-notes');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

const ROOT = path.resolve(__dirname, '..');
const DIR = path.join(ROOT, 'docs', 'release-notes');

t('RH1 版本号解析与语义排序（0.10.9 > 0.9.10，0.8.0 > 0.8.0-1）', () => {
  assert.strictEqual(notes.parseVersion('v0.10.9.md').version, '0.10.9');
  assert.strictEqual(notes.parseVersion('0.8.0-1').version, '0.8.0-1');
  assert.strictEqual(notes.parseVersion('../package.json'), null);
  assert.ok(notes.compareVersions('0.10.9', '0.9.10') > 0, '0.10.9 应排在 0.9.10 前');
  assert.ok(notes.compareVersions('0.8.0', '0.8.0-1') > 0, '正式版应排在预发布前');
});

t('RH2 解析「—— 标题」与引用块摘要', () => {
  const md = '# v0.5.0 —— 新增视频裁剪\n\n> 第一段摘要\n> 第二行\n\n## 正文\n\n细节';
  assert.strictEqual(notes.titleOf(md, '0.5.0'), '新增视频裁剪');
  assert.ok(notes.summaryOf(md).includes('第一段摘要'), '摘要没有取到引用块');
  assert.ok(!notes.summaryOf(md).includes('##'), '摘要混进了 Markdown 标题');
});

t('RH3 只有版本号的标题不冒充说明，摘要仍可用', () => {
  const md = '# v0.10.9\n\n> 承接 0.10.8。\n\n## 本版';
  assert.strictEqual(notes.titleOf(md, '0.10.9'), '');
  assert.strictEqual(notes.summaryOf(md), '承接 0.10.8。');
});

t('RH4 旧版「核核工具箱 v0.3.9」标题会被剥掉产品名', () => {
  assert.strictEqual(notes.titleOf('# 核核工具箱 v0.3.9\n\n> 摘要', '0.3.9'), '');
});

t('RH5 真实目录按版本倒序，第一项就是当前版本', () => {
  const list = notes.list(DIR);
  assert.ok(list.length >= 40, '发行说明数量异常：' + list.length);
  assert.strictEqual(list[0].version, require('../package.json').version, '列表第一项不是当前版本');
  for (let i = 1; i < list.length; i++) {
    assert.ok(notes.compareVersions(list[i - 1].version, list[i].version) > 0,
      '版本顺序错误：' + list[i - 1].version + ' 在 ' + list[i].version + ' 前');
  }
});

t('RH6 读取当前版本返回 Markdown 正文', () => {
  const cur = require('../package.json').version;
  const one = notes.read(DIR, cur);
  assert.ok(one.markdown.length > 500, '正文太短，像是占位符');
  assert.ok(one.markdown.includes('# v'), '正文缺一级标题');
  /* 列表里的 version 是裸版本号，但调用方/外部链接完全可能传 v0.11.5；
   * read() 必须和 parseVersion() 的口径一致，不能只在详情页报格式错误。 */
  assert.strictEqual(notes.read(DIR, 'v' + cur).version, cur);
});

t('RH7 路径穿越与非法版本号被拒绝', () => {
  assert.throws(() => notes.read(DIR, '../package.json'), /版本号格式不正确/);
  assert.throws(() => notes.read(DIR, '0.10.9/../../package'), /版本号格式不正确/);
  assert.throws(() => notes.read(DIR, '0.0.0'), /找不到/);
});

t('RH8 临时目录只认 vX.Y.Z.md，排序不受文件名顺序影响', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-notes-'));
  try {
    fs.writeFileSync(path.join(tmp, 'v0.9.10.md'), '# v0.9.10\n\n> 九', 'utf8');
    fs.writeFileSync(path.join(tmp, 'v0.10.9.md'), '# v0.10.9\n\n> 十', 'utf8');
    fs.writeFileSync(path.join(tmp, 'v0.8.0-1.md'), '# v0.8.0-1\n\n> 预发布', 'utf8');
    fs.writeFileSync(path.join(tmp, 'v0.8.0.md'), '# v0.8.0\n\n> 正式', 'utf8');
    fs.writeFileSync(path.join(tmp, 'README.md'), '# 不是版本', 'utf8');
    const list = notes.list(tmp);
    assert.deepStrictEqual(list.map((x) => x.version), ['0.10.9', '0.9.10', '0.8.0', '0.8.0-1']);
    assert.strictEqual(notes.read(tmp, '0.8.0').summary, '正式');
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 8, retryDelay: 80 }); } catch (e) {}
  }
});

t('RH9 目录不存在时返回空列表而不是抛错', () => {
  assert.deepStrictEqual(notes.list(path.join(ROOT, '.no-such-release-notes-dir')), []);
});

console.log('\n' + (fail ? 'FAIL ' : 'PASS ') + 'release-notes: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
