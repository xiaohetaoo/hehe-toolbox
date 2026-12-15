'use strict';
/* lib/config-bundle.js：构造、校验、预览、加解密。 */
const assert = require('assert');
const CB = require('../lib/config-bundle');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};
const ta = async (name, fn) => {
  try { await fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

const store = () => ({
  settings: {
    theme: 'dark', lang: 'zh',
    prefs: { liteMode: true, recentLimit: 8 },
    dangerousCaps: { 'file-delete': true },
    ffmpegPath: 'C:/ffmpeg.exe',
  },
  favorites: ['json-format', 'hash'],
  recents: ['json-format'],
  quicklaunch: [{ id: 'a' }],
  commands: [{ name: 'cmd' }],
  notes: [{ text: 'note' }],
  autostartBackup: { enabled: true },
  clipHistory: [{ text: 'secret' }],
});

t('CB1 build 默认不带剪贴板，剔除本机信任字段', () => {
  const b = CB.build(store(), { appVersion: '0.12.2' });
  assert.strictEqual(b.format, 'hehe-config');
  assert.strictEqual(b.data.clipHistory, undefined);
  assert.strictEqual(b.data.settings.dangerousCaps, undefined);
  assert.strictEqual(b.data.settings.ffmpegPath, undefined);
  assert.strictEqual(b.data.settings.theme, 'dark');
  assert.strictEqual(b.data.settings.prefs.liteMode, true);
});

t('CB2 includeClipboard 才带剪贴板', () => {
  const b = CB.build(store(), { includeClipboard: true });
  assert.ok(Array.isArray(b.data.clipHistory));
});

t('CB3 validate 接受合法包并过滤未知键', () => {
  const b = CB.build(store());
  b.data.unknownThing = 1;
  const r = CB.validate(b);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.bundle.data.unknownThing, undefined);
  assert.ok(r.bundle.unknown.includes('unknownThing'));
});

t('CB4 validate 拒绝格式/版本/字段类型错误', () => {
  assert.strictEqual(CB.validate(null).error, 'NOT_OBJECT');
  assert.strictEqual(CB.validate({ format: 'x', version: 1, data: {} }).error, 'BAD_FORMAT');
  assert.strictEqual(CB.validate({ format: 'hehe-config', version: 99, data: {} }).error, 'FUTURE_VERSION');
  assert.strictEqual(CB.validate({ format: 'hehe-config', version: 1, data: { favorites: {} } }).error, 'BAD_FIELD');
});

t('CB5 validate 导入时再次剔除本机信任字段（防手改包）', () => {
  const r = CB.validate({
    format: 'hehe-config', version: 1,
    data: { settings: { theme: 'light', dangerousCaps: { x: true }, ffprobePath: 'p' } },
  });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.bundle.data.settings.dangerousCaps, undefined);
  assert.strictEqual(r.bundle.data.settings.ffprobePath, undefined);
});

t('CB6 preview 按固定顺序列出条目数', () => {
  const b = CB.build(store(), { includeClipboard: true });
  const p = CB.preview(CB.validate(b).bundle);
  assert.deepStrictEqual(p.map((x) => x.key).slice(0, 3), ['settings', 'favorites', 'recents']);
  assert.strictEqual(p.find((x) => x.key === 'favorites').count, 2);
});

ta('CB7 加密后再解密得到同一份数据', async () => {
  const b = CB.build(store());
  const env = await CB.encrypt(b, 'correct horse');
  assert.strictEqual(env.format, 'hehe-config-encrypted');
  assert.notStrictEqual(env.ciphertext, JSON.stringify(b));
  const r = await CB.decrypt(env, 'correct horse');
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.bundle.data.favorites, b.data.favorites);
});

ta('CB8 错误口令返回统一错误，不泄漏细节', async () => {
  const b = CB.build(store());
  const env = await CB.encrypt(b, 'correct horse');
  const r = await CB.decrypt(env, 'wrong horse');
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.error, 'BAD_PASSPHRASE_OR_DATA');
});

ta('CB9 弱口令拒绝加密', async () => {
  const b = CB.build(store());
  await assert.rejects(() => CB.encrypt(b, '123'));
});

ta('CB10 open 自动识别明文/密文信封', async () => {
  const b = CB.build(store());
  const env = await CB.encrypt(b, 'long enough');
  const r1 = await CB.open(b, '');
  assert.strictEqual(r1.ok, true);
  const r2 = await CB.open(env, 'long enough');
  assert.strictEqual(r2.ok, true);
  const r3 = await CB.open({ format: 'nope' }, '');
  assert.strictEqual(r3.error, 'BAD_FORMAT');
});

ta('CB11 被篡改的密文不会解出内容', async () => {
  const b = CB.build(store());
  const env = await CB.encrypt(b, 'long enough');
  env.ciphertext = env.ciphertext.slice(0, -4) + 'AAAA';
  const r = await CB.decrypt(env, 'long enough');
  assert.strictEqual(r.ok, false);
});

t('CB12 导入 settings 只覆盖包内键，保留本机信任状态和新键', () => {
  const merged = CB.mergeSettings({
    theme: 'dark', dangerousCaps: { 'file-delete': true }, ffmpegPath: 'C:/ffmpeg.exe',
    newLocalKey: 1,
  }, {
    theme: 'light', lang: 'en', dangerousCaps: { hacked: true }, ffmpegPath: 'D:/evil.exe',
  });
  assert.strictEqual(merged.theme, 'light');
  assert.strictEqual(merged.lang, 'en');
  assert.strictEqual(merged.newLocalKey, 1);
  assert.deepStrictEqual(merged.dangerousCaps, { 'file-delete': true });
  assert.strictEqual(merged.ffmpegPath, 'C:/ffmpeg.exe');
});

console.log('\n' + pass + ' passed, ' + fail + ' failed');
if (fail) process.exitCode = 1;