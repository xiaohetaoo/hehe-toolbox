'use strict';
/* FS.EXISTS 的语义契约（lib/fs-exists.js）。
 *
 * 关键点：只有「路径确实不存在」才返回 false。权限/占用/IO 错误必须抛出，
 * 否则调用方（笔记保存）会把「读不到」当成「不存在」，跳过同名覆盖确认。
 */
const assert = require('assert');
const { t, done } = require('./lib/harness');
const { exists, lstatExists } = require('../lib/fs-exists');

function fspThrowing(code) {
  return {
    access: async () => {
      const e = new Error(code + ': fake');
      e.code = code;
      throw e;
    },
  };
}

t('FE1 可访问 → true', async () => {
  const r = await exists({ access: async () => {} }, 'C:\\a.txt');
  assert.strictEqual(r, true);
});

t('FE2 ENOENT → false（确实不存在）', async () => {
  assert.strictEqual(await exists(fspThrowing('ENOENT'), 'C:\\gone'), false);
});

t('FE3 ENOTDIR → false（路径中有文件当目录）', async () => {
  assert.strictEqual(await exists(fspThrowing('ENOTDIR'), 'C:\\a.txt\\b'), false);
});

t('FE4 EACCES → 抛出，不能伪装成不存在', async () => {
  await assert.rejects(() => exists(fspThrowing('EACCES'), 'C:\\locked'), /EACCES/);
});

t('FE5 EPERM / EBUSY → 抛出', async () => {
  await assert.rejects(() => exists(fspThrowing('EPERM'), 'C:\\locked'), /EPERM/);
  await assert.rejects(() => exists(fspThrowing('EBUSY'), 'C:\\busy'), /EBUSY/);
});

function fspLstatThrowing(code) {
  return {
    lstat: async () => {
      const e = new Error(code + ': fake');
      e.code = code;
      throw e;
    },
  };
}

t('FE6 lstatExists：条目存在 → true（包括指向别处的链接）', async () => {
  assert.strictEqual(await lstatExists({ lstat: async () => ({ isSymbolicLink: () => true }) }, 'C:\\link'), true);
});

t('FE7 lstatExists：ENOENT / ENOTDIR → false', async () => {
  assert.strictEqual(await lstatExists(fspLstatThrowing('ENOENT'), 'C:\\gone'), false);
  assert.strictEqual(await lstatExists(fspLstatThrowing('ENOTDIR'), 'C:\\a.txt\\b'), false);
});

t('FE8 lstatExists：EACCES / EPERM / EBUSY → 抛出', async () => {
  await assert.rejects(() => lstatExists(fspLstatThrowing('EACCES'), 'C:\\locked'), /EACCES/);
  await assert.rejects(() => lstatExists(fspLstatThrowing('EPERM'), 'C:\\locked'), /EPERM/);
  await assert.rejects(() => lstatExists(fspLstatThrowing('EBUSY'), 'C:\\busy'), /EBUSY/);
});

done();