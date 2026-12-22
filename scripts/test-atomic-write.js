'use strict';
/* writeFileAtomic 的回滚契约。
 *
 * 这是「写用户文件」的核心路径：先写同目录临时文件，再 rename 覆盖。
 * Windows 上 rename 覆盖失败时会走「原文件改名到 .hehe-bak → 新文件上位 →
 * 删备份」的兜底。兜底期间如果发现目标被外部改动，必须回滚并**中止**，
 * 不能继续把新内容盖上去。
 *
 * 这里用注入的 fsp 精确制造两个分支：
 *   1) 校验发现 bak 已不是原文件，回滚成功 → 必须拒绝，原文件保持不变；
 *   2) 回滚本身失败 → 必须抛 ROLLBACK_FAILED，原文件留在 bak 里，不能被删。
 *
 * 这两条以前都被外层空 catch 吞掉，随后 rename(tmp,dest) 会覆盖原文件
 * （分支 1）或删掉唯一的备份（分支 2），属于静默数据丢失。
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { t, done } = require('./lib/harness');
const createAtomicWrite = require('../lib/atomic-write');
const pathGuard = require('../lib/path-guard');
const tempNames = require('../lib/temp-names');

const realFsp = fs.promises;

function makeApi(mode) {
  let movedToBak = false;
  const fsp = {
    mkdir: (...a) => realFsp.mkdir(...a),
    writeFile: (...a) => realFsp.writeFile(...a),
    rm: (...a) => realFsp.rm(...a),
    lstat: async (p) => {
      if (mode === 'lstat-deny' || mode === 'lstat-perm') {
        const e = new Error(mode === 'lstat-deny' ? 'EACCES: denied' : 'EPERM: denied');
        e.code = mode === 'lstat-deny' ? 'EACCES' : 'EPERM';
        throw e;
      }
      const st = await realFsp.lstat(p);
      /* 让 bak 看起来「不是刚才那个原文件」，触发校验失败分支。
       * 其余 stat 保持真实值，前两次 lstat(dest) 的比较才能通过。 */
      if (movedToBak && /\.hehe-bak-/.test(String(p))) {
        return Object.assign(Object.create(Object.getPrototypeOf(st)), st, { mtimeMs: st.mtimeMs + 1 });
      }
      return st;
    },
    rename: async (from, to) => {
      const f = String(from), t2 = String(to);
      const isTmpToDest = /\.hehe-w-/.test(f) && !/\.hehe-bak-/.test(f);
      if (isTmpToDest && !/\.hehe-bak-/.test(t2)) {
        if (mode === 'verify-mismatch' && !movedToBak) {
          /* 第一次 tmp -> dest 模拟 Windows 覆盖失败，进入 bak 兜底。 */
          const e = new Error('EPERM: locked');
          e.code = 'EPERM';
          throw e;
        }
        if (mode === 'rollback-fail' && !movedToBak) {
          const e = new Error('EPERM: locked');
          e.code = 'EPERM';
          throw e;
        }
      }
      if (f === to) return undefined;
      if (/\.hehe-bak-/.test(t2)) movedToBak = true;
      if (mode === 'rollback-fail' && movedToBak && /\.hehe-bak-/.test(f) && !/\.hehe-bak-/.test(t2)) {
        /* 回滚 rename(bak, dest) 失败。 */
        const e = new Error('EPERM: rollback locked');
        e.code = 'EPERM';
        throw e;
      }
      return realFsp.rename(from, to);
    },
  };

  return { writeFileAtomic: createAtomicWrite({ fsp, path, crypto, pathGuard, tempNames }) };
}

function tempDest() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-atomic-'));
  const dest = path.join(dir, 'note.txt');
  fs.writeFileSync(dest, 'OLD', 'utf8');
  return { dir, dest };
}

function leftovers(dir) {
  return fs.readdirSync(dir).filter((n) => /\.hehe-(w|bak)-/.test(n));
}

t('AW1 校验发现 bak 被改：回滚并拒绝，原文件内容不变', async () => {
  const { dir, dest } = tempDest();
  try {
    const api = makeApi('verify-mismatch');
    await assert.rejects(() => api.writeFileAtomic(dest, 'NEW'), /写入期间目标文件被替换或修改/);
    assert.strictEqual(fs.readFileSync(dest, 'utf8'), 'OLD', '回滚后原文件必须保持 OLD');
    assert.deepStrictEqual(leftovers(dir), [], '临时文件与 bak 都应清理干净');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

t('AW2 回滚失败：抛 ROLLBACK_FAILED，原文件留在 bak，不能被删', async () => {
  const { dir, dest } = tempDest();
  try {
    const api = makeApi('rollback-fail');
    let err = null;
    try { await api.writeFileAtomic(dest, 'NEW'); } catch (e) { err = e; }
    assert.ok(err, '必须抛出错误，不能报成功');
    assert.strictEqual(err.code, 'ROLLBACK_FAILED', '错误码必须是 ROLLBACK_FAILED');
    const baks = fs.readdirSync(dir).filter((n) => /\.hehe-bak-/.test(n));
    assert.strictEqual(baks.length, 1, '必须保留唯一一份 bak');
    assert.strictEqual(fs.readFileSync(path.join(dir, baks[0]), 'utf8'), 'OLD', 'bak 里必须是原文件内容');
    assert.ok(!fs.existsSync(dest), '新文件未上位时原路径应为空（内容在 bak，提示里会给路径）');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

t('AW3 初始 lstat 被拒：必须中止，不能当成「不存在」直接写', async () => {
  const { dir, dest } = tempDest();
  try {
    const api = makeApi('lstat-deny');
    await assert.rejects(() => api.writeFileAtomic(dest, 'NEW'), /EACCES/);
    assert.strictEqual(fs.readFileSync(dest, 'utf8'), 'OLD', '被拒时原文件不能被动过');
    assert.deepStrictEqual(leftovers(dir), [], '不能留下临时文件');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

t('AW4 初始 lstat 被 EPERM 拒绝：同样中止，不能当成不存在', async () => {
  const { dir, dest } = tempDest();
  try {
    const api = makeApi('lstat-perm');
    await assert.rejects(() => api.writeFileAtomic(dest, 'NEW'), /EPERM/);
    assert.strictEqual(fs.readFileSync(dest, 'utf8'), 'OLD', '被拒时原文件不能被动过');
    assert.deepStrictEqual(leftovers(dir), [], '不能留下临时文件');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

t('AW5 校验闸门、写临时文件失败清理、拒绝目录替换与非字符串 code 的异常透传', async () => {
  const dest = path.join(os.tmpdir(), 'aw5-fake', 'dest.txt');
  const tmp = dest + '.tmp';
  const bak = dest + '.bak';
  const mkGuard = (over, name) => ({
    checkOverwritable: () => over || null,
    checkFileName: () => name || null,
    err: (code, message) => Object.assign(new Error(message), { code }),
  });
  const noopFsp = { mkdir: async () => {}, lstat: async () => { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); }, writeFile: async () => {}, rename: async () => {}, rm: async () => {} };
  const base = {
    path, crypto: { randomBytes: () => Buffer.from([1, 2, 3]) },
    tempNames: { writeTmp: () => tmp, writeBak: () => bak },
  };
  await assert.rejects(() => createAtomicWrite(Object.assign({}, base, { fsp: noopFsp, pathGuard: mkGuard({ code: 'CRITICAL', reason: '系统目录' }) }))(dest, 'x'),
    (e) => e && e.code === 'CRITICAL');
  await assert.rejects(() => createAtomicWrite(Object.assign({}, base, { fsp: noopFsp, pathGuard: mkGuard(null, { code: 'BAD_NAME', reason: '名字非法' }) }))(dest, 'x'),
    (e) => e && e.code === 'BAD_NAME');

  const writeFailFsp = Object.assign({}, noopFsp, {
    writeFile: async () => { throw Object.assign(new Error('write tmp failed'), { code: 'EIO' }); },
    rm: () => Promise.reject(new Error('rm failed')),
  });
  await assert.rejects(() => createAtomicWrite(Object.assign({}, base, { fsp: writeFailFsp, pathGuard: mkGuard() }))(dest, 'x'), /write tmp failed/);

  const fileStat = { isDirectory: () => false, dev: 1, ino: 1, size: 3, mtimeMs: 100 };
  const dirStat = { isDirectory: () => true, dev: 1, ino: 2, size: 0, mtimeMs: 100 };
  let lstatN = 0;
  const replacedFsp = Object.assign({}, noopFsp, {
    lstat: async (p) => {
      if (p === dest) { lstatN++; return lstatN === 1 ? fileStat : dirStat; }
      const e = new Error('missing'); e.code = 'ENOENT'; throw e;
    },
  });
  await assert.rejects(() => createAtomicWrite(Object.assign({}, base, { fsp: replacedFsp, pathGuard: mkGuard() }))(dest, 'x'), /写入期间目标(?:位置出现了新文件\/目录或被替换|文件被替换或修改)/);

  const rollbackFailFsp = Object.assign({}, noopFsp, {
    lstat: async (p) => { if (p === dest || p === bak) return fileStat; const e = new Error('missing'); e.code = 'ENOENT'; throw e; },
    rename: async (a, b) => {
      if (a === tmp && b === dest) throw Object.assign(new Error('commit rename failed'), { code: 'EIO' });
      if (a === bak && b === dest) throw Object.assign(new Error('restore failed'), { code: 'EIO' });
    },
  });
  await assert.rejects(() => createAtomicWrite(Object.assign({}, base, { fsp: rollbackFailFsp, pathGuard: mkGuard() }))(dest, 'x'), (e) => e && e.code === 'ROLLBACK_FAILED');

  const numCodeFsp = Object.assign({}, noopFsp, { lstat: async () => { throw { code: 123 }; } });
  await assert.rejects(() => createAtomicWrite(Object.assign({}, base, { fsp: numCodeFsp, pathGuard: mkGuard() }))(dest, 'x'), (e) => e && e.code === 123);
  const plainThrowFsp = Object.assign({}, noopFsp, { lstat: async () => { throw 'plain-fail'; } });
  await assert.rejects(() => createAtomicWrite(Object.assign({}, base, { fsp: plainThrowFsp, pathGuard: mkGuard() }))(dest, 'x'), (e) => e === 'plain-fail');
  let cleaned = 0;
  const noDestFsp = Object.assign({}, noopFsp, {
    lstat: async () => { const e = new Error('missing'); e.code = 'ENOENT'; throw e; },
    rm: async (p) => { if (p === tmp) cleaned++; },
  });
  let secondLstat = 0;
  noDestFsp.lstat = async () => { secondLstat++; if (secondLstat === 1) { const e = new Error('missing'); e.code = 'ENOENT'; throw e; } return dirStat; };
  await assert.rejects(() => createAtomicWrite(Object.assign({}, base, { fsp: noDestFsp, pathGuard: mkGuard() }))(dest, 'x'), /出现了新文件\/目录/);
  assert.ok(cleaned >= 1, '目标中途出现时必须清理临时文件');
});

done();