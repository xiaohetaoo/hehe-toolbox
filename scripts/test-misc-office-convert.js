'use strict';
/* ipc/office-convert.js 的行为测试（不启动 Electron）。
 *
 * 锁住：Office 状态缓存与 COM 探测、转换参数校验与受保护目录拒绝、
 * LibreOffice 产出文件查找/失败原因、COM 各格式脚本生成/引号转义/失败清理、
 * 以及单条失败不拖垮整批。
 */
const assert = require('assert');
const path = require('path');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

(async () => {
  const cp = require('child_process');
  const fs = require('fs');
  const fsp = require('fs/promises');
  const pgPath = require.resolve('../lib/path-guard');
  const electronPath = require.resolve('electron');
  const officePath = require.resolve('../ipc/office-convert');

  const origSpawnSync = cp.spawnSync;
  const origExists = fs.existsSync;
  const origMkdir = fsp.mkdir;
  const origReaddir = fsp.readdir;
  const origRm = fsp.rm;
  const origPgCache = require.cache[pgPath];
  const origElectronCache = require.cache[electronPath];
  const origOfficeCache = require.cache[officePath];

  const state = {
    existsPaths: new Set(),
    readdirResult: [],
    readdirThrows: false,
    mkdirThrows: false,
    rmCalls: [],
    rmThrows: false,
    spawnCalls: [],
    spawnResult: { stdout: '', stderr: '' },
    protected: false,
    critical: false,
    handlers: new Map(),
    runCmdCalls: [],
    runCmdImpl: async () => ({ code: 0, stdout: '', stderr: '' }),
    psCalls: [],
    psImpl: async () => ({ stdout: 'OK', stderr: '' }),
    moved: [],
    tempRoot: 'C:/TempRoot',
    uniqueTarget: async (dir, base) => path.join(dir, base),
  };

  cp.spawnSync = (...a) => { state.spawnCalls.push(a); return state.spawnResult; };
  fs.existsSync = (p) => state.existsPaths.has(path.normalize(String(p)));
  fsp.mkdir = async (d) => {
    if (state.mkdirThrows) throw new Error('mkdir boom');
    state.existsPaths.add(path.normalize(String(d)));
    return true;
  };
  fsp.readdir = async () => {
    if (state.readdirThrows) throw new Error('readdir boom');
    return state.readdirResult.slice();
  };
  fsp.rm = async (p) => {
    state.rmCalls.push(p);
    if (state.rmThrows) throw new Error('rm boom');
  };
  require.cache[pgPath] = { id: pgPath, filename: pgPath, loaded: true,
    exports: {
      isProtectedForModify: () => ({ protected: state.protected, reason: '系统目录' }),
      isProtectedOutputDir: () => ({ protected: state.protected || state.critical, reason: '系统目录' }),
    } };
  require.cache[electronPath] = { id: electronPath, filename: electronPath, loaded: true,
    exports: { app: { getPath: (k) => k === 'temp' ? state.tempRoot : '' } } };
  delete require.cache[officePath];
  const register = require('../ipc/office-convert');

  const outDir = path.join(process.cwd(), '.tmp-office-out');
  const ctx = {
    handle: (ch, fn) => state.handlers.set(ch, fn),
    runCmd: async (...a) => { state.runCmdCalls.push(a); return state.runCmdImpl(...a); },
    fmtErr: (e) => 'FMT:' + ((e && e.message) || String(e)),
    pathExists: async (p) => state.existsPaths.has(path.normalize(String(p))),
    tempNames: { uniqTmpDir: () => path.join(state.tempRoot, 'stage-1') },
    uniqueTarget: (dir, base) => state.uniqueTarget(dir, base),
    moveFile: async (from, to) => { state.moved.push([from, to]); state.existsPaths.add(path.normalize(to)); },
    ps: async (...a) => { state.psCalls.push(a); return state.psImpl(...a); },
  };
  register(ctx);
  const CH = require('../lib/channels').CHANNELS;

  try {
    /* ---- OFFICE.STATUS ---- */
    state.existsPaths.add(path.normalize('C:\\Program Files\\LibreOffice\\program\\soffice.exe'));
    let status = await state.handlers.get(CH.OFFICE.STATUS)();
    t('OC-1 状态探测返回 LibreOffice 路径与 Office 可用，并命中缓存', () => {
      assert.strictEqual(status.soffice, 'C:\\Program Files\\LibreOffice\\program\\soffice.exe');
      assert.strictEqual(status.office, true);
      assert.strictEqual(state.runCmdCalls.length, 1);
      assert.strictEqual(state.runCmdCalls[0][2].throwOnNonZero, true);
    });
    state.existsPaths.clear();
    status = await state.handlers.get(CH.OFFICE.STATUS)();
    t('OC-2 5 分钟内重复查询复用缓存且返回副本', () => {
      assert.strictEqual(state.runCmdCalls.length, 1);
      assert.strictEqual(status.soffice, 'C:\\Program Files\\LibreOffice\\program\\soffice.exe');
    });
    /* 让缓存过期以覆盖重新探测分支 */
    const realNow = Date.now;
    Date.now = () => realNow() + 400000;
    state.spawnCalls.length = 0;
    state.spawnResult = { stdout: 'INFO\r\nC:\\Tools\\soffice.exe\r\n', stderr: '' };
    state.runCmdImpl = async () => { throw new Error('not installed'); };
    status = await state.handlers.get(CH.OFFICE.STATUS)();
    Date.now = realNow;
    t('OC-3 缓存过期后重新探测：where 命中 soffice 路径，COM 失败记为 false', () => {
      assert.strictEqual(state.spawnCalls.length, 1);
      assert.strictEqual(status.soffice, 'C:\\Tools\\soffice.exe');
      assert.strictEqual(status.office, false);
    });
    state.runCmdImpl = async () => ({ code: 0, stdout: '', stderr: '' });

    /* ---- CONVERT 参数校验 ---- */
    const convert = state.handlers.get(CH.OFFICE.CONVERT);
    const expectReject = async (fn, needle, label) => {
      let msg = '';
      try { await fn(); } catch (e) { msg = e.message; }
      t(label, () => assert.ok(msg.includes(needle), '未拒绝或错误信息不符：' + msg));
    };
    await expectReject(() => convert({}, { files: [], target: 'pdf', outDir }), '请选择要转换的文件', 'OC-4 空文件列表被拒绝');
    await expectReject(() => convert({}, { files: ['a.docx'], target: 'pdf', outDir: '  ' }), '缺少输出目录', 'OC-5 空输出目录被拒绝');
    state.protected = true;
    await expectReject(() => convert({}, { files: ['a.docx'], target: 'pdf', outDir }), '输出目录受系统保护', 'OC-6 受保护输出目录被拒绝');
    state.protected = false;
    state.critical = true;
    await expectReject(() => convert({}, { files: ['a.docx'], target: 'pdf', outDir }), '输出目录受系统保护', 'OC-7 关键目录被拒绝');
    state.critical = false;
    await expectReject(() => convert({}, { files: ['a.docx'], target: '../pdf', outDir }), '目标格式不合法', 'OC-8 目标格式含路径穿越被拒绝');
    await expectReject(() => convert({}, { files: ['a.docx'], target: 'p', outDir }), '目标格式不合法', 'OC-9 目标格式过短被拒绝');

    /* ---- LibreOffice 分支 ---- */
    const stage = path.join(state.tempRoot, 'stage-1');
    state.existsPaths = new Set([
      path.normalize('C:\\Program Files\\LibreOffice\\program\\soffice.exe'),
      path.normalize(path.join(stage, 'a.pdf')),
    ]);
    state.moved.length = 0;
    state.runCmdCalls.length = 0;
    let res = await convert({}, { files: ['a.docx'], target: 'pdf', outDir });
    t('OC-10 LibreOffice 成功转换：移出产物并清理暂存目录', () => {
      assert.strictEqual(res.engine, 'LibreOffice');
      assert.strictEqual(res.results.length, 1);
      assert.strictEqual(res.results[0].ok, true);
      assert.strictEqual(res.results[0].out, path.join(outDir, 'a.pdf'));
      assert.strictEqual(state.moved.length, 1);
      assert.ok(state.runCmdCalls.some((c) => c[1].includes('--convert-to') && c[2].timeout === 180000));
      assert.ok(state.rmCalls.includes(stage));
    });
    await expectReject(() => convert({}, { files: ['-bad.docx'], target: 'pdf', outDir }), '文件名不能以短横线开头', 'OC-10b 短横线开头文件名在整批入口被拒绝');
    await expectReject(() => convert({}, { files: [''], target: 'pdf', outDir }), '文件路径不合法', 'OC-10c 空文件路径在整批入口被拒绝');

    /* 产出名与输入不同：唯一产出文件；多个候选按扩展名选 */
    state.existsPaths = new Set([path.normalize('C:\\Program Files\\LibreOffice\\program\\soffice.exe'), path.normalize(path.join(stage, 'b.pdf'))]);
    state.readdirResult = ['b.docx', 'b.pdf'];
    state.moved.length = 0;
    res = await convert({}, { files: ['b.docx'], target: 'pdf', outDir });
    t('OC-11 预期产出名不存在时从暂存目录找唯一不同名产出', () => {
      assert.strictEqual(res.results[0].ok, true);
      assert.strictEqual(res.results[0].out, path.join(outDir, 'b.pdf'));
    });

    /* 多个候选：按目标扩展名命中 */
    state.existsPaths = new Set([path.normalize('C:\\Program Files\\LibreOffice\\program\\soffice.exe'), path.normalize(path.join(stage, 'target-target.pdf'))]);
    state.readdirResult = ['c.docx', 'other.txt', 'target-target.pdf'];
    state.moved.length = 0;
    res = await convert({}, { files: ['c.docx'], target: 'pdf', outDir });
    t('OC-12 多个候选时按目标扩展名选出正确产出', () => {
      assert.strictEqual(res.results[0].ok, true);
      assert.strictEqual(res.results[0].out, path.join(outDir, 'target-target.pdf'));
    });

    /* 未产出：保留退出码与 stderr/stdout 最后两行；覆盖 readdir 抛错 */
    state.existsPaths = new Set([path.normalize('C:\\Program Files\\LibreOffice\\program\\soffice.exe')]);
    state.readdirThrows = true;
    state.runCmdImpl = async () => ({ code: 7, stdout: 'line1\nline2\n', stderr: 'bad\n' });
    res = await convert({}, { files: ['d.docx'], target: 'pdf', outDir });
    state.readdirThrows = false;
    state.runCmdImpl = async () => ({ code: 0, stdout: '', stderr: '' });
    t('OC-13 soffice 非零退出且未产出时返回退出码与尾部日志', () => {
      assert.strictEqual(res.results[0].ok, false);
      assert.ok(res.results[0].err.includes('转换未产出文件'));
      assert.ok(res.results[0].err.includes('退出码 7'));
      assert.ok(res.results[0].err.includes('bad'));
    });

    /* 无退出码无日志 + mkdir 抛错 */
    state.existsPaths = new Set([path.normalize('C:\\Program Files\\LibreOffice\\program\\soffice.exe')]);
    state.readdirResult = [];
    res = await convert({}, { files: ['e.docx'], target: 'pdf', outDir });
    t('OC-14 未产出且无日志时给出「格式可能不支持」', () => {
      assert.strictEqual(res.results[0].ok, false);
      assert.ok(res.results[0].err.includes('格式可能不支持'));
    });
    state.mkdirThrows = true;
    await expectReject(() => convert({}, { files: ['f.docx'], target: 'pdf', outDir }), 'mkdir boom', 'OC-15 输出目录创建失败直接拒绝整批');
    state.mkdirThrows = false;

    /* ---- COM 分支 ---- */
    state.existsPaths = new Set();
    state.readdirResult = [];
    state.spawnResult = { stdout: '', stderr: '' };
    state.spawnCalls.length = 0;
    state.psCalls.length = 0;
    state.psImpl = async (script) => {
      /* 模拟 COW 产物：按脚本中 SaveAs2/SaveAs/ExportAsFixedFormat 的目标路径落盘 */
      const m = /(?:SaveAs2|SaveAs|ExportAsFixedFormat)\('((?:[^']|'')+)'/.exec(script) || /,'((?:[^']|'')+)'\)/.exec(script);
      if (m) state.existsPaths.add(path.normalize(m[1].replace(/''/g, "'")));
      return { stdout: 'OK', stderr: '' };
    };
    const comFiles = ['a.pdf', "b'quote.docx", 'c.xlsx', 'd.pptx', 'e.odt', "C:/bad'path.pdf"];
    res = await convert({}, { files: comFiles, target: 'pdf', outDir });
    const pdfDoc = await convert({}, { files: ["b'quote.docx"], target: 'pdf', outDir });
    const comScripts = state.psCalls.map((c) => c[0]);
    t('OC-16 无 LibreOffice 时走 Office COM：按格式生成脚本并转义单引号', () => {
      assert.strictEqual(res.engine, 'Office COM');
      assert.strictEqual(res.results[0].ok, false, 'pdf → pdf 不在 COM 支持矩阵');
      assert.ok(res.results[0].err.includes('COM 引擎不支持'));
      assert.strictEqual(pdfDoc.results[0].ok, true);
      assert.ok(comScripts.some((c) => c.includes('Word.Application') && c.includes("b''quote.docx")));
      assert.ok(comScripts.some((c) => c.includes('Excel.Application')));
      assert.ok(comScripts.some((c) => c.includes('PowerPoint.Application')));
      assert.ok(res.results[4].err.includes('COM 引擎不支持'));
    });

    /* pdf -> docx 分支 */
    state.existsPaths = new Set();
    state.psImpl = async (script) => {
      const m = /SaveAs2\('([^']+)'/.exec(script);
      if (m) state.existsPaths.add(path.normalize(m[1]));
      return { stdout: 'OK', stderr: '' };
    };
    res = await convert({}, { files: ['in.pdf'], target: 'docx', outDir });
    t('OC-17 PDF 转 DOCX 走 Word 的 SaveAs2 格式 16', () => {
      assert.strictEqual(res.results[0].ok, true);
      assert.ok(state.psCalls[state.psCalls.length - 1][0].includes('Word.Application'));
      assert.ok(state.psCalls[state.psCalls.length - 1][0].includes('SaveAs2'));
    });

    /* 出错信息与清理 */
    state.existsPaths = new Set();
    state.rmCalls.length = 0;
    state.psImpl = async () => ({ stdout: '部分输出\n第二行', stderr: 'ERR部分' });
    res = await convert({}, { files: ['w.docx'], target: 'pdf', outDir });
    t('OC-18 COM 未产出时清理失败产物并截取 stdout+stderr 尾部', () => {
      assert.strictEqual(res.results[0].ok, false);
      assert.ok(state.rmCalls.includes(path.join(outDir, 'w.pdf')));
      assert.ok(res.results[0].err.length > 0);
      assert.ok(res.results[0].err.length <= 200);
    });
    state.psImpl = async () => { throw new Error('Cannot create Word.Application'); };
    state.rmThrows = true;
    res = await convert({}, { files: ['x.docx'], target: 'pdf', outDir });
    state.rmThrows = false;
    t('OC-19 COM 抛出 COM 创建失败时映射为未安装 Office 提示，清理异常被吞', () => {
      assert.strictEqual(res.results[0].ok, false);
      assert.ok(res.results[0].err.includes('未检测到 Microsoft Office'));
    });
    state.psImpl = async () => { throw new Error('0x80040154 class not registered'); };
    res = await convert({}, { files: ['y.docx'], target: 'pdf', outDir });
    t('OC-20 COM 0x80040154 归因为未安装 Office', () => {
      assert.ok(res.results[0].err.includes('未检测到 Microsoft Office'));
    });
    state.psImpl = async () => { throw new Error('timeout'); };
    res = await convert({}, { files: ['z.docx'], target: 'pdf', outDir });
    t('OC-21 COM 其他异常保留 fmtErr 文本', () => {
      assert.ok(res.results[0].err.includes('FMT:timeout'));
    });

    /* uniqueTarget 失败与空路径 */
    const origUnique = state.uniqueTarget;
    state.uniqueTarget = async () => { throw new Error('taken'); };
    res = await convert({}, { files: ['u.docx', ''], target: 'pdf', outDir });
    state.uniqueTarget = origUnique;
    t('OC-22 uniqueTarget 抛错时返回输出路径非法，空路径被单独拒绝', () => {
      assert.ok(res.results[0].err.includes('输出路径非法'));
      assert.ok(res.results[0].err.includes('FMT:taken'));
      assert.ok(res.results[1].err.includes('文件路径不合法'));
    });
  } finally {
    cp.spawnSync = origSpawnSync;
    fs.existsSync = origExists;
    fsp.mkdir = origMkdir;
    fsp.readdir = origReaddir;
    fsp.rm = origRm;
    if (origPgCache) require.cache[pgPath] = origPgCache; else delete require.cache[pgPath];
    if (origElectronCache) require.cache[electronPath] = origElectronCache; else delete require.cache[electronPath];
    if (origOfficeCache) require.cache[officePath] = origOfficeCache; else delete require.cache[officePath];
  }

  console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});