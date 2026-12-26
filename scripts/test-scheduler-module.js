'use strict';
/* scheduler 行为测试：参数校验、周期/一次性任务增删、自动清理、定时备份与启动恢复。
 * electron 用 require.cache 注入假 app（与 test-misc-office-convert 同法）；临时目录真实创建。 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createSuite, assert } = require('./lib/harness');
const { t, done } = createSuite({ order: 'sequential' });
const CH = require('../lib/channels').CHANNELS;

const electronPath = require.resolve('electron');
const schedPath = require.resolve('../ipc/scheduler');
const origElectronCache = require.cache[electronPath];
const origSchedCache = require.cache[schedPath];
const state = {
  tempRoot: '',
  copyCalls: [],
  copyResult: { copied: 2, bytes: 3 * 1048576 },
  copyError: null,
  spawns: [],
  warns: [],
};

require.cache[electronPath] = {
  id: electronPath, filename: electronPath, loaded: true,
  exports: { app: { getPath: (k) => (k === 'temp' ? state.tempRoot : '') } },
};
delete require.cache[schedPath];
const register = require('../ipc/scheduler');

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-sched-test-'));
const handlers = new Map();
const events = [];
const store = {};
const createdSchedules = [];
const createdOnce = [];
const ctx = {
  handle: (ch, fn) => handlers.set(ch, fn),
  send: (ch, payload) => events.push({ ch, payload }),
  storeGet: (k, def) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : def),
  storeSet: (k, v) => { store[k] = v; },
  fmtErr: (e) => String((e && e.message) || e),
  spawnDetached: (bin, args) => state.spawns.push([bin, args]),
  isOwnTempName: (n) => String(n).startsWith('hehe-'),
  dirSizeFast: async () => ({ size: 100 }),
  copyTreeImpl: async (src, dest) => {
    state.copyCalls.push([src, dest]);
    if (state.copyError) throw state.copyError;
    return state.copyResult;
  },
};
const api = register(ctx);
const call = (ch, ...args) => handlers.get(ch)({}, ...args);

function mkCleanRoot(tag) {
  const dir = path.join(base, 'tmp-' + tag);
  fs.mkdirSync(dir, { recursive: true });
  state.tempRoot = dir;
  return dir;
}
function oldTime(p) {
  const d = new Date(Date.now() - 25 * 3600 * 1000);
  fs.utimesSync(p, d, d);
}
function waitEvent(pred, from, ms) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    (function poll() {
      for (let i = from || 0; i < events.length; i++) {
        if (pred(events[i])) return resolve({ ev: events[i], idx: i });
      }
      if (Date.now() - start > (ms || 1500)) return reject(new Error('等待 sched 事件超时'));
      setTimeout(poll, 5);
    })();
  });
}
function cleanupAll() {
  for (const id of createdSchedules.splice(0)) {
    try { call(CH.SCHED.REMOVE, id); } catch (e) {}
  }
  for (const id of createdOnce.splice(0)) {
    try { call(CH.SCHED.ONCE_REMOVE, id); } catch (e) {}
  }
}

t('SCHED1 周期任务参数校验、归一化与增删', () => {
  assert.deepStrictEqual(call(CH.SCHED.LIST), []);
  assert.throws(() => call(CH.SCHED.ADD, null), /任务参数无效/);
  assert.throws(() => call(CH.SCHED.ADD, { type: 'evil' }), /任务类型无效/);
  assert.throws(() => call(CH.SCHED.ADD, { type: 'loop', everyMin: 'abc' }), /循环间隔必须是数字/);
  assert.throws(() => call(CH.SCHED.ADD, { type: 'loop', everyMin: 0.9 }), /循环间隔不能小于 1 分钟/);
  assert.throws(() => call(CH.SCHED.ADD, { type: 'daily', hhmm: 'abc' }), /时间格式应为 HH:MM/);
  assert.throws(() => call(CH.SCHED.ADD, { type: 'daily', hhmm: '24:00' }), /时间超出范围/);
  assert.throws(() => call(CH.SCHED.ADD, { type: 'daily', hhmm: '12:60' }), /时间超出范围/);
  assert.throws(() => call(CH.SCHED.ADD, { type: 'backup' }), /必须同时指定源目录与备份位置/);
  assert.throws(() => call(CH.SCHED.ADD, { type: 'backup', srcDir: 'rel', destDir: path.join(base, 'd') }), /必须使用绝对路径/);

  store['settings.schedules'] = { broken: true };
  const before = events.length;
  const list = call(CH.SCHED.ADD, { type: 'loop', everyMin: 1.9, message: '提'.repeat(600) });
  assert.ok(Array.isArray(list) && list.length === 1);
  const item = list[0];
  createdSchedules.push(item.id);
  assert.ok(item.id.startsWith('sc'));
  assert.strictEqual(item.everyMin, 1);
  assert.strictEqual(item.message.length, 500);
  const ev = events.slice(before).find((e) => e.ch === 'sched:fire' && e.payload.id === item.id);
  assert.ok(ev && /提{10}/.test(ev.payload.message));
  const capped = call(CH.SCHED.ADD, { type: 'loop', everyMin: 999999, message: 'cap' });
  createdSchedules.push(capped[1].id);
  assert.strictEqual(capped[1].everyMin, 10080);
  const daily = call(CH.SCHED.ADD, { type: 'daily', hhmm: '7:05', message: 'morning' });
  const dItem = daily.find((x) => x.type === 'daily');
  createdSchedules.push(dItem.id);
  assert.strictEqual(dItem.hhmm, '07:05');
  const afterRemove = call(CH.SCHED.REMOVE, item.id);
  assert.ok(afterRemove.every((x) => x.id !== item.id));
  const removedAgain = call(CH.SCHED.REMOVE, 'not-exist');
  assert.strictEqual(removedAgain.length, afterRemove.length);
  cleanupAll();
});

t('SCHED2 备份任务路径安全校验', () => {
  const src = path.join(base, 'src');
  fs.mkdirSync(src, { recursive: true });
  const inside = path.join(src, 'sub-backup');
  assert.throws(() => call(CH.SCHED.ADD, { type: 'backup', srcDir: src, destDir: src }), /源目录与备份位置不能是同一个/);
  assert.throws(() => call(CH.SCHED.ADD, { type: 'backup', srcDir: src, destDir: inside }), /备份位置不能放在源目录里面/);
  const protectedDest = path.join(path.parse(base).root, 'Windows', 'System32');
  if (process.platform === 'win32') {
    assert.throws(() => call(CH.SCHED.ADD, { type: 'backup', srcDir: src, destDir: protectedDest }), /备份位置受系统保护/);
  }
  const dest = path.join(base, 'dest-ok');
  const list = call(CH.SCHED.ADD, { type: 'backup', srcDir: src, destDir: dest, hhmm: '03:00' });
  const item = list.find((x) => x.type === 'backup');
  createdSchedules.push(item.id);
  assert.strictEqual(item.srcDir, src);
  assert.strictEqual(item.destDir, dest);
  assert.strictEqual(item.hhmm, '03:00');
  cleanupAll();
});

t('SCHED3 自动清理：只清本应用旧产物、保留新产物与外部文件、部分失败与读目录失败', async () => {
  const dir = mkCleanRoot('clean');
  const oldFile = path.join(dir, 'hehe-old.tmp');
  const newFile = path.join(dir, 'hehe-new.tmp');
  const otherFile = path.join(dir, 'other-old.tmp');
  const oldDir = path.join(dir, 'hehe-olddir');
  fs.writeFileSync(oldFile, 'abcde');
  fs.writeFileSync(newFile, 'fresh');
  fs.writeFileSync(otherFile, 'keep');
  fs.mkdirSync(oldDir);
  fs.writeFileSync(path.join(oldDir, 'inner.bin'), '1234567');
  oldTime(oldFile);
  oldTime(otherFile);
  oldTime(oldDir);
  const from = events.length;
  api.schedFire({ id: 'clean-ok', type: 'clean', hhmm: '04:00' });
  createdSchedules.push('clean-ok');
  const { ev } = await waitEvent((e) => e.ch === 'sched:fire' && e.payload.id === 'clean-ok', from);
  assert.ok(!ev.payload.skipped);
  assert.match(ev.payload.message, /自动清理完成，释放 0 MB（2 个本应用临时文件，1 个 24 小时内的保留）/);
  assert.strictEqual(fs.existsSync(oldFile), false);
  assert.strictEqual(fs.existsSync(oldDir), false);
  assert.strictEqual(fs.existsSync(newFile), true);
  assert.strictEqual(fs.existsSync(otherFile), true);

  const fromBusy = events.length;
  api.schedFire({ id: 'clean-busy', type: 'clean', hhmm: '04:00' });
  api.schedFire({ id: 'clean-busy', type: 'clean', hhmm: '04:00' });
  createdSchedules.push('clean-busy');
  const skipped = await waitEvent((e) => e.ch === 'sched:fire' && e.payload.id === 'clean-busy' && e.payload.skipped, fromBusy);
  assert.match(skipped.ev.payload.message, /上一轮任务尚未结束/);
  await waitEvent((e) => e.ch === 'sched:fire' && e.payload.id === 'clean-busy' && !e.payload.skipped, fromBusy);

  const failDir = mkCleanRoot('fail');
  const failFile = path.join(failDir, 'hehe-fail.tmp');
  const goodFile = path.join(failDir, 'hehe-good.tmp');
  fs.writeFileSync(failFile, 'locked');
  fs.writeFileSync(goodFile, 'good');
  oldTime(failFile);
  oldTime(goodFile);
  const fsp = require('fs/promises');
  const origLstat = fsp.lstat;
  fsp.lstat = async (p) => {
    if (String(p).includes('hehe-fail')) throw new Error('locked');
    return origLstat(p);
  };
  try {
    const fromFail = events.length;
    api.schedFire({ id: 'clean-fail', type: 'clean', hhmm: '04:00' });
    createdSchedules.push('clean-fail');
    const { ev: failEv } = await waitEvent((e) => e.ch === 'sched:fire' && e.payload.id === 'clean-fail', fromFail);
    assert.match(failEv.payload.message, /自动清理部分完成.*1 个成功，1 个失败/);
    assert.strictEqual(fs.existsSync(failFile), true);
  } finally {
    fsp.lstat = origLstat;
  }

  state.tempRoot = path.join(base, 'not-exist-dir');
  const fromErr = events.length;
  api.schedFire({ id: 'clean-err', type: 'clean', hhmm: '04:00' });
  createdSchedules.push('clean-err');
  const { ev: errEv } = await waitEvent((e) => e.ch === 'sched:fire' && e.payload.id === 'clean-err', fromErr);
  assert.match(errEv.payload.message, /自动清理失败：/);
  cleanupAll();
});

t('SCHED4 定时备份：时间戳子目录、结果摘要、并发跳过与失败通知', async () => {
  const src = path.join(base, 'src');
  const dest = path.join(base, 'dest-ok');
  fs.mkdirSync(src, { recursive: true });
  state.copyCalls = [];
  state.copyError = null;
  state.copyResult = { copied: 3, bytes: 2 * 1048576, skippedLinks: 1, skippedSpecial: 2, oldDirLeft: 'C:\\old-bak' };
  const from = events.length;
  api.schedFire({ id: 'b1', type: 'backup', srcDir: src, destDir: dest, hhmm: '03:00' });
  createdSchedules.push('b1');
  const { ev } = await waitEvent((e) => e.ch === 'sched:fire' && e.payload.id === 'b1', from);
  assert.match(ev.payload.message, /定时备份完成：3 个文件，2 MB，跳过 1 个链接，跳过 2 个特殊文件；旧备份未能删除，已保留在 C:\\old-bak/);
  assert.strictEqual(state.copyCalls.length, 1);
  assert.strictEqual(state.copyCalls[0][0], src);
  assert.match(state.copyCalls[0][1], /src\.b1\.bak-\d{17}$/);

  const fromBusy = events.length;
  api.schedFire({ id: 'b2', type: 'backup', srcDir: src, destDir: dest, hhmm: '03:00' });
  api.schedFire({ id: 'b2', type: 'backup', srcDir: src, destDir: dest, hhmm: '03:00' });
  createdSchedules.push('b2');
  await waitEvent((e) => e.ch === 'sched:fire' && e.payload.id === 'b2' && e.payload.skipped, fromBusy);
  await waitEvent((e) => e.ch === 'sched:fire' && e.payload.id === 'b2' && !e.payload.skipped, fromBusy);

  state.copyError = new Error('disk full');
  const fromErr = events.length;
  api.schedFire({ id: 'b3', type: 'backup', srcDir: src, destDir: dest, hhmm: '03:00' });
  createdSchedules.push('b3');
  const { ev: errEv } = await waitEvent((e) => e.ch === 'sched:fire' && e.payload.id === 'b3', fromErr);
  assert.match(errEv.payload.message, /定时备份失败：disk full/);
  state.copyError = null;
  cleanupAll();
});

t('SCHED5 启动恢复：坏 store 不崩、非法类型/危险备份写回错误、成功项清错误并重新挂载', () => {
  const warns = [];
  const origWarn = console.warn;
  console.warn = (...a) => warns.push(a.join(' '));
  try {
    store['settings.schedules'] = null;
    assert.doesNotThrow(() => api.armAllSchedules());
    store['settings.schedules'] = 'bad';
    assert.doesNotThrow(() => api.armAllSchedules());

    const src = path.join(base, 'src');
    const inside = path.join(src, 'backup-inner');
    const dest = path.join(base, 'dest-ok');
    const okDaily = { id: 'ok-daily', type: 'daily', hhmm: '23:58', message: 'ok', lastArmError: 'old', lastArmErrorAt: 123 };
    store['settings.schedules'] = [
      null, {}, { id: 'bad-type', type: 'evil', message: 'x' },
      { id: 'bad-backup', type: 'backup', srcDir: src, destDir: inside, hhmm: '03:00' },
      okDaily,
      { id: 'bad-backup-rel', type: 'backup', srcDir: 'rel', destDir: dest, hhmm: '03:00' },
    ];
    api.armAllSchedules();
    const list = store['settings.schedules'];
    const byId = (id) => list.find((x) => x && x.id === id);
    assert.match(byId('bad-type').lastArmError, /任务类型无效：evil/);
    assert.ok(byId('bad-type').lastArmErrorAt > 0);
    assert.match(byId('bad-backup').lastArmError, /备份位置不能放在源目录里面/);
    assert.match(byId('bad-backup-rel').lastArmError, /必须使用绝对路径/);
    assert.strictEqual(byId('ok-daily').lastArmError, undefined);
    assert.strictEqual(byId('ok-daily').lastArmErrorAt, undefined);
    assert.ok(warns.some((w) => w.includes('[sched] 挂载周期任务失败')));
    createdSchedules.push('ok-daily');

    store['settings.schedules'] = [{ id: 'bad-guard', type: 'backup', srcDir: src, destDir: path.join(base, 'dest-ok'), hhmm: '03:00' }];
    const origGet = ctx.storeGet;
    ctx.storeGet = (k, def) => (k === 'settings.schedules' ? { get: 1 } : origGet(k, def));
    assert.doesNotThrow(() => api.armAllSchedules());
    ctx.storeGet = origGet;
    cleanupAll();
  } finally {
    console.warn = origWarn;
  }
});

t('SCHED6 一次性任务：增删查、参数校验与损坏 store 容错', () => {
  store['settings.schedulesOnce'] = {};
  assert.deepStrictEqual(call(CH.SCHED.ONCE_LIST), []);
  assert.throws(() => call(CH.SCHED.ONCE_ADD, null), /一次性定时动作必须是 lock 或 sleep/);
  assert.throws(() => call(CH.SCHED.ONCE_ADD, { action: 'shutdown', minutes: 5 }), /一次性定时动作必须是 lock 或 sleep/);
  assert.throws(() => call(CH.SCHED.ONCE_ADD, { action: 'lock', minutes: 0 }), /定时时长不合法/);
  assert.throws(() => call(CH.SCHED.ONCE_ADD, { action: 'sleep', minutes: 10081 }), /定时时长不合法/);
  assert.throws(() => call(CH.SCHED.ONCE_ADD, { action: 'sleep', minutes: 'abc' }), /定时时长不合法/);
  const t0 = Date.now();
  const res = call(CH.SCHED.ONCE_ADD, { action: 'lock', minutes: 5 });
  createdOnce.push(res.item.id);
  assert.ok(res.item.id.startsWith('so'));
  assert.strictEqual(res.item.action, 'lock');
  assert.strictEqual(res.item.label, '锁屏');
  assert.ok(res.item.fireAt >= t0 + 5 * 60000 - 50 && res.item.fireAt <= Date.now() + 5 * 60000);
  assert.strictEqual(res.list.length, 1);
  assert.deepStrictEqual(call(CH.SCHED.ONCE_LIST), res.list);
  const res2 = call(CH.SCHED.ONCE_ADD, { action: 'sleep', minutes: 1 });
  createdOnce.push(res2.item.id);
  assert.strictEqual(res2.item.label, '睡眠');
  assert.strictEqual(res2.list.length, 2);
  const afterRemove = call(CH.SCHED.ONCE_REMOVE, res.item.id);
  assert.deepStrictEqual(afterRemove.map((x) => x.id), [res2.item.id]);
  store['settings.schedulesOnce'] = 'bad';
  assert.deepStrictEqual(call(CH.SCHED.ONCE_REMOVE, 'x'), []);
  cleanupAll();
});

t('SCHED7 一次性任务恢复：未来保留、过期窗口内补执行、过期太久/坏时间/未知动作丢弃', () => {
  const now = Date.now();
  const spawnsBefore = state.spawns.length;
  const warns = [];
  const origWarn = console.warn;
  console.warn = (...a) => warns.push(a.join(' '));
  try {
    store['settings.schedulesOnce'] = { not: 'array' };
    assert.deepStrictEqual(api.armOnceAll(), []);
    assert.deepStrictEqual(store['settings.schedulesOnce'], []);

    const futureId = 'so-future';
    const futureSleep = { id: 'so-future-sleep', action: 'sleep', fireAt: now + 30 * 24 * 3600 * 1000, label: '睡眠' };
    store['settings.schedulesOnce'] = [
      null, 42, { id: 'bad-action', action: 'shutdown', fireAt: now + 60000 },
      { id: 'bad-time', action: 'lock', fireAt: 'abc' },
      { id: 'too-old', action: 'sleep', fireAt: now - 13 * 3600 * 1000 },
      { id: 'expired-lock', action: 'lock', fireAt: now - 1500 },
      { id: 'expired-sleep', action: 'sleep', fireAt: now - 500 },
      { id: futureId, action: 'lock', fireAt: now + 60000, label: '锁屏' },
      futureSleep,
    ];
    const keep = api.armOnceAll();
    createdOnce.push(futureId, futureSleep.id);
    assert.deepStrictEqual(keep.map((x) => x.id), [futureId, futureSleep.id]);
    assert.deepStrictEqual(store['settings.schedulesOnce'].map((x) => x.id), [futureId, futureSleep.id]);
    const newSpawns = state.spawns.slice(spawnsBefore);
    assert.strictEqual(newSpawns.length, 2);
    assert.strictEqual(newSpawns[0][0], 'rundll32.exe');
    assert.deepStrictEqual(newSpawns[0][1], ['user32.dll,LockWorkStation']);
    assert.deepStrictEqual(newSpawns[1][1], ['powrprof.dll,SetSuspendState', '0,1,0']);
    assert.ok(!warns.some((w) => w.includes('未知的一次性动作')));

    const badFire = { id: 'bad-fire', action: 'lock', fireAt: 'zz' };
    store['settings.schedulesOnce'] = [badFire];
    assert.deepStrictEqual(api.armOnceAll(), []);
    assert.deepStrictEqual(store['settings.schedulesOnce'], []);
    cleanupAll();
  } finally {
    console.warn = origWarn;
  }
});

t('SCHED8 未知类型提醒与清理后恢复模块缓存', () => {
  const from = events.length;
  api.schedFire({ id: 'remind-1', type: 'other', message: '' });
  const ev = events.slice(from).find((e) => e.ch === 'sched:fire' && e.payload.id === 'remind-1');
  assert.ok(ev && ev.payload.message === '定时提醒');
  cleanupAll();
  try { fs.rmSync(base, { recursive: true, force: true }); } catch (e) {}
  if (origElectronCache) require.cache[electronPath] = origElectronCache; else delete require.cache[electronPath];
  if (origSchedCache) require.cache[schedPath] = origSchedCache; else delete require.cache[schedPath];
});

done();