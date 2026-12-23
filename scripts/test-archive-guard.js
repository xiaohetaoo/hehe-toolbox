'use strict';
const { t, done, readMain } = require('./lib/harness');
/* segFromHandler 统一到 scripts/lib/seg-from-handler.js —— 见那里的文件头说明。 */
const { segFromHandler, handlerIndex } = require('./lib/seg-from-handler');
/* rmDir 统一到 scripts/lib/test-fs.js —— 见那里的文件头说明。 */
const { rmDir } = require('./lib/test-fs');
/* lib/archive-guard.js 的单元测试：恶意条目必须被拒，正常条目必须放行。
 * 用法：node scripts/test-archive-guard.js
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');
/* 主进程全部源码（22 号用例要点名 seven:extract 的实现）。 */
const mainSrc = readMain({ raw: true });
const ROOT = path.join(__dirname, '..');
const guard = require('../lib/archive-guard');

function expectCode(fn, code) {
  let got = null;
  try { fn(); } catch (e) { got = e.code || 'NO_CODE'; }
  assert.strictEqual(got, code, '期望错误码 ' + code + '，实际 ' + got);
}

/* ---------- 应当拒绝 ---------- */


function extractZipCompress() {
  const i = handlerIndex(mainSrc, 'zip:compress');
  const j = handlerIndex(mainSrc, 'zip:extract');
  assert.ok(i > 0 && j > i, '找不到 zip:compress');
  const open = mainSrc.indexOf('{', i);
  /* 从 handler 的 `{` 到 `});` 之间：按括号配对找结束，避免正则跨块。 */
  let depth = 0, end = -1;
  for (let k = open; k < j; k++) {
    const c = mainSrc[k];
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) { end = k; break; } }
  }
  assert.ok(end > open, '找不到 zip:compress 的函数体结尾');
  const body = mainSrc.slice(open + 1, end);
  return new AsyncFunction('e', 'paths', 'outZip', 'fs', 'fsp', 'path', 'pathGuard', 'AdmZip', 'tempNames', 'zipLarge', body);
}

/* zip:compress 的 handler 体是 async 的，抽出来时要包成 AsyncFunction。 */
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

t('路径穿越 ../', () => expectCode(
  () => guard.inspectEntries([{ name: '../../Windows/win.ini', size: 1 }]), 'PATH_TRAVERSAL'));

t('路径穿越 反斜杠', () => expectCode(
  () => guard.inspectEntries([{ name: '..\\..\\x.txt', size: 1 }]), 'PATH_TRAVERSAL'));

t('嵌套穿越 a/../../b', () => expectCode(
  () => guard.inspectEntries([{ name: 'a/../../b.txt', size: 1 }]), 'PATH_TRAVERSAL'));

t('绝对路径 C:', () => expectCode(
  () => guard.inspectEntries([{ name: 'C:/Windows/win.ini', size: 1 }]), 'ABS_PATH'));

t('绝对路径 前导斜杠', () => expectCode(
  () => guard.inspectEntries([{ name: '/etc/passwd', size: 1 }]), 'ABS_PATH'));

t('UNC 路径', () => expectCode(
  () => guard.inspectEntries([{ name: '\\\\server\\share\\a.txt', size: 1 }]), 'UNC_PATH'));

t('NTFS 附加数据流', () => expectCode(
  () => guard.inspectEntries([{ name: 'a.txt:hidden', size: 1 }]), 'ADS'));

t('设备名 CON', () => expectCode(
  () => guard.inspectEntries([{ name: 'CON', size: 1 }]), 'DEVICE_NAME'));

t('设备名 nul.txt', () => expectCode(
  () => guard.inspectEntries([{ name: 'sub/nul.txt', size: 1 }]), 'DEVICE_NAME'));

t('尾点文件 a.', () => expectCode(
  () => guard.inspectEntries([{ name: 'a.', size: 1 }]), 'TRAILING_DOT'));

t('符号链接', () => expectCode(
  () => guard.inspectEntries([{ name: 'link', isSymlink: true }]), 'SYMLINK'));

t('硬链接', () => expectCode(
  () => guard.inspectEntries([{ name: 'hl', isHardLink: true }]), 'HARDLINK'));

t('大小写冲突', () => expectCode(
  () => guard.inspectEntries([{ name: 'a.txt', size: 1 }, { name: 'A.TXT', size: 1 }]), 'CASE_CONFLICT'));

t('文件/目录冲突', () => expectCode(
  () => guard.inspectEntries([{ name: 'a', size: 1 }, { name: 'a/b.txt', size: 1 }]), 'FILE_DIR_CONFLICT'));

t('条目数超限', () => {
  const many = Array.from({ length: 12 }, (_, i) => ({ name: 'f' + i + '.txt', size: 1 }));
  expectCode(() => guard.inspectEntries(many, { maxEntries: 10 }), 'TOO_MANY_ENTRIES');
});

t('目录太深', () => {
  const deep = Array.from({ length: 6 }, (_, i) => 'd' + i).join('/') + '/f.txt';
  expectCode(() => guard.inspectEntries([{ name: deep, size: 1 }], { maxDepth: 3 }), 'TOO_DEEP');
});

t('累计体积超限', () => expectCode(
  () => guard.inspectEntries([{ name: 'a.bin', size: 1000 }, { name: 'b.bin', size: 1000 }], { maxTotalBytes: 1500 }),
  'TOO_LARGE'));

t('非法字符 ?', () => expectCode(
  () => guard.inspectEntries([{ name: 'a?b.txt', size: 1 }]), 'ILLEGAL_CHAR'));

/* ---------- 应当放行 ---------- */
t('普通文件放行', () => {
  const r = guard.inspectEntries([{ name: 'a.txt', size: 10 }, { name: 'dir/b.txt', size: 20 }]);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.entries.length, 2);
  assert.strictEqual(r.totalBytes, 30);
});

t('中文与空格路径放行', () => {
  const r = guard.inspectEntries([{ name: '我的 文档/说明.txt', size: 5 }]);
  assert.strictEqual(r.ok, true);
});

t('空目录放行', () => {
  const r = guard.inspectEntries([{ name: 'dir/', isDir: true }, { name: 'dir/a.txt', size: 1 }]);
  assert.strictEqual(r.ok, true);
});

t('./ 前缀被归一化后放行', () => {
  const r = guard.inspectEntries([{ name: './a.txt', size: 1 }]);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.entries[0].name, 'a.txt');
});

t('根条目 . 被忽略', () => {
  const r = guard.inspectEntries([{ name: '.', isDir: true }, { name: 'a.txt', size: 1 }]);
  assert.strictEqual(r.entries.length, 1);
});

t('同名不同目录不冲突', () => {
  const r = guard.inspectEntries([{ name: 'a/x.txt', size: 1 }, { name: 'b/x.txt', size: 1 }]);
  assert.strictEqual(r.ok, true);
});

/* ---------- resolveTarget 最后一道防线 ---------- */
t('resolveTarget 拦住穿越', () => expectCode(
  () => guard.resolveTarget('D:/out', '../evil.txt'), 'ESCAPE'));

t('resolveTarget 正常路径通过', () => {
  const root = path.resolve('D:/zcode/hehe');
  const tgt = guard.resolveTarget(root, 'sub/a.txt');
  assert.ok(tgt.startsWith(root + path.sep), '应落在 root 之内: ' + tgt);
});

t('4a zip:compress 行为：两个不同目录下的同名子目录，内容都要保留', async () => {
  let AdmZip;
  try { AdmZip = require(path.join(ROOT, 'node_modules', 'adm-zip')); }
  catch (e) {
    /* 【依赖缺失要显式报出来，不能静默 return】
     * 原来只打一行 5 个空格缩进的「跳过：没有 adm-zip」然后 return ——
     * CI 的 `grep -E '^(FAIL|SKIP) '` 抓不到，这两条会静默消失。
     * adm-zip 是 package.json 的正式 dependency，缺了说明环境坏了，
     * 不该悄悄跳过（那样「zip 同名子目录互相覆盖」这个 P1 缺陷就没人看着了）。 */
    console.log('SKIP 缺少 adm-zip 依赖，zip 同名子目录合并的行为未被测到（请检查 npm ci）');
    return;
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r12x-zip-'));
  try {
    const a = path.join(dir, 'A', 'docs');
    const b = path.join(dir, 'B', 'docs');
    fs.mkdirSync(a, { recursive: true });
    fs.mkdirSync(b, { recursive: true });
    fs.writeFileSync(path.join(a, 'x.txt'), 'AAAA');
    fs.writeFileSync(path.join(b, 'x.txt'), 'BBBB');
    const out = path.join(dir, 'o.zip');

    const run = extractZipCompress();
    await run(null, [a, b], out, fs, fs.promises, path,
      require(path.join(ROOT, 'lib', 'path-guard')), AdmZip, require(path.join(ROOT, 'lib', 'temp-names')),
      require(path.join(ROOT, 'lib', 'zip-large')));

    const zip = new AdmZip(out);
    const names = zip.getEntries().map((x) => x.entryName);
    assert.strictEqual(names.length, 2, '两个目录应各留一个条目，实际：' + JSON.stringify(names));
    const bodies = names.map((n) => zip.getEntry(n).getData().toString()).sort();
    assert.deepStrictEqual(bodies, ['AAAA', 'BBBB'],
      '两份内容必须都在，实际：' + JSON.stringify(bodies) + '（条目 ' + JSON.stringify(names) + '）');
  } finally { rmDir(dir); }
});

t('4b zip:compress：顶层同名*文件*的去重没有被这次改动破坏', async () => {
  let AdmZip;
  try { AdmZip = require(path.join(ROOT, 'node_modules', 'adm-zip')); }
  catch (e) { return; }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r12x-zip2-'));
  try {
    const d1 = path.join(dir, 'p1'); const d2 = path.join(dir, 'p2');
    fs.mkdirSync(d1, { recursive: true }); fs.mkdirSync(d2, { recursive: true });
    fs.writeFileSync(path.join(d1, 'same.txt'), 'ONE');
    fs.writeFileSync(path.join(d2, 'same.txt'), 'TWO');
    const out = path.join(dir, 'o.zip');
    const run = extractZipCompress();
    await run(null, [path.join(d1, 'same.txt'), path.join(d2, 'same.txt')], out,
      fs, fs.promises, path, require(path.join(ROOT, 'lib', 'path-guard')), AdmZip,
      require(path.join(ROOT, 'lib', 'temp-names')), require(path.join(ROOT, 'lib', 'zip-large')));
    const zip = new AdmZip(out);
    const bodies = zip.getEntries().map((x) => x.getData().toString()).sort();
    assert.deepStrictEqual(bodies, ['ONE', 'TWO'], '同名文件必须各自保留，实际：' + JSON.stringify(bodies));
  } finally { rmDir(dir); }
});

/* ==================== 5. cmpVer 与预发布后缀 ==================== */

t('22 seven:extract：失败回滚要把条目搬回 staging，不能直接删', () => {
  /* 直接删的风险：uniqueTarget 的存在性判断若因权限/瞬时错误失准，
   * rm 掉的可能是用户原有文件 —— 解压失败反毁数据。 */
  const seg = segFromHandler(mainSrc, 'seven:extract');
  /* 锁的是「zip:extract 回滚时先 rm 再 rename」这个数据丢失回归：
     * 反序 rm 已搬出的条目，一旦中途失败，原压缩包里的内容已经被删掉了。
     * 只能看源码形态 —— 真触发要构造「解压到一半失败」的损坏包。 */
  /* 锁的是「zip:extract 回滚时先 rm 再 rename」这个数据丢失回归：
     * 反序 rm 已搬出的条目，一旦中途失败，原压缩包里的内容已经被删掉了。
     * 只能看源码形态 —— 真触发要构造「解压到一半失败」的损坏包。 */
  assert.ok(!/for \(const dst of movedTo\.reverse\(\)\) \{\s*try \{ await fsp\.rm\(dst/.test(seg),
    '回滚仍在直接 rm(dst)');
  /* 锁的是「回滚必须把已搬出的条目改名回 staging 而不是删掉」——
     * 改名可逆，删掉不可逆。真跑要造一个中途失败的解压过程。 */
  /* 锁的是「回滚必须把已搬出的条目改名回 staging 而不是删掉」——
     * 改名可逆，删掉不可逆。真跑要造一个中途失败的解压过程。 */
  assert.ok(/await fsp\.rename\(dst, back\)/.test(seg), '应把已搬出的条目改名回 staging');
});

/* ==================== 23. svc:action 失败识别 ==================== */

t('34 archive-guard：先文件后目录的顺序也要拦住冲突', () => {
  const AGr = require(path.join(ROOT, 'lib', 'archive-guard'));
  /* 条目顺序由压缩包作者控制：先 a/b.txt 再 a（文件），后者需要 a 是文件、
   * 前者需要 a 是目录 —— 这样的包必须被预检拒掉。 */
  for (const list of [
    [{ name: 'a', isDir: false, size: 1 }, { name: 'a/b', isDir: false, size: 1 }],
    [{ name: 'a/b', isDir: false, size: 1 }, { name: 'a', isDir: false, size: 1 }],
  ]) {
    assert.throws(() => AGr.inspectEntries(list), /FILE_DIR_CONFLICT|文件|目录/,
      '顺序 ' + JSON.stringify(list.map((x) => x.name)) + ' 的冲突包应被拒');
  }
});

t('35 archive-guard：先文件后同名目录条目也要拒绝', () => {
  const AGr = require(path.join(ROOT, 'lib', 'archive-guard'));
  /* 锁的是：checkEntryName 对没有尾斜杠的目录条目 `a` 与文件 `a` 不判
   * 大小写冲突（seenLower 同名不报）；旧逻辑只查 fileDirs→dirLike 一个方向，
   * 先文件后目录能通过预检，解压到一半才写盘失败。 */
  assert.throws(() => AGr.inspectEntries([
    { name: 'a', isDir: false, size: 1 },
    { name: 'a', isDir: true, size: 0 },
  ]), /FILE_DIR_CONFLICT|文件|目录/, '先文件后目录同名应被拒');
});

/* ==================== 36. archive-guard：坏大小 fail closed ==================== */

t('36 archive-guard：文件缺大小/坏大小不能退化成 0 绕过上限', () => {
  const AGr = require(path.join(ROOT, 'lib', 'archive-guard'));
  /* 锁的是：`Number(raw.size) || 0` 把 undefined/''/NaN 都当成 0。
   * 一个没有大小字段的文件条目会绕过单条与累计上限，而 adm-zip 可能
   * 仍按归档里的真实声明分配内存 —— 安全预检必须 fail closed。 */
  for (const bad of [
    { name: 'a.bin' },
    { name: 'b.bin', size: '' },
    { name: 'c.bin', size: '   ' },
    { name: 'd.bin', size: 'abc' },
    { name: 'e.bin', size: Infinity },
    { name: 'f.bin', size: NaN },
  ]) {
    assert.throws(() => AGr.inspectEntries([bad]), /BAD_SIZE|解压大小/,
      '大小坏条目应被拒：' + JSON.stringify(bad));
  }
  /* 目录没有 size 是合法的；0 字节文件也是合法的。 */
  assert.strictEqual(AGr.inspectEntries([{ name: 'dir/', isDir: true }]).ok, true);
  assert.strictEqual(AGr.inspectEntries([{ name: 'empty.txt', size: 0 }]).ok, true);
});

/* ==================== 37. archive-guard：同名条目（补丁覆盖） ==================== */

t('37 archive-guard：同名文件条目出现两次必须拒绝', () => {
  const AGr = require(path.join(ROOT, 'lib', 'archive-guard'));
  /* 锁的是：zip 允许两个条目同名，解压器取第一个还是最后一个由实现决定 ——
   * 「先放一个正常的、再放一个同名替换内容」是补丁覆盖的典型形态，
   * 预检必须拒绝，而不是替用户猜哪一份是对的。 */
  assert.throws(
    () => AGr.inspectEntries([{ name: 'a.txt', size: 1 }, { name: 'a.txt', size: 9 }]),
    /DUPLICATE_ENTRY|重复/, '同名文件条目没有被拒绝');
  /* 目录条目重复是幂等的，不能因此拒掉正常包（a/ 出现两次没有区别）。 */
  assert.strictEqual(
    AGr.inspectEntries([{ name: 'a/', isDir: true }, { name: 'a/', isDir: true }, { name: 'a/b.txt', size: 1 }]).ok,
    true, '重复的目录条目被误拒');
});

/* ==================== 38. archive-guard：7z -slt 目录解析与边界输入 ==================== */

t('38 archive-guard：7z -slt 目录解析（正常列表、空块、坏字段、链接、压缩比）', () => {
  const AGr = require(path.join(ROOT, 'lib', 'archive-guard'));
  /* 7z 的 -slt -ba 输出按空行分块；这里的每一条都是解析器必须拒绝或放行的真实形态。 */
  const seven = (text, archiveBytes, limits) => AGr.inspectSevenListing(text, archiveBytes, limits);
  // 正常：目录块 + 文件块；空块/空行被忽略；目录 Folder=+ 不需要 Size；文件块带 Packed Size 供压缩比判断。
  const okText = [
    'Path = sub',
    'Folder = +',
    'Attributes = D',
    'Size = 0',
    'Packed Size = 0',
    '',
    '   ',
    'Path = sub/file.txt',
    'Folder = -',
    'Size = 100',
    'Packed Size = 100',
    'Attributes = A',
    '',
  ].join('\r\n');
  const ok = seven(okText, 500);
  assert.strictEqual(ok.ok, true, '正常 7z 列表应放行');
  assert.deepStrictEqual(ok.entries.map((e) => e.name), ['sub', 'sub/file.txt']);
  assert.strictEqual(ok.entries[0].isDir, true);
  assert.strictEqual(ok.totalBytes, 100);
  // 空文本：没有条目也没有异常。
  assert.strictEqual(seven('   \n', 1).ok, true);
  // 坏行：没有 " = " 分隔符。
  expectCode(() => seven('Path sub/file.txt\nSize = 1', 1), 'BAD_LISTING');
  // 重复字段。
  expectCode(() => seven('Path = a.txt\nPath = b.txt\nSize = 1', 1), 'BAD_LISTING');
  // 缺少有效大小（负数/非数字）与缺少路径。
  expectCode(() => seven('Path = a.txt\nSize = abc', 1), 'BAD_LISTING');
  expectCode(() => seven('Path = a.txt\nSize = -3', 1), 'BAD_LISTING');
  expectCode(() => seven('Size = 1', 1), 'BAD_LISTING');
  // 链接/设备类条目必须拒绝。
  expectCode(() => seven('Path = link\nSize = 1\nSymbolic Link = target', 1), 'SYMLINK');
  expectCode(() => seven('Path = hard\nSize = 1\nHard Link = original', 1), 'HARDLINK');
  expectCode(() => seven('Path = dev\nSize = 1\nAnti = +', 1), 'SPECIAL_ENTRY');
  // 累计压缩比过高：声明 10GB / 压缩包 1KB，远超默认 1000:1。
  expectCode(() => seven('Path = bomb.bin\nSize = 10737418240\nPacked Size = 10', 1024, { maxEntryBytes: 20 * 1024 * 1024 * 1024, maxTotalBytes: 40 * 1024 * 1024 * 1024 }), 'BOMB_RATIO');
  // 单条压缩比（compressedSize 来自 Packed Size）异常也必须拒绝。
  expectCode(() => seven('Path = a.bin\nSize = 100000\nPacked Size = 10', 100000), 'BOMB_RATIO');
});

t('38b archive-guard：normalizeName / resolveTarget 的根目录与边界输入', () => {
  const AGr = require(path.join(ROOT, 'lib', 'archive-guard'));
  assert.strictEqual(AGr.normalizeName(null), '');
  assert.strictEqual(AGr.normalizeName(undefined), '');
  assert.strictEqual(AGr.normalizeName('a\\b\\c.txt'), 'a/b/c.txt');
  // 根目录本身以分隔符结尾（Windows 盘符根 D:\）时不能拼出双分隔符而误判越界。
  const root = path.parse(process.cwd()).root; // 例如 D:\ 或 C:\
  assert.strictEqual(AGr.resolveTarget(root, 'file.txt'), path.join(root, 'file.txt'), '盘符根目标应放行');
  // 普通子目录仍必须拦住向上穿越；盘符根下 ".." 归一后仍是根本身，不算逃逸。
  expectCode(() => AGr.resolveTarget(path.join(root, 'base'), '../escape.txt'), 'ESCAPE');
  // inspectEntries 传入非数组时按空列表处理。
  assert.strictEqual(AGr.inspectEntries(null).ok, true);
  assert.strictEqual(AGr.inspectEntries(undefined).ok, true);
});

t('39 zip worker 解压：嵌套目录、重名冲突保留原文件', async () => {
  const AdmZip = require(path.join(ROOT, 'node_modules', 'adm-zip'));
  const zipLarge = require(path.join(ROOT, 'lib', 'zip-large'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zipw-extract-'));
  try {
    const outDir = path.join(dir, 'out');
    fs.mkdirSync(path.join(outDir, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(outDir, 'sub', 'data.txt'), 'OLD');
    const zipPath = path.join(dir, 'in.zip');
    const z = new AdmZip();
    z.addFile('sub/', Buffer.alloc(0));
    z.addFile('sub/data.txt', Buffer.from('NEW'));
    z.addFile('top.txt', Buffer.from('TOP'));
    z.writeZip(zipPath);
    const res = await zipLarge.extractInWorker({ zipPath, outDir, force: true });
    assert.ok(res && res.engine === 'worker', '应走 worker 解压');
    assert.strictEqual(res.entries, 2);
    assert.strictEqual(await fs.promises.readFile(path.join(outDir, 'sub', 'data.txt'), 'utf8'), 'OLD');
    assert.strictEqual(await fs.promises.readFile(path.join(outDir, 'sub', 'data(1).txt'), 'utf8'), 'NEW');
    assert.strictEqual(await fs.promises.readFile(path.join(outDir, 'top.txt'), 'utf8'), 'TOP');
  } finally { rmDir(dir); }
});

t('40 zip worker 解压：目录联接触发失败后回滚已写文件', async () => {
  const AdmZip = require(path.join(ROOT, 'node_modules', 'adm-zip'));
  const zipLarge = require(path.join(ROOT, 'lib', 'zip-large'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zipw-rollback-'));
  try {
    const outDir = path.join(dir, 'out');
    const outside = path.join(dir, 'outside');
    fs.mkdirSync(outDir);
    fs.mkdirSync(outside);
    fs.symlinkSync(outside, path.join(outDir, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
    const zipPath = path.join(dir, 'in.zip');
    const z = new AdmZip();
    z.addFile('a.txt', Buffer.from('FIRST'));
    z.addFile('linked/b.txt', Buffer.from('SECOND'));
    z.writeZip(zipPath);
    await assert.rejects(
      () => zipLarge.extractInWorker({ zipPath, outDir, force: true }),
      /链接|超出/
    );
    assert.ok(!fs.existsSync(path.join(outDir, 'a.txt')), '失败后已写出的 a.txt 应回滚');
    assert.deepStrictEqual(fs.readdirSync(outside), [], '不能写入联接目录外部');
  } finally { rmDir(dir); }
});

t('41 zip worker 解压：路径穿越在创建目标目录前被拒', async () => {
  const AdmZip = require(path.join(ROOT, 'node_modules', 'adm-zip'));
  const zipLarge = require(path.join(ROOT, 'lib', 'zip-large'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zipw-traversal-'));
  try {
    const outDir = path.join(dir, 'out');
    const zipPath = path.join(dir, 'evil.zip');
    const z = new AdmZip();
    z.addFile('AA/evil.txt', Buffer.from('PAYLOAD'));
    /* addFile 会自行归一化 ../，这里按等长字节改写条目名，模拟恶意压缩包。 */
    const rawZip = z.toBuffer();
    const needle = Buffer.from('AA/evil.txt');
    const repl = Buffer.from('../evil.txt');
    for (let at = rawZip.indexOf(needle); at >= 0; at = rawZip.indexOf(needle, at + repl.length)) {
      repl.copy(rawZip, at);
    }
    fs.writeFileSync(zipPath, rawZip);
    await assert.rejects(
      () => zipLarge.extractInWorker({ zipPath, outDir, force: true }),
      (err) => err && /穿越|预检/.test(err.message) && err.code === 'PATH_TRAVERSAL'
    );
    assert.ok(!fs.existsSync(outDir), '预检失败不应创建输出目录');
    assert.ok(!fs.existsSync(path.join(dir, 'evil.txt')), '不得写出压缩包目录');
  } finally { rmDir(dir); }
});

t('42 zip worker 压缩：同名文件编号、输出已存在拒绝且清理临时文件', async () => {
  const AdmZip = require(path.join(ROOT, 'node_modules', 'adm-zip'));
  const zipLarge = require(path.join(ROOT, 'lib', 'zip-large'));
  const tempNames = require(path.join(ROOT, 'lib', 'temp-names'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zipw-compress-'));
  try {
    const d1 = path.join(dir, 'p1');
    const d2 = path.join(dir, 'p2');
    fs.mkdirSync(d1); fs.mkdirSync(d2);
    const f1 = path.join(d1, 'same.txt');
    const f2 = path.join(d2, 'same.txt');
    fs.writeFileSync(f1, 'ONE');
    fs.writeFileSync(f2, 'TWO');
    const outZip = path.join(dir, 'out.zip');
    const res = await zipLarge.compressInWorker({ paths: [f1, f2], outZip, tempNames, force: true });
    assert.ok(res && res.engine === 'worker', '应走 worker 压缩');
    const z = new AdmZip(outZip);
    const names = z.getEntries().map((e) => e.entryName).sort();
    assert.deepStrictEqual(names, ['same(1).txt', 'same.txt']);
    const bodies = names.map((n) => z.getEntry(n).getData().toString()).sort();
    assert.deepStrictEqual(bodies, ['ONE', 'TWO']);

    const existing = path.join(dir, 'existing.zip');
    fs.writeFileSync(existing, 'KEEP');
    await assert.rejects(
      () => zipLarge.compressInWorker({ paths: [f1, f2], outZip: existing, tempNames, force: true }),
      /输出文件已存在/
    );
    assert.strictEqual(await fs.promises.readFile(existing, 'utf8'), 'KEEP', '已有输出文件不能被覆盖');
    const leftovers = fs.readdirSync(dir).filter((n) => n.includes('.ziptmp-'));
    assert.deepStrictEqual(leftovers, [], '失败后不应残留临时压缩文件');
  } finally { rmDir(dir); }
});

t('43 zip worker 调度阈值与禁用回退', async () => {
  const zipLarge = require(path.join(ROOT, 'lib', 'zip-large'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zipw-threshold-'));
  try {
    const f1 = path.join(dir, 'a.txt');
    const f2 = path.join(dir, 'b.txt');
    fs.writeFileSync(f1, 'A'); fs.writeFileSync(f2, 'B');
    assert.strictEqual(await zipLarge.shouldUseWorkerCompress({ paths: [f1] }), false, '单个小文件应留在主线程');
    assert.strictEqual(await zipLarge.shouldUseWorkerCompress({ paths: [f1, f2] }), true, '多源压缩应走 worker');
    const zipPath = path.join(dir, 'small.zip');
    const AdmZip = require(path.join(ROOT, 'node_modules', 'adm-zip'));
    const z = new AdmZip(); z.addFile('a.txt', Buffer.from('A')); z.writeZip(zipPath);
    assert.strictEqual(await zipLarge.extractInWorker({ zipPath, outDir: path.join(dir, 'o') }), null, '小压缩包应留在主线程');
    assert.strictEqual(await zipLarge.compressInWorker({ paths: [f1, f2], outZip: path.join(dir, 'x.zip'), tempNames: require(path.join(ROOT, 'lib', 'temp-names')), force: true, useWorker: false }), null, '显式禁用应返回 null 回退');
    assert.ok(!fs.existsSync(path.join(dir, 'x.zip')));

    /* 超过 2MB 的压缩包自动交给 worker 解压。 */
    const crypto = require('crypto');
    const bigZip = path.join(dir, 'big.zip');
    const zBig = new AdmZip();
    zBig.addFile('big.bin', crypto.randomBytes(2 * 1024 * 1024 + 65536));
    zBig.writeZip(bigZip);
    assert.ok(fs.statSync(bigZip).size >= zipLarge.ZIP_WORKER_MIN_BYTES, '测试包应达到 worker 阈值');
    const bigOut = path.join(dir, 'bigout');
    const bigRes = await zipLarge.extractInWorker({ zipPath: bigZip, outDir: bigOut });
    assert.ok(bigRes && bigRes.engine === 'worker', '大压缩包应自动走 worker 解压');
    assert.strictEqual(bigRes.entries, 1);
    assert.strictEqual(fs.statSync(path.join(bigOut, 'big.bin')).size, 2 * 1024 * 1024 + 65536);
  } finally { rmDir(dir); }
});

t('44 zip worker 入口与执行器可直接引用', () => {
  const runner = require('../lib/zip-worker-run');
  const extractLib = require('../lib/zip-extract');
  assert.strictEqual(typeof runner.runZipWorker, 'function');
  assert.ok(runner.ZIP_WORKER_MIN_BYTES > 0);
  assert.strictEqual(typeof extractLib.createZipExtractContext, 'function');
  assert.strictEqual(typeof extractLib.extractZipEntries, 'function');
  assert.ok(fs.existsSync(path.join(ROOT, 'lib', 'zip-worker.js')), 'worker 入口脚本应存在');
});

t('45 zip worker 解压超时被强杀后回滚本次写入，保留解压前已存在的同名文件', async () => {
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'ziptimeout-'));
  try {
    const AdmZip = require('adm-zip');
    const crypto = require('crypto');
    const zipLarge = require('../lib/zip-large');
    const zp = path.join(dir, 'big.zip');
    const z = new AdmZip();
    for (let i = 0; i < 300; i++) z.addFile('d' + i + '/f' + i + '.bin', crypto.randomBytes(500000));
    z.addFile('keep.txt', Buffer.from('IN-ZIP'));
    z.writeZip(zp);
    const outDir = path.join(dir, 'out');
    fs.mkdirSync(outDir);
    fs.writeFileSync(path.join(outDir, 'pre-existing.txt'), 'USER-FILE');
    fs.writeFileSync(path.join(outDir, 'keep.txt'), 'USER-KEEP');
    let timedOut = false;
    try {
      await zipLarge.extractInWorker({ zipPath: zp, outDir, force: true, timeoutMs: 200 });
    } catch (e) {
      timedOut = e && e.code === 'ZIP_WORKER_TIMEOUT';
    }
    assert.ok(timedOut, '200ms 内解压 150MB 应触发超时强杀');
    const names = fs.readdirSync(outDir).sort();
    assert.deepStrictEqual(names, ['keep.txt', 'pre-existing.txt'], '超时后不得残留半解压的新文件或子目录，实际 ' + JSON.stringify(names));
    assert.strictEqual(await fs.promises.readFile(path.join(outDir, 'pre-existing.txt'), 'utf8'), 'USER-FILE');
    assert.strictEqual(await fs.promises.readFile(path.join(outDir, 'keep.txt'), 'utf8'), 'USER-KEEP', '解压前已存在的同名文件绝不能被删');
  } finally { rmDir(dir); }
});

done();
