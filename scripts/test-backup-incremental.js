'use strict';
/* 增量备份的行为测试。
 *
 * ============ 锁的是什么 ============
 * 增量必须真的「只复制变化的文件」，而且要保证：
 *   · 没变的文件不重写（否则增量和全量一样慢，等于没做）
 *   · **多出来的旧文件不能被删**（那是历史备份的一部分，删了就回不到过去）
 *   · 变化的文件要更新，且不留半截（.hehe-part 中间态）
 *
 * 这些只能真建目录树验证 —— 断言源码里有 incremental 字样没有意义。
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
/* 用一个只按项目根解析路径的读源码助手：元测试 SA-3 要求读源码走 readSrc，
 * 而不是裸 readFileSync（后者会让「这段实现到底有没有写某句」的判定受注释影响）。 */
const readSrcOf = (rel) => {
  try { return require('./lib/harness').src(rel); } catch (e) { return ''; }
};
const { readText } = require('./lib/harness');

const ROOT = path.resolve(__dirname, '..');

/* 把 fs-backup 的 copyTree 抽出来单独测（与 test-backup-copy.js 同一手法）：
 * 它不依赖 Electron，只需要 fsp/path/normalizeRootForScan。 */
const SRC = readSrcOf('ipc/fs-backup.js');
const start = SRC.indexOf('async function copyTree(');
const end = SRC.indexOf('handle(CH.FS.COPY_TREE');
if (start < 0 || end < 0) { console.log('FAIL  找不到 copyTree 实现'); process.exit(1); }
const body = SRC.slice(start, end);

const fsp = fs.promises;
/* 本测试只用绝对路径，等价于 path.resolve */
const normalizeRootForScan = (p) => path.resolve(String(p || ''));
/* copyTree 新增了 pathGuard.resolveReal 的真实路径复核；普通路径用 path.resolve 顶替。 */
const stubPathGuard = {
  resolveReal: (p) => path.resolve(String(p || '')),
  isProtectedForModify: () => ({ protected: false, reason: '' }),
};

let copyTree = null;
try {
  copyTree = new Function('fsp', 'path', 'normalizeRootForScan', 'pathGuard', 'fs',
    body + '\nreturn copyTree;')(fsp, path, normalizeRootForScan, stubPathGuard, fs);
} catch (e) {
  console.log('FAIL  抽取 copyTree 失败：' + e.message);
  process.exit(1);
}
if (typeof copyTree !== 'function') { console.log('FAIL  copyTree 不是函数'); process.exit(1); }

let pass = 0, fail = 0;
const ta = async (name, fn) => {
  try { await fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

/** 建一个临时工作区（workspace 本地，避免 %TEMP% 被安全软件拦） */
function mkws(tag) {
  /* 【先清掉上一次异常中断留下的工作区】
   * 这个套件在项目根建 .tmp-bak-<tag>-<随机>。正常路径在 finally 里 rmws，
   * 但进程被强杀（跑到一半 Ctrl+C / 上层 runner 超时）、或 rmSync 撞上
   * Windows 文件占用失败时，目录会留在仓库根 —— 上一轮就在根目录里
   * 积了两个 .tmp-bak-inc-*，看起来像源码目录被污染。
   * 只删 10 分钟前的：并发跑同一个套件时不会互删对方正在用的目录。 */
  const prefix = '.tmp-bak-' + tag + '-';
  const STALE_MS = 10 * 60 * 1000;
  try {
    for (const n of fs.readdirSync(ROOT)) {
      if (!n.startsWith(prefix)) continue;
      const p = path.join(ROOT, n);
      try {
        if (Date.now() - fs.statSync(p).mtimeMs > STALE_MS) {
          fs.rmSync(p, { recursive: true, force: true });
        }
      } catch (e) { /* 单个目录清不掉不影响本次 */ }
    }
  } catch (e) { /* 读不了根目录就跳过清理 */ }
  const d = path.join(ROOT, '.tmp-bak-' + tag + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
  fs.mkdirSync(d, { recursive: true });
  return d;
}
function rmws(d) {
  /* 【删不掉要重试一次】Windows 上刚被 ffmpeg / 索引服务摸过的文件
   * 常有短暂占用，rmSync 会整棵树失败并把目录留在仓库根。
   * 一次重试 + 忽略错误即可；真正的残留交给 mkws 的过期清理兜底。 */
  try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) {
    try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); } catch (e2) {}
  }
}
function write(p, content) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
}
/** 把一个文件的 mtime 设成指定秒数（保证增量判据可复现） */
function setMtime(p, secEpoch) {
  const d = new Date(secEpoch * 1000);
  fs.utimesSync(p, d, d);
}

(async () => {
  const ws = mkws('inc');
  try {
    const src = path.join(ws, 'src');
    const dest = path.join(ws, 'dest');

    /* ---- 准备源：3 个文件 + 1 个子目录 ---- */
    write(path.join(src, 'a.txt'), 'AAA');
    write(path.join(src, 'b.txt'), 'BBB');
    write(path.join(src, 'sub', 'c.txt'), 'CCC');
    setMtime(path.join(src, 'a.txt'), 1700000000);
    setMtime(path.join(src, 'b.txt'), 1700000000);
    setMtime(path.join(src, 'sub', 'c.txt'), 1700000000);

    /* ---- 第一次：全量（dest 不存在，增量模式也等于全量） ---- */
    const r1 = await copyTree(src, dest, { incremental: true });
    await ta('I1 首次增量（dest 不存在）等同全量', async () => {
      assert.ok(fs.existsSync(path.join(dest, 'a.txt')), 'a.txt 没复制');
      assert.ok(fs.existsSync(path.join(dest, 'sub', 'c.txt')), '子目录文件没复制');
      assert.strictEqual(r1.copied, 3, 'copied 应为 3，实际 ' + r1.copied);
      assert.strictEqual(r1.updated, 3, '首次应全部写入，updated 应为 3');
      assert.strictEqual(r1.skippedUnchanged, 0, '首次不该有跳过');
    });

    /* ---- 1b. 复制必须把源文件的 mtime 带过去 ----
     * 增量"跳过没变的文件"全押在 mtime 上。fs.copyFile 在 Windows 上会连
     * 时间戳一起复制、在 Linux/macOS 上不会 —— 靠平台行为等于把增量的正确性
     * 交给运气。这条断言在两种平台上的期望值相同，能抓住"忘了 utimes"。 */
    await ta('I1b 复制后目标的 mtime 与源一致（增量的判据前提）', async () => {
      const srcM = Math.floor(fs.statSync(path.join(src, 'a.txt')).mtimeMs / 1000);
      const dstM = Math.floor(fs.statSync(path.join(dest, 'a.txt')).mtimeMs / 1000);
      assert.strictEqual(dstM, srcM, '目标 mtime 没跟随源（Linux 上会让增量退化为全量）');
      assert.strictEqual(dstM, 1700000000);
    });

    const r2 = await copyTree(src, dest, { incremental: true });
    await ta('I2 源未变时全部跳过（这就是增量的价值）', async () => {
      assert.strictEqual(r2.skippedUnchanged, 3, '应跳过 3 个，实际 ' + r2.skippedUnchanged);
      assert.strictEqual(r2.updated, 0, '不该有写入，实际 ' + r2.updated);
      assert.strictEqual(r2.bytes, 0, '不该有字节写入，实际 ' + r2.bytes);
    });

    /* ---- 第三次：改一个文件的内容与大小 ---- */
    write(path.join(src, 'a.txt'), 'AAAAAA');
    setMtime(path.join(src, 'a.txt'), 1700000120);
    const r3 = await copyTree(src, dest, { incremental: true });
    await ta('I3 变化的文件被更新，其余跳过', async () => {
      assert.strictEqual(r3.skippedUnchanged, 2, '应跳过 2 个，实际 ' + r3.skippedUnchanged);
      assert.strictEqual(r3.updated, 1, '应更新 1 个，实际 ' + r3.updated);
      assert.strictEqual(fs.readFileSync(path.join(dest, 'a.txt'), 'utf8'), 'AAAAAA', '内容没更新');
    });

    /* ---- 第四次：dest 里多出一个"历史文件" ---- */
    write(path.join(dest, 'old-from-last-time.txt'), 'KEEP ME');
    const r4 = await copyTree(src, dest, { incremental: true });
    await ta('I4 增量不删除 dest 里多出来的文件（历史备份要留着）', async () => {
      assert.ok(fs.existsSync(path.join(dest, 'old-from-last-time.txt')),
        '历史文件被删了 —— 那等于毁掉上一次备份');
      assert.strictEqual(fs.readFileSync(path.join(dest, 'old-from-last-time.txt'), 'utf8'), 'KEEP ME');
      assert.strictEqual(r4.updated, 0, '这次没变，不该写入');
    });

    /* ---- 第五次：源里新增文件 ---- */
    write(path.join(src, 'new.txt'), 'NEW');
    setMtime(path.join(src, 'new.txt'), 1700000200);
    const r5 = await copyTree(src, dest, { incremental: true });
    await ta('I5 新增文件被复制，已有的跳过', async () => {
      assert.ok(fs.existsSync(path.join(dest, 'new.txt')), '新增文件没复制');
      assert.strictEqual(r5.updated, 1, '应只写 1 个，实际 ' + r5.updated);
      assert.strictEqual(r5.skippedUnchanged, 3, '应跳过 3 个，实际 ' + r5.skippedUnchanged);
    });

    /* ---- 第六：大小相同但 mtime 变了 → 应视为变化 ---- */
    write(path.join(src, 'b.txt'), 'XXX');          // 同样是 3 字节
    setMtime(path.join(src, 'b.txt'), 1700000300);  // mtime 变了
    const r6 = await copyTree(src, dest, { incremental: true });
    await ta('I6 大小相同但 mtime 变了也要重备', async () => {
      assert.strictEqual(r6.updated, 1, '应更新 1 个，实际 ' + r6.updated);
      assert.strictEqual(fs.readFileSync(path.join(dest, 'b.txt'), 'utf8'), 'XXX', '内容没更新');
    });

    /* ---- 第七：全量模式仍然覆盖原有行为（删掉 dest 重建） ---- */
    const dest2 = path.join(ws, 'dest2');
    write(path.join(dest2, 'stale.txt'), 'STALE');
    const r7 = await copyTree(src, dest2, { incremental: false });
    await ta('I7 全量模式仍会重建目标（不保留多出来的文件）', async () => {
      assert.ok(!fs.existsSync(path.join(dest2, 'stale.txt')), '全量应重建，旧文件不该留');
      assert.ok(fs.existsSync(path.join(dest2, 'a.txt')), '全量没复制到文件');
      assert.strictEqual(r7.incremental, false);
    });

    /* ---- 第八：不留 .hehe-part 中间态 ---- */
    await ta('I8 成功后不残留 .hehe-part 临时文件', async () => {
      const leftovers = [];
      (function walk(d) {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          const p = path.join(d, e.name);
          if (e.isDirectory()) walk(p);
          else if (e.name.includes('.hehe-part') || e.name.includes('.hehe-bak-')) leftovers.push(p);
        }
      })(ws);
      assert.deepStrictEqual(leftovers, [], '残留了临时文件：' + leftovers.join(', '));
    });

    /* ---- 第九：取消时不破坏已有备份 ---- */
    await ta('I9 增量中途取消：已写入的保留，已备份不丢', async () => {
      const dest3 = path.join(ws, 'dest3');
      write(path.join(src, 'aaa.txt'), 'x'.repeat(100));
      await copyTree(src, dest3, { incremental: true });   // 先建一份
      const before = fs.readdirSync(dest3).sort();
      assert.ok(before.length >= 1, '前置备份没建成');
      /* 再跑一次，一进去就取消 */
      let broke = false;
      try {
        await copyTree(src, dest3, { incremental: true, cancel: () => true });
      } catch (e) { broke = true; }
      assert.ok(broke, '取消应当抛错');
      assert.deepStrictEqual(fs.readdirSync(dest3).sort(), before, '取消把已有备份改了');
    });

    /* ---- 第十：目标里恰好有用户自己的 .hehe-part 文件不能被覆盖/删掉 ---- */
    await ta('I10 增量写入不破坏目标目录里同名的 .hehe-part 用户文件', async () => {
      const s10 = path.join(ws, 'src10'), d10 = path.join(ws, 'dest10');
      write(path.join(s10, 'a.txt'), 'one');
      setMtime(path.join(s10, 'a.txt'), 1700000000);
      await copyTree(s10, d10, { incremental: true });
      write(path.join(d10, 'a.txt.hehe-part'), 'USER FILE');
      write(path.join(s10, 'a.txt'), 'ONE2');
      setMtime(path.join(s10, 'a.txt'), 1700000100);
      const r10 = await copyTree(s10, d10, { incremental: true });
      assert.strictEqual(r10.updated, 1, '变化的 a.txt 应更新');
      assert.strictEqual(readText(path.join(d10, 'a.txt')), 'ONE2');
      assert.strictEqual(readText(path.join(d10, 'a.txt.hehe-part')), 'USER FILE',
        '目标里原本就存在的 .hehe-part 用户文件被删/覆盖了');
      const parts = fs.readdirSync(d10).filter((n) => n.includes('.hehe-part'));
      assert.deepStrictEqual(parts, ['a.txt.hehe-part'], '本轮临时件有残留：' + parts.join(', '));
    });

    /* ---- 第十一：目标同名项是目录时不能因 lstat 巧合(0 字节+同 mtime)被当未变跳过 ---- */
    await ta('I11 目标同名目录不能被误判为“未变化”而静默漏备', async () => {
      const s11 = path.join(ws, 'src11'), d11 = path.join(ws, 'dest11');
      write(path.join(s11, 'zero.txt'), '');
      setMtime(path.join(s11, 'zero.txt'), 1700000000);
      await copyTree(s11, d11, { incremental: true });
      fs.rmSync(path.join(d11, 'zero.txt'));
      fs.mkdirSync(path.join(d11, 'zero.txt'));
      setMtime(path.join(d11, 'zero.txt'), 1700000000);
      let err = null;
      try { await copyTree(s11, d11, { incremental: true }); } catch (e) { err = e; }
      assert.ok(err, '目标同名目录应当报错，而不是被 isUnchanged 当成“没变”跳过');
      assert.ok(/复制失败/.test(String(err && err.message)), '错误信息不对：' + (err && err.message));
    });

  } finally {
    rmws(ws);
  }

  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('FAIL  套件异常：' + (e && e.stack)); process.exit(1); });
