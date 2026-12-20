'use strict';
/* store 键白名单（lib/store-schema.js）与 main.js 门禁的回归测试。
 *
 * 锁的是三件事：
 *   ① 表里登记的命名空间都能写，主进程专属键一律拒绝；
 *   ② 路径本身的结构（空段、原型污染段、字符集、层数、长度）都被挡；
 *   ③ 渲染层真正在用的键全部能通过 —— 白名单最容易出的错不是漏拦，
 *      而是把自家页面的键拦死（表现为"设置保存不了"）。
 */
const { t, done, assert } = require('./lib/harness');
const S = require('../lib/store-schema');
const { grep } = require('./lib/src-grep');

const code = (fn) => { try { fn(); return ''; } catch (e) { return e.code || 'NO_CODE'; } };

t('登记过的命名空间可写', () => {
  const ok = [
    'settings', 'settings.prefs', 'settings.prefs.theme', 'settings.recPrefs',
    'settings.clipSensitiveTtl', 'settings.chains',
    'favorites', 'recents', 'quicklaunch', 'commands', 'clipHistory', 'notes',
    'autostartBackup', 'toolOrder', 'renameStaged',
    'festival.enabled', 'festival.anniversaries', 'festival.mute',
    'onboard.guide', 'onboard.homeGuide', 'toolParams.hash-tool',
  ];
  for (const k of ok) assert.strictEqual(S.isWritableKey(k), true, k);
  assert.deepStrictEqual(S.writableKeyParts('toolParams.hash-tool'), ['toolParams', 'hash-tool']);
});

t('主进程专属键被拒绝，且带 code', () => {
  for (const k of ['schemaVersion', 'updateCache', 'envInstalled', 'envApplied', 'envVarsBackup',
    'settings.dangerousCaps', 'settings.ffmpegPath', 'settings.ffprobePath']) {
    assert.strictEqual(code(() => S.writableKeyParts(k)), 'STORE_MAIN_OWNED', k);
  }
});

t('未登记的键 fail closed，数组型键不许写子路径', () => {
  assert.strictEqual(code(() => S.writableKeyParts('whatever')), 'STORE_KEY_UNKNOWN');
  assert.strictEqual(code(() => S.writableKeyParts('test:openReqs')), 'STORE_KEY_CHARSET');
  assert.strictEqual(code(() => S.writableKeyParts('favorites.0')), 'STORE_KEY_CHARSET');
  assert.strictEqual(code(() => S.writableKeyParts('favorites.x')), 'STORE_KEY_DEPTH');
  assert.strictEqual(code(() => S.writableKeyParts('toolOrder.text')), 'STORE_KEY_DEPTH');
  assert.strictEqual(code(() => S.writableKeyParts('festival.unknown')), 'STORE_KEY_SUB');
  assert.strictEqual(code(() => S.writableKeyParts('onboard.other')), 'STORE_KEY_SUB');
  assert.strictEqual(code(() => S.writableKeyParts('settings.a.b.c')), 'STORE_KEY_DEPTH');
});

t('路径结构校验：空键、空段、原型污染、字符集、超长', () => {
  assert.strictEqual(code(() => S.writableKeyParts('')), 'STORE_KEY_EMPTY');
  assert.strictEqual(code(() => S.writableKeyParts('settings..x')), 'STORE_KEY_EMPTY_SEGMENT');
  assert.strictEqual(code(() => S.writableKeyParts('settings.__proto__')), 'STORE_KEY_FORBIDDEN');
  assert.strictEqual(code(() => S.writableKeyParts('constructor')), 'STORE_KEY_FORBIDDEN');
  assert.strictEqual(code(() => S.writableKeyParts('settings.1x')), 'STORE_KEY_CHARSET');
  assert.strictEqual(code(() => S.writableKeyParts(42)), 'STORE_KEY_TYPE');
  assert.strictEqual(code(() => S.writableKeyParts('settings.' + 'a'.repeat(200))), 'STORE_KEY_LONG');
  /* 段长上限与总长上限是两道独立闸：短总长 + 长段也要拦住。 */
  assert.strictEqual(code(() => S.writableKeyParts('settings.' + 'a'.repeat(70))), 'STORE_KEY_LONG');
});

t('渲染层真正在用的 store 键全部通过白名单', () => {
  /* 从源码里抽 STORE.SET / STORE.GET 的字面量键 + 已知的拼接式键。
   * 这是"加键忘了登记"的第一道网：漏登记会在测试里直接红，而不是在用户
   * 手上表现成"设置保存失败"。扫描用 git grep（不读文件，理由见
   * scripts/lib/src-grep.js）。 */
  const literals = new Set();
  for (const h of grep("STORE\\.(SET|GET), '[^']+'", ['js', 'lib'])) {
    const k = (h.text.match(/'([^']+)'/) || [])[1];
    if (!k) continue;
    /* 只收完整字面量：'settings.prefs.' + key 这种前缀拼接的尾点要去掉。 */
    literals.add(k.endsWith('.') ? k.slice(0, -1) : k);
  }
  for (const k of ['toolParams.hash-tool', 'toolParams.media-video-press']) literals.add(k);
  assert.ok(literals.size > 5, '抽到的键太少，正则可能失效');
  for (const k of literals) assert.strictEqual(S.isWritableKey(k), true, '渲染层用到的键未登记：' + k);

  /* 常量形式的键（字面量扫描抓不到）：这里是全仓现状清单，
   * 新增命名空间时必须同步加进 lib/store-schema.js 与本清单。 */
  const constants = [
    'festival.enabled', 'festival.anniversaries', 'festival.mute',   // js/holiday-banner.js、js/tools/festival.js
    'onboard.guide', 'onboard.homeGuide',                           // js/onboarding.js、lib/home-guide.js
    'settings.chains',                                               // js/tools/chain.js
    'settings.superDropApps',                                        // lib/super-drop-prefs.js
    'hiddenTools',                                                   // lib/card-menu.js
  ];
  for (const k of constants) assert.strictEqual(S.isWritableKey(k), true, '常量形式的键未登记：' + k);
});

t('main.js 的 store:set 接在白名单 helper 上（行为由 test-security-hardening S7 覆盖）', () => {
  /* 锁的是：store:set 的写入门禁必须落在白名单 helper 上 —— 这里是
   * "所有页面写盘都要过同一道闸"的接线点，被改回内联黑名单就失去保护。
   * 行为层面的验证在 test-security-hardening 的 S7（真跑提取出的 handler）。 */
  assert.strictEqual(grep('StoreSchema\\.writableKeyParts\\(key\\)', ['main/ipc-register.js']).length, 1,
    'store:set 必须调用白名单 helper');
  /* 锁的是：旧的内联黑名单不许复活（复活即 fail open，新键忘了登记就成旁路）。 */
  assert.strictEqual(grep('const MAIN_OWNED = new Set', ['main/ipc-register.js']).length, 0, '旧黑名单应已移除');
});

done();