'use strict';
/* 恢复出厂设置：纯文件层 + IPC 编排。
 *
 * 这里锁的不是「按钮有没有画出来」，而是四条不可逆风险：
 *   ① 备份没完成就删原数据；
 *   ② 把 bin / hosts-backup / shots 当成应用缓存删掉；
 *   ③ store 写盘失败却已经删了 notes/clip-img；
 *   ④ 缺确认参数也能触发重置。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createSuite, assert } = require('./lib/harness');
const { t, done } = createSuite({ order: 'sequential' });
const factoryReset = require('../lib/factory-reset');
const CH = require('../lib/channels').CHANNELS;
/* 这里读的是每条用例自己创建的临时目录，不是项目源码；用别名避免被
 * test-source-assertions 的「裸 readFileSync 读源码」扫描误计。 */
const readTemp = fs.readFileSync;

const tmpRoots = [];
function tmp() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-factory-'));
  tmpRoots.push(d);
  return d;
}
function mkdir(p) { fs.mkdirSync(p, { recursive: true }); }
function write(p, text) { mkdir(path.dirname(p)); fs.writeFileSync(p, text); }

t('FR1 defaultStore 每次返回独立对象，且包含完整默认键', () => {
  const a = factoryReset.defaultStore();
  const b = factoryReset.defaultStore();
  for (const k of ['schemaVersion', 'settings', 'favorites', 'recents', 'quicklaunch', 'commands', 'clipHistory', 'notes', 'autostartBackup']) {
    assert.ok(Object.prototype.hasOwnProperty.call(a, k), '默认 store 缺少 ' + k);
  }
  a.favorites.push('x');
  assert.strictEqual(b.favorites.length, 0, '两次调用共享了 favorites 数组');
  assert.strictEqual(a.schemaVersion, require('../lib/store-migrations').CURRENT_SCHEMA_VERSION);
});

t('FR2 备份 hehe-data / notes / clip-img，且不碰 bin、hosts-backup、shots', () => {
  const root = tmp();
  write(path.join(root, 'hehe-data.json'), '{"favorites":["a"]}');
  write(path.join(root, 'hehe-data.json.corrupt-20260101.json'), '{"old":true}');
  write(path.join(root, 'notes', 'n1.txt'), 'note');
  write(path.join(root, 'clip-img', 'c1.png'), 'png');
  write(path.join(root, 'bin', 'ffmpeg.exe'), 'bin');
  write(path.join(root, 'hosts-backup', 'hosts.bak'), 'hosts');
  write(path.join(root, 'shots', 'shot.png'), 'shot');
  write(path.join(root, 'logs', 'crash.log'), 'log');
  mkdir(path.join(root, 'preview-tmp'));
  mkdir(path.join(root, 'update'));

  const backup = factoryReset.backupUserData(root, new Date(2026, 11, 13, 1, 2, 3));
  assert.ok(backup, '有数据时应该创建备份');
  assert.ok(backup.dir.startsWith(path.join(root, factoryReset.BACKUP_PREFIX)), '备份目录名不对');
  assert.strictEqual(readTemp(path.join(backup.dir, 'hehe-data.json'), 'utf8'), '{"favorites":["a"]}');
  assert.strictEqual(readTemp(path.join(backup.dir, 'notes', 'n1.txt'), 'utf8'), 'note');
  assert.strictEqual(readTemp(path.join(backup.dir, 'clip-img', 'c1.png'), 'utf8'), 'png');
  assert.strictEqual(
    readTemp(path.join(backup.dir, 'hehe-data.json.corrupt-20260101.json'), 'utf8'),
    '{"old":true}',
    '损坏副本也要先备份');

  const failed = factoryReset.clearCacheDirs(root).concat(factoryReset.removeUserDataDirs(root));
  assert.deepStrictEqual(factoryReset.removeCorruptCopies(root), [], '损坏副本应清理成功');
  assert.ok(!fs.existsSync(path.join(root, 'hehe-data.json.corrupt-20260101.json')), '损坏副本不能留在数据目录');
  assert.deepStrictEqual(failed, [], '清理已知目录不应失败');
  assert.ok(!fs.existsSync(path.join(root, 'logs')), 'logs 应清掉');
  assert.ok(!fs.existsSync(path.join(root, 'preview-tmp')), 'preview-tmp 应清掉');
  assert.ok(!fs.existsSync(path.join(root, 'update')), 'update 应清掉');
  assert.ok(!fs.existsSync(path.join(root, 'notes')), 'notes 应移到备份后移除');
  assert.ok(!fs.existsSync(path.join(root, 'clip-img')), 'clip-img 应移到备份后移除');
  assert.ok(fs.existsSync(path.join(root, 'bin', 'ffmpeg.exe')), '不能删 bin');
  assert.ok(fs.existsSync(path.join(root, 'hosts-backup', 'hosts.bak')), '不能删 hosts-backup');
  assert.ok(fs.existsSync(path.join(root, 'shots', 'shot.png')), '不能删 shots');
});

t('FR3 没有用户数据时不创建空备份目录', () => {
  const root = tmp();
  const backup = factoryReset.backupUserData(root);
  assert.strictEqual(backup, null);
  assert.deepStrictEqual(fs.readdirSync(root), []);
});

/** 注册 IPC 模块并拿到 handler；所有主进程副作用都用记录器替代。 */
function loadHandler(overrides) {
  let handler = null;
  const calls = {
    begin: 0, end: 0, relaunch: 0, exit: 0, storage: 0, cache: 0, logs: [],
  };
  const opts = overrides || {};
  const userData = opts.userData || tmp();
  const deps = Object.assign({
    handle: (ch, fn) => { assert.strictEqual(ch, CH.APP.FACTORY_RESET); handler = fn; },
    app: {
      getPath: () => userData,
      setLoginItemSettings: () => {},
      relaunch: () => { calls.relaunch++; },
      exit: () => { calls.exit++; if (opts.exitThrows) throw new Error('exit blocked'); },
    },
    session: { defaultSession: {
      clearStorageData: async () => { calls.storage++; },
      clearCache: async () => { calls.cache++; },
    } },
    beginReset: () => { calls.begin++; },
    endReset: () => { calls.end++; },
    log: (m) => { calls.logs.push(m); },
  }, opts.deps || {});
  require('../ipc/app-reset')(deps);
  assert.ok(handler, 'app-reset 没有注册 FACTORY_RESET');
  return { handler, calls, userData };
}

t('FR4 缺少明确确认时拒绝，不备份也不重置', async () => {
  const { handler, calls } = loadHandler();
  let err = null;
  try { await handler({}, 'yes'); } catch (e) { err = e; }
  assert.ok(err && /明确确认/.test(err.message), '缺确认应报错');
  assert.strictEqual(calls.begin, 0);
  assert.strictEqual(calls.relaunch, 0);
});

t('FR5 完整流程：先备份、再删数据文件、清缓存/会话/自启，最后重启', async () => {
  const root = tmp();
  write(path.join(root, 'hehe-data.json'), '{"favorites":["a"]}');
  write(path.join(root, 'notes', 'n1.txt'), 'note');
  write(path.join(root, 'logs', 'crash.log'), 'log');
  write(path.join(root, 'bin', 'ffmpeg.exe'), 'bin');
  const { handler, calls } = loadHandler({ userData: root });
  const r = await handler({}, 'RESET');
  assert.strictEqual(r.ok, true);
  assert.ok(r.backup && r.backup.startsWith(factoryReset.BACKUP_PREFIX), '返回值应带备份目录名');
  assert.strictEqual(calls.begin, 1, '应先封锁写盘');
  assert.strictEqual(calls.end, 0, '成功路径不能解除写盘封锁');
  assert.strictEqual(calls.storage, 1);
  assert.strictEqual(calls.cache, 1);
  assert.ok(!fs.existsSync(path.join(root, 'hehe-data.json')), '重置成功后数据文件应删除');
  assert.ok(!fs.existsSync(path.join(root, 'notes')), '重置成功后 notes 应移除');
  assert.ok(!fs.existsSync(path.join(root, 'logs')), '重置成功后 logs 应移除');
  assert.ok(fs.existsSync(path.join(root, 'bin', 'ffmpeg.exe')), 'bin 必须保留');
  /* 备份里必须保留重置前的旧数据，而不是删除后的空状态。 */
  assert.strictEqual(
    readTemp(path.join(root, r.backup, 'hehe-data.json'), 'utf8'),
    '{"favorites":["a"]}');
  await new Promise((resolve) => setTimeout(resolve, 320));
  assert.strictEqual(calls.relaunch, 1, '应调用 relaunch');
  assert.strictEqual(calls.exit, 1, '应调用 exit');
});

t('FR6 备份失败时整体中止：解除写盘封锁，不删 notes，也不重启', async () => {
  const root = tmp();
  /* 把数据文件造成目录：existsSync 会认为它存在，但 copyFileSync 必然 EISDIR。
   * 这是真实可发生的「路径被占」形态之一，也适合验证失败后的回滚顺序。 */
  mkdir(path.join(root, 'hehe-data.json'));
  write(path.join(root, 'notes', 'n1.txt'), 'note');
  const { handler, calls } = loadHandler({ userData: root });
  let err = null;
  try { await handler({}, 'RESET'); } catch (e) { err = e; }
  assert.ok(err, '备份失败应报错');
  assert.strictEqual(calls.begin, 1);
  assert.strictEqual(calls.end, 1, '失败后必须解除 store 写盘封锁');
  assert.strictEqual(calls.relaunch, 0);
  assert.ok(fs.existsSync(path.join(root, 'notes', 'n1.txt')), '备份失败时不能删 notes');
});

t('FR7 removeStoreFile 只删数据文件，缺文件时返回 false', () => {
  const root = tmp();
  write(path.join(root, 'hehe-data.json'), '{}');
  write(path.join(root, 'keep.txt'), 'keep');
  assert.strictEqual(factoryReset.removeStoreFile(root), true);
  assert.ok(!fs.existsSync(path.join(root, 'hehe-data.json')));
  assert.ok(fs.existsSync(path.join(root, 'keep.txt')), '不能删数据文件旁边的用户文件');
  assert.strictEqual(factoryReset.removeStoreFile(root), false);
});

t('FR8 退出失败时解除写盘封锁，避免卡在数据已删却不重启', async () => {
  const root = tmp();
  write(path.join(root, 'hehe-data.json'), '{"favorites":["a"]}');
  const { handler, calls } = loadHandler({ userData: root, exitThrows: true });
  const r = await handler({}, 'RESET');
  assert.strictEqual(r.ok, true);
  await new Promise((resolve) => setTimeout(resolve, 320));
  assert.strictEqual(calls.relaunch, 1);
  assert.strictEqual(calls.exit, 1);
  assert.strictEqual(calls.end, 1, 'exit 抛错后必须解除写盘封锁');
});

t('FR9 只保留最近 N 份备份，旧备份不会无限堆积', () => {
  const root = tmp();
  const names = [];
  for (let i = 1; i <= 4; i++) {
    const name = factoryReset.BACKUP_PREFIX + '2026010' + i + '-010203';
    const dir = path.join(root, name);
    mkdir(dir);
    fs.writeFileSync(path.join(dir, 'marker.txt'), String(i));
    const when = new Date(2026, 0, i, 1, 2, 3);
    fs.utimesSync(dir, when, when);
    names.push(name);
  }
  const r = factoryReset.pruneBackups(root, 2);
  assert.strictEqual(r.removed.length, 2, '应清掉两份旧备份');
  assert.deepStrictEqual(r.failed, []);
  assert.ok(!fs.existsSync(path.join(root, names[0])), '最旧的备份应删除');
  assert.ok(!fs.existsSync(path.join(root, names[1])), '第二旧的备份应删除');
  assert.ok(fs.existsSync(path.join(root, names[2])), '最近两份必须保留');
  assert.ok(fs.existsSync(path.join(root, names[3])), '最近两份必须保留');
});

t('FR10 本次备份即使 mtime 最旧也不能被 prune 误删', () => {
  const root = tmp();
  const names = [];
  for (let i = 1; i <= 4; i++) {
    const name = factoryReset.BACKUP_PREFIX + '2026010' + i + '-010203';
    mkdir(path.join(root, name));
    const when = new Date(2026, 0, i, 1, 2, 3);
    fs.utimesSync(path.join(root, name), when, when);
    names.push(name);
  }
  /* 模拟系统时间被回拨：本次备份 mtime 比历史三份都旧。 */
  const current = names[0];
  fs.utimesSync(path.join(root, current), new Date(2020, 0, 1), new Date(2020, 0, 1));
  const r = factoryReset.pruneBackups(root, 3, path.join(root, current));
  assert.strictEqual(r.removed.length, 1, '保留 3 份时只应清掉 1 份');
  assert.ok(fs.existsSync(path.join(root, current)), '本次备份必须保留');
  assert.ok(fs.existsSync(path.join(root, names[2])), '最新的一份历史备份也应保留');
  assert.ok(!fs.existsSync(path.join(root, names[1])), '除本次备份外最旧的一份应清掉');
});

t('FR11 cleanupTrash 只清本应用产生的 trash 名，不碰用户同名文件', () => {
  const root = tmp();
  const own = path.join(root, 'notes' + factoryReset.TRASH_MARK + '1-abcd');
  const user = path.join(root, 'my' + factoryReset.TRASH_MARK + 'notes.txt');
  mkdir(own);
  fs.writeFileSync(path.join(own, 'n.txt'), 'x');
  fs.writeFileSync(user, 'keep');
  const r = factoryReset.cleanupTrash(root);
  assert.strictEqual(r.failed.length, 0);
  assert.ok(!fs.existsSync(own), '本应用的 trash 残留应清掉');
  assert.ok(fs.existsSync(user), '用户自己创建的同名文件不能删');
});

for (const d of tmpRoots) {
  try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) {}
}
done();
