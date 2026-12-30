'use strict';
/* fs-ops-crypt 行为测试：真实临时目录验证 GCM/CBC 往返、认证失败保护、输出闸门与取消清理。 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { createSuite, assert } = require('./lib/harness');
const { t, done } = createSuite({ order: 'sequential' });
const CH = require('../lib/channels').CHANNELS;
const pathGuard = require('../lib/path-guard');
const tempNames = require('../lib/temp-names');
const { registerFsCrypt } = require('../ipc/fs-ops-crypt');

function makeTmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-crypt-test-')); }
function cleanup(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {} }
function tmpLeft(dir) { return fs.readdirSync(dir).filter((n) => n.includes('.hehe-crypt-')); }

function makeCrypt(opts = {}) {
  const handlers = new Map();
  const events = [];
  const jobs = new Map();
  let seq = 0;
  let latest = null;
  registerFsCrypt({
    handle: (ch, fn) => handlers.set(ch, fn),
    CH,
    fs: opts.fs || fs,
    fsp: opts.fsp || fs.promises,
    path,
    crypto: opts.crypto || crypto,
    jobs,
    setLatestCancelable: (fn) => { latest = fn; },
    send: (ch, data) => events.push({ ch, data }),
    ctx: { nextJobSeq: () => ++seq },
    pathGuard: opts.pathGuard || pathGuard,
    tempNames: opts.tempNames || tempNames,
  });
  return { handlers, events, jobs, cancel: () => { if (latest) latest(); } };
}

t('CRYPT1 GCM 加密解密往返、头部与体积正确，进度事件完整且任务表清理', async () => {
  const root = makeTmp();
  try {
    const src = path.join(root, 'plain.bin');
    const enc = path.join(root, 'enc.bin');
    const out = path.join(root, 'out.bin');
    const data = Buffer.alloc(1024 * 1024 + 123, 7);
    fs.writeFileSync(src, data);
    const fx = makeCrypt();
    const r1 = await fx.handlers.get(CH.FS.ENCRYPT_FILE)({}, src, enc, 'pw-1');
    assert.strictEqual(r1.outPath, enc);
    assert.strictEqual(r1.size, data.length + 56);
    assert.strictEqual(r1.authenticated, true);
    assert.strictEqual(r1.legacy, false);
    assert.strictEqual((await fs.promises.readFile(enc)).subarray(0, 8).toString(), 'HEHEENC2');
    assert.ok(fx.events.some((e) => e.data && e.data.kind === 'crypt' && e.data.total === data.length && e.data.done > 0));
    assert.strictEqual(fx.jobs.size, 0);
    const r2 = await fx.handlers.get(CH.FS.DECRYPT_FILE)({}, enc, out, 'pw-1');
    assert.strictEqual(r2.authenticated, true);
    assert.strictEqual(r2.legacy, false);
    assert.strictEqual(r2.size, data.length);
    assert.ok((await fs.promises.readFile(out)).equals(data));
    assert.strictEqual(fx.jobs.size, 0);
    assert.deepStrictEqual(tmpLeft(root), []);
  } finally { cleanup(root); }
});

t('CRYPT2 密码为空、同源路径与输出闸门均拒绝，且不产生目标文件', async () => {
  const root = makeTmp();
  try {
    const src = path.join(root, 'plain.txt');
    const out = path.join(root, 'out.enc');
    fs.writeFileSync(src, 'hello');
    const fx = makeCrypt();
    for (const pw of ['', undefined, null]) {
      await assert.rejects(() => fx.handlers.get(CH.FS.ENCRYPT_FILE)({}, src, out, pw), /请输入密码/);
      await assert.rejects(() => fx.handlers.get(CH.FS.DECRYPT_FILE)({}, src, out, pw), /请输入密码/);
    }
    await assert.rejects(() => fx.handlers.get(CH.FS.ENCRYPT_FILE)({}, src, src, 'pw'), /输出路径不能与源文件相同/);
    await assert.rejects(() => fx.handlers.get(CH.FS.DECRYPT_FILE)({}, src, src, 'pw'), /输出路径不能与源文件相同/);
    const guardThrow = Object.assign({}, pathGuard, { canonical: () => { throw new Error('canonical failed'); } });
    await assert.rejects(() => makeCrypt({ pathGuard: guardThrow }).handlers.get(CH.FS.ENCRYPT_FILE)({}, src, src, 'pw'), /输出路径不能与源文件相同/);
    assert.strictEqual(await fs.promises.readFile(src, 'utf8'), 'hello');
    const guardCanon = Object.assign({}, pathGuard, { canonical: () => 'SAME-CANONICAL' });
    await assert.rejects(() => makeCrypt({ pathGuard: guardCanon }).handlers.get(CH.FS.ENCRYPT_FILE)({}, src, out, 'pw'), /输出路径不能与源文件相同/);
    const guardOverwrite = Object.assign({}, pathGuard, { checkOverwritable: () => ({ code: 'PROTECTED_TARGET', reason: '受保护位置' }) });
    await assert.rejects(() => makeCrypt({ pathGuard: guardOverwrite }).handlers.get(CH.FS.ENCRYPT_FILE)({}, src, out, 'pw'), { code: 'PROTECTED_TARGET' });
    const guardName = Object.assign({}, pathGuard, { checkFileName: () => ({ code: 'INVALID_NAME', reason: '非法文件名' }) });
    await assert.rejects(() => makeCrypt({ pathGuard: guardName }).handlers.get(CH.FS.ENCRYPT_FILE)({}, src, out, 'pw'), { code: 'INVALID_NAME' });
    assert.strictEqual(fs.existsSync(out), false);
    assert.deepStrictEqual(tmpLeft(root), []);
  } finally { cleanup(root); }
});

t('CRYPT3 解密拒绝过短文件、错误魔数、截断文件头与缺失认证标签', async () => {
  const root = makeTmp();
  try {
    const out = path.join(root, 'out');
    const short = path.join(root, 'short');
    fs.writeFileSync(short, 'tiny');
    await assert.rejects(() => makeCrypt().handlers.get(CH.FS.DECRYPT_FILE)({}, short, out, 'pw'), /至少应有 56 字节/);
    const badMagic = path.join(root, 'bad-magic');
    fs.writeFileSync(badMagic, Buffer.concat([Buffer.from('NOTHEHE2'), Buffer.alloc(60)]));
    await assert.rejects(() => makeCrypt().handlers.get(CH.FS.DECRYPT_FILE)({}, badMagic, out, 'pw'), /不是有效的核核加密文件/);
    const fakeOpen = (headLen, tagLen) => {
      const fsp = Object.assign({}, fs.promises, {
        open: async () => ({
          read: async (buf, off, len, pos) => {
            const n = pos === 0 ? Math.min(headLen, len) : Math.min(tagLen, len);
            return { bytesRead: n };
          },
          close: async () => { throw new Error('close failed'); },
        }),
      });
      return fsp;
    };
    await assert.rejects(() => makeCrypt({ fsp: fakeOpen(10, 16) }).handlers.get(CH.FS.DECRYPT_FILE)({}, badMagic, out, 'pw'), /无法读取完整的加密文件头/);
    const magicHeader = Buffer.alloc(60);
    Buffer.from('HEHEENC2').copy(magicHeader, 0);
    fs.writeFileSync(badMagic, magicHeader);
    const fakeTagOpen = Object.assign({}, fs.promises, {
      open: async () => ({
        read: async (buf, off, len, pos) => {
          if (pos === 0) {
            magicHeader.copy(buf, off, 0, Math.min(len, 40));
            return { bytesRead: 40 };
          }
          return { bytesRead: 5 };
        },
        close: async () => { throw new Error('close failed'); },
      }),
    });
    await assert.rejects(() => makeCrypt({ fsp: fakeTagOpen }).handlers.get(CH.FS.DECRYPT_FILE)({}, badMagic, out, 'pw'), /缺少认证标签/);
    assert.strictEqual(fs.existsSync(out), false);
  } finally { cleanup(root); }
});

t('CRYPT4 篡改与错误密码映射为解密失败、已有输出不被破坏、旧版 CBC 兼容并告警', async () => {
  const root = makeTmp();
  try {
    const src = path.join(root, 'plain.txt');
    const enc = path.join(root, 'enc');
    const out = path.join(root, 'out');
    fs.writeFileSync(src, 'confidential-data');
    fs.writeFileSync(out, 'OLD-OUTPUT');
    const fx = makeCrypt();
    await fx.handlers.get(CH.FS.ENCRYPT_FILE)({}, src, enc, 'right');
    const bytes = await fs.promises.readFile(enc);
    await assert.rejects(() => fx.handlers.get(CH.FS.DECRYPT_FILE)({}, enc, out, 'wrong'), /解密失败：密码错误或文件已损坏/);
    assert.strictEqual(await fs.promises.readFile(out, 'utf8'), 'OLD-OUTPUT');
    const tampered = Buffer.from(bytes);
    tampered[tampered.length - 1] ^= 1;
    fs.writeFileSync(enc, tampered);
    await assert.rejects(() => fx.handlers.get(CH.FS.DECRYPT_FILE)({}, enc, out, 'right'), /解密失败：密码错误或文件已损坏/);
    assert.strictEqual(await fs.promises.readFile(out, 'utf8'), 'OLD-OUTPUT');
    assert.deepStrictEqual(tmpLeft(root), []);
    const legacyIn = path.join(root, 'legacy');
    const legacyOut = path.join(root, 'legacy-out');
    const salt = crypto.randomBytes(16), iv = crypto.randomBytes(16);
    const key = crypto.scryptSync('legacy-pw', salt, 32, { N: 16384, r: 8, p: 1 });
    const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
    const text = 'legacy-body';
    fs.writeFileSync(legacyIn, Buffer.concat([Buffer.from('HEHEENC1'), salt, iv, cipher.update(text), cipher.final()]));
    const warns = [];
    const oldWarn = console.warn;
    console.warn = (...args) => { warns.push(args.join(' ')); };
    try {
      const r = await fx.handlers.get(CH.FS.DECRYPT_FILE)({}, legacyIn, legacyOut, 'legacy-pw');
      assert.strictEqual(r.authenticated, false);
      assert.strictEqual(r.legacy, true);
      assert.strictEqual(await fs.promises.readFile(legacyOut, 'utf8'), text);
    } finally { console.warn = oldWarn; }
    assert.ok(warns.some((s) => s.includes('旧版 AES-CBC')));
  } finally { cleanup(root); }
});

t('CRYPT5 任务取消会中止读写、清理临时文件且不提交目标文件', async () => {
  const root = makeTmp();
  try {
    const src = path.join(root, 'big.bin');
    const out = path.join(root, 'out.bin');
    fs.writeFileSync(src, Buffer.alloc(8 * 1024 * 1024, 1));
    let resolveStat = null;
    let calls = 0;
    const fsp = Object.assign({}, fs.promises, {
      stat: (p) => {
        calls++;
        if (calls === 1) return new Promise((r) => { resolveStat = r; });
        return fs.promises.stat(p);
      },
    });
    const fx = makeCrypt({ fsp });
    const p = fx.handlers.get(CH.FS.ENCRYPT_FILE)({}, src, out, 'pw');
    await new Promise((r) => setImmediate(r));
    resolveStat(await fs.promises.stat(src));
    await Promise.resolve();
    await Promise.resolve();
    fx.cancel();
    await assert.rejects(() => p, /已取消/);
    assert.strictEqual(fs.existsSync(out), false);
    assert.deepStrictEqual(tmpLeft(root), []);
    assert.strictEqual(fx.jobs.size, 0);
  } finally { cleanup(root); }
});

t('CRYPT6 临时文件排他创建失败时清理任务并销毁读流', async () => {
  const root = makeTmp();
  try {
    const src = path.join(root, 'plain.bin');
    const out = path.join(root, 'out.bin');
    fs.writeFileSync(src, 'payload');
    const fakeFs = Object.assign({}, fs, {
      openSync: () => { throw Object.assign(new Error('temp exists'), { code: 'EEXIST' }); },
    });
    const fx = makeCrypt({ fs: fakeFs });
    await assert.rejects(() => fx.handlers.get(CH.FS.ENCRYPT_FILE)({}, src, out, 'pw'), /temp exists/);
    assert.strictEqual(fx.jobs.size, 0);
    assert.strictEqual(fs.existsSync(out), false);
    assert.deepStrictEqual(tmpLeft(root), []);
  } finally { cleanup(root); }
});

done();