'use strict';
const { createSuite, assert, srcText, extractFn } = require('./lib/harness');
const { t, done } = createSuite({ order: 'sequential' });
const fs = require('fs'), path = require('path'), os = require('os');
const { EventEmitter } = require('events');
const { promisify } = require('util');
const execFile = promisify(require('child_process').execFile);
const AdmZip = require('adm-zip');
const guard = require('../lib/archive-guard');
const archiveProcess = require('../lib/archive-process');
const pathGuard = require('../lib/path-guard');
const CH = require('../lib/channels').CHANNELS;
const { segFromHandler } = require('./lib/seg-from-handler');
const { rmDir } = require('./lib/test-fs');
const { scanBrace } = require('../lib/src-scan');
const source = srcText('main.js', { raw: true }) + String.fromCharCode(10) + (function(){var o=[],P=["ipc/sys-info.js","ipc/exec-process.js","ipc/file-search.js","ipc/update.js","ipc/scheduler.js","ipc/office-convert.js","ipc/seven-zip.js"];for(var i=0;i<P.length;i++){try{o.push(srcText(P[i], { raw: true }));}catch(e){}}return o.join(String.fromCharCode(10));})();
async function temporary(run) {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'hehe-archive-limits-'));
  try { await run(root); } finally { rmDir(root); }
}
function listing(name, size, packed = 0) {
  return `Path = ${name}\nSize = ${size}\nPacked Size = ${packed}\nAttributes = A\n`;
}
function extractor(runSeven) {
  let extract;
  const uniqueTarget = new Function('path', 'pathGuard', 'pathExists',
    extractFn(source, 'async function uniqueTarget(') + ';return uniqueTarget;')(
    path, pathGuard, async p => fs.existsSync(p));
  new Function('handle', 'CH', 'findSevenFull', 'sevenZa', 'fsp', 'tempNames', 'runSeven',
    'archiveGuard', 'pathGuard', 'path', 'uniqueTarget', 'fsOps', 'fs', 'withFlow',
    extractFn(source, 'async function scanDirForGuard(') + '\n' + segFromHandler(source, 'seven:extract') + ');')(
    (ch, fn) => { extract = fn; }, CH, () => require('7zip-bin').path7za, null, fs.promises,
    require('../lib/temp-names'), runSeven, guard, pathGuard, path, uniqueTarget,
    require('../lib/fs-ops'), fs, require('../lib/flow-state').withFlow);
  return extract;
}
function zipExtractor() {
  const handlers = {};
  /* 【ctx 必须带 nextJobSeq】fs-ops 现在会把长任务（哈希/加解密/分割/合并）登记进
   * 任务表，id 靠 ctx.nextJobSeq() 生成；空 ctx 会让注册直接抛 TypeError。 */
  let seq = 0;
  require('../ipc/fs-ops')({ nextJobSeq: () => ++seq }, { handle: (ch, fn) => { handlers[ch] = fn; }, send: () => {},
    jobs: new Map(), fmtErr: String, setLatestCancelable: () => {}, fs, fsp: fs.promises, path, os,
    crypto: require('crypto'), shell: {}, AdmZip, pathGuard, tempNames: require('../lib/temp-names'),
    fsOps: require('../lib/fs-ops'), archiveGuard: guard,
    uniqueTarget: async (parent, name) => path.join(parent, name), isOwnTempName: () => false });
  return handlers[CH.ZIP.EXTRACT];
}
t('7z 清单支持中文和目录，缺少大小、重复字段、链接均拒绝', () => {
  const result = guard.inspectSevenListing('Path = 子目录\nSize = 0\nAttributes = D\n\n' + listing('子目录/文件.txt', 4, 4), 100);
  assert.strictEqual(result.totalBytes, 4);
  for (const text of ['Path = file\nAttributes = A\n', listing('file', 4) + 'Size = 5\n',
    listing('file', 4) + 'Symbolic Link = outside\n', listing('file', 4) + 'Hard Link = outside\n']) {
    assert.throws(() => guard.inspectSevenListing(text, 100));
  }
});
t('7z 清单检查单条和固实压缩累计压缩比', () => {
  assert.throws(() => guard.inspectSevenListing(listing('bomb', 20000, 1), 100), { code: 'BOMB_RATIO' });
  assert.throws(() => guard.inspectSevenListing(listing('a', 60000) + '\n' + listing('b', 60000), 100), { code: 'BOMB_RATIO' });
});
t('实际输出检查大小、数量、目录层级及目录联接', () => temporary(async root => {
  await fs.promises.writeFile(path.join(root, 'file'), Buffer.alloc(32));
  assert.deepStrictEqual(await archiveProcess.checkOutput(root), { bytes: 32, entries: 1 });
  await assert.rejects(() => archiveProcess.checkOutput(root, { maxEntryBytes: 16 }), { code: 'TOO_LARGE' });
  await assert.rejects(() => archiveProcess.checkOutput(root, { maxTotalBytes: 16 }), { code: 'TOO_LARGE' });
  await assert.rejects(() => archiveProcess.checkOutput(root, { maxEntries: 0 }), { code: 'TOO_MANY_ENTRIES' });
  await fs.promises.mkdir(path.join(root, 'sub'));
  await assert.rejects(() => archiveProcess.checkOutput(root, { maxDepth: 0 }), { code: 'TOO_DEEP' });
  await fs.promises.symlink(path.join(root, 'sub'), path.join(root, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(() => archiveProcess.checkOutput(root), { code: 'SYMLINK' });
}));
function fakeChild(onSpawn) {
  const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
  let kills = 0;
  child.kill = () => { kills++; setImmediate(() => child.emit('close', 1)); return true; };
  return { spawnImpl: () => { if (onSpawn) onSpawn(child); return child; }, kills: () => kills };
}
t('解压看门狗在输出超限时终止模拟子进程', () => temporary(async root => {
  await fs.promises.writeFile(path.join(root, 'file'), Buffer.alloc(32));
  const fake = fakeChild();
  await assert.rejects(() => archiveProcess.extractLimited('mock', [], {
    root, pollMs: 5, timeout: 1000, limits: { maxEntryBytes: 16 }, spawnImpl: fake.spawnImpl,
  }), { code: 'TOO_LARGE' });
  assert.strictEqual(fake.kills(), 1);
}));
t('解压超时终止模拟子进程，成功退出仍复查最终输出', () => temporary(async root => {
  const timeout = fakeChild();
  await assert.rejects(() => archiveProcess.extractLimited('mock', [], {
    root, timeout: 10, spawnImpl: timeout.spawnImpl,
  }), { code: 'TIMEOUT' });
  const success = fakeChild(child => setImmediate(() => child.emit('close', 0)));
  assert.strictEqual((await archiveProcess.extractLimited('mock', [], { root, spawnImpl: success.spawnImpl })).code, 0);
  await fs.promises.writeFile(path.join(root, 'file'), Buffer.alloc(32));
  const fast = fakeChild(child => setImmediate(() => child.emit('close', 0)));
  await assert.rejects(() => archiveProcess.extractLimited('mock', [], {
    root, limits: { maxEntryBytes: 16 }, spawnImpl: fast.spawnImpl,
  }), { code: 'TOO_LARGE' });
}));
t('7z 炸弹在启动解压和创建输出目录之前拒绝', () => temporary(async root => {
  const archive = path.join(root, 'fixture.7z'), outDir = path.join(root, 'out');
  await fs.promises.writeFile(archive, 'fixture');
  const calls = [];
  const extract = extractor(async (bin, args) => { calls.push(args[0]); return { code: 0, stdout: listing('bomb', 10000000, 1) }; });
  await assert.rejects(() => extract({}, { archive, outDir }), { code: 'BOMB_RATIO' });
  assert.deepStrictEqual(calls, ['l']); assert.strictEqual(fs.existsSync(outDir), false);
}));
t('真实 7za 清单与受监测解压能够正常提交中文文件和空目录', () => temporary(async root => {
  const bin = require('7zip-bin').path7za;
  /* 【先探测 7za 能不能用，不能用就明确跳过】
   * 本机 360 等安全软件会把 7zip-bin 的 7za.exe 拦下来：
   * 执行任何子命令都返回 `System ERROR: 拒绝访问`（连 a 建包都失败）。
   * 这不是代码缺陷，也不能为了让测试翻绿而换成系统 7z.exe ——
   * 本用例要验的正是**产品实际使用的那个 7za** 的行为（清单格式、
   * 中文名、空目录），换二进制就换了被测对象。
   * 所以按环境受限处理：README 的约定是「需要特殊环境的脚本」由
   * run-tests.js 归到 skipped。这里在用例内部探测并显式跳过，
   * 避免把「安全软件拦了」误报成「解压逻辑坏了」。 */
  /* 【探测方式：真建一个包】
   * `7za i`（显示信息）在部分构建里不报错，测不出拦截；
   * 真正会失败的是**写文件**那一步（安全软件拦的是文件写入）。
   * 所以直接建一个空包并检查 stderr 里的 ERROR。 */
  const probeDir = path.join(root, 'probe');
  try {
    await fs.promises.mkdir(probeDir, { recursive: true });
    await fs.promises.writeFile(path.join(probeDir, 'a.txt'), 'x');
    const probe = await execFile(bin, ['a', '-y', path.join(root, 'probe.7z'), 'a.txt'],
      { cwd: probeDir, windowsHide: true, encoding: 'utf8' });
    const msg = String((probe && probe.stderr) || '');
    if (/ERROR/i.test(msg)) throw new Error(msg);
  } catch (e) {
    console.log('SKIP  7za 无法执行（多为安全软件拦截）：' + String(e.message || e).split('\n')[0]);
    return;
  }
  const input = path.join(root, 'input'); await fs.promises.mkdir(input);
  await fs.promises.mkdir(path.join(input, '空目录'));
  await fs.promises.writeFile(path.join(input, '中文.txt'), 'archive contents');
  const start = source.indexOf('async function runSeven('), open = source.indexOf(') {', start) + 2;
  const runSeven = new Function('sevenPwdArg', 'archiveProcess', 'runCmd',
    source.slice(start, scanBrace(source, open)) + ';return runSeven;')(
    new Function(extractFn(source, 'function sevenPwdArg(') + ';return sevenPwdArg;')(), archiveProcess,
    async (executable, args) => ({ code: 0, ...(await execFile(executable, args, { windowsHide: true, encoding: 'utf8' })) }));
  const extract = extractor(runSeven);
  for (const password of [null, 'test secret']) {
    const archive = path.join(root, password ? 'encrypted.7z' : 'plain.7z');
    const outDir = path.join(root, password ? 'encrypted-out' : 'plain-out');
    await execFile(bin, ['a', '-y', ...(password ? ['-p' + password, '-mhe=on'] : []), archive, '.'], { cwd: input, windowsHide: true });
    const result = await extract({}, { archive, outDir, password });
    assert.strictEqual(result.entries, 1);
    assert.strictEqual(await fs.promises.readFile(path.join(outDir, '中文.txt'), 'utf8'), 'archive contents');
    assert.strictEqual((await fs.promises.stat(path.join(outDir, '空目录'))).isDirectory(), true);
  }
}));
t('ZIP 声明零大小但包含大量压缩数据时拒绝，真实空文件仍可解压', () => temporary(async root => {
  const zip = new AdmZip(); zip.addFile('bomb', Buffer.alloc(4 * 1024 * 1024));
  const bytes = zip.toBuffer();
  // Forge both local and central CRC/size fields, preserving the compressed data.
  const central = bytes.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  bytes.writeUInt32LE(0, 14); bytes.writeUInt32LE(0, 22);
  bytes.writeUInt32LE(0, central + 16); bytes.writeUInt32LE(0, central + 24);
  const archive = path.join(root, 'forged.zip'), out = path.join(root, 'out');
  await fs.promises.writeFile(archive, bytes);
  await assert.rejects(() => zipExtractor()({}, archive, out));
  assert.strictEqual(fs.existsSync(path.join(out, 'bomb')), false);
  const empty = new AdmZip(); empty.addFile('empty.txt', Buffer.alloc(0));
  empty.writeZip(archive); await zipExtractor()({}, archive, out);
  assert.strictEqual((await fs.promises.stat(path.join(out, 'empty.txt'))).size, 0);
}));
t('AP-B1 extractLimited 伪子进程：synch spawn 失败、stderr 累积、error 事件与轮询失败后重复 stop', async () => {
  const mk = () => {
    const c = new EventEmitter();
    c.stdout = new EventEmitter();
    c.stderr = new EventEmitter();
    c.kill = () => {};
    return c;
  };
  await assert.rejects(
    () => archiveProcess.extractLimited('bin', [], { root: 'unused', spawnImpl: () => { throw new Error('spawn boom'); } }),
    /spawn boom/
  );
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'hehe-ap-'));
  try {
    const child = mk();
    const p = archiveProcess.extractLimited('bin', [], {
      root, pollMs: 5, timeout: 1000,
      spawnImpl: () => {
        setTimeout(() => {
          child.stdout.emit('data', Buffer.from('OUT'));
          child.stderr.emit('data', Buffer.from('ERR'));
          child.emit('close', 0);
        }, 10);
        return child;
      },
    });
    const res = await p;
    assert.strictEqual(res.code, 0);
    assert.ok(res.stdout.includes('OUT'));
    assert.ok(res.stderr.includes('ERR'));

    const child2 = mk();
    child2.kill = () => { throw new Error('kill fail'); };
    await assert.rejects(
      () => archiveProcess.extractLimited('bin', [], {
        root, pollMs: 5, timeout: 1000,
        spawnImpl: () => { setTimeout(() => child2.emit('error', new Error('spawn ENOENT')), 5); return child2; },
      }),
      /spawn ENOENT/
    );

    await fs.promises.writeFile(path.join(root, 'a.txt'), 'x');
    await fs.promises.writeFile(path.join(root, 'b.txt'), 'y');
    const child3 = mk();
    child3.kill = () => { throw new Error('kill fail'); };
    const p3 = archiveProcess.extractLimited('bin', [], {
      root, limits: { maxEntries: 1 }, pollMs: 5, timeout: 1000,
      spawnImpl: () => { setTimeout(() => child3.emit('close', 0), 40); return child3; },
    });
    await assert.rejects(() => p3, (e) => e && e.code === 'TOO_MANY_ENTRIES');

    const root2 = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'hehe-ap2-'));
    try {
      await fs.promises.writeFile(path.join(root2, 'f.txt'), 'content');
      const origLstat = fs.promises.lstat;
      try {
        fs.promises.lstat = async () => { const e = new Error('gone'); e.code = 'ENOENT'; throw e; };
        const r1 = await archiveProcess.checkOutput(root2, {});
        assert.strictEqual(r1.entries, 1);
        assert.strictEqual(r1.bytes, 0);
        fs.promises.lstat = async () => { const e = new Error('denied'); e.code = 'EACCES'; throw e; };
        await assert.rejects(() => archiveProcess.checkOutput(root2, {}), (e) => e && e.code === 'EACCES');
      } finally {
        fs.promises.lstat = origLstat;
      }
    } finally {
      rmDir(root2);
    }
  } finally {
    rmDir(root);
  }
});

t('zip 条目重名编号：目录冲突编号、文件冲突保留扩展名并对大小写去重', () => {
  const { makeUniqueZipEntryName } = require('../lib/zip-entry-names');
  const names = makeUniqueZipEntryName();
  assert.strictEqual(names.uniqEntryDir('Dir'), 'Dir');
  assert.strictEqual(names.uniqEntryDir('dir'), 'dir(1)');
  assert.strictEqual(names.uniqueFileName('a.txt'), 'a.txt');
  assert.strictEqual(names.uniqueFileName('A.TXT'), 'A(1).TXT');
  assert.strictEqual(names.uniqueFileName('.env'), '.env');
  assert.strictEqual(names.uniqueFileName('.env'), '.env(1)');
  assert.strictEqual(names.uniqueFileName('noext'), 'noext');
  assert.strictEqual(names.uniqueFileName('noext'), 'noext(1)');
});

done();
