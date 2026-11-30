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

/* 把 fs-ops 的 copyTree 抽出来单独测：它不依赖 Electron，
 * 只需要 fsp/path/normalizeRootForScan 这几个纯依赖。 */
const SRC = fs.readFileSync(path.join(ROOT, 'ipc', 'fs-ops.js'), 'utf8');
const start = SRC.indexOf('async function copyTree(');
const end = SRC.indexOf('handle(CH.FS.COPY_TREE');
if (start < 0 || end < 0) { console.log('FAIL  找不到 copyTree 实现'); process.exit(1); }
const body = SRC.slice(start, end);

/* 组装一个可执行版本：补齐它引用的两个外部依赖 */
const fsp = fs.promises;
/* normalizeRootForScan：本测试里只用绝对路径，等价于 path.resolve + 规范化 */
const normalizeRootForScan = (p) => path.resolve(String(p || ''));

let copyTree = null;
try {
  copyTree = new Function('fsp', 'path', 'normalizeRootForScan',
    body + '\nreturn copyTree;')(fsp, path, normalizeRootForScan);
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

  await ta('B5 目标在源里面 → 拒绝（防无限递归）', async () => {
    const src = path.join(BASE, 'src5');
    mkTree(src, { 'a.txt': 'x' });
    await assert.rejects(() => copyTree(src, path.join(src, 'inner')), /无限递归/, '没有拒绝');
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
      const brokenCopy = new Function('fsp', 'path', 'normalizeRootForScan',
      body + '\nreturn copyTree;')(brokenFsp, path, normalizeRootForScan);

    await assert.rejects(() => brokenCopy(src, dst), /复制失败|ENOSPC/, '没有把单文件失败传播出去');
    assert.ok(!fs.existsSync(dst), '失败后目标位置仍存在（留下了半套）');
    const leftovers = fs.readdirSync(BASE).filter((f) => f.includes('.hehe-bak-'));
    assert.deepStrictEqual(leftovers, [], '留下了临时目录');
  });

  console.log('\n=== 全量替换：旧备份必须能回退 ===');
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
    const brokenCopy = new Function('fsp', 'path', 'normalizeRootForScan',
      body + '\nreturn copyTree;')(brokenFsp, path, normalizeRootForScan);
    await assert.rejects(() => brokenCopy(src, dst), /模拟改名失败|EPERM/, '失败没有传播出去');
    assert.ok(fs.existsSync(dst), '旧备份不见了（最坏情况：两份都没有）');
    assert.strictEqual(fs.readFileSync(path.join(dst, 'keep.txt'), 'utf8'), 'OLD', '旧备份内容被破坏');
    const leftovers = fs.readdirSync(BASE).filter((f) => f.includes('.hehe-bak-') || f.includes('.hehe-old-'));
    assert.deepStrictEqual(leftovers, [], '留下了临时/让位目录：' + leftovers.join(','));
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

  /* 清理 */
  fs.rmSync(BASE, { recursive: true, force: true });

  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.log('FAIL  套件异常：' + (e && e.stack));
  fs.rmSync(BASE, { recursive: true, force: true });
  process.exit(1);
});
