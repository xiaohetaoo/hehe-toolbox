'use strict';
/* 开发环境（便携运行时）IPC 域行为测试（ipc/env-manager.js）：
 * 通过真实临时目录、注入假命令/下载/用户环境与自定义运行时清单，
 * 覆盖清单安全校验、环境读写与备份恢复、解压安全与安装落盘回滚、
 * 缓存/清理、运行时探测与缓存、终端脚本与残留清扫。 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const cp = require('child_process');
const envCatalog = require('../lib/env-catalog');
const CH = require('../lib/channels').CHANNELS;
const { createSuite, assert } = require('./lib/harness');
const { rmDir } = require('./lib/test-fs');
const { t, done } = createSuite({ order: 'sequential' });
const admZipPath = require.resolve('adm-zip');
const RealAdmZip = require('adm-zip');

const fsp = fs.promises;
const TARGET = require.resolve('../ipc/env-manager');
const origFind = envCatalog.findRuntime;
const origSpawn = cp.spawn;
let spawnImpl = null;
cp.spawn = (...args) => (spawnImpl ? spawnImpl(...args) : origSpawn(...args));

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function makeZip(entries) {
  const zip = new RealAdmZip();
  for (const [name, content] of entries) zip.addFile(name, Buffer.from(content));
  return zip.toBuffer();
}

function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitUntil(fn, tries = 200) {
  for (let i = 0; i < tries; i++) {
    if (fn()) return true;
    await wait(5);
  }
  return fn();
}

class FakeChild extends EventEmitter {
  constructor(cmd, args, opts) {
    super();
    this.cmd = cmd;
    this.args = args;
    this.opts = opts;
    this.unrefCount = 0;
    this.errorHandlers = 0;
  }

  unref() {
    this.unrefCount++;
  }

  on(ev, fn) {
    if (ev === 'error') this.errorHandlers++;
    return super.on(ev, fn);
  }
}

function makeFixture(over = {}) {
  const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'envmod-'));
  const fx = {
    ud,
    handlers: new Map(),
    store: new Map(),
    jobs: new Map(),
    calls: { runCmds: [], downloads: [], moves: [], sent: [], writes: [], storeSets: [], spawns: [], cancelable: [], reads: 0 },
    custom: new Map(),
    buffers: new Map(),
    seq: 0,
    user: {
      path: 'C:\\Windows;C:\\tools',
      pathKind: 'String',
      vars: { JAVA_HOME: 'C:\\old-jdk' },
      varKinds: { JAVA_HOME: 'String' },
    },
  };
  if (over.store) for (const [k, v] of Object.entries(over.store)) fx.store.set(k, v);
  if (over.user) {
    fx.user = Object.assign({}, fx.user, over.user);
    if (over.user.vars) fx.user.vars = Object.assign({}, over.user.vars);
    if (over.user.varKinds) fx.user.varKinds = Object.assign({}, over.user.varKinds);
  }
  if (over.setup) over.setup(ud, fx);

  envCatalog.findRuntime = (id) => fx.custom.get(String(id || '')) || origFind(id);

  fx.addRuntime = (rt, buf) => {
    fx.custom.set(rt.id, rt);
    if (buf) fx.buffers.set(rt.id, buf);
    return rt;
  };
  fx.zipRt = (opts = {}) => {
    const buf = opts.buffer || makeZip([['top/bin/tool.txt', 'hello']]);
    const rt = {
      id: opts.id || 'ziprt',
      name: opts.name || 'Zip RT',
      version: opts.version || '1.0.0',
      url: 'https://example.test/' + (opts.id || 'ziprt') + '.zip',
      sha256: sha256(buf),
      archive: 'zip',
      stripTop: opts.stripTop === undefined ? 1 : opts.stripTop,
      binDirs: opts.binDirs || [''],
      env: opts.env || {},
    };
    return fx.addRuntime(rt, buf);
  };
  fx.fileRt = (archive, opts = {}) => {
    const id = opts.id || (archive + 'rt');
    const buf = opts.buffer || Buffer.from('archive-' + archive + '-' + id);
    const rt = {
      id,
      name: opts.name || 'RT ' + archive,
      version: opts.version || '1.0.0',
      url: 'https://example.test/' + id,
      sha256: sha256(buf),
      archive,
      stripTop: opts.stripTop === undefined ? 1 : opts.stripTop,
      binDirs: opts.binDirs || [''],
      env: opts.env || {},
    };
    return fx.addRuntime(rt, buf);
  };
  fx.archivePath = (rt) => path.join(
    ud, 'envs', 'downloads',
    rt.id + '-' + envCatalog.safeVersion(rt.version) + (rt.archive === 'tar.gz' ? '.tar.gz' : '.' + rt.archive)
  );
  fx.layoutDir = (rt) => envCatalog.installLayout(ud, rt).dir;
  fx.writeArchive = async (rt, buf) => {
    const file = fx.archivePath(rt);
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, buf || fx.buffers.get(rt.id) || Buffer.from('x'));
    return file;
  };
  fx.installRecord = (rt, opts = {}) => {
    const dir = fx.layoutDir(rt);
    fs.mkdirSync(dir, { recursive: true });
    if (opts.writeFile) fs.writeFileSync(path.join(dir, opts.writeFile), 'old');
    const m = fx.store.get('envInstalled') || {};
    m[rt.id] = { version: rt.version, dir, at: 123, sha256: rt.sha256 };
    fx.store.set('envInstalled', m);
    return dir;
  };

  fx.runCmdImpl = over.runCmd || (async () => ({ code: 0, stdout: '', stderr: '' }));
  fx.downloadImpl = over.download || (async (url, dest) => {
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.writeFile(dest, fx.downloadData || Buffer.from('downloaded'));
  });
  fx.moveImpl = over.moveFile || (async (src, dst) => {
    await fsp.rename(src, dst);
    return { moved: true, copied: false };
  });

  const runCmd = async (cmd, args, opts) => {
    fx.calls.runCmds.push({ cmd, args: args.slice(), opts });
    return fx.runCmdImpl(cmd, args, opts, fx);
  };
  const downloadToFile = async (url, dest, jobId, ctrl, label) => {
    fx.calls.downloads.push({ url, dest, jobId, ctrl, label });
    return fx.downloadImpl(url, dest, jobId, ctrl, label, fx);
  };
  const moveFile = async (src, dst) => {
    fx.calls.moves.push([src, dst]);
    return fx.moveImpl(src, dst, fx);
  };
  const userEnvIO = {
    read: async () => {
      fx.calls.reads++;
      const snap = {
        path: fx.user.path,
        pathKind: fx.user.pathKind,
        vars: Object.assign({}, fx.user.vars),
        varKinds: Object.assign({}, fx.user.varKinds),
      };
      if (fx.userReadDelay) await wait(fx.userReadDelay);
      return snap;
    },
    write: async (spec) => {
      fx.calls.writes.push(spec);
      if (fx.writeThrows) throw fx.writeThrows;
      if (spec.pathValue != null) {
        fx.user.path = spec.pathValue;
        fx.user.pathKind = spec.pathKind || 'String';
      }
      for (const v of spec.vars || []) {
        fx.user.vars[v.name] = v.value;
        fx.user.varKinds[v.name] = v.kind || 'String';
      }
      for (const k of spec.removeVars || []) {
        delete fx.user.vars[k];
        delete fx.user.varKinds[k];
      }
    },
  };

  spawnImpl = (cmd, args, opts) => {
    if (fx.spawnThrows) throw fx.spawnThrows;
    const child = new FakeChild(cmd, args, opts);
    const rec = { cmd, args, opts, child };
    fx.calls.spawns.push(rec);
    if (fx.onSpawn) fx.onSpawn(rec, fx);
    return child;
  };

  const deps = {
    handle: (ch, fn) => { fx.handlers.set(ch, fn); },
    send: (ch, payload) => { fx.calls.sent.push([ch, payload]); },
    jobs: fx.jobs,
    nextJobSeq: () => ++fx.seq,
    setLatestCancelable: (fn) => { fx.cancelable = fn; fx.calls.cancelable.push(fn); },
    downloadToFile,
    userDataDir: () => ud,
    runCmd,
    storeGet: (k, d) => (fx.store.has(k) ? fx.store.get(k) : d),
    storeSet: (k, v) => { fx.calls.storeSets.push(k); fx.store.set(k, v); return true; },
    psSingleQuote: (s) => "'" + String(s).replace(/'/g, "''") + "'",
    moveFile,
  };
  if (!over.noUserEnvIO) deps.userEnvIO = over.userEnvIO || userEnvIO;
  delete require.cache[TARGET];
  fx.api = require(TARGET)({}, deps);
  fx.call = (ch, ...args) => {
    const fn = fx.handlers.get(ch);
    if (!fn) throw new Error('missing handler ' + ch);
    return fn({}, ...args);
  };
  fx.cleanup = () => {
    envCatalog.findRuntime = origFind;
    spawnImpl = null;
    try { rmDir(ud); } catch (e) { /* 忽略临时目录清理失败 */ }
  };
  return fx;
}

(async () => {
  await t('ENV1 CATALOG：manifest 仅保留合法目录条目，applied 归一与损坏 store 容错', async () => {
    const fx = makeFixture();
    try {
      const goodDir = path.join(fx.ud, 'envs', 'node', 'v1');
      const envInstalled = {
        node: { version: '1.0', dir: goodDir, at: 7 },
        badOut: { dir: 'C:\\Windows', version: 'x' },
        badEmpty: { dir: '', version: 'x' },
        badSpace: { dir: '   ', version: 'x' },
        badNumber: { dir: 42, version: 'x' },
        badRel: { dir: 'relative\\dir', version: 'x' },
        badRoot: { dir: path.join(fx.ud, 'envs'), version: 'x' },
        badOther: { dir: path.join(fx.ud, 'envs', 'other', 'v1'), version: 'x' },
        badEscape: { dir: path.join(fx.ud, 'envs', 'node', '..', '..', 'C'), version: 'x' },
        nullEntry: null,
        strEntry: 'not-object',
      };
      envInstalled[''] = { dir: goodDir, version: 'x' };
      fx.store.set('envInstalled', envInstalled);
      let r = await fx.call(CH.ENV.CATALOG);
      const node = r.runtimes.find((x) => x.id === 'node');
      assert.deepStrictEqual(node.installed, { version: '1.0', dir: goodDir, at: 7 });
      assert.strictEqual(node.applied, false);
      assert.strictEqual(r.runtimes.find((x) => x.id === 'python').installed, null);
      assert.strictEqual(r.applied, null);
      assert.strictEqual(r.envRoot, path.join(fx.ud, 'envs'));
      for (const badDir of ['', '   ', 42, 'relative\\dir', path.join(fx.ud, 'envs'),
        path.join(fx.ud, 'envs', 'other', 'v1'), path.join(fx.ud, 'envs', 'node', '..', 'downloads'),
        path.join(fx.ud, 'other-outside')]) {
        fx.store.set('envInstalled', { node: { version: 'x', dir: badDir } });
        r = await fx.call(CH.ENV.CATALOG);
        assert.strictEqual(r.runtimes.find((x) => x.id === 'node').installed, null, '不接受目录 ' + badDir);
      }

      fx.store.set('envInstalled', []);
      r = await fx.call(CH.ENV.CATALOG);
      assert.ok(r.runtimes.every((x) => x.installed === null));
      fx.store.set('envInstalled', null);
      r = await fx.call(CH.ENV.CATALOG);
      assert.ok(r.runtimes.every((x) => x.installed === null));

      fx.store.set('envApplied', { ids: ['node', 5, null], entries: ['e1', 4], pathLength: 0, at: 99 });
      r = await fx.call(CH.ENV.CATALOG);
      assert.strictEqual(r.runtimes.find((x) => x.id === 'node').applied, true);
      assert.strictEqual(r.runtimes.find((x) => x.id === 'jdk').applied, false);
      assert.deepStrictEqual(r.applied, { ids: ['node'], pathLength: 0, at: 99 });

      fx.store.set('envApplied', { ids: 'node', entries: 'bad', at: 12 });
      r = await fx.call(CH.ENV.CATALOG);
      assert.deepStrictEqual(r.applied, { ids: [], pathLength: 0, at: 12 });
      for (const bad of [null, [], 'bad', 0]) {
        fx.store.set('envApplied', bad);
        r = await fx.call(CH.ENV.CATALOG);
        assert.strictEqual(r.applied, null);
      }
    } finally { fx.cleanup(); }
  });

  await t('ENV2 APPLY：备份类型/旧形状/新增变量、去重过滤、长 PATH 警告与锁失败恢复', async () => {
    const fx = makeFixture({ user: { path: 'C:\\Windows', pathKind: 'ExpandString', vars: { JAVA_HOME: 'C:\\old-jdk' }, varKinds: { JAVA_HOME: 'ExpandString' } } });
    try {
      const jdk = envCatalog.findRuntime('jdk');
      const jdkDir = fx.installRecord(jdk);
      const tool = fx.addRuntime({
        id: 'tool', name: 'Tool', version: '2.0', url: 'https://example.test/tool', sha256: 'a'.repeat(64),
        archive: 'zip', stripTop: 0, binDirs: ['', 'bin'], env: { TOOL_HOME: '.', TOOL_CFG: 'fixed' },
      });
      const toolDir = fx.installRecord(tool);

      let r = await fx.call(CH.ENV.APPLY, ['jdk', 'jdk', 'missing', null]);
      assert.deepStrictEqual(r.appliedIds, ['jdk']);
      assert.deepStrictEqual(r.warnings, []);
      assert.strictEqual(r.pathLength, fx.user.path.length);
      assert.strictEqual(fx.user.pathKind, 'ExpandString');
      assert.strictEqual(fx.user.varKinds.JAVA_HOME, 'ExpandString');
      assert.ok(fx.user.path.startsWith(path.join(jdkDir, 'bin') + ';'));
      const backup = fx.store.get('envVarsBackup');
      assert.deepStrictEqual(backup.vars, { JAVA_HOME: { value: 'C:\\old-jdk', kind: 'ExpandString' } });
      assert.strictEqual(typeof backup.at, 'number');
      const applied = fx.store.get('envApplied');
      assert.deepStrictEqual(applied.ids, ['jdk']);
      assert.deepStrictEqual(applied.entries, [path.join(jdkDir, 'bin')]);
      assert.deepStrictEqual(applied.vars, { JAVA_HOME: jdkDir });
      assert.strictEqual(applied.pathLength, fx.user.path.length);
      await fx.call(CH.ENV.UNAPPLY, []);
      assert.strictEqual(fx.user.path, 'C:\\Windows');

      fx.store.set('envApplied', null);
      fx.store.set('envVarsBackup', { JAVA_HOME: 'C:\\legacy', at: 1 });
      r = await fx.call(CH.ENV.APPLY, ['tool']);
      assert.deepStrictEqual(r.appliedIds, ['tool']);
      assert.ok(fx.user.path.startsWith(toolDir + ';' + path.join(toolDir, 'bin') + ';'));
      assert.strictEqual(fx.user.vars.TOOL_HOME, toolDir);
      assert.strictEqual(fx.user.vars.TOOL_CFG, 'fixed');
      const b2 = fx.store.get('envVarsBackup');
      assert.deepStrictEqual(b2.vars.JAVA_HOME, { value: 'C:\\legacy', kind: 'String' });
      assert.deepStrictEqual(b2.vars.TOOL_HOME, { value: '', kind: 'String' });
      assert.deepStrictEqual(b2.vars.TOOL_CFG, { value: '', kind: 'String' });
      assert.ok(!('at' in b2.vars), '备份 vars 中不应混入 at 字段');
      await fx.call(CH.ENV.UNAPPLY, []);
      assert.strictEqual(fx.user.path, 'C:\\Windows');
      assert.strictEqual(fx.user.vars.JAVA_HOME, 'C:\\old-jdk');
      assert.ok(!('TOOL_HOME' in fx.user.vars));
      assert.ok(!('TOOL_CFG' in fx.user.vars));

      fx.store.set('envVarsBackup', { vars: { JAVA_HOME: { value: 'C:\\orig', kind: 'ExpandString' }, KEEP: { value: 'k', kind: 'String' } }, at: 55 });
      r = await fx.call(CH.ENV.APPLY, ['jdk']);
      assert.deepStrictEqual(r.appliedIds, ['jdk']);
      const b3 = fx.store.get('envVarsBackup');
      assert.strictEqual(b3.at, 55);
      assert.deepStrictEqual(b3.vars.JAVA_HOME, { value: 'C:\\orig', kind: 'ExpandString' });
      assert.deepStrictEqual(b3.vars.KEEP, { value: 'k', kind: 'String' });

      fx.store.set('envApplied', { ids: ['old'], entries: ['old-entry'], pathLength: 5, at: 1 });
      await fx.call(CH.ENV.APPLY, ['tool']);
      const a4 = fx.store.get('envApplied');
      assert.deepStrictEqual(a4.ids, ['old', 'tool']);
      assert.deepStrictEqual(a4.entries, ['old-entry', toolDir, path.join(toolDir, 'bin')]);
      assert.deepStrictEqual(a4.vars, { TOOL_HOME: toolDir, TOOL_CFG: 'fixed' });

      fx.user.path = 'C:\\' + 'x'.repeat(2100);
      fx.user.pathKind = '';
      r = await fx.call(CH.ENV.APPLY, ['tool']);
      assert.ok(r.warnings.includes('用户 PATH 已超过 2000 字符，部分程序可能截断'));
      assert.strictEqual(fx.calls.writes[fx.calls.writes.length - 1].pathKind, 'String');

      fx.writeThrows = new Error('write boom');
      await assert.rejects(() => fx.call(CH.ENV.APPLY, ['jdk']), /write boom/);
      fx.writeThrows = null;
      r = await fx.call(CH.ENV.APPLY, ['jdk']);
      assert.deepStrictEqual(r.appliedIds, ['jdk']);
      r = await fx.call(CH.ENV.APPLY, 'not-array');
      assert.deepStrictEqual(r.appliedIds, []);
      assert.deepStrictEqual(r.warnings, ['没有可加入的环境（先安装）']);
      r = await fx.call(CH.ENV.APPLY, []);
      assert.deepStrictEqual(r.appliedIds, []);

      await fx.call(CH.ENV.UNAPPLY, []);
      assert.ok(!fx.store.get('envVarsBackup'));
      const bare = fx.addRuntime({
        id: 'bare', name: 'Bare', version: '1.0', url: 'https://example.test/bare', sha256: 'b'.repeat(64),
        archive: 'zip', stripTop: 0, binDirs: [''], env: {},
      });
      fx.installRecord(bare);
      r = await fx.call(CH.ENV.APPLY, ['bare']);
      assert.deepStrictEqual(r.appliedIds, ['bare']);
      const bareBackup = fx.store.get('envVarsBackup');
      assert.ok(bareBackup && typeof bareBackup === 'object');
      assert.deepStrictEqual(bareBackup.vars, {});
      assert.strictEqual(typeof bareBackup.at, 'number');
    } finally { fx.cleanup(); }
  });

  await t('ENV3 UNAPPLY：无状态、部分撤销、用户已改变量不回滚、空备份删除变量与 ExpandString 还原', async () => {
    const fx = makeFixture({ user: { path: 'C:\\Windows;C:\\tools;', pathKind: 'String', vars: {}, varKinds: {} } });
    try {
      let r = await fx.call(CH.ENV.UNAPPLY, []);
      assert.deepStrictEqual(r, { removed: 0, restoredVars: [], warnings: [] });
      assert.strictEqual(fx.calls.writes.length, 0);

      const jdk = envCatalog.findRuntime('jdk');
      const jdkDir = fx.installRecord(jdk);
      const tool = fx.addRuntime({
        id: 'tool', name: 'Tool', version: '2.0', url: 'https://example.test/tool', sha256: 'a'.repeat(64),
        archive: 'zip', stripTop: 0, binDirs: ['', 'bin'], env: { TOOL_HOME: '.', TOOL_CFG: 'fixed' },
      });
      const toolDir = fx.installRecord(tool);
      await fx.call(CH.ENV.APPLY, ['jdk', 'tool']);
      assert.strictEqual(fx.user.vars.JAVA_HOME, jdkDir);

      r = await fx.call(CH.ENV.UNAPPLY, ['jdk']);
      assert.strictEqual(r.removed, 1);
      assert.deepStrictEqual(r.restoredVars, []);
      assert.ok(!fx.user.path.toLowerCase().includes(path.join(jdkDir, 'bin').toLowerCase()));
      assert.ok(fx.user.path.startsWith(toolDir + ';' + path.join(toolDir, 'bin') + ';'));
      assert.ok(!('JAVA_HOME' in fx.user.vars));
      assert.strictEqual(fx.user.vars.TOOL_HOME, toolDir);
      const st = fx.store.get('envApplied');
      assert.deepStrictEqual(st.ids, ['tool']);
      assert.deepStrictEqual(st.entries, [toolDir, path.join(toolDir, 'bin')]);
      assert.deepStrictEqual(st.vars, { TOOL_HOME: toolDir, TOOL_CFG: 'fixed' });
      assert.strictEqual(st.pathLength, undefined);

      r = await fx.call(CH.ENV.UNAPPLY, ['unknown-only']);
      assert.strictEqual(r.removed, 0);
      assert.ok(fx.store.get('envApplied'));

      fx.user.vars.TOOL_HOME = 'C:\\custom';
      r = await fx.call(CH.ENV.UNAPPLY, 'non-array');
      assert.deepStrictEqual(r.restoredVars, []);
      assert.strictEqual(fx.user.vars.TOOL_HOME, 'C:\\custom');
      assert.ok(!('TOOL_CFG' in fx.user.vars));
      assert.strictEqual(fx.user.path, 'C:\\Windows;C:\\tools;');
      assert.ok(!fx.store.get('envApplied'));
      assert.ok(!fx.store.get('envVarsBackup'));

      fx.user.path = '%USERPROFILE%\\bin';
      fx.user.pathKind = 'ExpandString';
      fx.user.vars = { JAVA_HOME: '%JDK_HOME%' };
      fx.user.varKinds = { JAVA_HOME: 'ExpandString' };
      await fx.call(CH.ENV.APPLY, ['jdk']);
      r = await fx.call(CH.ENV.UNAPPLY, null);
      assert.deepStrictEqual(r.restoredVars, ['JAVA_HOME']);
      assert.strictEqual(fx.user.path, '%USERPROFILE%\\bin');
      assert.strictEqual(fx.user.pathKind, 'ExpandString');
      assert.strictEqual(fx.user.vars.JAVA_HOME, '%JDK_HOME%');
      assert.strictEqual(fx.user.varKinds.JAVA_HOME, 'ExpandString');

      fx.user.path = 'C:\\Windows';
      fx.user.pathKind = 'String';
      fx.user.vars = {};
      fx.user.varKinds = {};
      await fx.call(CH.ENV.APPLY, ['jdk', 'tool']);
      fx.user.path = 'C:\\Windows;' + path.join(jdkDir, 'bin') + ';';
      r = await fx.call(CH.ENV.UNAPPLY, ['jdk']);
      assert.strictEqual(r.removed, 1);
      assert.ok(fx.user.path.startsWith(toolDir + ';' + path.join(toolDir, 'bin') + ';'), '保留的运行时目录应重新前置');
    } finally { fx.cleanup(); }
  });

  await t('ENV4 用户环境读写（未注入 seam）：UTF-8/原类型参数、JSON 解析错误、BOM 脚本与临时文件清理', async () => {
    const fx = makeFixture({ noUserEnvIO: true, user: { path: 'C:\\Windows', vars: {}, varKinds: {} } });
    try {
      const jdk = envCatalog.findRuntime('jdk');
      fx.installRecord(jdk);
      let readReply = { code: 0, stdout: JSON.stringify({ path: 'C:\\中文', pathKind: 'ExpandString', javaHome: '%JDK%', javaHomeKind: 'ExpandString' }), stderr: '' };
      let writeReply = { code: 0, stdout: '', stderr: '' };
      let captured = null;
      fx.runCmdImpl = async (cmd, args) => {
        if (args.includes('-Command')) return readReply;
        if (args.includes('-File')) {
          const scriptPath = args[args.length - 1];
          const jsonPath = scriptPath.replace(/\.ps1$/, '.json');
          const scriptBuf = await fsp.readFile(scriptPath);
          captured = {
            cmd,
            scriptPath,
            jsonPath,
            script: scriptBuf.toString('utf8'),
            json: await fsp.readFile(jsonPath, 'utf8'),
            scriptBytes: Array.from(scriptBuf.slice(0, 3)),
          };
          return writeReply;
        }
        return { code: 0, stdout: '', stderr: '' };
      };

      let got = await fx.api.readUserEnv();
      assert.deepStrictEqual(got, { path: 'C:\\中文', pathKind: 'ExpandString', vars: { JAVA_HOME: '%JDK%' }, varKinds: { JAVA_HOME: 'ExpandString' } });
      const readCall = fx.calls.runCmds[0];
      assert.strictEqual(readCall.cmd, 'powershell.exe');
      assert.ok(readCall.args.includes('-NoProfile'));
      assert.strictEqual(readCall.opts.timeout, 20000);
      assert.strictEqual(readCall.opts.allowNonZero, true);
      assert.ok(readCall.args.join(' ').includes('[Console]::OutputEncoding=[System.Text.Encoding]::UTF8'));
      assert.ok(readCall.args.join(' ').includes('DoNotExpandEnvironmentNames'));

      readReply = { code: 0, stdout: JSON.stringify({ path: null, pathKind: 'Weird', javaHome: null, javaHomeKind: 'Weird' }), stderr: '' };
      got = await fx.api.readUserEnv();
      assert.deepStrictEqual(got, { path: '', pathKind: 'String', vars: { JAVA_HOME: '' }, varKinds: { JAVA_HOME: 'String' } });
      readReply = { code: 0, stdout: '{}', stderr: '' };
      got = await fx.api.readUserEnv();
      assert.strictEqual(got.path, '');
      readReply = { code: 0, stdout: '', stderr: '' };
      got = await fx.api.readUserEnv();
      assert.strictEqual(got.path, '');

      readReply = { code: 1, stdout: '', stderr: 'first\r\nlast line' };
      await assert.rejects(() => fx.api.readUserEnv(), /读取用户环境变量失败（last line）/);
      readReply = { code: 1, stdout: '', stderr: '' };
      await assert.rejects(() => fx.api.readUserEnv(), /读取用户环境变量失败（/);
      readReply = { code: 0, stdout: 'not-json', stderr: '' };
      await assert.rejects(() => fx.api.readUserEnv(), /解析用户环境变量失败/);

      readReply = { code: 0, stdout: JSON.stringify({ path: 'C:\\Windows', pathKind: 'ExpandString', javaHome: '', javaHomeKind: 'String' }), stderr: '' };
      writeReply = { code: 0, stdout: '', stderr: '' };
      const r = await fx.call(CH.ENV.APPLY, ['jdk']);
      assert.deepStrictEqual(r.appliedIds, ['jdk']);
      assert.ok(captured);
      assert.strictEqual(captured.cmd, 'powershell.exe');
      assert.ok(captured.script.startsWith('\ufeff'));
      assert.deepStrictEqual(captured.scriptBytes, [0xef, 0xbb, 0xbf]);
      assert.ok(captured.script.includes('ExpandString'));
      assert.ok(captured.script.includes('SendMessageTimeout'));
      assert.ok(captured.script.includes('HKCU:\\Environment'));
      const spec = JSON.parse(captured.json);
      assert.ok(spec.pathValue.startsWith(path.join(fx.layoutDir(jdk), 'bin') + ';'));
      assert.strictEqual(spec.pathKind, 'ExpandString');
      assert.deepStrictEqual(spec.vars, [{ name: 'JAVA_HOME', value: fx.layoutDir(jdk), kind: 'String' }]);
      assert.deepStrictEqual(spec.removeVars, []);
      assert.ok(!fs.existsSync(captured.scriptPath), '写入成功后 ps1 应删除');
      assert.ok(!fs.existsSync(captured.jsonPath), '写入成功后 json 应删除');
      const writeCall = fx.calls.runCmds[fx.calls.runCmds.length - 1];
      assert.ok(writeCall.args.includes('-File'));
      assert.strictEqual(writeCall.opts.timeout, 30000);
      assert.strictEqual(fx.user.path, 'C:\\Windows');

      captured = null;
      writeReply = { code: 1, stderr: 'a\r\nb\r\nc', stdout: '' };
      const tool = fx.addRuntime({
        id: 'tool', name: 'Tool', version: '2.0', url: 'https://example.test/tool', sha256: 'a'.repeat(64),
        archive: 'zip', stripTop: 0, binDirs: [''], env: {},
      });
      fx.installRecord(tool);
      fx.store.set('envApplied', null);
      await assert.rejects(() => fx.call(CH.ENV.APPLY, ['tool']), /写入用户环境失败：b c/);
      assert.ok(captured && !fs.existsSync(captured.scriptPath) && !fs.existsSync(captured.jsonPath), '写入失败也要清理临时文件');
      writeReply = { code: 1, stderr: '', stdout: 'x\r\ny\r\nz' };
      await assert.rejects(() => fx.call(CH.ENV.APPLY, ['tool']), /写入用户环境失败：y z/);
      writeReply = { code: 1, stderr: '', stdout: '' };
      await assert.rejects(() => fx.call(CH.ENV.APPLY, ['tool']), /写入用户环境失败：$/);

      captured = null;
      writeReply = { code: 0, stdout: '', stderr: '' };
      fx.store.set('envApplied', null);
      const origRmWrite = fsp.rm;
      let ps1RmFailed = false;
      let jsonRmFailed = false;
      fsp.rm = async (p, opts) => {
        const s = String(p);
        if (s.includes('.env-write-') && s.endsWith('.ps1') && !ps1RmFailed) { ps1RmFailed = true; throw new Error('rm ps1 fail'); }
        if (s.includes('.env-write-') && s.endsWith('.json') && !jsonRmFailed) { jsonRmFailed = true; throw new Error('rm json fail'); }
        return origRmWrite.call(fsp, p, opts);
      };
      try {
        const r2 = await fx.call(CH.ENV.APPLY, ['jdk']);
        assert.deepStrictEqual(r2.appliedIds, ['jdk']);
      } finally { fsp.rm = origRmWrite; }
      assert.strictEqual(ps1RmFailed, true);
      assert.strictEqual(jsonRmFailed, true);
      assert.ok(fs.existsSync(captured.scriptPath) && fs.existsSync(captured.jsonPath));
      fs.rmSync(captured.scriptPath, { force: true });
      fs.rmSync(captured.jsonPath, { force: true });
    } finally { fx.cleanup(); }
  });

  await t('ENV5 残留清扫：只删过期 staging/old/env-write/term，保留新文件、无关项与链接目标', async () => {
    const old = new Date(Date.now() - 11 * 60 * 1000);
    let targetDir = '';
    let origStat = null;
    let origRm = null;
    let sweepRmFailed = 0;
    const fx = makeFixture({
      setup: (ud) => {
        const root = path.join(ud, 'envs');
        fs.mkdirSync(root, { recursive: true });
        const mkDir = (name, stale) => {
          const p = path.join(root, name);
          fs.mkdirSync(p, { recursive: true });
          fs.writeFileSync(path.join(p, 'x.txt'), 'x');
          if (stale) fs.utimesSync(p, old, old);
          return p;
        };
        const mkFile = (name, stale) => {
          const p = path.join(root, name);
          fs.writeFileSync(p, 'x');
          if (stale) fs.utimesSync(p, old, old);
          return p;
        };
        mkDir('.staging-stale', true);
        mkDir('.old-123', true);
        mkDir('node', true);
        mkDir('.staging-fresh', false);
        mkDir('.old-fresh', true);
        mkDir('.old-42x', true);
        mkFile('.env-write-stale.ps1', true);
        mkFile('.term-stale.cmd', true);
        mkFile('other.txt', true);
        mkFile('.env-write-fresh.ps1', false);
        mkFile('.term-fresh.cmd', false);
        mkDir('.staging-statfail', true);
        mkDir('.staging-rmfail', true);
        mkFile('.env-write-rmfail.ps1', true);
        targetDir = path.join(ud, 'outside-target');
        fs.mkdirSync(targetDir, { recursive: true });
        fs.writeFileSync(path.join(targetDir, 'keep.txt'), 'keep');
        try { fs.symlinkSync(targetDir, path.join(root, '.staging-link'), 'junction'); } catch (e) { targetDir = ''; }
        origStat = fsp.stat;
        origRm = fsp.rm;
        fsp.stat = async (p, opts) => {
          if (String(p).endsWith('.staging-statfail')) throw new Error('stat sweep fail');
          return origStat.call(fsp, p, opts);
        };
        fsp.rm = async (p, opts) => {
          const s = String(p);
          if (s.includes('.staging-rmfail') || s.includes('.env-write-rmfail')) { sweepRmFailed++; throw new Error('rm sweep fail'); }
          return origRm.call(fsp, p, opts);
        };
      },
    });
    try {
      const root = path.join(fx.ud, 'envs');
      const gone = [
        '.staging-stale', '.old-123', '.env-write-stale.ps1', '.term-stale.cmd',
      ];
      assert.ok(await waitUntil(() => gone.every((n) => !fs.existsSync(path.join(root, n)))), '过期项应被清扫');
      assert.ok(await waitUntil(() => sweepRmFailed >= 2, 200), '清扫删除失败应吞错并继续');
      for (const keep of ['.staging-fresh', 'node', '.old-fresh', '.old-42x', 'other.txt', '.env-write-fresh.ps1', '.term-fresh.cmd', '.staging-statfail', '.staging-rmfail', '.env-write-rmfail.ps1']) {
        assert.ok(fs.existsSync(path.join(root, keep)), '不应删除 ' + keep);
      }
      if (targetDir) {
        assert.ok(fs.existsSync(path.join(root, '.staging-link')));
        assert.ok(fs.existsSync(path.join(targetDir, 'keep.txt')), '链接目标不能被清扫');
      }
    } finally {
      if (origStat) fsp.stat = origStat;
      if (origRm) fsp.rm = origRm;
      fx.cleanup();
    }
  });

  await t('ENV6 DETECT：并行四类探测、WindowsApps 过滤、py 启动器优先、缓存/force/TTL 与异常降级', async () => {
    const fx = makeFixture();
    try {
      const calls = [];
      fx.runCmdImpl = async (cmd, args) => {
        calls.push(cmd + ' ' + args.join(' '));
        if (cmd === 'where') {
          if (args[0] === 'python') return { code: 0, stdout: 'C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\python.exe\r\nC:\\Real\\Python\\python.exe\r\nbadline\r\n', stderr: '' };
          if (args[0] === 'node') return { code: 0, stdout: '"C:\\Real\\Node\\node.exe"\r\n', stderr: '' };
          if (args[0] === 'java') return { code: 0, stdout: 'C:\\Real\\JDK\\bin\\java.exe\r\n', stderr: '' };
          if (args[0] === 'gcc') return { code: 1, stdout: '', stderr: '' };
          if (args[0] === 'g++') return { code: 0, stdout: 'C:\\Real\\MinGW\\bin\\g++.exe\r\n', stderr: '' };
        }
        if (cmd === 'py' && args[0] === '-0p') return { code: 0, stdout: ' -V:3.12 *        "C:\\Py\\python.exe"\r\n -V:3.11          C:\\Py\\311\\python.exe\r\n', stderr: '' };
        if (cmd === 'C:\\Py\\python.exe') return { code: 0, stdout: 'Python 3.12.16\r\n', stderr: '' };
        if (cmd === 'C:\\Real\\Node\\node.exe') return { code: 0, stdout: 'v22.23.5\r\n', stderr: '' };
        if (cmd === 'C:\\Real\\JDK\\bin\\java.exe') return { code: 0, stdout: '', stderr: 'openjdk version "21.0.3" 2024\r\n' };
        if (cmd === 'C:\\Real\\MinGW\\bin\\g++.exe') return { code: 0, stdout: 'g++.exe (GCC) 16.2.0\r\n', stderr: '' };
        return { code: 1, stdout: '', stderr: '' };
      };
      let r = await fx.call(CH.ENV.DETECT, false);
      const byId = Object.fromEntries(r.detected.map((x) => [x.id, x]));
      assert.deepStrictEqual(r.detected.map((x) => x.id), ['python', 'node', 'jdk', 'mingw']);
      assert.strictEqual(byId.python.found, true);
      assert.strictEqual(byId.python.version, 'Python 3.12.16');
      assert.strictEqual(byId.python.path, 'C:\\Real\\Python\\python.exe');
      assert.strictEqual(byId.python.source, 'py 启动器');
      assert.strictEqual(byId.python.launcher.length, 2);
      assert.deepStrictEqual(byId.python.paths, ['C:\\Real\\Python\\python.exe']);
      assert.strictEqual(byId.node.version, '22.23.5');
      assert.strictEqual(byId.node.path, 'C:\\Real\\Node\\node.exe');
      assert.strictEqual(byId.jdk.version, '21.0.3');
      assert.deepStrictEqual(byId.jdk.paths, ['C:\\Real\\JDK\\bin\\java.exe']);
      assert.strictEqual(byId.mingw.version, '16.2.0');
      assert.strictEqual(byId.mingw.path, 'C:\\Real\\MinGW\\bin\\g++.exe');
      assert.deepStrictEqual(byId.mingw.paths, ['C:\\Real\\MinGW\\bin\\g++.exe']);
      const count = calls.length;
      r = await fx.call(CH.ENV.DETECT, false);
      assert.strictEqual(calls.length, count, '60 秒内应复用缓存');
      assert.strictEqual(r.detected.length, 4);
      r = await fx.call(CH.ENV.DETECT, true);
      assert.ok(calls.length > count, 'force 必须重探');
      const count2 = calls.length;
      const realNow = Date.now;
      const base = realNow();
      Date.now = () => base + 61000;
      try {
        await fx.call(CH.ENV.DETECT, false);
      } finally { Date.now = realNow; }
      assert.ok(calls.length > count2, '超过 60 秒缓存应失效');

      const errFx = makeFixture({
        runCmd: async (cmd, args) => {
          if (cmd === 'where' && args[0] === 'python') return { code: 0, stdout: 'C:\\Real\\python.exe\r\n', stderr: '' };
          if (cmd === 'C:\\Real\\python.exe') throw new Error('boom');
          if (cmd === 'where' && args[0] === 'node') return { code: 0, stdout: 'C:\\Real\\node.exe\r\n', stderr: null };
          if (cmd === 'C:\\Real\\node.exe') throw 'plain-node';
          if (cmd === 'where' && args[0] === 'java') return { code: 2, stdout: 'C:\\Real\\java.exe', stderr: 'err' };
          if (cmd === 'C:\\Real\\java.exe') return { code: 0, stdout: null, stderr: null };
          if (cmd === 'where' && args[0] === 'gcc') return { code: 0, stdout: 'C:\\Real\\gcc.exe', stderr: '' };
          if (cmd === 'C:\\Real\\gcc.exe') return { code: 0, stdout: 'gcc (GCC) 16.2.0', stderr: '' };
          if (cmd === 'py') return { code: 0, stdout: '', stderr: '' };
          return { code: 1, stdout: '', stderr: '' };
        },
      });
      try {
        const got = await errFx.api.detectAll();
        const m = Object.fromEntries(got.detected.map((x) => [x.id, x]));
        assert.strictEqual(m.python.found, true);
        assert.strictEqual(m.python.version, '');
        assert.strictEqual(m.python.source, '');
        assert.strictEqual(m.python.path, 'C:\\Real\\python.exe');
        assert.strictEqual(m.node.found, true);
        assert.strictEqual(m.node.version, '');
        assert.strictEqual(m.node.path, 'C:\\Real\\node.exe');
        assert.strictEqual(m.jdk.found, true);
        assert.strictEqual(m.jdk.version, '');
        assert.strictEqual(m.mingw.version, '16.2.0');
        assert.ok(errFx.calls.runCmds.every((c) => c.cmd !== 'where' || c.args[0] !== 'g++'), 'gcc 存在时不应再探测 g++');
      } finally { errFx.cleanup(); }

      const emptyFx = makeFixture({
        runCmd: async (cmd) => {
          if (cmd === 'where') return { code: 1, stdout: '', stderr: '' };
          if (cmd === 'py') return { code: 1, stdout: '', stderr: '' };
          return { code: 1, stdout: '', stderr: '' };
        },
      });
      try {
        const got = await emptyFx.api.detectAll();
        for (const item of got.detected) {
          assert.strictEqual(item.found, false);
          assert.strictEqual(item.version, '');
          assert.deepStrictEqual(item.paths, []);
        }
        const hasGxx = emptyFx.calls.runCmds.some((c) => c.cmd === 'where' && c.args[0] === 'g++');
        assert.strictEqual(hasGxx, true, 'gcc 不存在时应回退探测 g++');
      } finally { emptyFx.cleanup(); }
    } finally { fx.cleanup(); }
  });

  await t('ENV7 zip 解压安全与落盘：拒绝越界/超量条目，去顶层目录与平铺结构', async () => {
    const fx = makeFixture();
    const admMod = require.cache[admZipPath];
    const origExports = admMod.exports;
    let fakeEntries = null;
    try {
      admMod.exports = function FakeAdmZip(file) {
        const z = new RealAdmZip(file);
        if (fakeEntries) z.getEntries = () => fakeEntries;
        return z;
      };
      const rt = fx.zipRt({ id: 'zipcheck' });
      fx.downloadData = fx.buffers.get(rt.id);
      const unsafe = ['', '/abs.txt', 'C:/drive.txt', 'a/../b.txt', 'dir/CON'];
      for (const bad of unsafe) {
        fakeEntries = [{ entryName: bad }];
        await assert.rejects(() => fx.call(CH.ENV.INSTALL, rt.id), /压缩包包含不安全路径/);
        assert.strictEqual(fx.store.get('envInstalled'), undefined);
        assert.strictEqual(fx.jobs.size, 0);
        const envs = fs.readdirSync(path.join(fx.ud, 'envs'));
        assert.ok(!envs.some((n) => n.startsWith('.staging-')), '失败后 staging 应清理');
      }
      fakeEntries = Array(200001).fill({ entryName: 'a' });
      await assert.rejects(() => fx.call(CH.ENV.INSTALL, rt.id), /压缩包条目过多，已拒绝解压/);
      admMod.exports = origExports;

      const one = fx.zipRt({ id: 'zipone', name: 'Zip One' });
      fx.downloadData = fx.buffers.get(one.id);
      let r = await fx.call(CH.ENV.INSTALL, one.id);
      const dir1 = fx.layoutDir(one);
      assert.deepStrictEqual(r, { id: 'zipone', version: '1.0.0', dir: dir1, already: false, applied: true, warnings: [] });
      assert.ok(fs.existsSync(path.join(dir1, 'bin', 'tool.txt')));
      assert.ok(!fs.existsSync(path.join(dir1, 'top')));
      assert.strictEqual(fx.jobs.size, 0);
      assert.ok(fx.calls.sent.some(([ch, payload]) => ch === 'job:stream' && payload.id === 'env1' && payload.data.includes('accepted')));
      const d = fx.calls.downloads[fx.calls.downloads.length - 1];
      assert.strictEqual(d.url, one.url);
      assert.strictEqual(d.dest, fx.archivePath(one));
      assert.strictEqual(d.label, 'Zip One 1.0.0');
      assert.strictEqual(fx.jobs.size, 0);
      assert.strictEqual(fx.store.get('envInstalled').zipone.version, one.version);
      assert.ok(fx.user.path.startsWith(dir1 + ';'));
      assert.strictEqual(fx.calls.sent.filter(([ch]) => ch === 'job:stream').length >= 1, true);

      const multi = fx.zipRt({ id: 'zipmulti', buffer: makeZip([['one/a.txt', 'a'], ['two/b.txt', 'b']]) });
      fx.downloadData = fx.buffers.get(multi.id);
      r = await fx.call(CH.ENV.INSTALL, multi.id, { applyPath: false });
      assert.deepStrictEqual(r, { id: 'zipmulti', version: '1.0.0', dir: fx.layoutDir(multi), already: false, applied: false, warnings: [] });
      assert.ok(fs.existsSync(path.join(fx.layoutDir(multi), 'one', 'a.txt')));
      assert.ok(fs.existsSync(path.join(fx.layoutDir(multi), 'two', 'b.txt')));

      const flat = fx.zipRt({ id: 'zipflat', stripTop: 0, buffer: makeZip([['a.txt', 'a'], ['dir/b.txt', 'b']]) });
      fx.downloadData = fx.buffers.get(flat.id);
      r = await fx.call(CH.ENV.INSTALL, flat.id, { applyPath: false });
      assert.strictEqual(r.applied, false);
      assert.ok(fs.existsSync(path.join(fx.layoutDir(flat), 'a.txt')));
      assert.ok(fs.existsSync(path.join(fx.layoutDir(flat), 'dir', 'b.txt')));

      const single = fx.zipRt({ id: 'zipsingle', stripTop: 1, buffer: makeZip([['only.txt', 'x']]) });
      fx.downloadData = fx.buffers.get(single.id);
      r = await fx.call(CH.ENV.INSTALL, single.id, null);
      assert.strictEqual(r.already, false);
      assert.ok(fs.existsSync(path.join(fx.layoutDir(single), 'only.txt')));

      const empty = fx.zipRt({ id: 'zipempty', stripTop: 1, buffer: new RealAdmZip().toBuffer() });
      fx.downloadData = fx.buffers.get(empty.id);
      r = await fx.call(CH.ENV.INSTALL, empty.id, { applyPath: false });
      assert.strictEqual(r.already, false);
      assert.ok(fs.existsSync(fx.layoutDir(empty)));
      assert.deepStrictEqual(fs.readdirSync(fx.layoutDir(empty)), []);
    } finally {
      admMod.exports = origExports;
      fx.cleanup();
    }
  });

  await t('ENV8 7z/tar.gz 解压：目录清单安全、分步解包、错误分支与不支持格式', async () => {
    const fx = makeFixture();
    let phase = '';
    const seven = fx.fileRt('7z', { id: 'sevenrt', stripTop: 1 });
    const tar = fx.fileRt('tar.gz', { id: 'tarrt', stripTop: 1 });
    fx.runCmdImpl = async (cmd, args) => {
      assert.strictEqual(cmd, require('7zip-bin').path7za);
      if (args[0] === 'l') {
        const target = args[5];
        if (target.endsWith('.tar')) {
          if (phase === 'tarListFail') return { code: 1, stdout: '', stderr: 'line1\r\nline2\r\nlast' };
          if (phase === 'tarListUnsafe') return { code: 0, stdout: 'Path = ../evil.exe\r\n', stderr: '' };
          return { code: 0, stdout: 'Size = 1\r\nPath = toppy/data.txt\r\n', stderr: '' };
        }
        if (phase === 'sevenListFail') return { code: 1, stdout: '', stderr: 'line1\r\nline2\r\nlast' };
        if (phase === 'sevenListEmpty') return { code: 1, stdout: '', stderr: '' };
        if (phase === 'sevenListStdout') return { code: 2, stdout: 'oops line', stderr: '' };
        if (phase === 'sevenListUnsafe') return { code: 0, stdout: 'Path = ../evil.exe\r\n', stderr: '' };
        return { code: 0, stdout: 'Size = 1\r\nFolder = +\r\nPath = top/./bin/a.exe\r\n', stderr: '' };
      }
      if (args[0] === 'x') {
        const archive = args[1];
        const out = args[2].slice(2);
        if (archive.endsWith('.tar.gz')) {
          if (phase === 'tarGzFail') return { code: 1, stdout: '', stderr: 'gz failure' };
          if (phase !== 'tarNoTar') {
            await fsp.mkdir(out, { recursive: true });
            await fsp.writeFile(path.join(out, 'payload.tar'), 'tar');
          }
          return { code: 0, stdout: '', stderr: '' };
        }
        if (archive.endsWith('.tar')) {
          if (phase === 'tarXFail') return { code: 1, stdout: '', stderr: 'tar failure' };
          await fsp.mkdir(path.join(out, 'toppy'), { recursive: true });
          await fsp.writeFile(path.join(out, 'toppy', 'data.txt'), 'data');
          return { code: 0, stdout: '', stderr: '' };
        }
        if (archive.endsWith('.7z')) {
          if (phase === 'sevenXFail') return { code: 1, stdout: '', stderr: 'ex1\r\nex2\r\nex3' };
          if (phase === 'sevenXFailStdout') return { code: 1, stdout: 'boom1\r\nboom2', stderr: '' };
          await fsp.mkdir(path.join(out, 'top', 'bin'), { recursive: true });
          await fsp.writeFile(path.join(out, 'top', 'bin', 'a.exe'), 'exe');
          return { code: 0, stdout: '', stderr: '' };
        }
      }
      return { code: 1, stdout: '', stderr: 'unexpected' };
    };

    try {
      fx.downloadData = fx.buffers.get(seven.id);
      phase = 'sevenListFail';
      await assert.rejects(() => fx.call(CH.ENV.INSTALL, seven.id), /无法读取压缩包目录：line2 last/);
      phase = 'sevenListStdout';
      await assert.rejects(() => fx.call(CH.ENV.INSTALL, seven.id), /无法读取压缩包目录：oops line/);
      phase = 'sevenListEmpty';
      await assert.rejects(() => fx.call(CH.ENV.INSTALL, seven.id), /无法读取压缩包目录：/);
      phase = 'sevenListUnsafe';
      await assert.rejects(() => fx.call(CH.ENV.INSTALL, seven.id), /压缩包包含不安全路径/);
      phase = 'sevenXFail';
      await assert.rejects(() => fx.call(CH.ENV.INSTALL, seven.id), /解压失败：ex2 ex3/);
      phase = 'sevenXFailStdout';
      await assert.rejects(() => fx.call(CH.ENV.INSTALL, seven.id), /解压失败：boom1 boom2/);
      phase = 'ok';
      let r = await fx.call(CH.ENV.INSTALL, seven.id, { applyPath: false });
      assert.strictEqual(r.already, false);
      assert.ok(fs.existsSync(path.join(fx.layoutDir(seven), 'bin', 'a.exe')));
      const listCall = fx.calls.runCmds.find((c) => c.args[0] === 'l');
      assert.strictEqual(listCall.opts.timeout, 180000);
      assert.strictEqual(listCall.opts.allowNonZero, true);
      const xCall = fx.calls.runCmds.find((c) => c.args[0] === 'x');
      assert.strictEqual(xCall.opts.timeout, 300000);

      fx.downloadData = fx.buffers.get(tar.id);
      phase = 'tarGzFail';
      await assert.rejects(() => fx.call(CH.ENV.INSTALL, tar.id), /解压 gz 失败/);
      phase = 'tarNoTar';
      await assert.rejects(() => fx.call(CH.ENV.INSTALL, tar.id), /tar\.gz 里没有 tar 包/);
      phase = 'tarListFail';
      await assert.rejects(() => fx.call(CH.ENV.INSTALL, tar.id), /无法读取压缩包目录：line2 last/);
      phase = 'tarListUnsafe';
      await assert.rejects(() => fx.call(CH.ENV.INSTALL, tar.id), /压缩包包含不安全路径/);
      phase = 'tarXFail';
      await assert.rejects(() => fx.call(CH.ENV.INSTALL, tar.id), /解压 tar 失败/);
      phase = 'ok';
      const origRmTar = fsp.rm;
      let gzRmFailed = false;
      fsp.rm = async (p, opts) => {
        if (String(p).endsWith('.gz') && !gzRmFailed) { gzRmFailed = true; await origRmTar.call(fsp, p, opts); throw new Error('rm gz fail'); }
        return origRmTar.call(fsp, p, opts);
      };
      try {
        r = await fx.call(CH.ENV.INSTALL, tar.id, { applyPath: false });
      } finally { fsp.rm = origRmTar; }
      assert.strictEqual(gzRmFailed, true);
      assert.strictEqual(r.already, false);
      assert.ok(fs.existsSync(path.join(fx.layoutDir(tar), 'data.txt')));
      assert.ok(!fs.existsSync(path.join(fx.layoutDir(tar), 'toppy')));
      assert.strictEqual(fx.jobs.size, 0);

      const raw = Buffer.from('rar-bytes');
      const rar = fx.addRuntime({
        id: 'rarRT', name: 'Rar', version: '1.0', url: 'https://example.test/rar', sha256: sha256(raw),
        archive: 'rar', stripTop: 0, binDirs: [''], env: {},
      }, raw);
      fx.downloadData = raw;
      await assert.rejects(() => fx.call(CH.ENV.INSTALL, rar.id), /不支持的压缩格式：rar/);
      assert.ok(!fx.store.get('envInstalled').rarRT);
      assert.ok(!fs.readdirSync(path.join(fx.ud, 'envs')).some((n) => n.startsWith('.staging-')));
    } finally { fx.cleanup(); }
  });

  await t('ENV9 安装并发/取消/活动缓存保护、缓存校验分支、下载校验失败与缓存命中', async () => {
    const fx = makeFixture();
    try {
      const rt = fx.zipRt({ id: 'cachert' });
      let pending = null;
      fx.downloadImpl = (url, dest, jobId, ctrl) => new Promise((resolve) => {
        pending = {
          ctrl,
          dest,
          finish: async (opts = {}) => {
            if (opts.abort) ctrl.abort();
            if (opts.write) {
              await fsp.mkdir(path.dirname(dest), { recursive: true });
              await fsp.writeFile(dest, fx.buffers.get(rt.id));
            }
            resolve();
          },
        };
      });
      const p = fx.call(CH.ENV.INSTALL, rt.id);
      assert.ok(await waitUntil(() => !!pending), '下载应已暂停');
      const archive = fx.archivePath(rt);
      const dlDir = path.dirname(archive);
      await fsp.writeFile(archive, 'active-archive');
      const partName = path.basename(archive) + '.part-1';
      await fsp.writeFile(path.join(dlDir, partName), 'active-part');
      await fsp.writeFile(path.join(dlDir, 'junk.bin'), '12345');
      let clean = await fx.call(CH.ENV.CLEAN);
      assert.strictEqual(clean.removed, 1);
      assert.strictEqual(clean.freed, 5);
      assert.deepStrictEqual(clean.errors, []);
      assert.ok(fs.existsSync(archive) && fs.existsSync(path.join(dlDir, partName)), '活动包与分片不能被清理');
      assert.ok(!fs.existsSync(path.join(dlDir, 'junk.bin')));
      assert.ok(fx.jobs.has('env1'));
      assert.ok(fx.calls.sent.some(([ch, payload]) => ch === 'job:stream' && payload.id === 'env1'));
      await assert.rejects(() => Promise.race([
        fx.call(CH.ENV.INSTALL, rt.id),
        wait(200).then(() => { throw new Error('duplicate install was not rejected in time'); }),
      ]), /该环境正在安装，请稍候/);
      fx.jobs.get('env1').cancel();

      await pending.finish({ write: false });
      await assert.rejects(() => p, /已取消/);
      assert.strictEqual(fx.jobs.size, 0);
      pending = null;
      clean = await fx.call(CH.ENV.CLEAN);
      assert.strictEqual(clean.removed, 2);
      assert.strictEqual(clean.freed, 'active-archive'.length + 'active-part'.length);

      fx.downloadImpl = async (url, dest) => {
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        await fsp.writeFile(dest, fx.buffers.get(rt.id));
      };
      let r = await fx.call(CH.ENV.INSTALL, rt.id, { applyPath: false });
      assert.strictEqual(r.already, false);
      assert.strictEqual(r.applied, false);
      clean = await fx.call(CH.ENV.CLEAN);
      assert.strictEqual(clean.removed, 1, '安装结束后归档应可清理');
      assert.strictEqual(clean.freed, fx.buffers.get(rt.id).length);

      const valid = fx.zipRt({ id: 'validcache' });
      await fx.writeArchive(valid);
      const beforeValidDl = fx.calls.downloads.length;
      r = await fx.call(CH.ENV.INSTALL, valid.id, { applyPath: false });
      assert.strictEqual(r.already, false);
      assert.strictEqual(fx.calls.downloads.length, beforeValidDl, '哈希匹配的缓存不应重下');

      const bad = fx.zipRt({ id: 'badcache' });
      await fx.writeArchive(bad, Buffer.from('wrong-content'));
      let cacheExisted = null;
      fx.downloadImpl = async (url, dest) => {
        cacheExisted = fs.existsSync(dest);
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        await fsp.writeFile(dest, fx.buffers.get(bad.id));
      };
      const beforeBadDl = fx.calls.downloads.length;
      r = await fx.call(CH.ENV.INSTALL, bad.id, { applyPath: false });
      assert.strictEqual(r.already, false);
      assert.strictEqual(cacheExisted, false, '哈希不符的缓存应先删除再重下');
      assert.strictEqual(fx.calls.downloads.length, beforeBadDl + 1);
      assert.strictEqual(sha256(await fsp.readFile(fx.archivePath(bad))), bad.sha256);

      const bad2 = fx.zipRt({ id: 'badcache2' });
      await fx.writeArchive(bad2, Buffer.from('wrong-content-2'));
      fx.downloadImpl = async (url, dest) => {
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        await fsp.writeFile(dest, fx.buffers.get(bad2.id));
      };
      const origRmCache = fsp.rm;
      let rmFailOnce = true;
      fsp.rm = async (p, opts) => {
        if (p === fx.archivePath(bad2) && rmFailOnce) { rmFailOnce = false; throw new Error('rm cache fail'); }
        return origRmCache.call(fsp, p, opts);
      };
      try {
        r = await fx.call(CH.ENV.INSTALL, bad2.id, { applyPath: false });
      } finally { fsp.rm = origRmCache; }
      assert.strictEqual(r.already, false);
      assert.strictEqual(sha256(await fsp.readFile(fx.archivePath(bad2))), bad2.sha256);

      const empty = fx.zipRt({ id: 'emptycache' });
      await fx.writeArchive(empty, Buffer.alloc(0));
      fx.downloadImpl = async (url, dest) => {
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        await fsp.writeFile(dest, fx.buffers.get(empty.id));
      };
      const beforeEmptyDl = fx.calls.downloads.length;
      r = await fx.call(CH.ENV.INSTALL, empty.id, { applyPath: false });
      assert.strictEqual(r.already, false);
      assert.strictEqual(fx.calls.downloads.length, beforeEmptyDl + 1, '空缓存必须重下');

      const badDigest = fx.zipRt({ id: 'baddigest' });
      const badBytes = Buffer.from('bad-bytes');
      fx.downloadImpl = async (url, dest) => {
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        await fsp.writeFile(dest, badBytes);
      };
      const expectMsg = '下载包校验失败（SHA-256 不符：期望 ' + badDigest.sha256.slice(0, 8) + '…，实际 '
        + sha256(badBytes).slice(0, 8) + '…）。可能是镜像文件被替换，请稍后重试或反馈。';
      await assert.rejects(() => fx.call(CH.ENV.INSTALL, badDigest.id, { applyPath: false }), (e) => {
        assert.strictEqual(e.message, expectMsg);
        return true;
      });
      assert.ok(!fs.existsSync(fx.archivePath(badDigest)), '校验失败的包应删除');
      assert.ok(!fx.store.get('envInstalled')[badDigest.id]);
      assert.strictEqual(fx.jobs.size, 0);
      assert.ok(!fs.readdirSync(path.join(fx.ud, 'envs')).some((n) => n.startsWith('.staging-')));

      const badDigest2 = fx.zipRt({ id: 'baddigest2' });
      fx.downloadImpl = async (url, dest) => {
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        await fsp.writeFile(dest, badBytes);
      };
      const origRmDigest = fsp.rm;
      let digestRmFail = true;
      fsp.rm = async (p, opts) => {
        if (p === fx.archivePath(badDigest2) && digestRmFail) { digestRmFail = false; throw new Error('rm bad digest fail'); }
        return origRmDigest.call(fsp, p, opts);
      };
      try {
        await assert.rejects(() => fx.call(CH.ENV.INSTALL, badDigest2.id), /下载包校验失败/);
      } finally { fsp.rm = origRmDigest; }
      assert.ok(fs.existsSync(fx.archivePath(badDigest2)), '清理坏包失败不掩盖原错误');
      assert.strictEqual(fx.jobs.size, 0);

      const noFile = fx.zipRt({ id: 'nofile' });
      fx.downloadImpl = async () => {};
      await assert.rejects(() => fx.call(CH.ENV.INSTALL, noFile.id), /ENOENT/);
      assert.strictEqual(fx.jobs.size, 0);
      assert.ok(!fs.readdirSync(path.join(fx.ud, 'envs')).some((n) => n.startsWith('.staging-')));

      const rejectDl = fx.zipRt({ id: 'rejectdl' });
      fx.downloadImpl = async () => { throw new Error('network down'); };
      await assert.rejects(() => fx.call(CH.ENV.INSTALL, rejectDl.id), /network down/);
      assert.strictEqual(fx.jobs.size, 0);
      await assert.rejects(() => fx.call(CH.ENV.INSTALL, 'nope'), /未知的运行时：nope/);

      const jdk = envCatalog.findRuntime('jdk');
      const jdkDir = fx.installRecord(jdk);
      const dlBeforeCached = fx.calls.downloads.length;
      r = await fx.call(CH.ENV.INSTALL, 'jdk', 'bad-opts');
      assert.deepStrictEqual(r, { id: 'jdk', version: jdk.version, dir: jdkDir, already: true, applied: true, warnings: [] });
      assert.ok(fx.user.path.toLowerCase().startsWith((path.join(jdkDir, 'bin') + ';').toLowerCase()));
      assert.strictEqual(fx.calls.downloads.length, dlBeforeCached, '已安装同版本不应重新下载');

      const node = envCatalog.findRuntime('node');
      fx.installRecord(node);
      const readsBefore = fx.calls.reads;
      r = await fx.call(CH.ENV.INSTALL, 'node', { applyPath: false });
      assert.strictEqual(r.already, true);
      assert.strictEqual(r.applied, false);
      assert.strictEqual(fx.calls.reads, readsBefore, '仅工具箱使用不应写用户环境');

      const stale = fx.zipRt({ id: 'stale', version: '2.0.0' });
      const staleDir = fx.layoutDir(stale);
      fs.mkdirSync(staleDir, { recursive: true });
      fx.store.get('envInstalled').stale = { version: '1.0.0', dir: staleDir, at: 1 };
      fx.downloadData = fx.buffers.get(stale.id);
      fx.downloadImpl = async (url, dest) => {
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        await fsp.writeFile(dest, fx.downloadData);
      };
      r = await fx.call(CH.ENV.INSTALL, stale.id, { applyPath: false });
      assert.strictEqual(r.already, false);
      assert.strictEqual(fx.store.get('envInstalled').stale.version, '2.0.0');

      const missingDir = fx.zipRt({ id: 'missingdir', version: '2.0.0' });
      const md = fx.layoutDir(missingDir);
      fx.store.get('envInstalled').missingdir = { version: '2.0.0', dir: md, at: 1 };
      fx.downloadData = fx.buffers.get(missingDir.id);
      r = await fx.call(CH.ENV.INSTALL, missingDir.id, { applyPath: false });
      assert.strictEqual(r.already, false);
      assert.ok(fs.existsSync(md));
    } finally { fx.cleanup(); }
  });

  await t('ENV10 落盘替换与回滚：旧目录移入 trash、二次移动失败回滚、回滚失败吞错、解压后取消', async () => {
    const fx = makeFixture();
    try {
      fx.downloadImpl = async (url, dest) => {
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        await fsp.writeFile(dest, fx.downloadData);
      };
      const replace = fx.zipRt({ id: 'replace', version: '3.0.0' });
      const rdir = fx.layoutDir(replace);
      fs.mkdirSync(rdir, { recursive: true });
      fs.writeFileSync(path.join(rdir, 'old.txt'), 'old');
      fx.downloadData = fx.buffers.get(replace.id);
      let r = await fx.call(CH.ENV.INSTALL, replace.id, { applyPath: false });
      assert.strictEqual(r.already, false);
      assert.ok(fs.existsSync(path.join(rdir, 'bin', 'tool.txt')));
      assert.ok(!fs.existsSync(path.join(rdir, 'old.txt')));
      const parent = path.dirname(rdir);
      assert.ok(!fs.readdirSync(parent).some((n) => /\.old-\d+$/.test(n)), '旧版本 trash 应清掉');

      const replace2 = fx.zipRt({ id: 'replace2', version: '3.0.0' });
      const r2dir = fx.layoutDir(replace2);
      fs.mkdirSync(r2dir, { recursive: true });
      fs.writeFileSync(path.join(r2dir, 'old.txt'), 'old');
      fx.downloadData = fx.buffers.get(replace2.id);
      const origRmTrash = fsp.rm;
      let trashRmFailed = false;
      fsp.rm = async (p, opts) => {
        if (String(p).includes('.old-') && !trashRmFailed) { trashRmFailed = true; throw new Error('rm trash fail'); }
        return origRmTrash.call(fsp, p, opts);
      };
      try {
        r = await fx.call(CH.ENV.INSTALL, replace2.id, { applyPath: false });
      } finally { fsp.rm = origRmTrash; }
      assert.strictEqual(trashRmFailed, true);
      assert.ok(fs.existsSync(path.join(r2dir, 'bin', 'tool.txt')));
      const leftTrash = fs.readdirSync(path.dirname(r2dir)).find((x) => /\.old-\d+$/.test(x));
      assert.ok(leftTrash, 'trash 清理失败被吞并保留');
      fs.rmSync(path.join(path.dirname(r2dir), leftTrash), { recursive: true, force: true });

      const replace3 = fx.zipRt({ id: 'replace3', version: '3.0.0' });
      fx.downloadData = fx.buffers.get(replace3.id);
      const origRmStaging = fsp.rm;
      let stagingRmCalls = 0;
      fsp.rm = async (p, opts) => {
        if (String(p).includes('.staging-') && stagingRmCalls < 2) {
          stagingRmCalls++;
          if (stagingRmCalls === 1) throw new Error('rm staging fail');
          await origRmStaging.call(fsp, p, opts);
          throw new Error('rm staging finally fail');
        }
        return origRmStaging.call(fsp, p, opts);
      };
      try {
        r = await fx.call(CH.ENV.INSTALL, replace3.id, { applyPath: false });
      } finally { fsp.rm = origRmStaging; }
      assert.strictEqual(stagingRmCalls, 2);
      assert.ok(fs.existsSync(path.join(fx.layoutDir(replace3), 'bin', 'tool.txt')));

      const rb = fx.zipRt({ id: 'rollback', version: '3.0.0' });
      const rbDir = fx.layoutDir(rb);
      fs.mkdirSync(rbDir, { recursive: true });
      fs.writeFileSync(path.join(rbDir, 'old.txt'), 'old');
      fx.downloadData = fx.buffers.get(rb.id);
      let n = 0;
      const moveStart = fx.calls.moves.length;
      fx.moveImpl = async (src, dst) => {
        n++;
        if (n === 2) throw new Error('move fail');
        await fsp.rename(src, dst);
        return { moved: true, copied: true };
      };
      await assert.rejects(() => fx.call(CH.ENV.INSTALL, rb.id, { applyPath: false }), /move fail/);
      assert.ok(fs.existsSync(path.join(rbDir, 'old.txt')), '旧版本必须回滚');
      assert.ok(!fs.readdirSync(path.dirname(rbDir)).some((x) => /\.old-\d+$/.test(x)));
      assert.strictEqual(n, 3);
      assert.strictEqual(fx.calls.moves[moveStart][0], rbDir);
      assert.ok(String(fx.calls.moves[moveStart][1]).startsWith(rbDir + '.old-'));
      assert.strictEqual(fx.calls.moves[moveStart + 2][0], fx.calls.moves[moveStart][1]);
      assert.strictEqual(fx.calls.moves[moveStart + 2][1], rbDir);
      assert.ok(!fx.store.get('envInstalled').rollback);
      assert.strictEqual(fx.jobs.size, 0);
      assert.ok(!fs.readdirSync(path.join(fx.ud, 'envs')).some((x) => x.startsWith('.staging-')));

      const rbf = fx.zipRt({ id: 'rollbackfail', version: '3.0.0' });
      const rbfDir = fx.layoutDir(rbf);
      fs.mkdirSync(rbfDir, { recursive: true });
      fs.writeFileSync(path.join(rbfDir, 'old.txt'), 'old');
      fx.downloadData = fx.buffers.get(rbf.id);
      n = 0;
      const moveStart2 = fx.calls.moves.length;
      fx.moveImpl = async (src, dst) => {
        n++;
        if (n === 2) throw new Error('move fail');
        if (n === 3) throw new Error('restore fail');
        await fsp.rename(src, dst);
        return { moved: true, copied: false };
      };
      await assert.rejects(() => fx.call(CH.ENV.INSTALL, rbf.id, { applyPath: false }), /move fail/);
      assert.strictEqual(n, 3);
      const trashDir = fx.calls.moves[moveStart2][1];
      assert.ok(fs.existsSync(path.join(trashDir, 'old.txt')), '回滚失败时旧目录应保留在 trash');
      assert.ok(!fs.readdirSync(path.join(fx.ud, 'envs')).some((x) => x.startsWith('.staging-')));

      const nm = fx.zipRt({ id: 'newmove', version: '3.0.0' });
      fx.downloadData = fx.buffers.get(nm.id);
      fx.moveImpl = async () => { throw new Error('new move fail'); };
      await assert.rejects(() => fx.call(CH.ENV.INSTALL, nm.id, { applyPath: false }), /new move fail/);
      assert.ok(!fs.existsSync(fx.layoutDir(nm)));
      assert.ok(!fs.existsSync(fx.layoutDir(nm) + '.old-'));

      const abortRt = fx.fileRt('7z', { id: 'abortmid', stripTop: 1 });
      fx.downloadData = fx.buffers.get(abortRt.id);
      fx.runCmdImpl = async (cmd, args) => {
        if (args[0] === 'l') return { code: 0, stdout: 'Path = top/bin/a.exe\r\n', stderr: '' };
        if (args[0] === 'x') {
          const out = args[2].slice(2);
          await fsp.mkdir(path.join(out, 'top', 'bin'), { recursive: true });
          await fsp.writeFile(path.join(out, 'top', 'bin', 'a.exe'), 'x');
          if (fx.cancelable) fx.cancelable();
          return { code: 0, stdout: '', stderr: '' };
        }
        return { code: 1, stdout: '', stderr: '' };
      };
      await assert.rejects(() => fx.call(CH.ENV.INSTALL, abortRt.id, { applyPath: false }), /已取消/);
      assert.ok(!fs.existsSync(fx.layoutDir(abortRt)));
      assert.ok(!fx.store.get('envInstalled').abortmid);
      assert.strictEqual(fx.jobs.size, 0);
      assert.ok(!fs.readdirSync(path.join(fx.ud, 'envs')).some((x) => x.startsWith('.staging-')));
    } finally { fx.cleanup(); }
  });

  await t('ENV11 REMOVE：撤销应用、删除目录与 manifest、未安装/伪造条目/写用户环境失败/删除失败保留记录', async () => {
    const fx = makeFixture();
    try {
      const jdk = envCatalog.findRuntime('jdk');
      const jdkDir = fx.installRecord(jdk);
      await fx.call(CH.ENV.APPLY, ['jdk']);
      await assert.rejects(() => fx.call(CH.ENV.REMOVE, 'nope'), /未知的运行时：nope/);
      assert.deepStrictEqual(await fx.call(CH.ENV.REMOVE, 'python'), { removed: false });
      fx.writeThrows = new Error('unapply fail');
      await assert.rejects(() => fx.call(CH.ENV.REMOVE, 'jdk'), /unapply fail/);
      assert.ok(fs.existsSync(jdkDir));
      assert.ok(fx.store.get('envInstalled').jdk);
      fx.writeThrows = null;
      let r = await fx.call(CH.ENV.REMOVE, 'jdk');
      assert.deepStrictEqual(r, { removed: true });
      assert.ok(!fs.existsSync(jdkDir));
      assert.ok(!fx.store.get('envInstalled').jdk);
      assert.strictEqual(fx.user.path, 'C:\\Windows;C:\\tools');
      assert.strictEqual(fx.user.vars.JAVA_HOME, 'C:\\old-jdk');

      const forgedDir = path.join(fx.ud, 'forged-outside');
      fs.mkdirSync(forgedDir, { recursive: true });
      fs.writeFileSync(path.join(forgedDir, 'keep.txt'), 'keep');
      fx.store.set('envInstalled', { jdk: { version: '1.0', dir: forgedDir, at: 1 } });
      r = await fx.call(CH.ENV.REMOVE, 'jdk');
      assert.deepStrictEqual(r, { removed: false });
      assert.ok(fs.existsSync(path.join(forgedDir, 'keep.txt')));

      fx.store.set('envInstalled', {});
      const node = envCatalog.findRuntime('node');
      const nodeDir = fx.installRecord(node);
      r = await fx.call(CH.ENV.REMOVE, 'node');
      assert.deepStrictEqual(r, { removed: true });
      assert.ok(!fs.existsSync(nodeDir));
      assert.ok(!fx.store.get('envInstalled').node);

      const py = envCatalog.findRuntime('python');
      const pyDir = fx.installRecord(py);
      const origRm = fsp.rm;
      fsp.rm = async (p, opts) => {
        if (p === pyDir) throw new Error('locked');
        return origRm.call(fsp, p, opts);
      };
      try {
        await assert.rejects(() => fx.call(CH.ENV.REMOVE, 'python'), /删除失败（文件可能正在使用）：locked/);
      } finally { fsp.rm = origRm; }
      assert.ok(fs.existsSync(pyDir));
      assert.ok(fx.store.get('envInstalled').python, '删除失败必须保留 manifest');
      r = await fx.call(CH.ENV.REMOVE, 'python');
      assert.deepStrictEqual(r, { removed: true });
      assert.ok(!fs.existsSync(pyDir));
      assert.ok(!fx.store.get('envInstalled').python);

      const rawDir = path.join(fx.ud, 'envs', 'tool', '1.0');
      fs.mkdirSync(rawDir, { recursive: true });
      fx.addRuntime({ id: 'tool', name: 'Tool', version: '1.0', url: 'https://example.test/tool', sha256: 'a'.repeat(64), archive: 'zip', stripTop: 0, binDirs: [''], env: {} });
      fx.store.get('envInstalled').tool = { version: '1.0', dir: rawDir, at: 1 };
      const origRm2 = fsp.rm;
      let first = true;
      fsp.rm = async (p, opts) => {
        if (p === rawDir && first) { first = false; throw 'raw-fail'; }
        return origRm2.call(fsp, p, opts);
      };
      try {
        await assert.rejects(() => fx.call(CH.ENV.REMOVE, 'tool'), /删除失败（文件可能正在使用）：raw-fail/);
      } finally { fsp.rm = origRm2; }
      r = await fx.call(CH.ENV.REMOVE, 'tool');
      assert.deepStrictEqual(r, { removed: true });
    } finally { fx.cleanup(); }
  });

  await t('ENV12 CLEAN：目录缺失/读取失败/非文件跳过/stat 两类错误/删除失败只统计成功项', async () => {
    const fx = makeFixture();
    try {
      let r = await fx.call(CH.ENV.CLEAN);
      assert.deepStrictEqual(r, { removed: 0, freed: 0, errors: [] });
      const downloads = path.join(fx.ud, 'envs', 'downloads');
      await fsp.mkdir(downloads, { recursive: true });
      const origReaddir = fsp.readdir;
      fsp.readdir = async (p, opts) => {
        if (p === downloads) {
          const e = new Error('denied');
          e.code = 'EACCES';
          throw e;
        }
        return origReaddir.call(fsp, p, opts);
      };
      try { r = await fx.call(CH.ENV.CLEAN); } finally { fsp.readdir = origReaddir; }
      assert.deepStrictEqual(r, { removed: 0, freed: 0, errors: ['读取缓存目录失败：denied'] });
      fsp.readdir = async (p, opts) => {
        if (p === downloads) throw 'plain-dir-error';
        return origReaddir.call(fsp, p, opts);
      };
      try { r = await fx.call(CH.ENV.CLEAN); } finally { fsp.readdir = origReaddir; }
      assert.deepStrictEqual(r, { removed: 0, freed: 0, errors: ['读取缓存目录失败：plain-dir-error'] });

      await fsp.writeFile(path.join(downloads, 'ok1.txt'), '12345');
      await fsp.writeFile(path.join(downloads, 'busy.txt'), '1234567');
      await fsp.writeFile(path.join(downloads, 'enoent.txt'), '123');
      await fsp.writeFile(path.join(downloads, 'eacces.txt'), '12');
      await fsp.writeFile(path.join(downloads, 'msg.txt'), '1234');
      await fsp.writeFile(path.join(downloads, 'raw.txt'), '123456');
      await fsp.writeFile(path.join(downloads, 'rawrm.txt'), '1234567');
      await fsp.mkdir(path.join(downloads, 'subdir'), { recursive: true });
      const origStat = fsp.stat;
      const origRm = fsp.rm;
      fsp.stat = async (p, opts) => {
        const s = String(p);
        if (s.endsWith('enoent.txt')) { const e = new Error('gone'); e.code = 'ENOENT'; throw e; }
        if (s.endsWith('eacces.txt')) { const e = new Error('nope'); e.code = 'EACCES'; throw e; }
        if (s.endsWith('msg.txt')) throw { message: 'bad stat' };
        if (s.endsWith('raw.txt')) throw 'raw boom';
        return origStat.call(fsp, p, opts);
      };
      fsp.rm = async (p, opts) => {
        if (String(p).endsWith('busy.txt')) throw new Error('busy');
        if (String(p).endsWith('rawrm.txt')) throw 'raw-clean';
        return origRm.call(fsp, p, opts);
      };
      try { r = await fx.call(CH.ENV.CLEAN); } finally {
        fsp.stat = origStat;
        fsp.rm = origRm;
      }
      assert.strictEqual(r.removed, 1);
      assert.strictEqual(r.freed, 5);
      assert.strictEqual(r.errors.length, 5);
      assert.ok(r.errors.includes('busy.txt：busy'));
      assert.ok(r.errors.includes('rawrm.txt：raw-clean'));
      assert.ok(r.errors.includes('eacces.txt：读取失败（EACCES）'));
      assert.ok(r.errors.includes('msg.txt：读取失败（bad stat）'));
      assert.ok(r.errors.includes('raw.txt：读取失败（raw boom）'));
      assert.ok(!fs.existsSync(path.join(downloads, 'ok1.txt')));
      assert.ok(fs.existsSync(path.join(downloads, 'busy.txt')));
      assert.ok(fs.existsSync(path.join(downloads, 'rawrm.txt')));
      assert.ok(fs.existsSync(path.join(downloads, 'subdir')));
    } finally { fx.cleanup(); }
  });

  await t('ENV13 OPEN_TERMINAL：临时 .cmd 脚本、标签净化、PATH/变量、spawn 选项、错误吞掉与清理定时器', async () => {
    const fx = makeFixture();
    try {
      await assert.rejects(() => fx.call(CH.ENV.OPEN_TERMINAL), /还没有安装任何环境/);
      await assert.rejects(() => fx.call(CH.ENV.OPEN_TERMINAL, 'jdk'), /还没有安装任何环境/);
      const jdk = envCatalog.findRuntime('jdk');
      const jdkDir = fx.installRecord(jdk);
      const tool = fx.addRuntime({
        id: 'tool', name: 'Tool', version: '2.0&|中', url: 'https://example.test/tool', sha256: 'a'.repeat(64),
        archive: 'zip', stripTop: 0, binDirs: ['', 'bin'], env: { TOOL_HOME: '.' },
      });
      const toolDir = fx.layoutDir(tool);
      fs.mkdirSync(toolDir, { recursive: true });
      fx.store.get('envInstalled').tool = { version: tool.version, dir: toolDir, at: 1 };

      fx.onSpawn = (rec) => {
        rec.scriptPath = rec.args[1];
      };
      const realSetTimeout = global.setTimeout;
      let timerFn = null;
      const fakeTimer = { unrefCount: 0, unref() { this.unrefCount++; return this; } };
      global.setTimeout = (fn, ms) => {
        if (ms === 15000) { timerFn = fn; return fakeTimer; }
        return realSetTimeout(fn, ms);
      };
      let r;
      try {
        r = await fx.call(CH.ENV.OPEN_TERMINAL);
      } finally { global.setTimeout = realSetTimeout; }
      assert.deepStrictEqual(r, { opened: true, env: 'jdk 21.0.13+9, tool 2.0&|中' });
      assert.strictEqual(fx.calls.spawns.length, 1);
      const rec = fx.calls.spawns[0];
      rec.script = await fsp.readFile(rec.scriptPath, 'utf8');
      assert.strictEqual(rec.cmd, 'cmd.exe');
      assert.deepStrictEqual(rec.args, ['/k', rec.scriptPath]);
      assert.ok(rec.scriptPath.startsWith(path.join(fx.ud, 'envs') + path.sep + '.term-'));
      assert.ok(rec.scriptPath.endsWith('.cmd'));
      assert.strictEqual(rec.opts.detached, true);
      assert.strictEqual(rec.opts.stdio, 'ignore');
      assert.strictEqual(rec.opts.windowsHide, false);
      assert.strictEqual(rec.opts.cwd, os.homedir());
      assert.strictEqual(rec.child.unrefCount, 1);
      assert.strictEqual(rec.child.errorHandlers, 1);
      rec.child.emit('error', new Error('spawn error ignored'));
      assert.ok(rec.script.includes('@echo off'));
      assert.ok(rec.script.includes('chcp 65001 >nul'));
      assert.ok(rec.script.includes('echo Toolchain environment loaded: jdk 21.0.13+9, tool 2.0\r\n'));
      assert.ok(rec.script.includes('echo PATH / JAVA_HOME are ready in this window. Close it to exit.'));
      assert.ok(rec.script.includes('cd /d "%USERPROFILE%"'));
      assert.ok(rec.opts.env.Path.startsWith(path.join(jdkDir, 'bin') + ';' + toolDir + ';' + path.join(toolDir, 'bin') + ';'));
      assert.strictEqual(rec.opts.env.JAVA_HOME, jdkDir);
      assert.strictEqual(rec.opts.env.TOOL_HOME, toolDir);
      assert.ok(timerFn, '应设置 15 秒清理定时器');
      assert.strictEqual(fakeTimer.unrefCount, 1);
      assert.ok(fs.existsSync(rec.scriptPath));
      timerFn();
      assert.ok(await waitUntil(() => !fs.existsSync(rec.scriptPath)), '定时器应删除临时脚本');

      let timerFn2 = null;
      global.setTimeout = (fn, ms) => {
        if (ms === 15000) { timerFn2 = fn; return 42; }
        return realSetTimeout(fn, ms);
      };
      try {
        r = await fx.call(CH.ENV.OPEN_TERMINAL, 'jdk');
      } finally { global.setTimeout = realSetTimeout; }
      assert.deepStrictEqual(r, { opened: true, env: 'jdk 21.0.13+9' });
      const rec2 = fx.calls.spawns[1];
      rec2.script = await fsp.readFile(rec2.scriptPath, 'utf8');
      assert.ok(rec2.script.includes('echo Toolchain environment loaded: jdk 21.0.13+9\r\n'));
      assert.ok(!rec2.script.includes('tool'));
      assert.ok(!rec2.opts.env.Path.includes(toolDir));
      assert.strictEqual(rec2.opts.env.JAVA_HOME, jdkDir);
      assert.ok(timerFn2);
      timerFn2();
      assert.ok(await waitUntil(() => !fs.existsSync(rec2.scriptPath), 100), '无 unref 的定时器返回值也要清理脚本');

      let timerFn3 = null;
      global.setTimeout = (fn, ms) => {
        if (ms === 15000) { timerFn3 = fn; return fakeTimer; }
        return realSetTimeout(fn, ms);
      };
      try {
        r = await fx.call(CH.ENV.OPEN_TERMINAL, 'jdk');
      } finally { global.setTimeout = realSetTimeout; }
      const rec3 = fx.calls.spawns[2];
      const origRmTimer = fsp.rm;
      let timerRmFailed = false;
      fsp.rm = async (p, opts) => {
        if (p === rec3.scriptPath && !timerRmFailed) { timerRmFailed = true; throw new Error('rm timer fail'); }
        return origRmTimer.call(fsp, p, opts);
      };
      try {
        timerFn3();
        await wait(30);
        assert.ok(fs.existsSync(rec3.scriptPath), '清理失败被吞掉');
      } finally {
        fsp.rm = origRmTimer;
        fs.rmSync(rec3.scriptPath, { force: true });
      }

      const savedPath = process.env.Path;
      const savedPATH = process.env.PATH;
      try {
        delete process.env.Path;
        delete process.env.PATH;
        let timerFn4 = null;
        global.setTimeout = (fn, ms) => {
          if (ms === 15000) { timerFn4 = fn; return fakeTimer; }
          return realSetTimeout(fn, ms);
        };
        try {
          r = await fx.call(CH.ENV.OPEN_TERMINAL, 'jdk');
        } finally { global.setTimeout = realSetTimeout; }
        const rec4 = fx.calls.spawns[3];
        assert.ok(!rec4.opts.env.Path.startsWith(';'));
        assert.ok(rec4.opts.env.Path.startsWith(path.join(jdkDir, 'bin')));
        timerFn4();
        await waitUntil(() => !fs.existsSync(rec4.scriptPath), 100);
      } finally {
        if (savedPath !== undefined) process.env.Path = savedPath;
        if (savedPATH !== undefined) process.env.PATH = savedPATH;
      }
    } finally { fx.cleanup(); }
  });

  await t('ENV14 备份兼容与异常用户环境：非对象备份、缺变量补齐、空值对象、无 vars/varKinds、平铺旧备份撤销、无 manifest 条目', async () => {
    const fx = makeFixture({ user: { path: 'C:\\Windows', pathKind: 'String', vars: { JAVA_HOME: 'C:\\old' }, varKinds: { JAVA_HOME: 'ExpandString' } } });
    try {
      const jdk = envCatalog.findRuntime('jdk');
      fx.installRecord(jdk);
      const tool = fx.addRuntime({
        id: 'tool', name: 'Tool', version: '2.0', url: 'https://example.test/tool', sha256: 'a'.repeat(64),
        archive: 'zip', stripTop: 0, binDirs: [''], env: { TOOL_HOME: '.', TOOL_CFG: 'fixed' },
      });
      fx.installRecord(tool);

      fx.store.set('envVarsBackup', 'legacy-string');
      let r = await fx.call(CH.ENV.APPLY, ['jdk']);
      assert.deepStrictEqual(r.appliedIds, ['jdk']);
      let bk = fx.store.get('envVarsBackup');
      assert.deepStrictEqual(bk.vars.JAVA_HOME, { value: 'C:\\old', kind: 'ExpandString' });
      await fx.call(CH.ENV.UNAPPLY, []);

      fx.store.set('envVarsBackup', { JAVA_HOME: { value: null, kind: 'ExpandString' }, TOOL_CFG: {}, at: 1 });
      r = await fx.call(CH.ENV.APPLY, ['tool']);
      assert.deepStrictEqual(r.appliedIds, ['tool']);
      bk = fx.store.get('envVarsBackup');
      assert.deepStrictEqual(bk.vars.JAVA_HOME, { value: '', kind: 'ExpandString' });
      assert.deepStrictEqual(bk.vars.TOOL_CFG, { value: '', kind: 'String' });
      assert.deepStrictEqual(bk.vars.TOOL_HOME, { value: '', kind: 'String' });
      await fx.call(CH.ENV.UNAPPLY, []);

      fx.store.set('envVarsBackup', { vars: { KEEP: { value: 'k', kind: 'String' } }, at: 9 });
      r = await fx.call(CH.ENV.APPLY, ['tool']);
      bk = fx.store.get('envVarsBackup');
      assert.deepStrictEqual(bk.vars.KEEP, { value: 'k', kind: 'String' });
      assert.deepStrictEqual(bk.vars.TOOL_CFG, { value: '', kind: 'String' });
      assert.ok(bk.vars.TOOL_HOME);
      assert.notStrictEqual(bk.at, 9);
      await fx.call(CH.ENV.UNAPPLY, []);

      fx.store.set('envApplied', { ids: ['ghost'], entries: ['x'], at: 1 });
      fx.store.delete('envVarsBackup');
      fx.user.path = 'C:\\fake-removed;C:\\Windows';
      r = await fx.call(CH.ENV.UNAPPLY, []);
      assert.deepStrictEqual(r, { removed: 0, restoredVars: [], warnings: [] });
      assert.strictEqual(fx.user.path, 'C:\\fake-removed;C:\\Windows');
      assert.ok(!fx.store.get('envApplied'));
      fx.user.path = 'C:\\Windows';

      await fx.call(CH.ENV.APPLY, ['jdk']);
      fx.store.set('envVarsBackup', { JAVA_HOME: 'C:\\legacy', at: 1 });
      fx.store.set('envApplied', { ids: ['jdk'], at: 1 });
      r = await fx.call(CH.ENV.UNAPPLY, []);
      assert.deepStrictEqual(r.restoredVars, ['JAVA_HOME']);
      assert.strictEqual(fx.user.vars.JAVA_HOME, 'C:\\legacy');
      assert.strictEqual(fx.user.path, 'C:\\Windows');

      await fx.call(CH.ENV.APPLY, ['jdk']);
      fx.store.set('envVarsBackup', { vars: {}, at: 1 });
      fx.store.set('envApplied', { ids: ['jdk'], at: 1 });
      r = await fx.call(CH.ENV.UNAPPLY, []);
      assert.deepStrictEqual(r.restoredVars, []);
      assert.ok(!('JAVA_HOME' in fx.user.vars));

      fx.store.set('envApplied', { ids: [], entries: [], at: 1 });
      r = await fx.call(CH.ENV.UNAPPLY, []);
      assert.strictEqual(r.removed, 0);

      const savedState = { path: 'C:\\Windows', pathKind: 'String' };
      const writes = [];
      const fx2 = makeFixture({
        noUserEnvIO: false,
        userEnvIO: {
          read: async () => ({ path: savedState.path, pathKind: savedState.pathKind }),
          write: async (spec) => {
            writes.push(spec);
            if (spec.pathValue != null) savedState.path = spec.pathValue;
          },
        },
      });
      try {
        const jdk2 = envCatalog.findRuntime('jdk');
        fx2.installRecord(jdk2);
        r = await fx2.call(CH.ENV.APPLY, ['jdk']);
        assert.deepStrictEqual(r.appliedIds, ['jdk']);
        assert.strictEqual(writes.length, 1);
        assert.deepStrictEqual(writes[0].vars, [{ name: 'JAVA_HOME', value: fx2.layoutDir(jdk2), kind: 'String' }]);
        const applied2 = fx2.store.get('envApplied');
        assert.deepStrictEqual(applied2.ids, ['jdk']);
        fx2.store.set('envVarsBackup', { vars: { JAVA_HOME: { value: 'C:\\restore', kind: 'String' } }, at: 1 });
        r = await fx2.call(CH.ENV.UNAPPLY, []);
        assert.strictEqual(r.removed, 1);
      } finally { fx2.cleanup(); }
    } finally { fx.cleanup(); }
  });

  await t('ENV15 并发 APPLY 串行锁：慢读环境下两次读-改-写不能互相覆盖', async () => {
    const fx = makeFixture({ user: { path: 'C:\\Windows', pathKind: 'String', vars: {}, varKinds: {} } });
    try {
      const jdk = envCatalog.findRuntime('jdk');
      const jdkDir = fx.installRecord(jdk);
      const tool = fx.addRuntime({
        id: 'tool', name: 'Tool', version: '2.0', url: 'https://example.test/tool', sha256: 'a'.repeat(64),
        archive: 'zip', stripTop: 0, binDirs: [''], env: { TOOL_HOME: '.' },
      });
      const toolDir = fx.installRecord(tool);
      fx.userReadDelay = 25;
      const [r1, r2] = await Promise.all([
        fx.call(CH.ENV.APPLY, ['jdk']),
        fx.call(CH.ENV.APPLY, ['tool']),
      ]);
      assert.deepStrictEqual(r1.appliedIds, ['jdk']);
      assert.deepStrictEqual(r2.appliedIds, ['tool']);
      assert.ok(fx.user.path.includes(path.join(jdkDir, 'bin')));
      assert.ok(fx.user.path.includes(toolDir));
      assert.strictEqual(fx.user.vars.JAVA_HOME, jdkDir);
      assert.strictEqual(fx.user.vars.TOOL_HOME, toolDir);
      assert.deepStrictEqual(fx.store.get('envApplied').ids, ['jdk', 'tool']);
    } finally { fx.cleanup(); }
  });

  done();
})().catch((e) => { console.error('测试崩溃：', e); process.exit(1); });