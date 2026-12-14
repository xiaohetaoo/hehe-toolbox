'use strict';
/* 超大目录 ZIP 的分流逻辑（lib/zip-large.js）。
 *
 * 这段代码只在「单个目录 > 1GB」时接管压缩，日常点不到，所以更要用测试钉住：
 *   · 判定只在「单目录 + 超阈值」成立 —— 多路径/单文件仍走 adm-zip，
 *     否则「同名目录编号」那条语义会被绕过；
 *   · 体积统计要能提前收工（1GB 就够回答"够不够大"，不必把 5GB 数完）；
 *   · 7za 的参数必须是 cwd=父目录 + 目录名，否则条目会变成绝对路径；
 *   · 写盘仍是「临时名 + 二次存在检查 + rename」，失败要删临时文件。
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { t, done } = require('./lib/harness');
const tempNames = require('../lib/temp-names');
const Z = require('../lib/zip-large');

const fsp = fs.promises;

t('ZL1 只有「单目录 + 超阈值」才交给 7za', () => {
  assert.strictEqual(Z.shouldUse7za({ pathCount: 1, isDir: true, bytes: Z.LARGE_DIR_BYTES + 1 }), true);
  assert.strictEqual(Z.shouldUse7za({ pathCount: 1, isDir: true, bytes: Z.LARGE_DIR_BYTES }), false, '正好等于阈值不应切换');
  assert.strictEqual(Z.shouldUse7za({ pathCount: 2, isDir: true, bytes: Z.LARGE_DIR_BYTES * 3 }), false, '多路径必须留给 adm-zip（要做重名编号）');
  assert.strictEqual(Z.shouldUse7za({ pathCount: 1, isDir: false, bytes: Z.LARGE_DIR_BYTES * 3 }), false, '单文件不该走 7za');
});

t('ZL2 体积统计超限即返回，不把整棵大树数完', async () => {
  const readdirCalls = [];
  const fakeFsp = {
    readdir: async (p) => {
      readdirCalls.push(p);
      if (p === 'R') return [{ name: 'a.bin', isFile: () => true, isDirectory: () => false, isSymbolicLink: () => false }];
      return [];
    },
    stat: async () => ({ size: 2000 }),
  };
  const r = await Z.measureDirBytes('R', fakeFsp, path, 1000);
  assert.strictEqual(r.overLimit, true);
  assert.ok(r.bytes > 1000);
  assert.deepStrictEqual(readdirCalls, ['R'], '超限后不应继续遍历子目录');
});

t('ZL3 7za 参数：cwd=父目录、条目名=目录名、输出临时名后改名', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'zl-'));
  const dir = path.join(base, 'src');
  fs.mkdirSync(dir, { recursive: true });
  const outZip = path.join(base, 'out.zip');
  let captured = null;
  const execFileImpl = (bin, args, opts, cb) => {
    captured = { bin, args, opts };
    fs.writeFileSync(args[5], 'dummy');
    cb(null, '', '');
  };
  try {
    const r = await Z.compressDirWith7za({ dir, outZip, fsp, path, tempNames, execFileImpl });
    assert.ok(r && r.engine === '7za');
    assert.strictEqual(captured.opts.cwd, base, 'cwd 必须是父目录');
    assert.strictEqual(captured.args[6], 'src', '最后一个参数应是目录名（不是绝对路径）');
    assert.ok(captured.args.includes('-tzip'), '必须显式 -tzip（临时文件名没有 .zip 后缀）');
    assert.ok(captured.args[5].startsWith(outZip + '.'), '应先写临时文件');
    assert.ok(fs.existsSync(outZip), '成功后应改名到目标路径');
    assert.ok(!fs.existsSync(captured.args[5]), '临时文件应已改名，不应残留');
    assert.strictEqual(r.size, 5);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

t('ZL4 目标已存在时不覆盖，临时文件删除', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'zl-'));
  const dir = path.join(base, 'src');
  fs.mkdirSync(dir, { recursive: true });
  const outZip = path.join(base, 'out.zip');
  fs.writeFileSync(outZip, 'old');
  let tmpPath = null;
  const execFileImpl = (bin, args, opts, cb) => {
    tmpPath = args[5];
    fs.writeFileSync(tmpPath, 'new');
    cb(null, '', '');
  };
  try {
    await assert.rejects(
      () => Z.compressDirWith7za({ dir, outZip, fsp, path, tempNames, execFileImpl }),
      /输出文件已存在/
    );
    assert.strictEqual(await fsp.readFile(outZip, 'utf8'), 'old', '原文件必须保持原样');
    assert.ok(tmpPath && !fs.existsSync(tmpPath), '失败后临时文件应删除');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

t('ZL5 7za 失败：报错带原因、不留临时文件、不产生目标', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'zl-'));
  const dir = path.join(base, 'src');
  fs.mkdirSync(dir, { recursive: true });
  const outZip = path.join(base, 'out.zip');
  let tmpPath = null;
  const execFileImpl = (bin, args, opts, cb) => {
    tmpPath = args[5];
    fs.writeFileSync(tmpPath, 'partial');
    cb(new Error('Command failed'), '', '磁盘空间不足');
  };
  try {
    await assert.rejects(
      () => Z.compressDirWith7za({ dir, outZip, fsp, path, tempNames, execFileImpl }),
      /7za 压缩失败：磁盘空间不足/
    );
    assert.ok(!fs.existsSync(outZip), '不应留下半成品');
    assert.ok(tmpPath && !fs.existsSync(tmpPath), '临时文件应删除');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

t('ZL6 真机：内置 7za 压出来的条目结构与 adm-zip 一致', async () => {
  let bin = null;
  try { bin = require('7zip-bin').path7za; } catch (e) { bin = null; }
  if (!bin || !fs.existsSync(bin)) {
    console.log('SKIP  ZL6 环境里没有 7za，跳过真机校验');
    return;
  }
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'zl-'));
  const dir = path.join(base, 'src');
  fs.mkdirSync(path.join(dir, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'a.txt'), 'hello');
  fs.writeFileSync(path.join(dir, 'sub', 'b.txt'), 'world');
  const outZip = path.join(base, 'out.zip');
  try {
    const r = await Z.compressDirWith7za({ dir, outZip, fsp, path, tempNames });
    assert.ok(r && r.size > 0);
    const AdmZip = require('adm-zip');
    const names = new AdmZip(outZip).getEntries().map((e) => e.entryName).sort();
    assert.deepStrictEqual(names, ['src/', 'src/a.txt', 'src/sub/', 'src/sub/b.txt']);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

t('ZL7 小目录不接管：返回 null，调用方继续走 adm-zip', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'zl-'));
  const dir = path.join(base, 'src');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'a.txt'), 'hello');
  const outZip = path.join(base, 'out.zip');
  try {
    const r = await Z.compressIfLarge({ paths: [dir], outZip, fsp, path, tempNames });
    assert.strictEqual(r, null, '小于 1GB 的目录不应被 7za 接管');
    assert.ok(!fs.existsSync(outZip), '判定阶段不应产出任何文件');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

t('ZL8 多路径/单文件同样不接管', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'zl-'));
  const d1 = path.join(base, 'a');
  const d2 = path.join(base, 'b');
  fs.mkdirSync(d1); fs.mkdirSync(d2);
  const f = path.join(base, 'x.txt');
  fs.writeFileSync(f, 'x');
  try {
    assert.strictEqual(await Z.compressIfLarge({ paths: [d1, d2], outZip: path.join(base, 'o.zip'), fsp, path, tempNames }), null);
    assert.strictEqual(await Z.compressIfLarge({ paths: [f], outZip: path.join(base, 'o2.zip'), fsp, path, tempNames }), null);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

done();