'use strict';
/* ipc/own-files 的行为测试：只能删除/改名本应用登记过的文件，重命名限制同目录且不得覆盖。 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { t, done, ROOT } = require('./lib/harness');
const { CHANNELS: CH } = require('../lib/channels');
const register = require('../ipc/own-files');

const tmpRoot = fs.mkdtempSync(path.join(ROOT, '.tmp-own-files-'));
process.on('exit', () => { try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) {} });

function setup(overrides = {}) {
  const handlers = new Map();
  const owned = new Set();
  const log = { forgotten: [], marked: [], guardCalls: [] };
  const ownFiles = {
    isOwn: (p) => owned.has(p),
    forget: (p) => { owned.delete(p); log.forgotten.push(p); },
    mark: (p) => { owned.add(p); log.marked.push(p); },
  };
  const pathGuard = {
    checkFileName: (name) => String(name).includes('bad') ? { code: 'BAD_NAME', reason: '非法文件名' } : null,
    checkOverwritable: (dest) => (String(dest).includes('protected')) ? { code: 'PROTECTED', reason: '受保护位置' } : null,
    err: (code, reason, advice) => new Error(code + ':' + reason + (advice ? ':' + advice : '')),
  };
  register(Object.assign({
    handle: (ch, fn) => handlers.set(ch, fn),
    pathGuard,
    ownFiles,
    ownFileOpts: () => ({ root: tmpRoot }),
  }, overrides));
  return { handlers, owned, log };
}

t('OF1 删除：缺路径/非自有文件拒绝；不存在的自有文件直接 forget 返回 true', async () => {
  const { handlers, owned, log } = setup();
  const del = handlers.get(CH.FS.OWN_DELETE);
  await assert.rejects(() => del(null, ''), /缺少路径/);
  await assert.rejects(() => del(null, null), /缺少路径/);
  const outside = path.join(tmpRoot, 'not-owned.txt');
  fs.writeFileSync(outside, 'x');
  await assert.rejects(() => del(null, outside), /只能删除本应用自己生成的文件/);
  assert.ok(fs.existsSync(outside), '非自有文件不能删');
  const ghost = path.join(tmpRoot, 'ghost.txt');
  owned.add(ghost);
  assert.strictEqual(await del(null, ghost), true);
  assert.ok(!owned.has(ghost), '不存在的自有文件应 forget');
  assert.ok(log.forgotten.includes(ghost));
});

t('OF2 删除：目录必须显式 recursive，文件与递归目录都能删除并 forget', async () => {
  const { handlers, owned } = setup();
  const del = handlers.get(CH.FS.OWN_DELETE);
  const dir = path.join(tmpRoot, 'owned-dir');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a');
  owned.add(dir);
  await assert.rejects(() => del(null, dir, false), /目标是目录，需要 recursive=true/);
  assert.ok(fs.existsSync(dir), '拒绝后目录不能消失');
  assert.strictEqual(await del(null, dir, true), true);
  assert.ok(!fs.existsSync(dir));
  const file = path.join(tmpRoot, 'owned.txt');
  fs.writeFileSync(file, 'x');
  owned.add(file);
  assert.strictEqual(await del(null, file), true);
  assert.ok(!fs.existsSync(file));
  assert.ok(!owned.has(file));
});

t('OF3 改名：缺参/非自有/跨目录/非法文件名/受保护目标全部拒绝', async () => {
  const { handlers, owned } = setup();
  const ren = handlers.get(CH.FS.OWN_RENAME);
  const from = path.join(tmpRoot, 'a.txt'); fs.writeFileSync(from, 'a'); owned.add(from);
  await assert.rejects(() => ren(null, '', from), /缺少重命名路径/);
  await assert.rejects(() => ren(null, from, ''), /缺少重命名路径/);
  const other = path.join(tmpRoot, 'other.txt'); fs.writeFileSync(other, 'o');
  await assert.rejects(() => ren(null, other, path.join(tmpRoot, 'b.txt')), /只能重命名本应用自己生成的文件/);
  await assert.rejects(() => ren(null, from, path.join(tmpRoot, 'sub', 'b.txt')), /只允许在同一目录内/);
  await assert.rejects(() => ren(null, from, path.join(tmpRoot, 'bad:name.txt')), /BAD_NAME/);
  await assert.rejects(() => ren(null, from, path.join(tmpRoot, 'protected.txt')), /PROTECTED/);
  assert.ok(fs.existsSync(from), '全部拒绝时原文件必须保留');
});

t('OF4 改名：同路径直接 true；目标已存在拒绝；成功改名后 forget 旧路径并 mark 新路径', async () => {
  const { handlers, owned, log } = setup();
  const ren = handlers.get(CH.FS.OWN_RENAME);
  const from = path.join(tmpRoot, 'one.txt'); fs.writeFileSync(from, '1'); owned.add(from);
  assert.strictEqual(await ren(null, from, from), true);
  const existing = path.join(tmpRoot, 'exists.txt'); fs.writeFileSync(existing, 'e');
  await assert.rejects(() => ren(null, from, existing), /目标文件已存在/);
  const to = path.join(tmpRoot, 'two.txt');
  assert.strictEqual(await ren(null, from, to), true);
  assert.ok(!fs.existsSync(from));
  assert.ok(fs.existsSync(to));
  assert.ok(!owned.has(from) && owned.has(to), '归属登记应迁移到新路径');
  assert.ok(log.marked.includes(to) && log.forgotten.includes(from));
});

done();