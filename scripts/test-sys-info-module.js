'use strict';
/* 系统信息域行为测试：假 electron / 假命令 / 假 PowerShell + 真实临时目录，
 * 覆盖磁盘健康、硬件总览、电源动作、还原点查询/创建/启用/删除、回收站、
 * 自启项列表/来源汇总/禁用恢复/备份回滚，以及 hosts 读取/写入/备份/还原。 */
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { createSuite, assert } = require('./lib/harness');
const { t, done } = createSuite({ order: 'sequential' });
const CH = require('../lib/channels').CHANNELS;

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-sys-info-test-'));
const sysRoot = path.join(base, 'Windows');
const hostsDir = path.join(sysRoot, 'System32', 'drivers', 'etc');
const HOSTS_PATH = path.join(hostsDir, 'hosts');
const userData = path.join(base, 'userData');
const appData = path.join(base, 'AppData', 'Roaming');
const programData = path.join(base, 'ProgramData');
const startupUser = path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
for (const d of [hostsDir, userData, startupUser]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(HOSTS_PATH, '127.0.0.1 localhost\r\n');
fs.writeFileSync(path.join(startupUser, 'app.lnk'), 'x');
fs.writeFileSync(path.join(startupUser, 'note.txt'), 'x');
fs.writeFileSync(path.join(startupUser, 'desktop.ini'), 'x');
fs.mkdirSync(path.join(startupUser, 'folder.lnk'));

const envBackup = {};
for (const k of ['SystemRoot', 'APPDATA', 'ProgramData']) envBackup[k] = process.env[k];
process.env.SystemRoot = sysRoot;
process.env.APPDATA = appData;
process.env.ProgramData = programData;

let resolvedElectron;
try { resolvedElectron = require.resolve('electron'); } catch (e) { resolvedElectron = null; }
const prevElectron = resolvedElectron ? require.cache[resolvedElectron] : null;
if (resolvedElectron) {
  require.cache[resolvedElectron] = {
    id: resolvedElectron, filename: resolvedElectron, loaded: true,
    exports: { app: { getPath: (name) => (name === 'userData' ? userData : base) } },
  };
}

const state = {
  admin: true,
  dangerous: true,
  store: {},
  storeSets: [],
  spawns: [],
  runCmdCalls: [],
  psCalls: [],
  psSoftCalls: [],
  psImpl: async () => ({ stdout: '' }),
  psSoftImpl: async () => ({ code: 0, failed: false, stdout: '', stderr: '' }),
  runCmdImpl: async () => ({ code: 0, stdout: '' }),
  pathExistsImpl: async (p) => fs.existsSync(p),
};
const handlers = new Map();
const register = require('../ipc/sys-info');
const inst = register({
  handle: (ch, fn) => { handlers.set(ch, fn); },
  runCmd: (cmd, args, opts) => { state.runCmdCalls.push({ cmd, args, opts }); return state.runCmdImpl(cmd, args, opts); },
  ps: (script, timeout) => { state.psCalls.push({ script, timeout }); return state.psImpl(script, timeout); },
  psSoft: (script, timeout) => { state.psSoftCalls.push({ script, timeout }); return state.psSoftImpl(script, timeout); },
  psSingleQuote: (s) => "'" + String(s).replace(/'/g, "''") + "'",
  fmtErr: (e) => (e && e.message) ? e.message : String(e),
  spawnDetached: (cmd, args) => { state.spawns.push({ cmd, args }); },
  pathExists: (p) => state.pathExistsImpl(p),
  isRunningAsAdmin: async () => state.admin,
  storeGet: (k) => state.store[k],
  storeSet: (k, v) => { state.store[k] = v; state.storeSets.push({ k, v }); },
  dangerousEnabled: () => state.dangerous,
  dangerousDenied: () => '危险功能已关闭：system-power',
  DANGEROUS_POWER_ACTIONS: ['hibernate', 'restart', 'shutdown'],
});
const call = (ch, ...args) => handlers.get(ch)({}, ...args);
const psSoftOk = (stdout) => ({ code: 0, failed: false, stdout: stdout == null ? '' : stdout, stderr: '' });
const psSoftFail = (stdout, stderr, code) => ({ code: code == null ? 1 : code, failed: true, stdout: stdout || '', stderr: stderr || '' });
const driveRoot = path.parse(sysRoot).root;
const resetCalls = () => { state.spawns.length = 0; state.runCmdCalls.length = 0; state.psCalls.length = 0; state.psSoftCalls.length = 0; };
const origFsp = { copyFile: fsp.copyFile, rename: fsp.rename };
const withFsp = async (patch, fn) => {
  const originals = {};
  for (const k of Object.keys(patch)) {
    originals[k] = fsp[k];
    fsp[k] = patch[k];
  }
  try { return await fn(); }
  finally { for (const k of Object.keys(patch)) fsp[k] = originals[k]; }
};

t('SYSI1 DISK_HEALTH：单盘解析、空串归一 null、缓存与失败降级', async () => {
  resetCalls();
  state.admin = true;
  state.psImpl = async () => ({
    stdout: JSON.stringify({
      model: 'NVMe A', mediaType: 'SSD', busType: 'NVMe', size: 512,
      healthStatus: 'Healthy', operationalStatus: 'OK', temperature: 35,
      powerOnHours: 100, wear: 0, readErrors: 0, writeErrors: 0, startStop: 5,
    }),
  });
  const r1 = await call(CH.SYS.DISK_HEALTH, false);
  assert.strictEqual(state.psCalls.length, 1);
  assert.strictEqual(state.psCalls[0].timeout, 40000);
  assert.ok(state.psCalls[0].script.includes('Get-PhysicalDisk'));
  assert.strictEqual(r1.disks.length, 1);
  assert.strictEqual(r1.disks[0].model, 'NVMe A');
  assert.strictEqual(r1.disks[0].wear, 0);
  assert.strictEqual(r1.disks[0].hasSmart, true);
  assert.deepStrictEqual(r1.disks[0].missingFields, []);
  assert.ok(r1.disks[0].estimate.text.includes('全新状态'));
  assert.strictEqual(r1.isAdmin, true);
  const cached = await call(CH.SYS.DISK_HEALTH, false);
  assert.strictEqual(state.psCalls.length, 1);
  assert.strictEqual(cached, r1);

  state.admin = false;
  state.psImpl = async () => ({
    stdout: JSON.stringify([{ model: '', mediaType: 'HDD', busType: '', size: null, healthStatus: 'Unknown', operationalStatus: '', temperature: null, powerOnHours: null, wear: null, readErrors: null, writeErrors: null, startStop: null }]),
  });
  const r2 = await call(CH.SYS.DISK_HEALTH, true);
  assert.strictEqual(state.psCalls.length, 2);
  assert.strictEqual(r2.disks.length, 1);
  assert.strictEqual(r2.disks[0].model, null);
  assert.strictEqual(r2.disks[0].busType, null);
  assert.strictEqual(r2.disks[0].hasSmart, false);
  assert.ok(r2.limitations.some((x) => x.includes('不是管理员')));
  assert.ok(r2.limitations.some((x) => x.includes('读不到 SMART 明细')));

  state.psImpl = async () => { throw new Error('ps boom'); };
  const r3 = await call(CH.SYS.DISK_HEALTH, true);
  assert.strictEqual(r3.disks.length, 0);
  assert.ok(r3.limitations.some((x) => x.includes('采集过程出错：ps boom')));
});

t('SYSI2 HW_INFO：多 CPU 合并、日期归一、温度/网卡过滤、缓存与解析失败', async () => {
  resetCalls();
  const hwPayload = {
    cpu: JSON.stringify([
      { Name: 'CPU1', NumberOfCores: 4, NumberOfLogicalProcessors: 8 },
      { Name: 'CPU2', NumberOfCores: 6, NumberOfLogicalProcessors: 12 },
    ]),
    board: JSON.stringify({ Manufacturer: 'BoardCo', Product: 'X' }),
    bios: JSON.stringify({ Manufacturer: 'BIOSCo' }),
    gpu: JSON.stringify({ Name: 'GPU1' }),
    disks: JSON.stringify([{ Model: 'Disk1' }]),
    os: JSON.stringify({ Caption: 'Win', LastBootUpTime: '/Date(1700000000000)/', InstallDate: '2025-01-02T03:04:05.000Z' }),
    nic: JSON.stringify([{ Name: 'Eth', MACAddress: 'AA' }, { Name: '' }, { MACAddress: 'BB' }]),
    battery: JSON.stringify({ EstimatedChargeRemaining: 80 }),
    temps: JSON.stringify([{ InstanceName: 'Thermal', CurrentTemperature: 3082 }, { InstanceName: 'Bad', CurrentTemperature: 0 }]),
  };
  state.psImpl = async (script) => {
    if (script.includes('Win32_LogicalDisk')) {
      return { stdout: JSON.stringify([{ DeviceID: 'C:', VolumeName: '', DriveType: 3, Size: '1000', FreeSpace: '400' }]) };
    }
    return { stdout: JSON.stringify(hwPayload) };
  };
  const r1 = await call(CH.SYS.HW_INFO, false);
  assert.strictEqual(state.psCalls.length, 2);
  assert.strictEqual(r1.cpu.Name, 'CPU1 / CPU2');
  assert.strictEqual(r1.cpu.NumberOfCores, 10);
  assert.strictEqual(r1.cpu.NumberOfLogicalProcessors, 20);
  assert.strictEqual(r1.board.Manufacturer, 'BoardCo');
  assert.strictEqual(r1.gpu.length, 1);
  assert.strictEqual(r1.disks.length, 1);
  assert.strictEqual(r1.os.LastBootUpTime, 1700000000000);
  assert.strictEqual(r1.os.InstallDate, new Date('2025-01-02T03:04:05.000Z').getTime());
  assert.strictEqual(r1.nic.length, 1);
  assert.strictEqual(r1.battery.EstimatedChargeRemaining, 80);
  assert.strictEqual(r1.temps.length, 1);
  assert.strictEqual(r1.temps[0].celsius, 35.1);
  assert.deepStrictEqual(r1.partitions[0], { drive: 'C:', label: '', type: 3, size: 1000, free: 400 });
  assert.strictEqual(typeof r1.memTotal, 'number');
  assert.strictEqual(typeof r1.host, 'string');
  assert.ok(r1.arch);
  assert.ok(r1.uptimeS >= 0);
  const cached = await call(CH.SYS.HW_INFO, false);
  assert.strictEqual(state.psCalls.length, 2);
  assert.strictEqual(cached, r1);

  state.psImpl = async (script) => (script.includes('Win32_LogicalDisk') ? { stdout: '[]' } : { stdout: 'not json' });
  await assert.rejects(call(CH.SYS.HW_INFO, true), /解析硬件信息失败/);
  state.psImpl = async (script) => (script.includes('Win32_LogicalDisk') ? { stdout: '[]' } : { stdout: '   ', stderr: '' });
  await assert.rejects(call(CH.SYS.HW_INFO, true), /硬件信息查询失败/);
  state.psImpl = async (script) => (script.includes('Win32_LogicalDisk') ? { stdout: '[]' } : { stdout: 'not json' });
  const rSingle = await call(CH.SYS.HW_INFO, true).catch((e) => e);
  assert.ok(rSingle instanceof Error);
  state.psImpl = async (script) => (script.includes('Win32_LogicalDisk')
    ? { stdout: '{bad' }
    : { stdout: JSON.stringify({ cpu: JSON.stringify({ Name: 'SoloCore', NumberOfCores: 2, NumberOfLogicalProcessors: 4 }) }) });
  const r2 = await call(CH.SYS.HW_INFO, true);
  assert.deepStrictEqual(r2.partitions, []);
  assert.strictEqual(r2.cpu.Name, 'SoloCore');
});

t('SYSI3 POWER：高危电源门禁、锁屏睡眠与未知操作', async () => {
  resetCalls();
  state.dangerous = false;
  await assert.rejects(call(CH.SYS.POWER, 'restart'), /危险功能已关闭：system-power/);
  await assert.rejects(call(CH.SYS.POWER, 'shutdown'), /危险功能已关闭：system-power/);
  await assert.rejects(call(CH.SYS.POWER, 'hibernate'), /危险功能已关闭：system-power/);
  assert.strictEqual(state.spawns.length, 0);
  assert.strictEqual(await call(CH.SYS.POWER, 'lock'), true);
  assert.deepStrictEqual(state.runCmdCalls[0].args, ['user32.dll,LockWorkStation']);
  assert.strictEqual(await call(CH.SYS.POWER, 'sleep'), true);
  assert.deepStrictEqual(state.runCmdCalls[1].args, ['powrprof.dll,SetSuspendState', '0,1,0']);
  state.dangerous = true;
  assert.strictEqual(await call(CH.SYS.POWER, 'hibernate'), true);
  assert.deepStrictEqual(state.spawns[0], { cmd: 'shutdown', args: ['/h'] });
  assert.strictEqual(await call(CH.SYS.POWER, 'restart'), true);
  assert.deepStrictEqual(state.spawns[1], { cmd: 'shutdown', args: ['/r', '/t', '0'] });
  assert.strictEqual(await call(CH.SYS.POWER, 'shutdown'), true);
  assert.deepStrictEqual(state.spawns[2], { cmd: 'shutdown', args: ['/s', '/t', '0'] });
  await assert.rejects(call(CH.SYS.POWER, 'drain'), /未知操作/);
});

t('SYSI4 RESTORE_LIST/STORAGE：缓存、中文/英文解析、失败与空结果文案', async () => {
  resetCalls();
  let listMode = 'ok';
  let storageMode = 'ok';
  state.psSoftImpl = async (script) => {
    if (script.includes('Get-ComputerRestorePoint')) {
      if (listMode === 'failed') return psSoftFail('', 'denied');
      if (listMode === 'bad') return psSoftOk('not json');
      return psSoftOk(JSON.stringify([
        { SequenceNumber: 1, Description: 'old', CreationTime: '20260101000000.000000-000', EventType: 100 },
        { SequenceNumber: 2, Description: 'new', CreationTime: '20261114120000.000000-000', EventType: 101 },
      ]));
    }
    if (script.includes('vssadmin list shadowstorage')) {
      if (storageMode === 'failed') return psSoftFail('', 'need admin');
      if (storageMode === 'empty') return psSoftOk('banner line1\r\nbanner line2');
      if (storageMode === 'blank') return psSoftOk('   ');
      return psSoftOk('已用卷影副本存储空间: 1.00 GB (10%)\r\n最大卷影副本存储空间: 10.00 GB (100%)');
    }
    return psSoftOk('');
  };
  const r1 = await call(CH.SYS.RESTORE_LIST, null);
  assert.strictEqual(r1.points.length, 2);
  assert.strictEqual(r1.points[0].description, 'new');
  assert.strictEqual(r1.systemDrive, driveRoot);
  assert.strictEqual(r1.rstrui, path.join(sysRoot, 'System32', 'rstrui.exe'));
  assert.strictEqual(r1.note, '');
  const calls1 = state.psSoftCalls.length;
  const cached = await call(CH.SYS.RESTORE_LIST, {});
  assert.strictEqual(cached, r1);
  assert.strictEqual(state.psSoftCalls.length, calls1);
  listMode = 'failed';
  const r2 = await call(CH.SYS.RESTORE_LIST, { force: true });
  assert.deepStrictEqual(r2.points, []);
  assert.ok(r2.note.includes('读取失败'));
  listMode = 'bad';
  const r3 = await call(CH.SYS.RESTORE_LIST, { force: true });
  assert.deepStrictEqual(r3.points, []);
  listMode = 'ok';

  const s1 = await call(CH.SYS.RESTORE_STORAGE, { force: true });
  assert.deepStrictEqual(s1.storage, { used: 1073741824, max: 10737418240, pct: 10 });
  assert.strictEqual(s1.note, '');
  const calls2 = state.psSoftCalls.length;
  assert.strictEqual(await call(CH.SYS.RESTORE_STORAGE, null), s1);
  assert.strictEqual(state.psSoftCalls.length, calls2);
  storageMode = 'failed';
  const s2 = await call(CH.SYS.RESTORE_STORAGE, { force: true });
  assert.strictEqual(s2.storage, null);
  assert.strictEqual(s2.note, '需要管理员权限');
  storageMode = 'empty';
  const s3 = await call(CH.SYS.RESTORE_STORAGE, { force: true });
  assert.strictEqual(s3.storage, null);
  assert.strictEqual(s3.note, 'banner line1 banner line2');
  storageMode = 'blank';
  const s4 = await call(CH.SYS.RESTORE_STORAGE, { force: true });
  assert.ok(s4.note.includes('vssadmin 没有输出可解析的存储信息'));
});

t('SYSI5 RESTORE_CREATE/ENABLE/DELETE：描述净化、单引号与删除模式 fail-closed', async () => {
  resetCalls();
  let mode = 'ok';
  state.psSoftImpl = async () => (mode === 'ok' ? psSoftOk('') : psSoftFail('', 'denied', 1));
  const long = 'A'.repeat(130);
  assert.strictEqual(await call(CH.SYS.RESTORE_CREATE, long), true);
  const createCall = state.psSoftCalls[0];
  assert.strictEqual(createCall.timeout, 180000);
  assert.ok(createCall.script.includes("Checkpoint-Computer -Description '" + 'A'.repeat(100) + "' -RestorePointType MODIFY_SETTINGS -ErrorAction Stop"));
  assert.strictEqual(await call(CH.SYS.RESTORE_CREATE, 'first\r\nsecond'), true);
  assert.ok(state.psSoftCalls[1].script.includes("'first second'"));
  assert.strictEqual(await call(CH.SYS.RESTORE_CREATE, '   '), true);
  assert.ok(state.psSoftCalls[2].script.includes("'核核工具箱手动还原点'"));
  mode = 'fail';
  await assert.rejects(call(CH.SYS.RESTORE_CREATE, 'x'), /创建还原点失败/);

  mode = 'ok';
  assert.strictEqual(await call(CH.SYS.RESTORE_ENABLE), true);
  const enableCall = state.psSoftCalls[state.psSoftCalls.length - 1];
  assert.strictEqual(enableCall.timeout, 60000);
  assert.ok(enableCall.script.includes("Enable-ComputerRestore -Drive '" + driveRoot + "' -ErrorAction Stop"));
  mode = 'fail';
  await assert.rejects(call(CH.SYS.RESTORE_ENABLE), /启用系统保护失败/);

  mode = 'ok';
  assert.strictEqual(await call(CH.SYS.RESTORE_DELETE, 'oldest'), true);
  const delOld = state.psSoftCalls[state.psSoftCalls.length - 1];
  assert.strictEqual(delOld.timeout, 120000);
  assert.ok(delOld.script.includes('vssadmin delete shadows /for=' + driveRoot + ' /oldest /quiet'));
  assert.strictEqual(await call(CH.SYS.RESTORE_DELETE, 'all'), true);
  assert.ok(state.psSoftCalls[state.psSoftCalls.length - 1].script.includes('vssadmin delete shadows /for=' + driveRoot + ' /all /quiet'));
  const before = state.psSoftCalls.length;
  for (const bad of [undefined, '', 'old', 'ALL', 'all-delete']) {
    await assert.rejects(call(CH.SYS.RESTORE_DELETE, bad), /删除模式无效.*已拒绝操作/);
  }
  assert.strictEqual(state.psSoftCalls.length, before);
  mode = 'fail';
  await assert.rejects(call(CH.SYS.RESTORE_DELETE, 'all'), /删除还原点失败：需要以管理员身份运行/);
});

t('SYSI6 RECYCLE_EMPTY：空回收站视为成功、其它失败保留原因', async () => {
  resetCalls();
  let result = psSoftOk('');
  state.psSoftImpl = async () => result;
  assert.strictEqual(await call(CH.SYS.RECYCLE_EMPTY), true);
  result = psSoftFail('', 'The Recycle Bin is empty.');
  assert.strictEqual(await call(CH.SYS.RECYCLE_EMPTY), true);
  result = psSoftFail('', '回收站为空');
  assert.strictEqual(await call(CH.SYS.RECYCLE_EMPTY), true);
  result = psSoftFail('', 'line1\r\nline2\r\nAccess denied');
  await assert.rejects(call(CH.SYS.RECYCLE_EMPTY), (e) => /清空回收站失败：/.test(e.message) && /Access denied/.test(e.message) && /line2/.test(e.message));
  result = psSoftFail('', '', 1);
  await assert.rejects(call(CH.SYS.RECYCLE_EMPTY), /清空回收站失败：系统没有返回原因/);
});

t('SYSI7 AUTOSTART 列表/来源汇总/已禁用列表：注册表解析、启动目录、任务服务归一与缓存', async () => {
  resetCalls();
  state.store = {};
  state.storeSets.length = 0;
  state.runCmdImpl = async (cmd, args) => {
    if (args[1].startsWith('HKCU')) {
      return { stdout: 'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Run\r\n    App1    REG_SZ    C:\\app1.exe\r\n    App2    REG_EXPAND_SZ    "C:\\app2.exe" --x\r\n' };
    }
    if (args[1].startsWith('HKLM')) throw new Error('hklm denied');
    return { stdout: '' };
  };
  const list = await call(CH.AUTOSTART.LIST);
  assert.strictEqual(list.length, 2);
  assert.deepStrictEqual(list[0], {
    hive: 'HKCU', key: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run',
    label: '当前用户', name: 'App1', type: 'REG_SZ', cmd: 'C:\\app1.exe',
  });
  assert.strictEqual(list[1].type, 'REG_EXPAND_SZ');
  assert.strictEqual(list[1].cmd, '"C:\\app2.exe" --x');

  state.runCmdImpl = async (cmd, args) => {
    if (args[1].startsWith('HKCU')) return { stdout: '    RunApp    REG_SZ    C:\\run.exe\r\n' };
    return { stdout: '    MachineApp    REG_SZ    C:\\machine.exe\r\n' };
  };
  let inventoryMode = 'ok';
  state.psSoftImpl = async (script) => {
    if (script.includes('Get-ScheduledTask')) {
      if (inventoryMode === 'bad') return psSoftOk('not json');
      return psSoftOk(JSON.stringify([
        { TaskName: 'TaskB', TaskPath: '\\Custom\\', State: 'Ready' },
        { TaskName: 'Sys', TaskPath: '\\Microsoft\\Windows\\Foo', State: 'Ready' },
        { TaskName: 'TaskA', TaskPath: '\\Alpha\\', State: 'Ready' },
      ]));
    }
    if (script.includes('Win32_Service')) {
      if (inventoryMode === 'bad') return psSoftOk('{bad');
      return psSoftOk(JSON.stringify([
        { Name: 'SvcB', DisplayName: 'Bravo', StartMode: 'Auto', State: 'Running' },
        { Name: 'SvcM', DisplayName: 'Manual', StartMode: 'Manual', State: 'Stopped' },
        { Name: 'SvcA', DisplayName: 'Alpha', State: 'Running' },
      ]));
    }
    return psSoftOk('');
  };
  const inv = await call(CH.AUTOSTART.INVENTORY);
  assert.strictEqual(inv.run.length, 2);
  assert.strictEqual(inv.startupDirs.length, 2);
  assert.strictEqual(inv.startupDirs[0].label, '当前用户启动文件夹');
  assert.strictEqual(inv.startupDirs[0].dir, startupUser);
  assert.strictEqual(inv.startupDirs[0].exists, true);
  assert.deepStrictEqual(inv.startupDirs[0].items.map((x) => x.name), ['app.lnk']);
  assert.strictEqual(inv.startupDirs[1].exists, false);
  assert.deepStrictEqual(inv.startupDirs[1].items, []);
  assert.deepStrictEqual(inv.tasks.map((x) => x.name), ['TaskA', 'TaskB']);
  assert.deepStrictEqual(inv.services.map((x) => x.name), ['SvcA', 'SvcB']);
  assert.strictEqual(inv.panels.tasks, path.join(sysRoot, 'System32', 'taskschd.msc'));
  assert.strictEqual(inv.panels.services, path.join(sysRoot, 'System32', 'services.msc'));
  const calls = state.psSoftCalls.length;
  const cached = await call(CH.AUTOSTART.INVENTORY, {});
  assert.strictEqual(state.psSoftCalls.length, calls);
  assert.strictEqual(cached, inv);
  inventoryMode = 'bad';
  const invBad = await call(CH.AUTOSTART.INVENTORY, { force: true });
  assert.deepStrictEqual(invBad.tasks, []);
  assert.deepStrictEqual(invBad.services, []);
  assert.strictEqual(state.store.autostartBackup, undefined);
  assert.deepStrictEqual(await call(CH.AUTOSTART.DISABLED_LIST), []);
  state.store.autostartBackup = { broken: true };
  assert.deepStrictEqual(await call(CH.AUTOSTART.DISABLED_LIST), []);
});

t('SYSI8 AUTOSTART DELETE/ENABLE：白名单校验、备份登记与失败回滚、类型前缀', async () => {
  resetCalls();
  state.store = {};
  state.storeSets.length = 0;
  const item = {
    hive: 'HKCU', key: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run',
    name: 'App1', type: 'reg_sz', cmd: 'C:\\app1.exe',
  };
  await assert.rejects(call(CH.AUTOSTART.DELETE, { key: 'HKCU\\Software\\Bad', name: 'x' }, true), /无效的自启项：注册表键不在 Run 白名单内/);
  await assert.rejects(call(CH.AUTOSTART.DELETE, { key: item.key, name: '   ' }, true), /无效的自启项：缺少名称/);

  state.runCmdImpl = async () => ({ stdout: '' });
  assert.strictEqual(await call(CH.AUTOSTART.DELETE, item, true), true);
  assert.deepStrictEqual(state.runCmdCalls[0].args, ['delete', item.key, '/v', 'App1', '/f']);
  assert.strictEqual(state.storeSets.length, 0);

  state.store.autostartBackup = [{ hive: 'HKLM', key: 'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', name: 'Other', type: 'REG_SZ', cmd: 'x' }];
  assert.strictEqual(await call(CH.AUTOSTART.DELETE, item, false), true);
  assert.strictEqual(state.store.autostartBackup.length, 2);
  assert.strictEqual(state.storeSets.length, 1);
  const setAfterFirst = state.storeSets.length;
  assert.strictEqual(await call(CH.AUTOSTART.DELETE, item, false), true);
  assert.strictEqual(state.store.autostartBackup.length, 2);
  assert.strictEqual(state.storeSets.length, setAfterFirst);

  state.store.autostartBackup = null;
  state.runCmdImpl = async () => { throw new Error('reg denied'); };
  await assert.rejects(call(CH.AUTOSTART.DELETE, item, false), /reg denied/);
  assert.deepStrictEqual(state.store.autostartBackup, []);
  assert.strictEqual(state.storeSets[state.storeSets.length - 1].v.length, 0);

  state.runCmdImpl = async () => ({ stdout: '' });
  state.store.autostartBackup = [
    { hive: 'HKCU', key: item.key, name: 'App1', type: 'REG_SZ', cmd: 'old' },
    { hive: 'HKLM', key: 'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', name: 'Keep', type: 'REG_SZ', cmd: 'keep' },
  ];
  assert.strictEqual(await call(CH.AUTOSTART.ENABLE, item), true);
  const enableCall = state.runCmdCalls[state.runCmdCalls.length - 1];
  assert.deepStrictEqual(enableCall.args, ['add', item.key, '/v', 'App1', '/t', 'REG_SZ', '/d', 'C:\\app1.exe', '/f']);
  assert.deepStrictEqual(state.store.autostartBackup.map((x) => x.name), ['Keep']);
  assert.strictEqual(await call(CH.AUTOSTART.ENABLE, Object.assign({}, item, { type: 'expand_sz' })), true);
  const enableCall2 = state.runCmdCalls[state.runCmdCalls.length - 1];
  assert.strictEqual(enableCall2.args[5], 'REG_EXPAND_SZ');
});

t('SYSI9 HOSTS 读取/备份/写入：自动备份、原子替换、回滚与错误分支', async () => {
  resetCalls();
  const read = await call(CH.HOSTS.READ);
  assert.strictEqual(read.path, HOSTS_PATH);
  assert.strictEqual(read.content, '127.0.0.1 localhost\r\n');

  const bak = await call(CH.HOSTS.BACKUP);
  assert.ok(/^hosts-.*\.bak$/.test(bak.name));
  const backupDir = path.join(userData, 'hosts-backup');
  const backups1 = await call(CH.HOSTS.BACKUPS);
  assert.strictEqual(backups1.length, 1);
  assert.strictEqual(backups1[0], path.join(backupDir, bak.name));
  assert.strictEqual(await fsp.readFile(backups1[0], 'utf8'), '127.0.0.1 localhost\r\n');

  await assert.rejects(call(CH.HOSTS.WRITE, 123), /hosts 内容必须是文本/);
  state.runCmdImpl = async () => ({ stdout: '' });
  assert.strictEqual(await call(CH.HOSTS.WRITE, '127.0.0.1 localhost\r\n10.0.0.1 new\r\n'), true);
  assert.strictEqual(await fsp.readFile(HOSTS_PATH, 'utf8'), '127.0.0.1 localhost\r\n10.0.0.1 new\r\n');
  assert.strictEqual(fs.existsSync(HOSTS_PATH + '.hehe.tmp'), false);
  assert.deepStrictEqual(state.runCmdCalls[0], { cmd: 'ipconfig', args: ['/flushdns'], opts: { timeout: 10000 } });
  const backups2 = await call(CH.HOSTS.BACKUPS);
  assert.strictEqual(backups2.length, 2);
  assert.notStrictEqual(backups2[0], backups1[0]);

  await withFsp({
    copyFile: async () => { throw new Error('copy denied'); },
  }, async () => {
    await assert.rejects(call(CH.HOSTS.WRITE, 'changed'), /备份当前 hosts 失败，已中止写入（避免无法恢复）：copy denied/);
  });
  assert.strictEqual(await fsp.readFile(HOSTS_PATH, 'utf8'), '127.0.0.1 localhost\r\n10.0.0.1 new\r\n');
  await withFsp({
    writeFile: async () => { throw new Error('disk full'); },
  }, async () => {
    await assert.rejects(call(CH.HOSTS.WRITE, 'changed'), /写入临时文件失败，原 hosts 未被改动：disk full/);
  });
  assert.strictEqual(fs.existsSync(HOSTS_PATH + '.hehe.tmp'), false);

  let renameCount = 0;
  await withFsp({
    rename: async (from, to) => {
      if (String(from).endsWith('.hehe.tmp') && to === HOSTS_PATH) {
        renameCount++;
        if (renameCount === 1) throw new Error('EPERM replace');
      }
      return origFsp.rename(from, to);
    },
  }, async () => {
    assert.strictEqual(await call(CH.HOSTS.WRITE, '127.0.0.1 localhost\r\n10.0.0.2 fallback\r\n'), true);
  });
  assert.strictEqual(renameCount, 2);
  assert.strictEqual(await fsp.readFile(HOSTS_PATH, 'utf8'), '127.0.0.1 localhost\r\n10.0.0.2 fallback\r\n');
  assert.strictEqual(fs.existsSync(HOSTS_PATH + '.hehe.tmp'), false);

  await withFsp({
    rename: async (from, to) => {
      if (String(from).endsWith('.hehe.tmp') && to === HOSTS_PATH) throw new Error('locked');
      return origFsp.rename(from, to);
    },
  }, async () => {
    await assert.rejects(call(CH.HOSTS.WRITE, '127.0.0.1 localhost\r\n10.0.0.3 recovered\r\n'), /替换 hosts 失败：locked（原 hosts 已从临时文件恢复，已保留备份）/);
  });
  assert.strictEqual(await fsp.readFile(HOSTS_PATH, 'utf8'), '127.0.0.1 localhost\r\n10.0.0.3 recovered\r\n');
  assert.strictEqual(fs.existsSync(HOSTS_PATH + '.hehe.tmp'), false);

  const tmpPath = HOSTS_PATH + '.hehe.tmp';
  await withFsp({
    rename: async (from, to) => {
      if (String(from).endsWith('.hehe.tmp') && to === HOSTS_PATH) throw new Error('locked2');
      return origFsp.rename(from, to);
    },
    copyFile: async (from, to) => {
      if (from === tmpPath) throw new Error('copy back denied');
      return origFsp.copyFile(from, to);
    },
  }, async () => {
    await assert.rejects(call(CH.HOSTS.WRITE, '127.0.0.1 localhost\r\n10.0.0.4 stuck\r\n'), /替换 hosts 失败且无法恢复：locked2/);
  });
  assert.strictEqual(fs.existsSync(tmpPath), true);
  assert.strictEqual(fs.existsSync(HOSTS_PATH), false);
  await fsp.writeFile(HOSTS_PATH, '127.0.0.1 localhost\r\n10.0.0.3 recovered\r\n', 'utf8');
  await fsp.rm(tmpPath, { force: true });
  assert.strictEqual(await fsp.readFile(HOSTS_PATH, 'utf8'), '127.0.0.1 localhost\r\n10.0.0.3 recovered\r\n');
});

t('SYSI10 HOSTS 还原与预热：路径校验、预还原备份、原子替换与 warm', async () => {
  resetCalls();
  state.runCmdImpl = async () => ({ stdout: '' });
  const backupDir = path.join(userData, 'hosts-backup');
  const invalid1 = path.join(base, 'outside.bak');
  await assert.rejects(call(CH.HOSTS.RESTORE, invalid1), /备份文件无效：只能还原本机生成的 hosts 备份/);
  const wrongExt = path.join(backupDir, 'not-bak.txt');
  fs.writeFileSync(wrongExt, 'x');
  await assert.rejects(call(CH.HOSTS.RESTORE, wrongExt), /备份文件无效：只能还原本机生成的 hosts 备份/);
  await assert.rejects(call(CH.HOSTS.RESTORE, path.join(backupDir, 'missing.bak')), /备份文件不存在：missing\.bak/);
  const dirBak = path.join(backupDir, 'dir.bak');
  fs.mkdirSync(dirBak);
  await assert.rejects(call(CH.HOSTS.RESTORE, dirBak), /备份文件无效：不是普通文件/);

  const original = '127.0.0.1 localhost\r\n10.9.9.9 desired\r\n';
  const goodBak = path.join(backupDir, 'chosen.bak');
  await fsp.writeFile(goodBak, original, 'utf8');
  await fsp.writeFile(HOSTS_PATH, '127.0.0.1 localhost\r\n10.9.9.9 current\r\n', 'utf8');
  state.runCmdImpl = async () => { throw new Error('flush failed but ignored'); };
  assert.strictEqual(await call(CH.HOSTS.RESTORE, goodBak), true);
  assert.strictEqual(await fsp.readFile(HOSTS_PATH, 'utf8'), original);
  assert.strictEqual(fs.existsSync(HOSTS_PATH + '.hehe.restore.tmp'), false);
  const filesAfter = await fsp.readdir(backupDir);
  assert.ok(filesAfter.some((n) => n.startsWith('hosts-prerestore-') && n.endsWith('.bak')));
  assert.ok(state.runCmdCalls.some((c) => c.cmd === 'ipconfig' && c.args[0] === '/flushdns'));

  const before = await fsp.readFile(HOSTS_PATH, 'utf8');
  await withFsp({
    copyFile: async (from, to) => {
      if (String(to).includes('hosts-prerestore-')) throw new Error('prerestore denied');
      return origFsp.copyFile(from, to);
    },
  }, async () => {
    await assert.rejects(call(CH.HOSTS.RESTORE, goodBak), /备份当前 hosts 失败，已中止还原（避免无法退回）：prerestore denied/);
  });
  assert.strictEqual(await fsp.readFile(HOSTS_PATH, 'utf8'), before);

  await withFsp({
    copyFile: async (from, to) => {
      if (String(to).endsWith('.hehe.restore.tmp')) throw new Error('stage denied');
      return origFsp.copyFile(from, to);
    },
  }, async () => {
    await assert.rejects(call(CH.HOSTS.RESTORE, goodBak), /还原 hosts 失败，原 hosts 未被改动：stage denied/);
  });
  assert.strictEqual(await fsp.readFile(HOSTS_PATH, 'utf8'), before);
  assert.strictEqual(fs.existsSync(HOSTS_PATH + '.hehe.restore.tmp'), false);

  let count = 0;
  await withFsp({
    rename: async (from, to) => {
      if (String(from).endsWith('.hehe.restore.tmp') && to === HOSTS_PATH) {
        count++;
        if (count === 1) throw new Error('replace denied');
      }
      return origFsp.rename(from, to);
    },
  }, async () => {
    assert.strictEqual(await call(CH.HOSTS.RESTORE, goodBak), true);
  });
  assert.strictEqual(count, 2);
  assert.strictEqual(await fsp.readFile(HOSTS_PATH, 'utf8'), original);

  await withFsp({
    rename: async (from, to) => {
      if (String(from).endsWith('.hehe.restore.tmp') && to === HOSTS_PATH) throw new Error('replace denied2');
      return origFsp.rename(from, to);
    },
  }, async () => {
    await assert.rejects(call(CH.HOSTS.RESTORE, goodBak), /还原 hosts 失败：replace denied2（原 hosts 已从临时文件恢复，已保留备份）/);
  });
  assert.strictEqual(await fsp.readFile(HOSTS_PATH, 'utf8'), original);

  const tmpPath = HOSTS_PATH + '.hehe.restore.tmp';
  await withFsp({
    rename: async (from, to) => {
      if (String(from).endsWith('.hehe.restore.tmp') && to === HOSTS_PATH) throw new Error('replace denied3');
      return origFsp.rename(from, to);
    },
    copyFile: async (from, to) => {
      if (from === tmpPath) throw new Error('copy denied3');
      return origFsp.copyFile(from, to);
    },
  }, async () => {
    await assert.rejects(call(CH.HOSTS.RESTORE, goodBak), /还原 hosts 失败且无法恢复：replace denied3/);
  });
  assert.strictEqual(fs.existsSync(tmpPath), true);
  await fsp.rm(tmpPath, { force: true });

  assert.ok(inst && typeof inst.warm === 'function');
  await inst.warm();
});

t('SYSI11 收尾清理：恢复环境变量与 electron 缓存并删除临时目录', async () => {
  for (const k of Object.keys(envBackup)) {
    if (envBackup[k] === undefined) delete process.env[k];
    else process.env[k] = envBackup[k];
  }
  if (resolvedElectron) {
    if (prevElectron) require.cache[resolvedElectron] = prevElectron;
    else delete require.cache[resolvedElectron];
  }
  await fsp.rm(base, { recursive: true, force: true });
  assert.strictEqual(fs.existsSync(base), false);
});

done();