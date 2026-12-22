'use strict';
/* ipc/context-menu.js 的行为测试：注入 runCmd 桩，覆盖注册表输出解析、
 * 读取失败容错以及启用/禁用时的路径白名单、层级限制与 reg 参数。 */
const assert = require('assert');
const CH = require('../lib/channels').CHANNELS;

let pass = 0, fail = 0;
const ta = async (name, fn) => {
  try { await fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

const handlers = {};
const calls = [];
let runImpl = async () => ({ stdout: '' });

require('../ipc/context-menu')({
  handle: (ch, fn) => { handlers[ch] = fn; },
  runCmd: async (...args) => { calls.push(args); return runImpl(...args); },
});

const SAMPLE = [
  'HKEY_CLASSES_ROOT\\*\\shell',
  '    (Default)    REG_SZ    根默认值应被忽略',
  'HKEY_CLASSES_ROOT\\*\\shell\\App4\\deeper',
  '    (Default)    REG_SZ    should-not-create-item',
  'HKEY_CLASSES_ROOT\\*\\shell\\App1',
  '    (Default)    REG_SZ    App One',
  '    LegacyDisable    REG_SZ    ',
  'HKEY_CLASSES_ROOT\\*\\shell\\App1\\command',
  '    (Default)    REG_SZ    app1.exe "%1"',
  'HKEY_CLASSES_ROOT\\*\\shell\\App2',
  '    Command    REG_SZ    app2.exe %1',
  'HKEY_CLASSES_ROOT\\*\\shell\\App2\\command',
  'HKEY_CLASSES_ROOT\\*\\shell\\App3',
  '    (Default)    REG_SZ    App Three',
  '    Command    REG_SZ    command-before',
  '    普通噪声行',
  '    UnknownValue    REG_SZ    ignored',
  'HKEY_CLASSES_ROOT\\*\\shell\\App3\\command',
  '    (Default)    REG_SZ    command-key-default-wins',
].join('\r\n');

(async () => {
  await ta('CM1 LIST：查询 6 个根键，每个都带 key/label/items，参数含超时与 gbk', async () => {
    calls.length = 0;
    runImpl = async () => ({ stdout: '' });
    const groups = await handlers[CH.CTXMENU.LIST](null);
    assert.strictEqual(groups.length, 6);
    assert.deepStrictEqual(groups.map((g) => g.key), [
      'HKCR\\*\\shell', 'HKCR\\*\\shellex\\ContextMenuHandlers',
      'HKCR\\Directory\\shell', 'HKCR\\Directory\\shellex\\ContextMenuHandlers',
      'HKCR\\Folder\\shell', 'HKCR\\AllFilesystemObjects\\shellex\\ContextMenuHandlers',
    ]);
    assert.strictEqual(calls.length, 6);
    assert.deepStrictEqual(calls[0].slice(0, 2), ['reg', ['query', 'HKCR\\*\\shell', '/s']]);
    assert.deepStrictEqual(calls[0][2], { timeout: 20000, encoding: 'gbk', allowNonZero: true });
  });

  await ta('CM2 注册表行解析：默认显示名、LegacyDisable、command 键默认值、Command 兜底与层级边界', async () => {
    calls.length = 0;
    runImpl = async (cmd, args) => (args[1] === 'HKCR\\*\\shell' ? { stdout: SAMPLE } : { stdout: '' });
    const groups = await handlers[CH.CTXMENU.LIST](null);
    const items = groups[0].items;
    assert.deepStrictEqual(items.map((x) => x.name), ['App1', 'App2', 'App3']);
    assert.strictEqual(items[0].key, 'HKCR\\*\\shell');
    assert.strictEqual(items[0].keyPath, 'HKEY_CLASSES_ROOT\\*\\shell\\App1');
    assert.strictEqual(items[0].display, 'App One');
    assert.strictEqual(items[0].command, 'app1.exe "%1"');
    assert.strictEqual(items[0].disabled, true);
    assert.strictEqual(items[0].hasCommand, true);

    assert.strictEqual(items[1].display, '');
    assert.strictEqual(items[1].command, 'app2.exe %1');
    assert.strictEqual(items[1].disabled, false);
    assert.strictEqual(items[1].hasCommand, true);

    assert.strictEqual(items[2].display, 'App Three');
    assert.strictEqual(items[2].command, 'command-key-default-wins', 'command 子键的默认值应覆盖同名 Command 值');
    assert.strictEqual(items[2].hasCommand, true);
  });

  await ta('CM3 单个根键查询抛错只让该组为空，其它组继续返回', async () => {
    calls.length = 0;
    let n = 0;
    runImpl = async () => {
      n++;
      if (n === 2) throw new Error('reg failed');
      if (n === 1) return { stdout: SAMPLE };
      return { stdout: '' };
    };
    const groups = await handlers[CH.CTXMENU.LIST](null);
    assert.strictEqual(groups.length, 6);
    assert.strictEqual(groups[0].items.length, 3);
    assert.deepStrictEqual(groups[1].items, []);
    assert.deepStrictEqual(groups[5].items, []);
  });

  await ta('CM4 TOGGLE 路径白名单：非法路径、前缀混淆、缺失/非对象 item 全部拒绝', async () => {
    calls.length = 0;
    const cases = [
      null,
      undefined,
      'HKEY_CLASSES_ROOT\\*\\shell\\App',
      {},
      { keyPath: '' },
      { keyPath: 'HKLM\\SOFTWARE\\Run' },
      { keyPath: 'HKEY_CLASSES_ROOT\\*\\shellEvil\\App' },
      { keyPath: 'HKEY_CLASSES_ROOT\\Directory\\shell2\\x' },
    ];
    for (const item of cases) {
      await assert.rejects(() => handlers[CH.CTXMENU.TOGGLE](null, item, true), /非法的注册表路径/);
    }
    assert.strictEqual(calls.length, 0, '被拒绝的请求不应调用 reg');
  });

  await ta('CM5 TOGGLE 层级限制：根下最多两级子键，超过即拒绝；大小写与前缀匹配正确', async () => {
    calls.length = 0;
    runImpl = async () => ({ stdout: '' });
    await assert.rejects(
      () => handlers[CH.CTXMENU.TOGGLE](null, { keyPath: 'hkey_classes_root\\*\\shell\\a\\b\\c' }, true),
      /层级过深/
    );
    await assert.rejects(
      () => handlers[CH.CTXMENU.TOGGLE](null, { keyPath: 'HKEY_CLASSES_ROOT\\*\\shellex\\ContextMenuHandlers\\x\\y\\z' }, false),
      /层级过深/
    );
    assert.strictEqual(calls.length, 0);
    const ok = await handlers[CH.CTXMENU.TOGGLE](null, { keyPath: 'hkey_classes_root\\*\\shell\\a\\b' }, true);
    assert.strictEqual(ok, true);
    assert.strictEqual(calls.length, 1);
    assert.deepStrictEqual(calls[0].slice(0, 2), ['reg', ['add', 'hkey_classes_root\\*\\shell\\a\\b', '/v', 'LegacyDisable', '/t', 'REG_SZ', '/d', '', '/f']]);
    assert.deepStrictEqual(calls[0][2], { timeout: 10000 });
  });

  await ta('CM6 TOGGLE 禁用/启用：disable=true 写 LegacyDisable，false 删除该值；根路径本身也允许', async () => {
    calls.length = 0;
    runImpl = async () => ({ stdout: '' });
    assert.strictEqual(await handlers[CH.CTXMENU.TOGGLE](null, { keyPath: 'HKEY_CLASSES_ROOT\\Directory\\shell' }, true), true);
    assert.deepStrictEqual(calls[0][1], ['add', 'HKEY_CLASSES_ROOT\\Directory\\shell', '/v', 'LegacyDisable', '/t', 'REG_SZ', '/d', '', '/f']);

    assert.strictEqual(await handlers[CH.CTXMENU.TOGGLE](null, { keyPath: 'HKEY_CLASSES_ROOT\\Directory\\shell\\Open' }, false), true);
    assert.deepStrictEqual(calls[1][1], ['delete', 'HKEY_CLASSES_ROOT\\Directory\\shell\\Open', '/v', 'LegacyDisable', '/f']);
    assert.deepStrictEqual(calls[1][2], { timeout: 10000 });
  });

  await ta('CM7 TOGGLE 底层 reg 抛错会原样向外传播', async () => {
    runImpl = async () => { throw new Error('以管理员身份运行'); };
    await assert.rejects(
      () => handlers[CH.CTXMENU.TOGGLE](null, { keyPath: 'HKEY_CLASSES_ROOT\\AllFilesystemObjects\\shellex\\ContextMenuHandlers\\X' }, true),
      /以管理员身份运行/
    );
  });

  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.log('FAIL  套件异常：' + (e && e.message));
  process.exit(1);
});