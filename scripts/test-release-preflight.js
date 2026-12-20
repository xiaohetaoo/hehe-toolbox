'use strict';
/* 发版收尾预检（scripts/release-preflight.js）的纯逻辑测试。 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { t, done } = require('./lib/harness');
const RP = require('./release-preflight');

function tmpRoot() { return fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-preflight-')); }
function write(root, rel, text) {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
}
function clean(root) { try { fs.rmSync(root, { recursive: true, force: true }); } catch (e) {} }

t('RP1 更新历史首条与项目记录末条都必须是当前版本', () => {
  const root = tmpRoot();
  try {
    write(root, '更新历史.md', '# 更新历史\n\n## 2026-12-19 · R312 · 0.12.9（测试）\n- x\n');
    write(root, 'hehe-toolbox.md', '# 记录\n\n## 2026-12-19 · R311 · 0.12.8（旧）\n\n## 2026-12-19 · R312 · 0.12.9（新）\n');
    assert.strictEqual(RP.checkHistorySync(root, '0.12.9').ok, true);
    write(root, '更新历史.md', '# 更新历史\n\n## 2026-12-19 · R311 · 0.12.8（旧）\n');
    const r1 = RP.checkHistorySync(root, '0.12.9');
    assert.strictEqual(r1.ok, false);
    assert.ok(r1.problems.some((p) => p.includes('更新历史.md')));
    write(root, '更新历史.md', '# 更新历史\n\n## 2026-12-19 · R312 · 0.12.9（测试）\n');
    write(root, 'hehe-toolbox.md', '# 记录\n\n## 2026-12-19 · R311 · 0.12.8（旧）\n');
    const r2 = RP.checkHistorySync(root, '0.12.9');
    assert.strictEqual(r2.ok, false);
    assert.ok(r2.problems.some((p) => p.includes('hehe-toolbox.md')));
  } finally { clean(root); }
});

t('RP2 版本号（package/lock）一致且发行说明非空', () => {
  const root = tmpRoot();
  try {
    write(root, 'package.json', JSON.stringify({ version: '0.12.9' }));
    write(root, 'package-lock.json', JSON.stringify({ version: '0.12.9', packages: { '': { version: '0.12.9' } } }));
    write(root, 'docs/release-notes/v0.12.9.md', 'x'.repeat(600));
    assert.strictEqual(RP.checkVersionAndNotes(root, '0.12.9').ok, true);
    write(root, 'package-lock.json', JSON.stringify({ version: '0.12.8', packages: { '': { version: '0.12.8' } } }));
    assert.strictEqual(RP.checkVersionAndNotes(root, '0.12.9').ok, false);
    write(root, 'package-lock.json', JSON.stringify({ version: '0.12.9', packages: { '': { version: '0.12.9' } } }));
    write(root, 'docs/release-notes/v0.12.9.md', 'too short');
    assert.strictEqual(RP.checkVersionAndNotes(root, '0.12.9').ok, false);
  } finally { clean(root); }
});

t('RP3 包校验脚本必须含当前版本且至少 3 条检查项', () => {
  const root = tmpRoot();
  try {
    const head = 'const B = {\n  \'0.12.8\': [\n    [\'a\'], [\'b\'], [\'c\'],\n  ],\n';
    write(root, 'scripts/verify-fixes-in-package.js', head + '  \'0.12.9\': [\n    [\'a\'],\n    [\'b\'],\n    [\'c\'],\n  ],\n};\n');
    let r = RP.checkVerifyChecklist(root, '0.12.9');
    assert.strictEqual(r.ok, true); assert.strictEqual(r.count, 3);
    write(root, 'scripts/verify-fixes-in-package.js', head + '  \'0.12.9\': [\n    [\'a\'],\n    [\'b\'],\n  ],\n};\n');
    r = RP.checkVerifyChecklist(root, '0.12.9');
    assert.strictEqual(r.ok, false); assert.strictEqual(r.count, 2);
    write(root, 'scripts/verify-fixes-in-package.js', head + '};\n');
    r = RP.checkVerifyChecklist(root, '0.12.9');
    assert.strictEqual(r.ok, false);
  } finally { clean(root); }
});

t('RP4 商店提交提示的大小与 SHA-256 必须匹配 dist 现包', () => {
  const root = tmpRoot();
  try {
    const appx = Buffer.from('fake appx bytes for preflight');
    const sha = crypto.createHash('sha256').update(appx).digest('hex').toUpperCase();
    write(root, 'dist/核核工具箱 0.12.9.appx', appx);
    write(root, 'docs/decisions/store-submit-0.12.9-prompt.md',
      '# 0.12.9\n| 字节数 | **' + appx.length + ' 字节** |\n| SHA-256 | `' + sha + '` |\n');
    let r = RP.checkStorePrompt(root, '0.12.9');
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.size, appx.length);
    assert.strictEqual(r.sha256, sha);
    write(root, 'docs/decisions/store-submit-0.12.9-prompt.md',
      '# 0.12.9\n| 字节数 | **' + appx.length + ' 字节** |\n| SHA-256 | `' + '0'.repeat(64) + '` |\n');
    r = RP.checkStorePrompt(root, '0.12.9');
    assert.strictEqual(r.ok, false);
    assert.ok(r.problems.some((p) => p.includes('SHA-256')));
    write(root, 'docs/decisions/store-submit-0.12.9-prompt.md',
      '# 0.12.9\n| 字节数 | **' + (appx.length + 10) + ' 字节** |\n| SHA-256 | `' + sha + '` |\n');
    r = RP.checkStorePrompt(root, '0.12.9');
    assert.strictEqual(r.ok, false);
    assert.ok(r.problems.some((p) => p.includes('字节数')));
    fs.rmSync(path.join(root, 'docs/decisions/store-submit-0.12.9-prompt.md'));
    write(root, 'docs/decisions/store-submit-0.12.8-prompt.md', '# old');
    r = RP.checkStorePrompt(root, '0.12.9');
    assert.strictEqual(r.ok, false);
    assert.ok(r.problems[0].includes('store-submit-0.12.8-prompt.md'));
  } finally { clean(root); }
});

t('RP5 writeStorePrompt 可新建/刷新商店提交文案并让校验通过', () => {
  const root = tmpRoot();
  try {
    write(root, 'package.json', JSON.stringify({
      version: '0.12.9',
      build: { appx: { identityName: 'TEST.ID', publisher: 'CN=TEST', publisherDisplayName: '测试者' } },
    }));
    write(root, 'docs/release-notes/v0.12.9.md', '# v0.12.9\n\n本版新增首页引导与发版预检。\n');
    write(root, 'docs/decisions/store-submit-0.12.8-prompt.md', '| 预期包族名称（PFN） | `TEST.ID_abc123` |\n');
    write(root, 'dist/核核工具箱 0.12.9.appx', Buffer.alloc(1048576, 1));
    let w = RP.writeStorePrompt(root, '0.12.9');
    assert.strictEqual(w.ok, true); assert.strictEqual(w.created, true);
    const file = path.join(root, 'docs/decisions/store-submit-0.12.9-prompt.md');
    assert.strictEqual(fs.existsSync(file), true);
    const text = RP.readText(file) || '';
    assert.ok(text.includes('TEST.ID') && text.includes('CN=TEST') && text.includes('TEST.ID_abc123'));
    assert.ok(text.includes('本版新增首页引导与发版预检'));
    assert.ok(text.includes('约 1.00 MiB'), '新建提示词没有按字节数算出 MiB：' + text.split(/\r?\n/).find((x) => x.includes('字节数')));
    assert.strictEqual(RP.checkStorePrompt(root, '0.12.9').ok, true);
    write(root, 'dist/核核工具箱 0.12.9.appx', Buffer.alloc(2 * 1048576 + 12345, 2));
    w = RP.writeStorePrompt(root, '0.12.9');
    assert.strictEqual(w.ok, true); assert.strictEqual(w.created, false);
    assert.strictEqual(RP.checkStorePrompt(root, '0.12.9').ok, true);
    const text2 = RP.readText(file) || '';
    assert.ok(text2.includes('约 2.01 MiB'), '刷新提示词没有同步更新 MiB（只换了字节数）：' + text2.split(/\r?\n/).find((x) => x.includes('字节数')));
    const missing = tmpRoot();
    try {
      const bad = RP.writeStorePrompt(missing, '9.9.9');
      assert.strictEqual(bad.ok, false);
      assert.ok(bad.problems[0].includes('9.9.9'));
    } finally { clean(missing); }
  } finally { clean(root); }
});

t('RP6 发行说明定稿后刷新提示词会同步替换内嵌正文并保留其余章节', () => {
  const root = tmpRoot();
  try {
    write(root, 'package.json', JSON.stringify({ version: '0.12.9' }));
    write(root, 'docs/release-notes/v0.12.9.md', '# v0.12.9\n\n草稿正文：占位句还没回填。\n');
    write(root, 'dist/核核工具箱 0.12.9.appx', Buffer.from('appx payload for RP6'));
    const w1 = RP.writeStorePrompt(root, '0.12.9');
    assert.strictEqual(w1.ok, true);
    const file = path.join(root, 'docs/decisions/store-submit-0.12.9-prompt.md');
    let text = RP.readText(file) || '';
    assert.ok(text.includes('草稿正文：占位句还没回填。'));
    /* 人工在自动生成文件后面追加了完整执行章节（授权边界/提交步骤），
     * 之后发行说明才定稿 —— 刷新时正文要换新，追加的章节必须原样保留。 */
    const extra = '\n## 三、提交前核对\n\n- 保留这段人工补全的步骤：登录与 2FA 由开发者本人处理。\n';
    fs.writeFileSync(file, text.replace(/## 三、提交前核对[\s\S]*$/, '') + extra);
    write(root, 'docs/release-notes/v0.12.9.md', '# v0.12.9\n\n## 构建产物与验证\n\n- 定稿正文：appx 156,376,494 字节，门禁全部通过。\n');
    const w2 = RP.writeStorePrompt(root, '0.12.9');
    assert.strictEqual(w2.ok, true);
    assert.strictEqual(w2.created, false);
    assert.strictEqual(w2.sha256, crypto.createHash('sha256').update(Buffer.from('appx payload for RP6')).digest('hex').toUpperCase());
    text = RP.readText(file) || '';
    assert.ok(text.includes('定稿正文：appx 156,376,494 字节，门禁全部通过。'), '内嵌发行说明没有随定稿更新');
    assert.ok(!text.includes('占位句还没回填'), '旧草稿正文残留');
    assert.ok(text.includes('保留这段人工补全的步骤：登录与 2FA 由开发者本人处理。'), '人工补全的其余章节被刷新覆盖');
    assert.ok(text.includes('## 一、包信息') && text.includes('## 三、提交前核对'));
    assert.strictEqual((text.match(/## 二、本次版本变更（来自发行说明）/g) || []).length, 1);
    assert.strictEqual(RP.checkStorePrompt(root, '0.12.9').ok, true);
  } finally { clean(root); }
});

done();
