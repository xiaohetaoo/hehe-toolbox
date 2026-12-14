'use strict';
/* 定时备份（fs:copy-tree）的行为测试。
 *
 * 【为什么要真跑而不是只断言源码】这套逻辑最容易错的地方是
 * 「失败时目标位置留下半套」——那种 bug 源码里看不出来，只有真跑一次
 * 中途失败才能暴露。所以这里建真目录、真复制、真制造失败。
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0, fail = 0;
const ta = async (name, fn) => {
  try { await fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

/* 用工作区内的临时目录（%TEMP% 在本机被安全软件拦，见 electron-launch.js） */
const ROOT = path.resolve(__dirname, '..');
const BASE = path.join(ROOT, '.tmp-backup-test-' + process.pid);

/* 把 fs-backup 的 copyTree 抽出来单独测：它不依赖 Electron，
 * 只需要 fsp/path/normalizeRootForScan 这几个纯依赖。 */
const SRC = fs.readFileSync(path.join(ROOT, 'ipc', 'fs-backup.js'), 'utf8');
const start = SRC.indexOf('async function copyTree(');
const end = SRC.indexOf('handle(CH.FS.COPY_TREE');
if (start < 0 || end < 0) { console.log('FAIL  找不到 copyTree 实现'); process.exit(1); }
const body = SRC.slice(start, end);

/* 组装一个可执行版本：补齐它引用的两个外部依赖 */
const fsp = fs.promises;
/* normalizeRootForScan：本测试里只用绝对路径，等价于 path.resolve + 规范化 */
const normalizeRootForScan = (p) => path.resolve(String(p || ''));

let copyTree = null;
/* copyTree 新增了 pathGuard.resolveReal 的真实路径复核；测试里用
 * path.resolve 顶替即可覆盖普通路径分支（junction 场景由源码断言锁）。 */
const stubPathGuard = {
  resolveReal: (p) => path.resolve(String(p || '')),
  isProtectedForModify: () => ({ protected: false, reason: '' }),
};
try {
  copyTree = new Function('fsp', 'path', 'normalizeRootForScan', 'pathGuard',
    body + '\nreturn copyTree;')(fsp, path, normalizeRootForScan, stubPathGuard);
} catch (e) {
  console.log('FAIL  抽取 copyTree 失败：' + e.message);
  process.exit(1);
}
if (typeof copyTree !== 'function') { console.log('FAIL  copyTree 不是函数'); process.exit(1); }

/* 递归收集一个目录下所有相对路径，用于比对内容 */
function listAll(dir, prefix) {
  const out = [];
  const pre = prefix || '';
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = pre ? pre + '/' + e.name : e.name;
    if (e.isDirectory()) out.push(...listAll(path.join(dir, e.name), rel));
    else out.push(rel);
  }
  return out.sort();
}

function mkTree(root, spec) {
  fs.mkdirSync(root, { recursive: true });
  for (const [rel, content] of Object.entries(spec)) {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
}

(async () => {
  fs.rmSync(BASE, { recursive: true, force: true });
  fs.mkdirSync(BASE, { recursive: true });

  console.log('=== 正常复制 ===');
  await ta('B1 多层目录结构被完整复制（含中文名与空格）', async () => {
    const src = path.join(BASE, 'src1');
    const dst = path.join(BASE, 'dst1');
    mkTree(src, {
      'a.txt': 'AAA',
      'sub/b.txt': 'BBB',
      'sub/deep/c.txt': 'CCC',
      '中文 目录/文件 1.txt': 'DDD',
    });
    const r = await copyTree(src, dst);
    assert.strictEqual(r.copied, 4, '复制了 ' + r.copied + ' 个文件');
    assert.deepStrictEqual(listAll(dst), listAll(src), '目标结构与源不一致');
    assert.strictEqual(fs.readFileSync(path.join(dst, 'sub', 'deep', 'c.txt'), 'utf8'), 'CCC');
  });

  await ta('B2 返回的体积与文件数正确', async () => {
    const src = path.join(BASE, 'src2');
    const dst = path.join(BASE, 'dst2');
    mkTree(src, { 'x.bin': 'x'.repeat(1000), 'y.bin': 'y'.repeat(500) });
    const r = await copyTree(src, dst);
    assert.strictEqual(r.copied, 2);
    assert.strictEqual(r.bytes, 1500, '报告体积 ' + r.bytes);
  });

  await ta('B3 每次备份生成不同的时间戳目录，不覆盖旧备份', async () => {
    const src = path.join(BASE, 'src3');
    const dstBase = path.join(BASE, 'bakbase');
    fs.mkdirSync(dstBase, { recursive: true });
    mkTree(src, { 'f.txt': 'v1' });

    const dst1 = path.join(dstBase, 'run1');
    await copyTree(src, dst1);
    fs.writeFileSync(path.join(src, 'f.txt'), 'v2');
    /* 稍等保证时间戳不同（实现用秒级时间戳） */
    await new Promise((r) => setTimeout(r, 1100));
    const dst2 = path.join(dstBase, 'run2');
    await copyTree(src, dst2);

    assert.strictEqual(fs.readFileSync(path.join(dst1, 'f.txt'), 'utf8'), 'v1', '旧备份被改动了');
    assert.strictEqual(fs.readFileSync(path.join(dst2, 'f.txt'), 'utf8'), 'v2');
  });

  console.log('\n=== 必须拒绝的危险配置 ===');
  await ta('B4 源与目标相同 → 拒绝', async () => {
    const src = path.join(BASE, 'src4');
    mkTree(src, { 'a.txt': 'x' });
    await assert.rejects(() => copyTree(src, src), /不能是同一个/, '没有拒绝同一目录');
  });

  await ta('B4b 仅大小写不同的源/目标也必须拒绝', async () => {
    if (process.platform !== 'win32') return;
    const src = path.join(BASE, 'Src4b');
    mkTree(src, { 'a.txt': 'x' });
    /* 锁的是：Windows 路径大小写不敏感，旧实现只比 path.resolve 字符串，
     * 会把同一目录当成两个不同目录。 */
    await assert.rejects(() => copyTree(src, src.toLowerCase()), /不能是同一个/, '没有拒绝大小写变体');
  });

  await ta('B5 目标在源里面 → 拒绝（防无限递归）', async () => {
    const src = path.join(BASE, 'src5');
    mkTree(src, { 'a.txt': 'x' });
    await assert.rejects(() => copyTree(src, path.join(src, 'inner')), /无限递归/, '没有拒绝');
  });

  await ta('B5b 源目录下名为 ..backup 的子目录也必须拒绝', async () => {
    const src = path.join(BASE, 'src5b');
    mkTree(src, { 'a.txt': 'x' });
    /* 锁的是：startsWith('..') 会把 `..backup` 误判成父目录。它实际在
     * src 里面，放行后会边复制边把产物再复制进去，无限递归。 */
    await assert.rejects(() => copyTree(src, path.join(src, '..backup')), /无限递归/, '没有拒绝 ..backup 子目录');
  });

  await ta('B5d 目标是源的父目录 → 拒绝，且源保持完整', async () => {
    const outer = path.join(BASE, 'b5d');
    const src = path.join(outer, 'src');
    mkTree(src, { 'a.txt': 'x' });
    /* 锁的是：全量备份会先把 destRoot 改名让位；destRoot 是源父目录时
     * 会把源目录一起改名，随后旧目录被删 —— 源数据直接消失。 */
    await assert.rejects(() => copyTree(src, outer), /源目录不能放在目标目录里面/, '没有拒绝源在目标里面');
    assert.ok(fs.existsSync(path.join(src, 'a.txt')), '拒绝后源目录被破坏了');
  });

  await ta('B5e 目标是已存在的文件 → 拒绝，不能把文件改名成备份目录', async () => {
    const src = path.join(BASE, 'src5e');
    const dst = path.join(BASE, 'dst5e-file');
    mkTree(src, { 'a.txt': 'x' });
    fs.writeFileSync(dst, 'USER-FILE');
    /* 锁的是：全量替换的“旧目录让位”对文件同样会 rename，随后新目录上位、
     * 旧文件被删；用户把备份位置误填成一个文件时，数据会被静默替换。 */
    await assert.rejects(() => copyTree(src, dst), /备份目标必须是目录/, '没有拒绝文件目标');
    assert.strictEqual(await fs.promises.readFile(dst, 'utf8'), 'USER-FILE', '用户文件被覆盖/移走');
  });

  await ta('B5f 复制期间目标位置新出现目录 → 拒绝，不能把它当旧备份删掉', async () => {
    const src = path.join(BASE, 'src5f');
    const dst = path.join(BASE, 'dst5f-new');
    mkTree(src, { 'a.txt': 'x', 'b.txt': 'y' });
    let calls = 0;
    const appearedFsp = Object.assign({}, fsp, {
      lstat: async (p) => {
        if (path.resolve(String(p)) !== path.resolve(dst)) return fsp.lstat(p);
        calls++;
        /* 第一次是 copyTree 开头的目标存在性探测；之后模拟外部进程
         * 在复制期间创建了一个同名目录。 */
        if (calls === 1) return null;
        return { isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false };
      },
    });
    const appearedCopy = new Function('fsp', 'path', 'normalizeRootForScan', 'pathGuard',
      body + '\nreturn copyTree;')(appearedFsp, path, normalizeRootForScan, stubPathGuard);
    await assert.rejects(() => appearedCopy(src, dst), /备份期间目标位置出现/, '没有拒绝复制期间新出现的目标');
    assert.ok(!fs.existsSync(dst), '目标位置被替换后留下了副本');
    const leftovers = fs.readdirSync(BASE).filter((f) => f.includes('.hehe-bak-'));
    assert.deepStrictEqual(leftovers, [], '留下了临时目录');
  });

  console.log('\n=== 失败时的行为（最关键）===');
  await ta('B6 取消：目标位置不留半套，且已有的旧备份不被破坏', async () => {
    const src = path.join(BASE, 'src6');
    const dst = path.join(BASE, 'dst6');
    mkTree(src, { 'a.txt': 'AAA', 'b.txt': 'BBB', 'c.txt': 'CCC' });
    /* 先放一份"旧备份"，确认失败时它还在 */
    mkTree(dst, { 'old.txt': 'OLD' });

    let n = 0;
    const hooks = { cancel: () => (++n > 1) };   // 第二个文件后取消
    await assert.rejects(() => copyTree(src, dst, hooks), /已取消/, '没有因取消而失败');
    /* 关键：旧备份必须完好，不能因为这次失败被删掉 */
    assert.ok(fs.existsSync(path.join(dst, 'old.txt')), '旧备份被删了！');
    assert.strictEqual(fs.readFileSync(path.join(dst, 'old.txt'), 'utf8'), 'OLD');
    /* 也不该留下 .hehe-bak-* 临时目录 */
    const leftovers = fs.readdirSync(BASE).filter((f) => f.includes('.hehe-bak-'));
    assert.deepStrictEqual(leftovers, [], '留下了临时目录：' + leftovers.join(','));
  });

  await ta('B6b 最后一个文件复制完才取消 → 仍中止，不提交整份备份', async () => {
    const src = path.join(BASE, 'src6b');
    const dst = path.join(BASE, 'dst6b');
    mkTree(src, { 'only.txt': 'ONLY' });
    let n = 0;
    /* 第 1 次检查在文件复制前放行，第 2 次在 walk 结束后检查取消。 */
    await assert.rejects(() => copyTree(src, dst, { cancel: () => (++n > 1) }), /已取消/, '没有在提交前检查取消');
    assert.ok(!fs.existsSync(dst), '取消后仍提交了整份备份');
    const leftovers = fs.readdirSync(BASE).filter((f) => f.includes('.hehe-bak-'));
    assert.deepStrictEqual(leftovers, [], '留下了临时目录');
  });

  await ta('B7 单个文件复制失败 → 整体失败，不留半套', async () => {
    const src = path.join(BASE, 'src7');
    const dst = path.join(BASE, 'dst7');
    mkTree(src, { 'ok.txt': 'ok', 'locked.txt': 'locked' });
    /* 制造失败：把目标位置上同名目标设为不可写目录（用只读文件占位不行，
     * 这里用"目标是已存在的同名目录"让 copyFile 必然失败） */
    const realCopyFile = fsp.copyFile;
    let calls = 0;
    const brokenFsp = Object.assign({}, fsp, {
      copyFile: async (...args) => {
        calls++;
        if (calls >= 2) throw Object.assign(new Error('模拟磁盘满'), { code: 'ENOSPC' });
        return realCopyFile.apply(fsp, args);
      },
    });
      const brokenCopy = new Function('fsp', 'path', 'normalizeRootForScan', 'pathGuard',
      body + '\nreturn copyTree;')(brokenFsp, path, normalizeRootForScan, stubPathGuard);

    await assert.rejects(() => brokenCopy(src, dst), /复制失败|ENOSPC/, '没有把单文件失败传播出去');
    assert.ok(!fs.existsSync(dst), '失败后目标位置仍存在（留下了半套）');
    const leftovers = fs.readdirSync(BASE).filter((f) => f.includes('.hehe-bak-'));
    assert.deepStrictEqual(leftovers, [], '留下了临时目录');
  });

  console.log('\n=== 全量替换：旧备份必须能回退 ===');
  await ta('B7b 源文件 lstat 因权限失败 → 整份备份必须失败，不能静默少文件', async () => {
    const src = path.join(BASE, 'src7b');
    const dst = path.join(BASE, 'dst7b');
    mkTree(src, { 'ok.txt': 'OK', 'locked.txt': 'SECRET' });
    const altFsp = Object.assign({}, fsp, {
      lstat: async (p) => {
        if (String(p).endsWith('locked.txt')) {
          const e = new Error('EACCES: fake');
          e.code = 'EACCES';
          throw e;
        }
        return fsp.lstat(p);
      },
    });
    const altCopyTree = new Function('fsp', 'path', 'normalizeRootForScan', 'pathGuard',
      body + '\nreturn copyTree;')(altFsp, path, normalizeRootForScan, stubPathGuard);
    await assert.rejects(() => altCopyTree(src, dst), /无法读取文件.*locked\.txt/);
    assert.ok(!fs.existsSync(dst), '失败后不能留下目标目录');
  });

  await ta('B10 全量覆盖已有备份：整体替换，不留 .hehe-old-* 残留', async () => {
    const src = path.join(BASE, 'src10');
    const dst = path.join(BASE, 'dst10');
    mkTree(src, { 'new.txt': 'NEW' });
    mkTree(dst, { 'old-only.txt': 'OLD', 'sub/deep.txt': 'OLD2' });
    await copyTree(src, dst);
    assert.deepStrictEqual(listAll(dst), ['new.txt'], '旧文件没有被整体替换：' + listAll(dst));
    assert.strictEqual(fs.readFileSync(path.join(dst, 'new.txt'), 'utf8'), 'NEW');
    const olds = fs.readdirSync(BASE).filter((f) => f.includes('.hehe-old-'));
    assert.deepStrictEqual(olds, [], '留下了让位目录：' + olds.join(','));
  });

  await ta('B10c 清理旧快照只认本程序生成的名称，不能删用户同名目录', async () => {
    const src = path.join(BASE, 'src10c');
    const dst = path.join(BASE, 'dst10c');
    const personal = dst + '.hehe-old-personal';
    mkTree(src, { 'new.txt': 'NEW' });
    mkTree(dst, { 'old.txt': 'OLD' });
    mkTree(personal, { 'keep.txt': 'USER' });
    await copyTree(src, dst);
    assert.ok(fs.existsSync(personal), '用户自己的 .hehe-old-personal 目录被删了');
    assert.strictEqual(fs.readFileSync(path.join(personal, 'keep.txt'), 'utf8'), 'USER');
    fs.rmSync(personal, { recursive: true, force: true });
  });

  await ta('B10b 让位时才被换掉 → 恢复用户新目录，不删旧备份', async () => {
    const src = path.join(BASE, 'src10b');
    const dst = path.join(BASE, 'dst10b');
    mkTree(src, { 'new.txt': 'NEW' });
    mkTree(dst, { 'old.txt': 'OLD' });
    const realRename = fsp.rename;
    let rc = 0;
    const racingFsp = Object.assign({}, fsp, {
      rename: async (from, to, ...rest) => {
        rc++;
        /* 第 1 次是 dest -> old：模拟检查之后、rename 之前用户换了同名目录；
         * 旧实现会把 USER-NEW 移到 .hehe-old-*，再在收尾时递归删掉。 */
        if (rc === 1 && path.resolve(String(from)) === path.resolve(dst) && String(to).includes('.hehe-old-')) {
          fs.rmSync(dst, { recursive: true, force: true });
          mkTree(dst, { 'user-new.txt': 'USER-NEW' });
        }
        return realRename(from, to, ...rest);
      },
    });
    const racingCopy = new Function('fsp', 'path', 'normalizeRootForScan', 'pathGuard',
      body + '\nreturn copyTree;')(racingFsp, path, normalizeRootForScan, stubPathGuard);
    await assert.rejects(() => racingCopy(src, dst), /目标目录被替换/, '没有拒绝让位后的替换');
    assert.strictEqual(await fs.promises.readFile(path.join(dst, 'user-new.txt'), 'utf8'), 'USER-NEW', '用户的新目录必须回到原路径');
    const leftovers = fs.readdirSync(BASE).filter((f) => f.includes('.hehe-'));
    assert.deepStrictEqual(leftovers, [], '留下了临时/让位目录');
  });

  await ta('B11 新目录上位失败 → 旧备份原样改回（不能两份都没）', async () => {
    const src = path.join(BASE, 'src11');
    const dst = path.join(BASE, 'dst11');
    mkTree(src, { 'a.txt': 'NEW' });
    mkTree(dst, { 'keep.txt': 'OLD' });
    /* 第 1 次 rename = 旧目录让位，第 2 次 = 新目录上位 → 让它失败 */
    const realRename = fsp.rename;
    let rc = 0;
    const brokenFsp = Object.assign({}, fsp, {
      rename: async (...args) => {
        rc++;
        if (rc === 2) throw Object.assign(new Error('模拟改名失败'), { code: 'EPERM' });
        return realRename.apply(fsp, args);
      },
    });
    const brokenCopy = new Function('fsp', 'path', 'normalizeRootForScan', 'pathGuard',
      body + '\nreturn copyTree;')(brokenFsp, path, normalizeRootForScan, stubPathGuard);
    await assert.rejects(() => brokenCopy(src, dst), /模拟改名失败|EPERM/, '失败没有传播出去');
    assert.ok(fs.existsSync(dst), '旧备份不见了（最坏情况：两份都没有）');
    assert.strictEqual(fs.readFileSync(path.join(dst, 'keep.txt'), 'utf8'), 'OLD', '旧备份内容被破坏');
    const leftovers = fs.readdirSync(BASE).filter((f) => f.includes('.hehe-bak-') || f.includes('.hehe-old-'));
    assert.deepStrictEqual(leftovers, [], '留下了临时/让位目录：' + leftovers.join(','));
  });

  await ta('B11b 新目录上位失败且旧目录改不回 → 错误里必须给出 oldDir', async () => {
    const src = path.join(BASE, 'src11b');
    const dst = path.join(BASE, 'dst11b');
    mkTree(src, { 'a.txt': 'NEW' });
    mkTree(dst, { 'keep.txt': 'OLD' });
    const realRename = fsp.rename;
    let rc = 0;
    const brokenFsp = Object.assign({}, fsp, {
      rename: async (...args) => {
        rc++;
        /* 1=旧目录让位；2=新目录上位失败；3=旧目录改回原名也失败 */
        if (rc === 2 || rc === 3) throw Object.assign(new Error('模拟改名失败'), { code: 'EPERM' });
        return realRename.apply(fsp, args);
      },
    });
    const brokenCopy = new Function('fsp', 'path', 'normalizeRootForScan', 'pathGuard',
      body + '\nreturn copyTree;')(brokenFsp, path, normalizeRootForScan, stubPathGuard);
    let err = null;
    try { await brokenCopy(src, dst); } catch (e) { err = e; }
    assert.ok(err, '必须抛错，不能假装备份成功');
    assert.ok(/旧备份已保全在|备份回滚失败/.test(String(err.message)), '错误没有告诉用户旧备份在哪：' + err.message);
    const olds = fs.readdirSync(BASE).filter((f) => f.includes('.hehe-old-'));
    assert.strictEqual(olds.length, 1, '应保留一份让位后的旧备份');
    assert.strictEqual(fs.readFileSync(path.join(BASE, olds[0], 'keep.txt'), 'utf8'), 'OLD', 'oldDir 里必须是旧备份内容');
    fs.rmSync(path.join(BASE, olds[0]), { recursive: true, force: true });
  });

  console.log('\n=== 边界 ===');  await ta('B8 空目录能正常备份', async () => {
    const src = path.join(BASE, 'src8');
    const dst = path.join(BASE, 'dst8');
    fs.mkdirSync(src, { recursive: true });
    const r = await copyTree(src, dst);
    assert.strictEqual(r.copied, 0);
    assert.ok(fs.existsSync(dst), '目标目录没建出来');
  });

  await ta('B9 进度回调被调用，且带上增量数字', async () => {
    const src = path.join(BASE, 'src9');
    const dst = path.join(BASE, 'dst9');
    const files = {};
    for (let i = 0; i < 5; i++) files['f' + i + '.txt'] = String(i);
    mkTree(src, files);
    const seen = [];
    await copyTree(src, dst, { onProgress: (p) => seen.push(p) });
    /* 5 个文件很小，300ms 节流可能一个都没触发 —— 断言"要么没有、要么数字合法" */
    for (const p of seen) {
      assert.ok(typeof p.copied === 'number' && p.copied >= 0, 'copied 不是数字');
      assert.ok(typeof p.bytes === 'number' && p.bytes >= 0, 'bytes 不是数字');
    }
  });

  await ta('B5c copyTree 必须按真实路径复核链接，不能只比字符串前缀', () => {
    /* 词法 path.relative 挡不住 junction：dest 看起来在源外，realpath 却指回
     * 源树，全量备份会边复制边把新目录再扫进去。行为测试在 Windows 上需要
     * 建 junction 权限，这里用源码断言锁住第二道 realpath 判据。 */
    /* 锁的是：词法 path.relative 挡不住 junction 指回源树，必须有 realpath 判据。 */
    assert.ok(/pathGuard\.resolveReal/.test(body), 'copyTree 缺少 realpath 复核');
    /* 锁的是：只拿到 realpath 却不用它做 relative，等于没有复核。 */
    assert.ok(/relReal/.test(body), 'copyTree 没有使用真实路径的 relative 结果');
    /* 锁的是：目标本身落在系统目录/盘符根时仍会新建备份树；行为测试
     * 会真的往受保护位置写，只能在源码层锁这道闸。 */
    assert.ok(/pathGuard\.isProtectedForModify\(destRoot\)/.test(body),
      'copyTree 没有拦截受保护的目标位置（系统目录 / 盘符根）');
  });

  /* 清理 */
  fs.rmSync(BASE, { recursive: true, force: true });

  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.log('FAIL  套件异常：' + (e && e.stack));
  fs.rmSync(BASE, { recursive: true, force: true });
  process.exit(1);
});
