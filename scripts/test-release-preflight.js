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
    write(root, 'dist/核核工具箱 0.12.9.appx', Buffer.from('first appx payload'));
    let w = RP.writeStorePrompt(root, '0.12.9');
    assert.strictEqual(w.ok, true); assert.strictEqual(w.created, true);
    const file = path.join(root, 'docs/decisions/store-submit-0.12.9-prompt.md');
    assert.strictEqual(fs.existsSync(file), true);
    const text = RP.readText(file) || '';
    assert.ok(text.includes('TEST.ID') && text.includes('CN=TEST') && text.includes('TEST.ID_abc123'));
    assert.ok(text.includes('本版新增首页引导与发版预检'));
    assert.strictEqual(RP.checkStorePrompt(root, '0.12.9').ok, true);
    write(root, 'dist/核核工具箱 0.12.9.appx', Buffer.from('second, longer appx payload!!'));
    w = RP.writeStorePrompt(root, '0.12.9');
    assert.strictEqual(w.ok, true); assert.strictEqual(w.created, false);
    assert.strictEqual(RP.checkStorePrompt(root, '0.12.9').ok, true);
    const missing = tmpRoot();
    try {
      const bad = RP.writeStorePrompt(missing, '9.9.9');
      assert.strictEqual(bad.ok, false);
      assert.ok(bad.problems[0].includes('9.9.9'));
    } finally { clean(missing); }
  } finally { clean(root); }
});

done();