'use strict';
/* 第三批拆分后的主进程原子模块行为测试：
 *   - main/system-helpers：跨盘唯一名与临时产物白名单仍按契约工作；
 *   - main/store-runtime：默认值 / 写入 / prefsGet / 只读断言；
 *   - main/danger-gates：高危开关默认关闭、开启后可查、文案双语切换；
 *   - scripts/check-module-boundaries.js：分层与无环门禁当前通过。 */
const { t, done, assert, ROOT } = require('./lib/harness');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const helpers = require('../main/system-helpers');
const { CHANNELS: CH } = require('../lib/channels');

t('system-helpers: isOwnTempName 覆盖本应用产物、拒绝用户文件', () => {
  assert.strictEqual(helpers.isOwnTempName('.hehe-bak-x.txt'), true);
  assert.strictEqual(helpers.isOwnTempName('report.docx'), false);
});

t('store-runtime: 默认值、写入读取、prefsGet 与 diagnostics 正常', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-store-'));
  try {
    const createStoreRuntime = require('../main/store-runtime');
    const rt = createStoreRuntime({
      app: { getPath: () => tmp }, path, send() {}, fmtErr: (e) => String(e && e.message || e), CH,
    });
    assert.strictEqual(rt.diagnostics().loadFailed, false);
    assert.strictEqual(rt.storeGet('settings.prefs', 'DEF'), 'DEF');
    assert.strictEqual(rt.storeSet('settings.prefs', { theme: 'dark' }), true);
    assert.deepStrictEqual(rt.storeGet('settings.prefs', null), { theme: 'dark' });
    rt.assertWritable();
    rt.flushStoreSync();
  } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {} }
});

t('danger-gates: 高危能力默认关闭，SET 开启后 LIST/TOOL_CAPS 同步，文案随语言切换', () => {
  const handlers = {};
  const store = new Map();
  const storeGet = (k, d) => (store.has(k) ? store.get(k) : d);
  const storeSet = (k, v) => { store.set(k, v); return true; };
  let lang = 'zh';
  const createDangerGates = require('../main/danger-gates');
  const gates = createDangerGates({ handle: (ch, fn) => { handlers[ch] = fn; }, CH, storeGet, storeSet, getUiLang: () => lang });
  assert.strictEqual(gates.dangerousEnabled('file-delete'), false);
  handlers[CH.DANGEROUS.SET]({}, 'file-delete', true);
  assert.strictEqual(gates.dangerousEnabled('file-delete'), true);
  assert.ok(handlers[CH.DANGEROUS.LIST]().enabled.includes('file-delete'));
  assert.strictEqual(handlers[CH.DANGEROUS.TOOL_CAPS]()['junk-clean'].enabled, false);
  assert.ok(gates.capText('file-delete').name === '删除文件');
  lang = 'en';
  assert.ok(gates.capText('file-delete').name === 'Delete files');
  assert.ok(gates.dangerousDenied('file-delete').length > 0);
  let threw = false;
  try { handlers[CH.DANGEROUS.SET]({}, 'no-such-cap', true); } catch (e) { threw = true; }
  assert.strictEqual(threw, true);
});

t('模块边界门禁：main/ipc/lib 无越层依赖、无循环依赖', () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'check-module-boundaries.js')], { cwd: ROOT, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, (r.stderr || r.stdout || '').trim());
});
done();
